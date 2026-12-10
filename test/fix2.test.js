import test from 'node:test';
import assert from 'node:assert/strict';
import { clone, serialize } from '../src/core/json.js';
import { TYPES } from '../src/core/adapters.js';
import { imageUrls, isImageUrl } from '../src/core/images.js';
import { mergeSave } from '../src/core/merge.js';
import { changedSections } from '../src/core/sections.js';
import { syntheticSave, release, filesFor, rulesFor } from '../support/test-helpers.mjs';

const trigger = name => ({ name, recurring: true, effects: [], conditions: [], script: '' });
async function setup(before, after) {
  const base = await release(before), target = await release(after), rules = rulesFor('mha');
  return { save: syntheticSave(before), base: base.manifest, target: target.manifest, rules, files: filesFor(base, target, rules) };
}

test('image links stay at their original fields and array positions; unknown additions are omitted with one notice per section', async () => {
  const old = 'https://images.aidungeon.com/old.png', approved = 'https://latitude-standard-pull-zone-1.b-cdn.net/approved.png';
  const fresh = 'https://images.aidungeon.com/new.png', extra = 'https://latitude-standard-pull-zone-1.b-cdn.net/new.png';
  const before = { npcs: { Friend: { name: 'Friend', portraitUrl: old, basicInfo: 'old prose' } },
    locations: { Home: { name: 'Home', images: { day: [old, approved], night: [old] },
      areas: { Room: { description: 'old', paths: [], images: { day: [old] } } } } },
    storySettings: { image: approved }, triggerDefinitions: { A: trigger('A') } };
  const after = clone(before);
  after.npcs.Friend.portraitUrl = approved; // Even a URL approved elsewhere cannot replace an existing link.
  after.npcs.Friend.basicInfo = 'new prose'; after.npcs.Friend.newPortrait = fresh;
  after.npcs.New = { name: 'New', portraitUrl: extra, basicInfo: 'new character' };
  after.locations.Home.images = { day: [fresh, extra, fresh, approved], dusk: [extra], permitted: [approved] };
  after.locations.Home.areas.Room = { description: 'new area prose', paths: [] }; // Preserve deleted image branches too.
  after.storySettings.image = fresh; after.storySettings.other = extra;
  after.triggerDefinitions.A.script = `const prose = "${fresh}";`; // Opaque scripts are untouched.
  const job = await setup(before, after), snapshot = clone(job.save);
  const result = mergeSave(job), out = JSON.parse(serialize(result.save));
  assert.deepEqual(job.save, snapshot);
  assert.equal(out['entities.npcs'].Friend.components.NPC.portraitUrl, old);
  assert.equal(out['entities.npcs'].Friend.components.NPC.basicInfo, 'new prose');
  assert.ok(!('newPortrait' in out['entities.npcs'].Friend.components.NPC));
  assert.ok(!('portraitUrl' in Object.values(out['entities.npcs']).find(r => r.components.NPC.name === 'New').components.NPC));
  assert.deepEqual(out['entities.locations'].Home.components.Location.images,
    { day: [old, approved, approved], night: [old], dusk: [], permitted: [approved] });
  assert.deepEqual(out['entities.areas'].Room.components.Area.images, { day: [old] });
  assert.equal(out['entities.areas'].Room.components.Area.description, 'new area prose');
  assert.equal(out.storySettings.image, approved); assert.ok(!('other' in out.storySettings));
  assert.equal(out['entities.triggerDefinitions'].A.components.TriggerDefinition.script, after.triggerDefinitions.A.script);
  assert.deepEqual(imageUrls(out), imageUrls(job.save));
  const notices = result.report.needsNewGame.filter(e => e.message === 'New art arrives only in a new game');
  assert.deepEqual(new Set(notices.map(e => e.section)), new Set(['npcs', 'locations', 'areas', 'storySettings']));
  assert.equal(notices.length, 4); assert.ok(notices.every(n => n.count > 0));
  assert.equal(result.report.conflicts.length, 0);
  assert.equal(isImageUrl(`A picture: ${fresh}`), false);
  assert.equal(isImageUrl('https://images.aidungeon.com.evil.example/file'), false);
});

test('all addable collections inherit observed Template/Order structure and new runtime defaults, without played values', async () => {
  const ordered = new Set(['realms', 'regions', 'locations', 'factions', 'npcs', 'worldLore', 'itemTypes', 'npcTypes',
    'resourceSettings', 'skills', 'abilities', 'storyStarts', 'gameModes', 'traits', 'traitCategories', 'premadeCharacters', 'triggerDefinitions', 'worldVoices']);
  const templated = new Set(['itemTypes', 'npcTypes', 'resourceSettings', 'skills', 'abilities', 'storyStarts', 'gameModes',
    'traits', 'traitCategories', 'premadeCharacters', 'triggerDefinitions', 'worldVoices']);
  const before = {}, after = {};
  for (const [section, type] of Object.entries(TYPES)) {
    if (section === 'areas') continue;
    const data = type === 'TriggerDefinition' ? trigger(`old-${section}`) : { name: `old-${section}` };
    if (section === 'locations') data.areas = { Room: { description: 'old', paths: [] } };
    before[section] = { [`old-${section}`]: data };
    after[section] = { ...clone(before[section]), [`new-${section}`]: type === 'TriggerDefinition' ? trigger(`new-${section}`) : { name: `new-${section}` } };
  }
  after.worldLore.Another = { name: 'Another', text: 'new lore' };
  after.locations['old-locations'].areas.NewRoom = { description: 'new', paths: [] };
  after.questTriggers['new-questTriggers'].effects = [{ type: 'quest-progress', questId: 'new-quests' }];
  const job = await setup(before, after), baseline = new Map();
  for (const [section, type] of Object.entries(TYPES)) {
    const records = Object.values(job.save[`entities.${section}`]);
    for (const record of records) {
      delete record.components.Template;
      if (templated.has(section)) record.components.Template = {};
      if (ordered.has(section)) record.components.Order = { order: 100 + baseline.size };
    }
    baseline.set(section, records[0]?.components.Order?.order);
  }
  const quest = Object.values(job.save['entities.quests'])[0];
  Object.assign(quest.components.Quest, { creationTick: -1, contentOrigin: 'authored', originId: 'old-quests' });
  Object.values(job.save['entities.questTriggers'])[0].components.QuestTrigger.generatedFor = { kind: 'quest', id: quest.id };
  Object.assign(job.save['entities.worldLore']['old-worldLore'].components.WorldLore, { type: 'worldLore', gameTick: 19, lastUsedTick: 23 });
  // A player-owned trait must not prevent definition templates/orders from being inferred.
  job.save['entities.traits'].owned001 = { id: 'owned001', components: { Trait: { name: 'owned', definitionId: 'old-traits' } } };
  const result = mergeSave(job), out = JSON.parse(serialize(result.save));
  assert.equal(result.report.blocked.length, 0);
  for (const [section, type] of Object.entries(TYPES)) {
    const name = section === 'areas' ? 'NewRoom' : `new-${section}`;
    const added = Object.values(out[`entities.${section}`]).find(r => r.components[type]?.name === name);
    assert.ok(added, section); assert.match(added.id, /^[A-Za-z0-9_-]{8}$/);
    if (templated.has(section)) assert.deepEqual(added.components.Template, {}, section);
    if (ordered.has(section)) assert.equal(added.components.Order.order, baseline.get(section) + 1, section);
    else assert.ok(!added.components.Order, section);
  }
  const lore = Object.values(out['entities.worldLore']).filter(r => !job.save['entities.worldLore'][r.id]);
  assert.equal(lore.length, 2);
  assert.deepEqual(lore.map(r => r.components.Order.order), [baseline.get('worldLore') + 1, baseline.get('worldLore') + 2]);
  for (const r of lore) assert.deepEqual([r.components.WorldLore.type, r.components.WorldLore.gameTick, r.components.WorldLore.lastUsedTick], ['worldLore', 0, 0]);
  const q = Object.values(out['entities.quests']).find(r => r.components.Quest.name === 'new-quests');
  assert.deepEqual([q.components.Quest.status, q.components.Quest.creationTick, q.components.Quest.contentOrigin, q.components.Quest.originId], ['hidden', -1, 'authored', 'new-quests']);
  const qt = Object.values(out['entities.questTriggers']).find(r => r.components.QuestTrigger.name === 'new-questTriggers');
  assert.deepEqual(qt.components.QuestTrigger.generatedFor, { kind: 'quest', id: q.id });
  assert.equal(qt.components.QuestTrigger.originId, 'new-questTriggers');
  const npc = Object.values(out['entities.npcs']).find(r => r.components.NPC.name === 'new-npcs').components.NPC;
  assert.equal(npc.status, ''); assert.equal(npc.portraitUrlSource, 'initialGameState'); assert.ok(!('hpCurrent' in npc));
  const ev = Object.values(out['entities.narrativeEvents']).find(r => r.components.NarrativeEvent.name === 'new-narrativeEvents').components.NarrativeEvent;
  assert.deepEqual([ev.status, ev.turnsActive, ev.originId], ['inactive', 0, 'new-narrativeEvents']);
  const rt = Object.values(out['entities.Trigger']).find(r => r.components.Trigger.name === 'new-triggerDefinitions');
  assert.deepEqual(Object.keys(rt.components), ['Trigger']); assert.ok(!('definitionId' in rt.components.Trigger));
  assert.deepEqual(out['entities.traits'].owned001, job.save['entities.traits'].owned001);
  assert.deepEqual(out['entities.worldLore']['old-worldLore'], job.save['entities.worldLore']['old-worldLore']);
});

test('new lore gets its required runtime shape even when the input collection is empty', async () => {
  const result = mergeSave(await setup({ worldLore: {} }, { worldLore: { Lore: { name: 'Lore', text: 'new' } } }));
  const record = Object.values(result.save['entities.worldLore'])[0];
  assert.deepEqual(record.components, { WorldLore: { name: 'Lore', text: 'new', type: 'worldLore', gameTick: 0, lastUsedTick: 0 }, Order: { order: 0 } });
});

test('removing image-bearing runtime records or effect items keeps their complete valid shape and party attachments', async () => {
  const url = 'https://images.aidungeon.com/existing.png';
  const effect = { type: 'change-image', url, location: 'Home' };
  const before = { quests: { Quest: { name: 'Quest', status: 'hidden', portraitUrl: url } },
    narrativeEvents: { Removed: { title: 'Removed', onCompleteEffects: [effect] }, Changed: { title: 'Changed', onCompleteEffects: [effect] } },
    triggerDefinitions: { Removed: { ...trigger('Removed'), effects: [effect] } } };
  const after = { quests: {}, narrativeEvents: { Changed: { title: 'Changed', onCompleteEffects: [] } }, triggerDefinitions: {} };
  const job = await setup(before, after), result = mergeSave(job), out = result.save;
  for (const section of ['quests', 'narrativeEvents', 'Trigger']) for (const [id, record] of Object.entries(job.save[`entities.${section}`])) {
    assert.deepEqual(out[`entities.${section}`][id], record, section);
  }
  for (const field of ['quests', 'narrativeEvents', 'triggers']) assert.deepEqual(
    out['entities.parties'].party001.components.Party[field], job.save['entities.parties'].party001.components.Party[field]);
  assert.equal(result.report.blocked.length, 0);
  assert.deepEqual(imageUrls(out), imageUrls(job.save));
});

test('independent additions already at the target have no conflicts; actual differences still conflict', async () => {
  const ability = { name: 'Synced', description: 'live world', requirements: { level: 2 } }, trait = { name: 'Synced', description: 'live trait', attributes: {}, abilities: ['Synced'] };
  const before = { abilities: {}, traits: {}, triggerDefinitions: {} }, after = {
    abilities: { Synced: ability, Different: { name: 'Different', description: 'release' } }, traits: { Synced: trait },
    triggerDefinitions: { Synced: trigger('Synced') } };
  const job = await setup(before, after);
  const live = syntheticSave(after);
  for (const key of ['entities.abilities', 'entities.traits', 'entities.triggerDefinitions', 'entities.Trigger']) job.save[key] = live[key];
  job.save['entities.abilities'].abil0001 = { ...job.save['entities.abilities'].Synced, id: 'abil0001' };
  delete job.save['entities.abilities'].Synced;
  job.save['entities.traits'].Synced.components.Trait.abilities = ['abil0001'];
  job.save['entities.parties'].party001.components.Party.triggers = live['entities.parties'].party001.components.Party.triggers;
  job.save['entities.abilities'].Different.components.Ability.description = 'played';
  const result = mergeSave(job);
  assert.deepEqual(result.save, job.save);
  assert.equal(result.report.conflicts.length, 1); assert.equal(result.report.conflicts[0].name, 'Different');
  assert.equal(result.report.changes.length, 1); assert.equal(result.report.changes[0].name, 'Different');
  assert.deepEqual(changedSections(job.save, result.save), []);
});
