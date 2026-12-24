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
  G.act(room, p, 'settings', { extras: { crisis: false, stars: false }, ...settings });
  return { room, ps, view: (x) => G.view(room, x && x.id, none), act: (x, t, d) => G.act(room, x, t, d) };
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
  'ihale jokeri: 3 farklı dağıtılır, eli ve sayısı sadece sahibi görür'() {
    for (const [settings, n] of [[{}, 7], [{ fast: true }, 7], [{ mode: 'reverse' }, 5]]) {
      const seen = new Set();
      for (let k = 0; k < 25; k++) {
        const { room, ps, act, view } = setup(3, settings);
        act(ps[0], 'start');
        for (const p of ps) { assert.equal(new Set(room.cards[p.id]).size, 3); assert.deepEqual(view(p).myCards.map((c) => c.key), room.cards[p.id]); room.cards[p.id].forEach((c) => seen.add(c)); }
        assert.deepEqual(view(null).myCards, []);
        const before = [ps[1], null].map((x) => blind(view(x)));
        room.cards[ps[0].id] = [];
        assert.deepEqual([ps[1], null].map((x) => blind(view(x))), before);
      }
      assert.equal(seen.size, n);
      if (settings.mode) assert(!seen.has('raise') && !seen.has('hammer'));
    }
    const d = setup(3, { mode: 'draft' });
    d.act(d.ps[0], 'start');
    assert.deepEqual(d.view(d.ps[0]).myCards, []);
    const off = setup(3, { extras: { cards: false } });
    off.act(off.ps[0], 'start');
    assert.deepEqual(off.view(off.ps[0]).myCards, []);
    rejects(() => off.act(off.ps[0], 'card', { key: 'half' }), /kapalı/);
  },
  'ihale jokeri: ihalede bir tane, reddedilen yanmaz, kullanılınca herkes görür'() {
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
  'indirim ve kabart: önce yarı (yukarı yuvarlanır), sonra +5, bütçeyi aşmaz'() {
    const { room, ps, act, view } = cards({ 0: ['half'], 1: ['raise'] });
    act(ps[0], 'card', { key: 'half' });
    act(ps[0], 'bid', { amount: 25 });
    rejects(() => act(ps[1], 'card', { key: 'raise', target: ps[2].id }), /değişti/);
    act(ps[1], 'card', { key: 'raise', target: ps[0].id });
    act(ps[1], 'pass'); act(ps[2], 'pass');
    assert.equal(ps[0].budget, 100 - 18);
    assert.deepEqual([view(null).auction.result.price, view(null).auction.result.paid], [25, 18]);
    assert.equal(ps[0].roster[0].price, 18);
    assert.deepEqual([room.stage.results[0].price, room.stage.results[0].bid], [18, 25]);
    // Önde olan değişirse kabartma ona geçmez; parası yetmeyen elindeki kadar öder.
    for (const [last, budget, left] of [[2, 100, 80], [1, 13, 0]]) {
      const g = cards({ 0: ['raise'] });
      g.ps[last].budget = budget;
      g.act(g.ps[1], 'bid', { amount: 12 });
      g.act(g.ps[0], 'card', { key: 'raise' });
      if (last === 2) g.act(g.ps[2], 'bid', { amount: 20 });
      for (const p of g.ps) if (p !== g.ps[last]) g.act(p, 'pass');
      assert.equal(g.ps[last].budget, left);
    }
    const one = cards({ 0: ['half'] });
    one.act(one.ps[0], 'card', { key: 'half' });
    one.act(one.ps[0], 'bid', { amount: 1 });
    one.act(one.ps[1], 'pass'); one.act(one.ps[2], 'pass');
    assert.equal(one.ps[0].budget, 99);
  },
  'ek pas: hak artar, çarka düşeni kurtarır'() {
    const { room, ps, act } = cards({ 0: ['pass'], 1: ['pass'] });
    room.stage.passes = Object.fromEntries(ps.map((p) => [p.id, 0]));
    act(ps[0], 'pass');
    assert.equal(room.auction.status[ps[0].id], 'refused');
    act(ps[0], 'card', { key: 'pass' });
    assert.equal(room.auction.status[ps[0].id], 'passed');
    act(ps[1], 'card', { key: 'pass' });
    assert.equal(room.stage.passes[ps[1].id], 1);
    act(ps[1], 'pass'); act(ps[2], 'pass');
    assert.equal(room.auction.result.pid, ps[2].id);
    const g = cards({ 0: ['pass'] });
    G.triggerCrisis(g.room, 'nopass');
    rejects(() => g.act(g.ps[0], 'card', { key: 'pass' }), /yasak/);
  },
  'dürbün: sıradakini sadece bakan görür, puansız; mevki biterken yanmaz'() {
    const { room, ps, act, view } = cards({ 0: ['scope'] });
    const next = room.peek.item;
    act(ps[0], 'card', { key: 'scope' });
    assert.equal(view(ps[0]).auction.scoped.id, next);
    assert.equal(view(ps[0]).auction.scoped.rating, null);
    for (const x of [ps[1], null]) assert(!JSON.stringify(view(x)).includes(`"${next}"`));
    act(ps[1], 'bid', { amount: 1 });
    act(ps[0], 'pass'); act(ps[2], 'pass');
    G.act(room, ps[0], 'leave'); // sayaç beklenmeden sıradaki: kalan iki kişi sürdürür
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
    rejects(() => act(ps[0], 'card', { key: 'mute', target: ps[0].id }), /susturulamaz/);
    rejects(() => act(ps[0], 'card', { key: 'mute' }), /susturulamaz/);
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
    assert.deepEqual(r.view(r.ps[0]).myCards[0].targets, [r.ps[1].id, r.ps[2].id]);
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
  'çekiç: süre 3 saniyeye iner, teklifsiz olmaz'() {
    const { room, ps, act } = cards({ 0: ['hammer'], 1: ['hammer'] });
    rejects(() => act(ps[0], 'card', { key: 'hammer' }), /teklif vermeli/);
    act(ps[2], 'bid', { amount: 2 });
    act(ps[0], 'card', { key: 'hammer' });
    const left = room.auction.deadline - Date.now();
    assert(left <= 3000 && left > 2900);
    rejects(() => act(ps[1], 'card', { key: 'hammer' }), /3 saniyeden az/);
    act(ps[1], 'bid', { amount: 3 });
    assert(room.auction.deadline - Date.now() > 5000);
  },
  'zehir: satılana kadar hiçbir iz yok, sonra −10 kalıcı'() {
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
      const before = look();
      sent.length = 0;
      act(ps[0], 'card', { key: 'poison' });
      assert.deepEqual(sent, [ps[0].id], 'yeni görünüm başkasına gönderilmemeli');
      assert.deepEqual(look(), before);
      assert.equal(view(ps[0]).auction.cards[0].key, 'poison');
      rejects(() => act(ps[0], 'card', { key: 'half' }), /tek joker/);
      act(ps[1], 'card', { key: 'poison' }); // ikinci zehir: ilkini ele vermez, üst üste binmez
      assert.deepEqual(view(ps[1]).auction.cards, [{ pid: ps[1].id, key: 'poison', target: null }]);
      assert.equal(view(ps[1]).auction.spied, real);
      assert.equal(view(ps[2]).auction.poison, null);
      if (mode === 'reverse') act(ps[2], 'grab', {});
      else if (['sealed', 'duel'].includes(mode)) { act(ps[2], 'seal', { amount: 7 }); act(ps[0], 'seal', { amount: 0 }); act(ps[1], 'seal', { amount: 0 }); }
      else { act(ps[2], 'bid', { amount: 7 }); act(ps[0], 'pass'); act(ps[1], 'pass'); }
      for (const x of [...ps, null]) {
        const v = view(x);
        assert.deepEqual(v.auction.poison, { by: [ps[0].id, ps[1].id], amount: -10 });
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
    assert.equal(g.view(g.ps[1]).auction.poison, null);
    assert.deepEqual(g.room.poisoned, {});
    const w = cards({ 0: ['poison'] });
    w.room.stage.passes = Object.fromEntries(w.ps.map((p) => [p.id, 0]));
    w.act(w.ps[0], 'card', { key: 'poison' });
    for (const p of w.ps) w.act(p, 'pass');
    assert.equal(w.room.auction.state, 'wheel');
    assert.equal(w.view(w.ps[1]).auction.poison, null);
  },
  'eski kayıt: ihale jokeri alanları yoksa çökmez'() {
    const { room, ps, act, view } = cards({});
    delete room.cards; delete room.poisoned;
    for (const x of [...ps, null]) assert.deepEqual(view(x).myCards, []);
    act(ps[0], 'bid', { amount: 3 }); act(ps[1], 'pass'); act(ps[2], 'pass');
    assert.equal(ps[0].budget, 97);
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
