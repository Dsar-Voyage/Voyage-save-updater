// Python json.dumps(ensure_ascii=False, sort_keys=True), including its separators.
// Release hashes deliberately include spaces and have no trailing newline.
export function canonical(value, numbers = {}, path = '') {
  if (Array.isArray(value)) return '[' + value.map((v, i) => canonical(v, numbers, path + '/' + i)).join(', ') + ']';
  if (value && typeof value === 'object') return '{' + Object.keys(value).sort(codePointCompare)
    .map(key => JSON.stringify(key) + ': ' + canonical(value[key], numbers, path + '/' + key.replaceAll('~', '~0').replaceAll('/', '~1'))).join(', ') + '}';
  if (typeof value === 'number' && numbers[path] && Number(numbers[path]) === value) return numbers[path];
  return JSON.stringify(value);
}
function codePointCompare(a, b) {
  const aa = Array.from(a, c => c.codePointAt(0)), bb = Array.from(b, c => c.codePointAt(0));
  for (let i = 0; i < Math.min(aa.length, bb.length); i++) if (aa[i] !== bb[i]) return aa[i] - bb[i];
  return aa.length - bb.length;
}
export const equal = (a, b) => a === undefined || b === undefined ? a === b : canonical(a) === canonical(b);
export const clone = value => value === undefined ? undefined : structuredClone(value);
export const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
export const own = (value, key) => Object.hasOwn(value, key);
export async function sha256(text) {
  const buffer = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buffer), b => b.toString(16).padStart(2, '0')).join('');
}
export const hash = (value, numbers) => sha256(canonical(value, numbers));

// Release files were serialized by Python. Retain their numeric tokens (1.0, 1e-07, etc.) for
// integrity checking; JSON.parse would otherwise lose that spelling before hashing.
export function sourceValue(text, entryKey) {
  const tokens = text.match(/"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null|[{}\[\]:,]/g) || [];
  let cursor = 0;
  function read() {
    const token = tokens[cursor++];
    if (token === '{') {
      const values = new Map();
      while (tokens[cursor] !== '}') {
        const key = JSON.parse(tokens[cursor++]);
        if (tokens[cursor++] !== ':') throw new Error('Invalid release JSON.');
        values.set(key, read());
        if (tokens[cursor] !== ',') break;
        cursor++;
      }
      if (tokens[cursor++] !== '}') throw new Error('Invalid release JSON.');
      return { values, text: '{' + [...values].sort(([a], [b]) => codePointCompare(a, b))
        .map(([k, v]) => JSON.stringify(k) + ': ' + v.text).join(', ') + '}' };
    }
    if (token === '[') {
      const values = [];
      while (tokens[cursor] !== ']') { values.push(read()); if (tokens[cursor] !== ',') break; cursor++; }
      if (tokens[cursor++] !== ']') throw new Error('Invalid release JSON.');
      return { text: '[' + values.map(v => v.text).join(', ') + ']' };
    }
    return { text: token?.startsWith('"') ? JSON.stringify(JSON.parse(token)) : token };
  }
  // Validate all syntax first; this lexical pass only retains number spelling.
  JSON.parse(text);
  const root = read();
  const result = entryKey === undefined ? root : root.values?.get(entryKey);
  if (!result) throw new Error('Release entry is missing its expected key.');
  return result.text;
}
// The State Editor's All Sections JSON keeps entity collections as flat keys ("entities.parties"). 2026-12-11: a player's
// v38 "all sections" download failed with "entities.parties is missing" although the file held parties, so other layouts
// are accepted too: a wrapper object around the save, nested `entities: { parties, ... }`, and the component-named
// collection key "entities.Party". The save is read in the flat layout; restoreShape() writes the player's layout back.
export const saveShape = new WeakMap();
const WRAPPERS = ['data', 'save', 'state', 'gameState', 'game', 'saveData'];
export function normalizeSave(raw) {
  let save = raw; const shape = { wrap: [], nested: false, partyKey: 'entities.parties' };
  for (let i = 0; i < 3 && object(save) && save.heroesVersion === undefined; i++) {
    const key = WRAPPERS.find(k => object(save[k]) && (save[k].heroesVersion !== undefined || WRAPPERS.some(w => object(save[k][w]))));
    if (!key) break;
    shape.wrap.push(key); save = save[key];
  }
  if (!object(save)) return { save, shape };
  // Some downloads store each section as a JSON string ("entities.parties": "{...}"); read those as objects.
  shape.stringKeys = [];
  for (const [k, v] of Object.entries(save)) {
    if (typeof v === 'string' && /^\s*[{[]/.test(v) && (k.startsWith('entities') || k === 'entities' || PROJECTION_KEYS.has(k))) {
      try { const parsed = JSON.parse(v); if (object(parsed) || (Array.isArray(parsed) && k === 'premadeCharacters')) { save[k] = parsed; shape.stringKeys.push(k); } } catch { /* keep the string */ }
    }
  }
  // 2026-12-15 (Voyage 2.67, heroesVersion 39 / compatibilityRevision 9): the State Editor's All Sections JSON holds each
  // collection as a plain top-level key ("parties", "regions", ...) with one record per id, and each record is only the
  // data of its main component (no id, no components, no Name/Description/... companions, no Template/Order). Party
  // records hold their runtime triggers, quests, quest triggers, events and arcs inline, keyed by id; premade
  // characters are an array of {id, ...data}. Read it into the flat records layout; restoreShape() writes it back.
  // 2026-12-18 (compatibilityRevision 14): the All Sections JSON of a real 39/14 save is the whole entity table itself
  // (every record with all its components), so a 39/14 table stays a table (the byId layout below).
  if (object(save.entities) && save.heroesVersion === 39 && save.compatibilityRevision >= 9 && save.compatibilityRevision < 14 && !object(save.parties) &&
    !Object.keys(save).some(k => k.startsWith('entities.')) && isIdTable(save.entities)) {
    save = downloadToProjection(save); shape.fromDownload = true;
  }
  if (isProjection(save)) { save = fromProjection(save, shape); return { save, shape }; }
  // 2026-12-14: Voyage's Studio-style State Editor (beta 12-11, then production) exports ONE entity table keyed by
  // entity id (`entities: { "5TF-nRV4": {components: {Party}}, "Japan": {components: {Realm}}, ... }`) instead of
  // collections. Group it into the collection layout by each record's main component; restoreShape() writes the
  // single table back in its original key order.
  if (object(save.entities) && !Object.keys(save).some(k => k.startsWith('entities.')) && isIdTable(save.entities)) {
    const flat = {}, order = Object.keys(save.entities);
    const noIds = Object.values(save.entities).every(r => !object(r) || r.id === undefined);
    for (const [k, v] of Object.entries(save)) {
      if (k !== 'entities') { flat[k] = v; continue; }
      for (const [id, record] of Object.entries(v)) {
        const key = 'entities.' + collectionOf(record);
        flat[key] ??= {};
        flat[key][id] = object(record) && record.id === undefined ? { id, ...record } : record;
      }
    }
    save = flat; shape.byId = { order, noIds };
  } else if (object(save.entities) && !Object.keys(save).some(k => k.startsWith('entities.'))) {
    const flat = {};
    for (const [k, v] of Object.entries(save)) {
      if (k === 'entities') for (const [c, value] of Object.entries(v)) flat['entities.' + c] = value;
      else flat[k] = v;
    }
    save = flat; shape.nested = true;
  }
  if (!object(save['entities.parties']) && object(save['entities.Party'])) {
    const renamed = {};
    for (const [k, v] of Object.entries(save)) renamed[k === 'entities.Party' ? 'entities.parties' : k] = v;
    save = renamed; shape.partyKey = 'entities.Party';
  }
  return { save, shape };
}
const COLLECTION_OF = {
  Party: 'parties', PlayerCharacter: 'characters', Realm: 'realms', Region: 'regions', Location: 'locations',
  Area: 'areas', Faction: 'factions', NPC: 'npcs', WorldLore: 'worldLore', ItemDefinition: 'itemTypes',
  NPCType: 'npcTypes', Resource: 'resourceSettings', Skill: 'skills', Ability: 'abilities', StoryStart: 'storyStarts',
  GameMode: 'gameModes', Trait: 'traits', TraitCategory: 'traitCategories', PremadeCharacter: 'premadeCharacters',
  Quest: 'quests', QuestTrigger: 'questTriggers', TriggerDefinition: 'triggerDefinitions',
  NarrativeEvent: 'narrativeEvents', WorldVoice: 'worldVoices', Arc: 'arcs', Objective: 'objectives',
};
const SHARED_COMPONENTS = new Set(['Template', 'Order']);
// Projection layout (2.67 State Editor): top-level collection key -> main component of its records.
const PARTY_COLLECTIONS = new Set(['quests', 'questTriggers', 'narrativeEvents', 'arcs', 'objectives']);
const PROJECTION = { ...Object.fromEntries(Object.entries(COLLECTION_OF).filter(([, key]) => !PARTY_COLLECTIONS.has(key)).map(([type, key]) => [key, type])),
  sceneObjects: 'SceneObject' };
const PROJECTION_KEYS = new Set(Object.keys(PROJECTION));
// Party keys holding runtime records inline in the projection: party key -> [flat collection, component].
const PARTY_RUNTIME = { triggers: ['Trigger', 'Trigger'], quests: ['quests', 'Quest'], questTriggers: ['questTriggers', 'QuestTrigger'],
  narrativeEvents: ['narrativeEvents', 'NarrativeEvent'], arcs: ['arcs', 'Arc'], objectives: ['objectives', 'Objective'] };
function isProjection(save) {
  if (Object.keys(save).some(k => k.startsWith('entities.')) || !object(save.parties)) return false;
  const parties = Object.values(save.parties);
  return parties.length > 0 && parties.every(p => object(p) && !('components' in p) && object(p.triggers) &&
    Object.values(p.triggers).every(t => object(t)));
}
function fromProjection(save, shape) {
  const flat = {}, keys = Object.keys(save);
  shape.projection = { order: keys, inline: {}, premadeIds: false };
  const put = (collection, id, type, data) => {
    flat['entities.' + collection] ??= {};
    if (!(id in flat['entities.' + collection])) flat['entities.' + collection][id] = { id, components: { [type]: data } };
  };
  for (const key of keys) {
    const value = save[key];
    if (key === 'entities' && object(value)) { flat['entities.__other'] = value; continue; }
    if (key === 'premadeCharacters' && Array.isArray(value)) {
      flat['entities.premadeCharacters'] = {};
      for (const item of value) {
        const { id, ...data } = item;
        flat['entities.premadeCharacters'][id] = { id, components: { PremadeCharacter: data } };
      }
      continue;
    }
    if (!PROJECTION_KEYS.has(key) || !object(value)) { flat[key] = value; continue; }
    flat['entities.' + key] ??= {};
    for (const [id, data] of Object.entries(value)) {
      if (key !== 'parties') { put(key, id, PROJECTION[key], data); continue; }
      const party = { ...data };
      for (const [field, [collection, type]] of Object.entries(PARTY_RUNTIME)) {
        if (!object(party[field]) || !Object.values(party[field]).every(object)) continue;
        (shape.projection.inline[id] ??= []).push(field);
        for (const [rid, record] of Object.entries(party[field])) put(collection, rid, type, record);
        party[field] = Object.fromEntries(Object.keys(party[field]).map(rid => [rid, true]));
      }
      put('parties', id, 'Party', party);
    }
  }
  return flat;
}
function toProjection(save, shape) {
  const out = {}, data = (record, type) => record?.components?.[type];
  const section = key => {
    const type = PROJECTION[key], values = save['entities.' + key] || {};
    if (key === 'premadeCharacters') return Object.values(values).map(r => ({ id: r.id, ...data(r, 'PremadeCharacter') }));
    const result = {};
    for (const [id, record] of Object.entries(values)) {
      if (key !== 'parties') { result[id] = data(record, type); continue; }
      const party = { ...data(record, 'Party') };
      for (const field of shape.projection.inline[id] || []) {
        const [collection, runtimeType] = PARTY_RUNTIME[field];
        party[field] = Object.fromEntries(Object.keys(party[field] || {}).map(rid => [rid, data(save['entities.' + collection]?.[rid], runtimeType)]));
      }
      result[id] = party;
    }
    return result;
  };
  for (const key of shape.projection.order) {
    if (key === 'entities' && 'entities.__other' in save) out.entities = save['entities.__other'];
    else if (key === 'premadeCharacters' && 'entities.premadeCharacters' in save) out[key] = section(key);
    else if (PROJECTION_KEYS.has(key) && ('entities.' + key) in save) out[key] = section(key);
    else if (key in save) out[key] = save[key];
  }
  // Keys the update introduced (for example a new top-level world setting).
  for (const [key, value] of Object.entries(save)) {
    if (key.startsWith('entities.')) {
      const name = key.slice(9);
      if (PROJECTION_KEYS.has(name) && !(name in out)) out[name] = section(name);
    } else if (!(key in out)) out[key] = value;
  }
  return out;
}
// 2026-12-16: on Voyage 2.67.3 the State Editor's "Download whole game state JSON" button gives ONE entity table keyed
// by id (every record with all its components), while its All Sections JSON view (where players paste) shows the 2.67
// projection. A downloaded 39/9 file is turned into exactly the All Sections layout, so the update can be pasted per
// file and the ID-lock guard runs. Rules read from a live 2.67.3 save (the converted file equals the editor's own view):
// - collections: each record's main component, in stable order of its Order component (records without one last);
// - an NPC's Order component is kept as `additionalFields`, appended last;
// - a party's runtime maps ({id: true}) hold the runtime records' components inline;
// - a player character's traits and unlockedAbilities (id lists) and inventory ({id: true}) hold their records inline
//   ({id, ...data} in the lists, data in the inventory map), and those traits are not listed under `traits`;
// - premade characters are an array of {id, ...data};
// - the editor's `entities` key keeps only records no collection claims (none in the saves checked);
// - top-level keys keep the file's order, with `entities` followed by the collections in the editor's order.
const PROJECTION_ORDER = ['parties', 'characters', 'realms', 'regions', 'locations', 'sceneObjects', 'areas', 'factions',
  'npcs', 'worldLore', 'itemTypes', 'npcTypes', 'resourceSettings', 'skills', 'abilities', 'storyStarts', 'gameModes',
  'traits', 'traitCategories', 'premadeCharacters', 'triggerDefinitions', 'worldVoices'];
export function downloadToProjection(save) {
  const table = save.entities, claimed = new Set(), comp = (id, type) => table[id]?.components?.[type];
  const order = id => { const o = table[id]?.components?.Order?.order; return typeof o === 'number' ? o : Infinity; };
  const ids = type => Object.keys(table).filter(id => object(table[id]?.components?.[type]))
    .map((id, i) => [id, i]).sort((a, b) => (order(a[0]) - order(b[0])) || (a[1] - b[1])).map(([id]) => id);
  const inline = (list, type, withId) => list.map(id => { claimed.add(id); const data = comp(id, type); return withId ? { id, ...data } : data; });
  const sections = {};
  for (const key of PROJECTION_ORDER) {
    const type = PROJECTION[key];
    if (key === 'premadeCharacters') { sections[key] = ids(type).map(id => { claimed.add(id); return { id, ...comp(id, type) }; }); continue; }
    sections[key] = {};
  }
  // Characters and parties first: they claim the runtime records shown inline.
  for (const id of ids('PlayerCharacter')) {
    claimed.add(id);
    const data = { ...comp(id, 'PlayerCharacter') };
    if (Array.isArray(data.traits)) data.traits = inline(data.traits, 'Trait', true);
    if (Array.isArray(data.unlockedAbilities)) data.unlockedAbilities = inline(data.unlockedAbilities, 'UnlockedAbility', true);
    if (object(data.inventory)) data.inventory = Object.fromEntries(Object.keys(data.inventory).map(r => { claimed.add(r); return [r, comp(r, 'InventoryItem')]; }));
    sections.characters[id] = data;
  }
  for (const id of ids('Party')) {
    claimed.add(id);
    const data = { ...comp(id, 'Party') };
    for (const [field, [, type]] of Object.entries(PARTY_RUNTIME)) {
      if (object(data[field])) data[field] = Object.fromEntries(Object.keys(data[field]).map(r => { claimed.add(r); return [r, comp(r, type)]; }));
    }
    sections.parties[id] = data;
  }
  for (const key of PROJECTION_ORDER) {
    if (['parties', 'characters', 'premadeCharacters'].includes(key)) continue;
    const type = PROJECTION[key];
    for (const id of ids(type)) {
      if (claimed.has(id)) continue;
      claimed.add(id);
      const data = { ...comp(id, type) };
      if (key === 'npcs' && object(comp(id, 'Order'))) data.additionalFields = comp(id, 'Order');
      sections[key][id] = data;
    }
  }
  const other = Object.fromEntries(Object.entries(table).filter(([id]) => !claimed.has(id)));
  const out = {};
  for (const [key, value] of Object.entries(save)) {
    if (key !== 'entities') { out[key] = value; continue; }
    out.entities = other;
    Object.assign(out, sections);
  }
  return out;
}
// An id table holds records ({components: {...}}); the older nested layout holds collections of records.
function isIdTable(entities) {
  const values = Object.values(entities);
  return values.length > 0 && values.some(v => object(v?.components)) && !values.some(v => object(v) && !('components' in v) &&
    Object.values(v).some(r => object(r?.components)));
}
function collectionOf(record) {
  const names = Object.keys(object(record?.components) ? record.components : {});
  const known = names.find(n => COLLECTION_OF[n]);
  if (known) return COLLECTION_OF[known];
  return names.find(n => !SHARED_COMPONENTS.has(n)) || '__ungrouped';
}
export function restoreShape(save, shape) {
  if (!shape) return save;
  let out = save;
  if (shape.projection) {
    out = toProjection(save, shape);
    for (const k of shape.stringKeys || []) if (k in out && typeof out[k] !== 'string') out[k] = JSON.stringify(out[k]);
    for (const key of [...shape.wrap].reverse()) out = { [key]: out };
    return out;
  }
  if (shape.byId) {
    const all = new Map(), table = {};
    for (const [k, v] of Object.entries(save)) if (k.startsWith('entities.') && object(v)) {
      for (const [id, record] of Object.entries(v)) all.set(id, record);
    }
    const put = id => {
      const record = all.get(id); all.delete(id);
      if (shape.byId.noIds && object(record) && 'id' in record) { const { id: _drop, ...rest } = record; table[id] = rest; }
      else table[id] = record;
    };
    for (const id of shape.byId.order) if (all.has(id)) put(id);
    for (const id of [...all.keys()]) put(id);
    out = {};
    for (const [k, v] of Object.entries(save)) {
      if (k.startsWith('entities.')) { if (!('entities' in out)) out.entities = table; }
      else out[k] = v;
    }
    if (!('entities' in out)) out.entities = table;
    if (shape.stringKeys?.includes('entities')) out.entities = JSON.stringify(out.entities);
    for (const key of [...shape.wrap].reverse()) out = { [key]: out };
    return out;
  }
  if (shape.partyKey !== 'entities.parties') {
    out = {}; for (const [k, v] of Object.entries(save)) out[k === 'entities.parties' ? shape.partyKey : k] = v;
  }
  if (shape.nested) {
    const nested = {}, entities = {};
    for (const [k, v] of Object.entries(out)) {
      if (k.startsWith('entities.')) { if (!('entities' in nested)) nested.entities = entities; entities[k.slice(9)] = v; }
      else nested[k] = v;
    }
    out = nested;
  }
  if (shape.stringKeys?.length) {
    out = { ...out };
    for (const k of shape.stringKeys) if (k in out && typeof out[k] !== 'string') out[k] = JSON.stringify(out[k]);
  }
  for (const key of [...shape.wrap].reverse()) out = { [key]: out };
  return out;
}
export function parseSave(text) {
  const raw = JSON.parse(text.replace(/^\uFEFF/, ''));
  if (!object(raw)) throw new Error('Paste the whole game state JSON object from the State Editor.');
  const { save, shape } = normalizeSave(raw);
  if (!object(save)) throw new Error('Paste the whole game state JSON object from the State Editor.');
  saveShape.set(save, shape);
  return save;
}
export const serialize = save => JSON.stringify(save, null, 2);
