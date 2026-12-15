import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { clone, parseSave, saveShape, restoreShape } from '../src/core/json.js';
import { guardLocks, lockedChange } from '../src/core/locks.js';
import { mergeSave } from '../src/core/merge.js';
import { exportSections } from '../src/core/sections.js';
import { release, filesFor, rulesFor } from '../support/test-helpers.mjs';

// The 2.67 State Editor refuses a pasted draft with "IDs cannot be edited" when it adds or removes a record or changes
// a reference (live probes on production, 2026-12-15; see docs/STATUS.md). Each case below is one of those probes.
const doc = () => ({
  heroesVersion: 39, compatibilityRevision: 9,
  npcTypes: { Student: { name: 'Student', description: 'A student.' } },
  factions: { Faculty: { factionType: 'major' }, Police: { factionType: 'major' } },
  npcs: { Izuku: { name: 'Izuku', type: 'Student', faction: 'Faculty', basicInfo: 'Hero course.' } },
  triggerDefinitions: {
    Turning: { name: 'Combat: turning points', recurring: true, script: '', effects: [],
      conditions: [{ type: 'npc-in-scene', npc: 'anySceneNPC' }, { type: 'read-number', key: 'k', operator: 'equals', value: 1 }] },
    Day: { name: 'Day Plan', recurring: true, script: 'a()', effects: [], conditions: [{ type: 'read-number', key: 'day', operator: 'equals', value: 3 }] },
  },
  premadeCharacters: [{ id: 'P1', name: 'Nina' }],
  parties: { party1: {
    triggers: {
      r1: { name: 'Combat: turning points', recurring: true, script: '', effects: [], definitionId: 'Turning',
        conditions: [{ type: 'npc-in-scene', npc: 'anySceneNPC' }, { type: 'read-number', key: 'k', operator: 'equals', value: 1 }] },
      r2: { name: 'Day Plan', recurring: true, script: 'a()', effects: [], definitionId: 'Day', conditions: [{ type: 'read-number', key: 'day', operator: 'equals', value: 3 }] },
    },
    quests: { q1: { name: 'Quest', definitionId: 'Quest', status: 'hidden' } },
    triggerWritable: { table: { a: 1 } },
  } },
});

test('ID lock: a new or removed record is never written; the save keeps its own record set and order', () => {
  const before = doc(), after = doc();
  after.npcTypes.Probe = { name: 'Probe', description: 'probe' };
  after.triggerDefinitions.New1 = { name: 'New trigger', recurring: false, conditions: [], effects: [], script: '' };
  after.parties.party1.triggers.New2 = { name: 'New trigger', definitionId: 'New1', conditions: [], effects: [], script: '' };
  after.parties.party1.quests.New3 = { name: 'New quest', definitionId: 'New quest', status: 'hidden' };
  after.premadeCharacters.push({ id: 'P2', name: 'Seris' });
  delete after.factions.Police;
  const guard = guardLocks(before, after);
  assert.deepEqual(guard.save, before);
  assert.deepEqual(guard.dropped.map(d => `${d.section}/${d.name}`).sort(),
    ['Trigger/New trigger', 'npcTypes/Probe', 'premadeCharacters/Seris', 'quests/New quest', 'triggerDefinitions/New trigger']);
  assert.deepEqual(guard.restored.map(r => `${r.section}/${r.id}`), ['factions/Police']);
});

test('ID lock: text, scripts, settings, loader tables and appended references are accepted', () => {
  const before = doc(), after = doc();
  after.npcTypes.Student.description = 'Changed.';
  after.triggerDefinitions.Day.script = 'b()';
  after.parties.party1.triggers.r2.script = 'b()';
  after.triggerDefinitions.Day.conditions.push({ type: 'npc-in-scene', npc: 'Izuku' });
  after.parties.party1.triggerWritable.table = { a: 2, b: 3 };
  const guard = guardLocks(before, after);
  assert.deepEqual(guard.save, after);
  assert.deepEqual([guard.dropped, guard.restored, guard.kept], [[], [], []]);
});

test('ID lock: a changed or removed reference keeps the save copy (definition and runtime copy together)', () => {
  // NPC faction changed to another existing faction: refused live.
  let before = doc(), after = doc();
  after.npcs.Izuku.faction = 'Police'; after.npcs.Izuku.basicInfo = 'New text.';
  let guard = guardLocks(before, after);
  assert.deepEqual(guard.save.npcs.Izuku, before.npcs.Izuku);
  assert.match(guard.kept[0].why, /npcs|faction/);
  // A condition inserted before one that names an NPC shifts it: refused live. The runtime copy is held back with it.
  before = doc(); after = doc();
  for (const t of [after.triggerDefinitions.Turning, after.parties.party1.triggers.r1]) t.conditions.unshift({ type: 'read-number', key: 'x', operator: 'equals', value: 0 });
  guard = guardLocks(before, after);
  assert.deepEqual(guard.save.triggerDefinitions.Turning, before.triggerDefinitions.Turning);
  assert.deepEqual(guard.save.parties.party1.triggers.r1, before.parties.party1.triggers.r1);
  assert.deepEqual(guard.kept.map(k => k.section).sort(), ['Trigger', 'triggerDefinitions']);
  // Only the definition changes a reference; its unchanged-reference runtime copy is held back too.
  before = doc(); after = doc();
  after.triggerDefinitions.Turning.conditions[0].npc = 'Izuku';
  after.parties.party1.triggers.r1.script = 'c()';
  guard = guardLocks(before, after);
  assert.deepEqual(guard.save.parties.party1.triggers.r1, before.parties.party1.triggers.r1);
  // A removed reference condition: refused live.
  assert.equal(lockedChange(before.triggerDefinitions.Turning, { ...before.triggerDefinitions.Turning, conditions: before.triggerDefinitions.Turning.conditions.slice(1) }, 'triggerDefinitions'), 'conditions.0.npc');
});

test('ID lock: an update may not point at a record that could not be added', () => {
  const before = doc(), after = doc();
  after.parties.party1.quests.New3 = { name: 'New quest', definitionId: 'New quest', status: 'hidden' };
  after.triggerDefinitions.Day.effects.push({ type: 'quest-init', value: 'New quest' });
  after.parties.party1.triggers.r2.effects.push({ type: 'quest-init', value: 'New3' });
  const guard = guardLocks(before, after);
  assert.deepEqual(guard.save, before);
  assert.ok(guard.kept.some(k => k.section === 'triggerDefinitions' && /could not be added/.test(k.why)));
});

test('ID lock through mergeSave: a release that changes a reference or adds records yields a pasteable save and a report', async () => {
  const TEXT = readFileSync(new URL('./fixtures/v39_9-projection.json', import.meta.url), 'utf8');
  const raw = JSON.parse(TEXT), save = parseSave(TEXT);
  const asRelease = data => { const { script, definitionId: _d, ...rest } = clone(data); return script ? { ...rest, script } : rest; };
  const before = { triggerDefinitions: {} };
  for (const [id, data] of Object.entries(raw.triggerDefinitions)) before.triggerDefinitions[id] = asRelease(data);
  const after = clone(before);
  const refId = Object.keys(raw.triggerDefinitions).find(id => raw.triggerDefinitions[id].conditions?.some(c => c.resource));
  const cond = after.triggerDefinitions[refId].conditions.find(c => c.resource);
  cond.resource = cond.resource === 'health' ? 'stamina' : 'health';
  after.triggerDefinitions['Fixture: added'] = { name: 'Fixture: added', recurring: true, conditions: [], effects: [] };
  const b = await release(before, 'old'), t = await release(after, 'new'), rules = rulesFor('mha');
  const result = mergeSave({ save, base: b.manifest, target: t.manifest, rules, files: filesFor(b, t, rules) });
  assert.ok(result.save, result.report.blocked.join('\n'));
  const out = restoreShape(result.save, saveShape.get(save));
  assert.deepEqual(out, raw, 'nothing the State Editor would refuse is written');
  assert.deepEqual(exportSections(save, result.save, saveShape.get(save)), []);
  const notices = result.report.needsNewGame.map(n => `${n.section}/${n.name}`);
  assert.ok(notices.includes('triggerDefinitions/Fixture: added'));
  assert.ok(notices.includes(`triggerDefinitions/${raw.triggerDefinitions[refId].name}`));
  assert.ok(result.report.changes.every(c => c.kind !== 'added'));
  assert.ok(result.report.warnings.some(w => /IDs cannot be edited/.test(w)));
});

test('2.67.3 State Editor files: collections are whole files, a party is split into the files the tree shows', () => {
  // The December 15 State Editor is a Studio-style tree; these labels and each file's JSON were read from the live tree.
  const before = doc(); before.parties.party1.partyState = { day: 3 }; before.parties.party1.engineState = { triggerCount: {} };
  const save = parseSave(JSON.stringify(before)), after = clone(save), shape = saveShape.get(save);
  const edited = restoreShape(after, shape);
  edited.npcs.Izuku.basicInfo = 'Hero course, class A.';
  edited.parties.party1.triggerWritable.table.a = 2;
  edited.parties.party1.partyState.day = 4;
  edited.parties.party1.engineState.triggerCount.x = 1;
  const files = exportSections(save, parseSave(JSON.stringify(edited)), shape);
  assert.deepEqual(files.map(f => [f.name, f.path]), [
    ['npcs', 'Characters › NPCs › World NPCs'],
    ['parties.party1.triggerWritable', 'Mechanics › Advanced › Trigger Writable'],
    ['parties.party1.partyState', 'Party State'],
    ['parties.party1.engineState', null], // no file of its own: only the whole save can carry it
  ]);
  assert.deepEqual(files[1].value, { table: { a: 2 } });
  assert.deepEqual(files[2].value, { day: 4 });
});
