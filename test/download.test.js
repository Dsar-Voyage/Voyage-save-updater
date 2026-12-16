import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { clone, parseSave, saveShape, restoreShape, downloadToProjection } from '../src/core/json.js';
import { mergeSave } from '../src/core/merge.js';
import { allSections, exportSections } from '../src/core/sections.js';
import { release, filesFor, rulesFor } from '../support/test-helpers.mjs';

// Voyage 2.67.3 (2026-12-16): the State Editor's "Download whole game state JSON" button gives one entity table keyed
// by id, while its All Sections JSON view (where players paste) shows the projection. On a live TEST game the
// converter's output was byte-identical to the editor's own All Sections view (20.8 MB). Here the projection fixture is
// turned into the download layout by the same rules, read back, and updated.
const TEXT = readFileSync(new URL('./fixtures/v39_9-projection.json', import.meta.url), 'utf8');
const COLLECTIONS = { parties: 'Party', characters: 'PlayerCharacter', realms: 'Realm', regions: 'Region', locations: 'Location',
  sceneObjects: 'SceneObject', areas: 'Area', factions: 'Faction', npcs: 'NPC', worldLore: 'WorldLore', itemTypes: 'ItemDefinition',
  npcTypes: 'NPCType', resourceSettings: 'Resource', skills: 'Skill', abilities: 'Ability', storyStarts: 'StoryStart',
  gameModes: 'GameMode', traits: 'Trait', traitCategories: 'TraitCategory', triggerDefinitions: 'TriggerDefinition', worldVoices: 'WorldVoice' };
const RUNTIME = { triggers: 'Trigger', quests: 'Quest', questTriggers: 'QuestTrigger', narrativeEvents: 'NarrativeEvent', arcs: 'Arc', objectives: 'Objective' };

// The download layout of a projection save: every record under `entities` by id, inline records as their own entries,
// Order components giving the order (entries deliberately stored in reverse, so the reader must sort).
function toDownload(projection) {
  const entries = [];
  const add = (id, components) => entries.push([id, { id, components }]);
  for (const [key, value] of Object.entries(projection)) {
    if (key === 'premadeCharacters') { value.forEach(({ id, ...data }, i) => add(id, { PremadeCharacter: data, Order: { order: i } })); continue; }
    const type = COLLECTIONS[key];
    if (!type) continue;
    Object.entries(value).forEach(([id, record], i) => {
      const data = { ...record }, components = {};
      if (key === 'parties') for (const [field, rt] of Object.entries(RUNTIME)) if (data[field] && typeof data[field] === 'object') {
        for (const [rid, r] of Object.entries(data[field])) add(rid, { [rt]: r });
        data[field] = Object.fromEntries(Object.keys(data[field]).map(rid => [rid, true]));
      }
      if (key === 'characters') {
        for (const t of data.traits || []) { const { id: tid, ...r } = t; add(tid, { Trait: r }); }
        for (const a of data.unlockedAbilities || []) { const { id: aid, ...r } = a; add(aid, { UnlockedAbility: r }); }
        for (const [iid, r] of Object.entries(data.inventory || {})) add(iid, { InventoryItem: r });
        data.traits = (data.traits || []).map(t => t.id); data.unlockedAbilities = (data.unlockedAbilities || []).map(a => a.id);
        data.inventory = Object.fromEntries(Object.keys(data.inventory || {}).map(iid => [iid, true]));
      }
      let order = { order: i };
      if (key === 'npcs') { order = data.additionalFields; delete data.additionalFields; }
      components[type] = data;
      if (order) components.Order = order;
      components.Name = { name: `name of ${id}` }; // companions the projection leaves out
      add(id, components);
    });
  }
  const out = {};
  for (const [key, value] of Object.entries(projection)) {
    if (key === 'entities') out.entities = Object.fromEntries(entries.reverse());
    else if (!COLLECTIONS[key] && key !== 'premadeCharacters') out[key] = value;
  }
  return out;
}

test('2.67.3 download: the whole-game-state file becomes exactly the All Sections layout', () => {
  const raw = JSON.parse(TEXT), download = toDownload(raw);
  assert.ok(!('parties' in download) && Object.keys(download.entities).length > 10);
  assert.equal(JSON.stringify(downloadToProjection(download)), JSON.stringify(raw), 'same content and key order');
});

test('2.67.3 download: it is read as the All Sections save, gets the ID-lock guard, and offers files to paste', async () => {
  const raw = JSON.parse(TEXT), save = parseSave(JSON.stringify(toDownload(raw))), shape = saveShape.get(save);
  assert.ok(shape.projection && shape.fromDownload && !shape.byId);
  assert.equal(JSON.stringify(restoreShape(save, shape)), JSON.stringify(raw), 'written back as the All Sections layout');
  assert.ok(allSections(save, save, shape).some(s => s.path === 'Mechanics › Advanced › Trigger Writable'));
  // A release that adds a record and edits a script: the record is held back, the script arrives, files are offered.
  const asRelease = data => { const { script, definitionId: _d, ...rest } = clone(data); return script ? { ...rest, script } : rest; };
  const before = { triggerDefinitions: {} };
  for (const [id, data] of Object.entries(raw.triggerDefinitions)) before.triggerDefinitions[id] = asRelease(data);
  const after = clone(before);
  after.triggerDefinitions['Fixture: added'] = { name: 'Fixture: added', recurring: true, conditions: [], effects: [] };
  const edited = Object.keys(after.triggerDefinitions).find(id => after.triggerDefinitions[id].script);
  after.triggerDefinitions[edited].script += '\n// release edit';
  const b = await release(before, 'old'), t = await release(after, 'new'), rules = rulesFor('mha');
  const result = mergeSave({ save, base: b.manifest, target: t.manifest, rules, files: filesFor(b, t, rules) });
  assert.ok(result.save, result.report.blocked.join('\n'));
  const out = restoreShape(result.save, shape);
  assert.deepEqual(Object.keys(out.triggerDefinitions), Object.keys(raw.triggerDefinitions), 'no record added');
  assert.match(out.triggerDefinitions[edited].script, /release edit/);
  assert.ok(result.report.needsNewGame.some(n => n.name === 'Fixture: added'));
  assert.deepEqual(exportSections(save, result.save, shape).map(f => f.path),
    ['Mechanics › Advanced › Triggers', 'Mechanics › Advanced › Trigger Definitions']);
});
