const { invalid, validMapping } = require('./validation');

const formatId = number => 'iDen-' + number.toString().padStart(3, '0');
function mappingHighWater(state) {
  let highest = BigInt(state.counters.mapping || 0);
  const keys = [...Object.keys(state.mappings)];
  for (const movie of Object.values(state.movies)) {
    for (const source of movie.sources || []) keys.push(source.IdentityKey || '');
  }
  for (const key of keys) {
    const match = /^iden-(\d+)$/i.exec(key);
    if (match && BigInt(match[1]) > highest) highest = BigInt(match[1]);
  }
  return highest;
}
function nextMappingId(state) { return formatId(mappingHighWater(state) + 1n); }
function allocateMappingId(state) {
  const id = nextMappingId(state);
  state.counters.mapping = BigInt(id.slice(5)).toString();
  return id;
}
function preserveMappingHighWater(state) { state.counters.mapping = mappingHighWater(state).toString(); }
function mappingReferenceCount(state, key, exceptMovie = '') {
  let count = 0;
  for (const [id, movie] of Object.entries(state.movies)) {
    if (id === exceptMovie) continue;
    for (const source of movie.sources || []) if (source.IdentityKey === key) count++;
  }
  return count;
}
function originOf(value) {
  try {
    const u = new URL(String(value || '').trim());
    return ['http:', 'https:'].includes(u.protocol) && !u.username && !u.password ? u.origin : '';
  } catch { return ''; }
}
function sourceOrigin(source) { return originOf(source.masterUrl || source.embedUrl || source.src); }
function findMapping(mappings, baseUrl) {
  const origin = originOf(baseUrl);
  if (!origin) return null;
  const matches = Object.entries(mappings).filter(([,config]) => originOf(config.baseUrl) === origin);
  // Prefer the exact normalized base; retain original insertion order to break
  // ties among existing legacy mappings for the same origin.
  let exact;
  try { exact = new URL(baseUrl).href; } catch {}
  return matches.find(([,config]) => { try { return new URL(config.baseUrl).href === exact; } catch { return false; } })?.[0]
    || matches[0]?.[0] || null;
}
function defaultMapping(source, config = {}) {
  if (!config || typeof config !== 'object' || Array.isArray(config)) throw invalid('Invalid source mapping');
  const origin = sourceOrigin(source);
  const data = { baseUrl: origin, ...config };
  if (!String(data.baseUrl ?? '').trim()) data.baseUrl = origin;
  for (const key of ['Referer', 'Origin', 'Cookie']) {
    if (!Object.keys(data).some(k => k.toLowerCase() === key.toLowerCase())) data[key] = '';
  }
  return data;
}
function normalizeMapping(data, env, allowPublicTestHeaders) {
  const clean = validMapping(data, env.INTERNAL_API_TOKEN, allowPublicTestHeaders);
  const base = new URL(clean.baseUrl);
  if (base.pathname === '/') clean.baseUrl = base.origin;
  return { ...clean };
}
// One-time migration for old persistent directories and initial fixtures.
// Keep every existing mapping value verbatim, including legacy duplicate domains.
function migrateIdentityKeys(state) {
  if (state.counters.identitySchemaVersion === 1) return false;
  const renamed = Object.create(null);
  const oldToNew = new Map();
  let number = 0n;
  for (const [oldKey, config] of Object.entries(state.mappings)) {
    const key = formatId(++number);
    renamed[key] = config;
    oldToNew.set(oldKey, key);
  }
  for (const movie of Object.values(state.movies)) {
    for (const source of movie.sources || []) {
      const old = source.IdentityKey || '';
      let key = oldToNew.get(old);
      if (!key) {
        // Do not guess a mapping by a similar-looking ID. Recover orphaned
        // references by their actual source origin, or create a blank mapping.
        const origin = sourceOrigin(source);
        key = findMapping(renamed, origin);
        if (!key) {
          key = formatId(++number);
          if (origin) renamed[key] = defaultMapping(source);
        }
      }
      source.IdentityKey = key;
    }
  }
  state.mappings = renamed;
  state.counters.mapping = number.toString();
  state.counters.identitySchemaVersion = 1;
  return true;
}

// All lookups and ID allocation happen under the store transaction lock.
// Existing matching domains are reused, never overwritten by a movie save.
function attachMappings(state, movie, rawSources, previousMovie, env, allowPublicTestHeaders) {
  preserveMappingHighWater(state);
  const previous = new Map((previousMovie?.sources || []).filter(s=>s.IdentityKey).map(s=>[s.IdentityKey,s]));
  for (const [index, source] of movie.sources.entries()) {
    const raw = rawSources[index];
    const supplied = source.IdentityKey;
    const inline = Object.hasOwn(raw, 'sourceMapping');
    const oldSource = previous.get(supplied);
    delete source.sourceMapping;
    const config = defaultMapping(source, inline ? raw.sourceMapping : {});
    if (!inline && Object.hasOwn(state.mappings, supplied) &&
        ((oldSource && sourceOrigin(oldSource) === sourceOrigin(source)) || !sourceOrigin(source))) {
      source.IdentityKey = supplied;
      continue;
    }
    // Validate the actual base URL even on reuse, including credentials/query.
    const requestedBase = normalizeMapping({baseUrl:config.baseUrl}, env, allowPublicTestHeaders).baseUrl;
    // An existing explicitly linked config wins when its base has not changed.
    const previousMapping = oldSource && state.mappings[supplied];
    let key = previousMapping && originOf(previousMapping.baseUrl) === originOf(requestedBase) ? supplied : findMapping(state.mappings, requestedBase);
    if (!key) {
      const clean = normalizeMapping(config, env, allowPublicTestHeaders);
      key = allocateMappingId(state);
      state.mappings[key] = clean;
    }
    source.IdentityKey = key;
  }
  preserveMappingHighWater(state);
  return movie;
}

function addMapping(state, config, env, allowPublicTestHeaders) {
  const clean = normalizeMapping(config, env, allowPublicTestHeaders);
  const found = findMapping(state.mappings, clean.baseUrl);
  if (found) return {id:found,reused:true};
  const id = allocateMappingId(state);
  state.mappings[id] = clean;
  return {id,reused:false};
}
module.exports = { nextMappingId, preserveMappingHighWater, mappingReferenceCount, attachMappings, migrateIdentityKeys, findMapping, originOf, addMapping };
