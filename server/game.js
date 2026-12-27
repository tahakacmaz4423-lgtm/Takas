// Oyun mantığı: oda, açık artırma, pas, çark, koruma, takas, joker, sonuç.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { getCategory } = require('./db');
const bots = require('./bots');
const makeCards = require('./cards');
const makeEffects = require('./etki');
const makeTable = require('./masa');
const facts = require('./facts');
const draws = require('./cekilis');
const makeChaos = require('./kaos');

const SAVE_FILE = process.env.TAKAS_SAVE || path.join(__dirname, '..', 'data', 'rooms.json');
const COLORS = ['#ff5a36', '#2f80ff', '#ffc21a', '#b45cff'];
const MAX_PLAYERS = 4;
// Takım uyumu (kimya): aynı kulüpten 2 oyuncu +1, 3+ oyuncu +2; aynı ülkeden 3 oyuncu +1, 4+ oyuncu +2.
// Oyuncu başına en fazla +3. Kulüp ve ülke, kategorinin ilk iki bilgi alanıdır. "Efsane"/"Serbest" kulüp sayılmaz.
const CHEM_SKIP = new Set(['Efsane', 'Serbest']);
const CHEM_MAX = 3;
// Kapalı zarf: açık artırmaların yaklaşık bu yüzdesi gizli teklifle yapılır (oyunun ilk iki oyuncusu hariç).
const SEALED_CHANCE = 18;
// Sadece test: tek numaralı mevkilerin her uygun ihalesi kapalı zarf olur (şansa kalan bir şey test edilemez).
const SEALED_SURE = !!process.env.TAKAS_SEALED;
// Gizli kutu: açık artırmaların yaklaşık bu yüzdesinde ne çıktığı satılana kadar görünmez.
const MYSTERY_CHANCE = 12;
const MYSTERY_REVERSE = 20; // ters artırmada zarf ve düello olmadığı için gizli kutu daha sık
// Tepkiler (emoji ve laf sokma): istemcideki listenin uzunluğu ve kişi başı en sık gönderme aralığı.
const REACTION_COUNT = 14;
const REACTION_GAP = 700;
// Sezon tablosu: oyun sonunda 1. olana 3 puan, 2. olana 1 puan.
const SEASON_POINTS = [3, 1];
// Ekstralar: oda sahibi lobide açıp kapatır.
// Ceza çarkı şimdilik kapalı (yeniden tasarlanacak): kodu ve testi duruyor, TAKAS_PENALTY=1 ile açılır.
const PENALTY_ON = process.env.TAKAS_PENALTY === '1';
const EXTRAS = ['stars', 'duel', 'form', 'spy', 'loan', 'crisis', 'cards', ...(PENALTY_ON ? ['penalty'] : [])];
const FORM_MAX = 3; // form: reytingler her oyunda gizlice en fazla bu kadar oynar
const SPY_COUNT = 3; // casus: oyun başına hak ve her bakışın bedeli
const SPY_COST = 10;
const MOOD_MS = 4000; // casusla bakanın yüz seçme süresi
const LOAN = { limit: 5, amount: 20, cost: 0.5 }; // tefeci: bütçe limit ya da altındayken bir kez; finalde ortalamadan düşer
const GUESS_PRIZE = 1;
const STAR = { min: 90, bonus: Number(process.env.TAKAS_STAR) || 6 }; // kadro gücü: finalde min ve üstü her kayıt bu kadar fazla sayılır
// Düello: iki kişi art arda bu kadar teklif verip bütçenin bu payını geçince kalanlar son tekliflerini gizli yazar.
// Ters artırma modu: fiyat bütçenin start payından $1'e iner, ilk basan o fiyata alır. Düşüş süresi teklif süresi ayarıdır.
const REVERSE = { start: 0.4, alone: 10, lead: 1500, hold: 1200 };
const DUEL = { bids: 6, share: 0.12, max: 3, ms: 12000 };
const CRISIS_CHANCE = 30;
const CRISIS_MS = 7000;
// Kriz kartları: mevki başlarken çıkar. apply bütçeleri değiştirir, diğer alanlar o mevkinin kuralını değiştirir.
const CRISES = {
  tax: { icon: '🏛️', title: 'Vergi geldi', text: 'En zengin $15 vergi öder.', apply: (ps) => { const m = Math.max(...ps.map((p) => p.budget)); return ps.filter((p) => p.budget === m).map((p) => [p, -Math.min(15, p.budget)]); } },
  aid: { icon: '🤲', title: 'Devlet yardımı', text: 'En fakir $15 destek alır.', apply: (ps) => { const m = Math.min(...ps.map((p) => p.budget)); return ps.filter((p) => p.budget === m).map((p) => [p, 15]); } },
  robin: { icon: '🏹', title: 'Robin Hood', text: 'En zenginden $10 alınır, en fakire verilir.', apply: (ps) => { const s = shuffle(ps).sort((a, b) => b.budget - a.budget); const n = Math.min(10, s[0].budget); return s[0].budget > s.at(-1).budget ? [[s[0], -n], [s.at(-1), n]] : []; } },
  bonus: { icon: '💵', title: 'Prim yağmuru', text: 'Herkese $10 prim.', apply: (ps) => ps.map((p) => [p, 10]) },
  thief: { icon: '🦹', title: 'Soygun', text: 'Rastgele birinin kasasından $10 çalındı.', apply: (ps) => { const p = pick(ps); return [[p, -Math.min(10, p.budget)]]; } },
  nopass: { icon: '🚫', title: 'Pas yasak', text: 'Bu turda kimsenin pas hakkı yok. İstemeyen çarka girer.', nopass: true },
  blind: { icon: '🎁', title: 'Kör pazar', text: 'Bu turda herkes gizli kutuya teklif verir.', mode: 'mystery' },
  envelope: { icon: '📩', title: 'Zarf günü', text: 'Bu turun bütün teklifleri kapalı zarfla.', mode: 'sealed' },
  panic: { icon: '⏱️', title: 'Panik', text: 'Bu turda süre yarıya indi.', speed: 0.5 },
};
// Ceza çarkı: kimse yazmadıysa ya da az yazıldıysa bunlarla tamamlanır.
const PENALTIES = ['Herkese çay ya da kahve getir', 'Masanın seçtiği şarkıyı söyle', '10 şınav çek', '3 dakika sadece soru sorarak konuş', 'Kazananı 1 dakika öv', 'Sıradaki oyunda ilk 3 turda konuşma', 'En utanç verici anını anlat', 'Kazananın taklidini yap'];
const PENALTY_MIN = 4;
const JOKER_COUNT = 2; // her oyuncuya rastgele gelen joker sayısı
// Joker türleri. target: own = kendi oyuncun, enemy = rakibin oyuncusu, steal = rakiple zorla takas,
// line = bir hattın tamamı (kategori dizilişinden: 0 hücum, 1 orta saha, 2+ savunma).
const JOKERS = {
  boost: { name: '+10 reyting', desc: 'Seçtiğin oyuncunun reytingi 10 artar.', target: 'own', amount: 10 },
  reroll: { name: 'Ücretsiz iade', desc: 'Seçtiğin oyuncu gider, yerine aynı mevkiden rastgele biri gelir. İyi de olabilir, kötü de.', target: 'own' },
  sabotage: { name: 'Sabotaj', desc: 'Rakibinin seçtiğin oyuncusunun reytingi 8 düşer.', target: 'enemy', amount: -8 },
  steal: { name: 'Hırsız', desc: 'Rakibin bir oyuncusunu, aynı mevkideki bir oyuncunla zorla takas edersin. Koruma işe yaramaz.', target: 'steal' },
  attack: { name: 'Hücum hattı', desc: 'Hücumdaki bütün oyuncularına +3.', target: 'line', rows: [0], amount: 3 },
  midfield: { name: 'Orta saha motoru', desc: 'Orta sahadaki bütün oyuncularına +3.', target: 'line', rows: [1], amount: 3 },
  defense: { name: 'Savunma duvarı', desc: 'Kaleci ve defanstaki bütün oyuncularına +2.', target: 'line', rows: [2, 3, 4], amount: 2 },
};
// İhale kartları (jokerler ve blöfler): tanımları, sınıfları ve başlangıç eli (DEAL) cards.js içinde. İkisinden de bu kadar gelir.
const CARD_COUNT = 3;
const { RULES: CARD, CLASSES } = makeCards;
// Oyun tarzı: Kaos (varsayılan) ya da Klasik. Eski kayıtlarda alan yoktur, onlar Klasik sayılır.
const STYLES = ['kaos', 'klasik'];
const kaos = (room) => K.on(room);
const dealOf = (room) => (kaos(room) ? makeCards.DEAL_KAOS : makeCards.DEAL);
// Kart hazırlığı: ilk ihaleden önce herkes elini görür, bir kartını aynı sınıftan başka bir kartla değiştirebilir.
const PREP_MS = 15000;
// YALAN: öndeki teklifin blöf olduğunu söyleme hakkı. Sonucu ihale bitince açıklanır, haklıysa blöfçüden win alır, yanılırsa lose öder.
const LIAR = { count: 2, win: 6, lose: 2, rounds: ['open', 'mystery'] };
const POISON = CARD.poison;
// Parmak izi: imzasız işlerin yaklaşık bu yüzdesi yapanın adını gerçekten bırakır. İftira aynı izi hep sahte adla bırakır.
const PRINT_CHANCE = 20;
// Gecenin Gerçekleri: önce gizli oylama (herkes oy verince erken biter), sonra olaylar tek tek açılır.
// Oda sahibi dokunmazsa kendiliğinden ilerler; bağlantısı kopan kimseyi bekletmez.
// Oy süresi, bağlı herkesin telefonunda skor gösterisi bitince başlar (seen); gösteri en fazla show kadar beklenir.
const TRUTH = { vote: 15000, show: 20000, fact: 14000 };
// Kart ihalesi: arada bir oyuncu yerine joker ya da blöf satılır. chance: her ihaleden önceki yüzde; gap: en az bu kadar ihale arayla.
const LOT = { chance: 14, gap: 5, max: 4, fastGap: 3, fastMax: 2, bluff: 40, start: 0.2 };
const CARD_NOT = { sealed: 'Kapalı zarfta kullanılamaz.', duel: 'Düelloda kullanılamaz.', reverse: 'Ters artırmada kullanılamaz.' };
// Testlerde beklemeleri kısaltmak için (TAKAS_SPEED=50 gibi).
const SPEED = Math.max(1, Number(process.env.TAKAS_SPEED) || 1);

const rooms = new Map();
const timers = new Map();
let onChange = () => {};
let onReact = () => {};
let onlineIn = () => null; // odada bağlı olanlar (Set); null: bilinmiyor, herkes bağlı sayılır

const rnd = (n) => crypto.randomInt(n);
const pick = (arr) => arr[rnd(arr.length)];
function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = rnd(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

class GameError extends Error {}
const fail = (msg) => {
  throw new GameError(msg);
};

// ---------- yardımcılar ----------
// Kategori, odanın ayarına göre: hızlı modda az slot, form açıksa oyuna özel reytingler.
const catCache = new WeakMap();
function cat(room) {
  const base = getCategory(room.categoryId);
  const fast = !!room.settings?.fast;
  if (!base || (!fast && !room.form)) return base;
  const hit = catCache.get(room);
  if (hit && hit.base === base && hit.fast === fast && hit.form === room.form) return hit.c;
  const c = { ...base };
  if (fast) {
    c.slots = base.slots.filter((s) => base.fast.includes(s.key)).map((s) => ({ ...s, count: 1 }));
    // Boş hat silinmez, sırası korunur: hat jokerleri satır numarasına bakar.
    if (base.layout) c.layout = base.layout.map((row) => [...new Set(row)].filter((k) => base.fast.includes(k)));
  }
  if (room.form) {
    c.items = base.items.map((it) => { const f = room.form[it.id] || 0; return { ...it, rating: Math.max(40, Math.min(99, it.rating + f)), form: f }; });
    c.byId = Object.fromEntries(c.items.map((it) => [it.id, it]));
  }
  catCache.set(room, { base, fast, form: room.form, c });
  return c;
}
const extra = (room, k) => EXTRAS.includes(k) && room.settings.extras?.[k] !== false;
const crisisNow = (room) => (room.crisis?.stage === room.stageIndex ? CRISES[room.crisis.id] : null);
const bidMs = (room) => room.settings.bidTime * 1000 * (crisisNow(room)?.speed || 1);
const curSlot = (room) => cat(room).slots[room.stageIndex];
const player = (room, pid) => room.players.find((p) => p.id === pid);
const active = (room) => room.players.filter((p) => !p.left);
const isOn = (room, p) => !!p.bot || (onlineIn(room)?.has(p.id) ?? true);
const need = (room, p, slot) => slot.count - p.roster.filter((r) => r.slot === slot.key).length;
const owned = (room) => new Set(room.players.flatMap((p) => p.roster.map((r) => r.itemId)));
// Pas hakkı bitmişse "istemiyorum" çarka girer.
const passState = (room, id) => (room.stage.passes[id] > 0 ? 'passed' : 'refused');

// ---------- ihale kartları ----------
// Bu odada çıkabilecek kartlar.
function cardPool(room) {
  const round = room.settings.mode === 'reverse' ? 'reverse' : 'open';
  return Object.keys(CARDS).filter((k) => CARDS[k].rounds.includes(round) && (kaos(room) ? k !== 'ifra' : !CARDS[k].kaos) && room.players.length >= (CARDS[k].min || 2) && (k !== 'fspy' || extra(room, 'spy')) && (!CARDS[k].ok || CARDS[k].ok(cat(room))));
}
// Herkese oyun tarzının dağıtım tablosuna (dealOf) göre kart. Aynı oyunda kartlar olabildiğince farklı kişilere gider; son iki oyunda gelen kart en sona kalır.
function dealCards(room) {
  room.cards = {};
  if (!extra(room, 'cards') || room.settings.mode === 'draft') return;
  const keys = cardPool(room);
  const old = room.dealt || {};
  const recent = (p) => (old[p.id] || []).flat();
  const hands = Object.fromEntries(room.players.map((p) => [p.id, []]));
  for (const { from, n } of dealOf(room)) {
    const own = keys.filter((k) => from.includes(CARDS[k].cls));
    const bluff = from.includes('blof');
    // Rastgele birkaç dağıtımdan tekrarı en az olan seçilir: ilkin ilk oyuncuya bakan dağıtım sonuncuyu köşeye sıkıştırabilir.
    let best = null;
    for (let i = 0; i < 40 && best?.cost !== 0; i++) {
      const given = {};
      let cost = 0;
      const got = {};
      for (const p of shuffle(room.players)) {
        const rank = (k) => recent(p).includes(k) * 100 + (given[k] || 0);
        const free = (list) => shuffle(list.filter((k) => !hands[p.id].includes(k))).sort((x, y) => rank(x) - rank(y));
        const picks = free(own).slice(0, n);
        // Bu modda sınıfta yeterli kart yoksa aynı türden (joker ya da blöf) başka bir kart gelir.
        if (picks.length < n) picks.push(...free(keys.filter((k) => !!CARDS[k].bluff === bluff && !own.includes(k))).slice(0, n - picks.length));
        for (const k of picks) { cost += rank(k); given[k] = (given[k] || 0) + 1; }
        got[p.id] = picks;
      }
      if (!best || cost < best.cost) best = { cost, got };
    }
    for (const p of room.players) hands[p.id].push(...best.got[p.id]);
  }
  room.cards = hands;
  room.hadMasa = Object.fromEntries(room.players.map((p) => [p.id, hands[p.id].filter((k) => CARDS[k].cls === 'masa')]));
  room.dealt = Object.fromEntries(room.players.map((p) => [p.id, [hands[p.id].slice(), ...(old[p.id] || [])].slice(0, 2)]));
}
// Kart hazırlığında bu kartın yerine gelebilecekler. Rakiplerin eline göre elenmez: "alternatif yok" demek onların kartını ele verirdi.
// Sınıfta başka kart yoksa (Bilgi'de sadece Dürbün var) aynı dağıtım satırındaki sınıflara bakılır.
function swapOptions(room, p, key) {
  const free = cardPool(room).filter((k) => !cardsOf(room, p.id).includes(k));
  const same = free.filter((k) => CARDS[k].cls === CARDS[key].cls);
  return same.length ? same : free.filter((k) => dealOf(room).find((d) => d.from.includes(CARDS[key].cls)).from.includes(CARDS[k].cls));
}
const cardsOf = (room, pid) => room.cards?.[pid] || [];
// Bu ihaleden sonra aynı mevkide kesin gelecek kayıt; mevki bitiyorsa null.
function nextUp(room) {
  const slot = curSlot(room);
  const left = active(room).reduce((s, p) => s + Math.max(0, need(room, p, slot)), 0);
  return left > 1 && room.peek?.slot === slot.key && !owned(room).has(room.peek.item) ? room.peek.item : null;
}

// Blöfler: viewer'ın (null = TV) ekranında görünen değerler. Teklif bitince hepsi gerçeğe döner.
const live = (a) => a?.state === 'bidding';
function shownHigh(a, viewer) {
  const b = live(a) ? a.bids.at(-1) : null;
  return b?.shown != null && b.pid !== viewer ? b.shown : a.high; // şişirilmiş teklif
}
const shownBid = (a, b, viewer) => (live(a) && b.shown != null && b.pid !== viewer ? b.shown : b.amount);
// Ters artırmada kimin istemediği gizli kalır; yoksa son kalan $1'i bekler.
function shownStatus(a, id, viewer) {
  const st = a.status[id];
  if (id === viewer || !live(a)) return st;
  if (a.mode === 'reverse') return a.muted?.includes(id) ? 'muted' : 'in';
  return st === 'in' && a.fakePass?.[id] ? a.fakePass[id] : st;
}
// Sahte casus: { pid: bakmış görünen, by: kartı kullanan, mood }. gone: Değiştir ile kart değişti; bakış silinir ama görünen para ve hak geri gelmez.
const fakeSpy = (a, id) => !!a.fakeSpies?.some((x) => x.pid === id && !x.gone) && !a.spies.includes(id);
const spyDebt = (a, id) => (a.fakeSpies || []).filter((x) => x.pid === id && (x.gone || !a.spies.includes(id))).length;
const spyShown = (a, p, viewer) => p.spyLeft - (live(a) && p.id !== viewer ? spyDebt(a, p.id) : 0);
// Rakiplere göre şu an casus gönderebilecek olanlar (kartı kullanan dahil).
const spyFaces = (room, p) => { const a = room.auction; return active(room).filter((x) => shownStatus(a, x.id, p.id) === 'in' && !a.spies.includes(x.id) && !fakeSpy(a, x.id) && spyShown(a, x, null) >= 1 && shownBudget(room, x, p.id) >= SPY_COST); };
// Casus gönderenin yüzü: gerçekte bakan seçer (seçmezse rastgele), sahtesinde kartı kullanan seçmiştir. Çıkış zamanından ayırt edilemesin diye
// sahtesi bazen tam süre sonunda, bazen daha önce görünür.
function askMood(room, pid, mood = null) {
  const a = room.auction;
  if (a.moods?.[pid] || a.asks?.[pid]) return;
  const ms = (mood || player(room, pid).bot) && rnd(100) >= 40 ? 1200 + rnd(MOOD_MS - 1200) : MOOD_MS;
  const ask = { mood, until: Date.now() + ms / SPEED };
  a.asks = { ...a.asks, [pid]: ask };
  later(room, `mood:${pid}`, ms, () => { if (a.asks?.[pid] === ask) setMood(a, pid, mood || pick(['iyi', 'kotu'])); });
}
const looked = (a, id) => { if (!a.looks?.includes(id)) a.looks = [...(a.looks || []), id]; }; // herkesin gördüğü sıra
function setMood(a, pid, mood) {
  a.asks = { ...a.asks };
  delete a.asks[pid];
  a.moods = { ...a.moods, [pid]: mood };
}
function shownBudget(room, p, viewer) {
  const a = room.phase === 'auction' && room.auction;
  if (p.id === viewer) return p.budget;
  // Kiralık katil'in parası rakiplere mevki sonunda işlenir: rakamın oynaması iki kişiyi ele verirdi.
  const hush = (room.hush || []).reduce((s, x) => s + (x.pid === p.id ? x.n : 0), 0) + (room.reqs || []).reduce((s, r) => s + (r.key === 'hitman' ? r.stakes[p.id] || 0 : 0), 0);
  if (hush) p = { ...p, budget: Math.max(0, p.budget + hush) };
  // Sahte bütçe ihaleler arasında da sürer; harcadıkça gerçek parayla birlikte düşer.
  const c = room.cash?.[p.id];
  const n = c?.on ? Math.max(Math.min(3, p.budget), Math.min(Math.max(room.settings.budget, p.budget), p.budget + c.off)) : p.budget;
  if (!live(a)) return n;
  const m = Math.max(0, n - spyDebt(a, p.id) * SPY_COST);
  return a.bidder === p.id ? Math.max(m, shownHigh(a, viewer) * (a.coin?.includes(p.id) ? 2 : 1)) : m;
}
// Satıştaki kayıt bu kişiye ne görünüyor: { id, box }. Kılığı kuran gerçeği görür.
function shownItem(a, viewer) {
  const veils = a.veils || [];
  if (!live(a) || veils.some((v) => v.pid === viewer)) return { id: a.item };
  if (a.boxed) return { box: true };
  return { id: veils.at(-1)?.as || a.item };
}

// Teklif edebileceği en yüksek tutar: Yazı tura açıksa parasının yarısı.
const capOf = (a, p, budget = p.budget) => (a?.coin?.includes(p.id) ? Math.floor(budget / 2) : budget);
const overCap = (a, p) => (a.coin?.includes(p.id) ? `🎰 Yazı turada en fazla $${capOf(a, p)} verebilirsin.` : 'Bütçen yetmiyor.');
function coinBlock(room, p, a) {
  const half = Math.floor(p.budget / 2);
  if (half < 1) return 'Paran çok az.';
  if ((a.bidder === p.id ? shownHigh(a, null) : a.sealed?.[p.id] || 0) > half) return `Şu anki teklifin paranın yarısından ($${half}) fazla.`;
  return a.mode !== 'reverse' && a.bidder !== p.id && !isBlind(a, p.id) && shownHigh(a, p.id) >= half ? `Fiyat paranın yarısını ($${half}) geçti.` : null;
}
const rosterSize = (room) => cat(room).slots.reduce((s, x) => s + x.count, 0);
const loot = (room, p, id) => cardsOf(room, id).filter((k) => !cardsOf(room, p.id).includes(k));
// Öndekinden başka, herkese göre hâlâ yarışan rakip var mı? Yoksa çekilmek ihaleyi bitirir; sahte pas da bitmeyen ihaleyle ele verirdi.
const lastRival = (a, id) => !Object.keys(a.status).some((x) => x !== id && x !== a.bidder && shownStatus(a, x, null) === 'in');
// Sahte teklifin çıkabileceği tutarlar: gerçeği düello başlatacak tutar çıkarılır, başlamayan düello blöfü belli ederdi.
function fakeSteps(room, p) {
  const a = room.auction;
  const high = shownHigh(a, p.id);
  const [lo, hi] = CARD.fake;
  const out = [];
  for (let n = lo; n <= hi; n++) if (capOf(a, p) >= high + n && !duelRival(room, [...a.bids, { pid: p.id }], high + n, p.id)) out.push(n);
  return out;
}
// Panzehir: satıştaki kartın zehrini ya da kendi kadrondaki bir kartın eksilerini siler. Satıştaki temizse boşa gider;
// ne yapan ne de rakipler satılana kadar bilir.
function cure(room, p, id) {
  const a = room.auction;
  const c = cat(room).byId;
  if (id === 'sale') {
    const poison = (room.log || []).filter((e) => e.t === 'act' && e.key === 'poison' && e.n === a.n && !e.cured);
    const fake = (room.log || []).filter((e) => e.t === 'needle' && e.n === a.n && !e.cured);
    for (const e of [...poison, ...fake]) e.cured = p.id;
    a.cures = [...(a.cures || []), { by: p.id, worked: !!a.poison }];
    note(room, { t: 'cure', n: a.n, by: p.id, item: a.item, worked: !!a.poison, poisons: poison.map((e) => e.by), needles: fake.map((e) => e.by) });
    a.poison = null;
    return 'sale';
  }
  const r = p.roster.find((x) => x.itemId === id && x.bad < 0);
  if (!r) fail('Neyi temizleyeceğini seç.');
  const left = (room.poisoned?.[id] || 0) - r.bad;
  room.poisoned = { ...room.poisoned, [id]: left };
  if (!left) delete room.poisoned[id];
  r.boost -= r.bad;
  note(room, { t: 'cure', n: a.n, by: p.id, item: id, own: true, points: -r.bad, name: c[id].name });
  delete r.bad;
  return id;
}

// ---------- gizli olay kaydı ----------
// Maçta gerçekten olanlar. Sadece sunucuda durur; maç bitince Gecenin Gerçekleri bundan yazılır.
// Çarkın kime çıktığı ve geliştirici modu bilerek kaydedilmez.
const note = (room, e) => { e.id = room.logId = (room.logId || 0) + 1; (room.log = room.log || []).push(e); return e; };
// İmzasız işin parmak izi: { pid, framed } ya da null. İftira hazırsa iz kesin olarak seçilen kişinindir.
// Hedefin kendisi suçlanamayacağı için iftira o zaman bir sonraki işi bekler.
function printFor(room, pid, target, real = true) {
  const f = room.frames?.[pid];
  const p = f && player(room, f);
  if (p && !p.left && f !== target) return { pid: f, framed: true };
  return real && rnd(100) < PRINT_CHANCE ? { pid, framed: false } : null;
}
const useFrame = (room, pid, print) => { if (print?.framed) { room.frames = { ...room.frames }; delete room.frames[pid]; } };
// Susturulmuş görünen: rakiplere gerçek susturmayla aynı kayıt gider. Kendi izi olamaz, iftirası varsa o kullanılır.
function fakeMute(room, p) {
  const a = room.auction;
  const print = printFor(room, p.id, p.id, false);
  useFrame(room, p.id, print);
  a.cards = [...(a.cards || []), { pid: p.id, key: 'mute', target: p.id, print: print?.pid || null, fake: true }];
  if (print) note(room, { t: 'frame', n: a.n, by: p.id, framed: print.pid, key: 'fpass' });
}
// İhale kapanırken bir kez: hiç teklif verilmediği için boşta kalan Şişirme ele döner, blöflerin sonucu kaydedilir.
function closeBluffs(room) {
  const a = room.auction;
  if (!a || a.lot || a.closed) return;
  a.closed = true;
  E.finishSteal(room); // Kart çal seçimi yarım kaldıysa ilk kart geçer
  for (const pid of Object.keys(a.puffArm || {})) giveBack(room, pid, 'puff');
  delete a.puffArm;
  for (const [pid, c] of Object.entries(room.cash || {})) {
    if (!c.on || --c.left > 0) continue;
    delete room.cash[pid]; // süresi doldu: gerçek para görünür, yalanı açıklanır
    a.lies = [...(a.lies || []), { pid, key: 'fcash', target: null }];
  }
  const sold = a.state === 'sold';
  for (const x of a.lies || []) {
    const i = x.key === 'fbid' ? a.bids.findLastIndex((b) => b.fake && b.pid === x.pid) : -1; // sahte teklif ve ondan önceki fiyat
    const at = x.key === 'fhalf' ? a.cards.find((y) => y.fake && y.key === 'half' && y.pid === x.pid)?.high ?? null : null;
    note(room, {
      t: 'bluff', n: a.n, key: x.key, by: x.pid, item: a.item, as: x.as || null, won: !!x.won, look: x.look || null, of: x.of || null, at, real: x.real ?? null, shown: x.shown ?? null, duel: !!x.duel,
      winner: sold ? a.bidder : null, price: sold ? a.high : null, paid: sold ? a.result?.paid ?? null : null, spied: a.spies.includes(x.of || x.pid), mode: a.mode, fake: a.bids[i]?.amount ?? null, prev: a.bids[i - 1]?.amount ?? null,
      caught: !!a.accuse?.some((y) => y.of === x.pid && y.key === x.key && y.truth),
    });
  }
}
const giveBack = (room, pid, key) => { if (!player(room, pid)?.left) room.cards = { ...room.cards, [pid]: [...cardsOf(room, pid), key] }; };

// Körebe: gözü bağlı olan, yarıştan çekilene ya da ihale bitene kadar fiyatı göremez.
const isBlind = (a, id) => live(a) && ['open', 'mystery'].includes(a.mode) && !!a.blind?.includes(id) && a.status[id] === 'in';
function cashOptions(room, p) {
  const full = Math.max(room.settings.budget, p.budget); // baştaki paradan fazlasına kimse inanmaz
  const k = room.settings.budget / 100;
  const d = Math.round((10 + ((p.budget * 7 + room.seq * 11) % 16)) * k); // $10-25; aynı ihalede hep aynı, telefonda oynamaz
  return [['az', Math.max(Math.min(3, p.budget), p.budget - d)], ['cok', Math.min(full, p.budget + d)]].filter(([, n]) => Math.abs(n - p.budget) >= 5 * k);
}

// YALAN sadece normal açık artırmada; blöfler ihale kartlarıyla geldiği için kartlar kapalıysa o da kapalıdır.
const lieOn = (room) => extra(room, 'cards') && !['reverse', 'draft'].includes(room.settings.mode);
const liesLeft = (p) => p.lieLeft ?? LIAR.count;
// Suçlama şu an yapılamıyorsa sebebi. Bu cevap oyuncunun ekranına gider: teklifin blöf olup olmadığına asla bakmaz.
function lieBlock(room, p) {
  const a = room.auction;
  if (!lieOn(room)) return 'YALAN bu oyunda kapalı.';
  if (room.phase !== 'auction' || !live(a)) return 'Şu an suçlama yapılamaz.';
  if (a.lot || !LIAR.rounds.includes(a.mode)) return 'Bu ihalede suçlama yok.';
  if (isBlind(a, p.id)) return '🙈 Kimin önde olduğunu göremiyorsun.';
  if (a.accuse?.some((x) => x.by === p.id)) return 'Bir ihalede bir kez suçlayabilirsin.';
  if (!a.bidder) return 'Önde olan yok.';
  if (a.bidder === p.id) return 'Kendi teklifini suçlayamazsın.';
  if (liesLeft(p) < 1) return 'YALAN hakkın bitti.';
  return null;
}
// İhale ödemesi bittikten sonra cezalar sırayla uygulanır; kimse elindekinden fazlasını ödemez, para sadece el değiştirir.
// İhale iptal olduysa ya da taraflardan biri ayrıldıysa suçlama düşer, hak geri verilir.
function settleLies(room, cancelled) {
  closeBluffs(room);
  M.over(room);
  for (const x of room.auction?.accuse || []) {
    if (x.done) continue;
    x.done = true;
    const by = player(room, x.by);
    const of = player(room, x.of);
    if (cancelled || !by || !of || by.left || of.left) {
      x.void = true;
      if (by) by.lieLeft = liesLeft(by) + 1;
      continue;
    }
    const [from, to] = x.truth ? [of, by] : [by, of];
    x.paid = Math.min(x.truth ? LIAR.win : LIAR.lose, Math.max(0, from.budget));
    from.budget -= x.paid;
    to.budget += x.paid;
    note(room, { t: 'yalan', n: room.auction.n, by: x.by, of: x.of, truth: x.truth, key: x.key, paid: x.paid, amount: x.amount });
  }
}

// Kart şu an kullanılamıyorsa sebebi, kullanılabiliyorsa null.
function cardBlock(room, p, k) {
  const a = room.auction;
  const c = CARDS[k];
  if (a?.lot && live(a)) return 'Kart ihalesinde kart kullanılmaz.';
  if (room.phase !== 'auction' || !live(a)) return `${c.bluff ? 'Blöf' : 'Joker'} sadece ihale sürerken kullanılır.`;
  if (c.bluff ? a.bluffed?.includes(p.id) : a.cards?.some((x) => x.pid === p.id && !x.fake && !x.hired)) return c.bluff ? 'Bir ihalede tek blöf yapabilirsin.' : 'Bir ihalede tek joker kullanabilirsin.';
  // Masa kartları teklifle ilgili değildir: cezalı ya da bu mevkide kadrosu dolmuş olan da oynar.
  if (!c.table && a.banned?.includes(p.id)) return '⛔ Bu ihalede cezalısın.';
  if (!c.table && !a.status[p.id]) return 'Bu turda kadron tamam, kart kullanamazsın.';
  if (!c.rounds.includes(a.mode)) return CARD_NOT[a.mode] || 'Bu ihalede kullanılamaz.';
  if (c.seated !== false && a.status[p.id] !== 'in') return a.status[p.id] === 'muted' ? 'Bu ihalede susturuldun.' : 'Bu ihaleden çekildin.';
  if (!c.bluff && !c.anon && !c.secret && a.fakeHalf?.includes(p.id)) return 'Rakipler İndirim kullandın sanıyor. Adın yazan ikinci joker seni ele verir.';
  if (k === 'grabcard' && M.busyFor(room, p.id)) return 'Önce sana gelen isteği cevapla.'; // ekranda tek cevap şeridi olur
  return c.block?.(room, p, a) || (E.isAttack(k) && !E.targets(room, p, k).length ? 'Şu an seçebileceğin kimse yok.' : null);
}
// Kazananın gerçekte ödeyeceği: yarı fiyat (yukarı yuvarlanır) ya da yazı tura; bütçeyi aşmaz.
function priceToPay(a, p) {
  let n = a.half?.includes(p.id) ? Math.ceil(a.high / 2) : a.high;
  if (a.flip) n = a.flip.win ? 0 : n * 2;
  return Math.min(p.budget, n);
}
// Kabart: önde olan kazandıysa kartı kullanana ihale fiyatının beşte birini öder; elindekinden fazlası alınmaz.
function payTolls(room, a, p) {
  const { share, min, max } = CARD.raise;
  for (const x of a.raise || []) {
    const by = player(room, x.by);
    const amount = x.of === p.id && by && !by.left ? Math.min(p.budget, Math.max(min, Math.min(max, Math.round(a.high * share)))) : 0;
    if (!amount) continue;
    p.budget -= amount;
    by.budget += amount;
    a.tolls = [...(a.tolls || []), { by: x.by, of: p.id, amount }];
  }
}

const CARDS = makeCards({
  masa: () => M,
  fail, rnd, pick, SPY_COST, active, player, owned, cat, crisisNow, bidMs, passState, bombBlock: (room) => E.bombBlock(room),
  nextUp, cashOptions, fakeSteps, lastRival, fakeMute, shownHigh, shownStatus, extend, placeBid, swapItem, startWheel, cure, capOf, coinBlock, spyFaces, askMood, looked,
});
// Saldırıların ortak yolu: hedef, nefes hakkı, İftira, Kalkan/Ayna, etki (etki.js).
const E = makeEffects({
  CARD, SPEED, fail, rnd, shuffle, isOn, active, player, cat, need, live, capOf, loot, cardsOf, shownStatus, shownBudget, shownHigh, placeBid, sealedDone, checkResolve, later, lost: lostCard, askedAt: (room, id) => M.busyFor(room, id),
});
// Masa kartları: istekler, cevaplar, iddialar, duyurular (masa.js).
const M = makeTable({
  SPEED, CARDS: () => CARDS, fail, pick, shuffle, isOn, active, player, cat, live, cardsOf, cardPool, rosterSize, shownBudget, shownHigh, shownItem, note, giveBack, lost: lostCard,
  kaos, isBlind, shownStatus, extend, launch, withdraw, attackWhy: E.why, count: E.count, worn: E.worn, hurt: E.hurt, reopenSteal: E.reopenSteal, changed, alive: (room) => rooms.get(room.code) === room,
});

// Kaos modu: krizler, mevki sonu kartları, sessizlik (kaos.js).
const K = makeChaos({
  rnd, pick, shuffle, active, isOn, cat, E: () => E, M: () => M, fairDraw: (room) => fairDraw(room),
  cardsOn: (room) => extra(room, 'cards'), crisisOn: (room) => extra(room, 'crisis'), oldCrises: (room) => oldCrises(room),
});
Object.assign(CRISES, K.EVENTS);
// Klasik krizler: kapalı zarf, ters artırmada olmaz.
const oldCrises = (room) => Object.keys(CRISES).filter((k) => !CRISES[k].kaos && !(room.settings.mode === 'reverse' && CRISES[k].mode === 'sealed'));

// weigh: [yarışabileceklerin açıkları, şu anda ihale açık mı]; verilmezse (draft, İade) düz çekilir.
// Yıldız yağmuru planlı krizdir: o mevkinin ilk kaydı da (mevki açılmadan çekilir) yağmura göre gelir.
function drawItem(room, slotKey, weigh) {
  const c = cat(room);
  const taken = owned(room);
  const fresh = c.items.filter((it) => it.slot === slotKey && !room.shown.includes(it.id));
  const pool = fresh.length ? fresh : c.items.filter((it) => it.slot === slotKey && !taken.has(it.id));
  if (!pool.length) return null;
  const item = weigh && fairDraw(room) ? draws.draw({ all: c.items.filter((it) => it.slot === slotKey), pool, rules: starRules(room), rain: raining(room, slotKey), chance: draws.starChance(...weigh, starRules(room)), dry: draws.dryRun((room.seen || []).map((id) => c.byId[id]?.rating ?? 0)), recent: room.recent }, () => rnd(1e6) / 1e6) : pick(pool);
  if (!room.shown.includes(item.id)) room.shown.push(item.id);
  return item;
}
const starRules = (room) => (kaos(room) ? draws.KAOS : draws.RULES);
const raining = (room, slotKey) => { const i = cat(room).slots.findIndex((s) => s.key === slotKey); return !!CRISES[room.crisis?.stage === i ? room.crisis.id : K.planned(room, i)]?.rain; };
// Yıldız dağılımı (cekilis.js) sadece futbolda ve açık artırmada çalışır; diğerleri düz çekilir.
const fairDraw = (room) => draws.RULES.cats.includes(room.categoryId) && (room.settings.mode || 'auction') === 'auction';
// Bu mevkide teklif verebileceklerin açıkları. Parası kalmayan yarışamaz.
const rivals = (room, slot) => active(room).filter((p) => p.budget > 0 && need(room, p, slot) > 0).map((p) => need(room, p, slot));
// Satışa çıkan her futbolcu sırasıyla yazılır: üst üste vasat serisi ve sonraki maçta tekrar azaltma için.
const saw = (room, id) => { room.seen = [...(room.seen || []), id]; };

function setTimer(room, ms, fn) {
  clearTimeout(timers.get(room.code));
  timers.set(
    room.code,
    setTimeout(() => {
      timers.delete(room.code);
      try {
        fn();
      } catch (e) {
        console.error(e);
      }
      changed(room);
    }, Math.max(0, ms) / SPEED),
  );
}
// İhale içindeki küçük süreler (kart seçimi gibi): ana sayaca dokunmaz, ihale değişirse düşer.
const laters = new Map();
function later(room, key, ms, fn) {
  const k = `${room.code}:${key}`;
  const [n, no] = [room.auction?.n, room.gameNo];
  clearTimeout(laters.get(k));
  laters.set(k, setTimeout(() => {
    laters.delete(k);
    if (rooms.get(room.code) !== room || room.gameNo !== no || room.auction?.n !== n) return;
    fn();
    changed(room);
  }, ms / SPEED));
}
const clearTimer = (room) => clearTimeout(timers.get(room.code));

// only: verilirse yeni görünüm sadece o kişiye gider (gizli hamle ağ trafiğinden de anlaşılmasın).
function changed(room, only) {
  room.updatedAt = Date.now();
  onChange(room, only);
  botTick(room);
  scheduleSave();
}

// ---------- botlar ----------
// Her değişiklikten kısa süre sonra botlardan biri hamlesini yapar; o hamle yeni bir değişiklik sayılır, sıra ilerler.
const botTimers = new Map();
const humans = (room) => active(room).filter((p) => !p.bot);
function botView(room) {
  const c = cat(room);
  // Gözü bağlı bot da insan gibi fiyatı ve kimin önde olduğunu görmez.
  const dark = (p) => isBlind(room.auction, p.id);
  return { cat: c, rules: { loan: LOAN }, on: (k) => extra(room, k) && room.settings.mode !== 'draft', size: c.slots.reduce((s, x) => s + x.count, 0), protectCount: protectCount(room), price: priceNow(room.auction),
    cards: (p, bluff) => cardsOf(room, p.id).filter((k) => !!CARDS[k].bluff === bluff && !cardBlock(room, p, k)),
    targets: (p, k) => (E.isAttack(k) ? E.targets(room, p, k) : CARDS[k].targets(room, p, room.auction)), options: (p, k) => CARDS[k].options(room, p, room.auction).map((o) => o.id),
    moles: (p) => (room.moles || []).filter((m) => m.pid === p.id && !room.log.some((e) => e.id === m.ev && e.told)).map((m) => m.ev),
    ask: (p) => { const r = M.reqOf(room, p.id); return r && M.waiting(r).includes(p.id) ? { id: r.id, key: r.key, by: r.by, step: r.step, side: r.side, line: r.line, item: r.item, options: M.choices(room, r, p).filter((o) => !o.block).map((o) => o.v) } : null; },
    bomb: (p) => { const s = E.passes(room, p); return s && !s.block ? s.targets : []; }, hand: (p) => cardsOf(room, p.id), swappable: (p, k) => !!room.prep && !room.prep.swapped[p.id] && swapOptions(room, p, k).length > 0, prepReady: (p) => !!room.prep?.ready[p.id],
    // YALAN için bota giden her şey, insanın da ekranında olanlar.
    accuse: (p) => (lieBlock(room, p) ? null : { bid: room.auction.bids.at(-1).id, high: shownHigh(room.auction, p.id), prev: room.auction.bids.length > 1 ? shownBid(room.auction, room.auction.bids.at(-2), p.id) : 0, cash: shownBudget(room, player(room, room.auction.bidder), p.id), left: liesLeft(p) }),
    frames: (p, k) => (CARDS[k].anon && !frameBlock(room, p) ? active(room).filter((x) => x.id !== p.id).map((x) => x.id) : []), // ücretsiz İftira
    dark, lead: (p) => !dark(p) && room.auction.bidder === p.id,
    high: (p) => (dark(p) ? 0 : shownHigh(room.auction, p.id)), item: (p) => shownItem(room.auction, p.id), budget: (x, p) => shownBudget(room, x, p.id) };
}
const falling = (room) => room.phase === 'auction' && room.auction?.mode === 'reverse' && room.auction.state === 'bidding';
function botTick(room) {
  clearTimeout(botTimers.get(room.code));
  if (!rooms.has(room.code) || !room.players.some((p) => p.bot && !p.left)) { botTimers.delete(room.code); return; }
  botTimers.set(room.code, setTimeout(() => {
    botTimers.delete(room.code);
    if (!rooms.has(room.code)) return;
    const h = botView(room);
    for (const p of shuffle(active(room).filter((x) => x.bot))) {
      try {
        if (room.auction?.state === 'sold' && room.phase === 'auction' && p.bot.said !== room.auction.n) {
          p.bot.said = room.auction.n;
          const i = bots.comment(room, p);
          if (i != null) { onReact(room, { pid: p.id, i }); break; }
        }
        const move = bots.decide(room, p, h);
        if (move) return act(room, p, move[0], move[1]);
      } catch (e) {
        // Süre tam o anda dolmuş olabilir; oyun kendi sayacıyla sürer.
        if (!(e instanceof GameError)) console.error(e);
      }
    }
    if (falling(room)) botTick(room); // fiyat kendiliğinden düşüyor, tekrar bak
  }, (falling(room) || room.phase === 'prep' ? 250 + rnd(350) : 700 + rnd(1100)) / SPEED));
}

function addBot(room) {
  const style = bots.STYLES.findIndex((s, i) => !room.players.some((p) => p.bot?.style === i));
  if (style < 0) fail('En fazla 3 bot eklenir.');
  const s = bots.STYLES[style];
  addPlayer(room, s.name, null, s.emoji).bot = { style };
}

// ---------- oda ----------
function newCode() {
  const L = 'ABCDEFGHJKLMNPRSTUVYZ';
  let c;
  do c = Array.from({ length: 4 }, () => L[rnd(L.length)]).join('');
  while (rooms.has(c));
  return c;
}

function cleanName(name) {
  const n = String(name || '').trim().replace(/\s+/g, ' ').slice(0, 16);
  if (!n) fail('Bir isim yaz.');
  return n;
}

// Profil emojileri: odada herkesinki farklıdır.
const EMOJIS = ['🦁', '🐺', '🦅', '🐍', '🐐', '🐯', '🦈', '🐉', '🦍', '🐻', '🦊', '🐸', '👑', '💀', '👽', '🤖', '🤡', '😎', '🥷', '🧙', '🎩', '🔥', '⚡', '🍀'];

function addPlayer(room, name, id, emoji) {
  name = cleanName(name);
  if (room.phase !== 'lobby') fail('Oyun başladı, artık katılınamaz.');
  if (room.players.length >= MAX_PLAYERS) fail('Oda dolu (en fazla 4 kişi).');
  if (room.players.some((p) => p.name.toLocaleLowerCase('tr') === name.toLocaleLowerCase('tr')))
    fail('Bu isim odada zaten var.');
  const used = room.players.map((p) => p.color);
  const free = EMOJIS.filter((e) => !room.players.some((p) => p.emoji === e));
  const p = {
    id: id || crypto.randomUUID().slice(0, 8),
    token: crypto.randomBytes(16).toString('hex'),
    name,
    color: COLORS.find((c) => !used.includes(c)),
    emoji: free.includes(emoji) ? emoji : pick(free),
    budget: room.settings.budget,
    roster: [],
  };
  room.players.push(p);
  return p;
}

function createRoom(name, categoryId, id, emoji) {
  if (!getCategory(categoryId)) fail('Kategori bulunamadı.');
  const room = {
    code: newCode(),
    categoryId,
    phase: 'lobby',
    settings: { budget: 100, bidTime: 10, style: 'kaos' },
    hostId: null,
    players: [],
    createdAt: Date.now(),
    season: { games: 0, table: {} },
  };
  resetGame(room);
  const p = addPlayer(room, name, id, emoji);
  room.hostId = p.id;
  rooms.set(room.code, room);
  changed(room);
  return { room, p };
}

function resetGame(room) {
  if (room.seen?.length) room.recent = [room.seen, ...(room.recent || [])].slice(0, draws.RULES.recent.length); // son maçlarda çıkanlar
  Object.assign(room, {
    phase: 'lobby',
    stageIndex: 0,
    stage: null,
    auction: null,
    seq: 0,
    shown: [],
    seen: [],
    revealedSlots: [],
    protect: {},
    captain: {},
    trades: {},
    tradeResults: [],
    jokers: {},
    jokerHands: {},
    jokerResults: [],
    cards: {},
    prep: null,
    poisoned: {},
    veil: [],
    lots: { count: 0, at: 0 },
    banned: [],
    bomb: null, // elden ele dolaşan bomba (etki.js)
    boom: null,
    burn: {},
    guards: {}, // kurulu savunmalar: { kişi: 'shield' | 'mirror' }
    breath: {}, // nefes hakkı bekleyenler
    cash: {}, // Sahte bütçe: { kişi: { off: fark, left: kalan ihale, on } }
    scoped: {}, // Dürbünle görülen kart ve puan aralığı
    masks: [], // Kılık değiştir ile kullanılan kimlikler
    log: [], // gizli olay kaydı
    reqs: [], // Masa kartları (masa.js): cevap bekleyen istekler
    bets: [], // kurulu iddialar
    news: [], // herkese duyurulanlar
    asked: {}, // kim kime kaç kez sordu
    moles: [], // Köstebek'in öğrendikleri
    origin: {}, // Ortalığı karıştır ile kimden geldiği: { kişi: { kart: eski sahibi } }
    bonus: false, // maç ortası Masa kartı dağıtıldı mı
    frames: {}, // hazır bekleyen iftiralar: { yapan: üstüne yıkılacak }
    truth: null,
    history: [],
    peek: null,
    draft: null,
    form: null,
    crisis: null,
    crisisCount: 0,
    plan: null, // Kaos: hangi mevkide hangi kriz (hiçbir ekrana gitmez)
    calm: 0, // üst üste sessiz geçen ihale
    calmAt: null,
    sparks: [],
    hush: [],
    known: [], // Şantaj'la açılan kartlar
    duels: 0,
    penalty: null,
  });
  room.players = room.players.filter((p) => !p.left); // oyun ortasında ayrılanlar yeni oyunda yok
  if (!room.players.some((p) => p.id === room.hostId)) room.hostId = room.players.find((p) => !p.bot)?.id || null;
  for (const p of room.players) {
    p.budget = room.settings.budget;
    p.roster = [];
    p.spyLeft = SPY_COUNT;
    p.loan = false;
    p.guessed = 0;
    p.lieLeft = LIAR.count;
    p.fund = 0; // mevkiye özel para
    p.frameLeft = 1; // Kaos: ücretsiz İftira hakkı
  }
  room.seasonRecorded = false;
  room.gameNo = (room.gameNo || 0) + 1; // botların tahminleri her oyunda değişsin
}

function joinRoom(code, name, id, emoji) {
  const room = rooms.get(String(code || '').toUpperCase().trim());
  if (!room) fail('Oda bulunamadı. Kodu kontrol et.');
  // Oda botlarla doluysa gelen arkadaşa bir bot yer açar.
  if (room.phase === 'lobby' && room.players.length >= MAX_PLAYERS) {
    const i = room.players.findLastIndex((x) => x.bot);
    const [gone] = i >= 0 ? room.players.splice(i, 1) : [];
    try {
      const p = addPlayer(room, name, id, emoji);
      changed(room);
      return { room, p };
    } catch (e) {
      if (gone) room.players.splice(i, 0, gone); // giremediyse bot yerinde kalsın
      throw e;
    }
  }
  const p = addPlayer(room, name, id, emoji);
  changed(room);
  return { room, p };
}

function resume(code, token) {
  const room = rooms.get(String(code || '').toUpperCase());
  const p = room && room.players.find((x) => x.token === token && !x.left);
  return p ? { room, p } : null;
}

// ---------- aksiyonlar ----------
const actions = {
  settings(room, p, { budget, bidTime, categoryId, mode, fast, extras, style }) {
    if (p.id !== room.hostId) fail('Ayarları sadece oda sahibi değiştirebilir.');
    if (room.phase !== 'lobby') fail('Oyun başladı.');
    if (budget != null) room.settings.budget = clampInt(budget, 20, 1000);
    if (bidTime != null) room.settings.bidTime = clampInt(bidTime, 5, 30);
    if (categoryId && getCategory(categoryId)) room.categoryId = categoryId;
    if (fast != null && !!fast !== !!room.settings.fast) { room.settings.fast = !!fast; room.settings.bidTime = fast ? 6 : 10; }
    if (extras && typeof extras === 'object') for (const k of EXTRAS) if (typeof extras[k] === 'boolean') room.settings.extras = { ...room.settings.extras, [k]: extras[k] };
    if (['auction', 'reverse', 'draft'].includes(mode)) room.settings.mode = mode;
    if (STYLES.includes(style)) room.settings.style = style;
    for (const x of room.players) x.budget = room.settings.budget;
  },

  emoji(room, p, { emoji }) {
    if (room.phase !== 'lobby') fail('Emoji sadece oyun başlamadan değişir.');
    if (!EMOJIS.includes(emoji)) fail('Bu emoji seçilemez.');
    if (room.players.some((x) => x !== p && x.emoji === emoji)) fail('Bu emojiyi başkası aldı.');
    p.emoji = emoji;
  },

  addBot(room, p) {
    if (p.id !== room.hostId) fail('Botu oda sahibi ekler.');
    if (room.phase !== 'lobby') fail('Oyun başladı.');
    addBot(room);
  },

  removeBot(room, p, { id }) {
    if (p.id !== room.hostId) fail('Botu oda sahibi çıkarır.');
    if (room.phase !== 'lobby') fail('Oyun başladı.');
    room.players = room.players.filter((x) => !(x.bot && x.id === id));
  },

  leave(room, p) {
    if (room.phase === 'lobby') room.players = room.players.filter((x) => x.id !== p.id);
    else leaveMidGame(room, p);
    if (room.hostId === p.id) room.hostId = humans(room)[0]?.id || null;
    if (!humans(room).length) {
      rooms.delete(room.code);
      clearTimer(room);
    }
  },

  start(room, p) {
    if (p.id !== room.hostId) fail('Oyunu oda sahibi başlatır.');
    if (room.phase !== 'lobby') fail('Oyun zaten başladı.');
    if (active(room).length < 2) fail('En az 2 kişi gerekli.');
    resetGame(room);
    // Form: iki zarın farkı gibi dağılır, küçük oynamalar sık, ±3 seyrek.
    if (extra(room, 'form')) room.form = Object.fromEntries(getCategory(room.categoryId).items.map((it) => [it.id, rnd(FORM_MAX + 1) - rnd(FORM_MAX + 1)]));
    room.plan = K.plan(room);
    dealCards(room);
    if (Object.values(room.cards).some((h) => h.length)) startPrep(room);
    else startStage(room);
  },

  // Kart hazırlığı: istemediğin bir kart, aynı sınıftan rastgele başka bir kartla değişir. Uygun kart yoksa hak durur.
  swapCard(room, p, { key }) {
    if (room.phase !== 'prep') fail('Kart sadece hazırlıkta değiştirilir.');
    if (room.prep.ready[p.id]) fail('Hazırım dedin, artık değiştiremezsin.');
    if (room.prep.swapped[p.id]) fail('Kart değiştirme hakkını kullandın.');
    const hand = cardsOf(room, p.id);
    if (!hand.includes(key)) fail('Bu kart sende yok.');
    const options = swapOptions(room, p, key);
    if (!options.length) fail('Bu sınıfta başka kart yok, hakkın duruyor.');
    // Yeni kart da son oyunlarda gelmemiş ve başkasında olmayanlardan seçilir (olabildiğince).
    const recent = (room.dealt?.[p.id] || []).flat();
    const held = room.players.filter((x) => x.id !== p.id).flatMap((x) => cardsOf(room, x.id));
    const rank = (k) => recent.includes(k) * 100 + held.filter((x) => x === k).length;
    const got = shuffle(options).sort((x, y) => rank(x) - rank(y))[0];
    hand[hand.indexOf(key)] = got;
    room.prep.swapped[p.id] = { from: key, to: got };
    room.dealt?.[p.id]?.[0]?.push(got);
    if (CARDS[got].cls === 'masa') room.hadMasa?.[p.id]?.push(got);
    return 'secret';
  },

  ready(room, p) {
    if (room.phase !== 'prep') fail('Hazırlık bitti.');
    room.prep.ready[p.id] = true;
    prepDone(room);
  },

  // YALAN: öndeki teklifin o anki durumu suçlama anında kaydedilir, sonradan olanlar sonucu değiştirmez. Süreye dokunmaz.
  // Suçlanana ve diğerlerine haber gitmez ('secret'); yoksa suçlanan, o teklifin artık yakalanamayacağını anlardı.
  accuse(room, p, { bid }) {
    const why = lieBlock(room, p);
    if (why) fail(why);
    const a = room.auction;
    const b = a.bids.at(-1);
    if (bid !== b.id) fail('Teklif değişti, tekrar bak. Hakkın yanmadı.');
    if (a.accuse?.some((x) => x.bid === b.id)) fail('Bu teklifi başkası suçladı. Hakkın yanmadı.');
    const key = Object.keys(CARDS).find((k) => CARDS[k].caught?.(a)) || null;
    a.accuse = [...(a.accuse || []), { by: p.id, of: a.bidder, bid: b.id, amount: shownHigh(a, p.id), truth: !!key, key }];
    p.lieLeft = liesLeft(p) - 1;
    return 'secret';
  },

  bid(room, p, { amount }) {
    const a = room.auction;
    if (room.phase !== 'auction' || !a || a.state !== 'bidding') fail('Şu an teklif verilemez.');
    if (a.mode === 'reverse') fail('Ters artırmada teklif yazılmaz, fiyat düşerken bas.');
    if (a.mode !== 'open' && a.mode !== 'mystery') return actions.seal(room, p, { amount });
    if (a.status[p.id] !== 'in') fail('Bu oyuncu için artık teklif veremezsin.');
    amount = Math.floor(Number(amount));
    if (!Number.isFinite(amount) || amount < 1) fail('Geçersiz teklif.');
    const min = shownHigh(a, p.id) + 1;
    if (amount < min) fail(isBlind(a, p.id) ? '🙈 Yetmedi, daha yüksek dene.' : `Teklif en az $${min} olmalı.`);
    if (amount > capOf(a, p)) fail(overCap(a, p));
    // Şişirme hazırsa rakipler bu teklifi baştan fazla görür; parasından fazlası görünmez.
    const plus = a.puffArm?.[p.id] || 0;
    const shown = Math.min(capOf(a, p), amount + plus);
    if (shown > amount) {
      delete a.puffArm[p.id];
      a.lies = [...(a.lies || []), { pid: p.id, key: 'puff', target: null, real: amount, shown }];
      placeBid(room, p.id, amount, { shown });
    } else placeBid(room, p.id, amount);
  },

  // Ters artırma: ilk basan, bastığı andaki fiyata alır.
  grab(room, p, { seen }) {
    const a = room.auction;
    if (room.phase !== 'auction' || !a || a.mode !== 'reverse') fail('Şu an ters artırma yok.');
    if (a.state !== 'bidding') fail('Geç kaldın, senden önce bastılar!');
    if (a.status[p.id] !== 'in') fail('Bu tur için teklif veremezsin.');
    // İnternet gecikmesi: ekranda birkaç dolar ucuzunu gördüyse gördüğü fiyat geçerli.
    const now = priceNow(a);
    seen = Math.floor(Number(seen));
    const price = Number.isFinite(seen) ? Math.min(now, Math.max(seen, now - 3, 1)) : now;
    if (price > capOf(a, p)) fail(a.coin?.includes(p.id) ? overCap(a, p) : 'Paran henüz yetmiyor, biraz daha düşsün.');
    a.high = price;
    a.bidder = p.id;
    a.bids.push({ pid: p.id, amount: price });
    sell(room);
  },

  pass(room, p) {
    const a = room.auction;
    if (room.phase !== 'auction' || !a || a.state !== 'bidding') fail('Şu an pas geçilemez.');
    if (a.mode === 'sealed' || (a.mode === 'duel' && a.bidder !== p.id)) return actions.seal(room, p, { amount: 0 });
    if (a.status[p.id] !== 'in') fail('Zaten çekildin.');
    if (a.bidder === p.id) fail('En yüksek teklif sende, çekilemezsin.');
    unmask(a, p.id);
    if (a.high > 0 || a.lot) a.status[p.id] = 'withdrew'; // kart ihalesinde pas hakkı gitmez, çark olmaz
    else a.status[p.id] = passState(room, p.id);
    checkResolve(room);
  },

  // Kapalı zarf: herkes bir kez gizli teklif yazar (0 = istemiyorum). Süre bitene kadar değiştirilebilir.
  seal(room, p, { amount }) {
    const a = room.auction;
    if (room.phase !== 'auction' || !a || a.state !== 'bidding' || !['sealed', 'duel'].includes(a.mode)) fail('Şu an zarf verilemez.');
    if (a.status[p.id] !== 'in') fail('Bu oyuncu için teklif veremezsin.');
    amount = Math.floor(Number(amount));
    if (!Number.isFinite(amount) || amount < 0) fail('Geçersiz teklif.');
    if (amount > capOf(a, p)) fail(overCap(a, p));
    if (a.mode === 'duel') {
      // Öndeki kendi teklifinin altına inemez; diğerleri ya geçer ya çekilir (0).
      if (a.bidder === p.id && amount < a.high) fail(`Teklifin $${a.high} altına inemez.`);
      if (a.bidder !== p.id && amount > 0 && amount <= a.high) fail(`Düelloda en az $${a.high + 1} yaz ya da çekil.`);
    }
    unmask(a, p.id);
    a.sealed[p.id] = amount;
    sealedDone(room);
  },

  // Casus: açık artırmadaki kaydın reytingini sadece bakan görür; baktığını herkes bilir.
  spy(room, p) {
    const a = room.auction;
    if (!extra(room, 'spy')) fail('Casus bu odada kapalı.');
    if (room.phase !== 'auction' || !a || a.state !== 'bidding') fail('Şu an casus gönderilemez.');
    if (a.status[p.id] !== 'in') fail('Bu tur için teklif veremezsin, casusa gerek yok.');
    if (a.lot) fail('Kart ihalesinde casus gönderilmez.');
    if (a.spies.includes(p.id)) fail('Buna zaten baktın.');
    if (p.spyLeft < 1) fail('Casus hakkın bitti.');
    if (M.busyFor(room, p.id)) fail('Önce sana gelen isteği cevapla.'); // ekranda tek cevap şeridi olur
    if (p.budget < SPY_COST) fail(`Casus için $${SPY_COST} lazım.`);
    const held = Math.max(a.bidder === p.id ? shownHigh(a, null) : 0, a.sealed[p.id] || 0);
    if (capOf(a, p, p.budget - SPY_COST) < held) fail('Teklifin için para kalmaz.');
    p.budget -= SPY_COST;
    p.spyLeft--;
    a.spies.push(p.id);
    looked(a, p.id);
    askMood(room, p.id);
    if (a.mode !== 'reverse') extend(room, 5000); // düşünmek için en az birkaç saniye kalsın; ters artırmada fiyat düşmeye devam eder
  },
  // Casusla bakanın yüzü: 🤩 ya da 😬. İstediğini seçer, doğru olmak zorunda değil.
  mood(room, p, { mood }) {
    const a = room.phase === 'auction' && room.auction;
    if (!a || !a.asks?.[p.id] || a.asks[p.id].mood) fail('Seçim bitti.');
    if (!['iyi', 'kotu'].includes(mood)) fail('Bir yüz seç.');
    setMood(a, p.id, mood);
  },

  // İhale kartı: ihale başına kişi başı bir joker ve bir blöf. Reddedilirse kart yanmaz.
  // frame: Kaos'ta ücretsiz İftira; imzasız bir işle birlikte, izi seçilen arkadaşa yıkar. İz hiç çıkmazsa (Kalkan gibi) hak durur.
  card(room, p, { key, target, frame }) {
    if (!frame) return playCard(room, p, key, target);
    const no = frameBlock(room, p) || (!CARDS[key]?.anon ? 'İftira sadece imzasız kartlarla olur.' : null);
    if (no) fail(no);
    if (!active(room).some((x) => x.id === frame && x.id !== p.id)) fail('Kime iftira atacağını seç.');
    if (frame === target) fail('Saldırdığın kişiye iftira atamazsın.');
    room.frames = { ...room.frames, [p.id]: frame };
    try {
      return playCard(room, p, key, target);
    } finally {
      if (room.frames?.[p.id]) { room.frames = { ...room.frames }; delete room.frames[p.id]; } else p.frameLeft = 0;
    }
  },

  // Kart çal: görülen iki karttan biri.
  steal(room, p, { key }) {
    const s = room.phase === 'auction' && room.auction?.steal;
    if (!s || s.by !== p.id) fail('Seçim bitti.');
    if (!s.opts.includes(key)) fail('Bu kart seçeneklerde yok.');
    E.finishSteal(room, key);
  },

  // Masa kartıyla gelen isteğe cevap. v: düğmenin adı (evet, hayir, bol, cal, ode, posta).
  reply: (room, p, d) => M.reply(room, p, d),
  // Köstebek'in öğrendiğini herkese resmen açıklamak.
  expose(room, p, d) { M.expose(room, p, d); },

  // Eldeki bombayı tek dokunuşla başkasına atmak. Süreye dokunmaz.
  passBomb(room, p, { to }) { E.passBomb(room, p, to); },

  // Gecenin haini kim? Oy gizlidir, oylama kapanana kadar değiştirilebilir. Bekleyen insan kalmayınca erken biter.
  vote(room, p, { pid }) {
    const t = room.truth;
    if (room.phase !== 'final' || t?.step !== 'vote') fail('Oylama bitti.');
    if (pid === p.id) fail('Kendine oy veremezsin.');
    if (!player(room, pid)) fail('Birini seç.');
    t.votes[p.id] = pid;
    votesDone(room);
  },
  // Bu telefonda skor gösterisi bitti (ya da hiç yoktu).
  seen(room, p) {
    const t = room.truth;
    if (room.phase !== 'final' || t?.step !== 'vote' || t.seen?.includes(p.id)) return;
    t.seen = [...(t.seen || []), p.id];
    votesDone(room);
  },

  // Oda sahibi ilerletir: önce oylamayı kapatır, sonra sıradaki gerçeği açar. at: ekranda gördüğü sıra (çift dokunuş atlamasın).
  nextFact(room, p, { at }) {
    const t = room.truth;
    if (p.id !== room.hostId) fail('Gerçekleri oda sahibi açar.');
    if (room.phase !== 'final' || !t || t.step === 'done') fail('Açılacak gerçek kalmadı.');
    if (at !== t.at) return;
    truthNext(room);
  },

  // Kaça gider: teklif veremeyenler son fiyatı tahmin eder, tam bilen küçük ödül alır.
  guess(room, p, { amount }) {
    const a = room.auction;
    if (room.phase !== 'auction' || !a || a.state !== 'bidding') fail('Şu an tahmin yapılamaz.');
    if (a.lot) fail('Kart ihalesinde tahmin yok.');
    if (a.status[p.id] === 'in') fail('Teklif verebilirken tahmin yapamazsın.');
    if (a.guesses[p.id] != null) fail('Tahminini yaptın.');
    amount = Math.floor(Number(amount));
    if (!Number.isFinite(amount) || amount < 1 || amount > 9999) fail('Geçersiz tahmin.');
    if (amount <= shownHigh(a, p.id)) fail(`Tahmin $${shownHigh(a, p.id)} üstünde olmalı.`);
    if (a.mode === 'reverse' && amount >= priceNow(a)) fail(`Fiyat $${priceNow(a)} oldu, daha düşük bir tahmin seç.`);
    a.guesses[p.id] = amount;
  },

  // Tefeci: parası biten bir kez borç alır.
  loan(room, p) {
    if (!extra(room, 'loan') || room.settings.mode === 'draft') fail('Tefeci bu odada kapalı.');
    if (!['auction', 'reveal', 'crisis'].includes(room.phase)) fail('Tefeci sadece açık artırma sürerken gelir.');
    if (p.loan) fail('Tefeci bir kez borç verir.');
    if (p.budget > LOAN.limit) fail(`Tefeci paran $${LOAN.limit} ve altına inince gelir.`);
    if (!cat(room).slots.some((s) => need(room, p, s) > 0)) fail('Kadron tamam, borca gerek yok.');
    p.loan = true;
    p.budget += LOAN.amount;
  },

  // Ceza: lobide herkes bir ceza yazar, finalde sonuncu çarkı çevirir.
  penalty(room, p, { text }) {
    if (!extra(room, 'penalty')) fail('Ceza çarkı kapalı.');
    if (room.phase !== 'lobby') fail('Ceza sadece oyun başlamadan yazılır.');
    p.penalty = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 60) || null;
  },

  spin(room, p) {
    if (room.phase !== 'final' || !extra(room, 'penalty')) fail('Ceza çarkı şu an çevrilemez.');
    if (room.penalty) fail('Çark zaten çevrildi.');
    const last = scores(room).at(-1)?.pid;
    if (p.id !== last && p.id !== room.hostId) fail('Çarkı sonuncu çevirir.');
    const options = room.players.filter((x) => x.penalty && !x.left).map((x) => ({ by: x.id, text: x.penalty }));
    for (const text of shuffle(PENALTIES)) if (options.length < PENALTY_MIN) options.push({ by: null, text });
    room.penalty = { pid: last, options: shuffle(options), idx: rnd(options.length), at: Date.now() };
  },

  resetSeason(room, p) {
    if (p.id !== room.hostId) fail('Tabloyu oda sahibi sıfırlar.');
    if (!['lobby', 'final'].includes(room.phase)) fail('Tablo oyun arasında sıfırlanabilir.');
    room.season = { games: 0, table: {} };
  },

  // Draft: sırası gelen oyuncu havuzdan bir kayıt seçer.
  pick(room, p, { itemId }) {
    const d = room.draft;
    if (room.phase !== 'draft' || !d || d.done) fail('Şu an seçim yapılamaz.');
    if (d.order[d.turn] !== p.id) fail('Sıra sende değil.');
    if (!d.pool.includes(itemId)) fail('Bu kayıt havuzda yok.');
    draftPick(room, p, itemId, false);
  },

  next(room) {
    if (room.phase === 'reveal') {
      // Son mevkiden sonra para ve kadro kapanır: sürmekte olan istek önce bitsin (en fazla birkaç saniye).
      if (room.reqs?.length && room.stageIndex >= cat(room).slots.length - 1) fail('Masada cevap bekleyen bir istek var, birkaç saniye bekle.');
      room.stageIndex++;
      if (room.stageIndex < cat(room).slots.length) startStage(room);
      else startProtect(room);
    } else if (room.phase === 'tradeResult') startJokers(room);
    else if (room.phase === 'jokerResult') finish(room);
    else fail('Şu an devam edilemez.');
  },

  protect(room, p, { ids, captain }) {
    if (room.phase !== 'protect') fail('Koruma aşamasında değiliz.');
    const count = protectCount(room);
    ids = [...new Set(Array.isArray(ids) ? ids : [])];
    if (ids.length !== count) fail(`${count} oyuncu seçmelisin.`);
    if (!ids.every((id) => p.roster.some((r) => r.itemId === id))) fail('Kadronda olmayan oyuncu seçildi.');
    // Kaptan: ortalamada iki kayıt sayılır. Seçilmezse en yüksek reytingli olur.
    if (captain && !p.roster.some((r) => r.itemId === captain)) fail('Kaptan kendi kadrondan olmalı.');
    const byId = cat(room).byId;
    room.captain[p.id] = captain || p.roster.slice().sort((x, y) => byId[y.itemId].rating - byId[x.itemId].rating)[0].itemId;
    room.protect[p.id] = ids;
    if (active(room).every((x) => room.protect[x.id])) startTrade(room);
  },

  trade(room, p, { list }) {
    if (room.phase !== 'trade') fail('Takas aşamasında değiliz.');
    list = Array.isArray(list) ? list : [];
    const seen = new Set();
    const gives = new Set();
    const clean = [];
    for (const t of list) {
      const target = player(room, t?.target);
      if (!target || target.id === p.id || target.left) fail('Geçersiz takas.');
      if (seen.has(target.id)) fail('Her rakipten en fazla bir oyuncu alabilirsin.');
      seen.add(target.id);
      const take = target.roster.find((r) => r.itemId === t.take);
      const give = p.roster.find((r) => r.itemId === t.give);
      if (!take || !give) fail('Takastaki oyuncular bulunamadı.');
      if (take.slot !== give.slot) fail('Sadece aynı mevkideki oyuncular takaslanabilir.');
      if (room.protect[p.id].includes(give.itemId)) fail('Korumadaki oyuncunu veremezsin.');
      if (gives.has(give.itemId)) fail('Aynı oyuncuyu iki takasta veremezsin.');
      gives.add(give.itemId);
      clean.push({ target: target.id, take: take.itemId, give: give.itemId });
    }
    room.trades[p.id] = clean;
    if (active(room).every((x) => room.trades[x.id])) resolveTrades(room);
  },

  joker(room, p, { picks, boost, reroll }) {
    if (room.phase !== 'joker') fail('Joker aşamasında değiliz.');
    const hand = room.jokerHands?.[p.id] || [];
    // Eski sürüm arayüz (önbellekte kalmış) {boost, reroll} gönderir: elindeki jokerlere çevir.
    if (!picks && (boost || reroll)) picks = { boost: hand.includes('boost') ? boost : null, reroll: hand.includes('reroll') ? reroll : null };
    const own = (id) => p.roster.some((r) => r.itemId === id);
    const clean = {};
    const usedOwn = new Set();
    const useOwn = (id) => {
      if (!own(id)) fail('Kadronda olmayan oyuncu seçildi.');
      if (usedOwn.has(id)) fail('Bir oyuncuya tek joker kullanabilirsin.');
      usedOwn.add(id);
    };
    for (const [key, v] of Object.entries(picks && typeof picks === 'object' ? picks : {})) {
      if (!v) continue;
      if (!hand.includes(key)) fail('Bu joker sende yok.');
      const J = JOKERS[key];
      if (J.target === 'own') {
        useOwn(v);
        clean[key] = v;
      } else if (J.target === 'enemy') {
        const t = player(room, v.target);
        if (!t || t.left || t.id === p.id || !t.roster.some((r) => r.itemId === v.item)) fail('Geçersiz rakip oyuncusu.');
        clean[key] = { target: t.id, item: v.item };
      } else if (J.target === 'steal') {
        const t = player(room, v.target);
        const take = t && !t.left && t.id !== p.id && t.roster.find((r) => r.itemId === v.take);
        const give = p.roster.find((r) => r.itemId === v.give);
        if (!take || !give) fail('Hırsız jokeri için iki oyuncu seç.');
        if (take.slot !== give.slot) fail('Hırsız jokeri sadece aynı mevkide olur.');
        useOwn(give.itemId);
        clean[key] = { target: t.id, take: take.itemId, give: give.itemId };
      } else if (J.target === 'line') {
        clean[key] = true;
      }
    }
    room.jokers[p.id] = clean;
    if (active(room).every((x) => room.jokers[x.id])) resolveJokers(room);
  },

  restart(room, p) {
    if (p.id !== room.hostId) fail('Yeni oyunu oda sahibi başlatır.');
    clearTimer(room);
    // İntikam için: bu maçta kimin yaptığı açıklanmadan kalan saldırılar.
    room.old = room.phase === 'final' ? facts.unsolved(room, cat(room)) : [];
    resetGame(room);
  },
};

// Ücretsiz İftira şu an kullanılamıyorsa sebebi.
const frameBlock = (room, p) => (!kaos(room) ? 'Ücretsiz İftira Kaos modunda var.' : !p.frameLeft ? 'İftira hakkını kullandın.' : active(room).length < 3 ? 'İki kişi kaldınız, kimse inanmaz.' : null);
function playCard(room, p, key, target) {
  if (!extra(room, 'cards')) fail('İhale kartları bu odada kapalı.');
  if (!cardsOf(room, p.id).includes(key)) fail('Bu kart sende yok.');
  const why = cardBlock(room, p, key);
  if (why) fail(why);
  const a = room.auction;
  const c = CARDS[key];
  if (E.isAttack(key)) return attack(room, p, key, target);
  // İmzasız iş önce kayda geçer (etkisi ihaleyi o anda bitirebilir); kart reddedilirse kayıt geri alınır.
  const print = c.anon ? printFor(room, p.id, target || null) : null;
  const ev = c.anon && !c.bluff ? note(room, { t: 'act', n: a.n, key, by: p.id, target: target || null, item: a.item, slot: a.slot, hurt: a.bidder || null, print: print?.pid || null, framed: !!print?.framed }) : null;
  let hit;
  try { hit = c.use(room, p, a, target) || null; } catch (e) {
    if (ev) room.log.pop();
    throw e;
  }
  const dud = !!a.dud;
  delete a.dud;
  if (dud) ev.dud = true; else useFrame(room, p.id, print);
  if (c.touch) a.touches = (a.touches || 0) + 1; // Zehir, Doping ve Sahte iğne: herkese aynı uyarı
  if (key === 'fneedle') note(room, { t: 'needle', n: a.n, by: p.id, item: a.item });
  // Çalınan ya da başkasından gelen kart kullanıldıysa kayda geçer.
  markLoot(room, p, key, null, ev);
  if (print?.framed && !dud) note(room, { t: 'frame', n: a.n, by: p.id, framed: print.pid, key, target: hit });
  room.cards[p.id].splice(room.cards[p.id].indexOf(key), 1); // satın alınan kart eldekiyle aynı olabilir: tekini düş
  if (c.bluff) {
    a.bluffed = [...(a.bluffed || []), p.id];
    if (c.next) room.veil.at(-1).print = print?.pid || null; // sıradaki karta yapılan, o kart gelince eklenir
    else if (!c.quiet) a.lies = [...(a.lies || []), { pid: p.id, key, target: null, ...(key === 'fpass' && { look: hit }), ...(key === 'fspy' && { of: hit.split(':')[0], mood: hit.split(':')[1] }), ...(key === 'fneedle' && { print: print?.pid || null }) }];
  } else a.cards = [...(a.cards || []), { pid: p.id, key, target: hit, ...(c.anon && { print: print?.pid || null }), ...(dud && { dud }) }];
  return (c.secret && !c.touch && !c.table) || dud ? 'secret' : null; // Kiralık katil'in teklifi tetikçinin telefonuna da gitmeli
}
// Çalınan kart kullanıldıysa hırsızın hanesine yazılır; on: sahibine karşı kullanıldıysa o.
function markLoot(room, p, key, on, ev) {
  const e = room.log?.find((x) => x.key === 'grabcard' && x.by === p.id && !x.end && x.stole === key && !x.used && !x.gone && x !== ev);
  if (e) Object.assign(e, { used: room.auction.n, on: on || null });
  const from = room.origin?.[p.id]?.[key];
  if (from && ev) ev.from = from;
  if (from) lostCard(room, p.id, key);
}
// Kart elden çıktı (çalındı, karıştı, kullanıldı): nereden geldiği artık bu kişiyi ilgilendirmez.
function lostCard(room, pid, key) {
  const e = room.log?.find((x) => x.key === 'grabcard' && x.by === pid && !x.end && x.stole === key && !x.used && !x.gone);
  if (e) e.gone = true;
  if (room.origin?.[pid]?.[key]) { const { [key]: _, ...rest } = room.origin[pid]; room.origin = { ...room.origin, [pid]: rest }; }
}
// Rakibi hedef alan kart: uygun değilse reddedilir ve yanmaz; uygunsa kart harcanır, gerisi etki.js'te.
function attack(room, p, key, target) {
  const a = room.auction;
  const c = CARDS[key];
  const x = active(room).find((y) => y.id === target && y.id !== p.id);
  if (!x) fail('Bir rakip seç.');
  const why = E.why(room, key, target, p.id);
  if (why) fail(`${x.name}: ${why}.`);
  room.cards[p.id] = cardsOf(room, p.id).filter((_, i, l) => i !== l.indexOf(key)); // satın alınan kart eldekiyle aynı olabilir: tekini düş
  return launch(room, p, key, target);
}
// Saldırı yola çıktı. hired: Kiralık katil'de parayı veren (kart p'nin elinden çıkmaz, joker hakkı da gitmez).
function launch(room, p, key, target, { hired } = {}) {
  const a = room.auction;
  const c = CARDS[key];
  const print = c.anon ? printFor(room, p.id, target) : null;
  const ev = note(room, { t: 'act', ...(hired && { hired }), n: a.n, key, by: p.id, target, item: a.item, slot: a.slot, hurt: a.bidder || null, print: print?.pid || null, framed: !!print?.framed });
  const rec = { pid: p.id, key, target, ...(hired && { hired: true }), ...(c.anon && { print: print?.pid || null }) };
  a.cards = [...(a.cards || []), rec];
  if (E.strike(room, p, key, target, rec, ev, print)) {
    useFrame(room, p.id, print);
    note(room, { t: 'frame', n: a.n, by: p.id, framed: print.pid, key, target: ev.hit, mirror: !!rec.back });
  }
  if (!hired) markLoot(room, p, key, ev.hit, ev);
  return rec.wait || rec.dud ? 'secret' : null; // Sen al'ı sadece hedefi bilir ama masa yeni teklifi görür
}

// Rüşveti alan ihaleden kalkar: pas hakkı gitmez, çarka girmez.
function withdraw(room, p) {
  const a = room.auction;
  unmask(a, p.id);
  a.status[p.id] = 'withdrew';
  checkResolve(room);
}

function clampInt(v, min, max) {
  const n = Math.floor(Number(v));
  if (!Number.isFinite(n)) fail('Geçersiz sayı.');
  return Math.min(max, Math.max(min, n));
}

function act(room, p, type, payload = {}) {
  const fn = actions[type];
  if (!fn) fail('Bilinmeyen işlem.');
  if (p.left) fail('Oyundan ayrıldın.');
  const secret = fn(room, p, payload || {}) === 'secret';
  if (rooms.has(room.code)) changed(room, secret ? p.id : undefined);
}

// ---------- açık artırma ----------
// Kriz kartı: ilk mevkiden sonra, oyunda en çok 2 (hızlı modda 1) kez; hiç çıkmadıysa sondan bir öncekinde kesin çıkar.
function drawCrisis(room) {
  if (kaos(room)) { const id = extra(room, 'crisis') && K.due(room); return id ? triggerCrisis(room, id) : null; }
  if (!extra(room, 'crisis') || room.settings.mode === 'draft' || room.stageIndex < 1) return null;
  if (room.crisisCount >= (room.settings.fast ? 1 : 2)) return null;
  const due = !room.crisisCount && room.stageIndex >= cat(room).slots.length - 2;
  if (!due && rnd(100) >= CRISIS_CHANCE) return null;
  const id = pick(oldCrises(room).filter((k) => k !== room.crisis?.id));
  return triggerCrisis(room, id);
}

function triggerCrisis(room, id) {
  const C = CRISES[id];
  room.crisisCount++;
  const changes = (C.apply?.(active(room)) || []).filter(([, n]) => n);
  for (const [p, n] of changes) p.budget += n;
  room.calm = 0;
  return (room.crisis = { id, stage: room.stageIndex, changes: changes.map(([p, n]) => ({ pid: p.id, n })), ...C.run?.(room) });
}

function startPrep(room) {
  room.phase = 'prep';
  room.prep = { deadline: Date.now() + PREP_MS, ready: {}, swapped: {}, past: facts.reminders(room) };
  setTimer(room, PREP_MS, () => endPrep(room));
}
function endPrep(room) {
  if (room.phase !== 'prep') return;
  room.prep = null;
  startStage(room);
}
const prepDone = (room) => { if (active(room).every((x) => room.prep.ready[x.id])) endPrep(room); };

function startStage(room) {
  if (drawCrisis(room)) {
    room.phase = 'crisis';
    setTimer(room, CRISIS_MS, () => openStage(room));
  } else openStage(room);
}

function openStage(room) {
  if (room.settings.mode === 'draft') return startDraft(room);
  const slot = curSlot(room);
  room.phase = 'auction';
  room.stage = {
    slot: slot.key,
    passes: Object.fromEntries(room.players.map((p) => [p.id, crisisNow(room)?.nopass ? 0 : slot.count])),
    results: [],
    hits: {}, // bu turda kişi başı doğrudan saldırı sayısı
  };
  nextAuction(room);
}

// Satılacak kart: önce kimsenin elinde olmayanlar. Zamanı değilse null.
function drawLot(room) {
  if (!extra(room, 'cards') || room.settings.mode === 'draft' || !room.cards || crisisNow(room)?.fund) return null; // mevki fonuyla kart alınmaz
  const { fast } = room.settings;
  const lots = room.lots || { count: 0, at: 0 };
  if (lots.count >= (fast ? LOT.fastMax : LOT.max) || room.seq - lots.at < (fast ? LOT.fastGap : LOT.gap)) return null;
  const ps = active(room);
  // Alan kullanabilsin: kadrolarda en az üç boş yer kalmalı ve en az iki kişinin parası olmalı.
  const gaps = ps.reduce((n, p) => n + rosterSize(room) - p.roster.length, 0);
  if (gaps < 3 || ps.filter((p) => p.budget > 0 && p.roster.length < rosterSize(room)).length < 2) return null;
  // Hiç gelmediyse sondan ikinci mevkide kesin gelir.
  const due = !lots.count && room.stageIndex >= cat(room).slots.length - 2;
  if (!due && rnd(100) >= LOT.chance) return null;
  const held = new Set(ps.flatMap((p) => cardsOf(room, p.id)));
  const pool = cardPool(room).filter((k) => !held.has(k));
  const kind = rnd(100) < LOT.bluff;
  const wanted = pool.filter((k) => !!CARDS[k].bluff === kind);
  return pool.length ? pick(wanted.length ? wanted : pool) : null; // hepsi birilerinin elindeyse bu sefer satış yok
}
function startLot(room, key) {
  const ps = active(room).filter((p) => p.budget > 0 && p.roster.length < rosterSize(room));
  const reverse = room.settings.mode === 'reverse';
  const n = ++room.seq;
  room.lots = { count: (room.lots?.count || 0) + 1, at: n };
  const total = bidMs(room) + (room.settings.fast ? 2000 : 4000);
  room.auction = {
    n, lot: key, item: null, slot: curSlot(room).key, mode: reverse ? 'reverse' : 'open', boxed: false,
    start: reverse ? Math.max(2, Math.min(Math.round(room.settings.budget * LOT.start), Math.max(...ps.map((p) => p.budget)))) : 0,
    sealed: {}, spies: [], guesses: {}, high: 0, bidder: null, bids: [],
    status: Object.fromEntries(ps.map((p) => [p.id, 'in'])),
    state: 'bidding', total, deadline: Date.now() + total, result: null,
  };
  if (reverse) startFall(room);
  else extend(room, 0);
}
function endLot(room) {
  const a = room.auction;
  const p = a.bidder && player(room, a.bidder);
  if (p) {
    p.budget -= a.high;
    room.cards[p.id] = [...cardsOf(room, p.id), a.lot];
  }
  a.fx = [];
  a.state = p ? 'sold' : 'discarded';
  a.result = p ? { type: 'sold', pid: p.id, price: a.high, paid: a.high } : { type: 'discarded' };
  setTimer(room, p ? (room.settings.fast ? 2300 : 2800) : 1800, () => nextAuction(room));
}

function nextAuction(room) {
  settleLies(room, true); // satışla bitmeyen ihalenin suçlamaları düşer
  K.listen(room);
  E.tick(room); // satılmadan biten ihale de bombanın fitilinden yer
  const slot = curSlot(room);
  const all = active(room).filter((p) => need(room, p, slot) > 0);
  if (!all.length) return endStage(room);
  M.bonus(room);
  const lot = drawLot(room);
  if (lot) return startLot(room, lot);
  K.spark(room);
  // Sıradaki kayıt önceden çekilir (room.peek): geliştirici modunda bir sonraki gösterilebilsin diye.
  const peeked = room.peek?.slot === slot.key && !owned(room).has(room.peek.item) ? cat(room).byId[room.peek.item] : null;
  room.peek = null;
  const item = peeked || drawItem(room, slot.key, [rivals(room, slot), false]);
  if (!item) {
    // Havuz bitti: eksikleri kalan herkese en zayıf boşluk doldurucu yok, aşamayı bitir.
    console.warn(`Havuz bitti: ${room.code} ${slot.key}`);
    return endStage(room);
  }
  saw(room, item.id);
  const now = Date.now();
  const n = ++room.seq;
  const { eligible, banned, breath } = E.seats(room, all, n); // kırmızı kart ve nefes hakkı
  const force = crisisNow(room)?.mode;
  const reverse = room.settings.mode === 'reverse';
  const veils = (room.veil || []).filter((v) => v.item === item.id);
  const sealed = !reverse && eligible.length >= 2 && (force ? force === 'sealed' : n > 2 && ((SEALED_SURE && room.stageIndex % 2 === 1) || rnd(100) < SEALED_CHANCE));
  const mystery = !sealed && (force ? force === 'mystery' : n > 2 && rnd(100) < (reverse ? MYSTERY_REVERSE : MYSTERY_CHANCE));
  const start = Math.max(1, Math.min(Math.round(room.settings.budget * (eligible.length > 1 ? REVERSE.start : REVERSE.alone / 100)), Math.max(...eligible.map((p) => p.budget))));
  const open = bidMs(room) + (sealed ? 10000 : 6000) * (room.settings.fast ? 0.5 : 1);
  room.auction = {
    n,
    item: item.id,
    slot: slot.key,
    mode: reverse ? 'reverse' : sealed ? 'sealed' : mystery ? 'mystery' : 'open',
    boxed: mystery, // gizli kutu: ters artırmada da olabilir
    start: reverse ? start : 0,
    sealed: {},
    spies: [],
    guesses: {},
    high: 0,
    bidder: null,
    bids: [],
    status: Object.fromEntries(eligible.map((p) => [p.id, 'in'])),
    state: 'bidding',
    total: open,
    deadline: now + open,
    result: null,
  };
  // Bir önceki ihalede bu kayda kılık giydirildiyse rakipler öyle görür.
  room.veil = [];
  for (const c of Object.values(room.cash || {})) c.on = true; // sahte bütçe ihale ortasında değil, yeni ihaleyle başlar
  if (banned.length) room.auction.banned = banned;
  if (breath.length) room.auction.breath = breath;
  if (veils.length) Object.assign(room.auction, { veils, lies: veils.map(veilLie) });
  const next = drawItem(room, slot.key, [rivals(room, slot), true]);
  room.peek = next && next.id !== item.id ? { slot: slot.key, item: next.id } : null;
  if (reverse) startFall(room);
  else setTimer(room, room.auction.deadline - now, () => timeout(room));
}

const veilLie = ({ pid, key, as, print }) => ({ pid, key, as, print: print || null, target: null });

// Ters artırmada o anki fiyat: önce hızlı, sonra yavaş düşer (istemcideki priceAt ile aynı).
function priceNow(a) {
  if (!a || a.mode !== 'reverse') return null;
  const x = Math.max(0, Math.min(1, (Date.now() - a.fallAt) / a.fallMs));
  return Math.max(1, Math.round(1 + (a.start - 1) * (1 - x) ** 1.5));
}
function startFall(room) {
  const a = room.auction;
  const full = room.settings.budget * REVERSE.start;
  const fall = bidMs(room) * Math.max(0.35, Math.sqrt(Math.min(1, a.start / full))); // düşük fiyattan başlayan kısa sürer
  a.fallAt = Date.now() + REVERSE.lead / SPEED;
  a.fallMs = fall / SPEED;
  a.total = (REVERSE.lead + fall + REVERSE.hold) / SPEED;
  a.deadline = Date.now() + a.total;
  setTimer(room, a.total * SPEED, () => timeout(room));
}

// Teklif veren artık çekilmiş görünemez.
function unmask(a, id) {
  if (a.fakePass) delete a.fakePass[id];
}
// Süreyi en az ms kalacak şekilde uzatır.
function extend(room, ms, free) {
  const a = room.auction;
  if (a.hammer && !free) ms = Math.min(ms, CARD.hammer); // Çekiç vurulduysa süre en fazla 3 saniyeye döner
  a.deadline = Math.max(a.deadline, Date.now() + ms);
  setTimer(room, a.deadline - Date.now(), () => timeout(room));
}
// fake: sahte teklif (en sonda kalırsa sell geri alır); forced: Sen al ile üstüne atılan; shown: şişirilmiş teklifin rakiplere görünen fiyatı.
function placeBid(room, id, amount, { fake, forced, shown } = {}) {
  const a = room.auction;
  a.high = amount;
  a.bidder = id;
  a.bidSeq = (a.bidSeq || 0) + 1; // teklifin kimliği: suçlama bu numaraya bağlanır
  a.bids.push({ id: a.bidSeq, pid: id, amount, ...(fake && { fake }), ...(forced && { forced }), ...(shown && { shown }) });
  unmask(a, id);
  a.total = a.hammer ? Math.min(CARD.hammer, bidMs(room)) : bidMs(room);
  a.deadline = Math.max(a.deadline, Date.now() + a.total);
  if (!checkResolve(room) && (fake || !startDuel(room))) extend(room, 0);
}

// Bütün zarflar geldiyse beklemeden açılır.
function sealedDone(room) {
  const a = room.auction;
  // Çekilmiş görünen düelloda beklenmez: beklemek onu ele verirdi. Yazdıysa zaten görünür olmuştur.
  const ids = Object.keys(a.status).filter((id) => a.status[id] === 'in' && !a.fakePass?.[id]);
  if (!ids.every((id) => a.sealed[id] != null)) return false;
  (a.mode === 'duel' ? resolveDuel : resolveSealed)(room);
  return true;
}

// Düello: iki kişi inatlaşınca açık artırma kapalıya döner. Hâlâ çekilmemiş üçüncü kişi de yazabilir.
// Rakiplerin gördüğü fiyata bakılır; blöf düellonun başlayıp başlamamasından anlaşılmasın.
function duelRival(room, bids, high, bidder) {
  const a = room.auction;
  if (!extra(room, 'duel') || a.lot || a.mode !== 'open' || (room.duels || 0) >= (room.settings.fast ? 2 : DUEL.max)) return null;
  const last = bids.slice(-DUEL.bids);
  const ids = [...new Set(last.map((b) => b.pid))];
  if (last.length < DUEL.bids || ids.length !== 2 || high < room.settings.budget * DUEL.share) return null;
  const rival = player(room, ids.find((id) => id !== bidder));
  return !rival || shownStatus(a, rival.id, null) !== 'in' || capOf(a, rival) <= high ? null : rival;
}
function startDuel(room) {
  const a = room.auction;
  const rival = duelRival(room, a.bids, shownHigh(a, null), a.bidder);
  if (!rival) return false;
  room.duels = (room.duels || 0) + 1;
  return beginDuel(room, rival.id);
}
function beginDuel(room, rivalId) {
  const a = room.auction;
  const last = a.bids.at(-1);
  if (last?.shown != null) { // şişirilmiş teklif düelloda gerçek olur
    a.high = last.amount = last.shown;
    delete last.shown;
    const lie = a.lies?.findLast((x) => x.key === 'puff' && x.pid === last.pid);
    if (lie) lie.duel = true;
  }
  a.mode = 'duel';
  a.duel = [a.bidder, rivalId];
  a.base = a.high;
  a.sealed = {};
  a.total = DUEL.ms * (room.settings.fast ? 0.75 : 1);
  a.deadline = Date.now() + a.total;
  setTimer(room, a.total, () => timeout(room));
  return true;
}

// En yüksek yazan alır, yazdığını öder. Yazmayan önde ise eski teklifi geçerlidir; eşitlikte önde olan kazanır.
function resolveDuel(room) {
  const a = room.auction;
  const bids = Object.keys(a.status).filter((id) => a.status[id] === 'in')
    .map((pid) => ({ pid, amount: a.sealed[pid] ?? (pid === a.bidder ? a.high : 0) }));
  a.reveal = bids.slice().sort((x, y) => y.amount - x.amount);
  const max = a.reveal[0].amount;
  const top = bids.filter((b) => b.amount === max).map((b) => b.pid);
  a.tie = top.length > 1 && !top.includes(a.bidder);
  a.bidder = top.includes(a.bidder) ? a.bidder : pick(top);
  a.high = max;
  sell(room);
}

function checkResolve(room) {
  const a = room.auction;
  const ins = Object.keys(a.status).filter((id) => a.status[id] === 'in');
  // Çekilmiş görünen, görünürde başka rakip kalmayınca gerçekten çekilmiş sayılır; ihale sürseydi yalanı belli olurdu.
  if (a.high > 0 && ins.every((id) => id === a.bidder || a.fakePass?.[id])) {
    sell(room);
    return true;
  }
  if (a.high === 0 && ins.length === 0) {
    noBid(room);
    return true;
  }
  return false;
}

function timeout(room) {
  const a = room.auction;
  if (!a || a.state !== 'bidding') return;
  if (a.mode === 'sealed') return resolveSealed(room);
  if (a.mode === 'duel') return resolveDuel(room);
  if (a.high > 0) return sell(room);
  for (const id of Object.keys(a.status)) {
    if (a.status[id] === 'in') a.status[id] = passState(room, id);
  }
  noBid(room);
}

// Zarflar açılır: en yüksek teklif kazanır (eşitlikte kura). Kimse yazmadıysa normal pas/çark kuralı.
function resolveSealed(room) {
  const a = room.auction;
  const ids = Object.keys(a.status).filter((id) => a.status[id] === 'in'); // susturulan yok
  const bids = ids.map((pid) => ({ pid, amount: a.sealed[pid] || 0 }));
  a.reveal = bids.slice().sort((x, y) => y.amount - x.amount);
  const max = Math.max(0, ...bids.map((b) => b.amount));
  if (max > 0) {
    const top = bids.filter((b) => b.amount === max);
    a.tie = top.length > 1;
    a.high = max;
    a.bidder = pick(top).pid;
    a.bids = bids.filter((b) => b.amount > 0).sort((x, y) => x.amount - y.amount);
    return sell(room);
  }
  for (const pid of ids) a.status[pid] = passState(room, pid);
  noBid(room);
}

function addToRoster(room, p, itemId, price, via) {
  const item = cat(room).byId[itemId];
  const a = ['auction', 'wheel'].includes(via) ? room.auction : null;
  // Zehir ve doping kayıtla birlikte kalır, el değiştirse de onunla gider. İki kişi zehirlediyse yine tek sefer.
  if (a) {
    // Kayıttaki ilgili işler sonuca bağlanır; parmak izleri de buradan gelir.
    const acts = (key) => (room.log || []).filter((e) => e.t === 'act' && e.key === key && !e.out && !e.cured && e.n === a.n);
    const prints = (l) => l.map((e) => e.print).filter(Boolean);
    const ev = Object.fromEntries(['poison', 'doping'].map((k) => [k, acts(k)]));
    for (const e of Object.values(ev).flat()) e.out = { pid: p.id, item: itemId, price, via, tried: a.bids.some((b) => b.pid === e.by) };
    const burn = E.burn(room, p, itemId);
    a.fx = [
      a.poison && { key: 'poison', by: a.poison, amount: POISON, prints: prints(ev.poison) },
      a.doping && { key: 'doping', by: a.doping, amount: CARD.doping, prints: prints(ev.doping) },
      burn && { key: 'bomb', by: [], amount: burn, prints: [] },
    ].filter(Boolean);
  }
  const mod = (a?.fx || []).reduce((n, x) => n + x.amount, 0);
  const bad = (a?.fx || []).reduce((n, x) => n + Math.min(0, x.amount), 0); // Panzehir'in silebileceği kısım
  if (mod) room.poisoned = { ...room.poisoned, [itemId]: mod };
  p.roster.push({ itemId, slot: item.slot, price, boost: mod, ...(bad && { bad }), via });
  if (a) E.tick(room);
}

// En sonda sahte teklif kaldıysa geri alınır: kayıt bir önceki teklif verene, onun fiyatından gider.
function undoFake(room) {
  const a = room.auction;
  for (let i = a.bids.length - 1; a.bids[i]?.fake && a.bidder === a.bids[i].pid && a.high === a.bids[i].amount;) {
    const lie = a.lies?.find((x) => ['fbid', 'escape'].includes(x.key) && x.pid === a.bidder);
    let k = i - 1;
    while (k >= 0 && (player(room, a.bids[k].pid)?.left || (lie?.key === 'escape' && a.bids[k].pid === a.bidder))) k--;
    if (k < 0) return; // önceki teklif veren ayrılmış: blöf yapanın elinde kalır
    if (lie) lie.won = true;
    a.bids.length = k + 1;
    a.high = a.bids[k].amount;
    a.bidder = a.bids[k].pid;
    i = k;
  }
}
// Blöfler ve suçlamalar okunabilsin (ihale çoktan bitmiştir, teklif süresi değildir).
const showLies = (a) => (a.lies?.length ? 1300 : 0) + (a.accuse?.length ? 1500 : 0);

function sell(room) {
  const a = room.auction;
  if (a.lot) return endLot(room);
  undoFake(room);
  const p = player(room, a.bidder);
  if (a.coin?.includes(p.id)) a.flip = { pid: p.id, win: rnd(2) === 1 };
  const paid = priceToPay(a, p);
  p.budget -= paid;
  if (p.fund) p.fund = Math.max(0, p.fund - paid); // önce mevkiye özel para harcanır
  payTolls(room, a, p);
  // Sen al tuttu: kart, teklifi kendi vermeyen kişiye kaldı.
  const push = a.mode !== 'duel' && a.bids.at(-1)?.forced && room.log?.findLast((x) => x.key === 'force' && x.n === a.n && x.hit === p.id);
  if (push) push.out = { pid: p.id, item: a.item, price: a.high, paid };
  addToRoster(room, p, a.item, paid, 'auction');
  a.state = 'sold';
  a.result = { type: 'sold', pid: p.id, price: a.high, paid }; // price: ihale fiyatı, paid: cepten çıkan
  room.stage.results.push({ item: a.item, type: 'sold', pid: p.id, price: paid, bid: a.high });
  a.hits = Object.keys(a.guesses).filter((id) => a.guesses[id] === a.high && player(room, id) && !player(room, id).left);
  for (const id of a.hits) { player(room, id).budget += GUESS_PRIZE; player(room, id).guessed++; }
  settleLies(room);
  setTimer(room, (room.settings.fast ? 2300 : 2800) + (a.fx.length || a.flip || a.boom || a.tolls || a.cures ? 900 : 0) + showLies(a), () => nextAuction(room));
}

// Değiştir: satıştaki gider, sıradaki aynı fiyatla yerine geçer. Eski karta bakanların bilgisi yenisi için geçmez.
function swapItem(room) {
  const a = room.auction;
  const slot = curSlot(room);
  M.swapped(room);
  a.item = nextUp(room);
  saw(room, a.item);
  const veils = (room.veil || []).filter((v) => v.item === a.item);
  room.veil = [];
  a.veils = veils;
  a.lies = [...(a.lies || []), ...veils.map(veilLie)];
  const ev = room.log?.at(-1);
  if (ev?.key === 'swap') ev.now = a.item;
  Object.assign(a, { spies: [], fakeSpies: (a.fakeSpies || []).map((x) => ({ ...x, gone: true })), moods: {}, asks: {}, looks: [], scope: null });
  const next = drawItem(room, slot.key, [rivals(room, slot), true]);
  room.peek = next && next.id !== a.item ? { slot: slot.key, item: next.id } : null;
  if (a.mode !== 'reverse') extend(room, 5000, true); // yeni karta karar verecek zaman kalsın
}

function noBid(room) {
  const a = room.auction;
  if (a.lot) return endLot(room);
  const refused = [];
  for (const [id, st] of Object.entries(a.status)) {
    if (st === 'passed') room.stage.passes[id] = Math.max(0, room.stage.passes[id] - 1);
    if (st === 'refused') refused.push(id);
  }
  if (refused.length) return startWheel(room, refused);
  settleLies(room, true);
  a.state = 'discarded';
  a.result = { type: 'discarded' };
  room.stage.results.push({ item: a.item, type: 'discarded' });
  E.tick(room);
  setTimer(room, 2200 + (a.boom ? 900 : 0) + showLies(a), () => nextAuction(room));
}

function startWheel(room, ids) {
  const a = room.auction;
  settleLies(room, true); // Çarka at: ihale iptal, suçlama hakkı geri verilir
  // Geliştirici modundaki oyuncu çarkta görünür ama başkası varken çark onda durmaz; tek başınaysa normal şekilde ona gider.
  const others = ids.filter((id) => !player(room, id)?.dev);
  const winner = pick(others.length ? others : ids);
  a.state = 'wheel';
  a.result = { type: 'wheel', pid: winner, candidates: shuffle(ids), price: 0 };
  room.stage.results.push({ item: a.item, ...a.result });
  setTimer(room, ids.length > 1 ? 6500 : 3200, () => {
    const w = player(room, winner);
    if (w && !w.left) addToRoster(room, w, a.item, 0, 'wheel');
    a.state = 'given';
    setTimer(room, (a.fx?.length ? 2800 : 1800) + showLies(a), () => nextAuction(room));
  });
}

// ---------- draft (sırayla seçim) ----------
// Her slotta yılan sırasıyla seçilir (1-2-3, sonra 3-2-1). Başlangıç sırası her slotta bir kayar.
// Havuzda gereken kayıt sayısından birkaç fazlası olur; süresi biten için rastgele seçilir.
const draftTime = (room) => room.settings.bidTime * 1000 + (room.settings.fast ? 5000 : 10000);

function startDraft(room) {
  const slot = curSlot(room);
  room.phase = 'draft';
  room.stage = { slot: slot.key, passes: {}, results: [] };
  const ps = active(room).map((p) => p.id);
  const rot = room.stageIndex % ps.length;
  const base = [...ps.slice(rot), ...ps.slice(0, rot)];
  const order = [];
  for (let r = 0; r < slot.count; r++) order.push(...(r % 2 ? base.slice().reverse() : base));
  const pool = [];
  for (let i = 0; i < order.length + Math.max(2, ps.length); i++) {
    const it = drawItem(room, slot.key);
    if (it && !pool.includes(it.id)) pool.push(it.id);
  }
  room.draft = { n: ++room.seq, slot: slot.key, order, turn: 0, pool, last: null, done: false, deadline: 0 };
  draftTurn(room);
}

function draftTurn(room) {
  const d = room.draft;
  while (d.turn < d.order.length && (player(room, d.order[d.turn])?.left || !d.pool.length)) d.turn++;
  if (d.turn >= d.order.length) {
    d.done = true;
    for (const id of d.pool) room.stage.results.push({ item: id, type: 'discarded' });
    d.pool = [];
    setTimer(room, 1800, () => endStage(room));
    return;
  }
  d.deadline = Date.now() + draftTime(room);
  setTimer(room, draftTime(room), () => {
    const p = player(room, d.order[d.turn]);
    if (p && d.pool.length) draftPick(room, p, pick(d.pool), true);
  });
}

function draftPick(room, p, itemId, auto) {
  const d = room.draft;
  addToRoster(room, p, itemId, 0, 'draft');
  d.pool = d.pool.filter((id) => id !== itemId);
  room.stage.results.push({ item: itemId, type: 'draft', pid: p.id, price: 0, pick: d.turn + 1, of: d.order.length, auto });
  d.last = { pid: p.id, item: itemId, auto };
  d.turn++;
  draftTurn(room);
}

function endStage(room) {
  clearTimer(room);
  const slot = curSlot(room);
  if (!room.revealedSlots.includes(slot.key)) room.revealedSlots.push(slot.key);
  room.veil = [];
  room.stage.bets = M.stageEnd(room);
  room.hush = [];
  K.stageEnd(room);
  room.history.push(room.stage);
  room.auction = null;
  room.draft = null;
  room.phase = 'reveal';
  const ns = cat(room).slots[room.stageIndex + 1];
  const next = ns && drawItem(room, ns.key, [rivals(room, ns), false]);
  room.peek = next ? { slot: ns.key, item: next.id } : null;
}

// ---------- koruma / takas / joker ----------
// Hızlı modda kadro küçük: takasa yer kalsın diye en fazla 2 koruma.
const protectCount = (room) => Math.min(room.players.length, room.settings.fast ? 2 : 5);

function startProtect(room) {
  M.flush(room);
  E.fizz(room); // havuz erken bittiyse elde bomba kalmasın
  room.cash = {}; // ihaleler bitti, herkesin gerçek parası görünür
  room.phase = 'protect';
  room.protect = {};
  room.captain = {};
}

// Kaptan el değiştirirse eski sahibi bonusu kaybeder (geri alırsa döner); alan için normal kayıttır.
const isCaptain = (room, pid, itemId) => room.captain?.[pid] === itemId;

function startTrade(room) {
  room.phase = 'trade';
  room.trades = {};
}

function resolveTrades(room) {
  const reqs = shuffle(
    active(room).flatMap((p) => (room.trades[p.id] || []).map((t) => ({ from: p.id, ...t }))),
  ).filter((t) => !player(room, t.target)?.left);
  const moved = new Set();
  room.tradeResults = reqs.map((t) => {
    const from = player(room, t.from);
    const target = player(room, t.target);
    if ((room.protect[t.target] || []).includes(t.take)) return { ...t, result: 'burned' };
    const ti = target.roster.findIndex((r) => r.itemId === t.take);
    const fi = from.roster.findIndex((r) => r.itemId === t.give);
    if (moved.has(t.take) || moved.has(t.give) || ti < 0 || fi < 0) return { ...t, result: 'conflict' };
    const takeEntry = target.roster[ti];
    const giveEntry = from.roster[fi];
    target.roster[ti] = { ...giveEntry, via: 'trade' };
    from.roster[fi] = { ...takeEntry, via: 'trade' };
    moved.add(t.take);
    moved.add(t.give);
    return { ...t, result: 'done', cap: isCaptain(room, t.target, t.take) };
  });
  room.phase = 'tradeResult';
}

function jokerTypes(room) {
  const lay = cat(room).layout;
  return Object.keys(JOKERS).filter((k) => JOKERS[k].target !== 'line' || (lay && JOKERS[k].rows.some((i) => lay[i]?.length)));
}
function lineSlots(room, key) {
  const lay = cat(room).layout || [];
  return new Set(JOKERS[key].rows.flatMap((i) => lay[i] || []));
}

function startJokers(room) {
  room.phase = 'joker';
  room.jokers = {};
  room.jokerHands = {};
  const types = jokerTypes(room);
  for (const p of active(room)) room.jokerHands[p.id] = shuffle(types).slice(0, JOKER_COUNT);
}

function resolveJokers(room) {
  const res = (room.jokerResults = []);
  const order = shuffle(active(room));
  const J = (p) => room.jokers[p.id] || {};
  // 1) Hırsız: zorla takas (koruma işlemez)
  for (const p of order) {
    const s = J(p).steal;
    if (!s) continue;
    const t = player(room, s.target);
    const ti = t ? t.roster.findIndex((r) => r.itemId === s.take) : -1;
    const fi = p.roster.findIndex((r) => r.itemId === s.give);
    if (ti < 0 || fi < 0) { res.push({ pid: p.id, type: 'steal', ok: false, target: s.target, item: s.take, old: s.give }); continue; }
    const take = t.roster[ti];
    t.roster[ti] = { ...p.roster[fi], via: 'joker' };
    p.roster[fi] = { ...take, via: 'joker' };
    res.push({ pid: p.id, type: 'steal', ok: true, target: t.id, item: s.take, old: s.give, cap: isCaptain(room, t.id, s.take) });
  }
  // 2) İade
  for (const p of order) {
    const id = J(p).reroll;
    if (!id) continue;
    const i = p.roster.findIndex((r) => r.itemId === id);
    const item = i >= 0 && drawItem(room, p.roster[i].slot);
    if (!item) { res.push({ pid: p.id, type: 'reroll', ok: false, old: id }); continue; }
    p.roster[i] = { itemId: item.id, slot: item.slot, price: 0, boost: 0, via: 'joker' };
    res.push({ pid: p.id, type: 'reroll', ok: true, old: id, item: item.id });
  }
  // 3) Hat jokerleri, +10, sabotaj
  for (const p of order) {
    const j = J(p);
    for (const key of Object.keys(j)) {
      if (JOKERS[key].target !== 'line') continue;
      const slots = lineSlots(room, key);
      const hit = p.roster.filter((r) => slots.has(r.slot));
      for (const r of hit) r.boost = (r.boost || 0) + JOKERS[key].amount;
      res.push({ pid: p.id, type: key, ok: hit.length > 0, amount: JOKERS[key].amount, count: hit.length });
    }
    if (j.boost) {
      const r = p.roster.find((x) => x.itemId === j.boost);
      if (r) r.boost = (r.boost || 0) + JOKERS.boost.amount;
      res.push({ pid: p.id, type: 'boost', ok: !!r, item: j.boost, amount: JOKERS.boost.amount });
    }
    if (j.sabotage) {
      const t = player(room, j.sabotage.target);
      const r = t && t.roster.find((x) => x.itemId === j.sabotage.item);
      if (r) r.boost = (r.boost || 0) + JOKERS.sabotage.amount;
      res.push({ pid: p.id, type: 'sabotage', ok: !!r, target: j.sabotage.target, item: j.sabotage.item, amount: JOKERS.sabotage.amount });
    }
  }
  room.phase = 'jokerResult';
}

// Oyun ortasında ayrılan oyuncu: kadrosu sonuçlarda görünür ama artık oynamaz.
function leaveMidGame(room, p) {
  p.left = true;
  const rest = active(room);
  if (rest.length < 2 && room.phase !== 'final') {
    // Tek kişi kaldıysa oyun biter, odaya (lobiye) dönülür.
    clearTimer(room);
    room.old = [];
    resetGame(room);
    return;
  }
  const a = room.auction;
  if (a?.steal && [a.steal.by, a.steal.from].includes(p.id)) E.finishSteal(room);
  E.gone(room, p);
  M.gone(room, p);
  if (room.cash) delete room.cash[p.id];
  if (room.phase === 'auction' && a && a.mode === 'sealed') {
    delete a.status[p.id];
    delete a.sealed[p.id];
    if (a.state === 'bidding') {
      if (!Object.keys(a.status).length) nextAuction(room);
      else sealedDone(room);
    }
  } else if (room.phase === 'auction' && a) {
    delete a.status[p.id];
    if (a.state === 'bidding') {
      if (a.bidder === p.id) {
        a.bids = a.bids.filter((b) => b.pid !== p.id);
        const last = a.bids.at(-1);
        a.high = last ? last.amount : 0;
        a.bidder = last ? last.pid : null;
        if (a.bidder && a.status[a.bidder] !== 'muted') a.status[a.bidder] = 'in';
      }
      delete a.sealed[p.id];
      if (!checkResolve(room) && !Object.keys(a.status).length) nextAuction(room);
      else if (a.state === 'bidding' && a.mode === 'duel') sealedDone(room);
    }
  }
  if (room.frames) for (const [by, of] of Object.entries(room.frames)) if (by === p.id || of === p.id) delete room.frames[by];
  if (room.phase === 'final') votesDone(room);
  if (room.phase === 'prep') prepDone(room);
  if (room.phase === 'draft' && room.draft && !room.draft.done && room.draft.order[room.draft.turn] === p.id) draftTurn(room);
  if (room.phase === 'protect' && rest.every((x) => room.protect[x.id])) startTrade(room);
  else if (room.phase === 'trade' && rest.every((x) => room.trades[x.id])) resolveTrades(room);
  else if (room.phase === 'joker' && rest.every((x) => room.jokers[x.id])) resolveJokers(room);
}

// Takım uyumu: her kadro oyuncusu için kimya bonusu (itemId -> +0..+3).
function chemistry(room, p) {
  const c = cat(room);
  const club = {};
  const nat = {};
  const info = (r) => c.byId[r.itemId].info || [];
  // Kategori bir alanın uyumunu kapatabilir (chem: [null, 'tarz'] gibi).
  const chemKeys = (r) => {
    const [cl, na] = info(r);
    return [c.chem[0] && cl && !CHEM_SKIP.has(cl) ? cl : null, c.chem[1] && na ? na : null];
  };
  for (const r of p.roster) {
    const [cl, na] = chemKeys(r);
    if (cl) club[cl] = (club[cl] || 0) + 1;
    if (na) nat[na] = (nat[na] || 0) + 1;
  }
  const out = {};
  for (const r of p.roster) {
    const [cl, na] = chemKeys(r);
    const k = cl ? club[cl] : 0;
    const n = na ? nat[na] : 0;
    out[r.itemId] = Math.min(CHEM_MAX, (k >= 3 ? 2 : k === 2 ? 1 : 0) + (n >= 4 ? 2 : n === 3 ? 1 : 0));
  }
  return out;
}

function scores(room) {
  const c = cat(room);
  return active(room)
    .map((p) => {
      const chem = chemistry(room, p);
      const base = p.roster.reduce((s, r) => s + c.byId[r.itemId].rating + (r.boost || 0), 0);
      const chemSum = p.roster.reduce((s, r) => s + (chem[r.itemId] || 0), 0);
      const n = p.roster.length || 1;
      const cp = p.roster.find((r) => isCaptain(room, p.id, r.itemId));
      const total = base + chemSum + (cp ? c.byId[cp.itemId].rating + (cp.boost || 0) + (chem[cp.itemId] || 0) : 0);
      const spent = p.roster.reduce((s, r) => s + r.price, 0);
      const r1 = (x) => Math.round(x * 10) / 10;
      const raw = r1(total / (n + (cp ? 1 : 0)));
      const loan = p.loan ? LOAN.cost : 0;
      // Kadro gücü: jokerler dahil 90 ve üstü her kayıt ek puan getirir.
      const stars = extra(room, 'stars') ? p.roster.filter((r) => c.byId[r.itemId].rating + (r.boost || 0) >= STAR.min).length : 0;
      const star = r1((stars * STAR.bonus) / n);
      const avg = r1(raw + star - loan);
      const [b1, c1] = [r1(base / n), r1(chemSum / n)];
      return { pid: p.id, avg, base: b1, chem: c1, cap: cp ? r1(raw - b1 - c1) : null, loan, stars, star, total, spent, budget: p.budget };
    })
    .sort((a, b) => b.avg - a.avg || b.budget - a.budget);
}

// Oylama ve gerçekler: at 0 oylama, 1..n sıradaki olay, sonra oylamanın cevabı.
function startTruth(room) {
  room.past = null;
  if (!extra(room, 'cards') || room.settings.mode === 'draft') return;
  room.past = facts.grudges(room);
  room.truth = { step: 'vote', at: 0, votes: {}, seen: [], open: false, items: [], deadline: Date.now() + TRUTH.show / SPEED };
  setTimer(room, TRUTH.show, () => openVote(room));
}
function openVote(room) {
  const t = room.truth;
  if (t?.step !== 'vote' || t.open) return;
  Object.assign(t, { open: true, deadline: Date.now() + TRUTH.vote / SPEED });
  setTimer(room, TRUTH.vote, () => truthNext(room));
}
// Bağlı herkes oy verdiyse oylama biter; bağlı herkes gösteriyi bitirdiyse süre başlar. Bağlantısı kopan beklenmez.
function votesDone(room) {
  const t = room.truth;
  if (t?.step !== 'vote') return;
  const ps = humans(room).filter((x) => isOn(room, x));
  if (ps.length && ps.every((x) => t.votes[x.id])) truthNext(room);
  else if (ps.length && ps.every((x) => t.votes[x.id] || t.seen?.includes(x.id))) openVote(room);
}
// Biri bağlandı ya da koptu: bekleyen bir şey varsa yeniden bakılır.
function presence(room) {
  M.presence(room);
  if (room.phase !== 'final' || room.truth?.step !== 'vote') return;
  const was = `${room.truth.step}${room.truth.open}`;
  votesDone(room);
  if (`${room.truth.step}${room.truth.open}` !== was) changed(room);
}
function truthNext(room) {
  const t = room.truth;
  if (!t || t.step === 'done') return;
  clearTimer(room);
  if (t.step === 'vote') { t.items = facts.write(room, cat(room), CARDS); t.verdict = facts.verdict(room); }
  t.at++;
  t.step = t.at > t.items.length ? 'done' : 'facts';
  t.deadline = null;
  if (t.step === 'facts') { t.deadline = Date.now() + TRUTH.fact; setTimer(room, TRUTH.fact, () => truthNext(room)); }
}
// Ekrana sadece açılmış olanlar gider; sıradakiler ve kimin kime oy verdiği gitmez.
function nightView(room, pid) {
  const t = room.phase === 'final' && room.truth;
  if (!t) return null;
  return { step: t.step, open: !!t.open, seen: !!t.seen?.includes(pid), at: t.at, total: t.items.length, deadline: t.deadline, voted: Object.keys(t.votes), mine: t.votes[pid] || null, items: t.items.slice(0, t.at).map(({ ev, kind, ...x }) => x), verdict: t.step === 'done' ? t.verdict : null };
}

// Oyun biter: sıralama sezon tablosuna işlenir (oyun başına bir kez).
function finish(room) {
  room.phase = 'final';
  if (room.seasonRecorded) return;
  room.seasonRecorded = true;
  if (!room.season) room.season = { games: 0, table: {} };
  room.season.games++;
  const sc = scores(room);
  sc.forEach((s, i) => {
    const p = player(room, s.pid);
    const row = (room.season.table[p.id] = room.season.table[p.id] || { name: p.name, color: p.color, pts: 0, wins: 0, played: 0 });
    row.name = p.name;
    row.color = p.color;
    row.emoji = p.emoji;
    row.played++;
    row.pts += SEASON_POINTS[i] || 0;
    if (i === 0) row.wins++;
  });
  startTruth(room);
}

function seasonView(room) {
  const t = room.season || { games: 0, table: {} };
  const rows = Object.entries(t.table).map(([pid, r]) => ({ pid, ...r })).sort((a, b) => b.pts - a.pts || b.wins - a.wins);
  return { games: t.games, rows };
}

// ---------- oyun sonu: ödül töreni ve karne ----------
// Kelepir / fiyasko ölçüsü (istemcideki açıklama damgalarıyla aynı kural).
function stampOf(room, rating, price, type) {
  const B = room.settings.budget;
  if (type === 'sold' && ((price >= Math.max(8, B * 0.12) && rating < 80) || (price >= B * 0.25 && rating < 85))) return 'fiasco';
  if (rating >= 86 && (type === 'wheel' || price <= Math.max(2, B * 0.04))) return 'bargain';
  return null;
}

function awards(room) {
  const c = cat(room);
  const B = room.settings.budget;
  const sc = scores(room);
  const inGame = new Set(sc.map((s) => s.pid));
  const name = (id) => c.byId[id].name;
  const rating = (id) => c.byId[id].rating + (room.poisoned?.[id] || 0);
  const results = room.history.flatMap((h) => h.results).filter((r) => inGame.has(r.pid));
  const out = [];
  const add = (icon, title, pid, text) => out.push({ icon, title, pid, text });

  // Fiyasko: pahalı alınıp düşük çıkan.
  const fiasco = results
    .filter((r) => r.type === 'sold' && r.price >= Math.max(5, B * 0.08) && rating(r.item) < 85)
    .map((r) => ({ r, score: (r.price / B) * 100 - (rating(r.item) - 70) * 1.5 }))
    .sort((x, y) => y.score - x.score)[0];
  if (fiasco) add('💸', 'Fiyasko', fiasco.r.pid, `${name(fiasco.r.item)} için $${fiasco.r.price} verdi, ${rating(fiasco.r.item)} çıktı`);

  // Kelepir: çok ucuza alınan yüksek reyting (çarktan gelenler "Çark şanslısı"na gider).
  const bargain = results
    .filter((r) => r.type === 'sold' && r.price <= Math.max(3, B * 0.05) && rating(r.item) >= 84)
    .sort((x, y) => rating(y.item) - y.price - (rating(x.item) - x.price))[0];
  if (bargain) add('🤑', 'Kelepir', bargain.pid, `${name(bargain.item)} (${rating(bargain.item)}) için sadece $${bargain.price} verdi`);

  // Çark: en iyi çark çıkışı şanslıya, en kötüsü kurbana.
  const wheel = results.filter((r) => r.type === 'wheel').sort((x, y) => rating(y.item) - rating(x.item));
  if (wheel.length && rating(wheel[0].item) >= 80) add('🎡', 'Çark şanslısı', wheel[0].pid, `Çark ona ${name(wheel[0].item)} (${rating(wheel[0].item)}) verdi`);
  const worstWheel = wheel.at(-1);
  if (worstWheel && worstWheel !== wheel[0] && rating(worstWheel.item) < 78) add('🤡', 'Çark kurbanı', worstWheel.pid, `İstemediği ${name(worstWheel.item)} (${rating(worstWheel.item)}) çarkla ona kaldı`);

  // Takas kurbanı: takasta ya da hırsız jokerinde en çok kaybeden.
  const losses = [
    ...room.tradeResults.filter((t) => t.result === 'done').map((t) => ({ pid: t.target, lost: t.take, got: t.give })),
    ...room.jokerResults.filter((j) => j.type === 'steal' && j.ok).map((j) => ({ pid: j.target, lost: j.item, got: j.old })),
  ]
    .filter((l) => inGame.has(l.pid) && rating(l.lost) > rating(l.got))
    .sort((x, y) => rating(y.lost) - rating(y.got) - (rating(x.lost) - rating(x.got)));
  if (losses[0]) add('😭', 'Takas kurbanı', losses[0].pid, `${name(losses[0].lost)} (${rating(losses[0].lost)}) gitti, yerine ${name(losses[0].got)} (${rating(losses[0].got)}) geldi`);

  // Kaptan avcısı: takasla ya da hırsızla rakip kaptanı alan.
  const hunt = [
    ...room.tradeResults.filter((t) => t.cap).map((t) => ({ pid: t.from, item: t.take })),
    ...room.jokerResults.filter((j) => j.cap).map((j) => ({ pid: j.pid, item: j.item })),
  ].filter((h) => inGame.has(h.pid)).sort((x, y) => rating(y.item) - rating(x.item))[0];
  if (hunt) add('🎯', 'Kaptan avcısı', hunt.pid, `Rakibin kaptanı ${name(hunt.item)} (${rating(hunt.item)}) elinden alındı`);

  // Kâhin: fiyatı en çok bilen. Ajan: casus hakkının hepsini kullanan.
  const seers = room.players.filter((p) => inGame.has(p.id) && p.guessed > 0).sort((x, y) => y.guessed - x.guessed);
  if (seers[0]) add('🔮', 'Kâhin', seers[0].id, `${seers[0].guessed} kez fiyatı tam bildi`);
  const agent = room.settings.mode !== 'draft' && extra(room, 'spy') && room.players.find((p) => inGame.has(p.id) && p.spyLeft === 0);
  if (agent) add('🕵️', 'Ajan', agent.id, `Casuslara $${SPY_COUNT * SPY_COST} harcadı`);

  // Draft: geç turda seçilen en yüksek reyting (gizli cevher) ve ilk seçimde gelen hayal kırıklığı.
  const drafts = results.filter((r) => r.type === 'draft');
  const gem = drafts.filter((r) => r.pick >= 3 && r.pick > r.of / 2 && rating(r.item) >= 85).sort((x, y) => rating(y.item) - rating(x.item))[0];
  if (gem) add('💎', 'Gizli cevher', gem.pid, `${name(gem.item)} (${rating(gem.item)}) ${gem.pick}. sırada kaldı, o aldı`);
  const bust = drafts.filter((r) => r.pick === 1 && rating(r.item) < 82).sort((x, y) => rating(x.item) - rating(y.item))[0];
  if (bust) add('📉', 'Draft hayal kırıklığı', bust.pid, `İlk seçim hakkıyla ${name(bust.item)} (${rating(bust.item)}) aldı`);

  // Cimri dahi: ilk ikide az harcayan. Müsrif: en çok harcayıp sonuncu olan.
  if (sc.length >= 2) {
    const thrifty = sc.slice(0, 2).filter((s) => s.spent <= B * 0.6).sort((x, y) => x.spent - y.spent)[0];
    if (thrifty && sc.every((s) => s.pid === thrifty.pid || s.spent > thrifty.spent))
      add('🧠', 'Cimri dahi', thrifty.pid, `Sadece $${thrifty.spent} harcayıp ${sc.indexOf(thrifty) + 1}. oldu`);
    const last = sc.at(-1);
    if (sc.every((s) => s.pid === last.pid || s.spent < last.spent)) add('🛍️', 'Müsrif', last.pid, `$${last.spent} harcadı, yine de sonuncu`);
  }

  // Hiç ödül almayana teselli: kadrosundaki en iyi kayıt.
  for (const s of sc) {
    if (out.some((x) => x.pid === s.pid)) continue;
    const p = player(room, s.pid);
    const best = p.roster.slice().sort((x, y) => rating(y.itemId) - rating(x.itemId))[0];
    if (best) add('🥄', 'Teselli ödülü', s.pid, `En azından ${name(best.itemId)} (${rating(best.itemId)}) onda`);
  }
  return out;
}

const DEFAULT_TITLES = [[90, '👑 Efsane kadro'], [86, '🔥 Çok güçlü'], [82, '💪 Sağlam'], [78, '🙂 İdare eder'], [0, '🥲 Zor bir sezon']];

// Karne: her oyuncunun kadrosundan kısa, komik bir özet (yaşam tarzında hayat hikâyesi).
function reportCards(room) {
  const c = cat(room);
  const story = c.story || {};
  const titles = story.titles || DEFAULT_TITLES;
  return scores(room).map((s) => {
    const p = player(room, s.pid);
    const items = p.roster.map((r) => ({ ...c.byId[r.itemId], value: c.byId[r.itemId].rating + (r.boost || 0) }));
    const sorted = items.slice().sort((x, y) => y.value - x.value);
    const best = sorted[0];
    const worst = sorted.at(-1);
    const lines = [];
    // Baskın tarz (yaşam tarzında ikinci bilgi alanı).
    if (story.styles) {
      const count = {};
      for (const it of items) if (it.info[1]) count[it.info[1]] = (count[it.info[1]] || 0) + 1;
      const [top, n] = Object.entries(count).sort((x, y) => y[1] - x[1])[0] || [];
      if (top) lines.push(`🎭 ${story.styles[top] || top} (${n}/${items.length} ${top})`);
    }
    for (const key of story.spotlight || []) {
      const it = items.find((x) => x.slot === key);
      const slot = c.slots.find((x) => x.key === key);
      if (it && slot) lines.push(`${slot.icon || '•'} ${slot.label}: ${it.name}${story.notes && it.info[0] ? ` (${it.info[0].toLocaleLowerCase('tr')})` : ''}`);
    }
    if (best) lines.push(`⭐ ${story.best || 'Yıldızı'}: ${best.name} (${best.value})`);
    const capId = room.captain?.[s.pid];
    if (capId) { const it = items.find((x) => x.id === capId); lines.push(it ? `🅒 Kaptan: ${it.name} (${it.value})` : `💔 Kaptanı ${c.byId[capId].name} gitti, bonussuz kaldı`); }
    if (worst && worst !== best) lines.push(`🫣 ${story.worst || 'Kara lekesi'}: ${worst.name} (${worst.value})`);
    if (best && worst && best.value - worst.value >= 20) lines.push(`🤔 ${best.name} var ama ${worst.name}…`);
    return { pid: s.pid, title: (titles.find(([min]) => s.avg >= min) || titles.at(-1))[1], lines };
  });
}

// Geliştirici modu: sadece açan oyuncunun görünümüne, açık artırmadaki ve sıradaki kaydın reytingi eklenir.
function devView(room, pid) {
  const p = player(room, pid);
  if (!p?.dev) return null;
  const c = cat(room);
  const brief = (id) => { const it = id && c.byId[id]; return it ? { name: it.name, rating: it.rating } : null; };
  return {
    cur: room.phase === 'auction' && room.auction ? brief(room.auction.item) : null,
    next: ['auction', 'reveal'].includes(room.phase) ? brief(room.peek?.item) : null,
    pool: room.phase === 'draft' && room.draft ? Object.fromEntries(room.draft.pool.map((id) => [id, c.byId[id].rating])) : null,
  };
}

function setDev(room, p, on) {
  p.dev = !!on;
  changed(room);
}

// ---------- oyuncuya gönderilen görünüm ----------
// Kullanılan bir kartın bu kişiye görünen hali. İmzasız işte ad yalnızca yapana gider; gerçek ve sahte iz aynı alandadır.
function cardView(a, x, pid) {
  const c = CARDS[x.key];
  const own = !!pid && x.pid === pid;
  if (x.fake && x.key === 'half') return live(a) && !own ? { pid: x.pid, key: x.key, target: null } : null; // sahte indirim: gerçeğiyle aynı kayıt
  if (x.fake) return live(a) && !own ? { pid: null, key: x.key, target: x.target, print: x.print } : null; // sahte susturma, ihale bitince blöflerde açıklanır
  if (!c?.anon) return !c?.secret || own ? { pid: x.pid, key: x.key, target: x.target, ...(x.end && { end: x.end }) } : null;
  // Kalkan, Ayna ya da iptal: herkes görür. Ayna'dan dönen saldırıda ad (gerçek ya da İftira'nınki) back alanındadır.
  if (x.end) return { pid: own ? pid : null, key: x.key, target: x.target, print: null, end: x.end, ...(x.back && { back: x.back }) };
  if (own) return { pid, key: x.key, target: x.target, print: c.secret ? null : x.print, ...(x.dud && { dud: true }), ...(x.wait && { wait: true }) };
  if (c.secret || x.dud || x.wait || (c.whisper && x.target !== pid)) return null;
  return { pid: null, key: x.key, target: x.target, print: x.print };
}

function view(room, pid, connected) {
  const c = cat(room);
  const late = ['protect', 'trade', 'tradeResult', 'joker', 'jokerResult', 'final'].includes(room.phase);
  const item = (id) => {
    const it = c.byId[id];
    const open = late || room.revealedSlots.includes(it.slot);
    return { id, name: it.name, slot: it.slot, info: it.info, image: it.image, rating: open ? it.rating : null, form: open ? it.form || 0 : 0, poison: room.poisoned?.[id] || 0, career: open ? it.career : null };
  };
  const a = room.auction;
  const shown = ['sold', 'given'].includes(a?.state); // zehir ancak kayıt birine gidince açıklanır
  const see = a && !a.lot && shownItem(a, pid);
  // Satılan joker herkese açık; blöfün hangisi olduğunu sadece alan görür.
  const lot = a?.lot && (() => {
    const L = CARDS[a.lot];
    const open = !L.bluff || (a.state === 'sold' && a.bidder === pid);
    return { bluff: !!L.bluff, key: open ? a.lot : null, icon: open ? L.icon : '🎭', name: open ? L.name : 'Gizli blöf', desc: open ? L.desc : 'Hangi blöf olduğunu sadece alan görür.' };
  })();
  const ended = a && !['bidding', 'wheel'].includes(a.state); // blöfler ihale bitince açıklanır
  const veilView = (v) => ({ key: v.key, item: item(v.item), as: v.as ? item(v.as) : null });
  const dark = a && isBlind(a, pid);
  const showProtect = ['tradeResult', 'joker', 'jokerResult', 'final'].includes(room.phase);
  return {
    now: Date.now(),
    me: pid,
    code: room.code,
    hostId: room.hostId,
    phase: room.phase,
    emojis: room.phase === 'lobby' ? EMOJIS : undefined,
    settings: { ...room.settings, extras: Object.fromEntries(EXTRAS.map((k) => [k, extra(room, k)])) },
    rules: { spyCount: SPY_COUNT, spyCost: SPY_COST, loan: LOAN, formMax: FORM_MAX, guessPrize: GUESS_PRIZE, star: STAR, cardCount: CARD_COUNT, deal: dealOf(room).map(({ name, n }) => ({ name, n })), lie: lieOn(room) ? { count: LIAR.count, win: LIAR.win, lose: LIAR.lose } : null },
    category: { id: c.id, name: c.name, fields: c.fields, ratingLabel: c.ratingLabel, slots: c.slots, layout: c.layout, chem: c.chem, unit: c.unit, slotWord: c.slotWord, theme: c.theme },
    stageIndex: room.stageIndex,
    passes: room.stage?.passes || {},
    players: room.players.map((p) => { const chem = chemistry(room, p); return {
      id: p.id,
      name: p.name,
      color: p.color,
      emoji: p.emoji || null,
      budget: shownBudget(room, p, pid),
      fund: p.fund || 0,
      online: !!p.bot || connected.has(p.id),
      bot: !!p.bot,
      left: !!p.left,
      spyLeft: spyShown(a, p, pid),
      loan: !!p.loan,
      hasPenalty: !!p.penalty,
      roster: p.roster.map((r) => ({ ...item(r.itemId), price: r.price, boost: r.boost, via: r.via, chem: chem[r.itemId] || 0 })),
      // Kaptan takasta herkese açılır; korunup korunmadığı gizli kalır.
      captain: p.id === pid || showProtect || room.phase === 'trade' ? room.captain?.[p.id] || null : null,
      protected: showProtect || p.id === pid ? room.protect[p.id] || null : null,
      ready:
        (room.phase === 'prep' && !!room.prep.ready[p.id]) ||
        (room.phase === 'protect' && !!room.protect[p.id]) ||
        (room.phase === 'trade' && !!room.trades[p.id]) ||
        (room.phase === 'joker' && !!room.jokers[p.id]),
    }; }),
    auction: a && {
      n: a.n,
      // Gizli kutu: teklif sürerken ne olduğu kimseye gönderilmez.
      lot: lot || null,
      item: lot
        ? { id: 'kart', name: lot.name, slot: 'KART', info: [], image: null, rating: null, career: null, icon: lot.icon }
        : see.box
        ? { id: 'gizli', name: 'Gizli kutu', slot: a.slot, info: [], image: null, rating: null, career: null, mystery: true }
        : item(see.id),
      blind: !!dark,
      banned: a.banned || [],
      breath: a.breath || [], // bu ihalede Sustur, Körebe ve Kırmızı karttan korunanlar
      high: dark ? 0 : shownHigh(a, pid),
      bidder: dark ? null : a.bidder,
      bids: dark ? [] : a.bids.slice(-6).map((b) => ({ pid: b.pid, amount: shownBid(a, b, pid) })),
      bidCount: dark ? 0 : a.bids.length,
      bidId: dark || !a.bidder ? null : a.bids.at(-1)?.id ?? null,
      // Suçlamalar ihale bitene kadar sadece yapanın "mine" alanında, sonucu yazmadan durur.
      accuse: ended ? (a.accuse || []).map((x) => (x.void ? { by: x.by, of: x.of, amount: x.amount, void: true } : { by: x.by, of: x.of, amount: x.amount, truth: x.truth, key: x.key, paid: x.paid })) : [],
      status: Object.fromEntries(Object.keys(a.status).map((id) => [id, shownStatus(a, id, pid)])),
      total: a.total,
      spies: live(a) ? (a.looks || a.spies || []).filter((id) => a.spies.includes(id) || (id !== pid && fakeSpy(a, id))) : a.spies || [], // sıra da ele vermez
      moods: a.moods || {}, // casusla bakanların yüzü
      hammer: !!a.hammer,
      spied: pid && !a.lot && a.spies?.includes(pid) ? c.byId[a.item].rating : null,
      myGuess: a.guesses?.[pid] ?? null,
      guesses: a.state === 'sold' ? a.guesses : null,
      hits: a.hits || [],
      cards: (a.cards || []).map((x) => cardView(a, x, pid)).filter(Boolean),
      half: live(a) ? (a.cards || []).filter((x) => x.key === 'half' && (!x.fake || x.pid !== pid)).map((x) => x.pid) : a.half || [],
      touches: a.touches || 0, // karta kaç kez dokunuldu: zehir mi, doping mi, numara mı, burada yazmaz
      cures: ended ? a.cures || [] : [],
      boom: ended && !!a.boom, // bomba bu ihalenin sonunda patladı
      raise: a.raise || [], // [{ by, of }]
      tolls: a.tolls || [],
      coin: a.coin || [],
      flip: a.flip || null,
      // Kimin yaptığı yazılmaz: sadece kendi işin (mine) ve kalan parmak izleri.
      fx: shown ? (a.fx || []).map((x) => ({ key: x.key, amount: x.amount, mine: !!pid && x.by.includes(pid), prints: x.prints || [] })) : [],
      lies: ended ? (a.lies || []).map((x) => { const anon = !!CARDS[x.key]?.anon || (!!x.of && x.of !== x.pid); return { ...x, pid: anon && x.pid !== pid ? null : x.pid, as: x.as ? item(x.as) : null }; }) : [],
      // Sadece sahibine: bu ihalede yaptığı blöf, çaldığı kart ve kurduğu perdeler.
      mine: pid && live(a) ? {
        bluff: a.lies?.find((x) => x.pid === pid && !CARDS[x.key]?.next)?.key || null,
        stole: a.stole?.[pid] || null,
        steal: a.steal?.by === pid ? { from: a.steal.from, options: a.steal.opts, until: a.steal.until } : null,
        lost: a.lost?.[pid] || null, // elinden giden kart: ne olduğunu bilir, kimin aldığını bilmez
        frame: room.frames?.[pid] || null,
        puffArm: a.puffArm?.[pid] || null,
        veil: a.veils?.filter((v) => v.pid === pid).map(veilView)[0] || null,
        nextVeil: room.veil?.filter((v) => v.pid === pid).map(veilView)[0] || null,
        puffed: a.bidder === pid && shownHigh(a, null) !== a.high ? shownHigh(a, null) : null,
        lieBlock: lieOn(room) ? lieBlock(room, player(room, pid)) : null,
        accused: (a.accuse || []).filter((x) => x.by === pid).map((x) => ({ of: x.of, amount: x.amount }))[0] || null,
        cash: room.cash?.[pid] ? { as: room.cash[pid].on ? shownBudget(room, player(room, pid), null) : player(room, pid)?.budget + room.cash[pid].off, left: room.cash[pid].left, on: room.cash[pid].on } : null,
        cap: a.coin?.includes(pid) ? capOf(a, player(room, pid)) : null,
        ask: a.asks?.[pid] && !a.asks[pid].mood ? { until: a.asks[pid].until } : null, // casus yüzünü seçme
        spyAs: a.fakeSpies?.some((x) => x.pid === pid && x.by !== pid && !x.gone) || false, // biri senin adına casus yolladı
        range: room.scoped?.[pid]?.item === a.item ? [room.scoped[pid].lo, room.scoped[pid].lo + CARD.range - 1] : null,
      } : null,
      scoped: pid && a.scope?.[pid] ? { ...item(a.scope[pid].item), lo: a.scope[pid].lo, hi: a.scope[pid].lo + CARD.range - 1 } : null, // dürbün: sadece bakana
      mode: see.box && a.mode === 'open' ? 'mystery' : a.mode || 'open',
      boxed: live(a) ? !!see.box : !!a.boxed,
      duel: a.duel || null,
      base: a.base || 0,
      fall: a.mode === 'reverse' ? { start: a.start, at: a.fallAt, ms: a.fallMs } : null,
      sealedIn: ['sealed', 'duel'].includes(a.mode) ? Object.keys(a.sealed || {}) : [],
      mySealed: ['sealed', 'duel'].includes(a.mode) && a.sealed ? a.sealed[pid] ?? null : null,
      reveal: a.state !== 'bidding' ? a.reveal || null : null,
      tie: !!a.tie,
      state: a.state,
      deadline: a.deadline,
      result: a.result,
    },
    // Bomba: kimde olduğu herkese açık; ne zaman patlayacağı hiçbir ekrana gitmez. boom: duyurulan son olay.
    bomb: room.bomb && ['auction', 'reveal', 'crisis'].includes(room.phase) ? { holder: room.bomb.holder, by: room.bomb.by, from: room.bomb.from, mine: player(room, pid) ? E.passes(room, player(room, pid)) : null } : null,
    masa: M.view(room, pid),
    boom: room.boom ? { ...room.boom, item: room.boom.item ? item(room.boom.item) : null } : null,
    crisis: room.crisis && room.crisis.stage === room.stageIndex && ['crisis', 'auction'].includes(room.phase)
      ? { id: room.crisis.id, stage: room.crisis.stage, changes: room.crisis.changes, mine: room.crisis.mine?.[pid] || null, icon: CRISES[room.crisis.id].icon, title: CRISES[room.crisis.id].title, text: room.crisis.text || CRISES[room.crisis.id].text, tag: CRISES[room.crisis.id].kaos ? !!(CRISES[room.crisis.id].rain || CRISES[room.crisis.id].fund) : !room.crisis.changes.length }
      : null,
    // İhale kartları: eli sadece sahibine gider; rakipler ve TV kaç tane kaldığını da görmez.
    myCards: room.phase !== 'lobby' && player(room, pid)
      ? cardsOf(room, pid).map((k) => {
        const c = CARDS[k];
        const p = player(room, pid);
        const on = room.phase === 'auction' && live(a);
        return { key: k, bluff: !!c.bluff, block: cardBlock(room, p, k), swap: room.phase === 'prep' && !room.prep.ready[pid] && !room.prep.swapped[pid] && swapOptions(room, p, k).length > 0, targets: !on ? null : E.isAttack(k) ? E.targets(room, p, k) : c.targets ? c.targets(room, p, a) : null, barred: !on ? null : E.isAttack(k) ? E.barred(room, p, k) : c.barred?.(room, p, a) || null, options: on && c.options ? c.options(room, p, a) : null };
      })
      : [],
    cardInfo: Object.fromEntries(Object.entries(CARDS).map(([k, x]) => [k, { icon: x.icon, name: x.name, desc: x.desc, short: x.short, when: x.when, cls: x.cls, bluff: !!x.bluff, table: !!x.table, step: x.step || null, ask: x.ask || null, gone: kaos(room) ? k === 'ifra' : !!x.kaos, anon: !!x.anon, secret: !!x.secret, reverse: x.rounds.includes('reverse') }])),
    cardClasses: CLASSES,
    myFrame: kaos(room) && extra(room, 'cards') && player(room, pid) ? { left: player(room, pid).frameLeft || 0, block: frameBlock(room, player(room, pid)) } : null, // ücretsiz İftira: sadece sahibine
    myGuard: room.guards?.[pid] || null, // kurulu Kalkan ya da Ayna: sadece sahibine
    prep: room.phase === 'prep' ? { deadline: room.prep.deadline, total: PREP_MS, swapped: room.prep.swapped[pid] || null, past: room.prep.past?.[pid] || null } : null, // past: geçen maçtan kalan hesap, sadece sahibine
    myLies: lieOn(room) && player(room, pid) ? liesLeft(player(room, pid)) : null, // kalan YALAN hakkını sadece sahibi görür
    myPenalty: player(room, pid)?.penalty || null,
    penalty: room.penalty,
    draft: room.phase === 'draft' && room.draft
      ? (() => { const d = room.draft; return { n: d.n, slot: d.slot, order: d.order, turn: d.turn, current: d.done ? null : d.order[d.turn], pool: d.pool.map(item), last: d.last && { pid: d.last.pid, auto: d.last.auto, item: item(d.last.item) }, done: d.done, deadline: d.deadline, total: draftTime(room) }; })()
      : null,
    stage:
      room.phase === 'reveal'
        ? { slot: room.history.at(-1).slot, results: room.history.at(-1).results.map((r) => ({ ...r, item: item(r.item) })), bets: (room.history.at(-1).bets || []).map((b) => ({ ...b, item: c.byId[b.item].name })) }
        : null,
    protectCount: protectCount(room),
    myTrade: room.trades[pid] || null,
    myJoker: room.jokers[pid] || null,
    myJokerHand: room.jokerHands?.[pid] || [],
    jokerInfo: Object.fromEntries(Object.entries(JOKERS).map(([k, j]) => [k, { name: j.name, desc: j.desc, target: j.target }])),
    tradeResults: room.phase === 'trade' ? [] : room.tradeResults.map((t) => ({ ...t, take: item(t.take), give: item(t.give) })),
    jokerResults: room.jokerResults.map((j) => ({ ...j, item: j.item && item(j.item), old: j.old && item(j.old) })),
    scores: room.phase === 'final' ? scores(room) : null,
    awards: room.phase === 'final' ? awards(room) : null,
    cards: room.phase === 'final' ? reportCards(room) : null,
    season: seasonView(room),
    night: nightView(room, pid),
    dev: devView(room, pid),
  };
}

// ---------- kalıcılık (sunucu yeniden başlarsa oyun kaybolmasın) ----------
let saveTimer = null;
function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    const cutoff = Date.now() - 24 * 3600 * 1000;
    for (const [code, r] of rooms) if ((r.updatedAt || r.createdAt) < cutoff) rooms.delete(code);
    try {
      fs.writeFileSync(SAVE_FILE, JSON.stringify([...rooms.values()]));
    } catch (e) {
      console.error('Kaydedilemedi:', e.message);
    }
  }, 500);
}

// Eski sürümden kalan oda: kaldırılan kartların izi silinir, eldekilerin yerine aynı türden başka kart gelir.
function upgrade(room) {
  const known = (k) => !!CARDS[k];
  const bluffWas = new Set(['hide', 'fog', 'golden']);
  for (const p of room.players) {
    const hand = room.cards?.[p.id];
    if (!hand) continue;
    room.cards[p.id] = hand.filter(known);
    for (const k of hand.filter((x) => !known(x))) {
      const free = cardPool(room).filter((x) => !!CARDS[x].bluff === bluffWas.has(k) && !room.cards[p.id].includes(x));
      if (free.length) room.cards[p.id].push(pick(free));
    }
  }
  const sw = room.prep?.swapped || {};
  for (const [id, x] of Object.entries(sw)) if (!known(x.from) || !known(x.to)) delete sw[id];
  room.veil = (room.veil || []).filter((v) => known(v.key));
  room.log = (room.log || []).filter((e) => (!e.key || known(e.key)) && !(e.key === 'bomb' && !('hit' in e)));
  delete room.bombs; // eski gizli bomba
  for (const e of room.log) if (!e.id) e.id = room.logId = (room.logId || 0) + 1;
  const a = room.auction;
  if (!a) return;
  if (a.steal) E.finishSteal(room);
  for (const k of ['cards', 'lies', 'veils']) if (a[k]) a[k] = a[k].filter((x) => known(x.key));
  a.fx = (a.fx || []).filter((x) => known(x.key));
  for (const k of ['step', 'lens', 'dice', 'fakeCash', 'asks', 'looks']) delete a[k];
  if (a.raise && !Array.isArray(a.raise)) a.raise = [];
  a.scope = Object.fromEntries(Object.entries(a.scope || {}).filter(([, x]) => x?.item));
  a.fakeSpies = (a.fakeSpies || []).map((x) => (x.pid ? x : { pid: x, by: x, mood: 'iyi' }));
  if (a.lot && !known(a.lot)) a.lot = pick(cardPool(room).filter((k) => !!CARDS[k].bluff === bluffWas.has(a.lot)));
}

function loadSaved() {
  try {
    const list = JSON.parse(fs.readFileSync(SAVE_FILE, 'utf8'));
    for (const room of list) {
      if (!getCategory(room.categoryId)) continue;
      upgrade(room);
      rooms.set(room.code, room);
      M.resume(room);
      botTick(room);
      if (room.phase === 'draft' && room.draft) {
        if (room.draft.done) setTimer(room, 1000, () => endStage(room));
        else draftTurn(room);
      }
      if (room.phase === 'prep') setTimer(room, Math.max(1000, room.prep.deadline - Date.now()), () => endPrep(room));
      if (room.phase === 'crisis') setTimer(room, CRISIS_MS, () => openStage(room));
      if (room.phase === 'final' && room.truth && room.truth.step !== 'done') setTimer(room, Math.max(1000, room.truth.deadline - Date.now()), () => (room.truth.step === 'vote' && room.truth.open === false ? openVote : truthNext)(room));
      const a = room.auction;
      if (room.phase === 'auction' && a) {
        if (a.state === 'bidding' && a.mode === 'reverse') startFall(room);
        else if (a.state === 'bidding') {
          a.total = bidMs(room) + 6000;
          a.deadline = Date.now() + a.total;
          setTimer(room, a.deadline - Date.now(), () => timeout(room));
        } else if (a.state === 'wheel') {
          setTimer(room, 1000, () => {
            const w = player(room, a.result.pid);
            if (w && !w.left) addToRoster(room, w, a.item, 0, 'wheel');
            a.state = 'given';
            nextAuction(room);
          });
        } else setTimer(room, 1000, () => nextAuction(room));
      }
    }
    if (list.length) console.log(`${rooms.size} kayıtlı oda yüklendi.`);
  } catch {
    /* kayıt yok */
  }
}

// Tepki (emoji / laf): geçerliyse ve çok sık değilse yayınlanacak veriyi döndürür.
function reaction(room, p, i) {
  i = Number(i);
  if (!Number.isInteger(i) || i < 0 || i >= REACTION_COUNT || p.left) return null;
  const now = Date.now();
  if (now - (p.lastReact || 0) < REACTION_GAP) return null;
  p.lastReact = now;
  return { pid: p.id, i };
}

module.exports = {
  CARDS,
  CLASSES,
  LIAR,
  skip: nextAuction, // test: sayaç beklemeden sıradaki ihale
  startLot,
  rooms,
  reaction,
  triggerCrisis,
  CRISES,
  chaos: K,
  setDev,
  GameError,
  createRoom,
  joinRoom,
  resume,
  act,
  view,
  loadSaved,
  setOnChange: (fn) => (onChange = fn),
  botView,
  scores,
  setOnReact: (fn) => (onReact = fn),
  setOnline: (fn) => (onlineIn = fn),
  presence,
};
