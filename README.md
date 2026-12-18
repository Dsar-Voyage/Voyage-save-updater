# Voyage Save Updater · by Dsar

A static, browser-only updater for MHA: Your Story, Marvel-DC Combined, Astravael: Nexara, Turns Out I Was Reborn into a Fantasy World, and Frieren: Beyond Journey's End - Your Story. It merges published world changes into a player's All Sections save while retaining play state. No server, dependencies, framework, or build step.

## Run

From this directory:

```sh
python -m http.server 8000
```

Open `http://localhost:8000`. Opening `index.html` directly as a file will not load ES modules or the worker. GitHub Pages can serve this directory unchanged; publishing is left to the maintainer.

Make a backup in **Settings → Game → Save a Copy**, then press **Download whole game state JSON** at the top of the State Editor. Choose the world and open that file in the updater. Check the detected release, choose a target, and review the report. Since Voyage 2.67.3 (December 15, 2026) the State Editor is a Studio-style file tree; the updater names the file for each change (for example **Mechanics › Advanced › Trigger Writable**; a changed party is split into Party State, Story › Quests, Story › Narrative Events and Mechanics › Advanced › Triggers / Trigger Writable / Quest Triggers). Use its Copy or Download button, open that file in the tree, switch to JSON with **{ }**, select all and paste. Drafts stay across files. After the last one, choose **Review changes → Save changes** once. Whole-save copying is also available for small saves; pasting a large document into All sections can freeze Voyage.

The 2.67 State Editor locks IDs: it refuses (“IDs cannot be edited”) a paste that adds or removes an entry or changes a reference. The updater therefore never adds or removes entries in a 2.67 save and holds back updates that would change a reference; each is listed under Needs a new game.

Existing image links are preserved. Unapproved new image URLs are omitted; the report summarizes this as “New art arrives only in a new game” once per affected section.

The page supports Voyage 2.67 saves (v39/revision 9, live since December 15, 2026; checked against a real save; an updated save pasted back into a live game was accepted and played on) and v38/revision 7. In 2.67 saves the State Editor keeps the names, descriptions, secrets and images of places, factions, lore, skills, resources, trait categories and voices outside the save, so release changes to those, and new entries of those kinds, arrive only in a new game; the report lists them. The v39/revision 4 beta and v39/revision 3 alpha adapters are **untested until a real save of those revisions is checked**. Unknown formats are refused. A computer is needed for large saves.

Player walkthrough: [walkthrough.html](walkthrough.html). Agents: [agent.html](agent.html), also as plain [AGENT_UPDATE.md](AGENT_UPDATE.md), uses the command-line version, which runs the same core code on a save file:

```sh
node tools/update_save.mjs detect --world mha --save save.json
node tools/update_save.mjs update --world mha --save save.json --base 11.16 --target latest --out out/
```

**No guarantee:** a community tool that may not always work. Voyage can change its save format or rules at any time, and every save is different. Players should always back up first.

## Verify

Node 22 or newer, with no package installation:

```sh
node --test
```

Tests run offline. Historical fixtures come from public world JSON at pinned commits, with hosted asset URLs and their account identifiers removed. They cover two release gaps for each world, simulated 5,000-action play state, merge safeguards, the actual browser worker protocol, public-file cache behavior, and a 30 MB document.

## Refresh releases

With the three read-only reference clones beside this repository:

```sh
python tools/build_catalog.py
```

Or pass `--repos-root <directory>`. The generator reads Git history without modifying a clone. Each release points to its last committed manifest, including publication corrections. The catalog includes original SHA-256 hashes and compact trigger normalization recipes; it contains no save, account, or private world metadata.

To deliberately regenerate historical test data:

```sh
python tools/build_fixtures.py
```

## Privacy and implementation

Only this page's own files and pinned public `raw.githubusercontent.com/Dsar-Voyage/…` files are fetched. CSP limits requests to those sources. Fetches omit credentials, reject redirects, verify hashes, and cache only public release files in IndexedDB. The save stays in worker/tab memory and is never uploaded or persisted.

Pure functions live in `src/core/`. `src/worker.js` parses, fingerprints, merges, checks limits, and serializes the save. `src/app.js` renders text-only reports and exposes download/copy after review. Per-world exclusions and read-only storage families live in `worlds/*.rules.json`.

Read [docs/STATUS.md](docs/STATUS.md) for results, assumptions, and the local commit handoff. This community tool is not affiliated with Voyage or Latitude.
