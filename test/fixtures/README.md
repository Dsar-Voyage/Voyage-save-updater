# Historical public-world fixtures

These nine gzip-compressed snapshots were generated with `python tools/build_fixtures.py` from the reference repositories' committed `world/*.studio.json` files. They are initial world states, not private player saves. Each snapshot embeds its public source commit, release label, and normalized sections.

| World | Historical bases | Target |
| --- | --- | --- |
| MHA: Your Story | 11.18, 11.28 | 12.08 |
| Marvel-DC Combined | 11.28, 12.03 | 12.08 |
| Astravael: Nexara | 10.23, 12.03 | 12.06 |

Hosted URLs are replaced with inert `https://example.invalid/asset` strings, and account identifiers found in hosted asset paths are removed throughout the fixture. No top-level world identity, account information, private saves, or private scripts are included. Test helpers recompute hashes after redaction and construct v38 All Sections records, then simulate play. The catalog generator independently checks the original public trigger hashes before redaction.

Fixtures are committed so `node --test` requires neither the reference clones nor a network connection. Regeneration reads the clones and writes only inside this repository.
