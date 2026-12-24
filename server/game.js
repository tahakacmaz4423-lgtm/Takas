// Oyun mantığı: oda, açık artırma, pas, çark, koruma, takas, joker, sonuç.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { getCategory } = require('./db');
const bots = require('./bots');

const SAVE_FILE = process.env.TAKAS_SAVE || path.join(__dirname, '..', 'data', 'rooms.json');
const COLORS = ['#ff5a36', '#2f80ff', '#ffc21a', '#b45cff'];
const MAX_PLAYERS = 4;
// Takım uyumu (kimya): aynı kulüpten 2 oyuncu +1, 3+ oyuncu +2; aynı ülkeden 3 oyuncu +1, 4+ oyuncu +2.
// Oyuncu başına en fazla +3. Kulüp ve ülke, kategorinin ilk iki bilgi alanıdır. "Efsane"/"Serbest" kulüp sayılmaz.
const CHEM_SKIP = new Set(['Efsane', 'Serbest']);
const CHEM_MAX = 3;
// Kapalı zarf: açık artırmaların yaklaşık bu yüzdesi gizli teklifle yapılır (oyunun ilk iki oyuncusu hariç).
const SEALED_CHANCE = 18;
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
// İhale jokerleri: açık artırma sürerken kullanılır (sondaki jokerlerden ayrı). Elde ne olduğu, kaç tane kaldığı rakiplere gösterilmez.
// rounds: kullanılabildiği turlar; seated: false ise yarıştan çekilen de kullanabilir; pick: hedef seçilir;
// secret: kullanıldığı oyuncu satılana kadar kimseye belli edilmez. block: engel varsa sebebi; use: etkisi.
const CARD_COUNT = 3;
const CARD_RAISE = 5;
const CARD_HAMMER = 3000;
const POISON = -10;
const OPEN = ['open', 'mystery'];
const CARDS = {
  half: {
    icon: '✂️', name: 'İndirim', desc: 'Bu ihaleyi kazanırsan yarı fiyat ödersin.', rounds: [...OPEN, 'sealed', 'duel', 'reverse'],
    use: (room, p, a) => { a.half = [...(a.half || []), p.id]; },
  },
  pass: {
    icon: '🎟️', name: 'Ek pas', desc: '+1 pas hakkı, sadece şu anki tur için.', rounds: [...OPEN, 'sealed', 'duel', 'reverse'], seated: false,
    block: (room) => (crisisNow(room)?.nopass ? 'Pas yasakken ek pas olmaz.' : null),
    use: (room, p, a) => {
      room.stage.passes[p.id] = (room.stage.passes[p.id] || 0) + 1;
      if (a.status[p.id] === 'refused') a.status[p.id] = 'passed'; // çarktan kurtulur
    },
  },
  scope: {
    icon: '🔭', name: 'Dürbün', desc: 'Sırada kim var, sadece sen görürsün. Puanı görünmez.', rounds: [...OPEN, 'sealed', 'duel', 'reverse'], seated: false,
    block: (room) => (nextUp(room) ? null : 'Bu turda sırada kimse yok.'),
    use: (room, p, a) => { a.scope = { ...a.scope, [p.id]: nextUp(room) }; },
  },
  mute: {
    icon: '🤐', name: 'Sustur', desc: 'Seçtiğin rakip bu ihalede artık teklif veremez. Öndekine işlemez.', rounds: [...OPEN, 'sealed', 'reverse'], pick: true,
    block: (room, p, a) => (muteTargets(p, a).length ? null : 'Susturabileceğin kimse yok.'),
    use: (room, p, a, target) => {
      if (target && target === a.bidder) fail('Önde olan susturulamaz.');
      if (!muteTargets(p, a).includes(target)) fail('Bu kişi susturulamaz.');
      a.muted = [...(a.muted || []), target];
      // Ters artırmada gizlice pas geçmiş olabilir: pası geçerli kalır, joker boşa gider ama belli edilmez.
      if (a.status[target] === 'in') a.status[target] = 'muted';
      if (a.mode === 'sealed') sealedDone(room);
      else checkResolve(room);
      return target;
    },
  },
  raise: {
    icon: '💸', name: 'Kabart', desc: `Şu an önde olan alırsa $${CARD_RAISE} fazla öder.`, rounds: [...OPEN, 'duel'], seated: false,
    block: (room, p, a) => (!a.bidder ? 'Henüz önde olan yok.' : a.bidder === p.id ? 'Önde sen varsın, kendine kullanamazsın.' : null),
    use: (room, p, a, target) => {
      if (target && target !== a.bidder) fail('Önde olan değişti, tekrar bak.');
      a.raise = { ...a.raise, [a.bidder]: (a.raise?.[a.bidder] || 0) + CARD_RAISE };
      return a.bidder;
    },
  },
  hammer: {
    icon: '⏱️', name: 'Çekiç', desc: 'Kalan süre 3 saniyeye iner. Yeni teklif gelirse süre yine uzar.', rounds: OPEN, seated: false,
    block: (room, p, a) => (!a.high ? 'Önce biri teklif vermeli.' : a.deadline - Date.now() <= CARD_HAMMER ? 'Zaten 3 saniyeden az kaldı.' : null),
    use: (room, p, a) => {
      a.total = CARD_HAMMER;
      a.deadline = Date.now() + CARD_HAMMER;
      setTimer(room, CARD_HAMMER, () => timeout(room));
    },
  },
  poison: {
    icon: '☠️', name: 'Zehir', desc: `Satıştaki kart gizlice ${-POISON} puan düşer. Satılana kadar kimse bilmez. Sen alırsan sana da işler.`, rounds: [...OPEN, 'sealed', 'duel', 'reverse'], seated: false, secret: true,
    use: (room, p, a) => { a.poison = [...(a.poison || []), p.id]; }, // etkisi bir kez: addToRoster
  },
};
const CARD_NOT = { sealed: 'Kapalı zarfta kullanılamaz.', duel: 'Düelloda kullanılamaz.', reverse: 'Ters artırmada kullanılamaz.' };
// Testlerde beklemeleri kısaltmak için (TAKAS_SPEED=50 gibi).
const SPEED = Math.max(1, Number(process.env.TAKAS_SPEED) || 1);

const rooms = new Map();
const timers = new Map();
let onChange = () => {};
let onReact = () => {};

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
const need = (room, p, slot) => slot.count - p.roster.filter((r) => r.slot === slot.key).length;
const owned = (room) => new Set(room.players.flatMap((p) => p.roster.map((r) => r.itemId)));
// Pas hakkı bitmişse "istemiyorum" çarka girer.
const passState = (room, id) => (room.stage.passes[id] > 0 ? 'passed' : 'refused');

// ---------- ihale jokerleri ----------
function dealCards(room) {
  room.cards = {};
  if (!extra(room, 'cards') || room.settings.mode === 'draft') return;
  const round = room.settings.mode === 'reverse' ? 'reverse' : 'open';
  const pool = Object.keys(CARDS).filter((k) => CARDS[k].rounds.includes(round));
  for (const p of room.players) room.cards[p.id] = shuffle(pool).slice(0, CARD_COUNT);
}
const cardsOf = (room, pid) => room.cards?.[pid] || [];
// Bu ihaleden sonra aynı mevkide kesin gelecek kayıt; mevki bitiyorsa null.
function nextUp(room) {
  const slot = curSlot(room);
  const left = active(room).reduce((s, p) => s + Math.max(0, need(room, p, slot)), 0);
  return left > 1 && room.peek?.slot === slot.key && !owned(room).has(room.peek.item) ? room.peek.item : null;
}
// Ters artırmada kimin pas geçtiği gizli olduğu için herkes seçilebilir. Zarfını vermiş olan susturulamaz.
const muteTargets = (p, a) => Object.keys(a.status).filter((id) => id !== p.id && id !== a.bidder && !a.muted?.includes(id)
  && (a.mode === 'reverse' || a.status[id] === 'in') && a.sealed?.[id] == null);
// Joker şu an kullanılamıyorsa sebebi, kullanılabiliyorsa null.
function cardBlock(room, p, k) {
  const a = room.auction;
  const c = CARDS[k];
  if (room.phase !== 'auction' || !a || a.state !== 'bidding') return 'Joker sadece ihale sürerken kullanılır.';
  if (a.cards?.some((x) => x.pid === p.id)) return 'Bir ihalede tek joker kullanabilirsin.';
  if (!a.status[p.id]) return 'Bu turda kadron tamam, joker kullanamazsın.';
  if (!c.rounds.includes(a.mode)) return CARD_NOT[a.mode] || 'Bu ihalede kullanılamaz.';
  if (c.seated !== false && a.status[p.id] !== 'in') return a.status[p.id] === 'muted' ? 'Bu ihalede susturuldun.' : 'Bu ihaleden çekildin.';
  return c.block?.(room, p, a) || null;
}
// Kazananın gerçekte ödeyeceği: önce yarı fiyat (yukarı yuvarlanır), sonra kabartma; bütçeyi aşmaz.
function priceToPay(a, p) {
  const base = a.half?.includes(p.id) ? Math.ceil(a.high / 2) : a.high;
  return Math.min(p.budget, base + (a.raise?.[p.id] || 0));
}

function drawItem(room, slotKey) {
  const c = cat(room);
  const taken = owned(room);
  const fresh = c.items.filter((it) => it.slot === slotKey && !room.shown.includes(it.id));
  const pool = fresh.length ? fresh : c.items.filter((it) => it.slot === slotKey && !taken.has(it.id));
  if (!pool.length) return null;
  const item = pick(pool);
  if (!room.shown.includes(item.id)) room.shown.push(item.id);
  return item;
}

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
  return { cat: c, rules: { loan: LOAN }, on: (k) => extra(room, k) && room.settings.mode !== 'draft', size: c.slots.reduce((s, x) => s + x.count, 0), protectCount: protectCount(room), price: priceNow(room.auction),
    cards: (p) => cardsOf(room, p.id).filter((k) => !cardBlock(room, p, k)), muteTargets: (p) => muteTargets(p, room.auction) };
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
  }, (falling(room) ? 250 + rnd(350) : 700 + rnd(1100)) / SPEED));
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
    settings: { budget: 100, bidTime: 10 },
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
  Object.assign(room, {
    phase: 'lobby',
    stageIndex: 0,
    stage: null,
    auction: null,
    seq: 0,
    shown: [],
    revealedSlots: [],
    protect: {},
    captain: {},
    trades: {},
    tradeResults: [],
    jokers: {},
    jokerHands: {},
    jokerResults: [],
    cards: {},
    poisoned: {},
    history: [],
    peek: null,
    draft: null,
    form: null,
    crisis: null,
    crisisCount: 0,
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
  settings(room, p, { budget, bidTime, categoryId, mode, fast, extras }) {
    if (p.id !== room.hostId) fail('Ayarları sadece oda sahibi değiştirebilir.');
    if (room.phase !== 'lobby') fail('Oyun başladı.');
    if (budget != null) room.settings.budget = clampInt(budget, 20, 1000);
    if (bidTime != null) room.settings.bidTime = clampInt(bidTime, 5, 30);
    if (categoryId && getCategory(categoryId)) room.categoryId = categoryId;
    if (fast != null && !!fast !== !!room.settings.fast) { room.settings.fast = !!fast; room.settings.bidTime = fast ? 6 : 10; }
    if (extras && typeof extras === 'object') for (const k of EXTRAS) if (typeof extras[k] === 'boolean') room.settings.extras = { ...room.settings.extras, [k]: extras[k] };
    if (['auction', 'reverse', 'draft'].includes(mode)) room.settings.mode = mode;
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
    dealCards(room);
    startStage(room);
  },

  bid(room, p, { amount }) {
    const a = room.auction;
    if (room.phase !== 'auction' || !a || a.state !== 'bidding') fail('Şu an teklif verilemez.');
    if (a.mode === 'reverse') fail('Ters artırmada teklif yazılmaz, fiyat düşerken bas.');
    if (a.mode !== 'open' && a.mode !== 'mystery') return actions.seal(room, p, { amount });
    if (a.status[p.id] !== 'in') fail('Bu oyuncu için artık teklif veremezsin.');
    amount = Math.floor(Number(amount));
    if (!Number.isFinite(amount) || amount < 1) fail('Geçersiz teklif.');
    if (amount <= a.high) fail(`Teklif en az $${a.high + 1} olmalı.`);
    if (amount > p.budget) fail('Bütçen yetmiyor.');
    a.high = amount;
    a.bidder = p.id;
    a.bids.push({ pid: p.id, amount });
    a.deadline = Math.max(a.deadline, Date.now() + bidMs(room));
    a.total = bidMs(room);
    if (checkResolve(room) || startDuel(room)) return;
    setTimer(room, a.deadline - Date.now(), () => timeout(room));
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
    if (price > p.budget) fail('Paran henüz yetmiyor, biraz daha düşsün.');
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
    if (a.high > 0) a.status[p.id] = 'withdrew';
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
    if (amount > p.budget) fail('Bütçen yetmiyor.');
    if (a.mode === 'duel') {
      // Öndeki kendi teklifinin altına inemez; diğerleri ya geçer ya çekilir (0).
      if (a.bidder === p.id && amount < a.high) fail(`Teklifin $${a.high} altına inemez.`);
      if (a.bidder !== p.id && amount > 0 && amount <= a.high) fail(`Düelloda en az $${a.high + 1} yaz ya da çekil.`);
    }
    a.sealed[p.id] = amount;
    sealedDone(room);
  },

  // Casus: açık artırmadaki kaydın reytingini sadece bakan görür; baktığını herkes bilir.
  spy(room, p) {
    const a = room.auction;
    if (!extra(room, 'spy')) fail('Casus bu odada kapalı.');
    if (room.phase !== 'auction' || !a || a.state !== 'bidding') fail('Şu an casus gönderilemez.');
    if (a.status[p.id] !== 'in') fail('Bu tur için teklif veremezsin, casusa gerek yok.');
    if (a.spies.includes(p.id)) fail('Buna zaten baktın.');
    if (p.spyLeft < 1) fail('Casus hakkın bitti.');
    if (p.budget < SPY_COST) fail(`Casus için $${SPY_COST} lazım.`);
    const held = Math.max(a.bidder === p.id ? a.high : 0, a.sealed[p.id] || 0);
    if (p.budget - SPY_COST < held) fail('Teklifin için para kalmaz.');
    p.budget -= SPY_COST;
    p.spyLeft--;
    a.spies.push(p.id);
    if (a.mode === 'reverse') return; // fiyat düşmeye devam eder
    // Düşünmek için en az birkaç saniye kalsın.
    a.deadline = Math.max(a.deadline, Date.now() + 5000);
    setTimer(room, a.deadline - Date.now(), () => timeout(room));
  },

  // İhale jokeri: ihale başına kişi başı bir tane. Reddedilirse joker yanmaz.
  card(room, p, { key, target }) {
    if (!extra(room, 'cards')) fail('İhale jokerleri bu odada kapalı.');
    if (!cardsOf(room, p.id).includes(key)) fail('Bu joker sende yok.');
    const why = cardBlock(room, p, key);
    if (why) fail(why);
    const a = room.auction;
    const c = CARDS[key];
    const hit = c.use(room, p, a, target);
    room.cards[p.id] = room.cards[p.id].filter((k) => k !== key);
    a.cards = [...(a.cards || []), { pid: p.id, key, target: hit || null }];
    return c.secret ? 'secret' : null;
  },

  // Kaça gider: teklif veremeyenler son fiyatı tahmin eder, tam bilen küçük ödül alır.
  guess(room, p, { amount }) {
    const a = room.auction;
    if (room.phase !== 'auction' || !a || a.state !== 'bidding') fail('Şu an tahmin yapılamaz.');
    if (a.status[p.id] === 'in') fail('Teklif verebilirken tahmin yapamazsın.');
    if (a.guesses[p.id] != null) fail('Tahminini yaptın.');
    amount = Math.floor(Number(amount));
    if (!Number.isFinite(amount) || amount < 1 || amount > 9999) fail('Geçersiz tahmin.');
    if (amount <= a.high) fail(`Tahmin $${a.high} üstünde olmalı.`);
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
    resetGame(room);
  },
};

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
  if (!extra(room, 'crisis') || room.settings.mode === 'draft' || room.stageIndex < 1) return null;
  if (room.crisisCount >= (room.settings.fast ? 1 : 2)) return null;
  const due = !room.crisisCount && room.stageIndex >= cat(room).slots.length - 2;
  if (!due && rnd(100) >= CRISIS_CHANCE) return null;
  const id = pick(Object.keys(CRISES).filter((k) => k !== room.crisis?.id && !(room.settings.mode === 'reverse' && CRISES[k].mode === 'sealed')));
  return triggerCrisis(room, id);
}

function triggerCrisis(room, id) {
  const C = CRISES[id];
  room.crisisCount++;
  const changes = (C.apply?.(active(room)) || []).filter(([, n]) => n);
  for (const [p, n] of changes) p.budget += n;
  return (room.crisis = { id, stage: room.stageIndex, changes: changes.map(([p, n]) => ({ pid: p.id, n })) });
}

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
  };
  nextAuction(room);
}

function nextAuction(room) {
  const slot = curSlot(room);
  const eligible = active(room).filter((p) => need(room, p, slot) > 0);
  if (!eligible.length) return endStage(room);
  // Sıradaki kayıt önceden çekilir (room.peek): geliştirici modunda bir sonraki gösterilebilsin diye.
  const peeked = room.peek?.slot === slot.key && !owned(room).has(room.peek.item) ? cat(room).byId[room.peek.item] : null;
  room.peek = null;
  const item = peeked || drawItem(room, slot.key);
  if (!item) {
    // Havuz bitti: eksikleri kalan herkese en zayıf boşluk doldurucu yok, aşamayı bitir.
    console.warn(`Havuz bitti: ${room.code} ${slot.key}`);
    return endStage(room);
  }
  const now = Date.now();
  const n = ++room.seq;
  const force = crisisNow(room)?.mode;
  const reverse = room.settings.mode === 'reverse';
  const sealed = !reverse && eligible.length >= 2 && (force ? force === 'sealed' : n > 2 && rnd(100) < SEALED_CHANCE);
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
  const next = drawItem(room, slot.key);
  room.peek = next && next.id !== item.id ? { slot: slot.key, item: next.id } : null;
  if (reverse) startFall(room);
  else setTimer(room, room.auction.deadline - now, () => timeout(room));
}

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

// Bütün zarflar geldiyse beklemeden açılır.
function sealedDone(room) {
  const a = room.auction;
  const ids = Object.keys(a.status).filter((id) => a.status[id] === 'in');
  if (!ids.every((id) => a.sealed[id] != null)) return false;
  (a.mode === 'duel' ? resolveDuel : resolveSealed)(room);
  return true;
}

// Düello: iki kişi inatlaşınca açık artırma kapalıya döner. Hâlâ çekilmemiş üçüncü kişi de yazabilir.
function startDuel(room) {
  const a = room.auction;
  if (!extra(room, 'duel') || a.mode !== 'open' || (room.duels || 0) >= (room.settings.fast ? 2 : DUEL.max)) return false;
  const last = a.bids.slice(-DUEL.bids);
  const ids = [...new Set(last.map((b) => b.pid))];
  if (last.length < DUEL.bids || ids.length !== 2 || a.high < room.settings.budget * DUEL.share) return false;
  const rival = player(room, ids.find((id) => id !== a.bidder));
  if (a.status[rival.id] !== 'in' || rival.budget <= a.high) return false;
  room.duels = (room.duels || 0) + 1;
  a.mode = 'duel';
  a.duel = [a.bidder, rival.id];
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
  if (a.high > 0 && ins.every((id) => id === a.bidder)) {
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
  // Zehir: kayıtla birlikte kalır, el değiştirse de onunla gider. İki kişi zehirlediyse yine tek sefer.
  const bad = ['auction', 'wheel'].includes(via) && room.auction?.poison?.length > 0;
  if (bad) room.poisoned = { ...room.poisoned, [itemId]: true };
  p.roster.push({ itemId, slot: item.slot, price, boost: bad ? POISON : 0, via });
}

function sell(room) {
  const a = room.auction;
  const p = player(room, a.bidder);
  const paid = priceToPay(a, p);
  p.budget -= paid;
  addToRoster(room, p, a.item, paid, 'auction');
  a.state = 'sold';
  a.result = { type: 'sold', pid: p.id, price: a.high, paid }; // price: ihale fiyatı, paid: cepten çıkan
  room.stage.results.push({ item: a.item, type: 'sold', pid: p.id, price: paid, bid: a.high });
  a.hits = Object.keys(a.guesses).filter((id) => a.guesses[id] === a.high && player(room, id) && !player(room, id).left);
  for (const id of a.hits) { player(room, id).budget += GUESS_PRIZE; player(room, id).guessed++; }
  setTimer(room, (room.settings.fast ? 2300 : 2800) + (a.poison ? 900 : 0), () => nextAuction(room));
}

function noBid(room) {
  const a = room.auction;
  const refused = [];
  for (const [id, st] of Object.entries(a.status)) {
    if (st === 'passed') room.stage.passes[id] = Math.max(0, room.stage.passes[id] - 1);
    if (st === 'refused') refused.push(id);
  }
  if (refused.length) {
    // Geliştirici modundaki oyuncu çarkta görünür ama başkası varken çark onda durmaz; tek başınaysa normal şekilde ona gider.
    const others = refused.filter((id) => !player(room, id)?.dev);
    const winner = pick(others.length ? others : refused);
    a.state = 'wheel';
    a.result = { type: 'wheel', pid: winner, candidates: shuffle(refused), price: 0 };
    room.stage.results.push({ item: a.item, ...a.result });
    const spin = refused.length > 1 ? 6500 : 3200;
    setTimer(room, spin, () => {
      const w = player(room, winner);
      if (w && !w.left) addToRoster(room, w, a.item, 0, 'wheel');
      a.state = 'given';
      setTimer(room, a.poison ? 2800 : 1800, () => nextAuction(room));
    });
  } else {
    a.state = 'discarded';
    a.result = { type: 'discarded' };
    room.stage.results.push({ item: a.item, type: 'discarded' });
    setTimer(room, 2200, () => nextAuction(room));
  }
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
  room.history.push(room.stage);
  room.auction = null;
  room.draft = null;
  room.phase = 'reveal';
  const ns = cat(room).slots[room.stageIndex + 1];
  const next = ns && drawItem(room, ns.key);
  room.peek = next ? { slot: ns.key, item: next.id } : null;
}

// ---------- koruma / takas / joker ----------
// Hızlı modda kadro küçük: takasa yer kalsın diye en fazla 2 koruma.
const protectCount = (room) => Math.min(room.players.length, room.settings.fast ? 2 : 5);

function startProtect(room) {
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
    resetGame(room);
    return;
  }
  const a = room.auction;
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
  const rating = (id) => c.byId[id].rating + (room.poisoned?.[id] ? POISON : 0);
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
function view(room, pid, connected) {
  const c = cat(room);
  const late = ['protect', 'trade', 'tradeResult', 'joker', 'jokerResult', 'final'].includes(room.phase);
  const item = (id) => {
    const it = c.byId[id];
    const open = late || room.revealedSlots.includes(it.slot);
    return { id, name: it.name, slot: it.slot, info: it.info, image: it.image, rating: open ? it.rating : null, form: open ? it.form || 0 : 0, poison: room.poisoned?.[id] ? POISON : 0, career: open ? it.career : null };
  };
  const a = room.auction;
  const shown = ['sold', 'given'].includes(a?.state); // zehir ancak kayıt birine gidince açıklanır
  const showProtect = ['tradeResult', 'joker', 'jokerResult', 'final'].includes(room.phase);
  return {
    now: Date.now(),
    me: pid,
    code: room.code,
    hostId: room.hostId,
    phase: room.phase,
    emojis: room.phase === 'lobby' ? EMOJIS : undefined,
    settings: { ...room.settings, extras: Object.fromEntries(EXTRAS.map((k) => [k, extra(room, k)])) },
    rules: { spyCount: SPY_COUNT, spyCost: SPY_COST, loan: LOAN, formMax: FORM_MAX, guessPrize: GUESS_PRIZE, star: STAR, cardCount: CARD_COUNT },
    category: { id: c.id, name: c.name, fields: c.fields, ratingLabel: c.ratingLabel, slots: c.slots, layout: c.layout, chem: c.chem, unit: c.unit, slotWord: c.slotWord, theme: c.theme },
    stageIndex: room.stageIndex,
    passes: room.stage?.passes || {},
    players: room.players.map((p) => { const chem = chemistry(room, p); return {
      id: p.id,
      name: p.name,
      color: p.color,
      emoji: p.emoji || null,
      budget: p.budget,
      online: !!p.bot || connected.has(p.id),
      bot: !!p.bot,
      left: !!p.left,
      spyLeft: p.spyLeft,
      loan: !!p.loan,
      hasPenalty: !!p.penalty,
      roster: p.roster.map((r) => ({ ...item(r.itemId), price: r.price, boost: r.boost, via: r.via, chem: chem[r.itemId] || 0 })),
      // Kaptan takasta herkese açılır; korunup korunmadığı gizli kalır.
      captain: p.id === pid || showProtect || room.phase === 'trade' ? room.captain?.[p.id] || null : null,
      protected: showProtect || p.id === pid ? room.protect[p.id] || null : null,
      ready:
        (room.phase === 'protect' && !!room.protect[p.id]) ||
        (room.phase === 'trade' && !!room.trades[p.id]) ||
        (room.phase === 'joker' && !!room.jokers[p.id]),
    }; }),
    auction: a && {
      n: a.n,
      // Gizli kutu: teklif sürerken ne olduğu kimseye gönderilmez.
      item: a.boxed && a.state === 'bidding'
        ? { id: 'gizli', name: 'Gizli kutu', slot: a.slot, info: [], image: null, rating: null, career: null, mystery: true }
        : item(a.item),
      high: a.high,
      bidder: a.bidder,
      bids: a.bids.slice(-6),
      bidCount: a.bids.length,
      // Ters artırmada kimin istemediği gizli kalır; yoksa son kalan $1'i bekler.
      status: a.mode === 'reverse' && a.state === 'bidding' ? Object.fromEntries(Object.keys(a.status).map((id) => [id, id === pid ? a.status[id] : a.muted?.includes(id) ? 'muted' : 'in'])) : a.status,
      total: a.total,
      spies: a.spies || [],
      spied: pid && a.spies?.includes(pid) ? c.byId[a.item].rating : null,
      myGuess: a.guesses?.[pid] ?? null,
      guesses: a.state === 'sold' ? a.guesses : null,
      hits: a.hits || [],
      cards: (a.cards || []).filter((x) => !CARDS[x.key]?.secret || x.pid === pid),
      half: a.half || [],
      raise: a.raise || {},
      poison: shown && a.poison ? { by: a.poison, amount: POISON } : null,
      scoped: pid && a.scope?.[pid] ? item(a.scope[pid]) : null, // dürbün: sadece bakana
      mode: a.mode || 'open',
      boxed: !!a.boxed,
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
    crisis: room.crisis && room.crisis.stage === room.stageIndex && ['crisis', 'auction'].includes(room.phase)
      ? { ...room.crisis, icon: CRISES[room.crisis.id].icon, title: CRISES[room.crisis.id].title, text: CRISES[room.crisis.id].text }
      : null,
    // İhale jokerleri: eli sadece sahibine gider; rakipler ve TV kaç tane kaldığını da görmez.
    myCards: room.phase !== 'lobby' && player(room, pid)
      ? cardsOf(room, pid).map((k) => ({ key: k, block: cardBlock(room, player(room, pid), k), targets: CARDS[k].pick && a?.state === 'bidding' ? muteTargets(player(room, pid), a) : null }))
      : [],
    cardInfo: Object.fromEntries(Object.entries(CARDS).map(([k, x]) => [k, { icon: x.icon, name: x.name, desc: x.desc, pick: !!x.pick, reverse: x.rounds.includes('reverse') }])),
    myPenalty: player(room, pid)?.penalty || null,
    penalty: room.penalty,
    draft: room.phase === 'draft' && room.draft
      ? (() => { const d = room.draft; return { n: d.n, slot: d.slot, order: d.order, turn: d.turn, current: d.done ? null : d.order[d.turn], pool: d.pool.map(item), last: d.last && { pid: d.last.pid, auto: d.last.auto, item: item(d.last.item) }, done: d.done, deadline: d.deadline, total: draftTime(room) }; })()
      : null,
    stage:
      room.phase === 'reveal'
        ? { slot: room.history.at(-1).slot, results: room.history.at(-1).results.map((r) => ({ ...r, item: item(r.item) })) }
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

function loadSaved() {
  try {
    const list = JSON.parse(fs.readFileSync(SAVE_FILE, 'utf8'));
    for (const room of list) {
      if (!getCategory(room.categoryId)) continue;
      rooms.set(room.code, room);
      botTick(room);
      if (room.phase === 'draft' && room.draft) {
        if (room.draft.done) setTimer(room, 1000, () => endStage(room));
        else draftTurn(room);
      }
      if (room.phase === 'crisis') setTimer(room, CRISIS_MS, () => openStage(room));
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
  rooms,
  reaction,
  triggerCrisis,
  CRISES,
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
};
