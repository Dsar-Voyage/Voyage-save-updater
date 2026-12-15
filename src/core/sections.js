import { equal, restoreShape } from './json.js';

// State Editor sections are top-level values, not wrapped All Sections objects.
export function changedSections(before, after) {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter(name => !equal(before[name], after[name]));
}

// The sections a player pastes back, as {name, value}. Studio-style id-table saves have no per-collection sections
// (whole save only). 2.67 (39/9) saves are compared in their own State Editor layout ("parties", "regions", ...).
export function exportSections(before, after, shape) {
  if (shape?.byId) return [];
  if (shape?.projection) {
    const a = restoreShape(before, shape), b = restoreShape(after, shape);
    return changedSections(a, b).map(name => ({ name, value: b[name] }));
  }
  return changedSections(before, after).map(name => ({ name, value: after[name] }));
}
