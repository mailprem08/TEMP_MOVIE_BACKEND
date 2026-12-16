const { invalid, movieId } = require('./validation');

function nextId(movies, counters, type) {
  const prefix = type === 'movie' ? 'MV-' : 'SE-';
  let highest = BigInt(counters[type] || 0);
  const pattern = type === 'movie' ? /^MV-(\d+)$/ : /^SE-(\d+)EP\d+$/;
  for (const id of Object.keys(movies)) {
    const match = pattern.exec(id);
    if (match && BigInt(match[1]) > highest) highest = BigInt(match[1]);
  }
  return prefix + (highest + 1n).toString().padStart(3, '0');
}
function episodeId(base, value) {
  const raw = String(value ?? '').trim();
  if (!/^\d{1,10}$/.test(raw) || BigInt(raw) === 0n) throw invalid('Enter a positive episode number (up to 10 digits)');
  return movieId(base + 'EP' + BigInt(raw).toString().padStart(2, '0'));
}
function conflictingEpisode(movies, id, except = '') {
  const match = /^(SE-\d+)EP(\d+)$/.exec(id);
  if (!match) return Object.hasOwn(movies,id) && id !== except;
  return Object.keys(movies).some(key => {
    if (key === except || !key.startsWith(match[1]+'EP')) return false;
    return BigInt(key.split('EP')[1]) === BigInt(match[2]);
  });
}
module.exports = { nextId, episodeId, conflictingEpisode };
