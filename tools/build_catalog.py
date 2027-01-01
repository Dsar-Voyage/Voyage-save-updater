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
    ('frieren', "Frieren: Beyond Journey's End - Your Story", 'Frieren-public-update-', 'Frieren_Your_Story'),
)


# Releases a public repo holds before the world itself is published. The updater offers a release only once the world
# is live, so list a label here until Dsar publishes it, then remove it and rebuild. (MHA 12.11 was held here from
# 2026-12-11; it was never published and 12.14, published 2026-12-14, replaced it in the public repo.)
# (Marvel-DC 12.14 was held here until its public repo was pushed on 2026-12-15.)
# This tool also reads local commits: hold a release that is prepared but not published yet here ("world": {"label"}).
NOT_YET_PUBLISHED = {'nexara': {'12.14'}}  # 2026-12-15: public repo commit ff775ee was pushed early; the world itself was
# never published (its Updates tab is newest at 12.11). Nexara 12.14 is folded into 12.16 and stays held (never published).
# (Nexara 12.16 was held here until it was published on 2026-12-16, public repo 6023ffa.)
# (MHA 12.16 was held here until it was published on 2026-12-16, public repo fe8d09d.)

# "<label>-v39" is a release re-read in the Voyage 2.67 (39/9) layout after Voyage converted the world: the same content
# as <label>. The catalog marks it sameContentAs, so detection treats the two as one release.
LAYOUT_LABEL = re.compile(r'(\d+\.\d+(?:\.\d+)*)-v(\d+)')


def label_key(label):
    m = LAYOUT_LABEL.fullmatch(label)
    return (tuple(map(int, (m[1] if m else label).split('.'))), int(m[2]) if m else 0)

# Voyage 2.67 (heroesVersion 39, compatibilityRevision 9) world GETs split places, factions, lore, events, skills,
# resources, trait categories and voices into a role component plus these shared ones. A v39 release keeps them inside
# each record's entry (the Isekai split tool, 2026-12-15); they never decide the record's section.
COMPANIONS = ('Name', 'Description', 'Discovery', 'Secrets', 'SceneImages', 'DetailGeneration', 'Place', 'Transform',
              'CircleCollider2D', 'PlacePaths', 'FactionPresence', 'NPCLevelRange', 'VisualTags',
              # compatibilityRevision 14 (2026-12-17): StoryStart and NPCType data components (v39.js REV14_SECTIONS).
              'StartingItems', 'DamageAffinities')
# Release layouts newer than v38 that the updater can read (src/core/v39.js downRelease). Older ones (v37 flat, v38/7)
# have always been accepted.
NEWER_FORMATS = {(39, 9), (39, 14), (39, 24)}  # 39/24: production world GETs since 2026-12-22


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
        component = next(c for c in record['components'] if c not in ('Template', 'Order', 'Archived') and c not in COMPANIONS)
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
        labels = [f.name[:-12] for f in (repo / 'releases').glob('*.hashes.json')]
        # Labels are MM.DD, so the year comes first: 01.01 (2027) follows 12.31 (2026).
        def order(label):
            commit, manifest = candidates.get(label, (None, {}))
            date = manifest.get('published') or (git(repo, 'show', '-s', '--format=%cs', commit).strip() if commit else '')
            return date[:4], label_key(label)
        labels.sort(key=order)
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
            # The release's layout version, from the split tool's MANIFEST (the updater down-converts v39/9 records).
            version = (manifest.get('heroesVersion'), manifest.get('compatibilityRevision'))
            if (version[0] or 0) > 38 and version not in NEWER_FORMATS:
                raise ValueError(f'{wid} {label}: unsupported release format {version}')
            date = manifest.get('published')
            # A few published manifests left the date blank; release labels provide the intended date.
            if not date:
                year = git(repo, 'show', '-s', '--format=%cs', commit).strip()[:4]
                month, day, *_ = (LAYOUT_LABEL.fullmatch(label)[1] if LAYOUT_LABEL.fullmatch(label) else label).split('.')
                date = f'{year}-{int(month):02d}-{int(day):02d}'
            releases.append({'label': label, 'date': date, 'commit': commit, 'heroesVersion': version[0],
                             'compatibilityRevision': version[1], 'hashesPath': path,
                             'hashesSha256': hashlib.sha256(git(repo, 'show', f'{commit}:{path}').encode()).hexdigest(),
                             'triggerRecipes': recipes})
            same = LAYOUT_LABEL.fullmatch(label)
            if same:
                if same[1] not in labels or version[0] != int(same[2]):
                    raise ValueError(f'{wid} {label}: layout re-read of a missing release or of another version')
                # Same content check: the same entries in every section and the same trigger definitions.
                other = read_at(repo, candidates[same[1]][0], f'releases/{same[1]}.hashes.json')
                if {k: set(v) for k, v in other['entries'].items()} != {k: set(v) for k, v in hashes['entries'].items()}:
                    raise ValueError(f'{wid} {label}: entries differ from {same[1]}; not a layout re-read')
                releases[-1]['sameContentAs'] = same[1]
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
