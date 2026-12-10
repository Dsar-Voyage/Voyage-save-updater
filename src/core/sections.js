import { equal } from './json.js';

// State Editor sections are top-level values, not wrapped All Sections objects.
export function changedSections(before, after) {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter(name => !equal(before[name], after[name]));
}
