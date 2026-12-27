// Ağ testi: gerçek sunucu, 4 telefon ve bir TV. Bağlantı hazırlıkta ve suçlamadan sonra kopar, geri bağlanınca kaldığı yerden sürer.
// Her istemciye giden ham paketler tutulur; rakibin eli, kart değişimi, blöf ve suçlama sonucu hiçbirinde olmamalı.
process.env.PORT = process.env.TEST_PORT || '3988';
process.env.TAKAS_SPEED = '1';
process.env.TAKAS_SAVE = require('path').join(require('os').tmpdir(), `takas-gizli-${process.pid}.json`);
const assert = require('assert');
const { io } = require('socket.io-client');
const G = require('../server/game');
require('../server/index.js');
const URL = `http://localhost:${process.env.PORT}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, m) => { for (let i = 0; i < 200; i++) { if (f()) return; await wait(15); } throw new Error(`olmadı: ${m}`); };
setTimeout(() => { console.error('HATA: zaman aşımı'); process.exit(1); }, 40000);

function client() {
  const c = { log: [], st: null, s: io(URL, { transports: ['websocket'] }) };
  c.s.on('state', (st) => { c.st = st; c.log.push(st); });
  c.s.on('joined', (j) => (c.ses = j));
  c.emit = (ev, d) => new Promise((r) => c.s.emit(ev, d, r));
  c.act = async (type, d) => { const r = await c.emit('act', { type, ...d }); return r.ok ? 'ok' : r.error; };
  return c;
}
async function drop(c) { // bağlantı kopar, telefon kendi oturumuyla döner
  c.s.disconnect();
  await wait(60);
  c.s.connect();
  await new Promise((r) => c.s.once('connect', r));
  assert.equal((await c.emit('resume', { code: c.ses.code, token: c.ses.token })).ok, true);
}

(async () => {
  const [a, b, c, d] = [0, 1, 2, 3].map(client);
  const tv = client();
  await a.emit('create', { name: 'A', categoryId: 'futbol' });
  const code = a.ses.code;
  for (const [x, name] of [[b, 'B'], [c, 'C'], [d, 'D']]) await x.emit('join', { code, name });
  await tv.emit('tv', { code });
  const room = G.rooms.get(code);
  await a.act('settings', { extras: { crisis: false } });
  await a.act('start');
  const all = [a, b, c, d];
  await until(() => [...all, tv].every((x) => x.st?.phase === 'prep'), 'hazırlık');
  for (const x of all) assert.deepEqual(x.st.myCards.map((k) => k.key), room.cards[x.st.me]);
  assert.deepEqual([tv.st.myCards, tv.st.prep.swapped, tv.st.myLies], [[], null, null]);

  // Kart değişimi sadece değiştirene haber verilir.
  await wait(60);
  const n = [b, c, d, tv].map((x) => x.log.length);
  assert.equal(await a.act('swapCard', { key: a.st.myCards.find((k) => k.swap).key }), 'ok');
  await until(() => a.st.prep.swapped, 'değişim');
  await wait(60);
  assert.deepEqual([b, c, d, tv].map((x) => x.log.length), n);
  const hand = a.st.myCards.map((k) => k.key);
  const end = a.st.prep.deadline;
  await b.act('ready');
  await drop(a);
  await until(() => a.st.phase === 'prep' && a.st.players[1].ready, 'hazırlığa dönüş');
  assert.deepEqual([a.st.myCards.map((k) => k.key), a.st.prep.deadline, !!a.st.prep.swapped], [hand, end, true]);
  assert.match(await a.act('swapCard', { key: hand[1] }), /hakkını kullandın/);
  // Kopuk kalan oyuncu hazırlığı kilitlemez: diğerleri hazır, süre dolunca başlar.
  d.s.disconnect();
  for (const x of [a, c]) await x.act('ready');
  assert.equal(room.phase, 'prep');
  while (room.phase === 'prep') await wait(100);
  assert(Date.now() - end < 1500 && room.phase === 'auction', 'süre dolunca başlamalı');
  await drop(d);
  await until(() => d.st.phase === 'auction', 'ihaleye dönüş');

  // Blöf ve suçlama
  Object.assign(room.auction, { mode: 'open', boxed: false });
  room.cards[a.st.me] = ['fbid'];
  await b.act('bid', { amount: 10 });
  assert.equal(await a.act('card', { key: 'fbid', target: 5 }), 'ok');
  await until(() => [...all, tv].every((x) => x.st.auction.high === 15), 'sahte teklif');
  const m = [a, b, d, tv].map((x) => x.log.length);
  const stop = room.auction.deadline;
  assert.equal(await c.act('accuse', { bid: c.st.auction.bidId }), 'ok');
  await until(() => c.st.auction.mine.accused, 'suçlama');
  await wait(60);
  assert.deepEqual([a, b, d, tv].map((x) => x.log.length), m, 'suçlama kimseye haber verilmemeli');
  assert.equal(room.auction.deadline, stop);
  assert.match(await d.act('accuse', { bid: d.st.auction.bidId }), /başkası suçladı/);
  assert.match(await tv.act('accuse', { bid: 2 }), /bağlı değilsin/);
  await drop(c);
  await until(() => c.st.auction?.mine?.accused, 'suçlamaya dönüş');
  assert.deepEqual([c.st.myLies, c.st.auction.mine.accused.amount], [1, 15]);
  assert.match(await c.act('accuse', { bid: c.st.auction.bidId }), /bir kez/);
  for (const x of [b, c, d]) await x.act('pass');
  await until(() => [...all, tv].every((x) => x.st.auction.state === 'sold'), 'satış');
  for (const x of [...all, tv]) {
    assert.deepEqual(x.st.auction.accuse.map((y) => [y.by, y.of, y.truth, y.paid]), [[c.st.me, a.st.me, true, 6]]);
    assert.deepEqual(x.st.players.map((p) => p.budget), [94, 90, 106, 100]);
  }

  // İmzasız kazık ağda: b, d'nin parmak iziyle c'yi susturur. Diğerlerinin paketinde b'nin adı geçmez, iz sahte olduğunu söylemez.
  G.skip(room);
  Object.assign(room.auction, { mode: 'open', boxed: false, lot: undefined });
  Object.assign(room.auction, room.auction.item ? {} : { item: room.peek.item });
  room.auction.status = Object.fromEntries(all.map((x) => [x.st.me, 'in']));
  room.cards[b.st.me] = ['ifra', 'mute'];
  const k = [a, c, d, tv].map((x) => x.log.length);
  assert.equal(await b.act('card', { key: 'ifra', target: d.st.me }), 'ok');
  await until(() => b.st.auction?.mine?.frame === d.st.me, 'iftira');
  await wait(60);
  assert.deepEqual([a, c, d, tv].map((x) => x.log.length), k, 'iftira kimseye haber verilmemeli');
  assert.equal(await b.act('card', { key: 'mute', target: c.st.me }), 'ok');
  await until(() => [a, c, d, tv].every((x) => x.st.auction?.cards.length), 'sustur');
  for (const x of [a, c, d, tv]) assert.deepEqual(x.st.auction.cards, [{ pid: null, key: 'mute', target: c.st.me, print: d.st.me }]);
  assert.equal(b.st.auction.cards[0].pid, b.st.me);

  // Bütün paketler: ihale sürerken blöf, suçlama ya da rakip eli yok.
  let count = 0;
  for (const x of [...all, tv]) for (const st of x.log) {
    count++;
    if (!st.me) assert(!st.myCards.length && st.myLies == null && !st.prep?.swapped && !st.auction?.mine);
    assert(st.players.every((p) => !('cards' in p) && !('lieLeft' in p)));
    if (st.auction && ['bidding', 'wheel'].includes(st.auction.state)) {
      assert(!/"(fake|truth|bluffed|lieLeft|bidSeq|log|framed|frames|forced|shown|past)":(?!null)/.test(JSON.stringify(st)));
      assert.deepEqual([st.auction.lies, st.auction.accuse], [[], []]);
      if (st.auction.mine?.accused) assert.equal(x, c);
      if (st.auction.mine?.bluff) assert.equal(x, a);
      if (st.auction.mine?.frame) assert.equal(x, b);
      if (x !== b) assert(st.auction.cards.every((y) => y.pid !== b.st.me));
    }
  }
  console.log(`TAMAM: ağ ve gizlilik testi geçti (${count} paket denetlendi).`);
  process.exit(0);
})().catch((e) => { console.error('HATA:', e.stack); process.exit(1); });
