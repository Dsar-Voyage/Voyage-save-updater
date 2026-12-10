import { equal, object } from './json.js';

// Extract JSON literals only. Never eval/new Function a release script or run it in the worker.
export function loaderTables(triggers, rules) {
  const tables = {}, chunks = new Map(), warnings = [];
  for (const [name, data] of Object.entries(triggers)) {
    if (!rules.loaderTriggers.some(p => new RegExp(p).test(name))) continue;
    const script = data.script || '', start = script.indexOf('const D='), end = script.indexOf(';let changed', start);
    if (start < 0 || end < 0) { warnings.push(`Could not read loader ${name}; its storage was kept.`); continue; }
    let literal;
    try { literal = JSON.parse(script.slice(start + 8, end)); }
    catch { warnings.push(`Could not read JSON tables in ${name}; its storage was kept.`); continue; }
    if (object(literal)) Object.assign(tables, literal);
    else if (Array.isArray(literal)) for (const row of literal) {
      const [id, offset, length, text] = row;
      if (typeof id !== 'string' || !Number.isSafeInteger(offset) || !Number.isSafeInteger(length) ||
          offset < 0 || length < 0 || length > 30_000_000 || typeof text !== 'string' || offset + text.length > length) {
        warnings.push(`Invalid event chunk in ${name}; storage was kept.`); continue;
      }
      if (!chunks.has(id)) chunks.set(id, { length, parts: [] });
      chunks.get(id).parts.push([offset, text, length]);
    }
  }
  for (const [id, { length, parts }] of chunks) {
    parts.sort((a, b) => a[0] - b[0]);
    let text = '', valid = true;
    for (const [offset, part, size] of parts) {
      if (offset !== text.length || size !== length) { valid = false; break; }
      text += part;
    }
    if (valid && text.length === length) tables[(rules.eventChunkPrefix || 'L_ev_') + id] = text;
    else warnings.push(`Incomplete event table ${id}; storage was kept.`);
  }
  return { tables, warnings };
}

export function refreshStorage(storage, tables, rules) {
  const changed = [];
  for (const [key, value] of Object.entries(tables)) {
    if (!rules.readOnlyStorage.some(p => new RegExp(p).test(key))) continue;
    // Lazy events are only refreshed once materialized. Pack tables can be introduced by new loaders.
    if (key.startsWith(rules.eventChunkPrefix || 'L_ev_') && !Object.hasOwn(storage, key)) continue;
    if (!equal(storage[key], value)) { storage[key] = value; changed.push(key); }
  }
  return changed;
}
