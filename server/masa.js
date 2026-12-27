// Masa kartları: arkadaşından cevap bekleyen ya da masadaki herkesi ilgilendiren sosyal kartlar. Tanımları ve metinleri cards.js içinde.
//
// Ortak kurallar:
//  - İstek ihaleyi durdurmaz; cevap süresi (RULES.ms) ihaleden bağımsızdır, ihale ya da mevki değişse de sürer.
//  - Bir kişi aynı anda en fazla bir isteğin içindedir (isteyen ya da istenen). Ekranında ikinci cevap şeridi açılmaz.
//  - Para önce masaya konur (stakes), sonuçta dağıtılır: aynı dolar iki kez harcanmaz. Süren teklife ayrılmış paraya dokunulmaz (spare).
//  - Bağlı olup cevap vermeyen: Ortaklık ve İddia'da hayır, Truva atı'nda ret, Haraç'ta öder (parası yetmiyorsa posta koyar),
//    ortaklık seçiminde Böl sayılır. Bağlantısı kopan ya da cevap verme imkânı olmayan: istek düşer, para ve kart geri döner.
//  - Rüşvet ihaleye bağlıdır: ihale biter ya da düelloya dönerse düşer. Kiralık katil'i sadece iki tarafı görür. Şantaj'da susan, parası varsa öder.
//  - Ya sen ya ben kabul edilince kazanan o anda çekilir (step 'cark'), para çark durunca geçer.
//  - Reddedilen Ortaklık, İddia, Rüşvet, Kiralık katil ve Ya sen ya ben elde kalır; aynı kişiye o turda bir daha, oyunda ikiden fazla sorulmaz.
const { suffix, victim } = require('./facts');

const RULES = {
  ms: 10000, tries: 2,
  pact: { both: 8, steal: 14, lose: 5 },
  trojan: { gift: 10, thanks: 5, trap: 10, fine: 5 },
  tribute: { pay: 8, points: -4 },
  bet: { stake: 6, line: 85 },
  revenge: { points: -6, fine: 5 },
  // Kaos
  bribe: { pay: 8, think: 6000 }, // think: cevap verebilsin diye ihalede en az bu kadar süre kalır
  hitman: { pay: 7 },
  blackmail: { pay: 6, cards: 2, show: 3 }, // show: açılan kartlar bu kadar ihale boyunca ekranda durur
  versus: { stake: 10, spin: 3600 },
};
const NEWS = 8; // ekrana giden son duyuru sayısı
// İmzasız saldırıların kurbana ve masaya anlatılışı.
const DONE = {
  mute: ['susturuldun', '{to} susturuldu', '{to:i} susturan'], blind: ['gözün bağlandı', '{to:in} gözü bağlandı', '{to:in} gözünü bağlayan'],
  redcard: ['kırmızı kart gördün', '{to} kırmızı kart gördü', '{to:e} kırmızı kart gösteren'], grabcard: ['kartın çalındı', '{to:in} kartı çalındı', '{to:in} kartını çalan'],
  force: ['üstüne teklif atıldı', '{to:in} üstüne teklif atıldı', '{to:in} üstüne teklif atan'], poison: ['zehirlendin', '{to} zehirli kart aldı', '{to:in} kartını zehirleyen'],
  swap: ['öndeyken kart değişti', 'satıştaki kart değiştirildi', 'satıştaki kartı değiştiren'], towheel: ['öndeyken masa devrildi', 'masa devrildi', 'masayı deviren'],
};
const MOLE = Object.keys(DONE); // Bomba imzalıdır: başlatanı herkes görür

module.exports = (g) => {
  const { fail, pick, shuffle } = g;
  const who = (room, id) => g.player(room, id);
  const name = (room, id) => who(room, id)?.name || 'Biri';
  const say = (room, line, o) => line.replace(/\{(by|to)(?::(\w+))?\}/g, (_m, k, end) => (end ? suffix(name(room, o[k]), end) : name(room, o[k])));
  const itemName = (room, id) => g.cat(room).byId[id]?.name || '';
  const slotName = (room, key) => g.cat(room).slots.find((s) => s.key === key)?.label || '';
  const reqs = (room) => room.reqs || [];
  const reqOf = (room, id) => reqs(room).find((r) => r.by === id || r.to === id) || null;
  const waiting = (r) => (r.step === 'cark' ? [] : r.step === 'sec' ? [r.by, r.to].filter((id) => !r.picks[id]) : [r.to]);
  const others = (room, p) => g.active(room).filter((x) => x.id !== p.id);

  // Herkese giden duyuru. mine: { kişi: sadece ona giden kısım }.
  function tell(room, t, o) {
    room.newsId = (room.newsId || 0) + 1;
    room.news = [...(room.news || []), { id: room.newsId, t, ...o }].slice(-NEWS);
  }

  // ---------- para ----------
  // Süren ihaledeki teklifine ayrılmayan para. Geçilmiş teklif de sayılır: üstündeki blöfse kart ona dönebilir ve bu sebep yazılmadan belli olmamalı.
  function spare(room, p) {
    const a = room.phase === 'auction' && room.auction;
    const fund = p.fund || 0; // mevkiye özel para: önce teklife gider, masada kullanılamaz
    if (!g.live(a)) return p.budget - fund;
    const bids = a.bids.filter((b) => b.pid === p.id).map((b) => b.amount);
    const held = Math.max(0, a.bidder === p.id ? g.shownHigh(a, null) : 0, a.sealed?.[p.id] || 0, ...bids) * (a.coin?.includes(p.id) ? 2 : 1);
    return Math.max(0, p.budget - Math.max(held, fund));
  }
  // En fazla n: parası n'den azsa hepsi. Teklifi yüzünden bu kadarı boşta değilse null.
  const due = (room, p, n) => { const d = Math.min(n, p.budget - (p.fund || 0)); return spare(room, p) >= d ? d : null; };
  const TIED = 'Paran bu ihaledeki teklifinde.';
  function put(room, r, p, n) { p.budget -= n; r.stakes = { ...r.stakes, [p.id]: n }; }
  function refund(room, r) {
    for (const [id, n] of Object.entries(r.stakes || {})) { const p = who(room, id); if (p && !p.left) p.budget += n; }
    r.stakes = {};
  }
  const move = (from, to, n) => { from.budget -= n; to.budget += n; return n; };

  // ---------- istek ----------
  const timers = new Map();
  function arm(room, r) {
    const k = `${room.code}:${r.id}`;
    clearTimeout(timers.get(k));
    timers.set(k, setTimeout(() => {
      timers.delete(k);
      if (!g.alive(room) || !reqs(room).includes(r)) return;
      expire(room, r);
      g.changed(room);
    }, Math.max(0, r.until - Date.now())));
  }
  function clock(room, r) {
    r.at = Date.now();
    // Hedefin ekranında o an başka bir seçim (Kart çal, casus yüzü) varsa süre o bitince başlar.
    const a = room.phase === 'auction' && room.auction;
    const busy = Math.max(r.at, ...waiting(r).flatMap((id) => (g.live(a) ? [a.steal?.by === id ? a.steal.until : 0, a.asks?.[id] && !a.asks[id].mood ? a.asks[id].until : 0] : [])));
    r.until = busy + RULES.ms / g.SPEED;
    r.off = waiting(r).filter((id) => !g.isOn(room, who(room, id)));
    arm(room, r);
  }
  // Cevap şeridi açıkken bombasını atamayan, o süreyi bombayı tutmuş sayılmaz.
  function answered(room, r, id) {
    const b = room.bomb;
    if (b?.holder === id) b.busy = (b.busy || 0) + Math.max(0, Date.now() - Math.max(b.at, r.at));
  }
  function close(room, r) {
    for (const id of waiting(r)) answered(room, r, id);
    room.reqs = reqs(room).filter((x) => x !== r);
    clearTimeout(timers.get(`${room.code}:${r.id}`));
    timers.delete(`${room.code}:${r.id}`);
  }
  // İstek hiç olmamış gibi biter: para ve kart geri döner.
  function cancel(room, r, why) {
    if (r.step === 'cark') return settleSpin(room, r); // kazanan belliydi
    close(room, r);
    refund(room, r);
    if (!r.event) g.giveBack(room, r.by, r.key);
    if (r.key === 'blackmail' && r.stage === room.stageIndex && room.stage?.blackmail) room.stage.blackmail = room.stage.blackmail.filter((id) => id !== r.to);
    if (r.key === 'tribute' && r.stage === room.stageIndex && room.stage?.tribute) { g.count(room, r.to, -1); room.stage.tribute = room.stage.tribute.filter((id) => id !== r.to); }
    tell(room, 'iptal', { key: r.key, by: r.by, to: r.to, text: `${why} ${r.event ? 'Para' : 'Kart ve para'} geri döndü.`, ...priv(r) });
  }
  const priv = (r) => (r.key === 'hitman' ? { only: [r.by, r.to] } : {});
  const NO = {
    bribe: ['{to:den} ses çıkmadı. Rüşvet masada kaldı.', ['{to} satılık değilmiş. {by} parasını geri aldı.', '{to} rüşveti geri itti. {by} şimdi ne yapacak?', '{to} “beni kimse satın alamaz” dedi. Şimdilik.']],
    hitman: ['{to:den} ses çıkmadı. İş yapılmadı.', ['{to} bu işe girmedi. Sırrını biliyor ama.', '{to} “ben temizim” dedi. İş yapılmadı.']],
    versus: ['{to:den} ses çıkmadı. Çark dönmedi.', ['{to} çarka girmedi. {by} meydanda tek kaldı.', '{to} kaçtı. {by} hâlâ bekliyor.', '{to} “şansım yok” dedi. Çark dönmedi.']],
  };
  const askKey = (r) => `${r.by}|${r.key}|${r.to}`;
  function refuse(room, r, auto) {
    close(room, r);
    refund(room, r);
    g.giveBack(room, r.by, r.key);
    const k = askKey(r);
    room.asked = { ...room.asked, [k]: { n: (room.asked?.[k]?.n || 0) + 1, stage: room.stageIndex } };
    const line = NO[r.key] ? (auto ? NO[r.key][0] : pick(NO[r.key][1])) : r.key === 'pact'
      ? (auto ? '{to:den} ses çıkmadı. {by} ortaksız kaldı.' : pick(['{to} ortaklığı reddetti. {by} kapıda kaldı.', '{to} “ben almayayım” dedi. {by:in} teklifi masada kaldı.', '{to:in} cevabı hayır. {by} başka ortak arıyor.']))
      : (auto ? '{to:den} ses çıkmadı. İddia düştü.' : pick(['{to} iddiaya girmedi. {by} şimdiden havaya girdi.', '{to} tırstı, iddia yok.', '{to} parasını cebinde tuttu. İddia düştü.']));
    tell(room, 'red', { key: r.key, by: r.by, to: r.to, text: say(room, line, r), ...priv(r) });
  }

  // Bu kişiye şu an istek gönderilemiyorsa sebebi. Bakan oyuncunun ekranında görünen paraya göre konuşur.
  function why(room, p, key, x) {
    if (reqOf(room, x.id)) return 'Bir isteği sürüyor';
    if (!g.isOn(room, x)) return 'Bağlantısı yok';
    const asked = room.asked?.[`${p.id}|${key}|${x.id}`];
    if (asked?.n >= RULES.tries) return `${RULES.tries} kez hayır dedi`;
    if (asked && asked.stage === room.stageIndex) return 'Bu turda hayır dedi';
    const stake = { bet: RULES.bet.stake, versus: RULES.versus.stake }[key];
    if (stake && g.shownBudget(room, x, p.id) < stake) return 'Parası yetmiyor';
    if (key === 'bribe') { const a = room.auction; return a.bidder === x.id ? 'Önde olan çekilemez' : !a.status[x.id] || g.shownStatus(a, x.id, p.id) !== 'in' ? 'Bu ihalede yok' : null; }
    if (key === 'blackmail') return !g.cardsOf(room, x.id).length ? 'Elinde kart yok' : room.stage?.blackmail?.includes(x.id) ? 'Bu turda şantaj yedi' : null;
    if (key === 'tribute') return !x.roster.length ? 'Kadrosu boş' : room.stage?.tribute?.includes(x.id) ? 'Bu turda haraç istendi' : g.worn(room, key, x.id, p.id);
    return null;
  }
  const revengeWhy = (x) => (x.roster.length ? null : 'Kadrosu boş');
  const listed = (room, p, key) => others(room, p).map((x) => ({ id: x.id, why: key === 'revenge' ? revengeWhy(x) : why(room, p, key, x) }));
  const targets = (room, p, key) => listed(room, p, key).filter((x) => !x.why).map((x) => x.id);
  const barred = (room, p, key) => listed(room, p, key).filter((x) => x.why);

  // Kartın kendisi şu an oynanamıyorsa sebebi.
  function block(room, p, key) {
    if (reqOf(room, p.id)) return 'Önce masadaki isteğin bitsin.';
    if (key === 'mix') return canMix(room, p) ? null : 'En az iki kişinin elinde kart olmalı.';
    if (key === 'mole') return g.active(room).length < 3 ? 'İki kişi kaldınız, suçlu belli.' : lead(room, p) ? null : 'Öğrenilecek imzasız bir saldırı yok.';
    if (key === 'revenge') {
      if (g.active(room).length < 3) return 'İki kişi kaldınız, suçlu belli.';
      if (!grievances(room, p).length) return 'Hesabını soracağın imzasız bir saldırı yok.';
    }
    if (key === 'bribe' && g.isBlind(room.auction, p.id)) return '🙈 Kimin önde olduğunu göremiyorsun.';
    if (key === 'hitman') {
      if (g.active(room).length < 3) return 'İki kişi kaldınız, tetikçi yok.';
      if (!victims(room, p).length) return 'Şu an susturulabilecek kimse yok.';
    }
    const need = { trojan: RULES.trojan.fine, bet: RULES.bet.stake, revenge: RULES.revenge.fine, bribe: RULES.bribe.pay, hitman: RULES.hitman.pay, versus: RULES.versus.stake }[key] || 0;
    if (p.budget - (p.fund || 0) < need) return `En az $${need} lazım.${p.fund ? ' Mevki fonu sayılmaz.' : ''}`;
    if (key === 'pact' ? due(room, p, RULES.pact.lose) == null : spare(room, p) < need) return TIED;
    return targets(room, p, key).length ? null : 'Şu an seçebileceğin kimse yok.';
  }

  // Kiralık katil: Sustur, tetikçinin kendi kartıymış gibi aynı kurallardan geçer.
  function killWhy(room, by, id) {
    const a = room.phase === 'auction' && room.auction;
    return !g.live(a) || a.lot || !g.CARDS().mute.rounds.includes(a.mode) ? 'Şu an olmaz' : g.attackWhy(room, 'mute', id, by);
  }
  const victims = (room, p) => others(room, p).filter((x) => !killWhy(room, p.id, x.id));

  // İstek açar. more: karta özel alanlar; stake: isteyenin masaya koyduğu para.
  function open(room, p, key, to, more, stake) {
    const x = others(room, p).find((y) => y.id === to);
    if (!x) fail('Bir rakip seç.');
    const no = why(room, p, key, x);
    if (no) fail(`${x.name}: ${no}.`);
    room.reqId = (room.reqId || 0) + 1;
    const r = { id: room.reqId, key, by: p.id, to, step: 'soru', n: room.auction.n, stakes: {}, ...more };
    if (stake) put(room, r, p, stake);
    room.reqs = [...reqs(room), r];
    clock(room, r);
    return to;
  }
  // "seçenek:kişi" biçimindeki hedef.
  const split = (v) => { const s = String(v || ''); const i = s.indexOf(':'); return i < 0 ? [s, ''] : [s.slice(0, i), s.slice(i + 1)]; };

  // ---------- iddia ----------
  // Eşik: normalde 85. O mevkide kayıtların neredeyse hepsi aynı taraftaysa iddia olmaz; o zaman mevkiyi ortadan bölen puan kullanılır.
  function line(room) {
    const l = g.cat(room).items.filter((x) => x.slot === room.auction.slot);
    const share = (n) => l.filter((x) => x.rating >= n).length / l.length;
    const s = share(RULES.bet.line);
    if (s >= 0.3 && s <= 0.7) return RULES.bet.line;
    return [...new Set(l.map((x) => x.rating))].sort((x, y) => Math.abs(share(x) - 0.5) - Math.abs(share(y) - 0.5) || x - y)[0];
  }
  const sideText = (n, side) => (side === 'ust' ? `${n} ve üzeri` : `${suffix(String(n), 'in')} altı`);
  // İddia satıştaki kayda bağlıdır: kart değiştirilse de o kayıtta kalır. Adı herkese o an gördüğü gibi görünür.
  function betItem(room, b, viewer) {
    if (room.revealedSlots.includes(b.slot)) return b.item;
    const a = room.phase === 'auction' && room.auction;
    if (!b.gone && a?.n === b.n && a.item === b.item) { const s = g.shownItem(a, viewer); return s.box ? null : s.id; }
    return b.gone && !b.know.includes(viewer) ? (b.boxed ? null : b.as || b.item) : b.item;
  }
  // Değiştir: eski karta bağlı iddialar onunla gider.
  function swapped(room) {
    const a = room.auction;
    for (const b of [...(room.bets || []), ...reqs(room).filter((r) => r.key === 'bet')]) if (b.n === a.n && b.item === a.item) b.gone = true;
  }
  // Mevkinin puanları açıldı. Form dahil gerçek puan geçerli; zehir, doping, uyum ve jokerler sayılmaz.
  function stageEnd(room) {
    for (const r of reqs(room).filter((x) => x.key === 'bet')) cancel(room, r, 'Puanlar açıldı, cevapsız iddia düştü.');
    const done = [];
    for (const b of room.bets || []) {
      const rating = g.cat(room).byId[b.item].rating;
      const win = (rating >= b.line) === (b.side === 'ust') ? b.by : b.to;
      const lose = win === b.by ? b.to : b.by;
      who(room, win).budget += b.stakes[b.by] + b.stakes[b.to];
      done.push({ by: b.by, to: b.to, side: b.side, line: b.line, item: b.item, rating, win, lose, n: RULES.bet.stake });
      g.note(room, { t: 'bet', by: win, to: lose, item: b.item, line: b.line, rating });
      tell(room, 'bet', { by: win, to: lose, text: say(room, `${itemName(room, b.item)} ${rating} çıktı. {by} iddiayı kazandı, {to} $${RULES.bet.stake} ödedi.`, { by: win, to: lose }) });
    }
    room.bets = [];
    return done;
  }

  // ---------- intikam ve köstebek ----------
  const acts = (room) => (room.log || []).filter((e) => e.t === 'act' && !e.dud && MOLE.includes(e.key));
  const here = (room, id) => { const p = who(room, id); return !!p && !p.left; };
  // Hesabı sorulabilecek saldırılar: imzasız, sana işlemiş, resmen açıklanmamış ve daha önce sorulmamış. Bu maçta yoksa geçen maçtan kalanlar.
  function grievances(room, p) {
    const now = acts(room).filter((e) => victim(e) === p.id && !e.told && !e.avenged && !e.end && here(room, e.by));
    return now.length ? now : (room.old || []).filter((e) => e.to === p.id && !e.avenged && here(room, e.by));
  }
  const sold = (room, id) => [...(room.history || []), room.stage].some((s) => s?.results?.some((r) => r.item === id));
  function complaint(room, e) {
    if (e.old) return `Geçen maç ${e.slot ? `${e.slot} ihalesinde ` : ''}${DONE[e.key][0]}`;
    const it = e.out?.item || (sold(room, e.item) ? e.item : null); // satılmadan kimliği yazılmaz: gizli kutu ya da kılık olabilir
    return `${slotName(room, e.slot)} ihalesinde ${DONE[e.key][0]}${it ? ` (${itemName(room, it)})` : ''}`;
  }
  // Köstebek'in bakacağı saldırı: bitmiş ihalelerde masanın gördüğü son imzasız iş. Süren ihaledekiler sayılmaz, yoksa sahte susturma ele verilirdi.
  // Ayna'dan dönenlerde bir ad zaten yazılmıştır (doğru olmayabilir): başka iş varsa önce o öğrenilir.
  function lead(room, p) {
    const n = room.auction?.n || 0;
    const open = acts(room).filter((e) => e.n < n && e.by !== p.id && !e.told && !room.moles?.some((m) => m.pid === p.id && m.ev === e.id)
      && (e.key !== 'poison' || e.out) && (e.key !== 'grabcard' || e.stole || e.end) && (e.key !== 'force' || e.end || e.target === p.id));
    return open.filter((e) => e.end !== 'mirror').at(-1) || open.at(-1) || null;
  }
  const hurtOf = (e) => victim(e) || (e.key === 'poison' ? e.out?.pid : ['swap', 'towheel'].includes(e.key) ? e.hurt : e.target);
  // Savunmanın tuttuğu ya da çevirdiği saldırıda anlatılan, saldırının ilk hedefidir.
  const about = (room, e, i, stopped) => `${slotName(room, e.slot)} ihalesinde ${say(room, e.end ? stopped : DONE[e.key][i], { to: e.end ? e.target : hurtOf(e) })}`;
  const incident = (room, e) => about(room, e, 1, '{to:e} saldırıldı, savunması tuttu');

  // ---------- ortalığı karıştır ----------
  const handsFor = (room, p) => g.active(room).map((x) => [x.id, g.cardsOf(room, x.id).filter((k, i, l) => !(x.id === p?.id && k === 'mix' && i === l.indexOf('mix')))]).filter(([, h]) => h.length);
  const canMix = (room, p) => handsFor(room, p).length >= 2;
  function mix(room, p) {
    const mine = shake(room, p);
    tell(room, 'mix', { text: `Eller karıştı. ${Object.keys(mine).length} kart sahip değiştirdi.`, mine });
  }
  function shake(room, p) {
    const hands = handsFor(room, p);
    if (hands.length < 2) fail('En az iki kişinin elinde kart olmalı.');
    // Halka: herkes bir kart verir, bir sonrakinden alır; kimse kendi kartını geri almaz.
    let best = null;
    for (let i = 0; i < 60 && best?.cost !== 0; i++) {
      const ring = shuffle(hands).map(([id, h]) => ({ id, card: pick(h) }));
      const moves = ring.map((x, j) => ({ from: x.id, to: ring[(j + 1) % ring.length].id, card: x.card }));
      const cost = moves.filter((m) => g.cardsOf(room, m.to).includes(m.card)).length; // elindekinin ya da verdiğinin aynısı olabildiğince gelmez
      if (!best || cost < best.cost) best = { cost, moves };
    }
    const next = { ...room.cards };
    for (const m of best.moves) { const h = next[m.from].slice(); h.splice(h.indexOf(m.card), 1); next[m.from] = h; }
    for (const m of best.moves) { g.lost(room, m.from, m.card); }
    for (const m of best.moves) { next[m.to] = [...next[m.to], m.card]; room.origin = { ...room.origin, [m.to]: { ...room.origin?.[m.to], [m.card]: m.from } }; }
    room.cards = next;
    g.reopenSteal(room);
    return Object.fromEntries(best.moves.map((m) => [m.from, { gave: m.card, got: best.moves.find((y) => y.to === m.from).card }]));
  }

  // ---------- kart oynama ----------
  const USE = {
    pact: (room, p, a, to) => open(room, p, 'pact', to, { picks: {} }, due(room, p, RULES.pact.lose)),
    trojan(room, p, a, v) {
      const [kind, to] = split(v);
      if (!['hediye', 'tuzak'].includes(kind)) fail('Pakete ne koyacağını seç.');
      return open(room, p, 'trojan', to, { gift: kind === 'hediye' }, RULES.trojan.fine); // para ikisinde de masaya konur, içi buradan anlaşılmaz
    },
    tribute(room, p, a, to) {
      open(room, p, 'tribute', to, { stage: room.stageIndex });
      g.count(room, to);
      room.stage.tribute = [...(room.stage.tribute || []), to];
      return to;
    },
    bet(room, p, a, v) {
      const [side, to] = split(v);
      if (!['ust', 'alt'].includes(side)) fail('Tarafını seç.');
      const veils = a.veils || [];
      return open(room, p, 'bet', to, { side, line: line(room), item: a.item, slot: a.slot, boxed: !!a.boxed, as: veils.at(-1)?.as || null, know: veils.map((x) => x.pid) }, RULES.bet.stake);
    },
    revenge(room, p, a, v) {
      const [id, to] = split(v);
      const ev = grievances(room, p).find((e) => String(e.id) === id);
      if (!ev) fail('Hangi saldırının hesabı, seç.');
      const x = others(room, p).find((y) => y.id === to);
      if (!x) fail('Kimden şüphelendiğini seç.');
      const no = revengeWhy(x);
      if (no) fail(`${x.name}: ${no}.`);
      ev.avenged = true; // doğru da çıksa yanlış da, aynı saldırının hesabı bir kez sorulur
      const right = ev.by === to || ev.hired === to;
      const o = { by: p.id, to };
      if (right) {
        ev.told = ev.told || p.id;
        const r = x.roster.at(-1);
        g.hurt(room, r, RULES.revenge.points);
        g.note(room, { t: 'revenge', ...o, right, item: r.itemId, act: ev.key });
        tell(room, 'revenge', { ...o, right, item: r.itemId, points: RULES.revenge.points, text: say(room, pick(['{by} doğru kapıyı çaldı. Suçlu {to}, ceza', '{by} hesabı kesti. {to} suçluymuş, ceza']), o) + `: ${itemName(room, r.itemId)} ${RULES.revenge.points}.` });
      } else {
        const paid = move(p, x, Math.min(RULES.revenge.fine, spare(room, p)));
        g.note(room, { t: 'revenge', ...o, right, of: ev.by, framed: !!ev.framed && ev.print === to, paid, act: ev.key });
        tell(room, 'revenge', { ...o, right, text: say(room, pick(['Yanlış kişi! {by}, {to:e} özür diledi ve', '{to} masummuş. {by} özür niyetine']), o) + ` $${paid} ödedi.` });
      }
      return to;
    },
    mole(room, p, a, v) {
      const ev = lead(room, p);
      if (!ev || (v != null && String(ev.id) !== String(v))) fail('Masada yeni bir olay var, tekrar bak.');
      room.moles = [...(room.moles || []), { pid: p.id, ev: ev.id }];
      g.note(room, { t: 'mole', by: p.id, to: ev.by, ev: ev.id });
      return null;
    },
    mix: (room, p) => { mix(room, p); return null; },
    bribe(room, p, a, to) {
      open(room, p, 'bribe', to, {}, RULES.bribe.pay);
      g.extend(room, RULES.bribe.think);
      return to;
    },
    hitman(room, p, a, v) {
      const [victim, to] = split(v);
      if (!victims(room, p).some((x) => x.id === victim)) fail('Kim susturulsun, seç.');
      if (victim === to) fail('Tetikçi kendini susturamaz.');
      return open(room, p, 'hitman', to, { victim }, RULES.hitman.pay);
    },
    blackmail(room, p, a, to) {
      open(room, p, 'blackmail', to, { stage: room.stageIndex });
      room.stage.blackmail = [...(room.stage.blackmail || []), to];
      return to;
    },
    versus: (room, p, a, to) => open(room, p, 'versus', to, {}, RULES.versus.stake),
  };
  const OPTIONS = {
    trojan: () => [{ id: 'hediye', label: '🎁 Gerçek hediye' }, { id: 'tuzak', label: '🪤 Tuzak' }],
    bet: (room) => { const n = line(room); return ['ust', 'alt'].map((s) => ({ id: s, label: `${s === 'ust' ? '⬆️' : '⬇️'} ${sideText(n, s)}` })); },
    revenge: (room, p) => grievances(room, p).slice(-6).reverse().map((e) => ({ id: String(e.id), label: complaint(room, e) })),
    hitman: (room, p) => victims(room, p).map((x) => ({ id: x.id, label: x.name })),
    mole: (room, p) => { const e = lead(room, p); return e ? [{ id: String(e.id), label: incident(room, e) }] : []; },
  };

  // ---------- cevap ----------
  // Cevap verecek kişinin düğmeleri. block: basılamıyorsa sebebi.
  function choices(room, r, p) {
    const tied = (n) => (due(room, p, n) == null ? TIED : null);
    if (r.key === 'pact') return r.step === 'sec' ? [{ v: 'bol', label: '🤝 Böl' }, { v: 'cal', label: '🔪 Çal' }] : [{ v: 'evet', label: '🤝 Ortağım', block: tied(RULES.pact.lose) }, { v: 'hayir', label: 'Yok' }];
    if (r.key === 'trojan') return [{ v: 'evet', label: '🎁 Aç', block: tied(RULES.trojan.trap) }, { v: 'hayir', label: 'İstemem' }];
    if (r.key === 'bet') return [{ v: 'evet', label: `Varım $${RULES.bet.stake}`, block: p.budget - (p.fund || 0) < RULES.bet.stake ? 'Paran yetmiyor.' : tied(RULES.bet.stake) }, { v: 'hayir', label: 'Yokum' }];
    if (r.key === 'bribe') {
      const a = room.auction;
      return [{ v: 'evet', label: `💼 Al $${RULES.bribe.pay}, çekil`, block: !g.live(a) || a.n !== r.n || !['open', 'mystery'].includes(a.mode) ? 'Artık olmaz' : a.bidder === p.id ? 'Öndesin' : a.status[p.id] !== 'in' ? 'İhalede değilsin' : null }, { v: 'hayir', label: 'Olmaz' }];
    }
    if (r.key === 'hitman') return [{ v: 'evet', label: `🥷 Yap, $${RULES.hitman.pay}`, block: killWhy(room, p.id, r.victim) }, { v: 'hayir', label: 'Yapmam' }];
    if (r.key === 'versus') return [{ v: 'evet', label: `🌀 Dönsün $${RULES.versus.stake}`, block: p.budget - (p.fund || 0) < RULES.versus.stake ? 'Paran yetmiyor' : tied(RULES.versus.stake) }, { v: 'hayir', label: 'Yokum' }];
    if (r.key === 'blackmail') return [...(spare(room, p) >= RULES.blackmail.pay ? [{ v: 'ode', label: `💵 $${RULES.blackmail.pay} öde` }] : []), { v: 'ac', label: '🃏 Açılsın' }];
    return [...(spare(room, p) >= RULES.tribute.pay ? [{ v: 'ode', label: `💵 $${RULES.tribute.pay} öde` }] : []), { v: 'posta', label: `😤 Posta koy ${RULES.tribute.points}` }];
  }
  const SOLVE = {
    pact(room, r, id, v, auto) {
      if (r.step === 'soru') {
        if (v === 'hayir') return refuse(room, r, auto);
        answered(room, r, id);
        put(room, r, who(room, id), due(room, who(room, id), RULES.pact.lose));
        r.step = 'sec';
        clock(room, r);
        return tell(room, 'ortak', { by: r.by, to: r.to, text: say(room, '{by} ve {to} ortak oldu. Şimdi gizlice seçiyorlar: Böl mü, Çal mı?', r) });
      }
      answered(room, r, id);
      r.picks = { ...r.picks, [id]: v };
      if (auto) r.auto = [...(r.auto || []), id];
      if (waiting(r).length) return 'secret'; // seçtiği, ağ trafiğinden de anlaşılmasın
      const [A, B] = [who(room, r.by), who(room, r.to)];
      const [a, b] = [r.picks[r.by], r.picks[r.to]];
      const P = RULES.pact;
      const lost = { [r.by]: 0, [r.to]: 0, ...r.stakes };
      close(room, r);
      let text;
      let thief = null;
      if (a === 'cal' && b === 'cal') {
        r.stakes = {}; // masadaki para gider
        text = say(room, pick(['{by} de {to} de çaldı.', 'İki ortak, iki hırsız: {by} ve {to}.']), r) + ` Eksi $${lost[r.by]} ve eksi $${lost[r.to]}.`;
      } else {
        refund(room, r);
        if (a === b) {
          for (const p of [A, B]) p.budget += P.both;
          text = (r.auto ? 'Seçmeyen Böl sayıldı, para bölüşüldü.' : say(room, pick(['{by} ve {to} sözünü tuttu.', 'Şaşırtıcı ama gerçek: {by} ve {to} bölüştü.']), r)) + ` İkisine de $${P.both}.`;
        } else {
          thief = a === 'cal' ? r.by : r.to;
          who(room, thief).budget += P.steal;
          const o = { by: thief, to: thief === r.by ? r.to : r.by };
          text = r.auto?.includes(o.to) ? say(room, `{to} seçmedi, Böl sayıldı. {by} ${P.steal} dolara sattı.`, o) : say(room, `{to} dostluğa inandı. {by} ${P.steal} dolara sattı.`, o);
        }
      }
      g.note(room, { t: 'pact', by: r.by, to: r.to, a, b, thief, auto: r.auto || [], lost });
      tell(room, 'pact', { by: r.by, to: r.to, a, b, thief, auto: r.auto || [], text });
    },
    trojan(room, r, id, v, auto) {
      const T = RULES.trojan;
      const [by, to] = [who(room, r.by), who(room, r.to)];
      const ok = v === 'evet';
      close(room, r);
      let paid = 0;
      if (!r.gift && !ok) { paid = r.stakes[by.id]; to.budget += paid; r.stakes = {}; } else refund(room, r);
      if (r.gift && ok) { to.budget += T.gift; by.budget += T.thanks; }
      if (!r.gift && ok) paid = move(to, by, due(room, to, T.trap));
      const text = say(room, r.gift
        ? ok ? pick([`Kutudan $${T.gift} çıktı! {to} sevindi, {by} de $${T.thanks} aldı.`, `Gerçekten hediyeymiş. {to:e} $${T.gift}, {by:e} $${T.thanks}.`]) : pick([`Kutuda $${T.gift} vardı. {to} istemedi.`, `Hediye gerçekti, içinde $${T.gift} vardı. {to} geri çevirdi.`])
        : ok ? pick([`Tuzak! {to:in} cebinden $${paid} çıktı, {by:e} gitti.`, `Kutudan {by} çıktı. {to:den} $${paid} aldı.`]) : pick([`Kutu tuzaktı, {to} yemedi. {by} $${paid} ödedi.`, `{to} kokuyu aldı. Tuzak {by:in} elinde patladı: −$${paid}.`]), r);
      g.note(room, { t: 'trojan', by: r.by, to: r.to, gift: r.gift, ok, paid, auto: !!auto });
      tell(room, 'trojan', { by: r.by, to: r.to, gift: r.gift, ok, paid, text });
    },
    tribute(room, r, id, v, auto) {
      const [by, to] = [who(room, r.by), who(room, r.to)];
      close(room, r);
      const pay = v === 'ode';
      const it = pay ? null : to.roster.at(-1);
      if (pay) move(to, by, RULES.tribute.pay); else g.hurt(room, it, RULES.tribute.points);
      g.note(room, { t: 'tribute', by: r.by, to: r.to, paid: pay ? RULES.tribute.pay : 0, item: it?.itemId || null, auto: !!auto });
      tell(room, 'tribute', { by: r.by, to: r.to, paid: pay, item: it?.itemId || null, points: RULES.tribute.points,
        text: pay ? say(room, `{to} haracını ödedi. {by} $${RULES.tribute.pay} aldı.`, r) : say(room, `{to} posta koydu, faturayı ${itemName(room, it.itemId)} ödedi: ${RULES.tribute.points}.`, r) });
    },
    bet(room, r, id, v, auto) {
      if (v === 'hayir') return refuse(room, r, auto);
      put(room, r, who(room, id), RULES.bet.stake);
      close(room, r);
      const { by, to, side, line: ln, item, slot, boxed, as, know, n, gone, stakes } = r;
      room.bets = [...(room.bets || []), { id: r.id, by, to, side, line: ln, item, slot, boxed, as, know, n, gone: !!gone, stakes }];
      tell(room, 'iddia', { by, to, text: say(room, `İddia kuruldu. {by}: ${sideText(ln, side)}. {to}: ${sideText(ln, side === 'ust' ? 'alt' : 'ust')}. Mevki sonunda belli olur.`, r) });
    },
  };
  Object.assign(SOLVE, {
    bribe(room, r, id, v, auto) {
      if (v === 'hayir') return refuse(room, r, auto);
      close(room, r);
      r.stakes = {};
      const p = who(room, r.to);
      p.budget += RULES.bribe.pay;
      g.note(room, { t: 'bribe', by: r.by, to: r.to, n: r.n, item: room.auction.item, paid: RULES.bribe.pay });
      tell(room, 'bribe', { by: r.by, to: r.to, text: say(room, pick([`{to} $${RULES.bribe.pay} aldı ve ihaleden çekildi. Parayı veren {by}.`, `{to:in} fiyatı belli oldu: $${RULES.bribe.pay}. İhalede artık yok.`, `{by} masaya $${RULES.bribe.pay} koydu, {to} kalktı.`]), r) });
      g.withdraw(room, p);
    },
    hitman(room, r, id, v, auto) {
      if (v === 'hayir') return refuse(room, r, auto);
      close(room, r);
      r.stakes = {};
      const p = who(room, r.to);
      p.budget += RULES.hitman.pay;
      room.hush = [...(room.hush || []), { pid: r.by, n: RULES.hitman.pay }, { pid: r.to, n: -RULES.hitman.pay }];
      g.note(room, { t: 'hitman', by: r.by, to: r.to, victim: r.victim, paid: RULES.hitman.pay });
      tell(room, 'hitman', { by: r.by, to: r.to, only: [r.by, r.to], text: say(room, `Anlaştınız. {to} $${RULES.hitman.pay} aldı, ${name(room, r.victim)} için Sustur yola çıktı.`, r) });
      g.launch(room, p, 'mute', r.victim, { hired: r.by });
    },
    blackmail(room, r, id, v, auto) {
      const [by, to] = [who(room, r.by), who(room, r.to)];
      close(room, r);
      const pay = v === 'ode';
      const keys = pay ? [] : shuffle(g.cardsOf(room, r.to)).slice(0, RULES.blackmail.cards);
      if (pay) move(to, by, RULES.blackmail.pay);
      else if (keys.length) room.known = [...(room.known || []).filter((x) => x.pid !== r.to), { pid: r.to, keys, n: room.seq }]; // o anki hal: sonradan kullanılan buradan anlaşılmaz
      const list = keys.map((k) => `${g.CARDS()[k].icon} ${g.CARDS()[k].name}`).join(' ve ');
      g.note(room, { t: 'blackmail', by: r.by, to: r.to, paid: pay ? RULES.blackmail.pay : 0, keys, auto: !!auto });
      tell(room, 'blackmail', { by: r.by, to: r.to, paid: pay, keys, text: pay ? say(room, pick([`{to} sustursun diye $${RULES.blackmail.pay} ödedi. {by} cebine attı.`, `{to:in} sırrı $${RULES.blackmail.pay} etti. Alan {by}.`]), r) : keys.length ? say(room, `{to} ödemedi, kartları açıldı: ${list}.`, r) : say(room, '{to:in} elinde açılacak kart kalmamış. {by} boşa uğraştı.', r) });
    },
    versus(room, r, id, v, auto) {
      if (v === 'hayir') return refuse(room, r, auto);
      put(room, r, who(room, id), RULES.versus.stake);
      answered(room, r, id);
      // Yarı yarıya, bağımsız çekiliş: kazanan kabul anında belli olur, para çark durunca geçer.
      Object.assign(r, { step: 'cark', win: pick([r.by, r.to]), at: Date.now(), until: Date.now() + RULES.versus.spin / g.SPEED });
      arm(room, r);
      const o = { by: r.win, to: r.win === r.by ? r.to : r.by };
      tell(room, 'versus', { by: r.by, to: r.to, win: r.win, text: say(room, pick([`Çark {by} dedi. {to} $${RULES.versus.stake} ödüyor.`, `{by} kaldı, {to:den} $${RULES.versus.stake} gitti.`, `{to} kaybetti, {by} $${RULES.versus.stake} kaptı.`]), o) });
    },
  });
  function settleSpin(room, r) {
    close(room, r);
    const lose = r.win === r.by ? r.to : r.by;
    who(room, r.win).budget += r.stakes[r.by] + r.stakes[r.to];
    r.stakes = {};
    g.note(room, { t: 'versus', by: r.win, to: lose, asked: r.by, n: RULES.versus.stake });
  }
  // İhale bitti ya da iptal oldu: o ihalenin rüşveti düşer.
  function over(room) {
    const a = room.auction;
    for (const r of reqs(room).filter((x) => x.key === 'bribe' && x.n === a?.n)) cancel(room, r, 'İhale bitti, rüşvet havada kaldı.');
  }
  function reply(room, p, { id, v }) {
    const r = reqs(room).find((x) => x.id === id);
    if (!r || !waiting(r).includes(p.id)) fail('Bu isteğin süresi doldu.');
    const o = choices(room, r, p).find((x) => x.v === v);
    if (!o) fail('Bir seçenek seç.');
    if (o.block) fail(o.block);
    return SOLVE[r.key](room, r, p.id, v, false);
  }
  // Süre doldu. Kopan ya da bu sırada kopup dönen cezalandırılmaz: istek hiç olmamış sayılır.
  function expire(room, r) {
    if (r.step === 'cark') return settleSpin(room, r);
    const left = waiting(r);
    if (left.some((id) => r.off?.includes(id) || !g.isOn(room, who(room, id)))) return cancel(room, r, say(room, `{to:in} bağlantısı koptu.`, { to: left.find((id) => r.off?.includes(id) || !g.isOn(room, who(room, id))) }));
    for (const id of left) {
      const can = choices(room, r, who(room, id)).filter((o) => !o.block).map((o) => o.v);
      if (r.key === 'trojan' && !can.includes('evet')) return cancel(room, r, 'Paket açılamadı.'); // kabul edemeyecek durumdaydı
      if (['bribe', 'hitman'].includes(r.key) && !can.includes('evet')) return cancel(room, r, 'Fırsat kaçtı.');
      SOLVE[r.key](room, r, id, r.step === 'sec' ? 'bol' : ['tribute', 'blackmail'].includes(r.key) ? can[0] : 'hayir', true);
    }
  }
  function presence(room) {
    for (const r of reqs(room)) for (const id of waiting(r)) if (!g.isOn(room, who(room, id)) && !r.off?.includes(id)) r.off = [...(r.off || []), id];
  }
  // Oyuncu ayrıldı: istekleri ve iddiaları düşer, kalanın parası geri döner.
  function gone(room, p) {
    for (const r of reqs(room).filter((x) => x.by === p.id || x.to === p.id)) cancel(room, r, `${p.name} masadan kalktı.`);
    for (const b of (room.bets || []).filter((x) => x.by === p.id || x.to === p.id)) refund(room, b);
    room.bets = (room.bets || []).filter((x) => x.by !== p.id && x.to !== p.id);
  }
  // İhaleler bitti: açık istek kalmaz (oda sahibi, istek sürerken son mevkiyi geçemez; bu sadece emniyet).
  const flush = (room) => { for (const r of reqs(room).slice()) cancel(room, r, 'İhaleler bitti.'); };

  // Köstebek'in öğrendiğini herkese resmen açıklamak. Maç bitene kadar, bir kez.
  function expose(room, p, { id }) {
    const m = room.moles?.find((x) => x.pid === p.id && x.ev === id);
    const e = m && room.log.find((x) => x.id === id);
    if (!e) fail('Açıklayacak bir bilgin yok.');
    if (['lobby', 'prep', 'final'].includes(room.phase)) fail('Maç bitti, gerçekler zaten açılıyor.');
    if (e.told) fail('Bu zaten açıklandı.');
    e.told = p.id;
    const n = room.log.find((x) => x.t === 'mole' && x.by === p.id && x.ev === id);
    if (n) n.told = true;
    tell(room, 'ifsa', { by: p.id, to: e.by, text: `Resmen açıklandı. ${about(room, e, 2, '{to:e} saldıran')}: ${name(room, e.by)}.` });
  }

  // Herkese bu sınıftan bir kart: { kişi: { got } }. Eldekinin aynısı ve bu maçta gelen Masa kartı olabildiğince gelmez.
  function hand(room, cls) {
    const pool = g.cardPool(room).filter((k) => g.CARDS()[k].cls === cls);
    const given = {};
    const mine = {};
    for (const p of shuffle(g.active(room))) {
      const had = room.hadMasa?.[p.id] || [];
      const rank = (k) => g.cardsOf(room, p.id).includes(k) * 100 + had.includes(k) * 10 + (given[k] || 0);
      const k = shuffle(pool).sort((x, y) => rank(x) - rank(y))[0];
      if (!k) continue;
      given[k] = (given[k] || 0) + 1;
      room.cards = { ...room.cards, [p.id]: [...g.cardsOf(room, p.id), k] };
      if (cls === 'masa') room.hadMasa = { ...room.hadMasa, [p.id]: [...had, k] };
      mine[p.id] = { got: k };
    }
    return mine;
  }
  // Kaos: belli mevkilerin sonunda herkese kart. cls: gelen sınıf.
  function drop(room, cls, done) {
    const mine = hand(room, cls);
    if (Object.keys(mine).length) tell(room, 'bonus', { cls, text: `${done}. ${g.cat(room).slotWord || 'mevki'} bitti. Herkese bir ${cls === 'masa' ? 'Masa' : 'Kazık'} kartı daha!`, mine });
  }

  // ---------- kriz ve sessizlik olayları (kaos.js) ----------
  // İki kişilik Ortaklık: kart harcanmadan, doğrudan gizli seçimle başlar. Kurallar karttakiyle aynıdır.
  const free = (room) => g.active(room).filter((p) => g.isOn(room, p) && !reqOf(room, p.id));
  function duo(room) {
    const [a, b] = shuffle(free(room));
    room.reqId = (room.reqId || 0) + 1;
    const r = { id: room.reqId, key: 'pact', by: a.id, to: b.id, step: 'sec', n: room.auction?.n || room.seq, stakes: {}, picks: {}, event: true };
    for (const p of [a, b]) put(room, r, p, due(room, p, RULES.pact.lose) || 0);
    room.reqs = [...reqs(room), r];
    clock(room, r);
    return say(room, '{by} ve {to} zorla ortak oldu. Gizlice seçin: Böl mü, Çal mı?', r);
  }
  // Biten ihalelerdeki imzasız bir saldırının faili resmen açıklanır.
  const secrets = (room) => acts(room).filter((e) => !e.told && !(g.live(room.auction) && e.n === room.auction.n) && here(room, e.by) && (e.key !== 'poison' || e.out) && (e.key !== 'grabcard' || e.stole || e.end) && (e.key !== 'force' || e.end));
  function leak(room) {
    const l = secrets(room);
    const e = pick(l.some((x) => x.end !== 'mirror') ? l.filter((x) => x.end !== 'mirror') : l);
    e.told = 'masa';
    return `${about(room, e, 2, '{to:e} saldıran')}: ${name(room, e.by)}.`;
  }

  // Maçın ortasında herkese bir Masa kartı daha: sadece uzun açık artırmada, bir kez.
  function bonus(room) {
    if (g.kaos(room) || room.bonus || room.settings.fast || (room.settings.mode || 'auction') !== 'auction') return;
    const ps = g.active(room);
    if (!Object.keys(room.cards || {}).length || ps.reduce((n, p) => n + p.roster.length, 0) * 2 < g.rosterSize(room) * ps.length) return;
    room.bonus = true;
    const mine = hand(room, 'masa');
    tell(room, 'bonus', { text: 'Maçın yarısı bitti. Herkese bir Masa kartı daha!', mine });
  }

  // ---------- görünüm ----------
  // Herkese: kim kimden cevap bekliyor, kurulu iddialar, duyurular. Sadece sahibine: cevap düğmeleri, Köstebek'in öğrendiği, karışan kartlar.
  function view(room, pid) {
    const p = who(room, pid);
    const r = p && !p.left && reqs(room).find((x) => waiting(x).includes(pid));
    const brief = (b) => { const id = betItem(room, b, pid); return { by: b.by, to: b.to, line: b.line, side: b.side, item: id ? itemName(room, id) : 'Gizli kutu' }; };
    return {
      ask: r ? {
        id: r.id, key: r.key, step: r.step, from: r.by === pid ? r.to : r.by, until: r.until, options: choices(room, r, p),
        ...(r.key === 'bet' && { ...brief(r), text: `${betItem(room, r, pid) ? itemName(room, betItem(room, r, pid)) : 'Gizli kutu'}: ${sideText(r.line, r.side)}` }),
        ...(r.key === 'hitman' && { victim: r.victim }),
        ...(r.event && { event: true }),
        ...(r.key === 'tribute' && { last: itemName(room, p.roster.at(-1).itemId) }),
      } : null,
      open: reqs(room).filter((x) => x.key !== 'hitman' || [x.by, x.to].includes(pid)).map((x) => ({ id: x.id, key: x.key, by: x.by, to: x.to, step: x.step })),
      bets: (room.bets || []).map(brief),
      picked: (p && reqs(room).find((x) => x.step === 'sec' && x.picks[pid])?.picks[pid]) || null,
      moles: p ? (room.moles || []).filter((m) => m.pid === pid).map((m) => { const e = room.log.find((x) => x.id === m.ev); return e && { id: e.id, text: incident(room, e), by: e.by, told: !!e.told }; }).filter(Boolean) : [],
      known: (room.known || []).filter((x) => room.seq - x.n < RULES.blackmail.show).map(({ pid: id, keys }) => ({ pid: id, keys })),
      news: (room.news || []).filter((x) => !x.only || x.only.includes(pid)).map(({ mine, only, ...x }) => ({ ...x, item: x.item ? itemName(room, x.item) : undefined, mine: mine?.[pid] || null })),
    };
  }
  // Sunucu yeniden başladı: süren isteklerin sayacı kaldığı yerden döner.
  function resume(room) {
    for (const r of reqs(room)) { r.until = Math.max(r.until, Date.now() + 1000); arm(room, r); }
  }

  return { spare, targets, barred, block, use: USE, options: OPTIONS, reply, expose, presence, gone, flush, stageEnd, swapped, bonus, hand, drop, over, duo, leak, shake, tell, canMix: (room) => canMix(room, null), canDuo: (room) => free(room).length >= 2, canLeak: (room) => g.active(room).length >= 3 && secrets(room).length > 0, view, resume, reqOf, waiting, line, choices, busyFor: (room, id) => { const r = reqs(room).find((x) => waiting(x).includes(id)); return r ? r.at : null; } };
};
Object.assign(module.exports, { RULES });
