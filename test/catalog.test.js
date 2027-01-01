import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fixture } from '../support/test-helpers.mjs';
import { pinnedUrl } from '../src/network.js';

test('catalog pins all five worlds and 70 releases (MHA 01.01.2, 01.01.1 and 01.01 of 2027, Frieren 12.31, MHA 12.31 and 12.30.1, MHA and Isekai 12.30, Marvel-DC, Frieren and Isekai 12.29, MHA and Marvel-DC 12.25 and MHA, Frieren, Marvel-DC and Nexara 12.22 in the 39/24 layout; MHA 12.18 and 12.21 in the 39/14 layout; Frieren 12.16 and 12.18, Marvel-DC 12.18 and Isekai 12.18 in the 39/14 layout; Isekai and Nexara 12.16 in the v39 layout; Nexara 12.14 never published; Marvel-DC 12.14 also in the v39 layout), with no private world/account/save metadata', () => {
  const text = readFileSync(new URL('../catalog.json', import.meta.url), 'utf8'), catalog = JSON.parse(text);
  assert.deepEqual(catalog.worlds.map(w => w.id), ['mha', 'marvel-dc', 'nexara', 'isekai', 'frieren']);
  assert.equal(catalog.worlds.reduce((n, w) => n + w.releases.length, 0), 70);
  assert.deepEqual(catalog.worlds.find(w => w.id === 'frieren').releases.map(r => [r.label, r.date, r.heroesVersion, r.compatibilityRevision]), [['12.16', '2026-12-16', 39, 14], ['12.18', '2026-12-18', 39, 14], ['12.22', '2026-12-22', 39, 24], ['12.29', '2026-12-29', 39, 24], ['12.31', '2026-12-31', 39, 24]]);
  assert.deepEqual(catalog.worlds.find(w => w.id === 'isekai').releases.slice(-3).map(r => [r.label, r.date, r.heroesVersion, r.compatibilityRevision]), [['12.18', '2026-12-18', 39, 14], ['12.29', '2026-12-29', 39, 24], ['12.30', '2026-12-30', 39, 24]]);
  assert.ok(!catalog.worlds.find(w => w.id === 'nexara').releases.some(r => r.label === '12.14'), 'Nexara 12.14 was never published');
  assert.deepEqual(catalog.worlds.find(w => w.id === 'mha').releases.slice(-3).map(r => [r.label, r.heroesVersion, r.compatibilityRevision]), [['01.01', 39, 24], ['01.01.1', 39, 24], ['01.01.2', 39, 24]]);
  const mdc = catalog.worlds.find(w => w.id === 'marvel-dc').releases;
  assert.deepEqual(mdc.slice(-3).map(r => [r.label, r.heroesVersion, r.compatibilityRevision, r.sameContentAs]), [['12.22', 39, 24, undefined], ['12.25', 39, 24, undefined], ['12.29', 39, 24, undefined]]);
  for (const world of catalog.worlds) for (const r of world.releases) assert.ok(Number.isInteger(r.heroesVersion), `${world.id} ${r.label} version`);
  assert.ok(!/"(?:worldId|accountId|saveId|shortId|token|apiKey)"\s*:/.test(text));
  const samples = { mha: ['11.18', '11.28', '12.08'], 'marvel-dc': ['11.28', '12.03', '12.08'], nexara: ['10.23', '12.03', '12.06'], isekai: ['10.23', '12.11'], frieren: [] };
  for (const world of catalog.worlds) {
    for (const release of world.releases) {
      assert.match(release.commit, /^[a-f0-9]{40}$/); assert.match(release.hashesSha256, /^[a-f0-9]{64}$/);
      assert.match(release.date, /^202[67]-\d\d-\d\d$/);
      assert.ok(Object.keys(release.triggerRecipes).length > 0);
      assert.ok(pinnedUrl(world, release, release.hashesPath).includes(release.commit));
    }
    for (const label of samples[world.id]) assert.equal(fixture(world.id, label).commit, world.releases.find(r => r.label === label).commit);
  }
});
