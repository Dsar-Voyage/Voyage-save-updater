import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSave, saveShape, restoreShape, serialize } from '../src/core/json.js';
import { adapterFor } from '../src/core/adapters.js';

const party = { party001: { id: 'party001', components: { Party: { triggers: {} } } } };
const flat = { heroesVersion: 38, compatibilityRevision: 7, 'entities.parties': party, 'entities.npcs': { A: { id: 'A', components: {} } }, story: 1 };

test('flat All Sections save is read unchanged', () => {
  const s = parseSave(JSON.stringify(flat));
  assert.deepEqual(s, flat); adapterFor(s);
  assert.deepEqual(restoreShape(s, saveShape.get(s)), flat);
});
test('nested entities layout is read flat and written back nested', () => {
  const nested = { heroesVersion: 38, compatibilityRevision: 7, entities: { parties: party, npcs: flat['entities.npcs'] }, story: 1 };
  const s = parseSave(JSON.stringify(nested));
  assert.deepEqual(s['entities.parties'], party); adapterFor(s);
  assert.deepEqual(JSON.parse(serialize(restoreShape(s, saveShape.get(s)))), nested);
});
test('wrapped save and entities.Party key are accepted and restored', () => {
  const wrapped = { data: { heroesVersion: 38, compatibilityRevision: 7, 'entities.Party': party, story: 1 } };
  const s = parseSave(JSON.stringify(wrapped));
  adapterFor(s);
  assert.deepEqual(restoreShape(s, saveShape.get(s)), wrapped);
});
test('missing parties error names the entity keys found', () => {
  const s = parseSave(JSON.stringify({ heroesVersion: 38, compatibilityRevision: 7, 'entities.npcs': {} }));
  assert.throws(() => adapterFor(s), /Entity keys found: entities\.npcs/);
});
test('sections stored as JSON strings are read as objects and written back as strings', () => {
  const stringy = { heroesVersion: 38, compatibilityRevision: 7, 'entities.parties': JSON.stringify(party), story: 1 };
  const s = parseSave(JSON.stringify(stringy));
  adapterFor(s);
  assert.deepEqual(restoreShape(s, saveShape.get(s)), stringy);
});
