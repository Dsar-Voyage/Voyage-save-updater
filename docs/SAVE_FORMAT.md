# What a Voyage save looks like in the State Editor (observed)

Captured on 2026-12-10 from a brand-new production save (voyage.io, heroesVersion 38, compatibilityRevision 7) of
"My Hero Academia: Your Story". The account **does not own** that world, so this is what any player sees.

## Where a player gets it

In game: **Settings → Creator Tools → State Editor**. The sidebar lists 56 sections plus **General values** and
**All Sections**. "All Sections" shows the whole save as one JSON document in an editable Monaco editor (not
read-only). A fresh MHA save is about **15.2 MB / 211,000 lines**. Changes are applied with **Review changes → Save
changes**. Earlier owner-side tests found:
- The editor session expires after about 35 minutes ("State editor session expired, close and reopen"). A failed save writes nothing.
- The editor refuses to rename or delete world entities ("cannot edit protected entity …").
- It refuses to move an area between locations ("Entity ID … is already owned by another collection").
- It refuses new entities without "an unused 8-character entity ID".
- Every trigger is validated at runtime: one trigger longer than 10,000 characters (measured without `definitionId` and `phase`) discards ALL trigger mutations of that phase.
- **Settings → Game → Save a Copy** makes a backup save first.

## Top level (one JSON object)

Plain keys: `heroesVersion` (38), `compatibilityRevision` (7), `gameConfig`, `chatLog`, `roomSettings`
`{difficulty, selectedGameMode}`, `partyId`, plus world settings copied in at game start: `narratorStyle`,
`successLevelSettings`, `death`, `endGame`, `relationshipStages`, `locationSettings`, `itemSettings`,
`combatSettings`, `otherSettings`, `progressionSettings`, `skillSettings`, `storySettings`,
`characterCreationMusic`, `gameplayMusicSettings`, `attributeSettings`, `nameFilterSettings`, `tipSettings`,
`characterCreationSettings`, `authorSeeds`, `characterArchetypes`, `locationArchetypes`, `regionArchetypes`,
`encounterElements`, `randomNames`, `aiInstructions`, `imagePromptConfiguration`, `imageModelSource`.

Entity collections are **flat keys with a dot in the name** (not nested): `"entities.parties"`,
`"entities.characters"`, `"entities.realms"`, `"entities.regions"`, `"entities.locations"`, `"entities.areas"`,
`"entities.factions"`, `"entities.npcs"`, `"entities.worldLore"`, `"entities.itemTypes"`, `"entities.npcTypes"`,
`"entities.resourceSettings"`, `"entities.skills"`, `"entities.abilities"`, `"entities.storyStarts"`,
`"entities.gameModes"`, `"entities.traits"`, `"entities.traitCategories"`, `"entities.premadeCharacters"`,
`"entities.quests"`, `"entities.questTriggers"`, `"entities.triggerDefinitions"`, `"entities.narrativeEvents"`,
`"entities.worldVoices"`, `"entities.InventoryItem"`, `"entities.UnlockedAbility"`, `"entities.Trigger"`.

Every collection is `{ <id>: { "id": <id>, "components": { <ComponentName>: {...}, "Template": {}?, "Order": {"order": n}? } } }`.

## Ids

- **Authored world records keep their NAME as id**, as in the world: regions ("Musutafu"), locations ("U.A. Academy"),
  areas ("Main Gate"), factions, npcs ("Izuku Midoriya", "Izuku Midoriya (Sports Festival)"), worldLore, itemTypes,
  npcTypes, resourceSettings ("health"), skills, abilities, storyStarts, gameModes, traits, traitCategories,
  triggerDefinitions ("Clock: native sync"), worldVoices.
- **Runtime copies get generated 8-character ids** (letters, digits, `-`, `_`): `entities.Trigger` (e.g. "CLyMcwE6"),
  quests, questTriggers, narrativeEvents, premadeCharacters, InventoryItem, UnlockedAbility, parties, characters.
  Owner-side tests (crossover saves) also saw generated ids for some locations, so never assume; map by name.

## Components seen (one sample each)

- `Party` (entities.parties, 1 record):
  - `triggers` `{runtimeTriggerId: true}`, whose key **order is run order** (1,081 in a fresh MHA save).
  - `engineState` `{ticks, prevTicks, seed, phase, triggerCount: {runtimeTriggerId: n}, abort}`.
  - `uiState`.
  - `partyState` `{currentLocation, currentRegion, currentRealm, currentLocationArea, day, timeOfDay, partyMembers, …}`.
  - `triggerWritable`: world script storage, e.g. MHA's `currentDay`, `EVY1` tables, `L_p*`, `L_ev_*`.
  - `gameSettings`, `systemResults`, `turnData`, `partyConfig` `{startingPlayer, storyStartId}`.
  - `quests` `{questId: true}`, plus `narrativeEvents` and `questTriggers` maps.
- `Trigger` (entities.Trigger): `{name, recurring, effects, script, conditions, definitionId}`. `definitionId` = the
  triggerDefinitions id (= trigger name); some runtime triggers run without one.
- `TriggerDefinition` (entities.triggerDefinitions): `{name, recurring, effects, script, conditions}` + `Template` + `Order`.
- `Quest`: `{name, questSource, questStatement, mainObjective, completionCondition, detailType, questLocation, questDesignBrief, conclusive, status, …}`.
- `QuestTrigger`: `{name: "__generated_quest_progress__/<quest name>", recurring, conditions, effects: [{type: "quest-progress", questId}], originId}`.
- `NarrativeEvent`: `{title, beats, targetTurns, onCompleteEffects, status, turnsActive, originId}`. `originId` = the world's event id.
- `NPC`: `{name, type, currentLocation, currentArea, gender, faction, level, tier, voiceTag, basicInfo, … 17 more}`.
  Runtime fields (`currentLocation`, `currentArea`, `status`, health, relationship) change during play.
- `Location` `{name, basicInfo, hiddenInfo, x, y, radius, region, complexityType, detailType, factions, …}`.
- `Area` `{name, description, paths, images}`; `Region`; `Realm`; `Faction`; `WorldLore` `{name, text, type, gameTick, lastUsedTick}`.
- `ItemDefinition` (itemTypes); `NPCType`; `Resource`; `Skill`; `Ability`; `StoryStart`; `GameMode`; `Trait`;
  `TraitCategory`; `PremadeCharacter`; `WorldVoice`.
- `InventoryItem` / `UnlockedAbility` (player-owned copies with `definitionId`); `PlayerCharacter` (entities.characters).

## How the world's update repositories map onto a save

The three public update repositories (`Dsar-Voyage-MHA-Public-Update`, `Marvel-dc-combined-update-repo`,
`Astravael-Nexara-update-repo`) hold every published release:
- `sections/<section>.json` and `entries/<section>/<entry>.json`, one file per entry.
- `releases/<label>.hashes.json` with a SHA-256 per section and per entry, plus `releases/<label>.changes.md`.
- `world/*.json` with the whole world. Each release is one commit; earlier releases are reached through git history.

Their section names use the world's layout (`triggerDefinitions`, `parties.quests`, `parties.questTriggers`,
`parties.narrativeEvents`, `npcs`, …). In a save the same content lives in the `entities.*` collections above (and
the runtime `entities.Trigger` copies of triggerDefinitions). See each repo's `UPDATE_GUIDE.md`, section "Saves on Voyage v38".

## Studio-style State Editor layout (2026-12-14)

Voyage's reorganized State Editor (beta 12-11, then production) can export the whole save with ONE entity table keyed
by entity id: `entities: { "<id>": { components: { Party | Realm | Region | NPC | Trigger | ... } } }` (records may
omit `id`). A player's file showed ids such as `5TF-nRV4`, `Japan`, `Musutafu`, `U.A. Campus`. The updater groups that
table into the collection layout by each record's main component (`Party` → parties, `PlayerCharacter` → characters,
world types as in `TYPES`, anything else under its own component name) and writes it back as one table: original keys
in their original order, new records appended, `id` stripped again when the original records had none. Per-section
copy is not offered for this layout (its sections are not collections); players paste or upload the whole save.

**Update 2026-12-16 (production 2.67.3):** the State Editor's **Download whole game state JSON** button still gives
this id-table layout, while the **All sections** JSON view (where players paste) shows the 39/9 projection. A downloaded
39/9 file (`heroesVersion` 39, `compatibilityRevision` >= 9, `entities` as an id table) is now converted on reading into
exactly the All sections layout (`downloadToProjection` in `src/core/json.js`), so it gets per-file paste rows and the
ID-lock guard like a pasted All sections save. Rules, read from a live TEST game whose converted download was
byte-identical to the editor's own All sections view (20.8 MB): each collection holds its records' main component in
stable order of the `Order` component; an NPC's `Order` is kept as `additionalFields` (last key); party runtime maps and a
player character's traits, unlocked abilities and inventory hold their records inline (those traits are not listed
under `traits`); premade characters are an array; `entities` keeps only unclaimed records. Before this fix a downloaded
file got no per-file rows, skipped the ID-lock guard, and could only be written back whole in the download layout, which
the All sections view does not accept (player report, MHA Discord 2026-12-16).

Generated quest-progress triggers display as **"Quest progress"** in that editor. They are matched by `originId`
(the release key `__generated_quest_progress__/<quest>`), else by `generatedFor` / the quest-progress effect's quest.
