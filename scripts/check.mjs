import { readFile } from 'node:fs/promises';
import { checkBundle } from '../src/validate.js';
const json = async name =>
  JSON.parse(await readFile(new URL('../data/' + name + '.json', import.meta.url), 'utf8'));
const catalogue = await json('sources');
const index = await json('forecast/index');
const data = {};
for (const id of Object.keys(index.sources)) {
  if (!/^[a-z0-9-]+$/.test(id)) throw Error('Invalid source ID');
  data[id] = await json('forecast/' + id);
}
checkBundle(catalogue, index, data);
console.log(index.day, Object.keys(data).length + ' valid feeds. Unavailable:', index.unavailable);
