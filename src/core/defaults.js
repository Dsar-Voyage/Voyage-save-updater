import { clone, equal, own } from './json.js';
import { collection, TYPES } from './adapters.js';

// Infer structural defaults only from the input, never a played record's contents.
// The runtime values below were checked against the private v38 save. v39 is provisional.
export function newRecordDefaults(save) {
  const profiles = new Map();
  for (const [section, type] of Object.entries({ ...TYPES, Trigger: 'Trigger' })) {
    const records = Object.values(collection(save, section)).filter(r =>
      !(section === 'traits' && r.components?.Trait?.definitionId));
    const common = component => records.length > 0 && records.every(r => own(r.components, component));
    const orders = records.map(r => r.components?.Order?.order).filter(Number.isFinite);
    profiles.set(section, { records, type, template: common('Template'),
      ordered: common('Order') && orders.length === records.length,
      order: orders.length ? Math.max(...orders) : -1 });
  }
  return (section, record, sourceKey) => {
    const p = profiles.get(section), data = record.components[p.type];
    const uniform = (field, fallback) => {
      const values = p.records.map(r => r.components[p.type]?.[field]);
      return values.length && values[0] !== undefined && values.every(v => equal(v, values[0])) ? clone(values[0]) : fallback;
    };
    if (p.template) record.components.Template ??= {};
    // Released Order numbers may overlap the save; append after its highest order.
    if (p.ordered || section === 'worldLore') record.components.Order = { order: ++p.order };
    if (section === 'worldLore') {
      data.type ??= 'worldLore'; data.gameTick ??= 0; data.lastUsedTick ??= 0;
    }
    if (section === 'npcs') { data.status ??= ''; data.portraitUrlSource ??= 'initialGameState'; }
    if (section === 'quests') {
      data.status ??= 'hidden'; data.creationTick ??= uniform('creationTick', -1);
      data.contentOrigin ??= uniform('contentOrigin', 'authored'); data.originId ??= sourceKey;
    }
    if (section === 'narrativeEvents') {
      data.status = 'inactive'; data.turnsActive = 0; data.originId = sourceKey;
    }
    if (section === 'questTriggers') {
      data.originId ??= sourceKey;
      const questIds = [...new Set((data.effects || []).filter(e => e.type === 'quest-progress').map(e => e.questId))];
      if (!data.generatedFor && questIds.length === 1 && questIds[0] && p.records.length &&
          p.records.every(r => r.components.QuestTrigger.generatedFor?.kind === 'quest')) {
        data.generatedFor = { kind: 'quest', id: questIds[0] };
      }
    }
    return record;
  };
}
