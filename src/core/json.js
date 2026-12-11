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
    if (typeof v === 'string' && /^\s*[{[]/.test(v) && (k.startsWith('entities') || k === 'entities')) {
      try { const parsed = JSON.parse(v); if (object(parsed)) { save[k] = parsed; shape.stringKeys.push(k); } } catch { /* keep the string */ }
    }
  }
  if (object(save.entities) && !Object.keys(save).some(k => k.startsWith('entities.'))) {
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
export function restoreShape(save, shape) {
  if (!shape) return save;
  let out = save;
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
  if (!object(raw)) throw new Error('Paste the All Sections JSON object from the State Editor.');
  const { save, shape } = normalizeSave(raw);
  if (!object(save)) throw new Error('Paste the All Sections JSON object from the State Editor.');
  saveShape.set(save, shape);
  return save;
}
export const serialize = save => JSON.stringify(save, null, 2);
