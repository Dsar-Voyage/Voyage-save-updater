# Historical public-world fixtures

These nine gzip-compressed snapshots were generated with `python tools/build_fixtures.py` from the reference repositories' committed `world/*.studio.json` files. They are initial world states, not private player saves. Each snapshot embeds its public source commit, release label, and normalized sections.

| World | Historical bases | Target |
| --- | --- | --- |
| MHA: Your Story | 11.18, 11.28 | 12.08 |
| Marvel-DC Combined | 11.28, 12.03 | 12.08 |
| Astravael: Nexara | 10.23, 12.03 | 12.06 |

`v39_9-projection.json` (plain JSON) is a trimmed, anonymized copy of a real Voyage 2.67 (heroesVersion 39, compatibilityRevision 9) State Editor All Sections save of a new MHA: Your Story game (2026-12-15): the same top-level layout, key order, record shapes and two-space formatting, with a few records per collection. Prose longer than 60 characters and scripts are replaced with fixture text, image links point at `https://images.aidungeon.com/fixture/<n>.png` (no account path), and player, party and user ids are replaced. It contains no private world id or account data.

Hosted URLs are replaced with inert `https://example.invalid/asset` strings, and account identifiers found in hosted asset paths are removed throughout the fixture. No top-level world identity, account information, private saves, or private scripts are included. Test helpers recompute hashes after redaction and construct v38 All Sections records, then simulate play. The catalog generator independently checks the original public trigger hashes before redaction.

Fixtures are committed so `node --test` requires neither the reference clones nor a network connection. Regeneration reads the clones and writes only inside this repository.
