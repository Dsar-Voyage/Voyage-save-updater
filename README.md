# Voyage Save Updater · by Dsar

A static, browser-only updater for MHA: Your Story, Marvel-DC Combined, and Astravael: Nexara. It merges published world changes into a player's All Sections save while retaining play state. No server, dependencies, framework, or build step.

## Run

From this directory:

```sh
python -m http.server 8000
```

Open `http://localhost:8000`. Opening `index.html` directly as a file will not load ES modules or the worker. GitHub Pages can serve this directory unchanged; publishing is left to the maintainer.

Make a backup in **Settings → Game → Save a Copy**, then export **State Editor → All Sections**. Choose the world and upload the JSON file or paste it. Check the detected release, choose a target, review the report, and download or copy the updated JSON. Paste it into All Sections and choose **Review changes → Save changes**.

The page supports v38/revision 7. The v39/revision 4 beta and v39/revision 3 alpha adapters are **untested until a real v39 save sample is checked**. Unknown formats are refused. A computer is needed for large saves.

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
