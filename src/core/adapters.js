import { clone, object } from './json.js';
import { isProjection } from './v39.js';

export const TYPES = {
  realms: 'Realm', regions: 'Region', locations: 'Location', areas: 'Area', factions: 'Faction',
  npcs: 'NPC', worldLore: 'WorldLore', itemTypes: 'ItemDefinition', npcTypes: 'NPCType',
  resourceSettings: 'Resource', skills: 'Skill', abilities: 'Ability', storyStarts: 'StoryStart',
  gameModes: 'GameMode', traits: 'Trait', traitCategories: 'TraitCategory',
  premadeCharacters: 'PremadeCharacter', quests: 'Quest', questTriggers: 'QuestTrigger',
  triggerDefinitions: 'TriggerDefinition', narrativeEvents: 'NarrativeEvent', worldVoices: 'WorldVoice',
  arcs: 'Arc', objectives: 'Objective',
};
export const logicalSection = section => section.replace(/^parties\./, '').replace(/^resources$/, 'resourceSettings');
export const runtimeFields = {
  NPC: new Set(['currentLocation', 'currentArea', 'status', 'level', 'hpCurrent', 'hpMax', 'health', 'maxHealth',
    'stamina', 'resources', 'relationships', 'relationship', 'relationshipStage', 'inventory', 'experience',
    'portraitUrlSource', 'gameTick', 'lastUsedTick']),
  Quest: new Set(['status', 'creationTick', 'completedTick', 'progress', 'objectives', 'contentOrigin', 'originId']),
  NarrativeEvent: new Set(['status', 'turnsActive', 'originId']),
  WorldLore: new Set(['type', 'gameTick', 'lastUsedTick']),
  Trigger: new Set(['definitionId']),
  QuestTrigger: new Set(['originId', 'generatedFor']),
  Arc: new Set(['status', 'progress', 'creationTick', 'completedTick']),
  Objective: new Set(['status', 'progress', 'creationTick', 'completedTick']),
};
const splitTypes = new Set(['Realm', 'Region', 'Location', 'Area', 'Faction']);
const rev14Types = new Set(['Quest', 'StoryStart', 'NPCType', 'GameMode', 'Ability', 'Trait', 'TriggerDefinition', 'QuestTrigger']);
const companions = {
  name: ['Name', 'name'], basicInfo: ['Description', 'text'], description: ['Description', 'text'],
  hiddenInfo: ['Secrets', 'text'], initialKnown: ['Discovery', 'initialKnown'], hidden: ['Discovery', 'hidden'],
  images: ['SceneImages'], factions: ['FactionPresence', 'factionIds'], paths: ['PlacePaths', 'placeIds'],
  npcLevelRange: ['NPCLevelRange'], visualTags: ['VisualTags', 'tags'], radius: ['CircleCollider2D', 'radius'],
  complexityType: ['DetailGeneration', 'complexityType'], detailType: ['DetailGeneration', 'detailType'],
};

export function adapterFor(save) {
  const version = save.heroesVersion, revision = save.compatibilityRevision;
  if (!((version === 38 && revision === 7) || (version === 39 && ([3, 4, 9, 14].includes(revision) || (revision >= 16 && revision <= 20) || revision === 24 || revision === 25)))) {
    throw new Error(`Unsupported save format: heroesVersion ${version}, compatibilityRevision ${revision}. Supported: 39/14 (live since December 17, 2026), 39/9 (Voyage 2.67, December 15, 2026), 39/24 and 39/25, 39/16 to 39/20 (alpha, December 2026), 38/7, 39/4 (beta), 39/3 (alpha). No changes were made.`);
  }
  if (!object(save['entities.parties']) || !Object.keys(save['entities.parties']).length) {
    const keys = Object.keys(save).filter(k => k.startsWith('entities') || /part/i.test(k)).slice(0, 12);
    throw new Error('This is not a whole game state save (the State Editor’s Download whole game state JSON): entities.parties is missing or empty.' +
      (keys.length ? ` Entity keys found: ${keys.join(', ')}.` : ` Top-level keys found: ${Object.keys(save).slice(0, 12).join(', ')}.`));
  }
  for (const [id, party] of Object.entries(save['entities.parties'])) {
    if (party?.id !== id || !object(party?.components?.Party) || !object(party.components.Party.triggers)) {
      throw new Error('A party record is malformed. Download the whole game state JSON again.');
    }
  }
  // 39/9 (Voyage 2.67): checked on a real production State Editor save (2026-12-15). merge.js converts it to the v38/7
  // shape, merges, and converts it back (v39.js). The State Editor shows only each record's main component, so the
  // names, descriptions, secrets, discovery and images of the split record types are not in such a save.
  if (version === 39 && revision === 9) {
    const projection = isProjection(save);
    return { version, revision, untested: false, projection, warning: projection ? V39_9_NOTE : null };
  }
  // 39/14 (production since 2026-12-17): checked on a real production State Editor save (MHA TEST, 2026-12-18). Its All
  // Sections JSON is the whole entity table with every component (names, descriptions and images included). Quest,
  // StoryStart, NPCType and GameMode moved their names and descriptions to components (v39.js REV14_SECTIONS).
  if (version === 39 && revision === 14) {
    const projection = isProjection(save);
    return { version, revision, untested: false, projection, warning: projection ? V39_9_NOTE : V39_14_NOTE };
  }
  // 39/16 to 39/20 (alpha since 2026-12-17): revision 14 plus Ability and Trait on Name/Description/StartingItems/
  // DamageAffinities (v39.js REV16_SECTIONS), from the official alpha starter world. No real alpha State Editor save has
  // been checked yet, so it is flagged untested; everything else follows the checked 39/14 path.
  // 39/24 (alpha since 2026-12-19) adds TriggerDefinition and QuestTrigger names on Name (v39.js REV24_SECTIONS).
  if (version === 39 && revision >= 16) {
    const projection = isProjection(save);
    return { version, revision, untested: true, projection,
      warning: `Alpha save format (v39, revision ${revision}). ${projection ? V39_9_NOTE : V39_14_NOTE} Alpha support is new and not yet checked on a real alpha save: keep a backup and check the result before pasting it.` };
  }
  // v39/3 and v39/4: untested until a real save sample of those revisions is checked. Wiki schemas describe world
  // components, not a captured State Editor save. Keep this explicit even though synthetic schema tests pass.
  return { version, revision, untested: version === 39,
    warning: version === 39 ? 'v39 adapter: untested until a real v39 save sample is checked.' : null };
}

export const V39_9_NOTE = 'Voyage 2.67 save format (v39, revision 9). In this format the State Editor keeps the names, descriptions, secrets and images of places, factions, lore, skills, resources, trait categories and voices outside the save, so release changes to those arrive only in a new game. Its State Editor also refuses a pasted save that adds or removes an entry or changes a reference ("IDs cannot be edited"), so new entries of every kind, and updates that change a reference, arrive only in a new game too; each one is listed under Needs a new game. Everything else is updated as usual.';

export const V39_14_NOTE = 'Voyage save format v39, revision 14 (live since December 17, 2026). The State Editor shows every part of each entry, so names, descriptions and images update as usual. Its State Editor is treated as refusing a pasted save that adds or removes an entry or changes a reference ("IDs cannot be edited", checked on revision 9), so new entries of every kind, and updates that change a reference, arrive only in a new game; each one is listed under Needs a new game. Everything else is updated as usual.';

export function readData(record, type, version = 38) {
  if (!record?.components) return clone(record);
  const c = record.components, data = clone(c[type] || {});
  // Revision 14 keeps these names on a Name component (v39.js REV14_SECTIONS); a 39/9 record has none.
  if (version === 39 && rev14Types.has(type) && typeof c.Name?.name === 'string' && data.name === undefined) data.name = c.Name.name;
  if (version !== 39 || !splitTypes.has(type)) return data;
  for (const [field, [component, key]] of Object.entries(companions)) {
    if (field === 'description' && type !== 'Area' || field === 'basicInfo' && type === 'Area') continue;
    const value = key ? c[component]?.[key] : c[component];
    if (value !== undefined) data[field] = clone(value);
  }
  if (type === 'Region') {
    if (data.parentRealm !== undefined) { data.realm = data.parentRealm; delete data.parentRealm; }
    if (data.gridPosition) { Object.assign(data, data.gridPosition); delete data.gridPosition; }
  }
  if (type === 'Location') {
    if (data.parentRegion !== undefined) { data.region = data.parentRegion; delete data.parentRegion; }
    if (c.Transform?.position) for (const field of ['x', 'y']) data[field] = c.Transform.position[field];
  }
  return data;
}

export function writeData(record, type, data, adapter) {
  if (adapter.version !== 39 || !splitTypes.has(type)) {
    record.components[type] = clone(data); return;
  }
  const c = record.components, previous = readData(record, type, 39), role = clone(data);
  if (type !== 'Faction') { c.Place ??= {}; c.Transform ??= {}; }
  for (const [field, [component, key]] of Object.entries(companions)) {
    if (field === 'description' && type !== 'Area' || field === 'basicInfo' && type === 'Area') continue;
    if (data[field] !== undefined) {
      if (key) { c[component] ??= {}; c[component][key] = clone(data[field]); }
      else c[component] = clone(data[field]);
    } else if (previous[field] !== undefined) {
      if (key) delete c[component]?.[key]; else delete c[component];
    }
    delete role[field];
  }
  if (type === 'Region') {
    if (data.realm !== undefined) role.parentRealm = data.realm;
    if (adapter.revision === 4 && (data.x !== undefined || data.y !== undefined)) {
      role.gridPosition = { x: data.x ?? 0, y: data.y ?? 0 };
    }
    delete role.realm; delete role.x; delete role.y;
  }
  if (type === 'Location') {
    if (data.region !== undefined) role.parentRegion = data.region;
    if (!role.entryAreaId && data.areas && Object.keys(data.areas).length) role.entryAreaId = Object.keys(data.areas)[0];
    if (data.x !== undefined || data.y !== undefined) {
      c.Transform.position ??= {};
      for (const key of ['x', 'y']) if (data[key] !== undefined) c.Transform.position[key] = data[key];
    }
    delete role.region; delete role.x; delete role.y; delete role.areas;
  }
  c[type] = role;
}

export function collection(save, section) { return save[`entities.${section}`] || {}; }
export function parties(save) { return Object.values(save['entities.parties']).map(r => r.components.Party); }
export function identity(key, value, type, version = 38) {
  const data = readData(value, type, version);
  if (type === 'NarrativeEvent') return data.originId || key;
  return data.name || key;
}
export const areaIdentity = (location, name) => JSON.stringify([location, name]);
const GENERATED_QUEST_PROGRESS = '__generated_quest_progress__/';
export function questTriggerIdentity(save, id, record, version = 38) {
  const data = readData(record, 'QuestTrigger', version);
  if (typeof data.originId === 'string' && data.originId) return data.originId;
  if (typeof data.name === 'string' && data.name.startsWith(GENERATED_QUEST_PROGRESS)) return data.name;
  const questId = data.generatedFor?.kind === 'quest' ? data.generatedFor.id
    : data.effects?.find?.(e => e?.type === 'quest-progress')?.questId;
  if (!questId) return null;
  const quest = collection(save, 'quests')[questId];
  const questName = quest ? identity(questId, quest, 'Quest', version) : questId;
  return GENERATED_QUEST_PROGRESS + questName;
}

export function areaOwners(save, version, strict = true) {
  const owners = new Map(), areas = collection(save, 'areas');
  const assign = (area, location) => {
    if (owners.has(area) && owners.get(area) !== location) {
      throw new Error('An area has multiple owning locations. This save needs manual review.');
    }
    owners.set(area, location);
  };
  if (version === 39) {
    for (const [id, record] of Object.entries(areas)) assign(id, record.components?.Area?.parentLocation);
  } else {
    for (const [id, record] of Object.entries(collection(save, 'locations'))) {
      for (const area of Object.keys(record.components?.Location?.areas || {})) assign(area, id);
    }
  }
  for (const id of Object.keys(areas)) if (strict && !collection(save, 'locations')[owners.get(id)]) {
    throw new Error(`Area ${readData(areas[id], 'Area', version).name || id} has no identifiable owning location. This save needs manual review.`);
  }
  return owners;
}
export function indexCollection(save, section, version) {
  const type = TYPES[section], index = new Map();
  const owners = section === 'areas' ? areaOwners(save, version) : null;
  for (const [id, record] of Object.entries(collection(save, section))) {
    // Player-owned trait copies share their template's display name. Never merge them as definitions.
    if (type === 'Trait' && record.components?.Trait?.definitionId) continue;
    let name = type === 'NPC' ? id : identity(id, record, type, version);
    // Generated quest-progress triggers: the Studio-style editor shows them all as "Quest progress"; their
    // originId (the release key) or the quest they were generated for tells them apart.
    if (type === 'QuestTrigger') name = questTriggerIdentity(save, id, record, version) ?? name;
    if (owners) name = areaIdentity(readData(collection(save, 'locations')[owners.get(id)], 'Location', version).name || owners.get(id), name);
    if (index.has(name)) throw new Error(`Ambiguous ${section} entry: ${name}. This save needs manual review.`);
    index.set(name, { id, record });
  }
  return index;
}
