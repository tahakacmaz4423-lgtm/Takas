// Sahte saat: oyunun bütün sayaçlarını (setTimeout, Date.now) beklemeden, sırayla ve gerçek hızdaki süreleriyle çalıştırır.
// server/game.js yüklenmeden önce require edilmelidir.
let now = Date.now();
let seq = 0;
const timers = new Map();
Date.now = () => now;
global.setTimeout = (fn, ms = 0, ...args) => { timers.set(++seq, { at: now + Math.max(0, Number(ms) || 0), fn: () => fn(...args) }); return seq; };
global.clearTimeout = (id) => { timers.delete(id); };

// Sıradaki sayacı çalıştırır; sayaç kalmadıysa false.
function step() {
  let id = 0, t = null;
  for (const [k, x] of timers) if (!t || x.at < t.at) { t = x; id = k; }
  if (!t) return false;
  timers.delete(id);
  now = Math.max(now, t.at);
  t.fn();
  return true;
}
// Saati ms kadar ileri alır, arada süresi gelen her şey çalışır.
function advance(ms) {
  const end = now + ms;
  while ([...timers.values()].some((x) => x.at <= end)) step();
  now = end;
}
module.exports = { step, advance, clear: () => timers.clear(), pending: () => timers.size };
