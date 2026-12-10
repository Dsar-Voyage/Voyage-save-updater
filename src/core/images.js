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
