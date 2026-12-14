import test from 'node:test';
import assert from 'node:assert/strict';
import { adapterFor, areaOwners, indexCollection, readData, writeData } from '../src/core/adapters.js';
import { clone, serialize, parseSave } from '../src/core/json.js';
import { detectRelease, manifestIndex, planUpdate } from '../src/core/releases.js';
import { mergeSave } from '../src/core/merge.js';
import { release, syntheticSave, filesFor, rulesFor } from '../support/test-helpers.mjs';

const trigger = name => ({ name, recurring: true, conditions: [], effects: [], script: 'old' });
const records = (save, section) => Object.values(save[`entities.${section}`] || {});

for (const [version, revision] of [[38, 7], [39, 3], [39, 4]]) {
  test(`v${version}/${revision}: scoped duplicate areas survive detection, merge, references and JSON output`, async () => {
    const before = { locations: {
      East: { name: 'East', basicInfo: 'old', areas: { Lobby: { description: 'east old', paths: ['Hall'] }, Hall: { description: 'east hall', paths: ['Lobby'] } } },
      West: { name: 'West', basicInfo: 'old', areas: { Lobby: { description: 'west old', paths: ['Hall'] }, Hall: { description: 'west hall', paths: ['Lobby'] } } },
    }, triggerDefinitions: Object.fromEntries(Array.from({ length: 15 }, (_, i) => [`T${i}`, trigger(`T${i}`)])) };
    before.triggerDefinitions.T0.conditions = [{ type: 'party-location', value: 'West' }, { type: 'party-area', value: 'Lobby' }];
    before.triggerDefinitions.T0.effects = [{ type: 'npc-placement', location: 'East', area: 'Lobby' }];
    before.storyStarts = { Start: { name: 'Start', locations: ['West'], locationAreas: ['Lobby'], description: 'old' } };
    const after = clone(before);
    for (const name of ['East', 'West']) {
      after.locations[name].basicInfo = 'new';
      after.locations[name].areas.Lobby.description = name + ' new';
      after.locations[name].areas.Lobby.paths = ['Desk'];
      after.locations[name].areas.Desk = { description: name + ' desk', paths: ['Lobby'] };
    }
    after.locations.New = { name: 'New', areas: { Lobby: { description: 'new location lobby', paths: ['Desk'] }, Desk: { description: 'new location desk', paths: ['Lobby'] } } };
    after.triggerDefinitions.T0.script = 'new';
    after.storyStarts.Start.description = 'new';
    const b = await release(before, 'old'), t = await release(after, 'new'), rules = rulesFor('mha');
    const save = syntheticSave(before);
    save['entities.locations'].loc00001 = { ...save['entities.locations'].West, id: 'loc00001' };
    delete save['entities.locations'].West;
    const owners = areaOwners(save, 38);
    save.heroesVersion = version; save.compatibilityRevision = revision;
    if (version === 39) {
      for (const r of records(save, 'areas')) {
        const data = readData(r, 'Area'); data.parentLocation = owners.get(r.id);
        writeData(r, 'Area', data, { version, revision });
      }
      for (const r of records(save, 'locations')) writeData(r, 'Location', readData(r, 'Location'), { version, revision });
    }
    const areaAt = (s, owner, name) => {
      const ownerships = areaOwners(s, version);
      return records(s, 'areas').find(r => ownerships.get(r.id) === owner && readData(r, 'Area', version).name === name);
    };
    for (const [section, type] of [['triggerDefinitions', 'TriggerDefinition'], ['Trigger', 'Trigger']]) {
      const data = records(save, section).find(r => r.components[type].name === 'T0').components[type];
      data.conditions[0].value = 'loc00001';
      if (version === 39) {
        data.conditions[1].value = areaAt(save, 'loc00001', 'Lobby').id;
        data.effects[0].area = areaAt(save, 'East', 'Lobby').id;
      }
    }
    const westLobbyId = areaAt(save, 'loc00001', 'Lobby').id;
    save['entities.storyStarts'].Start.components.StoryStart.locations = ['loc00001'];
    save['entities.storyStarts'].Start.components.StoryStart.locationAreas = [westLobbyId];
    assert.notEqual(westLobbyId, areaAt(save, 'East', 'Lobby').id);
    const untouched = clone(save);
    const detected = await detectRelease(save, adapterFor(save), [b, t], [b.manifest, t.manifest]);
    assert.equal(detected.best.label, 'old'); assert.equal(detected.best.rate, 1); assert.equal(detected.confident, true);
    const result = mergeSave({ save, base: b.manifest, target: t.manifest, rules, files: filesFor(b, t, rules) });
    assert.ok(result.save, result.report.blocked.join('\n'));
    const out = parseSave(serialize(result.save));
    assert.deepEqual(save, untouched);
    assert.equal(out.heroesVersion, version); assert.equal(out.compatibilityRevision, revision);
    assert.equal(areaAt(out, 'East', 'Lobby').components[version === 38 ? 'Area' : 'Description'][version === 38 ? 'description' : 'text'], 'East new');
    assert.equal(readData(areaAt(out, 'loc00001', 'Lobby'), 'Area', version).description, 'West new');
    assert.equal(areaAt(out, 'loc00001', 'Lobby').id, westLobbyId);
    const newLocation = records(out, 'locations').find(r => readData(r, 'Location', version).name === 'New');
    for (const owner of ['East', 'loc00001', newLocation.id]) {
      const lobby = areaAt(out, owner, 'Lobby'), desk = areaAt(out, owner, 'Desk');
      assert.match(desk.id, /^[A-Za-z0-9_-]{8}$/);
      assert.deepEqual(readData(lobby, 'Area', version).paths, [desk.id]);
      assert.deepEqual(readData(desk, 'Area', version).paths, [lobby.id]);
    }
    assert.equal(records(out, 'areas').length, 8); assert.equal(areaOwners(out, version).size, 8);
    const data = records(out, 'Trigger').find(r => r.components.Trigger.name === 'T0').components.Trigger;
    assert.equal(data.script, 'new');
    assert.equal(data.conditions[0].value, 'loc00001');
    assert.equal(data.conditions[1].value, version === 39 ? westLobbyId : 'Lobby');
    assert.equal(data.effects[0].area, version === 39 ? areaAt(out, 'East', 'Lobby').id : 'Lobby');
    assert.deepEqual(out['entities.storyStarts'].Start.components.StoryStart.locations, ['loc00001']);
    assert.deepEqual(out['entities.storyStarts'].Start.components.StoryStart.locationAreas, [westLobbyId]);
    for (const section of ['entities.characters', 'entities.InventoryItem', 'chatLog']) assert.deepEqual(out[section], untouched[section]);
    assert.deepEqual(out['entities.parties'].party001.components.Party.partyState, untouched['entities.parties'].party001.components.Party.partyState);
    assert.equal(result.report.sections.areas.added, 4);
  });
}

test('area collisions and protected checks are scoped to their owner; genuine composite duplicates are refused', async () => {
  const before = { locations: { East: { name: 'East', areas: { Lobby: { description: 'east' } } }, West: { name: 'West', areas: { Lobby: { description: 'west' } } } }, triggerDefinitions: {} };
  const after = clone(before); delete after.locations.East.areas.Lobby;
  after.locations.West.areas.Lobby.description = 'updated west';
  const b = await release(before), t = await release(after), rules = rulesFor('mha'), save = syntheticSave(before);
  const result = mergeSave({ save, base: b.manifest, target: t.manifest, rules, files: filesFor(b, t, rules) });
  assert.equal(records(result.save, 'areas').length, 2);
  assert.equal(result.report.needsNewGame.filter(c => c.section === 'areas').length, 1);
  assert.equal(result.save['entities.areas'].Lobby.components.Area.description, 'east');
  const second = records(result.save, 'areas').find(r => r.id !== 'Lobby');
  assert.equal(second.components.Area.description, 'updated west');
  for (const version of [38, 39]) {
    const bad = clone(save);
    bad['entities.areas'].area0002 = { id: 'area0002', components: { Area: { name: 'Lobby' } } };
    if (version === 38) bad['entities.locations'].East.components.Location.areas.area0002 = true;
    else for (const r of records(bad, 'areas')) r.components.Area.parentLocation = 'East';
    assert.throws(() => indexCollection(bad, 'areas', version), /Ambiguous areas entry/);
  }
});

test('omitted area maps retain protected ownership; ambiguous v39 area references require a location', async () => {
  const before = { locations: { East: { name: 'East', areas: { Lobby: { description: 'east' } } }, West: { name: 'West', areas: { Lobby: { description: 'west' } } } }, triggerDefinitions: { A: trigger('A') } };
  const after = clone(before); delete after.locations.East.areas;
  const b = await release(before), t = await release(after), rules = rulesFor('mha'), save = syntheticSave(before);
  const result = mergeSave({ save, base: b.manifest, target: t.manifest, rules, files: filesFor(b, t, rules) });
  assert.deepEqual(result.save['entities.locations'].East.components.Location.areas, save['entities.locations'].East.components.Location.areas);
  assert.equal(areaOwners(result.save, 38).size, 2);
  const changed = clone(before); changed.triggerDefinitions.A.conditions = [{ type: 'party-area', value: 'Lobby' }];
  const next = await release(changed), owners = areaOwners(save, 38);
  save.heroesVersion = 39; save.compatibilityRevision = 4;
  for (const r of records(save, 'areas')) writeData(r, 'Area', { ...readData(r, 'Area'), parentLocation: owners.get(r.id) }, { version: 39, revision: 4 });
  for (const r of records(save, 'locations')) writeData(r, 'Location', readData(r, 'Location'), { version: 39, revision: 4 });
  assert.throws(() => mergeSave({ save, base: b.manifest, target: next.manifest, rules, files: filesFor(b, next, rules) }), /Ambiguous area reference/);
});

test('separate area entries with generated release keys resolve scoped ownership and paths', async () => {
  const before = { locations: { East: { name: 'East', areas: { east0001: true } }, West: { name: 'West', areas: { west0001: true } } },
    areas: { east0001: { name: 'Lobby', description: 'east' }, west0001: { name: 'Lobby', description: 'west' } }, triggerDefinitions: {} };
  const after = clone(before); after.locations.East.areas.east0002 = true; after.locations.West.areas.west0002 = true;
  after.areas.east0002 = { name: 'Desk', paths: ['east0001'] }; after.areas.west0002 = { name: 'Desk', paths: ['west0001'] };
  after.areas.east0001.paths = ['east0002']; after.areas.west0001.paths = ['west0002'];
  const b = await release(before), t = await release(after), rules = rulesFor('mha'), save = syntheticSave(before);
  const result = mergeSave({ save, base: b.manifest, target: t.manifest, rules, files: filesFor(b, t, rules) });
  assert.ok(result.save); const owners = areaOwners(result.save, 38);
  for (const owner of ['East', 'West']) {
    const owned = records(result.save, 'areas').filter(r => owners.get(r.id) === owner);
    assert.equal(owned.length, 2);
    const desk = owned.find(r => r.components.Area.name === 'Desk'), lobby = owned.find(r => r.components.Area.name === 'Lobby');
    assert.deepEqual(desk.components.Area.paths, [lobby.id]); assert.deepEqual(lobby.components.Area.paths, [desk.id]);
  }
});

test('duplicate NPC display names match stable keys and trait runtime copies remain intact through detection and output', async () => {
  const before = { npcs: { guide001: { name: 'Guide', basicInfo: 'one' }, guide002: { name: 'Guide', basicInfo: 'two' } },
    traits: { Gift: { name: 'Gift', description: 'old' } }, triggerDefinitions: { A: trigger('A') } };
  const after = clone(before); after.npcs.guide001.basicInfo = 'first updated'; after.npcs.guide002.basicInfo = 'second updated';
  after.traits.Gift.description = 'new'; after.triggerDefinitions.A.effects = [{ type: 'npc-traits', npc: 'guide002', value: ['Gift'] }];
  const b = await release(before, 'old'), t = await release(after, 'new'), rules = rulesFor('mha'), save = syntheticSave(before);
  save['entities.traits'] = { copy0001: { id: 'copy0001', components: { Trait: { name: 'Gift', description: 'player copy', definitionId: 'Gift' } } }, ...save['entities.traits'] };
  save['entities.characters'].player01.components.PlayerCharacter.traits = { copy0001: true };
  const untouched = clone(save);
  assert.equal(manifestIndex(b.manifest).size, 4); assert.equal(planUpdate(b.manifest, t.manifest, rules).entries.length, 4);
  const detected = await detectRelease(save, adapterFor(save), [b, t], [b.manifest, t.manifest]); assert.equal(detected.best.label, 'old');
  const result = mergeSave({ save, base: b.manifest, target: t.manifest, rules, files: filesFor(b, t, rules) });
  const out = parseSave(serialize(result.save));
  assert.equal(out['entities.npcs'].guide001.components.NPC.basicInfo, 'first updated');
  assert.equal(out['entities.npcs'].guide002.components.NPC.basicInfo, 'second updated');
  assert.equal(out['entities.traits'].Gift.components.Trait.description, 'new');
  assert.deepEqual(out['entities.traits'].copy0001, untouched['entities.traits'].copy0001);
  assert.deepEqual(out['entities.characters'], untouched['entities.characters']);
  const effects = records(out, 'Trigger')[0].components.Trigger.effects;
  assert.equal(effects[0].npc, 'guide002'); assert.deepEqual(effects[0].value, ['Gift']);
  const ambiguous = clone(save); ambiguous['entities.npcs'] = Object.fromEntries(records(save, 'npcs').map((r, i) => [`other00${i}`, { ...r, id: `other00${i}` }]));
  assert.throws(() => mergeSave({ save: ambiguous, base: b.manifest, target: t.manifest, rules, files: filesFor(b, t, rules) }), /Ambiguous npcs entry/);
});

test('distinct NPC release keys survive duplicate played names without renaming protected records', async () => {
  const before = { npcs: { Guide: { name: 'Guide', basicInfo: 'one' }, Variant: { name: 'Variant Guide', basicInfo: 'two' } }, triggerDefinitions: {} };
  const after = clone(before); after.npcs.Guide.basicInfo = 'new one'; after.npcs.Variant.basicInfo = 'new two';
  const b = await release(before), t = await release(after), rules = rulesFor('mha'), save = syntheticSave(before);
  save['entities.npcs'].Variant.components.NPC.name = 'Guide';
  const result = mergeSave({ save, base: b.manifest, target: t.manifest, rules, files: filesFor(b, t, rules) });
  assert.equal(result.save['entities.npcs'].Guide.components.NPC.basicInfo, 'new one');
  assert.equal(result.save['entities.npcs'].Variant.components.NPC.basicInfo, 'new two');
  assert.equal(result.save['entities.npcs'].Variant.components.NPC.name, 'Guide');
  assert.ok(result.report.needsNewGame.some(c => c.name === 'Variant Guide'));
});

import { indexCollection as indexForQt } from '../src/core/adapters.js';
test('generated quest triggers shown as "Quest progress" are told apart by originId or quest', () => {
  const save = {
    'entities.quests': { Q1xxxxxx: { id: 'Q1xxxxxx', components: { Quest: { name: 'Internship Week' } } } },
    'entities.questTriggers': {
      A1xxxxxx: { id: 'A1xxxxxx', components: { QuestTrigger: { name: 'Quest progress', originId: '__generated_quest_progress__/Class Representative' } } },
      B1xxxxxx: { id: 'B1xxxxxx', components: { QuestTrigger: { name: 'Quest progress', generatedFor: { kind: 'quest', id: 'Q1xxxxxx' } } } },
      C1xxxxxx: { id: 'C1xxxxxx', components: { QuestTrigger: { name: 'Quest progress', effects: [{ type: 'quest-progress', questId: 'Hero Work-Study' }] } } },
    },
  };
  const index = indexForQt(save, 'questTriggers', 38);
  assert.deepEqual([...index.keys()].sort(), ['__generated_quest_progress__/Class Representative',
    '__generated_quest_progress__/Hero Work-Study', '__generated_quest_progress__/Internship Week']);
});
