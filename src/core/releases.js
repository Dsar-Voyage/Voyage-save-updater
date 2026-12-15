import { clone, hash, own } from './json.js';
import { logicalSection, TYPES, indexCollection, readData, collection, parties } from './adapters.js';
import { releaseVersion } from './v39.js';

export const META = new Set(['heroesVersion', 'compatibilityRevision', 'mods']);
export function manifestIndex(manifest) {
  const result = new Map();
  for (const [sourceSection, entries] of Object.entries(manifest.entries)) {
    const section = logicalSection(sourceSection);
    for (const [key, info] of Object.entries(entries)) {
      const name = section === 'narrativeEvents' ? key : info.name || key;
      result.set(`${section}\0${key}`, { ...info, section, sourceSection, key, name });
    }
  }
  return result;
}

// Only changed files are requested. Target loader entries are also needed to refresh the read-only tables.
export function planUpdate(base, target, rules) {
  const before = manifestIndex(base), after = manifestIndex(target), entries = [], requests = new Map();
  const request = (side, descriptor) => {
    const path = `entries/${descriptor.sourceSection}/${descriptor.file}`;
    requests.set(`${side}:${path}`, { side, path, sha: descriptor.sha });
  };
  const pairs = [], matched = new Set();
  for (const [id, t] of after) {
    let b = before.get(id);
    if (!b) {
      const candidates = [...before.values()].filter(d => d.section === t.section && d.name === t.name && !matched.has(d) && !after.has(`${d.section}\0${d.key}`));
      if (candidates.length === 1) b = candidates[0];
    }
    if (b) matched.add(b);
    pairs.push([b, t]);
  }
  for (const b of before.values()) if (!matched.has(b)) pairs.push([b, undefined]);
  for (const [b, t] of pairs) {
    if (b?.sha === t?.sha) continue;
    if (b) request('base', b);
    if (t) request('target', t);
    entries.push({ section: (t || b).section, name: b?.name || t.name, base: b, target: t });
  }
  const settings = [];
  for (const section of new Set([...Object.keys(base.sections), ...Object.keys(target.sections)])) {
    if (META.has(section)) continue;
    if (base.sections[section] === target.sections[section]) continue;
    const wholeEntity = TYPES[logicalSection(section)] &&
      ((!own(base.entries, section) && own(base.sections, section)) || (!own(target.entries, section) && own(target.sections, section)));
    if (!wholeEntity && (own(base.entries, section) || own(target.entries, section))) continue;
    settings.push(section);
    for (const [side, manifest] of [['base', base], ['target', target]]) if (own(manifest.sections, section)) {
      if (wholeEntity && own(manifest.entries, section)) continue;
      const path = `sections/${section}.json`;
      requests.set(`${side}:${path}`, { side, path, sha: manifest.sections[section], section: true });
    }
  }
  // A v39 release keeps area ownership on the areas (Area.parentLocation), not in the location: a side whose locations
  // or areas changed also needs its whole areas section to rebuild the v38 Location.areas map (see v39.js downRelease).
  for (const [side, manifest] of [['base', base], ['target', target]]) {
    if (!(releaseVersion(manifest) >= 39) || !own(manifest.sections, 'areas')) continue;
    if (!entries.some(e => ['locations', 'areas'].includes(e.section) && e[side])) continue;
    requests.set(`${side}:sections/areas.json`, { side, path: 'sections/areas.json', sha: manifest.sections.areas, section: true });
  }
  for (const t of after.values()) if (t.section === 'triggerDefinitions' &&
      rules.loaderTriggers.some(pattern => new RegExp(pattern).test(t.name))) request('target', t);
  return { entries, settings, requests: [...requests.values()] };
}

export function entryValue(files, side, descriptor) {
  if (!descriptor) return undefined;
  if (own(descriptor, 'inline')) return descriptor.inline;
  return files[`${side}:entries/${descriptor.sourceSection}/${descriptor.file}`]?.[descriptor.key];
}

export async function detectRelease(save, adapter, releases, manifests, progress = () => {}) {
  const definitions = indexCollection(save, 'triggerDefinitions', adapter.version);
  const runtime = new Map();
  const active = new Set(parties(save).flatMap(p => Object.keys(p.triggers)));
  for (const [id, record] of Object.entries(collection(save, 'Trigger'))) {
    const data = record.components?.Trigger;
    if (data && active.has(id)) runtime.set(data.name, data);
  }
  // 39/9 State Editor saves have no place names (see v39.js); the id stands in for the name there.
  const locationNames = new Map(Object.entries(collection(save, 'locations')).map(([id, r]) =>
    [id, readData(r, 'Location', adapter.version).name ?? id]));
  const areaNames = new Map(adapter.version === 39 && !adapter.projection ? Object.entries(collection(save, 'areas')).map(([id, r]) =>
    [id, readData(r, 'Area', adapter.version).name ?? id]) : []);
  const normalizedHashes = new Map();
  const results = [];
  for (let i = 0; i < releases.length; i++) {
    const release = releases[i], manifest = manifests[i];
    const sourceIds = new Map(Object.entries(manifest.entries.locations || {}).map(([id, d]) => [d.name, id]));
    let matched = 0, compared = 0;
    for (const [key, descriptor] of Object.entries(manifest.entries.triggerDefinitions || {})) {
      const recipe = release.triggerRecipes[key];
      const name = descriptor.name || key;
      // Runtime copies reveal mixed or player-edited scripts; template copies provide extra evidence.
      const candidates = [runtime.get(name), definitions.get(name)?.record.components?.TriggerDefinition].filter(Boolean);
      if (!candidates.length) continue;
      compared++;
      let found = false;
      for (const value of candidates) {
        const data = {};
        for (const field of recipe.fields) if (own(value, field)) data[field] = clone(value[field]);
        // Typed locations are IDs in saves. Scripts and prose remain untouched.
        normalizeTypedLocations(data, locationNames, sourceIds, areaNames);
        const entry = recipe.envelope ? { ...clone(recipe.envelope),
          components: { ...clone(recipe.envelope.components), TriggerDefinition: data } } : data;
        const cacheKey = JSON.stringify([entry, recipe.numbers]);
        let sha = normalizedHashes.get(cacheKey);
        if (!sha) { sha = await hash(entry, recipe.numbers); normalizedHashes.set(cacheKey, sha); }
        if (sha === descriptor.sha) { found = true; break; }
      }
      if (found) matched++;
    }
    results.push({ label: release.label, matched, compared, rate: compared ? matched / compared : 0 });
    progress(`Fingerprinting release ${release.label}`, (i + 1) / releases.length);
  }
  // A release re-read in a newer layout (catalog sameContentAs, e.g. 12.14-v39) holds the same content as its original:
  // the two are one candidate. Among them the one in the save's own layout version is preferred, then the later one.
  const release = label => releases.find(r => r.label === label);
  const group = label => release(label)?.sameContentAs ?? label;
  const sameLayout = label => release(label)?.heroesVersion === adapter.version ? 1 : 0;
  for (const result of results) {
    const same = results.filter(r => r !== result && group(r.label) === group(result.label)).map(r => r.label);
    if (same.length) result.sameContentAs = same;
  }
  results.sort((a, b) => b.rate - a.rate || b.compared - a.compared ||
    (group(a.label) === group(b.label) ? sameLayout(b.label) - sameLayout(a.label) : 0) ||
    releases.findIndex(r => r.label === b.label) - releases.findIndex(r => r.label === a.label));
  const best = results[0], runner = results.find(r => group(r.label) !== group(best.label));
  const confident = best.compared >= 10 && best.rate >= 0.8 && (!runner || best.rate - runner.rate >= 0.015);
  return { best, results, confident, reason: confident ? 'Strong content match.' :
    'Low confidence or several releases match closely. Choose the release your save started on before continuing.' };
}

function normalizeTypedLocations(value, names, sourceIds, areas) {
  if (!value || typeof value !== 'object') return;
  if (value.type === 'party-location' || value.type === 'npc-location') {
    if (names.has(value.value)) value.value = sourceIds.get(names.get(value.value)) || names.get(value.value);
  }
  if (value.type === 'npc-placement' && names.has(value.location)) value.location = sourceIds.get(names.get(value.location)) || names.get(value.location);
  if (['party-area', 'npc-area'].includes(value.type) && areas.has(value.value)) value.value = areas.get(value.value);
  if (value.type === 'npc-placement' && areas.has(value.area)) value.area = areas.get(value.area);
  for (const [key, child] of Object.entries(value)) if (key !== 'script') normalizeTypedLocations(child, names, sourceIds, areas);
}
