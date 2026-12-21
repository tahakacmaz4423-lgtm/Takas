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

  // ---------- ses ve titreşim ----------
  // Sesler dosya değil, tarayıcıda üretilir (WebAudio). iPhone'da ses ilk dokunuştan sonra açılır.
  const Sound = (() => {
    let ctx = null;
    let on = store.get('takas.sound') !== false;
    const unlock = () => {
      if (!ctx) { try { ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch { return; } }
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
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
      get on() { return on; },
      toggle() { on = !on; store.set('takas.sound', on); unlock(); if (on) tone(880, 0.1, 'triangle'); },
      bid() { tone(760, 0.07, 'triangle'); },
      myBid() { tone(980, 0.08, 'triangle'); },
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
      reveal() { [392, 523, 659].forEach((f, i) => tone(f, 0.14, 'sine', 0.12, i * 0.07)); },
      win() { [523, 659, 784, 1046].forEach((f, i) => tone(f, i === 3 ? 0.5 : 0.16, 'triangle', 0.16, i * 0.14)); buzz([100, 60, 100, 60, 200]); },
    };
  })();

  // Bir önceki duruma göre olay sesleri
  function soundsFor(prev, st) {
    const a = st.auction;
    const pa = prev && prev.auction;
    if (st.phase !== prev?.phase) {
      if (st.phase === 'reveal') Sound.reveal();
      if (st.phase === 'final' && prev) confetti(st.scores?.[0]?.pid === st.me ? 90 : 40);
      if (st.phase === 'final' && st.scores?.[0]?.pid === st.me) Sound.win();
      else if (st.phase === 'final') Sound.reveal();
    }
    const d = st.draft;
    if (st.phase === 'draft' && d) {
      const pd = prev?.draft;
      if (pd && pd.n === d.n && pd.turn !== d.turn) Sound.bid();
      if (d.current === st.me && (!pd || pd.n !== d.n || pd.turn !== d.turn)) { Sound.myTurn(); }
      return;
    }
    if (!a || st.phase !== 'auction') return;
    if (!pa || pa.n !== a.n) { if (a.mode === 'sealed') Sound.sealed(); else if (a.mode === 'mystery') Sound.mystery(); return; }
    if (a.bids.length && a.high > pa.high && a.state === 'bidding') {
      if (a.bidder === st.me) Sound.myBid();
      else if (pa.bidder === st.me) Sound.outbid();
      else Sound.bid();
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
    try { soundsFor(prev, st); } catch {}
    if (S.phase !== lastPhase) { protectSel = new Set(); capSel = null; protTab = 'cap'; tradeSel = {}; jokerSel = {}; lastPhase = S.phase; window.scrollTo(0, 0); }
    render();
    syncSold(prev);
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
      }
    }
    if (S.phase === 'draft' && S.draft && prev.draft && S.draft.turn !== prev.draft.turn) $('.draftcard')?.animate([{ transform: 'scale(.96)' }, { transform: 'scale(1.02)' }, { transform: 'none' }], { duration: 320 });
  }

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
    const bids = a.reveal ? `<div class="sbids">📩 ${a.reveal.map((b) => `${esc(pl(b.pid)?.name)} ${b.amount ? '$' + b.amount : 'istemedi'}`).join(' · ')}${a.tie ? '<br>Eşitlik vardı, kura çekildi' : ''}</div>` : '';
    soldBox.style.setProperty('--w', w.color);
    soldBox.innerHTML = `<div class="sburst"></div><div class="scard"><div class="gavel">🔨</div>${face(a.item, 'photo mid')}
      <div class="sname">${esc(a.item.name)}</div><div class="sword">SATILDI!</div><div class="sprice">$${a.result.price}</div>
      <div class="swho">${dot(w)} ${mine ? 'Senin oldu!' : esc(w.name)}</div>${bids}</div>`;
    soldBox.hidden = false;
    clearTimeout(soldT);
    soldT = setTimeout(() => (soldBox.hidden = true), 2500);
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
  const initials = (n) => n.split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  // Fotoğraf yoksa ya da yüklenemezse baş harfler gösterilir.
  // Fotoğrafı olmayan kategorilerde (yaşam tarzı gibi) slotun simgesi gösterilir.
  const face = (it, cls = 'face') => {
    const icon = it.mystery ? '🎁' : slotOf(it.slot)?.icon;
    const ini = icon || initials(it.name);
    return `<span class="${cls}${icon && !it.image ? ' icon' : ''}${S.category.layout ? '' : ' obj'}" data-ini="${esc(ini)}">${it.image ? `<img src="${esc(it.image)}" alt="" loading="lazy" referrerpolicy="no-referrer" decoding="async">` : esc(ini)}</span>`;
  };
  const ready = () => S.players.filter((p) => !p.left).map((p) => `<span class="chip ${p.ready ? 'rdy' : 'wait'}">${dot(p)}${esc(p.name)} ${p.ready ? '✓' : '…'}</span>`).join('');

  // Kaptan bandı: kayıt hâlâ sahibindeyse gösterilir.
  const isCap = (id) => (S.phase === 'protect' ? id === capSel : false) || S.players.some((p) => p.captain === id && p.roster.some((r) => r.id === id));
  const CAP = '<span class="cap" title="kaptan">C</span>';

  function itemRow(it, { sel, dis, extra = '', boost = 0, attr = '', compact = false, below = '', stamp = '' } = {}) {
    return `<button class="li ${tier(it, boost)} ${sel ? 'sel' : ''} ${dis ? 'dis' : ''}" ${attr} ${dis ? 'disabled' : ''}>
      ${face(it)}
      <span class="nm">${esc(it.name)}${isCap(it.id) ? ` ${CAP}` : ''}<small><span class="pos sm">${esc(S.category.layout ? it.slot : slotOf(it.slot)?.label || it.slot)}</span> ${infoLine(it)}${extra}</small>${it.career && !compact ? `<small class="car">${esc(it.career)}</small>` : ''}${below ? `<small class="opp">${below}</small>` : ''}</span>
      ${stamp ? '<span class="rcol">' : ''}<span class="rt ${boost < 0 ? 'neg' : boost > 0 ? 'pos' : ''}">${rt(it, boost)}</span>${stamp ? `<span class="stamp ${stamp}">${STAMP[stamp]}</span></span>` : ''}</button>`;
  }

  function pitch(p) {
    const lay = S.category.layout;
    const used = {};
    const prot = new Set(p.protected || []);
    const cell = (key) => {
      const i = (used[key] = (used[key] || 0) + 1) - 1;
      const r = p.roster.filter((x) => x.slot === key)[i];
      if (!r) return `<div class="pc empty"><b>${esc(slotOf(key)?.label || key)}</b>&nbsp;</div>`;
      return `<div class="pc ${tier(r, r.boost)} ${prot.has(r.id) ? 'prot' : ''}">${isCap(r.id) ? CAP : ''}${face(r, 'face sm')}<b>${esc(short(r.name))}</b>
        <div class="r">${rt(r, r.boost)}${r.boost > 0 ? '<span class="boost">↑</span>' : r.boost < 0 ? '<span class="boost neg">↓</span>' : ''}${r.chem ? `<span class="chem" title="takım uyumu">+${r.chem}</span>` : ''}</div>$${r.price}${r.via === 'wheel' ? ' · çark' : r.via === 'trade' ? ' · takas' : r.via === 'joker' ? ' · joker' : ''}</div>`;
    };
    if (!lay) return `<div class="list">${p.roster.map((r) => itemRow(r, { boost: r.boost, extra: r.chem ? ` · <span class="chemtxt">uyum +${r.chem}</span>` : '' })).join('')}</div>`;
    return `<div class="pitch">${lay.map((row) => `<div class="prow">${row.map(cell).join('')}</div>`).join('')}</div>`;
  }

  function rosters() {
    if (!rosterTab || !pl(rosterTab)) rosterTab = S.me;
    const p = pl(rosterTab);
    const avgKnown = p.roster.filter((r) => r.rating != null);
    return `<div class="panel"><h3>Kadrolar</h3>
      <div class="tabs">${S.players.map((x) => `<button data-tab="${esc(x.id)}" class="${x.id === rosterTab ? 'on' : ''}">${dot(x)} ${esc(x.name)}${x.left ? ' (ayrıldı)' : ''}</button>`).join('')}</div>
      <p class="muted" style="margin:8px 0 0">${esc(p.name)}: ${p.roster.length}/${rosterSize()} ${U().x}${isDraft() ? "" : ` · kalan $${p.budget}`}${avgKnown.length ? ` · açıklanan ort. ${(avgKnown.reduce((s, r) => s + r.rating + (r.boost || 0), 0) / avgKnown.length).toFixed(1)}` : ''}${chemSum(p) ? ` · <span class="chemtxt">uyum +${chemSum(p)}</span>` : ''}</p>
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
    const after = !['auction', 'draft', 'reveal'].includes(S.phase);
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
    setTheme(c?.theme);
    for (const b of app.querySelectorAll('[data-home]')) b.classList.toggle('on', b.dataset.home === homeTab);
    for (const b of app.querySelectorAll('[data-pane]')) b.hidden = b.dataset.pane !== homeTab;
    for (const b of app.querySelectorAll('[data-cat]')) b.classList.toggle('on', b.dataset.cat === homeCat);
    const cards = (c?.sample || []).map((it) => `<span class="rcd${it.image ? '' : ' icon'}" data-ini="${esc(it.icon || initials(it.name))}">${it.image ? `<img src="${esc(it.image)}" alt="" referrerpolicy="no-referrer" decoding="async">` : esc(it.icon || initials(it.name))}</span>`).join('');
    // İki kopya arka arkaya: yarısı kayınca başa sarar, ek yeri görünmez.
    $('#reel').innerHTML = cards ? `<div class="reelin">${cards}${cards}</div>` : '';
  }

  function render() {
    if (!S) { syncReact(); return renderHome(); }
    setTheme(S.category.theme);
    const fn = { lobby: renderLobby, auction: renderAuction, draft: renderDraft, reveal: renderReveal, protect: renderProtect, trade: renderTrade, tradeResult: renderTradeResult, joker: renderJoker, jokerResult: renderJokerResult, final: renderFinal }[S.phase];
    app.innerHTML = fn();
    syncWheel();
    syncReact();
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
          <div class="cats">${cats.map((c) => `<button data-cat="${esc(c.id)}"><span>${THEME_ICON[c.theme] || '⚽'}</span><b>${esc(c.name)}</b>${c.size ? `<small>${c.size} kayıt</small>` : ''}</button>`).join('')}</div>
          <button id="create" class="primary wide bigbtn">Oda kur</button>
        </div>
        <div data-pane="join">
          <label for="code">Arkadaşının verdiği oda kodu</label>
          <input id="code" class="codein" maxlength="4" value="${esc(hashCode)}" placeholder="ABCD" autocomplete="off" autocapitalize="characters">
          <button id="join" class="gold wide bigbtn">Katıl</button>
        </div>
      </div>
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
    $('#create').onclick = busy($('#create'), (n, done) => socket.emit('create', { name: n, categoryId: homeCat, emoji: store.get('takas.emoji') }, done));
    if ($('#bots')) $('#bots').onclick = () => { const n = getName(); if (n) socket.emit('bots', { name: n, count: Number($('#botn').value) }, (r) => r.ok || toast(r.error)); };
    const joinBtn = $('#join');
    const doJoin = busy(joinBtn, (n, done) => socket.emit('join', { name: n, code: $('#code').value.trim(), emoji: store.get('takas.emoji') }, done));
    joinBtn.onclick = () => { if ($('#code').value.trim().length !== 4) return toast('4 harfli oda kodunu yaz.'); doJoin(); };
  }

  function renderLobby() {
    const link = inviteLink(S.code);
    const n = S.players.length;
    return `
      <div class="top"><span class="stagechip">${esc(S.category.name)}</span><div class="tools"><button class="leavebtn reacttgl" aria-label="Tepki gönder">😀</button><button class="ghost" data-act="leave" style="min-height:40px">Ayrıl</button></div></div>
      <div class="panel" style="text-align:center">
        <p class="muted" style="margin:0">Oda kodu</p>
        <div class="code">${esc(S.code)}</div>
        <p class="muted" style="font-size:14px;word-break:break-all">${link ? esc(link) : 'Arkadaşın bu sayfayı açıp bu kodu girsin.'}</p>
        <button class="gold" id="share">${link ? 'Davet linkini paylaş' : 'Kodu kopyala'}</button>
      </div>
      <div class="panel"><h3>Oyuncular (${n}/4)</h3>
        <div class="list">${S.players.map((p) => `<div class="li">${dot(p)}<span class="nm">${esc(p.name)}${p.id === S.hostId ? ' <span class="badge">oda sahibi</span>' : ''}${p.id === S.me ? ' <span class="badge ok">sen</span>' : ''}</span><small class="muted">${p.online ? 'bağlı' : 'çevrimdışı'}</small></div>`).join('')}</div>
        ${S.emojis ? `<p class="muted emolbl">Emojini seç</p><div class="emos">${S.emojis.map((e) => { const own = S.players.find((p) => p.emoji === e); return `<button data-emoji="${e}" class="${own?.id === S.me ? 'on' : ''}" ${own && own.id !== S.me ? 'disabled' : ''}>${e}</button>`; }).join('')}</div>` : ''}
      </div>
      <div class="panel"><h3>Ayarlar</h3>
        <label for="lcat">Kategori</label><select id="lcat" ${isHost() ? '' : 'disabled'} style="margin-bottom:8px">${(categories.some((c) => c.id === S.category.id) ? categories : [...categories, { id: S.category.id, name: S.category.name }]).map((c) => `<option ${c.id === S.category.id ? 'selected' : ''} value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}</select>
        <label for="lmode">Oyun modu</label><select id="lmode" ${isHost() ? '' : 'disabled'} style="margin-bottom:8px">${[['auction', '💰 Açık artırma'], ['draft', '🔁 Draft (sırayla seçim)']].map(([v, t]) => `<option ${v === (S.settings.mode || 'auction') ? 'selected' : ''} value="${v}">${t}</option>`).join('')}</select>
        <div class="grid2">
          <div ${isDraft() ? 'hidden' : ''}><label for="budget">Kişi başı bütçe</label><select id="budget" ${isHost() ? '' : 'disabled'}>${[50, 100, 150, 200].map((v) => `<option ${v === S.settings.budget ? 'selected' : ''} value="${v}">$${v}</option>`).join('')}</select></div>
          <div><label for="bidtime">${isDraft() ? 'Seçim süresi' : 'Teklif süresi'}</label><select id="bidtime" ${isHost() ? '' : 'disabled'}>${[6, 8, 10, 15, 20].map((v) => `<option ${v === S.settings.bidTime ? 'selected' : ''} value="${v}">${isDraft() ? v + 10 : v} sn</option>`).join('')}</select></div>
        </div>
      </div>
      ${seasonTable()}
      <details class="panel rulesbox"><summary><h3>📖 Kurallar</h3><small class="muted">dokun, aç</small></summary><ul class="rules">
        <li>${esc(SW().x[0].toLocaleUpperCase('tr') + SW().x.slice(1))} ${esc(SW().x)} gidilir: ${S.category.slots.map((s) => `${esc(s.label)} ${s.count}`).join(', ')}.</li>
        ${isDraft() ? `<li>🔁 <b>Draft</b>: Her ${SW().de} önüne birkaç ${U().x} çıkar, sırayla birer tane seçersiniz. Sıra yılan gibi döner (1-2-3, sonra 3-2-1) ve her ${SW().de} başlayan kişi değişir.</li>
        <li>${esc(S.category.ratingLabel || 'Reyting')} o ${SW().x} bitince açıklanır. Süren biterse senin yerine rastgele seçilir.</li>` : `<li>Rastgele bir ${U().x} açık artırmaya çıkar. ${esc(S.category.ratingLabel || 'Reyting')} o ${SW().x} bitince açıklanır.</li>
        <li>📩 Ara sıra <b>kapalı zarf</b> turu gelir: herkes bir kez gizli teklif yazar, en yüksek teklif kazanır.</li>
        <li>🎁 Ara sıra <b>gizli kutu</b> gelir: ne olduğu satılınca belli olur.</li>
        <li>Her ${SW().de}, o ${SW().nin} ${U().x} sayısı kadar pas hakkın var${(() => { const two = S.category.slots.find((s) => s.count > 1); return two ? ` (${esc(two.label.toLocaleLowerCase('tr'))} için ${two.count})` : ''; })()}.</li>
        <li>Kimse teklif vermezse: pas hakkı kalmayıp “istemiyorum” diyenler arasında çark çevrilir, ${U().x} bedavaya ona gider.</li>`}
        <li>Kadrolar (${rosterSize()}) dolunca herkes ${Math.min(n, 5)} ${U().sunu} gizlice korur, sonra her rakipten aynı ${SW().de} bir ${U().x} takas etmeye çalışır. Korunan ${U().u} istersen hakkın yanar.</li>
        <li>${CAP} <b>Kaptan</b>: korumadan önce bir kaptan seçersin, ortalamada iki kez sayılır. Kaptanlar takasta herkese açılır; takasla ya da hırsızla giderse bonusun da gider.</li>
        <li>En son jokerler: herkese rastgele 2 joker gelir (+10 ${RL()}, ücretsiz iade, sabotaj −8, hırsız${S.category.layout ? ', hat güçlendirme' : ''}).</li>
        <li>Oyun sırasında üstteki "Oyundan çık" ile ayrılabilirsin; diğerleri sensiz devam eder.</li>
        <li>🧪 <b>Uyum</b>: ${[S.category.chem?.[0] && `aynı ${esc(S.category.chem[0])}: 2 ${U().x} +1, 3+ ${U().x} +2`, S.category.chem?.[1] && `aynı ${esc(S.category.chem[1])}: 3 ${U().x} +1, 4+ ${U().x} +2`].filter(Boolean).join('; ')} (${U().x} başına en fazla +3).</li>
        <li>En yüksek ortalama (${RL()} + uyum, kaptan iki kez) kazanır. Aynı odada oynanan oyunlar 🏆 sezon tablosuna işlenir.</li></ul></details>
      ${isHost() ? `<button class="primary wide bigbtn" data-act="start" ${n < 2 ? 'disabled' : ''}>${n < 2 ? 'En az 2 kişi gerekli' : 'Oyunu başlat'}</button>` : '<p class="muted" style="text-align:center">Oda sahibinin başlatması bekleniyor…</p>'}`;
  }

  function header(extra = '') {
    const m = me();
    const passes = S.passes[S.me];
    return `<div class="hdr"><div class="top"><div><div class="stagechip">${extra}</div><div class="tools"><small class="muted roomcode">#${esc(S.code)}</small><button class="leavebtn" id="sound" aria-label="Ses">${Sound.on ? '🔊' : '🔇'}</button><button class="leavebtn reacttgl" aria-label="Tepki gönder">😀</button><button class="leavebtn" id="leavegame">Çık</button></div></div>
      <div class="stats">${isDraft() ? "" : `<div class="stat"><b>$${m.budget}</b><small>bütçe</small></div>`}${S.phase === 'auction' ? `<div class="stat"><b>${passes ?? 0}</b><small>pas</small></div>` : ''}<div class="stat"><b>${m.roster.length}/${rosterSize()}</b><small>kadro</small></div></div></div>${steps()}</div>`;
  }

  function renderAuction() {
    const a = S.auction;
    const slot = curSlot();
    const m = me();
    const myNeed = slot.count - m.roster.filter((r) => r.slot === slot.key).length;
    if (!a) return header(esc(slot.label)) + '<p>Hazırlanıyor…</p>';
    if (lastAuction !== a.n) { lastAuction = a.n; draft = 1; }
    if (draft <= a.high) draft = a.high + 1;
    if (draft > m.budget) draft = m.budget;
    const st = a.status[S.me];
    const leader = a.bidder && pl(a.bidder);
    const passes = S.passes[S.me] || 0;
    const chipText = { in: '', passed: 'pas', withdrew: 'çekildi', refused: 'istemiyor' };
    const sealed = a.mode === 'sealed';
    const chips = S.players.filter((p) => !p.left).map((p) => {
      const s = a.status[p.id];
      if (!s) return `<span class="chip out">${dot(p)}${esc(p.name)} · tamam</span>`;
      if (sealed && a.state === 'bidding') return `<span class="chip ${a.sealedIn.includes(p.id) ? 'lead' : ''}">${dot(p)}${esc(p.name)} · ${a.sealedIn.includes(p.id) ? 'zarf ✓' : 'yazıyor…'}</span>`;
      if (a.bidder === p.id) return `<span class="chip lead">${dot(p)}${esc(p.name)} · $${a.high}</span>`;
      return `<span class="chip ${s === 'in' ? '' : 'out'}">${dot(p)}${esc(p.name)}${chipText[s] ? ' · ' + chipText[s] : ''}</span>`;
    }).join('');

    let banner = '';
    if (a.state === 'sold') banner = `<div class="banner sold">${sealed ? 'ZARF ' : ''}SATILDI · ${esc(pl(a.result.pid)?.name)} · $${a.result.price}${a.tie ? ' (eşitlik, kura)' : ''}</div>`;
    else if (a.state === 'discarded') banner = `<div class="banner gone">Kimse istemedi, ${U().x} geri gitti</div>`;
    else if (a.state === 'wheel' || a.state === 'given') banner = `<div class="banner gone">Çark: ${a.state === 'given' ? esc(pl(a.result.pid).name) + ' aldı (bedava)' : 'dönüyor…'}</div>`;

    let controls = '';
    if (a.state === 'bidding' && sealed) {
      if (!st) controls = `<p class="muted" style="text-align:center">Bu ${SW().yi} tamamladın, diğerlerini izliyorsun.</p>`;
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
    } else if (a.state === 'bidding') {
      if (!st) controls = `<p class="muted" style="text-align:center">Bu ${SW().yi} tamamladın, diğerlerini izliyorsun.</p>`;
      else if (st !== 'in') controls = `<p class="muted" style="text-align:center">Bu ${U().dan} çekildin.</p>`;
      else if (a.bidder === S.me) controls = `<div class="banner sold">En yüksek teklif sende: $${a.high}</div>`;
      else {
        const canBid = m.budget > a.high;
        const passLabel = a.high > 0 ? 'Çekil' : passes > 0 ? `Pas geç (${passes} hakkın var)` : 'İstemiyorum (pas hakkın yok, çarka girersin)';
        controls = `<div class="controls">
          ${canBid ? `${amountPad()}
          <div class="bidrow"><button class="primary bigbtn" data-bid="${draft}">Teklif ver: $${draft}</button><button class="gold bigbtn quick" data-bid="${a.high + 1}"><small>Hızlı</small>$${a.high + 1}</button></div>` : '<p class="muted" style="text-align:center">Bütçen bu teklifi geçmeye yetmiyor.</p>'}
          <button class="ghost" data-act="pass">${passLabel}</button></div>`;
      }
    }
    const reveal = a.reveal ? `<div class="feed">📩 Zarflar: ${a.reveal.map((b) => `${esc(pl(b.pid)?.name)} ${b.amount ? '$' + b.amount : 'istemedi'}`).join(' · ')}</div>` : '';
    const feed = reveal || (sealed) ? reveal : a.bids.length ? `<div class="feed">${a.bids.slice().reverse().map((b) => `${esc(pl(b.pid)?.name)} $${b.amount}`).join(' · ')}</div>` : '';

    return `${header(`${esc(slot.label)} <small class="muted">· ${myNeed > 0 ? `${myNeed} eksik` : 'tamam'}</small>`)}
      <div class="card auc">
        <div class="cardtop">
          ${face(a.item, 'photo')}
          <div><span class="pos">${esc(slot.label)}</span>${sealed ? ' <span class="pos sealedtag">📩 KAPALI ZARF</span>' : ''}${a.mode === 'mystery' ? ' <span class="pos mysterytag">🎁 GİZLİ KUTU</span>' : ''}
          <div class="name">${esc(a.item.name)}</div>
          <div class="info">${a.item.mystery ? `Ne olduğu satılınca belli olur. 95'lik de çıkabilir, en kötüsü de!` : infoLine(a.item)}</div></div>
        </div>
        ${chemHint(a.item)}
        <div class="bidline"><div><small style="color:var(--muted)">${sealed && a.state === 'bidding' ? 'Teklifler gizli' : leader ? esc(leader.name) : 'Henüz teklif yok'}</small><div class="num">${sealed && a.state === 'bidding' ? '📩' : '$' + a.high}</div></div></div>
        <div class="rating">${rt(a.item)}${S.dev?.cur ? `<i class="dv">${S.dev.cur.rating}</i>` : ''}</div>
        ${a.state === 'bidding' ? '<div class="timer"><i id="tbar"></i></div>' : ''}
        ${devLine(a.item.mystery)}
        ${banner}
      </div>
      <div class="chips">${chips}</div>
      ${feed}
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
          const st = stampOf(r.item.rating, r.price, r.type);
          const d = k++;
          plan.push({ d, st, good: r.item.rating >= 85 });
          return `<div class="flip ${anim ? 'anim' : ''}" style="--d:${d}">${itemRow(r.item, { extra: ` · ${r.type === 'wheel' ? 'çarktan bedava' : r.type === 'draft' ? `${r.pick}. seçim${r.auto ? ' (süre doldu)' : ''}` : '$' + r.price}`, stamp: st })}</div>`;
        })
        .join('') || '<p class="muted">—</p>'}</div></div>`;
    }).join('');
    if (anim) for (const x of plan) setTimeout(() => { if (S?.phase === 'reveal') (x.st ? Sound.stamp(x.st === 'bargain') : Sound.flip(x.good)); }, 250 + x.d * 450 + (x.st ? 250 : 0));
    const gone = res.filter((r) => r.type === 'discarded');
    return `${header(esc(slot.label) + ' bitti')}
      <h2>${esc(slot.label)}: ${plural(RL())} açıklandı</h2>${devLine()}
      ${byPlayer}
      ${gone.length ? `<div class="panel"><h3>Kimsenin almadıkları</h3><div class="list">${gone.map((r) => itemRow(r.item)).join('')}</div></div>` : ''}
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
      if (j.type === 'boost') return `<div class="panel" style="margin:8px 0"><p>${pname(j.pid)} <span class="badge ok">+${j.amount} ${RL()}</span></p>${itemRow(j.item, { boost: j.amount, compact: true })}</div>`;
      if (j.type === 'sabotage') return `<div class="panel" style="margin:8px 0"><p>${pname(j.pid)} <span class="badge burn">Sabotaj ${j.amount}</span> → ${pname(j.target)}</p>${itemRow(j.item, { boost: j.amount, compact: true })}</div>`;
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

  function renderFinal() {
    const sc = S.scores;
    return `${header('Final')}
      <div class="champ"><div class="crown">👑</div><h2>${esc(pl(sc[0].pid).name)} kazandı${sc[0].pid === S.me ? '!' : ''}</h2>${sc[0].pid === S.me ? '<small>Tebrikler, kupa senin 🏆</small>' : ''}</div>
      ${sc.map((s, i) => `<div class="score ${i === 0 ? 'first' : ''}"><span class="place">${i + 1}</span><div>${pname(s.pid)}<br><small>${RL()} ${s.base.toFixed(1)}${s.chem ? ` + uyum ${s.chem.toFixed(1)}` : ''}${s.cap ? ` ${s.cap > 0 ? '+' : '−'} kaptan ${Math.abs(s.cap).toFixed(1)}` : s.cap === null ? ' · kaptansız' : ''}${isDraft() ? "" : ` · harcanan $${s.spent} · kalan $${s.budget}`}</small></div><span class="avg">${s.avg.toFixed(1)}</span></div>`).join('')}
      ${S.awards?.length ? `<div class="panel"><h3>🏆 Ödül töreni</h3>${S.awards.map((w, i) => `<div class="award" style="--d:${i}"><span class="aicon">${w.icon}</span><div><b>${esc(w.title)}</b> · ${pname(w.pid)}<br><small>${esc(w.text)}</small></div></div>`).join('')}</div>` : ''}
      ${S.cards?.length ? `<div class="panel"><h3>${{ kalem: '📖 Hayat hikâyeleri', araba: '📋 Garaj karneleri', 'rapçi': '🎤 Ekip karneleri' }[S.category.unit] || '📋 Takım karneleri'}</h3>${S.cards.map((c) => `<div class="rcard"><div class="rtitle">${pname(c.pid)} <span class="rt-t">${esc(c.title)}</span></div>${c.lines.map((l) => `<div class="rline">${esc(l)}</div>`).join('')}</div>`).join('')}</div>` : ''}
      ${seasonTable()}
      ${isHost() ? '<button class="primary wide bigbtn" data-act="restart">Yeni oyun (aynı oda)</button>' : '<p class="muted" style="text-align:center">Yeni oyunu oda sahibi başlatabilir.</p>'}
      <div class="sp"></div><button class="ghost wide" id="quit">Odadan çık</button>
      ${rosters()}`;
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
    const show = !!S && !me()?.left;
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
      return `<span style="transform:rotate(${ang}deg) translateY(calc(min(78vw, 340px) * -.29)) rotate(${-ang}deg)"><i>${p.emoji ? `<b>${esc(p.emoji)}</b>` : ''}${esc(p.name)}</i></span>`;
    }).join('');
    const wi = c.findIndex((p) => p.id === winner.id);
    const target = 360 * 6 - ((wi + 0.5) * seg) + (Math.random() - 0.5) * seg * 0.6;
    ov.innerHTML = `<div>${face(a.item, 'photo mid')}<h2>Çarkıfelek</h2><p>${esc(a.item.name)} kimseye gitmedi. Pas hakkı bitenler arasında çevriliyor…</p>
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
    if (bar && S && S.phase === 'draft' && S.draft && !S.draft.done) {
      const left = S.draft.deadline - (Date.now() + offset);
      bar.style.transform = `scaleX(${Math.max(0, Math.min(1, left / (S.settings.bidTime * 1000 + 10000)))})`;
      bar.style.background = left < 3000 ? 'var(--danger)' : '';
      const sec = Math.ceil(left / 1000);
      const key = `d${S.draft.n}-${S.draft.turn}-${sec}`;
      if (sec >= 1 && sec <= 3 && key !== lastTick && S.draft.current === S.me) { lastTick = key; Sound.tick(sec === 1); }
      hurry(bar, left, key);
    } else if (bar && S && S.auction && S.auction.state === 'bidding') {
      const left = S.auction.deadline - (Date.now() + offset);
      const full = S.auction.bids.length ? S.settings.bidTime * 1000 : S.settings.bidTime * 1000 + 6000;
      bar.style.transform = `scaleX(${Math.max(0, Math.min(1, left / full))})`;
      bar.style.background = left < 3000 ? 'var(--danger)' : '';
      // Son 3 saniye: her saniye "tık" (sadece hâlâ teklif verebilenlere)
      const sec = Math.ceil(left / 1000);
      const key = `${S.auction.n}-${S.auction.high}-${sec}`;
      if (sec >= 1 && sec <= 3 && key !== lastTick && S.auction.status[S.me] === 'in') { lastTick = key; Sound.tick(sec === 1); }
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
    if (d.cat) { if (homeCat !== d.cat) { homeCat = d.cat; syncHome(); } return; }
    if (d.help) { helpFor = helpFor === S.phase ? null : S.phase; render(); return; }
    if (d.emoji) { send('emoji', { emoji: d.emoji }).then((ok) => { if (ok) store.set('takas.emoji', d.emoji); }); return; }
    if (d.rival) { tradeTab = d.rival; render(); return; }
    if (b.id === 'sound') { Sound.toggle(); render(); return; }
    if (b.classList.contains('reacttgl')) { const tray = $('#tray'); tray.hidden = !tray.hidden; return; }
    if (b.id === 'leavegame') {
      if (confirm('Oyundan çıkmak istiyor musun? Bir daha bu oyuna dönemezsin; diğerleri sensiz devam eder.')) send('leave');
      return;
    }
    if (b.id === 'quit') { session = null; S = null; store.del('takas.session'); location.hash = ''; render(); return; }
    if (d.tab) { rosterTab = d.tab; render(); return; }
    if (d.draft) {
      const m = me();
      draft = d.draft === 'max' ? m.budget : d.draft === 'min' ? S.auction.high + 1 : Math.max(S.auction.high + 1, Math.min(m.budget, draft + Number(d.draft)));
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
