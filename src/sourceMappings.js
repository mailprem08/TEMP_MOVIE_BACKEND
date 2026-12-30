const { invalid, mappingId, validMapping } = require('./validation');
const { isDeepStrictEqual } = require('node:util');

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
function nextMappingId(state) {
  return 'iDen-' + (mappingHighWater(state) + 1n).toString().padStart(3, '0');
}
function allocateMappingId(state) {
  const id = nextMappingId(state);
  state.counters.mapping = BigInt(id.slice(5)).toString();
  return id;
}
function preserveMappingHighWater(state) {
  state.counters.mapping = mappingHighWater(state).toString();
}
function mappingReferenceCount(state, key, exceptMovie = '') {
  let count = 0;
  for (const [id, movie] of Object.entries(state.movies)) {
    if (id === exceptMovie) continue;
    for (const source of movie.sources || []) if (source.IdentityKey === key) count++;
  }
  return count;
}
function defaultMapping(source, config = {}) {
  if (!config || typeof config !== 'object' || Array.isArray(config)) throw invalid('Invalid source mapping');
  const origin = source.masterUrl ? new URL(source.masterUrl).origin : '';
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
function comparable(mapping) {
  if (!mapping) return null;
  const normalized = {};
  for (const [key, value] of Object.entries(mapping)) {
    if (key.toLowerCase() === 'baseurl') {
      try { const u = new URL(value); normalized.baseurl = u.pathname === '/' && !u.search ? u.origin : u.href; }
      catch { normalized.baseurl = value; }
    } else if (value !== '') normalized[key.toLowerCase()] = value;
  }
  return normalized;
}
// A source stores only its IdentityKey. Configuration lives in sourceMapping.json,
// so resolver responses retain their old format and never expose inline headers.
function attachMappings(state, movie, rawSources, previousMovie, env, allowPublicTestHeaders) {
  preserveMappingHighWater(state);
  const previousKeys = new Set((previousMovie?.sources || []).map(s => s.IdentityKey).filter(Boolean));
  const used = new Set();
  for (const [index, source] of movie.sources.entries()) {
    const raw = rawSources[index];
    const supplied = source.IdentityKey;
    const inline = Object.hasOwn(raw, 'sourceMapping');
    delete source.sourceMapping;

    // Compatibility for older API clients explicitly supplying an IdentityKey:
    // preserve their existing mapping (including preconfigured scraper keys).
    if (!inline && supplied) {
      if (!Object.hasOwn(state.mappings, supplied) && source.masterUrl) {
        mappingId(supplied);
        state.mappings[supplied] = normalizeMapping(defaultMapping(source), env, allowPublicTestHeaders);
      }
      used.add(supplied);
      preserveMappingHighWater(state);
      continue;
    }
    const config = normalizeMapping(defaultMapping(source, inline ? raw.sourceMapping : {}), env, allowPublicTestHeaders);
    let key = supplied && previousKeys.has(supplied) ? supplied : null;
    if (key) {
      const existing = state.mappings[key];
      const shared = mappingReferenceCount(state, key) > 1 || used.has(key);
      // Copy on write so changes do not affect another movie/source sharing a legacy key.
      if (shared && !isDeepStrictEqual(comparable(existing), comparable(config))) key = null;
      // Every new source added in the inline form gets its own key.
      if (used.has(key)) key = null;
    }
    if (!key) key = allocateMappingId(state);
    mappingId(key);
    state.mappings[key] = config;
    source.IdentityKey = key;
    used.add(key);
  }
  preserveMappingHighWater(state);
  return movie;
}
module.exports = { nextMappingId, preserveMappingHighWater, mappingReferenceCount, attachMappings };
