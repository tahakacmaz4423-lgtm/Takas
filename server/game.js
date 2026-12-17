// Oyun mantığı: oda, açık artırma, pas, çark, koruma, takas, joker, sonuç.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { getCategory } = require('./db');

const SAVE_FILE = process.env.TAKAS_SAVE || path.join(__dirname, '..', 'data', 'rooms.json');
const COLORS = ['#ff5a36', '#2f80ff', '#ffc21a', '#b45cff'];
const MAX_PLAYERS = 4;
const JOKER_BOOST = 10;
// Testlerde beklemeleri kısaltmak için (TAKAS_SPEED=50 gibi).
const SPEED = Math.max(1, Number(process.env.TAKAS_SPEED) || 1);

const rooms = new Map();
const timers = new Map();
let onChange = () => {};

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
const cat = (room) => getCategory(room.categoryId);
const curSlot = (room) => cat(room).slots[room.stageIndex];
const player = (room, pid) => room.players.find((p) => p.id === pid);
const need = (room, p, slot) => slot.count - p.roster.filter((r) => r.slot === slot.key).length;
const owned = (room) => new Set(room.players.flatMap((p) => p.roster.map((r) => r.itemId)));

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

function changed(room) {
  room.updatedAt = Date.now();
  onChange(room);
  scheduleSave();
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

function addPlayer(room, name, id) {
  name = cleanName(name);
  if (room.phase !== 'lobby') fail('Oyun başladı, artık katılınamaz.');
  if (room.players.length >= MAX_PLAYERS) fail('Oda dolu (en fazla 4 kişi).');
  if (room.players.some((p) => p.name.toLocaleLowerCase('tr') === name.toLocaleLowerCase('tr')))
    fail('Bu isim odada zaten var.');
  const used = room.players.map((p) => p.color);
  const p = {
    id: id || crypto.randomUUID().slice(0, 8),
    token: crypto.randomBytes(16).toString('hex'),
    name,
    color: COLORS.find((c) => !used.includes(c)),
    budget: room.settings.budget,
    roster: [],
  };
  room.players.push(p);
  return p;
}

function createRoom(name, categoryId, id) {
  if (!getCategory(categoryId)) fail('Kategori bulunamadı.');
  const room = {
    code: newCode(),
    categoryId,
    phase: 'lobby',
    settings: { budget: 100, bidTime: 10 },
    hostId: null,
    players: [],
    createdAt: Date.now(),
  };
  resetGame(room);
  const p = addPlayer(room, name, id);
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
    trades: {},
    tradeResults: [],
    jokers: {},
    jokerResults: [],
    history: [],
  });
  for (const p of room.players) {
    p.budget = room.settings.budget;
    p.roster = [];
  }
}

function joinRoom(code, name, id) {
  const room = rooms.get(String(code || '').toUpperCase().trim());
  if (!room) fail('Oda bulunamadı. Kodu kontrol et.');
  const p = addPlayer(room, name, id);
  changed(room);
  return { room, p };
}

function resume(code, token) {
  const room = rooms.get(String(code || '').toUpperCase());
  const p = room && room.players.find((x) => x.token === token);
  return p ? { room, p } : null;
}

// ---------- aksiyonlar ----------
const actions = {
  settings(room, p, { budget, bidTime, categoryId }) {
    if (p.id !== room.hostId) fail('Ayarları sadece oda sahibi değiştirebilir.');
    if (room.phase !== 'lobby') fail('Oyun başladı.');
    if (budget != null) room.settings.budget = clampInt(budget, 20, 1000);
    if (bidTime != null) room.settings.bidTime = clampInt(bidTime, 5, 30);
    if (categoryId && getCategory(categoryId)) room.categoryId = categoryId;
    for (const x of room.players) x.budget = room.settings.budget;
  },

  leave(room, p) {
    if (room.phase !== 'lobby') fail('Oyun sırasında ayrılamazsın.');
    room.players = room.players.filter((x) => x.id !== p.id);
    if (room.hostId === p.id) room.hostId = room.players[0]?.id || null;
    if (!room.players.length) {
      rooms.delete(room.code);
      clearTimer(room);
    }
  },

  start(room, p) {
    if (p.id !== room.hostId) fail('Oyunu oda sahibi başlatır.');
    if (room.phase !== 'lobby') fail('Oyun zaten başladı.');
    if (room.players.length < 2) fail('En az 2 kişi gerekli.');
    resetGame(room);
    startStage(room);
  },

  bid(room, p, { amount }) {
    const a = room.auction;
    if (room.phase !== 'auction' || !a || a.state !== 'bidding') fail('Şu an teklif verilemez.');
    if (a.status[p.id] !== 'in') fail('Bu oyuncu için artık teklif veremezsin.');
    amount = Math.floor(Number(amount));
    if (!Number.isFinite(amount) || amount < 1) fail('Geçersiz teklif.');
    if (amount <= a.high) fail(`Teklif en az $${a.high + 1} olmalı.`);
    if (amount > p.budget) fail('Bütçen yetmiyor.');
    a.high = amount;
    a.bidder = p.id;
    a.bids.push({ pid: p.id, amount });
    a.deadline = Math.max(a.deadline, Date.now() + room.settings.bidTime * 1000);
    if (!checkResolve(room)) setTimer(room, a.deadline - Date.now(), () => timeout(room));
  },

  pass(room, p) {
    const a = room.auction;
    if (room.phase !== 'auction' || !a || a.state !== 'bidding') fail('Şu an pas geçilemez.');
    if (a.status[p.id] !== 'in') fail('Zaten çekildin.');
    if (a.bidder === p.id) fail('En yüksek teklif sende, çekilemezsin.');
    if (a.high > 0) a.status[p.id] = 'withdrew';
    else a.status[p.id] = room.stage.passes[p.id] > 0 ? 'passed' : 'refused';
    checkResolve(room);
  },

  next(room) {
    if (room.phase === 'reveal') {
      room.stageIndex++;
      if (room.stageIndex < cat(room).slots.length) startStage(room);
      else startProtect(room);
    } else if (room.phase === 'tradeResult') startJokers(room);
    else if (room.phase === 'jokerResult') room.phase = 'final';
    else fail('Şu an devam edilemez.');
  },

  protect(room, p, { ids }) {
    if (room.phase !== 'protect') fail('Koruma aşamasında değiliz.');
    const count = protectCount(room);
    ids = [...new Set(Array.isArray(ids) ? ids : [])];
    if (ids.length !== count) fail(`${count} oyuncu seçmelisin.`);
    if (!ids.every((id) => p.roster.some((r) => r.itemId === id))) fail('Kadronda olmayan oyuncu seçildi.');
    room.protect[p.id] = ids;
    if (room.players.every((x) => room.protect[x.id])) startTrade(room);
  },

  trade(room, p, { list }) {
    if (room.phase !== 'trade') fail('Takas aşamasında değiliz.');
    list = Array.isArray(list) ? list : [];
    const seen = new Set();
    const gives = new Set();
    const clean = [];
    for (const t of list) {
      const target = player(room, t?.target);
      if (!target || target.id === p.id) fail('Geçersiz takas.');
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
    if (room.players.every((x) => room.trades[x.id])) resolveTrades(room);
  },

  joker(room, p, { boost, reroll }) {
    if (room.phase !== 'joker') fail('Joker aşamasında değiliz.');
    const has = (id) => p.roster.some((r) => r.itemId === id);
    boost = boost || null;
    reroll = reroll || null;
    if ((boost && !has(boost)) || (reroll && !has(reroll))) fail('Kadronda olmayan oyuncu seçildi.');
    if (boost && boost === reroll) fail('İki jokeri aynı oyuncuya kullanamazsın.');
    room.jokers[p.id] = { boost, reroll };
    if (room.players.every((x) => room.jokers[x.id])) resolveJokers(room);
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
  fn(room, p, payload || {});
  if (rooms.has(room.code)) changed(room);
}

// ---------- açık artırma ----------
function startStage(room) {
  const slot = curSlot(room);
  room.phase = 'auction';
  room.stage = {
    slot: slot.key,
    passes: Object.fromEntries(room.players.map((p) => [p.id, slot.count])),
    results: [],
  };
  nextAuction(room);
}

function nextAuction(room) {
  const slot = curSlot(room);
  const eligible = room.players.filter((p) => need(room, p, slot) > 0);
  if (!eligible.length) return endStage(room);
  const item = drawItem(room, slot.key);
  if (!item) {
    // Havuz bitti: eksikleri kalan herkese en zayıf boşluk doldurucu yok, aşamayı bitir.
    console.warn(`Havuz bitti: ${room.code} ${slot.key}`);
    return endStage(room);
  }
  const now = Date.now();
  room.auction = {
    n: ++room.seq,
    item: item.id,
    slot: slot.key,
    high: 0,
    bidder: null,
    bids: [],
    status: Object.fromEntries(eligible.map((p) => [p.id, 'in'])),
    state: 'bidding',
    deadline: now + room.settings.bidTime * 1000 + 6000,
    result: null,
  };
  setTimer(room, room.auction.deadline - now, () => timeout(room));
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
  if (a.high > 0) return sell(room);
  for (const id of Object.keys(a.status)) {
    if (a.status[id] === 'in') a.status[id] = room.stage.passes[id] > 0 ? 'passed' : 'refused';
  }
  noBid(room);
}

function addToRoster(room, p, itemId, price, via) {
  const item = cat(room).byId[itemId];
  p.roster.push({ itemId, slot: item.slot, price, boost: 0, via });
}

function sell(room) {
  const a = room.auction;
  const p = player(room, a.bidder);
  p.budget -= a.high;
  addToRoster(room, p, a.item, a.high, 'auction');
  a.state = 'sold';
  a.result = { type: 'sold', pid: p.id, price: a.high };
  room.stage.results.push({ item: a.item, ...a.result });
  setTimer(room, 2800, () => nextAuction(room));
}

function noBid(room) {
  const a = room.auction;
  const refused = [];
  for (const [id, st] of Object.entries(a.status)) {
    if (st === 'passed') room.stage.passes[id]--;
    if (st === 'refused') refused.push(id);
  }
  if (refused.length) {
    const winner = pick(refused);
    a.state = 'wheel';
    a.result = { type: 'wheel', pid: winner, candidates: shuffle(refused), price: 0 };
    room.stage.results.push({ item: a.item, ...a.result });
    const spin = refused.length > 1 ? 6500 : 3200;
    setTimer(room, spin, () => {
      addToRoster(room, player(room, winner), a.item, 0, 'wheel');
      a.state = 'given';
      setTimer(room, 1800, () => nextAuction(room));
    });
  } else {
    a.state = 'discarded';
    a.result = { type: 'discarded' };
    room.stage.results.push({ item: a.item, type: 'discarded' });
    setTimer(room, 2200, () => nextAuction(room));
  }
}

function endStage(room) {
  clearTimer(room);
  const slot = curSlot(room);
  if (!room.revealedSlots.includes(slot.key)) room.revealedSlots.push(slot.key);
  room.history.push(room.stage);
  room.auction = null;
  room.phase = 'reveal';
}

// ---------- koruma / takas / joker ----------
const protectCount = (room) => Math.min(room.players.length, 5);

function startProtect(room) {
  room.phase = 'protect';
  room.protect = {};
}

function startTrade(room) {
  room.phase = 'trade';
  room.trades = {};
}

function resolveTrades(room) {
  const reqs = shuffle(
    room.players.flatMap((p) => room.trades[p.id].map((t) => ({ from: p.id, ...t }))),
  );
  const moved = new Set();
  room.tradeResults = reqs.map((t) => {
    const from = player(room, t.from);
    const target = player(room, t.target);
    if (room.protect[t.target].includes(t.take)) return { ...t, result: 'burned' };
    const ti = target.roster.findIndex((r) => r.itemId === t.take);
    const fi = from.roster.findIndex((r) => r.itemId === t.give);
    if (moved.has(t.take) || moved.has(t.give) || ti < 0 || fi < 0) return { ...t, result: 'conflict' };
    const takeEntry = target.roster[ti];
    const giveEntry = from.roster[fi];
    target.roster[ti] = { ...giveEntry, via: 'trade' };
    from.roster[fi] = { ...takeEntry, via: 'trade' };
    moved.add(t.take);
    moved.add(t.give);
    return { ...t, result: 'done' };
  });
  room.phase = 'tradeResult';
}

function startJokers(room) {
  room.phase = 'joker';
  room.jokers = {};
}

function resolveJokers(room) {
  room.jokerResults = [];
  for (const p of shuffle(room.players)) {
    const j = room.jokers[p.id];
    if (j.reroll) {
      const i = p.roster.findIndex((r) => r.itemId === j.reroll);
      const old = p.roster[i];
      const item = drawItem(room, old.slot);
      if (item) {
        p.roster[i] = { itemId: item.id, slot: item.slot, price: 0, boost: 0, via: 'joker' };
        room.jokerResults.push({ pid: p.id, type: 'reroll', old: old.itemId, item: item.id });
      } else {
        room.jokerResults.push({ pid: p.id, type: 'reroll-failed', old: old.itemId });
      }
    }
    if (j.boost) {
      const e = p.roster.find((r) => r.itemId === j.boost);
      e.boost = JOKER_BOOST;
      room.jokerResults.push({ pid: p.id, type: 'boost', item: j.boost, amount: JOKER_BOOST });
    }
  }
  room.phase = 'jokerResult';
}

function scores(room) {
  const c = cat(room);
  return room.players
    .map((p) => {
      const total = p.roster.reduce((s, r) => s + c.byId[r.itemId].rating + (r.boost || 0), 0);
      const avg = p.roster.length ? total / p.roster.length : 0;
      const spent = p.roster.reduce((s, r) => s + r.price, 0);
      return { pid: p.id, avg: Math.round(avg * 10) / 10, total, spent, budget: p.budget };
    })
    .sort((a, b) => b.avg - a.avg || b.budget - a.budget);
}

// ---------- oyuncuya gönderilen görünüm ----------
function view(room, pid, connected) {
  const c = cat(room);
  const late = ['protect', 'trade', 'tradeResult', 'joker', 'jokerResult', 'final'].includes(room.phase);
  const item = (id) => {
    const it = c.byId[id];
    const open = late || room.revealedSlots.includes(it.slot);
    return { id, name: it.name, slot: it.slot, info: it.info, image: it.image, rating: open ? it.rating : null, career: open ? it.career : null };
  };
  const a = room.auction;
  const showProtect = ['tradeResult', 'joker', 'jokerResult', 'final'].includes(room.phase);
  return {
    now: Date.now(),
    me: pid,
    code: room.code,
    hostId: room.hostId,
    phase: room.phase,
    settings: room.settings,
    category: { id: c.id, name: c.name, fields: c.fields, ratingLabel: c.ratingLabel, slots: c.slots, layout: c.layout },
    stageIndex: room.stageIndex,
    passes: room.stage?.passes || {},
    players: room.players.map((p) => ({
      id: p.id,
      name: p.name,
      color: p.color,
      budget: p.budget,
      online: connected.has(p.id),
      roster: p.roster.map((r) => ({ ...item(r.itemId), price: r.price, boost: r.boost, via: r.via })),
      protected: showProtect || p.id === pid ? room.protect[p.id] || null : null,
      ready:
        (room.phase === 'protect' && !!room.protect[p.id]) ||
        (room.phase === 'trade' && !!room.trades[p.id]) ||
        (room.phase === 'joker' && !!room.jokers[p.id]),
    })),
    auction: a && {
      n: a.n,
      item: item(a.item),
      high: a.high,
      bidder: a.bidder,
      bids: a.bids.slice(-6),
      status: a.status,
      state: a.state,
      deadline: a.deadline,
      result: a.result,
    },
    stage:
      room.phase === 'reveal'
        ? { slot: room.history.at(-1).slot, results: room.history.at(-1).results.map((r) => ({ ...r, item: item(r.item) })) }
        : null,
    protectCount: protectCount(room),
    myTrade: room.trades[pid] || null,
    myJoker: room.jokers[pid] || null,
    tradeResults: room.phase === 'trade' ? [] : room.tradeResults.map((t) => ({ ...t, take: item(t.take), give: item(t.give) })),
    jokerResults: room.jokerResults.map((j) => ({ ...j, item: j.item && item(j.item), old: j.old && item(j.old) })),
    scores: room.phase === 'final' ? scores(room) : null,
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
      const a = room.auction;
      if (room.phase === 'auction' && a) {
        if (a.state === 'bidding') {
          a.deadline = Date.now() + room.settings.bidTime * 1000 + 6000;
          setTimer(room, a.deadline - Date.now(), () => timeout(room));
        } else if (a.state === 'wheel') {
          setTimer(room, 1000, () => {
            addToRoster(room, player(room, a.result.pid), a.item, 0, 'wheel');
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

module.exports = {
  rooms,
  GameError,
  createRoom,
  joinRoom,
  resume,
  act,
  view,
  loadSaved,
  setOnChange: (fn) => (onChange = fn),
};
