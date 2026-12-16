const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

// One instance, atomic replace of each JSON file and serialized mutations.
function createStore(directory, seedDirectory) {
  const dir = path.resolve(directory);
  const files = { movies: 'movies.json', mappings: 'sourceMapping.json', counters: 'idCounters.json' };
  const ready = (async () => {
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    for (const file of Object.values(files)) {
      try { await fs.copyFile(path.join(seedDirectory, file), path.join(dir, file), fs.constants.COPYFILE_EXCL); }
      catch (e) { if (e.code !== 'EEXIST') throw e; }
    }
  })();
  const queues = Object.create(null);
  async function read(key) {
    await ready;
    const value = JSON.parse(await fs.readFile(path.join(dir, files[key]), 'utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid JSON store');
    return value;
  }
  function change(key, mutator) {
    const task = (queues[key] || Promise.resolve()).catch(() => {}).then(async () => {
      const data = await read(key);
      const result = await mutator(data);
      const file = path.join(dir, files[key]);
      const temp = file + '.' + randomUUID() + '.tmp';
      try {
        await fs.writeFile(temp, JSON.stringify(data, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
        await fs.rename(temp, file);
      } finally { await fs.rm(temp, { force: true }).catch(() => {}); }
      return result;
    });
    queues[key] = task;
    return task;
  }
  return { ready, read, change };
}
module.exports = { createStore };
