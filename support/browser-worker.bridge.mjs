// Node bridge for the actual browser worker. All fetches are fixture-backed; no network.
import { parentPort, workerData } from 'node:worker_threads';
import { release, rulesFor } from './test-helpers.mjs';
import { sha256 } from '../src/core/json.js';
import { pinnedUrl } from '../src/network.js';

if (parentPort) {
  const source = workerData.sections;
  const target = structuredClone(source); target.triggerDefinitions.A.script = 'updated';
  const releases = [await release(source, 'one'), await release(target, 'two')];
  const files = new Map(), world = { id: 'mha', name: 'Fixture world', rawBaseUrl: 'https://raw.githubusercontent.com/Dsar-Voyage/test/' };
  world.releases = [];
  for (let i = 0; i < releases.length; i++) {
    const r = releases[i], text = JSON.stringify(r.manifest), descriptor = { label: r.label, date: '2026-12-10',
      commit: String(i + 1).repeat(40), hashesPath: `releases/${r.label}.hashes.json`, hashesSha256: await sha256(text), triggerRecipes: r.triggerRecipes };
    world.releases.push(descriptor); files.set(pinnedUrl(world, descriptor, descriptor.hashesPath), text);
    for (const [section, entries] of Object.entries(r.manifest.entries)) for (const [key, info] of Object.entries(entries)) {
      files.set(pinnedUrl(world, descriptor, `entries/${section}/${info.file}`), JSON.stringify({ [key]: r.sections[section][key] }));
    }
  }
  const requests = [];
  globalThis.fetch = async (url, options) => {
    requests.push(String(url));
    if (url === '../catalog.json') return new Response(JSON.stringify({ worlds: [world] }));
    if (url === '../worlds/mha.rules.json') return new Response(JSON.stringify(rulesFor('mha')));
    if (!files.has(url) || options.credentials !== 'omit' || options.redirect !== 'error') throw new Error('Unexpected fetch');
    return new Response(files.get(url));
  };
  globalThis.self = { postMessage: (message, transfer) => parentPort.postMessage({ ...message, requests: [...requests] }, transfer) };
  await import('../src/worker.js');
  parentPort.on('message', data => self.onmessage({ data }));
  parentPort.postMessage({ type: 'ready' });
}
