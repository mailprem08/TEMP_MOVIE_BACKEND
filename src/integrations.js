const { invalid } = require('./validation');

function timeout(raw, fallback) {
  const n = Number(raw || fallback);
  return Number.isSafeInteger(n) && n > 0 && n <= 300000 ? n : fallback;
}
function serverOrigin(raw) {
  const u = new URL(raw);
  if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password || u.pathname !== '/' || u.search || u.hash) throw new Error('Invalid service base URL');
  return u.origin;
}

function createIntegrations(env) {
  const stream = serverOrigin(env.STREAM_SERVER_URL || 'https://sub-stream-server.onrender.com');
  const resolver = serverOrigin(env.RESOLVER_SERVER_URL || 'https://url-resolver-best-server-chooser.onrender.com');
  async function notify(name, base, token) {
    if (!token) return { service: name, ok: false, message: 'Refresh token not configured' };
    try {
      const r = await fetch(base + '/api/cache/refresh', {
        method: 'POST', headers: { Authorization: 'Bearer ' + token },
        redirect: 'error', signal: AbortSignal.timeout(timeout(env.CACHE_REFRESH_TIMEOUT_MS, 120000))
      });
      const body = await r.json().catch(() => null);
      return { service: name, ok: r.ok && body?.success === true, status: r.status,
        message: r.ok && body?.success === true ? 'Refreshed' : 'Refresh failed' };
    } catch { return { service: name, ok: false, message: 'Service unavailable or timed out' }; }
  }
  // Serialize refresh rounds; within each round, both services refresh concurrently.
  // A slower older refresh cannot finish after a newer refresh and restore stale data.
  let refreshQueue = Promise.resolve();
  function refreshAll() {
    const round = refreshQueue.catch(() => {}).then(() => Promise.all([
      notify('resolver', resolver, env.RESOLVER_CACHE_REFRESH_TOKEN),
      notify('stream', stream, env.STREAM_CACHE_REFRESH_TOKEN)
    ]));
    refreshQueue = round;
    return round;
  }
  async function resolve(id, FSV) {
    let r, body;
    try {
      r = await fetch(stream + '/video/' + encodeURIComponent(id), {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ FSV }), signal: AbortSignal.timeout(timeout(env.PLAY_TIMEOUT_MS, 180000)),
        redirect: 'error'
      });
      body = await r.json();
    } catch { throw invalid('Streaming service is starting or unavailable. Try again shortly.', 503); }
    if (r.status === 404) throw invalid('No playable source remains', 404);
    if (!r.ok || !body?.success) throw invalid('Streaming service could not resolve the video. Check the source or retry.', 502);
    let masked;
    try { masked = new URL(body.url); } catch { throw invalid('Invalid masked URL returned by stream server', 502); }
    if (masked.origin !== stream || masked.username || masked.password) throw invalid('Masked URL host mismatch. Check Stream Server PUBLIC_BASE_URL.', 502);
    if (!['hls','dash','dFile'].includes(body.srcType) || !Number.isSafeInteger(body.sourceId) || body.sourceId <= 0 || FSV.includes(body.sourceId)) throw invalid('Unsupported or invalid playable source', 502);
    return { sourceId: body.sourceId, srcType: body.srcType, url: masked.href };
  }
  return { refreshAll, resolve };
}
module.exports = { createIntegrations };
