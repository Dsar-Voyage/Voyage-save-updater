import { sha256, sourceValue } from './core/json.js';

export function pinnedUrl(world, release, path) {
  if (!/^https:\/\/raw\.githubusercontent\.com\/Dsar-Voyage\/[A-Za-z0-9_-]+\/$/.test(world.rawBaseUrl) ||
      !/^[a-f0-9]{40}$/.test(release.commit) || !/^(entries|sections|releases)\/.+\.json$/.test(path) ||
      path.split('/').some(part => part === '..' || part === '.') || /[\\?#\x00-\x1f]/.test(path)) {
    throw new Error('Rejected an unpinned or unexpected release URL.');
  }
  return world.rawBaseUrl + release.commit + '/' + path.split('/').map(encodeURIComponent).join('/');
}

export async function mapLimit(items, limit, run) {
  const result = new Array(items.length);
  let index = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) { const i = index++; result[i] = await run(items[i], i); }
  }));
  return result;
}

function openCache() {
  if (!globalThis.indexedDB) return Promise.resolve(null);
  return new Promise(resolve => {
    const request = indexedDB.open('voyage-public-releases', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('files');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null); // Private browsing and quota restrictions are nonfatal.
    request.onblocked = () => resolve(null);
  });
}
const cache = openCache();
async function readCache(url) {
  try {
    const db = await cache;
    if (!db) return;
    return await new Promise(resolve => {
      const request = db.transaction('files').objectStore('files').get(url);
      request.onsuccess = () => resolve(request.result); request.onerror = () => resolve();
    });
  } catch { return undefined; }
}
async function writeCache(url, text) {
  try {
    const db = await cache;
    if (!db) return;
    await new Promise(resolve => {
      const transaction = db.transaction('files', 'readwrite');
      transaction.objectStore('files').put(text, url);
      transaction.oncomplete = transaction.onerror = transaction.onabort = () => resolve();
    });
  } catch { /* The update still works without a cache. Only public release files are cached. */ }
}

export async function fetchPinned(world, release, path, expected, { entryKey, raw = false } = {}) {
  const url = pinnedUrl(world, release, path);
  const verify = async text => {
    const digest = await sha256(raw ? text : sourceValue(text, entryKey));
    if (digest !== expected) throw new Error(`Integrity check failed for ${path}. Try again after clearing this site's public release cache.`);
    return JSON.parse(text);
  };
  const cached = await readCache(url);
  if (cached) {
    try { return await verify(cached); } catch { /* Redownload a corrupt or old cache value. */ }
  }
  let response;
  try { response = await fetch(url, { credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(60000) }); }
  catch { throw new Error(`Could not read public release file ${path}. Check your connection and try again. Your save has not been uploaded.`); }
  if (!response.ok) throw new Error(`Public release file unavailable (${response.status}): ${path}.`);
  const text = await response.text(), data = await verify(text);
  await writeCache(url, text);
  return data;
}
