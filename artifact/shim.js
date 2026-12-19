// Claude sayfası (artifact) sürümü için bağlantı katmanı.
// Sunucu yok: oyun motoru (server/game.js) tarayıcıda çalışır.
//  - Botlarla: her şey bu telefonda.
//  - Arkadaşlarla: odayı kuran telefon motoru çalıştırır, oyun durumunu `db` belgesine yazar;
//    diğerleri o belgeyi canlı okur ve hamlelerini `room` üzerinden gönderir.
// app.js'in kullandığı socket.io arayüzünün (on/emit) aynısını sağlar.
(() => {
  'use strict';
  const G = window.TakasGame;
  const DB = window.TakasDB;
  const ls = {
    get: (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
    set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  };
  const rid = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(36).padStart(2, '0')).join('').slice(0, 10);
  let myId = ls.get('takas.cid');
  if (!/^[a-z0-9]{6,16}$/.test(myId || '')) { myId = rid(); ls.set('takas.cid', myId); }

  const H = {};
  const fire = (ev, d) => (H[ev] || []).forEach((f) => { try { f(d); } catch (e) { console.error(e); } });
  const ok = { ok: true };
  const err = (m) => ({ ok: false, error: m });
  const ID_RE = /^[a-z0-9]{6,16}$/;
  const BOT_NAMES = ['Bot Kartal', 'Bot Aslan', 'Bot Kanarya'];
  const SPEED = Math.max(1, Number(ls.get('takas.speed')) || 1); // sadece testlerde

  let mode = null; // 'host' | 'bots' | 'guest'
  let code = null;
  let live = null; // { room, db } canlı oda kullanılabiliyorsa
  let named = null; // katılınan oda kanalı
  let online = new Set();
  let unsubs = [];
  let guestRoom = null;
  let seenSelf = false; // misafir oyun belgesinde kendini en az bir kez gördü mü
  let hostOffset = 0;
  const pending = new Map(); // misafirin cevap beklediği istekler

  const socket = {
    features: {
      bots: true,
      noLink: true,
      liveText: () => liveText,
      note: 'Arkadaşlarla canlı oynamak için bu sayfanın sizinle Contributor (katkıda bulunan) yetkisiyle paylaşılmış olması gerekir. Odayı kuran telefon oyunu yönetir: oyun bitene kadar ekranı açık kalsın.',
    },
    on(ev, fn) { (H[ev] = H[ev] || []).push(fn); },
    emit(ev, payload, ack) { handle(ev, payload || {}, typeof ack === 'function' ? ack : () => {}); },
  };
  window.io = () => socket;

  // ---------- canlı bağlantı ----------
  // Claude'un `room` ve `db` yetenekleri sayfa açıldıktan bir süre sonra hazır olur (bazen 1 dakika).
  // Hazır olana kadar tekrar tekrar dener; durum ana ekranda gösterilir.
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let liveText = 'Canlı bağlantı kuruluyor…';
  let liveTry = null;
  function setLive(t) { liveText = t; fire('livestat', t); }
  function connectLive() {
    if (live) return Promise.resolve(live);
    if (liveTry) return liveTry;
    liveTry = (async () => {
      setLive('Canlı bağlantı kuruluyor…');
      const t0 = Date.now();
      while (!window.claude?.use && Date.now() - t0 < 20000) await sleep(200);
      if (!window.claude?.use) {
        setLive('Canlı oda bu görünümde yok (sayfayı claude.ai içinde, giriş yapmış olarak aç). Botlarla oynayabilirsin.');
      } else {
        try {
          const [room, db] = await Promise.all([window.claude.use('room'), window.claude.use('db')]);
          if (room && db) { live = { room, db }; setLive('Canlı bağlantı hazır ✓'); }
          else setLive(`Canlı oda açılamadı (${!room ? 'oda kanalı' : 'veritabanı'} verilmedi). Giriş yapmış olduğundan emin ol, sayfayı yenile.`);
        } catch (e) {
          setLive('Canlı oda açılamadı: ' + (e?.code || e?.message || e));
        }
      }
      const r = live;
      liveTry = null; // başarısızsa sonraki denemede yeniden dene
      return r;
    })();
    return liveTry;
  }
  connectLive();
  async function needLive(ms) {
    const r = await Promise.race([connectLive(), sleep(ms).then(() => null)]);
    return r || live;
  }
  const roomErr = (e) => {
    const c = String(e?.code || e?.message || e);
    if (/not_permitted/.test(c)) return 'Canlı odaya izin yok: sayfa sahibi seni Contributor (katkıda bulunan) olarak eklemeli.';
    if (/not_granted|revoked/.test(c)) return 'Bu görünümde canlı oda kullanılamıyor (giriş yapılmamış ya da paylaşım değişmiş).';
    return 'Canlı odaya bağlanılamadı (' + c + '). Biraz sonra tekrar dene.';
  };

  async function joinChannel(c) {
    leaveChannel();
    named = await live.room.join(`takas-${c.toLowerCase()}`);
    named.presence({ pid: myId }).catch(() => {});
    unsubs.push(named.onPeers((ch) => {
      online = new Set(ch.peers.map((p) => p.presence?.pid).filter((x) => typeof x === 'string'));
      online.add(myId);
      push();
    }));
    if (mode === 'host') {
      unsubs.push(named.on('join', (m) => hostJoin(m.data)));
      unsubs.push(named.on('act', (m) => hostAct(m.data)));
    } else {
      unsubs.push(named.on('res', (m) => {
        const d = m.data;
        if (!d || d.to !== myId) return;
        const f = pending.get(d.rid);
        if (f) { pending.delete(d.rid); f(d); }
      }));
    }
  }
  function leaveChannel() {
    unsubs.forEach((u) => { try { u(); } catch {} });
    unsubs = [];
    if (named) named.leave().catch(() => {});
    named = null;
  }

  // Oyun durumunu yazar (bir seferde tek yazma, en son durum kazanır).
  let writing = false;
  let dirty = false;
  async function writeDoc() {
    const room = G.rooms.get(code);
    if (!live || mode !== 'host' || !room) return;
    if (writing) { dirty = true; return; }
    writing = true;
    try {
      await live.db.doc(`games/${code}`).set({ room: JSON.parse(JSON.stringify(room)), now: Date.now() });
    } catch (e) { console.warn('yazılamadı', e); }
    writing = false;
    if (dirty) { dirty = false; writeDoc(); }
  }

  function send(topic, data) {
    return named ? named.emit(topic, data) : Promise.reject(new Error('kanal yok'));
  }
  function request(topic, data) {
    const r = rid();
    return new Promise((resolve) => {
      const t = setTimeout(() => { pending.delete(r); resolve({ ok: false, error: 'Oda sahibinden cevap gelmedi. Kod doğru mu, oda sahibinin sayfası açık mı?' }); }, 9000);
      pending.set(r, (d) => { clearTimeout(t); resolve(d.ok ? ok : err(d.error || 'Olmadı.')); });
      send(topic, { ...data, rid: r, pid: myId, code }).catch((e) => {
        clearTimeout(t);
        pending.delete(r);
        resolve(err(/not_permitted/.test(String(e?.code || e?.message)) ? 'Oyuna katılmak için sayfa sahibinin seni Contributor olarak eklemesi gerekiyor.' : 'Gönderilemedi, bağlantını kontrol et.'));
      });
    });
  }

  // ---------- durum gösterimi ----------
  function onlineFor(room) {
    if (mode === 'bots') return new Set(room.players.map((p) => p.id));
    const s = new Set(online);
    s.add(myId);
    return s;
  }
  function push() {
    if (!code) return;
    if (mode === 'guest') {
      if (!guestRoom) return;
      const inRoom = guestRoom.players.some((p) => p.id === myId);
      if (!inRoom) { if (seenSelf) { reset(); fire('left'); } return; }
      seenSelf = true;
      const v = G.view(guestRoom, myId, onlineFor(guestRoom));
      v.now = Date.now() + hostOffset;
      fire('state', v);
      return;
    }
    const room = G.rooms.get(code);
    if (room) fire('state', G.view(room, myId, onlineFor(room)));
  }
  G.setOnChange((room) => {
    if (room.code !== code) return;
    push();
    if (mode === 'host') writeDoc();
    if (mode === 'bots') botTick(room);
  });

  function reset() {
    leaveChannel();
    mode = null; code = null; guestRoom = null; seenSelf = false;
  }

  // ---------- oda sahibi: misafir istekleri ----------
  function hostJoin(d) {
    if (!d || d.code !== code || !ID_RE.test(d.pid || '')) return;
    const room = G.rooms.get(code);
    let res = { to: d.pid, rid: d.rid, ok: true };
    if (!room.players.some((p) => p.id === d.pid)) {
      if (!d.name) res = { ...res, ok: false, error: 'Bu odada kaydın yok.' };
      else {
        try { G.joinRoom(code, d.name, d.pid); } catch (e) { res = { ...res, ok: false, error: e.message }; }
      }
    }
    send('res', res).catch(() => {});
    writeDoc();
  }
  function hostAct(d) {
    if (!d || d.code !== code || !ID_RE.test(d.pid || '')) return;
    const room = G.rooms.get(code);
    const p = room?.players.find((x) => x.id === d.pid);
    let res = { to: d.pid, rid: d.rid, ok: true };
    try {
      if (!p) throw new G.GameError('Odada değilsin.');
      G.act(room, p, String(d.type || ''), d.payload && typeof d.payload === 'object' ? d.payload : {});
    } catch (e) {
      res = { ...res, ok: false, error: e instanceof G.GameError ? e.message : 'Bir hata oldu.' };
    }
    send('res', res).catch(() => {});
  }

  // ---------- misafir: oyun belgesini izle ----------
  function watchDoc() {
    unsubs.push(live.db.doc(`games/${code}`).onSnapshot((snap) => {
      if (!snap.exists) return;
      const d = snap.data();
      if (!d?.room?.players) return;
      guestRoom = JSON.parse(JSON.stringify(d.room));
      hostOffset = (Number(d.now) || Date.now()) - Date.now();
      push();
    }, (e) => console.warn(e)));
  }

  // ---------- istekler ----------
  async function handle(ev, p, ack) {
    try {
      if (ev === 'categories') return ack(DB.listCategories());
      if (ev === 'react') return fire('react', { pid: myId, i: p.i }); // bu sürümde tepkiler sadece kendi ekranında

      if (ev === 'bots') {
        reset();
        const { room } = G.createRoom(p.name, p.categoryId || 'futbol', myId);
        mode = 'bots';
        code = room.code;
        room.bots = [];
        const n = Math.max(1, Math.min(3, Number(p.count) || 2));
        for (let i = 0; i < n; i++) {
          const id = `bot${i}${rid().slice(0, 4)}`;
          G.joinRoom(room.code, BOT_NAMES[i], id);
          room.bots.push(id);
        }
        fire('joined', { code, token: 'bots', pid: myId });
        push();
        return ack(ok);
      }

      if (ev === 'create') {
        if (!(await needLive(30000))) return ack(err(liveText));
        reset();
        const { room } = G.createRoom(p.name, p.categoryId || 'futbol', myId);
        mode = 'host';
        code = room.code;
        try { await joinChannel(code); } catch (e) { G.rooms.delete(room.code); reset(); return ack(err(roomErr(e))); }
        fire('joined', { code, token: 'host', pid: myId });
        push();
        writeDoc();
        return ack(ok);
      }

      if (ev === 'join' || (ev === 'resume' && p.token === 'guest')) {
        if (!(await needLive(30000))) return ack(err(liveText));
        reset();
        mode = 'guest';
        code = String(p.code || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
        if (code.length !== 4) { reset(); return ack(err('4 harfli oda kodunu yaz.')); }
        try { await joinChannel(code); } catch (e) { reset(); return ack(err(roomErr(e))); }
        watchDoc();
        const r = await request('join', { name: ev === 'join' ? String(p.name || '').slice(0, 16) : '' });
        if (!r.ok) { reset(); return ack(r); }
        fire('joined', { code, token: 'guest', pid: myId });
        push();
        return ack(ok);
      }

      if (ev === 'resume') {
        const room = G.rooms.get(String(p.code || '').toUpperCase());
        if (!room || !room.players.some((x) => x.id === myId) || !['host', 'bots'].includes(p.token)) return ack({ ok: false });
        mode = p.token;
        code = room.code;
        if (mode === 'host') {
          if (!(await needLive(30000))) { reset(); return ack({ ok: false }); }
          try { await joinChannel(code); } catch { reset(); return ack({ ok: false }); }
          writeDoc();
        }
        fire('joined', { code, token: mode, pid: myId });
        push();
        if (mode === 'bots') botTick(room);
        return ack(ok);
      }

      if (ev === 'act') {
        const { type, ...payload } = p;
        if (mode === 'guest') {
          const r = await request('act', { type, payload });
          if (r.ok && type === 'leave') { reset(); fire('left'); }
          return ack(r);
        }
        const room = G.rooms.get(code);
        const me = room?.players.find((x) => x.id === myId);
        if (!room || !me) return ack(err('Odaya bağlı değilsin.'));
        G.act(room, me, type, payload);
        if (type === 'leave') { reset(); fire('left'); }
        return ack(ok);
      }
      ack(err('Bilinmeyen işlem.'));
    } catch (e) {
      if (!(e instanceof G.GameError)) console.error(e);
      ack(err(e instanceof G.GameError ? e.message : 'Bir hata oldu.'));
    }
  }

  // ---------- botlar ----------
  let botTimer = null;
  function botTick(room) {
    clearTimeout(botTimer);
    if (!room.bots?.length) return;
    botTimer = setTimeout(() => {
      for (const id of room.bots) {
        const p = room.players.find((x) => x.id === id);
        if (!p) continue;
        try { botAct(room, p); } catch (e) { if (!(e instanceof G.GameError)) console.error(e); }
      }
    }, (700 + Math.random() * 1100) / SPEED);
  }
  // Botlar futbolu "bilir": gizli reytingi tahminle (gürültülü) kullanır.
  const noise = (seed) => { let h = 0; for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return 0.75 + (h % 1000) / 2000; };
  function botAct(room, p) {
    const cat = DB.getCategory(room.categoryId);
    const rating = (id) => cat.byId[id].rating;
    const ph = room.phase;
    if (ph === 'auction') {
      const a = room.auction;
      if (!a || a.state !== 'bidding' || a.status[p.id] !== 'in' || a.bidder === p.id) return;
      const r = rating(a.item) * noise(`${a.n}${p.id}`) ** 0.08;
      const left = Math.max(1, cat.slots.reduce((t, x) => t + x.count, 0) - p.roster.length);
      const avg = p.budget / left;
      const want = avg * (0.3 + Math.max(0, (r - 72) / 18) ** 2 * 2.4) * noise(`${p.id}${a.n}`);
      const max = Math.min(p.budget, Math.round(want));
      if (a.mode === 'sealed') {
        // Kapalı zarf: değerinin %55-90'ı kadar yaz; zayıf oyuncuya pas hakkı varsa yazma.
        if (a.sealed[p.id] != null) return;
        const passes = room.stage.passes[p.id] || 0;
        const amount = r < 74 && passes > 0 ? 0 : Math.max(r >= 74 ? 1 : 0, Math.min(p.budget, Math.round(max * (0.55 + Math.random() * 0.35))));
        G.act(room, p, 'seal', { amount });
        return;
      }
      if (a.high < max) {
        // İnsan gibi: bazen +1, çoğu zaman fiyatın %10-25'i kadar artır.
        const step = Math.random() < 0.35 ? 1 : Math.max(1, Math.round(a.high * (0.1 + Math.random() * 0.15)) + Math.floor(Math.random() * 3));
        G.act(room, p, 'bid', { amount: Math.min(max, a.high + step) });
      } else if (a.high === 0 && p.budget > 0 && (room.stage.passes[p.id] || 0) === 0 && r >= 74) {
        G.act(room, p, 'bid', { amount: 1 }); // pas hakkı yoksa çarka düşmek yerine $1 dene
      } else G.act(room, p, 'pass');
    } else if (ph === 'protect' && !room.protect[p.id]) {
      const ids = p.roster.slice().sort((x, y) => rating(y.itemId) - rating(x.itemId)).slice(0, Math.min(room.players.length, 5)).map((x) => x.itemId);
      G.act(room, p, 'protect', { ids });
    } else if (ph === 'trade' && !room.trades[p.id]) {
      const prot = new Set(room.protect[p.id]);
      const used = new Set();
      const list = [];
      for (const o of room.players.filter((x) => x.id !== p.id)) {
        let best = null;
        for (const t of o.roster) {
          const mine = p.roster.filter((m) => m.slot === t.slot && !prot.has(m.itemId) && !used.has(m.itemId)).sort((x, y) => rating(x.itemId) - rating(y.itemId))[0];
          if (!mine) continue;
          const gain = rating(t.itemId) - rating(mine.itemId);
          if (gain > 2 && (!best || gain > best.gain)) best = { gain, take: t.itemId, give: mine.itemId };
        }
        if (best && Math.random() < 0.85) { used.add(best.give); list.push({ target: o.id, take: best.take, give: best.give }); }
      }
      G.act(room, p, 'trade', { list });
    } else if (ph === 'joker' && !room.jokers[p.id]) {
      // Rastgele gelen jokerleri mantıklı kullan: +10 en iyiye, iade en kötüye, sabotaj rakibin en iyisine,
      // hırsız en kârlı aynı mevki takasına, hat jokerleri her zaman.
      const hand = room.jokerHands?.[p.id] || [];
      const mine = p.roster.slice().sort((x, y) => rating(x.itemId) - rating(y.itemId));
      const opps = room.players.filter((x) => x.id !== p.id && !x.left);
      const used = new Set();
      const picks = {};
      for (const k of hand) {
        if (k === 'boost' || k === 'reroll') {
          const r = (k === 'boost' ? mine.slice().reverse() : mine).find((x) => !used.has(x.itemId));
          if (r) { picks[k] = r.itemId; used.add(r.itemId); }
        } else if (k === 'sabotage') {
          const all = opps.flatMap((o) => o.roster.map((r) => ({ o, r }))).sort((x, y) => rating(y.r.itemId) - rating(x.r.itemId));
          if (all[0]) picks.sabotage = { target: all[0].o.id, item: all[0].r.itemId };
        } else if (k === 'steal') {
          let best = null;
          for (const o of opps) for (const t of o.roster) {
            const g = mine.find((m) => m.slot === t.slot && !used.has(m.itemId));
            if (!g) continue;
            const gain = rating(t.itemId) - rating(g.itemId);
            if (!best || gain > best.gain) best = { gain, target: o.id, take: t.itemId, give: g.itemId };
          }
          if (best && best.gain > 0) { picks.steal = { target: best.target, take: best.take, give: best.give }; used.add(best.give); }
        } else picks[k] = true;
      }
      G.act(room, p, 'joker', { picks });
    }
  }

  // Kayıtlı odaları (bu telefonda kurulan) geri yükle.
  try { G.loadSaved(); } catch {}
  for (const r of G.rooms.values()) if (!r.players.some((p) => p.id === myId)) G.rooms.delete(r.code);
  setTimeout(() => fire('connect'), 0);
})();
