# Build status — 2026-12-10

The first build is implemented. It runs as plain static HTML/CSS/ES modules with no dependencies or build step. No reference repository was modified, no Voyage network request or browser automation was used, and nothing was pushed.

## What works

- Backup-first player flow, All Sections paste or JSON file/drop input, world selection, latest-target default, release detection with match rates, required manual selection for low confidence, review report, and JSON copy/download.
- Three worlds and 35 pinned releases: MHA 24 (through 12.08), Marvel-DC 7 (through 12.08), Nexara 4 (through 12.06). `python tools/build_catalog.py` regenerates the catalog from the read-only local clones and verifies their original trigger hashes.
- v38/revision 7 layout, legacy-to-ECS release transitions, generated save IDs, events matched by originId, quests matched by name, typed location/reference translation, and existing key order.
- Three-way entry/field merges, explicit runtime-field retention, player character/inventory/chat/party-state retention, protected-name/deletion/area-ownership safeguards, and conflict reporting.
- Pristine-only runtime trigger replacement, consumed one-shot protection, MHA opt-outs, ordered new trigger insertion, definition updates, unused eight-character IDs, and an output-blocking 10,000-character size check excluding definitionId/phase.
- MHA JSON loader-table refresh and complete lazy-event chunk reconstruction. Unconfirmed/player storage keys remain unchanged. Scripts are never executed.
- Worker parsing/fingerprinting/merging/serialization with progress and cancellation; transferred UTF-8 exports; bounded report/JSON previews; full downloadable reports.
- Pinned public-file requests only, credential omission, redirect refusal, hash verification (including Python number spelling), IndexedDB public-file caching, and CSP. Saves are never uploaded or persisted.

## Tests and verification

Run from the repository root with Node 22 or newer:

```sh
node --test
```

Final run on Node **v24.19.0**: **29 passed, 0 failed, 0 skipped**, in **50.15 seconds**. This includes 28 behavioral tests and Node's support-module load check. No installation, network, or reference clone is required to run them.

Historical tests construct synthetic v38 saves from public world JSON read from Git history, then simulate 5,000 actions, moved/injured NPCs, active events, completed quests, consumed and customized triggers, storage writes, a player character, and an inventory item. All six comparisons passed:

| World | BASE | Target |
| --- | --- | --- |
| MHA | 11.18 | 12.08 |
| MHA | 11.28 | 12.08 |
| Marvel-DC | 11.28 | 12.08 |
| Marvel-DC | 12.03 | 12.08 |
| Nexara | 10.23 | 12.06 |
| Nexara | 12.03 | 12.06 |

Other coverage includes each merge rule, protected ownership/renames, generated location IDs, source-section aliases, independent name collisions, ID collisions/numeric-key ordering, trigger limits, version refusal, low-confidence fingerprints, both provisional v39 companion layouts, the actual browser worker's complete request/report/export protocol with mocked requests, IndexedDB cache verification/recovery, and a 30 MB worker document.

Additional checks passed: all JavaScript syntax checks, Python compilation of both generators, catalog generation/source trigger verification across all releases, staged Git whitespace checks, and local HTTP 200/MIME checks for the page, stylesheet, app, worker, catalog, and rules.

Fixtures contain public initial world state only. Hosted asset URLs and their account identifiers are removed, hashes are recomputed after redaction, and source commits are embedded for provenance. No real save, private world metadata, account data, or private reference script was copied into this repository.

## Untested

**v39 adapter: untested until a real v39 save sample is checked.** This warning appears in code and in the UI. Synthetic schema-based beta 39/4 and alpha 39/3 tests pass, but they do not establish real State Editor acceptance.

No real v38 save file was provided either; v38 tests use the observed layout documented in SAVE_FORMAT.md and synthetic saves derived from real public releases. Live State Editor acceptance, reload/play behavior, new template/entity acceptance, browser rendering at 390 px, real browser IndexedDB/clipboard permissions, and GitHub Pages hosting were not exercised. Browser automation and Voyage access were prohibited. The CSS contains the requested narrow-screen layout and the UI explicitly calls for a computer for large saves.

## Field assumptions and conservative choices

1. **v39 save envelope:** the wiki documents world components, not a captured All Sections save. The flat `entities.*` collections, Party component, trigger refs/counts/storage, generated quest/event IDs, and their runtime ownership maps are assumed to retain the v38 envelope. Unknown versions/revisions are refused rather than extrapolated.
2. **v39 companions:** Name.name, Description.text, Secrets.text, Discovery.initialKnown/hidden, SceneImages, FactionPresence.factionIds, PlacePaths.placeIds, NPCLevelRange, VisualTags.tags, CircleCollider2D.radius, and DetailGeneration fields follow the machine-readable wiki. Region.parentRealm, beta gridPosition, Location.parentRegion/entryAreaId, and Area.parentLocation use its documented fields. NPC/effect area references are mapped to area IDs on v39; v38 trigger areas stay names.
3. **v39 transforms:** new place records get empty Place/Transform components; existing transform z/rotation/scale/parent metadata and unknown components remain untouched. Only location x/y are authored. Alpha region coordinate changes cannot be confirmed and are reported as needing a new game. A new v39 location without an explicit entryAreaId uses its first published owned area. These new-record/default behaviors need real-save validation.
4. **New templates/entities:** new records use globally unused eight-character IDs, never display names. Source Template/Order components are copied where present; new trigger definitions get Template. The references demonstrate name-keyed trigger-template additions failing, but do not confirm generated-ID template additions succeed. This build creates fresh-ID templates to implement the brief's additions rule; that acceptance remains untested. New runtime triggers omit definitionId, as demonstrated in the hand-update notes; existing definitionId values remain intact.
5. **NPC runtime fields:** currentLocation/currentArea/status/level, hpCurrent/hpMax, health/maxHealth, stamina/resources, relationship/relationships/relationshipStage, inventory, experience, portraitUrlSource, and tick fields are kept when present. Several alternate health/relationship spellings were not individually confirmed; retaining them is conservative. New NPC status `""` and portraitUrlSource `"initialGameState"` come from the hand-update notes.
6. **Quest/event defaults:** new quests keep released status or default to `"hidden"`, and receive creationTick 0 if absent; this tick default is inferred from the schema, not a live runtime creation. New events use status `"inactive"`, turnsActive 0, and originId equal to the release key. New quest triggers use that key as originId. Existing status/ticks and Quest progress/objectives are retained; the interpretation of Quest.objectives as runtime progress is conservative and unconfirmed.
7. **Other runtime fields:** WorldLore.gameTick/lastUsedTick are confirmed save additions. Arc/Objective status, progress, creationTick, and completedTick are conservatively retained, though their real-save runtime shape was not captured. Player-only collections are never sourced from release data.
8. **Protection/ownership:** all existing world-definition records are treated as protected from removal and renaming. Runtime quests/events/quest triggers/arcs/objectives may be removed only when unchanged, including their runtime fields. Locations retain existing area ownership; v39 areas retain parentLocation. Independent name collisions keep the player's entry and report a conflict. Duplicate ambiguous names are refused; there is no guessed identity mapping.
9. **Storage:** only the MHA loader families and L_p/L_ev_/EVY key prefixes confirmed by the hand-update notes are classified read-only. Pack tables can be introduced; lazy-event strings refresh only when already materialized. Unrecognized loader syntax or incomplete chunks produce warnings and keep the affected storage. No read-only table family was confirmed for Marvel-DC or Nexara, so all their storage keys remain unchanged.
10. **Scripts/references:** typed references are translated through release/save IDs and names; script text is opaque and is never evaluated, globally name-replaced, or automatically shimmed. Existing custom/crossover shims that differ from BASE therefore remain with a conflict report. New or updated released scripts are used verbatim where the runtime copy is pristine. Compatibility of script-internal name checks with arbitrary crossover IDs cannot be established from the available save documentation and needs real-save testing.
11. **Settings/ownership:** no reliable player-vs-owner flag was supplied. All saves use the same BASE/OURS/THEIRS comparison: settings already matching THEIRS remain so, unchanged BASE fields update, and overlapping custom settings remain with a conflict report. No owner account or world identity is inferred.
12. **Fingerprint/limits:** trigger definitions and attached runtime copies are the release evidence, compared with every release's original entry hashes after reconstruction; consumed missing triggers do not count as mismatches. Confidence thresholds (10 comparable entries, 80% match, 1.5-point lead) are engineering choices. Size uses JavaScript JSON.stringify length after excluding definitionId/phase, matching the described runtime check; a real emoji-heavy boundary sample was not available.
13. **Publication dates:** an explicit manifest date is used where available. Blank dates use the label's month/day and commit year; that date is inferred, not independently verified publication time.

## Run and local commit handoff

Serve without a build step:

```sh
python -m http.server 8000
```

Open `http://localhost:8000`. The same files are ready for maintainer-controlled GitHub Pages hosting.

The environment explicitly mounts this checkout's **.git directory read-only**. Normal staging/committing failed with `Unable to create .git/index.lock: Permission denied`. No approval escalation was available. The original checkout's branch/index were therefore left unchanged.

Local commits were created on **codex/save-updater** in the separate metadata repository **.tmp/local-history**, with this directory as its working tree. They include implementation commit **11a2a82**, regression/verification commit **3b55662**, and the final status commit. The self-contained **voyage-save-updater.bundle** contains that complete local branch for Claude to import into a clean review checkout. The bundle and temporary metadata directory are ignored by Git. Inspect them with:

```sh
git --git-dir=.tmp/local-history --work-tree=. log --oneline -3
git bundle verify voyage-save-updater.bundle
```

Nothing was pushed or published.
