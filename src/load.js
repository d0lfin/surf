import { checkSource, sourcePlan } from './validate.js';

// During a Pages rollout, one local file can briefly fail or be cached at a
// different revision. Never substitute values from another day in that case.
// The publishing gate in checkBundle is stricter than this viewing fallback.
export async function readSnapshot(catalogue, manifest, load) {
  let plan;
  try {
    plan = sourcePlan(catalogue, manifest);
  } catch {
    throw Error('Неизвестный формат прогноза.');
  }
  const index = { ...manifest, sources: {}, unavailable: [] };
  const data = {};
  const models = catalogue.models.flatMap(model => [model.id + '-waves', model.id + '-weather']);
  const names = [...plan.expected.keys()];
  const results = await Promise.allSettled(
    names.map(async id => {
      const source = manifest.sources[id];
      if (!source) throw Error('Источник отсутствует');
      const payload = await load('forecast/' + id + '.json', source.fetchedAt);
      checkSource(catalogue, manifest, plan, id, payload);
      return payload;
    })
  );
  names.forEach((id, i) => {
    const row = results[i];
    if (row.status === 'fulfilled') {
      index.sources[id] = manifest.sources[id];
      data[id] = row.value;
    } else {
      index.unavailable.push(id);
    }
  });
  if (!models.some(id => data[id])) throw Error('Не удалось загрузить ряды ветра и волн. Повторите загрузку.');
  return { index, data };
}
