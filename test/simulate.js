// Uçtan uca simülasyon: sunucuyu başlatır, 3 bot bağlanıp oyunu baştan sona oynar.
// Çalıştırma: npm test
const { spawn } = require('child_process');
const path = require('path');
const { io } = require('socket.io-client');

const PORT = Number(process.env.TEST_PORT) || 3999; // farklı portla birkaç test aynı anda koşabilir
const URL = `http://localhost:${PORT}`;
const N = Number(process.env.BOTS) || 3;
// LEAVE=1: son bot oyun ortasında (stoper turundan itibaren ilk fırsatta, mümkünse en yüksek teklifi vermişken) ayrılır.
const LEAVE = !!process.env.LEAVE;
const CAT = process.env.CAT || 'futbol';
const MODE = process.env.MODE || 'auction'; // auction, reverse ya da draft
const FAST = !!process.env.FAST; // FAST=1: hızlı mod
const STYLE = process.env.STYLE || 'kaos'; // kaos ya da klasik
const FINISHERS = LEAVE ? N - 1 : N;
const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'index.js')], {
  env: { ...process.env, PORT, TAKAS_SPEED: '40', TAKAS_SEALED: MODE === 'auction' && !FAST ? '1' : '', // kapalı zarf şansa bırakılırsa ayrılmalı oyunların %8-10'unda hiç gelmiyordu
    TAKAS_SAVE: require('os').tmpdir() + `/takas-test-rooms-${PORT}.json` },
  stdio: ['ignore', 'pipe', 'inherit'],
});

const stats = { lots: 0, sold: 0, wheel: 0, discarded: 0, resumed: false, hands: [], sealed: 0, mystery: 0, picks: 0, autoPicks: 0, reverse: 0, spies: 0, guesses: 0, loans: 0, crises: [], cards: {}, poisoned: new Map(), fxOf: new Set(), booms: new Set(), news: new Set(), masa: new Map() };
const mark = (id, n) => { const x = stats.poisoned.get(id) || { good: 0, bad: 0 }; x[n > 0 ? 'good' : 'bad'] += n; stats.poisoned.set(id, x); };
const hidden = (id) => { const x = stats.poisoned.get(id); return x ? x.good + x.bad : 0; };
const rnd = (n) => Math.floor(Math.random() * n);
const fail = (m) => { console.error('HATA:', m); srv.kill(); process.exit(1); };
setTimeout(() => fail('zaman aşımı'), 120000);

function bot(name, i, code) {
  return new Promise((resolve) => {
    const s = io(URL, { transports: ['websocket'] });
    const b = { s, name, i, done: false, seen: new Set() };
    s.on('connect', () => {
      if (b.session) return s.emit('resume', b.session, (r) => { if (!r.ok) fail('resume başarısız'); stats.resumed = true; });
      if (i === 0) s.emit('create', { name, categoryId: CAT }, (r) => r.ok || fail(r.error));
      else s.emit('join', { name, code }, (r) => r.ok || fail(r.error));
    });
    s.on('joined', (j) => { b.session = { code: j.code, token: j.token }; resolve(b); });
    s.on('state', (st) => play(b, st));
  });
}

const act = (b, type, payload = {}) =>
  b.s.emit('act', { type, ...payload }, (r) => {
    if (!r.ok && !/Şu an|Zaten|artık|aşamasında değiliz/.test(r.error)) console.log(`  [${b.name}] reddedildi: ${r.error}`);
  });

function once(b, key, fn) {
  if (b.seen.has(key)) return;
  b.seen.add(key);
  setTimeout(fn, rnd(15));
}

// İhale jokerleri: gizli bilgi sızmıyor mu, dürbün doğru söylüyor mu; ara sıra eldekini kullan.
function checkCards(b, st, a) {
  if (a.lot) {
    if (b.i === 0) once(b, `lot${a.n}`, () => stats.lots++);
    if (b.scoped) b.scoped.n++; // araya kart ihalesi girdi
    if (b.scoped && b.scoped.lot === a.n) b.scoped.n--; else if (b.scoped) b.scoped.lot = a.n;
    if (a.lot.bluff !== !a.lot.key && !(a.state === 'sold' && a.bidder === st.me)) fail('Satılan blöf rakibe göründü');
    if (a.state === 'wheel' || a.cards.length || a.spies.length) fail('Kart ihalesinde olmaması gereken hamle');
    return;
  }
  if (a.cards.some((c) => c.key === 'poison' && c.pid !== st.me)) fail('Zehir rakibe göründü');
  if (a.fx.length && !['sold', 'given'].includes(a.state)) fail('Gizli etki satılmadan açıklandı');
  if (a.lies.length && ['bidding', 'wheel'].includes(a.state)) fail('Blöf satılmadan açıklandı');
  if (a.cards.some((c) => st.cardInfo[c.key].bluff || (st.cardInfo[c.key].secret && c.pid !== st.me))) fail('Gizli kart rakibe göründü');
  if (a.cards.some((c) => c.key === 'swap')) b.scoped = null; // sıradaki öne alındı
  if (b.scoped && b.scoped.n + 1 === a.n && b.scoped.stage === st.stageIndex && a.state !== 'bidding' && a.item.id !== b.scoped.id) fail('Dürbün yanlış kişiyi gösterdi');
  if (a.scoped) b.scoped = { n: a.n, stage: st.stageIndex, id: a.scoped.id };
  // Gizli puan üç yoldan değişir: satışta (zehir, doping, bekleyen bomba), bomba patlayınca, kadroya Panzehir sürülünce.
  if (a.fx.length && !stats.fxOf.has(a.n)) {
    stats.fxOf.add(a.n);
    for (const x of a.fx) mark(a.item.id, x.amount);
  }
  if (st.boom?.type === 'boom' && st.boom.item && !stats.booms.has(st.boom.id)) {
    stats.booms.add(st.boom.id);
    mark(st.boom.item.id, -7);
  }
  if (a.state === 'sold' && a.result.paid > a.result.price * (a.flip ? 2 : 1) + 15) fail('Fazla ödendi');
  if (st.myCards.length > 14) fail('Elde çok fazla kart var');
  const free = st.myCards.filter((x) => !x.block);
  const c = free[rnd(free.length)];
  if (c) once(b, `card${a.n}`, () => {
    if (Math.random() < 0.6) return;
    const opt = c.options?.length ? c.options[rnd(c.options.length)].id : undefined;
    const target = c.targets?.length && opt ? `${opt}:${c.targets[0]}` : c.targets?.[0] || opt;
    b.s.emit('act', { type: 'card', key: c.key, target }, (r) => {
      if (!r.ok) return;
      stats.cards[c.key] = (stats.cards[c.key] || 0) + 1;
      if (c.key === 'antidote' && target !== 'sale') stats.poisoned.get(target).bad = 0;
    });
  });
}

function play(b, st) {
  if (b.gone) return;
  const me = st.players.find((p) => p.id === st.me);
  const a = st.auction;
  if (LEAVE && b.i === N - 1 && st.stageIndex >= 1 && ((st.phase === 'auction' && a && a.state === 'bidding' && (a.bidder === st.me || a.high > 0 || a.mode === 'reverse')) || (st.phase === 'draft' && st.draft?.current === st.me))) {
    b.gone = true;
    return act(b, 'leave');
  }
  for (const p of st.players) if (p.budget < 0) fail(`${p.name} bütçesi eksi`);
  // Masa kartları: istek gelince cevapla (Bot 1 bazen susar), gizli puan kırılmasını duyurudan takip et.
  const q = st.masa.ask;
  if (q) once(b, `ask${q.id}${q.step}`, () => { if (b.i === 1 && Math.random() < 0.3) return; const can = q.options.filter((o) => !o.block); act(b, 'reply', { id: q.id, v: can[rnd(can.length)].v }); });
  for (const x of st.masa.news) if (['tribute', 'revenge'].includes(x.t) && x.item && !stats.news.has(x.id)) {
    stats.news.add(x.id);
    mark(st.players.flatMap((p) => p.roster).find((r) => r.name === x.item).id, x.points);
  }
  for (const x of st.masa.news) if (b.i === 0 && !stats.masa.has(x.id)) stats.masa.set(x.id, x.t);
  if (st.phase === 'prep') {
    if (st.players.some((p) => p.id !== st.me && p.cards) || st.myCards.length !== st.rules.deal.reduce((n, d) => n + d.n, 0)) fail('Kart hazırlığında el yanlış');
    const c = st.myCards.find((x) => x.swap);
    once(b, 'prep', () => { if (c && b.i !== 1) act(b, 'swapCard', { key: c.key }); act(b, 'ready'); });
    return;
  }
  if (st.phase === 'crisis' && b.i === 0) once(b, `c${st.stageIndex}`, () => stats.crises.push(st.crisis.title));
  if (st.phase === 'draft' && st.draft) {
    const d = st.draft;
    if (d.last && b.i === 0) once(b, `dl${d.n}-${d.turn}`, () => { stats.picks++; if (d.last.auto) stats.autoPicks++; });
    if (d.pool.some((it) => it.rating != null)) fail('Draft havuzunda reyting sızdı');
    // Bot 1 hiç seçmez: süre dolunca otomatik seçim test edilir.
    if (d.current === st.me && b.i !== 1) once(b, `p${d.n}-${d.turn}`, () => act(b, 'pick', { itemId: d.pool[rnd(d.pool.length)].id }));
    return;
  }
  if (st.phase === 'auction' && a) {
    checkCards(b, st, a);
    if (a.state !== 'bidding') {
      once(b, `res${a.n}`, () => { if (b.i === 0) stats[a.state === 'sold' ? 'sold' : a.state === 'discarded' ? 'discarded' : 'wheel']++; });
      return;
    }
    if (a.boxed) {
      if (a.item.id !== 'gizli' || a.item.rating != null || a.item.info.length) fail('Gizli kutu içeriği sızdı');
      if (b.i === 0) once(b, `m${a.n}`, () => stats.mystery++);
    }
    if (a.lot && a.status[st.me] !== 'in') return;
    if (a.item.rating != null) fail('Açık artırmada reyting sızdı');
    if ((a.spied != null) !== a.spies.includes(st.me)) fail('Casus bilgisi yanlış kişiye gitti');
    if (a.status[st.me] !== 'in' && a.myGuess == null) once(b, `g${a.n}`, () => { stats.guesses++; act(b, 'guess', { amount: a.high + 1 + rnd(4) }); });
    if (!me.loan && me.budget <= 5) once(b, 'loan', () => { stats.loans++; act(b, 'loan'); });
    if (a.status[st.me] === 'in' && !a.lot && b.i === 2 && me.spyLeft && me.budget > 30) once(b, `spy${a.n}`, () => { stats.spies++; act(b, 'spy'); });
    if (a.status[st.me] !== 'in' || a.bidder === st.me) return;
    if ((a.mode === 'reverse') !== (MODE === 'reverse')) fail('Yanlış modda artırma');
    if (a.mode === 'reverse') {
      once(b, `rev${a.n}`, () => {
        if (b.i === 0) stats.reverse++;
        if (b.i === 1 || Math.random() < 0.4) act(b, 'pass'); else setTimeout(() => act(b, 'grab', {}), rnd(600));
      });
      return;
    }
    if (a.mode === 'sealed') {
      once(b, `seal${a.n}`, () => {
        if (b.i === 0) stats.sealed++;
        const amount = b.i === 1 || Math.random() < 0.3 ? 0 : Math.min(me.budget, 1 + rnd(12));
        act(b, 'seal', { amount });
      });
      return;
    }
    once(b, `a${a.n}-${a.high}`, () => {
      // Bot 1 hiç teklif vermez: pas hakları bitince çarka düşmesi test edilir.
      const wants = b.i !== 1 && Math.random() < 0.55 && me.budget > a.high;
      if (wants) act(b, 'bid', { amount: Math.min(me.budget, a.high + 1 + rnd(4)) });
      else act(b, 'pass');
    });
  } else if (['reveal', 'tradeResult', 'jokerResult'].includes(st.phase)) {
    if (b.i === 0 && !st.masa.open.length) once(b, `next-${st.phase}-${st.stageIndex}`, () => act(b, 'next'));
  } else if (st.phase === 'protect' && !me.protected) {
    once(b, 'protect', () => act(b, 'protect', { ids: me.roster.slice(0, st.protectCount).map((r) => r.id), captain: me.roster.at(-1 - b.i).id }));
  } else if (st.phase === 'protect' && st.players.some((p) => p.id !== st.me && p.captain)) {
    fail('Rakibin kaptanı koruma bitmeden göründü');
  } else if (st.phase === 'trade' && !st.myTrade) {
    once(b, 'trade', () => {
      const prot = new Set(me.protected);
      const list = [];
      const used = new Set();
      for (const p of st.players.filter((x) => x.id !== st.me && !x.left)) {
        const take = p.roster[rnd(p.roster.length)];
        const give = me.roster.find((r) => r.slot === take.slot && !prot.has(r.id) && !used.has(r.id));
        if (give) { used.add(give.id); list.push({ target: p.id, take: take.id, give: give.id }); }
      }
      act(b, 'trade', { list });
    });
  } else if (st.phase === 'joker' && !st.myJoker) {
    once(b, 'joker', () => {
      // Herkese rastgele jokerler gelir; hepsini bir şekilde kullan.
      const picks = {};
      const used = new Set();
      const free = () => me.roster.find((r) => !used.has(r.id));
      const opp = st.players.find((x) => x.id !== st.me && !x.left);
      for (const k of st.myJokerHand) {
        const t = st.jokerInfo[k].target;
        if (t === 'own') { const r = free(); used.add(r.id); picks[k] = r.id; }
        else if (t === 'enemy') picks[k] = { target: opp.id, item: opp.roster[0].id };
        else if (t === 'steal') {
          const take = opp.roster[rnd(opp.roster.length)];
          const give = me.roster.find((r) => r.slot === take.slot && !used.has(r.id));
          if (give) { used.add(give.id); picks[k] = { target: opp.id, take: take.id, give: give.id }; }
        } else picks[k] = true;
      }
      if (st.myJokerHand.length !== 2) fail('Joker sayısı 2 değil');
      stats.hands.push(st.myJokerHand.join('+'));
      act(b, 'joker', { picks });
    });
  } else if (st.phase === 'final' && !b.done) {
    b.done = true;
    check(st);
  }
}

let finished = 0;
function check(st) {
  if (++finished < FINISHERS) return;
  const all = st.players.flatMap((p) => p.roster.map((r) => r.id));
  for (const r of st.players.flatMap((p) => p.roster)) if (hidden(r.id) !== r.poison) fail(`${r.name} gizli puanı kayboldu`);
  if (new Set(all).size !== all.length) fail('Aynı oyuncu iki kadroda');
  if (LEAVE && !st.players.some((p) => p.left)) fail('Ayrılan oyuncu işaretlenmedi');
  if (st.scores.length !== FINISHERS) fail('Sıralamada ayrılan oyuncu var');
  if (!st.scores.every((s) => st.awards.some((w) => w.pid === s.pid))) fail('Ödülsüz oyuncu kaldı');
  if (st.cards.length !== FINISHERS || st.cards.some((c) => !c.title || !c.lines.length)) fail('Karne eksik');
  // Joker etkisi skora yansıdı mı: ortalama = (reyting + boost) ortalaması
  for (const sc of st.scores) {
    const p = st.players.find((x) => x.id === sc.pid);
    if (!p.captain) fail(`${p.name} kaptanı yok`);
    const val = (r) => r.rating + (r.boost || 0) + (r.chem || 0);
    const cap = p.roster.find((r) => r.id === p.captain); // el değiştirdiyse bonus yok
    if (!cap !== (sc.cap === null)) fail(`${p.name} kaptan bonusu yanlış`);
    console.log(`Kaptan ${p.name}:`, cap ? cap.name : 'kaptırdı');
    const avg = Math.round(((p.roster.reduce((s, r) => s + val(r), 0) + (cap ? val(cap) : 0)) / (p.roster.length + (cap ? 1 : 0))) * 10) / 10;
    if (p.roster.some((r) => r.chem < 0 || r.chem > 3)) fail('Uyum bonusu sınır dışı');
    const stars = p.roster.filter((r) => r.rating + (r.boost || 0) >= 90).length;
    if (stars !== sc.stars) fail(`${p.name} yıldız sayısı tutmuyor`);
    const want = Math.round((avg + Math.round((stars * 60) / p.roster.length) / 10 - (p.loan ? 0.5 : 0)) * 10) / 10;
    if (want !== sc.avg) fail(`${p.name} skoru tutmuyor ${want} != ${sc.avg}`);
  }
  for (const p of st.players.filter((x) => !x.left)) {
    const size = st.category.slots.reduce((t, x) => t + x.count, 0);
    if (p.roster.length !== size) fail(`${p.name} kadrosu ${p.roster.length}`);
    if (p.budget < 0) fail(`${p.name} bütçesi eksi`);
    for (const s of st.category.slots) {
      const c = p.roster.filter((r) => r.slot === s.key).length;
      if (c !== s.count) fail(`${p.name} ${s.key} sayısı ${c}`);
    }
    if (p.roster.some((r) => r.rating == null)) fail('Finalde gizli reyting kaldı');
  }
  if (MODE === 'draft') {
    if (!stats.picks || !stats.autoPicks) fail('Draft seçimleri ya da süre dolunca otomatik seçim olmadı');
    console.log('Draft seçimi:', stats.picks, 'otomatik:', stats.autoPicks);
  } else {
    if (!stats.wheel) fail('Çark hiç çalışmadı');
    if (!stats.crises.length) fail('Kriz kartı hiç çıkmadı');
    console.log('Kart ihalesi:', stats.lots);
    if (!LEAVE && !stats.lots) fail('Kart ihalesi hiç gelmedi');
    if (!Object.keys(stats.cards).length) fail('İhale jokeri hiç kullanılmadı');
    console.log('İhale jokerleri:', JSON.stringify(stats.cards), 'zehirlenen:', stats.poisoned.size);
    console.log('Masa:', JSON.stringify([...stats.masa.values()].reduce((o, t) => ({ ...o, [t]: (o[t] || 0) + 1 }), {})));
    console.log('Casus:', stats.spies, 'Tahmin:', stats.guesses, 'Borç:', stats.loans, 'Kriz:', stats.crises.join(', '));
    if (MODE === 'reverse' && !stats.reverse) fail('Ters artırma hiç olmadı');
    if (MODE === 'auction' && !FAST && !stats.sealed) fail('Kapalı zarf turu hiç gelmedi');
  }
  if (st.season.games !== 1) fail('Sezon tablosuna işlenmedi');
  if (st.season.rows[0].pid !== st.scores[0].pid || st.season.rows[0].pts !== 3) fail('Sezon puanı yanlış');
  if (!stats.resumed) fail('Yeniden bağlanma test edilmedi');
  console.log('Satış:', stats.sold, 'Çark:', stats.wheel, 'Boşa giden:', stats.discarded, 'Kapalı zarf:', stats.sealed, 'Gizli kutu:', stats.mystery, 'Ters:', stats.reverse);
  console.log('Ödüller:', st.awards.map((w) => `${w.icon} ${w.title}: ${w.text}`).join(' | '));
  console.log('Karne:', st.cards.map((c) => c.title + ' / ' + c.lines.join(' / ')).join('\n       '));
  console.log('Uyum:', st.players.map((p) => `${p.name} +${p.roster.reduce((s, r) => s + r.chem, 0)}`).join(', '));
  console.log('Sezon:', st.season.rows.map((r) => `${r.name} ${r.pts}`).join(', '));
  console.log('Takaslar:', st.tradeResults.map((t) => t.result).join(', ') || '-');
  console.log('Joker elleri:', stats.hands.join(' | '));
  console.log('Jokerler:', st.jokerResults.map((j) => `${j.type}${j.ok ? '' : '(boşa)'}`).join(', '));
  for (const s of st.scores) console.log(`  ${st.players.find((p) => p.id === s.pid).name}: ort ${s.avg}, harcanan $${s.spent}`);
  console.log('TAMAM: oyun baştan sona sorunsuz oynandı.');
  srv.kill();
  process.exit(0);
}

srv.stdout.once('data', async () => {
  const host = await bot('Taha', 0);
  const bots = [host];
  for (let i = 1; i < N; i++) bots.push(await bot(['Ali', 'Can', 'Ece'][i - 1], i, host.session.code));
  // Bir botun bağlantısını oyun ortasında koparıp geri bağla (mobil veri kopması).
  const dc = LEAVE ? 1 : 2 % N;
  setTimeout(() => { bots[dc].s.disconnect(); setTimeout(() => bots[dc].s.connect(), 300); }, 1500);
  await act(host, 'settings', { mode: MODE, style: STYLE });
  if (FAST) await act(host, 'settings', { fast: true });
  act(host, 'start');
});
