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
  G.act(room, p, 'settings', { style: 'klasik', extras: { crisis: false, stars: false }, ...settings });
  // Kart hazırlığı ayrıca test ediliyor (test/yalan.js): burada herkes hemen hazır olur.
  const act = (x, t, d) => { G.act(room, x, t, d); if (t === 'start' && room.phase === 'prep') for (const y of ps) G.act(room, y, 'ready'); };
  return { room, ps, view: (x) => G.view(room, x && x.id, none), act };
}
const rejects = (fn, re) => assert.throws(fn, (e) => e instanceof G.GameError && re.test(e.message));
// Zamana bağlı alanı atıp karşılaştırılabilir görünüm.
const blind = (v) => JSON.stringify({ ...v, now: 0 });
// Elleri belli, açık tekliften başlayan oyun: hands = { oyuncu sırası: [jokerler] }.
function cards(hands, n = 3, settings = {}) {
  const g = setup(n, settings);
  g.act(g.ps[0], 'start');
  if (settings.mode !== 'reverse') Object.assign(g.room.auction, { mode: 'open', boxed: false });
  g.ps.forEach((p, i) => { g.room.cards[p.id] = hands[i] || []; });
  return g;
}
const tests = {
  'form: ±3 içinde, gizli, aşama bitince görünür'() {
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
    // Kaos'un krizleri test/kaos.js içinde
    for (const id of Object.keys(G.CRISES).filter((k) => !G.CRISES[k].kaos)) for (const budgets of [[100, 50, 0], [0, 0, 0], [8, 8, 3]]) {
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
    for (const k of ['futbol', 'superlig', 'rap', 'garaj', 'yasam']) {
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
  'kadro gücü: 90 ve üstü (joker dahil) 6 puan fazla sayılır'() {
    const { room, ps, act, view } = setup(2, { extras: { crisis: false, form: false } });
    act(ps[0], 'start');
    const its = getCategory('futbol').items;
    const at = (r) => its.find((i) => i.rating === r);
    ps[0].roster = [{ itemId: at(90).id, slot: 'GK', price: 0, boost: 0 }, { itemId: at(80).id, slot: 'GK', price: 0, boost: 10 }, { itemId: at(89).id, slot: 'GK', price: 0, boost: 0 }];
    ps[1].roster = [{ itemId: at(92).id, slot: 'GK', price: 0, boost: -8 }];
    room.phase = 'final';
    const sc = (p) => view(p).scores.find((s) => s.pid === p.id);
    assert.equal(sc(ps[0]).stars, 2);
    assert.equal(sc(ps[0]).star, 4);
    assert.equal(sc(ps[1]).stars, 0);
  },
  'düello: inatlaşınca başlar, gizlidir, yüksek yazan alır'() {
    const start = (n = 3) => {
      const t = setup(n);
      t.act(t.ps[0], 'start');
      for (let i = 0; i < 6; i++) { assert.equal(t.room.auction.mode, 'open'); t.act(t.ps[i % 2], 'bid', { amount: 10 + i }); }
      assert.equal(t.room.auction.mode, 'duel');
      return t;
    };
    const t = start();
    const [a, b, c] = t.ps;
    rejects(() => t.act(b, 'seal', { amount: 14 }), /altına/);
    rejects(() => t.act(b, 'pass'), /çekilemez/);
    rejects(() => t.act(a, 'seal', { amount: 15 }), /en az/);
    t.act(a, 'seal', { amount: 40 });
    for (const x of [b, c, null]) { const v = t.view(x).auction; assert.equal(v.mySealed, null); assert.equal(v.reveal, null); assert.equal(v.high, 15); assert(!/[:,[]40[,}\]]/.test(JSON.stringify({ ...v, item: null }))); }
    t.act(c, 'pass');
    t.act(b, 'bid', { amount: 30 });
    assert.equal(t.room.auction.state, 'sold');
    assert.equal(a.budget, 60);
    assert.equal(a.roster.length, 1);
    // Eşitlikte önde olan alır.
    const e = start(2);
    e.act(e.ps[0], 'seal', { amount: 20 }); e.act(e.ps[1], 'seal', { amount: 20 });
    assert.equal(e.room.auction.result.pid, e.ps[1].id);
    // Öndeki oyundan çıkarsa kalanlar sürdürür, oyun kilitlenmez.
    const l = start(3);
    l.act(l.ps[0], 'seal', { amount: 25 }); l.act(l.ps[2], 'seal', { amount: 0 });
    l.act(l.ps[1], 'leave');
    assert.equal(l.room.auction.state, 'sold');
    assert.equal(l.room.auction.result.pid, l.ps[0].id);
    // Casus parası teklifi bozamaz.
    const s = start(2);
    s.act(s.ps[0], 'seal', { amount: 95 });
    rejects(() => s.act(s.ps[0], 'spy'), /para kalmaz/);
  },
  'ters artırma: fiyat düşer, ilk basan alır'() {
    const { room, ps, act, view } = setup(3, { mode: 'reverse' });
    act(ps[0], 'start');
    const a = room.auction;
    assert.equal(a.mode, 'reverse');
    assert.equal(a.start, 40);
    const at = (x) => { a.fallAt = Date.now() - x * 11000; };
    a.fallMs = 11000;
    at(-0.1);
    assert.equal(G.botView(room).price, 40);
    let last = 41;
    for (let x = 0; x <= 1.1; x += 0.05) { at(x); const p = G.botView(room).price; assert(p <= last && p >= 1); last = p; }
    assert.equal(last, 1);
    at(0.3);
    const p = G.botView(room).price;
    rejects(() => act(ps[0], 'bid', { amount: 40 }), /bas/);
    ps[1].budget = p - 10;
    rejects(() => act(ps[1], 'grab', {}), /yetmiyor/);
    act(ps[2], 'pass'); // istemediği rakiplere görünmez
    assert.equal(view(ps[2]).auction.status[ps[2].id], 'passed');
    for (const x of [ps[0], ps[1], null]) assert.equal(view(x).auction.status[ps[2].id], 'in');
    act(ps[0], 'grab', { seen: 1 }); // gecikme payı en çok $3
    assert.equal(ps[0].budget, 100 - (p - 3));
    assert.equal(view(ps[1]).auction.result.pid, ps[0].id);
    rejects(() => act(ps[2], 'grab', {}), /Geç kaldın/);
  },
  'ters artırmada gizli kutu: çıkar, içi satılana kadar sızmaz'() {
    const { room, ps, act, view } = setup(3, { mode: 'reverse' });
    act(ps[0], 'start');
    const a = room.auction;
    a.boxed = true;
    a.fallAt = Date.now() - 1000;
    for (const x of [ps[0], null]) {
      const v = view(x).auction;
      assert.equal(v.item.id, 'gizli');
      assert(!JSON.stringify(v).includes(a.item));
    }
    act(ps[1], 'grab', {});
    assert.equal(view(ps[0]).auction.item.id, a.item);
  },
  'ihale kartları: 3 joker + 3 blöf dağıtılır, eli ve sayısı sadece sahibi görür'() {
    const kinds = (h) => [h.filter((k) => !G.CARDS[k].bluff).length, h.filter((k) => G.CARDS[k].bluff).length];
    for (const [settings, n, cat] of [[{}, 35], [{ fast: true }, 35], [{ mode: 'reverse' }, 27], [{}, 35, 'rap'], [{ extras: { spy: false, crisis: false } }, 34]]) {
      const seen = new Set();
      for (let k = 0; k < 25; k++) {
        const { room, ps, act, view } = setup(3, settings, cat);
        act(ps[0], 'start');
        for (const p of ps) {
          assert.equal(new Set(room.cards[p.id]).size, 6);
          assert.deepEqual(kinds(room.cards[p.id]), [3, 3]);
          assert.deepEqual(view(p).myCards.map((c) => c.key), room.cards[p.id]);
          room.cards[p.id].forEach((c) => seen.add(c));
        }
        assert.deepEqual(view(null).myCards, []);
        const before = [ps[1], null].map((x) => blind(view(x)));
        room.cards[ps[0].id] = [];
        if (!JSON.stringify(before).includes('grabcard')) assert.deepEqual([ps[1], null].map((x) => blind(view(x))), before);
      }
      assert.equal(seen.size, n, `${JSON.stringify(settings)}: ${Object.keys(G.CARDS).filter((c) => !seen.has(c))}`);
      if (settings.mode) assert(!seen.has('raise') && !seen.has('hammer') && !seen.has('fbid'));
    }
    // Aynı kart aynı oyunda ikinci kişiye, havuz yettikçe gelmez; art arda oyunlarda eldekiler değişir. İki kişide İftira yok.
    for (let k = 0; k < 20; k++) {
      const { room, ps, act } = setup(3);
      const hands = [];
      for (let g = 0; g < 3; g++) {
        act(ps[0], 'start');
        assert.equal(new Set(ps.flatMap((p) => room.cards[p.id].slice(0, 3))).size, 9);
        hands.push(room.cards[ps[0].id].slice());
        room.phase = 'final'; act(ps[0], 'restart');
      }
      assert(hands.every((h, i) => !i || h.filter((c) => hands[i - 1].includes(c)).length <= 2), JSON.stringify(hands));
      const two = setup(2);
      two.act(two.ps[0], 'start');
      assert(!Object.values(two.room.cards).flat().includes('ifra'));
    }
    const d = setup(3, { mode: 'draft' });
    d.act(d.ps[0], 'start');
    assert.deepEqual(d.view(d.ps[0]).myCards, []);
    const off = setup(3, { extras: { cards: false } });
    off.act(off.ps[0], 'start');
    assert.deepEqual(off.view(off.ps[0]).myCards, []);
    rejects(() => off.act(off.ps[0], 'card', { key: 'half' }), /kapalı/);
  },
  'ihale jokeri: ihalede bir joker, reddedilen yanmaz, kullanılınca herkes görür'() {
    const { room, ps, act, view } = cards({ 0: ['half', 'raise', 'scope'] });
    rejects(() => act(ps[1], 'card', { key: 'half' }), /sende yok/);
    rejects(() => act(ps[0], 'card', { key: 'raise' }), /önde olan yok/);
    assert.equal(room.cards[ps[0].id].length, 3);
    act(ps[0], 'card', { key: 'half' });
    for (const x of [ps[1], null]) assert.deepEqual(view(x).auction.cards, [{ pid: ps[0].id, key: 'half', target: null }]);
    rejects(() => act(ps[0], 'card', { key: 'scope' }), /tek joker/);
    act(ps[1], 'bid', { amount: 5 });
    act(ps[0], 'pass'); act(ps[2], 'pass');
    assert.equal(room.auction.state, 'sold');
    rejects(() => act(ps[0], 'card', { key: 'scope' }), /ihale sürerken/);
  },
  'indirim ve kabart: kazanan yarı fiyat öder; fiyatın %20’si ($3-8) kartı kullanana geçer'() {
    const { room, ps, act, view } = cards({ 0: ['half'], 1: ['raise'] });
    act(ps[0], 'card', { key: 'half' });
    act(ps[0], 'bid', { amount: 25 });
    rejects(() => act(ps[1], 'card', { key: 'raise', target: ps[2].id }), /değişti/);
    act(ps[1], 'card', { key: 'raise', target: ps[0].id });
    act(ps[1], 'pass'); act(ps[2], 'pass');
    assert.deepEqual([ps[0].budget, ps[1].budget], [100 - 13 - 5, 105]);
    const v = view(null).auction;
    assert.deepEqual([v.result.price, v.result.paid, v.tolls], [25, 13, [{ by: ps[1].id, of: ps[0].id, amount: 5 }]]);
    assert.deepEqual([ps[0].roster[0].price, room.stage.results[0].price, room.stage.results[0].bid], [13, 13, 25]);
    // En az 3, en çok 8; önde olan değişirse pay yok; elinde kalandan fazlası alınmaz.
    for (const [price, budget, last, toll] of [[2, 100, 1, 3], [90, 100, 1, 8], [22, 100, 1, 4], [20, 100, 2, 0], [12, 13, 1, 1], [12, 12, 1, 0]]) {
      const g = cards({ 0: ['raise'] });
      g.ps[last].budget = budget;
      g.act(g.ps[1], 'bid', { amount: last === 1 ? price : 12 });
      g.act(g.ps[0], 'card', { key: 'raise' });
      if (last === 2) g.act(g.ps[2], 'bid', { amount: price });
      for (const p of g.ps) if (p !== g.ps[last]) g.act(p, 'pass');
      assert.deepEqual([g.ps[last].budget, g.ps[0].budget], [budget - price - toll, 100 + toll]);
    }
    const one = cards({ 0: ['half'] });
    one.act(one.ps[0], 'card', { key: 'half' });
    one.act(one.ps[0], 'bid', { amount: 1 });
    one.act(one.ps[1], 'pass'); one.act(one.ps[2], 'pass');
    assert.equal(one.ps[0].budget, 99);
  },
  'dürbün: sıradakini ve 5 puanlık aralığını sadece bakan görür; mevki biterken yanmaz'() {
    const at = new Set();
    for (let k = 0; k < 60; k++) {
      const { room, ps, act, view } = cards({ 0: ['scope'] });
      const next = room.peek.item;
      act(ps[0], 'card', { key: 'scope' });
      const s = view(ps[0]).auction.scoped;
      const real = Math.max(40, Math.min(99, getCategory('futbol').byId[next].rating + (room.form?.[next] || 0)));
      assert.deepEqual([s.id, s.rating, s.hi - s.lo], [next, null, 4]);
      assert(s.lo <= real && real <= s.hi);
      at.add(real - s.lo);
      for (const x of [ps[1], null]) assert(!JSON.stringify(view(x)).includes(`"${next}"`) && !JSON.stringify(view(x)).includes('"lo"'));
      for (const p of ps) act(p, 'pass');
      room.lots = { count: 99, at: 0 };
      G.skip(room);
      assert.deepEqual([view(ps[0]).auction.mine.range, view(ps[1]).auction.mine.range], [[s.lo, s.hi], null]);
    }
    assert(at.size >= 4, 'gerçek puan aralıkta hep aynı yerde olmamalı');
    const g = cards({ 0: ['scope'] });
    const c = getCategory('futbol');
    const slot = c.slots[0].key;
    for (const p of g.ps.slice(1)) for (const it of c.items.filter((x) => x.slot === slot && x.id !== g.room.auction.item && x.id !== g.room.peek.item).slice(0, c.slots[0].count)) p.roster.push({ itemId: it.id, slot, price: 0, boost: 0 });
    rejects(() => g.act(g.ps[0], 'card', { key: 'scope' }), /sırada kimse yok/);
    assert.deepEqual(g.room.cards[g.ps[0].id], ['scope']);
  },
  'sustur: teklif veremez, pası yanmaz, öndeki susturulamaz'() {
    const { room, ps, act, view } = cards({ 0: ['mute'] });
    act(ps[1], 'bid', { amount: 4 });
    rejects(() => act(ps[0], 'card', { key: 'mute', target: ps[1].id }), /Önde/);
    rejects(() => act(ps[0], 'card', { key: 'mute', target: ps[0].id }), /rakip seç/);
    rejects(() => act(ps[0], 'card', { key: 'mute' }), /rakip seç/);
    const passes = room.stage.passes[ps[2].id];
    act(ps[0], 'card', { key: 'mute', target: ps[2].id });
    rejects(() => act(ps[2], 'bid', { amount: 9 }), /veremezsin/);
    assert.equal(view(null).auction.status[ps[2].id], 'muted');
    act(ps[0], 'pass');
    assert.equal(room.auction.state, 'sold');
    assert.equal(room.stage.passes[ps[2].id], passes);
    // Kimse almazsa susturulan çarka da girmez, pası da yanmaz.
    const g = cards({ 0: ['mute'] }, 2);
    g.room.stage.passes = Object.fromEntries(g.ps.map((p) => [p.id, 0]));
    g.act(g.ps[0], 'card', { key: 'mute', target: g.ps[1].id });
    g.act(g.ps[0], 'pass');
    assert.deepEqual([g.room.auction.state, g.room.auction.result.candidates], ['wheel', [g.ps[0].id]]);
    // Kapalı zarfta zarfını veren susturulamaz; susturulan beklenmez.
    const z = cards({ 0: ['mute', 'hammer', 'raise'] });
    z.room.auction.mode = 'sealed';
    for (const k of ['hammer', 'raise']) rejects(() => z.act(z.ps[0], 'card', { key: k }), /zarf/);
    z.act(z.ps[1], 'seal', { amount: 3 });
    rejects(() => z.act(z.ps[0], 'card', { key: 'mute', target: z.ps[1].id }), /susturulamaz/);
    z.act(z.ps[0], 'card', { key: 'mute', target: z.ps[2].id });
    z.act(z.ps[0], 'seal', { amount: 0 });
    assert.equal(z.room.auction.result.pid, z.ps[1].id);
    // Ters artırma: gizlice pas geçmiş kişi seçilirse pas geçtiği belli olmaz.
    const r = cards({ 0: ['mute'] }, 3, { mode: 'reverse' });
    r.act(r.ps[1], 'pass');
    assert.deepEqual(r.view(r.ps[0]).myCards[0].targets.slice().sort(), [r.ps[1].id, r.ps[2].id].sort());
    r.act(r.ps[0], 'card', { key: 'mute', target: r.ps[1].id });
    assert.equal(r.view(r.ps[2]).auction.status[r.ps[1].id], 'muted');
    assert.equal(r.room.auction.status[r.ps[1].id], 'passed');
    // Öndeki ayrılınca susturulan geri dönmez ama eski teklifi geçerlidir.
    const l = cards({ 0: ['mute'] });
    l.act(l.ps[2], 'bid', { amount: 3 }); l.act(l.ps[1], 'bid', { amount: 6 });
    l.act(l.ps[0], 'card', { key: 'mute', target: l.ps[2].id });
    l.act(l.ps[1], 'leave');
    assert.deepEqual([l.room.auction.bidder, l.room.auction.status[l.ps[2].id]], [l.ps[2].id, 'muted']);
  },
  'çekiç: süre 3 saniyeye iner, sonraki teklifler de en fazla 3 saniye verir; teklifsiz olmaz'() {
    const { room, ps, act } = cards({ 0: ['hammer'], 1: ['hammer'] });
    rejects(() => act(ps[0], 'card', { key: 'hammer' }), /teklif vermeli/);
    act(ps[2], 'bid', { amount: 2 });
    act(ps[0], 'card', { key: 'hammer' });
    const left = room.auction.deadline - Date.now();
    assert(left <= 3000 && left > 2900);
    rejects(() => act(ps[1], 'card', { key: 'hammer' }), /3 saniyeden az/);
    act(ps[1], 'bid', { amount: 3 });
    assert(room.auction.deadline - Date.now() <= 3000);
    act(ps[0], 'spy'); // casus da uzatamaz
    assert(room.auction.deadline - Date.now() <= 3000);
  },
  'zehir: satılana kadar sadece "biri dokundu" görünür, sonra −10 kalıcı'() {
    const sent = [];
    G.setOnChange((room, only) => sent.push(only));
    for (const [mode, settings] of [['open', {}], ['mystery', {}], ['sealed', {}], ['duel', {}], ['reverse', { mode: 'reverse' }]]) {
      const { room, ps, act, view } = cards({ 0: ['poison', 'half'], 1: ['poison'] }, 3, settings);
      room.auction.mode = mode;
      const id = room.auction.item;
      if (mode === 'duel') Object.assign(room.auction, { high: 5, bidder: ps[2].id, bids: [{ pid: ps[2].id, amount: 5 }] });
      act(ps[1], 'spy');
      const real = view(ps[1]).auction.spied;
      const look = () => [ps[1], ps[2], null].map((x) => blind(view(x)));
      const before = look().map((x) => x.replace('"touches":0', '"touches":1'));
      sent.length = 0;
      act(ps[0], 'card', { key: 'poison' });
      assert.deepEqual(sent, [undefined], 'uyarı aynı anda herkese gider');
      assert.deepEqual(look(), before);
      assert.equal(view(ps[0]).auction.cards[0].key, 'poison');
      rejects(() => act(ps[0], 'card', { key: 'half' }), /tek joker/);
      act(ps[1], 'card', { key: 'poison' }); // ikinci zehir: ilkini ele vermez, üst üste binmez
      assert.deepEqual(view(ps[1]).auction.cards, [{ pid: ps[1].id, key: 'poison', target: null, print: null }]);
      assert.equal(view(ps[1]).auction.spied, real);
      assert.deepEqual(view(ps[2]).auction.fx, []);
      if (mode === 'reverse') act(ps[2], 'grab', {});
      else if (['sealed', 'duel'].includes(mode)) { act(ps[2], 'seal', { amount: 7 }); act(ps[0], 'seal', { amount: 0 }); act(ps[1], 'seal', { amount: 0 }); }
      else { act(ps[2], 'bid', { amount: 7 }); act(ps[0], 'pass'); act(ps[1], 'pass'); }
      for (const x of [...ps, null]) {
        const v = view(x);
        assert(![ps[0], ps[1]].some((p) => JSON.stringify(v.auction.fx).includes(p.id)) || v.auction.fx[0].prints.length, 'ad sadece parmak izinde olabilir');
        assert.deepEqual(v.auction.fx.map((f) => [f.key, f.amount, f.mine]), [['poison', -10, x === ps[0] || x === ps[1]]]);
        assert.deepEqual([v.auction.item.rating, v.players[2].roster[0].rating, v.players[2].roster[0].boost], [null, null, -10]);
      }
      assert.deepEqual([ps[2].roster[0].itemId, ps[2].roster[0].boost], [id, -10]);
    }
    G.setOnChange(() => {});
    // Boşa giderse iz kalmaz; çarkta ise çark durana kadar söylenmez.
    const g = cards({ 0: ['poison'] });
    g.act(g.ps[0], 'card', { key: 'poison' });
    for (const p of g.ps) g.act(p, 'pass');
    assert.equal(g.room.auction.state, 'discarded');
    assert.deepEqual(g.view(g.ps[1]).auction.fx, []);
    assert.deepEqual(g.room.poisoned, {});
    const w = cards({ 0: ['poison'] });
    w.room.stage.passes = Object.fromEntries(w.ps.map((p) => [p.id, 0]));
    w.act(w.ps[0], 'card', { key: 'poison' });
    for (const p of w.ps) w.act(p, 'pass');
    assert.equal(w.room.auction.state, 'wheel');
    assert.deepEqual(w.view(w.ps[1]).auction.fx, []);
  },
  'gizli kartlar: kullanınca rakipte ve TVde hiçbir şey değişmez, ağdan da belli olmaz'() {
    const sent = [];
    G.setOnChange((room, only) => sent.push(only));
    for (const key of Object.keys(G.CARDS).filter((k) => G.CARDS[k].secret && !G.CARDS[k].touch && !G.CARDS[k].kaos)) {
      const { room, ps, act, view } = cards({ 0: [key] });
      room.seq = 5; // gizli kutu ilk iki ihalede çıkmaz
      act(ps[1], 'bid', { amount: 5 });
      if (key === 'escape') act(ps[0], 'bid', { amount: 6 });
      const look = () => [ps[1], ps[2], null].map((x) => blind(view(x)));
      const before = look();
      sent.length = 0;
      act(ps[0], 'card', { key, target: view(ps[0]).myCards[0].targets?.[0] || view(ps[0]).myCards[0].options?.[0].id });
      assert.deepEqual(look(), before, key);
      assert.deepEqual(sent, [ps[0].id], key);
      assert.deepEqual(room.cards[ps[0].id], []);
    }
    G.setOnChange(() => {});
  },
  'doping: satılınca açılır, puana işler'() {
    const g = cards({ 0: ['doping'] });
    const [a, b, c] = g.ps;
    g.act(a, 'card', { key: 'doping' });
    const id = g.room.auction.item;
    g.act(b, 'bid', { amount: 4 }); g.act(a, 'pass'); g.act(c, 'pass');
    assert.deepEqual([a, b].map((x) => g.view(x).auction.fx.map((f) => [f.key, f.mine, 'by' in f])), [[['doping', true, false]], [['doping', false, false]]]);
    assert.deepEqual([b.roster[0].boost, g.room.poisoned[id]], [5, 5]);
  },
  'yazı tura: ya bedava ya iki katı; paranın yarısından fazlası teklif edilemez'() {
    const paid = new Set();
    for (let k = 0; k < 40; k++) {
      const { ps, act, view } = cards({ 0: ['coin'] });
      act(ps[0], 'card', { key: 'coin' });
      rejects(() => act(ps[0], 'bid', { amount: 51 }), /en fazla \$50/);
      act(ps[0], 'bid', { amount: 50 }); act(ps[1], 'pass'); act(ps[2], 'pass');
      const { flip, result } = view(null).auction;
      assert.equal(result.paid, flip.win ? 0 : 100);
      assert.equal(ps[0].budget, 100 - result.paid);
      paid.add(result.paid);
    }
    assert.equal(paid.size, 2);
    // Teklifi zaten sınırı aşıyorsa ya da fiyat sınırı geçtiyse açılmaz; kapalı zarf, casus, Sen al ve ters artırma da sınıra uyar.
    const g = cards({ 0: ['coin'], 1: ['coin'], 2: ['force'] });
    g.act(g.ps[0], 'bid', { amount: 51 });
    rejects(() => g.act(g.ps[0], 'card', { key: 'coin' }), /yarısından/);
    rejects(() => g.act(g.ps[1], 'card', { key: 'coin' }), /geçti/);
    const f = cards({ 0: ['coin'], 2: ['force'] });
    f.act(f.ps[0], 'card', { key: 'coin' });
    assert.equal(f.view(f.ps[0]).auction.mine.cap, 50);
    f.act(f.ps[1], 'bid', { amount: 48 });
    assert.deepEqual(f.view(f.ps[2]).myCards[0].barred.map((x) => x.why), ['Parası yetmiyor', 'Zaten önde']);
    f.ps[0].budget = 104; f.act(f.ps[0], 'bid', { amount: 50 });
    rejects(() => f.act(f.ps[0], 'spy'), /para kalmaz/);
    const z = cards({ 0: ['coin'], 1: ['coin'] });
    z.room.auction.mode = 'sealed';
    z.act(z.ps[1], 'seal', { amount: 60 });
    rejects(() => z.act(z.ps[1], 'card', { key: 'coin' }), /yarısından/);
    z.act(z.ps[0], 'card', { key: 'coin' });
    rejects(() => z.act(z.ps[0], 'seal', { amount: 51 }), /en fazla \$50/);
    const r = cards({ 0: ['coin'] }, 3, { mode: 'reverse' });
    r.ps[0].budget = 10;
    r.act(r.ps[0], 'card', { key: 'coin' });
    rejects(() => r.act(r.ps[0], 'grab', {}), /en fazla \$5/);
  },
  'sen al: teklif seçilenin olur'() {
    const { room, ps, act, view } = cards({ 1: ['force'] });
    act(ps[2], 'bid', { amount: 5 });
    rejects(() => act(ps[1], 'card', { key: 'force', target: ps[2].id }), /Zaten önde/);
    act(ps[1], 'card', { key: 'force', target: ps[0].id });
    assert.deepEqual([room.auction.bidder, room.auction.high], [ps[0].id, 8]);
    act(ps[1], 'pass'); act(ps[2], 'pass');
    assert.deepEqual([ps[0].budget, room.auction.state], [92, 'sold']);
    const poor = cards({ 0: ['force'] });
    poor.ps[1].budget = 6; poor.ps[2].budget = 7;
    poor.act(poor.ps[2], 'bid', { amount: 5 });
    assert.deepEqual(poor.view(poor.ps[0]).myCards[0].targets, []);
    rejects(() => poor.act(poor.ps[0], 'card', { key: 'force', target: poor.ps[1].id }), /kimse yok/);
    assert.deepEqual(poor.view(poor.ps[0]).myCards[0].barred.map((x) => x.why), ['Parası yetmiyor', 'Zaten önde']);
  },
  'değiştir: sıradaki gelir, fiyat ve önde olan aynı kalır, casus bilgisi taşınmaz'() {
    const { room, ps, act, view } = cards({ 0: ['swap'] });
    const next = room.peek.item;
    const old = room.auction.item;
    act(ps[1], 'spy');
    act(ps[1], 'bid', { amount: 9 });
    act(ps[0], 'card', { key: 'swap' });
    const v = view(ps[1]).auction;
    assert.deepEqual([v.item.id, v.high, v.bidder, v.spied], [next, 9, ps[1].id, null]);
    assert(room.peek.item !== next && room.peek.item !== old);
    act(ps[0], 'pass'); act(ps[2], 'pass');
    assert.deepEqual([ps[1].roster[0].itemId, ps[1].budget], [next, 81]);
  },
  'çarka at: teklif boşa gider, kart bedavaya birine çıkar'() {
    for (const settings of [{}, { mode: 'reverse' }]) {
      const { room, ps, act, view } = cards({ 0: ['towheel'] }, 3, settings);
      if (!settings.mode) act(ps[1], 'bid', { amount: 30 });
      act(ps[0], 'card', { key: 'towheel' });
      const v = view(null).auction;
      assert.deepEqual([v.state, v.result.candidates.length, ps[1].budget], ['wheel', 3, 100]);
      assert.equal(room.stage.passes[ps[2].id], getCategory('futbol').slots[0].count);
      rejects(() => act(ps[1], 'bid', { amount: 40 }), /açık artırma yok|geç|kapan|artık|Şu an/i);
    }
  },
  'körebe: fiyat ve önde olan sadece seçilenden gizlenir'() {
    const { room, ps, act, view } = cards({ 0: ['blind'] });
    act(ps[1], 'bid', { amount: 17 });
    act(ps[0], 'card', { key: 'blind', target: ps[2].id });
    const v = view(ps[2]).auction;
    assert.deepEqual([v.blind, v.high, v.bidder, v.bids, v.bidCount], [true, 0, null, [], 0]);
    assert.equal(view(ps[1]).auction.high, 17);
    assert.throws(() => act(ps[2], 'bid', { amount: 12 }), (e) => /Yetmedi/.test(e.message) && !/17|18/.test(e.message));
    act(ps[2], 'bid', { amount: 25 });
    assert.equal(room.auction.high, 25);
    act(ps[0], 'pass'); act(ps[1], 'pass');
    assert.deepEqual([view(ps[2]).auction.blind, view(ps[2]).auction.high], [false, 25]);
  },
  'kart çal: tek uygun kart varsa seçim beklemeden geçer'() {
    const { room, ps, act, view } = cards({ 0: ['grabcard', 'half'], 1: ['half', 'poison'] });
    assert.deepEqual(view(ps[0]).myCards[0].targets, [ps[1].id]);
    act(ps[0], 'card', { key: 'grabcard', target: ps[1].id });
    assert.deepEqual([room.cards[ps[0].id], room.cards[ps[1].id]], [['half', 'poison'], ['half']]);
    assert.equal(view(ps[0]).auction.mine.stole, 'poison');
    assert(!JSON.stringify(view(ps[2]).auction).includes('"poison",') && view(ps[2]).auction.mine.stole === null);
  },
  'sahte casus: rakiplere gerçeği gibi görünür, bedava, satılınca açıklanır'() {
    const real = cards({ 0: [] }), fake = cards({ 0: ['fspy'] });
    rejects(() => fake.act(fake.ps[0], 'card', { key: 'fspy', target: 'x:iyi' }), /seç/);
    real.act(real.ps[0], 'spy'); fake.act(fake.ps[0], 'card', { key: 'fspy', target: `${fake.ps[0].id}:iyi` });
    real.act(real.ps[0], 'mood', { mood: 'iyi' });
    rejects(() => fake.act(fake.ps[0], 'mood', { mood: 'iyi' }), /Seçim bitti/);
    fake.room.auction.asks = {}; fake.room.auction.moods = { [fake.ps[0].id]: 'iyi' }; // zamanlayıcı etkilesim.js'te denenir
    const pub = (g, i) => { const v = g.view(g.ps[i]); return [v.auction.spies.map((id) => g.ps.findIndex((p) => p.id === id)), Object.values(v.auction.moods), v.auction.lies, v.auction.cards, v.players.map((p) => [p.budget, p.spyLeft])]; };
    assert.deepEqual(pub(fake, 1), pub(real, 1));
    assert.deepEqual([fake.ps[0].budget, fake.ps[0].spyLeft, fake.view(fake.ps[0]).auction.spies, fake.view(fake.ps[0]).auction.spied], [100, 3, [], null]);
    fake.act(fake.ps[1], 'bid', { amount: 2 }); fake.act(fake.ps[0], 'pass'); fake.act(fake.ps[2], 'pass');
    const v = fake.view(fake.ps[1]);
    assert.deepEqual([v.auction.lies.map((x) => [x.key, x.pid]), v.auction.spies, v.players[0].budget], [[['fspy', fake.ps[0].id]], [], 100]);
  },
  'sahte teklif ve kaçış: sonda kalırsa kart öncekine, onun fiyatından gider'() {
    for (const key of ['fbid', 'escape']) {
      const { room, ps, act, view } = cards({ 0: [key] });
      rejects(() => act(ps[0], 'card', { key }), key === 'fbid' ? /başka biri/ : /sende olmalı/);
      act(ps[1], 'bid', { amount: 10 });
      if (key === 'escape') { act(ps[0], 'bid', { amount: 14 }); act(ps[0], 'bid', { amount: 15 }); }
      if (key === 'fbid') for (const target of [undefined, 2, 9]) rejects(() => act(ps[0], 'card', { key, target }), /seç/);
      act(ps[0], 'card', { key, target: 5 });
      const v = view(ps[1]).auction;
      assert.deepEqual([v.high, v.bidder, v.bids.at(-1)], [15, ps[0].id, { pid: ps[0].id, amount: 15 }]);
      assert(!JSON.stringify(view(ps[1])).includes('fake'));
      act(ps[1], 'pass'); act(ps[2], 'pass');
      const w = view(null).auction;
      assert.deepEqual([w.result.pid, w.result.price, w.lies[0].won, ps[0].budget, ps[1].budget], [ps[1].id, 10, true, 100, 90]);
      // Üstüne çıkılırsa normal satış; önceki teklif veren ayrılırsa blöf yapanın elinde kalır.
      for (const leave of [false, true]) {
        const g = cards({ 0: [key] });
        g.act(g.ps[1], 'bid', { amount: 10 });
        if (key === 'escape') g.act(g.ps[0], 'bid', { amount: 15 });
        g.act(g.ps[0], 'card', { key, target: 5 });
        if (leave) g.act(g.ps[1], 'leave'); else { g.act(g.ps[2], 'bid', { amount: 16 }); g.act(g.ps[1], 'pass'); }
        g.act(leave ? g.ps[2] : g.ps[0], 'pass');
        const r = g.room.auction.result;
        assert.deepEqual([r.pid, r.price], leave ? [g.ps[0].id, 15] : [g.ps[2].id, 16]);
        assert(!g.view(null).auction.lies[0].won);
      }
    }
  },
  'sahte pas: çekilmiş görünür ama teklif verebilir'() {
    const { room, ps, act, view } = cards({ 0: ['fpass'], 1: ['mute'] });
    act(ps[1], 'bid', { amount: 5 });
    act(ps[0], 'card', { key: 'fpass', target: 'pas' });
    for (const x of [ps[1], ps[2], null]) assert.equal(view(x).auction.status[ps[0].id], 'withdrew');
    assert.equal(view(ps[0]).auction.status[ps[0].id], 'in');
    assert.deepEqual(view(ps[1]).myCards[0].targets, [ps[2].id]);
    act(ps[0], 'bid', { amount: 6 });
    assert.equal(view(ps[1]).auction.status[ps[0].id], 'in');
    act(ps[1], 'pass'); act(ps[2], 'pass');
    assert.deepEqual([view(null).auction.result.pid, view(null).auction.lies[0].key], [ps[0].id, 'fpass']);
  },
  'sahte bütçe: sıradaki ihaleden başlar, üç ihale harcamayla birlikte tutarlı kalır, sonunda açıklanır'() {
    for (const target of ['az', 'cok']) {
      const g = cards({ 0: ['fcash', 'fcash'] });
      const { room, ps, act, view } = g;
      const next = () => { room.lots = { count: 99, at: 0 }; G.skip(room); Object.assign(room.auction, { mode: 'open', boxed: false }); for (const p of ps) room.auction.status[p.id] = 'in'; };
      ps[0].budget = 60;
      rejects(() => act(ps[0], 'card', { key: 'fcash' }), /seç/);
      act(ps[0], 'pass'); // yarıştan çekilen de kurabilir
      const before = JSON.stringify(blind(view(ps[1])));
      act(ps[0], 'card', { key: 'fcash', target });
      assert.equal(JSON.stringify(blind(view(ps[1]))), before);
      const shown = view(ps[0]).auction.mine.cash.as;
      const d = shown - 60;
      assert(Math.abs(d) >= 10 && Math.abs(d) <= 25 && d < 0 === (target === 'az'));
      act(ps[1], 'pass'); act(ps[2], 'pass');
      assert.equal(view(ps[1]).players[0].budget, 60);
      let real = 60;
      for (let k = 0; k < 3; k++) {
        next();
        const see = () => [ps[1], null].map((x) => view(x).players[0].budget);
        assert.deepEqual([see(), view(ps[0]).players[0].budget], [[real + d, real + d], real]);
        if (k === 0) { ps[0].cards = null; rejects(() => act(ps[0], 'card', { key: 'fcash', target }), /zaten sürüyor/); }
        act(ps[0], 'bid', { amount: 5 }); act(ps[1], 'pass'); act(ps[2], 'pass');
        real -= 5;
        assert.deepEqual([see(), view(ps[1]).auction.lies.map((x) => [x.key, x.pid])], k < 2 ? [[real + d, real + d], []] : [[real, real], [['fcash', ps[0].id]]]);
      }
      assert.deepEqual(room.cash, {});
    }
    // Önde olan en az teklifi kadar (Yazı turada iki katı) parası varmış gibi görünür; yoksa yalan ortaya çıkardı.
    const g = cards({ 0: [] });
    g.room.cash = { [g.ps[0].id]: { off: -25, left: 2, on: true } };
    g.ps[0].budget = 50;
    g.act(g.ps[0], 'bid', { amount: 24 });
    assert.equal(g.view(null).players[0].budget, 25);
    g.room.auction.coin = [g.ps[0].id];
    assert.equal(g.view(null).players[0].budget, 48);
  },
  'şişirme: rakipler fazla görür, gerçek hesap değişmez'() {
    const { room, ps, act, view } = cards({ 0: ['puff'] });
    rejects(() => act(ps[0], 'card', { key: 'puff', target: 9 }), /seç/);
    act(ps[0], 'card', { key: 'puff', target: 5 });
    act(ps[0], 'bid', { amount: 8 });
    rejects(() => act(ps[0], 'card', { key: 'puff', target: 5 }), /sende yok/);
    assert.deepEqual([view(ps[1]).auction.high, view(ps[1]).auction.bids.at(-1).amount, view(ps[0]).auction.high], [13, 13, 8]);
    assert(!JSON.stringify(view(ps[1]).auction).includes(':8'));
    assert.throws(() => act(ps[1], 'bid', { amount: 10 }), /\$14/);
    act(ps[1], 'pass'); act(ps[2], 'pass');
    assert.deepEqual([room.auction.result.price, ps[0].budget], [8, 92]);
  },
  'perdeler: sıradaki kart rakiplere yanlış görünür, sahibine doğru; satılınca açılır'() {
    const next = (g) => { // sıradaki ihaleyi sayaç beklemeden aç
      const a = g.room.auction;
      for (const p of g.ps) if (a.status[p.id] === 'in') g.act(p, 'pass');
      assert.equal(a.state, 'discarded');
      G.skip(g.room);
    };
    for (const key of ['disguise']) {
      const g = cards({ 0: [key] });
      const real = g.room.peek.item;
      g.act(g.ps[0], 'card', { key, target: 'yildiz' });
      assert.equal(g.view(g.ps[0]).auction.mine.nextVeil.item.id, real);
      next(g);
      Object.assign(g.room.auction, { mode: 'open', boxed: false });
      assert.equal(g.room.auction.item, real);
      const mine = g.view(g.ps[0]).auction;
      assert.deepEqual([mine.item.id, mine.boxed, mine.mine.veil.key], [real, false, key]);
      const name = getCategory('futbol').byId[real].name;
      for (const x of [g.ps[1], null]) {
        const v = g.view(x).auction;
        assert.deepEqual(v.lies, []);
        assert(!JSON.stringify(v).includes(real) && !JSON.stringify(v).includes(name));
        assert.deepEqual([v.boxed, v.mode], [false, 'open']);
        assert.equal(v.item.slot, mine.item.slot);
      }
      g.act(g.ps[1], 'bid', { amount: 2 }); g.act(g.ps[0], 'pass'); g.act(g.ps[2], 'pass');
      const v = g.view(null).auction;
      assert.deepEqual([v.item.id, v.lies[0].key, v.lies[0].pid, v.boxed], [real, key, null, false]); // perdeyi kimin kurduğu yazılmaz
      assert.equal(g.view(g.ps[0]).auction.lies[0].pid, g.ps[0].id);
    }
    const r = cards({ 0: ['redcard'] });
    r.act(r.ps[0], 'card', { key: 'redcard', target: r.ps[1].id });
    next(r);
    assert.deepEqual([r.view(null).auction.banned, r.room.auction.status[r.ps[1].id]], [[r.ps[1].id], undefined]);
    assert.throws(() => r.act(r.ps[1], 'bid', { amount: 5 }));
    G.skip(r.room);
    assert.deepEqual([r.view(null).auction.banned, r.room.auction.status[r.ps[1].id]], [[], 'in']);
  },
  'kart ihalesi: kazanan kartı eline alır, blöfü sadece alan görür'() {
    for (const [key, settings] of [['coin', {}], ['fpass', {}], ['coin', { mode: 'reverse' }]]) {
      const { room, ps, act, view } = cards({ 0: ['half'], 1: ['coin'] }, 3, settings);
      const next = room.peek.item;
      G.startLot(room, key);
      const bluff = key === 'fpass';
      for (const x of [...ps, null]) {
        const v = view(x).auction;
        assert.deepEqual([v.lot.key, v.lot.bluff, v.item.id], [bluff ? null : key, bluff, 'kart']);
        assert(!bluff || !JSON.stringify(v).includes('Sahte pas'));
      }
      rejects(() => act(ps[0], 'card', { key: 'half' }), /Kart ihalesinde/);
      rejects(() => act(ps[0], 'spy'), /Kart ihalesinde/);
      const passes = blind(room.stage.passes);
      act(ps[2], 'pass');
      let paid = 7;
      if (settings.mode) { act(ps[1], 'grab', {}); paid = room.auction.high; assert(paid <= 20); } else { act(ps[1], 'bid', { amount: 7 }); act(ps[0], 'pass'); }
      assert.deepEqual([room.auction.state, ps[1].budget, ps[1].roster.length], ['sold', 100 - paid, 0]);
      assert.deepEqual(room.cards[ps[1].id], ['coin', key]);
      assert.equal(blind(room.stage.passes), passes);
      assert.deepEqual([ps[0], null, ps[1]].map((x) => view(x).auction.lot.key), [bluff ? null : key, bluff ? null : key, key]);
      G.skip(room);
      assert.equal(room.auction.item, next);
      if (!settings.mode && !bluff) { // aynı karttan iki tane varsa kullanınca teki gider
        Object.assign(room.auction, { mode: 'open', boxed: false });
        act(ps[1], 'card', { key: 'coin' });
        assert.deepEqual(room.cards[ps[1].id], ['coin']);
      }
    }
    // Bütün kartlar ellerdeyse satış gelmez, oyun sürer.
    const full = cards({ 0: Object.keys(G.CARDS) });
    for (let k = 0; k < 40; k++) { full.room.seq = 50 + k; G.skip(full.room); assert(!full.room.auction.lot && full.room.auction.item); }
    // Kimse istemezse çark dönmez, pas yanmaz.
    const g = cards({});
    g.room.stage.passes = Object.fromEntries(g.ps.map((p) => [p.id, 0]));
    G.startLot(g.room, 'coin');
    for (const p of g.ps) g.act(p, 'pass');
    assert.equal(g.room.auction.state, 'discarded');
    assert.deepEqual(g.room.stage.results, []);
  },
  'bir ihalede 1 joker + 1 blöf'() {
    const { ps, act } = cards({ 0: ['half', 'coin', 'fspy', 'fpass'] });
    act(ps[0], 'card', { key: 'half' }); act(ps[0], 'card', { key: 'fspy', target: `${ps[1].id}:kotu` });
    rejects(() => act(ps[0], 'card', { key: 'coin' }), /tek joker/);
    rejects(() => act(ps[0], 'card', { key: 'fpass' }), /tek blöf/);
  },
  'eski kayıt: ihale jokeri alanları yoksa çökmez'() {
    const { room, ps, act, view } = cards({});
    delete room.cards; delete room.poisoned; delete room.log; delete room.frames; delete room.truth; delete room.past; delete room.said;
    for (const x of [...ps, null]) assert.deepEqual(view(x).myCards, []);
    act(ps[0], 'bid', { amount: 3 }); act(ps[1], 'pass'); act(ps[2], 'pass');
    assert.equal(ps[0].budget, 97);
    G.skip(room); Object.assign(room.auction, { mode: 'open', status: Object.fromEntries(ps.map((p) => [p.id, 'in'])) }); room.cards = { [ps[0].id]: ['mute'] };
    act(ps[1], 'bid', { amount: 3 }); act(ps[0], 'card', { key: 'mute', target: ps[2].id });
    room.phase = 'jokerResult'; act(ps[0], 'next');
    assert.equal(view(ps[1]).night.step, 'vote');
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
