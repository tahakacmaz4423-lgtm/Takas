// Kitle testi: yüzlerce botlu maçı sahte saatle (gerçek hızdaki sürelerle, beklemeden) oynatır, kuralları her adımda denetler, istatistik çıkarır.
// Çalıştırma: node test/kitle.js        MATCHES=600 ile daha çok maç. Maçlar işlemcilere bölünür.
const { fork } = require('child_process');
const os = require('os');
const path = require('path');
const MATCHES = Number(process.env.MATCHES) || 400;
const CATS = ['futbol', 'superlig', 'rap', 'garaj', 'yasam'];
// Her 10 maçın 8'i normal açık artırma (yarısı 3, yarısı 4 kişi), biri hızlı mod, biri ters artırma.
// STYLE=kaos ya da klasik verilmezse maçların yarısı biri, yarısı öteki.
const plan = (i) => ({ style: process.env.STYLE || (Math.floor(i / 20) % 2 ? 'klasik' : 'kaos'), n: 3 + (i % 2), cat: CATS[(Math.floor(i / 2) + Math.floor(i / 20)) % 5], fast: i % 20 === 16 || i % 20 === 17, mode: i % 20 >= 18 ? 'reverse' : 'auction' });

if (process.send && process.env.KITLE_PART) worker(); else main();

function main() {
  const parts = Math.max(1, Math.min(os.cpus().length, 8));
  const t0 = Date.now();
  const all = [];
  let left = parts;
  for (let k = 0; k < parts; k++) {
    let got = false;
    const c = fork(__filename, { env: { ...process.env, KITLE_PART: `${k}/${parts}`, TAKAS_SPEED: '1', TAKAS_SAVE: path.join(os.tmpdir(), `takas-kitle-${process.pid}-${k}.json`) } });
    c.on('message', (m) => { got = true; all.push(...m); });
    c.on('exit', (code) => { if (code || !got) { console.error(`parça ${k} çöktü`); process.exitCode = 1; } if (!--left) report(all, (Date.now() - t0) / 1000); });
  }
}

function report(all, sec) {
  const sum = (l, f) => l.reduce((s, x) => s + f(x), 0);
  const pct = (a, b) => (b ? `%${((a / b) * 100).toFixed(1)}` : '—');
  const mean = (l, f) => (l.length ? sum(l, f) / l.length : 0);
  console.log(`${all.length} maç, ${sec.toFixed(0)} sn'de oynandı.`);
  const groups = { '3 kişi': (g) => g.n === 3 && !g.fast && g.mode === 'auction', '4 kişi': (g) => g.n === 4 && !g.fast && g.mode === 'auction', 'hızlı mod': (g) => g.fast, 'ters artırma': (g) => g.mode === 'reverse' };
  for (const style of ['klasik', 'kaos']) {
    const l = all.filter((g) => g.style === style && !g.fast && g.mode === 'auction');
    if (l.length) console.log(`${style}: ${l.length} uzun maç, ${mean(l, (g) => g.ms / 60000).toFixed(1)} dk, kriz ${mean(l, (g) => g.crises).toFixed(1)}, sessizlik olayı ${mean(l, (g) => g.sparks).toFixed(2)}, masa sonucu ${mean(l, (g) => g.social).toFixed(1)}, saldırı ${mean(l, (g) => g.attacks).toFixed(1)}, iftira ${mean(l, (g) => g.frames).toFixed(2)}`);
  }
  console.table(Object.fromEntries(Object.entries(groups).map(([k, f]) => {
    const l = all.filter(f);
    const ac = l.flatMap((g) => g.accuse), ok = ac.filter((x) => !x.void);
    return [k, { maç: l.length, 'süre dk': +mean(l, (g) => g.ms / 60000).toFixed(1), ihale: +mean(l, (g) => g.auctions).toFixed(1), 'kalan $': +mean(l, (g) => mean(g.left, (x) => x)).toFixed(1), 'suçlama/maç': +(ac.length / l.length || 0).toFixed(2), 'doğru suçlama': pct(ok.filter((x) => x.truth).length, ok.length), 'ceza $/maç': +mean(l, (g) => sum(g.accuse, (x) => x.paid || 0)).toFixed(1) }];
  })));
  const normal = all.filter((g) => g.mode === 'auction');
  const G = require('../server/game');
  const cls = {};
  const cards = {};
  for (const [k, c] of Object.entries(G.CARDS)) {
    const had = sum(normal, (g) => g.had[k] || 0), used = sum(normal, (g) => g.used[k] || 0);
    cards[c.name] = { sınıf: G.CLASSES[c.cls].name, elde: had, kullanıldı: used, oran: pct(used, had) };
    const t = (cls[G.CLASSES[c.cls].name] = cls[G.CLASSES[c.cls].name] || { elde: 0, kullanıldı: 0 });
    t.elde += had; t.kullanıldı += used;
  }
  for (const t of Object.values(cls)) t.oran = pct(t.kullanıldı, t.elde);
  console.log('Kart kullanımı (normal ve hızlı açık artırma; elde: hazırlık bitince eldekiler + satın alınanlar)');
  console.table(cls);
  console.table(cards);
  const B = {};
  for (const [k, goal] of [['fbid', 'rakip üstüne çıktı'], ['puff', 'rakip üstüne çıktı'], ['escape', 'kart öncekine kaldı']]) {
    const l = normal.flatMap((g) => g.bluffs).filter((x) => x.key === k);
    B[G.CARDS[k].name] = { yapılan: l.length, amaç: goal, 'amacına ulaştı': pct(l.filter((x) => x.goal).length, l.length), suçlandı: pct(l.filter((x) => x.accused).length, l.length), yakalandı: pct(l.filter((x) => x.caught).length, l.length), 'başarılı (ulaştı ve yakalanmadı)': pct(l.filter((x) => x.goal && !x.caught).length, l.length) };
  }
  console.log('Yakalanabilen blöfler');
  console.table(B);
  const ac = normal.flatMap((g) => g.accuse), ok = ac.filter((x) => !x.void);
  console.log(`Suçlama: ${ac.length}, doğru ${ok.filter((x) => x.truth).length}, yanlış ${ok.filter((x) => !x.truth).length}, iptal ${ac.length - ok.length}; başarı ${pct(ok.filter((x) => x.truth).length, ok.length)}; kullanılan hak ${pct(ac.length, sum(normal, (g) => g.n * 2))}`);
  console.log(`Eksik ödenen ceza (parası yetmeyen): ${ok.filter((x) => x.paid < (x.truth ? 6 : 2)).length}`);
  const told = all.filter((g) => g.facts);
  console.log(`Gecenin Gerçekleri: maç başına ${mean(told, (g) => g.facts.length).toFixed(1)} olay. Son maçtan:\n${(told.at(-1)?.facts || []).map((t) => `  • ${t}`).join('\n')}`);
  const errs = all.flatMap((g) => g.errors);
  console.log(`Denetlenen görünüm: ${sum(all, (g) => g.views)}, hata: ${errs.length}`);
  if (!ok.some((x) => x.truth) || !ok.some((x) => !x.truth)) errs.push('doğru ya da yanlış suçlama hiç olmadı');
  if (all.length < MATCHES) errs.push('eksik maç');
  if (errs.length || process.exitCode) { console.log('HATA:\n' + [...new Set(errs)].slice(0, 20).join('\n')); process.exit(1); }
  console.log('TAMAM: kitle testi geçti.');
}

function worker() {
  const clock = require('./saat');
  const G = require('../server/game');
  const { decide } = require('../server/bots');
  const [part, parts] = process.env.KITLE_PART.split('/').map(Number);
  const none = new Set();
  const out = [];
  let cur = null;
  const err = (m) => cur.errors.push(`${cur.tag}: ${m}`);
  console.error = (...a) => err(a.map((x) => x?.stack || String(x)).join(' ').slice(0, 300));
  console.warn = console.error;

  // Her değişiklikten sonra: bütçe eksi mi, gizli bilgi sızıyor mu, ihale bittiyse kaydı.
  let tick = 0;
  G.setOnChange((room) => {
    const g = cur;
    for (const p of room.players) if (p.budget < 0) err(`${p.name} bütçesi eksi`);
    const a = room.auction;
    if (g.phase === 'prep' && room.phase !== 'prep') for (const h of Object.values(room.cards)) for (const k of h) g.had[k] = (g.had[k] || 0) + 1;
    g.phase = room.phase;
    if (tick++ % 4 === 0) for (const p of [...room.players, null]) {
      const v = G.view(room, p && p.id, none);
      g.views++;
      if (p && JSON.stringify(v.myCards.map((c) => c.key)) !== JSON.stringify(room.cards[p.id] || [])) err('el yanlış kişiye gitti');
      if (!p && (v.myCards.length || v.myLies != null || v.auction?.mine)) err('TV gizli bilgi aldı');
      if (room.phase === 'prep' && !p && JSON.stringify(v).includes('"swapped":{')) err('kart değişimi TVye sızdı');
      if (!a || !['bidding', 'wheel'].includes(a.state)) continue;
      if (/"(fake|truth|lieLeft|bluffed|bidSeq|log|framed|frames|forced|shown)"/.test(JSON.stringify(v))) err('blöf ya da suçlama sonucu ihale bitmeden sızdı');
      // İmzasız iş: yapanın adı sadece kendi ekranında; geri kalan herkes için kayıt sahipsizdir.
      for (const x of v.auction.cards) if (G.CARDS[x.key].anon && x.pid && x.pid !== p?.id) err(`${x.key} imzası sızdı`);
      if (v.auction.cards.some((x) => x.key === 'force' && !x.end && x.pid == null && x.target !== p?.id)) err('Sen al başkasına belli oldu');
      if (v.auction.accuse.length || v.auction.lies.length) err('suçlama ihale bitmeden açıklandı');
    }
    if (!a || a.seen === a.state || ['bidding', 'wheel'].includes(a.state)) return;
    if (a.seen) return;
    Object.defineProperty(a, 'seen', { value: a.state, enumerable: false }); // bir kez say
    if (a.lot) { if (a.state === 'sold') { g.had[a.lot] = (g.had[a.lot] || 0) + 1; g.lotPaid += a.high; } return; }
    g.auctions++;
    if (a.result.type === 'sold') g.paid += a.result.paid;
    for (const x of [...(a.cards || []).filter((c) => !c.fake), ...(a.lies || [])]) g.used[x.key] = (g.used[x.key] || 0) + 1;
    const real = (a.accuse || []);
    for (const x of real) {
      g.accuse.push({ truth: x.truth, void: !!x.void, paid: x.paid || 0 });
      if (!x.done || (!x.void && !(x.paid >= 0 && x.paid <= (x.truth ? G.LIAR.win : G.LIAR.lose)))) err('suçlama sonuçlanmadı');
    }
    if (new Set(real.map((x) => x.by)).size !== real.length || new Set(real.map((x) => x.bid)).size !== real.length) err('mükerrer suçlama');
    if (real.length && !['open', 'mystery', 'duel'].includes(a.mode)) err(`${a.mode} modunda suçlama`);
    for (const x of a.lies || []) if (['fbid', 'puff', 'escape'].includes(x.key)) {
      const mine = real.filter((y) => y.of === x.pid && y.key === x.key && !y.void);
      const sold = a.result.type === 'sold';
      g.bluffs.push({ key: x.key, goal: x.key === 'escape' ? !!x.won : sold && a.result.pid !== x.pid && !x.won, accused: real.some((y) => y.of === x.pid), caught: mine.length > 0 });
    }
  });

  for (let i = part; i < MATCHES; i += parts) {
    const { n, cat, fast, mode, style } = plan(i);
    cur = { style, n, fast, mode, tag: `#${i} ${style} ${cat} ${mode}${fast ? ' hızlı' : ''} ${n} kişi`, errors: [], views: 0, auctions: 0, had: {}, used: {}, accuse: [], bluffs: [], paid: 0, lotPaid: 0, crisis: 0, phase: null };
    clock.clear();
    G.rooms.clear();
    const { room, p } = G.createRoom('İnsan', cat);
    for (let k = 1; k < n; k++) G.act(room, p, 'addBot');
    G.act(room, p, 'settings', { mode, fast, style });
    const t0 = Date.now();
    G.act(room, p, 'start');
    // İnsanın yerine oynayan: bot aklıyla karar verir, sonuç ekranlarını 5 saniyede geçer.
    let seen = null;
    const loop = () => {
      if (room.phase === 'final') return;
      try {
        if (['reveal', 'tradeResult', 'jokerResult'].includes(room.phase)) {
          const key = room.phase + room.stageIndex;
          if (seen === key) G.act(room, p, 'next'); else { seen = key; return setTimeout(loop, 5000); }
        } else {
          const m = decide(room, Object.assign(Object.create(p), { bot: { style: i % 3 } }), G.botView(room));
          if (m) G.act(room, p, m[0], m[1]);
        }
      } catch (e) { if (!(e instanceof G.GameError)) console.error(e); }
      setTimeout(loop, 700 + Math.random() * 1100);
    };
    loop();
    let crisis = null;
    while (room.phase !== 'final' && Date.now() - t0 < 3 * 3600e3 && clock.step()) {
      if (room.crisis && room.crisis !== crisis) { crisis = room.crisis; cur.crisis += crisis.changes.reduce((s, x) => s + x.n, 0); }
    }
    // Gecenin Gerçekleri: oylama ve olaylar kendiliğinden biter, her cümle dolu ve kayıttaki oyunculardan.
    cur.used.ifra = room.log.filter((e) => e.t === 'frame').length + Object.keys(room.frames).length;
    if (room.truth) {
      if (G.view(room, p.id, none).night.items.length) err('gerçekler oylamadan önce açıldı');
      for (let k = 0; k < 40 && room.truth.step !== 'done' && clock.step(); k++);
      const N = G.view(room, null, none).night;
      if (N.step !== 'done' || !N.items.length || N.items.length > 8 || !N.verdict.text) err('gerçekler bitmedi');
      for (const t of [...N.items, N.verdict]) if (/undefined|null|NaN|[{}]|\$0\b/.test(t.text)) err(`bozuk cümle: ${t.text}`);
      cur.facts = N.items.map((t) => t.text);
    }
    if (room.phase !== 'final') err(`finale varmadı (${room.phase})`);
    // Kasa hesabı: giren ve çıkan her dolar tutmalı; cezalar toplamı değiştirmez.
    // Masa kartlarında kasaya giren ve çıkan: Ortaklık ve gerçek hediye para basar, Çal–Çal yakar; kalanı el değiştirir.
    const masa = room.log.reduce((s, e) => s + (e.t === 'pact' ? (e.a === 'cal' && e.b === 'cal' ? -Object.values(e.lost).reduce((x, y) => x + y, 0) : e.thief ? 14 : 16) : e.t === 'trojan' && e.gift && e.ok ? 15 : 0), 0) - room.history.reduce((s, x) => s + (x.fund || 0), 0); // mevki fonunun geri gideni
    if (room.reqs?.length || room.bets?.length) err('finalde açık istek ya da iddia kaldı');
    const want = n * 100 + room.players.reduce((s, x) => s + (x.loan ? 20 : 0) - (3 - x.spyLeft) * 10 + x.guessed, 0) + cur.crisis - cur.paid - cur.lotPaid + masa;
    const have = room.players.reduce((s, x) => s + x.budget, 0);
    if (want !== have) err(`kasa tutmuyor: ${have}, olması gereken ${want}`);
    const lies = cur.accuse.filter((x) => !x.void).length;
    if (room.players.reduce((s, x) => s + 2 - x.lieLeft, 0) !== lies) err('YALAN hakkı sayısı tutmuyor');
    if (mode === 'reverse' && lies) err('ters artırmada suçlama');
    if (style === 'klasik' && (room.plan || room.sparks.length || room.players.some((x) => !x.frameLeft))) err('Klasikte Kaos kuralı çalıştı');
    if (room.sparks.length > 2) err('ikiden çok sessizlik olayı');
    Object.assign(cur, { crises: room.crisisCount, sparks: room.sparks.length, social: room.log.filter((e) => ['pact', 'trojan', 'tribute', 'bet', 'revenge', 'bribe', 'hitman', 'blackmail', 'versus'].includes(e.t)).length, attacks: room.log.filter((e) => e.t === 'act' && !e.dud && G.CARDS[e.key].cls === 'saldiri').length, frames: room.log.filter((e) => e.t === 'frame').length });
    cur.ms = Date.now() - t0;
    cur.left = room.players.map((x) => x.budget);
    out.push(cur);
  }
  clock.clear();
  try { require('fs').rmSync(process.env.TAKAS_SAVE, { force: true }); } catch {}
  process.send(out, () => process.exit(0));
}
