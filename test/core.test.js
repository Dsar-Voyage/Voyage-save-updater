import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { canonical, hash, clone, sourceValue, sha256, parseSave, serialize } from '../src/core/json.js';
import { adapterFor, readData, writeData } from '../src/core/adapters.js';
import { detectRelease, planUpdate } from '../src/core/releases.js';
import { mergeSave, makeIdFactory, validateTriggers } from '../src/core/merge.js';
import { loaderTables, refreshStorage } from '../src/core/storage.js';
import { pinnedUrl, mapLimit, fetchPinned } from '../src/network.js';
import { syntheticSave, release, filesFor, rulesFor } from '../support/test-helpers.mjs';

const trigger = (name, script = '', recurring = true) => ({ name, recurring, conditions: [], effects: [], script });
const setup = async (before, after, world = 'mha') => {
  const base = await release(before, 'old'), target = await release(after, 'new'), rules = rulesFor(world);
  const save = syntheticSave(before);
  return { save, base: base.manifest, target: target.manifest, rules, files: filesFor(base, target, rules), releases: [base, target] };
};
const party = save => save['entities.parties'].party001.components.Party;
const runtime = (save, name) => Object.entries(save['entities.Trigger']).find(([, r]) => r.components.Trigger.name === name);

test('Python hashing separators, Unicode order, lossless numeric forms and round-trip JSON', async () => {
  assert.equal(canonical({ z: ['é', 2], a: true }), '{"a": true, "z": ["é", 2]}');
  const text = '{"entry":{"z":1.0,"a":[1e-07,-0.0,"x\\\"y"]}}';
  assert.equal(sourceValue(text, 'entry'), '{"a": [1e-07, -0.0, "x\\\"y"], "z": 1.0}');
  assert.equal(await hash({ z: 1, a: [1e-7, -0, 'x"y'] }, { '/z': '1.0', '/a/0': '1e-07', '/a/1': '-0.0' }), await sha256(sourceValue(text, 'entry')));
  assert.throws(() => parseSave('[]'), /whole game state/);
  assert.deepEqual(parseSave('\uFEFF{"a":1}'), { a: 1 });
  assert.equal(serialize({ z: 1, a: 2 }), '{\n  "z": 1,\n  "a": 2\n}');
});

test('strict format routing rejects unknown versions/revisions and malformed parties', () => {
  const save = syntheticSave({ triggerDefinitions: { A: trigger('A') } });
  assert.equal(adapterFor(save).untested, false);
  for (const revision of [3, 4]) assert.equal(adapterFor({ ...save, heroesVersion: 39, compatibilityRevision: revision }).untested, true);
  for (const [version, revision] of [[37, 7], [38, 8], [39, 5], [40, 1]]) assert.throws(() => adapterFor({ ...save, heroesVersion: version, compatibilityRevision: revision }), /Unsupported/);
  assert.throws(() => adapterFor({ heroesVersion: 38, compatibilityRevision: 7 }), /whole game state/);
});

test('three-way authored merge preserves NPC, quest, event, lore and player runtime fields', async () => {
  const before = { triggerDefinitions: { A: trigger('A') }, npcs: { Friend: { name: 'Friend', basicInfo: 'old', currentLocation: 'Home', level: 1, hpCurrent: 100 } },
    quests: { Quest: { name: 'Quest', questStatement: 'old', status: 'hidden' } },
    narrativeEvents: { event: { title: 'Old', beats: 'old', status: 'inactive', turnsActive: 0 } },
    worldLore: { Lore: { name: 'Lore', text: 'old' } }, storySettings: { a: 1, b: 2, c: 1 } };
  const after = clone(before);
  after.npcs.Friend.basicInfo = 'new'; after.npcs.Friend.level = 10; after.npcs.Friend.hpCurrent = 300;
  after.quests.Quest.questStatement = 'new'; after.narrativeEvents.event.beats = 'new'; after.narrativeEvents.event.title = 'New';
  after.worldLore.Lore.text = 'new'; after.storySettings = { a: 3, b: 4, c: 1 };
  const job = await setup(before, after), npc = job.save['entities.npcs'].Friend.components.NPC;
  Object.assign(npc, { currentLocation: 'Away', currentArea: 'Roof', status: 'injured', level: 22, hpCurrent: 13, relationships: { Player: 70 }, basicInfo: 'custom' });
  const q = Object.values(job.save['entities.quests'])[0].components.Quest; q.status = 'completed';
  const ev = Object.values(job.save['entities.narrativeEvents'])[0].components.NarrativeEvent; ev.status = 'active'; ev.turnsActive = 9;
  job.save['entities.worldLore'].Lore.components.WorldLore.gameTick = 123;
  job.save.storySettings.b = 9; job.save.storySettings.c = 7;
  const untouched = clone(job.save), result = mergeSave(job);
  assert.ok(result.save); assert.deepEqual(job.save, untouched, 'pure engine does not mutate its inputs');
  const updated = result.save['entities.npcs'].Friend.components.NPC;
  assert.equal(updated.basicInfo, 'new');
  for (const key of ['currentLocation', 'currentArea', 'status', 'level', 'hpCurrent', 'relationships']) assert.deepEqual(updated[key], npc[key]);
  assert.equal(Object.values(result.save['entities.quests'])[0].components.Quest.status, 'completed');
  const event = Object.values(result.save['entities.narrativeEvents'])[0].components.NarrativeEvent;
  assert.equal(event.beats, 'new'); assert.equal(event.title, 'New'); assert.equal(event.status, 'active'); assert.equal(event.turnsActive, 9);
  assert.equal(result.save['entities.worldLore'].Lore.components.WorldLore.gameTick, 123);
  assert.deepEqual(result.save.storySettings, { a: 3, b: 9, c: 7 });
  for (const key of ['entities.characters', 'entities.InventoryItem', 'chatLog']) assert.deepEqual(result.save[key], untouched[key]);
  assert.deepEqual(party(result.save).partyState, party(untouched).partyState);
  assert.ok(result.report.conflicts.some(c => c.field === 'basicInfo'));
  assert.ok(result.report.conflicts.some(c => c.field === 'b'));
});

test('runtime triggers only follow pristine BASE; consumed, fired, opt-out and changed copies stay safe; insertion order', async () => {
  const before = { triggerDefinitions: { A: trigger('A', 'old'), Consumed: trigger('Consumed', '', false),
    Custom: trigger('Custom', 'old'), Removed: trigger('Removed'), ChangedRemoved: trigger('ChangedRemoved'), Z: trigger('Z') } };
  const after = { triggerDefinitions: { A: trigger('A', 'new'), B: trigger('B'), C: trigger('C'),
    Consumed: trigger('Consumed', 'new', false), Custom: trigger('Custom', 'new'),
    'Battle Trial: lottery new': trigger('Battle Trial: lottery new', '', false),
    'Mechanics: level cap new': trigger('Mechanics: level cap new', '', false), FiredNew: trigger('FiredNew', '', false), Z: trigger('Z') } };
  const job = await setup(before, after), p = party(job.save);
  const [consumedId] = runtime(job.save, 'Consumed'); delete p.triggers[consumedId]; delete job.save['entities.Trigger'][consumedId];
  runtime(job.save, 'Custom')[1].components.Trigger.script = 'player changed';
  runtime(job.save, 'ChangedRemoved')[1].components.Trigger.script = 'changed';
  job.save['entities.Trigger'].fired001 = { id: 'fired001', components: { Trigger: trigger('FiredNew', '', false) } };
  p.engineState.triggerCount.fired001 = 1;
  const result = mergeSave(job), out = result.save;
  assert.ok(out);
  assert.equal(runtime(out, 'A')[1].components.Trigger.script, 'new');
  assert.equal(runtime(out, 'Custom')[1].components.Trigger.script, 'player changed');
  assert.ok(!runtime(out, 'Consumed')); assert.ok(!runtime(out, 'Removed')); assert.ok(runtime(out, 'ChangedRemoved'));
  const names = Object.keys(party(out).triggers).map(id => out['entities.Trigger'][id].components.Trigger.name);
  assert.deepEqual(names.slice(0, 3), ['A', 'B', 'C']);
  assert.ok(!names.includes('FiredNew')); assert.ok(!names.some(n => /lottery|level cap/.test(n)));
  for (const name of ['B', 'C']) assert.match(runtime(out, name)[0], /^[A-Za-z0-9_-]{8}$/);
  assert.equal(out['entities.triggerDefinitions'].A.components.TriggerDefinition.script, 'new');
  assert.ok(result.report.conflicts.some(c => c.name === 'Custom'));
});

test('removed unchanged runtime entries disappear; changed entries and protected world records remain', async () => {
  const before = { triggerDefinitions: { A: trigger('A') }, quests: { Plain: { name: 'Plain', status: 'hidden' }, Played: { name: 'Played', status: 'hidden' } },
    npcs: { Protected: { name: 'Protected', basicInfo: 'x' } }, aiInstructions: { old: 'x', customized: 'x' } };
  const after = { triggerDefinitions: before.triggerDefinitions, quests: {}, npcs: {}, aiInstructions: {} };
  const job = await setup(before, after);
  Object.values(job.save['entities.quests']).find(r => r.components.Quest.name === 'Played').components.Quest.status = 'completed';
  job.save.aiInstructions.customized = 'save';
  const out = mergeSave(job);
  assert.equal(Object.keys(out.save['entities.quests']).length, 1);
  assert.equal(Object.values(out.save['entities.quests'])[0].components.Quest.name, 'Played');
  assert.ok(out.save['entities.npcs'].Protected); assert.ok(out.report.needsNewGame.length);
  assert.deepEqual(out.save.aiInstructions, { customized: 'save' });
});

test('typed location references use save IDs; protected names and area ownership never change', async () => {
  const before = { locations: { Home: { name: 'Home', basicInfo: 'old', areas: { Room: { description: 'old', paths: [] } } }, Other: { name: 'Other', areas: {} } },
    triggerDefinitions: { A: { ...trigger('A'), conditions: [{ type: 'party-location', value: 'Home' }] } } };
  const after = clone(before); after.locations.Home.basicInfo = 'new';
  after.locations.Other.areas.Room = after.locations.Home.areas.Room; delete after.locations.Home.areas.Room;
  after.triggerDefinitions.A.script = 'new'; after.triggerDefinitions.A.effects = [{ type: 'npc-placement', location: 'Home', area: 'Room' }];
  const job = await setup(before, after);
  job.save['entities.locations'].loc00001 = { ...job.save['entities.locations'].Home, id: 'loc00001' }; delete job.save['entities.locations'].Home;
  runtime(job.save, 'A')[1].components.Trigger.conditions[0].value = 'loc00001';
  const out = mergeSave(job);
  const tr = runtime(out.save, 'A')[1].components.Trigger;
  assert.equal(tr.conditions[0].value, 'loc00001'); assert.equal(tr.effects[0].location, 'loc00001'); assert.equal(tr.effects[0].area, 'Room');
  assert.ok(out.save['entities.locations'].loc00001.components.Location.areas.Room);
  assert.ok(!out.save['entities.locations'].Other.components.Location.areas.Room);
  assert.ok(out.report.needsNewGame.length >= 1);
});

test('read-only storage extracted as JSON, all other keys kept, incomplete chunks never overwrite', () => {
  const rules = rulesFor('mha');
  const triggers = {
    'Pack: load 1': trigger('Pack: load 1', 'const D={"L_p1":"new","EVY1":"year","playerKey":"bad"};let changed=false;'),
    'Event Lazy: load 1': trigger('Event Lazy: load 1', 'const D=[["evt",0,6,"abc"],["evt",3,6,"def"],["broken",2,4,"ab"]];let changed=false;'),
    'Pack: load bad': trigger('Pack: load bad', 'const D=alert("never");let changed=false;'),
  };
  const { tables, warnings } = loaderTables(triggers, rules);
  assert.equal(tables.L_ev_evt, 'abcdef'); assert.ok(!('L_ev_broken' in tables)); assert.equal(warnings.length, 2);
  const storage = { L_p1: 'old', EVY1: 'old', L_ev_evt: 'old', playerKey: 'mine', currentDay: 5, unknown: 42 };
  assert.equal(refreshStorage(storage, tables, rules).length, 3);
  assert.deepEqual(storage, { L_p1: 'new', EVY1: 'year', L_ev_evt: 'abcdef', playerKey: 'mine', currentDay: 5, unknown: 42 });
  assert.deepEqual(refreshStorage({ L_p1: 'x' }, tables, rules), ['L_p1', 'EVY1']);
});

test('trigger size gate excludes definitionId and phase, and blocks all output over 10,000', async () => {
  const s = syntheticSave({ triggerDefinitions: { A: trigger('A') } });
  const data = runtime(s, 'A')[1].components.Trigger;
  data.definitionId = 'x'.repeat(10001); data.phase = 'x'.repeat(10001);
  assert.equal(validateTriggers(s).length, 0);
  data.script = 'x'.repeat(10000); assert.equal(validateTriggers(s).length, 1);
  const job = await setup({ triggerDefinitions: { A: trigger('A') } }, { triggerDefinitions: { A: trigger('A', 'x'.repeat(10000)) } });
  const result = mergeSave(job); assert.equal(result.save, null); assert.ok(result.report.blocked.length >= 1);
});

test('ID allocation avoids all collections and rejects repeated collisions', () => {
  const save = syntheticSave({}); save['entities.InventoryItem'].AAAAAAAA = {};
  let calls = 0;
  const allocate = makeIdFactory(save, bytes => bytes.fill(calls++ === 0 ? 0 : 1));
  assert.equal(allocate(), 'BBBBBBBB');
  assert.throws(() => makeIdFactory(save, bytes => bytes.fill(0))(), /unused entity ID/);
  calls = 0;
  assert.equal(makeIdFactory(save, bytes => bytes.fill(calls++ === 0 ? 52 : 1))(), 'BBBBBBBB', 'numeric-only IDs would change JavaScript key order');
});

test('fingerprinting distinguishes releases, reports confidence and ambiguous matches', async () => {
  const a = { triggerDefinitions: {} }, b = { triggerDefinitions: {} };
  for (let i = 0; i < 15; i++) { a.triggerDefinitions['T' + i] = trigger('T' + i, 'old'); b.triggerDefinitions['T' + i] = trigger('T' + i, i < 5 ? 'new' : 'old'); }
  const before = await release(a, 'one'), after = await release(b, 'two'), save = syntheticSave(a);
  let result = await detectRelease(save, adapterFor(save), [before, after], [before.manifest, after.manifest]);
  assert.equal(result.best.label, 'one'); assert.equal(result.best.rate, 1); assert.equal(result.confident, true);
  result = await detectRelease(save, adapterFor(save), [before, { ...before, label: 'same' }], [before.manifest, before.manifest]);
  assert.equal(result.confident, false);
});

test('fetch plans request changed entries only, and source layout transitions match by name', async () => {
  const a = await release({ npcs: { A: { name: 'A', basicInfo: 'old' }, B: { name: 'B' } } });
  const b = await release({ npcs: { A: { name: 'A', basicInfo: 'new' }, B: { name: 'B' } } });
  const plan = planUpdate(a.manifest, b.manifest, rulesFor('mha'));
  assert.equal(plan.entries.length, 1); assert.equal(plan.requests.length, 2);
  const ecs = await release({ npcs: { npc00001: { id: 'npc00001', components: { NPC: { name: 'A', basicInfo: 'new' } } }, B: { name: 'B' } } });
  const job = { save: syntheticSave(a.sections), base: a.manifest, target: ecs.manifest, rules: rulesFor('mha'), files: filesFor(a, ecs, rulesFor('mha')) };
  const result = mergeSave(job);
  assert.equal(Object.keys(result.save['entities.npcs']).length, 2); assert.equal(result.save['entities.npcs'].A.components.NPC.basicInfo, 'new');
});

test('v39 beta and alpha companion adapters preserve managed Transform fields and ownership', () => {
  for (const revision of [3, 4]) {
    const adapter = { version: 39, revision };
    const record = { id: 'loc00001', components: { Location: { parentRegion: 'regn0001', entryAreaId: 'area0001' }, Place: {},
      Name: { name: 'Home' }, Description: { text: 'old' }, Transform: { parentId: 'managed', position: { x: 1, y: 2, z: 7 }, rotation: 9 }, Secrets: { text: 'hidden' }, Extra: { keep: true } } };
    const data = readData(record, 'Location', 39);
    assert.equal(data.name, 'Home'); assert.equal(data.region, 'regn0001');
    data.basicInfo = 'new'; data.x = 3; writeData(record, 'Location', data, adapter);
    assert.equal(record.components.Description.text, 'new');
    assert.deepEqual(record.components.Transform, { parentId: 'managed', position: { x: 3, y: 2, z: 7 }, rotation: 9 });
    assert.deepEqual(record.components.Extra, { keep: true }); assert.equal(record.components.Location.entryAreaId, 'area0001');
    assert.ok(!('basicInfo' in record.components.Location));
  }
});

test('v39 full merge updates companions, adds owned areas, and reports attempted reparenting and renames', async () => {
  for (const revision of [3, 4]) {
    const before = { locations: { Home: { name: 'Home', basicInfo: 'old', region: 'Region', areas: { Room: true } }, Other: { name: 'Other', areas: {} } },
      areas: { Room: { name: 'Room', description: 'old', paths: [] } },
      triggerDefinitions: { A: trigger('A') } };
    const after = clone(before); after.locations.Home.basicInfo = 'new';
    after.locations.Home.areas.New = true; after.areas.New = { name: 'New', description: 'new area', paths: ['Room'] };
    after.locations.Other.areas.Room = true; delete after.locations.Home.areas.Room;
    const job = await setup(before, after);
    job.save.heroesVersion = 39; job.save.compatibilityRevision = revision;
    for (const section of ['locations', 'areas']) for (const record of Object.values(job.save[`entities.${section}`])) {
      const type = section === 'locations' ? 'Location' : 'Area', data = readData(record, type);
      if (type === 'Area') data.parentLocation = 'Home';
      writeData(record, type, data, { version: 39, revision });
    }
    const result = mergeSave(job);
    assert.ok(result.save, result.report.blocked.join('\n'));
    assert.equal(result.save['entities.locations'].Home.components.Description.text, 'new');
    assert.equal(result.save['entities.areas'].Room.components.Area.parentLocation, 'Home');
    const newArea = Object.values(result.save['entities.areas']).find(r => r.components.Name.name === 'New');
    assert.ok(newArea); assert.equal(newArea.components.Area.parentLocation, 'Home');
    assert.deepEqual(newArea.components.PlacePaths.placeIds, ['Room']);
    assert.ok(result.report.needsNewGame.some(c => /ownership|move between/.test(c.message)));
    assert.match(result.report.warnings[0], /untested until a real v39/);
  }
  const before = { npcs: { fixedkey: { name: 'Original', basicInfo: 'old' } }, triggerDefinitions: {} };
  const after = clone(before); after.npcs.fixedkey.name = 'Renamed'; after.npcs.fixedkey.basicInfo = 'new';
  const job = await setup(before, after), result = mergeSave(job);
  assert.equal(result.save['entities.npcs'].fixedkey.components.NPC.name, 'Original');
  assert.equal(Object.keys(result.save['entities.npcs']).length, 1); assert.ok(result.report.needsNewGame.length);
});

test('source sections without entry files (resources/realms) merge into entity collections', async () => {
  const before = { resourceSettings: { health: { name: 'health', initialValue: 100 } }, realms: { Earth: { name: 'Earth', basicInfo: 'old' } }, triggerDefinitions: {} };
  const after = clone(before); after.resourceSettings.health.initialValue = 200; after.realms.Earth.basicInfo = 'new';
  const b = await release(before), t = await release(after), rules = rulesFor('mha');
  for (const section of ['resourceSettings', 'realms']) { delete b.manifest.entries[section]; delete t.manifest.entries[section]; }
  const result = mergeSave({ save: syntheticSave(before), base: b.manifest, target: t.manifest, files: filesFor(b, t, rules), rules });
  assert.equal(result.save['entities.resourceSettings'].health.components.Resource.initialValue, 200);
  assert.equal(result.save['entities.realms'].Earth.components.Realm.basicInfo, 'new');
  assert.ok(!Object.hasOwn(result.save, 'resourceSettings'));
});

test('legacy whole sections transition to renamed ECS entry sections without retiring live resources', async () => {
  const before = { resourceSettings: { health: { name: 'health', initialValue: 100 } }, realms: { Earth: { name: 'Earth', basicInfo: 'old' } }, triggerDefinitions: {} };
  const after = { resourceSettings: { res00001: { id: 'res00001', components: { Resource: { name: 'health', initialValue: 200 } } } },
    realms: { realm001: { id: 'realm001', components: { Realm: { name: 'Earth', basicInfo: 'new' } } } }, triggerDefinitions: {} };
  const b = await release(before), t = await release(after), rules = rulesFor('mha');
  delete b.manifest.entries.resourceSettings; delete b.manifest.entries.realms;
  t.sections.resources = t.sections.resourceSettings; delete t.sections.resourceSettings;
  t.manifest.sections.resources = t.manifest.sections.resourceSettings; delete t.manifest.sections.resourceSettings;
  t.manifest.entries.resources = t.manifest.entries.resourceSettings; delete t.manifest.entries.resourceSettings;
  const result = mergeSave({ save: syntheticSave(before), base: b.manifest, target: t.manifest, files: filesFor(b, t, rules), rules });
  assert.equal(result.save['entities.resourceSettings'].health.components.Resource.initialValue, 200);
  assert.equal(result.save['entities.realms'].Earth.components.Realm.basicInfo, 'new');
  assert.equal(Object.keys(result.save['entities.resourceSettings']).length, 1);
  assert.equal(result.report.needsNewGame.length, 0);
});

test('new authored entries that collide with player-created names preserve the player entry and report conflict', async () => {
  const job = await setup({ npcs: {}, triggerDefinitions: {} }, { npcs: { Arrival: { name: 'Arrival', basicInfo: 'release NPC' } }, triggerDefinitions: {} });
  job.save['entities.npcs'].story001 = { id: 'story001', components: { NPC: { name: 'Arrival', basicInfo: 'player story', status: 'alive' } } };
  const result = mergeSave(job);
  assert.equal(Object.keys(result.save['entities.npcs']).length, 1);
  assert.equal(result.save['entities.npcs'].story001.components.NPC.basicInfo, 'player story');
  assert.ok(result.report.conflicts.some(c => c.name === 'Arrival'));
});

test('pinned network URLs reject other hosts, mutable refs, path escapes and redirects; verified cache-independent fetch', async () => {
  const world = { rawBaseUrl: 'https://raw.githubusercontent.com/Dsar-Voyage/example/' }, release = { commit: 'a'.repeat(40) };
  assert.match(pinnedUrl(world, release, 'entries/npcs/A B.json'), /A%20B.json$/);
  for (const path of ['../save.json', 'sections/../x.json', 'sections/a.json?x=1']) assert.throws(() => pinnedUrl(world, release, path));
  assert.throws(() => pinnedUrl(world, { commit: 'main' }, 'sections/x.json'));
  assert.throws(() => pinnedUrl({ rawBaseUrl: 'https://voyage.io/' }, release, 'sections/x.json'));
  const originalFetch = globalThis.fetch;
  try {
    const text = '{"A":{"name":"A","number":1.0}}';
    globalThis.fetch = async (url, options) => { assert.equal(options.credentials, 'omit'); assert.equal(options.redirect, 'error'); return new Response(text); };
    const digest = await sha256(sourceValue(text, 'A'));
    assert.deepEqual(await fetchPinned(world, release, 'entries/npcs/A.json', digest, { entryKey: 'A' }), { A: { name: 'A', number: 1 } });
    await assert.rejects(fetchPinned(world, release, 'entries/npcs/A.json', 'f'.repeat(64), { entryKey: 'A' }), /Integrity/);
  } finally { globalThis.fetch = originalFetch; }
  assert.deepEqual(await mapLimit([1, 2, 3], 2, async n => n * 2), [2, 4, 6]);
});

test('static page privacy policy, worker parsing/export, no remote scripts, and responsive controls', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /Content-Security-Policy/); assert.match(html, /form-action 'none'/);
  assert.ok(!/<script[^>]+src="https?:/.test(html)); assert.match(html, /Save a Copy/); assert.match(html, /Not affiliated with Voyage or Latitude/);
  assert.match(readFileSync(new URL('../src/worker.js', import.meta.url), 'utf8'), /parseSave/);
  assert.match(readFileSync(new URL('../styles.css', import.meta.url), 'utf8'), /max-width:480px/);
});
