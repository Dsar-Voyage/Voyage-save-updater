import test from 'node:test';
import assert from 'node:assert/strict';
import { hash } from '../src/core/json.js';

test('IndexedDB stores public pinned files, reuses verified entries and redownloads corrupt cache data', async () => {
  const store = new Map(), writes = [];
  const original = { indexedDB: globalThis.indexedDB, fetch: globalThis.fetch };
  const db = {
    transaction(_name, mode) {
      const tx = { objectStore: () => ({
        get(key) { const req = {}; queueMicrotask(() => { req.result = store.get(key); req.onsuccess(); }); return req; },
        put(value, key) { assert.equal(mode, 'readwrite'); store.set(key, value); writes.push(key); queueMicrotask(() => tx.oncomplete()); },
      }) };
      return tx;
    },
  };
  globalThis.indexedDB = { open() { const req = {}; queueMicrotask(() => { req.result = db; req.onsuccess(); }); return req; } };
  let requests = 0;
  const text = '{"A":{"name":"Public NPC"}}';
  globalThis.fetch = async () => { requests++; return new Response(text); };
  try {
    const { fetchPinned, pinnedUrl } = await import('../src/network.js?cache-test');
    const world = { rawBaseUrl: 'https://raw.githubusercontent.com/Dsar-Voyage/test/' }, release = { commit: 'b'.repeat(40) };
    const path = 'entries/npcs/A.json', expected = await hash({ name: 'Public NPC' });
    await fetchPinned(world, release, path, expected, { entryKey: 'A' });
    await fetchPinned(world, release, path, expected, { entryKey: 'A' });
    assert.equal(requests, 1); assert.equal(writes.length, 1);
    const key = pinnedUrl(world, release, path); assert.equal(store.get(key), text);
    store.set(key, '{"A":{"name":"Corrupt"}}');
    await fetchPinned(world, release, path, expected, { entryKey: 'A' });
    assert.equal(requests, 2); assert.equal(store.get(key), text);
    assert.ok([...store.keys()].every(k => k.startsWith(world.rawBaseUrl + release.commit)));
  } finally {
    if (original.indexedDB === undefined) delete globalThis.indexedDB; else globalThis.indexedDB = original.indexedDB;
    globalThis.fetch = original.fetch;
  }
});
