import test from 'node:test';
import assert from 'node:assert/strict';

test('worker and worker-runtime errors clear the busy status and restore controls', async () => {
  const original = { document: globalThis.document, Worker: globalThis.Worker, fetch: globalThis.fetch };
  const elements = new Map();
  const element = () => ({ value: '', textContent: '', hidden: true, checked: false, children: [], handlers: {},
    addEventListener(type, handler) { this.handlers[type] = handler; },
    append(child) { this.children.push(child); if (!this.value) this.value = child.value; },
    replaceChildren() { this.children = []; this.value = ''; },
    removeAttribute() {}, scrollIntoView() {}, classList: { add() {}, remove() {} },
  });
  let worker;
  try {
    globalThis.document = { getElementById(id) { if (!elements.has(id)) elements.set(id, element()); return elements.get(id); }, createElement: element };
    globalThis.Worker = class { constructor() { worker = this; } terminate() {} postMessage() {} };
    globalThis.fetch = async () => ({ ok: true, json: async () => ({ worlds: [{ id: 'test', name: 'Test', releases: [] }] }) });
    await import('../src/app.js');
    elements.get('backup').checked = true; elements.get('input').value = '{}';
    for (const failure of ['message', 'runtime']) {
      elements.get('analyze').handlers.click();
      worker.onmessage({ data: { type: 'progress', message: 'Merging content and preserving your progress…' } });
      assert.equal(elements.get('progress-text').textContent, 'Merging content and preserving your progress…');
      assert.equal(elements.get('analyze').disabled, true);
      if (failure === 'message') worker.onmessage({ data: { type: 'error', message: 'Synthetic merge error' } });
      else worker.onerror();
      assert.equal(elements.get('progress-text').textContent, '');
      assert.equal(elements.get('activity').hidden, true);
      assert.equal(elements.get('error').hidden, false);
      assert.equal(elements.get('analyze').disabled, false);
    }
  } finally {
    for (const [key, value] of Object.entries(original)) if (value === undefined) delete globalThis[key]; else globalThis[key] = value;
  }
});
