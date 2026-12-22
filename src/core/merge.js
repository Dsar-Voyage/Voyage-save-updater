import { clone, equal, object, own, saveShape, restoreShape, normalizeSave, downloadToProjection } from './json.js';
import { guardLocks, LOCKED_COLLECTIONS, PARTY_MAPS } from './locks.js';
import { TYPES, logicalSection, adapterFor, readData, writeData, runtimeFields, collection, parties, indexCollection, areaIdentity, areaOwners } from './adapters.js';
import { planUpdate, entryValue, manifestIndex } from './releases.js';
import { loaderTables, refreshStorage } from './storage.js';
import { imageUrls, preserveImageLinks, alignImageSpelling } from './images.js';
import { newRecordDefaults } from './defaults.js';
import { SPLIT_TYPES, outsideRole, nameHints, downSave, upSave, downRelease, questRelease24, questSaveBefore24, arcReleases, questTriggerHandoff, RETIRED, V39_ONLY } from './v39.js';

const REV14_EMPTY = { StoryStart: ['startingItems'], NPCType: ['resistances', 'vulnerabilities', 'immunities'],
  Trait: ['startingItems', 'resistances', 'vulnerabilities', 'immunities'] };
const PARTY_TYPES = { quests: 'Quest', questTriggers: 'QuestTrigger', narrativeEvents: 'NarrativeEvent', arcs: 'Arc', objectives: 'Objective' };
const ID_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-';

export function makeIdFactory(save, random = bytes => globalThis.crypto.getRandomValues(bytes)) {
  const used = new Set();
  for (const [key, values] of Object.entries(save)) if (key.startsWith('entities.') && object(values)) {
    for (const id of Object.keys(values)) used.add(id);
  }
  return () => {
    for (let attempt = 0; attempt < 1000; attempt++) {
      const id = Array.from(random(new Uint8Array(8)), byte => ID_ALPHABET[byte & 63]).join('');
      // Integer-index object keys sort ahead of other keys, breaking Party.triggers run order.
      if (!/^\d{8}$/.test(id) && !used.has(id)) { used.add(id); return id; }
    }
    throw new Error('Could not allocate an unused entity ID. No output was produced.');
  };
}

export function mergeFields(base, ours, theirs, { runtime = new Set(), authored = false, conflict = () => {} } = {}, path = '') {
  if (equal(ours, theirs)) return clone(ours);
  if (equal(ours, base)) return clone(theirs);
  if (equal(base, theirs)) return clone(ours);
  if (object(ours) && object(theirs) && (base === undefined || object(base))) {
    const output = clone(ours);
    for (const field of new Set([...Object.keys(base || {}), ...Object.keys(theirs)])) {
      if (runtime.has(field)) continue;
      const next = mergeFields(base?.[field], ours[field], theirs[field],
        { authored, conflict }, path ? `${path}.${field}` : field);
      if (next === undefined) delete output[field]; else output[field] = next;
    }
    return output;
  }
  conflict(path, authored ? 'Used the new release text; the save held different text than its starting release (usually an earlier hand update or a mod), so check this entry if you edited it yourself.' :
    'Kept the save field; both the save and release changed it.');
  return clone(authored ? theirs : ours);
}

// Voyage 2.67 saves (39/9): convert to the v38/7 shape, run the v38 merge, convert back. Records the merge did not
// change come back exactly as the save had them.
export function mergeSave(job) {
  // Releases published in the 39/9 layout are compared in their v38 shape (v39.js downRelease); v38 releases pass through.
  job = { ...job, ...downRelease({ ...job, ...arcReleases(questRelease24(job, job.save), job.save) }) };
  const adapter = adapterFor(job.save);
  // 39/9, 39/14 and the alpha revisions 16 to 20 merge through the v38 shape; older alpha/beta v39 revisions do not.
  if (!(adapter.version === 39 && ([9, 14].includes(adapter.revision) || adapter.revision >= 16))) {
    const result = mergeV38(job);
    return { ...result, save: questSaveBefore24(result.save, job.save) };
  }
  const hints = nameHints(manifestIndex(job.base), manifestIndex(job.target));
  const down = downSave(job.save, hints);
  const result = mergeV38({ ...job, save: down, idFactory: job.idFactory || makeIdFactory(job.save) }, { projection: adapter.projection, v39: true });
  if (adapter.warning) result.report.warnings.unshift(adapter.warning);
  let save = result.save && upSave(questSaveBefore24(result.save, job.save), job.save, hints);
  // The 2.67 State Editor locks IDs (locks.js): a pasted save may not add or remove records or change references.
  const shape = saveShape.get(job.save);
  if (save && adapter.projection && shape?.projection) {
    const guard = guardLocks(restoreShape(job.save, shape), restoreShape(save, shape));
    save = normalizeSave(guard.save).save;
    reportLocks(result.report, guard);
  } else if (save && adapter.revision >= 14 && shape?.byId) {
    // 39/14: the save is the whole entity table. The same lock rules are checked on its All Sections projection
    // (json.js downloadToProjection), and what they hold back is applied to the table record by record.
    const view = s => downloadToProjection(restoreShape(s, { ...shape, wrap: [], stringKeys: [] }));
    const before = view(job.save), guard = guardLocks(before, view(save));
    save = applyGuard(job.save, save, guard, before);
    reportLocks(result.report, guard);
  }
  return { ...result, adapter, save };
}

// guardLocks() decisions (made on projections) applied to a flat entity-table save: dropped records leave, restored and
// kept records return to the save's own copy, and every party runtime map keeps the save's ids in the save's order.
function applyGuard(before, after, { dropped, restored, kept }, beforeView) {
  const out = { ...after }, home = save => {
    const map = new Map();
    for (const [key, value] of Object.entries(save)) if (key.startsWith('entities.') && object(value)) for (const id of Object.keys(value)) map.set(id, key);
    return map;
  };
  const was = home(before), now = home(out), copied = new Set();
  const writable = key => { if (!copied.has(key)) { out[key] = { ...(out[key] || {}) }; copied.add(key); } return out[key]; };
  const restore = id => {
    const key = was.get(id);
    if (!key) return false;
    const from = now.get(id);
    if (from && from !== key) delete writable(from)[id];
    writable(key)[id] = clone(before[key][id]);
    return true;
  };
  for (const d of dropped) { const key = now.get(d.id); if (key && !was.has(d.id)) delete writable(key)[d.id]; }
  for (const r of restored) restore(r.id);
  for (const k of kept) {
    if (restore(k.id)) continue;
    if (k.section === 'entities' && object(beforeView.entities)) for (const id of Object.keys(beforeView.entities)) restore(id);
    else if (k.id === k.section && own(before, k.section)) out[k.section] = clone(before[k.section]);
  }
  const partiesKey = 'entities.parties';
  for (const [pid, record] of Object.entries(out[partiesKey] || {})) {
    const party = record?.components?.Party, previous = before[partiesKey]?.[pid]?.components?.Party;
    if (!object(party) || !object(previous)) continue;
    let next;
    for (const map of PARTY_MAPS) if (object(previous[map]) && object(party[map])) {
      const fixed = Object.fromEntries(Object.keys(previous[map]).map(id => [id, own(party[map], id) ? party[map][id] : previous[map][id]]));
      if (!equal(Object.keys(fixed), Object.keys(party[map]))) { next ??= { ...party }; next[map] = fixed; }
    }
    if (next) writable(partiesKey)[pid] = { ...record, components: { ...record.components, Party: next } };
  }
  return out;
}

const LOCK_MESSAGE = 'the 2.67 State Editor refuses a pasted save that adds or removes an entry or changes a reference ("IDs cannot be edited")';
function reportLocks(report, { dropped, restored, kept }) {
  const locked = new Set([...LOCKED_COLLECTIONS, ...PARTY_MAPS, 'Trigger']);
  const move = (change, kind, message) => {
    const counts = report.sections[change.section];
    if (counts) { counts[change.kind]--; counts[kind]++; }
    change.kind = kind; change.message = message;
  };
  // Every addition to an entity collection was dropped (the guard keeps the save's record set).
  for (const change of report.changes) if (locked.has(change.section) && change.kind === 'added') {
    move(change, 'kept', `Not added: ${LOCK_MESSAGE}. It arrives in a new game.`);
  }
  for (const change of report.changes) if (locked.has(change.section) && change.kind === 'removed') {
    move(change, 'kept', `Kept: ${LOCK_MESSAGE}.`);
  }
  const keptNames = new Set(kept.map(k => `${k.section}\0${k.name}`));
  for (const change of report.changes) if (change.kind === 'updated' && keptNames.has(`${change.section}\0${change.name}`)) {
    move(change, 'kept', `Kept the save's copy: this update changes a reference, and ${LOCK_MESSAGE}. It arrives in a new game.`);
  }
  // One line per record, so players can see exactly what needs a new game (or adding by hand).
  for (const d of dropped) report.needsNewGame.push({ section: d.section, name: d.name,
    message: `New entry not added: ${LOCK_MESSAGE}. Needs a new game.` });
  for (const k of kept) report.needsNewGame.push({ section: k.section, name: k.name,
    message: `Update not applied (${k.why}): ${LOCK_MESSAGE}. Needs a new game.` });
  for (const r of restored) report.needsNewGame.push({ section: r.section, name: r.name,
    message: `Retired entry kept: ${LOCK_MESSAGE}.` });
  if (dropped.length) report.warnings = report.warnings.filter(w => !/without a title/.test(w));
  if (dropped.length || kept.length || restored.length) {
    report.warnings.push(`Voyage 2.67 State Editor: ${dropped.length} new entr${dropped.length === 1 ? 'y was' : 'ies were'} not added and ${kept.length} update${kept.length === 1 ? ' was' : 's were'} held back, because ${LOCK_MESSAGE}. Everything else in this update pastes normally. The list is under "Needs a new game".`);
  }
}

function mergeV38({ save, base, target, files, rules, idFactory, progress = () => {} }, { projection = false, v39 = false } = {}) {
  const adapter = adapterFor(save), output = clone(save), allocate = idFactory || makeIdFactory(output);
  // 39/9 State Editor saves only hold each record's main component (see v39.js). Release fields that live outside it
  // cannot be written; new records of those types would have no name or text, so they are not added.
  const projected = type => projection && SPLIT_TYPES.has(type);
  const withheld = type => projected(type) && type !== 'NarrativeEvent';
  const outsideCounts = new Map(), withheldCounts = new Map();
  const bump = (map, section) => map.set(section, (map.get(section) || 0) + 1);
  // 2.67 runtime copies name their definition (every runtime trigger and quest in the real 39/9 save does).
  const linked = (section, type) => v39 && Object.values(collection(save, section)).length > 0 &&
    Object.values(collection(save, section)).every(r => own(r.components?.[type] || {}, 'definitionId'));
  const linkTriggers = linked('Trigger', 'Trigger'), linkQuests = linked('quests', 'Quest');
  const completeNew = newRecordDefaults(save), allowedImages = imageUrls(save), keptImages = new Map();
  const keepArt = (section, before, after) => preserveImageLinks(before, after, allowedImages,
    () => keptImages.set(section, (keptImages.get(section) || 0) + 1));
  // Legacy realms/resources did not have entry files. Hydrate just those fetched section maps
  // into the same per-entry merge model, including transitions to later ECS entry files.
  const hydrate = (manifest, side) => {
    const result = { ...manifest, entries: { ...manifest.entries } };
    for (const section of Object.keys(manifest.sections)) {
      const type = TYPES[logicalSection(section)], values = files[`${side}:sections/${section}.json`];
      if (!type || result.entries[section] || !values) continue;
      result.entries[section] = {};
      for (const [key, value] of Object.entries(values)) {
        const data = readData(value, type);
        result.entries[section][key] = { name: data.name || key, inline: value, sha: 'inline:' + JSON.stringify(value) };
      }
    }
    return result;
  };
  base = hydrate(base, 'base'); target = hydrate(target, 'target');
  const report = { sections: {}, changes: [], conflicts: [], needsNewGame: [], warnings: [], blocked: [] };
  if (adapter.warning) report.warnings.push(adapter.warning);
  const add = (section, kind, name, message) => {
    report.sections[section] ??= { added: 0, updated: 0, removed: 0, kept: 0 };
    report.sections[section][kind]++;
    report.changes.push({ section, kind, name, message });
  };
  const conflictFor = (section, name) => (field, message) => report.conflicts.push({ section, name, field, message });
  const needsNew = (section, name, message) => report.needsNewGame.push({ section, name, message: message + ' Needs a new game.' });
  const indexes = new Map();
  const getIndex = section => {
    if (!indexes.has(section)) indexes.set(section, indexCollection(output, section, adapter.version));
    return indexes.get(section);
  };
  const manifests = [manifestIndex(base), manifestIndex(target)];
  const findEntry = (section, key, name, ownerName) => {
    const index = getIndex(section);
    if (section === 'areas') return index.get(areaIdentity(ownerName, name));
    // Stable release keys disambiguate NPCs whose display names changed during play.
    const exact = collection(output, section)[key];
    if (exact && !(section === 'traits' && exact.components?.Trait?.definitionId)) return { id: key, record: exact };
    if (section !== 'npcs') return index.get(name);
    const candidates = [...index.values()].filter(found => found.record.components?.NPC?.name === name);
    if (candidates.length > 1) throw new Error(`Ambiguous ${section} entry: ${name}. This save needs manual review.`);
    return candidates[0];
  };
  const refMaps = {};
  for (const section of Object.keys(TYPES)) {
    const map = new Map(), index = getIndex(section);
    if (section === 'areas') { refMaps[section] = new Map([...index].map(([key, found]) => [key, found.id])); continue; }
    for (const item of manifests.flatMap(m => [...m.values()]).filter(v => v.section === section)) {
      const found = findEntry(section, item.key, item.name);
      if (found) map.set(item.key, found.id);
    }
    for (const [name, found] of index) {
      if (section !== 'npcs') map.set(name, found.id);
      map.set(found.id, found.id);
    }
    if (section === 'npcs') {
      const aliases = new Map();
      for (const found of index.values()) {
        const name = found.record.components?.NPC?.name;
        aliases.set(name, aliases.has(name) ? null : found.id);
      }
      for (const [name, id] of aliases) if (id && !map.has(name)) map.set(name, id);
    }
    refMaps[section] = map;
  }
  const releaseLocationNames = new Map(manifests.flatMap(m => [...m.values()]).filter(d => d.section === 'locations').map(d => [d.key, d.name]));
  const scopedAreaNames = new Map();
  const locationName = value => {
    const c = collection(output, 'locations')[refMaps.locations.get(value) || value]?.components;
    return (adapter.version === 39 ? c?.Name?.name : c?.Location?.name) || releaseLocationNames.get(value) || value;
  };
  const reference = (section, value, ownerName) => {
    if (section !== 'areas') return refMaps[section]?.get(value) ?? value;
    if (ownerName) {
      const owner = locationName(ownerName);
      const name = scopedAreaNames.get(areaIdentity(owner, value)) || value;
      const scoped = refMaps.areas.get(areaIdentity(owner, name));
      if (scoped) return scoped;
      const record = collection(output, 'areas')[value];
      if (record && refMaps.areas.get(areaIdentity(owner, readData(record, 'Area', adapter.version).name)) === value) return value;
      return value;
    }
    const matches = [...refMaps.areas].filter(([key]) => {
      const [owner, name] = JSON.parse(key);
      return name === value || scopedAreaNames.get(areaIdentity(owner, value)) === name;
    });
    if (matches.length > 1) throw new Error(`Ambiguous area reference: ${value}. A location is required. This save needs manual review.`);
    return matches[0]?.[1] || value;
  };
  // 2.67 (39/9) trigger definitions name quests and events by their definition keys (the release keys), while
  // runtime triggers use the party's runtime ids; definitionRefs keeps the release keys in definition records.
  const DEFINITION_REFS = new Set(['questId', 'objectiveId', 'eventId']);
  const translate = (value, ownerName, definitionRefs = false) => {
    if (!value || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map(child => translate(child, ownerName, definitionRefs));
    ownerName = value.location || value.currentLocation || value.parentLocation ||
      value.conditions?.find(c => c.type === 'party-location')?.value || ownerName;
    const result = {};
    for (const [key, child] of Object.entries(value)) {
      if (key === 'script' || key === 'areas' || (definitionRefs && DEFINITION_REFS.has(key))) { result[key] = clone(child); continue; }
      if (key === 'factions' && Array.isArray(child)) { result[key] = child.map(v => reference('factions', v)); continue; }
      // Trait lists (trait categories and their subcategories) hold trait IDs; a trait added in Studio has a generated ID.
      if (key === 'traits' && Array.isArray(child) && child.every(v => typeof v === 'string')) {
        result[key] = child.map(v => reference('traits', v)); continue;
      }
      if (key === 'abilities' && Array.isArray(child) && child.every(v => typeof v === 'string')) {
        result[key] = child.map(v => reference('abilities', v)); continue;
      }
      if (key === 'paths' && Array.isArray(child)) { result[key] = child.map(v => reference('areas', v, ownerName)); continue; }
      if (key === 'entryAreaId') { result[key] = reference('areas', child, ownerName); continue; }
      if (key === 'locations' && Array.isArray(child)) { result[key] = child.map(v => reference('locations', v)); continue; }
      if (key === 'locationAreas' && Array.isArray(child)) {
        result[key] = child.map(area => {
          const candidates = [...new Set((value.locations || []).map(location => reference('areas', area, location)).filter(id => id !== area || collection(output, 'areas')[id]))];
          if (candidates.length > 1) throw new Error(`Ambiguous story-start area reference: ${area}. This save needs manual review.`);
          return candidates[0] || reference('areas', area);
        }); continue;
      }
      const sections = { questId: 'quests', objectiveId: 'objectives', eventId: 'narrativeEvents',
        location: 'locations', questLocation: 'locations', region: 'regions', realm: 'realms',
        currentLocation: 'locations', faction: 'factions', npc: 'npcs', skill: 'skills', trait: 'traits',
        ability: 'abilities', resource: 'resourceSettings', worldVoiceId: 'worldVoices', parentLocation: 'locations' };
      if (adapter.version === 39 && ['area', 'currentArea'].includes(key)) { result[key] = reference('areas', child, ownerName); continue; }
      if (typeof child === 'string' && sections[key]) result[key] = reference(sections[key], child);
      else if (key === 'value' && ['party-location', 'npc-location'].includes(value.type)) result[key] = reference('locations', child);
      else if (key === 'value' && adapter.version === 39 && ['party-area', 'npc-area'].includes(value.type)) result[key] = reference('areas', child, ownerName);
      else if (key === 'value' && ['player-traits', 'npc-traits'].includes(value.type)) result[key] = Array.isArray(child) ? child.map(v => reference('traits', v)) : reference('traits', child);
      else if (key === 'variable' && ['trait', 'skill'].includes(value.type)) result[key] = reference(value.type === 'trait' ? 'traits' : 'skills', child);
      else result[key] = translate(child, ownerName, definitionRefs);
    }
    return result;
  };
  const normalize = (raw, type, name, ownerName, definition = false) => {
    if (raw === undefined) return undefined;
    const data = readData(raw, type);
    if (!data.name && type !== 'NarrativeEvent') data.name = name;
    const translated = translate(data, type === 'Location' ? name : ownerName, definition && v39 && type === 'TriggerDefinition');
    if (type === 'NPC' && translated.type) translated.type = reference('npcTypes', translated.type);
    return translated;
  };
  const plan = planUpdate(base, target, rules);
  // A quest's progress trigger replaced by Voyage's own one is one unchanged trigger (see v39.js questTriggerHandoff).
  const handoff = questTriggerHandoff(files);
  files = handoff.files;
  plan.entries = plan.entries.filter(i => !(logicalSection(i.section) === 'questTriggers' && !i.base && handoff.dropped.has(i.target?.key)));
  // Trigger definitions the save already had: a runtime copy missing from a party was removed during play.
  const savedDefinitions = new Set(getIndex('triggerDefinitions').keys());
  // Reserve IDs before applying records, so cross-references also resolve to new runtime entities.
  const reserved = new Map();
  for (const item of plan.entries) if (TYPES[item.section] && item.section !== 'areas' && !withheld(TYPES[item.section]) && item.target && !item.base && !findEntry(item.section, item.target.key, item.name)) {
    const id = allocate(); reserved.set(`${item.section}\0${item.target.key}`, id);
    refMaps[item.section].set(item.target.key, id);
    if (!refMaps[item.section].has(item.name)) refMaps[item.section].set(item.name, id);
  }
  const releaseOwners = { base: new Map(), target: new Map() }, nestedAreas = [], movedAreas = new Set();
  for (const item of plan.entries.filter(i => i.section === 'locations')) {
    for (const side of ['base', 'target']) {
      const location = readData(entryValue(files, side, item[side]), 'Location');
      for (const [key, value] of Object.entries(location?.areas || {})) {
        const descriptor = manifests[side === 'base' ? 0 : 1].get(`areas\0${key}`);
        const name = object(value) ? readData(value, 'Area').name || key : descriptor?.name || key;
        releaseOwners[side].set(areaIdentity(item.name, name), { ownerName: item.name, key, name, raw: value });
        scopedAreaNames.set(areaIdentity(item.name, key), name);
      }
    }
  }
  // A removed ownership followed by the same named area under another location is a move,
  // rather than an unrelated addition. Preserve the original owner in that case.
  for (const [key, area] of releaseOwners.base) if (!releaseOwners.target.has(key)) {
    for (const [targetKey, next] of releaseOwners.target) if (next.name === area.name && !releaseOwners.base.has(targetKey)) movedAreas.add(targetKey);
  }
  const separated = new Set();
  for (const item of plan.entries.filter(i => i.section === 'areas')) {
    const raw = readData(entryValue(files, 'target', item.target) || entryValue(files, 'base', item.base), 'Area');
    const descriptor = item.target || item.base;
    const owner = [...releaseOwners.target.values(), ...releaseOwners.base.values()].find(a => a.key === descriptor.key);
    const saved = [...getIndex('areas')].filter(([, found]) => found.id === descriptor.key || readData(found.record, 'Area', adapter.version).name === item.name);
    // v39 releases name the owner on the area (Area.parentLocation), also when the location entry itself did not change.
    const releaseParent = target.areaOwners?.get(descriptor.key) ?? base.areaOwners?.get(descriptor.key);
    item.ownerName = raw?.parentLocation ? locationName(raw.parentLocation) : owner?.ownerName ||
      (releaseParent !== undefined ? locationName(releaseParent) : undefined) || (saved.length === 1 ? JSON.parse(saved[0][0])[0] : undefined);
    if (!item.ownerName) throw new Error(`Cannot identify owning location for area ${item.name}. This save needs manual review.`);
    // An area embedded in its location in BASE (flat 2.52 releases) and a record of its own in the target: the embedded
    // copy is its BASE, and the location does not treat it as removed.
    const embedded = item.base ? undefined : releaseOwners.base.get(areaIdentity(item.ownerName, item.name));
    if (object(embedded?.raw) && item.target) { item.rawBase = { name: embedded.key, ...readData(embedded.raw, 'Area') }; separated.add(areaIdentity(item.ownerName, item.name)); }
    nestedAreas.push({ ...item, identity: areaIdentity(item.ownerName, item.name) });
  }
  for (const [key, area] of releaseOwners.target) if (object(area.raw)) {
    nestedAreas.push({ section: 'areas', name: area.name, ownerName: area.ownerName, identity: key,
      base: releaseOwners.base.get(key), target: area });
  }
  for (const area of nestedAreas) if (!withheld('Area') && !area.base && !getIndex('areas').has(area.identity) && !movedAreas.has(area.identity)) {
    const id = allocate(); reserved.set(`areas\0${area.identity}`, id); refMaps.areas.set(area.identity, id);
  }
  const targetAreaOwners = new Map([...releaseOwners.target].map(([key, area]) => [reference('areas', area.name, area.ownerName), reference('locations', area.ownerName)]));
  const putNew = (section, name, data, raw, ownerName, sourceKey) => {
    const entryKey = section === 'areas' ? areaIdentity(ownerName, name) : sourceKey || name;
    const id = reserved.get(`${section}\0${entryKey}`) || allocate(), type = TYPES[section];
    const record = { id, components: {} };
    if (raw?.components?.Template || section === 'triggerDefinitions') record.components.Template = {};
    if (raw?.components?.Order) record.components.Order = clone(raw.components.Order);
    if (type === 'Area' && adapter.version === 39) {
      const owner = reference('locations', ownerName);
      if (!owner) { report.blocked.push(`Cannot confirm the v39 parent location for new area ${name}. Output is blocked.`); return; }
      data.parentLocation = owner;
    }
    writeData(record, type, data, adapter);
    completeNew(section, record, sourceKey || name);
    // v38 ownership lives in Location.areas. A v39 release adds an area without changing its location's entry, so the
    // owner may not be merged at all: attach the new area here (a location merged later keeps it).
    if (type === 'Area' && adapter.version !== 39) {
      const owner = collection(output, 'locations')[reference('locations', ownerName)]?.components?.Location;
      if (owner) { owner.areas ??= {}; owner.areas[id] ??= true; }
    }
    if (section === 'quests' && linkQuests) record.components.Quest.definitionId ??= record.components.Quest.originId ?? sourceKey ?? name;
    output[`entities.${section}`] ??= {};
    output[`entities.${section}`][id] = record;
    getIndex(section).set(section === 'areas' ? entryKey : section === 'npcs' ? id : name, { id, record });
    if (section === 'areas') refMaps.areas.set(entryKey, id);
    else { refMaps[section].set(sourceKey || name, id); if (!refMaps[section].has(name)) refMaps[section].set(name, id); }
    if (PARTY_TYPES[section]) for (const party of parties(output)) { party[section] ??= {}; party[section][id] = true; }
    add(section, 'added', section === 'areas' ? `${ownerName} / ${name}` : name, 'Added new release content.');
    return id;
  };

  function applyEntry(item, rawBase = item.rawBase ?? entryValue(files, 'base', item.base), rawTarget = entryValue(files, 'target', item.target)) {
    const { section, name } = item, type = TYPES[section];
    if (!type) {
      const current = output[section] || {}, b = rawBase, t = rawTarget;
      const next = mergeFields(b, current[name], keepArt(section, current[name], t), { conflict: conflictFor(section, name) });
      if (!equal(current[name], next)) {
        output[section] ??= {};
        if (next === undefined) delete output[section][name]; else output[section][name] = next;
        add(section, b === undefined ? 'added' : t === undefined ? 'removed' : 'updated', name, 'Merged world setting.');
      }
      return;
    }
    const found = findEntry(section, (item.base || item.target)?.key, name, item.ownerName);
    const ours0 = () => (found ? readData(found.record, type, adapter.version) : {});
    let b = normalize(rawBase, type, name, item.ownerName, true), t = normalize(rawTarget, type, name, item.ownerName, true);
    if (b && t) {
      // The same image spelled another way (short server form vs full link) is not a change.
      t = alignImageSpelling(b, t);
      // A v39 release omits an empty faction, path or tag list (no FactionPresence, PlacePaths, VisualTags); v38 wrote [],
      // and may list the same members in another order. Neither is a change.
      const empty = v => v === undefined || (Array.isArray(v) && !v.length);
      const sameMembers = (x, y) => Array.isArray(x) && Array.isArray(y) && equal([...x].map(v => JSON.stringify(v)).sort(), [...y].map(v => JSON.stringify(v)).sort());
      // Revision 14 likewise omits an empty StoryStart startingItems and NPCType affinity list (v39.js REV14_SECTIONS).
      for (const field of ['factions', 'paths', 'visualTags', ...(REV14_EMPTY[type] || [])]) {
        if (empty(b[field]) && empty(t[field])) { if (b[field] === undefined) delete t[field]; else t[field] = clone(b[field]); }
        else if (sameMembers(b[field], t[field])) t[field] = clone(b[field]);
      }
      // A v39 release also omits an empty text field (Region/Location hiddenInfo "" in v38). That is not a removal.
      if (target.v39 && !base.v39) for (const field of Object.keys(b)) if (b[field] === '' && !own(t, field)) t[field] = '';
      // A field new in v39 (Location.entryAreaId) is not added to a save by a release that only changed layout.
      if (target.v39 && !base.v39) for (const field of V39_ONLY[type] || []) if (!own(b, field) && own(t, field) && !own(ours0(), field)) delete t[field];
      // Fields with no v39 home (for example Skill.startingItems) are not removed by a v38 -> v39 release.
      if (target.v39 && !base.v39) for (const field of RETIRED[type] || []) if (own(b, field) && !own(t, field)) t[field] = clone(b[field]);
    }
    let outsideChanged = false;
    if (projected(type)) for (const field of outsideRole(type)) {
      if (field === 'name') continue; // still used to match records; never written back
      // Location.areas is the v38 form of area ownership (Area.parentLocation in the save); it stays for the ownership checks.
      if (field === 'areas' && type === 'Location') continue;
      if (!equal(b?.[field], t?.[field])) outsideChanged = true;
      if (b) delete b[field];
      if (t) delete t[field];
    }
    const label = section === 'areas' ? `${item.ownerName} / ${name}` : name;
    if (type === 'Area' && !found && movedAreas.has(areaIdentity(item.ownerName, name))) {
      needsNew(section, `${item.ownerName} / ${name}`, 'Area cannot move between locations.'); return;
    }
    if (type === 'Location') {
      // Older release files embed Area definitions. Convert them to separate entities and ownership refs.
      const ba = b?.areas, ta = t?.areas;
      for (const area of new Set([...Object.keys(ba || {}), ...Object.keys(ta || {})])) {
        if (object(ba?.[area]) && !object(ta?.[area]) && separated.has(areaIdentity(name, readData(ba[area], 'Area').name || area))) continue;
        if (object(ba?.[area]) || object(ta?.[area])) applyEntry({ section: 'areas', name: area, ownerName: name },
          object(ba?.[area]) ? { name: area, ...readData(ba[area], 'Area') } : undefined,
          object(ta?.[area]) ? { name: area, ...readData(ta[area], 'Area') } : undefined);
      }
      for (const area of Object.keys(t?.areas || {})) if (movedAreas.has(areaIdentity(name, area))) needsNew(section, name, `Area ${area} cannot move between locations.`);
      for (const data of [b, t]) if (data?.areas) data.areas = Object.fromEntries(Object.keys(data.areas)
        .filter(k => !movedAreas.has(areaIdentity(name, k)))
        .map(k => [reference('areas', k, name), true]));
    }
    const ours = found ? readData(found.record, type, adapter.version) : undefined;
    // A removed entity follows the existing protection/removal rules. Otherwise keep
    // existing art and omit unapproved new URLs before merging (and reporting conflicts).
    // An image the save already has, spelled another way in the release, keeps the save's spelling.
    if (t !== undefined) t = keepArt(section, ours, ours === undefined ? t : alignImageSpelling(ours, t));
    if (found && b === undefined && t !== undefined) {
      const authored = value => Object.fromEntries(Object.entries(value).filter(([key]) => !runtimeFields[type]?.has(key)));
      if (equal(authored(ours), authored(t))) return;
      add(section, 'kept', label, 'New release entry collides with an entry already in the save; kept the save entry.');
      conflictFor(section, label)('', 'Both the save and release introduced this entry independently. Kept the save entry.'); return;
    }
    if (outsideChanged && found && t !== undefined) bump(outsideCounts, section);
    if (!found) {
      if (b !== undefined || !t) { if (t && !equal(b, t)) add(section, 'kept', label, 'Absent from the save; kept absent.'); return; }
      if (withheld(type)) { bump(withheldCounts, section); add(section, 'kept', label, 'New entry of a kind the 2.67 State Editor save cannot hold; it arrives in a new game.'); return; }
      if (type === 'Location' && t.areas) {
        const owners = areaOwners(output, adapter.version, false);
        for (const area of Object.keys(t.areas)) if (owners.has(area) && owners.get(area) !== reference('locations', item.target?.key)) {
          needsNew(section, name, `Area ${area} cannot move into a new location.`); delete t.areas[area];
        }
      }
      putNew(section, name, t, rawTarget, item.ownerName, item.target?.key); return;
    }
    if (type === 'Area' && adapter.version === 39 && t) {
      const desiredOwner = targetAreaOwners.get(found.id) || targetAreaOwners.get(name);
      if (desiredOwner && ours.parentLocation && desiredOwner !== ours.parentLocation) needsNew(section, name, 'Area ownership was kept.');
    }
    if (!t) {
      if (!PARTY_TYPES[section]) { needsNew(section, label, 'Protected world entity was kept instead of being deleted.'); return; }
      const runtime = runtimeFields[type] || new Set();
      const authoredOurs = Object.fromEntries(Object.entries(ours).filter(([k]) => !runtime.has(k)));
      const authoredBase = Object.fromEntries(Object.entries(b || {}).filter(([k]) => !runtime.has(k)));
      if (!equal(authoredOurs, authoredBase) || [...runtime].some(k => own(ours, k) && !equal(ours[k], b?.[k]))) {
        add(section, 'kept', name, 'Removed upstream; kept because the save changed it.');
        conflictFor(section, name)('', 'Removed upstream; kept the played entry.'); return;
      }
      if (imageUrls(ours).size) {
        keepArt(section, ours, undefined);
        add(section, 'kept', label, 'Kept the complete entry and party attachment to preserve its existing image links.'); return;
      }
      delete output[`entities.${section}`][found.id]; getIndex(section).delete(name);
      for (const party of parties(output)) delete party[section]?.[found.id];
      add(section, 'removed', name, 'Removed unchanged content retired by the release.'); return;
    }
    // A generated quest-progress trigger matched by originId/quest only shows a display name ("Quest progress")
    // in the Studio-style editor; keep it quietly.
    if (section === 'questTriggers' && t.name?.startsWith?.('__generated_quest_progress__/') && ours.name && t.name !== ours.name) {
      t.name = ours.name;
    }
    // Stage records (e.g. "Izuku Midoriya (Sports Festival)") carry properName "Izuku Midoriya"; Voyage shows the
    // properName as the record's name in a running game. That is not a player rename: keep it quietly.
    if (section === 'npcs' && t.name && ours.name && t.name !== ours.name &&
        (ours.name === t.properName || ours.name === ours.properName || ours.name === b?.properName)) {
      t.name = ours.name;
    }
    if (t.name && ours.name && t.name !== ours.name) {
      needsNew(section, label, 'Protected entity name was kept.'); t.name = ours.name;
    }
    if (type === 'Area' && ours.parentLocation && t.parentLocation && ours.parentLocation !== t.parentLocation) {
      needsNew(section, label, 'Area ownership was kept.'); t.parentLocation = ours.parentLocation;
    }
    if (type === 'Region' && adapter.version === 39 && adapter.revision === 3) {
      if (!equal(b?.x, t.x) || !equal(b?.y, t.y)) needsNew(section, name, 'Alpha region coordinates are engine-managed; kept the save placement.');
      delete t.x; delete t.y;
      if (b) { delete b.x; delete b.y; }
    }
    if (type === 'Location' && (t.areas || ours.areas)) {
      const existingOwners = areaOwners(output, adapter.version, false);
      const safe = { ...(ours.areas || {}) };
      t.areas ??= {};
      for (const area of Object.keys(t.areas)) {
        if (existingOwners.has(area) && existingOwners.get(area) !== found.id) needsNew(section, name, `Area ${area} cannot move between locations.`);
        else safe[area] = true;
      }
      // Keep all existing ownerships, including ones removed upstream.
      if (Object.keys(ours.areas || {}).some(k => !own(t.areas, k))) needsNew(section, name, 'Existing area ownerships were kept.');
      t.areas = safe;
    }
    const next = mergeFields(b, ours, t, { runtime: runtimeFields[type], authored: true, conflict: conflictFor(section, label) });
    // Runtime values must survive even when the entire entry was otherwise pristine.
    for (const key of runtimeFields[type] || []) if (own(ours, key)) next[key] = clone(ours[key]);
    if (!equal(ours, next)) { writeData(found.record, type, next, adapter); add(section, 'updated', label, 'Updated authored fields; kept play state.'); }
  }

  // World records first, so any typed references to additions are ready before triggers.
  for (let i = 0; i < plan.entries.length; i++) {
    const item = plan.entries[i];
    if (item.section !== 'triggerDefinitions') applyEntry(item);
    if (i % 100 === 0) progress(`Merging world content (${i}/${plan.entries.length})`, i / Math.max(1, plan.entries.length));
  }
  for (const item of plan.entries.filter(v => v.section === 'triggerDefinitions')) {
    // Definition records follow the same three-way authored merge.
    applyEntry(item);
    const b = normalize(entryValue(files, 'base', item.base), 'TriggerDefinition', item.name);
    const t = normalize(entryValue(files, 'target', item.target), 'TriggerDefinition', item.name);
    // The same definition in another layout (39/14 -> 39/24 moves every name): nothing to update in the running copies.
    if (b && t && equal(b, t)) continue;
    const runtimeRecords = Object.entries(collection(output, 'Trigger')).filter(([, r]) => r.components?.Trigger?.name === item.name);
    for (const party of parties(output)) {
      const attached = runtimeRecords.filter(([id]) => own(party.triggers, id));
      for (const [id, record] of attached) {
        const ours = record.components.Trigger;
        const strip = value => {
          if (!value) return value;
          const data = clone(value); delete data.definitionId;
          // phase is not part of the runtime definition when it is omitted in the released base.
          if (!own(b || {}, 'phase')) delete data.phase;
          return data;
        };
        if (equal(strip(ours), strip(t))) continue;
        if (!equal(strip(ours), strip(b))) {
          add('Trigger', 'kept', item.name, 'Kept a trigger changed during play.');
          conflictFor('Trigger', item.name)('', 'Runtime trigger differs from BASE; kept it.'); continue;
        }
        if (!t) {
          if (imageUrls(ours).size) {
            keepArt('Trigger', ours, undefined);
            add('Trigger', 'kept', item.name, 'Kept the complete trigger and party attachment to preserve its existing image links.'); continue;
          }
          delete party.triggers[id];
          // Only delete the runtime record after every owner has detached it.
          if (!parties(output).some(p => own(p.triggers, id))) delete output['entities.Trigger'][id];
          add('Trigger', 'removed', item.name, 'Removed an unchanged retired trigger.');
        } else {
          const next = keepArt('Trigger', ours, clone(t));
          if (own(ours, 'definitionId')) next.definitionId = ours.definitionId;
          // Kept art can make the result equal to the save's own copy: then nothing changed.
          if (equal(strip(next), strip(ours))) continue;
          record.components.Trigger = next;
          add('Trigger', 'updated', item.name, 'Updated a pristine runtime trigger.');
        }
      }
      if (!t || b || attached.length) continue; // Never restore a BASE trigger absent after play.
      if (savedDefinitions.has(item.name)) {
        add('Trigger', 'kept', item.name, 'The save already had this trigger; play removed it, so it was not added again.'); continue;
      }
      if (rules.neverAddTriggers.some(pattern => new RegExp(pattern).test(item.name))) {
        add('Trigger', 'kept', item.name, 'World rules exclude adding this one-shot trigger.'); continue;
      }
      const counts = party.engineState?.triggerCount || {};
      const consumed = !t.recurring && ((counts[item.name] || counts[item.target?.key] || 0) > 0 ||
        runtimeRecords.some(([id]) => (counts[id] || 0) > 0));
      if (consumed) { add('Trigger', 'kept', item.name, 'Already fired; kept consumed.'); continue; }
      const id = allocate();
      output['entities.Trigger'] ??= {};
      // No definitionId is needed for a new runtime trigger; this is accepted by the observed editor.
      output['entities.Trigger'][id] = completeNew('Trigger', { id, components: { Trigger: keepArt('Trigger', undefined, clone(t)) } }, item.target.key);
      if (linkTriggers) output['entities.Trigger'][id].components.Trigger.definitionId = getIndex('triggerDefinitions').get(item.name)?.id ?? item.target.key;
      const order = [...manifestIndex(target).values()].filter(d => d.section === 'triggerDefinitions').map(d => d.name);
      const rank = order.indexOf(item.name), subsequent = new Set(order.slice(rank + 1));
      const refs = {}, existing = Object.keys(party.triggers);
      const anchor = existing.find(key => subsequent.has(output['entities.Trigger'][key]?.components.Trigger.name));
      for (const key of existing) { if (key === anchor) refs[id] = true; refs[key] = party.triggers[key]; }
      if (!anchor) refs[id] = true;
      party.triggers = refs;
      add('Trigger', 'added', item.name, 'Inserted before the next release-order trigger.');
    }
  }
  const loaders = {};
  for (const descriptor of manifestIndex(target).values()) if (descriptor.section === 'triggerDefinitions') {
    const raw = entryValue(files, 'target', descriptor);
    if (raw) loaders[descriptor.name] = readData(raw, 'TriggerDefinition');
  }
  const { tables, warnings } = loaderTables(loaders, rules);
  report.warnings.push(...warnings);
  for (const party of parties(output)) {
    party.triggerWritable ??= {};
    for (const key of refreshStorage(party.triggerWritable, tables, rules)) add('triggerWritable', 'updated', key, 'Refreshed a read-only loader table.');
  }
  for (const section of plan.settings) {
    const b = files[`base:sections/${section}.json`], t = files[`target:sections/${section}.json`];
    if (TYPES[section]) {
      for (const name of new Set([...Object.keys(b || {}), ...Object.keys(t || {})])) {
        if (!equal(b?.[name], t?.[name])) applyEntry({ section, name }, b?.[name], t?.[name]);
      }
      continue;
    }
    const next = mergeFields(b, output[section], keepArt(section, output[section], t), { conflict: conflictFor(section, section) });
    if (!equal(next, output[section])) {
      if (next === undefined) delete output[section]; else output[section] = next;
      add(section, 'updated', section, 'Merged top-level world settings.');
    }
  }
  // Also cover storage and companion components, outside normalized entry fields.
  for (const section of Object.keys(output)) output[section] = keepArt(section.replace(/^entities\./, ''), save[section], output[section]);
  for (const [section, count] of keptImages) report.needsNewGame.push({ section, name: 'Images', count,
    message: 'New art arrives only in a new game' });
  for (const [section, count] of outsideCounts) report.needsNewGame.push({ section, name: 'Names, text and images', count,
    message: `${count} release change(s) to names, descriptions, secrets, discovery or images. The 2.67 State Editor save does not hold these, so they arrive only in a new game.` });
  for (const [section, count] of withheldCounts) report.needsNewGame.push({ section, name: 'New entries', count,
    message: `${count} new entr${count === 1 ? 'y' : 'ies'} not added: in the 2.67 format their name and text live outside the State Editor save. They arrive only in a new game.` });
  if (projection && report.sections.narrativeEvents?.added) {
    report.warnings.push('New events were added without a title: the 2.67 State Editor save has no field for an event title. Each event is otherwise complete (beats, length, completion effects).');
  }
  validateTriggers(output, report);
  areaOwners(output, adapter.version);
  progress('Merge complete', 1);
  return { save: report.blocked.length ? null : output, report, adapter };
}

export function validateTriggers(save, report = { blocked: [] }) {
  for (const [section, type] of [['Trigger', 'Trigger'], ['triggerDefinitions', 'TriggerDefinition']]) {
    for (const [id, record] of Object.entries(collection(save, section))) {
      const data = clone(record.components?.[type]);
      if (!data) { report.blocked.push(`Malformed ${type} record ${id}.`); continue; }
      delete data.definitionId; delete data.phase;
      const length = JSON.stringify(data).length;
      if (length > 10000) report.blocked.push(`${data.name || id}: ${length.toLocaleString('en-US')} characters exceeds the 10,000-character trigger limit. Output is blocked.`);
    }
  }
  return report.blocked;
}
