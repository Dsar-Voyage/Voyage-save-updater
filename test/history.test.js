import test from 'node:test';
import assert from 'node:assert/strict';
import { clone, equal, parseSave, serialize } from '../src/core/json.js';
import { adapterFor, readData, TYPES, runtimeFields } from '../src/core/adapters.js';
import { detectRelease, planUpdate } from '../src/core/releases.js';
import { mergeSave } from '../src/core/merge.js';
import { loaderTables } from '../src/core/storage.js';
import { fixture, release, syntheticSave, filesFor, rulesFor } from '../support/test-helpers.mjs';

const matrix = [
  ['mha', ['11.18', '11.28'], '12.08'],
  ['marvel-dc', ['11.28', '12.03'], '12.08'],
  ['nexara', ['10.23', '12.03'], '12.06'],
  ['isekai', ['10.23'], '12.11'],
];
const find = (save, section, name) => Object.values(save[`entities.${section}`] || {}).find(r => readData(r, TYPES[section]).name === name);

for (const [world, bases, latest] of matrix) {
  for (const label of bases) test(`${world}: historical world ${label} → ${latest}, 5,000-action play state and all merge safeguards`, async () => {
    const old = fixture(world, label), current = fixture(world, latest), rules = rulesFor(world);
    const base = await release(old.sections, label), target = await release(current.sections, latest);
    const save = syntheticSave(old.sections), p = save['entities.parties'].party001.components.Party;
    const originalTopKeys = Object.keys(save);
    const plan = planUpdate(base.manifest, target.manifest, rules), files = filesFor(base, target, rules);
    const npcChange = plan.entries.find(e => e.section === 'npcs' && e.base && e.target && find(save, 'npcs', e.name)) ||
      Object.entries(target.manifest.entries.npcs).map(([key, descriptor]) => ({ name: descriptor.name, target: { key } }))
        .find(e => find(save, 'npcs', e.name));
    assert.ok(npcChange, 'real releases share an NPC whose play state can be checked');
    const npc = find(save, 'npcs', npcChange.name).components.NPC;
    Object.assign(npc, { currentLocation: 'Story-created location', currentArea: 'Story rooftop', status: 'wounded', level: 39, hpCurrent: 17, relationships: { player01: 83 } });
    const npcRuntime = clone(npc);
    save['entities.npcs'].storynpc = { id: 'storynpc', components: { NPC: { name: 'Story-created friend', status: 'alive', basicInfo: 'My story' } } };
    p.triggerWritable.playerDiary = 'Keep this'; p.triggerWritable.currentDay = 17;
    p.triggerWritable.unknownFutureKey = { nested: ['mine'] };
    // Materialize the real release loader tables, then simulate stale data and player writes.
    const targetTriggers = Object.fromEntries(Object.entries(current.sections.triggerDefinitions).map(([k, v]) => [readData(v, 'TriggerDefinition').name || k, readData(v, 'TriggerDefinition')]));
    const tables = loaderTables(targetTriggers, rules).tables;
    for (const key of Object.keys(tables)) p.triggerWritable[key] = 'stale';
    const originalStorage = clone(p.triggerWritable);
    const playedEvent = Object.values(save['entities.narrativeEvents'] || {})[0];
    if (playedEvent) Object.assign(playedEvent.components.NarrativeEvent, { status: 'active', turnsActive: 7 });
    const playedQuest = Object.values(save['entities.quests'] || {})[0];
    if (playedQuest) playedQuest.components.Quest.status = 'completed';
    const playedLore = Object.values(save['entities.worldLore'] || {})[0];
    if (playedLore) Object.assign(playedLore.components.WorldLore, { gameTick: 88, lastUsedTick: 54 });
    const beforeRuntime = Object.entries(save['entities.Trigger']);
    const consumed = beforeRuntime.find(([, r]) => r.components.Trigger.recurring === false);
    assert.ok(consumed, 'real baseline has a one-shot trigger');
    const consumedName = consumed[1].components.Trigger.name;
    p.engineState.triggerCount[consumed[0]] = 1; delete p.triggers[consumed[0]]; delete save['entities.Trigger'][consumed[0]];
    // A real content change: a definition that only moved to another record layout is no conflict (merge.js).
    const definition = (source, descriptor) => ({ name: descriptor.name, ...readData(source.sections.triggerDefinitions[descriptor.key], 'TriggerDefinition') });
    const triggerChanges = plan.entries.filter(e => e.section === 'triggerDefinitions' && e.base && e.target && e.name !== consumedName &&
      !equal(definition(old, e.base), definition(current, e.target)));
    const modified = beforeRuntime.find(([, r]) => triggerChanges.some(e => e.name === r.components.Trigger.name));
    assert.ok(modified, 'real release changed an existing trigger');
    modified[1].components.Trigger.script += '\n/* player script customization */';
    const customScript = modified[1].components.Trigger.script;
    const inventory = clone(save['entities.InventoryItem']), character = clone(save['entities.characters']), state = clone(p.partyState);
    const detection = await detectRelease(save, adapterFor(save), [base, target], [base.manifest, target.manifest]);
    assert.equal(detection.best.label, label); assert.ok(detection.best.rate > 0.98);
    const result = mergeSave({ save, base: base.manifest, target: target.manifest, files, rules });
    assert.ok(result.save, result.report.blocked.join('\n'));
    const out = result.save, op = out['entities.parties'].party001.components.Party;
    for (const key of ['currentLocation', 'currentArea', 'status', 'level', 'hpCurrent', 'relationships']) assert.deepEqual(find(out, 'npcs', npcChange.name).components.NPC[key], npcRuntime[key]);
    assert.deepEqual(out['entities.npcs'].storynpc, save['entities.npcs'].storynpc);
    assert.deepEqual(out['entities.InventoryItem'], inventory); assert.deepEqual(out['entities.characters'], character); assert.deepEqual(op.partyState, state);
    assert.equal(op.engineState.ticks, 5000); assert.deepEqual(out.chatLog, save.chatLog);
    assert.equal(out.heroesVersion, 38); assert.equal(out.compatibilityRevision, 7);
    assert.equal(op.triggerWritable.playerDiary, 'Keep this'); assert.equal(op.triggerWritable.currentDay, 17);
    assert.deepEqual(op.triggerWritable.unknownFutureKey, { nested: ['mine'] });
    for (const [key, value] of Object.entries(tables)) {
      if (rules.readOnlyStorage.some(pattern => new RegExp(pattern).test(key))) assert.deepEqual(op.triggerWritable[key], value);
      else assert.deepEqual(op.triggerWritable[key], originalStorage[key]);
    }
    assert.ok(!Object.values(out['entities.Trigger']).some(r => r.components.Trigger.name === consumedName), 'consumed trigger stays absent');
    assert.equal(out['entities.Trigger'][modified[0]].components.Trigger.script, customScript);
    assert.ok(result.report.conflicts.some(c => c.name === modified[1].components.Trigger.name));
    if (playedEvent && out['entities.narrativeEvents'][playedEvent.id]) {
      assert.equal(out['entities.narrativeEvents'][playedEvent.id].components.NarrativeEvent.status, 'active');
      assert.equal(out['entities.narrativeEvents'][playedEvent.id].components.NarrativeEvent.turnsActive, 7);
    }
    if (playedQuest && out['entities.quests'][playedQuest.id]) assert.equal(out['entities.quests'][playedQuest.id].components.Quest.status, 'completed');
    if (playedLore) assert.equal(out['entities.worldLore'][playedLore.id].components.WorldLore.lastUsedTick, 54);
    const existingIds = new Set(Object.entries(save).filter(([k]) => k.startsWith('entities.')).flatMap(([, c]) => Object.keys(c)));
    const seen = new Set(existingIds);
    for (const [section, records] of Object.entries(out).filter(([k]) => k.startsWith('entities.'))) {
      for (const [id, record] of Object.entries(records)) {
        if (save[section]?.[id]) continue;
        assert.match(id, /^[A-Za-z0-9_-]{8}$/); assert.ok(!seen.has(id), 'new IDs are globally unique'); seen.add(id); assert.equal(record.id, id);
      }
    }
    const triggerOrder = Object.values(targetTriggers).map(t => t.name), runOrder = Object.keys(op.triggers).map(id => out['entities.Trigger'][id].components.Trigger.name);
    for (const name of runOrder.filter(name => !beforeRuntime.some(([, r]) => r.components.Trigger.name === name))) {
      const rank = triggerOrder.indexOf(name), position = runOrder.indexOf(name);
      const anchor = triggerOrder.slice(rank + 1).find(n => runOrder.includes(n));
      if (anchor) assert.ok(position < runOrder.indexOf(anchor), `world run order for ${name}`);
    }
    // All original top-level keys retain relative order; newly required collections append.
    assert.deepEqual(Object.keys(out).filter(k => originalTopKeys.includes(k)), originalTopKeys);
    assert.deepEqual(parseSave(serialize(out)), out);
    assert.ok(result.report.changes.length > 0);
    // Each real changed authored NPC field is applied unless it is an explicitly preserved runtime field.
    const targetNpc = readData(current.sections.npcs[npcChange.target.key], 'NPC');
    const actualNpc = find(out, 'npcs', npcChange.name).components.NPC;
    for (const [key, value] of Object.entries(targetNpc)) if (!runtimeFields.NPC.has(key) && !['name', 'faction', 'worldVoiceId'].includes(key)) {
      assert.ok(equal(actualNpc[key], value), `authored NPC field ${key}`);
    }
  });
}

test('30 MB documents parse, merge and serialize entirely in a worker with progress', async () => {
  const { Worker } = await import('node:worker_threads');
  const result = await new Promise((resolve, reject) => {
    const worker = new Worker(new URL('../support/large-document.worker.mjs', import.meta.url));
    const messages = [];
    worker.on('message', message => { messages.push(message); if (message.done) resolve({ ...message, messages }); });
    worker.on('error', reject); worker.on('exit', code => { if (code) reject(new Error(`Worker exited ${code}`)); });
  });
  assert.ok(result.bytes > 30_000_000); assert.equal(result.ticks, 5000);
  assert.ok(result.messages.some(m => m.progress));
});
