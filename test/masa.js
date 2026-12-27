// Masa kartları: Ortaklık, Truva atı, Haraç, İddia, İntikam, Köstebek, Ortalığı karıştır; istek kuralları ve birleşimleri.
process.env.TAKAS_SAVE = require('path').join(require('os').tmpdir(), `takas-masa-${process.pid}.json`);
process.env.TAKAS_SPEED = '1';
const clock = require('./saat');
const assert = require('assert');
const fs = require('fs');
const G = require('../server/game');
const F = require('../server/facts');
const { getCategory } = require('../server/db');
const { flat, rejects, game, withPrint } = require('./oda');

const cat = getCategory('futbol');
const money = (g) => g.ps.map((p) => p.budget);
const ask = (g, x) => g.view(x).masa.ask;
const reply = (g, x, v) => g.act(x, 'reply', { id: ask(g, x).id, v });
const news = (g, x = null) => g.view(x).masa.news.at(-1);
const own = (g, p, slot = 'GK', skip = 0) => { const taken = new Set([g.room.auction?.item, g.room.peek?.item, ...g.ps.flatMap((x) => x.roster.map((r) => r.itemId))]); const it = cat.items.filter((x) => x.slot === slot && !taken.has(x.id))[skip]; p.roster.push({ itemId: it.id, slot, price: 0, boost: 0 }); return it; };
const online = (g, off = []) => G.setOnline(() => new Set(g.ps.filter((p) => !off.includes(p)).map((p) => p.id)));
const card = (g, x, key) => g.view(x).myCards.find((c) => c.key === key);
const kinds = (g) => F.events(g.room, cat, G.CARDS).map((e) => e.kind);
// Süren ihaleyi verilen kişiye satar.
const sell = (g, win, amount = g.room.auction.high + 1) => { if (g.room.auction.bidder !== win.id) g.act(win, 'bid', { amount }); for (const x of g.ps) if (!x.left && x !== win && g.room.auction.state === 'bidding' && g.room.auction.status[x.id] === 'in') g.act(x, 'pass'); };

const tests = {
  'Ortaklık: Böl–Böl +8/+8, Böl–Çal 0/+14, Çal–Çal −5/−5'() {
    for (const [x, y, want] of [['bol', 'bol', [108, 108]], ['bol', 'cal', [100, 114]], ['cal', 'bol', [114, 100]], ['cal', 'cal', [95, 95]]]) {
      const g = game({ 0: ['pact'] });
      const [a, b] = g.ps;
      g.card(a, 'pact', b.id);
      assert.deepEqual([ask(g, b).key, ask(g, b).step, ask(g, a), ask(g, null)], ['pact', 'soru', null, null]);
      reply(g, b, 'evet');
      reply(g, a, x);
      reply(g, b, y);
      assert.deepEqual([a.budget, b.budget, g.room.reqs, g.room.cards[a.id]], [...want, [], []]);
      const n = news(g);
      assert.deepEqual([n.t, n.a, n.b], ['pact', x, y]);
      if (x === 'bol' && y === 'cal') assert.equal(n.text, 'Ali dostluğa inandı. Ece 14 dolara sattı.');
    }
  },
  'Ortaklık: seçim bitene kadar kimse ötekinin kararını öğrenmez'() {
    const g = game({ 0: ['pact'] });
    const [a, b, c] = g.ps;
    g.card(a, 'pact', b.id);
    reply(g, b, 'evet');
    const at = [b, c, null].map((x) => flat(g.view(x)));
    const sent = [];
    G.setOnChange((_r, only) => sent.push(only));
    reply(g, a, 'cal');
    assert.deepEqual([b, c, null].map((x) => flat(g.view(x))), at);
    assert.deepEqual(sent, [a.id], 'haber sadece seçene gider');
    G.setOnChange(() => {});
    assert.deepEqual([g.view(a).masa.picked, g.view(b).masa.picked, ask(g, a)], ['cal', null, null]);
    rejects(() => g.act(a, 'reply', { id: g.room.reqs[0].id, v: 'bol' }), /süresi doldu/);
    rejects(() => g.act(c, 'reply', { id: g.room.reqs[0].id, v: 'bol' }), /süresi doldu/);
  },
  'Ortaklık reddi: kart elde kalır, aynı kişiye o turda tekrar sorulmaz, oyunda en fazla iki kez'() {
    const g = game({ 0: ['pact'] });
    const [a, b, c] = g.ps;
    g.card(a, 'pact', b.id);
    reply(g, b, 'hayir');
    assert.deepEqual([g.room.cards[a.id], money(g)], [['pact'], [100, 100, 100, 100]]);
    g.next();
    assert.equal(card(g, a, 'pact').barred.find((x) => x.id === b.id).why, 'Bu turda hayır dedi');
    rejects(() => g.card(a, 'pact', b.id), /Bu turda hayır dedi/);
    assert(card(g, a, 'pact').targets.includes(c.id));
    g.room.stageIndex++;
    g.card(a, 'pact', b.id);
    clock.advance(10100); // cevap vermedi: ret sayılır
    assert.deepEqual(g.room.cards[a.id], ['pact']);
    g.next(); g.room.stageIndex++;
    rejects(() => g.card(a, 'pact', b.id), /2 kez hayır dedi/);
  },
  'Ortaklık + bağlantı kopması: istek düşer, para ve kart döner; süresinde dönen cevap verebilir'() {
    for (const step of ['soru', 'sec']) for (const back of [false, true]) {
      const g = game({ 0: ['pact'] });
      const [a, b] = g.ps;
      online(g);
      g.card(a, 'pact', b.id);
      if (step === 'sec') { reply(g, b, 'evet'); reply(g, a, 'cal'); }
      online(g, [b]); G.presence(g.room);
      if (back) { online(g); G.presence(g.room); assert(ask(g, b)); }
      clock.advance(10100);
      assert.deepEqual([money(g), g.room.cards[a.id], g.room.reqs, news(g).t], [[100, 100, 100, 100], ['pact'], [], 'iptal'], `${step} ${back}`);
      assert.deepEqual(kinds(g).filter((k) => k !== 'sakin'), [], 'olmayan ortaklık anlatılmaz');
      G.setOnline(() => null);
    }
    // Döndü ve cevap verdi.
    const g = game({ 0: ['pact'] });
    const [a, b] = g.ps;
    online(g); g.card(a, 'pact', b.id);
    online(g, [b]); G.presence(g.room); online(g); G.presence(g.room);
    reply(g, b, 'evet'); reply(g, a, 'bol'); reply(g, b, 'bol');
    assert.deepEqual(money(g), [108, 108, 100, 100]);
    G.setOnline(() => null);
    // Bağlı ama seçmeyen Böl sayılır; cümle onu saf göstermez.
    const h = game({ 0: ['pact'] });
    h.card(h.ps[0], 'pact', h.ps[1].id); reply(h, h.ps[1], 'evet'); reply(h, h.ps[0], 'cal');
    clock.advance(10100);
    assert.deepEqual([money(h).slice(0, 2), /seçmedi, Böl sayıldı/.test(news(h).text), kinds(h).includes('satti')], [[114, 100], true, false]);
  },
  'Truva atı: dört sonuç ve para akışı'() {
    for (const [kind, v, want] of [['hediye', 'evet', [105, 110]], ['hediye', 'hayir', [100, 100]], ['tuzak', 'evet', [110, 90]], ['tuzak', 'hayir', [95, 105]]]) {
      const g = game({ 0: ['trojan'] });
      const [a, b] = g.ps;
      g.card(a, 'trojan', `${kind}:${b.id}`);
      reply(g, b, v);
      assert.deepEqual([a.budget, b.budget, news(g).gift, g.room.cards[a.id]], [...want, kind === 'hediye', []]);
    }
  },
  'Truva atı: açılana kadar hediye ile tuzak hedefin, seyircinin ve TV’nin ekranında birebir aynıdır'() {
    for (const seen of [0, 1]) {
      const g = game({ 0: ['trojan'] });
      const copy = structuredClone(g.room);
      const at = G.view; // aynı oda, iki ayrı içerik
      const [a, b, c] = g.ps;
      if (seen) b.budget = copy.players[1].budget = 4;
      G.act(g.room, a, 'card', { key: 'trojan', target: `hediye:${b.id}` });
      G.act(copy, copy.players[0], 'card', { key: 'trojan', target: `tuzak:${b.id}` });
      for (const id of [b.id, c.id, null]) assert.equal(flat(at(copy, id, new Set())), flat(at(g.room, id, new Set())));
      assert(!/gift|hediye|tuzak/.test(JSON.stringify([b.id, c.id, null].map((id) => { const v = at(g.room, id, new Set()); return [v.masa, v.auction]; }))));
    }
  },
  'Truva atı + yetersiz bakiye: tuzak elde ne varsa onu alır; eksiye düşmez; teklifteki paraya dokunulmaz'() {
    let g = game({ 0: ['trojan'] });
    let [a, b] = g.ps;
    b.budget = 4;
    g.card(a, 'trojan', `tuzak:${b.id}`);
    reply(g, b, 'evet');
    assert.deepEqual([a.budget, b.budget, news(g).paid], [104, 0, 4]);
    // Gönderenin tuzak için $5'i yoksa hediye de yollayamaz: parası az olanın paketi hediye diye anlaşılmasın.
    g = game({ 0: ['trojan'] }); a = g.ps[0]; a.budget = 4;
    assert.match(card(g, a, 'trojan').block, /En az \$5/);
    // Hedefin parası teklifinde: açamaz; süre dolarsa kimse ceza ödemez, kart döner.
    g = game({ 0: ['trojan'] }); [a, b] = g.ps;
    g.act(b, 'bid', { amount: 95 });
    g.card(a, 'trojan', `tuzak:${b.id}`);
    assert.match(ask(g, b).options[0].block, /teklifinde/);
    rejects(() => reply(g, b, 'evet'), /teklifinde/);
    // Süre dolduğunda hâlâ açamıyordu: kimse ceza ödemez, kart döner.
    clock.advance(6000); g.act(g.ps[2], 'bid', { amount: 96 }); // geçildi ama teklifi ona dönebilir
    assert.match(ask(g, b).options[0].block, /teklifinde/);
    clock.advance(4100);
    assert.deepEqual([a.budget, b.budget, g.room.cards[a.id], news(g).t], [100, 100, ['trojan'], 'iptal']);
  },
  'Haraç: öde ya da −4; para yetmiyorsa ödeme düğmesi hiç gelmez'() {
    let g = game({ 0: ['tribute'] });
    let [a, b] = g.ps;
    assert.equal(card(g, a, 'tribute').barred.length, 3, 'boş kadrodan haraç istenmez');
    rejects(() => g.card(a, 'tribute', b.id), /kimse yok|Kadrosu boş/);
    own(g, b); own(g, b, 'CB');
    g.card(a, 'tribute', b.id);
    assert.deepEqual(ask(g, b).options.map((o) => o.v), ['ode', 'posta']);
    reply(g, b, 'ode');
    assert.deepEqual([a.budget, b.budget, news(g).text], [108, 92, 'Ece haracını ödedi. Ali $8 aldı.']);
    g = game({ 0: ['tribute'] }); [a, b] = g.ps;
    own(g, b); const last = own(g, b, 'CB');
    b.budget = 7;
    g.card(a, 'tribute', b.id);
    assert.deepEqual(ask(g, b).options.map((o) => o.v), ['posta']);
    rejects(() => reply(g, b, 'ode'), /seçenek/);
    reply(g, b, 'posta');
    assert.deepEqual([b.budget, b.roster.map((r) => r.boost), b.roster[1].bad], [7, [0, -4], -4]);
    assert.equal(news(g).text, `Ece posta koydu, faturayı ${last.name} ödedi: -4.`);
    // Panzehir haraç eksisini de siler.
    g.room.cards[b.id] = ['antidote'];
    g.card(b, 'antidote', last.id);
    assert.equal(b.roster[1].boost, 0);
  },
  'Haraç: saldırı sınırı, nefes hakkı ve turda bir kez; Kalkan karışmaz; cevapsız kalırsa öder'() {
    const g = game({ 0: ['tribute', 'mute'], 1: ['shield'], 2: ['tribute', 'blind', 'mute'], 3: ['redcard'] });
    const [a, b, c, d] = g.ps;
    own(g, b);
    g.card(b, 'shield');
    g.card(a, 'tribute', b.id);
    assert.equal(g.room.stage.hits[b.id], 1);
    clock.advance(10100);
    assert.deepEqual([a.budget, b.budget, g.room.guards[b.id]], [108, 92, 'shield']);
    g.next();
    rejects(() => g.card(c, 'tribute', b.id), /Bu turda haraç istendi|kimse yok/);
    g.room.stage.tribute = [];
    g.room.stage.hits = { [b.id]: 2 };
    assert.equal(card(g, c, 'tribute').barred.find((x) => x.id === b.id).why, 'Bu turda 2 saldırı yedi');
    g.room.stage.hits = {}; g.room.auction.breath = [b.id];
    assert.equal(card(g, c, 'tribute').barred.find((x) => x.id === b.id).why, 'Nefes hakkı var');
    // İptal olursa sayaç geri alınır.
    g.room.auction.breath = []; online(g);
    g.card(c, 'tribute', b.id); online(g, [b]); G.presence(g.room); clock.advance(10100);
    assert.deepEqual([g.room.stage.hits[b.id], g.room.stage.tribute, g.room.cards[c.id].includes('tribute'), b.budget], [0, [], true, 92]);
    G.setOnline(() => null);
    void d;
  },
  'Haraç + son ihale: ihale ve mevki bitse de cevap verilir; istek sürerken son mevkiden çıkılmaz'() {
    const g = game({ 0: ['tribute'] }, 3);
    const [a, b, c] = g.ps;
    g.room.stageIndex = cat.slots.length - 1;
    for (const p of g.ps) for (const s of cat.slots) for (let i = 0; i < s.count - (s === cat.slots.at(-1) && p === a ? 1 : 0); i++) own(g, p, s.key);
    const it = cat.items.find((x) => x.slot === cat.slots.at(-1).key && !g.ps.some((p) => p.roster.some((r) => r.itemId === x.id)));
    Object.assign(g.room.auction, { item: it.id, slot: it.slot, status: { [a.id]: 'in' } });
    // Kadrosu dolu olan da hem istek alır hem gönderir.
    g.card(a, 'tribute', b.id);
    g.act(a, 'bid', { amount: 1 });
    clock.advance(4000);
    assert.equal(g.room.phase, 'reveal');
    assert.equal(ask(g, b).key, 'tribute');
    rejects(() => g.act(c, 'next'), /cevap bekleyen/);
    reply(g, b, 'posta');
    assert.equal(b.roster.at(-1).boost, -4);
    g.act(c, 'next');
    assert.equal(g.room.phase, 'protect');
  },
  'İddia: form dahil gerçek puan; sonradan gelen zehir, doping ve uyum değiştirmez; mevki sonunda ödenir'() {
    for (const [side, by] of [['ust', 0], ['alt', 1]]) {
      const g = game({ 0: ['bet', 'poison'], 2: ['doping'] });
      const [a, b, c] = g.ps;
      const id = cat.items.find((x) => x.slot === 'GK' && x.rating === 85 && x.id !== g.room.peek?.item)?.id || cat.items.find((x) => x.slot === 'GK' && x.rating >= 85).id;
      g.room.auction.item = id;
      g.room.form = { [id]: 1 };
      g.card(a, 'bet', `${side}:${b.id}`);
      assert.equal(a.budget, 94, 'bahis masada');
      assert.match(ask(g, b).text, new RegExp(side === 'ust' ? '85 ve üzeri' : "85'in altı"));
      reply(g, b, 'evet');
      g.card(c, 'doping');
      assert.deepEqual([money(g).slice(0, 2), g.view(null).masa.bets.length], [[94, 94], 1]);
      sell(g, c);
      const spent = 0;
      for (const p of g.ps) while (p.roster.filter((r) => r.slot === 'GK').length < 1) own(g, p);
      clock.advance(8000);
      assert.equal(g.room.phase, 'reveal');
      const win = [a, b][by];
      assert.deepEqual([win.budget, [a, b][1 - by].budget], [106 + spent, 94]);
      assert.deepEqual(g.view(null).stage.bets.map((x) => [x.win, x.rating]), [[win.id, G.view(g.room, null, new Set()).stage.results.find((r) => r.item.id === id).item.rating]]);
      assert(kinds(g).includes('iddia'));
    }
  },
  'İddia eşiği: her kategoride ve mevkide iki taraf da mümkün'() {
    const rows = [];
    for (const c of ['futbol', 'superlig', 'garaj', 'rap', 'yasam']) {
      const { room, p } = G.createRoom('A', c);
      G.joinRoom(room.code, 'B');
      G.act(room, p, 'settings', { style: 'klasik', extras: { crisis: false, form: false, cards: false } });
      G.act(room, p, 'start');
      room.settings.extras.cards = true;
      const k = getCategory(c);
      for (const s of k.slots) {
        Object.assign(room.auction, { slot: s.key, item: k.items.find((x) => x.slot === s.key).id, mode: 'open', boxed: false, lot: undefined });
        room.cards = { [p.id]: ['bet'] };
        const o = G.view(room, p.id, new Set()).myCards[0].options;
        const line = Number(o[0].label.match(/\d+/)[0]);
        const l = k.items.filter((x) => x.slot === s.key);
        const share = l.filter((x) => x.rating >= line).length / l.length;
        assert(share >= 0.3 && share <= 0.7, `${c} ${s.key} ${line} ${share}`);
        rows.push(line);
      }
    }
    assert(rows.filter((x) => x === 85).length > rows.length / 3);
  },
  'İddia + Değiştir: iddia ilk kartta kalır, adı karışmaz; bekleyen teklif de öyle'() {
    for (const when of ['önce', 'sonra']) {
      const g = game({ 0: ['bet'], 2: ['swap'] });
      const [a, b, c] = g.ps;
      const old = g.room.auction.item;
      const name = cat.byId[old].name;
      g.card(a, 'bet', `ust:${b.id}`);
      if (when === 'sonra') reply(g, b, 'evet');
      g.card(c, 'swap');
      assert.notEqual(g.room.auction.item, old);
      if (when === 'önce') { assert(ask(g, b).text.startsWith(name)); reply(g, b, 'evet'); }
      assert.equal(g.view(null).masa.bets[0].item, name);
      g.room.revealedSlots = [];
      for (const p of g.ps) own(g, p);
      G.skip(g.room);
      const up = cat.byId[old].rating >= g.view(null).stage.bets[0].line;
      assert.deepEqual([a.budget, b.budget, g.view(null).stage.bets[0].item], up ? [106, 94, name] : [94, 106, name]);
    }
  },
  'İddia + Kılık değiştir ve gizli kutu: rakip maskeyi görür, gerçek ad mevki bitene kadar hiçbir pakette geçmez'() {
    const g = game({ 0: ['disguise', 'bet'] });
    const [a, b, c] = g.ps;
    g.card(a, 'disguise', 'yildiz');
    g.next();
    const it = g.room.auction.item;
    const as = g.room.auction.veils[0].as;
    g.card(a, 'bet', `alt:${b.id}`);
    assert(ask(g, b).text.startsWith(cat.byId[as].name));
    reply(g, b, 'evet');
    assert.equal(g.view(a).masa.bets[0].item, cat.byId[it].name);
    for (const x of [b, c, null]) assert(!JSON.stringify(g.view(x)).includes(cat.byId[it].name));
    // Maskeli kart değiştirilirse gerçek kimliği yine yazılmaz.
    g.room.cards[c.id] = ['swap'];
    g.card(c, 'swap');
    for (const x of [b, c, null]) assert.equal(g.view(x).masa.bets[0].item, cat.byId[as].name);
    // Gizli kutu
    const h = game({ 0: ['bet'] });
    h.room.auction.boxed = true; h.room.auction.mode = 'mystery';
    h.card(h.ps[0], 'bet', `ust:${h.ps[1].id}`); reply(h, h.ps[1], 'evet');
    const real = cat.byId[h.room.auction.item].name;
    for (const x of [...h.ps, null]) assert(!JSON.stringify(h.view(x)).includes(real) && h.view(x).masa.bets[0].item === 'Gizli kutu');
    sell(h, h.ps[2]);
    assert.equal(h.view(null).masa.bets[0].item, real);
  },
  'İddia: parası yetmeyen seçilemez; mevki biterken cevapsız kalan geri döner; ayrılanın iddiası düşer'() {
    let g = game({ 0: ['bet'] });
    let [a, b, c] = g.ps;
    c.budget = 5;
    assert.equal(card(g, a, 'bet').barred.find((x) => x.id === c.id).why, 'Parası yetmiyor');
    g.card(a, 'bet', `ust:${b.id}`);
    for (const p of g.ps) own(g, p);
    G.skip(g.room);
    assert.deepEqual([g.room.phase, a.budget, g.room.cards[a.id], g.room.reqs], ['reveal', 100, ['bet'], []]);
    g = game({ 0: ['bet'] }); [a, b] = g.ps;
    g.card(a, 'bet', `ust:${b.id}`); reply(g, b, 'evet');
    g.act(b, 'leave');
    assert.deepEqual([a.budget, g.room.bets], [100, []]);
    g = game({ 0: ['bet'] }); [a, b] = g.ps;
    g.card(a, 'bet', `ust:${b.id}`);
    g.act(b, 'leave');
    assert.deepEqual([a.budget, g.room.reqs, g.room.cards[a.id]], [100, [], ['bet']]);
  },
  'İntikam: doğru kişi −6, yanlış kişiye $5; gerçek suçlu yanlışta yazılmaz; aynı hesap iki kez sorulmaz'() {
    const g = game({ 0: ['mute'], 1: ['revenge', 'revenge'] });
    const [a, b, c, d] = g.ps;
    own(g, a); own(g, c);
    assert.match(card(g, b, 'revenge').block, /imzasız bir saldırı yok/);
    withPrint(false, () => g.card(a, 'mute', b.id));
    const o = card(g, b, 'revenge');
    assert.deepEqual([o.options.length, o.options[0].label], [1, 'Kaleci ihalesinde susturuldun']);
    assert.deepEqual(o.barred.map((x) => x.id), [d.id]); // kadrosu boş
    rejects(() => g.card(b, 'revenge', `${o.options[0].id}:${d.id}`), /Kadrosu boş/);
    g.card(b, 'revenge', `${o.options[0].id}:${c.id}`);
    assert.deepEqual([b.budget, c.budget, news(g).right], [95, 105, false]);
    for (const x of [b, c, d, null]) assert(!JSON.stringify([g.view(x).masa.news, g.view(x).auction.cards]).includes(a.id) && !news(g, x).text.includes('Ali'));
    g.next();
    assert.match(card(g, b, 'revenge').block, /saldırı yok/, 'aynı saldırı için ikinci tahmin yok');
    // Doğru tahmin
    const h = game({ 0: ['mute'], 1: ['revenge'] });
    const it = own(h, h.ps[0]);
    withPrint(false, () => h.card(h.ps[0], 'mute', h.ps[1].id));
    h.card(h.ps[1], 'revenge', `${card(h, h.ps[1], 'revenge').options[0].id}:${h.ps[0].id}`);
    assert.deepEqual([h.ps[0].roster[0].boost, h.view(null).players[0].roster[0].poison, news(h).item, h.ps[1].budget], [-6, -6, it.name, 100]);
    // İntikamın intikamı olmaz.
    h.next(); h.room.cards[h.ps[0].id] = ['revenge'];
    assert.match(card(h, h.ps[0], 'revenge').block, /saldırı yok/);
  },
  'İftira + İntikam: sahte iz masuma yollar; gerçekler maç sonunda doğru yazılır'() {
    const g = game({ 0: ['ifra', 'mute'], 1: ['revenge'] });
    const [a, b, c] = g.ps;
    own(g, c); own(g, a);
    g.card(a, 'ifra', c.id); g.card(a, 'mute', b.id);
    assert.equal(g.view(b).auction.cards[0].print, c.id);
    g.card(b, 'revenge', `${card(g, b, 'revenge').options[0].id}:${c.id}`);
    assert.deepEqual([b.budget, c.budget], [95, 105]);
    const e = F.events(g.room, cat, G.CARDS).find((x) => x.kind === 'iftiraintikam');
    assert.deepEqual([e.by, e.to, e.of], [b.id, c.id, a.id]);
  },
  'İntikam: resmen açıklanan ve Ayna ile adı yazılan saldırı seçilemez; geçen maçtan sadece açıklanmamış olan'() {
    const g = game({ 0: ['mute', 'blind'], 1: ['revenge'], 2: ['mole'] });
    const [a, b, c, d] = g.ps;
    for (const p of g.ps) own(g, p, 'CB');
    withPrint(false, () => g.card(a, 'mute', b.id));
    g.next();
    g.card(c, 'mole', card(g, c, 'mole').options[0].id);
    assert.equal(card(g, b, 'revenge').options.length, 1, 'özel bilgi intikamı kapatmaz');
    g.act(c, 'expose', { id: g.view(c).masa.moles[0].id });
    assert.match(card(g, b, 'revenge').block, /saldırı yok/);
    // Kendi Ayna'ndan dönen: yiyen kendisi, adı da yazıldı.
    const h = game({ 0: ['mute', 'revenge'], 1: ['mirror'] });
    h.card(h.ps[1], 'mirror'); h.card(h.ps[0], 'mute', h.ps[1].id);
    h.next();
    assert.match(card(h, h.ps[0], 'revenge').block, /saldırı yok/);
    // Geçen maç: finalde ekrana gelen saldırı düşer, gelmeyen kalır ve hazırlıkta ad verilmez.
    for (const shown of [false, true]) {
      const k = game({ 0: ['mute'] });
      const [x, y, z] = k.ps;
      withPrint(false, () => k.card(x, 'mute', y.id));
      k.room.phase = 'jokerResult'; k.act(x, 'next');
      if (shown) { for (const p of k.ps) k.act(p, 'vote', { pid: p === z ? x.id : z.id }); clock.advance(14100 * 9); }
      k.act(x, 'restart'); k.act(x, 'start');
      const past = k.view(y).prep.past;
      assert.match(past, shown ? /Geçen maç Ali seni susturdu/ : /Geçen maç biri seni susturdu\. Kim olduğu hiç açıklanmadı/);
      assert.equal(shown ? 0 : 1, k.room.old.length);
      assert(shown || !JSON.stringify(k.view(y)).includes('"old"'));
      for (const p of k.ps) k.act(p, 'ready');
      k.open(); k.room.cards[y.id] = ['revenge']; own(k, x, 'CB');
      const w = card(k, y, 'revenge');
      if (shown) { assert.match(w.block, /saldırı yok/); continue; }
      assert.equal(w.options[0].label, 'Geçen maç Kaleci ihalesinde susturuldun');
      k.card(y, 'revenge', `${w.options[0].id}:${x.id}`);
      assert.equal(x.roster.at(-1).boost, -6);
    }
    void d;
  },
  'Köstebek + İftira: kanmaz; sadece kullanan öğrenir; tek dokunuşla resmen açıklar'() {
    const g = game({ 0: ['ifra', 'mute'], 2: ['mole'] });
    const [a, b, c, d] = g.ps;
    g.card(a, 'ifra', d.id); g.card(a, 'mute', b.id);
    assert.match(card(g, c, 'mole').block, /yok/, 'süren ihaledeki sayılmaz');
    g.next();
    assert.deepEqual(card(g, c, 'mole').options.map((o) => o.label), ['Kaleci ihalesinde Ece susturuldu']);
    const was = [a, b, d, null].map((x) => JSON.stringify(g.view(x).masa));
    g.card(c, 'mole', card(g, c, 'mole').options[0].id);
    assert.deepEqual(g.view(c).masa.moles.map((m) => [m.by, m.told]), [[a.id, false]]);
    assert.deepEqual([a, b, d, null].map((x) => JSON.stringify(g.view(x).masa)), was);
    for (const x of [a, b, d, null]) assert.deepEqual(g.view(x).auction.cards, [{ pid: c.id, key: 'mole', target: null }]);
    rejects(() => g.act(b, 'expose', { id: g.view(c).masa.moles[0].id }), /bilgin yok/);
    assert(kinds(g).includes('bilipsustu'));
    g.act(c, 'expose', { id: g.view(c).masa.moles[0].id });
    assert.equal(news(g).text, "Resmen açıklandı. Kaleci ihalesinde Ece'yi susturan: Ali.");
    rejects(() => g.act(c, 'expose', { id: g.view(c).masa.moles[0].id }), /zaten/);
    assert(kinds(g).includes('ifsaetti') && !kinds(g).includes('bilipsustu'));
  },
  'Köstebek: kendi işini ve bilinmeyen zehri göstermez; sahte susturmayı ele vermez'() {
    const g = game({ 0: ['mute', 'mole', 'poison'], 2: ['fpass', 'mole'] });
    const [a, b, c, d] = g.ps;
    withPrint(false, () => g.card(a, 'mute', b.id));
    g.next();
    assert.match(card(g, a, 'mole').block, /yok/);
    g.card(a, 'poison');
    assert.equal(card(g, c, 'mole').options[0].label, 'Kaleci ihalesinde Ece susturuldu');
    // Sahte susturulmuş görünen Can: Mert'in Köstebek seçeneği değişmez.
    g.room.cards[d.id] = ['mole'];
    const before = JSON.stringify(card(g, d, 'mole'));
    g.card(c, 'fpass', 'sus');
    assert.equal(JSON.stringify(card(g, d, 'mole')), before);
    sell(g, b);
    g.next();
    assert.match(card(g, d, 'mole').options[0].label, /Kaleci ihalesinde Ece zehirli kart aldı/);
  },
  'Ortalığı karıştır: kart sayısı korunur, kimse kendi kartını geri almaz, kurulu savunma durur, yeni kartlar gizli'() {
    for (let k = 0; k < 120; k++) {
      const n = 2 + (k % 3);
      const hands = [['mix', 'mute', 'half'], ['blind', 'half'], k % 2 ? ['coin'] : [], ['swap', 'fbid']];
      const g = game(hands, n);
      const [a, b] = g.ps;
      g.room.guards = { [b.id]: 'shield' };
      const before = g.ps.map((p) => g.room.cards[p.id].slice());
      before[0].splice(0, 1);
      withPrint(false, () => g.card(a, 'mix'));
      const now = g.ps.map((p) => g.room.cards[p.id]);
      assert.deepEqual(now.map((h) => h.length), before.map((h) => h.length));
      assert.deepEqual(now.flat().sort(), before.flat().sort());
      assert.equal(g.room.guards[b.id], 'shield');
      g.ps.forEach((p, i) => {
        const m = news(g, p).mine;
        if (!before[i].length) return assert.equal(m, null);
        const want = before[i].slice(); want.splice(want.indexOf(m.gave), 1); want.push(m.got);
        assert.deepEqual(now[i], want);
        assert.notEqual(g.room.origin[p.id][m.got], p.id);
      });
      assert.equal(news(g, null).mine, null);
      assert(!JSON.stringify(g.view(null)).includes('"gave"'));
      if (n > 2) assert.equal(g.view(b).auction.cards[0].pid, null);
    }
    const g = game({ 0: ['mix', 'half'] });
    assert.match(card(g, g.ps[0], 'mix').block, /En az iki/);
  },
  'Ortalığı karıştır + Kart çal: süren seçim bozulmaz, kart ne kaybolur ne çoğalır; gelen kartla saldırı kayda geçer'() {
    for (let k = 0; k < 80; k++) {
      const g = game({ 0: ['grabcard'], 1: ['half', 'coin'], 2: ['mix', 'swap'], 3: ['doping'] });
      const [a, b, c] = g.ps;
      g.card(a, 'grabcard', b.id);
      assert(g.view(a).auction.mine.steal);
      g.card(c, 'mix');
      const s = g.view(a).auction.mine.steal;
      if (s) { assert(s.options.every((x) => g.room.cards[b.id].includes(x))); g.act(a, 'steal', { key: s.options[0] }); }
      assert.deepEqual(Object.values(g.room.cards).flat().sort(), ['coin', 'doping', 'half', 'swap']);
    }
    const g = game({ 0: ['mix', 'half'], 1: ['mute'] }, 3);
    const [a, b, c] = g.ps;
    withPrint(false, () => { g.card(a, 'mix'); g.next(); g.card(a, 'mute', c.id); });
    const e = F.events(g.room, cat, G.CARDS).find((x) => x.kind === 'emanet');
    assert.deepEqual([e.by, e.to, e.of], [a.id, c.id, b.id]);
  },
  'Bomba + bekleyen istek: istek ekranı kapladığı sürece bomba tepki süresinden yemez'() {
    const setup = () => { const g = game({ 0: ['bomb'], 2: ['pact'] }, 4); for (const p of g.ps) own(g, p, 'CB'); return g; };
    let g = setup();
    let [a, b, c] = g.ps;
    g.card(a, 'bomb', b.id);
    g.card(c, 'pact', b.id);
    assert(ask(g, b) && g.view(b).bomb.mine.targets.length, 'bomba yine de atılabilir');
    g.room.bomb.left = 1;
    clock.advance(6000); // istek açıkken geçen süre sayılmaz
    sell(g, a);
    assert.equal(g.view(null).boom.to, a.id, 'göndereninde patlar');
    // Cevap verip bekleyince normal kural.
    g = setup(); [a, b, c] = g.ps;
    g.card(a, 'bomb', b.id); g.card(c, 'pact', b.id);
    reply(g, b, 'hayir');
    clock.advance(5100);
    g.room.bomb.left = 1; sell(g, a);
    assert.equal(g.view(null).boom.to, b.id);
  },
  'Bomba hızlı modda: 6 saniyelik ihalede tepki süresi 3 saniye, bomba kullanılabilir'() {
    const g = game({ 0: ['bomb'] }, 4, { fast: true });
    const [a, b] = g.ps;
    own(g, b, cat.slots.find((s) => cat.fast.includes(s.key)).key);
    g.card(a, 'bomb', b.id);
    assert.equal(g.view(b).bomb.mine.react, 3000);
    g.room.bomb.left = 1;
    clock.advance(3100);
    if (g.room.auction.state === 'bidding') sell(g, a);
    assert.equal(g.view(null).boom.to, b.id);
    assert.equal(game({ 0: ['bomb'] }).room.settings.bidTime, 10);
  },
  'Tek şerit: isteği süren kişiye yenisi gönderilmez, kendisi de göndermez; Kart çal seçimi sürüyorsa süre sonra başlar'() {
    const g = game({ 0: ['pact', 'spy'], 1: ['trojan', 'grabcard'], 2: ['trojan', 'grabcard'], 3: ['half', 'coin'] });
    const [a, b, c, d] = g.ps;
    g.card(a, 'pact', b.id);
    for (const x of [a, b]) assert.equal(card(g, c, 'trojan').barred.find((y) => y.id === x.id).why, 'Bir isteği sürüyor');
    rejects(() => g.card(c, 'trojan', `hediye:${b.id}`), /isteği sürüyor/);
    assert.match(card(g, b, 'trojan').block, /masadaki isteğin/);
    assert.match(card(g, b, 'grabcard').block, /isteği cevapla/);
    rejects(() => g.act(b, 'spy'), /isteği cevapla/);
    reply(g, b, 'hayir');
    g.card(b, 'grabcard', d.id); // 6 saniyelik seçim açık
    g.card(c, 'trojan', `hediye:${b.id}`);
    assert.equal(ask(g, b).until - Date.now(), 16000);
    // İki ayrı çift aynı anda isteşebilir.
    g.room.cards[a.id] = ['pact']; g.room.asked = {};
    g.next(); g.card(a, 'pact', d.id);
    assert.equal(g.view(null).masa.open.length, 2);
  },
  'süre: ihale ve kart ihalesi değişse de 10 saniye sürer; ihaleyi durdurmaz'() {
    const g = game({ 0: ['trojan'] });
    const [a, b, c] = g.ps;
    const end = g.room.auction.deadline;
    g.card(a, 'trojan', `tuzak:${b.id}`);
    assert.equal(g.room.auction.deadline, end);
    sell(g, c);
    clock.advance(4000);
    G.startLot(g.room, 'half');
    assert(ask(g, b));
    assert.equal(ask(g, b).until - Date.now(), 6000);
    clock.advance(6100); // cevap yok: açılmadı sayılır, tuzak boşa gider
    assert.deepEqual([a.budget, b.budget, kinds(g).includes('tuzakyemedi')], [95, 105, false]);
  },
  'yeniden bağlanma ve sunucu yeniden başlaması: istek kaldığı yerden sürer'() {
    const g = game({ 0: ['pact'] });
    const [a, b] = g.ps;
    g.card(a, 'pact', b.id); reply(g, b, 'evet'); reply(g, a, 'cal');
    clock.advance(600);
    const saved = JSON.parse(JSON.stringify(g.room));
    fs.writeFileSync(process.env.TAKAS_SAVE, JSON.stringify([saved]));
    G.rooms.clear();
    G.loadSaved();
    const room = G.rooms.get(saved.code);
    const [x, y] = room.players;
    assert.equal(G.view(room, y.id, new Set()).masa.ask.step, 'sec');
    G.act(room, y, 'reply', { id: room.reqs[0].id, v: 'bol' });
    assert.deepEqual([x.budget, y.budget], [114, 100]);
    // Cevapsız kalırsa sayaç da çalışır.
    G.rooms.clear(); G.loadSaved();
    const r2 = G.rooms.get(saved.code);
    clock.advance(11000);
    assert.deepEqual([r2.reqs.length, r2.players[0].budget], [0, 114]);
  },
  'dağıtım: maçın yarısında herkese bir kez ek Masa kartı; hızlıda ve terste yok'() {
    for (const [settings, on] of [[{}, true], [{ fast: true }, false], [{ mode: 'reverse' }, false]]) {
      const g = game({ 0: ['pact'], 1: ['bet'] }, 3, settings);
      g.room.hadMasa = Object.fromEntries(g.ps.map((p, i) => [p.id, [['pact'], ['bet'], ['mole']][i]]));
      const size = g.view(null).category.slots.reduce((n, s) => n + s.count, 0);
      g.next();
      assert(!g.room.bonus);
      for (const p of g.ps) for (const s of cat.slots.slice().reverse()) for (let i = 0; i < s.count; i++) if (p.roster.length < Math.ceil(size / 2) && s.key !== g.room.auction.slot) own(g, p, s.key);
      g.next();
      assert.equal(!!g.room.bonus, on);
      if (!on) continue;
      const got = g.ps.map((p) => news(g, p).mine.got);
      assert(got.every((k) => G.CARDS[k].cls === 'masa') && new Set(got).size === 3);
      assert(got[0] !== 'pact' && got[1] !== 'bet' && got[2] !== 'mole');
      assert.equal(news(g, null).mine, null);
      const n = g.ps.map((p) => g.room.cards[p.id].length);
      g.next();
      assert.deepEqual(g.ps.map((p) => g.room.cards[p.id].length), n);
    }
  },
  'iki kişi: Köstebek ve İntikam dağıtılmaz; üçten ikiye düşünce kapanır'() {
    for (let k = 0; k < 30; k++) {
      const { room, p } = G.createRoom('A', 'futbol');
      G.joinRoom(room.code, 'B');
      G.act(room, p, 'start');
      assert(!Object.values(room.cards).flat().some((x) => ['mole', 'revenge'].includes(x)));
    }
    const g = game({ 0: ['mole', 'revenge'] }, 3);
    g.act(g.ps[2], 'leave');
    for (const k of ['mole', 'revenge']) assert.match(card(g, g.ps[0], k).block, /İki kişi kaldınız/);
  },
  'para: rastgele kart, teklif, cevap, kopma ve ayrılmada bakiye eksiye düşmez, masadaki para kaybolmaz'() {
    const T = ['pact', 'trojan', 'tribute', 'bet', 'revenge', 'mole', 'mix'];
    const extra = ['mute', 'poison', 'bomb', 'grabcard', 'coin', 'half', 'raise', 'swap', 'towheel', 'fbid', 'escape', 'puff', 'fcash', 'force', 'mirror', 'ifra', 'fpass'];
    let done = 0;
    for (let k = 0; k < 60; k++) {
      const n = 3 + (k % 2);
      const g = game({}, n, { mode: k % 5 === 4 ? 'reverse' : 'auction', fast: k % 4 === 3 });
      const off = new Set();
      G.setOnline((room) => (room === g.room ? new Set(g.ps.filter((p) => !off.has(p)).map((p) => p.id)) : null));
      const R = (m) => Math.floor(Math.random() * m);
      for (let i = 0; i < 260 && ['auction', 'reveal', 'crisis'].includes(g.room.phase); i++) {
        const p = g.ps[R(n)];
        if (p.left) continue;
        for (const x of g.ps) if (!x.left && !g.room.cards[x.id]?.length) g.room.cards[x.id] = [T[R(7)], T[R(7)], extra[R(extra.length)]].filter((c, j, l) => l.indexOf(c) === j);
        const v = g.view(p);
        const move = () => {
          if (v.masa.ask && Math.random() < 0.5) return ['reply', { id: v.masa.ask.id, v: v.masa.ask.options[R(v.masa.ask.options.length)].v }];
          if (v.masa.moles.length && Math.random() < 0.1) return ['expose', { id: v.masa.moles[0].id }];
          const c = v.myCards.filter((x) => !x.block)[0];
          if (c && Math.random() < 0.5) {
            const o = c.options?.length ? c.options[R(c.options.length)].id : null;
            const t = c.targets?.length ? c.targets[R(c.targets.length)] : null;
            return ['card', { key: c.key, target: o != null && t ? `${o}:${t}` : o ?? t ?? undefined }];
          }
          if (g.room.phase === 'reveal') return ['next', {}];
          if (v.auction?.mode === 'reverse') return ['grab', {}];
          return Math.random() < 0.6 ? ['bid', { amount: (v.auction?.high || 0) + 1 + R(12) }] : ['pass', {}];
        };
        const [t, d] = move();
        try { g.act(p, t, d); if (t === 'reply') done++; } catch (e) { if (!(e instanceof G.GameError)) throw e; }
        if (Math.random() < 0.05) { if (off.has(p)) off.delete(p); else off.add(p); G.presence(g.room); }
        if (i === 200 && k % 6 === 0) g.act(p, 'leave');
        clock.advance(R(1500));
        for (const x of g.room.players) assert(x.budget >= 0 && Number.isInteger(x.budget), `bakiye ${x.budget}`);
        const busy = g.room.reqs.flatMap((r) => [r.by, r.to]);
        assert.equal(new Set(busy).size, busy.length, 'bir kişi iki istekte');
        const a = g.room.auction;
        if (a?.state === 'bidding' && a.bidder && a.mode !== 'reverse') assert(G.view(g.room, a.bidder, new Set()).players.find((x) => x.id === a.bidder).budget >= a.high, 'önde olanın parası teklifine yetmeli');
      }
      if (['protect'].includes(g.room.phase)) assert.deepEqual([g.room.reqs, g.room.bets], [[], []]);
      g.ps.filter((p) => !p.left).forEach((p, i, l) => i < l.length - 1 && g.act(p, 'leave'));
    }
    G.setOnline(() => null);
    assert(done > 100, `cevap ${done}`);
  },
};

let bad = 0;
for (const [name, fn] of Object.entries(tests)) {
  if (process.argv[2] && !name.includes(process.argv[2])) continue;
  try { fn(); console.log('✓', name); } catch (e) { bad++; console.log('✗', name, '\n ', e.stack.split('\n').slice(0, 14).join('\n  ')); }
  G.setOnline(() => null);
}
try { fs.unlinkSync(process.env.TAKAS_SAVE); } catch { /* yok */ }
console.log(bad ? `${bad} masa testi başarısız` : 'TAMAM: masa kartları testleri geçti.');
process.exit(bad ? 1 : 0);
