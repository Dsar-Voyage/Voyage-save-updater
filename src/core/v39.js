// Voyage 2.67 save format (heroesVersion 39, compatibilityRevision 9; production since 2026-12-15), and revision 14
// (production since 2026-12-17; see REV14_SECTIONS below).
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
// The same, without Location.areas (whose v39 form is Area.parentLocation): a v39 release leaves these as they were.
export const RETIRED = { Skill: ['startingItems'] };
// Role fields v39 introduced; a v38 record has no such field.
export const V39_ONLY = { Location: ['entryAreaId'] };
// "hidden" is valid only on Location (Discovery.hidden); Region, Realm and Faction reject it.
const DROP_HIDDEN = new Set(['Realm', 'Region', 'Faction']);
const HANDLED = new Set(['Name', 'Description', 'Discovery', 'Secrets', 'SceneImages', 'DetailGeneration', 'Transform',
  ...EXTRA.map(([c]) => c)]);

const nameField = type => NAME_FIELD[type] || 'name';

// ---- Voyage compatibilityRevision 14 (production since 2026-12-17) ------------------------------------------------
// Revision 14 moves four more types onto shared components; every other record is exactly as in 39/9. Rules from the
// Marvel-DC converter rebuild/v39/to_v3914.py (it matched production's own migration on 9,386 entities) and a real
// 39/14 State Editor save (MHA TEST, 2026-12-18):
//   Quest      : name -> Name.name
//   StoryStart : name -> Name.name, description -> Description.text, startingItems -> StartingItems.items (non-empty)
//   NPCType    : name -> Name.name, description -> Description.text,
//                resistances/vulnerabilities/immunities -> DamageAffinities (non-empty lists; component only when any)
//   GameMode   : name -> Name.name, description -> Description.text
// These conversions run only for saves at revision 14 or later (and for release records that carry those components),
// so a 39/9 save or release converts exactly as before.
export const REV14_SECTIONS = { quests: 'Quest', storyStarts: 'StoryStart', npcTypes: 'NPCType', gameModes: 'GameMode' };
// Revision 16 (alpha since 2026-12-17; alpha saves report 39/20) moves Ability and Trait the same way, per the official
// alpha starter world (wiki sources/alpha/examples/starter.json, V39 rev 20) against the production one (rev 14):
//   Ability : name -> Name.name, description -> Description.text
//   Trait   : name -> Name.name, description -> Description.text, startingItems -> StartingItems.items (non-empty),
//             resistances/vulnerabilities/immunities -> DamageAffinities (non-empty lists; component only when any)
export const REV16_SECTIONS = { abilities: 'Ability', traits: 'Trait' };
// Revision 24 (alpha, 2026-12-19): TriggerDefinition and QuestTrigger names move to Name ("QuestTrigger requires Name.",
// "TriggerDefinition: required Name" in the alpha agent guide); nothing else of theirs moves.
export const REV24_SECTIONS = { triggerDefinitions: 'TriggerDefinition', questTriggers: 'QuestTrigger' };
export const REV14_TYPES = new Set([...Object.values(REV14_SECTIONS), ...Object.values(REV16_SECTIONS), ...Object.values(REV24_SECTIONS)]);
const layerOf = section => REV14_SECTIONS[section] || REV16_SECTIONS[section] || REV24_SECTIONS[section];
// The sections whose records carry the moved components in this save (revision 14 or 16+).
export const layeredSections = save => ({ ...(isRev14(save) ? REV14_SECTIONS : {}),
  ...(save?.heroesVersion === 39 && save?.compatibilityRevision >= 16 ? REV16_SECTIONS : {}),
  ...(save?.heroesVersion === 39 && save?.compatibilityRevision >= 24 ? REV24_SECTIONS : {}) });
const STARTING = new Set(['StoryStart', 'Trait']), AFFINITY = new Set(['NPCType', 'Trait']);
const AFFINITIES = ['resistances', 'vulnerabilities', 'immunities'];
const REV14_COMPONENTS = ['Name', 'Description', 'StartingItems', 'DamageAffinities'];
export const isRev14 = save => save?.heroesVersion === 39 && save?.compatibilityRevision >= 14;
const NAME_ONLY = new Set(['Quest', 'TriggerDefinition', 'QuestTrigger']);
const hasDescription = type => !NAME_ONLY.has(type);

// One revision-14 record -> its 39/9 (= v38) shape: the moved fields back on the role component.
export function downRecord14(record, type) {
  const c = record.components || {}, own = object(c[type]) ? c[type] : {};
  // name and description lead, as in the 39/9 and v38 records (a 39/9 save keeps its field order when merged).
  const role = {};
  if (object(c.Name) && 'name' in c.Name) role.name = clone(c.Name.name);
  if (hasDescription(type) && object(c.Description) && 'text' in c.Description) role.description = clone(c.Description.text);
  Object.assign(role, clone(own));
  if (STARTING.has(type) && object(c.StartingItems) && 'items' in c.StartingItems) role.startingItems = clone(c.StartingItems.items);
  if (AFFINITY.has(type) && object(c.DamageAffinities)) for (const key of AFFINITIES) if (key in c.DamageAffinities) role[key] = clone(c.DamageAffinities[key]);
  const components = {};
  for (const [key, value] of Object.entries(c)) {
    if (key === type) components[type] = role;
    else if (!REV14_COMPONENTS.includes(key)) components[key] = clone(value);
  }
  if (!(type in components)) components[type] = role;
  return { ...record, components };
}

// One merged 39/9-shape record -> revision 14, on top of the save's own copy (orig) when there is one.
export function upRecord14(record, orig, type) {
  const data = clone(record.components?.[type] || {}), base = orig ? orig.components : {};
  const moved = new Set(['name', ...(hasDescription(type) ? ['description'] : []), ...(STARTING.has(type) ? ['startingItems'] : []),
    ...(AFFINITY.has(type) ? AFFINITIES : [])]);
  const role = {};
  for (const [key, value] of Object.entries(data)) if (!moved.has(key)) role[key] = value;
  const baseRole = object(base[type]) ? base[type] : {};
  const out = {};
  for (const [key, value] of Object.entries(record.components || {})) if (key !== type && !REV14_COMPONENTS.includes(key)) out[key] = clone(value);
  out[type] = Object.fromEntries([...Object.keys(baseRole).filter(k => k in role), ...Object.keys(role).filter(k => !(k in baseRole))].map(k => [k, role[k]]));
  if ('name' in data) out.Name = { ...(object(base.Name) ? base.Name : {}), name: data.name };
  if (hasDescription(type) && 'description' in data) out.Description = { ...(object(base.Description) ? base.Description : {}), text: data.description };
  if (STARTING.has(type) && Array.isArray(data.startingItems) && data.startingItems.length) {
    out.StartingItems = { ...(object(base.StartingItems) ? base.StartingItems : {}), items: data.startingItems };
  }
  if (AFFINITY.has(type)) {
    const affinities = {};
    for (const key of AFFINITIES) if (Array.isArray(data[key]) ? data[key].length : data[key]) affinities[key] = data[key];
    if (Object.keys(affinities).length) out.DamageAffinities = affinities;
  }
  // Components the merge never saw stay as the save had them.
  for (const [key, value] of Object.entries(base)) if (!(key in out) && key !== type && !REV14_COMPONENTS.includes(key)) out[key] = value;
  if (!orig) {
    const first = [type, ...META.filter(m => m in out), ...REV14_COMPONENTS.filter(k => k in out)];
    return { id: record.id, components: Object.fromEntries([...first, ...Object.keys(out).filter(k => !first.includes(k))].map(k => [k, out[k]])) };
  }
  const order = [...Object.keys(orig.components).filter(k => k in out), ...Object.keys(out).filter(k => !(k in orig.components))];
  return { ...orig, components: Object.fromEntries(order.map(k => [k, out[k]])) };
}
// A release record in the revision-14 layout (it carries one of the moved components).
export function isRev14Record(record, type) {
  const c = record?.components;
  return REV14_TYPES.has(type) && object(c) && REV14_COMPONENTS.some(k => object(c[k]));
}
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
  for (const [section, type] of Object.entries(layeredSections(save))) {
    const records = save[`entities.${section}`];
    if (!object(records)) continue;
    out[`entities.${section}`] = Object.fromEntries(Object.entries(records).map(([id, record]) => [id, downRecord14(record, type)]));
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
  for (const [section, type] of Object.entries(layeredSections(orig))) {
    const records = merged[`entities.${section}`];
    if (!object(records)) continue;
    const before = collection(orig, section);
    out[`entities.${section}`] = Object.fromEntries(Object.entries(records).map(([id, record]) => {
      const previous = before[id];
      if (previous && equal(downRecord14(previous, type), record)) return [id, previous];
      return [id, upRecord14(record, previous, type)];
    }));
  }
  return out;
}

// ---- Releases published in the 39/9 layout -------------------------------------------------------------------
// A world GET at heroesVersion 39 (Voyage 2.67) is split by the public update repos one record per entry file, each
// record with its v39 components (role + Name, Description, Discovery, ...). The merge compares releases in the v38
// entity shape, so every v39 record of a release is turned back into its v38 shape here, the same way a save is
// (downRecord). v38 releases (entity or flat 2.52 records) pass through unchanged, so v38 -> v39 and v39 -> v39 compare
// field for field. A flat-record release stamped heroesVersion 39 also passes through (its records have no components).

// sections/heroesVersion.json hashes of the split tools (sha256 of the JSON number, as written by every build_release.py).
const VERSION_SHA = {
  'aea92132c4cbeb263e6ac2bf6c183b5d81737f179f21efdc5863739672f0f470': 38,
  '0b918943df0962bc7a1824c0555a389347b4febdc7cf9d1254406d80ce44e3f9': 39,
};
// heroesVersion of a release manifest (hashes.json), or undefined when the manifest does not say.
export function releaseVersion(manifest) {
  if (Number.isInteger(manifest?.heroesVersion)) return manifest.heroesVersion;
  return VERSION_SHA[manifest?.sections?.heroesVersion];
}

// Role-component fields only a v39 record carries; with any v39 shared component they mark a v39 record.
const V39_ROLE_FIELDS = ['parentRegion', 'parentRealm', 'parentLocation', 'gridPosition'];
export function isV39Record(record, type) {
  const c = record?.components;
  if (!object(c)) return false;
  if (Object.keys(c).some(k => k === 'Place' || HANDLED.has(k))) return true;
  return object(c[type]) && V39_ROLE_FIELDS.some(field => field in c[type]);
}

// Trigger definitions: a v39 world GET has script "" on every definition without one; the v38 releases omit it.
function withoutEmptyReleaseScript(record) {
  if (object(record?.components)) return withoutEmptyScript(record, 'TriggerDefinition');
  if (object(record) && record.script === '') { const { script: _empty, ...rest } = record; return rest; }
  return record;
}

// ---- Quest destination (compatibilityRevision 24) ---------------------------------------------------------------
// Production's own migration (Marvel-DC converter rebuild/v39/to_v3924.py, checked against the server's 39/24 read of
// 367 quests; MHA and Frieren show the same): questLocation -> destination {kind: existing, location}, a quest without
// a location -> {kind: tracking}; spatialRelationship is dropped, detailType basic -> detailed, tags [] is added.
export function upQuest24(data) {
  if (!object(data) || 'destination' in data) return data;
  const { questLocation, spatialRelationship: _dropped, ...rest } = data;
  return { ...rest, detailType: 'detailed', tags: rest.tags ?? [],
    destination: questLocation ? { kind: 'existing', location: questLocation } : { kind: 'tracking' } };
}
const upQuestRecord = r => object(r?.components?.Quest) ? { ...r, components: { ...r.components, Quest: upQuest24(r.components.Quest) } } :
  object(r) && !object(r.components) ? upQuest24(r) : r;
// Both releases' quests in the revision-24 shape, so a quest that only changed layout is no change and a quest added
// to a revision-24 save has the destination it requires. Untouched when neither the save nor a release is at 24.
export function questRelease24({ files, base, target }, save) {
  const at24 = v => v?.heroesVersion === 39 && v?.compatibilityRevision >= 24;
  const isQuests = path => { const m = RELEASE_FILE.exec(path); return m && sectionOf(m[2] ?? m[3]) === 'quests'; };
  const carries = Object.entries(files).some(([path, value]) => isQuests(path) && object(value) &&
    Object.values(value).some(r => 'destination' in (r?.components?.Quest ?? r ?? {})));
  if (!at24(save) && !carries) return { files, base, target };
  return { base, target, files: Object.fromEntries(Object.entries(files).map(([path, value]) => [path, isQuests(path) && object(value) ?
    Object.fromEntries(Object.entries(value).map(([key, r]) => [key, upQuestRecord(r)])) : value])) };
}
// A merged save older than revision 24 keeps the old field: what a revision-24 release brought goes back to questLocation.
export function questSaveBefore24(merged, save) {
  const quests = merged && merged['entities.quests'];
  if (!object(quests) || (save.heroesVersion === 39 && save.compatibilityRevision >= 24)) return merged;
  let changed = false;
  const next = Object.fromEntries(Object.entries(quests).map(([id, r]) => {
    const data = r?.components?.Quest;
    if (!object(data?.destination) || data.destination.kind === 'newLocation') return [id, r];
    changed = true;
    const { destination, tags, ...rest } = data;
    return [id, { ...r, components: { ...r.components, Quest: { ...rest, questLocation: destination.location ?? '',
      ...(Array.isArray(tags) && tags.length ? { tags } : {}) } } }];
  }));
  return changed ? { ...merged, 'entities.quests': next } : merged;
}

// ---- Quest progress handed to Voyage's own trigger (first save in revision 24) ------------------------------------
// Marvel-DC 12.18 -> 12.22: Voyage added its own "Quest progress" trigger to 236 quests and the release switched its
// old one off (no effects). A save has one working trigger per quest; taking only one half of that swap would leave a
// quest that never completes, or one that advances twice. The pair is therefore one unchanged trigger: the old entry
// keeps its content (with the new trigger's story condition, should that differ) and the new entry is not added.
export function questTriggerHandoff(files) {
  const paths = side => Object.keys(files).filter(path => { const m = RELEASE_FILE.exec(path); return m?.[1] === side && sectionOf(m[2] ?? m[3]) === 'questTriggers'; });
  const all = side => Object.assign({}, ...paths(side).map(path => files[path]));
  const before = all('base'), after = all('target'), dropped = new Set(), kept = new Map();
  const role = r => r?.components?.QuestTrigger ?? r;
  const advances = r => { const e = role(r)?.effects; return Array.isArray(e) && e.length === 1 && e[0].type === 'quest-progress' ? e[0].questId : undefined; };
  const added = new Map();
  for (const [key, r] of Object.entries(after)) if (!(key in before) && advances(r) !== undefined) added.set(advances(r), key);
  for (const [key, r] of Object.entries(before)) {
    const quest = advances(r), next = added.get(quest), off = role(after[key])?.effects;
    if (quest === undefined || next === undefined || !Array.isArray(off) || off.length) continue;
    const stories = (role(after[next]).conditions || []).filter(c => c.type === 'story');
    const copy = structuredClone(r), own = role(copy), rest = (own.conditions || []).filter(c => c.type !== 'story');
    if (JSON.stringify((own.conditions || []).filter(c => c.type === 'story')) !== JSON.stringify(stories)) own.conditions = [...rest, ...structuredClone(stories)];
    kept.set(key, copy); dropped.add(next);
  }
  if (!kept.size) return { files, dropped };
  const swap = value => Object.fromEntries(Object.entries(value).filter(([key]) => !dropped.has(key)).map(([key, r]) => [key, kept.get(key) ?? r]));
  return { dropped, files: { ...files, ...Object.fromEntries(paths('target').map(path => [path, swap(files[path])])) } };
}

// ---- Arc titles (compatibilityRevision 24) ----------------------------------------------------------------------
// Nexara 12.16 (39/9) -> 12.22 (39/24): Arc.title moved to a Name component. Both releases take the form the save's
// own arcs have, so the move is no change and the save keeps its layout (without arcs: Name from revision 24 on).
export function arcReleases({ files, base, target }, save) {
  const isArcs = path => { const m = RELEASE_FILE.exec(path); return m && sectionOf(m[2] ?? m[3]) === 'arcs'; };
  if (!Object.keys(files).some(isArcs)) return { files, base, target };
  const own = [save?.['entities.arcs'], save?.arcs, ...Object.values(save?.parties || {}).map(p => p?.arcs)]
    .flatMap(section => object(section) ? Object.values(section) : []).filter(r => object(r?.components?.Arc));
  const named = own.length ? !own.some(r => 'title' in r.components.Arc) && own.some(r => object(r.components.Name)) :
    save?.heroesVersion === 39 && save?.compatibilityRevision >= 24;
  const shape = r => {
    const arc = r?.components?.Arc, name = r?.components?.Name;
    if (!object(arc)) return r;
    if (named && 'title' in arc && !name) {
      const { title, ...rest } = arc;
      return { ...r, components: { ...r.components, Arc: rest, Name: { name: title } } };
    }
    if (!named && !('title' in arc) && object(name) && 'name' in name) {
      const { Name: _moved, ...others } = r.components;
      return { ...r, components: { ...others, Arc: { ...arc, title: name.name } } };
    }
    return r;
  };
  return { base, target, files: Object.fromEntries(Object.entries(files).map(([path, value]) => [path, isArcs(path) && object(value) ?
    Object.fromEntries(Object.entries(value).map(([key, r]) => [key, shape(r)])) : value])) };
}

const RELEASE_FILE = /^(base|target):(?:entries\/([^/]+)\/[^/]+|sections\/([^/]+)\.json)$/;
const sectionOf = name => name.replace(/^parties\./, '').replace(/^resources$/, 'resourceSettings');

// files: the fetched release files (`<side>:entries/<section>/<file>` -> {key: record}, `<side>:sections/<s>.json`).
// Returns { files, base, target } with every v39 record in its v38 shape. base/target are copies of the manifests whose
// entry names are taken from the converted records where the split labelled a v39 record by its id, and which carry
// areaOwners (area key -> location key, from v39 Area.parentLocation) for areas whose location entry did not change.
export function downRelease({ files, base, target }) {
  const out = { ...files }, owners = { base: new Map(), target: new Map() };
  for (const side of ['base', 'target']) {
    const v39 = releaseVersion(side === 'base' ? base : target) >= 39;
    // Area ownership of this release: every v39 area record available for this side (the whole areas section is
    // requested for a v39 side whenever its locations or areas change; see planUpdate).
    const areas = [];
    for (const [path, value] of Object.entries(files)) {
      const m = RELEASE_FILE.exec(path);
      if (m?.[1] === side && sectionOf(m[2] ?? m[3]) === 'areas' && object(value)) areas.push(...Object.entries(value));
    }
    const owned = new Map();
    for (const [key, record] of areas) {
      const parent = record?.components?.Area?.parentLocation;
      if (parent === undefined || owners[side].has(key)) continue;
      owners[side].set(key, parent);
      if (!owned.has(parent)) owned.set(parent, []);
      owned.get(parent).push(key);
    }
    for (const [path, value] of Object.entries(files)) {
      const m = RELEASE_FILE.exec(path);
      if (m?.[1] !== side || !object(value)) continue;
      const section = sectionOf(m[2] ?? m[3]), type = SPLIT_SECTIONS[section], type14 = layerOf(section);
      if (!type && !type14 && section !== 'triggerDefinitions') continue;
      let changed = false;
      const next = Object.fromEntries(Object.entries(value).map(([key, record]) => {
        let result = record;
        if (type && isV39Record(record, type)) result = downRecord({ ...record, id: record.id ?? key }, type, owned);
        else if (type14 && isRev14Record(record, type14)) {
          result = downRecord14(record, type14);
          // A revision-24 definition carries Name, so it lands here; its empty script goes too, as below.
          if (v39 && section === 'triggerDefinitions') result = withoutEmptyReleaseScript(result);
        }
        else if (v39 && section === 'triggerDefinitions') result = withoutEmptyReleaseScript(record);
        if (result !== record) changed = true;
        return [key, result];
      }));
      if (changed) out[path] = next;
    }
  }
  const named = (manifest, side) => {
    if (!manifest) return manifest;
    const entries = {};
    for (const [sourceSection, list] of Object.entries(manifest.entries || {})) {
      const type = SPLIT_SECTIONS[sectionOf(sourceSection)] || layerOf(sectionOf(sourceSection));
      entries[sourceSection] = list;
      if (!type || nameField(type) !== 'name') continue;
      const layered = REV14_TYPES.has(type) ? isRev14Record : isV39Record;
      let copy;
      for (const [key, descriptor] of Object.entries(list)) {
        const raw = files[`${side}:entries/${sourceSection}/${descriptor.file}`]?.[key] ?? files[`${side}:sections/${sourceSection}.json`]?.[key];
        if (!layered(raw, type) || typeof raw.components.Name?.name !== 'string' || raw.components.Name.name === descriptor.name) continue;
        copy ??= { ...list };
        copy[key] = { ...descriptor, name: raw.components.Name.name };
      }
      if (copy) entries[sourceSection] = copy;
    }
    return { ...manifest, entries, areaOwners: owners[side], v39: releaseVersion(manifest) >= 39 };
  };
  return { files: out, base: named(base, 'base'), target: named(target, 'target') };
}
