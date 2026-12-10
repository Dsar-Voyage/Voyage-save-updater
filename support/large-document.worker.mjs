import { parentPort } from 'node:worker_threads';
import { syntheticSave, release, filesFor, rulesFor } from './test-helpers.mjs';
import { mergeSave } from '../src/core/merge.js';
import { parseSave, serialize } from '../src/core/json.js';

if (parentPort) {
  const sections = { triggerDefinitions: { A: { name: 'A', recurring: true, conditions: [], effects: [], script: '' } } };
  const base = await release(sections), target = await release(sections), rules = rulesFor('mha');
  const original = syntheticSave(sections);
  original.chatLog = { turns: 'A'.repeat(30_000_000) };
  const save = parseSave(serialize(original));
  const result = mergeSave({ save, base: base.manifest, target: target.manifest, files: filesFor(base, target, rules), rules,
    progress: message => parentPort.postMessage({ progress: message }) });
  const text = serialize(result.save);
  JSON.parse(text);
  parentPort.postMessage({ done: true, bytes: Buffer.byteLength(text), ticks: result.save['entities.parties'].party001.components.Party.engineState.ticks });
}
