# Historical public-world fixtures

These nine gzip-compressed snapshots were generated with `python tools/build_fixtures.py` from the reference repositories' committed `world/*.studio.json` files. They are initial world states, not private player saves. Each snapshot embeds its public source commit, release label, and normalized sections.

| World | Historical bases | Target |
| --- | --- | --- |
| MHA: Your Story | 11.18, 11.28 | 12.08 |
| Marvel-DC Combined | 11.28, 12.03 | 12.08 |
| Astravael: Nexara | 10.23, 12.03 | 12.06 |

`v39_9-projection.json` (plain JSON) is a trimmed, anonymized copy of a real Voyage 2.67 (heroesVersion 39, compatibilityRevision 9) State Editor All Sections save of a new MHA: Your Story game (2026-12-15): the same top-level layout, key order, record shapes and two-space formatting, with a few records per collection. Prose longer than 60 characters and scripts are replaced with fixture text, image links point at `https://images.aidungeon.com/fixture/<n>.png` (no account path), and player, party and user ids are replaced. It contains no private world id or account data.

`v39_9-release.json` (plain JSON) is a trimmed, anonymized v39/9 **release**: the 39 records whose ids the projection save fixture uses (realm, regions, locations, areas, factions, lore, skills, resources, trait categories, voices, NPCs, item and NPC types, trigger definitions, quests, events), each as a 2.67 world GET writes it (role component plus Name, Description, Discovery, Secrets, SceneImages, Place, Transform, CircleCollider2D, PlacePaths, FactionPresence, NPCLevelRange, Template, Order), under `v39`, and the same records converted to v38 by the independent Python converter (MHA `v39io.down`, without its reference fill; empty scripts dropped as v38 releases have them) under `v38`. Component layout and place data (positions, radii, discovery, detail types, paths, faction presence) come from a real 39/9 world GET (MHA: Your Story TEST copy, 2026-12-15); role components come from the projection save fixture minus runtime fields; descriptions and secrets are `Fixture description <n>.` / `Fixture secret <n>.`; image links are `https://images.aidungeon.com/fixture/r<n>.png`; paths and faction lists keep only ids inside the fixture. It holds no world id, account path or private text. The generator (`make_release_fixture.py`) reads the private world GET and stays outside the repository.

Hosted URLs are replaced with inert `https://example.invalid/asset` strings, and account identifiers found in hosted asset paths are removed throughout the fixture. No top-level world identity, account information, private saves, or private scripts are included. Test helpers recompute hashes after redaction and construct v38 All Sections records, then simulate play. The catalog generator independently checks the original public trigger hashes before redaction.

Fixtures are committed so `node --test` requires neither the reference clones nor a network connection. Regeneration reads the clones and writes only inside this repository.
