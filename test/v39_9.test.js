import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { adapterFor } from '../src/core/adapters.js';
import { parseSave, saveShape, restoreShape, serialize, clone } from '../src/core/json.js';
import { mergeSave } from '../src/core/merge.js';
import { exportSections } from '../src/core/sections.js';
import { downSave, upSave, downRecord, upRecord, SPLIT_SECTIONS } from '../src/core/v39.js';
import { release, filesFor, rulesFor } from '../support/test-helpers.mjs';

// Trimmed, anonymized copy of a real 2.67 (39/9) State Editor "All Sections" save: same layout, key order and field
// shapes; prose and image links replaced. See test/fixtures/README.md.
const TEXT = readFileSync(new URL('./fixtures/v39_9-projection.json', import.meta.url), 'utf8');
const load = () => parseSave(TEXT);
const out = (result, save) => restoreShape(result.save, saveShape.get(save));
const asV38Trigger = data => { const { script, definitionId: _d, ...rest } = clone(data); return script ? { ...rest, script } : rest; };

async function job(save, edit = () => {}) {
  const raw = JSON.parse(TEXT), before = { triggerDefinitions: {}, regions: {}, worldLore: {}, npcs: {}, quests: {}, narrativeEvents: {} };
  for (const [id, data] of Object.entries(raw.triggerDefinitions)) before.triggerDefinitions[id] = asV38Trigger(data);
  for (const [id, data] of Object.entries(raw.regions)) {
    before.regions[id] = { name: id, basicInfo: 'Region text', realm: data.parentRealm, x: data.gridPosition.x, y: data.gridPosition.y };
  }
  const after = clone(before);
  edit(before, after, raw);
  const b = await release(before, 'old'), t = await release(after, 'new'), rules = rulesFor('mha');
  return { save, base: b.manifest, target: t.manifest, rules, files: filesFor(b, t, rules) };
}

test('39/9 saves are accepted; the State Editor projection is recognized', () => {
  const save = load(), adapter = adapterFor(save);
  assert.equal(adapter.version, 39); assert.equal(adapter.revision, 9);
  assert.equal(adapter.projection, true); assert.equal(adapter.untested, false);
  assert.match(adapter.warning, /2\.67 save format/);
  assert.ok(save['entities.parties'].party001.components.Party.triggers, 'parties read into the flat records layout');
  assert.equal(Object.values(save['entities.parties'].party001.components.Party.triggers).every(v => v === true), true);
  for (const [version, revision] of [[39, 5], [39, 10], [40, 1]]) assert.throws(() => adapterFor({ ...save, heroesVersion: version, compatibilityRevision: revision }), /Unsupported/);
});

test('39/9 layout: reading and writing back gives the identical text', () => {
  const save = load();
  assert.equal(serialize(restoreShape(save, saveShape.get(save))), TEXT);
});

test('39/9 lossless round trip: down-converting and up-converting with no release changes gives the identical save', async () => {
  const save = load();
  assert.equal(serialize(restoreShape(upSave(downSave(save), save), saveShape.get(save))), TEXT);
  const result = mergeSave(await job(save));
  assert.ok(result.save, result.report.blocked.join('\n'));
  assert.equal(serialize(out(result, save)), TEXT, 'an update without release changes leaves every byte as it was');
  assert.deepEqual(exportSections(save, result.save, saveShape.get(save)), []);
});

test('39/9 merge: updates triggers and role fields, never adds records (State Editor ID lock), keeps player state', async () => {
  const save = load();
  const raw = JSON.parse(TEXT), defId = Object.keys(raw.triggerDefinitions).find(id => raw.triggerDefinitions[id].script === '' &&
    Object.values(raw.parties.party001.triggers).some(t => t.name === raw.triggerDefinitions[id].name));
  const region = Object.keys(raw.regions)[0];
  const result = mergeSave(await job(save, (before, after) => {
    after.triggerDefinitions[defId].conditions = [...after.triggerDefinitions[defId].conditions, { type: 'read-number', key: 'fixture', operator: 'equals', value: 1 }];
    after.triggerDefinitions['Fixture: new trigger'] = { name: 'Fixture: new trigger', recurring: true, conditions: [], effects: [] };
    after.regions[region].basicInfo = 'New region text'; after.regions[region].x = 42;
    after.worldLore['Fixture Lore'] = { name: 'Fixture Lore', text: 'New lore' };
    after.npcs['Fixture Hero'] = { name: 'Fixture Hero', basicInfo: 'A new hero.', level: 3 };
    after.quests['Fixture Quest'] = { name: 'Fixture Quest', questStatement: 'Do the thing.' };
    after.narrativeEvents.fixture_event = { title: 'Fixture Event', beats: 'Things happen.', targetTurns: 3, onCompleteEffects: [] };
  }));
  assert.ok(result.save, result.report.blocked.join('\n'));
  const doc = out(result, save), P = doc.parties.party001, P0 = raw.parties.party001;
  assert.deepEqual(Object.keys(doc), Object.keys(raw), 'same top-level sections in the same order');
  assert.equal(doc.heroesVersion, 39); assert.equal(doc.compatibilityRevision, 9);
  // Player state is untouched.
  for (const key of ['chatLog', 'characters', 'premadeCharacters', 'abilities', 'traits', 'areas', 'locations', 'factions', 'worldLore']) assert.deepEqual(doc[key], raw[key], key);
  for (const key of ['engineState', 'uiState', 'partyState', 'gameSettings', 'systemResults', 'turnData', 'partyConfig', 'arcs', 'questTriggers']) assert.deepEqual(P[key], P0[key], key);
  for (const [id, quest] of Object.entries(P0.quests)) assert.deepEqual(P.quests[id], quest);
  for (const [id, event] of Object.entries(P0.narrativeEvents)) assert.deepEqual(P.narrativeEvents[id], event);
  // Definition and its pristine runtime copy updated; definitionId and the empty script kept in place.
  const def = doc.triggerDefinitions[defId];
  assert.equal(def.conditions.at(-1).key, 'fixture'); assert.deepEqual(Object.keys(def), Object.keys(raw.triggerDefinitions[defId]));
  const [runtimeId, runtime] = Object.entries(P.triggers).find(([id]) => P0.triggers[id]?.name === def.name);
  assert.equal(runtime.conditions.at(-1).key, 'fixture'); assert.equal(runtime.script, '');
  assert.equal(runtime.definitionId, P0.triggers[runtimeId].definitionId); assert.deepEqual(Object.keys(runtime), Object.keys(P0.triggers[runtimeId]));
  // 2.67 State Editor ID lock: a pasted save may not add records, so the new trigger, NPC, quest and event are not
  // added; each one is listed under Needs a new game.
  assert.ok(!Object.values(doc.triggerDefinitions).some(d => d.name === 'Fixture: new trigger'));
  assert.deepEqual(Object.keys(P.triggers), Object.keys(P0.triggers));
  for (const name of ['Fixture: new trigger', 'Fixture Hero', 'Fixture Quest']) {
    assert.ok(result.report.needsNewGame.some(n => n.name === name && /New entry not added/.test(n.message)), name);
  }
  assert.ok(result.report.changes.every(c => c.kind !== 'added'), 'no addition is reported as done');
  assert.ok(result.report.warnings.some(w => /IDs cannot be edited/.test(w)));
  // Region: the role field changed (gridPosition); text that lives outside the save is reported, never written.
  assert.deepEqual(doc.regions[region], { ...raw.regions[region], gridPosition: { ...raw.regions[region].gridPosition, x: 42 } });
  assert.ok(Object.values(doc.regions).every(r => !('name' in r || 'basicInfo' in r || 'realm' in r || 'x' in r)));
  assert.ok(result.report.needsNewGame.some(n => n.section === 'regions' && /names, descriptions/.test(n.message)));
  // New lore cannot be held by the format: not added, reported.
  assert.equal(Object.keys(doc.worldLore).length, Object.keys(raw.worldLore).length);
  assert.ok(result.report.needsNewGame.some(n => n.section === 'worldLore' && n.name === 'New entries'));
  for (const key of ['npcs', 'triggerDefinitions', 'traits', 'abilities', 'itemTypes']) assert.deepEqual(Object.keys(doc[key]), Object.keys(raw[key]), key);
  assert.deepEqual(Object.keys(P.quests), Object.keys(P0.quests)); assert.deepEqual(Object.keys(P.narrativeEvents), Object.keys(P0.narrativeEvents));
  assert.ok(!result.report.warnings.some(w => /without a title/.test(w)));
  // No record gained a components envelope or an id field.
  for (const [key, value] of Object.entries(doc)) if (SPLIT_SECTIONS[key] || ['npcs', 'triggerDefinitions'].includes(key)) {
    for (const record of Object.values(value)) assert.ok(!('components' in record) && !('id' in record), key);
  }
  // Files to paste follow the 2.67.3 State Editor tree: top-level collections whole, a party split into its files.
  const files = exportSections(save, result.save, saveShape.get(save));
  assert.deepEqual(files.map(s => [s.name, s.path]).sort(), [['parties.party001.triggers', 'Mechanics › Advanced › Triggers'],
    ['regions', 'Map › Regions'], ['triggerDefinitions', 'Mechanics › Advanced › Trigger Definitions']]);
  assert.deepEqual(files.find(s => s.name === 'parties.party001.triggers').value, doc.parties.party001.triggers);
});

test('39/9 references: definitions keep quest and event keys, runtime copies use runtime IDs, trait lists keep generated IDs', async () => {
  // Found in a live paste-back: 2.67 trigger definitions name quests and events by their definition keys (runtime triggers
  // use the party's runtime IDs), and a trait added in Studio has a generated ID the State Editor refuses to see renamed.
  const doc0 = JSON.parse(TEXT);
  doc0.traits.qFdkn6Jx = { ...clone(Object.values(doc0.traits)[0]), name: 'Fixture Course' };
  const text = JSON.stringify(doc0, null, 2), save = parseSave(text);
  const [questId, quest] = Object.entries(doc0.parties.party001.quests)[0];
  const [eventId, event] = Object.entries(doc0.parties.party001.narrativeEvents)[0];
  // An existing trigger whose release update appends quest and event conditions (new paths, which the editor accepts).
  const defId = Object.keys(doc0.triggerDefinitions).find(id => doc0.triggerDefinitions[id].script === '' &&
    Object.values(doc0.parties.party001.triggers).some(t => t.name === doc0.triggerDefinitions[id].name));
  const defName = doc0.triggerDefinitions[defId].name;
  const asRelease = list => list.map(v => v === 'qFdkn6Jx' ? 'Fixture Course' : v);
  const category = data => ({ name: 'Path', ...clone(data), traits: asRelease(data.traits),
    subcategories: data.subcategories.map(sub => ({ ...sub, traits: asRelease(sub.traits) })) });
  const result = mergeSave(await job(save, (before, after) => {
    before.traitCategories = { Path: category(doc0.traitCategories.Path) };
    after.traitCategories = { Path: { ...category(doc0.traitCategories.Path), maxSelections: 2 } };
    before.quests[quest.definitionId] = after.quests[quest.definitionId] = { name: quest.name, questStatement: quest.questStatement };
    before.narrativeEvents[event.originId] = after.narrativeEvents[event.originId] = { beats: event.beats, targetTurns: event.targetTurns };
    after.triggerDefinitions[defId].conditions = [...after.triggerDefinitions[defId].conditions,
      { type: 'quest-status', questId: quest.definitionId, operator: 'equals', value: 'accepted' },
      { type: 'narrative-event-status', eventId: event.originId, operator: 'equals', value: 'stopped' }];
  }));
  assert.ok(result.save, result.report.blocked.join('\n'));
  const doc = restoreShape(result.save, saveShape.get(save));
  const def = doc.triggerDefinitions[defId];
  assert.deepEqual([def.conditions.at(-2).questId, def.conditions.at(-1).eventId], [quest.definitionId, event.originId]);
  const runtime = Object.values(doc.parties.party001.triggers).find(t => t.name === defName);
  assert.deepEqual([runtime.conditions.at(-2).questId, runtime.conditions.at(-1).eventId], [questId, eventId]);
  // The category update lands; the generated trait ID stays where the save had it.
  assert.equal(doc.traitCategories.Path.maxSelections, 2);
  assert.deepEqual(doc.traitCategories.Path.traits, doc0.traitCategories.Path.traits);
  assert.deepEqual(doc.traitCategories.Path.subcategories, doc0.traitCategories.Path.subcategories);
});

test('39/9 with full components: down/up rebuild reproduces every record exactly', () => {
  const records = {
    regions: { R1: { id: 'R1', components: { Region: { parentRealm: 'W', gridPosition: { x: 1, y: 2 } }, Order: { order: 0 }, Name: { name: 'R one' },
      Description: { text: 'r' }, Discovery: { initialKnown: true }, Secrets: { text: 's' }, SceneImages: { map: 'm' }, Place: {}, NPCLevelRange: { min: 1, max: 5 }, FactionPresence: { factionIds: ['F1'] } } } },
    locations: { L1: { id: 'L1', components: { Location: { entryAreaId: 'A1', parentRegion: 'R1' }, Order: { order: 0 }, Name: { name: 'L one' }, Description: { text: 'l' },
      Discovery: { initialKnown: false, hidden: true }, DetailGeneration: { detailType: 'd', complexityType: 'c' }, Secrets: { text: 's' }, SceneImages: {},
      Place: {}, Transform: { position: { x: 3, y: 4, z: 0 }, rotation: 0 }, CircleCollider2D: { radius: 2 }, Extra: { keep: 1 } } } },
    areas: { A1: { id: 'A1', components: { Area: { parentLocation: 'L1' }, Name: { name: 'A one' }, Description: { text: 'a' }, SceneImages: { establishingShot: 'e' }, Place: {}, PlacePaths: { placeIds: ['A2'] } } },
      A2: { id: 'A2', components: { Area: { parentLocation: 'L1' }, Name: { name: 'A two' }, Description: { text: '' } } } },
    factions: { F1: { id: 'F1', components: { Faction: { factionType: 'major' }, Order: { order: 0 }, Name: { name: 'F' }, Description: { text: 'f' }, Discovery: { initialKnown: true }, Secrets: { text: 's' } } } },
    worldLore: { W1: { id: 'W1', components: { WorldLore: { type: 'worldLore' }, Name: { name: 'W' }, Description: { text: 'w' }, Order: { order: 0 } } } },
    narrativeEvents: { E1: { id: 'E1', components: { NarrativeEvent: { beats: 'b', status: 'inactive' }, Name: { name: 'Title' } } } },
    skills: { S1: { id: 'S1', components: { Skill: { attribute: 'power', type: 'utility' }, Template: {}, Order: { order: 0 }, Name: { name: 'S' }, Description: { text: 'd' } } } },
    resourceSettings: { health: { id: 'health', components: { Resource: { maxValue: 1 }, Template: {}, Order: { order: 0 }, Name: { name: 'health' } } } },
    traitCategories: { T1: { id: 'T1', components: { TraitCategory: { traits: [] }, Template: {}, Order: { order: 0 }, Name: { name: 'T' }, Description: { text: 't' } } } },
    worldVoices: { V1: { id: 'V1', components: { WorldVoice: { voiceTag: 'v' }, Template: {}, Order: { order: 0 }, Name: { name: 'Voice' } } } },
  };
  const save = { heroesVersion: 39, compatibilityRevision: 9, ...Object.fromEntries(Object.entries(records).map(([s, v]) => [`entities.${s}`, v])) };
  const owned = new Map([['L1', ['A1', 'A2']]]), parentOf = new Map([['A1', 'L1'], ['A2', 'L1']]);
  for (const [section, type] of Object.entries(SPLIT_SECTIONS)) for (const record of Object.values(records[section] || {})) {
    const down = downRecord(record, type, owned);
    assert.equal(JSON.stringify(upRecord(down, record, type, parentOf)), JSON.stringify(record), `${section} rebuild`);
  }
  assert.deepEqual(upSave(downSave(save), save), save);
  const location = downSave(save)['entities.locations'].L1.components.Location;
  assert.deepEqual([location.name, location.region, location.x, location.radius, location.hidden, Object.keys(location.areas)], ['L one', 'R1', 3, 2, true, ['A1', 'A2']]);
  // A changed field is written to its v39 home; "hidden" never lands on a Region.
  const region = downSave(save)['entities.regions'].R1;
  region.components.Region.x = 9; region.components.Region.hidden = true; region.components.Region.basicInfo = 'new';
  const up = upRecord(region, records.regions.R1, 'Region');
  assert.deepEqual(up.components.Region, { parentRealm: 'W', gridPosition: { x: 9, y: 2 } });
  assert.equal(up.components.Description.text, 'new'); assert.ok(!('hidden' in up.components.Discovery));
  // A new lore record always carries its WorldLore role.
  const lore = upRecord({ id: 'W2', components: { WorldLore: { name: 'New', text: 'x' } } }, undefined, 'WorldLore');
  assert.deepEqual(lore.components, { WorldLore: {}, Name: { name: 'New' }, Description: { text: 'x' } });
});
