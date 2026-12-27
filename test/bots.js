// Bot testi: aynı anda onlarca odada bot oynatır. Her oyun finale varmalı, botlar bütçeyi ve kuralları aşmamalı.
process.env.TAKAS_SAVE = require('path').join(require('os').tmpdir(), `takas-bots-${process.pid}.json`);
process.env.TAKAS_SPEED = process.env.TAKAS_SPEED || '70';
const assert = require('assert');
const G = require('../server/game');
const { decide } = require('../server/bots');
const { scores } = G;
const none = new Set();
const problems = [];
let duels = 0;
let lots = 0, bought = 0;
const used = {};
const counted = new WeakMap();
const logErr = console.error;
console.error = (...a) => { problems.push(a.map(String).join(' ')); logErr(...a); };

// Lobi kuralları
{
  const { room, p } = G.createRoom('Taha', 'futbol');
  const friend = G.joinRoom(room.code, 'Ali').p;
  assert.throws(() => G.act(room, friend, 'addBot'), /oda sahibi/);
  G.act(room, p, 'addBot'); G.act(room, p, 'addBot');
  assert.equal(room.players.length, 4);
  assert.throws(() => G.act(room, p, 'addBot'), /dolu/i);
  assert.throws(() => G.joinRoom(room.code, 'Ali'), /isim/);
  assert.equal(room.players.length, 4, 'giremeyen kişi botu düşürmemeli');
  G.joinRoom(room.code, 'Can');
  assert.equal(room.players.filter((x) => x.bot).length, 1, 'arkadaş gelince bot yer açmalı');
  G.act(room, p, 'removeBot', { id: friend.id });
  assert(room.players.includes(friend), 'insan, bot gibi çıkarılamaz');
  G.act(room, p, 'removeBot', { id: room.players.find((x) => x.bot).id });
  assert.equal(room.players.length, 3);
  G.act(room, p, 'addBot');
  for (const x of room.players.filter((x) => !x.bot)) G.act(room, x, 'leave');
  assert(!G.rooms.has(room.code), 'sadece bot kalan oda kapanmalı');
}

const games = [];
for (const cat of ['futbol', 'superlig', 'rap', 'garaj', 'yasam'])
  for (const [mode, fast, n] of [['auction', false, 3], ['auction', false, 2], ['auction', true, 3], ['auction', true, 1], ['reverse', false, 3], ['reverse', true, 2], ['draft', false, 3], ['draft', true, 2]])
    for (let k = 0; k < (mode === 'auction' ? 3 : 1); k++) {
      const { room, p } = G.createRoom('İnsan', cat);
      for (let i = 0; i < n; i++) G.act(room, p, 'addBot');
      G.act(room, p, 'settings', { mode, fast, style: games.length % 2 ? 'klasik' : 'kaos' });
      G.act(room, p, 'start');
      games.push({ room, p, tag: `${cat} ${mode}${fast ? ' hızlı' : ''} ${n} bot`, mode });
    }

// İnsan yerine geçen oyuncu: ekranları geçer, tek sayılı oyunlarda oynar, çift sayılılarda sadece bakar (süresi dolar).
const human = setInterval(() => games.forEach(({ room, p }, i) => {
  try {
    if (['reveal', 'tradeResult', 'jokerResult'].includes(room.phase)) return G.act(room, p, 'next');
    if (i % 2 === 0 && ['auction', 'draft'].includes(room.phase)) return;
    const m = decide(room, Object.assign(Object.create(p), { bot: { style: 0 } }), G.botView(room));
    if (m) G.act(room, p, m[0], m[1]);
  } catch (e) { if (!(e instanceof G.GameError)) console.error(e); }
}), 45);

G.setOnChange((room) => {
  const a = room.auction;
  // İftira hiçbir ekranda görünmez, olay kaydından sayılır.
  used.ifra = Math.max(used.ifra || 0, Object.keys(room.frames).length + room.log.filter((e) => e.t === 'frame').length);
  if (!a) return;
  if (a.lot && a.state !== 'bidding' && !counted.has(a)) { counted.set(a, 1); lots++; bought += a.state === 'sold'; }
  if (a.lot) return;
  const list = [...(a.cards || []), ...(a.lies || [])];
  const old = counted.get(a) || 0;
  if (list.length === old) return;
  counted.set(a, list.length);
  const c = counted.get(room) || {};
  counted.set(room, c);
  for (const x of list) { const id = `${a.n}-${x.pid}-${x.key}`; if (!c[id]) { c[id] = 1; used[x.key] = (used[x.key] || 0) + 1; } }
});
const t0 = Date.now();
const watch = setInterval(() => {
  for (const { room, tag } of games) for (const p of room.players) if (p.budget < 0) problems.push(`${tag}: ${p.name} bütçesi eksi`);
  const open = games.filter((g) => g.room.phase !== 'final');
  if (open.length && Date.now() - t0 < 75000) return;
  clearInterval(watch); clearInterval(human);
  for (const g of open) problems.push(`${g.tag}: finale varmadı (${g.room.phase})`);
  const st = {};
  for (const { room, p, tag, mode } of games.filter((g) => !open.includes(g))) {
    G.view(room, p.id, none);
    const size = room.players[0].roster.length;
    duels += room.duels || 0;
    for (const x of room.players) {
      if (x.roster.length !== size) problems.push(`${tag}: ${x.name} kadrosu eksik`);
      if (x.bot && !(room.trades[x.id] && room.jokers[x.id])) problems.push(`${tag}: ${x.name} takas/joker yapmadı`);
    }
    if (mode !== 'auction') continue;
    scores(room).forEach((r, i) => {
      const x = room.players.find((y) => y.id === r.pid);
      const s = (st[x.name] = st[x.name] || { oyun: 0, birinci: 0, puan: 0, kalan: 0, borç: 0, casus: 0 });
      s.oyun++; s.birinci += i === 0; s.puan += r.avg; s.kalan += x.budget; s.borç += !!x.loan; s.casus += 3 - x.spyLeft;
    });
  }
  for (const s of Object.values(st)) { s.puan = +(s.puan / s.oyun).toFixed(1); s.kalan = Math.round(s.kalan / s.oyun); }
  console.table(st);
  console.log(`Düello: ${duels}, kart ihalesi: ${lots} (${bought} satıldı)`);
  if (!bought) problems.push('hiç kart ihalesi satılmadı');
  // Joker kullanımı: ihale kaydı her ihalede değiştiği için oyun boyunca toplanır.
  console.log('İhale jokerleri:', JSON.stringify(used));
  const idle = Object.keys(G.CARDS).filter((k) => !used[k]);
  if (idle.length) problems.push(`hiçbir botun kullanmadığı kartlar: ${idle}`);
  if (!duels) problems.push('hiç düello olmadı');
  console.log(`${games.length} oyun, ${((Date.now() - t0) / 1000).toFixed(0)} sn`);
  if (problems.length) { console.log('HATA:\n' + [...new Set(problems)].slice(0, 20).join('\n')); process.exit(1); }
  console.log('TAMAM: bot testleri geçti.');
  process.exit(0);
}, 100);
