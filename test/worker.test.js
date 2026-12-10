import test from 'node:test';
import assert from 'node:assert/strict';
import { Worker } from 'node:worker_threads';
import { syntheticSave } from '../support/test-helpers.mjs';

test('actual browser worker completes parse → detect → fetch changed entries → review → transfer JSON', async () => {
  const sections = { triggerDefinitions: {} };
  for (let i = 0; i < 15; i++) sections.triggerDefinitions[i ? 'T' + i : 'A'] = { name: i ? 'T' + i : 'A', recurring: true, conditions: [], effects: [], script: '' };
  const worker = new Worker(new URL('../support/browser-worker.bridge.mjs', import.meta.url), { workerData: { sections } });
  const inbox = [], waiters = [];
  const wait = type => new Promise((resolve, reject) => {
    const cached = inbox.findIndex(m => m.type === type || m.type === 'error');
    if (cached >= 0) { const m = inbox.splice(cached, 1)[0]; m.type === 'error' ? reject(new Error(m.message)) : resolve(m); }
    else waiters.push({ type, resolve, reject });
  });
  worker.on('message', m => {
    const i = waiters.findIndex(w => w.type === m.type || m.type === 'error');
    if (i >= 0) { const w = waiters.splice(i, 1)[0]; m.type === 'error' ? w.reject(new Error(m.message)) : w.resolve(m); }
    else inbox.push(m);
  });
  worker.on('error', error => { for (const w of waiters.splice(0)) w.reject(error); });
  try {
    await wait('ready');
    worker.postMessage({ type: 'load', text: JSON.stringify(syntheticSave(sections)), worldId: 'mha' });
    const detected = await wait('detected'); assert.equal(detected.detection.best.label, 'one');
    worker.postMessage({ type: 'update', base: 'one', target: 'two' });
    const report = await wait('report'); assert.ok(report.bytes); assert.equal(report.report.blocked.length, 0);
    const entryRequests = report.requests.filter(url => url.includes('/entries/'));
    assert.equal(entryRequests.length, 2, 'only the changed BASE and THEIRS entry files were fetched');
    assert.ok(entryRequests.every(url => /\/[12]{40}\/entries\//.test(url)));
    worker.postMessage({ type: 'export' });
    const exported = await wait('export'), save = JSON.parse(new TextDecoder().decode(exported.buffer));
    assert.equal(Object.values(save['entities.Trigger']).find(r => r.components.Trigger.name === 'A').components.Trigger.script, 'updated');
    assert.deepEqual(report.sections.map(s => s.name), ['entities.triggerDefinitions', 'entities.Trigger']);
    for (const section of report.sections) {
      worker.postMessage({ type: 'export', section: section.name });
      const part = await wait('export'), text = new TextDecoder().decode(part.buffer);
      assert.equal(part.section, section.name);
      assert.equal(part.buffer.byteLength, section.bytes);
      assert.deepEqual(JSON.parse(text), save[section.name], 'pasteable section value, without a top-level wrapper');
      assert.equal(text, JSON.stringify(save[section.name], null, 2));
    }
    assert.ok(inbox.some(m => m.type === 'progress'));
    worker.postMessage({ type: 'update', base: 'two', target: 'one' });
    const error = await new Promise(resolve => worker.once('message', resolve));
    assert.equal(error.type, 'error'); assert.match(error.message, /Downgrades/);
  } finally { await worker.terminate(); }
});
