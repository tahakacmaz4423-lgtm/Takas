// Kart etkileşimleri: Kalkan, Ayna, İftira, nefes hakkı, tur sınırı, Kırmızı kart, Kart çal ve birbirleriyle sonuçları.
const save = require('path').join(require('os').tmpdir(), `takas-etki-${process.pid}.json`);
process.env.TAKAS_SAVE = save;
process.env.TAKAS_SPEED = '1';
const clock = require('./saat');
const assert = require('assert');
const fs = require('fs');
const G = require('../server/game');
const F = require('../server/facts');
const { getCategory } = require('../server/db');
const { none, flat, rejects, NAMES, game, withPrint, twin } = require('./oda');

const ATTACKS = Object.keys(G.CARDS).filter((k) => G.CARDS[k].attack);
const ANONS = ATTACKS.filter((k) => G.CARDS[k].anon);
// Saldırı bu kişiye işledi mi (ihalenin ve odanın gerçek durumuna bakar).
const landed = (g, key, id) => {
  const a = g.room.auction;
  return { mute: () => a.status[id] === 'muted', blind: () => !!a.blind?.includes(id), redcard: () => !!g.room.banned.includes(id), force: () => a.bidder === id && a.bids.at(-1).forced === true, grabcard: () => !!a.lost?.[id], bomb: () => g.room.bomb?.holder === id && g.room.bomb.from !== null }[key]();
};
const nobody = (g, key) => g.ps.every((p) => !landed(g, key, p.id));
// Ali (0) ya da Can (2) atar, hedef Ece (1), Mert (3) $7 ile önde ve seyirci. Herkesin çalınacak kartı var.
const field = (hands = {}, n = 4) => {
  const g = game({ 1: ['half', 'coin', 'fspy'], 3: ['half', 'swap'], ...hands }, n);
  g.act(g.ps.at(-1), 'bid', { amount: 7 });
  return g;
};
const guard = (g, i, k) => { g.room.guards = { ...g.room.guards, [g.ps[i].id]: k }; };

const tests = {
  'savunma: gizli kurulur, bekler, ikincisi kurulamaz, ayrı turda da durur'() {
    for (const key of ['shield', 'mirror']) {
      const g = field({ 1: [key, key === 'shield' ? 'mirror' : 'shield'] });
      const b = g.ps[1];
      const look = () => [0, 2, 3, null].map((i) => flat(g.view(i == null ? null : g.ps[i])));
      const before = look();
      const sent = [];
      G.setOnChange((_r, only) => sent.push(only));
      g.card(b, key);
      G.setOnChange(() => {});
      assert.deepEqual([sent, look()], [[b.id], before]);
      assert.deepEqual([g.view(b).myGuard, g.view(g.ps[0]).myGuard, g.view(null).myGuard], [key, null, null]);
      g.next();
      rejects(() => g.card(b, key === 'shield' ? 'mirror' : 'shield'), /kurulu bir savunman/);
      G.act(g.room, g.ps[0], 'bid', { amount: 1 });
      assert.equal(g.room.guards[b.id], key);
    }
  },
  'Kalkan: her saldırıyı bir kez engeller; kimin attığı kimsenin ekranında yok; İftira harcanmaz'() {
    for (const key of ATTACKS) for (const on of [false, true]) withPrint(on, () => {
      const g = field({ 0: [key, 'half'], 2: [key, 'half'] });
      guard(g, 1, 'shield');
      const target = g.ps[1].id;
      if (G.CARDS[key].anon) twin(g, (r, who) => G.act(r, who(0), 'card', { key, target }), (r, who) => G.act(r, who(2), 'card', { key, target }), [1, 3, null], `Kalkan ${key}`);
      else g.card(g.ps[0], key, target);
      assert(nobody(g, key), key);
      assert.deepEqual([g.room.guards, g.room.cards[g.ps[0].id], g.view(g.ps[1]).myGuard], [{}, ['half'], null]);
      g.room.bomb = null;
      if (G.CARDS[key].anon) assert.deepEqual(g.view(g.ps[3]).auction.cards, [{ pid: null, key, target, print: null, end: 'shield' }]);
      // İkinci saldırı artık işler.
      g.room.cards[g.ps[2].id] = [key];
      g.card(g.ps[2], key, target);
      assert(landed(g, key, target) || g.room.auction.steal, key);
      if (key === 'bomb') return;
      const f = field({ 0: [key] });
      guard(f, 1, 'shield');
      f.room.frames = { [f.ps[0].id]: f.ps[2].id };
      f.card(f.ps[0], key, f.ps[1].id);
      assert.deepEqual([f.room.frames[f.ps[0].id], f.room.log.filter((e) => e.t === 'frame')], [f.ps[2].id, []]);
    });
  },
  'Ayna: her saldırı atana döner ve adı herkese çıkar; yansıyan yeniden yansımaz'() {
    for (const key of ANONS) {
      const g = field({ 0: [key, 'half', 'blind', 'mute'].filter((k, i, l) => l.indexOf(k) === i) });
      const [a, b] = g.ps;
      guard(g, 1, 'mirror'); guard(g, 0, 'mirror'); // saldıranın da Aynası var: devreye girmez, kurulu kalır
      g.card(a, key, b.id);
      assert(landed(g, key, a.id) && !landed(g, key, b.id), key);
      assert.deepEqual(g.room.guards, { [a.id]: 'mirror' });
      for (const x of [b, g.ps[2], g.ps[3], null]) assert.deepEqual(g.view(x).auction.cards, [{ pid: null, key, target: b.id, print: null, end: 'mirror', back: a.id }], key);
      assert(!g.room.cards[a.id].includes(key));
      if (key === 'grabcard') assert(g.view(b).auction.mine.stole && g.view(a).auction.mine.lost === g.view(b).auction.mine.stole && !g.view(null).auction.mine);
    }
  },
  'Ayna + İftira: masuma döner; ekranlar masum gerçekten atmış gibi birebir aynıdır'() {
    for (const key of ANONS) withPrint(false, () => {
      const g = field({ 0: [key, 'raise', 'coin'], 2: [key, 'raise', 'coin'] });
      guard(g, 1, 'mirror');
      const [a, b, c] = g.ps;
      const target = b.id;
      twin(g, (r, who) => { r.frames = { [who(0).id]: who(2).id }; G.act(r, who(0), 'card', { key, target }); }, (r, who) => { G.act(r, who(2), 'card', { key, target }); }, [3, null], `Ayna+İftira ${key}`);
      assert(landed(g, key, c.id) && !landed(g, key, a.id) && !landed(g, key, b.id), key);
      assert.equal(g.view(b).auction.cards[0].back, c.id);
      assert.deepEqual([g.room.frames, g.room.log.at(-1).t, g.room.log.at(-1).mirror], [{}, 'frame', true]);
    });
  },
  'Ayna: döneceği kişi uygun değilse saldırı iptal; kart yine de gider, İftira bekler'() {
    // Önde olan susturulamaz ve teklifi üstüne alamaz; cezası bekleyene ikinci ceza, gözü bağlıya ikinci bağ olmaz.
    const cases = { mute: (g) => g.act(g.ps[0], 'bid', { amount: 9 }), force: (g) => g.act(g.ps[0], 'bid', { amount: 9 }), blind: (g) => { g.room.auction.blind = [g.ps[0].id]; }, redcard: (g) => { g.room.banned = [g.ps[0].id]; }, grabcard: (g) => { g.room.cards[g.ps[0].id] = ['grabcard', 'half']; } };
    for (const key of ANONS) {
      const g = field({ 0: [key] });
      cases[key](g);
      guard(g, 1, 'mirror');
      const n = JSON.stringify([g.room.banned, g.room.auction.blind, g.room.auction.bidder]);
      g.card(g.ps[0], key, g.ps[1].id);
      assert.deepEqual([g.view(null).auction.cards.at(-1).end, g.view(null).auction.cards.at(-1).back, JSON.stringify([g.room.banned, g.room.auction.blind, g.room.auction.bidder])], ['cancel', undefined, n], key);
      assert(!g.room.cards[g.ps[0].id].includes(key) && !g.room.guards[g.ps[1].id]);
    }
    // İftira edilen çekildiyse saldırı iptal olur, iftira durur. Çekilmiş görünende de öyle: gizli hali anlaşılmaz.
    for (const hide of [false, true]) {
      const g = field({ 0: ['mute'], 2: ['fpass'] });
      g.room.frames = { [g.ps[0].id]: g.ps[2].id };
      if (hide) g.card(g.ps[2], 'fpass', 'pas'); else g.act(g.ps[2], 'pass');
      guard(g, 1, 'mirror');
      g.card(g.ps[0], 'mute', g.ps[1].id);
      assert.deepEqual([g.view(null).auction.cards.at(-1).end, g.room.frames[g.ps[0].id], g.room.auction.state], ['cancel', g.ps[2].id, 'bidding']);
      if (hide) assert.equal(g.room.auction.status[g.ps[2].id], 'in');
    }
    // İftira edilen odadan ayrıldıysa iftira düşmüştür: saldırı gerçek sahibine döner.
    const g = field({ 0: ['mute'] });
    g.room.frames = { [g.ps[0].id]: g.ps[2].id };
    g.act(g.ps[2], 'leave');
    guard(g, 1, 'mirror');
    g.card(g.ps[0], 'mute', g.ps[1].id);
    assert.equal(g.room.auction.status[g.ps[0].id], 'muted');
  },
  'savunmanın tetiklenmesi sahibinin joker ve blöf hakkını yemez; bir ihalede 1 joker + 1 blöf sürer'() {
    const g = field({ 0: ['mute', 'half'], 1: ['half', 'coin', 'fspy'] });
    guard(g, 1, 'shield');
    g.card(g.ps[0], 'mute', g.ps[1].id);
    g.card(g.ps[1], 'half'); g.card(g.ps[1], 'fspy', `${g.ps[0].id}:iyi`);
    rejects(() => g.card(g.ps[1], 'coin'), /tek joker/);
    rejects(() => g.card(g.ps[0], 'half'), /tek joker/);
    const h = field({ 1: ['shield', 'half'] });
    h.card(h.ps[1], 'shield');
    rejects(() => h.card(h.ps[1], 'half'), /tek joker/); // kurmak joker hakkından gider
  },
  'nefes hakkı: Sustur, Körebe ve Kırmızı kart yiyen, girebileceği sonraki ihalede üçüne de kapalı; ondan sonra açık'() {
    for (const key of ['mute', 'blind']) {
      const g = field({ 0: [key] });
      const [a, b] = g.ps;
      g.card(a, key, b.id);
      const deal = () => { g.room.cards[a.id] = ['mute', 'blind', 'redcard', 'force']; };
      deal(); g.room.auction.cards = g.room.auction.cards.map((x) => ({ ...x, pid: 'eski' })); // joker hakkı geri gelsin
      const why = (k) => g.view(a).myCards.find((x) => x.key === k).barred.find((x) => x.id === b.id)?.why || null;
      assert.equal(why('redcard'), 'Nefes hakkı var'); // sıradaki ihaleye işleyecekti
      g.next(); deal();
      assert.deepEqual(g.view(null).auction.breath, [b.id]);
      for (const k of ['mute', 'blind', 'redcard']) { assert.equal(why(k), 'Nefes hakkı var'); rejects(() => g.card(a, k, b.id), /Ece: Nefes hakkı/); }
      g.act(g.ps[3], 'bid', { amount: 2 });
      assert.equal(why('force'), null); // diğer saldırılara açık
      g.next();
      assert.deepEqual([g.view(null).auction.breath, why('mute'), why('blind'), why('redcard')], [[], null, null, null]);
    }
    const g = game({ 0: ['redcard'] });
    const b = g.ps[1];
    g.card(g.ps[0], 'redcard', b.id);
    g.next();
    assert.deepEqual([g.view(null).auction.banned, g.view(null).auction.breath, g.room.auction.status[b.id]], [[b.id], [], undefined]);
    // Araya kart ihalesi girerse hak yanmaz: sadece oyuncu ihalesinde harcanır.
    G.startLot(g.room, 'coin');
    g.next();
    assert.deepEqual([g.view(null).auction.banned, g.view(null).auction.breath], [[], [b.id]]);
    // Engellenen saldırı nefes vermez; Ayna'dan dönen, isabet ettiğine verir.
    const h = field({ 0: ['blind'], 2: ['blind'] });
    guard(h, 1, 'shield'); h.card(h.ps[0], 'blind', h.ps[1].id);
    assert.deepEqual(h.room.breath, {});
    guard(h, 1, 'mirror'); h.card(h.ps[2], 'blind', h.ps[1].id);
    assert.deepEqual(h.room.breath, { [h.ps[2].id]: true });
  },
  'tur sınırı: bir turda kişi başı en fazla iki saldırı; engellenen de yansıyan da sayılır; yeni turda sıfırlanır'() {
    const g = field({ 0: ['blind'], 2: ['grabcard'], 3: ['redcard'] });
    const [a, b, c, d] = g.ps;
    guard(g, 1, 'shield');
    g.card(a, 'blind', b.id); g.card(c, 'grabcard', b.id);
    assert.deepEqual(g.view(d).myCards[0].barred, [{ id: b.id, why: 'Bu turda 2 saldırı yedi' }]);
    rejects(() => g.card(d, 'redcard', b.id), /2 saldırı/);
    assert.deepEqual(g.room.cards[d.id], ['redcard']);
    G.act(g.room, c, 'steal', { key: g.room.auction.steal.opts[1] });
    g.room.stage = { ...g.room.stage, hits: {} };
    assert.deepEqual(g.view(d).myCards[0].barred, []);
    const m = field({ 0: ['blind'] });
    guard(m, 1, 'mirror');
    m.card(m.ps[0], 'blind', m.ps[1].id);
    assert.deepEqual(m.room.stage.hits, { [m.ps[1].id]: 1, [m.ps[0].id]: 1 });
    // Susturulmuş görünen, gerçekten susturulmuş gibi sayılır; yoksa numarası hedef listesinden anlaşılırdı.
    for (const fake of [false, true]) {
      const f = field({ 0: ['mute'], 1: ['fpass'], 2: ['redcard'] });
      f.room.stage.hits = { [f.ps[1].id]: 1 };
      if (fake) f.card(f.ps[1], 'fpass', 'sus'); else f.card(f.ps[0], 'mute', f.ps[1].id);
      assert.deepEqual(f.view(f.ps[2]).myCards[0].barred.map((x) => x.why), ['Nefes hakkı var']);
      f.room.stage.hits = { [f.ps[1].id]: fake ? 0 : 1 };
      assert.deepEqual(f.view(f.ps[2]).myCards[0].barred.map((x) => x.why), ['Nefes hakkı var']);
    }
    // Parası yetmediği için boşa giden Sen al sayılmaz.
    const p = field({ 0: ['force'] });
    p.room.cash = { [p.ps[1].id]: { off: 50, left: 2, on: true } }; p.ps[1].budget = 5;
    p.card(p.ps[0], 'force', p.ps[1].id);
    assert.equal(p.room.stage.hits[p.ps[1].id], 0);
  },
  'Kırmızı kart: tur bitse de bekler; hedef tek başınaysa sonraki ortak ihaleye kalır; işlemeyecekse seçilemez'() {
    const c = getCategory('futbol');
    const fill = (g, i, n) => { // bu mevkide n yer kalsın
      const slot = c.slots[g.room.stageIndex];
      const p = g.ps[i];
      const have = p.roster.filter((r) => r.slot === slot.key).length;
      for (const it of c.items.filter((x) => x.slot === slot.key && !g.room.shown.includes(x.id) && !g.ps.some((y) => y.roster.some((r) => r.itemId === x.id))).slice(0, Math.max(0, slot.count - have - n))) { p.roster.push({ itemId: it.id, slot: slot.key, price: 0, boost: 0 }); g.room.shown.push(it.id); }
    };
    const g = game({ 0: ['redcard'] }, 3);
    g.card(g.ps[0], 'redcard', g.ps[1].id);
    for (const i of [0, 1, 2]) fill(g, i, 0);
    G.skip(g.room);
    assert.equal(g.room.phase, 'reveal');
    g.act(g.ps[0], 'next');
    assert.deepEqual([g.room.phase, g.view(null).auction.banned], ['auction', [g.ps[1].id]]);
    // Sadece hedefin yeri kaldıysa o ihalede ceza sayılmaz, bekler.
    const h = game({ 0: ['redcard'] }, 3);
    h.card(h.ps[0], 'redcard', h.ps[1].id);
    fill(h, 0, 0); fill(h, 2, 0);
    h.next();
    assert.deepEqual([h.view(null).auction.banned, h.room.banned, h.room.auction.status[h.ps[1].id]], [[], [h.ps[1].id], 'in']);
    // Son mevkide hedefin bir daha rakiple gireceği ihale kalmadıysa.
    const e = game({ 0: ['redcard'] }, 3);
    e.room.stageIndex = c.slots.length - 1;
    for (const s of c.slots.slice(0, -1)) for (const p of e.ps) for (let k = 0; k < s.count; k++) p.roster.push({ itemId: `${p.id}${s.key}${k}`, slot: s.key, price: 0, boost: 0 });
    const last = c.slots.at(-1);
    e.ps.forEach((p, i) => { for (let k = 0; k < last.count - (i === 2 ? 0 : 1); k++) p.roster.push({ itemId: `${p.id}x${k}`, slot: last.key, price: 0, boost: 0 }); });
    assert.throws(() => e.card(e.ps[0], 'redcard', e.ps[1].id), /kimse yok|kalmadı/);
  },
  'Kart çal: iki kart görülür, biri seçilir; seçilene kadar kimse bir şey görmez; süre, satış ve ayrılma'() {
    const start = () => { const g = field({ 0: ['grabcard'], 1: ['half', 'coin', 'fspy', 'mute'] }); return g; };
    const g = start();
    const [a, b, c, d] = g.ps;
    const look = () => [b, c, d, null].map((x) => flat(g.view(x)));
    const before = look();
    const sent = [];
    G.setOnChange((_r, only) => sent.push(only));
    withPrint(false, () => g.card(a, 'grabcard', b.id));
    G.setOnChange(() => {});
    assert.deepEqual([sent, look()], [[a.id], before]);
    const s = g.view(a).auction.mine.steal;
    assert.deepEqual([s.from, s.options.length, new Set(s.options).size, s.until - Date.now()], [b.id, 2, 2, 6000]);
    const other = ['half', 'coin', 'fspy', 'mute'].find((k) => !s.options.includes(k));
    rejects(() => g.act(a, 'steal', { key: other }), /seçeneklerde yok/);
    rejects(() => g.act(c, 'steal', { key: s.options[0] }), /Seçim bitti/);
    g.act(a, 'steal', { key: s.options[1] });
    assert.deepEqual([g.room.cards[a.id], g.room.cards[b.id].includes(s.options[1]), g.view(b).auction.mine.lost], [[s.options[1]], false, s.options[1]]);
    assert.deepEqual(g.view(d).auction.cards, [{ pid: null, key: 'grabcard', target: b.id, print: null }]);
    assert(!JSON.stringify(g.view(d).auction).includes('stole":"'));
    rejects(() => g.act(a, 'steal', { key: s.options[0] }), /Seçim bitti/);
    clock.advance(6100);
    assert.equal(g.room.cards[a.id].length, 1);
    // Süre dolar ya da ihale biterse ilk kart; kurban o arada kartı harcadıysa diğeri; hiçbiri kalmadıysa kart boşa gider.
    for (const how of ['süre', 'satış', 'harcadı', 'boş', 'hırsız ayrıldı', 'kurban ayrıldı']) {
      const h = start();
      const [x, y, z, w] = h.ps;
      h.card(x, 'grabcard', y.id);
      const { options } = h.view(x).auction.mine.steal;
      if (how === 'süre') clock.advance(6100);
      if (how === 'satış') { h.act(z, 'pass'); h.act(y, 'pass'); h.act(x, 'pass'); assert.equal(h.room.auction.state, 'sold'); }
      if (how === 'harcadı') { h.room.cards[y.id] = h.room.cards[y.id].filter((k) => k !== options[0]); clock.advance(6100); }
      if (how === 'boş') { h.room.cards[y.id] = []; clock.advance(6100); }
      if (how === 'hırsız ayrıldı') h.act(x, 'leave');
      if (how === 'kurban ayrıldı') h.act(y, 'leave');
      assert.equal(h.room.auction.steal, undefined, how);
      const want = { süre: [options[0]], satış: [options[0]], harcadı: [options[1]], boş: [], 'hırsız ayrıldı': h.room.cards[x.id], 'kurban ayrıldı': [options[0]] }[how];
      assert.deepEqual(h.room.cards[x.id], want, how);
      if (how === 'boş') assert(!h.view(w).auction.cards.length);
    }
    // Sunucu seçim sırasında kapanırsa oda ilk kartla sürer.
    const r = start();
    r.card(r.ps[0], 'grabcard', r.ps[1].id);
    const [first] = r.room.auction.steal.opts;
    clock.clear();
    fs.writeFileSync(save, JSON.stringify([r.room])); G.rooms.clear();
    const log = console.log; console.log = () => {}; G.loadSaved(); console.log = log;
    assert.deepEqual(G.rooms.get(r.room.code).cards[r.ps[0].id], [first]);
    clock.clear();
  },
  'Bomba: elden ele gider; bir ihalede bir kez, son gönderene geri atılmaz; fitil hiçbir ekrana gitmez'() {
    const g = field({ 0: ['bomb'], 2: ['bomb'] });
    const [a, b, c, d] = g.ps;
    g.card(a, 'bomb', b.id);
    for (const x of [...g.ps, null]) {
      const v = g.view(x);
      assert.deepEqual([v.bomb.holder, v.bomb.by, v.auction.cards.at(-1)], [b.id, a.id, { pid: a.id, key: 'bomb', target: b.id }]);
      assert.equal(!!v.bomb.mine, x === b);
      assert(!/"(left|sent|path|ticked)":/.test(JSON.stringify([v.bomb, v.boom, v.auction])));
    }
    rejects(() => g.card(c, 'bomb', d.id), /Zaten dolaşan/);
    rejects(() => g.act(c, 'passBomb', { to: d.id }), /sende değil/);
    rejects(() => g.act(b, 'passBomb', { to: a.id }), /sana o attı/);
    rejects(() => g.act(b, 'passBomb', { to: b.id }), /rakip seç/);
    const time = g.room.auction.deadline;
    g.act(b, 'passBomb', { to: c.id });
    g.act(c, 'passBomb', { to: a.id }); // atan da geri alabilir ama bu ihalede hakkını kullandı
    assert.equal(g.room.auction.deadline, time);
    assert.match(g.view(a).bomb.mine.block, /Bu ihalede attın/);
    rejects(() => g.act(a, 'passBomb', { to: b.id }), /Bu ihalede attın/);
    // Pas geçen ve susturulan da atabilir; satış ekranında ve kart ihalesinde atılmaz.
    g.room.bomb.left = 9;
    G.startLot(g.room, 'coin');
    assert.match(g.view(a).bomb.mine.block, /Oyuncu ihalesi/);
    g.next();
    g.act(a, 'pass');
    g.act(a, 'passBomb', { to: b.id });
    assert.equal(g.view(null).boom.type, 'throw');
  },
  'Bomba: 2-4 ihale sonra patlar, tutanın son aldığı −7; rakip puanı değişmez'() {
    const seen = {};
    for (let k = 0; k < 120; k++) {
      const g = game({ 0: ['bomb'] });
      const [a, b, c] = g.ps;
      b.roster.push({ itemId: getCategory('futbol').items.find((x) => !g.room.shown.includes(x.id)).id, slot: 'ST', price: 0, boost: 0 });
      g.card(a, 'bomb', b.id);
      clock.advance(5100);
      let n = 0;
      while (g.room.bomb) {
        n++;
        const win = (k % 2 ? [c, b, a] : [b, c, a]).concat(g.ps[3]).find((x) => g.room.auction.status[x.id] === 'in');
        g.act(win, 'bid', { amount: 1 }); g.pass(...g.ps.filter((x) => x !== win && g.room.auction.status[x.id] === 'in'));
        assert.equal(g.room.auction.state, 'sold');
        if (g.room.bomb) g.next();
      }
      seen[n] = (seen[n] || 0) + 1;
      const r = b.roster.at(-1);
      assert.deepEqual([r.boost, r.bad, g.room.poisoned[r.itemId], g.ps.flatMap((p) => p.roster).filter((x) => x.boost).length], [-7, -7, -7, 1]);
      const v = g.view(null);
      assert.deepEqual([v.bomb, v.boom.type, v.boom.to, v.boom.item.id, v.auction.fx], [null, 'boom', b.id, r.itemId, []]);
      clock.clear();
    }
    assert.deepEqual(Object.keys(seen), ['2', '3', '4']);
  },
  'Bomba + Kalkan/Ayna: atanın elinde kalır, o ihalede yeniden atamaz; savunma harcanır'() {
    for (const k of ['shield', 'mirror']) {
      const g = field({ 0: ['bomb'] });
      const [a, b, c] = g.ps;
      guard(g, 1, k);
      g.card(a, 'bomb', b.id);
      g.room.bomb.left = 9;
      assert.deepEqual([g.room.bomb.holder, g.room.bomb.from, g.room.guards, g.view(null).boom.type, g.view(null).auction.cards.at(-1).end], [a.id, null, {}, 'guard', k]);
      rejects(() => g.act(a, 'passBomb', { to: b.id }), /Bu ihalede attın/);
      g.next();
      guard(g, 2, k);
      g.act(a, 'passBomb', { to: c.id });
      assert.deepEqual([g.room.bomb.holder, g.room.guards], [a.id, {}]);
      // Elden gelen bombada da aynısı: son gönderen değişmez.
      g.next();
      g.act(a, 'passBomb', { to: b.id });
      guard(g, 2, k);
      g.act(b, 'passBomb', { to: c.id });
      assert.deepEqual([g.room.bomb.holder, g.room.bomb.from], [b.id, a.id]);
    }
  },
  'Bomba: boş kadro, ayrılan, iki kişi, son ihale, kopan, son anda atma'() {
    const c = getCategory('futbol');
    const sell = (g, win) => { g.act(win, 'bid', { amount: g.room.auction.high + 1 }); for (const x of g.ps) if (!x.left && x !== win && g.room.auction.state === 'bidding' && g.room.auction.status[x.id] === 'in') g.act(x, 'pass'); };
    const late = () => clock.advance(5100);
    // Boş kadro: patlar, ilk alacağı kart −7 olur.
    let g = game({ 0: ['bomb'] });
    let [a, b, d] = g.ps;
    g.card(a, 'bomb', b.id); g.room.bomb.left = 1; late();
    sell(g, d);
    assert.deepEqual([g.view(null).boom.type, g.view(null).boom.item, g.room.bomb, d.roster[0].boost], ['boom', null, null, 0]);
    g.next(); sell(g, b);
    assert.deepEqual([b.roster[0].boost, b.roster[0].bad, g.view(d).auction.fx, g.room.burn], [-7, -7, [{ key: 'bomb', amount: -7, mine: false, prints: [] }], {}]);
    // O ihaleyi kazanıp eli dolan: yanan, az önce aldığı karttır.
    g = game({ 0: ['bomb'] }); [a, b] = g.ps;
    g.card(a, 'bomb', b.id); g.room.bomb.left = 1; late();
    sell(g, b);
    assert.equal(b.roster[0].boost, -7);
    // Tutan ayrılırsa söner; gönderen ayrılırsa oyun sürer.
    g = game({ 0: ['bomb'] }); [a, b, d] = g.ps;
    g.card(a, 'bomb', b.id);
    g.act(a, 'leave');
    assert.deepEqual([g.room.bomb.holder, g.room.bomb.from], [b.id, null]);
    g.act(b, 'passBomb', { to: d.id });
    g.act(d, 'leave');
    assert.deepEqual([g.room.bomb, g.view(null).boom.type], [null, 'fizz']);
    // İki kişi: geri atılabilir ama yine ihalede bir kez.
    g = game({ 0: ['bomb'] }, 2); [a, b] = g.ps;
    g.card(a, 'bomb', b.id);
    g.act(b, 'passBomb', { to: a.id });
    rejects(() => g.act(a, 'passBomb', { to: b.id }), /Bu ihalede attın/);
    g.next(); g.act(a, 'passBomb', { to: b.id });
    // Son anda atmak kurtarmaz: patladığında yeni alanın 5 saniyesi olmamışsa atanın elinde sayılır.
    g = game({ 0: ['bomb'] }); [a, b, d] = g.ps;
    a.roster.push({ itemId: c.items.at(-1).id, slot: 'ST', price: 0, boost: 0 }); b.roster.push({ itemId: c.items.at(-2).id, slot: 'ST', price: 0, boost: 0 });
    g.card(a, 'bomb', b.id); late(); g.next();
    g.room.bomb.left = 1;
    g.act(b, 'passBomb', { to: a.id === g.room.bomb.from ? d.id : a.id });
    sell(g, a);
    assert.deepEqual([g.view(null).boom.to, g.view(null).boom.late, b.roster[0].boost, d.roster.length], [b.id, d.id, -7, 0]);
    // Kopan: seçilemez; elindeyken süre dolarsa bir ihale bekler; oyun bittiyse söner.
    g = game({ 0: ['bomb', 'half'] }); [a, b, d] = g.ps;
    const off = new Set([d]);
    G.setOnline(() => new Set(g.ps.filter((x) => !off.has(x)).map((x) => x.id)));
    rejects(() => g.card(a, 'bomb', d.id), /Bağlantısı yok/);
    g.card(a, 'bomb', b.id); late();
    rejects(() => g.act(b, 'passBomb', { to: d.id }), /Bağlantısı yok/);
    off.add(b); g.room.bomb.left = 1;
    sell(g, a);
    assert.equal(g.room.bomb.holder, b.id);
    off.delete(b); g.next(); sell(g, b);
    assert.equal(b.roster.at(-1).boost, -7);
    G.setOnline(() => null);
    // Oyunun son ihalesi: fitil ne olursa olsun patlar. Son ihaleden önce yeni bomba atılamaz.
    for (const gone of [false, true]) {
      g = game({ 0: ['bomb'] }, 3); [a, b, d] = g.ps;
      g.room.stageIndex = c.slots.length - 1;
      const seat = (p, left) => { p.roster = c.slots.flatMap((s, i) => c.items.filter((x) => x.slot === s.key).slice(0, i === c.slots.length - 1 ? s.count - left : s.count).map((x) => ({ itemId: x.id, slot: s.key, price: 0, boost: 0 }))); };
      seat(a, 1); seat(b, 1); seat(d, 0);
      const it = c.items.find((x) => x.slot === c.slots.at(-1).key && ![a, b, d].some((p) => p.roster.some((r) => r.itemId === x.id))).id;
      Object.assign(g.room.auction, { item: it, slot: c.slots.at(-1).key, status: { [a.id]: 'in', [b.id]: 'in' } });
      g.card(a, 'bomb', b.id); g.room.bomb.left = 4; late();
      seat(b, 0); delete g.room.auction.status[b.id];
      g.room.cards[a.id] = ['bomb'];
      if (gone) G.setOnline(() => new Set([a.id, d.id]));
      g.act(a, 'bid', { amount: 1 });
      assert.equal(g.room.auction.state, 'sold');
      assert.deepEqual([g.view(null).boom.type, g.room.bomb, b.roster.at(-1).boost], gone ? ['fizz', null, 0] : ['boom', null, -7]);
      G.setOnline(() => null);
    }
    g = game({ 0: ['bomb'] }, 3); [a, b, d] = g.ps;
    for (const p of [b, d]) p.roster = c.slots.flatMap((s) => c.items.filter((x) => x.slot === s.key).slice(0, s.count).map((x) => ({ itemId: x.id, slot: s.key, price: 0, boost: 0 })));
    a.roster = b.roster.slice(1);
    assert.match(g.view(a).myCards[0].block, /ihale kalmadı/);
  },
  'Bomba hızlı modda: tepki süresi teklif süresinin yarısı; atılabilir ve atan elinden çıkarabilir'() {
    for (const [settings, react] of [[{}, 5000], [{ fast: true }, 3000], [{ bidTime: 5 }, 2500], [{ bidTime: 30 }, 5000]]) for (const ok of [true, false]) {
      const g = game({ 0: ['bomb'] }, 3, settings);
      const [a, b] = g.ps;
      const it = getCategory('futbol').items.filter((x) => x.slot === 'ST');
      a.roster.push({ itemId: it[0].id, slot: 'ST', price: 0, boost: 0 }); b.roster.push({ itemId: it[1].id, slot: 'ST', price: 0, boost: 0 });
      g.card(a, 'bomb', b.id);
      assert.equal(g.view(b).bomb.mine.react, react);
      // Hızlı ihalenin açılış süresi, bombayı atıp karşı tarafa tepki süresi bırakmaya yeter.
      assert(g.room.auction.deadline - Date.now() > react);
      g.room.bomb.left = 1;
      clock.advance(react + (ok ? 50 : -50));
      G.skip(g.room);
      assert.equal(g.view(null).boom.to, ok ? b.id : a.id);
    }
  },
  'Sahte iğne: Zehir ve Doping ile her ekranda birebir aynı; satışa kadar anlaşılmaz'() {
    for (const [x, y] of [['poison', 'fneedle'], ['doping', 'fneedle'], ['poison', 'doping']]) for (const on of [false, true]) withPrint(on, () => {
      const g = field({ 0: [x, y, 'half'] });
      const sent = [];
      G.setOnChange((_r, only) => sent.push(only));
      twin(g, (r, who) => G.act(r, who(0), 'card', { key: x }), (r, who) => G.act(r, who(0), 'card', { key: y }), [1, 2, 3, null], `${x}/${y}`);
      G.setOnChange(() => {});
      assert.deepEqual(sent, [undefined, undefined]);
      assert.deepEqual([g.view(g.ps[1]).auction.touches, g.view(g.ps[1]).auction.lies, g.view(g.ps[1]).auction.cards], [1, [], []]);
    });
    withPrint(false, () => {
      const g = field({ 0: ['fneedle'] });
      g.room.frames = { [g.ps[0].id]: g.ps[2].id };
      g.card(g.ps[0], 'fneedle');
      g.pass(g.ps[0], g.ps[1], g.ps[2]);
      const v = g.view(g.ps[1]).auction;
      assert.deepEqual([v.state, v.fx, v.lies.map((l) => [l.pid, l.key, l.print]), g.ps[3].roster[0].boost], ['sold', [], [[null, 'fneedle', g.ps[2].id]], 0]);
    });
  },
  'Panzehir: satıştaki zehri siler, dopinge dokunmaz; Sahte iğnede boşa gider ve bunu önceden kimse öğrenmez'() {
    // Dört durumda da kullananın ve rakiplerin ekranı satışa kadar aynıdır.
    const screens = [];
    for (const [key, boost, worked] of [['poison', 0, true], ['fneedle', 0, false], ['doping', 5, false]]) withPrint(true, () => {
      const g = field({ 0: [key], 1: ['antidote', 'half'] });
      const [a, b, c, d] = g.ps;
      g.card(a, key);
      assert.deepEqual(g.view(b).myCards[0].options.map((o) => o.id), ['sale']);
      assert.equal(g.view(b).myCards[0].block, null);
      g.card(b, 'antidote', 'sale');
      screens.push([b, c, null].map((x) => { const v = g.view(x).auction; return JSON.stringify([v.touches, v.cards.length, v.cures, v.fx, v.lies, v.mine?.bluff]); }).join());
      g.pass(a, b, c);
      assert.deepEqual([d.roster[0].boost, g.view(c).auction.cures], [boost, [{ by: b.id, worked }]], key);
      assert.deepEqual(g.view(c).auction.fx.map((f) => f.key), boost ? ['doping'] : []);
      assert.equal(!!g.room.log.find((x) => x.key === 'poison')?.out, false);
    });
    assert.equal(new Set(screens).size, 1);
    // Panzehirden sonra atılan zehir işler.
    const g = field({ 0: ['antidote'], 2: ['poison'] });
    g.card(g.ps[0], 'antidote', 'sale'); g.card(g.ps[2], 'poison');
    g.pass(g.ps[0], g.ps[1], g.ps[2]);
    assert.equal(g.ps[3].roster[0].boost, -10);
  },
  'Panzehir: kadrodaki zehir ve bomba eksisini siler; Doping ve form kalır; başkasının kartı seçilemez'() {
    const g = field({ 0: ['poison'], 1: ['doping'], 2: ['antidote', 'antidote'] });
    const [a, b, c, d] = g.ps;
    g.card(a, 'poison'); g.card(b, 'doping');
    g.act(c, 'bid', { amount: 9 });
    g.room.burn = { [c.id]: true }; // zehir + bomba + doping aynı kartta
    g.pass(a, b, d);
    const r = c.roster[0];
    assert.deepEqual([r.boost, r.bad, g.room.poisoned[r.itemId]], [-12, -17, -12]);
    g.next();
    g.room.auction.status[c.id] = 'in'; // kaleci yeri doldu, oyunda sonraki turda kullanırdı
    const o = g.view(c).myCards[0].options;
    assert.deepEqual(o.map((x) => x.id), ['sale', r.itemId]);
    rejects(() => g.card(c, 'antidote', d.id), /Neyi temizleyeceğini/);
    g.card(c, 'antidote', r.itemId);
    assert.deepEqual([r.boost, r.bad, g.room.poisoned[r.itemId], g.view(null).players[2].roster[0].boost], [5, undefined, 5, 5]);
    assert.deepEqual(g.room.cards[c.id], ['antidote']);
  },
  'Sahte indirim: gerçek İndirimle her ekranda aynı; kazanan tam öder'() {
    const g = field({ 0: ['half', 'fhalf', 'raise', 'poison'], 1: [] });
    twin(g, (r, who) => G.act(r, who(0), 'card', { key: 'half' }), (r, who) => G.act(r, who(0), 'card', { key: 'fhalf' }), [1, 2, 3, null], 'indirim');
    const f = field({ 0: ['fhalf', 'hammer', 'poison'] });
    const [a, b, c, d] = f.ps;
    f.card(a, 'fhalf');
    assert.deepEqual([f.view(a).auction.mine.bluff, f.view(a).auction.half, f.view(b).auction.half], ['fhalf', [], [a.id]]);
    rejects(() => f.card(a, 'hammer'), /ele verir/); // adı yazan ikinci joker yalanı bozardı
    f.card(a, 'poison');
    f.act(a, 'bid', { amount: 11 });
    const look = [b, d, null].map((x) => JSON.stringify(f.view(x).auction));
    assert(look.every((x) => !/fhalf|fake/.test(x)));
    f.pass(b, c, d);
    const v = f.view(b).auction;
    assert.deepEqual([v.result.price, v.result.paid, a.budget, v.half, v.lies.map((l) => [l.pid, l.key]), v.cards], [11, 11, 89, [], [[a.id, 'fhalf']], []]);
    const h = field({ 0: ['half', 'fhalf'] });
    h.card(h.ps[0], 'half');
    rejects(() => h.card(h.ps[0], 'fhalf'), /kimse inanmaz/);
  },
  'Sahte casus: yüzler; arkadaş adına yollanan, onun gerçekten bakmasıyla aynı görünür'() {
    const times = { real: new Set(), fake: new Set() };
    for (let k = 0; k < 60; k++) {
      // Aynı odada: Can gerçekten bakıyor ya da Ali onun adına yolluyor. Ece, Mert ve TV aynı şeyi görür.
      const g = field({ 0: ['fspy'] });
      const [a, b, c, d] = g.ps;
      const mood = k % 2 ? 'iyi' : 'kotu';
      twin(g, (r, who) => { G.act(r, who(0), 'card', { key: 'fspy', target: `${who(2).id}:${mood}` }); }, (r, who) => G.act(r, who(2), 'spy'), [1, 3, null], 'arkadaş adına casus');
      assert.deepEqual([g.view(c).auction.mine.spyAs, g.view(c).auction.spied, c.budget, g.view(c).players[2].budget, g.view(c).auction.mine.ask], [true, null, 100, 100, null]);
      assert(!JSON.stringify(g.view(c).auction).includes('fspy') && !JSON.stringify(g.view(d).auction).includes('spyAs":true'));
      times.fake.add(g.room.auction.asks[c.id].until - Date.now());
      clock.clear();
      const f = field({ 0: ['fspy'] });
      f.card(f.ps[0], 'fspy', `${f.ps[2].id}:${mood}`);
      assert.deepEqual(f.view(f.ps[1]).auction.moods, {});
      clock.advance(4000);
      assert.deepEqual(f.view(f.ps[1]).auction.moods, { [f.ps[2].id]: mood });
      g.pass(a, b, c);
      assert.deepEqual([b, a].map((x) => g.view(x).auction.lies.map((l) => [l.pid, l.of, l.mood])), [[[null, c.id, mood]], [[a.id, c.id, mood]]]); // kimin yolladığı gece sonunda
      clock.clear();
    }
    assert(times.fake.has(4000) && times.fake.size > 10); // zamanından anlaşılmasın
    const g = field({ 0: ['fspy', 'fspy'], 1: ['swap'] });
    const [a, b, c, d] = g.ps;
    g.act(b, 'spy');
    const ask = g.view(b).auction.mine.ask;
    assert.equal(ask.until - Date.now(), 4000);
    assert.equal(g.view(a).auction.mine.ask, null);
    g.act(b, 'mood', { mood: 'kotu' });
    rejects(() => g.act(b, 'mood', { mood: 'iyi' }), /bitti/);
    assert.deepEqual(g.view(d).auction.moods, { [b.id]: 'kotu' });
    assert(!g.view(a).myCards[0].options.some((o) => o.id.startsWith(b.id))); // bakan yeniden bakmış görünemez
    // Kart değişirse bakış silinir ama rakiplerin gördüğü para ve hak geri gelmez: gelseydi sahte olduğu anlaşılırdı.
    g.card(a, 'fspy', `${a.id}:iyi`);
    const see = () => { const p = g.view(d).players[0]; return [p.budget, p.spyLeft]; };
    const was = see();
    g.card(b, 'swap');
    assert.deepEqual([g.view(d).auction.spies, g.view(d).auction.moods, see()], [[], {}, was]);
    assert.deepEqual(was, [90, 2]);
    g.act(a, 'spy');
    assert.deepEqual(see(), [80, 1]);
  },
  'Kılık değiştir: kullanılan kimlik bir daha maske olmaz; Yazı tura Şişirme ile sınırı aşmış görünmez'() {
    const g = game({ 0: ['disguise'], 1: ['disguise'] });
    rejects(() => g.card(g.ps[0], 'disguise'), /Yıldız mı/);
    const c = getCategory('futbol');
    const free = c.items.filter((x) => x.slot === c.byId[g.room.peek.item].slot && !g.room.shown.includes(x.id)).sort((x, y) => y.rating - x.rating);
    g.card(g.ps[0], 'disguise', 'yildiz');
    const as = g.room.veil[0].as;
    assert(c.byId[as].rating >= free[Math.ceil(free.length * 0.2) - 1].rating);
    for (let k = 0; k < 40; k++) { g.room.auction.bluffed = []; g.room.veil = []; g.room.masks = [as]; g.room.cards[g.ps[1].id] = ['disguise']; g.card(g.ps[1], 'disguise', 'yildiz'); assert.notEqual(g.room.veil[0].as, as); }
    const p = field({ 0: ['coin', 'puff'] });
    p.card(p.ps[0], 'coin'); p.card(p.ps[0], 'puff', 8);
    p.act(p.ps[0], 'bid', { amount: 46 });
    assert.equal(p.view(p.ps[1]).auction.high, 50);
  },
  'Gecenin Gerçekleri: birleşimler gerçekten oynanınca doğru kişiyle yazılır'() {
    const cat = getCategory('futbol');
    const told = (g) => F.events(g.room, cat, G.CARDS).map((e) => [e.kind, g.ps.findIndex((p) => p.id === e.by), g.ps.findIndex((p) => p.id === e.to)]);
    const has = (g, ...want) => { for (const w of want) assert(told(g).some((x) => JSON.stringify(x) === JSON.stringify(w)), `${JSON.stringify(w)} yok: ${JSON.stringify(told(g))}`); };
    const hasNot = (g, ...kinds) => assert(!told(g).some((x) => kinds.includes(x[0])), JSON.stringify(told(g)));
    withPrint(false, () => {
      // Ayna: masuma döner / kendine döner / Kalkan.
      let g = field({ 0: ['mute'] });
      g.room.frames = { [g.ps[0].id]: g.ps[2].id }; guard(g, 1, 'mirror');
      g.card(g.ps[0], 'mute', g.ps[1].id);
      has(g, ['aynamasum', 0, 2]); hasNot(g, 'iftira', 'sustur');
      g = field({ 0: ['blind'], 2: ['grabcard'] });
      guard(g, 1, 'mirror'); g.card(g.ps[0], 'blind', g.ps[1].id);
      guard(g, 1, 'shield'); g.card(g.ps[2], 'grabcard', g.ps[1].id);
      has(g, ['aynakendi', 0, 1], ['kalkan', 2, 1]); hasNot(g, 'korebe', 'cal');
      // Çaldığı kartı sahibine atmak.
      g = field({ 0: ['grabcard'], 1: ['mute'] });
      g.card(g.ps[0], 'grabcard', g.ps[1].id);
      g.next();
      for (const p of g.ps) g.room.auction.status[p.id] = 'in';
      g.act(g.ps[3], 'bid', { amount: 2 });
      g.card(g.ps[0], 'mute', g.ps[1].id);
      has(g, ['sahibine', 0, 1]); hasNot(g, 'calkullan', 'cal');
      // Kendi bombası, kendi elinde.
      g = game({ 0: ['bomb'] }, 3);
      g.ps[0].roster.push({ itemId: cat.items.at(-1).id, slot: 'ST', price: 0, boost: 0 });
      g.card(g.ps[0], 'bomb', g.ps[1].id); g.act(g.ps[1], 'passBomb', { to: g.ps[2].id }); g.act(g.ps[2], 'passBomb', { to: g.ps[0].id });
      hasNot(g, 'bomba', 'bombakendi', 'sakin'); // patlamadan yazılmaz
      g.room.bomb.left = 1; clock.advance(5100);
      g.act(g.ps[1], 'bid', { amount: 2 }); g.pass(g.ps[0], g.ps[2]);
      has(g, ['bombakendi', 0, -1]); hasNot(g, 'bomba');
      // Sahte iğneye Panzehir, temizlenen zehir, kaçan doping, sahte indirim.
      g = field({ 0: ['fneedle'], 1: ['antidote'], 2: ['doping'] });
      g.card(g.ps[0], 'fneedle'); g.act(g.ps[2], 'bid', { amount: 9 }); g.card(g.ps[2], 'doping'); g.card(g.ps[1], 'antidote', 'sale');
      g.act(g.ps[3], 'bid', { amount: 10 }); g.pass(g.ps[0], g.ps[1], g.ps[2]);
      has(g, ['panzehirbos', 0, 1], ['dopingkayip', 2, 3]);
      g = field({ 0: ['poison'], 1: ['antidote'], 2: ['fhalf'] });
      g.room.frames = { [g.ps[0].id]: g.ps[2].id };
      g.card(g.ps[0], 'poison'); g.card(g.ps[1], 'antidote', 'sale'); g.card(g.ps[2], 'fhalf');
      g.act(g.ps[3], 'bid', { amount: 14 }); g.pass(g.ps[0], g.ps[1], g.ps[2]);
      has(g, ['temizledi', 1, 0], ['indirimgaz', 2, 3]); hasNot(g, 'zehir', 'iftira'); // temizlenen zehrin izi hiç görünmedi
      g = field({ 0: ['fspy'] });
      g.card(g.ps[0], 'fspy', `${g.ps[1].id}:iyi`); g.pass(g.ps[0], g.ps[1], g.ps[2]);
      has(g, ['casusad', 0, 1]);
      clock.clear();
    });
  },
  'rastgele saldırı yağmuru: kart sayısı korunur, sınır aşılmaz, oda hiç takılmaz'() {
    const pick = (l) => l[Math.floor(Math.random() * l.length)];
    let ends = {};
    for (let k = 0; k < 150; k++) {
      const n = 2 + (k % 3);
      const g = game({}, n, k % 4 === 3 ? { mode: 'reverse' } : {});
      for (let i = 0; i < 40 && g.room.phase === 'auction'; i++) {
        const p = pick(g.ps);
        const a = g.room.auction;
        if (a.state !== 'bidding') { G.skip(g.room); continue; }
        if (Math.random() < 0.3) guard(g, g.ps.indexOf(p), pick(['shield', 'mirror']));
        if (n > 2 && Math.random() < 0.3) g.room.frames = { ...g.room.frames, [p.id]: pick(g.ps.filter((x) => x !== p)).id };
        const key = pick(ATTACKS.filter((x) => G.CARDS[x].rounds.includes(a.mode) && !(x === 'bomb' && g.room.bomb)));
        if (key && !g.room.cards[p.id].includes(key)) g.room.cards[p.id].push(key);
        const total = () => g.ps.reduce((t, x) => t + g.room.cards[x.id].length, 0);
        const before = total();
        const t = g.view(p).myCards.find((x) => x.key === key)?.targets;
        if (t?.length && !g.view(p).myCards.find((x) => x.key === key).block) {
          g.card(p, key, pick(t));
          const rec = a.cards.at(-1);
          ends[rec.end || 'tuttu'] = (ends[rec.end || 'tuttu'] || 0) + 1;
          assert.equal(total(), before - 1, key);
          if (g.room.bomb && Math.random() < 0.5) { const h = g.ps.find((x) => x.id === g.room.bomb.holder); const m = g.view(h).bomb?.mine; if (m && !m.block) g.act(h, 'passBomb', { to: pick(m.targets) }); }
          if (a.steal) g.act(p, 'steal', { key: a.steal.opts[0] });
        } else if (a.status[p.id] === 'in' && a.mode === 'open' && a.bidder !== p.id && p.budget > a.high) g.act(p, 'bid', { amount: a.high + 1 });
        assert(Object.values(g.room.stage?.hits || {}).every((x) => x <= 2 && x >= 0), JSON.stringify(g.room.stage.hits));
        for (const x of [...g.ps, null]) g.view(x);
      }
    }
    for (const e of ['tuttu', 'shield', 'mirror', 'cancel']) assert(ends[e] > 5, JSON.stringify(ends));
  },
};
let bad = 0;
for (const [name, fn] of Object.entries(tests)) {
  try { fn(); console.log('✓', name); } catch (e) { bad++; console.error('✗', name, '\n ', e.stack.split('\n').slice(0, 26).join('\n  ')); }
}
console.log(bad ? `${bad} etkileşim testi başarısız` : 'TAMAM: kart etkileşim testleri geçti.');
fs.rmSync(save, { force: true });
process.exit(bad ? 1 : 0);
