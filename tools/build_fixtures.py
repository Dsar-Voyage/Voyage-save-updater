"""Capture public historical world JSON for offline tests. Never reads a private save.

Fixtures retain authored content and replace hosted URLs, including account-bearing image URLs,
with inert example.invalid URLs. Fingerprints are recomputed after that redaction.
"""
import gzip
import json
import pathlib
import re
import argparse
from build_catalog import ROOT, WORLDS, catalog, read_at, sections_of

GAPS = {'mha': ['11.18', '11.28', '12.08'], 'marvel-dc': ['11.28', '12.03', '12.08'],
        'nexara': ['10.23', '12.03', '12.06'], 'isekai': ['10.23', '12.11'], 'frieren': []}


def redact(value):
    if isinstance(value, str):
        return re.sub(r'https?://[^\s\x22\x27<>\\]+|uploads/\d+/[^\s\x22\x27<>\\]+',
                      'https://example.invalid/asset', value)
    if isinstance(value, list):
        return [redact(v) for v in value]
    if isinstance(value, dict):
        return {k: redact(v) for k, v in value.items()}
    return value


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--repos-root', type=pathlib.Path, default=ROOT.parent)
    args = parser.parse_args()
    metadata = catalog(args.repos_root)
    destination = ROOT / 'test' / 'fixtures'
    destination.mkdir(parents=True, exist_ok=True)
    for world, (wid, _, folder, stem) in zip(metadata['worlds'], WORLDS):
        for label in GAPS[wid]:
            release = next(r for r in world['releases'] if r['label'] == label)
            state = read_at(args.repos_root / folder, release['commit'], f'world/{stem}.studio.json')
            # Keep only the initial state, never top-level world/account metadata.
            state_text = json.dumps(state, ensure_ascii=False)
            asset_owners = set(re.findall(r'(?:user_content/|uploads/)(\d+)/', state_text))
            sections = redact(sections_of(state))
            fixture = {'world': wid, 'label': label, 'commit': release['commit'], 'sections': sections}
            text = json.dumps(fixture, ensure_ascii=False, separators=(',', ':'))
            for owner in asset_owners:
                text = text.replace(owner, 'public-asset-owner')
            data = text.encode()
            path = destination / f'{wid}-{label}.json.gz'
            path.write_bytes(gzip.compress(data, mtime=0))
            print(path.name, path.stat().st_size)


if __name__ == '__main__':
    main()
