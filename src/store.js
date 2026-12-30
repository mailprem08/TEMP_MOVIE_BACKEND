const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const files = { movies: 'movies.json', mappings: 'sourceMapping.json', counters: 'idCounters.json' };
const object = v => v && typeof v === 'object' && !Array.isArray(v);
const clone = structuredClone;

async function readJSON(file) {
  const data = JSON.parse(await fs.readFile(file, 'utf8'));
  if (!object(data)) throw new Error('Invalid JSON store: ' + path.basename(file));
  return data;
}
async function syncDirectory(dir) {
  // Directory fsync makes renames durable on the Linux hosting filesystem.
  // Windows does not support opening directories as file handles.
  if (process.platform === 'win32') return;
  const handle = await fs.open(dir, 'r');
  try { await handle.sync(); } finally { await handle.close(); }
}
async function writeJSON(file, data) {
  const temp = file + '.' + randomUUID() + '.tmp';
  try {
    const handle = await fs.open(temp, 'wx', 0o600);
    try {
      await handle.writeFile(JSON.stringify(data, null, 2) + '\n');
      await handle.sync();
    } finally { await handle.close(); }
    await fs.rename(temp, file);
    await syncDirectory(path.dirname(file));
  } finally { await fs.rm(temp, { force: true }).catch(() => {}); }
}

// Single-process store. One durable write-ahead journal covers all three files.
// The in-memory cache is published only after the complete transaction is on disk.
function createStore(directory, seedDirectory, initialDirectory = seedDirectory, migrate) {
  const dir = path.resolve(directory);
  const journal = path.join(dir, '.pending-transaction.json');
  let cache, queue = Promise.resolve(), needsRecovery = false;
  async function recover() {
    let pending;
    try { pending = await readJSON(journal); }
    catch (e) { if (e.code === 'ENOENT') return null; throw e; }
    if (pending.version !== 1 || !Object.keys(files).every(key => object(pending.state?.[key]))) {
      throw new Error('Invalid pending transaction; restore from backup');
    }
    for (const [key, name] of Object.entries(files)) {
      await writeJSON(path.join(dir, name), pending.state[key]);
    }
    await fs.unlink(journal);
    await syncDirectory(dir);
    return pending.state;
  }
  const ready = (async () => {
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    const recovered = await recover();
    const state = recovered || {};
    // Never overwrite existing data, including an intentionally empty JSON file.
    // For a new persistent mount, prefer the supplied existing data to seed data.
    if (!recovered) for (const [key, name] of Object.entries(files)) {
      const target = path.join(dir, name);
      try { state[key] = await readJSON(target); }
      catch (e) {
        if (e.code !== 'ENOENT') throw e;
        let initial;
        try { initial = await readJSON(path.join(initialDirectory, name)); }
        catch (err) {
          if (err.code !== 'ENOENT') throw err;
          initial = await readJSON(path.join(seedDirectory, name));
        }
        await writeJSON(target, initial);
        state[key] = initial;
      }
    }
    if (migrate?.(state)) {
      await writeJSON(journal, {version:1,state});
      await recover();
    }
    cache = state;
  })();
  // Observe early initialization errors even when no request has arrived yet.
  ready.catch(() => {});
  async function ensureReady() {
    await ready;
    if (needsRecovery) {
      const recovered = await recover();
      if (recovered) cache = recovered;
      else {
        const state = {};
        for (const [key, name] of Object.entries(files)) state[key] = await readJSON(path.join(dir, name));
        cache = state;
      }
      needsRecovery = false;
    }
  }
  function serialized(work) {
    const task = queue.catch(() => {}).then(async () => { await ensureReady(); return work(); });
    queue = task;
    return task;
  }
  function snapshot() { return serialized(() => clone(cache)); }
  async function read(key) { return (await snapshot())[key]; }
  function transaction(mutator) {
    return serialized(async () => {
      const state = clone(cache);
      const result = await mutator(state);
      try {
        // All validation happened before the journal exists. A crash after
        // this point replays the entire transaction at the next startup.
        await writeJSON(journal, { version: 1, state });
        await recover();
      } catch (e) {
        needsRecovery = true;
        throw e;
      }
      cache = state;
      return clone(result);
    });
  }
  function change(key, mutator) { return transaction(state => mutator(state[key])); }
  return { ready, read, snapshot, transaction, change };
}
module.exports = { createStore };
