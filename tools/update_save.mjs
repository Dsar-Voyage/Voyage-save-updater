#!/usr/bin/env node
// Command-line version of the updater for agents and power users. It runs the same core code
// as the web page (src/core, src/network.js) on a save file on this computer. The save is read
// from disk and written back to disk only; the only network requests are the pinned public
// release files, checked against the hashes in catalog.json.
//
//   node tools/update_save.mjs detect --world <mha|marvel-dc|nexara|isekai|frieren> --save <save.json>
//   node tools/update_save.mjs update --world <id> --save <save.json> --base <release> [--target <release>|latest] --out <folder>
// Both accept --catalog <file> to read releases from another catalog file instead of catalog.json.
//
// "update" writes into --out: sections/NN_<section>.json (one file per changed State Editor
// section, in paste order), updated_save.json (the whole save), report.json and SUMMARY.md.
// It refuses to write into a folder that already has files, and never edits the input save.
import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { adapterFor } from '../src/core/adapters.js';
import { parseSave, serialize, saveShape, restoreShape } from '../src/core/json.js';
import { detectRelease, planUpdate, manifestIndex } from '../src/core/releases.js';
import { mergeSave } from '../src/core/merge.js';
import { exportSections } from '../src/core/sections.js';
import { fetchPinned, mapLimit } from '../src/network.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const USAGE = `usage:
  node tools/update_save.mjs detect --world <mha|marvel-dc|nexara|isekai|frieren> --save <save.json>
  node tools/update_save.mjs update --world <id> --save <save.json> --base <release> [--target <release>|latest] --out <empty folder>`;

function fail(message, code = 2) { console.error(`error: ${message}`); process.exit(code); }
function parseArgs(argv) {
  const [command, ...rest] = argv, opts = {};
  for (let i = 0; i < rest.length; i += 2) {
    if (!rest[i]?.startsWith('--') || rest[i + 1] === undefined) fail(`bad arguments near "${rest[i] ?? ''}"\n${USAGE}`);
    opts[rest[i].slice(2)] = rest[i + 1];
  }
  return { command, opts };
}
const pct = r => `${(r * 100).toFixed(1)}%`;

async function load(opts) {
  if (!opts.world || !opts.save) fail(USAGE);
  // --catalog: another catalog file in the same format (for testing a release before it is in catalog.json).
  const catalog = JSON.parse(await readFile(opts.catalog ? resolve(opts.catalog) : join(ROOT, 'catalog.json'), 'utf8'));
  const world = catalog.worlds.find(w => w.id === opts.world);
  if (!world) fail(`unknown world "${opts.world}". Supported: ${catalog.worlds.map(w => w.id).join(', ')}`);
  const rules = JSON.parse(await readFile(join(ROOT, 'worlds', `${world.id}.rules.json`), 'utf8'));
  const save = parseSave(await readFile(opts.save, 'utf8'));
  const adapter = adapterFor(save);   // throws on an unknown save format
  console.error(`Reading ${world.releases.length} release fingerprints for ${world.name}…`);
  const manifests = await mapLimit(world.releases, 4, r => fetchPinned(world, r, r.hashesPath, r.hashesSha256, { raw: true }));
  const detection = await detectRelease(save, adapter, world.releases, manifests, () => {});
  return { world, rules, save, adapter, manifests, detection };
}

function printDetection({ world, adapter, detection }) {
  console.log(`World: ${world.name} (${world.id})`);
  console.log(`Save format: v${adapter.version}, revision ${adapter.revision}${adapter.warning ? ` (warning: ${adapter.warning})` : ''}`);
  console.log(`Detected starting release: ${detection.best.label}, ${pct(detection.best.rate)} match (${detection.best.matched} of ${detection.best.compared})`);
  console.log(`Confidence: ${detection.confident ? 'strong' : 'LOW, confirm the starting release with the player'} (${detection.reason})`);
  console.log('Top matches:');
  for (const r of detection.results.slice(0, 5)) console.log(`  ${r.label}  ${pct(r.rate)}`);
  console.log(`Latest release: ${world.releases.at(-1).label}`);
}

async function update(opts) {
  if (!opts.base || !opts.out) fail(USAGE);
  const out = resolve(opts.out);
  await mkdir(out, { recursive: true });
  if ((await readdir(out)).length) fail(`output folder is not empty: ${out}`);
  const ctx = await load(opts), { world, rules, save, manifests } = ctx;
  printDetection(ctx);
  const labels = world.releases.map(r => r.label);
  const targetLabel = !opts.target || opts.target === 'latest' ? labels.at(-1) : opts.target;
  const bi = labels.indexOf(opts.base), ti = labels.indexOf(targetLabel);
  if (bi < 0) fail(`unknown starting release "${opts.base}". Releases: ${labels.join(', ')}`);
  if (ti < 0) fail(`unknown target release "${targetLabel}". Releases: ${labels.join(', ')}`);
  if (ti < bi) fail('the target release is older than the starting release; downgrades are not supported');
  if (ti === bi) fail('the save already starts on the target release; there is nothing to update');
  if (opts.base !== ctx.detection.best.label) console.error(`note: starting release ${opts.base} differs from the detected ${ctx.detection.best.label}; continuing because it was given explicitly.`);

  const base = manifests[bi], target = manifests[ti], plan = planUpdate(base, target, rules), files = {};
  const descriptors = [manifestIndex(base), manifestIndex(target)];
  let done = 0;
  await mapLimit(plan.requests, 8, async request => {
    const side = request.side === 'base' ? 0 : 1;
    const descriptor = request.section ? null : [...descriptors[side].values()].find(d => `entries/${d.sourceSection}/${d.file}` === request.path);
    files[`${request.side}:${request.path}`] = await fetchPinned(world, world.releases[side ? ti : bi], request.path, request.sha, { entryKey: descriptor?.key });
    if (++done % 250 === 0 || done === plan.requests.length) console.error(`Read ${done}/${plan.requests.length} release files`);
  });
  console.error('Merging…');
  const result = mergeSave({ save, base, target, files, rules, progress: () => {} });
  const report = result.report;
  await writeFile(join(out, 'report.json'), JSON.stringify(report, null, 1));
  if (!result.save) {
    console.log(`BLOCKED: no output was written. ${report.blocked.join(' ')}`);
    process.exit(3);
  }
  const text = serialize(restoreShape(result.save, saveShape.get(save))); JSON.parse(text);
  await writeFile(join(out, 'updated_save.json'), text);
  const sections = exportSections(save, result.save, saveShape.get(save));
  await mkdir(join(out, 'sections'));
  const rows = [];
  for (const [i, { name, path, value }] of sections.entries()) {
    const body = serialize(value ?? null);
    const file = `${String(i + 1).padStart(2, '0')}_${name}.json`;
    await writeFile(join(out, 'sections', file), body);
    rows.push(`| ${i + 1} | ${path ?? `${name} (no file of its own: paste updated_save.json into All sections instead)`} | sections/${file} | ${Buffer.byteLength(body).toLocaleString('en-US')} |`);
  }
  // Whole-table saves (39/14 and the Studio-style table) have no per-file export: the whole save is the paste.
  const whole = !!saveShape.get(save)?.byId;
  const pasteSection = whole ? `## Paste the whole save

In Voyage: Settings -> Creator Tools -> State Editor -> All sections, switch to JSON with the { } button, select all, paste the whole contents of updated_save.json, then Review changes -> Save changes. A large save can take a while to paste. The editor locks IDs: never add or remove entries by hand ("IDs cannot be edited").` : `## Paste these ${sections.length} files, in this order

In Voyage: Settings -> Creator Tools -> State Editor. For each row, open that file in the left-hand tree (open the groups, or type its last name into Search files), switch it to JSON with the { } button, select all, paste the file's whole contents. Drafts stay across files. After the last one: Review changes -> Save changes, once. The editor locks IDs: never add or remove entries by hand ("IDs cannot be edited").

| # | State Editor file | File | Bytes |
| ---: | --- | --- | ---: |
${rows.join('\n')}`;
  const counts = Object.entries(report.sections).sort().map(([s, c]) => `| ${s} | ${c.added} | ${c.updated} | ${c.removed} | ${c.kept} |`);
  const list = (items, f) => items.length ? items.map(f).join('\n') : '- none';
  const summary = `# Save update: ${world.name} ${opts.base} -> ${targetLabel}

Detected starting release: ${ctx.detection.best.label} (${pct(ctx.detection.best.rate)}, ${ctx.detection.confident ? 'strong' : 'LOW confidence'}). Used: ${opts.base}.

${pasteSection}

## Changes by section

| Section | Added | Updated | Removed | Kept |
| --- | ---: | ---: | ---: | ---: |
${counts.join('\n')}

## Conflicts (the save's version was kept)

${list(report.conflicts, c => `- ${c.section} / ${c.name}${c.field ? ` / ${c.field}` : ''}: ${c.message}`)}

## Needs a new game

${list(report.needsNewGame, n => `- ${n.section} / ${n.name}${n.count ? ` (${n.count})` : ''}: ${n.message}`)}

## Warnings

${list(report.warnings, w => `- ${w}`)}
`;
  await writeFile(join(out, 'SUMMARY.md'), summary);
  console.log(`\nWrote ${sections.length} section files, updated_save.json, report.json and SUMMARY.md to ${out}`);
  console.log(`Conflicts: ${report.conflicts.length}. Needs a new game: ${report.needsNewGame.length}. Warnings: ${report.warnings.length}.`);
}

const { command, opts } = parseArgs(process.argv.slice(2));
try {
  if (command === 'detect') printDetection(await load(opts));
  else if (command === 'update') await update(opts);
  else fail(USAGE);
} catch (error) { fail(error.message || String(error), 1); }
