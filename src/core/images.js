import { clone, object } from './json.js';

// Match a field's complete value, never links embedded in prose or script text.
export const isImageUrl = value => typeof value === 'string' &&
  /^https?:\/\/(?:images\.aidungeon\.com|latitude-standard-pull-zone-1\.b-cdn\.net)(?:[/?#:]|$)\S*$/i.test(value);

export function imageUrls(value, urls = new Set()) {
  if (isImageUrl(value)) urls.add(value);
  else if (value && typeof value === 'object') for (const [key, child] of Object.entries(value)) {
    if (key !== 'script') imageUrls(child, urls);
  }
  return urls;
}

export function preserveImageLinks(before, after, allowed, kept = () => {}) {
  if (isImageUrl(before)) {
    if (before !== after) kept();
    return before;
  }
  if (isImageUrl(after) && !allowed.has(after)) { kept(); return before; }
  if (Array.isArray(after) || after === undefined && Array.isArray(before)) {
    const result = [];
    for (let i = 0; i < Math.max(before?.length || 0, after?.length || 0); i++) {
      const next = preserveImageLinks(before?.[i], after?.[i], allowed, kept);
      // A removed effect/image descriptor needs its complete shape, including its
      // discriminator, rather than a fragment containing only the retained URL.
      if (next !== undefined) result.push(after?.[i] === undefined && object(before?.[i]) ? clone(before[i]) : next);
    }
    return after === undefined && !result.length ? undefined : result;
  }
  if (object(after) || after === undefined && object(before)) {
    const result = { ...after };
    for (const key of new Set([...Object.keys(after || {}), ...Object.keys(object(before) ? before : {})])) {
      if (key === 'script') continue;
      const next = preserveImageLinks(before?.[key], after?.[key], allowed, kept);
      if (next === undefined) delete result[key]; else result[key] = next;
    }
    return after === undefined && !Object.keys(result).length ? undefined : result;
  }
  return after;
}

// The same stored image is spelled several ways: a full CDN link, or the server's short forms ("uploads/<uid>/<file>",
// "legacy/uploads/<uid>/<file>", "legacy/<kind>/<file>"). A v39 world read returns full links where the v38 release
// had short ones (Marvel-DC 12.14 -> 12.14-v39). imageKey gives every spelling of one image the same key.
export function imageKey(value) {
  if (typeof value !== 'string') return null;
  let m = /user_content\/(\d+)\/images\/uploads\/([^/?#\s]+)$/.exec(value) || /^(?:legacy\/)?uploads\/(\d+)\/([^/?#\s]+)$/.exec(value);
  if (m) return `uploads/${m[1]}/${m[2]}`;
  m = /generated_content\/\d+\/images\/([a-z_]+)\/([^/?#\s]+)$/.exec(value) || /^legacy\/([a-z_]+)\/([^/?#\s]+)$/.exec(value);
  return m ? `${m[1]}/${m[2]}` : null;
}

// target with every image link that names the same image as base at the same place spelled as in base.
export function alignImageSpelling(base, target) {
  if (typeof base === 'string' && typeof target === 'string') {
    const key = imageKey(base);
    return key && base !== target && key === imageKey(target) ? base : target;
  }
  if (Array.isArray(base) && Array.isArray(target)) return target.map((child, i) => alignImageSpelling(base[i], child));
  if (object(base) && object(target)) {
    let changed = false;
    const out = {};
    for (const [key, child] of Object.entries(target)) {
      out[key] = key === 'script' ? child : alignImageSpelling(base[key], child);
      if (out[key] !== child) changed = true;
    }
    return changed ? out : target;
  }
  return target;
}
