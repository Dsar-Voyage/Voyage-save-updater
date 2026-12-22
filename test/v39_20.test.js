import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { adapterFor } from '../src/core/adapters.js';
import { parseSave, saveShape, restoreShape, serialize, clone, equal } from '../src/core/json.js';
import { mergeSave } from '../src/core/merge.js';
import { downRelease, downSave, upSave, upQuest24, arcReleases, questTriggerHandoff, downRecord14, upRecord14, REV14_SECTIONS, REV16_SECTIONS } from '../src/core/v39.js';
import { release, filesFor, rulesFor } from '../support/test-helpers.mjs';

// Alpha revision 16+ (saves report 39/20, December 2026) moves Ability and Trait names, descriptions, starting items
// and damage affinities onto shared components. Evidence: Voyage's own blank starter world on alpha (V39 rev 20) and on
// production (V39 rev 14), as fetched by the community wiki (sources/<branch>/examples/starter.json). The same two
// records, in each layout:
const ALPHA = {
  abil0001: { id: 'abil0001', components: { Ability: { requirements: [], bonus: 1, cooldown: 3 }, Template: {},
    Name: { name: 'Steady Hands' }, Description: { text: 'Calm focus under pressure.' } } },
  trait001: { id: 'trait001', components: { Trait: { traitNarrativeEffects: 'The character knows boats and weather.', skills: [],
    attributes: [], resources: [], abilities: ['abil0001'], requirements: [], unlockedBy: [], excludedBy: [] }, Template: {},
    Name: { name: 'Sea-Born' }, Description: { text: 'Raised on the water.' }, StartingItems: { items: [{ item: 'item0001', quantity: 1 }] } } },
};
const PROD = {
  abil0001: { id: 'abil0001', components: { Ability: { name: 'Steady Hands', description: 'Calm focus under pressure.', requirements: [],
    bonus: 1, cooldown: 3 }, Template: {} } },
  trait001: { id: 'trait001', components: { Trait: { name: 'Sea-Born', description: 'Raised on the water.',
    traitNarrativeEffects: 'The character knows boats and weather.', skills: [], attributes: [], resources: [],
    startingItems: [{ item: 'item0001', quantity: 1 }], abilities: ['abil0001'], requirements: [], unlockedBy: [], excludedBy: [] }, Template: {} } },
};
const TYPE = { abil0001: 'Ability', trait001: 'Trait' }, SECTION = { abil0001: 'abilities', trait001: 'traits' };

// The real 39/14 MHA TEST save fixture raised to revision 20: its own Abilities and Traits moved to the alpha layout
// by the same rules, plus the starter records above, all in the one entity table the State Editor exports.
const BASE = JSON.parse(readFileSync(new URL('./fixtures/v39_14-table.json', import.meta.url), 'utf8'));
function alphaText() {
  const save = clone(BASE);
  save.compatibilityRevision = 20;
  for (const [id, record] of Object.entries(save.entities)) for (const type of ['Ability', 'Trait'])
    if (record.components[type]) save.entities[id] = upRecord14(record, undefined, type);
  Object.assign(save.entities, clone(ALPHA));
  return JSON.stringify(save, null, 2);
}
const TEXT = alphaText();
const load = () => parseSave(TEXT);
const records = (save, section) => save[`entities.${section}`];
const rules = rulesFor('mha');

test('the revision-16 rules reproduce Voyage\'s own migration of the official starter Ability and Trait', () => {
  for (const id of Object.keys(ALPHA)) {
    assert.ok(equal(downRecord14(ALPHA[id], TYPE[id]), PROD[id]), `${id} alpha -> production layout`);
    assert.ok(equal(upRecord14(PROD[id], ALPHA[id], TYPE[id]), ALPHA[id]), `${id} production -> alpha layout`);
    assert.ok(equal(upRecord14(PROD[id], undefined, TYPE[id]), ALPHA[id]), `${id} as a new record`);
  }
  // Affinities follow the NPCType rule: a component only when a list has members.
  const withAffinity = clone(PROD.trait001); withAffinity.components.Trait.resistances = ['fire']; withAffinity.components.Trait.immunities = [];
  const up = upRecord14(withAffinity, undefined, 'Trait');
  assert.deepEqual(up.components.DamageAffinities, { resistances: ['fire'] });
  assert.ok(!('resistances' in up.components.Trait));
});

test('39/16 to 39/20 alpha saves are accepted (flagged untested until a real alpha save is checked)', () => {
  const save = load(), adapter = adapterFor(save);
  assert.equal(adapter.revision, 20); assert.equal(adapter.untested, true);
  assert.match(adapter.warning, /Alpha save format \(v39, revision 20\)/);
  for (const revision of [16, 18]) assert.equal(adapterFor({ ...save, compatibilityRevision: revision }).revision, revision);
  for (const revision of [15, 21]) assert.throws(() => adapterFor({ ...save, compatibilityRevision: revision }), /Unsupported.*39\/16 to 39\/20/);
});

test('39/20 lossless round trip: Ability and Trait convert down for the merge and back byte for byte', () => {
  const save = load(), shape = saveShape.get(save);
  assert.equal(serialize(restoreShape(save, shape)), TEXT);
  const down = downSave(save);
  for (const id of Object.keys(ALPHA)) assert.ok(equal(records(down, SECTION[id])[id], PROD[id]), `${id} merges in the production layout`);
  assert.equal(serialize(restoreShape(upSave(down, save), shape)), TEXT);
  // A 39/14 save never touches Ability or Trait (they stay role-only there).
  const prodSave = parseSave(JSON.stringify({ ...JSON.parse(TEXT), compatibilityRevision: 14 }, null, 2));
  assert.ok(equal(records(downSave(prodSave), 'traits').trait001, records(prodSave, 'traits').trait001), 'revision 14 leaves Trait as it is');
});

test('a production (39/14) release into a 39/20 save: trait and ability texts land on Name/Description, layout kept', async () => {
  const save = load();
  const sections = changed => {
    const result = { triggerDefinitions: clone(records(save, 'triggerDefinitions')) };
    for (const [section, type] of Object.entries(REV14_SECTIONS)) if (section !== 'quests')
      result[section] = Object.fromEntries(Object.entries(records(save, section)).map(([id, r]) => [id, downRecord14(r, type)]));
    result.abilities = Object.fromEntries(Object.entries(records(save, 'abilities')).map(([id, r]) => [id, downRecord14(r, 'Ability')]));
    result.traits = Object.fromEntries(Object.entries(records(save, 'traits')).map(([id, r]) => [id, downRecord14(r, 'Trait')]));
    if (changed) {
      result.traits.trait001.components.Trait.description = 'Raised on the water, and proud of it.';
      result.abilities.abil0001.components.Ability.description = 'Calm focus, even in a storm.';
    }
    return result;
  };
  const b = await release(sections(false), 'old'), t = await release(sections(true), 'new');
  const result = mergeSave({ save, base: b.manifest, target: t.manifest, rules, files: filesFor(b, t, rules) });
  assert.ok(result.save, result.report.blocked.join('\n'));
  const merged = parseSave(serialize(restoreShape(result.save, saveShape.get(save))));
  const trait = records(merged, 'traits').trait001.components, ability = records(merged, 'abilities').abil0001.components;
  assert.equal(trait.Description.text, 'Raised on the water, and proud of it.');
  assert.equal(ability.Description.text, 'Calm focus, even in a storm.');
  assert.ok(!('description' in trait.Trait) && !('name' in trait.Trait) && !('startingItems' in trait.Trait));
  assert.deepEqual(trait.StartingItems, ALPHA.trait001.components.StartingItems);
  assert.deepEqual(Object.keys(trait), Object.keys(ALPHA.trait001.components), 'component order kept');
  assert.equal(merged.compatibilityRevision, 20);
  // Everything else is exactly the save's.
  const orig = load();
  for (const [key, value] of Object.entries(orig)) if (key.startsWith('entities.')) for (const [id, r] of Object.entries(value)) {
    if (id === 'trait001' || id === 'abil0001') continue;
    assert.equal(JSON.stringify(records(merged, key.slice(9))[id]), JSON.stringify(r), `${key} ${id} unchanged`);
  }
  assert.ok(Object.keys(REV16_SECTIONS).length === 2);
});

// Revision 24 (alpha, 2026-12-19): trigger definitions and quest triggers carry their names on Name. Evidence: the
// official alpha starter world (social_npc_* triggers: TriggerDefinition, Template, Order, Name) and the validator
// ("QuestTrigger requires Name.").
const TRIGGER_SECTIONS = { triggerDefinitions: 'TriggerDefinition', questTriggers: 'QuestTrigger' };
function rev24Text() {
  const save = JSON.parse(TEXT);
  save.compatibilityRevision = 24;
  for (const [id, record] of Object.entries(save.entities)) for (const type of Object.values(TRIGGER_SECTIONS))
    if (record.components[type]) save.entities[id] = upRecord14(record, undefined, type);
  return JSON.stringify(save, null, 2);
}
const TEXT24 = rev24Text();

test('39/24 and 39/25 alpha saves are accepted; 39/21 to 39/23 and 39/26 are not (never seen)', () => {
  const save = parseSave(TEXT24), adapter = adapterFor(save);
  assert.equal(adapter.revision, 24); assert.equal(adapter.untested, true);
  for (const revision of [21, 23, 26]) assert.throws(() => adapterFor({ ...save, compatibilityRevision: revision }), /Unsupported/);
  assert.equal(adapterFor({ ...save, compatibilityRevision: 25 }).revision, 25);
  let triggers = 0;
  for (const [section, type] of Object.entries(TRIGGER_SECTIONS)) for (const r of Object.values(records(save, section))) {
    triggers++; assert.equal(typeof r.components.Name.name, 'string', `${section} ${r.id}`); assert.ok(!('name' in r.components[type]));
  }
  assert.ok(triggers >= 10, `fixture has ${triggers} triggers`);
});

test('39/24 lossless round trip and a trigger update that keeps the Name layout', async () => {
  const save = parseSave(TEXT24), shape = saveShape.get(save);
  assert.equal(serialize(restoreShape(save, shape)), TEXT24);
  const down = downSave(save);
  for (const [section, type] of Object.entries(TRIGGER_SECTIONS)) for (const r of Object.values(records(down, section)))
    assert.equal(typeof r.components[type].name, 'string', `${section} ${r.id} merges with its name on the role`);
  assert.equal(serialize(restoreShape(upSave(down, save), shape)), TEXT24);
  // A production release (names on the role) changing one definition's effects.
  const sections = changed => {
    const result = {};
    for (const [section, type] of Object.entries(REV14_SECTIONS)) if (section !== 'quests')
      result[section] = Object.fromEntries(Object.entries(records(save, section)).map(([id, r]) => [id, downRecord14(r, type)]));
    for (const [section, type] of Object.entries({ abilities: 'Ability', traits: 'Trait' }))
      result[section] = Object.fromEntries(Object.entries(records(save, section)).map(([id, r]) => [id, downRecord14(r, type)]));
    result.triggerDefinitions = Object.fromEntries(Object.entries(records(save, 'triggerDefinitions')).map(([id, r]) => [id, downRecord14(r, 'TriggerDefinition')]));
    if (changed) {
      const first = Object.values(result.triggerDefinitions)[0].components.TriggerDefinition;
      first.recurring = !first.recurring;
    }
    return result;
  };
  const b = await release(sections(false), 'old'), t = await release(sections(true), 'new');
  const result = mergeSave({ save, base: b.manifest, target: t.manifest, rules, files: filesFor(b, t, rules) });
  assert.ok(result.save, result.report.blocked.join('\n'));
  const merged = parseSave(serialize(restoreShape(result.save, shape))), orig = parseSave(TEXT24);
  const id = Object.keys(records(orig, 'triggerDefinitions'))[0];
  const m = records(merged, 'triggerDefinitions')[id].components, o = records(orig, 'triggerDefinitions')[id].components;
  assert.equal(m.TriggerDefinition.recurring, !o.TriggerDefinition.recurring, 'the release change landed');
  assert.deepEqual(m.Name, o.Name); assert.ok(!('name' in m.TriggerDefinition));
  assert.deepEqual(Object.keys(m), Object.keys(o), 'component order kept');
  for (const [key, value] of Object.entries(orig)) if (key.startsWith('entities.')) for (const [rid, r] of Object.entries(value)) {
    if (rid === id) continue;
    assert.equal(JSON.stringify(records(merged, key.slice(9))[rid]), JSON.stringify(r), `${key} ${rid} unchanged`);
  }
});

test('a 39/14 release and the same world re-read at 39/24 update nothing, in a 39/14 and a 39/24 save', async () => {
  // Production world GETs moved to 39/24 on 2026-12-22: the next releases carry Ability, Trait and trigger names on Name.
  const TYPES24 = { ...REV14_SECTIONS, ...REV16_SECTIONS, triggerDefinitions: 'TriggerDefinition' };
  delete TYPES24.quests;
  const scriptless = Object.keys(records(parseSave(TEXT24), 'triggerDefinitions'))[0];
  const sections = revision => {
    const save = parseSave(TEXT24), result = { heroesVersion: 39, compatibilityRevision: revision };
    for (const [section, type] of Object.entries(TYPES24)) result[section] = Object.fromEntries(Object.entries(records(save, section)).map(([id, r]) => {
      const moved = revision >= 24 || section in REV14_SECTIONS;
      const record = moved ? clone(r) : downRecord14(r, type);
      if (type === 'TriggerDefinition') { // a release split omits an empty script; a raw 39/24 read has it on every definition
        const data = record.components.TriggerDefinition;
        if (id === scriptless) { if (revision < 24) delete data.script; else data.script = ''; }
      }
      return [id, record];
    }));
    return result;
  };
  const b = await release(sections(14), 'old'), t = await release(sections(24), 'new');
  assert.notDeepEqual(b.manifest.sections.triggerDefinitions, t.manifest.sections.triggerDefinitions);
  // A changed definition must not bring its empty script along.
  const down = downRelease({ files: { 'target:sections/triggerDefinitions.json': clone(t.sections.triggerDefinitions) }, target: t.manifest });
  assert.ok(Object.values(t.sections.triggerDefinitions).some(r => r.components.TriggerDefinition.script === ''));
  for (const r of Object.values(down.files['target:sections/triggerDefinitions.json'])) {
    assert.notEqual(r.components.TriggerDefinition.script, ''); assert.equal(typeof r.components.TriggerDefinition.name, 'string');
  }
  for (const text of [TEXT24, JSON.stringify(BASE, null, 2)]) for (const [from, to] of [[b, t], [t, b], [t, t]]) {
    const save = parseSave(text), shape = saveShape.get(save);
    const result = mergeSave({ save, base: from.manifest, target: to.manifest, rules, files: filesFor(from, to, rules) });
    assert.ok(result.save, result.report.blocked.join('\n'));
    assert.deepEqual([result.report.changes.filter(c => c.kind !== 'kept'), result.report.conflicts], [[], []]); // 'kept' only notes what play changed
    assert.equal(serialize(restoreShape(result.save, shape)), text);
  }
});

test('quest destinations: a 39/14 questLocation and a 39/24 destination are the same quest, and each save keeps its own field', async () => {
  // Production's migration of real quests (Frieren 12.18 -> 12.22, Marvel-DC's seven quests without a location).
  assert.deepEqual(upQuest24({ mainObjective: 'x', detailType: 'basic', questLocation: '', spatialRelationship: 'near' }),
    { mainObjective: 'x', detailType: 'detailed', tags: [], destination: { kind: 'tracking' } });
  const moved = { kind: 'existing', location: 'Decke Cabin' };
  assert.deepEqual(upQuest24({ detailType: 'detailed', questLocation: 'Decke Cabin' }), { detailType: 'detailed', tags: [], destination: moved });
  const already = { destination: { kind: 'newLocation', name: 'n' } }; assert.equal(upQuest24(already), already);

  const old = Object.fromEntries(Object.values(records(parseSave(JSON.stringify(BASE)), 'quests')).map(r => {
    const { status: _s, originId, definitionId: _d, ...data } = r.components.Quest;
    return [originId, { id: originId, components: { Quest: data, Name: clone(r.components.Name) } }];
  }));
  const place = Object.values(old)[0].components.Quest.questLocation; assert.ok(place);
  const as24 = r => ({ ...clone(r), components: { ...clone(r.components), Quest: upQuest24(clone(r.components.Quest)) } });
  const extra = (name, questLocation) => ({ id: name, components: { Quest: { ...clone(Object.values(old)[0].components.Quest), questLocation }, Name: { name } } });
  const added = { 'Fixture Errand': extra('Fixture Errand', place), 'Fixture Thread': extra('Fixture Thread', '') };
  const raise = quests => Object.fromEntries(Object.entries(quests).map(([k, r]) => [k, as24(r)]));
  const rel = (quests, revision, label) => release({ quests, heroesVersion: 39, compatibilityRevision: revision }, label);
  const before = await rel(old, 14, 'old'), same24 = await rel(raise(old), 24, 'same'), new14 = await rel({ ...old, ...added }, 14, 'new14'), new24 = await rel(raise({ ...old, ...added }), 24, 'new24');
  const save24 = JSON.parse(TEXT24);
  for (const r of Object.values(save24.entities)) if (r.components.Quest) r.components.Quest = upQuest24(r.components.Quest);
  const texts = { 14: JSON.stringify(BASE, null, 2), 24: JSON.stringify(save24, null, 2) };
  const run = (text, b, t) => { const save = parseSave(text); return { save, result: mergeSave({ save, base: b.manifest, target: t.manifest, rules, files: filesFor(b, t, rules) }) }; };
  for (const text of Object.values(texts)) {
    const { save, result } = run(text, before, same24);
    assert.deepEqual([result.report.changes, result.report.conflicts, result.report.blocked], [[], [], []]);
    assert.equal(serialize(restoreShape(result.save, saveShape.get(save))), text);
  }
  for (const target of [new14, new24]) for (const revision of [14, 24]) {
    const { result } = run(texts[revision], before, target);
    assert.deepEqual(result.report.blocked, []);
    // The State Editor locks ids, so new quests wait for a new game; the save's own quests keep their layout.
    assert.equal(result.report.needsNewGame.filter(n => n.section === 'quests').length, 2);
    for (const r of Object.values(records(result.save, 'quests'))) {
      const q = r.components.Quest;
      assert.equal('destination' in q, revision === 24, `${r.components.Name.name} in a 39/${revision} save`);
      assert.equal('questLocation' in q, revision === 14, `${r.components.Name.name} in a 39/${revision} save`);
    }
  }
});

test('arc titles: Arc.title (39/9) and Name (39/24) are the same title, in the form the save has', () => {
  // Nexara 12.16 -> 12.22, "Dust On The Route".
  const old = { dust: { id: 'dust', components: { Arc: { title: 'Dust', stages: [1] }, Order: { order: 0 } } } };
  const now = { dust: { id: 'dust', components: { Arc: { stages: [1] }, Order: { order: 0 }, Name: { name: 'Dust' } } } };
  const renamed = { dust: { id: 'dust', components: { Arc: { stages: [1] }, Order: { order: 0 }, Name: { name: 'Dust II' } } } };
  const run = (save, target) => {
    const f = arcReleases({ files: { 'base:sections/arcs.json': old, 'target:sections/arcs.json': target } }, save).files;
    return [f['base:sections/arcs.json'].dust.components, f['target:sections/arcs.json'].dust.components];
  };
  const saves = { title: { heroesVersion: 39, compatibilityRevision: 9, 'entities.arcs': { a1: old.dust } },
    name: { heroesVersion: 39, compatibilityRevision: 24, 'entities.arcs': { a1: now.dust } },
    v38: { heroesVersion: 38, compatibilityRevision: 7, parties: { '': { arcs: { a1: old.dust } } } },
    none9: { heroesVersion: 39, compatibilityRevision: 9 }, none24: { heroesVersion: 39, compatibilityRevision: 24 } };
  for (const [name, save] of Object.entries(saves)) {
    const before = JSON.stringify(save), named = ['name', 'none24'].includes(name);
    const [b, t] = run(save, now);
    assert.deepEqual(b, t, name); assert.equal('title' in t.Arc, !named, name); assert.equal('Name' in t, named, name);
    const [, r] = run(save, renamed);
    assert.equal(named ? r.Name.name : r.Arc.title, 'Dust II', `${name}: a real title change is still seen`);
    assert.equal(JSON.stringify(save), before, 'the save is not touched');
  }
});

test('quest progress handed to Voyage\'s own trigger: the save keeps its one working trigger', () => {
  // Marvel-DC 12.18 -> 12.22: 236 quests. Taking half of the swap left three quests that could never complete.
  const story = query => ({ type: 'story', query }), status = value => ({ type: 'quest-status', questId: 'Q', operator: 'equals', value });
  const trig = (conditions, effects, name) => ({ components: { QuestTrigger: { recurring: false, conditions, effects }, Name: { name } } });
  const go = [{ type: 'quest-progress', questId: 'Q' }];
  const run = (base, target) => questTriggerHandoff({
    ...Object.fromEntries(Object.entries(base).map(([k, r], i) => [`base:entries/questTriggers/${i}.json`, { [k]: r }])),
    ...Object.fromEntries(Object.entries(target).map(([k, r], i) => [`target:entries/questTriggers/${i}.json`, { [k]: r }])) });
  const target = files => Object.assign({}, ...Object.entries(files).filter(([p]) => p.startsWith('target:')).map(([, v]) => v));
  const old = { Q_objective: trig([status('accepted'), story('done')], go, 'Q_objective') };
  const off = trig([status('completed')], [], 'Q_objective');

  const same = run(old, { Q_objective: off, abcd1234: trig([story('done')], go, 'Quest progress') });
  assert.deepEqual([...same.dropped], ['abcd1234']); assert.deepEqual(target(same.files), old);
  const reworded = target(run(old, { Q_objective: off, abcd1234: trig([story('done, really')], go, 'Quest progress') }).files);
  assert.deepEqual(reworded.Q_objective.components.QuestTrigger, { recurring: false, conditions: [status('accepted'), story('done, really')], effects: go });
  // Only a complete swap counts: a trigger switched off for good, or a second one added beside it, is a real change.
  for (const next of [{ Q_objective: off }, { ...old, abcd1234: trig([story('done')], go, 'Quest progress') }]) {
    const r = run(old, next); assert.equal(r.dropped.size, 0); assert.deepEqual(target(r.files), next);
  }
});
