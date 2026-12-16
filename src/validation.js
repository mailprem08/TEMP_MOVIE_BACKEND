const { validateHeaderName, validateHeaderValue } = require('node:http');

function invalid(message, status = 400) { return Object.assign(new Error(message), { status }); }
function movieId(raw) {
  const id = String(raw || '').trim().toUpperCase();
  if (!/^(MV-\d+|SE-\d+EP\d+)$/.test(id) || id.length > 40) throw invalid('Use MV-001 or SE-001EP01');
  return id;
}
function text(value, label, max, required = false) {
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) throw invalid('Invalid ' + label);
  return value.trim();
}
function url(value, label, required = true) {
  if ((!value || !value.trim?.()) && !required) return '';
  if (typeof value !== 'string' || value.length > 8192) throw invalid('Invalid ' + label);
  try {
    const parsed = new URL(value.trim());
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.hash) throw Error();
    return parsed.href;
  } catch { throw invalid(label + ' must be an HTTP(S) URL'); }
}
function positive(value, label, zero = false) {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < (zero ? 0 : 1) || n > 1000000) throw invalid('Invalid ' + label);
  return n;
}
function validMovie(id, data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw invalid('Invalid movie');
  if (!Array.isArray(data.sources) || data.sources.length > 50) throw invalid('Provide an array of up to 50 sources');
  // Source IDs are assigned from list order; preserve validated editable priority.
  const sources = data.sources.map((s, index) => {
    if (!s || typeof s !== 'object' || Array.isArray(s)) throw invalid('Invalid source');
    const sourceId = index + 1;
    const Priority = positive(s.Priority ?? s.priority ?? index + 1, 'priority', true);
    const isScrapable = s.isScrapable === true;
    const typeMap = { hls: 'hls', dfile: 'dFile', dash: 'dash', embed: 'embed' };
    const types = String(s.serverType ?? s.type ?? '').split('/').map(t => typeMap[t.trim().toLowerCase()]);
    if (types.some(t => !t) || (!isScrapable && types.length !== 1) || !types.length) throw invalid('Invalid source type');
    const IdentityKey = text(s.IdentityKey ?? '', 'IdentityKey', 200, isScrapable);
    // All source types use the same input and masterUrl field. Accept old
    // embedUrl-only records/API clients as a fallback for embed sources.
    const masterUrl = url(s.masterUrl || s.src || (types.includes('embed') ? s.embedUrl : '') || '', 'Source URL', !isScrapable);
    const embedUrl = '';
    return {
      // Preserve optional source data supplied by the original fixture.
      ...s, sourceId, mediaId: id, Priority, serverType: types.join('/'), isScrapable, IdentityKey,
      masterUrl, embedUrl, serverNameCustom: text(s.serverNameCustom ?? 'Server ' + sourceId, 'server name', 200)
    };
  });
  return { id, title: text(data.title, 'title', 200, true), year: text(data.year ?? '', 'year', 20),
    description: text(data.description ?? '', 'description', 5000),
    poster: url(data.poster ?? '', 'Poster URL', false), sources };
}
function mappingId(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(value) || ['__proto__','constructor','prototype'].includes(value)) throw invalid('Invalid mapping identifier');
  return value;
}
const blocked = new Set(['host','connection','content-length','transfer-encoding','upgrade','proxy-authorization','proxy-authenticate','keep-alive','te','trailer','expect']);
const publicHeaderNames = new Set(['referer','origin','user-agent','accept','accept-language','content-type']);
function validMapping(data, internalToken, allowPublicTestHeaders = false) {
  if (!data || typeof data !== 'object' || Array.isArray(data) || Object.keys(data).length > 100) throw invalid('Invalid mapping');
  const clean = Object.create(null);
  clean.baseUrl = url(data.baseUrl ?? '', 'Base URL');
  const base = new URL(clean.baseUrl);
  if (base.search) throw invalid('Base URL cannot contain query parameters');
  const seen = new Set();
  for (const [k, v] of Object.entries(data)) {
    if (k === 'baseUrl') continue;
    const lower = k.toLowerCase();
    if (lower === 'baseurl' || blocked.has(lower) || seen.has(lower) || ['__proto__','constructor','prototype'].includes(lower)) throw invalid('Invalid or duplicate header: ' + k);
    if (typeof v !== 'string' || v.length > 8192) throw invalid('Invalid header value');
    try { validateHeaderName(k); validateHeaderValue(k, v); } catch { throw invalid('Invalid header name/value'); }
    // Public compatibility mode is for demo data. Non-empty arbitrary headers
    // may be secret, so those require authenticated internal reads.
    if (v.trim() && !internalToken && !allowPublicTestHeaders && !publicHeaderNames.has(lower)) {
      throw invalid('Custom header values require authenticated internal API access or explicit public TEST mode. Never publish real credentials.');
    }
    seen.add(lower);
    clean[k] = v;
  }
  return clean;
}
function failedServers(value) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 100 || !value.every(x => Number.isSafeInteger(x) && x > 0)) throw invalid('FSV must be an array of positive numeric IDs');
  return [...new Set(value)];
}
module.exports = { invalid, movieId, validMovie, mappingId, validMapping, failedServers };
