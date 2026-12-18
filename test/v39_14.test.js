import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { adapterFor } from '../src/core/adapters.js';
import { parseSave, saveShape, restoreShape, serialize, clone, equal } from '../src/core/json.js';
import { mergeSave } from '../src/core/merge.js';
import { exportSections } from '../src/core/sections.js';
import { downSave, upSave, downRecord14, upRecord14, downRelease, REV14_SECTIONS } from '../src/core/v39.js';
import { release, filesFor, rulesFor } from '../support/test-helpers.mjs';

// Trimmed, anonymized copy of a real 39/14 State Editor "All sections" save (MHA TEST game, 2026-12-18): the whole
// entity table with every component, two-space formatting. See test/fixtures/README.md.
const TEXT = readFileSync(new URL('./fixtures/v39_14-table.json', import.meta.url), 'utf8');
const PROJECTION_TEXT = readFileSync(new URL('./fixtures/v39_9-projection.json', import.meta.url), 'utf8');
const load = () => parseSave(TEXT);
const out = (result, save) => serialize(restoreShape(result.save, saveShape.get(save)));
const rules = rulesFor('mha');
const records = (save, section) => save[`entities.${section}`];

// Release sections holding the save's own Quest/StoryStart/NPCType/GameMode records, in the 39/9 (= v38) shape or the
// revision-14 shape, plus its trigger definitions.
function sections(save, layout) {
  const result = {};
  for (const [section, type] of Object.entries(REV14_SECTIONS)) {
    if (section === 'quests') continue; // runtime quests: not authored entries of these tests
    result[section] = Object.fromEntries(Object.entries(records(save, section)).map(([id, r]) => [id, layout === 14 ? clone(r) : downRecord14(r, type)]));
  }
  result.triggerDefinitions = clone(records(save, 'triggerDefinitions'));
  return result;
}
async function job(save, before, after) {
  const b = await release(before, 'old'), t = await release(after, 'new');
  return { save, base: b.manifest, target: t.manifest, rules, files: filesFor(b, t, rules) };
}

test('39/14 saves are accepted: the All sections JSON is the whole entity table, with names on Name components', () => {
  const save = load(), adapter = adapterFor(save);
  assert.equal(adapter.version, 39); assert.equal(adapter.revision, 14);
  assert.equal(adapter.projection, false); assert.equal(adapter.untested, false);
  assert.match(adapter.warning, /revision 14/);
  assert.ok(saveShape.get(save).byId, 'kept as an entity table, not the 39/9 projection');
  for (const [section, type] of Object.entries(REV14_SECTIONS)) for (const r of Object.values(records(save, section))) {
    assert.equal(typeof r.components.Name.name, 'string', `${section} ${r.id} Name`);
    assert.ok(!('name' in r.components[type]), `${section} ${r.id} has no role name`);
  }
  for (const [version, revision] of [[39, 10], [39, 13], [39, 15]]) assert.throws(() => adapterFor({ ...save, heroesVersion: version, compatibilityRevision: revision }), /Unsupported.*39\/14/);
});

test('39/14 lossless round trip: layout, down/up conversion and an update without release changes leave every byte', async () => {
  const save = load(), shape = saveShape.get(save);
  assert.equal(serialize(restoreShape(save, shape)), TEXT);
  const down = downSave(save);
  for (const [section, type] of Object.entries(REV14_SECTIONS)) for (const r of Object.values(down[`entities.${section}`])) {
    assert.equal(typeof r.components[type].name, 'string'); assert.ok(!r.components.Name && !r.components.Description);
  }
  assert.equal(serialize(restoreShape(upSave(down, save), shape)), TEXT);
  for (const [section, type] of Object.entries(REV14_SECTIONS)) for (const r of Object.values(records(save, section))) {
    assert.equal(JSON.stringify(upRecord14(downRecord14(r, type), r, type)), JSON.stringify(r), `${section} ${r.id}`);
    assert.ok(equal(upRecord14(downRecord14(r, type), undefined, type), r), `${section} ${r.id} as a new record`);
  }
  const result = mergeSave(await job(save, sections(save), sections(save)));
  assert.ok(result.save, result.report.blocked.join('\n'));
  assert.equal(out(result, save), TEXT, 'an update without release changes leaves every byte as it was');
  assert.deepEqual(exportSections(save, result.save, shape), [], 'a whole-table save is pasted whole');
});

for (const layout of [9, 14]) test(`39/14 merge of a release in the ${layout === 14 ? 'revision-14' : '39/9'} layout: texts land on Name/Description/DamageAffinities, new entries wait for a new game`, async () => {
  const save = load(), before = sections(save, layout), after = clone(before);
  const start = Object.keys(before.storyStarts)[0], mode = Object.keys(before.gameModes)[0], type = Object.keys(before.npcTypes)[0];
  if (layout === 14) {
    after.storyStarts[start].components.Description.text = 'A new story start text.';
    after.gameModes[mode].components.Description.text = 'A new game mode text.';
    after.npcTypes[type].components.DamageAffinities = { resistances: ['fire'] };
  } else {
    after.storyStarts[start].components.StoryStart.description = 'A new story start text.';
    after.gameModes[mode].components.GameMode.description = 'A new game mode text.';
    after.npcTypes[type].components.NPCType.resistances = ['fire'];
  }
  const def = Object.keys(before.triggerDefinitions)[0];
  after.triggerDefinitions.newDef01 = clone(before.triggerDefinitions[def]);
  after.triggerDefinitions.newDef01.id = 'newDef01';
  after.triggerDefinitions.newDef01.components.TriggerDefinition.name = 'Fixture: a new trigger';
  const result = mergeSave(await job(save, before, after));
  assert.ok(result.save, result.report.blocked.join('\n'));
  const merged = parseSave(out(result, save)), orig = load();
  const s = records(merged, 'storyStarts')[start].components, g = records(merged, 'gameModes')[mode].components, n = records(merged, 'npcTypes')[type].components;
  assert.equal(s.Description.text, 'A new story start text.'); assert.ok(!('description' in s.StoryStart) && !('name' in s.StoryStart));
  assert.equal(s.Name.name, records(orig, 'storyStarts')[start].components.Name.name);
  assert.deepEqual(Object.keys(s), Object.keys(records(orig, 'storyStarts')[start].components), 'component order kept');
  assert.equal(g.Description.text, 'A new game mode text.'); assert.ok(!('description' in g.GameMode));
  assert.deepEqual(n.DamageAffinities, { resistances: ['fire'] }); assert.ok(!('resistances' in n.NPCType));
  // State Editor ID lock: the new definition is not added; it is listed for a new game.
  assert.ok(!records(merged, 'triggerDefinitions').newDef01 && !Object.values(records(merged, 'triggerDefinitions')).some(r => r.components.TriggerDefinition.name === 'Fixture: a new trigger'));
  assert.ok(result.report.needsNewGame.some(e => JSON.stringify(e).includes('Fixture: a new trigger')), JSON.stringify(result.report.needsNewGame));
  // Every other record is exactly the save's.
  for (const [key, value] of Object.entries(orig)) if (key.startsWith('entities.')) for (const [id, r] of Object.entries(value)) {
    if ([start, mode, type].includes(id)) continue;
    assert.equal(JSON.stringify(records(merged, key.slice(9))[id]), JSON.stringify(r), `${key} ${id} unchanged`);
  }
});

test('a revision-14 release into a 39/9 save: the save keeps its 39/9 shape (role fields, no new components)', async () => {
  const save = parseSave(PROJECTION_TEXT), raw = JSON.parse(PROJECTION_TEXT);
  const start = Object.keys(raw.storyStarts)[0], data = raw.storyStarts[start];
  const as14 = text => ({ [start]: { id: start, components: { StoryStart: Object.fromEntries(Object.entries(data).filter(([k]) => !['name', 'description', 'startingItems'].includes(k))),
    Name: { name: data.name ?? start }, Description: { text } } } });
  const result = mergeSave(await job(save, { storyStarts: as14(data.description) }, { storyStarts: as14('A new story start text.') }));
  assert.ok(result.save, result.report.blocked.join('\n'));
  const merged = JSON.parse(out(result, save));
  assert.equal(merged.storyStarts[start].description, 'A new story start text.');
  assert.deepEqual(Object.keys(merged.storyStarts[start]), Object.keys(raw.storyStarts[start]), 'same 39/9 fields, no Name/Description');
  assert.equal(merged.compatibilityRevision, 9);
});

test('39/9 release records pass the revision-14 rules untouched; revision-14 records down-convert by the converter rules', () => {
  const v399 = { 'target:entries/storyStarts/0.json': { S: { id: 'S', components: { StoryStart: { name: 'S', description: 'd', startingItems: [] } } } },
    'target:entries/npcTypes/0.json': { T: { id: 'T', components: { NPCType: { name: 'T', description: 'd', resistances: ['x'] } } } } };
  const same = downRelease({ files: v399, base: undefined, target: { entries: {}, sections: {} } }).files;
  for (const path of Object.keys(v399)) assert.equal(same[path], v399[path], path);
  const v3914 = { 'target:entries/storyStarts/0.json': { S: { id: 'S', components: { StoryStart: { isDefault: true }, Name: { name: 'S' }, Description: { text: 'd' }, StartingItems: { items: ['i'] } } } },
    'target:entries/npcTypes/0.json': { T: { id: 'T', components: { NPCType: {}, Template: {}, Name: { name: 'T' }, Description: { text: 'd' }, DamageAffinities: { immunities: ['y'] } } } },
    'target:entries/quests/0.json': { Q: { id: 'Q', components: { Quest: { status: 'active' }, Name: { name: 'Q' } } } },
    'target:entries/gameModes/0.json': { G: { id: 'G', components: { GameMode: { difficulty: 'normal' }, Name: { name: 'G' }, Description: { text: 'g' } } } } };
  const manifest = { entries: { storyStarts: { S: { file: '0.json', name: 'S' } }, quests: { Q: { file: '0.json', name: 'old' } } }, sections: {} };
  const down = downRelease({ files: v3914, base: undefined, target: manifest });
  assert.deepEqual(down.files['target:entries/storyStarts/0.json'].S.components, { StoryStart: { isDefault: true, name: 'S', description: 'd', startingItems: ['i'] } });
  assert.deepEqual(down.files['target:entries/npcTypes/0.json'].T.components, { NPCType: { name: 'T', description: 'd', immunities: ['y'] }, Template: {} });
  assert.deepEqual(down.files['target:entries/quests/0.json'].Q.components, { Quest: { status: 'active', name: 'Q' } });
  assert.deepEqual(down.files['target:entries/gameModes/0.json'].G.components, { GameMode: { difficulty: 'normal', name: 'G', description: 'g' } });
  assert.equal(down.target.entries.quests.Q.name, 'Q', 'entry names come from the Name component');
  // Empty lists have no revision-14 component (converter rule): none is written back.
  const back = upRecord14({ id: 'T', components: { NPCType: { name: 'T', description: '', resistances: [], immunities: [] } } }, undefined, 'NPCType');
  assert.deepEqual(back.components, { NPCType: {}, Name: { name: 'T' }, Description: { text: '' } });
  const s = upRecord14({ id: 'S', components: { StoryStart: { name: 'S', startingItems: [] } } }, undefined, 'StoryStart');
  assert.ok(!s.components.StartingItems);
});

test('a 39/9 save is converted exactly as before: no revision-14 conversion runs on it', () => {
  const save = parseSave(PROJECTION_TEXT), down = downSave(save);
  for (const section of Object.keys(REV14_SECTIONS)) assert.equal(down[`entities.${section}`], save[`entities.${section}`], section);
  const up = upSave(down, save);
  for (const section of Object.keys(REV14_SECTIONS)) assert.equal(up[`entities.${section}`], save[`entities.${section}`], section);
  assert.equal(serialize(restoreShape(up, saveShape.get(save))), PROJECTION_TEXT);
});
