// Masa kartları ağ testi: gerçek sunucu ve bağlantılar, aynı anda 3 kişilik ve 4 kişilik oda, her birinde bir TV.
// Gizli seçim, paketin içi ve Köstebek'in öğrendiği hiçbir rakip paketinde olmamalı; kopan ve dönen oyuncu oyunu kilitlememeli.
process.env.PORT = process.env.TEST_PORT || '3987';
process.env.TAKAS_SPEED = '2'; // cevap süresi 5 saniye
process.env.TAKAS_SAVE = require('path').join(require('os').tmpdir(), `takas-masa-ag-${process.pid}.json`);
const assert = require('assert');
const { io } = require('socket.io-client');
const G = require('../server/game');
require('../server/index.js');
const { getCategory } = require('../server/db');
const URL = `http://localhost:${process.env.PORT}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, m) => { for (let i = 0; i < 600; i++) { if (f()) return; await wait(15); } throw new Error(`olmadı: ${m}`); };
setTimeout(() => { console.error('HATA: zaman aşımı'); process.exit(1); }, 60000);

function client() {
  const c = { log: [], st: null, s: io(URL, { transports: ['websocket'], reconnection: false }) };
  c.s.on('state', (st) => { c.st = st; c.log.push(st); });
  c.s.on('joined', (j) => (c.ses = j));
  c.emit = (ev, d) => new Promise((r) => c.s.emit(ev, d, r));
  c.act = async (type, d) => { const r = await c.emit('act', { type, ...d }); return r.ok ? 'ok' : r.error; };
  c.off = () => c.s.disconnect();
  c.back = async () => { c.s.connect(); await new Promise((r) => c.s.once('connect', r)); assert.equal((await c.emit('resume', { code: c.ses.code, token: c.ses.token })).ok, true); };
  c.reply = (v) => c.act('reply', { id: c.st.masa.ask.id, v });
  return c;
}

async function table(n) {
  const all = Array.from({ length: n }, client);
  const tv = client();
  const [a, b, c] = all;
  await a.emit('create', { name: 'Ali', categoryId: 'futbol' });
  const code = a.ses.code;
  for (const [i, x] of all.entries()) if (i) await x.emit('join', { code, name: ['', 'Ece', 'Can', 'Mert'][i] });
  await tv.emit('tv', { code });
  const room = G.rooms.get(code);
  await a.act('settings', { style: n === 4 ? 'kaos' : 'klasik', extras: { crisis: false }, bidTime: 30 });
  room.settings.bidTime = 60;
  await a.act('start');
  for (const x of all) await x.act('ready');
  await until(() => [...all, tv].every((x) => x.st?.phase === 'auction'), 'ihale');
  const pid = (x) => x.ses && x.st.me;
  const P = (x) => room.players.find((p) => p.id === pid(x));
  const money = () => all.map((x) => P(x).budget);
  const lots = getCategory('futbol').items.filter((x) => x.slot === 'CB');
  const fresh = () => { Object.assign(room.auction, { mode: 'open', boxed: false, lot: undefined, jokers: {}, used: {}, cards: [], deadline: Date.now() + 60000 }); room.auction.status = Object.fromEntries(all.map((x) => [pid(x), 'in'])); room.lots = { count: 99, at: 0 }; };
  const go = async () => { const k = room.auction.n; if (room.auction.state === 'bidding') G.skip(room); await until(() => room.phase === 'auction' && room.auction.n > k && room.auction.state === 'bidding', 'sonraki ihale'); fresh(); };
  const give = (x, ...keys) => { room.cards[pid(x)] = keys; };
  const sync = () => wait(80);
  fresh();

  // Ortaklık: seçim ağda da gizli; ikinci seçimle herkese aynı pakette açılır.
  give(a, 'pact'); give(b, 'half');
  assert.equal(await a.act('card', { key: 'pact', target: pid(b) }), 'ok');
  await until(() => b.st.masa.ask, 'ortaklık isteği');
  assert([a, c, tv].every((x) => !x.st.masa.ask));
  assert.equal(await b.reply('evet'), 'ok');
  await until(() => a.st.masa.ask?.step === 'sec' && b.st.masa.ask?.step === 'sec', 'seçim');
  await sync();
  const rest = [b, ...all.slice(2), tv];
  const was = rest.map((x) => x.log.length);
  assert.equal(await a.reply('cal'), 'ok');
  await sync();
  assert.deepEqual(rest.map((x) => x.log.length), was, 'seçim kimseye haber verilmez');
  // Seçimini yapan ve seçecek olan aynı anda kopup dönse de sürer.
  a.off(); b.off(); await wait(60); await a.back(); await b.back();
  await until(() => a.st.masa.picked === 'cal' && b.st.masa.ask?.step === 'sec', 'geri dönüş');
  assert.equal(await b.reply('bol'), 'ok');
  await until(() => [...all, tv].every((x) => x.st.masa.news.at(-1)?.t === 'pact'), 'sonuç');
  for (const x of [...all, tv]) assert.deepEqual([x.st.masa.news.at(-1).a, x.st.masa.news.at(-1).b], ['cal', 'bol']);
  assert.deepEqual(money().slice(0, 2), [114, 100]);

  // Truva atı: hedef kopar ve dönmez. İstek düşer, kart ve para döner; ihale bu sırada sürer.
  await go();
  give(a, 'trojan');
  assert.equal(await a.act('card', { key: 'trojan', target: `tuzak:${pid(b)}` }), 'ok');
  await until(() => b.st.masa.ask, 'paket');
  b.off();
  assert.equal(await c.act('bid', { amount: 3 }), 'ok');
  const t = Date.now();
  await until(() => !room.reqs.length, 'istek düşmedi');
  assert(Date.now() - t < 5600);
  assert.deepEqual([P(a).budget, P(b).budget, room.cards[pid(a)]], [114, 100, ['trojan']]);
  assert.equal(room.auction.state, 'bidding');
  await b.back();
  await until(() => b.st.phase === 'auction' && !b.st.masa.ask, 'dönüş');

  // Tuzak bu sefer açılır.
  await go();
  give(a, 'trojan');
  assert.equal(await a.act('card', { key: 'trojan', target: `tuzak:${pid(b)}` }), 'ok');
  await until(() => b.st.masa.ask, 'paket');
  assert.equal(await b.reply('evet'), 'ok');
  await until(() => tv.st.masa.news.at(-1).t === 'trojan', 'kutu');
  assert.deepEqual([P(a).budget, P(b).budget], [124, 90]);

  // Köstebek: öğrenen dışında kimsenin paketinde yok.
  room.players.forEach((p, i) => { const it = lots[i + (n === 4 ? 10 : 0)]; if (!p.roster.some((r) => r.slot === 'CB')) p.roster.push({ itemId: it.id, slot: 'CB', price: 0, boost: 0 }); });
  await go();
  give(a, 'mute'); room.stage.hits = {}; room.auction.breath = [];
  const rnd = Math.random; Math.random = () => 0.999;
  assert.equal(await a.act('card', { key: 'mute', target: pid(b) }), 'ok');
  Math.random = rnd;
  await go();
  give(c, 'mole'); give(b, 'revenge');
  assert.equal(await a.act('bid', { amount: 1 }), 'ok');
  await until(() => c.st.myCards[0]?.key === 'mole' && c.st.myCards[0].options.length, 'köstebek');
  assert.equal(await c.act('card', { key: 'mole', target: c.st.myCards[0].options[0].id }), 'ok');
  await until(() => c.st.masa.moles.length, 'öğrendi');
  await sync();
  assert.equal(c.st.masa.moles[0].by, pid(a));
  for (const x of [...all, tv].filter((y) => y !== c)) assert.deepEqual([x.st.masa.moles, x.st.auction.cards.at(-1)], [[], { pid: pid(c), key: 'mole', target: null }]);
  c.off(); await wait(40); await c.back();
  await until(() => c.st.masa.moles.length, 'dönünce de biliyor');
  assert.equal(await c.act('expose', { id: c.st.masa.moles[0].id }), 'ok');
  await until(() => tv.st.masa.news.at(-1).t === 'ifsa', 'ifşa');

  // Oyuncu ayrılır: isteği düşer, masa sürer.
  await go();
  give(a, 'pact');
  assert.equal(await a.act('card', { key: 'pact', target: pid(b) }), 'ok');
  const before = P(a).budget;
  await b.act('leave');
  await until(() => !room.reqs.length, 'ayrılan');
  assert.deepEqual([P(a).budget, room.cards[pid(a)]], [before + 5, ['pact']]);

  // Bütün paketler
  let count = 0;
  for (const x of [...all, tv]) for (const st of x.log) {
    count++;
    const raw = JSON.stringify(st);
    assert(!/"(picks|stakes|reqs|asked|origin|hadMasa|know|off)":/.test(raw));
    if (st.masa.ask?.key === 'trojan') assert(!/"gift"|tuzak|Tuzak/.test(JSON.stringify({ ...st.masa, news: [] })));
    if (x !== c) assert(!st.masa.moles.length);
    if (x === tv) assert(!st.masa.ask && !st.masa.picked && !st.myCards.length);
    if (st.masa.picked) assert(x === a || x === b);
  }
  for (const x of [...all, tv]) x.s.disconnect();
  return count;
}

(async () => {
  const [x, y] = await Promise.all([table(3), table(4)]);
  console.log(`TAMAM: masa kartları ağ testi geçti (3 kişi: ${x}, 4 kişi: ${y} paket).`);
  process.exit(0);
})().catch((e) => { console.error('HATA:', e.stack); process.exit(1); });
