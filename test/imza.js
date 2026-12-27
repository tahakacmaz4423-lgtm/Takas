// İmzasız kazık, parmak izi, İftira, kapatılan blöf açıkları ve Gecenin Gerçekleri. Sayaçlar sahte saatle çalışır.
const save = require('path').join(require('os').tmpdir(), `takas-imza-${process.pid}.json`);
process.env.TAKAS_SAVE = save;
process.env.TAKAS_SPEED = '1';
const clock = require('./saat');
const assert = require('assert');
const fs = require('fs');
const G = require('../server/game');
const F = require('../server/facts');
const { getCategory } = require('../server/db');
const { none, flat, rejects, NAMES, game, withPrint, twin } = require('./oda');
const ANON = Object.keys(G.CARDS).filter((k) => G.CARDS[k].anon);

const tests = {
  'imzasız: kazığı kim atarsa atsın kurban, seyirci ve TV aynı ekranı görür'() {
    assert.deepEqual(ANON.filter((k) => !G.CARDS[k].bluff).sort(), ['blind', 'doping', 'force', 'grabcard', 'mix', 'mute', 'poison', 'redcard', 'swap', 'towheel']);
    // Ortalığı karıştır eldekileri değiştirir, ekranlar zaten aynı kalmaz: kendi testi masa.js'te.
    for (const key of ANON.filter((k) => k !== 'mix')) for (let k = 0; k < 6; k++) withPrint(false, () => {
      // Ali ya da Can atar; hedef Ece, seyirci Mert.
      const g = game({ 0: [key], 2: [key], 1: ['half'] });
      g.room.seq = 5;
      g.act(g.ps[3], 'bid', { amount: 7 });
      const target = G.CARDS[key].attack || G.CARDS[key].targets ? g.ps[1].id : G.CARDS[key].options?.()[0].id;
      const play = (i) => (room, who) => G.act(room, who(i), 'card', { key, target });
      twin(g, play(0), play(2), [1, 3, null], key);
      for (const x of [g.ps[1], g.ps[2], g.ps[3], null]) assert(g.view(x).auction.cards.every((c) => c.pid === null && !('fake' in c)), key);
    });
  },
  'parmak izi: gerçek izle İftira izi ayırt edilemez; olasılık %20, iftira %100'() {
    for (const key of ['mute', 'blind', 'redcard', 'grabcard', 'swap']) withPrint(true, () => {
      // Can gerçekten iz bırakır; Ali aynı izi iftirayla bırakır.
      const g = game({ 0: [key], 2: [key], 1: ['half'] });
      g.act(g.ps[3], 'bid', { amount: 7 });
      const target = G.CARDS[key].attack ? g.ps[1].id : undefined;
      g.room.frames = {};
      twin(g, (room, who) => { room.frames = { [who(0).id]: who(2).id }; G.act(room, who(0), 'card', { key, target }); }, (room, who) => G.act(room, who(2), 'card', { key, target }), [1, 3, null], key);
      assert.equal(g.view(g.ps[1]).auction.cards[0].print, g.ps[2].id);
      assert.deepEqual(g.room.frames, {}, 'iftira bir kez kullanılır');
    });
    let real = 0;
    const N = 1500;
    const g = game({ 0: ['swap'] });
    for (let k = 0; k < N; k++) {
      g.room.cards[g.ps[0].id] = ['blind']; Object.assign(g.room.auction, { cards: [], blind: [] }); g.room.stage.hits = {};
      g.card(g.ps[0], 'blind', g.ps[1].id);
      const print = g.view(g.ps[1]).auction.cards[0].print;
      assert(print === null || print === g.ps[0].id);
      real += !!print;
    }
    assert(real / N > 0.16 && real / N < 0.24, `iz oranı ${real / N}`);
    for (let k = 0; k < 60; k++) {
      Object.assign(g.room, { frames: {} }); g.room.cards[g.ps[0].id] = ['ifra', 'blind'];
      Object.assign(g.room.auction, { cards: [], blind: [], bluffed: [] }); g.room.stage.hits = {};
      g.card(g.ps[0], 'ifra', g.ps[2].id); g.card(g.ps[0], 'blind', g.ps[1].id);
      assert.equal(g.view(null).auction.cards[0].print, g.ps[2].id);
    }
  },
  'iftira: kurbanı suçlu gösteremez, bekler; ayrılanda düşer; ihale bitince bile söylenmez'() {
    const g = game({ 0: ['ifra', 'mute', 'blind', 'ifra'], 2: ['mute'] });
    const [a, b, c, d] = g.ps;
    rejects(() => g.card(a, 'ifra', a.id), /Kime/);
    g.card(a, 'ifra', b.id);
    assert.equal(g.view(a).auction.mine.frame, b.id);
    for (const x of [b, c, d, null]) assert(!JSON.stringify(g.view(x)).includes('"frame":"'));
    withPrint(false, () => g.card(a, 'mute', b.id)); // hedef b: iz kalmaz, iftira durur
    assert.deepEqual([g.view(null).auction.cards[0].print, g.room.frames[a.id]], [null, b.id]);
    g.act(d, 'bid', { amount: 3 });
    g.pass(a, c);
    assert.equal(g.room.auction.state, 'sold');
    for (const x of [b, c, d, null]) assert.deepEqual([g.view(x).auction.lies, /İftira|"ifra"/.test(JSON.stringify(g.view(x).auction))], [[], false]);
    g.next();
    rejects(() => g.card(a, 'ifra', c.id), /zaten hazır/);
    g.act(b, 'leave');
    assert.deepEqual(g.room.frames, {});
    g.card(a, 'ifra', d.id);
    g.card(a, 'blind', c.id);
    assert.equal(g.view(c).auction.cards[0].print, d.id);
    // Reddedilen kart iftirayı yakmaz, kayda da girmez.
    const e = game({ 0: ['mute'] });
    e.room.frames = { [e.ps[0].id]: e.ps[2].id };
    e.act(e.ps[1], 'bid', { amount: 4 });
    rejects(() => e.card(e.ps[0], 'mute', e.ps[1].id), /susturulamaz/);
    assert.deepEqual([e.room.log, Object.keys(e.room.frames).length], [[], 1]);
  },
  'Sen al: kurban bilir, masa onu kendi teklifi sanır; parası yetmeyende kart yanar, kimse duymaz'() {
    const g = game({ 0: ['force'] });
    const [a, b, c, d] = g.ps;
    g.act(c, 'bid', { amount: 10 });
    withPrint(false, () => twin(g, (room, who) => G.act(room, who(0), 'card', { key: 'force', target: who(1).id }), (room, who) => G.act(room, who(1), 'bid', { amount: 13 }), [2, 3, null], 'Sen al'));
    assert.deepEqual(g.view(b).auction.cards, [{ pid: null, key: 'force', target: b.id, print: null }]);
    g.pass(a, c, d);
    for (const x of [c, d, null]) assert(!g.view(x).auction.cards.length && !g.view(x).auction.lies.length);
    // Sahte bütçe açığı: yetmediği söylenmez.
    const f = game({ 0: ['force'], 1: [] });
    f.ps[1].budget = 8;
    f.act(f.ps[2], 'bid', { amount: 10 });
    f.room.cash = { [f.ps[1].id]: { off: 20, left: 2, on: true } };
    const sent = [];
    const look = () => [1, 2, 3, null].map((i) => flat(f.view(i == null ? null : f.ps[i])));
    const before = look();
    G.setOnChange((_r, only) => sent.push(only));
    f.card(f.ps[0], 'force', f.ps[1].id);
    G.setOnChange(() => {});
    assert.deepEqual([sent, look(), f.room.cards[f.ps[0].id], f.room.auction.bidder], [[f.ps[0].id], before, [], f.ps[2].id]);
    assert.equal(f.view(f.ps[0]).auction.cards[0].dud, true);
  },
  'susturulmuş görün: gerçek Sustur ile aynı ekran (iftiralı da); sonra teklif verebilir'() {
    for (const frame of [false, true]) withPrint(frame, () => {
      const g = game({ 1: ['fpass'], 0: ['mute'] });
      g.act(g.ps[3], 'bid', { amount: 7 });
      if (frame) g.room.frames = { [g.ps[1].id]: g.ps[0].id };
      // Ece kendini susturulmuş gösterir / Ali gerçekten susturur (iftirasızda izsiz, iftiralıda Ali'nin izi).
      twin(g, (room, who) => G.act(room, who(1), 'card', { key: 'fpass', target: 'sus' }), (room, who) => { room.frames = {}; G.act(room, who(0), 'card', { key: 'mute', target: who(1).id }); }, [2, 3, null], 'sahte susturma');
      const [, b, , d] = g.ps;
      assert.equal(g.view(d).auction.status[b.id], 'muted');
      assert.deepEqual(g.view(b).auction.cards, []);
      g.act(b, 'bid', { amount: 9 });
      g.pass(g.ps[0], g.ps[2], d);
      assert.deepEqual([g.room.auction.bidder, g.view(null).auction.lies[0].look, g.view(null).auction.cards], [b.id, 'sus', []]);
      assert(!frame || g.room.log.some((e) => e.t === 'frame' && e.framed === g.ps[0].id));
    });
  },
  'üç kişi: çekilen de susturabilir; seyircinin çekilmiş olması kimin yaptığını kanıtlamaz'() {
    const g = game({ 2: ['mute'], 0: ['mute'] }, 3);
    const [a, b, c] = g.ps;
    g.act(a, 'bid', { amount: 5 });
    g.pass(c);
    withPrint(false, () => twin(g, (room, who) => G.act(room, who(2), 'card', { key: 'mute', target: who(1).id }), (room, who) => G.act(room, who(0), 'card', { key: 'mute', target: who(1).id }), [1, null], 'üç kişi'));
    assert.equal(g.room.auction.state, 'sold');
    assert.equal(g.view(b).auction.cards[0].pid, null);
  },
  'açık 1-2: şişirilmiş teklif de, geçildikten sonraki geçmişi de gerçeğiyle aynı'() {
    for (let plus = 3; plus <= 8; plus++) {
      const g = game({ 0: ['puff'] });
      const [a, b, , d] = g.ps;
      g.act(b, 'bid', { amount: 10 });
      const n = g.view(d).auction;
      const sent = [];
      G.setOnChange((_r, only) => sent.push(only));
      g.card(a, 'puff', plus);
      G.setOnChange(() => {});
      assert.deepEqual(sent, [a.id]);
      twin(g, (room, who) => { G.act(room, who(0), 'bid', { amount: 15 }); G.act(room, who(1), 'bid', { amount: 30 }); }, (room, who) => { room.auction.puffArm = {}; G.act(room, who(0), 'bid', { amount: 15 + plus }); G.act(room, who(1), 'bid', { amount: 30 }); }, [1, 2, 3, null], 'şişirme geçmişi');
      const v = g.view(d).auction;
      assert.deepEqual([v.bidCount, v.bidId, v.bids.map((x) => x.amount)], [n.bidCount + 2, n.bidId + 2, [10, 15 + plus, 30]]);
      assert.equal(g.view(a).auction.bids[1].amount, 15);
    }
    // Parasından fazlası görünmez; teklif vermezse kart geri gelir.
    const g = game({ 0: ['puff'], 1: ['puff'] });
    g.ps[0].budget = 12;
    g.card(g.ps[0], 'puff', 8); g.card(g.ps[1], 'puff', 8);
    g.act(g.ps[0], 'bid', { amount: 9 });
    assert.equal(g.view(null).auction.high, 12);
    g.pass(g.ps[1], g.ps[2], g.ps[3]);
    assert.deepEqual([g.room.cards[g.ps[0].id], g.room.cards[g.ps[1].id], g.ps[0].budget, g.view(null).auction.lies.length], [[], ['puff'], 3, 1]);
  },
  'açık 4: sahte pas, ihaleyi bitirecek yerde yapılamaz; başka rakip kalmayınca ihale gerçekten biter'() {
    const g = game({ 0: ['fpass'], 1: ['fpass'] });
    const [a, b, c, d] = g.ps;
    g.act(d, 'bid', { amount: 5 });
    g.pass(c);
    g.card(a, 'fpass', 'pas');
    rejects(() => g.card(b, 'fpass', 'pas'), /Başka rakip kalmadı/);
    assert.equal(g.room.auction.state, 'bidding');
    g.pass(b); // görünürde herkes çekildi
    assert.deepEqual([g.room.auction.state, g.room.auction.bidder], ['sold', d.id]);
    const two = game({ 0: ['fpass'] }, 2);
    two.act(two.ps[1], 'bid', { amount: 5 });
    rejects(() => two.card(two.ps[0], 'fpass', 'sus'), /Başka rakip kalmadı/);
  },
  'açık 4b: düelloda çekilmiş görünen beklenmez'() {
    const g = game({ 2: ['fpass'] });
    const [a, b, c, d] = g.ps;
    for (let i = 0; i < 5; i++) g.act([a, b][i % 2], 'bid', { amount: 10 + i });
    g.card(c, 'fpass', 'pas');
    g.pass(d);
    g.act(b, 'bid', { amount: 20 });
    assert.equal(g.room.auction.mode, 'duel');
    g.act(a, 'seal', { amount: 0 }); g.act(b, 'seal', { amount: 20 });
    assert.equal(g.room.auction.state, 'sold');
  },
  'açık 5: sahte teklif düello başlatacak tutarda verilemez; şişirilmiş teklif düelloyu görünen fiyatla başlatır'() {
    const g = game({ 1: ['fbid'] });
    const [a, b, c, d] = g.ps;
    for (let i = 0; i < 5; i++) g.act([a, b][i % 2], 'bid', { amount: 2 + i }); // 6. teklif $12 ve üstü ise düello
    assert.deepEqual(g.view(b).myCards[0].options.map((o) => o.id), [3, 4, 5]);
    rejects(() => g.card(b, 'fbid', 6), /seç/);
    g.card(b, 'fbid', 5);
    assert.deepEqual([g.room.auction.mode, g.view(c).auction.high], ['open', 11]);
    const h = game({ 1: ['fbid'] });
    for (let i = 0; i < 5; i++) h.act([h.ps[0], h.ps[1]][i % 2], 'bid', { amount: 20 + i });
    assert.match(h.view(h.ps[1]).myCards[0].block, /düello/);
    const p = game({ 1: ['puff'] });
    for (let i = 0; i < 5; i++) p.act([p.ps[0], p.ps[1]][i % 2], 'bid', { amount: 2 + i });
    p.card(p.ps[1], 'puff', 5);
    p.act(p.ps[1], 'bid', { amount: 7 });
    assert.deepEqual([p.room.auction.mode, p.room.auction.high, p.view(d).auction?.base], ['duel', 12, 12]);
  },
  'açık 6: kılık değiştir bu maçta görülen birini seçmez'() {
    const c = getCategory('futbol');
    for (let k = 0; k < 60; k++) {
      const g = game({ 0: ['disguise'] });
      const slot = c.byId[g.room.peek.item].slot;
      const all = c.items.filter((x) => x.slot === slot).map((x) => x.id);
      const left = all.filter((id) => !g.room.shown.includes(id)).slice(0, 3);
      g.room.shown = all.filter((id) => !left.includes(id)); // geriye görülmemiş üç kişi kalsın
      const kind = k % 2 ? 'yildiz' : 'vasat';
      g.card(g.ps[0], 'disguise', kind);
      assert(left.includes(g.room.veil[0].as));
      const sorted = left.map((id) => c.byId[id].rating).sort((x, y) => y - x);
      assert.equal(c.byId[g.room.veil[0].as].rating, sorted[kind === 'yildiz' ? 0 : 1]);
    }
  },
  'zehir ve doping: satışta ad yok, iz satışta çıkar'() {
    for (const on of [false, true]) withPrint(on, () => {
      const g = game({ 0: ['poison'], 1: ['doping'] });
      const [a, b, c, d] = g.ps;
      g.card(a, 'poison'); g.card(b, 'doping');
      assert.equal(g.view(a).auction.cards[0].print, null); // yapan da izin kaldığını önceden bilmez
      g.act(d, 'bid', { amount: 4 }); g.pass(a, b, c);
      const fx = g.view(d).auction.fx;
      assert.deepEqual(fx.map((x) => [x.key, x.mine, x.prints]), [['poison', false, on ? [a.id] : []], ['doping', false, on ? [b.id] : []]]);
      assert.equal(g.view(a).auction.fx[0].mine, true);
    });
  },
  'Türkçe ekler'() {
    const all = (n) => ['i', 'in', 'e', 'de', 'den'].map((k) => F.suffix(n, k).slice(n.length + 1)).join(' ');
    for (const [n, want] of [['Can', 'ı ın a da dan'], ['Ece', 'yi nin ye de den'], ['Mert', 'i in e te ten'], ['Umut', 'u un a ta tan'], ['Gül', 'ü ün e de den'], ['Taha', 'yı nın ya da dan'], ['Barış', 'ı ın a ta tan'], ['Cemal', 'i in e de den'], ['Ünal', 'ı ın a da dan'], ['ALİ', 'yi nin ye de den'], ['Ali34', 'ü ün e te ten'], ['MRT', 'yi nin ye de den'], ['Efe 😎', 'yi nin ye de den']]) assert.equal(all(n), want, n);
  },
  'gerçekler: her olay türü kayıttan doğru kişiyle yazılır'() {
    const g = game({}, 4);
    const [a, b, c, d] = g.ps;
    const cat = getCategory('futbol');
    const it = cat.items.slice(0, 40).map((x) => x.id);
    const act = (key, by, x) => ({ t: 'act', n: 1, key, by: by.id, target: null, hurt: null, print: null, framed: false, item: it[0], ...x });
    const out = (p, item, price = 5) => ({ out: { pid: p.id, item, price, via: 'auction', paid: price } });
    const bl = (key, by, x) => ({ t: 'bluff', n: 1, key, by: by.id, item: it[9], as: null, won: false, look: null, real: null, shown: null, duel: false, winner: null, price: null, paid: null, fake: null, prev: null, spied: false, caught: false, ...x });
    g.room.log = [
      act('poison', a, out(b, it[1])), act('poison', b, out(b, it[2])), act('doping', a, out(c, it[3])), act('mute', a, { target: d.id }), act('blind', b, { target: a.id }),
      act('redcard', c, { target: a.id, out: { n: 2 } }), act('redcard', c, { target: b.id }), act('grabcard', a, { target: c.id, stole: 'half' }), act('grabcard', a, { target: d.id, stole: 'mute', used: 3 }),
      act('force', c, { target: d.id, ...out(d, it[4], 13) }), act('force', c, { target: d.id }), act('bomb', d, { target: b.id, hit: a.id, path: [d.id, b.id, a.id], ...out(a, it[5]) }), act('bomb', b, { target: c.id, hit: b.id, path: [b.id, c.id, b.id], ...out(b, it[8]) }), act('bomb', b, { target: c.id, hit: null }),
      act('mute', d, { target: b.id, hit: c.id, end: 'mirror' }), act('blind', c, { target: d.id, hit: c.id, end: 'mirror' }), act('redcard', a, { target: b.id, hit: null, end: 'shield' }), act('mute', a, { target: b.id, hit: null, end: 'cancel' }),
      act('grabcard', d, { target: c.id, stole: 'mute', used: 4, on: c.id }), act('doping', b, { out: { pid: d.id, item: it[3], price: 5, tried: true } }),
      { t: 'cure', n: 1, by: c.id, item: it[3], worked: false, poisons: [], needles: [c.id, b.id] }, { t: 'cure', n: 1, by: d.id, item: it[3], worked: true, poisons: [a.id], needles: [] }, { t: 'cure', n: 1, by: d.id, item: it[3], worked: false, needles: [d.id] }, { t: 'cure', n: 1, by: a.id, item: it[3], own: true }, act('swap', b, { n: 3, hurt: c.id, now: it[6] }), act('towheel', d, { hurt: b.id }), act('towheel', d, { hurt: d.id }),
      { t: 'frame', n: 1, by: a.id, framed: c.id, key: 'mute' }, { t: 'yalan', by: b.id, of: c.id, truth: false, key: null, paid: 2 }, { t: 'yalan', by: b.id, of: a.id, truth: true, key: 'puff', paid: 6 },
      bl('fbid', a, { winner: b.id, price: 29, paid: 29, fake: 25, prev: 20 }), bl('escape', a, { won: true, winner: c.id, price: 12, paid: 12 }), bl('puff', d, { winner: d.id, real: 20, shown: 27, price: 20, paid: 20 }), bl('puff', d, { winner: c.id, real: 20, shown: 27, price: 30, paid: 30 }),
      bl('fpass', a, { winner: a.id, price: 9, paid: 9, look: 'pas' }), bl('fpass', b, { look: 'sus' }), bl('disguise', c, { as: it[7], winner: a.id, price: 3, paid: 3 }), bl('fspy', d, {}), bl('fspy', d, { spied: true }), bl('fspy', a, { of: d.id }), bl('fspy', a, { of: d.id, spied: true }),
      bl('fhalf', c, { at: 6, winner: a.id, price: 15, paid: 15 }), bl('fhalf', c, { at: 14, winner: a.id, price: 15, paid: 15 }), bl('fhalf', d, { at: 6, winner: d.id, price: 15, paid: 15 }),
      { t: 'pact', by: a.id, to: b.id, a: 'bol', b: 'cal', thief: b.id, auto: [] }, { t: 'pact', by: c.id, to: d.id, a: 'cal', b: 'cal', thief: null, auto: [] }, { t: 'pact', by: a.id, to: d.id, a: 'bol', b: 'bol', thief: null, auto: [] },
      { t: 'pact', by: a.id, to: c.id, a: 'bol', b: 'cal', thief: c.id, auto: [a.id] }, // seçmeyen için "dostluğa inandı" denmez
      { t: 'trojan', by: a.id, to: b.id, gift: true, ok: false, paid: 0 }, { t: 'trojan', by: b.id, to: c.id, gift: false, ok: true, paid: 10 }, { t: 'trojan', by: c.id, to: d.id, gift: false, ok: false, paid: 5 }, { t: 'trojan', by: c.id, to: d.id, gift: true, ok: true, paid: 0 }, { t: 'trojan', by: c.id, to: a.id, gift: true, ok: false, paid: 0, auto: true },
      { t: 'tribute', by: a.id, to: b.id, paid: 0, item: it[1] }, { t: 'tribute', by: b.id, to: c.id, paid: 8, item: null }, { t: 'tribute', by: d.id, to: c.id, paid: 8, item: null, auto: true },
      { t: 'revenge', by: a.id, to: b.id, right: false, of: c.id, framed: false, paid: 5 }, { t: 'revenge', by: b.id, to: a.id, right: false, of: d.id, framed: true, paid: 5 }, { t: 'revenge', by: c.id, to: d.id, right: true, item: it[2] },
      { t: 'mole', by: a.id, to: b.id }, { t: 'mole', by: b.id, to: c.id, told: true }, { t: 'bet', by: d.id, to: a.id, item: it[3], line: 85, rating: 90 },
      act('mute', d, { target: c.id, hit: c.id, from: b.id }), act('mute', d, { target: b.id, hit: b.id, from: b.id }), act('mute', d, { target: c.id, hit: null, end: 'shield', from: b.id }),
      { t: 'frame', n: 7, by: b.id, framed: d.id, key: 'poison' }, act('poison', b, { n: 7 }), { t: 'frame', n: 8, by: b.id, framed: d.id, key: 'mute', mirror: true },
    ];
    const ev = F.events(g.room, cat, G.CARDS);
    const got = ev.map((e) => [e.kind, e.by, e.to]);
    const want = { zehir: [a, b], kendi: [b, null], doping: [a, c], sustur: [a, d], korebe: [b, a], kirmizi: [c, a], cal: [a, c], calkullan: [a, d], senal: [c, d], bomba: [d, a], bombakendi: [b], aynamasum: [d, c], aynakendi: [c, d], kalkan: [a, b], sahibine: [d, c], dopingkayip: [b, d], panzehirbos: [b, c], temizledi: [d, a], casusad: [a, d], indirimgaz: [c, a], indirimtam: [d], degistir: [b, c], cark: [d, b], iftira: [a, c], yalanyanlis: [b, c], yalandogru: [b, a], yukselt: [a, b], kaldi: [a, c], sisucuz: [d], sisgaz: [d, c], sahtepas: [a], sahtesus: [b], kilik: [c, a], casus: [d], satti: [b, a], ikihirsiz: [c, d], durust: [a, d], hediyered: [a, b], tuzak: [b, c], tuzakyemedi: [c, d], posta: [a, b], haracverdi: [b, c], yanlisintikam: [a, b], iftiraintikam: [b, a], intikam: [c, d], bilipsustu: [a, b], ifsaetti: [b, c], iddia: [d, a], emanet: [d, c], emanetgeri: [d, b] };
    delete want.sustur; delete want.kalkan; // birden çok susturma ve Kalkan var, tek tek aşağıda
    assert.deepEqual(got.filter((x) => x[0] === 'sustur').map((x) => [x[1], x[2]]), [[a.id, d.id], [d.id, c.id], [d.id, b.id]]);
    assert.deepEqual([ev.find((e) => e.kind === 'emanet').of, ev.find((e) => e.kind === 'yanlisintikam').of, ev.find((e) => e.kind === 'iftiraintikam').of], [b.id, c.id, d.id]);
    for (const [k, [by, to]] of Object.entries(want)) assert.deepEqual(got.filter((x) => x[0] === k).map((x) => [x[1], x[2] || null]), [[by.id, to?.id || null]], k);
    assert.deepEqual(ev.filter((e) => e.kind === 'hedef').map((e) => [e.by, e.n]), [[c.id, 4]]);
    // Bütün cümleler boşluksuz dolar, her türde en az 6 cümle vardır, eksik alan kalmaz.
    for (const [k, l] of Object.entries(F.LINES)) assert(l.length >= 6 && new Set(l).size === l.length, k);
    for (const e of ev) for (const line of F.LINES[e.kind]) for (const [, f] of line.matchAll(/\{(\w+)(?::\w+)?\}/g)) assert(e[f] != null, `${e.kind}: ${f}`);
  },
  'final: gizli oylama, tek tek açılan gerçekler, hain; erken hiçbir şey gitmez'() {
    const g = game({ 0: ['mute', 'ifra'] });
    const [a, b, c, d] = g.ps;
    g.card(a, 'ifra', c.id); g.card(a, 'mute', b.id);
    const finish = () => { g.room.phase = 'jokerResult'; for (const p of g.ps) if (!p.roster.length) p.roster.push({ itemId: g.room.auction?.item || p.id, slot: 'GK', price: 0, boost: 0 }); g.act(a, 'next'); };
    assert.equal(g.view(a).night, null);
    finish();
    const v = g.view(b).night;
    assert.deepEqual([v.step, v.items, v.verdict, v.voted, v.total], ['vote', [], null, [], 0]);
    rejects(() => g.act(b, 'vote', { pid: b.id }), /Kendine/);
    rejects(() => g.act(b, 'vote', { pid: 'yok' }), /seç/);
    rejects(() => g.act(b, 'nextFact', { at: 0 }), /oda sahibi/);
    g.act(b, 'vote', { pid: d.id }); g.act(b, 'vote', { pid: c.id }); // fikrini değiştirdi
    assert.deepEqual([g.view(d).night.voted, g.view(d).night.mine, g.view(b).night.mine], [[b.id], null, c.id]);
    assert(!/votes|"villains"/.test(JSON.stringify(g.view(d))));
    g.act(c, 'vote', { pid: a.id }); g.act(d, 'vote', { pid: c.id });
    assert.equal(g.view(null).night.step, 'vote');
    g.act(a, 'vote', { pid: c.id });
    let n = g.view(null).night;
    assert.deepEqual([n.step, n.items.length, n.verdict], ['facts', 1, null]);
    assert(n.total >= 2);
    g.act(a, 'nextFact', { at: 1 }); g.act(a, 'nextFact', { at: 1 }); // çift dokunuş atlamaz
    assert.equal(g.view(null).night.items.length, 2);
    clock.advance(14100); // oda sahibi dokunmasa da ilerler
    clock.advance(14100 * 8);
    n = g.view(null).night;
    assert.deepEqual([n.step, n.items.length, n.verdict.villains], ['done', n.total, [a.id]]);
    assert.deepEqual(n.verdict.counts, [{ pid: c.id, n: 3 }, { pid: a.id, n: 1 }]);
    assert(n.verdict.text.includes('1 kazık, 1 iftira') && n.items.some((x) => x.who.includes(c.id) && x.icon === '🗣️'));
    rejects(() => g.act(a, 'nextFact', { at: n.at }), /kalmadı/);
    // Sabıka: sonraki maçın hazırlığında kurbana hatırlatılır, başkasına gitmez.
    g.act(a, 'restart'); g.act(a, 'start');
    assert.equal(g.room.phase, 'prep');
    assert.match(g.view(b).prep.past, /Geçen maç Ali seni susturdu/);
    assert.match(g.view(c).prep.past, /Geçen maç Ali suçunu senin üstüne yıktı/);
    assert.match(g.view(d).prep.past, /kimse kazık atmadı/);
    assert.equal(g.view(null).prep.past, null);
    assert.deepEqual([g.room.log, g.room.truth], [[], null]);
  },
  'final: kopan ya da ayrılan kimseyi bekletmez; sunucu yeniden başlarsa sürer; botlar beklenmez'() {
    const end = (g) => { g.room.phase = 'jokerResult'; g.act(g.ps[0], 'next'); };
    const g = game();
    end(g);
    assert.equal(g.view(null).night.open, false);
    clock.advance(20100); // gösteri bitmeden süre başlamaz
    assert.equal(g.view(null).night.open, true);
    clock.advance(14000);
    assert.equal(g.room.truth.step, 'vote');
    clock.advance(1100); // 15 saniyede kimse oy vermedi
    assert.equal(g.room.truth.step, 'facts');
    clock.advance(200000);
    assert.equal(g.room.truth.step, 'done');
    // Gösteriyi herkes geçince süre hemen başlar; kopan ne süreyi ne sonucu bekletir.
    const o = game();
    const off = new Set();
    G.setOnline(() => new Set(o.ps.filter((x) => !off.has(x)).map((x) => x.id)));
    end(o);
    for (const x of o.ps.slice(0, 3)) o.act(x, 'seen');
    assert.equal(o.room.truth.open, false);
    off.add(o.ps[3]); G.presence(o.room);
    assert.deepEqual([o.room.truth.open, o.room.truth.deadline - Date.now()], [true, 15000]);
    o.act(o.ps[0], 'vote', { pid: o.ps[1].id }); o.act(o.ps[1], 'vote', { pid: o.ps[0].id });
    assert.equal(o.room.truth.step, 'vote');
    off.add(o.ps[2]); G.presence(o.room);
    assert.equal(o.room.truth.step, 'facts');
    G.setOnline(() => null);
    const h = game({}, 3);
    end(h);
    h.act(h.ps[0], 'vote', { pid: h.ps[1].id }); h.act(h.ps[1], 'vote', { pid: h.ps[0].id });
    h.act(h.ps[2], 'leave');
    assert.equal(h.room.truth.step, 'facts');
    const k = game();
    end(k);
    clock.clear();
    fs.writeFileSync(save, JSON.stringify([k.room]));
    G.rooms.clear();
    const log = console.log; console.log = () => {};
    G.loadSaved(); console.log = log;
    clock.advance(300000);
    assert.equal(G.rooms.get(k.room.code).truth.step, 'done');
    for (const s of [{ extras: { cards: false } }, { mode: 'draft' }]) { const x = game({}, 3, s.mode ? { mode: 'draft', extras: { cards: false } } : s).room; x.phase = 'jokerResult'; G.act(x, x.players[0], 'next'); assert.equal(x.truth, null); }
  },
  'eski kayıt: kaldırılan kartlar eldeyken, satıştayken ya da masadayken yüklenen oda sürer'() {
    const load = (room) => {
      clock.clear();
      fs.writeFileSync(save, JSON.stringify([room]));
      G.rooms.clear();
      const log = console.log; console.log = () => {};
      G.loadSaved(); console.log = log;
      const r = G.rooms.get(room.code);
      for (const p of [...r.players, null]) JSON.stringify(G.view(r, p && p.id, none));
      return r;
    };
    const g = game({ 0: ['half', 'mute', 'lens', 'fog', 'fspy', 'golden'], 1: ['big', 'dice', 'pass'] });
    const [a, b] = g.ps;
    Object.assign(g.room.auction, { step: 5, lens: { [a.id]: [80, 84] }, dice: [{ by: b.id, n: 3 }], cards: [{ pid: b.id, key: 'big', target: null }], lies: [{ pid: null, key: 'fog' }], veils: [{ pid: b.id, key: 'hide', item: g.room.auction.item }] });
    g.room.veil = [{ pid: b.id, key: 'golden', item: g.room.peek.item }];
    g.room.bombs = [{ by: a.id, pid: b.id }];
    g.room.log = [{ t: 'act', key: 'dice', by: b.id, n: 1 }];
    const r = load(g.room);
    const kinds = r.cards[a.id].map((k) => !!G.CARDS[k].bluff);
    assert.deepEqual([kinds.filter(Boolean).length, kinds.length, new Set(r.cards[a.id]).size], [3, 6, 6]);
    assert.deepEqual([r.auction.cards, r.auction.lies, r.auction.veils, r.veil, r.log, r.cards[b.id].length], [[], [], [], [], [], 3]);
    clock.advance(120000);
    const l = game();
    G.startLot(l.room, 'coin');
    l.room.auction.lot = 'hide';
    assert(G.CARDS[load(l.room).auction.lot].bluff);
    const p = game();
    Object.assign(p.room, { phase: 'prep', auction: null, prep: { deadline: Date.now() + 5000, ready: {}, swapped: { [p.ps[0].id]: { from: 'lens', to: 'back' } } } });
    assert.deepEqual(load(p.room).prep.swapped, {});
  },
  'aynı cümle dört maç içinde tekrar etmez'() {
    const g = game();
    const [a, b, c] = g.ps;
    const seen = [];
    for (let k = 0; k < 40; k++) {
      g.room.log = [a, b, c, a].map((p, i) => ({ t: 'act', key: 'mute', n: i, by: p.id, target: g.ps[(i + 1) % 4].id })).concat({ t: 'frame', by: a.id, framed: b.id, key: 'mute' });
      g.room.truth = { votes: {} };
      F.write(g.room, getCategory('futbol'), G.CARDS); F.verdict(g.room);
      const said = g.room.said[0];
      assert(said.length && !said.some((x) => seen.slice(-3).flat().includes(x)));
      assert.equal(new Set(said).size, said.length);
      seen.push(said.slice());
    }
  },
};
let bad = 0;
for (const [name, fn] of Object.entries(tests)) {
  try { fn(); console.log('✓', name); } catch (e) { bad++; console.error('✗', name, '\n ', e.stack.split('\n').slice(0, 26).join('\n  ')); }
}
console.log(bad ? `${bad} imza testi başarısız` : 'TAMAM: imzasız kazık, parmak izi ve Gecenin Gerçekleri testleri geçti.');
fs.rmSync(save, { force: true });
process.exit(bad ? 1 : 0);
