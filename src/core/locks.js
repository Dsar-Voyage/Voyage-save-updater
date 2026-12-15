// Voyage 2.67 State Editor "IDs are locked" rule (checked live on production, 2026-12-15).
//
// The JSON view of the 2.67 State Editor refuses a pasted draft with "IDs cannot be edited. Use the named dropdown in
// Form to change a reference." when the draft, compared with the game's current state:
//   - adds or removes a record in an entity collection (npcs, triggerDefinitions, a party's triggers/quests, ...);
//   - changes or removes an existing reference value: a field such as npc, faction, questId, definitionId or a
//     condition/effect target, compared path by path with array items by index (so inserting a condition before one
//     that names an NPC also counts as a change);
//   - changes the keys of a map keyed by ids (npcRelationships, ...).
// A new reference at a new path (an appended condition naming an existing NPC) and every non-reference field (text,
// scripts, numbers, settings, triggerWritable) are accepted. Evidence: the probes listed in docs/STATUS.md and the
// editor's own check (it walks the draft against the state with the same rules; references come from its schema).
//
// guardLocks() makes an updated 39/9 save pass that check: it never adds or removes a record, and it keeps the save's
// copy of any record whose update would change or remove a reference (or point at a record that could not be added).
// The rule set below is deliberately wider than the editor's, so a held-back update is possible but a refused paste
// is not.
import { clone, equal, object } from './json.js';

// Entity collections of the State Editor (its own list), as top-level keys of the 2.67 All Sections JSON.
export const LOCKED_COLLECTIONS = ['parties', 'characters', 'realms', 'regions', 'locations', 'sceneObjects', 'areas',
  'factions', 'npcs', 'worldLore', 'itemTypes', 'npcTypes', 'resourceSettings', 'skills', 'abilities', 'storyStarts',
  'gameModes', 'traits', 'traitCategories', 'premadeCharacters', 'triggerDefinitions', 'worldVoices'];
// Runtime records kept inline in each party record.
export const PARTY_MAPS = ['triggers', 'quests', 'questTriggers', 'narrativeEvents', 'arcs', 'objectives'];
// Maps keyed by ids whose key set the editor locks.
const KEYED_MAPS = new Set(['npcRelationships', 'npcKnowledge', 'locationKnowledge', 'regionKnowledge', 'realmKnowledge',
  'factionKnowledge', 'characterResources', 'pendingCommands']);
// Named reference fields (the editor's own table, plus its collection-scoped table and the place parents).
const REF_FIELDS = new Set(['selectedGameMode', 'unlockedAbilities', 'availableCustomAbilities', 'questGiverNPC',
  'offeredAtLocation', 'newAbility', 'activeQuestId', 'questId', 'questOriginQuestId', 'arcId', 'questOriginArcId',
  'activeNarrativeEventId', 'eventId', 'storyStartId', 'storyStartName', 'worldVoiceId', 'characterId', 'holderIds',
  'witnessIds', 'inheritedWitnessIds', 'startingPlayer', 'restrainedPlayers', 'partyMembers', 'sceneNPCs', 'replacesNpc',
  'deathDamageContributors', 'questGiverNPCKey', 'currentLocation', 'lastSeenLocation', 'startingLocation',
  'currentRegion', 'currentRealm', 'premadeCharacterId', 'playerCharacterPresetId', 'characterCreationTrackId',
  'trackId', 'musicTrack', 'musicTrackOverride', 'partyId', 'storyStart', 'faction', 'factions', 'region', 'realm',
  'levelUpTraitPool', 'parentLocation', 'parentRegion', 'parentRealm', 'currentArea', 'traits', 'abilities', 'paths',
  'locations', 'locationAreas']);
// Condition and effect fields that name another record (the editor's reference catalog).
const STEP_FIELDS = new Set(['npc', 'location', 'area', 'region', 'resource', 'skill', 'attribute', 'item', 'entity',
  'questId', 'eventId', 'objectiveId', 'trackId']);
// Condition/effect types whose `value` names another record.
const VALUE_TYPES = new Set(['party-realm', 'npc-realm', 'party-region', 'npc-region', 'party-location', 'npc-location',
  'party-area', 'npc-area', 'npc-type', 'npc-relationship-stage', 'player-traits', 'npc-traits', 'quests-completed',
  'quest-init', 'quest-plan', 'quest-accept', 'story-start']);
const STEP_ARRAYS = new Set(['conditions', 'effects', 'onCompleteEffects']);
const ID_NAME = /^(id|uuid)$/i, ID_SUFFIX = /(?:Id|Ids|ID|IDs|Uuid|UUID|_id|_ids)$/;

function isRef(path, key, parent, section) {
  if (typeof key !== 'string') return false;
  if (ID_NAME.test(key) || ID_SUFFIX.test(key) || REF_FIELDS.has(key)) return true;
  if (section === 'npcs' && key === 'type' && path.length === 0) return true;
  // Inside a condition or effect list (path ends with [<list>, <index>]).
  const list = path.at(-2);
  if (STEP_ARRAYS.has(list) && /^\d+$/.test(String(path.at(-1)))) {
    if (STEP_FIELDS.has(key)) return true;
    if (key === 'value' && VALUE_TYPES.has(parent?.type)) return true;
  }
  // Ability/trait requirements name a trait or skill.
  if (key === 'variable' && ['trait', 'skill'].includes(parent?.type)) return true;
  return false;
}

// Every locked leaf of a record: [path string, value] for reference values, and [path string, sorted keys] for keyed maps.
function lockedLeaves(record, section) {
  const leaves = new Map();
  const walk = (value, path) => {
    if (Array.isArray(value)) { value.forEach((v, i) => walk(v, [...path, i])); return; }
    if (!object(value)) return;
    for (const [key, child] of Object.entries(value)) {
      if (key === 'triggerWritable') continue;
      const here = [...path, key];
      if (KEYED_MAPS.has(key) && object(child)) leaves.set(JSON.stringify([...here, '#keys']), Object.keys(child).sort());
      if (isRef(path, key, value, section)) leaves.set(JSON.stringify(here), child);
      else walk(child, here);
    }
  };
  walk(record, []);
  return leaves;
}

// The first locked value of `before` that `after` changes or removes, as a readable path; undefined when none.
export function lockedChange(before, after, section) {
  const a = lockedLeaves(after, section);
  for (const [path, value] of lockedLeaves(before, section)) {
    if (!a.has(path) || !equal(a.get(path), value)) return JSON.parse(path).filter(p => p !== '#keys').join('.');
  }
  return undefined;
}

// Reference values `after` adds that name one of `missing` (records that could not be added).
function missingRef(before, after, section, missing) {
  if (!missing.size) return undefined;
  const b = lockedLeaves(before ?? {}, section);
  for (const [path, value] of lockedLeaves(after, section)) {
    if (b.has(path) && equal(b.get(path), value)) continue;
    const values = Array.isArray(value) ? value : [value];
    const hit = values.find(v => typeof v === 'string' && missing.has(v));
    if (hit !== undefined) return hit;
  }
  return undefined;
}

const label = (id, record) => (object(record) && (record.name || record.title || record.label)) || id;

// before/after: the save and the updated save in the 2.67 All Sections layout (restoreShape output). Returns a new
// `after` that the State Editor accepts, plus what was held back.
export function guardLocks(before, after) {
  const out = clone(after);
  const dropped = [], restored = [], kept = [];
  // 1. Same records as the save, in the save's order: never add, never remove.
  const sameKeys = (b, a, section, where) => {
    const result = {};
    for (const id of Object.keys(b)) {
      if (Object.hasOwn(a, id)) result[id] = a[id];
      else { result[id] = clone(b[id]); restored.push({ section, id, name: label(id, b[id]), where }); }
    }
    for (const id of Object.keys(a)) if (!Object.hasOwn(b, id)) dropped.push({ section, id, name: label(id, a[id]), record: a[id], where });
    return result;
  };
  for (const section of LOCKED_COLLECTIONS) {
    const b = before[section], a = out[section];
    if (section === 'premadeCharacters' && Array.isArray(b) && Array.isArray(a)) {
      const ids = new Set(b.map(p => p?.id)), byId = new Map(a.map(p => [p?.id, p]));
      for (const p of a) if (!ids.has(p?.id)) dropped.push({ section, id: p?.id, name: label(p?.id, p), record: p });
      out[section] = b.map(p => byId.has(p?.id) ? byId.get(p.id) : (restored.push({ section, id: p?.id, name: label(p?.id, p) }), clone(p)));
      continue;
    }
    if (!object(b) || !object(a)) { if (b !== undefined && !equal(a, b)) out[section] = clone(b); continue; }
    out[section] = sameKeys(b, a, section);
  }
  for (const [pid, party] of Object.entries(out.parties || {})) {
    const bp = before.parties?.[pid];
    if (!object(party) || !object(bp)) continue;
    for (const map of PARTY_MAPS) {
      if (!object(bp[map]) || !object(party[map])) { if (bp[map] !== undefined && !equal(bp[map], party[map])) party[map] = clone(bp[map]); continue; }
      party[map] = sameKeys(bp[map], party[map], map === 'triggers' ? 'Trigger' : map, pid);
    }
  }
  // Ids and definition keys of the records that could not be added: an update may not point at them.
  const missing = new Set();
  for (const d of dropped) {
    missing.add(d.id);
    for (const key of ['definitionId', 'originId']) if (typeof d.record?.[key] === 'string') missing.add(d.record[key]);
    if (d.section === 'triggerDefinitions' || d.section === 'quests') if (typeof d.record?.name === 'string') missing.add(d.record.name);
  }
  for (const id of Object.keys(before.triggerDefinitions || {})) missing.delete(id);
  // 2. Records whose update would change a locked value keep the save's copy. Trigger definitions and their runtime
  //    copies (same name) are held back together, so a party never runs a trigger its definition does not describe.
  const records = [];
  for (const section of LOCKED_COLLECTIONS) if (section !== 'parties' && object(out[section])) {
    for (const id of Object.keys(out[section])) records.push({ section, id, get: () => out[section][id], set: v => { out[section][id] = v; }, b: before[section]?.[id] });
  }
  if (Array.isArray(out.premadeCharacters)) out.premadeCharacters.forEach((p, i) => {
    const b = (before.premadeCharacters || []).find(x => x?.id === p?.id);
    records.push({ section: 'premadeCharacters', id: p?.id, get: () => out.premadeCharacters[i], set: v => { out.premadeCharacters[i] = v; }, b });
  });
  for (const [pid, party] of Object.entries(out.parties || {})) {
    const bp = before.parties?.[pid] || {};
    for (const map of PARTY_MAPS) if (object(party[map])) for (const id of Object.keys(party[map])) {
      records.push({ section: map === 'triggers' ? 'Trigger' : map, id, get: () => party[map][id], set: v => { party[map][id] = v; }, b: bp[map]?.[id], ref: map });
    }
    // The party record itself, without its runtime maps.
    const strip = p => Object.fromEntries(Object.entries(p || {}).filter(([k]) => !PARTY_MAPS.includes(k)));
    records.push({ section: 'parties', id: pid, b: strip(bp), get: () => strip(party), set: v => { for (const [k, val] of Object.entries(v)) party[k] = val; for (const k of Object.keys(party)) if (!PARTY_MAPS.includes(k) && !Object.hasOwn(v, k)) delete party[k]; } });
  }
  // Top-level settings sections (not collections) are checked as one record each.
  for (const section of Object.keys(out)) if (!LOCKED_COLLECTIONS.includes(section) && object(out[section]) && object(before[section])) {
    records.push({ section, id: section, get: () => out[section], set: v => { out[section] = v; }, b: before[section] });
  }
  const hold = new Map();
  for (const r of records) {
    const a = r.get();
    if (r.b === undefined || equal(a, r.b)) continue;
    const path = lockedChange(r.b, a, r.section);
    const ref = path === undefined ? missingRef(r.b, a, r.section, missing) : undefined;
    if (path !== undefined || ref !== undefined) hold.set(r, path !== undefined ? `changes the locked reference ${path}` : `points at ${ref}, which could not be added`);
  }
  // Group trigger definitions with their runtime copies.
  const triggerName = r => (r.section === 'triggerDefinitions' || r.section === 'Trigger') ? r.get()?.name : undefined;
  const heldNames = new Set([...hold.keys()].map(triggerName).filter(Boolean));
  for (const r of records) if (!hold.has(r) && heldNames.has(triggerName(r)) && r.b !== undefined && !equal(r.get(), r.b)) {
    hold.set(r, 'held back with its trigger definition or runtime copy');
  }
  for (const [r, why] of hold) {
    const a = r.get();
    kept.push({ section: r.section, id: r.id, name: label(r.id, a), why });
    r.set(clone(r.b));
  }
  return { save: out, dropped: dropped.map(({ record: _r, ...d }) => d), restored, kept };
}
