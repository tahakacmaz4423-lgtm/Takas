(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const app = $('#app');
  const esc = (v) =>
    String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const store = {
    get: (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
    set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
    del: (k) => { try { localStorage.removeItem(k); } catch {} },
  };

  // Bu sayfanın sürümü (sunucu app.js?v=SÜRÜM diye verir). Sunucu yeni sürüme geçtiyse sayfa kendini yeniler.
  const MY_BUILD = (() => { try { return new URL(document.currentScript.src).searchParams.get('v'); } catch { return null; } })();
  const socket = io({ reconnectionDelayMax: 3000 });
  socket.on('build', (b) => {
    const credit = document.querySelector('.credit');
    if (credit && !credit.dataset.v) { credit.dataset.v = b; credit.textContent += ` · sürüm ${b}`; }
    if (!MY_BUILD || b === MY_BUILD) return;
    const k = 'takas.reloadFor';
    if (sessionStorage.getItem(k) === b) return; // aynı sürüm için bir kez dene
    sessionStorage.setItem(k, b);
    location.reload();
  });
  // Bağlantı katmanının ek özellikleri (Claude sayfası sürümünde botlar, canlı oda notu vb.).
  const F = socket.features || {};
  const inviteLink = (code) => (F.noLink ? '' : `${location.origin}/#${code}`);
  let S = null; // sunucudan gelen durum
  let offset = 0; // sunucu saati farkı
  let session = store.get('takas.session');
  let draft = 1;
  let rosterTab = null;
  let protectSel = new Set();
  let capSel = null;
  let protTab = 'cap'; // koruma ekranı: 'cap' | 'prot'
  let tradeSel = {};
  let jokerSel = {};
  let lastPhase = null;
  let lastAuction = null;
  let spunFor = null;
  let lastLeader = null;
  let categories = [];
  // TV modu: adresin sonunda #tv ya da #tv-KOD varsa sayfa sadece izler.
  const tvHash = /^#tv(?:-([a-z]{4}))?$/i.exec(location.hash);
  const tv = tvHash ? { code: tvHash[1]?.toUpperCase() || null } : null;
  if (tv) document.body.classList.add('tv');
  addEventListener('hashchange', () => { if (/^#tv/i.test(location.hash) !== !!tv) location.reload(); });
  let spyArm = null; // casus düğmesine ilk dokunuş (yanlışlıkla $10 gitmesin)
  let cardArm = null; // açık duran ihale kartı: { n, key, opt }
  let prepSel = null; // kart hazırlığında açık duran kart
  let lieArm = null; // YALAN düğmesine ilk dokunuş: { bid, t }. Teklif değişirse onay düşer.
  let penDraft = null; // lobide yazılmakta olan ceza

  // ---------- ses ve titreşim ----------
  // Sesler dosya değil, tarayıcıda üretilir (WebAudio). iPhone'da ses ilk dokunuştan sonra açılır.
  const Sound = (() => {
    let ctx = null;
    const ready = [];
    let on = store.get('takas.sound') !== false;
    const unlock = () => {
      if (!ctx) { try { ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch { return; } }
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      ready.splice(0).forEach((fn) => fn(ctx));
    };
    document.addEventListener('pointerdown', unlock, { passive: true });
    function tone(freq, dur = 0.12, type = 'sine', vol = 0.14, when = 0) {
      if (!on || !ctx || ctx.state !== 'running') return;
      const t = ctx.currentTime + when;
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = type;
      o.frequency.setValueAtTime(freq, t);
      g.gain.setValueAtTime(vol, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g).connect(ctx.destination);
      o.start(t);
      o.stop(t + dur + 0.03);
    }
    const buzz = (pat) => { if (on && navigator.vibrate) navigator.vibrate(pat); };
    return {
      get ctx() { return ctx; },
      onReady(fn) { ctx ? fn(ctx) : ready.push(fn); },
      get on() { return on; },
      toggle() { on = !on; store.set('takas.sound', on); unlock(); if (on) tone(880, 0.1, 'triangle'); },
      // Teklif savaşı kızıştıkça ses incelir.
      bid(h = 0) { tone(760 + h * 110, 0.07, 'triangle'); if (h > 1) tone(110, 0.12, 'sine', 0.22); },
      myBid(h = 0) { tone(980 + h * 110, 0.08, 'triangle'); if (h > 1) tone(110, 0.12, 'sine', 0.22); },
      duel() { [196, 196, 262, 392].forEach((f, i) => tone(f, i === 3 ? 0.5 : 0.14, 'sawtooth', 0.09, i * 0.16)); buzz([80, 50, 80, 50, 200]); },
      count(i, star) { tone(330 + i * 28, 0.1, 'triangle', 0.12); if (star) tone(1320, 0.22, 'sine', 0.1, 0.08); },
      fall(p) { tone(300 + p * 900, 0.05, 'triangle', 0.09); },
      dutch() { [1100, 880, 700, 520].forEach((f, i) => tone(f, 0.14, 'triangle', 0.13, i * 0.11)); buzz([60, 40, 60]); },
      drum() { for (let i = 0; i < 14; i++) tone(95, 0.06, 'square', 0.05 + i * 0.008, i * 0.085); },
      outbid() { tone(440, 0.1, 'square', 0.07); tone(330, 0.16, 'square', 0.07, 0.1); buzz([80, 40, 80]); },
      tick(last) { tone(last ? 1500 : 1200, 0.05, 'square', 0.06); if (last) buzz(40); },
      sold(mine) { tone(150, 0.12, 'square', 0.2); tone(90, 0.18, 'sine', 0.3); [523, 659, 784].forEach((f, i) => tone(f, 0.18, 'triangle', 0.14, i * 0.09)); if (mine) buzz([60, 40, 120]); },
      nope() { tone(220, 0.22, 'sawtooth', 0.06); },
      wheelTick() { tone(1700, 0.025, 'square', 0.04); },
      wheelWin(mine) { tone(660, 0.12, 'triangle'); tone(990, 0.25, 'triangle', 0.14, 0.12); if (mine) buzz(200); },
      sealed() { tone(600, 0.1, 'sine'); tone(900, 0.12, 'sine', 0.12, 0.1); },
      mystery() { [700, 500, 900, 1200].forEach((f, i) => tone(f, 0.09, 'triangle', 0.1, i * 0.08)); },
      flip(good) { tone(good ? 880 : 520, 0.08, 'triangle', 0.1); },
      stamp(good) { if (good) [784, 1046].forEach((f, i) => tone(f, 0.16, 'triangle', 0.14, i * 0.1)); else { tone(180, 0.3, 'sawtooth', 0.08); } buzz(good ? 60 : [40, 30, 40]); },
      pop() { tone(1300, 0.05, 'sine', 0.08); },
      myTurn() { [660, 880].forEach((f, i) => tone(f, 0.12, 'triangle', 0.14, i * 0.1)); buzz([60, 40, 60]); },
      crisis() { [330, 247, 330, 247].forEach((f, i) => tone(f, 0.2, 'sawtooth', 0.09, i * 0.2)); buzz([120, 60, 120]); },
      card() { [520, 780, 1170].forEach((f, i) => tone(f, 0.09, 'triangle', 0.13, i * 0.06)); },
      poison() { [330, 262, 196].forEach((f, i) => tone(f, 0.22, 'sawtooth', 0.08, i * 0.13)); buzz([60, 40, 140]); },
      spy() { [900, 1100].forEach((f, i) => tone(f, 0.06, 'sine', 0.12, i * 0.09)); },
      reveal() { [392, 523, 659].forEach((f, i) => tone(f, 0.14, 'sine', 0.12, i * 0.07)); },
      win() { [523, 659, 784, 1046].forEach((f, i) => tone(f, i === 3 ? 0.5 : 0.16, 'triangle', 0.16, i * 0.14)); buzz([100, 60, 100, 60, 200]); },
    };
  })();

  // ---------- spiker ----------
  // Kayıtlar public/ses/*.mp3. Hangi cümlenin geleceği oyunun durumundan hesaplanır, böylece bütün telefonlar aynı şeyi söyler.
  const Spiker = (() => {
    const LINES = ['hosgeldin', 'siradaki', 'isiniyor', 'inat', 'satiyorum', 'satildi', 'hayirli', 'pahali1', 'pahali2', 'ucuz', 'duello', 'zarf', 'kutu', 'ters', 'kriz', 'casus', 'tefeci', 'cark', 'puanlar', 'kelepir', 'fiyasko', 'takas', 'joker', 'kazanan', 'sampiyon'];
    let on = store.get('takas.spiker') !== false;
    const buf = {};
    let cur = null; // çalan kayıt: { src, prio, end }
    let wait = null;
    let loading = false;
    const load = () => {
      if (loading || !on) return;
      loading = true;
      Sound.onReady((ctx) => { for (const k of LINES) fetch(`ses/${k}.mp3`).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject())).then((b) => ctx.decodeAudioData(b, (d) => { buf[k] = d; }, () => {})).catch(() => {}); });
    };
    const stop = () => { clearTimeout(wait); try { cur?.src.stop(); } catch {} cur = null; };
    // prio büyükse çalanı keser; küçükse atlanır. queue: çalan bitince söylensin.
    function say(key, prio = 1, queue = false) {
      const ctx = Sound.ctx;
      if (!on || !Sound.on || !ctx || ctx.state !== 'running' || !buf[key]) return;
      const left = cur ? cur.end - ctx.currentTime : 0;
      if (left > 0.05 && queue) { clearTimeout(wait); if (left < 3) wait = setTimeout(() => say(key, prio), left * 1000 + 80); return; }
      if (left > 0.05 && prio < cur.prio) return;
      stop();
      const src = ctx.createBufferSource();
      const g = ctx.createGain();
      g.gain.value = 0.95;
      src.buffer = buf[key];
      src.connect(g).connect(ctx.destination);
      src.start();
      cur = { src, key, prio, end: ctx.currentTime + buf[key].duration };
      Spiker.log?.push(key);
    }
    return {
      get on() { return on; },
      toggle() { on = !on; store.set('takas.spiker', on); if (on) { if (!Sound.on) Sound.toggle(); load(); } else stop(); },
      load, say, stop,
      get playing() { return cur && Sound.ctx && cur.end > Sound.ctx.currentTime ? cur.key : null; },
      loaded: () => Object.keys(buf).length,
    };
  })();
  if (/[?&]spiker-log/.test(location.search)) { Spiker.log = []; window.spiker = Spiker; } // test için

  let spokeEnd = 0; // "satıyorum" her kartta en çok bir kez
  function announce(prev, st) {
    if (!prev || prev.code !== st.code) return;
    const a = st.auction;
    const pa = prev.auction;
    const B = st.settings.budget;
    if (st.phase !== prev.phase) {
      if (prev.phase === 'lobby' && ['prep', 'auction', 'draft'].includes(st.phase)) return Spiker.say('hosgeldin', 4);
      const k = { crisis: 'kriz', reveal: 'puanlar', trade: 'takas', joker: 'joker' }[st.phase];
      if (k) return Spiker.say(k, 4);
    }
    if (st.players.some((p) => p.loan && prev.players.some((q) => q.id === p.id && !q.loan))) return Spiker.say('tefeci', 3);
    if (st.phase !== 'auction' || !a) return;
    if (!pa || pa.n !== a.n) {
      if (a.lot) return;
      if (a.mode === 'sealed') Spiker.say('zarf', 3);
      else if (a.boxed) Spiker.say('kutu', 3);
      else if (a.mode === 'reverse' ? a.n % 5 === 2 : false) Spiker.say('ters', 2);
      else if (a.n % 4 === 0) Spiker.say('siradaki', 1);
      return;
    }
    if (a.mode === 'duel' && pa.mode !== 'duel') return Spiker.say('duello', 4);
    if ((a.spies?.length || 0) > (pa.spies?.length || 0)) return Spiker.say('casus', 2);
    if (a.high > pa.high && a.state === 'bidding') {
      if (Spiker.playing === 'satiyorum') Spiker.stop(); // yeni teklif geldi
      const [h, ph] = [heat(a), heat(pa)];
      if (h > ph && h === 2) Spiker.say('isiniyor', 2);
      else if (h > ph && h === 3) Spiker.say('inat', 2);
    }
    if (pa.state === 'bidding' && a.state === 'sold') {
      const p = a.result.price;
      if (p >= B * 0.22) Spiker.say(a.n % 2 ? 'pahali1' : 'pahali2', 5);
      else if (p <= B * 0.03 && a.n % 2) Spiker.say('ucuz', 5);
      else Spiker.say(a.n % 3 ? 'satildi' : 'hayirli', 5);
    } else if (pa.state === 'bidding' && a.state === 'wheel') Spiker.say('cark', 5);
  }

  // Bir önceki duruma göre olay sesleri
  function soundsFor(prev, st) {
    const a = st.auction;
    const pa = prev && prev.auction;
    if (st.phase !== prev?.phase) {
      if (st.phase === 'reveal') Sound.reveal();
      if (st.phase === 'crisis') Sound.crisis();
      if (st.phase === 'final' && prev && startShow()) return; // sonuç gösterisi bitince kutlanır
      if (st.phase === 'final' && prev) confetti(st.scores?.[0]?.pid === st.me ? 90 : 40);
      if (st.phase === 'final' && st.scores?.[0]?.pid === st.me) Sound.win();
      else if (st.phase === 'final') Sound.reveal();
    }
    if (st.phase === 'final' && prev?.night && st.night && st.night.at > prev.night.at) { if (st.night.step === 'done') Sound.win(); else Sound.reveal(); }
    const d = st.draft;
    if (st.phase === 'draft' && d) {
      const pd = prev?.draft;
      if (pd && pd.n === d.n && pd.turn !== d.turn) Sound.bid();
      if (st.me && d.current === st.me && (!pd || pd.n !== d.n || pd.turn !== d.turn)) { Sound.myTurn(); }
      return;
    }
    if (!a || st.phase !== 'auction') return;
    if (!pa || pa.n !== a.n) { if (a.mode === 'sealed') Sound.sealed(); else if (a.boxed || a.lot) Sound.mystery(); else if (a.mode === 'reverse') Sound.dutch(); return; }
    if (a.mode === 'duel' && pa.mode !== 'duel') Sound.duel();
    if ((a.spies?.length || 0) > (pa.spies?.length || 0)) Sound.spy();
    if (a.bids.length && a.high > pa.high && a.state === 'bidding') {
      if (a.bidder === st.me) Sound.myBid(heat(a));
      else if (pa.bidder === st.me) Sound.outbid();
      else Sound.bid(heat(a));
    }
    if (pa.state === 'bidding' && a.state !== 'bidding') {
      if (a.state === 'sold') Sound.sold(a.result?.pid === st.me);
      else if (a.state === 'discarded') Sound.nope();
    }
  }

  // ---------- bağlantı ----------
  socket.on('connect', () => {
    $('#net').hidden = true;
    socket.emit('categories', {}, (c) => { categories = c || []; if (!S) render(); });
    if (tv) { if (tv.code) watchTv(tv.code); else render(); return; }
    if (session) {
      socket.emit('resume', session, (r) => {
        if (!r.ok) { session = null; store.del('takas.session'); S = null; render(); }
      });
    } else render();
  });
  socket.on('disconnect', () => { $('#net').hidden = false; });
  socket.on('joined', (s) => { session = { code: s.code, token: s.token }; store.set('takas.session', session); });
  socket.on('left', () => { session = null; S = null; store.del('takas.session'); render(); });
  socket.on('toast', toast);
  socket.on('react', showReaction);
  socket.on('livestat', (t) => { const el = $('#livestat'); if (el) el.textContent = t; });
  socket.on('state', (st) => {
    offset = st.now - Date.now();
    const prev = S;
    S = st;
    if (helpFor && helpFor !== S.phase) helpFor = null;
    Spiker.load();
    try { soundsFor(prev, st); announce(prev, st); } catch {}
    if (S.phase !== lastPhase) { protectSel = new Set(); capSel = null; protTab = 'cap'; tradeSel = {}; jokerSel = {}; prepSel = null; lastPhase = S.phase; window.scrollTo(0, 0); }
    if (S.phase !== 'final' || (S.night && S.night.step !== 'vote')) stopShow(); // gerçekler gösterinin arkasında kalmasın
    render();
    syncDuel(prev);
    syncSold(prev);
    syncCards(prev);
    syncBomb(prev);
    syncMasa();
    syncStrip();
    if (!tv && S.night?.step === 'vote' && !S.night.seen && showBox.hidden) socket.emit('act', { type: 'seen' });
    motion(prev);
  });

  // Ekran geçişleri: aşama değişince içerik yükselir, yeni kart kayarak gelir, teklif artınca fiyat zıplar.
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  function motion(prev) {
    if (calm.matches || !prev || !app.animate) return;
    if (prev.phase !== S.phase) { app.animate([{ opacity: 0, transform: 'translateY(18px)' }, { opacity: 1, transform: 'none' }], { duration: 320, easing: 'ease-out' }); return; }
    const a = S.auction;
    const pa = prev.auction;
    if (S.phase === 'auction' && a && pa) {
      if (a.n !== pa.n) $('.card.auc')?.animate([{ opacity: 0, transform: 'translateX(70%) rotate(6deg)' }, { opacity: 1, transform: 'translateX(-2%) rotate(-.6deg)', offset: 0.7 }, { transform: 'none' }], { duration: 480, easing: 'cubic-bezier(.2,.8,.3,1)' });
      else if (a.high > pa.high && a.state === 'bidding') {
        const c = pl(a.bidder)?.color || '#fff';
        $('.bidline .num')?.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.45)', color: '#fff', textShadow: `0 0 26px ${c}` }, { transform: 'scale(1)' }], { duration: 380, easing: 'ease-out' });
        $('.card.auc')?.animate([{ boxShadow: `0 0 0 4px ${c}, 0 0 36px ${c}` }, { boxShadow: `0 0 0 0 ${c}00, 0 0 0 ${c}00` }], { duration: 650 });
        const h = heat(a) * 3;
        if (h) $('.card.auc')?.animate([{ transform: 'none' }, { transform: `translate(${-h}px, ${h / 2}px) rotate(${-h / 9}deg)` }, { transform: `translate(${h}px, ${-h / 2}px) rotate(${h / 9}deg)` }, { transform: `translateX(${-h / 2}px)` }, { transform: 'none' }], { duration: 260 });
      }
    }
    if (S.phase === 'draft' && S.draft && prev.draft && S.draft.turn !== prev.draft.turn) $('.draftcard')?.animate([{ transform: 'scale(.96)' }, { transform: 'scale(1.02)' }, { transform: 'none' }], { duration: 320 });
  }

  // Teklif savaşının sıcaklığı (0-3): teklif sayısı ve fiyatın bütçeye oranı.
  const heat = (a) => (!a || a.state !== 'bidding' || !a.high ? 0 : a.mode === 'duel' ? 3 : Math.min(3, Math.floor(a.bidCount / 2) + (a.high >= S.settings.budget * 0.25 ? 1 : 0)));

  // Düello başlarken iki rakip ekrana kayar.
  const duelBox = document.createElement('div');
  duelBox.id = 'duel';
  duelBox.hidden = true;
  document.body.append(duelBox);
  let duelT;
  function syncDuel(prev) {
    const a = S.phase === 'auction' && S.auction;
    if (!a || a.mode !== 'duel' || a.state !== 'bidding') { duelBox.hidden = true; return; }
    if (prev?.auction?.n !== a.n || prev.auction.mode === 'duel') return;
    const side = (id, k) => { const p = pl(id); return p ? `<div class="dside ${k}" style="--c:${esc(p.color)}"><span class="dem">${esc(p.emoji || '')}</span><b>${esc(p.name)}</b></div>` : ''; };
    duelBox.innerHTML = `${side(a.duel[0], 'l')}${side(a.duel[1], 'r')}<div class="dvs"><i>⚔️</i>DÜELLO<small>son teklifler gizli</small></div>`;
    duelBox.hidden = false;
    clearTimeout(duelT);
    duelT = setTimeout(() => (duelBox.hidden = true), 1900);
  }

  // Finalde geri sayım: kadrolar tek tek açılır, puanlar yarışır, kazanan en son belli olur.
  const showBox = document.createElement('div');
  showBox.id = 'show';
  showBox.hidden = true;
  document.body.append(showBox);
  let showTimers = [];
  function stopShow() { showTimers.forEach(clearTimeout); showTimers = []; showBox.hidden = true; }
  function endShow() {
    if (showBox.hidden) return;
    stopShow();
    if (S?.phase !== 'final') return;
    if (!tv && S.night?.step === 'vote' && !S.night.seen) socket.emit('act', { type: 'seen' });
    window.scrollTo(0, 0);
    render(); // ödüller şimdi baştan canlansın
    const win = S.scores[0].pid === S.me;
    confetti(win || tv ? 90 : 40);
    if (win || tv) Sound.win(); else Sound.reveal();
    Spiker.say('sampiyon', 6);
  }
  function startShow() {
    if (calm.matches || !S.scores?.length) return false;
    stopShow();
    const order = S.category.slots.map((s) => s.key);
    const rows = S.players.filter((p) => S.scores.some((s) => s.pid === p.id)).map((p) => ({ p, s: S.scores.find((s) => s.pid === p.id), items: p.roster.slice().sort((x, y) => order.indexOf(x.slot) - order.indexOf(y.slot)), v: 0, sum: 0 }));
    const n = Math.max(...rows.map((r) => r.items.length));
    showBox.innerHTML = `<div class="shin"><div class="shhead"><small>SONUÇLAR</small><h2 id="shlabel">Hazır mısın?</h2></div>
      <div class="shrows" style="--n:${rows.length}">${rows.map((r, i) => `<div class="shrow" style="--c:${esc(r.p.color)};--i:${i}"><div class="shtop"><span class="shname">${dot(r.p)} ${esc(r.p.name)}</span><b class="shv">0</b></div><div class="shbar"><i></i></div><div class="shitem"></div></div>`).join('')}</div>
      <button class="ghost" id="showskip">Atla ›</button></div>`;
    showBox.hidden = false;
    const els = [...showBox.querySelectorAll('.shrow')];
    const label = $('#shlabel');
    const draw = () => {
      const vs = rows.map((r) => r.v);
      const hi = Math.max(...vs), lo = Math.min(...vs, hi - 4) - 1;
      const rank = rows.map((r, i) => [r.v, i]).sort((x, y) => y[0] - x[0] || x[1] - y[1]).map((x) => x[1]);
      rows.forEach((r, i) => {
        els[i].style.setProperty('--i', rank.indexOf(i));
        els[i].querySelector('.shv').textContent = r.v.toFixed(1);
        els[i].querySelector('.shbar i').style.width = `${15 + (85 * (r.v - lo)) / (hi - lo)}%`;
      });
    };
    const steps = [];
    for (let i = 0; i < n; i++) steps.push([i < n - 2 ? 700 : 1000, () => {
      let star = false;
      rows.forEach((r, k) => {
        const it = r.items[i];
        if (!it) return;
        const val = it.rating + (it.boost || 0);
        r.sum += val; r.v = r.sum / (i + 1);
        const gold = val >= S.rules.star.min;
        star = star || gold;
        els[k].querySelector('.shitem').innerHTML = `<span class="shpop ${tier(it, it.boost)}">${face(it, 'face sm')}<span>${esc(short(it.name))}</span><b>${val}</b></span>`;
      });
      label.textContent = slotOf(rows[0].items[i]?.slot)?.label || '';
      Sound.count(i, star);
      draw();
    }]);
    const extra = (title, get, text) => { if (rows.some((r) => get(r.s))) steps.push([1300, () => {
      label.textContent = title;
      rows.forEach((r, k) => { const d = get(r.s) || 0; r.v += d; els[k].querySelector('.shitem').innerHTML = `<span class="shpop plus ${d < 0 ? 'neg' : ''}">${d || title.includes('Kaptan') ? text(r) : '—'}${d ? ` <b>${d < 0 ? '−' : '+'}${Math.abs(d).toFixed(1)}</b>` : ''}</span>`; });
      Sound.count(n, true);
      draw();
    }]); };
    extra('🧪 Uyum', (s) => s.chem, () => 'takım uyumu');
    extra('🎖️ Kaptan', (s) => s.cap, (r) => (r.s.cap == null ? 'kaptanını kaptırdı' : esc(short(r.items.find((x) => x.id === r.p.captain)?.name || 'kaptan'))));
    extra('⭐ Kadro gücü', (s) => s.star, (r) => `${r.s.stars} yıldız`);
    extra('🦈 Tefeci', (s) => -s.loan, (r) => (r.s.loan ? 'borç' : 'borcu yok'));
    steps.push([1900, () => { Spiker.say('kazanan', 5); label.textContent = 'Ve kazanan…'; rows.forEach((r) => (r.v = r.s.avg)); draw(); Sound.drum(); showBox.classList.add('drum'); }]);
    let t = 900;
    showBox.classList.remove('drum');
    for (const [ms, fn] of steps) { showTimers.push(setTimeout(fn, t)); t += ms; }
    showTimers.push(setTimeout(endShow, t));
    return true;
  }
  showBox.addEventListener('click', (e) => { if (e.target.id === 'showskip') endShow(); });

  // "SATILDI!" anı: çekiç iner, kart alanın rengiyle büyür. Yeni kart gelince ya da süresi dolunca kalkar.
  const soldBox = document.createElement('div');
  soldBox.id = 'sold';
  soldBox.hidden = true;
  document.body.append(soldBox);
  let soldT;
  function syncSold(prev) {
    const a = S.phase === 'auction' && S.auction;
    if (!a || a.state !== 'sold') { soldBox.hidden = true; return; }
    if (prev?.auction?.n !== a.n || prev.auction.state !== 'bidding') return;
    const w = pl(a.result.pid);
    if (!w) return;
    const mine = w.id === S.me;
    const bids = a.reveal ? `<div class="sbids">${a.duel ? '⚔️' : '📩'} ${a.reveal.map((b) => `${esc(pl(b.pid)?.name)} ${b.amount ? '$' + b.amount : 'istemedi'}`).join(' · ')}${a.tie ? '<br>Eşitlik vardı, kura çekildi' : ''}</div>` : '';
    const r = a.result;
    const extras = [a.half?.includes(w.id) && '✂️ yarı fiyat', a.flip && (a.flip.win ? '🎰 Yazı tura: bedava!' : '🎰 Yazı tura: iki katı!'), ...a.tolls.map((x) => `💸 $${x.amount} → ${cardWho(x.by, 'sana')}`)].filter(Boolean).join(' · ');
    const pay = r.paid != null && r.paid !== r.price;
    const hits = (a.hits || []).map(pl).filter(Boolean);
    const hitLine = hits.length ? `<div class="shit">🎯 ${hits.map((p) => (p.id === S.me ? 'Sen' : esc(p.name))).join(', ')} fiyatı bildi: +$${S.rules.guessPrize}</div>` : '';
    soldBox.style.setProperty('--w', w.color);
    soldBox.innerHTML = `<div class="sburst"></div><div class="scard ${a.accuse.length || [a.fx.length, a.cures.length, a.lies.length, boomNow(prev)].filter(Boolean).length > 1 ? 'many' : ''}"><div class="gavel">🔨</div>${face(a.item, 'photo mid')}
      <div class="sname">${esc(a.item.name)}</div><div class="sword">SATILDI!</div><div class="sprice">${pay ? `<s>$${r.price}</s> $${r.paid}` : `$${r.price}`}</div>${extras ? `<div class="spay">${extras}</div>` : ''}
      <div class="swho">${dot(w)} ${mine ? 'Senin oldu!' : esc(w.name)}</div>${a.fx.length ? `<div class="spoison ${fxSum(a) > 0 ? 'good' : ''}">${fxText(a)}</div>` : ''}${boomNow(prev) ? `<div class="spoison boom">${boomText()}</div>` : ''}${a.cures.length ? `<div class="spoison good">${cureText(a)}</div>` : ''}${a.lies.length ? `<div class="spoison lie">${lieText(a)}</div>` : ''}${accuseRows(a)}${bids}${hitLine}</div>`;
    if (fxSum(a) < 0) setTimeout(() => Sound.poison(), 700);
    a.accuse.forEach((x, i) => setTimeout(() => { if (S?.auction?.n === a.n) Sound.stamp(x.truth); }, 1500 + i * 350));
    soldBox.hidden = false;
    clearTimeout(soldT);
    soldT = setTimeout(() => (soldBox.hidden = true), (a.fx.length || a.flip || a.tolls.length || a.cures.length || boomNow(prev) ? 3400 : 2500) + (a.lies.length ? 1300 : 0) + (a.accuse.length ? 1500 : 0));
  }
  // YALAN sonucu: solda suçlayan, sağda suçlanan; para ödeyenden alana uçar. Sadece transform/opacity canlanır.
  const accuseRows = (a) => a.accuse.map((x, i) => {
    const side = (id) => `<span class="lp">${dot(pl(id) || { color: '#888' })}<b>${cardWho(id, 'Sen')}</b></span>`;
    const res = x.void ? 'İPTAL' : x.truth ? 'YAKALADI!' : 'YANILDI!';
    const money = x.void ? '<small>hak geri verildi</small>' : x.paid ? `<i class="fly ${x.truth ? 'left' : 'right'}">💵 $${x.paid}</i>` : '<small>ödeyecek parası yok</small>';
    return `<div class="lrow ${x.void ? 'void' : x.truth ? 'ok' : 'no'}" style="--i:${i}">${side(x.by)}<span class="lmid"><b>${res}</b>${money}</span>${side(x.of)}</div>`;
  }).join('');
  // Aynı sonucun kart altındaki düz yazısı (gösteri kapanınca okunur).
  const accuseText = (a) => a.accuse.map((x) => `<small>🫵 <b>${cardWho(x.by, 'Sen')}</b> → ${cardWho(x.of, 'sen')}: ${x.void ? 'ihale iptal, suçlama düştü, hak geri verildi' : `${x.truth ? 'YALANI yakaladı' : 'yanıldı, blöf değildi'}${x.paid ? `, $${x.paid} ${cardWho(x.truth ? x.by : x.of, 'sana')}${(x.truth ? x.by : x.of) === S.me ? '' : ' aldı'}` : ', ödeyecek para yoktu'}`}</small>`).join('');

  // İhale jokeri duyurusu: üstten inen kısa bant. Zehir burada duyurulmaz, kayıt birine gidince açıklanır.
  const noteBox = document.createElement('div');
  noteBox.id = 'cardnote';
  document.body.append(noteBox);
  function cardNote(html, cls = '') {
    const el = document.createElement('div');
    el.className = cls;
    el.innerHTML = html;
    noteBox.append(el);
    while (noteBox.children.length > (tv ? 2 : 1)) noteBox.firstChild.remove();
    setTimeout(() => el.remove(), 3000);
  }
  // Bomba: patlama satışla aynı ana gelirse SATILDI kartında, yoksa bantta yazar.
  const boomNow = (prev) => S.boom?.type === 'boom' && prev?.boom?.id !== S.boom.id;
  const boomText = () => { const b = S.boom; return `💥 Bomba patladı: ${cardWho(b.to, 'SEN!')}<small>${b.item ? `${esc(b.item.name)} −7` : 'Kadrosu boştu: ilk alacağı kart −7'}${b.late ? `. ${cardWho(b.late, 'Sana')} son anda atıldı, sayılmadı` : ''}</small>`; };
  function syncBomb(prev) {
    const b = S.boom;
    if (!b || !prev || prev.boom?.id === b.id || S.phase === 'lobby') return;
    if (b.type === 'boom') {
      Sound.poison();
      if (navigator.vibrate && b.to === S.me) navigator.vibrate([80, 60, 160]);
      if (!(S.auction?.state === 'sold' && S.phase === 'auction')) cardNote(`<span>${boomText()}</span>`, 'bad');
      return;
    }
    if (b.type === 'fizz') return cardNote('<i>💣</i><span><b>Bomba söndü</b><small>Kimseye bir şey olmadı</small></span>');
    Sound.card();
    if (b.type === 'drop') return cardNote(`<i>💣</i><span><b>Bomba düştü: ${cardWho(b.to, 'SENDE!')}</b><small>${b.to === S.me ? 'Yukarıdan birine at' : 'Birine atacak'}</small></span>`, b.to === S.me ? 'me' : '');
    const mine = b.type === 'throw' ? b.to === S.me : b.from === S.me;
    cardNote(b.type === 'guard'
      ? `<i>🛡️</i><span><b>${cardWho(b.to, 'Sen')} korundu</b><small>Bomba ${mine ? 'sende kaldı!' : `geri döndü: ${cardWho(b.from, 'sen')}`}</small></span>`
      : `<i>💣</i><span><b>${cardWho(b.from, 'Sen')} → ${cardWho(b.to, 'SEN!')}</b><small>${mine ? 'Bomba sende! Yukarıdan birine at' : 'Bomba el değiştirdi'}</small></span>`, mine ? 'me' : '');
  }
  const cureText = (a) => a.cures.map((x) => `🧴 ${x.worked ? 'Zehir temizlendi!' : 'Panzehir boşa gitti!'}<small>Kullanan: ${cardWho(x.by, 'sen')}</small>`).join('');
  // Satışla açıklanan gizli etkiler (zehir, doping, bomba).
  const FX = { poison: ['☠️ Zehirliydi!', 'Kim zehirledi?'], doping: ['💉 Dopingliydi!', 'Kim yaptı?'], bomb: ['💥 Bombadan yandı!', 'Bomba, kadrosu boşken elinde patlamıştı'] };
  // Parmak izi: gerçeği de İftira'nın bıraktığı da aynı yazılır; hangisi olduğunu telefon da bilmez.
  const printTag = (id) => (id ? `<em class="fprint">🔍 Parmak izi: <b>${id === S.me ? 'SEN!' : esc(pl(id)?.name || '?')}</b></em>` : '');
  const whoLine = (x, ask) => `${x.mine ? 'Bunu sen yaptın 🤫' : ask}${(x.prints || []).map(printTag).join('')}`;
  const fxSum = (a) => (a.fx || []).reduce((n, x) => n + x.amount, 0);
  const fxText = (a) => a.fx.map((x) => `${FX[x.key][0]} ${x.amount > 0 ? '+' : '−'}${Math.abs(x.amount)}<small>${whoLine(x, FX[x.key][1])}</small>`).join('');
  // İhale bitince ortaya çıkan blöfler.
  const LIE = {
    fspy: (l) => (l.of && l.of !== l.pid ? `${cardWho(l.of, 'senin')} adına sahte casus yolladı` : 'puana hiç bakmadı'),
    fbid: (l) => (l.won ? 'teklifi sahteydi, öncekine kaldı' : 'sahte teklif verdi'),
    escape: (l) => (l.won ? 'gizlice kaçtı, öncekine kaldı' : 'kaçacaktı, gerek kalmadı'),
    fpass: (l) => (l.look === 'sus' ? 'susturulmamıştı, öyle göründü' : 'çekilmiş gibi yaptı'),
    fcash: () => 'üç ihaledir parasını yanlış gösteriyordu',
    fneedle: () => 'karta dokunmadı, iğnesi sahteydi',
    fhalf: () => 'İndirimi hiç yoktu',
    puff: (l) => `$${l.real} teklifini $${l.shown} gösterdi${l.duel ? ', düelloda gerçek oldu' : ''}`,
    disguise: (l) => `onu ${esc(l.as?.name || 'başkası')} diye gösterdi`,
  };
  const lieText = (a) => `🎭 Blöfmüş!${a.lies.map((l) => `<small>${S.cardInfo[l.key].icon} <b>${l.pid ? cardWho(l.pid, 'Sen') : 'Birisi'}</b>: ${LIE[l.key]?.(l) || esc(S.cardInfo[l.key].name)}${printTag(l.print)}</small>`).join('')}`;
  const openCards = (a) => (a.cards || []).filter((c) => !S.cardInfo[c.key].secret && !c.dud);
  // İmzasız iş: kimin yaptığı yazmaz, kime ne olduğu yazar. t: hedefin adı ya da null (hedef sensin).
  const ANON = {
    mute: (t) => (t ? `${t} susturuldu` : 'Susturuldun!'), blind: (t) => (t ? `${t} körebe oldu` : 'Gözün bağlandı!'), redcard: (t) => (t ? `${t} kırmızı kart gördü` : 'Kırmızı kart gördün!'),
    mix: () => 'Biri ortalığı karıştırdı',
    grabcard: (t) => (t ? `${t} bir kartını çaldırdı` : 'Kartın çalındı!'), force: () => 'Teklif senin üstüne atıldı!', swap: () => 'Satıştaki kart değişti', towheel: () => 'Biri masayı devirdi, kart çarka gitti',
  };
  // Kalkan, Ayna ya da iptal: saldırının nasıl bittiği. Ayna'da adı çıkan, gerçek saldıran ya da İftira'nın kurbanı olabilir.
  const endText = (c) => {
    const [J, me0] = [S.cardInfo[c.key], c.target === S.me && S.me];
    const t = me0 ? '' : esc(pl(c.target)?.name || '');
    if (c.end === 'shield') return `🛡️ ${me0 ? 'Kalkanın tuttu' : `${t} korundu`}: ${esc(J.name)}`;
    return `🪞 ${me0 ? 'Aynan çevirdi' : `${t} ayna tuttu`}: ${esc(J.name)} ${c.back ? `→ ${cardWho(c.back, 'SANA!')}` : 'boşa gitti'}`;
  };
  // Panzehirin hedefi kişi değil kart.
  const cardTo = (c) => (c.key === 'antidote' ? (c.target === 'sale' ? ' → satıştaki kart' : ' → kendi kadrosu') : c.target ? ` → ${cardWho(c.target, 'sen')}` : '');
  const FACE = { iyi: '🤩', kotu: '😬' };
  const spyEye = (a, id) => (a?.spies?.includes(id) ? ` 🕵️${FACE[a.moods?.[id]] || ''}` : '');
  const bombTag = (id) => (S.bomb?.holder === id ? '<span class="hasbomb" aria-label="bomba onda">💣</span>' : '');
  const anonText = (c) => c.end ? endText(c) : ANON[c.key]?.(c.target === S.me && S.me ? null : esc(pl(c.target)?.name || '')) || esc(S.cardInfo[c.key].name);
  const cardWho = (id, mine) => (id === S.me ? mine : esc(pl(id)?.name || '?'));
  // Hedef sensen ne olduğu; yoksa jokerin adı yazar.
  const HIT = { mute: 'Bu ihalede artık teklif veremezsin', blind: 'Bu ihalede fiyatı göremezsin', redcard: 'Girebileceğin ilk ihaleye giremezsin', raise: 'Alırsan fiyatın %20’sini ona ödersin', force: 'Diğerleri kendin bastın sanıyor' };
  function syncCards(prev) {
    const a = S.phase === 'auction' && S.auction;
    const pa = prev?.auction;
    if (!a || pa?.n !== a.n) return;
    if (a.touches > pa.touches) { cardNote('<i>🧪</i><span><b>Biri bu karta dokundu</b><small>Zehir mi, doping mi, numara mı?</small></span>'); Sound.card(); }
    for (const [id, m] of Object.entries(a.moods)) if (!pa.moods[id]) cardNote(`<i>${FACE[m]}</i><span><b>${cardWho(id, 'Sen')}</b><small>casusun haberini aldı</small></span>`);
    for (const c of openCards(a).slice(openCards(pa).length)) {
      const J = S.cardInfo[c.key];
      const mine = (c.end ? c.back === S.me : c.target === S.me) && S.me;
      if (c.key === 'bomb') continue; // syncBomb yazar
      if (c.end) { cardNote(`<i>${c.end === 'shield' ? '🛡️' : '🪞'}</i><span><b>${endText(c).replace(/^\S+ /, '')}</b><small>${mine && HIT[c.key] ? HIT[c.key] : c.pid === S.me && S.me ? 'Kartın harcandı' : 'Saldıran kartını harcadı'}</small></span>`, mine ? 'me' : ''); Sound.card(); continue; }
      if (!c.pid) {
        const lost = c.key === 'grabcard' && mine && a.mine?.lost;
        cardNote(`<i>${J.icon}</i><span><b>${anonText(c)}</b><small>${lost ? `Giden: ${S.cardInfo[lost].icon} ${esc(S.cardInfo[lost].name)}. ` : mine && HIT[c.key] ? `${HIT[c.key]}. ` : c.key === 'swap' ? `Yeni gelen: ${esc(a.item.name)}. ` : ''}Kim yaptı?</small>${printTag(c.print)}</span>`, mine ? 'me' : '');
        Sound.card();
        continue;
      }
      cardNote(`<i>${J.icon}</i><span><b>${cardWho(c.pid, 'Sen')}</b>${cardTo(c)}<small>${mine && HIT[c.key] ? HIT[c.key] : c.key === 'swap' ? `Satıştaki değişti: ${esc(a.item.name)}` : `${esc(J.name)} jokeri${J.anon ? ', adın yazmıyor' : ''}`}</small>${J.anon ? printTag(c.print) : ''}</span>`, mine ? 'me' : '');
      Sound.card();
    }
    // Çarkla gittiyse ya da kimse almadıysa gizliler burada açıklanır (satışta SATILDI kartında yazar).
    if (!['given', 'discarded'].includes(a.state) || pa.state === a.state) return;
    const acc = a.accuse.length ? accuseText(a) : '';
    if (a.cures.length) cardNote(`<span>${cureText(a)}</span>`, 'bad');
    if (a.fx.length) { cardNote(`<span>${fxText(a)}${acc}</span>`, 'bad'); if (fxSum(a) < 0) Sound.poison(); }
    else if (a.lies.length || acc) cardNote(`<span>${a.lies.length ? lieText(a) : ''}${acc}</span>`, 'lie');
  }
  // ---------- Masa kartları ----------
  // Süren istekler ve kurulu iddialar: herkes görür, kimin ne seçtiği yazmaz.
  function masaLine() {
    const m = S.masa;
    if (!m || (!m.open.length && !m.bets.length && !m.known.length)) return '';
    const open = m.open.map((r) => {
      const mine = r.step === 'sec' && m.picked && [r.by, r.to].includes(S.me);
      return `<span class="wait">${S.cardInfo[r.key].icon} ${cardWho(r.by, 'Sen')} → ${cardWho(r.to, 'sen')}: ${mine ? `<b>${m.picked === 'bol' ? 'Böl' : 'Çal'}</b> dedin, ortağın bekleniyor` : r.step === 'sec' ? 'gizlice seçiyorlar…' : r.step === 'cark' ? 'çark dönüyor…' : 'cevap bekleniyor…'}</span>`;
    });
    const bets = m.bets.map((b) => `<span>🎯 <b>${esc(short(b.item))}</b>: ${cardWho(b.by, 'Sen')} ${b.side === 'ust' ? `${b.line}+` : `${b.line} altı`}, ${cardWho(b.to, 'sen')} ${b.side === 'ust' ? `${b.line} altı` : `${b.line}+`}</span>`);
    return `<div class="usedcards masa">${open.join('')}${bets.join('')}${m.known.map((k) => `<span>📸 ${k.pid === S.me ? '<b>Senin</b> kartların açıldı' : `<b>${esc(pl(k.pid)?.name)}</b> elinde`}: ${k.keys.map((x) => `${S.cardInfo[x].icon} ${esc(S.cardInfo[x].name)}`).join(', ')}</span>`).join('')}</div>`;
  }
  // Mevki sonunda ödenen iddialar.
  const betRows = () => (S.stage?.bets?.length ? `<div class="panel betbox"><h3>🎯 İddialar</h3>${S.stage.bets.map((b) => `<p><b>${esc(b.item)}</b> ${b.rating} çıktı. ${dot(pl(b.win) || { color: '#888' })} <b>${cardWho(b.win, 'Sen')}</b> +$${b.n} <small>· ${cardWho(b.lose, 'Sen')} −$${b.n} (sınır ${b.line})</small></p>`).join('')}</div>` : '');
  // Köstebek'in öğrendikleri: sadece sahibinin telefonunda. Maç bitene kadar tek dokunuşla herkese açıklanabilir.
  function moleBox() {
    if (!S.masa?.moles.length || ['lobby', 'prep', 'final'].includes(S.phase)) return '';
    return `<div class="molebox">${S.masa.moles.map((m) => `<div><span>🐀 ${esc(m.text)}. Yapan: <b>${cardWho(m.by, 'sen')}</b><small>${m.told ? 'Herkes biliyor' : 'Sadece sen biliyorsun. Pazarlık et, istersen yalan söyle.'}</small></span>${m.told ? '' : `<button class="gold" data-expose="${m.id}">📢 Açıkla</button>`}</div>`).join('')}</div>`;
  }
  // Duyurular sırayla çıkar. Ortaklık ve Truva atı sonucu gösterili, kalanı bant. Hiçbiri dokunuşu kesmez.
  const masaBox = document.createElement('div');
  masaBox.id = 'masa';
  masaBox.hidden = true;
  document.body.append(masaBox);
  let newsSeen = null; // { code, id }
  let newsQ = [];
  let newsT = null;
  let masaMine = null; // karışan ya da yeni gelen kartım: o ihale boyunca elin üstünde yazar
  const kart = (k) => `${S.cardInfo[k].icon} <b>${esc(S.cardInfo[k].name)}</b>`;
  function syncMasa() {
    const news = S?.masa?.news || [];
    if (!S || ['lobby', 'prep', 'final'].includes(S.phase)) { newsQ = []; clearTimeout(newsT); newsT = null; masaBox.hidden = true; }
    const last = news.at(-1)?.id || 0;
    if (newsSeen?.code !== S.code || last < newsSeen.id) { newsSeen = { code: S.code, id: last }; return; }
    const fresh = news.filter((x) => x.id > newsSeen.id);
    newsSeen.id = last;
    for (const x of fresh) if (x.mine) masaMine = { n: S.auction?.n, html: x.mine.gave ? `🌪️ Eller karıştı. Giden: ${kart(x.mine.gave)}. Gelen: ${kart(x.mine.got)}` : `${S.cardClasses[S.cardInfo[x.mine.got].cls].icon} Yeni ${esc(S.cardClasses[S.cardInfo[x.mine.got].cls].name)} kartın: ${kart(x.mine.got)}` };
    if (!fresh.length || ['lobby', 'prep', 'final'].includes(S.phase)) return;
    if (fresh.some((x) => x.mine)) render();
    newsQ = [...newsQ, ...fresh].slice(-4);
    if (!newsT) nextNews();
  }
  function nextNews() {
    const x = newsQ.shift();
    newsT = null;
    if (!x || !S) { masaBox.hidden = true; return; }
    const big = !!SHOW[x.t];
    masaBox.hidden = !big;
    if (big) { noteBox.replaceChildren(); masaBox.className = `${x.t} ${[x.by, x.to].includes(S.me) ? 'me' : ''}`; masaBox.innerHTML = SHOW[x.t](x); newsSound(x); }
    else newsNote(x);
    newsT = setTimeout(nextNews, big ? (tv ? 5200 : 4200) : newsQ.length ? 2300 : 600);
  }
  const later = (ms, fn) => setTimeout(() => { if (!masaBox.hidden) fn(); }, calm.matches ? 0 : ms);
  function newsSound(x) {
    Sound.card();
    if (x.t === 'versus') {
      for (let i = 0; i < 14; i++) later(120 + i * 60 + i * i * 9, () => Sound.wheelTick());
      later(2700, () => { if (x.win === S.me) Sound.sold(true); else if ([x.by, x.to].includes(S.me)) Sound.poison(); else Sound.card(); });
      return;
    }
    later(1150, () => {
      const good = x.t === 'pact' ? x.a === 'bol' && x.b === 'bol' : x.gift && x.ok;
      if (good) Sound.sold(true); else if (x.t === 'trojan' && !x.ok) Sound.nope(); else Sound.poison();
    });
  }
  // Ortaklık: iki kapalı kart aynı anda döner.
  const pactShow = (x) => {
    const side = (id, v) => { const p = pl(id); return `<div class="mpc ${v}"><div class="pflip"><span class="pback">🤫</span><span class="pfront">${v === 'bol' ? '🤝<b>BÖL</b>' : '🔪<b>ÇAL</b>'}</span></div><em>${p ? dot(p) : ''}${cardWho(id, 'Sen')}</em></div>`; };
    return `<div class="mbox"><div class="mrow">${side(x.by, x.a)}${side(x.to, x.b)}</div><p>${esc(x.text)}</p></div>`;
  };
  // Truva atı: kutu sallanır, kapağı açılır, içindeki çıkar. Reddedilen kutu da herkesin önünde açılır.
  const trojanShow = (x) => `<div class="mbox"><div class="mrow"><em>${pl(x.by) ? dot(pl(x.by)) : ''}${cardWho(x.by, 'Sen')}</em><div class="crate"><span class="inside">${x.gift ? '💵' : '🪤'}</span><span class="lid"></span><span class="body">🐴</span></div><em>${pl(x.to) ? dot(pl(x.to)) : ''}${cardWho(x.to, 'Sen')}</em></div>
      <div class="mstamp ${x.gift ? 'good' : 'bad'}">${x.gift ? 'HEDİYE' : 'TUZAK'}${x.ok ? '' : '<small>açılmadı</small>'}</div><p>${esc(x.text)}</p></div>`;
  // Ya sen ya ben: iki renkli küçük çark. Sonuç sunucudan gelir, çark sadece gösterir.
  const versusShow = (x) => {
    const [p, q] = [pl(x.by), pl(x.to)];
    if (!p || !q) return `<div class="mbox"><p>${esc(x.text)}</p></div>`;
    const turn = 360 * 5 + (x.win === x.by ? 270 : 90) + ((x.id * 37) % 90) - 45; // ibre tepede: by'nin yarısı sağda
    const side = (y, id) => `<em class="${x.win === id ? 'won' : 'lost'}">${dot(y)}${cardWho(id, 'Sen')}</em>`;
    return `<div class="mbox"><div class="mrow">${side(q, x.to)}<div class="mwheel"><span class="mptr"></span><div class="mdisk" style="--turn:${turn}deg;background:conic-gradient(${p.color} 0 180deg, ${q.color} 180deg 360deg)"></div></div>${side(p, x.by)}</div><p>${esc(x.text)}</p></div>`;
  };
  const SHOW = { pact: pactShow, trojan: trojanShow, versus: versusShow };
  const NEWS_ICON = { bribe: '💼', hitman: '🥷', blackmail: '📸', olay: '🎲', iptal: '↩️', red: '🙅', ortak: '🤝', tribute: '🦹', iddia: '🎯', bet: '🎯', revenge: '⚔️', ifsa: '📢', mix: '🌪️', bonus: '🍻' };
  function newsNote(x) {
    const me0 = S.me && x.to === S.me;
    const own = x.mine ? (x.mine.gave ? `Giden: ${kart(x.mine.gave)} · Gelen: ${kart(x.mine.got)}` : `Senin: ${kart(x.mine.got)}`) : '';
    cardNote(`<i>${x.icon || (x.t === 'bonus' && x.cls ? S.cardClasses[x.cls].icon : NEWS_ICON[x.t])}</i><span><b class="ntext">${esc(x.text).replace(/ -(?=\d)/g, ' −')}</b>${own ? `<small>${own}</small>` : ''}</span>`, `masa ${(me0 && ['ifsa', 'revenge', 'blackmail'].includes(x.t)) ? 'me' : ''}`);
    if (['revenge', 'ifsa', 'blackmail'].includes(x.t)) Sound.poison(); else if (x.t !== 'iptal') Sound.card();
  }
  // Bu ihalede açıktan kullanılan jokerler: kartın altında durur.
  // Cevabı bekleyen Masa kartı burada değil, masaLine'da yazar.
  const usedCards = (a) => openCards(a).filter((c) => !S.masa.open.some((r) => r.key === c.key && r.by === c.pid));
  const lotTag = (a) => `<span class="pos lottag">${a.lot.bluff ? '🎭 BLÖF' : '🎴 JOKER'} İHALESİ</span>`;
  const cardLine = (a) => (usedCards(a).length || a.touches ? `<div class="usedcards">${a.touches ? `<span class="touch">🧪 Biri bu karta dokundu${a.touches > 1 ? ` ×${a.touches}` : ''}</span>` : ''}${usedCards(a).map((c) => `<span class="${c.pid && !c.end ? '' : 'anon'}">${c.end && c.key !== 'bomb' ? endText(c) : S.cardInfo[c.key].icon} ${c.end && c.key !== 'bomb' ? '' : c.pid ? `${cardWho(c.pid, 'Sen')}${cardTo(c)}${c.end ? ' 🛡️' : ''}` : anonText(c)}${S.cardInfo[c.key].anon ? printTag(c.print) : ''}</span>`).join('')}</div>` : '');
  const VEIL = {
    disguise: (v) => `<b>${esc(v.as.name)}</b> görüyor`,
  };
  const veilNote = (v, when) => `${S.cardInfo[v.key].icon} ${when}: <b>${esc(v.item.name)}</b>. Rakipler ${VEIL[v.key](v)}.`;
  const MYBLUFF = {
    fspy: '🕵️ Sahte casus işte. Rakipler gerçek sanıyor.',
    fneedle: '🪡 İğnen sahte. Rakipler karta bir şey yapıldığını sanıyor.', fhalf: '🏷️ Rakipler İndirim kullandığını sanıyor. Kazanırsan tam fiyat ödersin.', fpass: '😴 Rakipler ihalede olmadığını sanıyor. Teklif verirsen anlarlar. Başka rakip kalmazsa ihale biter.',
    fbid: '💰 Teklifin sahte. Kimse geçmezse kart önceki teklif verene kalır.', escape: '🏃 Kaçtın. Kimse geçmezse kart önceki teklif verene kalır.',
  };
  const clsTag = (J) => `<span class="ktag k-${J.cls}">${S.cardClasses[J.cls].icon} ${esc(S.cardClasses[J.cls].name)}</span>`;

  // Kart hazırlığı: 15 saniye. Karta dokununca açıklaması ve "Değiştir" açılır; hazır olunca beklenir.
  function renderPrep() {
    const P = S.prep;
    const on = me().ready;
    const sw = P.swapped;
    const J = (k) => S.cardInfo[k];
    const sel = S.myCards.find((c) => c.key === prepSel);
    const tile = (c) => `<button class="pcard k-${J(c.key).cls} ${J(c.key).bluff ? 'bluff' : ''} ${sel === c ? 'sel' : ''} ${sw?.to === c.key ? 'fresh' : ''}" data-prep="${c.key}" aria-pressed="${sel === c}"><em>${esc(S.cardClasses[J(c.key).cls].name)}</em><i>${J(c.key).icon}</i><b>${esc(J(c.key).name)}</b><small>${esc(J(c.key).short)}</small></button>`;
    const row = (bluff) => `<div class="prow2">${S.myCards.filter((c) => c.bluff === bluff).map(tile).join('')}</div>`;
    const why = on ? '' : sw ? 'Değiştirme hakkını kullandın.' : 'Yerine gelecek kart yok, hakkın duruyor.';
    const info = sel
      ? `<div class="cpanel k-${J(sel.key).cls}"><b>${J(sel.key).icon} ${esc(J(sel.key).name)} ${clsTag(J(sel.key))}</b><small>${esc(J(sel.key).desc)}</small><small>⏳ ${esc(J(sel.key).when)} kullanılır.</small>${sel.swap ? `<button class="gold wide" data-swapcard="${sel.key}">🔄 Değiştir (ücretsiz, 1 kez)</button>` : why ? `<p class="why">${why}</p>` : ''}</div>`
      : `<p class="muted ptip">${sw ? `🔄 ${esc(J(sw.from).name)} gitti, <b>${esc(J(sw.to).name)}</b> geldi.` : 'Karta dokun, ne yaptığını gör. Bir kartını aynı sınıftan başka biriyle değiştirebilirsin.'}</p>`;
    return `${header('Kart hazırlığı')}
      ${P.past ? `<p class="past">🗂️ ${esc(P.past)}</p>` : ''}
      <div class="prepbar"><b>İlk ihaleye <span id="psec">${Math.max(0, Math.ceil((P.deadline - Date.now() - offset) / 1000))}</span> sn</b><small>Kartlarını sadece sen görürsün</small><div class="timer"><i id="tbar"></i></div></div>
      <h3 class="ph">🎴 Jokerlerin</h3>${row(false)}
      <h3 class="ph">🎭 Blöflerin</h3>${row(true)}
      ${info}
      ${S.myFrame ? '<p class="muted ptip">🗣️ Ayrıca 1 ücretsiz <b>İftira</b> hakkın var: Sustur gibi imzasız bir kart atarken suçu arkadaşına yıkabilirsin.</p>' : ''}
      <div class="prepgo"><div class="rdots">${S.players.filter((p) => !p.left).map((p) => `<span class="${p.ready ? 'rdy' : ''}" aria-label="${esc(p.name)} ${p.ready ? 'hazır' : 'bekleniyor'}">${dot(p)}${p.ready ? '✓' : '…'}</span>`).join('')}</div><button class="primary wide bigbtn" data-act="ready" ${on ? 'disabled' : ''}>${on ? 'Diğerleri bekleniyor…' : 'Hazırım'}</button></div>`;
  }

  // YALAN düğmesi: "Çekil"in yanında, başparmağın altında durur (çekilenlerde tek başına). Her teklifte aynı görünür;
  // teklifin blöf olup olmadığı telefona gelmez. İlk dokunuş sorar, ikincisi suçlar.
  const lieBox = document.createElement('div');
  lieBox.id = 'liebox';
  lieBox.hidden = true;
  let lieHtml = '';
  function syncLie() {
    const a = !tv && S?.phase === 'auction' && S.auction;
    const done = a && a.mine?.accused;
    const show = a && S.myLies != null && a.state === 'bidding' && !a.lot && (done || (['open', 'mystery'].includes(a.mode) && a.bidder && a.bidder !== S.me && a.bidId != null));
    if (!show || lieArm?.bid !== a.bidId) lieArm = null;
    lieBox.hidden = !show;
    const slot = show && $('#lieslot');
    if (!slot) return;
    slot.append(lieBox);
    slot.parentElement.classList.toggle('armed', !!lieArm); // onay açıkken yanındaki "Çekil" gizlenir, yanlış basılmaz
    const who = pl(done ? done.of : a.bidder);
    const html = done ? `<p>🤫 ${esc(who?.name)} için YALAN dedin. Sonuç ihale bitince.</p>`
      : lieArm ? `<button class="liebtn arm" data-lie="${a.bidId}"><b>Emin misin? Tekrar dokun</b><small>${esc(who?.name)} · $${a.high} blöf mü? Haklıysan +$${S.rules.lie.win}, yanılırsan −$${S.rules.lie.lose}</small></button>`
        : `<button class="liebtn" data-lie="${a.bidId}" ${S.myLies < 1 ? 'disabled' : ''} aria-label="${esc(who?.name)} blöf yapıyor de, ${S.myLies} hakkın var"><b>🫵 YALAN!</b><small>${S.myLies} hak</small></button>`;
    if (html !== lieHtml) { lieHtml = html; lieBox.innerHTML = html; }
  }
  lieBox.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || b.disabled || !S?.auction) return;
    const bid = Number(b.dataset.lie);
    if (lieArm?.bid === bid) {
      if (Date.now() - lieArm.t < 350) return; // hızlı çift dokunuş onay sayılmaz
      lieArm = null;
      send('accuse', { bid }).then((ok) => { if (ok) Sound.card(); });
      syncLie();
      return;
    }
    const arm = (lieArm = { bid, t: Date.now() });
    syncLie();
    setTimeout(() => { if (lieArm === arm) { lieArm = null; syncLie(); } }, 3500);
  });

  // Bu ihalede teklif edebileceği en yüksek tutar (Yazı turada paranın yarısı).
  const purse = () => S.auction?.mine?.cap ?? me().budget;

  // Hızlı karar şeridi: ekranın en üstünde tek satır, teklif düğmelerini ne örter ne kaydırır. Aynı anda tek şerit olur;
  // sıra: Kart çal seçimi, casus yüzü, masa isteği, eldeki bomba. İlk üçü kaçırılırsa sunucu karar verir.
  // İstek beklerken elde bomba da varsa köşedeki düğme ikisi arasında geçirir.
  const stripBox = document.createElement('div');
  stripBox.id = 'strip';
  stripBox.hidden = true;
  document.body.append(stripBox);
  let stripHtml = '';
  let stripAt = 0;
  let stripFlip = null; // bombaya bakmak için kenara alınan istek
  const askTitle = (q) => {
    const from = esc(pl(q.from)?.name || '?');
    if (q.key === 'pact') return q.step === 'sec' ? `🤫 Gizli seç<small>ortağın ${from}, sonra açılır</small>` : `🤝 Ortak mı?<small>${from} soruyor</small>`;
    if (q.key === 'bribe') return `💼 Rüşvet<small>${from} çekilmeni istiyor</small>`;
    if (q.key === 'hitman') return `🥷 ${esc(pl(q.victim)?.name || '?')} sussun<small>${from} istiyor, gizli</small>`;
    if (q.key === 'blackmail') return `📸 Şantaj!<small>${from} kartlarını açacak</small>`;
    if (q.key === 'versus') return `🌀 Çark?<small>${from} meydan okuyor</small>`;
    if (q.key === 'trojan') return `🎁 Paket var<small>${from} hediye yolladı</small>`;
    if (q.key === 'tribute') return `🦹 Haraç!<small>${from} istiyor</small>`;
    return `🎯 ${from}<small>${esc(q.text)}</small>`;
  };
  function syncStrip() {
    const a = !tv && S?.phase === 'auction' && S.auction;
    const my = a && a.state === 'bidding' && a.mine;
    const b = my && S.bomb?.mine;
    const q = !tv && S?.masa?.ask;
    const both = q && b && !b.block;
    if (stripFlip !== q?.id) stripFlip = null;
    let html = '';
    let until = 0;
    if (my?.steal) {
      until = my.steal.until;
      html = `<b>🃏 Hangisini çal?</b><div>${my.steal.options.map((k) => `<button data-steal="${k}">${S.cardInfo[k].icon} ${esc(S.cardInfo[k].name)}</button>`).join('')}</div>`;
    } else if (my?.ask) {
      until = my.ask.until;
      html = '<b>🕵️ Yüzün?<small>istediğini seç</small></b><div><button data-mood="iyi">🤩 Çok iyi</button><button data-mood="kotu">😬 Kötü</button></div>';
    } else if (q && !stripFlip) {
      until = q.until;
      html = `<b>${askTitle(q)}</b><div>${q.options.map((o) => `<button data-ans="${o.v}" data-q="${q.id}" ${o.block ? 'disabled' : ''}><span>${esc(o.label).replace(' -', ' −')}${o.block ? `<small>${esc(['bribe', 'hitman', 'versus'].includes(q.key) ? o.block : 'paran teklifte')}</small>` : o.v === 'posta' ? `<small>${esc(short(q.last))}</small>` : ''}</span></button>`).join('')}</div>${both ? `<button class="sflip" data-flip="${q.id}" aria-label="Bombaya geç">💣</button>` : ''}`;
    } else if (b && !b.block) {
      const who = [...b.targets.map((id) => ({ id })), ...b.barred];
      html = `<b>💣 Kime?<small class="brisk" data-react="${b.react}">bütçen $${me().budget}</small></b><div class="${who.length > 2 ? 'many' : ''}">${who.map((x) => `<button data-toss="${esc(x.id)}" ${x.why ? 'disabled' : ''}>${dot(pl(x.id))}<span>${esc(pl(x.id).name)}${x.why ? `<small>${x.why === 'Bağlantısı yok' ? 'bağlı değil' : 'o attı'}</small>` : ''}</span></button>`).join('')}</div>${both ? `<button class="sflip" data-flip="0" aria-label="İsteğe dön">${S.cardInfo[q.key].icon}</button>` : ''}`;
    }
    stripBox.hidden = !html;
    document.body.classList.toggle('hasstrip', !!html);
    if (html === stripHtml) return;
    const fresh = !both || !stripHtml.includes('sflip');
    stripHtml = html;
    stripAt = Date.now();
    stripBox.className = b && !until ? 'bomb' : q && until === q.until ? `masa m-${q.key}` : '';
    stripBox.innerHTML = html + (until ? `<i style="animation-duration:${Math.max(300, until - Date.now() - offset)}ms"></i>` : '');
    if (html && fresh && navigator.vibrate) navigator.vibrate(40);
  }
  stripBox.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || b.disabled || Date.now() - stripAt < 350) return; // şerit tam o anda değiştiyse basış öncekine aittir
    const d = b.dataset;
    if (d.flip) { stripFlip = Number(d.flip) || null; syncStrip(); return; }
    b.disabled = true;
    send(...(d.ans ? ['reply', { id: Number(d.q), v: d.ans }] : d.steal ? ['steal', { key: d.steal }] : d.mood ? ['mood', { mood: d.mood }] : ['passBomb', { to: d.toss }])).then((ok) => { if (!ok) b.disabled = false; });
  });

  // Eldeki kartlar: üst sıra jokerler, alt sıra blöfler. Dokununca açıklaması ve kullanma düğmesi açılır.
  function handBox(a) {
    if (a.state !== 'bidding') return '';
    const hand = S.myCards || [];
    const my = a.mine || {};
    const hit = (k) => openCards(a).find((c) => c.key === k && c.target === S.me);
    const secret = (k) => (a.cards || []).find((c) => c.key === k && c.pid === S.me);
    const toll = a.raise.filter((x) => x.of === S.me && a.bidder === S.me);
    const notes = [
      S.myGuard && `${S.cardInfo[S.myGuard].icon} ${esc(S.cardInfo[S.myGuard].name)} kurulu: sana gelen ilk saldırıyı bekliyor.`,
      a.breath.includes(S.me) && '😮‍💨 Nefes hakkın var: bu ihalede Sustur, Körebe ve Kırmızı kart sana atılamaz.',
      S.bomb?.holder === S.me && S.bomb.mine?.block && a.state === 'bidding' && `💣 Bomba sende. ${esc(S.bomb.mine.block)}`,
      my.spyAs && '🕵️ Biri senin adına casus yolladı. Rakipler puana baktığını sanıyor.',
      my.range && `🔭 Dürbünle görmüştün: puanı <b>${my.range[0]}–${my.range[1]}</b> arası.`,
      hit('mute') && !hit('mute').end && '🤐 Susturuldun, bu ihalede teklif veremezsin. Kim yaptı?',
      hit('force') && `🫵 Teklifi sen vermedin, biri üstüne attı. Diğerleri bunu bilmiyor. ${printTag(hit('force').print)}`,
      secret('force')?.dud && '🫵 Sen al tutmadı: parası yetmiyormuş. Bunu sadece sen anladın.',
      my.lost && `🃏 Çalınan kartın: ${S.cardInfo[my.lost].icon} <b>${esc(S.cardInfo[my.lost].name)}</b>`,
      my.frame && `🗣️ İftira hazır: sıradaki imzasız işin <b>${esc(pl(my.frame)?.name)}</b> adına iz bırakacak.`,
      my.puffArm && `🎈 Şişirme hazır: sıradaki teklifin <b>+$${my.puffArm}</b> görünecek.`,
      a.half?.includes(S.me) && `✂️ Kazanırsan yarısını ödersin${a.bidder === S.me && a.high ? `: $${a.high} yerine <b>$${Math.ceil(a.high / 2)}</b>` : ''}.`,
      a.coin?.includes(S.me) && `🎰 Kazanırsan para atılır: ya bedava ya iki katı. En fazla <b>$${purse()}</b> verebilirsin.`,
      toll.length && `💸 Kabart: bu kartı alırsan fiyatın %20’si ${toll.map((x) => esc(pl(x.by)?.name || '?')).join(' ve ')} için senden çıkar ($3-8).`,
      a.scoped && `🔭 Sırada: <b>${esc(a.scoped.name)}</b> · puanı <b>${a.scoped.lo}–${a.scoped.hi}</b> <small>${infoLine(a.scoped)}</small>`,
      my.stole && `🃏 Çaldığın kart: ${S.cardInfo[my.stole].icon} <b>${esc(S.cardInfo[my.stole].name)}</b>`,
      secret('poison') && '☠️ Zehirledin. Rakipler sadece birinin dokunduğunu görüyor.',
      secret('doping') && '💉 Doping yaptın: +5. Rakipler sadece birinin dokunduğunu görüyor.',
      MYBLUFF[my.bluff],
      my.cash && `💵 ${my.cash.on ? `Rakipler paranı <b>$${my.cash.as}</b> görüyor` : `Sıradaki ihaleden başlayarak rakipler paranı <b>$${my.cash.as}</b> görecek`} (${my.cash.left} ihale).`,
      my.puffed && a.bidder === S.me && `🎈 Rakipler teklifini <b>$${my.puffed}</b> görüyor, sen $${a.high} ödersin.`,
      my.veil && veilNote(my.veil, 'Gerçekte'),
      my.nextVeil && veilNote(my.nextVeil, 'Sıradaki'),
      masaMine?.n === a.n && masaMine.html,
    ].filter(Boolean).map((t) => `<p>${t}</p>`).join('');
    const barredRows = (c) => (c.barred?.length ? `<ul class="barred">${c.barred.map((x) => `<li>${dot(pl(x.id))} ${esc(pl(x.id).name)}: ${esc(x.why)}</li>`).join('')}</ul>` : '');
    const armed = cardArm?.n === a.n && hand.find((c) => c.key === cardArm.key);
    const opt = armed && armed.options?.some((o) => o.id === cardArm.opt) ? cardArm.opt : null;
    // Kaos: maç başına bir ücretsiz İftira, imzasız kartın panelinde. Seçilen kişi hedef olamaz.
    const F = S.myFrame;
    const frameOf = (c) => (F && !F.block && S.cardInfo[c.key].anon && !c.block && pl(cardArm.frame) ? cardArm.frame : null);
    const frameRow = (c) => (!F?.left || !S.cardInfo[c.key].anon || c.block ? '' : F.block ? `<p class="why">🗣️ ${esc(F.block)}</p>`
      : `<div class="framer ${frameOf(c) ? 'on' : ''}"><span>🗣️ <b>İftira</b> <small>${frameOf(c) ? `iz ${esc(pl(frameOf(c)).name)} adına kalacak` : 'ücretsiz, maçta 1 kez: suçu birine yık'}</small></span><div>${S.players.filter((x) => !x.left && x.id !== S.me).map((x) => `<button class="ghost ${frameOf(c) === x.id ? 'on' : ''}" data-frame="${esc(x.id)}" aria-pressed="${frameOf(c) === x.id}">${dot(x)} ${esc(x.name)}</button>`).join('')}</div></div>`);
    const panelOf = (c) => {
      const J = S.cardInfo[c.key];
      const use = `data-usecard="${c.key}"`;
      const framed = frameOf(c);
      if (framed && c.targets) c = { ...c, targets: c.targets.filter((id) => id !== framed), barred: [...(c.barred || []), ...(c.targets.includes(framed) ? [{ id: framed, why: 'Suç ona kalacak' }] : [])] };
      const go = c.block ? `<p class="why">${esc(c.block)}</p>${barredRows(c)}`
        : J.step && c.targets ? `<p class="pstep">1. ${esc(J.step)}</p><div class="ctargets ${c.key === 'revenge' ? 'one' : 'two'}">${c.options.map((o) => `<button class="ghost ${o.id === opt ? 'on' : ''}" data-opt="${esc(o.id)}" aria-pressed="${o.id === opt}">${esc(o.label)}</button>`).join('')}</div>${opt ? `<p class="pstep">2. ${c.key === 'revenge' ? 'Suçlu kim?' : J.ask || 'Kime?'}</p><div class="ctargets">${c.targets.filter((id) => id !== opt).map((id) => `<button class="ghost" ${use} data-ct="${esc(`${opt}:${id}`)}">${dot(pl(id))} ${esc(pl(id).name)}</button>`).join('')}</div>${barredRows(c)}` : ''}`
        : c.targets ? `<div class="ctargets">${c.targets.map((id) => `<button class="ghost" ${use} data-ct="${esc(id)}">${dot(pl(id))} ${esc(pl(id).name)}</button>`).join('')}</div>${barredRows(c)}`
          : c.options ? `<div class="ctargets ${c.key === 'fspy' ? 'two' : c.key === 'mole' ? 'one' : ''}">${c.options.map((o) => `<button class="ghost" ${use} data-ct="${esc(o.id)}">${c.key === 'mole' ? '🔎 ' : ''}${esc(o.label)}${c.key === 'mole' ? '. Kim yaptı?' : ''}</button>`).join('')}</div>`
            : `<button class="gold wide" ${use}>${c.key === 'raise' && !a.blind ? `Kullan → ${esc(pl(a.bidder)?.name || '')}` : c.bluff ? 'Blöf yap' : 'Kullan'}</button>`;
      return `<div class="cpanel k-${J.cls}"><b>${J.icon} ${esc(J.name)} ${clsTag(J)}</b><small>${esc(J.desc)}</small>${frameRow(c)}${go}</div>`;
    };
    const row = (bluff) => {
      const list = hand.filter((c) => c.bluff === bluff);
      if (!list.length) return '';
      return `<div class="chand ${bluff ? 'bluff' : ''}"><em>${bluff ? '🎭 Blöflerin' : '🎴 Jokerlerin'}</em>${list.map((c) => `<button class="k-${S.cardInfo[c.key].cls} ${c.block ? 'off' : ''} ${armed === c ? 'arm' : ''}" data-card="${c.key}" aria-disabled="${!!c.block}"><i>${S.cardInfo[c.key].icon}</i><span>${esc(S.cardInfo[c.key].name)}</span></button>`).join('')}</div>${armed && armed.bluff === bluff ? panelOf(armed) : ''}`;
    };
    if (a.lot || (!hand.length && !notes && !moleBox())) return ''; // kart ihalesinde kart kullanılmaz
    return `<div class="cardbox">${notes}${moleBox()}${row(false)}${row(true)}</div>`;
  }

  function send(type, payload = {}) {
    return new Promise((res) => {
      socket.emit('act', { type, ...payload }, (r) => {
        if (r && !r.ok) toast(r.error);
        res(r && r.ok);
      });
    });
  }

  let toastT;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastT);
    toastT = setTimeout(() => (t.hidden = true), Math.max(2600, String(msg).length * 70));
  }

  // ---------- yardımcılar ----------
  const me = () => S.players.find((p) => p.id === S.me);
  const pl = (id) => S.players.find((p) => p.id === id);
  const slotOf = (key) => S.category.slots.find((s) => s.key === key);
  const curSlot = () => S.category.slots[S.stageIndex];
  // Oyuncu rozeti: rengi üstünde profil emojisi.
  const dot = (p) => `<span class="dot${p.emoji ? ' em' : ''}" style="background:${esc(p.color)}">${p.emoji ? esc(p.emoji) : ''}</span>`;
  // Başlık + tek satır açıklama; ayrıntı "?" düğmesiyle açılır (yeniden çizimde açık kalsın diye aşama tutulur).
  let helpFor = null;
  const intro = (title, short, long) => `<div class="intro"><h2>${title}</h2><button class="help ${helpFor === S.phase ? 'on' : ''}" data-help="1" aria-label="Açıklama">?</button></div>
      <p class="muted">${short}</p>${helpFor === S.phase ? `<div class="helptxt">${long}</div>` : ''}`;
  const pname = (id) => { const p = pl(id); return p ? `${dot(p)} ${esc(p.name)}` : '?'; };
  const rt = (it, boost = 0) => (it.rating == null ? '?' : it.rating + (boost || 0));
  const infoLine = (it) => it.info.map(esc).join(' · ');
  // Uzun adlarda ilk kelime atılır (soyadı/model kalır); yaşam tarzı kalemlerinde anlam bozulacağı için atılmaz.
  const short = (n) => { if (S.category.unit === 'kalem') return n; const parts = n.split(' '); return parts.length > 1 && n.length > 12 ? parts.slice(1).join(' ') : n; };
  const isHost = () => S.hostId === S.me;
  // Kategoriye göre kelimeler: futbolda oyuncu/mevki, garajda araba/sınıf, yaşam tarzında kalem/kategori.
  const UNITS = {
    oyuncu: { x: 'oyuncu', u: 'oyuncuyu', a: 'oyuncuya', dan: 'oyuncudan', nu: 'oyuncunu', su: 'oyuncusu', sunu: 'oyuncusunu' },
    araba: { x: 'araba', u: 'arabayı', a: 'arabaya', dan: 'arabadan', nu: 'arabanı', su: 'arabası', sunu: 'arabasını' },
    kalem: { x: 'kalem', u: 'kalemi', a: 'kaleme', dan: 'kalemden', nu: 'kalemini', su: 'kalemi', sunu: 'kalemini' },
    'rapçi': { x: 'rapçi', u: 'rapçiyi', a: 'rapçiye', dan: 'rapçiden', nu: 'rapçini', su: 'rapçisi', sunu: 'rapçisini' },
  };
  const SLOTW = {
    mevki: { x: 'mevki', de: 'mevkide', yi: 'mevkiyi', nin: 'mevkinin' },
    'sınıf': { x: 'sınıf', de: 'sınıfta', yi: 'sınıfı', nin: 'sınıfın' },
    kategori: { x: 'kategori', de: 'kategoride', yi: 'kategoriyi', nin: 'kategorinin' },
  };
  const U = () => UNITS[S.category.unit] || UNITS.oyuncu;
  const SW = () => SLOTW[S.category.slotWord] || SLOTW.mevki;
  const RL = () => (S.category.ratingLabel || 'Reyting').toLocaleLowerCase('tr');
  const plural = (w) => w + (/[aıou][^aeıioöuü]*$/.test(w) ? 'lar' : 'ler');
  const rosterSize = () => S.category.slots.reduce((s, x) => s + x.count, 0);
  const isDraft = () => S.settings.mode === 'draft';
  const isReverse = () => S.settings.mode === 'reverse';
  // Kelepir / fiyasko damgası (sunucudaki ödül kuralıyla aynı).
  function stampOf(rating, price, type) {
    const B = S.settings.budget;
    if (rating == null) return null;
    if (type === 'sold' && ((price >= Math.max(8, B * 0.12) && rating < 80) || (price >= B * 0.25 && rating < 85))) return 'fiasco';
    if (rating >= 86 && (type === 'wheel' || price <= Math.max(2, B * 0.04))) return 'bargain';
    return null;
  }
  const STAMP = { fiasco: 'FİYASKO', bargain: 'KELEPİR' };
  // Teklif tutarını ayarlama: üst sıra düşürür, alt sıra artırır (yanlışlıkla +25'e basan tek tek inmek zorunda kalmaz).
  const amountPad = () => `<div class="pad"><button class="ghost dn" data-draft="-1">−1</button><button class="ghost dn" data-draft="-5">−5</button><button class="ghost dn" data-draft="-10">−10</button><button class="ghost dn" data-draft="-25">−25</button><button class="ghost dn" data-draft="min">En az</button>
          <button class="ghost up" data-draft="1">+1</button><button class="ghost up" data-draft="5">+5</button><button class="ghost up" data-draft="10">+10</button><button class="ghost up" data-draft="25">+25</button><button class="ghost up" data-draft="max">Hepsi</button></div>`;
  // Reyting kademesi: 90+ altın, 85-89 gümüş, 80-84 bronz.
  const tier = (it, boost = 0) => { if (it.rating == null) return ''; const v = it.rating + (boost || 0); return v >= 90 ? 't-gold' : v >= 85 ? 't-silver' : v >= 80 ? 't-bronze' : 't-low'; };
  // Efsaneler özel çerçeve alır (zaten adının altında "Efsane" yazdığı için puanı ele vermez).
  const legend = (it) => (it.info?.includes('Efsane') || it.slot === 'EFSANE' ? 'leg' : '');
  const isStar = (r) => S.settings.extras.stars && r.rating != null && r.rating + (r.boost || 0) >= S.rules.star.min;
  const initials = (n) => n.split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  // Fotoğraf yoksa ya da yüklenemezse baş harfler gösterilir.
  // Fotoğrafı olmayan kategorilerde (yaşam tarzı gibi) slotun simgesi gösterilir.
  const face = (it, cls = 'face') => {
    const icon = it.icon || (it.mystery ? '🎁' : slotOf(it.slot)?.icon);
    const ini = icon || initials(it.name);
    return `<span class="${cls}${icon && !it.image ? ' icon' : ''}${S.category.layout ? '' : ' obj'}" data-ini="${esc(ini)}">${it.image ? `<img src="${esc(it.image)}" alt="" loading="lazy" referrerpolicy="no-referrer" decoding="async">` : esc(ini)}</span>`;
  };
  const ready = () => S.players.filter((p) => !p.left).map((p) => `<span class="chip ${p.ready ? 'rdy' : 'wait'}">${dot(p)}${esc(p.name)} ${p.ready ? '✓' : '…'}</span>`).join('');

  // Kaptan bandı: kayıt hâlâ sahibindeyse gösterilir.
  const isCap = (id) => (S.phase === 'protect' ? id === capSel : false) || S.players.some((p) => p.captain === id && p.roster.some((r) => r.id === id));
  const CAP = '<span class="cap" title="kaptan">C</span>';

  function itemRow(it, { sel, dis, extra = '', boost = it.poison || 0, attr = '', compact = false, below = '', stamp = '', form = false } = {}) {
    const fm = form && it.form ? `<span class="fm ${it.form > 0 ? 'up' : 'dn'}">${it.form > 0 ? '📈 +' : '📉 −'}${Math.abs(it.form)}</span>` : '';
    return `<button class="li ${tier(it, boost)} ${legend(it)} ${sel ? 'sel' : ''} ${dis ? 'dis' : ''}" ${attr} ${dis ? 'disabled' : ''}>
      ${face(it)}
      <span class="nm">${esc(it.name)}${it.poison < 0 ? ' ☠️' : it.poison > 0 ? ' 💉' : ''}${isCap(it.id) ? ` ${CAP}` : ''}<small><span class="pos sm">${esc(S.category.layout ? it.slot : slotOf(it.slot)?.label || it.slot)}</span> ${infoLine(it)}${extra}</small>${it.career && !compact ? `<small class="car">${esc(it.career)}</small>` : ''}${below ? `<small class="opp">${below}</small>` : ''}</span>
      ${stamp || fm ? '<span class="rcol">' : ''}<span class="rt ${boost < 0 ? 'neg' : boost > 0 ? 'pos' : ''}">${rt(it, boost)}</span>${fm}${stamp ? `<span class="stamp ${stamp}">${STAMP[stamp]}</span>` : ''}${stamp || fm ? '</span>' : ''}</button>`;
  }

  const seenIn = new Set(); // sahaya yeni giren kart bir kez canlansın
  function pitch(p) {
    const lay = S.category.layout;
    const used = {};
    const prot = new Set(p.protected || []);
    const cell = (key) => {
      const i = (used[key] = (used[key] || 0) + 1) - 1;
      const r = p.roster.filter((x) => x.slot === key)[i];
      const now = ['auction', 'draft'].includes(S.phase) && curSlot()?.key === key;
      if (!r) return `<div class="pc empty ${now ? 'now' : ''}"><span class="face sm">+</span><b>${esc(slotOf(key)?.label || key)}</b></div>`;
      const fresh = !seenIn.has(p.id + r.id);
      seenIn.add(p.id + r.id);
      return `<div class="pc ${tier(r, r.boost)} ${legend(r)} ${fresh ? 'fresh' : ''} ${prot.has(r.id) ? 'prot' : ''}">${isCap(r.id) ? CAP : ''}${face(r, 'face sm')}<b>${esc(r.name.length > 9 ? r.name.split(' ').slice(1).join(' ') || r.name : r.name)}</b>
        <div class="r">${rt(r, r.boost)}${r.boost > 0 ? '<span class="boost">↑</span>' : r.boost < 0 ? '<span class="boost neg">↓</span>' : ''}${r.chem ? `<span class="chem" title="takım uyumu">+${r.chem}</span>` : ''}</div>${r.poison ? '☠️ ' : ''}$${r.price}${r.via === 'wheel' ? ' · çark' : r.via === 'trade' ? ' · takas' : r.via === 'joker' ? ' · joker' : ''}</div>`;
    };
    if (!lay) return `<div class="list">${p.roster.map((r) => itemRow(r, { boost: r.boost, extra: r.chem ? ` · <span class="chemtxt">uyum +${r.chem}</span>` : '' })).join('')}</div>`;
    return `<div class="pitch field"><svg class="flines" viewBox="0 0 100 130" preserveAspectRatio="none" aria-hidden="true"><path d="M3 3h94v124H3zM3 65h94M25 3v17h50V3M25 127v-17h50v17M38 3v7h24V3M38 127v-7h24v7"/><ellipse cx="50" cy="65" rx="14" ry="11"/></svg>${lay.filter((row) => row.length).map((row) => `<div class="prow">${row.map(cell).join('')}</div>`).join('')}</div>`;
  }

  function rosters() {
    if (tv) return '';
    if (!rosterTab || !pl(rosterTab)) rosterTab = S.me;
    const p = pl(rosterTab);
    const avgKnown = p.roster.filter((r) => r.rating != null);
    return `<div class="panel"><h3>Kadrolar</h3>
      <div class="tabs">${S.players.map((x) => `<button data-tab="${esc(x.id)}" class="${x.id === rosterTab ? 'on' : ''}">${dot(x)} ${esc(x.name)}${x.left ? ' (ayrıldı)' : ''}</button>`).join('')}</div>
      <p class="muted" style="margin:8px 0 0">${esc(p.name)}: ${p.roster.length}/${rosterSize()} ${U().x}${isDraft() ? "" : ` · kalan $${p.budget}`}${avgKnown.length ? ` · açıklanan ort. ${(avgKnown.reduce((s, r) => s + r.rating + (r.boost || 0), 0) / avgKnown.length).toFixed(1)}` : ''}${chemSum(p) ? ` · <span class="chemtxt">uyum +${chemSum(p)}</span>` : ''}${p.roster.some(isStar) ? ` · <span class="startxt">⭐ ${p.roster.filter(isStar).length} yıldız</span>` : ''}</p>
      ${pitch(p)}</div>`;
  }

  const chemSum = (p) => p.roster.reduce((s, r) => s + (r.chem || 0), 0);
  // Açık artırmadaki kayıt kadrona ne kadar uyar: aynı kulüp/ülkeden (marka, tarz…) kaç tane var.
  function chemHint(it) {
    const m = me();
    const [club, nat] = it.info || [];
    const ch = S.category.chem || [];
    const sameClub = ch[0] && club && !['Efsane', 'Serbest'].includes(club) ? m.roster.filter((r) => r.info?.[0] === club).length : 0;
    const sameNat = ch[1] && nat ? m.roster.filter((r) => r.info?.[1] === nat).length : 0;
    const parts = [];
    if (sameClub) parts.push(`${sameClub} ${esc(club)}`);
    if (sameNat >= 2) parts.push(`${sameNat} ${esc(nat)}`);
    return parts.length ? `<div class="chemhint">🧪 Kadronda ${parts.join(', ')} ${U().su} var: uyum bonusu kazandırır</div>` : '';
  }

  function steps() {
    const total = S.category.slots.length;
    const after = !['prep', 'auction', 'draft', 'reveal', 'crisis'].includes(S.phase);
    return `<div class="steps">${S.category.slots.map((s, i) => `<i class="${after || i < S.stageIndex ? 'done' : i === S.stageIndex ? 'cur' : ''}" title="${esc(s.label)}"></i>`).join('')}<i class="${after ? 'cur' : ''}"></i></div>`;
  }

  // ---------- ekranlar ----------
  // Tema kategoriye göre değişir; renkler style.css'teki body[data-theme] bloklarında.
  const THEME_BAR = { stadyum: '#080f1c', neon: '#0c081a', muzayede: '#1c090d', garaj: '#121315' };
  function setTheme(t) {
    const theme = THEME_BAR[t] ? t : 'stadyum';
    if (document.body.dataset.theme === theme) return;
    document.body.dataset.theme = theme;
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', THEME_BAR[theme]);
  }
  // Giriş ekranı: seçili kategorinin temasını uygular ve örnek kartlarını kaydırır.
  function syncHome() {
    const c = categories.find((x) => x.id === homeCat);
    const top = c?.parent || homeCat; // alt kategori seçiliyse üstteki kart da yanar
    const kin = categories.filter((x) => x.id === top || x.parent === top);
    const sub = $('#subcats');
    if (sub) {
      sub.hidden = kin.length < 2;
      sub.innerHTML = kin.length < 2 ? '' : kin.map((x) => `<button data-sub="${esc(x.id)}" class="${x.id === homeCat ? 'on' : ''}">${esc(x.tab || x.name)}<small>${x.size} oyuncu</small></button>`).join('');
    }
    setTheme(c?.theme);
    for (const b of app.querySelectorAll('[data-home]')) b.classList.toggle('on', b.dataset.home === homeTab);
    for (const b of app.querySelectorAll('[data-pane]')) b.hidden = b.dataset.pane !== homeTab;
    for (const b of app.querySelectorAll('[data-cat]')) b.classList.toggle('on', b.dataset.cat === top);
    const cards = (c?.sample || []).map((it) => `<span class="rcd${it.image ? '' : ' icon'}" data-ini="${esc(it.icon || initials(it.name))}">${it.image ? `<img src="${esc(it.image)}" alt="" referrerpolicy="no-referrer" decoding="async">` : esc(it.icon || initials(it.name))}</span>`).join('');
    // İki kopya arka arkaya: yarısı kayınca başa sarar, ek yeri görünmez.
    $('#reel').innerHTML = cards ? `<div class="reelin">${cards}${cards}</div>` : '';
  }

  function render() {
    if (tv) return renderTv();
    if (!S) { syncReact(); syncLie(); return renderHome(); }
    setTheme(S.category.theme);
    const fn = { lobby: renderLobby, prep: renderPrep, crisis: renderCrisis, auction: renderAuction, draft: renderDraft, reveal: renderReveal, protect: renderProtect, trade: renderTrade, tradeResult: renderTradeResult, joker: renderJoker, jokerResult: renderJokerResult, final: renderFinal }[S.phase];
    // Ceza yazarken başkası katılırsa ekran yenilenir: yazı ve imleç korunur.
    const typing = document.activeElement?.id === 'pen' ? document.activeElement.selectionStart : null;
    const html = fn();
    app.innerHTML = html + (html.includes('molebox') ? '' : moleBox());
    if (typing != null) { const el = $('#pen'); if (el) { el.focus(); el.setSelectionRange(typing, typing); } }
    syncWheel();
    syncPenalty();
    syncReact();
    syncLie();
  }

  // Kategori düğmelerinin simgesi temadan gelir.
  const THEME_ICON = { stadyum: '⚽', neon: '🎤', muzayede: '💎', garaj: '🚗' };
  let homeTab = null; // 'create' | 'join'
  let homeCat = 'futbol';
  function renderHome() {
    const name = $('#name')?.value || store.get('takas.name') || '';
    const hashCode = (location.hash || '').slice(1).toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
    // Davet linkiyle gelen doğrudan "Katıl" sekmesinde başlar.
    if (!homeTab) homeTab = hashCode ? 'join' : 'create';
    const cats = categories.length ? categories : [{ id: 'futbol', name: 'Futbolcular' }];
    if (!cats.some((c) => c.id === homeCat)) homeCat = cats[0].id;
    app.innerHTML = `
      <div class="hero">
        <div id="reel" class="reel" aria-hidden="true"></div>
        <h1>TAK<span>AS</span></h1>
        <p class="muted">Arkadaşlarla açık artırma kadro oyunu</p>
      </div>
      <div class="panel">
        <input id="name" maxlength="16" autocomplete="nickname" value="${esc(name)}" placeholder="Adını yaz" aria-label="Adın">
        <div class="seg"><button data-home="create">Oda kur</button><button data-home="join">Odaya katıl</button></div>
        <div data-pane="create">
          <div class="cats">${cats.filter((c) => !c.parent).map((c) => `<button data-cat="${esc(c.id)}"><span>${THEME_ICON[c.theme] || '⚽'}</span><b>${esc(c.name)}</b>${c.size ? `<small>${c.size} kayıt</small>` : ''}</button>`).join('')}</div>
          <div id="subcats" class="seg subcats" hidden></div>
          <button id="create" class="primary wide bigbtn">Oda kur</button>
          ${F.bots ? '' : '<button id="solo" class="ghost wide" style="margin-top:8px">🤖 Tek başına oyna (botlara karşı)</button>'}
        </div>
        <div data-pane="join">
          <label for="code">Arkadaşının verdiği oda kodu</label>
          <input id="code" class="codein" maxlength="4" value="${esc(hashCode)}" placeholder="ABCD" autocomplete="off" autocapitalize="characters">
          <button id="join" class="gold wide bigbtn">Katıl</button>
        </div>
      </div>
      ${F.noLink ? '' : '<button class="ghost wide" id="gotv">📺 Bu ekran televizyon olsun</button>'}
      ${F.liveText ? `<p id="livestat" class="muted" style="font-size:14px;font-weight:700">${esc(F.liveText())}</p>` : ''}
      ${F.note ? `<p class="muted" style="font-size:14px">${esc(F.note)}</p>` : ''}
      ${F.bots ? `<div class="panel">
        <h3>Tek başına dene</h3>
        <p class="muted" style="font-size:14px">Botlara karşı oyna, kuralları öğren.</p>
        <div class="row"><select id="botn" style="flex:1">${[1, 2, 3].map((n) => `<option value="${n}" ${n === 2 ? 'selected' : ''}>${n} bot</option>`).join('')}</select><button id="bots" class="gold" style="flex:1">Botlarla başla</button></div>
      </div>` : ''}`;
    const getName = () => { const n = $('#name').value.trim(); if (!n) { toast('Önce adını yaz.'); return null; } store.set('takas.name', n); return n; };
    // Bağlantı beklenirken düğme "bağlanıyor" der (Claude sayfasında canlı bağlantı birkaç saniye sürebilir).
    const busy = (btn, fn) => () => {
      const n = getName();
      if (!n || btn.disabled) return;
      const txt = btn.textContent;
      btn.disabled = true;
      btn.textContent = 'Bağlanıyor…';
      fn(n, (r) => { btn.disabled = false; btn.textContent = txt; if (!r.ok) toast(r.error); });
    };
    syncHome();
    if ($('#gotv')) $('#gotv').onclick = () => { location.hash = '#tv'; };
    $('#create').onclick = busy($('#create'), (n, done) => socket.emit('create', { name: n, categoryId: homeCat, emoji: store.get('takas.emoji') }, done));
    if ($('#solo')) $('#solo').onclick = busy($('#solo'), (n, done) => socket.emit('create', { name: n, categoryId: homeCat, emoji: store.get('takas.emoji'), bots: 2 }, done));
    if ($('#bots')) $('#bots').onclick = () => { const n = getName(); if (n) socket.emit('bots', { name: n, count: Number($('#botn').value) }, (r) => r.ok || toast(r.error)); };
    const joinBtn = $('#join');
    const doJoin = busy(joinBtn, (n, done) => socket.emit('join', { name: n, code: $('#code').value.trim(), emoji: store.get('takas.emoji') }, done));
    joinBtn.onclick = () => { if ($('#code').value.trim().length !== 4) return toast('4 harfli oda kodunu yaz.'); doJoin(); };
  }

  const isKaos = () => S.settings.style === 'kaos' && !isDraft();
  const handSize = () => S.rules.deal.reduce((n, d) => n + d.n, 0);
  const STYLES = [
    { k: 'kaos', icon: '🔥', t: 'Kaos', d: 'Daha çok yıldız, 7 kart, pazarlık, ihanet, sürpriz olaylar' },
    { k: 'klasik', icon: '🎩', t: 'Klasik', d: '6 kart, sakin tempo, daha az olay' },
  ];
  // Lobideki aç/kapa ekstraları. money: draft modunda anlamı yok.
  const EXTRAS = [
    { k: 'fast', icon: '⚡', t: 'Hızlı mod', d: () => '6 tur, kısa süre' },
    { k: 'stars', icon: '⭐', t: 'Kadro gücü', d: () => `${S.rules.star.min}+ olan ${S.rules.star.bonus} fazla sayılır` },
    { k: 'duel', icon: '⚔️', t: 'Düello', d: () => 'inatlaşınca gizli son teklif', money: true },
    { k: 'form', icon: '📈', t: 'Form', d: () => `puanlar ±${S.rules.formMax} oynar` },
    { k: 'spy', icon: '🕵️', t: 'Casus', d: () => `${S.rules.spyCount} hak, her biri $${S.rules.spyCost}`, money: true },
    { k: 'loan', icon: '🦈', t: 'Tefeci', d: () => `$${S.rules.loan.amount} borç`, money: true },
    { k: 'crisis', icon: '🌪️', t: 'Kriz kartı', d: () => (isKaos() ? `maçta ${S.settings.fast ? 2 : '3-4'} olay` : 'sürpriz olaylar'), money: true },
    { k: 'cards', icon: '🎴', t: 'İhale kartları', d: () => `herkese gizli ${handSize()} kart`, money: true },
    { k: 'penalty', icon: '😈', t: 'Ceza çarkı', d: () => 'sonuncu çevirir' },
  ];

  function renderCrisis() {
    const c = S.crisis;
    if (!c) return header('Kriz');
    const ch = c.changes.map((x) => { const p = pl(x.pid); return p ? `<div class="crow">${dot(p)} <b>${p.id === S.me ? 'Sen' : esc(p.name)}</b><span class="${x.n > 0 ? 'up' : 'dn'}">${x.n > 0 ? '+' : '−'}$${Math.abs(x.n)}</span><small>kalan $${p.budget}</small></div>` : ''; }).join('');
    return `${header(esc(curSlot().label))}
      <div class="crisis"><div class="cicon">${c.icon}</div><small>KRİZ KARTI</small><h2>${esc(c.title)}</h2><p>${esc(c.text)}</p>${ch}${c.mine ? `<div class="crow mine">${c.mine.gave ? `Giden: ${kart(c.mine.gave)} · ` : ''}${c.mine.gave ? 'Gelen' : 'Yeni kartın'}: ${kart(c.mine.got)}</div>` : ''}</div>
      <p class="muted" style="text-align:center">Sırada: ${esc(curSlot().label)}</p>`;
  }

  // Teklif veremeyenler için: son fiyatı tahmin et.
  function guessBox(a) {
    if (a.lot) return '<p class="muted" style="text-align:center">Bu kart ihalesini izliyorsun.</p>';
    if (a.myGuess != null) return `<div class="guess done">🎯 Tahminin <b>$${a.myGuess}</b>. Tutarsa +$${S.rules.guessPrize}.</div>`;
    const drop = a.fall && a.state === 'bidding';
    // Kimsenin parasının yetmeyeceği fiyatlar gösterilmez.
    const top = Math.max(0, ...S.players.filter((p) => a.status[p.id] === 'in').map((p) => p.budget));
    const opts = (drop ? [0.1, 0.2, 0.3, 0.4, 0.52, 0.65].map((k) => Math.round(a.fall.start * k)) : [1, 2, 3, 5, 8, 12].map((n) => a.high + n)).filter((v) => v <= top);
    if (!opts.length) return `<p class="muted" style="text-align:center">Bu turda izliyorsun.</p>`;
    return `<div class="guess"><b>🎯 Kaça gider?</b><small>Tam bilirsen $${S.rules.guessPrize} kazanırsın.</small><div class="gopts">${opts.map((v) => `<button class="ghost" data-guess="${v}">$${v}</button>`).join('')}</div></div>`;
  }
  const loanBtn = () => {
    const m = me();
    const L = S.rules.loan;
    return S.settings.extras.loan && !isDraft() && !m.loan && m.budget <= L.limit && m.roster.length < rosterSize()
      ? `<button class="loan wide" id="loan">🦈 Tefeciden $${L.amount} al <small>finalde ortalamandan ${L.cost} düşer</small></button>` : '';
  };

  // Lobide bütün kart havuzu: jokerler ve blöfler, açıklamalarıyla.
  let poolOpen = false;
  function poolBox() {
    const all = Object.values(S.cardInfo).filter((c) => !c.gone && (!isReverse() || c.reverse));
    const part = (title, list) => `<h4>${title} (${list.length})</h4><ul>${list.map((c) => `<li><i>${c.icon}</i><span><b>${esc(c.name)}</b><small>${esc(c.desc)}</small></span></li>`).join('')}</ul>`;
    return `<details class="panel rulesbox poolbox" ${poolOpen ? 'open' : ''}><summary><h3>🎴 Kart havuzu (${all.length})</h3><small class="muted">dokun, aç</small></summary>${Object.entries(S.cardClasses).map(([id, k]) => part(`<span class="ktag k-${id}">${k.icon} ${esc(k.name)}</span>`, all.filter((c) => c.cls === id))).join('')}</details>`;
  }
  app.addEventListener('toggle', (e) => { if (e.target.classList?.contains('poolbox')) poolOpen = e.target.open; }, true);

  function renderLobby() {
    const link = inviteLink(S.code);
    const n = S.players.length;
    return `
      <div class="top"><span class="stagechip">${esc(S.category.name)}</span><div class="tools">${spikerBtn()}<button class="leavebtn reacttgl" aria-label="Tepki gönder">😀</button><button class="ghost" data-act="leave" style="min-height:40px">Ayrıl</button></div></div>
      <div class="panel" style="text-align:center">
        <p class="muted" style="margin:0">Oda kodu</p>
        <div class="code">${esc(S.code)}</div>
        <p class="muted" style="font-size:14px;word-break:break-all">${link ? esc(link) : 'Arkadaşın bu sayfayı açıp bu kodu girsin.'}</p>
        <button class="gold" id="share">${link ? 'Davet linkini paylaş' : 'Kodu kopyala'}</button>
        ${link ? `<p class="muted tvhint">📺 Televizyonda göstermek için TV'nin tarayıcısında <b>${esc(location.host)}/#tv</b> aç, kodu gir.</p>` : ''}
      </div>
      <div class="panel"><h3>Oyuncular (${n}/4)</h3>
        <div class="list">${S.players.map((p) => `<div class="li">${dot(p)}<span class="nm">${esc(p.name)}${p.id === S.hostId ? ' <span class="badge">oda sahibi</span>' : ''}${p.id === S.me ? ' <span class="badge ok">sen</span>' : ''}${p.bot ? ' <span class="badge">🤖 bot</span>' : ''}</span>${p.bot ? (isHost() ? `<button class="ghost rmbot" data-rmbot="${esc(p.id)}" aria-label="Botu çıkar">✕</button>` : '<small class="muted">bot</small>') : `<small class="muted">${p.online ? 'bağlı' : 'çevrimdışı'}</small>`}</div>`).join('')}</div>
        ${isHost() && n < 4 && S.players.filter((p) => p.bot).length < 3 && !F.bots ? '<button class="ghost wide" data-act="addBot" style="margin-top:8px">🤖 Bot ekle</button>' : ''}
        ${S.emojis ? `<p class="muted emolbl">Emojini seç</p><div class="emos">${S.emojis.map((e) => { const own = S.players.find((p) => p.emoji === e); return `<button data-emoji="${e}" class="${own?.id === S.me ? 'on' : ''}" ${own && own.id !== S.me ? 'disabled' : ''}>${e}</button>`; }).join('')}</div>` : ''}
      </div>
      ${isDraft() ? '' : `<div class="panel"><h3>Oyun tarzı</h3><div class="styles" role="radiogroup" aria-label="Oyun tarzı">${STYLES.map((x) => { const on = (S.settings.style || 'klasik') === x.k; return `<button data-style="${x.k}" class="${x.k} ${on ? 'on' : ''}" role="radio" aria-checked="${on}" ${isHost() ? '' : 'disabled'}><span>${x.icon}</span><b>${x.t}</b><small>${x.d}</small></button>`; }).join('')}</div></div>`}
      <div class="panel"><h3>Ayarlar</h3>
        <label for="lcat">Kategori</label><select id="lcat" ${isHost() ? '' : 'disabled'} style="margin-bottom:8px">${(categories.some((c) => c.id === S.category.id) ? categories : [...categories, { id: S.category.id, name: S.category.name }]).map((c) => `<option ${c.id === S.category.id ? 'selected' : ''} value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}</select>
        <label for="lmode">Oyun modu</label><select id="lmode" ${isHost() ? '' : 'disabled'} style="margin-bottom:8px">${[['auction', '💰 Açık artırma'], ['reverse', '⏬ Ters artırma (ilk basan alır)'], ['draft', '🔁 Draft (sırayla seçim)']].map(([v, t]) => `<option ${v === (S.settings.mode || 'auction') ? 'selected' : ''} value="${v}">${t}</option>`).join('')}</select>
        <div class="grid2">
          <div ${isDraft() ? 'hidden' : ''}><label for="budget">Kişi başı bütçe</label><select id="budget" ${isHost() ? '' : 'disabled'}>${[50, 100, 150, 200].map((v) => `<option ${v === S.settings.budget ? 'selected' : ''} value="${v}">$${v}</option>`).join('')}</select></div>
          <div ${isDraft() ? 'style="grid-column:1/3"' : ''}><label for="bidtime">${isDraft() ? 'Seçim süresi' : isReverse() ? 'Düşüş süresi' : 'Teklif süresi'}</label><select id="bidtime" ${isHost() ? '' : 'disabled'}>${[6, 8, 10, 15, 20].map((v) => `<option ${v === S.settings.bidTime ? 'selected' : ''} value="${v}">${isDraft() ? v + (S.settings.fast ? 5 : 10) : v} sn</option>`).join('')}</select></div>
        </div>
        <div class="extras">${EXTRAS.filter((x) => !(isDraft() && x.money) && !(isReverse() && x.k === 'duel') && (x.k === 'fast' || S.settings.extras[x.k] != null)).map((x) => { const on = x.k === 'fast' ? !!S.settings.fast : S.settings.extras[x.k]; return `<button data-extra="${x.k}" class="${on ? 'on' : ''}" ${isHost() ? '' : 'disabled'}><span>${x.icon}</span><b>${x.t}</b><small>${x.d()}</small><i>${on ? 'Açık' : 'Kapalı'}</i></button>`; }).join('')}</div>
      </div>
      ${S.settings.extras.penalty ? `<div class="panel"><h3>😈 Sonuncunun cezası ne olsun?</h3>
        <p class="muted" style="font-size:14px;margin:0 0 8px">Herkes gizlice bir ceza yazar. Finalde sonuncu çarkı çevirir.</p>
        <div class="row"><input id="pen" maxlength="60" value="${esc(penDraft ?? S.myPenalty ?? '')}" placeholder="ör. Herkese dondurma al" autocomplete="off"><button id="pensave" class="gold" style="flex:none">${S.myPenalty && (penDraft == null || penDraft === S.myPenalty) ? '✓' : 'Yaz'}</button></div>
        <div class="chips" style="margin-bottom:0">${S.players.map((p) => `<span class="chip ${p.hasPenalty ? 'rdy' : 'wait'}">${dot(p)}${esc(p.name)} ${p.hasPenalty ? '✓' : '…'}</span>`).join('')}</div></div>` : ''}
      ${seasonTable()}
      <details class="panel rulesbox"><summary><h3>📖 Kurallar</h3><small class="muted">dokun, aç</small></summary><ul class="rules">
        <li>${esc(SW().x[0].toLocaleUpperCase('tr') + SW().x.slice(1))} ${esc(SW().x)} gidilir: ${S.category.slots.map((s) => `${esc(s.label)} ${s.count}`).join(', ')}.</li>
        ${isDraft() ? `<li>🔁 <b>Draft</b>: Her ${SW().de} önüne birkaç ${U().x} çıkar, sırayla birer tane seçersiniz. Sıra yılan gibi döner (1-2-3, sonra 3-2-1) ve her ${SW().de} başlayan kişi değişir.</li>
        <li>${esc(S.category.ratingLabel || 'Reyting')} o ${SW().x} bitince açıklanır. Süren biterse senin yerine rastgele seçilir.</li>` : `${isReverse() ? `<li>⏬ <b>Ters artırma</b>: ${U().x} yüksek fiyattan çıkar, fiyat $1'e kadar düşer. <b>İlk basan</b> o anki fiyata alır. Beklersen ucuzlar ama rakip kapabilir. İstemediğini rakipler görmez.</li>` : ''}<li>Rastgele bir ${U().x} açık artırmaya çıkar. ${esc(S.category.ratingLabel || 'Reyting')} o ${SW().x} bitince açıklanır.</li>
        ${isReverse() ? '' : '<li>📩 Ara sıra <b>kapalı zarf</b> turu gelir: herkes bir kez gizli teklif yazar, en yüksek teklif kazanır.</li>'}
        <li>🎁 Ara sıra <b>gizli kutu</b> gelir: ne olduğu satılınca belli olur.</li>
        <li>Her ${SW().de}, o ${SW().nin} ${U().x} sayısı kadar pas hakkın var${(() => { const two = S.category.slots.find((s) => s.count > 1); return two ? ` (${esc(two.label.toLocaleLowerCase('tr'))} için ${two.count})` : ''; })()}.</li>
        <li>Kimse teklif vermezse: pas hakkı kalmayıp “istemiyorum” diyenler arasında çark çevrilir, ${U().x} bedavaya ona gider.</li>`}
        <li>Kadrolar (${rosterSize()}) dolunca herkes ${S.protectCount} ${U().sunu} gizlice korur, sonra her rakipten aynı ${SW().de} bir ${U().x} takas etmeye çalışır. Korunan ${U().u} istersen hakkın yanar.</li>
        ${S.settings.extras.stars ? `<li>⭐ <b>Kadro gücü</b>: finalde puanı ${S.rules.star.min} ve üstü olan her ${U().x} ${S.rules.star.bonus} puan fazla sayılır. Yıldıza para basmaya değer.</li>` : ''}
        ${!isDraft() && !isReverse() && S.settings.extras.duel ? '<li>⚔️ <b>Düello</b>: iki kişi inatlaşıp fiyatı yükseltirse son teklifler gizli yazılır. En çok yazan alır ve yazdığını öder; eşitlikte önde olan kazanır.</li>' : ''}
        ${S.settings.extras.form ? `<li>📈 <b>Form</b>: her oyunda herkesin puanı gizlice en fazla ${S.rules.formMax} artar ya da düşer. Ezber işe yaramaz.</li>` : ''}
        ${!isDraft() && S.settings.extras.spy ? `<li>🕵️ <b>Casus</b>: oyun boyunca ${S.rules.spyCount} kez, $${S.rules.spyCost} verip karttaki puanı gizlice görürsün. Baktığını herkes bilir.</li>` : ''}
        ${!isDraft() ? `<li>🎯 <b>Kaça gider?</b>: teklif veremediğin turda son fiyatı tahmin et, tam bilirsen $${S.rules.guessPrize} kazan.</li>` : ''}
        ${!isDraft() && S.settings.extras.loan ? `<li>🦈 <b>Tefeci</b>: paran $${S.rules.loan.limit} ve altına inince bir kez $${S.rules.loan.amount} borç alabilirsin. Finalde ortalamandan ${S.rules.loan.cost} düşer.</li>` : ''}
        ${!isDraft() && S.settings.extras.crisis ? (isKaos() ? `<li>🌪️ <b>Krizler</b>: maçta ${S.settings.fast ? 2 : '3-4'} olay çıkar: bomba düşer, eller karışır, eski bir saldırının faili sızar, yıldız yağar ya da herkese sadece o ${SW().de} geçen $20 gelir. Masa uzun süre sessiz kalırsa küçük bir olay daha olur, maçta en çok iki kez.</li>` : '<li>🌪️ <b>Kriz kartı</b>: tur başlarken herkesi etkileyen bir olay çıkabilir.</li>') : ''}
        ${!isDraft() && S.settings.extras.cards ? `<li>🎴 <b>İhale kartları</b>: oyun başında herkese gizlice ${handSize()} kart gelir: ${S.rules.deal.map((x) => `${x.n} ${x.name}`).join(', ')} (Koz: ekonomi, savunma, bilgi ya da risk). İlk ihaleden önce 15 saniyede bir kartını aynı sınıftan başkasıyla değiştirebilirsin. Bir ihalede en çok 1 joker ve 1 blöf kullanırsın. Blöfler ihale bitince ortaya çıkar. Hepsi aşağıda.${isKaos() ? (S.settings.fast ? ` 3. ${SW().nin} sonunda herkese bir Masa kartı daha gelir.` : ` 2. ve 6. ${SW().nin} sonunda birer Masa, 4. ${SW().nin} sonunda bir Kazık daha gelir.`) : isReverse() || S.settings.fast ? '' : ' Maçın yarısında herkese bir Masa kartı daha düşer.'}</li><li>🍻 <b>Masa kartları</b>: arkadaşından cevap isteyen kartlar. İhale durmaz, cevap için 10 saniye ekranın üstünde şerit çıkar. Bağlantısı kopan ceza yemez, kart ve para geri döner.</li><li>🔍 <b>İmzasız kazık</b>: Sustur, Zehir, Kart çal gibi kartlarda kimin yaptığı yazmaz. Bazen parmak izi kalır, ama İftira ile bırakılmış sahte bir iz de olabilir. Gerçeği maç sonunda <b>Gecenin Gerçekleri</b> açıklar.</li>${isKaos() ? '<li>🗣️ <b>İftira</b>: kart değil, herkesin maçta bir ücretsiz hakkı. İmzasız bir kart atarken bir arkadaşını seçersin, iz onun adına kalır. Kalkan saldırıyı tutarsa hakkın yanmaz.</li>' : ''}<li>🛡️ <b>Savunma</b>: Kalkan ya da Ayna gizlice kurulur, sana gelen ilk saldırıyı bekler. Kalkan durdurur, Ayna geri yollar. Aynı anda yalnız biri kurulu olur. Bir turda bir kişiye en çok 2 saldırı yapılır; susturulan, gözü bağlanan ya da ceza alan sonraki ihalesinde bu üçünden korunur.</li><li>💣 <b>Bomba</b>: kimde olduğunu herkes görür. Tutan her ihalede bir kez başkasına atabilir, atana hemen geri atamaz. 2-4 ihale sonra patlar, elinde kalanın son aldığı −7 olur. Son anda atmak kurtarmaz: yeni alan onu ${S.settings.bidTime >= 10 ? 5 : S.settings.bidTime / 2} saniye tutmadan patlarsa atanın elinde patlar.</li><li>🛒 <b>Kart ihalesi</b>: arada bir ekstra joker ya da blöf satışa çıkar, kazanan eline alır. Jokerin ne olduğu görünür, blöfü sadece alan görür. Pas hakkı harcanmaz.</li>` : ''}
        ${S.rules.lie ? `<li>🫵 <b>YALAN</b>: öndeki teklifin Sahte teklif, Şişirme ya da Kaçış olduğunu düşünüyorsan suçla. Oyun boyunca ${S.rules.lie.count} hak. Haklıysan ondan $${S.rules.lie.win} alırsın, yanılırsan ona $${S.rules.lie.lose} ödersin. Sonuç ihale bitince açıklanır; kapalı zarf, düello ve kart ihalesinde yoktur.</li>` : ''}
        <li>${CAP} <b>Kaptan</b>: korumadan önce bir kaptan seçersin, ortalamada iki kez sayılır. Kaptanlar takasta herkese açılır; takasla ya da hırsızla giderse bonusun da gider.</li>
        <li>En son jokerler: herkese rastgele 2 joker gelir (+10 ${RL()}, ücretsiz iade, sabotaj −8, hırsız${S.category.layout ? ', hat güçlendirme' : ''}).</li>
        <li>Oyun sırasında üstteki "Oyundan çık" ile ayrılabilirsin; diğerleri sensiz devam eder.</li>
        <li>🧪 <b>Uyum</b>: ${[S.category.chem?.[0] && `aynı ${esc(S.category.chem[0])}: 2 ${U().x} +1, 3+ ${U().x} +2`, S.category.chem?.[1] && `aynı ${esc(S.category.chem[1])}: 3 ${U().x} +1, 4+ ${U().x} +2`].filter(Boolean).join('; ')} (${U().x} başına en fazla +3).</li>
        <li>En yüksek ortalama (${RL()} + uyum, kaptan iki kez) kazanır. Aynı odada oynanan oyunlar 🏆 sezon tablosuna işlenir.</li></ul></details>
      ${!isDraft() && S.settings.extras.cards ? poolBox() : ''}
      ${isHost() ? `<button class="primary wide bigbtn" data-act="start" ${n < 2 ? 'disabled' : ''}>${n < 2 ? 'En az 2 kişi gerekli' : 'Oyunu başlat'}</button>` : '<p class="muted" style="text-align:center">Oda sahibinin başlatması bekleniyor…</p>'}`;
  }

  const spikerBtn = () => `<button class="leavebtn ${Spiker.on ? '' : 'off'}" id="spiker" aria-label="Spiker ${Spiker.on ? 'açık' : 'kapalı'}">🎙️</button>`;
  function header(extra = '') {
    if (tv) return '';
    const m = me();
    const passes = S.passes[S.me];
    return `<div class="hdr"><div class="top"><div><div class="stagechip">${extra}</div><div class="tools"><small class="muted roomcode">#${esc(S.code)}</small><button class="leavebtn" id="sound" aria-label="Ses">${Sound.on ? '🔊' : '🔇'}</button>${spikerBtn()}<button class="leavebtn reacttgl" aria-label="Tepki gönder">😀</button><button class="leavebtn" id="leavegame">Çık</button></div></div>
      <div class="stats">${isDraft() ? "" : `<div class="stat"><b>$${m.budget}</b><small>${m.fund ? `$${m.fund} bu mevkiye` : 'bütçe'}</small></div>`}${S.phase === 'auction' ? `<div class="stat"><b>${passes ?? 0}</b><small>pas</small></div>` : ''}<div class="stat"><b>${m.roster.length}/${rosterSize()}</b><small>kadro</small></div></div></div>${steps()}</div>`;
  }

  // Ters artırmada o anki fiyat (sunucudaki priceNow ile aynı).
  function priceAt(a) {
    const x = Math.max(0, Math.min(1, (Date.now() + offset - a.fall.at) / a.fall.ms));
    return Math.max(1, Math.round(1 + (a.fall.start - 1) * (1 - x) ** 1.5));
  }
  let fallKey = '';
  let grabbed = null;
  function tickFall(a) {
    const p = priceAt(a);
    const key = `${a.n}-${p}`;
    const g = $('#grab');
    if (g) { g.disabled = p > purse() || grabbed === a.n; g.classList.toggle('hot', Date.now() + offset > a.fall.at); }
    if (key === fallKey) return;
    fallKey = key;
    for (const el of app.querySelectorAll('.fallp')) el.textContent = `$${p}`;
    if (p < a.fall.start) Sound.fall(p / a.fall.start);
  }
  // Parmak değer değmez basılsın: tıklamanın bitmesi beklenmez.
  app.addEventListener('pointerdown', (e) => {
    const g = e.target.closest?.('#grab');
    const a = S?.auction;
    if (!g || g.disabled || !a?.fall || grabbed === a.n) return;
    grabbed = a.n;
    g.disabled = true;
    send('grab', { seen: priceAt(a) }).then((ok) => { if (!ok) grabbed = null; });
  });

  // Yazılabilecek en düşük teklif: düelloda öndeki kendi fiyatında kalabilir.
  const minBid = (a) => a.high + (a.mode === 'duel' ? (a.bidder === S.me ? 0 : 1) : 1);
  let blindFor = null;
  function renderAuction() {
    const a = S.auction;
    const slot = curSlot();
    const m = me();
    const myNeed = slot.count - m.roster.filter((r) => r.slot === slot.key).length;
    if (!a) return header(esc(slot.label)) + '<p>Hazırlanıyor…</p>';
    if (lastAuction !== a.n) { lastAuction = a.n; draft = 1; }
    const duel = a.mode === 'duel';
    if (a.blind && blindFor !== a.n) { blindFor = a.n; draft = 1; } // düğmede kalan eski tutar fiyatı ele vermesin
    const low = minBid(a);
    if (draft < low) draft = low;
    if (draft > purse()) draft = purse();
    const st = a.status[S.me];
    const leader = a.bidder && pl(a.bidder);
    const passes = S.passes[S.me] || 0;
    const chipText = { in: '', passed: 'pas', withdrew: 'çekildi', refused: 'istemiyor', muted: 'susturuldu' };
    const sealed = a.mode === 'sealed';
    const chips = S.players.filter((p) => !p.left).map((p) => {
      const s = a.status[p.id];
      const eye = spyEye(a, p.id) + bombTag(p.id);
      if (!s) return `<span class="chip out">${dot(p)}${esc(p.name)}${bombTag(p.id)} · ${a.lot ? 'katılmıyor' : a.banned.includes(p.id) ? '⛔ cezalı' : 'tamam'}</span>`;
      if (sealed && a.state === 'bidding' && s === 'in') return `<span class="chip ${a.sealedIn.includes(p.id) ? 'lead' : ''}">${dot(p)}${esc(p.name)}${eye} · ${a.sealedIn.includes(p.id) ? 'zarf ✓' : 'yazıyor…'}</span>`;
      if (duel && a.state === 'bidding' && s === 'in') return `<span class="chip ${a.bidder === p.id ? 'lead' : ''}">${dot(p)}${esc(p.name)}${eye} · ${a.sealedIn.includes(p.id) ? 'yazdı ✓' : 'yazıyor…'}</span>`;
      if (a.bidder === p.id) return `<span class="chip lead">${dot(p)}${esc(p.name)}${eye} · $${a.high}</span>`;
      return `<span class="chip ${s === 'in' ? '' : 'out'}">${dot(p)}${esc(p.name)}${eye}${chipText[s] ? ' · ' + chipText[s] : ''}</span>`;
    }).join('');

    let banner = '';
    if (a.state === 'sold') banner = `<div class="banner sold">${sealed ? 'ZARF ' : duel ? '⚔️ ' : ''}SATILDI · ${esc(pl(a.result.pid)?.name)} · $${a.result.price}${a.result.paid != null && a.result.paid !== a.result.price ? ` (ödediği $${a.result.paid})` : ''}${a.tie ? ' (eşitlik, kura)' : ''}</div>`;
    else if (a.state === 'discarded') banner = `<div class="banner gone">Kimse istemedi, ${a.lot ? 'kart' : U().x} geri gitti</div>`;
    else if (a.state === 'wheel' || a.state === 'given') banner = `<div class="banner gone">Çark: ${a.state === 'given' ? esc(pl(a.result.pid).name) + ' aldı (bedava)' : 'dönüyor…'}</div>`;

    if (S.boom?.type === 'boom' && a.state !== 'bidding' && a.boom) banner += `<div class="banner poisoned boom">${boomText()}</div>`;
    if (a.cures.length) banner += `<div class="banner poisoned good">${cureText(a)}</div>`;
    if (a.fx.length) banner += `<div class="banner poisoned ${fxSum(a) > 0 ? 'good' : ''}">${fxText(a)}</div>`;
    if (a.lies.length) banner += `<div class="banner poisoned lie">${lieText(a)}</div>`;
    if (a.accuse.length) banner += `<div class="banner poisoned liar">${accuseText(a)}</div>`;

    let controls = '';
    if (a.state === 'bidding' && sealed) {
      if (st !== 'in') controls = guessBox(a);
      else {
        if (draft < 0) draft = 0;
        const mine = a.mySealed;
        controls = `<div class="controls">
          <p class="muted" style="text-align:center;margin:0">Gizli teklifini yaz, en yüksek yazan alır.</p>
          ${mine != null ? `<div class="banner sold">Zarfın: ${mine ? '$' + mine : 'istemiyorum'}</div>` : ''}
          ${amountPad()}
          <button class="primary bigbtn" data-seal="${draft}" ${draft < 1 ? 'disabled' : ''}>Zarfa yaz: $${draft}</button>
          <button class="ghost" data-seal="0">İstemiyorum${passes > 0 ? ` (pas, ${passes} hakkın var)` : ' (pas hakkın yok, çarka girersin)'}</button></div>`;
      }
    } else if (a.state === 'bidding' && a.fall && st === 'in') {
      controls = `<div class="controls"><button class="grab" id="grab"><b>BAS!</b><span class="fallp">$${priceAt(a)}</span></button><button class="ghost" data-act="pass">${a.lot ? 'İstemiyorum' : passes > 0 ? `İstemiyorum (pas, ${passes} hakkın var)` : 'İstemiyorum (pas hakkın yok, çarka girersin)'}</button><p class="muted" style="text-align:center;margin:0;font-size:13px">Beklersen ucuzlar, ama ilk basan alır.</p></div>`;
    } else if (a.state === 'bidding' && duel && st === 'in') {
      const lead = a.bidder === S.me;
      const mine = a.mySealed;
      const can = lead || purse() > a.high;
      controls = `<div class="controls duelc">
          <p style="text-align:center;margin:0"><b>⚔️ Son sözünü gizli yaz.</b> ${lead ? `Öndesin: $${a.high}` : `Önde: $${a.high}`}</p>
          ${mine != null ? `<div class="banner sold">Yazdığın: ${mine ? '$' + mine : 'çekildin'}</div>` : ''}
          ${can ? `${amountPad()}<button class="primary bigbtn" data-seal="${draft}">Gizli teklif: $${draft}</button>` : '<p class="muted" style="text-align:center">Bütçen bu teklifi geçmeye yetmiyor.</p>'}
          <button class="ghost" data-seal="${lead ? a.high : 0}">${lead ? `$${a.high} yeter, artırma` : 'Çekil'}</button></div>`;
    } else if (a.state === 'bidding') {
      if (st !== 'in') controls = (a.banned.includes(S.me) ? '<div class="banner gone">⛔ Kırmızı kart gördün, bu ihaleye giremezsin.</div>' : '') + '<div class="passrow"><div id="lieslot"></div></div>' + guessBox(a);
      else if (a.bidder === S.me) controls = `<div class="banner sold">En yüksek teklif sende: $${a.high}</div>`;
      else {
        const canBid = purse() >= low;
        const passLabel = a.lot ? 'İstemiyorum' : a.high > 0 ? 'Çekil' : passes > 0 ? `Pas geç (${passes} hakkın var)` : 'İstemiyorum (pas hakkın yok, çarka girersin)';
        controls = `<div class="controls">
          ${canBid ? `${amountPad()}
          <div class="bidrow"><button class="primary bigbtn" data-bid="${draft}">Teklif ver: $${draft}</button>${a.blind ? '' : `<button class="gold bigbtn quick" data-bid="${low}"><small>Hızlı</small>$${low}</button>`}</div>` : '<p class="muted" style="text-align:center">Bütçen bu teklifi geçmeye yetmiyor.</p>'}
          <div class="passrow"><button class="ghost" data-act="pass">${passLabel}</button><div id="lieslot"></div></div></div>`;
      }
    }
    if (a.state === 'bidding') controls = loanBtn() + controls + handBox(a);
    const R = S.rules;
    const dv = S.dev?.cur ? `<i class="dv">${S.dev.cur.rating}</i>` : '';
    const canSpy = !a.lot && S.settings.extras.spy && a.state === 'bidding' && st === 'in' && a.spied == null && m.spyLeft > 0 && m.budget >= R.spyCost;
    const armed = spyArm === a.n;
    const box = a.lot ? '' : a.spied != null ? `<div class="rating spied">${a.spied}<small>gizli</small>${dv}</div>`
      : canSpy ? `<button class="rating spy ${armed ? 'arm' : ''}" data-spy="${a.n}" aria-label="Casus gönder, ${R.spyCost} dolar">${armed ? 'Emin?' : '🕵️'}<small>$${R.spyCost} · ${m.spyLeft} hak</small>${dv}</button>`
        : `<div class="rating">${rt(a.item)}${dv}</div>`;
    const reveal = a.reveal ? `<div class="feed">${duel ? '⚔️ Düello' : '📩 Zarflar'}: ${a.reveal.map((b) => `${esc(pl(b.pid)?.name)} ${b.amount ? '$' + b.amount : 'istemedi'}`).join(' · ')}</div>` : '';
    const feed = reveal || sealed || duel ? reveal : a.bids.length ? `<div class="feed">${a.bids.slice().reverse().map((b) => `${esc(pl(b.pid)?.name)} $${b.amount}`).join(' · ')}</div>` : '';

    return `${header(`${esc(slot.label)} <small class="muted">· ${myNeed > 0 ? `${myNeed} eksik` : 'tamam'}</small>`)}
      <div class="card auc heat${heat(a)} ${legend(a.item)} ${a.lot ? 'lot' : ''}">
        <div class="cardtop">
          ${face(a.item, 'photo')}
          <div>${a.lot ? lotTag(a) : `<span class="pos">${esc(slot.label)}</span>`}${duel ? ' <span class="pos dueltag">⚔️ DÜELLO</span>' : heat(a) > 1 ? ` <span class="pos heattag">${'🔥'.repeat(heat(a) - 1)} SAVAŞ</span>` : ''}${a.mode === 'reverse' ? ' <span class="pos reversetag">⏬ TERS ARTIRMA</span>' : ''}${sealed ? ' <span class="pos sealedtag">📩 KAPALI ZARF</span>' : ''}${a.boxed ? ' <span class="pos mysterytag">🎁 GİZLİ KUTU</span>' : ''}${S.crisis?.tag ? ` <span class="pos crisistag">${S.crisis.icon} ${esc(S.crisis.title)}</span>` : ''}
          <div class="name">${esc(a.item.name)}</div>
          <div class="info">${a.lot ? esc(a.lot.desc) : a.item.mystery ? `Ne olduğu satılınca belli olur. 95'lik de çıkabilir, en kötüsü de!` : infoLine(a.item)}</div></div>
        </div>
        ${a.lot ? '<p class="lothint">Kazanan kartı eline alır, sonraki ihalelerde kullanır.</p>' : chemHint(a.item)}
        <div class="bidline"><div><small style="color:var(--muted)">${sealed && a.state === 'bidding' ? 'Teklifler gizli' : a.fall && a.state === 'bidding' ? 'Fiyat düşüyor' : a.blind ? 'Körebe: fiyatı göremiyorsun' : leader ? esc(leader.name) : 'Henüz teklif yok'}</small><div class="num">${a.blind ? '🙈' : sealed && a.state === 'bidding' ? '📩' : a.fall && a.state === 'bidding' ? `<span class="fallp">$${priceAt(a)}</span>` : '$' + a.high}</div></div></div>
        ${box}
        ${a.state === 'bidding' ? '<div class="timer"><i id="tbar"></i></div>' : ''}
        ${devLine(a.item.mystery)}
        ${banner}
      </div>
      <div class="chips">${chips}</div>
      ${cardLine(a)}${masaLine()}${feed}
      <div class="sp"></div>
      ${controls}
      ${rosters()}`;
  }

  // Draft ekranı: sıra kimde, havuzdaki seçenekler, son seçim.
  function renderDraft() {
    const d = S.draft;
    const slot = slotOf(d.slot);
    const mine = d.current === S.me;
    const cur = pl(d.current);
    const need = slot.count - me().roster.filter((r) => r.slot === d.slot).length;
    const order = d.order.map((pid, i) => `<span class="dchip ${i < d.turn ? 'done' : i === d.turn && !d.done ? 'now' : ''}">${dot(pl(pid) || { color: '#888' })}${esc(pl(pid)?.name || '?')}</span>`).join('<i class="darr">›</i>');
    const last = d.last ? `<div class="feed">${pname(d.last.pid)} seçti: <b>${esc(d.last.item.name)}</b>${d.last.auto ? ' (süre doldu, rastgele)' : ''}</div>` : '';
    const pool = d.pool.map((it) => itemRow(it, { attr: mine ? `data-pick="${esc(it.id)}"` : '', dis: !mine, compact: true, extra: S.dev?.pool?.[it.id] != null ? ` <i class="dvi">${S.dev.pool[it.id]}</i>` : '' })).join('');
    return `${header(`${esc(slot.label)} <small class="muted">· ${need > 0 ? `${need} eksik` : 'tamam'}</small>`)}
      <div class="card draftcard">
        <span class="pos">${esc(slot.label)}</span> <span class="pos drafttag">🔁 DRAFT</span>
        <div class="name" style="margin-top:8px">${d.done ? 'Seçimler bitti' : mine ? 'Sıra sende!' : `Sıra: ${esc(cur?.name || '?')}`}</div>
        <p style="margin:4px 0 0;color:var(--muted);font-size:13px">${d.done ? `${plural(RL())} birazdan açıklanıyor…` : mine ? `Aşağıdan bir ${U().x} seç.` : `${esc(cur?.name || '')} seçiyor, sıran gelince seçeceksin.`}</p>
        ${d.done ? '' : '<div class="timer"><i id="tbar"></i></div>'}
        <div class="dorder">${order}</div>
      </div>
      ${last}
      <div class="panel"><h3>Seçenekler (${d.pool.length})</h3><div class="list">${pool || '<p class="muted">—</p>'}</div></div>
      ${rosters()}`;
  }

  // Açıklama ekranı: kartlar sırayla çevrilir, kelepir/fiyasko damgası basılır (her aşamada bir kez canlandırılır).
  let revealAnimFor = null;
  function renderReveal() {
    const slot = slotOf(S.stage.slot);
    const res = S.stage.results;
    const key = `${S.code}-${S.stageIndex}`;
    const anim = revealAnimFor !== key;
    revealAnimFor = key;
    let k = 0;
    const plan = [];
    const byPlayer = S.players.map((p) => {
      const got = res.filter((r) => r.type !== 'discarded' && r.pid === p.id);
      return `<div class="panel" style="margin:8px 0"><h3>${dot(p)} ${esc(p.name)}</h3><div class="list">${got
        .map((r) => {
          const v = r.item.rating + (r.item.poison || 0);
          const st = stampOf(v, r.price, r.type);
          const d = k++;
          plan.push({ d, st, good: v >= 85 });
          return `<div class="flip ${anim ? 'anim' : ''}" style="--d:${d}">${itemRow(r.item, { extra: ` · ${r.type === 'wheel' ? 'çarktan bedava' : r.type === 'draft' ? `${r.pick}. seçim${r.auto ? ' (süre doldu)' : ''}` : '$' + r.price + (r.bid != null && r.bid !== r.price ? ` (ihale $${r.bid})` : '')}`, stamp: st, form: true })}</div>`;
        })
        .join('') || '<p class="muted">—</p>'}</div></div>`;
    }).join('');
    if (anim) for (const x of plan) setTimeout(() => { if (S?.phase === 'reveal') (x.st ? Sound.stamp(x.st === 'bargain') : Sound.flip(x.good)); }, 250 + x.d * 450 + (x.st ? 250 : 0));
    const hit = anim && plan.find((x) => x.st);
    if (hit) setTimeout(() => { if (S?.phase === 'reveal') Spiker.say(hit.st === 'bargain' ? 'kelepir' : 'fiyasko', 3, true); }, 500 + hit.d * 450);
    const gone = res.filter((r) => r.type === 'discarded');
    return `${header(esc(slot.label) + ' bitti')}
      <h2>${esc(slot.label)}: ${plural(RL())} açıklandı</h2>${devLine()}
      ${masaLine()}${betRows()}
      <div class="cols">${byPlayer}</div>
      ${tv ? '' : loanBtn()}
      ${gone.length ? `<div class="panel"><h3>Kimsenin almadıkları</h3><div class="list">${gone.map((r) => itemRow(r.item, { form: true })).join('')}</div></div>` : ''}
      <button class="primary wide bigbtn" data-act="next">${S.stageIndex + 1 < S.category.slots.length ? `Sıradaki: ${esc(S.category.slots[S.stageIndex + 1].label)}` : 'Koruma aşamasına geç'}</button>
      ${rosters()}`;
  }

  // Koruma ekranı: kendi kaydının altında rakiplerin aynı slottaki kayıtları ve reytingleri.
  // Rakibin o slottaki bir kaydı seninkinden düşükse senin kaydın onun için hedeftir.
  function oppLine(r) {
    const val = (x) => (x.rating ?? 0) + (x.boost || 0);
    const mine = val(r);
    let risk = 0;
    const parts = S.players.filter((p) => p.id !== S.me && !p.left).map((p) => {
      const same = p.roster.filter((x) => x.slot === r.slot);
      if (!same.length) return '';
      risk = Math.max(risk, mine - Math.min(...same.map(val)));
      return `${dot(p)}${esc(p.name)}: ${same.map((x) => `${esc(short(x.name))} <b class="${val(x) < mine ? 'lo' : 'hi'}">${val(x)}</b>`).join(', ')}`;
    }).filter(Boolean);
    return { html: parts.join(' &nbsp;·&nbsp; '), risk: risk >= 3 ? risk : 0 };
  }

  function renderProtect() {
    const m = me();
    const n = S.protectCount;
    const done = m.protected;
    if (done && !protectSel.size) protectSel = new Set(done);
    if (!capSel && m.captain) { capSel = m.captain; protTab = 'prot'; }
    const cap = m.roster.find((r) => r.id === capSel);
    const val = (r) => r.rating + (r.boost || 0) + (r.chem || 0);
    const avg = m.roster.reduce((s, r) => s + val(r), 0) / m.roster.length;
    const bonus = (r) => (val(r) - avg) / (m.roster.length + 1);
    const capTab = protTab === 'cap';
    const row = (r) => {
      if (capTab) { const b = bonus(r); return itemRow(r, { sel: r.id === capSel, compact: true, attr: `data-cap="${esc(r.id)}"`, extra: ` · <b class="${b >= 0 ? 'gain' : 'risk'}">${b >= 0 ? '+' : '−'}${Math.abs(b).toFixed(1)}</b>` }); }
      const o = oppLine(r);
      return itemRow(r, { sel: protectSel.has(r.id), compact: true, attr: `data-prot="${esc(r.id)}"`, below: o.html, extra: `${o.risk ? ` · <b class="risk">🎯 +${o.risk}</b>` : ''}` });
    };
    return `${header('Koruma')}
      ${intro(capTab ? 'Kaptanını seç' : `${n} ${U().nu} korumaya al`, capTab ? 'İki kez sayılır. Yeşil sayı ortalamana katkısı.' : 'Gizli kalır. 🎯 büyükse rakip çok ister.', `<b>Kaptan</b> ortalamada iki ${U().x} sayılır. Takas başlayınca kaptanını herkes görür ama koruyup korumadığını bilemez: koruma hakkını ona mı harcarsın, yoksa blöf mü yaparsın? Kaptanın giderse bonusun da gider.<br><br><b>Koruma:</b> rakip korunan ${U().nu} takasla isterse hakkı yanar. Her satırın altında rakiplerin aynı ${SW().de}ki ${plural(U().x)}${plural(U().x).endsWith('lar') ? 'ı' : 'i'} yazar. <b>🎯 +8</b>: bir rakip bunu alırsa o ${SW().de} 8 puan kazanır. Hırsız jokeri korumayı dinlemez.`)}
      <div class="chips">${ready()}</div>
      <div class="seg"><button data-ptab="cap" class="${capTab ? 'on' : ''}">${CAP} ${cap ? esc(short(cap.name)) : 'Kaptan'}</button><button data-ptab="prot" class="${capTab ? '' : 'on'}">🛡️ Koruma ${protectSel.size}/${n}</button></div>
      <div class="list">${(capTab ? m.roster.slice().sort((x, y) => val(y) - val(x)) : m.roster).map(row).join('')}</div>
      <div class="sp"></div>
      <button class="primary wide bigbtn" data-act="protect" ${protectSel.size !== n || !cap ? 'disabled' : ''}>${!cap ? 'Önce kaptanını seç' : `${done ? 'Güncelle' : 'Onayla'} (koruma ${protectSel.size}/${n})`}</button>
      ${done ? '<p class="muted" style="text-align:center">Gönderildi. Diğerleri bekleniyor, istersen değiştirebilirsin.</p>' : ''}`;
  }

  let tradeTab = null;
  function renderTrade() {
    const m = me();
    const prot = new Set(m.protected || []);
    if (S.myTrade && !Object.keys(tradeSel).length && !tradeSel._init) {
      tradeSel = { _init: true };
      for (const t of S.myTrade) tradeSel[t.target] = { take: t.take, give: t.give };
    }
    const rivals = S.players.filter((p) => p.id !== S.me && !p.left);
    if (!rivals.some((p) => p.id === tradeTab)) tradeTab = rivals[0]?.id;
    const val = (x) => (x.rating ?? 0) + (x.boost || 0);
    const sections = rivals.filter((p) => p.id === tradeTab).map((p) => {
      let hiddenN = 0;
      const sel = tradeSel[p.id] || {};
      const usedGives = new Set(Object.entries(tradeSel).filter(([k, v]) => k !== p.id && k !== '_init' && v && v.give).map(([, v]) => v.give));
      const rows = p.roster.map((r) => {
        const mine = m.roster.filter((x) => x.slot === r.slot && !prot.has(x.id) && !usedGives.has(x.id));
        if (!mine.length && sel.take !== r.id) { hiddenN++; return ''; }
        const gain = mine.length ? val(r) - Math.min(...mine.map(val)) : 0;
        const row = itemRow(r, { sel: sel.take === r.id, compact: true, extra: gain > 0 ? ` · <b class="gain">+${gain}</b>` : '', below: mine.length ? `Sende: ${mine.map((x) => `${esc(short(x.name))} <b class="${val(x) < val(r) ? 'lo' : 'hi'}">${val(x)}</b>`).join(', ')}` : '', attr: `data-take="${esc(p.id)}|${esc(r.id)}"` });
        if (sel.take !== r.id) return row;
        // Seçilen oyuncunun hemen altında: karşılığında verebileceğin aynı mevkideki oyuncuların
        const gives = m.roster.filter((x) => x.slot === r.slot);
        const free = gives.filter((x) => !prot.has(x.id) && !usedGives.has(x.id));
        return `${row}<div class="givebox"><b>Karşılığında vereceğin ${esc(slotOf(r.slot).label)}:</b>
          <div class="list">${gives.map((x) => itemRow(x, { sel: sel.give === x.id, compact: true, dis: prot.has(x.id) || usedGives.has(x.id), extra: prot.has(x.id) ? ' · korumada' : usedGives.has(x.id) ? ' · başka takasta' : isCap(x.id) ? ' · <b class="risk">kaptanın, verirsen bonus gider</b>' : '', attr: `data-give="${esc(p.id)}|${esc(x.id)}"` })).join('')}</div>
          ${free.length ? '' : `<p class="muted">Bu ${SW().de} verebileceğin ${U().x} yok (korumada ya da başka takasta).</p>`}
          <button class="ghost wide" data-clear="${esc(p.id)}">Vazgeç</button></div>`;
      }).join('');
      const pc = p.roster.find((r) => r.id === p.captain);
      return `${pc ? `<p class="capline">${CAP} Kaptanı: <b>${esc(pc.name)}</b> ${val(pc)}</p>` : ''}<div class="list">${rows || `<p class="muted">Bu rakiple takas edebileceğin ${U().x} yok.</p>`}</div>${hiddenN && rows ? `<p class="muted hid">${hiddenN} ${U().x} gizlendi: karşılığında verebileceğin yok (korumada ya da başka takasta).</p>` : ''}`;
    }).join('');
    const list = Object.entries(tradeSel).filter(([k, v]) => k !== '_init' && v && v.take && v.give).map(([target, v]) => ({ target, ...v }));
    return `${header('Takas')}
      ${intro('Takas zamanı', 'İstediğine dokun, vereceğini seç.', `Her rakipten bir takas hakkın var. Bir satıra dokununca altında aynı ${SW().de}ki kendi ${plural(U().x)}${plural(U().x).endsWith('lar') ? 'ın' : 'in'} açılır, vereceğini oradan seçersin. <b>+7</b>: bu takas sana o ${SW().de} 7 puan kazandırır. İstediğin ${U().x} korumadaysa hakkın yanar. Takas istemiyorsan boş gönder.`)}
      <div class="chips">${ready()}</div>
      <div class="panel"><h3>Kimden?</h3><div class="tabs rivals">${rivals.map((p) => `<button data-rival="${esc(p.id)}" class="${p.id === tradeTab ? 'on' : ''}">${dot(p)} ${esc(p.name)}${tradeSel[p.id]?.take && tradeSel[p.id]?.give ? ' ✓' : ''}</button>`).join('')}</div>
      ${sections}</div>
      <button class="primary wide bigbtn" data-act="trade">${S.myTrade ? 'Güncelle' : 'Takasları gönder'} (${list.length})</button>
      ${S.myTrade ? '<p class="muted" style="text-align:center">Gönderildi. Diğerleri bekleniyor.</p>' : ''}
      <div class="panel"><h3>Senin kadron</h3>${pitch(m)}<p class="muted" style="margin:8px 0 0">Sarı çerçeveliler korumada: onları veremezsin.</p></div>`;
  }

  function renderTradeResult() {
    const label = { done: '<span class="badge ok">gerçekleşti</span>', burned: '<span class="badge burn">yandı · korumadaydı</span>', conflict: '<span class="badge">iptal · çakıştı</span>' };
    const rows = S.tradeResults.map((t) => `<div class="panel" style="margin:8px 0">
      <p>${pname(t.from)} → ${pname(t.target)} ${label[t.result]}${t.cap ? ' <span class="badge burn">💥 kaptan gitti!</span>' : ''}</p>
      <div class="list">${itemRow(t.take, { extra: ' · alınmak istendi' })}${itemRow(t.give, { extra: ' · verilecekti' })}</div></div>`).join('');
    return `${header('Takas sonuçları')}
      <h2>Takaslar açıklandı</h2>
      ${rows || '<p class="muted">Kimse takas yapmadı.</p>'}
      <div class="panel"><h3>Korunanlar</h3>${S.players.map((p) => `<p>${dot(p)} <b>${esc(p.name)}</b>: ${(p.protected || []).map((id) => esc(p.roster.find((r) => r.id === id)?.name || '—')).join(', ')}</p>`).join('')}</div>
      <button class="primary wide bigbtn" data-act="next">Jokerlere geç</button>
      ${rosters()}`;
  }

  // Jokerler: herkese rastgele farklı jokerler gelir (S.myJokerHand).
  function jokerUsedOwn(except) {
    const used = new Set();
    for (const [k, v] of Object.entries(jokerSel)) {
      if (k === except || k === '_init' || !v) continue;
      if (typeof v === 'string') used.add(v);
      else if (v.give) used.add(v.give);
    }
    return used;
  }
  function enemyOptions(key, cur) {
    return `<option value="">— seç —</option>${S.players.filter((p) => p.id !== S.me && !p.left).map((p) => `<optgroup label="${esc(p.name)}">${p.roster.map((r) => `<option value="${esc(p.id)}|${esc(r.id)}" ${cur === `${p.id}|${r.id}` ? 'selected' : ''}>${isCap(r.id) ? '(C) ' : ''}${esc(r.name)} · ${esc(r.slot)} · ${rt(r, r.boost)}</option>`).join('')}</optgroup>`).join('')}`;
  }
  function renderJoker() {
    const m = me();
    const hand = S.myJokerHand || [];
    const info = S.jokerInfo || {};
    if (S.myJoker && !jokerSel._init) jokerSel = { ...S.myJoker, _init: true };
    const sec = (key) => {
      const J = info[key];
      const v = jokerSel[key];
      const used = jokerUsedOwn(key);
      let body = '';
      if (J.target === 'own') {
        body = `<div class="list">${m.roster.map((r) => itemRow(r, { sel: v === r.id, compact: true, boost: r.boost, dis: used.has(r.id), attr: `data-jk="${key}|${esc(r.id)}"` })).join('')}</div>`;
      } else if (J.target === 'enemy') {
        body = `<select data-jsel="${key}">${enemyOptions(key, v ? `${v.target}|${v.item}` : '')}</select>`;
      } else if (J.target === 'steal') {
        const t = v && S.players.find((p) => p.id === v.target);
        const take = t && t.roster.find((r) => r.id === v.take);
        body = `<label>Alacağın ${U().x}</label><select data-jsel="${key}">${enemyOptions(key, v ? `${v.target}|${v.take}` : '')}</select>
          ${take ? `<label>Karşılığında vereceğin ${esc(slotOf(take.slot).label)}</label><div class="list">${m.roster.filter((r) => r.slot === take.slot).map((r) => itemRow(r, { sel: v.give === r.id, compact: true, dis: used.has(r.id), attr: `data-jgive="${key}|${esc(r.id)}"` })).join('')}</div>` : ''}`;
      } else {
        body = '<p class="badge ok" style="display:inline-block">Otomatik uygulanır ✓</p>';
      }
      return `<div class="panel"><h3>🃏 ${esc(J.name)}</h3><p class="muted">${esc(J.desc)}</p>${body}</div>`;
    };
    return `${header('Jokerler')}
      ${intro('Jokerlerin', 'Rakipler görmüyor. İstemediğini boş bırak.', `Herkese rastgele ${hand.length} joker geldi. Seçimi kaldırmak için aynı kayda tekrar dokun. Önce hırsızlar, sonra iadeler, en son puan jokerleri uygulanır; ${U().x} o ana kadar el değiştirdiyse joker boşa gider.`)}
      <div class="chips">${ready()}</div>
      ${hand.map(sec).join('')}
      <button class="primary wide bigbtn" data-act="joker">${S.myJoker ? 'Güncelle' : 'Jokerleri onayla'}</button>
      ${S.myJoker ? '<p class="muted" style="text-align:center">Gönderildi. Diğerleri bekleniyor.</p>' : ''}
      ${rosters()}`;
  }

  function renderJokerResult() {
    const info = S.jokerInfo || {};
    const name = (k) => esc(info[k]?.name || k);
    const fail = (j) => `<div class="panel" style="margin:8px 0"><p>${pname(j.pid)} <span class="badge">${name(j.type)}</span> boşa gitti (${U().x} artık orada değildi).</p></div>`;
    const rows = S.jokerResults.map((j) => {
      if (!j.ok && j.type !== 'attack' && j.type !== 'midfield' && j.type !== 'defense') return fail(j);
      if (j.type === 'boost') return `<div class="panel" style="margin:8px 0"><p>${pname(j.pid)} <span class="badge ok">+${j.amount} ${RL()}</span></p>${itemRow(j.item, { boost: j.amount + (j.item.poison || 0), compact: true })}</div>`;
      if (j.type === 'sabotage') return `<div class="panel" style="margin:8px 0"><p>${pname(j.pid)} <span class="badge burn">Sabotaj ${j.amount}</span> → ${pname(j.target)}</p>${itemRow(j.item, { boost: j.amount + (j.item.poison || 0), compact: true })}</div>`;
      if (j.type === 'reroll') return `<div class="panel" style="margin:8px 0"><p>${pname(j.pid)} <span class="badge">iade</span></p><div class="list">${itemRow(j.old, { extra: ' · gitti', compact: true })}${itemRow(j.item, { extra: ' · geldi', compact: true })}</div></div>`;
      if (j.type === 'steal') return `<div class="panel" style="margin:8px 0"><p>${pname(j.pid)} <span class="badge burn">Hırsız</span> ← ${pname(j.target)}${j.cap ? ' <span class="badge burn">💥 kaptan gitti!</span>' : ''}</p><div class="list">${itemRow(j.item, { extra: ' · çalındı', compact: true })}${itemRow(j.old, { extra: ' · karşılığında verildi', compact: true })}</div></div>`;
      return `<div class="panel" style="margin:8px 0"><p>${pname(j.pid)} <span class="badge ok">${name(j.type)}</span> ${j.count} ${U().a} +${j.amount}</p></div>`;
    }).join('');
    return `${header('Joker sonuçları')}<h2>Jokerler açıklandı</h2>${rows || '<p class="muted">Kimse joker kullanmadı.</p>'}
      <button class="primary wide bigbtn" data-act="next">Sonuçları gör</button>${rosters()}`;
  }

  // Oda içi sezon tablosu: arka arkaya oynanan oyunların puanları (1. = 3, 2. = 1 puan)
  function seasonTable() {
    const se = S.season;
    if (!se || !se.games) return '';
    return `<div class="panel"><h3>🏆 Sezon tablosu <small class="muted">· ${se.games} oyun</small></h3>
      <table class="season"><tr><th></th><th>Oyuncu</th><th>O</th><th>1.</th><th>P</th></tr>
      ${se.rows.map((r, i) => `<tr class="${i === 0 ? 'lead' : ''}"><td>${i + 1}</td><td>${dot(r)} ${esc(r.name)}</td><td>${r.played}</td><td>${r.wins}</td><td><b>${r.pts}</b></td></tr>`).join('')}</table>
      <p class="muted" style="margin:8px 0 0;font-size:13px">Her oyunda 1. olan 3, 2. olan 1 puan alır.</p>
      ${isHost() ? '<button class="ghost wide" data-act="resetSeason" style="margin-top:8px">Tabloyu sıfırla</button>' : ''}</div>`;
  }

  // Gecenin Gerçekleri: önce gizli oylama, sonra olaylar tek tek. Yeni açılan en üstte durur, ekran kaymaz.
  function nightPanel() {
    const N = S.night;
    if (!N) return '';
    const sec = N.deadline ? Math.max(0, Math.ceil((N.deadline - Date.now() - offset) / 1000)) : 0;
    const go = (label) => (isHost() && !tv ? `<button class="gold wide bigbtn" data-fact="${N.at}">${label}</button>` : '');
    if (N.step === 'vote') {
      const list = S.players.filter((p) => p.id !== S.me);
      return `<div class="panel night"><h3>🗳️ Bu gecenin haini kim?</h3><p>Gizli oy. ${N.open ? `Birazdan gerçekler açılacak. <b><span id="nsec">${sec}</span> sn</b>` : 'Süre, herkes skorları görünce başlar.'}</p>
        ${tv ? '' : `<div class="voters">${list.map((p) => `<button class="ghost ${N.mine === p.id ? 'on' : ''}" data-vote="${esc(p.id)}" aria-pressed="${N.mine === p.id}">${dot(p)} ${esc(p.name)}${N.mine === p.id ? ' ✓' : ''}</button>`).join('')}</div>`}
        <div class="rdots">${S.players.filter((p) => !p.left && !p.bot).map((p) => `<span class="${N.voted.includes(p.id) ? 'rdy' : ''}">${dot(p)}${N.voted.includes(p.id) ? '✓' : '…'}</span>`).join('')}</div>${go('Oylamayı bitir')}</div>`;
    }
    const V = N.verdict;
    const items = (tv ? (V ? [] : N.items.slice(-4)) : N.items).map((x) => `<div class="fact ${x === N.items.at(-1) && N.step === 'facts' ? 'new' : ''} ${x.title ? 'big' : ''}"><i>${x.icon}</i><div>${x.title ? `<b>${esc(x.title)}</b>` : ''}${esc(x.text)}</div></div>`).reverse();
    // Düğme en yeni gerçeğin hemen altında: liste uzasa da parmağın altından kaçmaz.
    if (N.step === 'facts') items.splice(1, 0, go(N.at < N.total ? 'Sıradaki gerçek' : 'Haini açıkla'));
    return `<div class="panel night"><h3>🔦 Gecenin Gerçekleri ${N.step === 'facts' ? `<small class="muted">${N.at}/${N.total}</small>` : ''}</h3>
      ${V ? `<div class="verdict"><b>${V.villains.length ? '😈 Gecenin haini' : '🕊️ Hain yok'}</b><p>${esc(V.text)}</p>${V.counts.length ? `<div class="votes">${V.counts.map((c) => `<span>${dot(pl(c.pid) || { color: '#888' })} ${esc(pl(c.pid)?.name || '?')} · ${c.n} oy</span>`).join('')}</div>` : ''}</div>` : ''}
      ${items.join('')}</div>`;
  }
  let calmFinal = 0; // ödüller bir kez canlanır; oy ve gerçek geldikçe ekran baştan oynamasın
  function renderFinal() {
    const sc = S.scores;
    if (!showBox.hidden) calmFinal = 0;
    else if (!calmFinal) calmFinal = Date.now();
    app.classList.toggle('still', !!calmFinal && Date.now() - calmFinal > 2500);
    if (tv && S.night?.step === 'facts') return nightPanel(); // salonda herkes aynı cümleyi okusun
    return `${header('Final')}
      <div class="champ"><div class="crown">👑</div><h2>${esc(pl(sc[0].pid).name)} kazandı${sc[0].pid === S.me ? '!' : ''}</h2>${sc[0].pid === S.me ? '<small>Tebrikler, kupa senin 🏆</small>' : ''}</div>
      ${nightPanel()}
      ${sc.map((s, i) => `<div class="score ${i === 0 ? 'first' : ''}"><span class="place">${i + 1}</span><div>${pname(s.pid)}<br><small>${RL()} ${s.base.toFixed(1)}${s.chem ? ` + uyum ${s.chem.toFixed(1)}` : ''}${s.cap ? ` ${s.cap > 0 ? '+' : '−'} kaptan ${Math.abs(s.cap).toFixed(1)}` : s.cap === null ? ' · kaptansız' : ''}${s.star ? ` + ⭐${s.stars} yıldız ${s.star.toFixed(1)}` : ''}${s.loan ? ` − borç ${s.loan.toFixed(1)}` : ''}${isDraft() ? "" : ` · harcanan $${s.spent} · kalan $${s.budget}`}</small></div><span class="avg">${s.avg.toFixed(1)}</span></div>`).join('')}
      ${tv ? '' : '<button class="gold wide bigbtn" id="mkcard" style="margin:4px 0 14px">📸 Kadro resmini hazırla</button>'}
      ${penaltyPanel()}
      ${S.awards?.length ? `<div class="panel"><h3>🏆 Ödül töreni</h3>${S.awards.map((w, i) => `<div class="award" style="--d:${i}"><span class="aicon">${w.icon}</span><div><b>${esc(w.title)}</b> · ${pname(w.pid)}<br><small>${esc(w.text)}</small></div></div>`).join('')}</div>` : ''}
      ${S.cards?.length ? `<div class="panel"><h3>${{ kalem: '📖 Hayat hikâyeleri', araba: '📋 Garaj karneleri', 'rapçi': '🎤 Ekip karneleri' }[S.category.unit] || '📋 Takım karneleri'}</h3>${S.cards.map((c) => `<div class="rcard"><div class="rtitle">${pname(c.pid)} <span class="rt-t">${esc(c.title)}</span></div>${c.lines.map((l) => `<div class="rline">${esc(l)}</div>`).join('')}</div>`).join('')}</div>` : ''}
      ${seasonTable()}
      ${isHost() ? '<button class="primary wide bigbtn" data-act="restart">Yeni oyun (aynı oda)</button>' : '<p class="muted" style="text-align:center">Yeni oyunu oda sahibi başlatabilir.</p>'}
      <div class="sp"></div><button class="ghost wide" id="quit">Odadan çık</button>
      ${rosters()}`;
  }

  // ---------- ceza çarkı ----------
  const PCOL = ['#ff5a36', '#2f80ff', '#e0a100', '#b45cff', '#19a866', '#e0407b', '#14a3b8', '#8a6a4a'];
  let penSeen = null; // sonucu gösterilen çevirme
  let penSpun = null;
  function penaltyPanel() {
    if (!S.settings.extras.penalty || !S.scores.length) return '';
    const P = S.penalty;
    if (P && penSeen === P.at) return `<div class="panel pen"><h3>😈 ${pname(P.pid)} cezası</h3><p class="pentext">${esc(P.options[P.idx].text)}</p>${P.options[P.idx].by ? `<small class="muted">Yazan: ${esc(pl(P.options[P.idx].by)?.name || '?')}</small>` : ''}</div>`;
    if (P) return '<div class="panel pen"><h3>😈 Ceza çarkı dönüyor…</h3></div>';
    const last = S.scores.at(-1).pid;
    const can = S.me === last || isHost();
    return `<div class="panel pen"><h3>😈 Ceza çarkı</h3><p>${last === S.me ? 'Sonuncu oldun, çarkı çevir!' : `${pname(last)} sonuncu oldu, çarkı çevirecek.`}</p>${can ? `<button class="primary wide bigbtn" data-act="spin">${last === S.me ? 'Çarkı çevir' : 'Onun yerine çevir'}</button>` : ''}</div>`;
  }
  const penBox = document.createElement('div');
  penBox.id = 'penwheel';
  penBox.hidden = true;
  document.body.append(penBox);
  penBox.addEventListener('click', () => { if (S?.penalty && penSeen === S.penalty.at) penBox.hidden = true; });
  function syncPenalty() {
    const P = S.phase === 'final' && S.penalty;
    if (!P) { penBox.hidden = true; return; }
    if (penSpun === P.at) return;
    penSpun = P.at;
    // Sayfa sonradan açıldıysa çark bir daha dönmez.
    if (Date.now() + offset - P.at > 9000) { penSeen = P.at; render(); return; }
    const k = P.options.length;
    const seg = 360 / k;
    const target = 360 * 6 - (P.idx + 0.5) * seg + (Math.random() - 0.5) * seg * 0.6;
    penBox.innerHTML = `<div><h2>😈 Ceza çarkı</h2><p>${pname(P.pid)} için dönüyor</p>
      <div class="wheelwrap"><div class="pointer"></div><div class="wheel" style="background:conic-gradient(${P.options.map((o, i) => `${PCOL[i % 8]} ${i * seg}deg ${(i + 1) * seg}deg`).join(',')})">${P.options.map((o, i) => { const g = (i + 0.5) * seg; return `<span style="transform:rotate(${g}deg) translateY(calc(var(--wh) * -.31)) rotate(${-g}deg)"><i><b>${i + 1}</b></i></span>`; }).join('')}</div></div>
      <ol class="penlist">${P.options.map((o, i) => `<li><i style="background:${PCOL[i % 8]}">${i + 1}</i>${esc(o.text)}</li>`).join('')}</ol><div class="winner"></div></div>`;
    penBox.hidden = false;
    requestAnimationFrame(() => requestAnimationFrame(() => { const w = penBox.querySelector('.wheel'); if (!w) return; w.style.transform = `rotate(${target}deg)`; for (const el of w.querySelectorAll('i')) el.style.transform = `translate(-50%, -50%) rotate(${-target}deg)`; }));
    let at = 0;
    for (let i = 0; i < 34; i++) { at += 40 + i * i * 0.12; if (at > 4900) break; setTimeout(() => Sound.wheelTick(), at); }
    setTimeout(() => {
      if (penSpun !== P.at) return;
      penSeen = P.at;
      penBox.querySelectorAll('.penlist li').forEach((li, i) => li.classList.add(i === P.idx ? 'win' : 'lose'));
      const el = penBox.querySelector('.winner'); if (el) el.textContent = 'Kolay gelsin!';
      Sound.wheelWin(P.pid === S?.me);
      if (S?.phase === 'final') render();
    }, 5150);
    setTimeout(() => { if (penSpun === P.at) penBox.hidden = true; }, 9500);
  }

  // ---------- kadro resmi ----------
  // Paylaşmalık resim tarayıcıda çizilir; fotoğraflar inmezse simge ya da baş harf çizilir.
  const cardBox = document.createElement('div');
  cardBox.id = 'cardview';
  cardBox.hidden = true;
  document.body.append(cardBox);
  let cardFile = null;
  cardBox.addEventListener('click', (e) => {
    const id = e.target.id;
    if (id === 'cshare') navigator.share({ files: [cardFile] }).catch(() => {});
    else if (id === 'cclose' || e.target === cardBox) { cardBox.hidden = true; const im = cardBox.querySelector('img'); if (im) URL.revokeObjectURL(im.src); cardBox.innerHTML = ''; }
  });
  const loadImg = (src) => new Promise((res) => {
    const im = new Image();
    im.crossOrigin = 'anonymous';
    im.referrerPolicy = 'no-referrer';
    const t = setTimeout(() => res(null), 7000);
    im.onload = () => { clearTimeout(t); res(im); };
    im.onerror = () => { clearTimeout(t); res(null); };
    im.src = src;
  });
  async function makeCard() {
    const m = me();
    const place = S.scores.findIndex((s) => s.pid === m.id);
    const W = 1080, H = 1350;
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const g = cv.getContext('2d');
    const F1 = (px) => `800 ${px}px "Barlow Condensed", sans-serif`;
    const F2 = (px, w = 600) => `${w} ${px}px Inter, sans-serif`;
    const items = m.roster.slice();
    const [imgs] = await Promise.all([Promise.all(items.map((r) => (r.image ? loadImg(r.image) : null))), document.fonts?.load(F1(40)).catch(() => {})]);
    const [c1, c2] = { stadyum: ['#17335f', '#06140f'], neon: ['#3a1470', '#0b0716'], muzayede: ['#5a1622', '#140508'], garaj: ['#3a3d42', '#0d0e10'] }[S.category.theme] || ['#17335f', '#06140f'];
    const bg = g.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, c1); bg.addColorStop(1, c2);
    g.fillStyle = bg; g.fillRect(0, 0, W, H);
    const rr = (x, y, w, h, r) => { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); };
    const fit = (t, max, size, min, f) => { let s = size; do g.font = f(s); while (g.measureText(t).width > max && --s > min); while (g.measureText(t).width > max && t.length > 2) t = t.slice(0, -2) + '…'; return t; };
    g.textBaseline = 'alphabetic';
    g.fillStyle = '#f6f7f2'; g.font = F1(46); g.fillText('TAK', 50, 78); const tw = g.measureText('TAK').width; g.fillStyle = '#ffc21a'; g.fillText('AS', 50 + tw, 78);
    g.textAlign = 'right'; g.fillStyle = 'rgba(255,255,255,.7)'; g.font = F2(28); g.fillText(S.category.name, W - 50, 74); g.textAlign = 'left';
    g.fillStyle = '#fff'; g.fillText(fit(`${m.emoji || ''} ${m.name}`, 640, 92, 50, F1), 50, 180);
    g.fillStyle = 'rgba(255,255,255,.75)'; g.font = F2(32); g.fillText(`${place === 0 ? '👑 Şampiyon' : `${place + 1}. oldu`}${S.scores[place].stars ? `  ·  ⭐ ${S.scores[place].stars} yıldız` : ''}`, 50, 230);
    g.textAlign = 'right'; g.fillStyle = '#ffc21a'; g.font = F1(130); g.fillText(S.scores[place].avg.toFixed(1), W - 50, 200); g.fillStyle = 'rgba(255,255,255,.7)'; g.font = F2(26); g.fillText('ortalama', W - 50, 236); g.textAlign = 'left';
    const cols = items.length > 6 ? 4 : 3;
    const rows = Math.ceil(items.length / cols);
    const gap = 18, x0 = 50, y0 = 268;
    const foot = 96 + 46 * Math.ceil(S.scores.length / 2);
    const cw = (W - 100 - gap * (cols - 1)) / cols;
    const ch = Math.min((H - y0 - foot - gap * (rows - 1)) / rows, cw * 1.45);
    items.forEach((r, i) => {
      const inRow = Math.floor(i / cols) === rows - 1 ? items.length - cols * (rows - 1) : cols;
      const x = x0 + (i % cols) * (cw + gap) + ((cols - inRow) * (cw + gap)) / 2, y = y0 + Math.floor(i / cols) * (ch + gap);
      const v = r.rating + (r.boost || 0);
      const tier1 = v >= 90 ? '#ffc21a' : v >= 85 ? '#c9d3dd' : v >= 80 ? '#c98a55' : 'rgba(255,255,255,.3)';
      rr(x, y, cw, ch, 18); g.fillStyle = 'rgba(0,0,0,.45)'; g.fill();
      const ph = ch - 62;
      g.save(); rr(x, y, cw, ch, 18); g.clip(); g.beginPath(); g.rect(x, y, cw, ph); g.clip();
      const im = imgs[i];
      if (im) { const s = Math.max(cw / im.width, ph / im.height); const w = im.width * s, h = im.height * s; g.drawImage(im, x + (cw - w) / 2, y + (ph - h) * (S.category.layout || h > ph * 1.1 ? 0.15 : 0.5), w, h); }
      else { g.textAlign = 'center'; g.fillStyle = '#ffc21a'; g.font = F1(ph * 0.42); g.fillText(slotOf(r.slot)?.icon || initials(r.name), x + cw / 2, y + ph * 0.64); g.textAlign = 'left'; }
      g.restore();
      if (legend(r)) { const lg = g.createLinearGradient(x, y, x + cw, y + ch); ['#ffe9a3', '#b45cff', '#5fe0ff', '#ffc21a'].forEach((c, q) => lg.addColorStop(q / 3, c)); g.strokeStyle = lg; g.lineWidth = 8; } else { g.strokeStyle = tier1; g.lineWidth = v >= 90 ? 6 : 4; }
      rr(x, y, cw, ch, 18); g.stroke();
      rr(x + 10, y + 10, 70, 54, 12); g.fillStyle = 'rgba(0,0,0,.72)'; g.fill();
      g.textAlign = 'center'; g.fillStyle = v >= 80 ? tier1 : '#fff'; g.font = F1(44); g.fillText(String(v), x + 45, y + 53);
      if (isCap(r.id)) { rr(x + cw - 54, y + 10, 44, 44, 10); g.fillStyle = '#ffc21a'; g.fill(); g.fillStyle = '#2b1d00'; g.font = F1(34); g.fillText('C', x + cw - 32, y + 44); }
      g.fillStyle = '#fff'; g.fillText(fit(short(r.name), cw - 20, 32, 20, F1), x + cw / 2, y + ch - 20); g.textAlign = 'left';
    });
    let y = H - foot + 50;
    g.fillStyle = 'rgba(255,255,255,.55)'; g.font = F2(24, 700); g.fillText('SIRALAMA', 50, y);
    S.scores.forEach((s, i) => { const p = pl(s.pid); const x = 50 + (i % 2) * 500, yy = y + 46 + Math.floor(i / 2) * 46; g.fillStyle = i === 0 ? '#ffc21a' : '#fff'; g.fillText(fit(`${i + 1}. ${p.emoji || ''} ${p.name}  ${s.avg.toFixed(1)}`, 470, 34, 22, F1), x, yy); });
    return new Promise((res, rej) => cv.toBlob((b) => (b ? res(b) : rej(new Error('resim'))), 'image/png'));
  }
  async function openCard(btn) {
    const txt = btn.textContent;
    btn.disabled = true; btn.textContent = 'Hazırlanıyor…';
    try {
      const blob = await makeCard();
      cardFile = new File([blob], 'takas-kadrom.png', { type: 'image/png' });
      const url = URL.createObjectURL(blob);
      const can = navigator.canShare?.({ files: [cardFile] });
      cardBox.innerHTML = `<div><img src="${url}" alt="Kadro resmi"><div class="row">${can ? '<button class="gold" id="cshare">Paylaş</button>' : `<a class="btn gold" href="${url}" download="takas-kadrom.png">İndir</a>`}<button class="ghost" id="cclose">Kapat</button></div></div>`;
      cardBox.hidden = false;
    } catch { toast('Resim hazırlanamadı.'); }
    btn.disabled = false; btn.textContent = txt;
  }

  // ---------- TV modu ----------
  function watchTv(code) {
    socket.emit('tv', { code }, (r) => {
      if (r.ok) { tv.code = code; history.replaceState(null, '', `#tv-${code}`); keepAwake(); return; }
      tv.code = null; S = null; toast(r.error); render();
    });
  }
  // Televizyon ekranı oyun sırasında kararmasın.
  let lock = null;
  async function keepAwake() { try { if (tv && (!lock || lock.released) && document.visibilityState === 'visible') lock = await navigator.wakeLock?.request('screen'); } catch {} }
  document.addEventListener('visibilitychange', keepAwake);

  // TV yan paneli: futbolda yan yatmış küçük saha, diğerlerinde son alınanlar.
  function tvPitch(p) {
    const lay = S.category.layout;
    if (!lay) return `<div class="tvr">${p.roster.slice(-8).map((r) => face(r, 'face sm')).join('')}</div>`;
    const used = {};
    const cell = (key) => { const i = (used[key] = (used[key] || 0) + 1) - 1; const r = p.roster.filter((x) => x.slot === key)[i]; return r ? `<span class="tvd ${tier(r, r.boost)}">${face(r, 'face sm')}</span>` : '<span class="tvd none"></span>'; };
    return `<div class="tvf">${lay.filter((x) => x.length).slice().reverse().map((row) => `<div>${row.map(cell).join('')}</div>`).join('')}</div>`;
  }

  function renderTv() {
    if (!S) {
      app.innerHTML = `<div class="tvhome"><h1>TAK<span>AS</span></h1><p>Telefonda görünen 4 harfli oda kodunu yaz</p>
        <form id="tvform"><input id="tvcode" class="codein" maxlength="4" autocomplete="off" autocapitalize="characters" placeholder="ABCD" autofocus><button class="gold bigbtn">İzle</button></form>
        <button class="ghost" id="tvexit">TV modundan çık</button></div>`;
      $('#tvform').onsubmit = (e) => { e.preventDefault(); const c = $('#tvcode').value.trim().toUpperCase(); if (c.length !== 4) return toast('4 harfli oda kodunu yaz.'); watchTv(c); };
      $('#tvexit').onclick = () => { location.hash = ''; };
      return;
    }
    setTheme(S.category.theme);
    const a = S.auction;
    const slot = curSlot();
    const wait = { prep: ['Kart hazırlığı', 'Telefonundan kartlarına bak, hazır olunca bas.'], protect: ['Kaptan ve koruma', 'Telefonundan kaptanını ve koruyacaklarını seç.'], trade: ['Takas zamanı', 'Telefonundan kimi istediğini seç.'], joker: ['Jokerler', 'Telefonundan jokerlerini kullan.'] }[S.phase];
    let main = '';
    if (S.phase === 'lobby') main = `<div class="tvlobby"><p>Telefondan <b>${esc(location.host)}</b> adresine gir, kodu yaz</p><div class="code">${esc(S.code)}</div><p class="muted">${S.players.length < 2 ? 'Oyuncular bekleniyor…' : 'Oda sahibi başlatınca oyun burada görünecek.'}</p></div>`;
    else if (S.phase === 'auction' && a) {
      const sealed = a.mode === 'sealed' && a.state === 'bidding';
      const leader = a.bidder && pl(a.bidder);
      main = `<div class="card auc tvcard heat${heat(a)} ${legend(a.item)} ${a.lot ? 'lot' : ''}">${face(a.item, 'photo')}<div class="tvinfo"><div>${a.lot ? lotTag(a) : `<span class="pos">${esc(slot.label)}</span>`}${a.mode === 'duel' ? ' <span class="pos dueltag">⚔️ DÜELLO</span>' : heat(a) > 1 ? ` <span class="pos heattag">${'🔥'.repeat(heat(a) - 1)} SAVAŞ</span>` : ''}${a.mode === 'reverse' ? ' <span class="pos reversetag">⏬ TERS ARTIRMA</span>' : ''}${a.mode === 'sealed' ? ' <span class="pos sealedtag">📩 KAPALI ZARF</span>' : ''}${a.boxed ? ' <span class="pos mysterytag">🎁 GİZLİ KUTU</span>' : ''}${S.crisis?.tag ? ` <span class="pos crisistag">${S.crisis.icon} ${esc(S.crisis.title)}</span>` : ''}</div>
        <div class="name">${esc(a.item.name)}</div><div class="info">${a.lot ? esc(a.lot.desc) : a.item.mystery ? 'Ne olduğu satılınca belli olur' : infoLine(a.item)}</div>
        <div class="bidline"><small>${sealed ? 'Teklifler gizli' : a.fall && a.state === 'bidding' ? 'Fiyat düşüyor, ilk basan alır' : leader ? `${dot(leader)} ${esc(leader.name)}` : 'Henüz teklif yok'}</small><div class="num">${sealed ? '📩' : a.fall && a.state === 'bidding' ? `<span class="fallp">$${priceAt(a)}</span>` : '$' + a.high}</div></div>
        ${a.state === 'bidding' ? '<div class="timer"><i id="tbar"></i></div>' : a.state === 'discarded' ? '<div class="banner gone">Kimse istemedi</div>' : ''}${a.fx.length ? `<div class="banner poisoned ${fxSum(a) > 0 ? 'good' : ''}">${fxText(a)}</div>` : ''}${a.lies.length ? `<div class="banner poisoned lie">${lieText(a)}</div>` : ''}${a.accuse.length ? `<div class="banner poisoned liar">${accuseText(a)}</div>` : ''}${a.boom && S.boom?.type === 'boom' ? `<div class="banner poisoned boom">${boomText()}</div>` : ''}${a.cures.length ? `<div class="banner poisoned good">${cureText(a)}</div>` : ''}${cardLine(a)}${masaLine()}</div></div>`;
    } else if (S.phase === 'draft') {
      const d = S.draft;
      main = `<div class="card draftcard"><span class="pos">${esc(slotOf(d.slot).label)}</span><div class="name">${d.done ? 'Seçimler bitti' : `Sıra: ${esc(pl(d.current)?.name || '?')}`}</div>${d.done ? '' : '<div class="timer"><i id="tbar"></i></div>'}</div>
        <div class="list tvpool">${d.pool.map((it) => itemRow(it, { compact: true })).join('')}</div>`;
    } else if (wait) main = `<div class="tvwait"><h2>${wait[0]}</h2><p>${wait[1]}</p><div class="chips">${ready()}</div>${S.phase === 'prep' ? '<div class="timer"><i id="tbar"></i></div>' : ''}</div>`;
    else main = { crisis: renderCrisis, reveal: renderReveal, tradeResult: renderTradeResult, jokerResult: renderJokerResult, final: renderFinal }[S.phase]();
    const side = S.players.filter((p) => !p.left).map((p) => {
      const s = a && a.status[p.id];
      const tag = !a || S.phase !== 'auction' ? '' : a.mode === 'duel' && a.state === 'bidding' && s === 'in' ? `${a.bidder === p.id ? `$${a.high} · ` : ''}${a.sealedIn.includes(p.id) ? 'yazdı ✓' : 'yazıyor…'}` : a.bidder === p.id ? `$${a.high}` : !s ? 'tamam' : a.mode === 'sealed' && a.state === 'bidding' && s === 'in' ? (a.sealedIn.includes(p.id) ? 'zarf ✓' : 'yazıyor…') : { in: '', passed: 'pas', withdrew: 'çekildi', refused: 'istemiyor', muted: 'susturuldu' }[s];
      return `<div class="tvp ${S.category.layout ? 'fld' : ''} ${a?.bidder === p.id && S.phase === 'auction' ? 'lead' : ''}" style="--c:${esc(p.color)}"><div class="tvn">${dot(p)}<b>${esc(p.name)}</b>${spyEye(S.phase === 'auction' && a, p.id)}${bombTag(p.id)}${p.loan ? ' 🦈' : ''}<em>${tag}</em></div>
        <div class="tvm">${isDraft() ? '' : `<span>$${p.budget}</span>`}<small>${p.roster.length}/${rosterSize()}</small></div>${tvPitch(p)}</div>`;
    }).join('');
    app.innerHTML = `<div class="tvtop"><b class="logo">TAK<span>AS</span></b><span>${esc(S.category.name)}</span>${S.phase === 'lobby' ? '' : steps()}<span class="tvc">#${esc(S.code)}</span><button class="leavebtn" id="sound">${Sound.on ? '🔊' : '🔇'}</button>${spikerBtn()}</div>
      <div class="tvmain"><section class="tvstage p-${S.phase}">${main}</section><aside class="tvside">${side}</aside></div>`;
    syncWheel();
    syncPenalty();
    syncReact();
  }

  // ---------- geliştirici modu ----------
  // Alttaki sürüm yazısına 2,5 saniye içinde 5 kez dokununca açılır/kapanır.
  const devLine = (showCur) => (S.dev ? `<div class="dvline">${showCur && S.dev.cur ? `${esc(S.dev.cur.name)} ${S.dev.cur.rating} · ` : ''}${S.dev.next ? `› ${esc(S.dev.next.name)} ${S.dev.next.rating}` : ''}</div>` : '');
  let devTaps = [];
  document.querySelector('.credit')?.addEventListener('click', () => {
    const now = Date.now();
    devTaps = devTaps.filter((t) => now - t < 2500).concat(now);
    if (devTaps.length < 5 || !S) return;
    devTaps = [];
    const buzz = () => navigator.vibrate && navigator.vibrate(30);
    socket.emit('dev', { off: !!S.dev }, (r) => r?.ok && buzz());
  });

  // ---------- tepkiler: emoji ve laf sokma ----------
  // Sıra sunucudaki REACTION_COUNT ile aynı uzunlukta olmalı.
  const REACTS = ['😂', '🔥', '💸', '🤡', '😱', '👏', '😭', '🤑', 'Çok pahalı kardeşim 💸', 'Hayırlı olsun 😂', 'Bunu da mı alıyorsun?', 'Kelepir kaçtı 🤑', 'Ağlama 😭', 'Bekle sıranı 😏'];
  const reactBox = document.createElement('div');
  reactBox.id = 'react';
  reactBox.hidden = true;
  reactBox.innerHTML = `<div id="tray" hidden>${REACTS.map((t, i) => `<button data-react="${i}" class="${i < 8 ? 'emo' : 'phrase'}">${t}</button>`).join('')}</div>`;
  const bubbles = document.createElement('div');
  bubbles.id = 'bubbles';
  document.body.append(reactBox, bubbles);
  reactBox.addEventListener('click', (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    const tray = $('#tray');
    if (t.dataset.react != null) { socket.emit('react', { i: Number(t.dataset.react) }); tray.hidden = true; }
  });
  function syncReact() {
    const show = !!S && !!me() && !me().left;
    reactBox.hidden = !show;
    if (!show) $('#tray').hidden = true;
  }
  function showReaction({ pid, i }) {
    const p = S && pl(pid);
    const text = REACTS[i];
    if (!p || !text) return;
    const el = document.createElement('div');
    el.className = `bubble ${i < 8 ? 'emo' : ''}`;
    el.style.left = `${8 + Math.random() * 55}%`;
    el.innerHTML = `${dot(p)} <b>${esc(p.name)}</b> ${esc(text)}`;
    bubbles.append(el);
    while (bubbles.children.length > 6) bubbles.firstChild.remove();
    setTimeout(() => el.remove(), 3200);
    if (pid !== S.me) Sound.pop();
  }

  // Oyun sonu konfeti: kazanana daha çok.
  function confetti(n) {
    const box = document.createElement('div');
    box.className = 'confetti';
    const colors = ['#ffc21a', '#ff5a36', '#19a866', '#3b82f6', '#f6f7f2', '#e879f9'];
    for (let i = 0; i < n; i++) {
      const c = document.createElement('i');
      c.style.left = `${Math.random() * 100}%`;
      c.style.background = colors[i % colors.length];
      c.style.animationDelay = `${Math.random() * 0.8}s`;
      c.style.animationDuration = `${2.2 + Math.random() * 1.6}s`;
      c.style.setProperty('--dx', `${(Math.random() - 0.5) * 120}px`);
      c.style.setProperty('--rot', `${360 + Math.random() * 720}deg`);
      box.append(c);
    }
    document.body.append(box);
    setTimeout(() => box.remove(), 4800);
  }

  // ---------- çark ----------
  function syncWheel() {
    const ov = $('#overlay');
    const a = S && S.phase === 'auction' && S.auction;
    if (!a || !['wheel', 'given'].includes(a.state)) {
      if (!ov.hidden && spunFor !== null) { ov.hidden = true; ov.innerHTML = ''; }
      return;
    }
    if (spunFor === a.n) return;
    spunFor = a.n;
    const c = a.result.candidates.map(pl);
    const winner = pl(a.result.pid);
    ov.hidden = false;
    if (c.length === 1) {
      ov.innerHTML = `<div>${face(a.item, 'photo mid')}<h2>Pas hakkı bitti</h2><p>Kimse teklif vermedi.</p><div class="winner">${esc(winner.name)}</div><p>${esc(a.item.name)} bedavaya ona gidiyor.</p></div>`;
      setTimeout(() => { if (spunFor === a.n) ov.hidden = true; }, 3000);
      return;
    }
    const k = c.length;
    const seg = 360 / k;
    const grad = c.map((p, i) => `${p.color} ${i * seg}deg ${(i + 1) * seg}deg`).join(',');
    const labels = c.map((p, i) => {
      const ang = (i + 0.5) * seg;
      return `<span style="transform:rotate(${ang}deg) translateY(calc(var(--wh) * -.29)) rotate(${-ang}deg)"><i>${p.emoji ? `<b>${esc(p.emoji)}</b>` : ''}${esc(p.name)}</i></span>`;
    }).join('');
    const wi = c.findIndex((p) => p.id === winner.id);
    const target = 360 * 6 - ((wi + 0.5) * seg) + (Math.random() - 0.5) * seg * 0.6;
    ov.innerHTML = `<div>${face(a.item, 'photo mid')}<h2>Çarkıfelek</h2><p>${a.cards.some((c) => c.key === 'towheel') ? `${esc(a.item.name)} çarka atıldı. Bedavaya birine çıkacak…` : `${esc(a.item.name)} kimseye gitmedi. Pas hakkı bitenler arasında çevriliyor…`}</p>
      <div class="wheelwrap"><div class="pointer"></div><div class="wheel" id="wheel" style="background:conic-gradient(${grad})">${labels}</div></div>
      <div class="winner" id="wwin"></div></div>`;
    requestAnimationFrame(() => requestAnimationFrame(() => { const w = $('#wheel'); if (!w) return; w.style.transform = `rotate(${target}deg)`; for (const el of w.querySelectorAll('i')) el.style.transform = `translate(-50%, -50%) rotate(${-target}deg)`; }));
    // Çark sesi: başta hızlı, sona doğru yavaşlayan tıklar
    let tAt = 0;
    for (let i = 0; i < 34; i++) { tAt += 40 + i * i * 0.12; if (tAt > 4900) break; setTimeout(() => { if (spunFor === a.n) Sound.wheelTick(); }, tAt); }
    setTimeout(() => { const el = $('#wwin'); if (el && spunFor === a.n) el.textContent = `${winner.name} aldı!`; Sound.wheelWin(winner.id === S.me); }, 5100);
    setTimeout(() => { if (spunFor === a.n) ov.hidden = true; }, 7600);
  }

  document.addEventListener('error', (e) => {
    const img = e.target;
    if (img.tagName === 'IMG' && img.parentElement?.dataset.ini) img.parentElement.textContent = img.parentElement.dataset.ini;
  }, true);

  // ---------- zamanlayıcı ----------
  let lastTick = '';
  let lastHurry = '';
  // Son 3 saniyede kart kızarır, her saniye sallanır ve ortada büyük sayı çıkar.
  function hurry(bar, left, key) {
    const card = bar.closest('.card');
    if (!card) return;
    const on = left > 0 && left < 3000;
    card.classList.toggle('hurry', on);
    let c = card.querySelector('.count');
    if (!on) { if (c) c.hidden = true; return; }
    const sec = String(Math.ceil(left / 1000));
    if (!c) { c = document.createElement('div'); c.className = 'count'; card.append(c); }
    c.hidden = false;
    if (lastHurry !== key || c.textContent !== sec) {
      c.textContent = sec;
      if (lastHurry !== key) {
        lastHurry = key;
        c.animate([{ transform: 'scale(1.8)', opacity: 0 }, { transform: 'scale(1)', opacity: 0.9, offset: 0.3 }, { transform: 'scale(.9)', opacity: 0.25 }], { duration: 950, easing: 'ease-out', fill: 'forwards' });
        card.animate([{ transform: 'none' }, { transform: 'translateX(-6px) rotate(-.6deg)' }, { transform: 'translateX(6px) rotate(.6deg)' }, { transform: 'translateX(-3px)' }, { transform: 'none' }], { duration: 320 });
      }
    }
  }
  function tick() {
    const bar = $('#tbar');
    const ns = S?.night?.step === 'vote' && $('#nsec');
    // Bomba şeridi: yeni alana tepki süresi kalmadıysa şimdi atmak kurtarmaz.
    const bk = !stripBox.hidden && $('#strip .brisk');
    if (bk && S?.auction?.state === 'bidding') {
      const risk = S.auction.deadline - Date.now() - offset < Number(bk.dataset.react);
      if (bk.classList.contains('late') !== risk) { bk.classList.toggle('late', risk); bk.textContent = risk ? 'geç: risk sende' : `bütçen $${me().budget}`; }
    }
    if (ns) { const t = String(Math.max(0, Math.ceil((S.night.deadline - Date.now() - offset) / 1000))); if (ns.textContent !== t) ns.textContent = t; }
    if (bar && S?.phase === 'prep' && S.prep) {
      const left = S.prep.deadline - (Date.now() + offset);
      bar.style.transform = `scaleX(${Math.max(0, Math.min(1, left / S.prep.total))})`;
      const sec = Math.max(0, Math.ceil(left / 1000));
      const el = $('#psec');
      if (el && el.textContent !== String(sec)) el.textContent = sec;
      const key = `p${sec}`;
      if (sec >= 1 && sec <= 3 && key !== lastTick && !tv && !me()?.ready) { lastTick = key; Sound.tick(sec === 1); }
    } else if (bar && S && S.phase === 'draft' && S.draft && !S.draft.done) {
      const left = S.draft.deadline - (Date.now() + offset);
      bar.style.transform = `scaleX(${Math.max(0, Math.min(1, left / S.draft.total))})`;
      bar.style.background = left < 3000 ? 'var(--danger)' : '';
      const sec = Math.ceil(left / 1000);
      const key = `d${S.draft.n}-${S.draft.turn}-${sec}`;
      if (sec >= 1 && sec <= 3 && key !== lastTick && S.draft.current === S.me) { lastTick = key; Sound.tick(sec === 1); }
      hurry(bar, left, key);
    } else if (bar && S && S.auction && S.auction.state === 'bidding') {
      const left = S.auction.deadline - (Date.now() + offset);
      const full = S.auction.total;
      if (S.auction.fall) { tickFall(S.auction); bar.style.transform = `scaleX(${Math.max(0, Math.min(1, left / full))})`; requestAnimationFrame(tick); return; }
      bar.style.transform = `scaleX(${Math.max(0, Math.min(1, left / full))})`;
      bar.style.background = left < 3000 ? 'var(--danger)' : '';
      // Teklif varken süre bitmeye yakın spiker "satıyorum" der.
      if (left < 3300 && left > 2300 && S.auction.high > 0 && S.auction.mode === 'open' && spokeEnd !== S.auction.n) { spokeEnd = S.auction.n; Spiker.say('satiyorum', 2); }
      // Son 3 saniye: her saniye "tık" (sadece hâlâ teklif verebilenlere)
      const sec = Math.ceil(left / 1000);
      const key = `${S.auction.n}-${S.auction.high}-${sec}`;
      if (sec >= 1 && sec <= 3 && key !== lastTick && (tv || S.auction.status[S.me] === 'in')) { lastTick = key; Sound.tick(sec === 1); }
      hurry(bar, left, key);
    }
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);

  // ---------- tıklamalar ----------
  app.addEventListener('click', (e) => {
    const b = e.target.closest('button, [data-tab]');
    if (!b || b.disabled) return;
    const d = b.dataset;
    if (b.id === 'share') {
      const link = inviteLink(S.code);
      if (!link) { navigator.clipboard?.writeText(S.code).then(() => toast('Kod kopyalandı'), () => toast(S.code)); return; }
      if (navigator.share) navigator.share({ title: 'Takas', text: `Oda kodu: ${S.code}`, url: link }).catch(() => {});
      else navigator.clipboard?.writeText(link).then(() => toast('Link kopyalandı'), () => toast(link));
      return;
    }
    if (d.home) { homeTab = d.home; syncHome(); return; }
    if (d.sub) { if (homeCat !== d.sub) { homeCat = d.sub; syncHome(); } return; }
    if (d.cat) { if (homeCat !== d.cat) { homeCat = d.cat; syncHome(); } return; }
    if (d.help) { helpFor = helpFor === S.phase ? null : S.phase; render(); return; }
    if (d.emoji) { send('emoji', { emoji: d.emoji }).then((ok) => { if (ok) store.set('takas.emoji', d.emoji); }); return; }
    if (d.rmbot) { send('removeBot', { id: d.rmbot }); return; }
    if (d.rival) { tradeTab = d.rival; render(); return; }
    if (d.extra) { send('settings', d.extra === 'fast' ? { fast: !S.settings.fast } : { extras: { [d.extra]: !S.settings.extras[d.extra] } }); return; }
    if (b.id === 'pensave') { const v = $('#pen').value; send('penalty', { text: v }).then((ok) => { if (ok) { penDraft = null; toast(v.trim() ? 'Ceza yazıldı, kimse göremez 🤫' : 'Ceza silindi'); render(); } }); return; }
    if (b.id === 'loan') { if (confirm(`Tefeciden $${S.rules.loan.amount} al? Finalde ortalamandan ${S.rules.loan.cost} düşer.`)) send('loan'); return; }
    if (b.id === 'mkcard') { openCard(b); return; }
    if (d.prep) { prepSel = prepSel === d.prep ? null : d.prep; render(); $('.cpanel')?.scrollIntoView({ block: 'nearest' }); return; }
    if (d.swapcard) { b.disabled = true; send('swapCard', { key: d.swapcard }).then((ok) => { if (ok) { prepSel = S.prep?.swapped?.to || null; Sound.card(); } render(); }); return; }
    if (d.card) { cardArm = cardArm?.n === S.auction.n && cardArm.key === d.card ? null : { n: S.auction.n, key: d.card }; render(); return; }
    if (d.frame) { cardArm = { ...cardArm, frame: cardArm?.frame === d.frame ? null : d.frame }; render(); return; }
    if (d.style) { send('settings', { style: d.style }); return; }
    if (d.opt) { cardArm = { ...cardArm, opt: d.opt }; render(); return; }
    if (d.expose) { b.disabled = true; send('expose', { id: Number(d.expose) }).then((ok) => { if (!ok) b.disabled = false; }); return; }
    if (d.usecard) { b.disabled = true; send('card', { key: d.usecard, ...(S.myFrame?.left && !S.myFrame.block && S.cardInfo[d.usecard].anon && cardArm?.frame && { frame: cardArm.frame }), target: d.ct || (d.usecard === 'raise' ? S.auction.bidder || undefined : undefined) }).then((ok) => { if (ok) cardArm = null; else b.disabled = false; }); return; }
    if (d.vote) { send('vote', { pid: d.vote }); return; }
    if (d.fact) { b.disabled = true; send('nextFact', { at: Number(d.fact) }); return; }
    if (d.guess) { send('guess', { amount: Number(d.guess) }); return; }
    if (d.spy) {
      const n = Number(d.spy);
      if (spyArm === n) { spyArm = null; send('spy'); return; }
      spyArm = n;
      render();
      setTimeout(() => { if (spyArm === n) { spyArm = null; if (S?.phase === 'auction') render(); } }, 3000);
      return;
    }
    if (b.id === 'sound') { Sound.toggle(); if (!Sound.on) Spiker.stop(); render(); return; }
    if (b.id === 'spiker') { Spiker.toggle(); toast(Spiker.on ? 'Spiker açık 🎙️' : 'Spiker bu telefonda kapalı'); render(); return; }
    if (b.classList.contains('reacttgl')) { const tray = $('#tray'); tray.hidden = !tray.hidden; return; }
    if (b.id === 'leavegame') {
      if (confirm('Oyundan çıkmak istiyor musun? Bir daha bu oyuna dönemezsin; diğerleri sensiz devam eder.')) send('leave');
      return;
    }
    if (b.id === 'quit') { session = null; S = null; store.del('takas.session'); location.hash = ''; render(); return; }
    if (d.tab) { rosterTab = d.tab; render(); return; }
    if (d.draft) {
      const m = me();
      draft = d.draft === 'max' ? purse() : d.draft === 'min' ? minBid(S.auction) : Math.max(minBid(S.auction), Math.min(purse(), draft + Number(d.draft)));
      render();
      return;
    }
    if (d.bid) { send('bid', { amount: Number(d.bid) }); return; }
    if (d.pick) { send('pick', { itemId: d.pick }); return; }
    if (d.seal != null) { send('seal', { amount: Number(d.seal) }); return; }
    if (d.ptab) { protTab = d.ptab; render(); return; }
    if (d.cap) {
      // Kaptan seçilince koruma sekmesine geçilir.
      capSel = d.cap; protTab = 'prot'; render(); window.scrollTo(0, 0);
      return;
    }
    if (d.prot) {
      if (protectSel.has(d.prot)) protectSel.delete(d.prot);
      else if (protectSel.size < S.protectCount) protectSel.add(d.prot);
      else toast(`En fazla ${S.protectCount} ${U().x}.`);
      render();
      return;
    }
    if (d.take) {
      const [pid, id] = d.take.split('|');
      tradeSel[pid] = tradeSel[pid]?.take === id ? null : { take: id, give: null };
      render();
      return;
    }
    if (d.give) { const [pid, id] = d.give.split('|'); tradeSel[pid].give = id; render(); return; }
    if (d.clear) { tradeSel[d.clear] = null; render(); return; }
    if (d.jk) {
      const [key, id] = d.jk.split('|');
      jokerSel[key] = jokerSel[key] === id ? null : id;
      render();
      return;
    }
    if (d.jgive) {
      const [key, id] = d.jgive.split('|');
      if (jokerSel[key]) jokerSel[key] = { ...jokerSel[key], give: jokerSel[key].give === id ? null : id };
      render();
      return;
    }
    if (d.act) {
      const t = d.act;
      if (t === 'protect') send('protect', { ids: [...protectSel], captain: capSel });
      else if (t === 'trade' && Object.entries(tradeSel).some(([k, v]) => k !== '_init' && v && v.take && !v.give)) toast(`Seçtiğin kaydın altından vereceğin ${U().u} seç ya da Vazgeç'e bas.`);
      else if (t === 'trade') send('trade', { list: Object.entries(tradeSel).filter(([k, v]) => k !== '_init' && v && v.take && v.give).map(([target, v]) => ({ target, take: v.take, give: v.give })) });
      else if (t === 'joker') {
        const picks = {};
        for (const k of S.myJokerHand || []) {
          const J = S.jokerInfo[k];
          const v = jokerSel[k];
          if (J.target === 'line') picks[k] = true;
          else if (J.target === 'steal') { if (v && v.take && v.give) picks[k] = v; else if (v && v.take) return toast(`Hırsız jokeri için vereceğin ${U().u} da seç.`); }
          else if (v) picks[k] = v;
        }
        send('joker', { picks });
      }
      else send(t);
    }
  });

  app.addEventListener('input', (e) => { if (e.target.id === 'pen') { penDraft = e.target.value; const s = $('#pensave'); if (s) s.textContent = 'Yaz'; } });

  app.addEventListener('change', (e) => {
    const js = e.target.dataset?.jsel;
    if (js) {
      const [target, id] = (e.target.value || '').split('|');
      const J = S.jokerInfo[js];
      jokerSel[js] = !id ? null : J.target === 'steal' ? { target, take: id, give: null } : { target, item: id };
      render();
      return;
    }
    if (e.target.id === 'lcat') send('settings', { categoryId: e.target.value });
    if (e.target.id === 'lmode') send('settings', { mode: e.target.value });
    if (e.target.id === 'budget') send('settings', { budget: Number(e.target.value) });
    if (e.target.id === 'bidtime') send('settings', { bidTime: Number(e.target.value) });
  });

  render();
})();
