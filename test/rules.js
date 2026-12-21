// Kural testleri: sunucu açmadan casus, tahmin, tefeci, form, kriz, hızlı mod ve ceza çarkı.
process.env.TAKAS_SAVE = require('path').join(require('os').tmpdir(), `takas-rules-${process.pid}.json`);
process.env.TAKAS_SPEED = '1';
process.env.TAKAS_PENALTY = '1'; // oyunda kapalı, kodu bozulmasın diye testi sürüyor
const assert = require('assert');
const G = require('../server/game');
const { getCategory } = require('../server/db');
const none = new Set();
const code = () => G.rooms.size;

function setup(n = 3, settings = {}, cat = 'futbol') {
  const { room, p } = G.createRoom('A', cat);
  const ps = [p];
  for (let i = 1; i < n; i++) ps.push(G.joinRoom(room.code, 'BCD'[i - 1]).p);
  G.act(room, p, 'settings', { extras: { crisis: false }, ...settings });
  return { room, ps, view: (x) => G.view(room, x && x.id, none), act: (x, t, d) => G.act(room, x, t, d) };
}
const rejects = (fn, re) => assert.throws(fn, (e) => e instanceof G.GameError && re.test(e.message));
const tests = {
  'form: ±5 içinde, gizli, aşama bitince görünür'() {
    const { room, ps, act, view } = setup();
    act(ps[0], 'start');
    const v = Object.values(room.form);
    assert(v.every((x) => Math.abs(x) <= 5) && v.some((x) => x > 0) && v.some((x) => x < 0));
    assert.equal(view(ps[0]).auction.item.rating, null);
    assert.equal(view(ps[0]).auction.item.form, 0);
    room.revealedSlots.push('GK');
    const id = room.auction.item;
    const it = view(ps[0]).auction.item;
    assert.equal(it.rating, Math.max(40, Math.min(99, getCategory('futbol').byId[id].rating + room.form[id])));
    assert.equal(it.form, room.form[id]);
  },
  'form kapalıyken reyting değişmez'() {
    const { room, ps, act } = setup(2, { extras: { form: false, crisis: false } });
    act(ps[0], 'start');
    assert.equal(room.form, null);
  },
  'casus: $10, 3 hak, sadece bakan görür, herkes baktığını bilir'() {
    const { room, ps, act, view } = setup();
    act(ps[0], 'start');
    act(ps[0], 'spy');
    assert.equal(ps[0].budget, 90);
    assert.equal(view(ps[0]).players[0].spyLeft, 2);
    assert.equal(typeof view(ps[0]).auction.spied, 'number');
    for (const x of [ps[1], ps[2], null]) { assert.equal(view(x).auction.spied, null); assert.deepEqual(view(x).auction.spies, [ps[0].id]); assert.equal(view(x).auction.item.rating, null); }
    rejects(() => act(ps[0], 'spy'), /zaten/);
    ps[0].spyLeft = 0; room.auction.spies = [];
    rejects(() => act(ps[0], 'spy'), /bitti/);
    ps[1].budget = 9;
    rejects(() => act(ps[1], 'spy'), /lazım/);
    act(ps[2], 'bid', { amount: 95 });
    rejects(() => act(ps[2], 'spy'), /para kalmaz/);
  },
  'tahmin: teklif verebilen yapamaz, bilen $1 alır'() {
    const { room, ps, act, view } = setup();
    act(ps[0], 'start');
    room.auction.mode = 'open';
    rejects(() => act(ps[2], 'guess', { amount: 5 }), /verebilirken/);
    act(ps[2], 'pass');
    act(ps[2], 'guess', { amount: 7 });
    rejects(() => act(ps[2], 'guess', { amount: 8 }), /yaptın/);
    assert.equal(view(ps[0]).auction.guesses, null);
    assert.equal(view(ps[2]).auction.myGuess, 7);
    act(ps[0], 'bid', { amount: 7 });
    act(ps[1], 'pass');
    assert.equal(room.auction.state, 'sold');
    assert.equal(ps[2].budget, 101);
    assert.deepEqual(view(ps[0]).auction.hits, [ps[2].id]);
  },
  'tefeci: $5 altında bir kez, finalde −0.5'() {
    const { room, ps, act, view } = setup(2);
    act(ps[0], 'start');
    rejects(() => act(ps[0], 'loan'), /inince/);
    ps[0].budget = 3;
    act(ps[0], 'loan');
    assert.equal(ps[0].budget, 23);
    ps[0].budget = 0;
    rejects(() => act(ps[0], 'loan'), /bir kez/);
    for (const p of ps) p.roster = [{ itemId: 'GK-' + 'x', slot: 'GK', price: 0, boost: 0 }];
    const ids = getCategory('futbol').items.slice(0, 2).map((i) => i.id);
    ps.forEach((p, i) => (p.roster[0].itemId = ids[i]));
    room.phase = 'final';
    const s = view(ps[0]).scores.find((x) => x.pid === ps[0].id);
    assert.equal(s.loan, 0.5);
    assert.equal(s.avg, s.base + s.chem - 0.5);
  },
  'krizler: bütçe eksiye düşmez, kurallar uygulanır'() {
    for (const id of Object.keys(G.CRISES)) for (const budgets of [[100, 50, 0], [0, 0, 0], [8, 8, 3]]) {
      const { room, ps } = setup();
      ps.forEach((p, i) => (p.budget = budgets[i]));
      const c = G.triggerCrisis(room, id);
      assert(ps.every((p) => p.budget >= 0), id);
      ps.forEach((p, i) => assert.equal(p.budget - budgets[i], c.changes.filter((x) => x.pid === p.id).reduce((s, x) => s + x.n, 0), id));
      if (id === 'tax' && budgets[0] === 100) assert.equal(ps[0].budget, 85);
      if (id === 'robin' && budgets[0] === 100) assert.deepEqual(ps.map((p) => p.budget), [90, 50, 10]);
    }
  },
  'hızlı mod: 6 slot, her birinden 1'() {
    for (const k of ['futbol', 'rap', 'garaj', 'yasam']) {
      const { ps, view } = setup(4, { fast: true }, k);
      const v = view(ps[0]);
      assert.equal(v.category.slots.length, 6, k);
      assert(v.category.slots.every((s) => s.count === 1));
      if (v.category.layout) assert.equal(v.category.layout.flat().length, 6);
      assert.equal(v.protectCount, 2);
      assert.equal(v.settings.bidTime, 6);
    }
  },
  'ceza: başkasına gizli, sonuncu çevirir'() {
    const { room, ps, act, view } = setup();
    act(ps[1], 'penalty', { text: '  Bulaşıkları   yıka ' });
    assert.equal(view(ps[1]).myPenalty, 'Bulaşıkları yıka');
    assert(!JSON.stringify(view(ps[0])).includes('Bulaşıkları') && !JSON.stringify(view(null)).includes('Bulaşıkları'));
    act(ps[0], 'start');
    const ids = getCategory('futbol').items.slice().sort((a, b) => b.rating - a.rating);
    [ids[0], ids[150], ids.at(-1)].forEach((it, i) => (ps[i].roster = [{ itemId: it.id, slot: it.slot, price: 0, boost: 0 }]));
    room.phase = 'final';
    rejects(() => act(ps[1], 'spin'), /sonuncu/);
    act(ps[2], 'spin');
    assert.equal(room.penalty.pid, ps[2].id);
    assert(room.penalty.options.length >= 4 && room.penalty.options.some((o) => o.text === 'Bulaşıkları yıka'));
    rejects(() => act(ps[2], 'spin'), /zaten/);
  },
  'TV görünümü hamle bilgisi taşımaz'() {
    const { ps, act, view } = setup();
    act(ps[0], 'start');
    const v = view(null);
    assert.equal(v.me, null);
    assert.equal(v.dev, null);
    assert(v.players.every((p) => p.captain === null && p.protected === null));
  },
};
let bad = 0;
for (const [name, fn] of Object.entries(tests)) {
  try { fn(); console.log('✓', name); } catch (e) { bad++; console.error('✗', name, '\n ', e.stack.split('\n').slice(0, 4).join('\n  ')); }
}
console.log(bad ? `${bad} kural testi başarısız` : 'TAMAM: kural testleri geçti.', `(${code()} oda)`);
process.exit(bad ? 1 : 0);
