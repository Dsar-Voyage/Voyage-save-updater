import test from 'node:test';
import assert from 'node:assert/strict';

test('worker errors recover; section exports require review and copy/download the selected JSON', async () => {
  const original = { document: globalThis.document, Worker: globalThis.Worker, fetch: globalThis.fetch };
  const navigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const originalTimeout = globalThis.setTimeout;
  const elements = new Map();
  const downloads = [], copied = [];
  const element = () => ({ value: '', textContent: '', hidden: true, checked: false, children: [], handlers: {},
    addEventListener(type, handler) { this.handlers[type] = handler; },
    append(...children) { for (const child of children) { this.children.push(child); if (!this.value) this.value = child.value; } },
    replaceChildren() { this.children = []; this.value = ''; },
    setAttribute(name, value) { this[name] = value; },
    click() { downloads.push(this.download); },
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
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { writeText: async text => copied.push(text) } } });
    globalThis.setTimeout = callback => { callback(); return 0; };
    elements.get('target').value = 'two';
    const requests = [];
    worker.postMessage = data => requests.push(data);
    const sectionName = 'entities.npcs', sectionText = '{\n  "friend": {}\n}';
    const report = { sections: {}, changes: [], conflicts: [], needsNewGame: [], warnings: [], blocked: [] };
    worker.onmessage({ data: { type: 'report', report, bytes: 6 * 1048576, sections: [{ name: sectionName, bytes: sectionText.length }] } });
    assert.deepEqual(requests, [{ type: 'export' }, { type: 'export', section: sectionName }]);
    const row = elements.get('section-exports').children[0], copy = row.children[1], download = row.children[2];
    assert.match(row.children[0].textContent, /npcs/); assert.equal(copy.disabled, true);
    worker.onmessage({ data: { type: 'export', buffer: new TextEncoder().encode('{}').buffer } });
    worker.onmessage({ data: { type: 'export', section: sectionName, buffer: new TextEncoder().encode(sectionText).buffer } });
    assert.equal(copy.disabled, true, 'exports remain gated until review');
    elements.get('reviewed').checked = true; elements.get('reviewed').handlers.change();
    assert.equal(copy.disabled, false); assert.equal(download.disabled, false);
    assert.equal(elements.get('copy').hidden, true, 'large saves direct the user to sections');
    await copy.handlers.click(); assert.deepEqual(copied, [sectionText]);
    assert.match(elements.get('export-status').textContent, /Copied npcs/);
    download.handlers.click(); assert.deepEqual(downloads, ['voyage-test-two-entities.npcs.json']);
    worker.onmessage({ data: { type: 'report', report, bytes: 2, sections: [] } });
    assert.equal(elements.get('copy').hidden, false, 'whole-save copying remains available for small saves');
    elements.get('input').handlers.input();
    assert.equal(elements.get('section-exports').children.length, 0);
    assert.equal(elements.get('report-panel').hidden, true);
  } finally {
    globalThis.setTimeout = originalTimeout;
    if (navigatorDescriptor) Object.defineProperty(globalThis, 'navigator', navigatorDescriptor); else delete globalThis.navigator;
    for (const [key, value] of Object.entries(original)) if (value === undefined) delete globalThis[key]; else globalThis[key] = value;
  }
});
