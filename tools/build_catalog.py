"""Build public, commit-pinned metadata. Read reference clones; write only this repo.

No network or third-party packages. python tools/build_catalog.py [--repos-root E:/repos]
The last commit with a release's MANIFEST is selected, including publication corrections.
"""
import argparse
import hashlib
import json
import pathlib
import re
import subprocess

ROOT = pathlib.Path(__file__).resolve().parents[1]
WORLDS = (
    ('mha', 'MHA: Your Story', 'Dsar-Voyage-MHA-Public-Update', 'MHA_Your_Story'),
    ('marvel-dc', 'Marvel-DC Combined', 'Marvel-dc-combined-update-repo', 'Marvel_DC_Combined'),
    ('nexara', 'Astravael: Nexara', 'Astravael-Nexara-update-repo', 'Astravael_Nexara'),
    ('isekai', 'Turns Out I Was Reborn into a Fantasy World', 'Reborn-into-fantasy-world-public-update', 'Reborn_Fantasy_World'),
)


# Releases a public repo holds before the world itself is published. The updater offers a release only once the world
# is live, so list a label here until Dsar publishes it, then remove it and rebuild. (MHA 12.11 was held here from
# 2026-12-11; it was never published and 12.14, published 2026-12-14, replaced it in the public repo.)
NOT_YET_PUBLISHED = {'marvel-dc': {'12.14'}}   # 2026-12-14: committed in the local clone (fa7a9567) but not pushed to
# GitHub yet, so its pinned raw files would 404 for players; drop this once the MDC repo is pushed and rebuild.


def git(repo, *args):
    return subprocess.check_output(['git', '-c', f'safe.directory={repo.as_posix()}', '-C', str(repo), *args]).decode('utf-8')


def read_at(repo, commit, path):
    return json.loads(git(repo, 'show', f'{commit}:{path}'))


def digest(value):
    return hashlib.sha256(json.dumps(value, ensure_ascii=False, sort_keys=True).encode()).hexdigest()


def number_forms(value, path=''):
    if isinstance(value, float):
        return {path: json.dumps(value)}
    if isinstance(value, (list, dict)):
        items = enumerate(value) if isinstance(value, list) else value.items()
        result = {}
        for key, child in items:
            result.update(number_forms(child, path + '/' + str(key).replace('~', '~0').replace('/', '~1')))
        return result
    return {}


def sections_of(state):
    types = {'NPC': 'npcs', 'Ability': 'abilities', 'ItemDefinition': 'itemTypes', 'Resource': 'resourceSettings', 'NPCType': 'npcTypes',
             'WorldLore': 'worldLore', 'TriggerDefinition': 'triggerDefinitions', 'WorldVoice': 'worldVoices',
             'PremadeCharacter': 'premadeCharacters', 'StoryStart': 'storyStarts', 'GameMode': 'gameModes',
             'TraitCategory': 'traitCategories', 'QuestTrigger': 'questTriggers', 'NarrativeEvent': 'narrativeEvents'}
    result = {k: v for k, v in state.items() if k not in ('entities', 'parties')}
    for key, record in state.get('entities', {}).items():
        component = next(c for c in record['components'] if c not in ('Template', 'Order', 'Archived'))
        section = types.get(component, component[0].lower() + component[1:] + 's')
        result.setdefault(section, {})[key] = record
    for section, entries in state.get('parties', {}).get('', {}).items():
        result[section] = entries
    return result


def catalog(repos_root):
    worlds = []
    for wid, name, folder, stem in WORLDS:
        repo = repos_root / folder
        remote = git(repo, 'remote', 'get-url', 'origin').strip()
        match = re.search(r'github\.com[:/]([^/]+/[^/]+?)(?:\.git)?$', remote)
        if not match:
            raise ValueError(f'Not a GitHub origin: {folder}')
        candidates = {}
        # Only commits that actually carried that release as current; never pin to HEAD blindly.
        for commit in git(repo, 'log', '--format=%H', '--', 'MANIFEST.json').splitlines():
            manifest = read_at(repo, commit, 'MANIFEST.json')
            candidates.setdefault(manifest['release'], (commit, manifest))
        releases = []
        labels = sorted((f.name[:-12] for f in (repo / 'releases').glob('*.hashes.json')),
                        key=lambda s: tuple(map(int, s.split('.'))))
        for label in labels:
            if label in NOT_YET_PUBLISHED.get(wid, ()):
                continue
            commit, manifest = candidates[label]
            path = f'releases/{label}.hashes.json'
            hashes = read_at(repo, commit, path)
            # Compact trigger normalization recipes reconstruct precisely the released entry form,
            # so detection compares the ORIGINAL hashes, including ECS envelopes and field presence.
            entries = read_at(repo, commit, 'sections/triggerDefinitions.json')
            recipes = {}
            for key, value in entries.items():
                if digest(value) != hashes['entries']['triggerDefinitions'][key]['sha']:
                    raise ValueError(f'{wid} {label}: trigger source/hash mismatch: {key}')
                if 'components' in value:
                    envelope = {**value, 'components': {**value['components']}}
                    data = envelope['components'].pop('TriggerDefinition')
                else:
                    envelope, data = None, value
                recipes[key] = {'fields': list(data), 'envelope': envelope, 'numbers': number_forms(value)}
            date = manifest.get('published')
            # A few published manifests left the date blank; release labels provide the intended date.
            if not date:
                year = git(repo, 'show', '-s', '--format=%cs', commit).strip()[:4]
                month, day, *_ = label.split('.')
                date = f'{year}-{int(month):02d}-{int(day):02d}'
            releases.append({'label': label, 'date': date, 'commit': commit, 'hashesPath': path,
                             'hashesSha256': hashlib.sha256(git(repo, 'show', f'{commit}:{path}').encode()).hexdigest(),
                             'triggerRecipes': recipes})
        worlds.append({'id': wid, 'name': name,
                       'rawBaseUrl': f'https://raw.githubusercontent.com/{match[1]}/', 'releases': releases})
    return {'schemaVersion': 1, 'worlds': worlds}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--repos-root', type=pathlib.Path, default=ROOT.parent)
    args = parser.parse_args()
    data = catalog(args.repos_root)
    (ROOT / 'catalog.json').write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8')
    print('catalog.json:', ', '.join(f"{w['id']} {len(w['releases'])} releases" for w in data['worlds']))


if __name__ == '__main__':
    main()
