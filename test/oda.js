// Kart testlerinin ortak yardımcıları: elleri belli oda, sabit parmak izi zarı, iki hamleyi aynı odada karşılaştırma.
// Bunu yükleyen test önce TAKAS_SAVE ve TAKAS_SPEED'i ayarlar, sahte saati (saat.js) açar.
const assert = require('assert');
const crypto = require('crypto');
const G = require('../server/game');
const none = new Set();
const flat = (v) => JSON.stringify({ ...v, now: 0 });
const rejects = (fn, re) => assert.throws(fn, (e) => e instanceof G.GameError && re.test(e.message));
const NAMES = ['Ali', 'Ece', 'Can', 'Mert'];

function game(hands = {}, n = 4, settings = {}) {
  const { room, p } = G.createRoom(NAMES[0], 'futbol');
  const ps = [p];
  for (let i = 1; i < n; i++) ps.push(G.joinRoom(room.code, NAMES[i]).p);
  G.act(room, p, 'settings', { style: 'klasik', ...settings, extras: { crisis: false, form: false, ...settings.extras } });
  G.act(room, p, 'start');
  for (const x of ps) if (room.phase === 'prep') G.act(room, x, 'ready');
  const g = { room, ps, act: (x, t, d) => G.act(room, x, t, d), view: (x) => G.view(room, x && x.id, none) };
  g.open = () => { if (room.auction) Object.assign(room.auction, { mode: 'open', boxed: false }); };
  // Kart ihalesine denk gelmeden sıradaki oyuncu.
  g.next = () => { room.lots = { count: 99, at: room.seq }; G.skip(room); g.open(); };
  g.card = (x, key, target) => g.act(x, 'card', { key, target });
  g.pass = (...l) => l.forEach((x) => g.act(x, 'pass'));
  if (settings.mode !== 'reverse') g.open();
  ps.forEach((x, i) => { room.cards[x.id] = (hands[i] || []).slice(); });
  return g;
}
// Zar: parmak izi çekilişinin sonucunu belirler (100'lük zar 0 = iz kalır, 99 = kalmaz); diğer çekilişler gerçek.
const realInt = crypto.randomInt;
function withPrint(on, fn) {
  crypto.randomInt = (n, ...x) => (n === 100 ? (on ? 0 : 99) : realInt(n, ...x));
  try { return fn(); } finally { crypto.randomInt = realInt; }
}
// Aynı odanın kopyasında başka bir hamle dener, sonra bakanların ekranlarını karşılaştırır.
function twin(g, one, two, watchers, tag) {
  const copy = structuredClone(g.room);
  const at = (room, i) => room.players[i];
  one(g.room, (i) => at(g.room, i));
  two(copy, (i) => at(copy, i));
  // Rastgele seçimler (gelen kart, çark, çalınan kart) iki kopyada farklı olabilir; konu onlar değil.
  for (const k of ['peek', 'shown', 'veil', 'log', 'frames']) copy[k] = g.room[k];
  for (const k of ['item', 'result', 'lost', 'fx']) if (copy.auction[k]) copy.auction[k] = g.room.auction[k];
  copy.stage.results = g.room.stage.results;
  for (const i of watchers) assert.equal(flat(G.view(copy, i == null ? null : copy.players[i].id, none)), flat(G.view(g.room, i == null ? null : g.room.players[i].id, none)), `${tag}: ${i == null ? 'TV' : NAMES[i]}`);
}

module.exports = { none, flat, rejects, NAMES, game, withPrint, twin };
