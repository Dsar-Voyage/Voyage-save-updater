# Build status - 2026-12-15 (Voyage 2.67 / 39/9 support)

The first build and both real-save fix rounds are implemented. It runs as plain static HTML/CSS/ES modules with no dependencies or build step. No reference repository was modified, no Voyage network request or browser automation was used, and nothing was committed or pushed in this round.

## What works

- Backup-first player flow, reliable All Sections Download JSON guidance, JSON file/drop or paste input, world selection, latest-target default, release detection with match rates, required manual selection for low confidence, and review report. Step 3 offers Copy and Download for every actually changed State Editor section. Drafts stay across sections; Review changes -> Save changes is done once. Whole-save download remains available; whole-save copy is offered through 5 MiB, an engineering threshold rather than a confirmed browser limit.
- Four worlds and 42 pinned releases: MHA 26 (through 12.15; 12.11 was never published), Marvel-DC 8 (12.14 held until its public repo is pushed; see NOT_YET_PUBLISHED in tools/build_catalog.py), Nexara 6 (through 12.14), Turns Out I Was Reborn into a Fantasy World 2 (10.23, 12.11). `python tools/build_catalog.py` regenerates the catalog from the read-only local clones and verifies their original trigger hashes.
- 2026-12-15: Voyage 2.67 saves (heroesVersion 39, compatibilityRevision 9; production since 2026-12-15) are supported. See "Voyage 2.67 (39/9) saves" below for what this format can and cannot carry.
- Studio-style id-table saves (one `entities` table keyed by id, 2026-12-14) and "Quest progress" display names on generated quest triggers.
- v38/revision 7 layout, legacy-to-ECS release transitions, generated save IDs, events matched by originId, quests matched by name, typed location/reference translation, and existing key order.
- Three-way entry/field merges, explicit runtime-field retention, player character/inventory/chat/party-state retention, protected-name/deletion/area-ownership safeguards, and conflict reporting.
- Pristine-only runtime trigger replacement, consumed one-shot protection, MHA opt-outs, ordered new trigger insertion, definition updates, unused eight-character IDs, and an output-blocking 10,000-character size check excluding definitionId/phase.
- MHA JSON loader-table refresh and complete lazy-event chunk reconstruction. Unconfirmed/player storage keys remain unchanged. Scripts are never executed.
- Worker parsing/fingerprinting/merging/serialization with progress and cancellation; transferred UTF-8 exports; bounded report/JSON previews; full downloadable reports.
- Pinned public-file requests only, credential omission, redirect refusal, hash verification (including Python number spelling), IndexedDB public-file caching, and CSP. Saves are never uploaded or persisted.

## Voyage 2.67 (39/9) saves

### What a real 39/9 save looks like

Checked on a real production save (MHA: Your Story TEST world, new singleplayer game, three turns), read from Settings -> Creator Tools -> State Editor -> All Sections (JSON view; 17.9 MB). It is a new layout, not the v38 one with v39 components:

- Every collection is a plain top-level key: `parties`, `characters`, `realms`, `regions`, `locations`, `sceneObjects`, `areas`, `factions`, `npcs`, `worldLore`, ... `triggerDefinitions`, `worldVoices`. `entities` is present and empty. There are no `entities.*` keys.
- Each record is keyed by its id and holds **only the data of its main component**: no `id`, no `components` envelope, no Template/Order, and none of the v39 shared components (Name, Description, Discovery, Secrets, SceneImages, DetailGeneration, Place, Transform, CircleCollider2D, PlacePaths, FactionPresence, NPCLevelRange). Every record equals the main component of the same id in a v39 world read. So a region is `{gridPosition, parentRealm}`, a location `{entryAreaId, parentRegion}`, an area `{parentLocation}`, a lore entry `{type: "worldLore"}`, a skill `{attribute, type}`, an event has no title.
- Party records hold their runtime records inline: `triggers`, `quests`, `questTriggers`, `narrativeEvents` and `arcs` map id -> record data (in v38 they were `true` refs plus separate collections).
- `premadeCharacters` is an array of `{id, ...data}`. `characters` holds the player character data (inventory, unlocked abilities inline).
- Every trigger and trigger definition has a `script` field (`""` when there is none; v38 releases omit it). Every runtime trigger has `definitionId`; every runtime quest has `definitionId` (equal to its originId). `engineState.triggerCount` is keyed by runtime trigger id.
- Unexpected: 156 trigger definitions have no runtime copy in the party (play removed them, for example the other class's and other Paths' triggers).

### How the updater handles it

1. `parseSave` reads this layout into the internal flat records layout (`entities.<collection>` with `{id, components: {Main: data}}`, party runtime records as refs); `restoreShape` writes it back. Reading and writing back the real save gives byte-identical text.
2. `mergeSave` converts the 39/9 records to the v38/7 shape (`src/core/v39.js`, ported from the tested world converters: MHA `v39io.py` down()/up() and Frieren `to_v39.py` convert_entities(full=True)), runs the unchanged v38 merge, and converts back. A record the merge did not change comes back exactly as the save had it; a changed one is rebuilt on top of the save's own copy (its key order kept). Saves that do carry the v39 components are handled by the same code (tested on synthetic records and, outside the repository, on a real 39/9 world read: identity and rebuild both exact, apart from adding the required empty WorldLore role to lore records that lacked it).
3. Because the State Editor save has no place for them, release changes to the **names, descriptions, secrets, discovery state and images** of realms, regions, locations, areas, factions, lore, skills, resources, trait categories and voices (and event titles) are not written. They are reported once per section under "Needs a new game". New records of those kinds are not added (they would have no name or text) and are reported too. Their main-component fields (for example region gridPosition, location parentRegion, trait-category trait lists, resource values, voice settings) do update.
4. New narrative events are added (everything but the title) with a warning. New NPCs, quests, triggers, abilities, traits, items and other records are added as in v38. New runtime triggers get `definitionId` (the new definition's id) and new trigger records get `script: ""`; new runtime quests get `definitionId`. Runtime trigger comparisons ignore the empty script.
5. Generic fix found with the real save: a trigger whose definition the save already has, but whose runtime copy play removed, is no longer re-added.
6. Section exports for 39/9 saves use the save's own keys (`parties`, `triggerDefinitions`, ...). The command-line tool uses the same rule.
7. Found by the live paste-back (below): in 2.67 **trigger definitions name quests and events by their definition keys** (a quest's definitionId, which is its name; an event's release key such as `b1_monoma_provocation`), while runtime triggers use the party's runtime ids. The v38 merge had translated definition conditions to runtime ids; for 39/9 definitions it now keeps the release keys (runtime copies still get runtime ids). In the real save all 48 definition quest references use definition keys and all 48 runtime ones use runtime ids.
8. Also found by the paste-back, and fixed for every format: trait lists (`traits` in trait categories and their subcategories) are now translated like other references, so a trait added in Studio with a generated id (for example "Black Hole Quirk" in the TEST world) keeps that id. Before, the release's trait name replaced it, and the State Editor refused the save: "IDs cannot be edited. Use the named dropdown in Form to change a reference."

### Real-update results (private save, kept outside the repository)

Detection: 12.15 and 12.14 tie at 87.6% (958/1094), low confidence; the TEST world is a newer draft than any catalog release, so these runs use explicit starting releases. All runs used live pinned GitHub fetches with hash checks.

| Run | Added / updated / kept entry actions | Conflicts | Needs a new game | Warnings | Changed sections |
| --- | --- | ---: | ---: | ---: | --- |
| 12.15 -> 12.15 (merge only) | no record changes | 0 | 0 | 1 | only the MHA loader tables in triggerWritable (refreshed to the release) |
| 12.14 -> 12.15 | 6 definitions updated, 6 runtime triggers kept, 15 loader tables refreshed | 12 | 1 (NPC image summary) | 1 (the 2.67 note) | parties, triggerDefinitions |
| 12.08 -> 12.15 | 6 definitions updated, 19 runtime triggers kept, 15 loader tables | 25 | 7 (4 image summaries, 1 area ownership, lore 2 and locations 1 text changes) | 1 | parties, triggerDefinitions |
| 11.18 -> 12.15 | 5 runtime triggers and 15 definitions updated, 23 runtime triggers kept, 1 new trait category held back, 15 loader tables | 31 | 60 (50 area ownerships kept, 4 image summaries, text changes: locations 50, lore 3, regions 2, events 2, trait categories 1; 1 held-back entry) | 1 | parties, triggerDefinitions |

(Counts after fixes 7 and 8. Before them, 12.08 had one more definition "update" and conflict, and 11.18 had 19 definitions, 1 trait category and 52 conflicts: the extra changes were the wrong quest/event id translations and the trait-id rename.)

Conflicts are runtime triggers/definitions that differ from the chosen starting release (the TEST world's own image uploads and newer scripts); the save's copy is kept as usual. In every run: version 39/9, the same top-level keys in the same order, chatLog, characters, gameConfig, roomSettings, entities, sceneObjects unchanged; in the party engineState, uiState, partyState, gameSettings, systemResults, turnData, partyConfig, quests, questTriggers, narrativeEvents and arcs unchanged; runtime trigger order kept; every changed runtime trigger kept its definitionId and script field; all NPC runtime fields unchanged; 623 image URLs before and after, none new, none lost; no record gained a v38 field (name, basicInfo, realm, x/y).

### Live paste-back (verified)

The 11.18 -> 12.15 output was pasted back into the same singleplayer TEST game, the way a player would: Settings -> Creator Tools -> State Editor -> All Sections -> JSON view, the whole updated save in place of the editor text, then Review changes -> Save changes.

- First attempt: refused before saving with "Fix invalid values before saving" / "IDs cannot be edited. Use the named dropdown in Form to change a reference." Cause: the trait-id rename (fix 8). The wrong definition quest/event references (fix 7) were found in the same check and fixed with it.
- With both fixes: Review changes listed **35 changes across 1 section** (the 15 definition scripts, 5 runtime trigger scripts and 15 loader tables; the editor labels them as ECS paths such as "Entities > Place Light: U.A. 1 > Components > TriggerDefinition > Script"). Save changes was accepted.
- After a full page reload the game loaded at the same turn, with the same character (stamina 194/200) and chat history. The State Editor showed heroesVersion 39 / compatibilityRevision 9, and its triggerDefinitions, party triggers and loader tables were byte-for-byte the updater's output. chatLog, characters, npcs, quests and partyState were unchanged.
- Three more turns played normally (turns 4-6; the Quirk assessment trigger chain advanced to "test four of eight"). Creator Tools -> Logs over all turns shows only the known MHA loader timeouts ("Pack: load N ... Script execution budget exhausted" / "N skipped (timeout)"), the same kind already logged on turns 2-3 before the paste, plus one pre-paste "Record Guard ... Isolate was disposed". There were no other script errors.

Still not verified live: a paste that **adds** records in this layout (a new NPC, quest, event or trigger with only its main component). The paste-back run had no additions, because the TEST world is newer than the releases. Per-section pasting in the 2.67 State Editor (sections grouped as Map, Story, Party State...) is also not verified; the whole-save All Sections paste is.

## Fix round 2 and real-save verification

Image fields and array items on images.aidungeon.com and latitude-standard-pull-zone-1.b-cdn.net retain their existing save values, including links removed upstream. A new URL is allowed only if it already occurs elsewhere in the input; otherwise the existing value is kept or the new field/item is omitted. This covers nested images, typed trigger effects, companion components, settings and storage. Removed image-bearing runtime records retain their complete shape and party attachments; removed image-bearing effect items retain their discriminator and other fields. Only whole URL values are interpreted; scripts and prose are untouched. The report emits exactly one “New art arrives only in a new game” notice per affected section.

All addable collections were audited against the real input, including those without additions in this particular update. New records inherit Template when every existing definition has it. Collections whose existing definitions all have Order receive consecutive numbers after the highest existing order, overriding released order numbers that could overlap the save. Player-owned trait copies are excluded when inferring definition structure. The observed structures/defaults are:

| Collections | Structure/defaults for additions |
| --- | --- |
| worldLore | WorldLore.type `worldLore`, gameTick 0, lastUsedTick 0; Order after the existing maximum, also when the input has no lore |
| realms, regions, locations, factions, npcs | Order when universally present in the input |
| itemTypes, npcTypes, resourceSettings, skills, abilities, storyStarts, gameModes, traits (definitions), traitCategories, premadeCharacters, triggerDefinitions, worldVoices | Template and Order when universally present in the input; new trigger definitions also retain the existing explicit Template fallback |
| areas | No universal extra component or runtime field was missing |
| narrativeEvents | Inactive status, turnsActive 0, originId from the release key; no universal extra component |
| Trigger | No universal extra component; new runtime copies continue to omit definitionId |
| quests | Missing status defaults to hidden; missing creationTick uses the input's uniform default (-1 in the real sample, also the fallback); contentOrigin uses its uniform default (authored, also the fallback); originId uses the release key |
| questTriggers | originId from the release key; when every existing generatedFor.kind is quest and the new effects identify one quest-progress quest, generatedFor becomes `{kind: "quest", id: <translated quest ID>}` |
| arcs, objectives | No real-save sample; existing conservative runtime retention continues, with Template/Order inferred only when samples support them |

New NPCs retain the prior defaults of empty status and portraitUrlSource initialGameState. Quest origin/content metadata and QuestTrigger.generatedFor are now retained on existing records. No played NPC health/level/location, quest progress, event state, or record-specific companion data is copied into a new record.

In the actual replay, the two new WorldLore records received all three fields and consecutive Order values. Order was also added to three new factions, one new story start, and 125 new trigger definitions; the story start also received Template. The two new areas, eleven new events, and 125 new runtime triggers had no other missing universal runtime field/component. Synthetic coverage also exercises additions to every supported collection and an empty lore collection.

Entries independently introduced in the save and release now report nothing when their normalized authored values already match. Abilities referenced by trait arrays are translated from release names to save IDs before comparison; two remaining apparent trait differences were this reference representation, not content changes. Runtime trigger copies already at the target are also quiet. Actual differences still produce conflicts.

The private v38/7 MHA 11.16 -> 12.08 replay wrote the external out2.json and report2.json. Detection is unchanged: 98.1% (939/957) for 11.16 versus 97.1% (929/957) for 11.15, requiring manual selection. The final report has **269 added, 1,286 updated, 0 removed, 0 kept, 5 field conflicts, 22 needs-new-game notices, 0 warnings and 0 blockers**. The 22 notices comprise 17 protected changes and five image summaries. Ability and trait conflicts are both zero. There are **15 actual changed top-level sections**, with names, UTF-8 export sizes and logical report counts in the external SUMMARY2.md. Per-section exports contain each section's value, without an All Sections wrapper, pretty-printed with two spaces and serialized in the worker.

Independent checks of the final serialized output passed:

- No new URL occurs anywhere in the output, including scripts/prose. All 2,374 existing image-valued fields/items are unchanged; the input has 1,144 distinct image URLs. New unapproved image values are absent.
- Version/revision, player characters, inventory, unlocked/custom abilities, chat, full partyState and full engineState (including trigger counts) are unchanged. All 15 player-owned trait copies are unchanged.
- All 336 areas have one owner and unique composite identities; all 334 original ownerships are unchanged.
- All 839 runtime triggers and 1,082 definitions are strictly below 10,000 characters after excluding definitionId/phase; maximum 9,991 in each collection.
- All 4,910 original protected definition records retain IDs and names; together with the 15 untouched trait copies, this covers the same 4,925 records checked in round 1. A fresh audit of the pinned published world found all 5,028 checked target protected records/embedded areas present, retaining played names where necessary.
- Every added ID is an unused eight-character entity ID. New records have all components shared by existing definitions; new Order values are distinct and exceed the prior section maximum. Both new lore records have the required runtime shape.

**Network limitation:** the direct driver command was attempted again and public GitHub fetches were refused in this sandbox. The unmodified external driver then ran with an in-memory fetch replacement serving the exact catalog-pinned Git blobs from the read-only public clone. Its normal fetchPinned checks verified all 24 manifests and 2,243 release files. The final replay took 5.1 seconds and wrote 16,805,820 JSON characters (16,820,973 UTF-8 bytes). Live GitHub transport remains unverified here. No private save content or fragments were copied into the repository.

## Fix round 1 (historical results)

- Areas use the composite (owning location name, area name) identity. v38 ownership comes from Location.areas; provisional v39 ownership comes from Area.parentLocation. Generated location IDs still match by location name. Composite identities drive matching, ID reservations, ownership protection, paths, story-start area lists and v39 typed references. New areas reserve IDs before paths and other forward references are translated. Actual duplicate composites, missing/multiple owners and ambiguous unscoped references require manual review.
- Standalone release area records also resolve generated release keys inside their owning location. This matters to Marvel-DC's historical updates. Existing area ownership is retained even when a target omits the entire area map.
- The private MHA save's other duplicate display names were 13 NPC groups (27 records) and 15 trait groups (30 records). NPCs have distinct stable release keys despite played display-name changes; exact keys take precedence, with only unique-name fallback. Trait duplicates are 15 player-owned copies linked to templates by definitionId; those copies are excluded from definition indexes and remain unchanged. No other duplicate name/title groups were found in its collections, and no other parent-scoped definition section was identified.
- Release indexes retain distinct source keys, so duplicate display names cannot overwrite descriptors. Key changes between legacy and ECS releases still have a unique-name fallback.
- Worker errors clear the busy status text and restore controls. A Node DOM/Worker mock tests both worker error messages and worker-runtime errors without browser automation.

The private v38/revision 7 MHA 11.16 -> 12.08 run completed and wrote the requested external output/report. Detection remains 98.1% (939/957) for 11.16 versus 97.1% (929/957) for 11.15, correctly requiring manual release selection. The report contains 269 added, 1,472 updated, 0 removed and 154 kept entry actions, 190 field conflicts, 17 changes needing a new game, 0 warnings and 0 blockers. Per-section counts are in the requested external SUMMARY.md.

Independent checks of the serialized output passed: version/revision, player characters, inventory, unlocked/custom abilities, chat, full partyState and full engineState (including trigger counts) are unchanged; all 15 player-owned trait copies are unchanged. All 336 areas have one owner, and all 334 existing owners are unchanged. All 839 runtime triggers and 1,082 definitions are strictly below 10,000 characters excluding definitionId/phase (maximum 9,991). All 4,925 original protected/definition records retain IDs and names; all 5,013 checked target protected entries/embedded areas are present, preserving played names where the release would rename them. No private save data or fragments were copied into the repository.

**Network limitation:** the exact direct driver command was attempted, but this sandbox refused GitHub network access with EACCES. The unmodified driver then ran with an in-memory fetch replacement serving the exact catalog-pinned Git blobs from the read-only local public clone. Its normal fetchPinned hash verification stayed enabled for all 24 manifests and 2,243 release files. The final replay took 6.7 seconds and wrote 16,799,291 JSON characters. This establishes the real-save merge and integrity checks; a new live GitHub transport run remains unverified here. No Voyage request or browser automation was used.

## Tests and verification

Run from the repository root with Node 22 or newer:

```sh
node --test
```

2026-12-15 (39/9 live paste-back fixes) on Node **v24.19.0**: **58 passed, 0 failed, 0 skipped**, including six 39/9 tests (the sixth: definitions keep quest/event keys while runtime copies get runtime ids, and trait lists keep a generated trait id). Earlier the same day: 57 passed, including five 39/9 tests in `test/v39_9.test.js` (projection read/write identity, the lossless down/up and no-change merge round trip, a merge with updates/additions/held-back records on the real-save fixture, and exact rebuilds of full-component v39 records). Round-2 verification: 43 passed, 0 failed, 0 skipped, in 82.91 seconds. No installation, network, or reference clone is required to run them.

Historical tests construct synthetic v38 saves from public world JSON read from Git history, then simulate 5,000 actions, moved/injured NPCs, active events, completed quests, consumed and customized triggers, storage writes, a player character, and an inventory item. All six comparisons passed:

| World | BASE | Target |
| --- | --- | --- |
| MHA | 11.18 | 12.08 |
| MHA | 11.28 | 12.08 |
| Marvel-DC | 11.28 | 12.08 |
| Marvel-DC | 12.03 | 12.08 |
| Nexara | 10.23 | 12.06 |
| Nexara | 12.03 | 12.06 |

New synthetic coverage includes duplicate areas in v38/7 and both provisional v39 layouts through detection, merge and serialized output; generated location/release area IDs; forward paths and new locations; composite ambiguity/protection; omitted ownership maps; duplicate NPC display names and protected played names; player-owned trait copies; and worker-error UI recovery. Other coverage includes each merge rule, protected ownership/renames, generated location IDs, source-section aliases, independent name collisions, ID collisions/numeric-key ordering, trigger limits, version refusal, low-confidence fingerprints, both provisional v39 companion layouts, the actual browser worker's complete request/report/export protocol with mocked requests, IndexedDB cache verification/recovery, and a 30 MB worker document.

Round-2 synthetic regressions cover image retention/omission and aggregated notices, valid record/effect shape and party attachments when image-bearing content is removed upstream, required new-record defaults/components across every addable collection, lore without existing samples, equal independent additions with generated ability references, and genuine conflicting additions. The worker test verifies exactly the changed section names and round-trips every individual export against the whole result. The DOM/Worker mock checks review gating, section copying/downloading, small-save fallback, and clearing exports on input changes. No browser automation was used.

This round also passed JavaScript syntax checks for all 22 source/support/test modules and git diff --check. The prior first build additionally verified Python compilation of both generators, catalog generation/source trigger hashes across all releases, and local HTTP 200/MIME responses for the static assets. Those unchanged generators and serving checks were not repeated in this fix round.

Fixtures contain public initial world state only. Hosted asset URLs and their account identifiers are removed, hashes are recomputed after redaction, and source commits are embedded for provenance. No real save, private world metadata, account data, or private reference script was copied into this repository.

## Untested

**39/9 (production) is checked against a real save, and a pasted-back update was accepted by a live game and played on** (see above). Live acceptance of added records in this layout is not yet verified. **The beta 39/4 and alpha 39/3 adapters remain untested until a real save of those revisions is checked.** That warning appears in code and in the UI for them. Synthetic schema-based 39/4 and 39/3 tests pass, but they do not establish real State Editor acceptance.

A private real v38 save has now been checked as described above. The user reports that round-1 output saved, reloaded and played after two manual corrections (image links and lore runtime shape), using section-by-section pasting. Round-2 output has passed the offline audit but has not itself been pasted into live Voyage. Real browser rendering at 390 px, IndexedDB/clipboard permissions, and GitHub Pages hosting remain untested. Browser automation and Voyage access were prohibited. The CSS contains the requested narrow-screen layout and the UI explicitly calls for a computer for large saves.

## Field assumptions and conservative choices

1. **v39 save envelope:** the wiki documents world components, not a captured All Sections save. The flat `entities.*` collections, Party component, trigger refs/counts/storage, generated quest/event IDs, and their runtime ownership maps are assumed to retain the v38 envelope. Unknown versions/revisions are refused rather than extrapolated.
2. **v39 companions:** Name.name, Description.text, Secrets.text, Discovery.initialKnown/hidden, SceneImages, FactionPresence.factionIds, PlacePaths.placeIds, NPCLevelRange, VisualTags.tags, CircleCollider2D.radius, and DetailGeneration fields follow the machine-readable wiki. Region.parentRealm, beta gridPosition, Location.parentRegion/entryAreaId, and Area.parentLocation use its documented fields. NPC/effect area references are mapped to area IDs on v39; v38 trigger areas stay names.
3. **v39 transforms:** new place records get empty Place/Transform components; existing transform z/rotation/scale/parent metadata and unknown components remain untouched. Only location x/y are authored. Alpha region coordinate changes cannot be confirmed and are reported as needing a new game. A new v39 location without an explicit entryAreaId uses its first published owned area. These new-record/default behaviors need real-save validation.
4. **New templates/entities:** new records use globally unused eight-character IDs, never display names. Source Template/Order components are retained unless an observed universal structure supplies missing Template or requires Order after the save's maximum; new lore always gets Order and new trigger definitions get Template. No unknown companion's record-specific contents are inferred. New runtime triggers omit definitionId, as demonstrated in the hand-update notes; existing definitionId values remain intact. The user-reported corrected round-1 save accepted these generated-ID additions; round-2 output still needs its own live acceptance check.
5. **NPC runtime fields:** currentLocation/currentArea/status/level, hpCurrent/hpMax, health/maxHealth, stamina/resources, relationship/relationships/relationshipStage, inventory, experience, portraitUrlSource, and tick fields are kept when present. Several alternate health/relationship spellings were not individually confirmed; retaining them is conservative. New NPC status `""` and portraitUrlSource `"initialGameState"` come from the hand-update notes.
6. **Quest/event defaults:** new quests keep released status or default to `"hidden"`; missing creationTick uses the uniform input value, falling back to -1, as observed in every real-save quest. Missing contentOrigin similarly uses the uniform input value or authored; missing originId uses the release key (the real quests' originId values match their released names). New events use status `"inactive"`, turnsActive 0, and the release key for originId. New quest triggers use that key as originId and derive generatedFor only from a unique translated quest-progress reference when every existing sample supports kind quest. These new quest/quest-trigger defaults are regression-tested but this replay added neither, so live acceptance of those additions remains untested. Existing status/ticks, origin metadata and Quest progress/objectives are retained; the interpretation of Quest.objectives as runtime progress is conservative and unconfirmed.
7. **Other runtime fields:** WorldLore.type worldLore, gameTick 0 and lastUsedTick 0 are confirmed required new-record defaults; existing values remain unchanged. Arc/Objective status, progress, creationTick, and completedTick are conservatively retained, though their real-save runtime shape was not captured. Player-only collections are never sourced from release data.
8. **Protection/ownership:** all existing world-definition records remain protected from removal and renaming. Runtime quests/events/quest triggers/arcs/objectives may be removed only when unchanged, including runtime fields, and without existing image links. Image-bearing runtime records/triggers remain complete and attached to preserve their links. Area identity is location-scoped, and existing ownership is preserved. Location names must be unambiguous. NPC release keys distinguish duplicate played names; ambiguous name-only fallback is refused. Trait records with definitionId are treated as player-owned copies, based on the real v38 sample; this distinction still requires a real v39 sample. Independent additions with the same scoped identity keep the save entry and report a conflict only when normalized authored values differ. A nested release that removes a name from one location and newly introduces it under another is conservatively treated as an attempted move. Unchanged standalone area owners may be inferred from the save when their location file was not fetched.
9. **Storage:** only the MHA loader families and L_p/L_ev_/EVY key prefixes confirmed by the hand-update notes are classified read-only. Pack tables can be introduced; lazy-event strings refresh only when already materialized. Unrecognized loader syntax or incomplete chunks produce warnings and keep the affected storage. No read-only table family was confirmed for Marvel-DC or Nexara, so all their storage keys remain unchanged.
10. **Scripts/references:** typed references are translated through release/save IDs and names; script text is opaque and is never evaluated, globally name-replaced, or automatically shimmed. Existing custom/crossover shims that differ from BASE therefore remain with a conflict report. New or updated released scripts are used verbatim where the runtime copy is pristine. Compatibility of script-internal name checks with arbitrary crossover IDs cannot be established from the available save documentation and needs real-save testing.
11. **Settings/ownership:** no reliable player-vs-owner flag was supplied. All saves use the same BASE/OURS/THEIRS comparison: settings already matching THEIRS remain so, unchanged BASE fields update, and overlapping custom settings remain with a conflict report. No owner account or world identity is inferred.
12. **Fingerprint/limits:** trigger definitions and attached runtime copies are the release evidence, compared with every release's original entry hashes after reconstruction; consumed missing triggers do not count as mismatches. Confidence thresholds (10 comparable entries, 80% match, 1.5-point lead) are engineering choices. Size uses JavaScript JSON.stringify length after excluding definitionId/phase, matching the described runtime check; a real emoji-heavy boundary sample was not available.
13. **Publication dates:** an explicit manifest date is used where available. Blank dates use the label's month/day and commit year; that date is inferred, not independently verified publication time.

## Run and review handoff

Serve without a build step:

```sh
python -m http.server 8000
```

Open `http://localhost:8000`. The same files are ready for maintainer-controlled GitHub Pages hosting.

Fix round 2 changes are deliberately **uncommitted and unstaged** for Claude's review. No commit, push, publication, reference-clone mutation or private-data repository copy was made during this round. The prior first-build local-history repository/bundle remains an older handoff artifact and does not contain these changes. The requested external outputs are out2.json, report2.json and SUMMARY2.md under E:/repos/vsu_work/realsave/.
