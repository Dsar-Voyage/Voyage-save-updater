// Voyage 2.67 save format (heroesVersion 39, compatibilityRevision 9; production since 2026-12-15).
//
// v39 splits places, factions, world lore, narrative events, skills, world voices, resources and trait categories
// into a role component plus shared ones (Name, Description, Discovery, Secrets, SceneImages, DetailGeneration and the
// place components Place, Transform, CircleCollider2D, PlacePaths, FactionPresence, NPCLevelRange, VisualTags).
// down() turns those records back into their v38 component shape so the v38/7 merge runs unchanged; up() turns the
// merged records back into v39. A record whose v38 shape did not change is returned exactly as the save had it.
// Ported from the tested world converters (MHA v39io.py down/up, Frieren to_v39.py convert_entities(full=True)).
//
// The State Editor's All Sections JSON of a 39/9 save (checked on a real production save, 2026-12-15) shows ONLY the
// role component of each record: no Name, Description, Discovery, Secrets, SceneImages or place components, and no
// Template/Order. Such a "projection" save cannot carry the text, images or discovery state of those records, so the
// merge strips those release fields and reports them as needing a new game (see merge.js).
import { clone, equal, object } from './json.js';
import { collection } from './adapters.js';

const META = ['Order', 'Template'];
// Section -> role component of every split type.
export const SPLIT_SECTIONS = {
  realms: 'Realm', regions: 'Region', locations: 'Location', areas: 'Area', factions: 'Faction', worldLore: 'WorldLore',
  narrativeEvents: 'NarrativeEvent', skills: 'Skill', traitCategories: 'TraitCategory', resourceSettings: 'Resource',
  worldVoices: 'WorldVoice',
};
export const SPLIT_TYPES = new Set(Object.values(SPLIT_SECTIONS));
const PLACES = new Set(['Realm', 'Region', 'Location', 'Area']);
const NAME_FIELD = { NarrativeEvent: 'title', WorldVoice: 'label' };
const DESC_FIELD = { Realm: 'basicInfo', Region: 'basicInfo', Location: 'basicInfo', Faction: 'basicInfo',
  Area: 'description', Skill: 'description', TraitCategory: 'description', WorldLore: 'text' };
const DISCOVERY_TYPES = new Set(['Realm', 'Region', 'Location', 'Faction']);
const DETAIL = ['complexityType', 'detailType'];
// [component, v38 field, component key] for the place data components.
const EXTRA = [['CircleCollider2D', 'radius', 'radius'], ['FactionPresence', 'factions', 'factionIds'],
  ['NPCLevelRange', 'npcLevelRange', null], ['PlacePaths', 'paths', 'placeIds'], ['VisualTags', 'visualTags', 'tags']];
// v38 fields with no v39 home; never written back.
const DROP = { Location: ['areas'], Skill: ['startingItems'] };
// "hidden" is valid only on Location (Discovery.hidden); Region, Realm and Faction reject it.
const DROP_HIDDEN = new Set(['Realm', 'Region', 'Faction']);
const HANDLED = new Set(['Name', 'Description', 'Discovery', 'Secrets', 'SceneImages', 'DetailGeneration', 'Transform',
  ...EXTRA.map(([c]) => c)]);

const nameField = type => NAME_FIELD[type] || 'name';
// Every v38 field of a split type that lives outside its v39 role component (or has no v39 home at all). A save whose
// records carry only the role component cannot hold these.
export function outsideRole(type) {
  const fields = new Set([nameField(type), 'images', 'hidden', ...(DROP[type] || [])]);
  if (DESC_FIELD[type]) fields.add(DESC_FIELD[type]);
  fields.add('hiddenInfo');
  if (DISCOVERY_TYPES.has(type)) fields.add('initialKnown');
  if (type === 'Location') { DETAIL.forEach(f => fields.add(f)); fields.add('x'); fields.add('y'); }
  if (PLACES.has(type) || type === 'Faction') for (const [, field] of EXTRA) fields.add(field);
  return fields;
}

// True when the save shows split records without any of their v39 data components: the State Editor's projection.
export function isProjection(save) {
  let records = 0;
  for (const section of Object.keys(SPLIT_SECTIONS)) for (const record of Object.values(collection(save, section))) {
    const c = record?.components || {};
    records++;
    if (c.Name || c.Description || c.Discovery || c.SceneImages || c.Place || c.Transform) return false;
  }
  return records > 0;
}

function ownedAreas(save) {
  const owned = new Map();
  for (const [id, record] of Object.entries(collection(save, 'areas'))) {
    const parent = record.components?.Area?.parentLocation;
    if (parent !== undefined) { if (!owned.has(parent)) owned.set(parent, []); owned.get(parent).push(id); }
  }
  return owned;
}

// One v39 record -> its v38 shape. hint: a display name for a record whose save copy has no Name component.
export function downRecord(record, type, owned = new Map(), hint) {
  const c = record.components || {}, old = clone(object(c[type]) ? c[type] : {});
  const nf = nameField(type);
  if (c.Name && 'name' in c.Name) old[nf] = clone(c.Name.name);
  else if (hint !== undefined && nf === 'name' && old.name === undefined) old.name = hint;
  if (c.Description && DESC_FIELD[type] && 'text' in c.Description) old[DESC_FIELD[type]] = clone(c.Description.text);
  if (c.Secrets && 'text' in c.Secrets) old.hiddenInfo = clone(c.Secrets.text);
  if (c.Discovery) for (const key of ['initialKnown', 'hidden']) if (key in c.Discovery) old[key] = clone(c.Discovery[key]);
  if (c.SceneImages) old.images = clone(c.SceneImages);
  if (c.DetailGeneration) for (const key of DETAIL) if (key in c.DetailGeneration) old[key] = clone(c.DetailGeneration[key]);
  if (type === 'Location' && object(c.Transform?.position) && 'x' in c.Transform.position) {
    old.x = c.Transform.position.x; old.y = c.Transform.position.y;
  }
  for (const [component, field, key] of EXTRA) if (object(c[component])) {
    const value = key ? c[component][key] : c[component];
    if (value !== undefined) old[field] = clone(value);
  }
  if (type === 'Region') {
    const grid = old.gridPosition; delete old.gridPosition;
    if (object(grid) && 'x' in grid) { old.x = grid.x; old.y = grid.y; }
    if ('parentRealm' in old) { old.realm = old.parentRealm; delete old.parentRealm; }
  }
  if (type === 'Location') {
    if ('parentRegion' in old) { old.region = old.parentRegion; delete old.parentRegion; }
    old.areas = Object.fromEntries((owned.get(record.id) || []).map(id => [id, true]));
  }
  if (type === 'Area') delete old.parentLocation;
  const out = { id: record.id, components: { [type]: old } };
  for (const m of META) if (m in c) out.components[m] = clone(c[m]);
  return out;
}

// One merged v38 record -> v39, on top of the save's own copy (orig) when there is one.
export function upRecord(record, orig, type, parentOf = new Map()) {
  const old = clone(record.components[type] || {}), base = orig ? clone(orig.components) : {};
  const nf = nameField(type), out = {}, role = {};
  const outside = outsideRole(type);
  for (const [key, value] of Object.entries(old)) if (!outside.has(key)) role[key] = value;
  if (type === 'Region') {
    delete role.realm; delete role.x; delete role.y;
    if ('x' in old || 'y' in old) role.gridPosition = { ...(object(base.Region?.gridPosition) ? base.Region.gridPosition : {}), x: old.x, y: old.y };
    if ('realm' in old) role.parentRealm = old.realm;
  }
  if (type === 'Location') {
    delete role.region;
    if ('region' in old) role.parentRegion = old.region;
    if (role.entryAreaId === undefined) {
      const entry = base.Location?.entryAreaId ?? Object.keys(old.areas || {})[0];
      if (entry !== undefined) role.entryAreaId = entry;
    }
  }
  if (type === 'Area') {
    const parent = parentOf.get(record.id) ?? base.Area?.parentLocation;
    if (parent !== undefined) role.parentLocation = parent;
  }
  // Keep the save's own key order inside the role component.
  const baseRole = object(base[type]) ? base[type] : {};
  out[type] = Object.fromEntries([...Object.keys(baseRole).filter(k => k in role), ...Object.keys(role).filter(k => !(k in baseRole))].map(k => [k, role[k]]));
  for (const m of META) if (m in record.components) out[m] = clone(record.components[m]);
  if (nf in old) out.Name = { ...(base.Name || {}), name: old[nf] };
  if (DESC_FIELD[type]) out.Description = { ...(base.Description || {}), text: old[DESC_FIELD[type]] ?? '' };
  const discovery = { ...(base.Discovery || {}) };
  delete discovery.initialKnown; delete discovery.hidden;
  if ('initialKnown' in old && DISCOVERY_TYPES.has(type)) discovery.initialKnown = old.initialKnown;
  if ('hidden' in old && type === 'Location') discovery.hidden = old.hidden;
  if (Object.keys(discovery).length || base.Discovery) out.Discovery = discovery;
  if (DETAIL.some(f => f in old)) out.DetailGeneration = { ...(base.DetailGeneration || {}), ...Object.fromEntries(DETAIL.filter(f => f in old).map(f => [f, old[f]])) };
  else if (base.DetailGeneration) out.DetailGeneration = base.DetailGeneration;
  if ('hiddenInfo' in old) out.Secrets = { ...(base.Secrets || {}), text: old.hiddenInfo };
  if ('images' in old) out.SceneImages = clone(old.images);
  if (base.Place || (!orig && PLACES.has(type))) out.Place = base.Place || {};
  if (type === 'Location' && 'x' in old) {
    const transform = clone(base.Transform || {});
    transform.position = { ...(object(transform.position) ? transform.position : {}), x: old.x, y: old.y };
    out.Transform = transform;
  } else if (base.Transform) out.Transform = base.Transform;
  const present = value => value !== undefined && value !== null && !(Array.isArray(value) && !value.length);
  for (const [component, field, key] of EXTRA) {
    if (field in old && (base[component] || present(old[field]))) {
      out[component] = key ? { ...(base[component] || {}), [key]: clone(old[field]) } : clone(old[field]);
    } else if (base[component]) out[component] = base[component];
  }
  // Components this converter does not know about stay as the save had them.
  for (const [component, value] of Object.entries(base)) if (!(component in out) && component !== type && !META.includes(component) && !HANDLED.has(component)) out[component] = value;
  // A lore record without its (possibly empty) WorldLore role is silently dropped by the server.
  if (type === 'WorldLore') out.WorldLore ??= {};
  if (!orig) return { id: record.id, components: out };
  const order = [...Object.keys(orig.components).filter(k => k in out), ...Object.keys(out).filter(k => !(k in orig.components))];
  return { ...orig, components: Object.fromEntries(order.map(k => [k, out[k]])) };
}

// Name hints: release display names by entity id, for split records whose save copy has no Name component.
export function nameHints(...manifestIndexes) {
  const hints = new Map();
  for (const index of manifestIndexes) for (const descriptor of index.values()) {
    if (!SPLIT_SECTIONS[descriptor.section] || !descriptor.name) continue;
    if (!hints.has(descriptor.section)) hints.set(descriptor.section, new Map());
    if (!hints.get(descriptor.section).has(descriptor.key)) hints.get(descriptor.section).set(descriptor.key, descriptor.name);
  }
  return hints;
}

// 2.67 gives every trigger a script field ("" when it has none); v38 releases omit it. The merge compares triggers
// without the empty script, and up() puts it back.
const SCRIPTED = { Trigger: 'Trigger', triggerDefinitions: 'TriggerDefinition' };
const withoutEmptyScript = (record, type) => {
  const data = record?.components?.[type];
  if (!object(data) || data.script !== '') return record;
  const { script: _empty, ...rest } = data;
  return { ...record, components: { ...record.components, [type]: rest } };
};

// Whole save: v39 entity collections -> v38 shape, for the v38/7 merge.
export function downSave(save, hints = new Map()) {
  const out = { ...save, heroesVersion: 38, compatibilityRevision: 7 }, owned = ownedAreas(save);
  for (const [section, type] of Object.entries(SCRIPTED)) if (object(save[`entities.${section}`])) {
    out[`entities.${section}`] = Object.fromEntries(Object.entries(save[`entities.${section}`]).map(([id, r]) => [id, withoutEmptyScript(r, type)]));
  }
  for (const [section, type] of Object.entries(SPLIT_SECTIONS)) {
    const records = save[`entities.${section}`];
    if (!object(records)) continue;
    out[`entities.${section}`] = Object.fromEntries(Object.entries(records).map(([id, record]) =>
      [id, downRecord(record, type, owned, hints.get(section)?.get(id))]));
  }
  return out;
}

// Whole save: merged v38 shape -> v39. orig: the v39 save it came from (same hints as downSave).
export function upSave(merged, orig, hints = new Map()) {
  const out = { ...merged, heroesVersion: orig.heroesVersion, compatibilityRevision: orig.compatibilityRevision };
  const owned = ownedAreas(orig), parentOf = new Map();
  for (const [id, record] of Object.entries(collection(merged, 'locations'))) {
    for (const area of Object.keys(record.components?.Location?.areas || {})) parentOf.set(area, id);
  }
  for (const [section, type] of Object.entries(SCRIPTED)) {
    const records = merged[`entities.${section}`], before = collection(orig, section);
    if (!object(records)) continue;
    const all = Object.values(before), scripted = all.filter(r => object(r.components?.[type]) && 'script' in r.components[type]).length;
    const fill = all.length > 0 && scripted / all.length >= 0.9;
    out[`entities.${section}`] = Object.fromEntries(Object.entries(records).map(([id, record]) => {
      const previous = before[id];
      if (previous && equal(withoutEmptyScript(previous, type), record)) return [id, previous];
      const data = record.components?.[type];
      if (!object(data) || 'script' in data || !(previous ? object(previous.components?.[type]) && 'script' in previous.components[type] : fill)) return [id, record];
      // Put the empty script back where the save had it (after the other fields for a new record).
      const order = previous ? Object.keys(previous.components[type]) : [];
      const keys = [...order.filter(k => k === 'script' || k in data), ...Object.keys(data).filter(k => !order.includes(k))];
      if (!keys.includes('script')) keys.push('script');
      const next = Object.fromEntries(keys.map(k => [k, k === 'script' ? '' : data[k]]));
      return [id, { ...record, components: { ...record.components, [type]: next } }];
    }));
  }
  for (const [section, type] of Object.entries(SPLIT_SECTIONS)) {
    const records = merged[`entities.${section}`];
    if (!object(records)) continue;
    const before = collection(orig, section);
    out[`entities.${section}`] = Object.fromEntries(Object.entries(records).map(([id, record]) => {
      const previous = before[id];
      if (previous && equal(downRecord(previous, type, owned, hints.get(section)?.get(id)), record)) return [id, previous];
      return [id, upRecord(record, previous, type, parentOf)];
    }));
  }
  return out;
}
