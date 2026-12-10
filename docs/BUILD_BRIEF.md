# Build brief: Voyage Save Updater (first build)

## Goal

A static web page (GitHub Pages, no server) that lets a **player** bring their own Voyage save up to date with a newer
release of one of Dsar's worlds, without starting over. Requested by Dsar on 2026-12-10. A player asked for it the
same day: they have a 5,000-action MHA save and want the new updates.

Player flow:
1. In game, **Settings → Game → Save a Copy** (backup). The page says this first, plainly.
2. **Settings → Creator Tools → State Editor → All Sections**. Select all, copy, paste into the page. Also accept
   dropping/choosing a `.json` file, since 15 MB pastes are slow.
3. Pick the world (MHA: Your Story, Marvel-DC Combined, Astravael: Nexara) from a list, then the target release
   (default: latest). The page detects the release the save is on and says so.
4. Review a plain-language change report, then get the updated JSON to copy back (and as a file). Back in the State
   Editor, All Sections → select all → paste → Review changes → Save changes.

Everything runs **in the browser**. The save never leaves the player's machine. The only network requests are reads of
the public update repositories (raw.githubusercontent.com, pinned to release commit SHAs) and the page's own files.
Set a CSP that allows only that.

## It must work on all three Voyage environments

- **Production** (voyage.io): saves are heroesVersion 38, compatibilityRevision 7. That layout is documented in
  `docs/SAVE_FORMAT.md`, captured from a real save today.
- **Beta** (beta.voyage.io) and **alpha** (alpha.voyage.io): Voyage v39 (beta compatibility revision 4, alpha
  revision 3). Players open saves there when a save needs a newer engine.
- Read the save's `heroesVersion` and `compatibilityRevision`, then route to a **layout adapter**:
  - **v38:** implement it fully.
  - **v39:** build it from the wiki's machine-readable docs (below). Mark it "untested until a real v39 save sample is
    checked" in the UI and the code; Claude will capture real beta and alpha saves and test it.
  - **Unknown versions:** refuse with a clear message. Never guess.

## Sources to read (read-only; never copy secrets, account ids, save ids or private world ids into the repo)

- `docs/SAVE_FORMAT.md`: what a save looks like.
- **The three public update repositories**, local clones, read-only:
  - `E:/repos/Dsar-Voyage-MHA-Public-Update`
  - `E:/repos/Marvel-dc-combined-update-repo`
  - `E:/repos/Astravael-Nexara-update-repo`
  - Read each one's `README.md`, `UPDATE_GUIDE.md` (including "Saves on Voyage v38"), `MANIFEST.json`, `CHANGES.md`,
    `releases/*.hashes.json`, `releases/*.changes.md` and `tools/build_release.py` (how sections, entries and hashes
    are made). One commit per release; `git log` gives the release commits.
- **The hand updates Claude has done on real saves.** These are the lessons this tool must encode:
  - `C:/Users/Dsar/.claude/projects/C--Users-Dsar-Documents-Voyage-Projects-Astravael-Astravael---Nexara/memory/mha-save-update-procedure.md`
    (read-only).
  - Scripts:
    - `C:/Users/Dsar/AppData/Local/Temp/claude/ecb6843677f565e5/9b6a5cb8-5ac8-41e7-a826-177d3b73a21d/scratchpad/save_patch_ecs.js`
    - `C:/Users/Dsar/AppData/Local/Temp/claude/ecb6843677f565e5/9b6a5cb8-5ac8-41e7-a826-177d3b73a21d/scratchpad/save_patch_parties.js`
    - `E:/MHA_Dev_Build/mha/rebuild/p8/save_patch_parties.js`
- **Voyage Community Wiki**, local, read-only: `E:/repos/Backup-wiki-Voyage`.
  - Articles: `content/`. The v38 and v39 component and record schemas: `docs/api/{prod,beta,alpha}/`
    (`records/`, `schema.json`, `fields.json`, `limits.json`, `diff.json`, `voyage-bible.md`).
  - Use it for field names and limits. Do not copy its prose.

## Update rules (from the hand updates; keep them, and test each one)

1. **Detect the save's release.** Fingerprint the save's world-authored content against every release's
   `hashes.json` (normalize the save form to the release entry form first, the same way `build_release.py` hashes).
   Pick the best match and show the match rate. Low confidence → warn and require the player to choose.
2. **Three-way merge per entry:** BASE = the save's release, OURS = the save, THEIRS = the target release.
   - Entry unchanged in play (OURS == BASE): take THEIRS.
   - Entry new in THEIRS: add it.
   - Entry removed in THEIRS and unchanged in OURS: remove it. Changed in OURS: keep it and report.
   - Entry changed in play: field-level merge. Authored fields (text, info, instructions, conditions, effects, script)
     come from THEIRS. Runtime fields stay as the save has them: NPC `currentLocation`/`currentArea`/`status`/level/
     health/relationships, quest `status`, event `status`/`turnsActive`, `WorldLore` `gameTick`/`lastUsedTick`,
     player character and inventory, party state.
   - Report every conflict.
3. **Triggers:**
   - Runtime `entities.Trigger` copies follow their definition. Replace a runtime trigger only where it still matches
     BASE's definition (normalized).
   - **Add** triggers new in THEIRS, inserted in world order before the next world-order trigger present in the save
     (`Party.triggers` key order is run order).
   - **Never re-add a non-recurring trigger the save already consumed**: it fired (`engineState.triggerCount`) or was
     removed from the party after firing (present in BASE, absent from the save).
   - Keep per-world opt-out lists in a world rules file (e.g. MHA's Battle Trial lottery variants and level-cap
     one-shots); start with what the memory file names.
   - Update `entities.triggerDefinitions` too.
   - New runtime entities get a fresh unused 8-character id (`[A-Za-z0-9_-]`), never a name.
   - **Size check:** every trigger must stay ≤ 10,000 characters (JSON of the Trigger component without
     `definitionId` and `phase`). Block the output and explain if any exceeds it.
4. **Script storage (`Party.triggerWritable`)** is world-specific: read-only loader tables (MHA `L_p*`, `L_ev_*`,
   `EVY*` …) are refreshed from the release's loaders; player-written keys are kept. Put this in a per-world rules
   file (`worlds/<world>.rules.json`). Default for unknown keys: keep the save's value.
5. **Narrative events and quests** are keyed by generated ids in saves: map by `originId` (events) and quest name.
   Update definition fields, keep status.
6. **Location references inside save triggers can be LOCATION IDS, not names** (seen in crossover saves). Map
   names ↔ ids from the save's `entities.locations`. Areas stay names.
7. **Never rename or delete protected world entities**, and never move an area between locations: the State Editor
   refuses these and a refused save writes nothing. Report such changes as "needs a new game".
8. Owner saves follow the world draft for top-level settings. Players' saves are copies: update top-level
   settings sections (aiInstructions, storySettings, …) where the save equals BASE; otherwise merge or report.

## Engineering

- Plain HTML/CSS/JS (ES modules), no framework, no build step. The core engine lives in `src/core/` as pure functions
  (no DOM), so Node's built-in test runner (`node --test`) can test it.
- Handle 15–30 MB documents without freezing the page: use a Web Worker for parsing, merging and serializing, and
  show progress. Output must be valid JSON. Keep the save's key order and pretty-print as the State Editor does
  (2-space indent).
- `catalog.json` is generated by `tools/build_catalog.py`, run locally from the three clones. It holds the worlds,
  their releases (label, date, commit SHA, hashes path), and the raw.githubusercontent base URL. The page reads only
  catalog.json plus pinned raw files.
- Fetch only the entry files needed: the changed entries between BASE and THEIRS, per the hashes. Cache them in
  IndexedDB.
- **Tests** (`node --test`):
  - Build synthetic saves from older release world JSON (git history) in the v38 save layout from
    `docs/SAVE_FORMAT.md`.
  - Simulate play: move NPCs, mark events active, fire and remove some one-shot triggers, write storage keys, add an
    inventory item.
  - Update to the latest release and assert every rule above, for all three worlds and at least two release gaps each.
- **UI:**
  - Clear and calm, works at 390 px. Phones can't copy 15 MB, so say that a computer is needed.
  - Show plainly: which save release was detected, the counts per section, conflicts, what could not be updated, and
    the backup reminder.
  - Spelling: American English.
  - The design can follow the Voyage Community Wiki look (`E:/repos/Backup-wiki-Voyage/DESIGN.md`), but use its own
    name: "Voyage Save Updater · by Dsar". Add the "not affiliated with Voyage or Latitude" line.

## Limits on you

- Work only inside `E:/repos/Voyage-save-updater`. Everything else is read-only.
- No network calls to Voyage (no API, no website) and no browser automation.
- Do not push. Commit locally in sensible steps; Claude reviews and pushes.
- When done, write `docs/STATUS.md`:
  - what works, what is untested (v39 adapter), how to run the tests, and the test results;
  - every assumption you made about save fields you could not confirm from the sources.
