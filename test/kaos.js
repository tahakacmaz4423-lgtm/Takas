// Kaos modu testleri: tarz seçimi, dağıtım, yıldız kuralları, ücretsiz İftira, yeni Masa kartları, krizler, sessizlik olayları.
process.env.TAKAS_SAVE = require('path').join(require('os').tmpdir(), `takas-kaos-${process.pid}.json`);
process.env.TAKAS_SPEED = '1';
const clock = require('./saat');
const assert = require('assert');
const { G, game: base, none, flat, rejects, withPrint } = Object.assign(require('./oda'), { G: require('../server/game') });
const D = require('../server/cekilis');
const K = require('../server/kaos').RULES;
const F = require('../server/facts');

const game = (hands, n = 4, set = {}) => base(hands, n, { style: 'kaos', ...set });
const cls = (k) => G.CARDS[k].cls;
const ask = (g, p) => g.view(p).masa.ask;
const reply = (g, p, v) => g.act(p, 'reply', { id: ask(g, p).id, v });
const news = (g, p) => g.view(p).masa.news.at(-1);
const money = (g) => g.ps.map((p) => p.budget);
// Bir odayı mevkinin son ihalesinden sonra bitirir: herkes doldu sayılır.
const { getCategory } = require('../server/db');
const fill = (g) => {
  const c = getCategory(g.room.categoryId);
  const s = G.view(g.room, null, none).category.slots[g.room.stageIndex];
  const free = c.items.filter((x) => x.slot === s.key && x.id !== g.room.auction.item && !g.ps.some((p) => p.roster.some((y) => y.itemId === x.id)));
  for (const p of g.ps) while (p.roster.filter((x) => x.slot === s.key).length < s.count) p.roster.push({ itemId: free.pop().id, slot: s.key, price: 0, boost: 0 });
  G.skip(g.room);
};
const near = (x, y, d, m) => assert(Math.abs(x - y) <= d, `${m}: ${x.toFixed(3)}, beklenen ${y}`);

const tests = {
  'tarz: yeni oda Kaos ile açılır, oda sahibi Klasik seçebilir; eski kayıt Klasik sayılır'() {
    const { room, p } = G.createRoom('A', 'futbol');
    const b = G.joinRoom(room.code, 'B').p;
    assert.equal(G.view(room, p.id, none).settings.style, 'kaos');
    rejects(() => G.act(room, b, 'settings', { style: 'klasik' }), /./);
    G.act(room, p, 'settings', { style: 'klasik' });
    G.act(room, p, 'settings', { style: 'uydurma' });
    assert.equal(room.settings.style, 'klasik');
    delete room.settings.style;
    G.act(room, p, 'start');
    assert.deepEqual([room.cards[p.id].length, room.plan], [6, null]);
    rejects(() => G.act(room, p, 'settings', { style: 'kaos' }), /./);
  },
  'dağıtım: 2 Kazık, 2 Masa, 1 Koz, 2 Blöf; İftira yok; Klasik elinde Kaos kartı yok'() {
    const seen = new Set();
    for (let i = 0; i < 40; i++) for (const style of ['kaos', 'klasik']) {
      const { room, p } = G.createRoom('A', 'futbol');
      for (const n of ['B', 'C'].slice(0, 1 + (i % 2))) G.joinRoom(room.code, n);
      G.act(room, p, 'settings', { style });
      G.act(room, p, 'start');
      for (const h of Object.values(room.cards)) {
        const n = (c) => h.filter((k) => cls(k) === c).length;
        assert.equal(new Set(h).size, h.length);
        if (style === 'klasik') { assert.deepEqual([h.length, n('saldiri'), n('masa'), n('blof')], [6, 1, 1, 3]); assert(!h.some((k) => G.CARDS[k].kaos)); continue; }
        assert.deepEqual([h.length, n('saldiri'), n('masa'), n('blof')], [7, 2, 2, 2]);
        assert(!h.includes('ifra') && !(room.players.length < 3 && h.includes('hitman')));
        h.forEach((k) => seen.add(k));
      }
      // Hazırlıkta değiştirme de aynı sınıftan ve havuzdan gelir.
      if (style === 'kaos') { const key = room.cards[p.id].find((k) => cls(k) === 'masa'); G.act(room, p, 'swapCard', { key }); assert.equal(room.cards[p.id].filter((k) => cls(k) === 'masa').length, 2); }
    }
    for (const k of ['bribe', 'hitman', 'blackmail', 'versus']) assert(seen.has(k), k);
  },
  'mevki sonu kartları: 2. ve 6. sonunda Masa, 4. sonunda Kazık; hızlıda 3. sonunda Masa; yarı kadro dağıtımı yok'() {
    for (const [set, want] of [[{}, { 2: 'masa', 4: 'saldiri', 6: 'masa' }], [{ fast: true }, { 3: 'masa' }], [{ style: 'klasik' }, {}]]) {
      const g = game({}, 3, set);
      const size = g.view(g.ps[0]).category.slots.length;
      for (let done = 1; done <= size; done++) {
        const had = g.ps.map((p) => g.room.cards[p.id].length);
        fill(g);
        g.ps.forEach((p, i) => {
          const got = g.room.cards[p.id].slice(had[i]);
          assert.deepEqual(got.map(cls), want[done] ? [want[done]] : [], `${JSON.stringify(set)} ${done}`);
          if (got.length) { assert.equal(news(g, p).mine.got, got[0]); assert(!JSON.stringify(g.view(g.ps[(i + 1) % 3]).masa.news.at(-1).mine).includes(got[0]) || g.room.cards[g.ps[(i + 1) % 3].id].includes(got[0])); }
        });
        if (g.room.phase === 'reveal') G.act(g.room, g.ps[0], 'next');
        if (g.room.phase === 'crisis') clock.advance(8000);
      }
    }
  },
  'yıldız: 4 ve 3 kişi %40, 2 kişi %30, tek kişi %10; 95+ payı artmaz'() {
    assert.deepEqual([1, 2, 3, 4].map((n) => D.starChance(Array(n).fill(1), false, D.KAOS)), [0.1, 0.3, 0.4, 0.4]);
    assert.deepEqual([1, 2, 3, 4].map((n) => D.starChance(Array(n).fill(1), false)), [0.1, 0.25, 0.3, 0.35]);
    const all = [...Array(3)].map((_, i) => ({ id: `e${i}`, rating: 96 })).concat([...Array(12)].map((_, i) => ({ id: `s${i}`, rating: 91 })), [...Array(20)].map((_, i) => ({ id: `g${i}`, rating: 87 })), [...Array(40)].map((_, i) => ({ id: `r${i}`, rating: 78 })));
    const run = (o, k = 30000) => { let e = 0, s = 0, min = 99; for (let i = 0; i < k; i++) { const x = D.draw({ all, pool: all, ...o }, Math.random); if (x.rating >= 95) e++; if (x.rating >= 90) s++; min = Math.min(min, x.rating); } return [e / k, s / k, min]; };
    const [e4, s4] = run({ chance: 0.4, rules: D.KAOS });
    near(s4, 0.4, 0.012, 'Kaos 90+');
    const [e0] = run({ chance: 0.35 });
    assert(e4 <= e0 * 1.15 + 0.004, `95+ payı ${e4} / ${e0}`);
    const [er, sr] = run({ chance: 0.4, rules: D.KAOS, rain: true });
    near(sr, 0.64, 0.012, 'yağmur');
    near(er, e4, 0.012, 'yağmurda 95+');
    // Altı vasattan sonra en az 86; 90+ garantisi değil.
    const [, s6, min] = run({ chance: 0.4, dry: 6, rules: D.KAOS });
    assert(min >= 86 && s6 < 0.6 && s6 > 0.3, `${min} ${s6}`);
    assert(run({ chance: 0.4, dry: 5, rules: D.KAOS })[2] < 86);
    assert(run({ chance: 0.35, dry: 9 })[2] < 86, 'Klasikte garanti yok');
    const weak = all.filter((x) => x.rating < 86);
    assert.equal(D.draw({ all, pool: weak, chance: 0.4, dry: 8, rules: D.KAOS }, Math.random).rating, 78); // havuzda yoksa kilitlenmez
  },
  'yıldız: altılı seri odanın içinde de kırılır'() {
    let hit = 0;
    for (let i = 0; i < 60; i++) {
      const g = game({}, 3);
      const c = require('../server/db').getCategory('futbol');
      const low = c.items.filter((x) => x.slot === 'CB' && x.rating < 80).slice(0, 6).map((x) => x.id);
      fill(g); G.act(g.room, g.ps[0], 'next');
      if (g.room.phase === 'crisis') clock.advance(8000);
      g.room.seen = low;
      g.room.peek = null;
      g.next();
      hit++;
      assert(c.byId[g.room.auction.item].rating >= 86, 'altı vasattan sonra yine vasat');
    }
    assert.equal(hit, 60);
  },
  'İftira: ücretsiz, maçta bir; iz seçilenin adına çıkar, hak sadece sahibine görünür'() {
    withPrint(false, () => {
      const g = game({ 0: ['mute', 'blind', 'shield'] });
      const [a, b, c, d] = g.ps;
      assert.deepEqual(g.view(a).myFrame, { left: 1, block: null });
      rejects(() => g.act(a, 'card', { key: 'mute', target: b.id, frame: b.id }), /Saldırdığın/);
      rejects(() => g.act(a, 'card', { key: 'shield', frame: b.id }), /imzasız/);
      rejects(() => g.act(a, 'card', { key: 'mute', target: b.id, frame: a.id }), /Kime iftira/);
      rejects(() => g.act(a, 'card', { key: 'mute', target: 'yok', frame: c.id }), /./);
      assert.deepEqual([a.frameLeft, Object.keys(g.room.frames).length, g.room.cards[a.id].length], [1, 0, 3]);
      g.act(a, 'card', { key: 'mute', target: b.id, frame: c.id });
      for (const x of [b, c, d, null]) { const v = g.view(x); const m = v.auction.cards.find((y) => y.key === 'mute'); assert.deepEqual([m.pid, m.print], [null, c.id]); assert(!JSON.stringify({ ...v, myFrame: 0 }).includes('frameLeft')); }
      assert.deepEqual([a.frameLeft, g.view(b).myFrame.left], [0, 1]);
      g.next();
      rejects(() => g.act(a, 'card', { key: 'blind', target: b.id, frame: c.id }), /hakkını kullandın/);
      assert(F && g.room.log.some((e) => e.t === 'frame' && e.by === a.id && e.framed === c.id));
    });
    // Gerçek izden ayırt edilemez.
    const see = (frame, on) => withPrint(on, () => { const g = game({ 0: ['mute'], 2: ['mute'] }); const by = g.ps[frame ? 0 : 2]; g.act(by, 'card', { key: 'mute', target: g.ps[1].id, ...(frame && { frame: g.ps[2].id }) }); return g.view(g.ps[1]).auction.cards.map((x) => [x.pid, x.key, x.print === g.ps[2].id]); });
    assert.deepEqual(see(true, false), see(false, true));
  },
  'İftira: Kalkan tutarsa hak yanmaz; Klasikte ve iki kişide yok'() {
    const g = game({ 0: ['mute'], 1: ['shield'] });
    const [a, b, c] = g.ps;
    g.card(b, 'shield');
    g.act(a, 'card', { key: 'mute', target: b.id, frame: c.id });
    assert.deepEqual([a.frameLeft, Object.keys(g.room.frames || {}).length, g.view(b).auction.cards.find((x) => x.key === 'mute').end], [1, 0, 'shield']);
    const k = base({ 0: ['mute'] }, 3, { style: 'klasik' });
    assert.equal(k.view(k.ps[0]).myFrame, null);
    rejects(() => k.act(k.ps[0], 'card', { key: 'mute', target: k.ps[1].id, frame: k.ps[2].id }), /Kaos/);
    const two = game({ 0: ['mute'] }, 2);
    assert(two.view(two.ps[0]).myFrame.block);
  },
  'Rüşvet: alan çekilir ve parayı alır; reddedilirse kart ve para döner; önde olana teklif edilmez'() {
    const g = game({ 0: ['bribe'] });
    const [a, b, c, d] = g.ps;
    g.act(b, 'bid', { amount: 5 });
    const info = g.view(a).myCards[0];
    assert(!info.targets.includes(b.id) && info.barred.some((x) => x.id === b.id && /Önde/.test(x.why)));
    g.card(a, 'bribe', c.id);
    assert.equal(a.budget, 92);
    reply(g, c, 'hayir');
    assert.deepEqual([a.budget, g.room.cards[a.id]], [100, ['bribe']]);
    g.next();
    g.act(b, 'bid', { amount: 5 });
    rejects(() => g.card(a, 'bribe', c.id), /hayır dedi/); // aynı kişiye aynı mevkide ısrar yok
    const passes = g.view(d).passes;
    g.card(a, 'bribe', d.id);
    reply(g, d, 'evet');
    assert.deepEqual([a.budget, d.budget, g.room.auction.status[d.id], g.room.cards[a.id].length, g.view(d).passes], [92, 108, 'withdrew', 0, passes]);
    rejects(() => g.act(d, 'bid', { amount: 9 }), /./);
    assert.match(news(g, d).text, /Mert|Can|Ali/);
  },
  'Rüşvet: ihale biterse ya da hedef koparsa kart ve para geri döner; öne geçen kabul edemez'() {
    const g = game({ 0: ['bribe'] });
    const [a, b, c, d] = g.ps;
    g.card(a, 'bribe', c.id);
    g.act(c, 'bid', { amount: 3 });
    assert(ask(g, c).options[0].block);
    rejects(() => reply(g, c, 'evet'), /./);
    g.pass(a, b, d);
    assert.notEqual(g.room.auction?.state, 'bidding');
    assert.deepEqual([a.budget, g.room.cards[a.id], g.room.reqs.length], [100, ['bribe'], 0]);
    g.next();
    g.card(a, 'bribe', b.id);
    clock.advance(11000); // cevap yok
    assert.deepEqual([a.budget, g.room.reqs.length], [100, 0]);
  },
  'Kiralık katil: teklifi sadece ikisi görür; kabul edilince Sustur imzasız çıkar, para izi mevki sonuna kadar saklanır'() {
    withPrint(false, () => {
      const g = game({ 0: ['hitman'], 2: ['half'] });
      const [a, b, c, d] = g.ps;
      const look = () => [b, d, null].map((x) => flat(g.view(x)));
      let before = look();
      rejects(() => g.act(a, 'card', { key: 'hitman', target: `${c.id}:${c.id}` }), /./);
      g.act(a, 'card', { key: 'hitman', target: `${b.id}:${c.id}` });
      assert.deepEqual(look(), before, 'teklif belli oldu');
      assert.deepEqual([ask(g, c).key, ask(g, c).victim, ask(g, b)], ['hitman', b.id, null]);
      reply(g, c, 'hayir');
      assert.deepEqual(look(), before, 'ret belli oldu');
      assert.deepEqual([a.budget, g.room.cards[a.id]], [100, ['hitman']]);
      fill(g); G.act(g.room, a, 'next'); g.open();
      g.act(a, 'card', { key: 'hitman', target: `${b.id}:${c.id}` });
      reply(g, c, 'evet');
      for (const x of [b, d, null]) {
        const v = g.view(x);
        assert.deepEqual(v.players.map((p) => p.budget), [100, 100, 100, 100]);
        assert.deepEqual(v.auction.cards, [{ pid: null, key: 'mute', target: b.id, print: null }]);
        assert(!v.masa.news.some((y) => y.t === 'hitman') && !/hired|hush|hitman"[^:]/.test(JSON.stringify({ ...v, cardInfo: 0, rules: 0 })), 'sızıntı');
      }
      assert.deepEqual([a.budget, c.budget, g.room.auction.status[b.id]], [93, 107, 'muted']);
      g.card(c, 'half'); // tetikçinin kendi joker hakkı durur
      const ev = F.events(g.room, G.view(g.room, null, none).category.items ? null : require('../server/db').getCategory('futbol'), G.CARDS).find((e) => e.kind === 'kiralik');
      assert.deepEqual([ev.by, ev.to, ev.of], [c.id, b.id, a.id]);
      fill(g);
      assert.deepEqual(g.view(d).players.map((p) => p.budget), [93, 100, 107, 100]);
    });
  },
  'Şantaj: öder ya da iki kartı herkese açılır, kartlar elinde kalır; susan parası varsa öder'() {
    const g = game({ 0: ['blackmail'], 1: ['mute', 'half', 'fpass'], 3: ['blackmail'] });
    const [a, b, c, d] = g.ps;
    g.card(a, 'blackmail', b.id);
    reply(g, b, 'ac');
    const k = g.view(c).masa.known;
    assert.deepEqual([k.length, k[0].pid, new Set(k[0].keys).size, k[0].keys.every((x) => g.room.cards[b.id].includes(x)), g.room.cards[b.id].length], [1, b.id, 2, true, 3]);
    assert(g.view(d).myCards.find((x) => x.key === 'blackmail').barred.some((x) => x.id === b.id)); // bir turda bir kez
    fill(g); G.act(g.room, g.ps[0], 'next');
    if (g.room.phase === 'crisis') clock.advance(8000);
    g.open();
    g.card(d, 'blackmail', b.id);
    clock.advance(11000);
    assert.deepEqual([b.budget, d.budget], [94, 106]);
  },
  'Ya sen ya ben: yarı yarıya, geliştirici modundan bağımsız; para çark durunca geçer; yarıda kesilse de sonuç aynı'() {
    let win = 0;
    const N = 1500;
    for (let i = 0; i < N; i++) {
      const cut = i % 50 === 0; // çark dönerken rakip oyundan çıkar
      const g = game({ 0: ['versus'] }, cut ? 3 : 2);
      const [a, b] = g.ps;
      if (i % 3) G.setDev(g.room, i % 3 === 1 ? a : b, true);
      g.card(a, 'versus', b.id);
      reply(g, b, 'evet');
      assert.deepEqual(money(g).slice(0, 2), [90, 90]);
      const x = news(g, a);
      if (cut) G.act(g.room, b, 'leave'); else clock.advance(3700);
      assert.deepEqual(money(g).slice(0, 2), x.win === a.id ? [110, 90] : [90, 110]);
      if (x.win === a.id) win++;
      clock.clear(); G.rooms.clear();
    }
    near(win / N, 0.5, 0.05, 'mini çark');
    const poor = game({ 0: ['versus'] }, 3);
    poor.ps[1].budget = 9;
    assert.deepEqual(poor.view(poor.ps[0]).myCards[0].targets, [poor.ps[2].id]);
  },
  'krizler: uzun maçta 3-4 (en az ikisi sosyal), hızlıda 2; ilk mevkide yok, yan yana gelmez; plan ekrana gitmez'() {
    const seen = new Set();
    for (let i = 0; i < 300; i++) {
      const fast = i % 3 === 0;
      const { room, p } = G.createRoom('A', ['futbol', 'garaj', 'yasam'][i % 5 % 3]);
      G.joinRoom(room.code, 'B'); G.joinRoom(room.code, 'C');
      G.act(room, p, 'settings', { fast });
      G.act(room, p, 'start');
      const l = room.plan;
      assert(fast ? l.length === 2 : l.length >= 3 && l.length <= 4, `${l.length}`);
      assert(l.filter((x) => G.CRISES[x.id].social).length >= (fast ? 1 : 2));
      assert.equal(new Set(l.map((x) => x.id)).size, l.length);
      l.forEach((x, k) => assert(x.stage >= 1 && x.stage < G.view(room, null, none).category.slots.length && (!k || x.stage - l[k - 1].stage >= 2)));
      assert(!/"(plan|calm|sparks|hush)"/.test(JSON.stringify(G.view(room, p.id, none))));
      l.forEach((x) => seen.add(x.id));
      clock.clear(); G.rooms.clear();
    }
    for (const k of Object.keys(G.CRISES).filter((x) => G.CRISES[x].kaos)) assert(seen.has(k), k);
    assert.equal(game({}, 3).room.plan, null); // kriz kapalıysa plan da yok
  },
  'kriz olayları: her biri kendi işini yapar, bütçe eksiye düşmez'() {
    const at = (hands = {}, n = 3) => { const g = game(hands, n); return g; };
    let g = at({ 0: ['half'], 1: ['mute'], 2: ['fpass'] });
    G.triggerCrisis(g.room, 'bombs');
    assert(g.room.bomb.by === null && g.ps.some((p) => p.id === g.room.bomb.holder));
    assert.equal(g.view(g.ps[0]).boom.type, 'drop');
    const h = g.ps.find((p) => p.id === g.room.bomb.holder), o = g.ps.find((p) => p !== h);
    g.room.phase = 'auction';
    g.act(h, 'passBomb', { to: o.id });
    assert.equal(g.room.bomb.holder, o.id);
    for (let i = 0; i < 6 && g.room.bomb; i++) g.next();
    assert.equal(g.room.bomb, null); // fitil biter, çökmez

    g = at({ 0: ['half'], 1: ['mute'], 2: ['fpass'] });
    G.triggerCrisis(g.room, 'round');
    g.ps.forEach((p, i) => { assert.equal(cls(g.room.cards[p.id][1]), 'masa'); assert.equal(g.view(p).crisis.mine.got, g.room.cards[p.id][1]); assert.equal(g.view(null).crisis.mine, null); });

    g = at({ 0: ['half'], 1: ['mute'], 2: ['fpass'] });
    G.triggerCrisis(g.room, 'shake');
    assert.deepEqual(g.ps.flatMap((p) => g.room.cards[p.id]).sort(), ['fpass', 'half', 'mute']);
    g.ps.forEach((p, i) => assert.notEqual(g.room.cards[p.id][0], ['half', 'mute', 'fpass'][i]));

    g = at({}, 4);
    G.triggerCrisis(g.room, 'duo');
    const r = g.room.reqs[0];
    const [x, y] = [r.by, r.to].map((id) => g.ps.find((p) => p.id === id));
    assert.equal(ask(g, x).step, 'sec');
    reply(g, x, 'bol'); reply(g, y, 'cal');
    assert.deepEqual([x.budget, y.budget, g.room.cards[x.id].length], [100, 114, 0]);
    G.triggerCrisis(g.room, 'duo'); // kart yok: iptal olunca da kart verilmez
    const z = g.room.reqs[0];
    G.act(g.room, g.ps.find((p) => p.id === z.by), 'leave');
    assert(g.ps.every((p) => !(g.room.cards[p.id] || []).length));

    withPrint(false, () => {
      g = at({ 0: ['mute'] }, 4);
      assert(!g.room.log.length);
      g.card(g.ps[0], 'mute', g.ps[1].id);
      assert(!G.chaos.EVENTS.leak.can(g.room), 'süren ihalenin saldırısı sızmaz');
      g.next();
      G.triggerCrisis(g.room, 'leak');
      assert.match(g.view(g.ps[2]).crisis.text, /Ece.*Ali/);
      assert(!G.chaos.EVENTS.leak.can(g.room)); // aynı dosya ikinci kez sızmaz
    });

    g = at();
    G.triggerCrisis(g.room, 'fund');
    assert.deepEqual(money(g), [120, 120, 120]);
    g.act(g.ps[0], 'bid', { amount: 15 }); g.pass(g.ps[1], g.ps[2]);
    assert.deepEqual([g.ps[0].budget, g.ps[0].fund], [105, 5]);
    g.ps[2].budget = 7; // başka yere harcadı: geri alınan eldekinden çok olamaz
    fill(g);
    assert.deepEqual([money(g), g.ps.map((p) => p.fund), g.room.stage.fund], [[100, 100, 0], [0, 0, 0], 32]);

    g = at({ 0: ['versus'] });
    g.ps[0].budget = 3; g.ps[1].budget = 3;
    G.triggerCrisis(g.room, 'fund');
    assert.match(g.view(g.ps[0]).myCards[0].block, /fonu/); // geçici para masaya konmaz
  },
  'yıldız yağmuru: o mevkinin ilk ihalesinden başlar, sonrakine taşmaz'() {
    const c = require('../server/db').getCategory('futbol');
    const rate = (id) => { let s = 0; for (let i = 0; i < 700; i++) { const g = game({}, 4); g.room.settings.extras.crisis = true; g.room.plan = [{ stage: 1, id }]; fill(g); if (c.byId[g.room.peek.item].rating >= 90) s++; clock.clear(); G.rooms.clear(); } return s / 700; };
    const [wet, dry] = [rate('stars'), rate('fund')];
    assert(wet > dry + 0.12, `${wet} ${dry}`);
  },
  'sessizlik: dört sessiz ihaleden sonra bir olay; maçta en çok iki; hareketli maça karışmaz'() {
    const g = game({ 0: ['half', 'coin', 'half', 'coin'] }, 3);
    g.room.settings.extras.crisis = true; g.room.plan = [];
    const step = (busy) => { g.room.lots = { count: 99, at: g.room.seq }; if (busy) g.act(g.ps[0], 'card', { key: g.room.cards[g.ps[0].id][0] }); G.skip(g.room); g.open(); };
    for (let i = 0; i < 6; i++) step(i % 3 === 2);
    assert.equal(g.room.sparks.length, 0);
    let n = 0;
    while (!g.room.sparks.length) { step(); assert(++n <= 5, 'olay gelmedi'); }
    assert(n >= 3, `${n}`);
    assert.equal(news(g, g.ps[0]).t === 'olay' || g.view(g.ps[0]).masa.news.some((x) => x.t === 'olay'), true);
    for (let i = 0; i < 60; i++) { for (const r of [...(g.room.reqs || [])]) clock.advance(11000); g.room.phase === 'auction' ? step() : G.act(g.room, g.ps[0], 'next'); if (g.room.phase === 'crisis') clock.advance(8000); if (g.room.phase !== 'auction' && g.room.phase !== 'reveal') break; }
    assert(g.room.sparks.length <= K.sparks);
    const k = base({}, 3, { style: 'klasik' });
    k.room.settings.extras.crisis = true;
    for (let i = 0; i < 9 && k.room.phase === 'auction'; i++) { k.room.lots = { count: 99, at: k.room.seq }; G.skip(k.room); }
    assert.equal((k.room.sparks || []).length, 0);
  },
  'cümleler: yeni olayların alanları dolu'() {
    const ev = [['rusvet', { by: 'Ali', to: 'Ece', n: 8, item: 'X' }], ['kiralik', { by: 'Ali', to: 'Ece', of: 'Can', n: 7 }], ['santajode', { by: 'Ali', to: 'Ece', n: 6 }], ['santajac', { by: 'Ali', to: 'Ece' }], ['minicark', { by: 'Ali', to: 'Ece', n: 10 }]];
    for (const [k, o] of ev) { assert(F.LINES[k].length >= 6 && F.ICON?.[k] !== ''); for (const l of F.LINES[k]) for (const [, f] of l.matchAll(/\{(\w+)(?::\w+)?\}/g)) assert(o[f] != null, `${k}: ${f}`); }
  },
};

let bad = 0;
for (const [name, fn] of Object.entries(tests)) {
  try { fn(); console.log('✓', name); } catch (e) { bad++; console.log('✗', name, '\n ', e.stack.split('\n').filter((l) => !/node:internal/.test(l)).slice(0, 14).join('\n  ')); }
  clock.clear(); G.rooms.clear();
}
try { require('fs').rmSync(process.env.TAKAS_SAVE, { force: true }); } catch {}
console.log(bad ? `${bad} test başarısız` : 'TAMAM: Kaos testleri geçti.');
process.exit(bad ? 1 : 0);
