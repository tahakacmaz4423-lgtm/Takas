// Yıldız dağılımı testi: ihtimaller, kapsam, sıradaki kaydın değişmemesi, kimlikten bağımsızlık, tekrar ve küçük havuz.
process.env.TAKAS_SAVE = require('path').join(require('os').tmpdir(), `takas-cekilis-${process.pid}.json`);
const assert = require('assert');
const crypto = require('crypto');
const clock = require('./saat');
const D = require('../server/cekilis');
const G = require('../server/game');
const { getCategory } = require('../server/db');
const R = D.RULES;
const none = new Set();
const near = (a, b, d, m) => assert(Math.abs(a - b) <= d, `${m}: ${a.toFixed(3)}, beklenen ${b}`);

// 1) İhtimaller
const list = (o) => Object.entries(o).flatMap(([r, n]) => Array.from({ length: n }, (_, i) => ({ id: `${r}-${i}`, rating: +r })));
const wide = list({ 96: 1, 92: 12, 87: 20, 80: 67 });
const chanceOf = (o) => D.tiers(o).filter(([l]) => l[0].rating >= R.star).reduce((s, [, w]) => s + w, 0);
for (const [n, p] of [[1, 0.1], [2, 0.25], [3, 0.3], [4, 0.35]]) near(chanceOf({ all: wide, pool: wide, chance: D.starChance(Array(n).fill(1), false) }), p, 1e-9, `${n} kişi`);
assert(D.starChance([1, 1], true) < 0.15 && D.starChance([1, 1, 1], true) < 0.3 && D.starChance([1, 1, 1], true) > D.starChance([1, 1], true), 'önceden çekilen, satıştan sonra kalacak kişiye göre');
near(D.starChance([1], true), 0.1, 1e-9, 'tek kişi kaldı');
near(D.starChance([3, 3, 3, 3], true), 0.35, 1e-9, 'kimse eksilmeyecek');
near(D.starChance([], true), 0.1, 1e-9, 'kimsenin parası yok');
const calm = chanceOf({ all: wide, pool: wide, chance: 0.35, dry: 2 });
near(calm, 0.35, 1e-9, 'iki vasatta değişmez');
let was = calm;
for (const dry of [3, 4, 5]) { const x = chanceOf({ all: wide, pool: wide, chance: 0.35, dry }); assert(x >= was && x <= R.max); was = x; }
assert(chanceOf({ all: wide, pool: wide, chance: 0.35, dry: 50 }) <= R.max && was > calm, 'seri uzasa da garanti yok');
near(D.tiers({ all: wide, pool: wide, chance: 0.23 })[0][1], 0.01, 1e-9, '95+ doğal payında');
assert.equal(D.dryRun([92, 80, 85, 85]), 3);
assert.equal(D.dryRun([80, 86]), 0);
// Yıldızı az mevki: en iyiler eklenir ama 85 altına inilmez; adaylar tükendikçe ihtimal düşer.
const poor = list({ 90: 1, 87: 2, 85: 1, 82: 30 });
const t = D.tiers({ all: poor, pool: poor, chance: 0.35 });
assert.deepEqual(t[0][0].map((x) => x.rating).sort(), [85, 87, 87, 90]);
near(t[0][1], 4 * R.each, 1e-9, 'aday başına pay');
for (const pool of [list({ 82: 1 }), list({ 91: 1 }), list({ 96: 1 }), list({ 87: 2 })]) assert(D.draw({ all: poor, pool, chance: 0.35, recent: [pool.map((x) => x.id)] }, Math.random), 'küçük havuz kilitlenmez');
// Son maçta çıkan daha az gelir ama yasak değildir.
let again = 0;
const eight = list({ 80: 8 });
for (let i = 0; i < 20000; i++) if (D.draw({ all: eight, pool: eight, chance: 0.3, recent: [['80-0']] }, Math.random).id === '80-0') again++;
near(again / 20000, 0.3 / 7.3, 0.008, 'son maçta çıkan');

// 2) Oyunun içinde
function match(cat, n = 3, set = {}, dev) {
  clock.clear(); G.rooms.clear();
  const { room, p } = G.createRoom('Ali', cat, 'oyuncu00');
  for (let i = 1; i < n; i++) G.joinRoom(room.code, ['', 'Ece', 'Can', 'Mert'][i], `oyuncu0${i}`);
  G.act(room, p, 'settings', { style: 'klasik', extras: { crisis: false }, ...set });
  if (dev != null) G.setDev(room, room.players[dev], true);
  G.act(room, p, 'start');
  room.lots = { count: 99, at: 0 }; // araya kart satışı girmesin
  for (const x of room.players) if (room.phase === 'prep') G.act(room, x, 'ready');
  return room;
}
const sell = (room, pid) => { const a = room.auction; const n = a.n; G.act(room, room.players.find((x) => x.id === pid), 'bid', { amount: 1 }); while (room.auction?.n === n && room.phase === 'auction' && clock.step()); };
const star = (room, id) => getCategory(room.categoryId).byId[id].rating + (room.form?.[id] || 0) >= R.star;

// İlk ihale: herkes yarışır, futbolda yıldız ihtimali %30-35; diğer kategoriler ve modlar düz çekiliş.
const rate = (cat, n, set, k = 1500) => { let c = 0; for (let i = 0; i < k; i++) { const r = match(cat, n, set); c += star(r, r.auction.item); } return c / k; };
near(rate('futbol', 4), 0.35, 0.05, 'futbol ilk ihale');
near(rate('superlig', 3), 0.3, 0.05, 'süper lig ilk ihale');
for (const [cat, set] of [['rap', {}], ['garaj', {}], ['yasam', {}], ['futbol', { mode: 'reverse' }]]) {
  const c = getCategory(cat), l = c.items.filter((x) => x.slot === c.slots[0].key);
  const seen = {};
  for (let i = 0; i < 1500; i++) { const r = match(cat, 3, { ...set, extras: { crisis: false, cards: false, form: false } }); seen[r.auction.item] = (seen[r.auction.item] || 0) + 1; }
  near(Object.entries(seen).filter(([id]) => c.byId[id].rating >= 90).reduce((s, [, x]) => s + x, 0) / 1500, l.filter((x) => x.rating >= 90).length / l.length, 0.05, `${cat} ${set.mode || ''} düz çekilir`);
}

// Sıradaki kayıt bir kez çekilir: para, teklif, yıldız serisi ne kadar değişirse değişsin o gelir.
for (let i = 0; i < 150; i++) {
  const r = match(i % 2 ? 'futbol' : 'superlig', 3 + (i % 2));
  const next = r.peek.item;
  r.cards[r.players[1].id] = ['scope'];
  r.players[2].budget = 0;
  r.auction.mode = 'open'; r.auction.boxed = false;
  G.act(r, r.players[1], 'card', { key: 'scope' });
  const lo = r.scoped[r.players[1].id];
  assert.equal(lo.item, next);
  sell(r, r.players[0].id);
  assert.equal(r.auction.item, next, 'Dürbünle görülen değişmez');
}
// Değiştir: gelen kayıt sıradakiydi; iki kayıt da "çıktı" sayılır.
{
  const r = match('futbol', 3);
  Object.assign(r.auction, { mode: 'open', boxed: false });
  const [old, next] = [r.auction.item, r.peek.item];
  r.cards[r.players[1].id] = ['swap'];
  G.act(r, r.players[1], 'card', { key: 'swap' });
  assert.equal(r.auction.item, next);
  assert.deepEqual(r.seen, [old, next]);
  assert(r.peek.item !== next && r.peek.item !== old);
}
// Kimlikten bağımsız: aynı zarla, gizli görünüm açık ya da kapalı, kim olursa olsun aynı futbolcular gelir.
const real = crypto.randomInt;
const seq = (dev) => {
  let s = 12345;
  crypto.randomInt = (n) => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return Math.floor((s / 2 ** 32) * n); };
  const r = match('futbol', 3, {}, dev);
  const ids = [r.auction.item];
  for (let i = 0; i < 8 && r.phase === 'auction'; i++) { sell(r, Object.keys(r.auction.status)[0]); if (r.auction?.item) ids.push(r.auction.item); }
  crypto.randomInt = real;
  return ids.join();
};
const plain = seq();
for (const d of [0, 1, 2]) assert.equal(seq(d), plain, 'çekiliş kişiye bakmaz');
// Ağırlıklar ve son maçların listesi hiçbir ekrana gitmez.
{
  const r = match('futbol', 3);
  for (const p of [...r.players, null]) { const v = JSON.stringify(G.view(r, p && p.id, none)); assert(!/"(recent|seen)"/.test(v) && !v.includes(r.peek.item), 'sıradaki sızdı'); }
  const first = r.seen.slice();
  G.act(r, r.players[0], 'restart');
  assert.deepEqual([r.seen, r.recent], [[], [first]]);
  for (let i = 0; i < 5; i++) { G.act(r, r.players[0], 'start'); for (const x of r.players) if (r.phase === 'prep') G.act(r, x, 'ready'); G.act(r, r.players[0], 'restart'); }
  assert.equal(r.recent.length, R.recent.length);
  delete r.seen; delete r.recent; // güncellemeden önce kaydedilmiş oda
  G.act(r, r.players[0], 'start'); for (const x of r.players) if (r.phase === 'prep') G.act(r, x, 'ready');
  assert(r.auction.item);
}
// Mevki havuzu bitse bile oyun sürer.
{
  const r = match('superlig', 4);
  r.shown = getCategory('superlig').items.map((x) => x.id);
  sell(r, r.players[0].id);
  assert(r.auction.item && r.phase === 'auction');
}
clock.clear();
console.log('TAMAM: yıldız dağılımı testi geçti.');
process.exit(0);
