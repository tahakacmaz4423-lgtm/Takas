// Kart sınıfları, kart hazırlığı ve YALAN (blöf yakalama) kuralları. Sayaçlar sahte saatle çalışır, bekleme yok.
const save = require('path').join(require('os').tmpdir(), `takas-yalan-${process.pid}.json`);
process.env.TAKAS_SAVE = save;
process.env.TAKAS_SPEED = '1';
const clock = require('./saat');
const assert = require('assert');
const fs = require('fs');
const G = require('../server/game');
const { decide } = require('../server/bots');
const none = new Set();
const KEYS = Object.keys(G.CARDS);

function lobby(n = 3, settings = {}, cat = 'futbol') {
  const { room, p } = G.createRoom('A', cat);
  const ps = [p];
  for (let i = 1; i < n; i++) ps.push(G.joinRoom(room.code, 'BCD'[i - 1]).p);
  G.act(room, p, 'settings', { style: 'klasik', ...settings, extras: { crisis: false, form: false, ...settings.extras } });
  return { room, ps, view: (x) => G.view(room, x && x.id, none), act: (x, t, d) => G.act(room, x, t, d) };
}
// Elleri belli, açık teklifte başlayan oyun.
function game(hands = {}, n = 3, settings = {}) {
  const g = lobby(n, settings);
  g.act(g.ps[0], 'start');
  for (const p of g.ps) g.act(p, 'ready');
  if (settings.mode !== 'reverse') Object.assign(g.room.auction, { mode: 'open', boxed: false });
  g.ps.forEach((p, i) => { g.room.cards[p.id] = hands[i] || []; });
  // Suçlama: ekrandaki teklifin kimliğiyle.
  g.lie = (x, bid) => g.act(x, 'accuse', { bid: bid ?? g.view(x).auction.bidId });
  g.pass = (...l) => l.forEach((x) => g.act(x, 'pass'));
  g.sum = () => g.ps.reduce((s, p) => s + p.budget, 0);
  return g;
}
const rejects = (fn, re) => assert.throws(fn, (e) => e instanceof G.GameError && re.test(e.message));
const flat = (v) => JSON.stringify({ ...v, now: 0 });
const cls = (k) => G.CARDS[k].cls;

const tests = {
  'sınıflar: 39 kartın hepsinde sınıf, koşul ve etkileşim kuralı var'() {
    assert.equal(KEYS.length, 39); // 4'ü sadece Kaos'ta
    assert.deepEqual(['saldiri', 'masa', 'blof'].map((c) => KEYS.filter((k) => cls(k) === c).length), [7, 11, 10]);
    for (const k of ['pass', 'back', 'lens', 'dice', 'big', 'hide', 'fog', 'golden']) assert(!KEYS.includes(k), `kaldırılan kart: ${k}`);
    for (const k of KEYS) {
      const c = G.CARDS[k];
      assert(G.CLASSES[c.cls], k);
      assert.equal(c.cls === 'blof', !!c.bluff, k);
      assert(c.when && c.short && c.short.length <= 32 && Array.isArray(c.rounds), k);
      assert(Object.keys(c.mix).length, k);
      for (const m of Object.keys(c.mix)) assert(G.CARDS[m] || ['duel', 'yalan'].includes(m), `${k}: ${m}`);
    }
    for (const id of Object.keys(G.CLASSES)) assert(KEYS.filter((k) => cls(k) === id).length >= 1, id);
    assert.deepEqual(KEYS.filter((k) => G.CARDS[k].caught).sort(), ['escape', 'fbid', 'puff']);
  },
  'dağıtım: 1 Kazık, 1 Masa, 1 Koz, 3 Blöf; tekrar yok'() {
    for (const n of [2, 3, 4]) for (let k = 0; k < 25; k++) {
      const { room, ps, act } = lobby(n);
      const mine = [];
      for (let g = 0; g < 3; g++) {
        act(ps[0], 'start');
        for (const p of ps) {
          const h = room.cards[p.id];
          assert.equal(new Set(h).size, 6);
          assert.deepEqual([cls(h[0]), cls(h[1]), h.slice(3).map(cls)], ['saldiri', 'masa', ['blof', 'blof', 'blof']]);
          assert(['ekonomi', 'savunma', 'bilgi', 'risk'].includes(cls(h[2])));
        }
        // Aynı oyunda aynı joker iki kişiye gelmez, art arda üç oyunda kişiye aynı kart gelmez.
        assert.equal(new Set(ps.flatMap((p) => room.cards[p.id].slice(0, 3))).size, 3 * n);
        mine.push(...room.cards[ps[0].id]);
        act(ps[0], 'restart');
      }
      assert(new Set(mine).size >= 15);
    }
  },
  'dağıtım: moda uygun kart yoksa geçerli alternatif gelir'() {
    for (let k = 0; k < 25; k++) {
      const { room, ps, act } = lobby(4, { mode: 'reverse' });
      act(ps[0], 'start');
      for (const p of ps) assert(new Set(room.cards[p.id]).size === 6 && room.cards[p.id].every((c) => G.CARDS[c].rounds.includes('reverse')));
    }
    const eco = KEYS.filter((k) => cls(k) === 'ekonomi');
    const old = eco.map((k) => G.CARDS[k].rounds);
    for (const k of eco) G.CARDS[k].rounds = [];
    try {
      const { room, ps, act } = lobby(4);
      act(ps[0], 'start');
      for (const p of ps) {
        const h = room.cards[p.id];
        assert(new Set(h).size === 6 && !h.some((c) => eco.includes(c)) && h.filter((c) => !G.CARDS[c].bluff).length === 3);
      }
    } finally { eco.forEach((k, i) => (G.CARDS[k].rounds = old[i])); }
  },
  'hazırlık: 15 sn, herkes sadece kendi elini görür, süre dolunca başlar'() {
    const { room, ps, act, view } = lobby(4);
    act(ps[0], 'start');
    const v = view(ps[0]);
    assert.deepEqual([v.phase, v.auction, v.prep.total, v.prep.deadline - Date.now()], ['prep', null, 15000, 15000]);
    assert.deepEqual(v.myCards.map((c) => c.key), room.cards[ps[0].id]);
    assert.deepEqual(view(null).myCards, []);
    // Rakibin eli değişse de kimsenin görünümü değişmez.
    const before = [ps[1], ps[2], null].map((x) => flat(view(x)));
    room.cards[ps[0].id] = [];
    assert.deepEqual([ps[1], ps[2], null].map((x) => flat(view(x))), before);
    rejects(() => act(ps[1], 'bid', { amount: 5 }), /teklif verilemez/);
    clock.advance(14900);
    assert.equal(room.phase, 'prep');
    clock.advance(200);
    assert.deepEqual([room.phase, room.auction.state, room.prep], ['auction', 'bidding', null]);
    rejects(() => act(ps[0], 'ready'), /bitti/);
    rejects(() => act(ps[0], 'swapCard', { key: 'half' }), /hazırlıkta/);
  },
  'hazırlık: bir kart, aynı sınıftan başka kartla; rakibe belli olmaz'() {
    for (let k = 0; k < 40; k++) {
      const { room, ps, act, view } = lobby(3);
      act(ps[0], 'start');
      const hand = room.cards[ps[0].id].slice();
      const key = hand[k % 6];
      const sent = [];
      G.setOnChange((_r, only) => sent.push(only));
      const before = [ps[1], null].map((x) => flat(view(x)));
      rejects(() => act(ps[0], 'swapCard', { key: KEYS.find((c) => !hand.includes(c)) }), /sende yok/);
      act(ps[0], 'swapCard', { key });
      G.setOnChange(() => {});
      assert.deepEqual(sent, [ps[0].id]);
      assert.deepEqual([ps[1], null].map((x) => flat(view(x))), before);
      const now = room.cards[ps[0].id];
      assert.equal(now.filter((c, i) => c !== hand[i]).length, 1);
      const got = now[hand.indexOf(key)];
      assert(got !== key && !hand.includes(got) && (cls(got) === cls(key) || KEYS.filter((c) => cls(c) === cls(key)).length === 1) && new Set(now).size === 6);
      assert.deepEqual(view(ps[0]).prep.swapped, { from: key, to: got });
      assert(view(ps[0]).myCards.every((c) => !c.swap));
      rejects(() => act(ps[0], 'swapCard', { key: got }), /hakkını kullandın/);
      act(ps[1], 'ready');
      rejects(() => act(ps[1], 'swapCard', { key: room.cards[ps[1].id][0] }), /Hazırım/);
    }
  },
  'hazırlık: alternatif yoksa hak yanmaz'() {
    const { room, ps, act, view } = lobby(3, { mode: 'reverse' });
    act(ps[0], 'start');
    room.cards[ps[0].id] = ['half', 'mute', ...Object.keys(G.CARDS).filter((k) => cls(k) === 'masa')];
    assert.deepEqual(view(ps[0]).myCards.filter((c) => !c.swap).map((c) => c.key), room.cards[ps[0].id].slice(2));
    rejects(() => act(ps[0], 'swapCard', { key: 'pact' }), /hakkın duruyor/);
    assert.equal(view(ps[0]).prep.swapped, null);
    act(ps[0], 'swapCard', { key: 'half' });
    assert(['doping', 'coin'].includes(room.cards[ps[0].id][0]));
  },
  'hazırlık: herkes hazırsa beklemez; ayrılan beklenmez; botlar da hazırlanır'() {
    const g = lobby(4);
    g.act(g.ps[0], 'start');
    for (const p of g.ps.slice(0, 2)) g.act(p, 'ready');
    assert.deepEqual(g.view(null).players.map((p) => p.ready), [true, true, false, false]);
    g.act(g.ps[2], 'ready');
    assert.equal(g.room.phase, 'prep');
    g.act(g.ps[3], 'leave');
    assert.equal(g.room.phase, 'auction');
    let swaps = 0;
    for (let k = 0; k < 30; k++) {
      const b = lobby(1);
      for (let i = 0; i < 3; i++) b.act(b.ps[0], 'addBot');
      b.act(b.ps[0], 'start');
      const hands = JSON.stringify(b.room.cards);
      b.act(b.ps[0], 'ready');
      clock.advance(6000);
      assert.equal(b.room.phase, 'auction', 'botlar 6 saniyede hazır olmalı');
      swaps += JSON.stringify(b.room.cards) !== hands;
      b.act(b.ps[0], 'leave');
    }
    assert(swaps > 5, 'botlar kart değiştirmeli');
  },
  'hazırlık: draftta ve kartlar kapalıyken yok'() {
    for (const s of [{ mode: 'draft' }, { extras: { cards: false } }]) {
      const { room, ps, act, view } = lobby(3, s);
      act(ps[0], 'start');
      assert.notEqual(room.phase, 'prep');
      assert.deepEqual([view(ps[0]).rules.lie, view(ps[0]).myLies], [null, null]);
    }
  },
  'YALAN doğru: sahte teklif, şişirme, kaçış; blöfçü $6 öder'() {
    for (const key of ['fbid', 'puff', 'escape']) {
      const g = game({ 0: [key] });
      const [a, b, c] = g.ps;
      g.act(b, 'bid', { amount: 10 });
      if (key === 'puff') g.act(a, 'card', { key, target: 5 });
      if (key !== 'fbid') g.act(a, 'bid', { amount: 15 });
      if (key !== 'puff') g.act(a, 'card', { key, target: 5 });
      const end = g.room.auction.deadline;
      g.lie(c);
      assert.equal(g.room.auction.deadline, end, 'süre değişmemeli');
      assert.deepEqual([g.view(c).myLies, g.view(c).auction.mine.accused, g.view(c).auction.accuse], [1, { of: a.id, amount: key === 'puff' ? 20 : 15 }, []]);
      assert(!/truth|"done"/.test(JSON.stringify(g.view(c))));
      g.pass(b, c);
      const v = g.view(null).auction;
      assert.deepEqual(v.accuse, [{ by: c.id, of: a.id, amount: key === 'puff' ? 20 : 15, truth: true, key, paid: 6 }]);
      const paid = v.result.pid === a.id ? 15 : 10;
      assert.deepEqual([c.budget, g.sum()], [106, 300 - paid]);
      assert.equal(a.budget, v.result.pid === a.id ? 79 : 94);
    }
  },
  'YALAN yanlış: gerçek teklifte suçlayan $2 öder; Sen al ile atılan teklif blöf değildir'() {
    const g = game({ 0: ['force'] });
    const [a, b, c] = g.ps;
    g.act(b, 'bid', { amount: 10 });
    g.lie(c);
    g.pass(a, c);
    assert.deepEqual(g.view(b).auction.accuse, [{ by: c.id, of: b.id, amount: 10, truth: false, key: null, paid: 2 }]);
    assert.deepEqual([a.budget, b.budget, c.budget], [100, 92, 98]);
    const f = game({ 0: ['force'], 1: ['fbid'] });
    f.act(f.ps[2], 'bid', { amount: 4 });
    f.act(f.ps[1], 'card', { key: 'fbid', target: 5 });
    f.act(f.ps[2], 'bid', { amount: 12 });
    f.act(f.ps[0], 'card', { key: 'force', target: f.ps[1].id }); // blöfçünün üstüne bu kez gerçek teklif kaldı
    f.lie(f.ps[0]);
    f.pass(f.ps[0], f.ps[2]);
    assert.equal(f.view(null).auction.accuse[0].truth, false);
  },
  'YALAN o andaki teklife bakar: sonraki Kaçış, Şişirme ve teklifler sonucu değiştirmez'() {
    { // Şişirme artık teklifle birlikte yapılır, sonradan eklenemez
      const g = game({ 0: ['puff'] });
      g.act(g.ps[0], 'bid', { amount: 5 });
      rejects(() => g.act(g.ps[0], 'card', { key: 'puff', target: 5 }), /Teklif vermeden önce/);
    }
    for (const key of ['escape']) {
      const g = game({ 0: [key] });
      const [a, b, c] = g.ps;
      g.act(b, 'bid', { amount: 10 }); g.act(a, 'bid', { amount: 15 });
      g.lie(c);
      g.act(a, 'card', { key });
      rejects(() => g.lie(b), /başkası suçladı/); // aynı teklif ikinci kez suçlanmaz, hak yanmaz
      assert.equal(g.view(b).myLies, 2);
      g.pass(b, c);
      assert.equal(g.view(null).auction.accuse[0].truth, false, key);
    }
    // Doğru suçlama, üstüne gerçek teklif gelince de doğru kalır; yeni teklif ayrıca suçlanabilir.
    const g = game({ 0: ['fbid'] }, 4);
    const [a, b, c, d] = g.ps;
    g.act(b, 'bid', { amount: 10 });
    g.act(a, 'card', { key: 'fbid', target: 5 });
    const old = g.view(c).auction.bidId;
    g.lie(c);
    g.act(b, 'bid', { amount: 20 });
    rejects(() => g.lie(d, old), /değişti/); // gecikmeli dokunuş yeni teklifi suçlamaz
    rejects(() => g.act(d, 'accuse'), /değişti/);
    g.lie(d);
    rejects(() => g.lie(c), /bir kez/);
    g.pass(a, c, d);
    assert.deepEqual(g.view(null).auction.accuse.map((x) => [x.by, x.of, x.truth, x.paid]), [[c.id, a.id, true, 6], [d.id, b.id, false, 2]]);
    assert.deepEqual(g.ps.map((p) => p.budget), [94, 82, 106, 98]);
    // Sahte teklif geçildikten sonra önceki sahte teklif yeni teklifi "sahte" yapmaz.
    assert.equal(g.room.auction.accuse[1].key, null);
  },
  'YALAN sınırları: kendine olmaz, 2 hak, çekilen de suçlayabilir, körebe ve bitmiş ihale kapalı'() {
    const g = game({ 0: ['blind'] });
    const [a, b, c] = g.ps;
    rejects(() => g.act(c, 'accuse', {}), /Önde olan yok/);
    g.act(b, 'bid', { amount: 5 });
    rejects(() => g.lie(b), /Kendi/);
    g.act(a, 'card', { key: 'blind', target: c.id });
    assert.equal(g.view(c).auction.bidId, null);
    rejects(() => g.act(c, 'accuse', { bid: 1 }), /göremiyorsun/);
    g.act(c, 'pass'); // çekilince göz açılır
    g.lie(c);
    g.pass(a);
    rejects(() => g.act(a, 'accuse', { bid: 1 }), /Şu an/);
    c.lieLeft = 0;
    G.skip(g.room);
    Object.assign(g.room.auction, { mode: 'open', boxed: false, lot: undefined });
    g.act(g.room.auction.status[a.id] ? a : b, 'bid', { amount: 5 });
    rejects(() => g.lie(c), /hakkın bitti/);
  },
  'YALAN kapalı: ters artırma, kapalı zarf, düello, kart ihalesi, draft'() {
    const g = game();
    const [a, b, c] = g.ps;
    g.act(a, 'bid', { amount: 5 });
    for (const mode of ['sealed', 'duel', 'reverse']) {
      g.room.auction.mode = mode;
      rejects(() => g.act(b, 'accuse', { bid: 1 }), /suçlama yok/);
    }
    G.startLot(g.room, 'coin');
    g.act(a, 'bid', { amount: 5 });
    rejects(() => g.act(b, 'accuse', { bid: 1 }), /suçlama yok/);
    const r = game({}, 3, { mode: 'reverse' });
    rejects(() => r.act(r.ps[0], 'accuse', { bid: 1 }), /kapalı/);
    assert.equal(r.view(r.ps[0]).myLies, null);
    const d = lobby(3, { mode: 'draft' });
    d.act(d.ps[0], 'start');
    rejects(() => d.act(d.ps[0], 'accuse', { bid: 1 }), /kapalı/);
    // Düellodan önce yapılan suçlama geçerliliğini korur, satıştan sonra sonuçlanır.
    const e = game();
    for (let i = 0; i < 5; i++) e.act(e.ps[i % 2], 'bid', { amount: 10 + i });
    e.lie(e.ps[2]);
    e.act(e.ps[1], 'bid', { amount: 15 });
    assert.equal(e.room.auction.mode, 'duel');
    assert.deepEqual(e.view(null).auction.accuse, []);
    e.act(e.ps[0], 'seal', { amount: 0 }); e.act(e.ps[1], 'seal', { amount: 15 }); e.act(e.ps[2], 'pass');
    assert.deepEqual([e.room.auction.state, e.ps.map((p) => p.budget)], ['sold', [102, 85, 98]]);
  },
  'ceza: önce ihale ödenir, para eksiye düşmez ve yoktan oluşmaz'() {
    for (const [budget, bid, paid] of [[20, 20, 0], [20, 17, 3], [20, 12, 6]]) {
      const g = game({ 0: ['puff'] });
      const [a, b, c] = g.ps;
      a.budget = budget;
      g.act(a, 'bid', { amount: bid });
      g.room.auction.bids.at(-1).shown = bid + 5; // parası yetmese de şişirmiş say
      g.lie(c);
      const before = g.sum();
      g.pass(b, c);
      assert.deepEqual([a.budget, c.budget, g.sum()], [budget - bid - paid, 100 + paid, before - bid]);
      assert.equal(g.view(null).auction.accuse[0].paid, paid);
    }
    // Parasız suçlayan yanılırsa elindeki kadar öder.
    const g = game();
    g.ps[2].budget = 2;
    g.act(g.ps[0], 'bid', { amount: 10 });
    g.lie(g.ps[2]);
    g.pass(g.ps[1], g.ps[2]);
    assert.deepEqual(g.ps.map((p) => p.budget), [92, 100, 0]);
  },
  'ihale iptal: suçlama düşer, hak geri gelir'() {
    // Çarka at
    const g = game({ 1: ['towheel'], 0: ['fbid'] });
    const [a, b, c] = g.ps;
    g.act(b, 'bid', { amount: 5 });
    g.act(a, 'card', { key: 'fbid', target: 5 });
    g.lie(c);
    assert.equal(g.view(c).myLies, 1);
    g.act(b, 'card', { key: 'towheel' });
    assert.deepEqual([g.view(c).myLies, g.sum(), g.view(null).auction.accuse], [2, 300, []]);
    clock.advance(6600);
    assert.deepEqual([g.room.auction.state, g.view(null).auction.accuse], ['given', [{ by: c.id, of: a.id, amount: 10, void: true }]]);
    // Suçlanan ayrılırsa
    const l = game();
    l.act(l.ps[1], 'bid', { amount: 5 }); l.act(l.ps[0], 'bid', { amount: 9 });
    l.lie(l.ps[2]);
    l.act(l.ps[0], 'leave');
    l.act(l.ps[2], 'pass');
    assert.deepEqual([l.room.auction.state, l.view(l.ps[2]).myLies, l.ps[1].budget, l.ps[2].budget], ['sold', 2, 95, 100]);
    // Suçlayan ayrılırsa kimse ceza ödemez
    const m = game({}, 4);
    m.act(m.ps[0], 'bid', { amount: 9 });
    m.lie(m.ps[3]);
    m.act(m.ps[3], 'leave');
    m.pass(m.ps[1], m.ps[2]);
    assert.deepEqual(m.ps.slice(0, 3).map((p) => p.budget), [91, 100, 100]);
    // Tek teklif veren ayrılınca kart ortada kalır (kimse almaz)
    const n = game();
    n.act(n.ps[0], 'bid', { amount: 9 });
    n.lie(n.ps[2]);
    n.act(n.ps[0], 'leave');
    n.pass(n.ps[1], n.ps[2]);
    assert.deepEqual([n.room.auction.state, n.view(n.ps[2]).myLies], ['discarded', 2]);
  },
  'gizlilik: suçlama sadece yapana gider; suçlanan, diğerleri ve TV bir şey görmez'() {
    const g = game({ 0: ['fbid'] });
    const [a, b, c] = g.ps;
    g.act(b, 'bid', { amount: 5 });
    g.act(a, 'card', { key: 'fbid', target: 5 });
    const look = () => [a, b, null].map((x) => flat(g.view(x)));
    const before = look();
    const sent = [];
    G.setOnChange((_r, only) => sent.push(only));
    g.lie(c);
    G.setOnChange(() => {});
    assert.deepEqual(sent, [c.id]);
    assert.deepEqual(look(), before);
  },
  'gizlilik: blöflü teklifle gerçeği rakibe, TVye ve bota tıpatıp aynı görünür'() {
    let moves = 0;
    for (let k = 0; k < 150; k++) for (const key of ['fbid', 'puff', 'escape']) {
      const g = game({ 0: [key], 2: KEYS, 1: KEYS }, 3 + (k % 2)); // rakiplerin elinde bütün kartlar: engel ve hedef listeleri de sızdırmasın
      const [a, b, c] = g.ps;
      g.act(b, 'bid', { amount: 6 + (k % 20) });
      if (key === 'puff') g.act(a, 'card', { key, target: 3 + (k % 6) });
      if (key !== 'fbid') g.act(a, 'bid', { amount: 11 + (k % 20) });
      if (key !== 'puff') g.act(a, 'card', { key, target: 3 + (k % 6) });
      const real = structuredClone(g.room);
      const x = real.auction;
      if (key === 'puff') { x.high = x.bids.at(-1).amount = x.bids.at(-1).shown; delete x.bids.at(-1).shown; }
      delete x.lies; delete x.bluffed; delete x.bids.at(-1).fake;
      for (const w of [b, c, null]) assert.equal(flat(G.view(g.room, w && w.id, none)), flat(G.view(real, w && w.id, none)), key);
      const bot = (room, p) => { const y = room.players.find((q) => q.id === p.id); return JSON.stringify(decide(room, Object.assign(Object.create(y), { bot: { style: k % 3 } }), G.botView(room))); };
      const rnd = Math.random;
      Math.random = () => 0.5;
      try {
        for (const w of [b, c]) {
          for (const r of [g.room, real]) r.cards[w.id] = [];
          const m = bot(g.room, w);
          assert.equal(m, bot(real, w), key);
          moves += m.includes('accuse');
        }
      } finally { Math.random = rnd; }
    }
    assert(moves > 10, `botlar hiç suçlamadı (${moves})`);
  },
  'gizlilik: botun gözü bağlıyken fiyat bilgisi verilmez'() {
    const g = game({ 0: ['blind'] });
    const [a, b, c] = g.ps;
    g.act(b, 'bid', { amount: 30 });
    g.act(a, 'card', { key: 'blind', target: c.id });
    const h = G.botView(g.room);
    assert.deepEqual([h.high(c), h.lead(c), h.accuse(c), h.high(a)], [0, false, null, 30]);
  },
  'yeniden bağlanma ve sunucu yeniden başlaması: hazırlık ve suçlama kaybolmaz'() {
    const p = lobby(3);
    p.act(p.ps[0], 'start');
    p.act(p.ps[0], 'swapCard', { key: p.view(p.ps[0]).myCards.find((c) => c.swap).key });
    p.act(p.ps[1], 'ready');
    const hand = p.room.cards[p.ps[0].id].slice();
    const again = G.resume(p.room.code, p.ps[0].token);
    assert.deepEqual([again.p.id, G.view(again.room, again.p.id, none).myCards.map((c) => c.key)], [p.ps[0].id, hand]);
    const g = game({ 0: ['fbid'] });
    g.act(g.ps[1], 'bid', { amount: 5 });
    g.act(g.ps[0], 'card', { key: 'fbid', target: 5 });
    g.lie(g.ps[2]);
    clock.clear();
    fs.writeFileSync(save, JSON.stringify([p.room, g.room]));
    G.rooms.clear();
    const log = console.log; console.log = () => {};
    G.loadSaved();
    console.log = log;
    const r = G.rooms.get(p.room.code);
    assert.deepEqual([r.phase, r.cards[p.ps[0].id], G.view(r, p.ps[0].id, none).prep.swapped !== null, G.view(r, null, none).players.map((x) => x.ready)], ['prep', hand, true, [false, true, false]]);
    const q = G.rooms.get(g.room.code);
    const v = G.view(q, g.ps[2].id, none);
    assert.deepEqual([v.myLies, v.auction.mine.accused.of], [1, g.ps[0].id]);
    for (const x of [1, 2]) G.act(q, q.players[x], 'pass');
    assert.deepEqual([q.auction.accuse[0].truth, q.players[2].budget], [true, 106]);
    clock.advance(15100);
    assert.equal(r.phase, 'auction');
  },
  'eski kayıt: yeni alanlar yoksa çökmez'() {
    const g = game();
    for (const p of g.ps) delete p.lieLeft;
    delete g.room.prep;
    assert.equal(g.view(g.ps[0]).myLies, 2);
    g.act(g.ps[0], 'bid', { amount: 5 });
    g.lie(g.ps[1]);
    assert.equal(g.view(g.ps[1]).myLies, 1);
    g.pass(g.ps[1], g.ps[2]);
    assert.equal(g.ps[0].budget, 97);
  },
};
let bad = 0;
for (const [name, fn] of Object.entries(tests)) {
  try { fn(); console.log('✓', name); } catch (e) { bad++; console.error('✗', name, '\n ', e.stack.split('\n').slice(0, 14).join('\n  ')); }
}
console.log(bad ? `${bad} test başarısız` : 'TAMAM: kart ve YALAN testleri geçti.');
fs.rmSync(save, { force: true });
process.exit(bad ? 1 : 0);
