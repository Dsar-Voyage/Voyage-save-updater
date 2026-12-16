import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseSave, saveShape, restoreShape, serialize, clone, hash } from '../src/core/json.js';
import { mergeSave } from '../src/core/merge.js';
import { planUpdate, detectRelease } from '../src/core/releases.js';
import { adapterFor } from '../src/core/adapters.js';
import { downRelease, releaseVersion } from '../src/core/v39.js';
import { release, filesFor, rulesFor, syntheticSave } from '../support/test-helpers.mjs';

// A trimmed, anonymized v39/9 release (records of a real 2.67 world GET, one per entry as the v39 split tool writes
// them, with all their v39 components) and its v38 twin made by the independent Python converter. Its ids are those of
// the projection save fixture. See test/fixtures/README.md.
const FIXTURE = JSON.parse(readFileSync(new URL('./fixtures/v39_9-release.json', import.meta.url), 'utf8'));
const SAVE_TEXT = readFileSync(new URL('./fixtures/v39_9-projection.json', import.meta.url), 'utf8');
const v39 = () => ({ ...clone(FIXTURE.v39), heroesVersion: 39, compatibilityRevision: 9 });
const v38 = () => ({ ...clone(FIXTURE.v38), heroesVersion: 38, compatibilityRevision: 7 });
const rules = rulesFor('mha');
async function job(save, before, after, options) {
  const b = await release(before, 'old', options), t = await release(after, 'new', options);
  return { save, base: b.manifest, target: t.manifest, rules, files: filesFor(b, t, rules) };
}
const quiet = report => ({ changes: report.changes, conflicts: report.conflicts, needsNewGame: report.needsNewGame, blocked: report.blocked });
const none = { changes: [], conflicts: [], needsNewGame: [], blocked: [] };

test('v39 release records down-convert to exactly the v38 shape of the independent Python converter', async () => {
  const t = await release(v39(), 'v39');
  assert.equal(releaseVersion(t.manifest), 39);
  assert.equal(releaseVersion((await release(v38(), 'v38')).manifest), 38);
  assert.equal(releaseVersion({ label: 'x', sections: {}, entries: {} }), undefined);
  const files = {};
  for (const [section, records] of Object.entries(FIXTURE.v39)) files[`target:sections/${section}.json`] = clone(records);
  const down = downRelease({ files, base: undefined, target: t.manifest });
  for (const [section, records] of Object.entries(FIXTURE.v38)) assert.deepEqual(down.files[`target:sections/${section}.json`], records, section);
  // Names: the split labels v39 records by their Name component; a split that labels by key is corrected from the record.
  const keyed = (await release(v39(), 'keyed', { labels: 'role' })).manifest;
  assert.equal(keyed.entries.worldLore['The Age of Quirks'].name, 'The Age of Quirks');
  assert.equal(keyed.entries.areas['Main Gate'].name, 'Main Gate');
  const lore = Object.keys(FIXTURE.v39.worldLore)[0];
  const renamed = clone(FIXTURE.v39.worldLore); renamed[lore].components.Name.name = 'Lore by its Name';
  const fixed = downRelease({ files: { 'target:sections/worldLore.json': renamed }, target: keyed });
  assert.equal(fixed.target.entries.worldLore[lore].name, 'Lore by its Name');
  assert.equal(fixed.target.areaOwners.size, 0);
  // A flat-record (2.52 layout) release stamped heroesVersion 39 passes through; only its empty scripts go, as in v38.
  const flat = { 'target:sections/worldLore.json': { L: { name: 'L', text: 't' } }, 'target:sections/triggerDefinitions.json': { T: { name: 'T', script: '' } } };
  const flatDown = downRelease({ files: flat, target: t.manifest }).files;
  assert.equal(flatDown['target:sections/worldLore.json'], flat['target:sections/worldLore.json']);
  assert.deepEqual(flatDown['target:sections/triggerDefinitions.json'], { T: { name: 'T' } });
  // v38 release files are never touched.
  const v38files = { 'base:sections/locations.json': clone(FIXTURE.v38.locations) };
  assert.equal(downRelease({ files: v38files, base: (await release(v38())).manifest }).files['base:sections/locations.json'], v38files['base:sections/locations.json']);
});

test('v38 -> v39 release: the same world in both layouts updates nothing (projection save, both split labellings)', async () => {
  for (const labels of ['name', 'role']) {
    const save = parseSave(SAVE_TEXT), j = await job(save, v38(), v39(), { labels });
    // The v39 side's locations changed format, so its whole areas section is read for the ownership map.
    assert.ok(planUpdate(j.base, j.target, rules).requests.some(r => r.side === 'target' && r.path === 'sections/areas.json'));
    assert.ok(!planUpdate(j.base, j.target, rules).requests.some(r => r.side === 'base' && r.path === 'sections/areas.json'));
    const result = mergeSave(j);
    assert.ok(result.save, result.report.blocked.join('\n'));
    assert.deepEqual(quiet(result.report), none, labels);
    assert.equal(serialize(restoreShape(result.save, saveShape.get(save))), SAVE_TEXT, labels);
  }
  // A v38 save of the same world: also nothing to do.
  const save = syntheticSave(v38()), before = clone(save), result = mergeSave(await job(save, v38(), v39()));
  assert.deepEqual(quiet(result.report), none);
  assert.deepEqual(result.save, before);
});

test('v38 -> v39 release: an empty hiddenInfo the v39 layout omits (no Secrets) is not a removal (Isekai 12.16)', async () => {
  const before = v38(), after = v39(), id = Object.keys(before.regions)[0];
  before.regions[id].components.Region.hiddenInfo = '';
  delete after.regions[id].components.Secrets;
  const save = syntheticSave(before), copy = clone(save), result = mergeSave(await job(save, before, after));
  assert.deepEqual(quiet(result.report), none);
  assert.deepEqual(result.save, copy);
});

function edit(after) {
  const lore = Object.keys(after.worldLore)[0], region = Object.keys(after.regions)[0];
  after.worldLore[lore].components.Description.text = 'Changed lore text.';
  after.worldLore['Fixture Lore'] = { id: 'Fixture Lore', components: { WorldLore: {}, Order: { order: 9 }, Name: { name: 'Fixture Lore' }, Description: { text: 'New lore.' } } };
  // A new area: in v39 only the area names its location; the location entry does not change.
  after.areas['Fixture Roof'] = { id: 'Fixture Roof', components: { Area: { parentLocation: 'U.A. Academy' }, Name: { name: 'Fixture Roof' }, Description: { text: 'A roof.' }, Place: {} } };
  after.regions[region].components.Region.gridPosition.x += 5;
  const event = Object.keys(after.narrativeEvents)[0];
  after.narrativeEvents[event].components.Name.name = 'Fixture Event Title';
  const def = Object.keys(after.triggerDefinitions).find(id => after.triggerDefinitions[id].components.TriggerDefinition.script === '');
  // Appended, so the existing references keep their places (the 2.67 State Editor locks them; see locks.js).
  const td = after.triggerDefinitions[def].components.TriggerDefinition;
  td.conditions = [...td.conditions, { type: 'read-number', key: 'fixture', operator: 'equals', value: 1 }];
  return { lore, region, event, def };
}

test('v39 -> v39 release into a v38 save: text, new lore, a new area with its owner, region and event and trigger updates', async () => {
  const save = syntheticSave(v38()), before = clone(save), after = v39(), e = edit(after);
  const result = mergeSave(await job(save, v39(), after));
  assert.ok(result.save, result.report.blocked.join('\n'));
  assert.deepEqual(result.report.conflicts, []); assert.deepEqual(result.report.needsNewGame, []);
  const out = result.save;
  assert.equal(out['entities.worldLore'][e.lore].components.WorldLore.text, 'Changed lore text.');
  assert.equal(out['entities.worldLore'][e.lore].components.WorldLore.name, before['entities.worldLore'][e.lore].components.WorldLore.name);
  const lore = Object.values(out['entities.worldLore']).find(r => r.components.WorldLore.name === 'Fixture Lore');
  assert.equal(lore.components.WorldLore.text, 'New lore.');
  const [areaId, area] = Object.entries(out['entities.areas']).find(([, r]) => r.components.Area.name === 'Fixture Roof');
  assert.equal(area.components.Area.description, 'A roof.'); assert.ok(!('parentLocation' in area.components.Area));
  assert.equal(out['entities.locations']['U.A. Academy'].components.Location.areas[areaId], true, 'the new area is owned by its location');
  assert.equal(out['entities.regions'][e.region].components.Region.x, before['entities.regions'][e.region].components.Region.x + 5);
  const event = Object.values(out['entities.narrativeEvents']).find(r => r.components.NarrativeEvent.originId === e.event);
  assert.equal(event.components.NarrativeEvent.title, 'Fixture Event Title');
  const def = out['entities.triggerDefinitions'][e.def].components.TriggerDefinition;
  assert.equal(def.conditions.at(-1).key, 'fixture'); assert.ok(!('script' in def), 'no empty script from the v39 release');
  // Only what the release changed: no other record moved, player state untouched.
  const changed = new Set(result.report.changes.map(c => `${c.section}/${c.kind}`));
  assert.deepEqual([...changed].sort(), ['Trigger/updated', 'areas/added', 'narrativeEvents/updated', 'regions/updated', 'triggerDefinitions/updated', 'worldLore/added', 'worldLore/updated']);
  for (const key of ['entities.parties', 'entities.characters', 'entities.InventoryItem', 'entities.npcs', 'entities.factions']) {
    if (key === 'entities.parties') {
      const party = clone(out[key]), was = clone(before[key]);
      for (const p of [party, was]) for (const r of Object.values(p)) { delete r.components.Party.narrativeEvents; delete r.components.Party.triggers; }
      assert.deepEqual(party, was);
    } else assert.deepEqual(out[key], before[key], key);
  }
});

test('v39 -> v39 release into a 39/9 projection save: role fields update, text and new places arrive in a new game', async () => {
  const save = parseSave(SAVE_TEXT), raw = JSON.parse(SAVE_TEXT), after = v39(), e = edit(after);
  const result = mergeSave(await job(save, v39(), after));
  assert.ok(result.save, result.report.blocked.join('\n'));
  const doc = restoreShape(result.save, saveShape.get(save));
  assert.deepEqual(result.report.conflicts, []);
  assert.deepEqual(doc.regions[e.region].gridPosition, { ...raw.regions[e.region].gridPosition, x: raw.regions[e.region].gridPosition.x + 5 });
  assert.deepEqual(doc.worldLore, raw.worldLore); assert.deepEqual(doc.areas, raw.areas); assert.deepEqual(doc.locations, raw.locations);
  const notices = result.report.needsNewGame.map(n => `${n.section}/${n.name}`).sort();
  assert.deepEqual(notices, ['areas/New entries', 'narrativeEvents/Names, text and images', 'worldLore/Names, text and images', 'worldLore/New entries']);
  const def = Object.entries(doc.triggerDefinitions).find(([id]) => id === e.def)[1];
  assert.equal(def.conditions.at(-1).key, 'fixture'); assert.equal(def.script, '');
  for (const key of ['chatLog', 'characters', 'premadeCharacters', 'npcs', 'factions']) assert.deepEqual(doc[key], raw[key], key);
  for (const key of ['engineState', 'partyState', 'quests', 'narrativeEvents', 'questTriggers']) assert.deepEqual(doc.parties.party001[key], raw.parties.party001[key], key);
});

test('detection: a release re-read in the v39 layout (sameContentAs) is one candidate with its original', async () => {
  const defs = {}, older = {};
  for (let i = 0; i < 12; i++) {
    defs['T' + i] = { id: 'T' + i, components: { TriggerDefinition: { name: 'T' + i, recurring: true, conditions: [], effects: [{ type: 'story', instruction: 'x' + i }] }, Template: {} } };
    older['T' + i] = clone(defs['T' + i]); if (i < 4) older['T' + i].components.TriggerDefinition.effects[0].instruction = 'old';
  }
  const asV39 = clone(defs); // trigger definitions are not split in v39: the same records (as in Marvel-DC 12.14-v39)
  const list = [await release({ triggerDefinitions: older, heroesVersion: 38 }, '12.11'), await release({ triggerDefinitions: defs, heroesVersion: 38 }, '12.14'),
    await release({ triggerDefinitions: asV39, heroesVersion: 39 }, '12.14-v39')];
  const releases = list.map((r, i) => ({ label: r.label, triggerRecipes: r.triggerRecipes, heroesVersion: i === 2 ? 39 : 38, ...(i === 2 ? { sameContentAs: '12.14' } : {}) }));
  const manifests = list.map(r => r.manifest);
  const save = syntheticSave({ triggerDefinitions: defs });
  const d38 = await detectRelease(save, adapterFor(save), releases, manifests);
  assert.equal(d38.best.label, '12.14'); assert.equal(d38.confident, true);
  assert.deepEqual(d38.best.sameContentAs, ['12.14-v39']);
  // A 2.67 save: the same two match fully; the one in its own layout is named.
  const d39 = await detectRelease(save, { ...adapterFor(save), version: 39 }, releases, manifests);
  assert.equal(d39.best.label, '12.14-v39'); assert.equal(d39.confident, true);
  // Without the catalog mark the two tie and detection asks the player.
  const plain = await detectRelease(save, adapterFor(save), releases.map(({ sameContentAs: _s, ...r }) => r), manifests);
  assert.equal(plain.confident, false);
});

test('layout-only differences are not changes: image link spelling, faction order, empty lists, v39-only and retired fields', async () => {
  const { imageKey, alignImageSpelling } = await import('../src/core/images.js');
  assert.equal(imageKey('legacy/area_images/a.png'), imageKey('https://latitude-standard-pull-zone-1.b-cdn.net/generated_content/0/images/area_images/a.png'));
  assert.equal(imageKey('legacy/uploads/12/b.png'), imageKey('https://latitude-standard-pull-zone-1.b-cdn.net/user_content/12/images/uploads/b.png'));
  assert.equal(imageKey('uploads/12/b.png'), imageKey('https://images.aidungeon.com/user_content/12/images/uploads/b.png'));
  assert.notEqual(imageKey('uploads/12/b.png'), imageKey('uploads/12/c.png'));
  assert.deepEqual(alignImageSpelling({ i: { imageUrl: 'uploads/12/b.png' }, script: 'uploads/12/b.png' }, { i: { imageUrl: 'https://images.aidungeon.com/user_content/12/images/uploads/b.png' }, script: 'x' }),
    { i: { imageUrl: 'uploads/12/b.png' }, script: 'x' });
  // A v38 save, a v38 release and its v39 re-read that differ only in layout: nothing changes.
  const before = v38(), after = v39();
  const loc = before.locations['U.A. Academy'].components.Location;
  loc.factions = ['B', 'A']; after.locations['U.A. Academy'].components.FactionPresence = { factionIds: ['A', 'B'] };
  loc.images.establishingShot.imageUrl = 'uploads/12/ua.png';
  after.locations['U.A. Academy'].components.SceneImages.establishingShot.imageUrl = 'https://images.aidungeon.com/user_content/12/images/uploads/ua.png';
  before.locations['Midoriya Residence'].components.Location.factions = [];
  delete before.locations['U.A. Academy'].components.Location.entryAreaId; delete before.locations['Midoriya Residence'].components.Location.entryAreaId;
  for (const skill of Object.values(before.skills)) skill.components.Skill.startingItems = [];
  const save = syntheticSave(before), was = clone(save);
  const result = mergeSave(await job(save, before, after));
  assert.deepEqual(quiet(result.report), none);
  assert.deepEqual(result.save, was);
});
