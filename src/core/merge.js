import { clone, equal, object, own } from './json.js';
import { TYPES, logicalSection, adapterFor, readData, writeData, runtimeFields, collection, parties, indexCollection } from './adapters.js';
import { planUpdate, entryValue, manifestIndex } from './releases.js';
import { loaderTables, refreshStorage } from './storage.js';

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
  conflict(path, authored ? 'Updated authored field; both the save and release changed it.' :
    'Kept the save field; both the save and release changed it.');
  return clone(authored ? theirs : ours);
}

export function mergeSave({ save, base, target, files, rules, idFactory, progress = () => {} }) {
  const adapter = adapterFor(save), output = clone(save), allocate = idFactory || makeIdFactory(output);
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
  const refMaps = {};
  for (const section of Object.keys(TYPES)) {
    const map = new Map(), index = getIndex(section);
    for (const item of manifests.flatMap(m => [...m.values()]).filter(v => v.section === section)) {
      const found = collection(output, section)[item.key] ? { id: item.key } : index.get(item.name);
      if (found) { map.set(item.key, found.id); map.set(item.name, found.id); }
    }
    for (const [name, found] of index) { map.set(name, found.id); map.set(found.id, found.id); }
    refMaps[section] = map;
  }
  const reference = (section, value) => refMaps[section]?.get(value) ?? value;
  const areaOwners = () => {
    const owners = new Map();
    for (const [id, record] of Object.entries(collection(output, 'locations'))) {
      for (const area of Object.keys(readData(record, 'Location', adapter.version).areas || {})) owners.set(area, id);
    }
    if (adapter.version === 39) for (const [id, record] of Object.entries(collection(output, 'areas'))) {
      const parent = record.components?.Area?.parentLocation;
      if (parent) owners.set(id, parent);
    }
    return owners;
  };
  const translate = value => {
    if (!value || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map(translate);
    const result = {};
    for (const [key, child] of Object.entries(value)) {
      if (key === 'script') { result[key] = child; continue; }
      if (key === 'factions' && Array.isArray(child)) { result[key] = child.map(v => reference('factions', v)); continue; }
      if (key === 'paths' && Array.isArray(child)) { result[key] = child.map(v => reference('areas', v)); continue; }
      const sections = { questId: 'quests', objectiveId: 'objectives', eventId: 'narrativeEvents',
        location: 'locations', questLocation: 'locations', region: 'regions', realm: 'realms',
        currentLocation: 'locations', faction: 'factions', npc: 'npcs', skill: 'skills', trait: 'traits',
        ability: 'abilities', resource: 'resourceSettings', worldVoiceId: 'worldVoices', parentLocation: 'locations' };
      if (adapter.version === 39 && ['area', 'currentArea'].includes(key)) { result[key] = reference('areas', child); continue; }
      if (typeof child === 'string' && sections[key]) result[key] = reference(sections[key], child);
      else if (key === 'value' && ['party-location', 'npc-location'].includes(value.type)) result[key] = reference('locations', child);
      else if (key === 'value' && adapter.version === 39 && ['party-area', 'npc-area'].includes(value.type)) result[key] = reference('areas', child);
      else if (key === 'value' && ['player-traits', 'npc-traits'].includes(value.type)) result[key] = Array.isArray(child) ? child.map(v => reference('traits', v)) : reference('traits', child);
      else if (key === 'variable' && ['trait', 'skill'].includes(value.type)) result[key] = reference(value.type === 'trait' ? 'traits' : 'skills', child);
      else result[key] = translate(child);
    }
    return result;
  };
  const normalize = (raw, type, name) => {
    if (raw === undefined) return undefined;
    const data = readData(raw, type);
    if (!data.name && type !== 'NarrativeEvent') data.name = name;
    const translated = translate(data);
    if (type === 'NPC' && translated.type) translated.type = reference('npcTypes', translated.type);
    return translated;
  };
  const plan = planUpdate(base, target, rules);
  // Reserve IDs before applying records, so cross-references also resolve to new runtime entities.
  const reserved = new Map();
  for (const item of plan.entries) if (TYPES[item.section] && item.target && !item.base && !getIndex(item.section).has(item.name)) {
    const id = allocate(); reserved.set(`${item.section}\0${item.name}`, id);
    refMaps[item.section].set(item.target.key, id); refMaps[item.section].set(item.name, id);
  }
  const targetAreaOwners = new Map();
  for (const item of plan.entries.filter(i => i.section === 'locations' && i.target)) {
    const location = readData(entryValue(files, 'target', item.target), 'Location');
    const owner = reference('locations', item.target.key);
    for (const area of Object.keys(location?.areas || {})) targetAreaOwners.set(reference('areas', area), owner);
  }
  const putNew = (section, name, data, raw, owner) => {
    const id = reserved.get(`${section}\0${name}`) || allocate(), type = TYPES[section];
    const record = { id, components: {} };
    if (raw?.components?.Template || section === 'triggerDefinitions') record.components.Template = {};
    if (raw?.components?.Order) record.components.Order = clone(raw.components.Order);
    if (type === 'NPC') { data.status ??= ''; data.portraitUrlSource ??= 'initialGameState'; }
    if (type === 'Quest') { data.status ??= 'hidden'; data.creationTick ??= 0; }
    if (type === 'NarrativeEvent') { data.status = 'inactive'; data.turnsActive = 0; data.originId = name; }
    if (type === 'QuestTrigger') data.originId ??= name;
    if (type === 'Area' && adapter.version === 39) {
      owner ||= targetAreaOwners.get(id) || targetAreaOwners.get(name);
      if (!owner) { report.blocked.push(`Cannot confirm the v39 parent location for new area ${name}. Output is blocked.`); return; }
      data.parentLocation = owner;
    }
    writeData(record, type, data, adapter);
    output[`entities.${section}`] ??= {};
    output[`entities.${section}`][id] = record;
    getIndex(section).set(name, { id, record });
    refMaps[section].set(name, id);
    if (PARTY_TYPES[section]) for (const party of parties(output)) { party[section] ??= {}; party[section][id] = true; }
    add(section, 'added', name, 'Added new release content.');
    return id;
  };

  function applyEntry(item, rawBase = entryValue(files, 'base', item.base), rawTarget = entryValue(files, 'target', item.target), areaOwner) {
    const { section, name } = item, type = TYPES[section];
    if (!type) {
      const current = output[section] || {}, b = rawBase, t = rawTarget;
      const next = mergeFields(b, current[name], t, { conflict: conflictFor(section, name) });
      if (!equal(current[name], next)) {
        output[section] ??= {};
        if (next === undefined) delete output[section][name]; else output[section][name] = next;
        add(section, b === undefined ? 'added' : t === undefined ? 'removed' : 'updated', name, 'Merged world setting.');
      }
      return;
    }
    const found = getIndex(section).get(name) || (item.base && collection(output, section)[item.base.key] ?
      { id: item.base.key, record: collection(output, section)[item.base.key] } : undefined);
    let b = normalize(rawBase, type, name), t = normalize(rawTarget, type, name);
    if (type === 'Location') {
      // Older release files embed Area definitions. Convert them to separate entities and ownership refs.
      const ba = b?.areas, ta = t?.areas;
      for (const area of new Set([...Object.keys(ba || {}), ...Object.keys(ta || {})])) {
        if (object(ba?.[area]) || object(ta?.[area])) applyEntry({ section: 'areas', name: area },
          object(ba?.[area]) ? { name: area, ...ba[area] } : undefined,
          object(ta?.[area]) ? { name: area, ...ta[area] } : undefined, found?.id);
      }
      for (const data of [b, t]) if (data?.areas) data.areas = Object.fromEntries(Object.keys(data.areas).map(k => [reference('areas', k), true]));
    }
    if (!found) {
      if (b !== undefined || !t) { if (t) add(section, 'kept', name, 'Absent from the save; kept absent.'); return; }
      if (type === 'Location' && t.areas) {
        const owners = areaOwners();
        for (const area of Object.keys(t.areas)) if (owners.has(area)) {
          needsNew(section, name, `Area ${area} cannot move into a new location.`); delete t.areas[area];
        }
      }
      putNew(section, name, t, rawTarget, areaOwner); return;
    }
    const ours = readData(found.record, type, adapter.version);
    if (b === undefined && t !== undefined) {
      add(section, 'kept', name, 'New release entry collides with an entry already in the save; kept the save entry.');
      conflictFor(section, name)('', 'Both the save and release introduced this entry independently. Kept the save entry.'); return;
    }
    if (type === 'Area' && adapter.version === 39 && t) {
      const desiredOwner = targetAreaOwners.get(found.id) || targetAreaOwners.get(name);
      if (desiredOwner && ours.parentLocation && desiredOwner !== ours.parentLocation) needsNew(section, name, 'Area ownership was kept.');
    }
    if (!t) {
      if (!PARTY_TYPES[section]) { needsNew(section, name, 'Protected world entity was kept instead of being deleted.'); return; }
      const runtime = runtimeFields[type] || new Set();
      const authoredOurs = Object.fromEntries(Object.entries(ours).filter(([k]) => !runtime.has(k)));
      const authoredBase = Object.fromEntries(Object.entries(b || {}).filter(([k]) => !runtime.has(k)));
      if (!equal(authoredOurs, authoredBase) || [...runtime].some(k => own(ours, k) && !equal(ours[k], b?.[k]))) {
        add(section, 'kept', name, 'Removed upstream; kept because the save changed it.');
        conflictFor(section, name)('', 'Removed upstream; kept the played entry.'); return;
      }
      delete output[`entities.${section}`][found.id]; getIndex(section).delete(name);
      for (const party of parties(output)) delete party[section]?.[found.id];
      add(section, 'removed', name, 'Removed unchanged content retired by the release.'); return;
    }
    if (t.name && ours.name && t.name !== ours.name) {
      needsNew(section, name, 'Protected entity name was kept.'); t.name = ours.name;
    }
    if (type === 'Area' && ours.parentLocation && t.parentLocation && ours.parentLocation !== t.parentLocation) {
      needsNew(section, name, 'Area ownership was kept.'); t.parentLocation = ours.parentLocation;
    }
    if (type === 'Region' && adapter.version === 39 && adapter.revision === 3) {
      if (!equal(b?.x, t.x) || !equal(b?.y, t.y)) needsNew(section, name, 'Alpha region coordinates are engine-managed; kept the save placement.');
      delete t.x; delete t.y;
      if (b) { delete b.x; delete b.y; }
    }
    if (type === 'Location' && t.areas) {
      const existingOwners = areaOwners();
      const safe = { ...(ours.areas || {}) };
      for (const area of Object.keys(t.areas)) {
        if (existingOwners.has(area) && existingOwners.get(area) !== found.id) needsNew(section, name, `Area ${area} cannot move between locations.`);
        else safe[area] = true;
      }
      // Keep all existing ownerships, including ones removed upstream.
      if (Object.keys(ours.areas || {}).some(k => !own(t.areas, k))) needsNew(section, name, 'Existing area ownerships were kept.');
      t.areas = safe;
    }
    const next = mergeFields(b, ours, t, { runtime: runtimeFields[type], authored: true, conflict: conflictFor(section, name) });
    // Runtime values must survive even when the entire entry was otherwise pristine.
    for (const key of runtimeFields[type] || []) if (own(ours, key)) next[key] = clone(ours[key]);
    if (!equal(ours, next)) { writeData(found.record, type, next, adapter); add(section, 'updated', name, 'Updated authored fields; kept play state.'); }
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
        if (!equal(strip(ours), strip(b))) {
          add('Trigger', 'kept', item.name, 'Kept a trigger changed during play.');
          conflictFor('Trigger', item.name)('', 'Runtime trigger differs from BASE; kept it.'); continue;
        }
        if (!t) {
          delete party.triggers[id];
          // Only delete the runtime record after every owner has detached it.
          if (!parties(output).some(p => own(p.triggers, id))) delete output['entities.Trigger'][id];
          add('Trigger', 'removed', item.name, 'Removed an unchanged retired trigger.');
        } else {
          const next = clone(t);
          if (own(ours, 'definitionId')) next.definitionId = ours.definitionId;
          record.components.Trigger = next;
          add('Trigger', 'updated', item.name, 'Updated a pristine runtime trigger.');
        }
      }
      if (!t || b || attached.length) continue; // Never restore a BASE trigger absent after play.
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
      output['entities.Trigger'][id] = { id, components: { Trigger: clone(t) } };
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
    const next = mergeFields(b, output[section], t, { conflict: conflictFor(section, section) });
    if (!equal(next, output[section])) {
      if (next === undefined) delete output[section]; else output[section] = next;
      add(section, 'updated', section, 'Merged top-level world settings.');
    }
  }
  validateTriggers(output, report);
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
