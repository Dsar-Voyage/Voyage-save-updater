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
export function parseSave(text) {
  const save = JSON.parse(text.replace(/^\uFEFF/, ''));
  if (!object(save)) throw new Error('Paste the All Sections JSON object from the State Editor.');
  return save;
}
export const serialize = save => JSON.stringify(save, null, 2);
