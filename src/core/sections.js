import { equal, restoreShape } from './json.js';

// Where each save section lives in the 2.67.3 State Editor (the Studio-style file tree, December 15, 2026). Every label
// was read from the live in-game tree, and each file's JSON view holds exactly that section's value. A section without
// an entry here has no file of its own in the tree.
export const EDITOR_PATHS = {
  roomSettings: 'Room Setup › Room Settings', gameModes: 'Room Setup › Game Modes',
  storySettings: 'Story › Story Overview', narratorStyle: 'Story › Narrator Style', worldLore: 'Story › World Lore',
  realms: 'Map › Realms', regions: 'Map › Regions', locations: 'Map › Locations', areas: 'Map › Areas',
  regionArchetypes: 'Map › Advanced › Region Archetypes', locationArchetypes: 'Map › Advanced › Location Archetypes',
  locationSettings: 'Map › Advanced › Location Settings',
  npcs: 'Characters › NPCs › World NPCs', otherSettings: 'Characters › NPCs › NPC Settings',
  npcTypes: 'Characters › NPCs › NPC Settings › NPC Types', factions: 'Characters › NPCs › NPC Settings › Factions',
  characters: 'Characters › Live Characters', nameFilterSettings: 'Characters › Name Filter Settings',
  itemTypes: 'Items › Premade Items', itemSettings: 'Items › Item Settings',
  attributeSettings: 'Mechanics › Attributes', abilities: 'Mechanics › Abilities', skills: 'Mechanics › Skills',
  resourceSettings: 'Mechanics › Resources', traitCategories: 'Mechanics › Traits › Trait Categories',
  traits: 'Mechanics › Traits › Traits', successLevelSettings: 'Mechanics › Success Levels',
  progressionSettings: 'Mechanics › Advanced › Level Progression', endGame: 'Mechanics › Advanced › End of Game Rules',
  triggerDefinitions: 'Mechanics › Advanced › Trigger Definitions',
  relationshipStages: 'Mechanics › Advanced › Relationship Stages', death: 'Mechanics › Advanced › Death Rules',
  combatSettings: 'Mechanics › Advanced › Combat Settings', tipSettings: 'Mechanics › Advanced › Tip Settings',
  worldVoices: 'Audio › Voices', gameplayMusicSettings: 'Audio › Music',
};

// The party record is not one file: its parts are spread over the tree. The rest of it (engineState, uiState,
// systemResults, turnData, gameSettings, partyConfig, arcs, objectives) has no file and can't be pasted on its own.
export const PARTY_PATHS = {
  partyState: 'Party State', quests: 'Story › Quests', narrativeEvents: 'Story › Narrative Events',
  triggers: 'Mechanics › Advanced › Triggers', triggerWritable: 'Mechanics › Advanced › Trigger Writable',
  questTriggers: 'Mechanics › Advanced › Quest Triggers',
};

// State Editor sections are top-level values, not wrapped All Sections objects.
export function changedSections(before, after) {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter(name => !equal(before[name], after[name]));
}

// The pieces a player pastes back, as {name, path, value}: `path` is the State Editor file to open (null when the
// tree has no file for it). Studio-style id-table saves have no per-collection sections (whole save only). 2.67 (39/9)
// saves are compared in their own State Editor layout, and a changed party is split into the files it is shown as.
export function exportSections(before, after, shape) {
  return allSections(before, after, shape).filter(section => section.changed).map(({ changed, ...rest }) => rest);
}

// Every State Editor file of the updated save, changed or not, as {name, path, value, changed}, so a player can copy
// any section on its own. Pasting an unchanged file back is harmless (the editor reports no changes for it).
export function allSections(before, after, shape) {
  if (shape?.byId) return [];
  const names = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])];
  // Older layouts have no State Editor file per section any more, so only their changed sections are listed.
  if (!shape?.projection) return changedSections(before, after).map(name => ({ name, path: null, value: after[name], changed: true }));
  const a = restoreShape(before, shape), b = restoreShape(after, shape), out = [];
  for (const name of names(a, b)) {
    if (!(name in b)) continue;
    if (name !== 'parties' || !a.parties || !b.parties) {
      out.push({ name, path: EDITOR_PATHS[name] ?? null, value: b[name], changed: !equal(a[name], b[name]) }); continue;
    }
    for (const id of Object.keys(b.parties)) {
      const pa = a.parties[id] ?? {}, pb = b.parties[id] ?? {};
      for (const key of Object.keys(pb)) {
        out.push({ name: `parties.${id}.${key}`, path: PARTY_PATHS[key] ?? null, value: pb[key], changed: !equal(pa[key], pb[key]) });
      }
    }
  }
  return out;
}
