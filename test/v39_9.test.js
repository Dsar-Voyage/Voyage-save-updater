import test from 'node:test';
import assert from 'node:assert/strict';
import { adapterFor } from '../src/core/adapters.js';

test('a 39/9 save (production format of 2026-12-15) is refused with a plain message and no changes', () => {
  assert.throws(() => adapterFor({ heroesVersion: 39, compatibilityRevision: 9, 'entities.parties': {} }),
    /new save format \(version 39, revision 9\).*No changes were made/);
});
