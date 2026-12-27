// Botlar: tek başına oynamak ya da eksik kişiyi tamamlamak için. Bir insanın göremeyeceği hiçbir şeyi kullanmazlar:
// açıklanmamış kayıtta gerçek puanı (form dahil) değil, bilinen puanı kendi yanılgılarıyla tahmin ederler.
const { getCategory } = require('./db');

// bid: fiyata bakışı, err: tahmin yanılgısı (± puan), spy/loan: kullanma isteği (0-1), step: artırma cesareti, doubt: YALAN deme isteği (çarpan).
const STYLES = [
  { name: 'Hesapçı Hale', emoji: '🧙', bid: 1, err: 4, spy: 0.35, loan: 0.5, step: 0.12, doubt: 1 },
  { name: 'Deli Dursun', emoji: '🤡', bid: 1.45, err: 8, spy: 0.1, loan: 1, step: 0.3, doubt: 1.8 },
  { name: 'Cimri Cemal', emoji: '🐸', bid: 0.72, err: 5, spy: 0.05, loan: 0, step: 0.05, doubt: 0.6 },
];

// Aynı soruya aynı cevap: bot her yoklamada fikrini değiştirmesin. 0..1 arası.
function hash(...seed) {
  let h = 2166136261;
  for (const ch of seed.join('|')) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  h ^= h >>> 15;
  return ((Math.imul(h, 2246822519) >>> 0) % 10000) / 10000;
}
const styleOf = (p) => STYLES[p.bot.style] || STYLES[0];

function estimate(room, p, itemId) {
  const base = getCategory(room.categoryId).byId[itemId].rating;
  return base + (hash(p.id, itemId, room.gameNo) * 2 - 1) * styleOf(p).err;
}

// Botun karttaki kayda biçtiği puan: casusla baktıysa gerçeği, gizli kutuda ortalama, yoksa tahmini.
// Blöflere insan gibi kanar: kılık değiştirmiş kaydı gördüğü kişi sanır. Kendi yaptığı zehiri ve dopingi bilir.
const guessOf = (room, p, h) => {
  const a = room.auction;
  const see = h.item(p);
  const base = a.spies.includes(p.id) ? h.cat.byId[a.item].rating : see.box ? 80 : estimate(room, p, see.id);
  return base - (a.poison?.includes(p.id) ? 10 : 0) + (a.doping?.includes(p.id) ? 5 : 0);
};
// Yazı tura açıksa parasının yarısına kadar.
const capOf = (a, p) => (a.coin?.includes(p.id) ? Math.floor(p.budget / 2) : p.budget);
// Gözden çıkardığı fiyat. İndirim açıksa daha yükseğe çıkar; dürbünde daha iyisini gördüyse parasını saklar.
function limit(room, p, est, left) {
  const a = room.auction;
  const mood = 0.8 + hash(p.id, a.n, 'mood') * 0.4;
  let want = (p.budget / left) * (0.3 + Math.max(0, (est - 72) / 18) ** 2 * 2.4) * mood * styleOf(p).bid;
  if (a.half?.includes(p.id)) want *= 1.7;
  const next = a.scope?.[p.id];
  if (next) want *= next.lo + 2 > est + 4 ? 0.75 : 1.15;
  return Math.min(capOf(a, p), Math.round(want));
}

// İhale kartı (joker ya da blöf): [anahtar, hedef] ya da null.
function playCard(room, p, h, bluff) {
  const a = room.auction;
  const hand = h.cards(p, bluff);
  if (!hand.length) return null;
  const est = guessOf(room, p, h);
  const max = limit(room, p, est, Math.max(1, h.size - p.roster.length));
  const roll = (k) => hash(p.id, a.n, k);
  const falling = a.mode === 'reverse';
  const high = h.high(p);
  const price = falling ? h.price : high;
  const lead = h.lead(p);
  const dear = room.settings.budget * 0.08;
  // Hedef: parası en çok görünen rakip.
  const richest = (k) => { const ids = h.targets(p, k); return room.players.filter((x) => ids.includes(x.id)).sort((x, y) => h.budget(y, p) - h.budget(x, p))[0].id; };
  const anyOf = (k) => { const o = h.options(p, k); return o[Math.floor(roll(`${k} kaç`) * o.length)]; };
  const anyTarget = (k) => { const o = h.targets(p, k); return o[Math.floor(roll(`${k} kim`) * o.length)]; };
  const PLAY = {
    half: () => est >= 85 && max >= 6 && roll('half') < 0.7 && (falling ? price <= max * 1.7 : ['sealed', 'duel'].includes(a.mode) || (price >= max * 0.4 && price <= max * 1.5)),
    coin: () => lead && high >= 3 && high * 2 <= p.budget && roll('coin') < 0.35,
    scope: () => !high && est >= 78 && est < 87 && roll('scope') < 0.25,
    mute: () => est >= 86 && price <= max * (falling ? 1.5 : 1) && roll('mute') < 0.6 && richest('mute'),
    blind: () => est >= 85 && high < max && roll('blind') < 0.4 && richest('blind'),
    redcard: () => roll('redcard') < 0.1 && richest('redcard'),
    shield: () => roll('shield') < 0.25,
    mirror: () => roll('mirror') < 0.25,
    antidote: () => { const own = h.options(p, 'antidote')[1]; return own ? own : a.touches && !a.poison?.includes(p.id) && est >= 84 && roll('antidote') < 0.6 && 'sale'; },
    raise: () => high > max && high >= dear && roll('raise') < 0.6 && a.bidder,
    force: () => high >= Math.max(3, max * 0.5) && est < 83 && roll('force') < 0.4 && richest('force'),
    hammer: () => lead && high < max * 0.7 && est >= 82 && roll('hammer') < 0.6,
    swap: () => !lead && high > max && high >= dear && roll('swap') < 0.4,
    towheel: () => !lead && est >= 85 && (falling ? roll('towheel') < 0.1 : high > max && roll('towheel') < 0.4),
    grabcard: () => roll('grabcard') < 0.12 && richest('grabcard'),
    bomb: () => roll('bomb') < 0.12 && richest('bomb'),
    poison: () => !lead && est >= 84 && price > max * (falling ? 1.3 : 1) && price >= dear && roll('poison') < 0.35,
    doping: () => est >= 83 && (lead || falling) && price <= max && roll('doping') < 0.5,
    fspy: () => est >= 80 && roll('fspy') < 0.2 && anyOf('fspy'),
    fbid: () => est >= 80 && high >= dear * 0.5 && high < max * 1.5 && roll('fbid') < 0.35 && anyOf('fbid'),
    escape: () => lead && high >= dear && high > max * 0.8 && roll('escape') < 0.5,
    fpass: () => high > 0 && high < max && est >= 83 && roll('fpass') < 0.3 && anyOf('fpass'),
    fcash: () => roll('fcash') < 0.12 && h.options(p, 'fcash').at(roll('az') < 0.5 ? 0 : -1),
    puff: () => high > 0 && high + 3 < max && roll('puff') < 0.45 && anyOf('puff'),
    fneedle: () => (lead || est < 80) && roll('fneedle') < 0.3,
    fhalf: () => est >= 80 && !lead && high < max && roll('fhalf') < 0.35,
    disguise: () => roll('disguise') < 0.15 && anyOf('disguise'),
    pact: () => roll('pact') < 0.2 && anyTarget('pact'),
    trojan: () => roll('trojan') < 0.2 && `${anyOf('trojan')}:${anyTarget('trojan')}`,
    tribute: () => roll('tribute') < 0.2 && richest('tribute'),
    bet: () => roll('bet') < 0.2 && `${est >= 85 ? 'ust' : 'alt'}:${anyTarget('bet')}`,
    revenge: () => roll('revenge') < 0.4 && `${anyOf('revenge')}:${anyTarget('revenge')}`,
    mole: () => roll('mole') < 0.4 && anyOf('mole'),
    mix: () => roll('mix') < 0.15,
    bribe: () => est >= 84 && high < max && roll('bribe') < 0.5 && anyTarget('bribe'),
    hitman: () => { const v = est >= 82 && roll('hitman') < 0.4 && anyOf('hitman'); const l = v ? h.targets(p, 'hitman').filter((x) => x !== v) : []; return l.length > 0 && `${v}:${l[Math.floor(roll('tetik') * l.length)]}`; },
    blackmail: () => roll('blackmail') < 0.2 && anyTarget('blackmail'),
    versus: () => roll('versus') < 0.2 && anyTarget('versus'),
    ifra: () => roll('ifra') < 0.2 && anyTarget('ifra'),
  };
  for (const k of hand) {
    const hit = PLAY[k]?.();
    if (hit) return [k, hit === true ? undefined : hit];
  }
  return null;
}

// Botun az sevdiği kartlar: hazırlıkta ilk bunlardan birini değiştirmek ister.
const DISLIKE = ['scope', 'hammer', 'redcard', 'blind', 'fcash', 'fpass'];

// YALAN: bot da sadece ekranda görünenle karar verir (fiyat, artış, öndekinin görünen parası, kendi tahmini).
// h.accuse gizli hiçbir şey vermez; gerçek teklifle sahtesi bota aynı görünür. Bir teklif için tek karar verir.
function suspects(room, p, h) {
  const q = h.accuse(p);
  if (!q) return null;
  const max = limit(room, p, guessOf(room, p, h), Math.max(1, h.size - p.roster.length));
  const jump = q.prev ? q.high - q.prev : 0; // blöfler fiyatı $3-8 artırır
  let odds = jump >= 3 && jump <= 8 ? 0.06 : 0.006;
  if (q.high > max * 1.4) odds *= 1.5; // "bu kart bu parayı etmez"
  if (q.high >= q.cash * 0.9) odds *= 1.3; // parasının dibine kadar girmiş
  return hash(p.id, room.gameNo, room.auction.n, q.bid, 'yalan') < odds * styleOf(p).doubt ? ['accuse', { bid: q.bid }] : null;
}

// Masa isteğine cevap: çoğunlukla olumlu, bazen değil. Paketin içini ya da ortağının seçimini bilmez.
function answer(room, p, h) {
  const q = h.ask(p);
  if (!q) return null;
  const x = hash(p.id, room.gameNo, 'cevap', q.id, q.step);
  if (q.key === 'bribe') { // almayacağı kartta para kazanır, istediği kartta nadiren satılır
    const a = room.auction;
    const out = h.high(p) >= limit(room, p, guessOf(room, p, h), Math.max(1, h.size - p.roster.length));
    return ['reply', { id: q.id, v: a && q.options.includes('evet') && x < (out ? 0.85 : 0.3) ? 'evet' : 'hayir' }];
  }
  if (q.key === 'blackmail') return ['reply', { id: q.id, v: q.options.includes('ode') && x < 0.5 ? 'ode' : 'ac' }];
  const want = q.step === 'sec' ? (x < 0.55 ? 'bol' : 'cal') : q.key === 'tribute' ? (x < 0.6 ? 'ode' : 'posta') : x < 0.6 ? 'evet' : 'hayir';
  return ['reply', { id: q.id, v: q.options.includes(want) ? want : q.options.at(-1) }];
}

// Botun şu an yapacağı hamle: [aksiyon, veri] ya da null.
function decide(room, p, h) {
  const st = styleOf(p);
  const { cat, rules } = h;
  const real = (id) => cat.byId[id].rating;
  const val = (r) => real(r.itemId) + (r.boost || 0);
  const ph = room.phase;
  const said = answer(room, p, h);
  if (said) return said;
  if (ph === 'reveal' || ph === 'auction') { const m = h.moles(p).find((x) => hash(p.id, room.gameNo, 'ifşa', x) < 0.4); if (m) return ['expose', { id: m }]; }

  if (ph === 'prep') {
    if (h.prepReady(p)) return null;
    const bad = DISLIKE.find((k) => h.hand(p).includes(k) && h.swappable(p, k));
    return bad && hash(p.id, room.gameNo, 'hazırlık') < 0.7 ? ['swapCard', { key: bad }] : ['ready'];
  }

  if (ph === 'auction') {
    const a = room.auction;
    // Kart ihalesi: paranın küçük bir kısmını gözden çıkarır, eli doluysa ilgilenmez.
    if (a?.lot) {
      if (a.state !== 'bidding' || a.status[p.id] !== 'in' || a.bidder === p.id) return null;
      const worth = Math.round(p.budget * 0.14 * hash(p.id, a.n, 'kart') * st.bid);
      if (a.mode === 'reverse') return h.price <= worth ? ['grab', {}] : null;
      return worth > a.high ? ['bid', { amount: a.high + 1 }] : ['pass'];
    }
    if (a?.state === 'bidding') {
      const toss = h.bomb(p);
      if (toss.length && hash(p.id, a.n, 'bomba') < 0.6) return ['passBomb', { to: toss[Math.floor(hash(p.id, a.n, 'kime') * toss.length)] }];
      const c = playCard(room, p, h, false) || playCard(room, p, h, true);
      if (c) {
        const list = h.frames(p, c[0]).filter((id) => id !== c[1]);
        const frame = list.length && hash(p.id, a.n, 'iftira') < 0.5 ? list[Math.floor(hash(p.id, a.n, 'iftira kime') * list.length)] : undefined;
        return ['card', { key: c[0], target: c[1], ...(frame && { frame }) }];
      }
      const lie = suspects(room, p, h);
      if (lie) return lie;
    }
    if (!a || a.state !== 'bidding' || a.status[p.id] !== 'in' || (h.lead(p) && a.mode !== 'duel')) return null;
    if (a.sealed[p.id] != null) return null;
    const left = Math.max(1, h.size - p.roster.length);
    if (h.on('loan') && !p.loan && p.budget <= rules.loan.limit && left >= 2 && hash(p.id, 'loan', room.gameNo) < st.loan) return ['loan'];
    const spied = a.spies.includes(p.id);
    const see = h.item(p);
    const hidden = !!see.box;
    const est = guessOf(room, p, h);
    const high = h.high(p);
    // Sahte pas geçtiyse son saniyelere kadar bekler.
    if (a.fakePass?.[p.id] && a.deadline - Date.now() > 4000) return null;
    // Casus: iyi görünen ama emin olmadığı kartta, parası varken.
    if (h.on('spy') && !spied && p.spyLeft > 0 && p.budget > 35 && (hidden || est >= 86) && hash(p.id, a.n, 'spy') < st.spy) return ['spy'];
    const max = limit(room, p, est, left);
    const passes = room.stage.passes[p.id] || 0;
    if (a.mode === 'duel') {
      const top = Math.min(capOf(a, p), Math.round(max * (0.85 + hash(p.id, a.n, 'düello') * 0.35)));
      if (a.bidder === p.id) return ['seal', { amount: Math.max(a.high, top) }];
      return ['seal', { amount: top > a.high ? top : 0 }];
    }
    if (a.mode === 'sealed') return ['seal', { amount: est < 75 && passes > 0 ? 0 : Math.min(capOf(a, p), Math.max(est >= 75 ? 1 : 0, Math.round(max * (0.6 + hash(p.id, a.n, 'seal') * 0.35)))) }];
    // Ters artırma: fiyat gözden çıkardığına inince basar.
    if (a.mode === 'reverse') return est < 78 && passes > 0 ? ['pass'] : est < 75 ? null : h.price <= Math.max(max, passes || !capOf(a, p) ? 0 : 1) ? ['grab', {}] : null;
    // Gözü bağlıysa fiyatı bilmeden bir kez yüksek dener; tutmazsa bekler.
    if (h.dark(p)) return est < 78 ? ['pass'] : max >= 1 ? ['bid', { amount: Math.max(1, Math.round(max * (0.5 + hash(p.id, a.n, 'körebe') * 0.4))) }] : null;
    // Zayıf kartta pas hakkını harcar; sonradan daha iyisi çıkabilir.
    if (high === 0 && est < 78 && passes > 0) return ['pass'];
    const min = high + 1;
    if (min <= max) {
      const step = Math.random() < 0.4 ? 1 : Math.max(1, Math.round(high * st.step * (0.5 + Math.random())) + Math.floor(Math.random() * 3));
      return ['bid', { amount: Math.max(min, Math.min(max, high + step)) }];
    }
    if (high === 0 && capOf(a, p) >= min && passes === 0 && est >= 75) return ['bid', { amount: min }];
    return ['pass'];
  }

  if (ph === 'draft') {
    const d = room.draft;
    if (!d || d.done || d.order[d.turn] !== p.id || !d.pool.length) return null;
    return ['pick', { itemId: d.pool.slice().sort((x, y) => estimate(room, p, y) - estimate(room, p, x))[0] }];
  }

  const rivals = room.players.filter((x) => x.id !== p.id && !x.left);
  if (ph === 'protect' && !room.protect[p.id]) {
    // Rakibin en çok kazanacağı kayıtlar korunur; kaptan ek değerlidir.
    const captain = p.roster.slice().sort((x, y) => val(y) - val(x))[0].itemId;
    const risk = (r) => Math.max(0, ...rivals.map((o) => val(r) - Math.min(...o.roster.filter((x) => x.slot === r.slot).map(val), 99))) + (r.itemId === captain ? 6 : 0);
    const ids = p.roster.slice().sort((x, y) => risk(y) - risk(x)).slice(0, h.protectCount).map((r) => r.itemId);
    return ['protect', { ids, captain }];
  }

  if (ph === 'trade' && !room.trades[p.id]) {
    const keep = new Set([...room.protect[p.id], room.captain[p.id]]);
    const list = [];
    for (const o of rivals) {
      const opts = [];
      for (const t of o.roster) {
        const mine = p.roster.filter((m) => m.slot === t.slot && !keep.has(m.itemId)).sort((x, y) => val(x) - val(y))[0];
        if (mine && val(t) - val(mine) > 2) opts.push({ gain: val(t) - val(mine) + (room.captain[o.id] === t.itemId ? 3 : 0), take: t.itemId, give: mine.itemId });
      }
      opts.sort((x, y) => y.gain - x.gain);
      // En iyisi korunmuş olabilir: bazen ikinciyi dener.
      const c = opts[opts.length > 1 && hash(p.id, o.id, room.gameNo, 'blöf') < 0.45 ? 1 : 0];
      if (c) { keep.add(c.give); list.push({ target: o.id, take: c.take, give: c.give }); }
    }
    return ['trade', { list }];
  }

  if (ph === 'joker' && !room.jokers[p.id]) {
    const mine = p.roster.slice().sort((x, y) => val(x) - val(y));
    const used = new Set();
    const picks = {};
    for (const k of room.jokerHands?.[p.id] || []) {
      if (k === 'boost') { const r = mine.find((x) => x.itemId === room.captain[p.id]) || mine.at(-1); if (!used.has(r.itemId)) { picks.boost = r.itemId; used.add(r.itemId); } }
      else if (k === 'reroll') { const r = mine.find((x) => !used.has(x.itemId)); if (r && val(r) < 80) { picks.reroll = r.itemId; used.add(r.itemId); } }
      else if (k === 'sabotage') {
        const o = rivals.map((x) => ({ x, s: x.roster.reduce((t, r) => t + val(r), 0) })).sort((x, y) => y.s - x.s)[0]?.x;
        const r = o && (o.roster.find((t) => t.itemId === room.captain[o.id]) || o.roster[0]);
        if (r) picks.sabotage = { target: o.id, item: r.itemId };
      } else if (k === 'steal') {
        let best = null;
        for (const o of rivals) for (const t of o.roster) {
          const g = mine.find((m) => m.slot === t.slot && !used.has(m.itemId) && m.itemId !== room.captain[p.id]);
          const gain = g ? val(t) - val(g) : 0;
          if (gain > (best?.gain || 0)) best = { gain, target: o.id, take: t.itemId, give: g.itemId };
        }
        if (best) { picks.steal = { target: best.target, take: best.take, give: best.give }; used.add(best.give); }
      } else picks[k] = true;
    }
    return ['joker', { picks }];
  }
  return null;
}

// Satıştan sonra ara sıra laf atar: tepki listesindeki sıra numarası ya da null.
function comment(room, p) {
  const a = room.auction;
  if (!a || a.lot || a.state !== 'sold' || Math.random() > 0.3) return null;
  const dear = a.high >= room.settings.budget * 0.22;
  const cheap = a.high <= Math.max(2, room.settings.budget * 0.03) && !a.boxed && estimate(room, p, a.item) >= 86;
  if (a.bidder === p.id) return cheap ? 7 : null;
  if (dear) return [2, 8, 0, 9][Math.floor(Math.random() * 4)];
  return cheap ? [11, 4][Math.floor(Math.random() * 2)] : null;
}

module.exports = { STYLES, decide, estimate, comment };
