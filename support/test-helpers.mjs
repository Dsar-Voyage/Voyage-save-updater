import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { hash, clone } from '../src/core/json.js';
import { TYPES, readData } from '../src/core/adapters.js';
import { planUpdate } from '../src/core/releases.js';

const entrySections = new Set([...Object.keys(TYPES), 'aiInstructions', 'characterArchetypes', 'encounterElements', 'locationArchetypes', 'regionArchetypes']);
export function fixture(world, label) { return JSON.parse(gunzipSync(readFileSync(new URL(`../test/fixtures/${world}-${label}.json.gz`, import.meta.url)))); }
export const rulesFor = world => JSON.parse(readFileSync(new URL(`../worlds/${world}.rules.json`, import.meta.url)));

// labels: 'name' (default) labels a v39 record by its Name component, as the v39 split tool does; 'role' labels it only
// from its role component (a v39 lore record then shows its key), the way a split tool unaware of v39 would.
export async function release(sections, label = 'test', { labels = 'name' } = {}) {
  const manifest = { label, sections: {}, entries: {} }, recipes = {};
  for (const [section, entries] of Object.entries(sections)) {
    manifest.sections[section] = await hash(entries);
    if (!entrySections.has(section)) continue;
    manifest.entries[section] = {};
    let i = 0;
    for (const [key, value] of Object.entries(entries)) {
      const data = readData(value, TYPES[section]);
      const named = labels === 'name' && typeof value?.components?.Name?.name === 'string' ? value.components.Name.name : undefined;
      manifest.entries[section][key] = { file: `${i++}.json`, name: named || data?.name || data?.title || key, sha: await hash(value) };
      if (section === 'triggerDefinitions') {
        const envelope = value?.components ? clone(value) : null;
        if (envelope) delete envelope.components.TriggerDefinition;
        recipes[key] = { fields: Object.keys(data), envelope };
      }
    }
  }
  return { manifest, sections, label, triggerRecipes: recipes };
}

export function filesFor(base, target, rules) {
  const files = {}, requests = planUpdate(base.manifest, target.manifest, rules).requests;
  for (const request of requests) {
    const r = request.side === 'base' ? base : target;
    if (request.section) files[`${request.side}:${request.path}`] = clone(r.sections[request.path.slice(9, -5)]);
    else {
      const [, section, file] = request.path.split('/');
      const [key] = Object.entries(r.manifest.entries[section]).find(([, d]) => d.file === file);
      files[`${request.side}:${request.path}`] = { [key]: clone(r.sections[section][key]) };
    }
  }
  return files;
}

export function syntheticSave(sections) {
  const save = { heroesVersion: 38, compatibilityRevision: 7, gameConfig: {}, chatLog: { turns: ['A continuing story'] }, partyId: 'party001' };
  const party = { triggers: {}, engineState: { ticks: 5000, triggerCount: {} }, triggerWritable: {},
    partyState: { day: 17, currentLocation: 'A place', partyMembers: ['player01'] }, quests: {}, narrativeEvents: {}, questTriggers: {} };
  save['entities.parties'] = { party001: { id: 'party001', components: { Party: party } } };
  save['entities.characters'] = { player01: { id: 'player01', components: { PlayerCharacter: { name: 'Player', level: 22 } } } };
  save['entities.InventoryItem'] = { item0001: { id: 'item0001', components: { InventoryItem: { name: 'Found keepsake', amount: 1 } } } };
  let seq = 0;
  const rid = () => 'r' + (++seq).toString(36).padStart(7, '0');
  for (const [section, entries] of Object.entries(sections)) {
    const type = TYPES[section];
    if (!type) { if (!['mods', 'heroesVersion', 'compatibilityRevision'].includes(section)) save[section] = clone(entries); continue; }
    save[`entities.${section}`] ??= {};
    for (const [key, value] of Object.entries(entries)) {
      const data = readData(value, type);
      if (type !== 'NarrativeEvent') data.name ??= key;
      const runtime = ['Quest', 'QuestTrigger', 'NarrativeEvent', 'PremadeCharacter'].includes(type);
      const id = runtime ? rid() : key, record = value?.components ? clone(value) : { id, components: { [type]: data, Template: {} } };
      record.id = id; record.components[type] = data;
      if (type === 'NPC') Object.assign(data, { status: '', hpCurrent: data.hpCurrent ?? 200 });
      if (type === 'WorldLore') Object.assign(data, { gameTick: 0, lastUsedTick: 0 });
      if (type === 'NarrativeEvent') Object.assign(data, { originId: key, status: 'inactive', turnsActive: 0 });
      if (type === 'Quest') data.status ??= 'hidden';
      if (type === 'QuestTrigger') data.originId ??= key;
      save[`entities.${section}`][id] = record;
      if (['quests', 'questTriggers', 'narrativeEvents'].includes(section)) party[section][id] = true;
      if (type === 'TriggerDefinition') {
        const triggerId = rid();
        save['entities.Trigger'] ??= {};
        save['entities.Trigger'][triggerId] = { id: triggerId, components: { Trigger: { ...clone(data), definitionId: id } } };
        party.triggers[triggerId] = true;
      }
      if (type === 'Location' && data.areas) {
        save['entities.areas'] ??= {};
        for (const [name, area] of Object.entries(data.areas)) if (typeof area === 'object') {
          const areaId = save['entities.areas'][name] ? rid() : name;
          save['entities.areas'][areaId] = { id: areaId, components: { Area: { name, ...clone(area) } } };
          delete data.areas[name]; data.areas[areaId] = true;
        }
      }
    }
  }
  for (const location of Object.values(save['entities.locations'] || {})) {
    const owned = Object.keys(location.components.Location.areas || {});
    const ids = new Map(owned.map(id => [save['entities.areas']?.[id]?.components.Area.name, id]));
    for (const id of owned) {
      const area = save['entities.areas']?.[id]?.components.Area;
      if (area?.paths) area.paths = area.paths.map(name => ids.get(name) || name);
    }
  }
  return save;
}
