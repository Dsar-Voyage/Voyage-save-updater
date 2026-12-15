import { adapterFor } from './core/adapters.js';
import { parseSave, serialize, saveShape, restoreShape } from './core/json.js';
import { detectRelease, planUpdate, manifestIndex } from './core/releases.js';
import { mergeSave } from './core/merge.js';
import { fetchPinned, mapLimit } from './network.js';
import { allSections } from './core/sections.js';

let save, shape, adapter, world, manifests, rules, catalog, output;
const sectionOutputs = new Map();
const post = (type, data) => self.postMessage({ type, ...data });
const progress = (message, fraction) => post('progress', { message, fraction });
self.onmessage = async ({ data }) => {
  try {
    if (data.type === 'load') {
      save = output = undefined;
      sectionOutputs.clear();
      progress('Reading your save on this computer…', 0);
      save = parseSave(data.file ? await data.file.text() : data.text);
      shape = saveShape.get(save);
      adapter = adapterFor(save);
      catalog ??= await (await fetch('../catalog.json', { credentials: 'omit' })).json();
      world = catalog.worlds.find(w => w.id === data.worldId);
      if (!world) throw new Error('Choose a supported world.');
      rules = await (await fetch(`../worlds/${world.id}.rules.json`, { credentials: 'omit' })).json();
      let completed = 0;
      manifests = await mapLimit(world.releases, 4, async release => {
        const manifest = await fetchPinned(world, release, release.hashesPath, release.hashesSha256, { raw: true });
        progress(`Reading release fingerprints (${++completed}/${world.releases.length})`, completed / world.releases.length);
        return manifest;
      });
      const detection = await detectRelease(save, adapter, world.releases, manifests, progress);
      post('detected', { detection, adapter });
    } else if (data.type === 'update') {
      output = undefined;
      sectionOutputs.clear();
      if (!save || !manifests) throw new Error('Read your save first.');
      const bi = world.releases.findIndex(r => r.label === data.base), ti = world.releases.findIndex(r => r.label === data.target);
      if (bi < 0 || ti < bi) throw new Error('Choose a target release at or after the save’s starting release. Downgrades are not supported.');
      const base = manifests[bi], target = manifests[ti], plan = planUpdate(base, target, rules), files = {};
      const descriptors = [manifestIndex(base), manifestIndex(target)];
      let completed = 0;
      await mapLimit(plan.requests, 6, async request => {
        const side = request.side === 'base' ? 0 : 1;
        const descriptor = request.section ? null : [...descriptors[side].values()].find(d =>
          `entries/${d.sourceSection}/${d.file}` === request.path);
        files[`${request.side}:${request.path}`] = await fetchPinned(world, world.releases[side ? ti : bi],
          request.path, request.sha, { entryKey: descriptor?.key });
        progress(`Reading changed release files (${++completed}/${plan.requests.length})`, completed / Math.max(1, plan.requests.length));
      });
      progress('Merging content and preserving your progress…', 0);
      const result = mergeSave({ save, base, target, files, rules, progress });
      if (result.save) {
        progress('Checking and formatting updated JSON…', 0.98);
        const text = serialize(restoreShape(result.save, shape));
        // Serialization lives here, including validation of the final document.
        JSON.parse(text);
        output = new TextEncoder().encode(text);
        const sections = [];
        // Every State Editor file, changed or not, with the tree path to paste it into (none for Studio-style id-table saves).
        for (const { name, path, value, changed } of allSections(save, result.save, shape)) {
          const bytes = new TextEncoder().encode(serialize(value ?? null));
          sectionOutputs.set(name, bytes);
          sections.push({ name, path, changed, bytes: bytes.byteLength });
        }
        post('report', { report: result.report, sections, preview: text.slice(0, 2000), bytes: output.byteLength });
      } else post('report', { report: result.report, bytes: 0 });
    } else if (data.type === 'export') {
      if (!output) throw new Error('There is no valid updated save to export.');
      const source = data.section === undefined ? output : sectionOutputs.get(data.section);
      if (!source) throw new Error('There is no section with that name.');
      const bytes = source.slice();
      self.postMessage({ type: 'export', section: data.section, buffer: bytes.buffer }, [bytes.buffer]);
    }
  } catch (error) { output = undefined; sectionOutputs.clear(); post('error', { message: error.message || String(error) }); }
};
