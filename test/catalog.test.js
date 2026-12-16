import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fixture } from '../support/test-helpers.mjs';
import { pinnedUrl } from '../src/network.js';

test('catalog pins all four worlds and 44 releases (Nexara 12.14 never published; MHA and Nexara 12.16 held back until published; Marvel-DC 12.14 also in the v39 layout), with no private world/account/save metadata', () => {
  const text = readFileSync(new URL('../catalog.json', import.meta.url), 'utf8'), catalog = JSON.parse(text);
  assert.deepEqual(catalog.worlds.map(w => w.id), ['mha', 'marvel-dc', 'nexara', 'isekai']);
  assert.equal(catalog.worlds.reduce((n, w) => n + w.releases.length, 0), 44);
  assert.ok(!catalog.worlds.find(w => w.id === 'nexara').releases.some(r => ['12.14', '12.16'].includes(r.label)), 'Nexara 12.14/12.16 are not published');
  assert.ok(!catalog.worlds.find(w => w.id === 'mha').releases.some(r => r.label === '12.16'), 'MHA 12.16 is not published yet');
  const mdc = catalog.worlds.find(w => w.id === 'marvel-dc').releases;
  assert.deepEqual(mdc.slice(-3).map(r => [r.label, r.heroesVersion, r.compatibilityRevision, r.sameContentAs]), [['12.14', 38, 7, undefined], ['12.14-v39', 39, 9, '12.14'], ['12.15', 39, 9, undefined]]);
  for (const world of catalog.worlds) for (const r of world.releases) assert.ok(Number.isInteger(r.heroesVersion), `${world.id} ${r.label} version`);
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
