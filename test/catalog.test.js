import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fixture } from '../support/test-helpers.mjs';
import { pinnedUrl } from '../src/network.js';

test('catalog pins all four worlds and 39 releases, with no private world/account/save metadata', () => {
  const text = readFileSync(new URL('../catalog.json', import.meta.url), 'utf8'), catalog = JSON.parse(text);
  assert.deepEqual(catalog.worlds.map(w => w.id), ['mha', 'marvel-dc', 'nexara', 'isekai']);
  assert.equal(catalog.worlds.reduce((n, w) => n + w.releases.length, 0), 39);
  assert.ok(!/"(?:worldId|accountId|saveId|shortId|token|apiKey)"\s*:/.test(text));
  const samples = { mha: ['11.18', '11.28', '12.08'], 'marvel-dc': ['11.28', '12.03', '12.08'], nexara: ['10.23', '12.03', '12.06'], isekai: ['10.23', '12.11'] };
  for (const world of catalog.worlds) {
    for (const release of world.releases) {
      assert.match(release.commit, /^[a-f0-9]{40}$/); assert.match(release.hashesSha256, /^[a-f0-9]{64}$/);
      assert.match(release.date, /^2026-\d\d-\d\d$/);
      assert.ok(Object.keys(release.triggerRecipes).length > 0);
      assert.ok(pinnedUrl(world, release, release.hashesPath).includes(release.commit));
    }
    for (const label of samples[world.id]) assert.equal(fixture(world.id, label).commit, world.releases.find(r => r.label === label).commit);
  }
});
