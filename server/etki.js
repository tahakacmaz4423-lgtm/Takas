// Kart etkileşimleri: rakibi hedef alan her saldırı buradan ve hep aynı sırayla geçer.
//   1 hedef uygun mu (tur sınırı ve nefes hakkı dahil)  2 İftira  3 Kalkan ya da Ayna  4 gerçek etki  5 gizli olay kaydı
// Oyuncuya özel görünüm game.js içindeki cardView'dadır.
//
// Sınır ve nefes kuralları:
//  - Bir mevki turunda aynı kişiye en fazla LIMIT doğrudan saldırı yapılır. Tutan, Kalkan'ın engellediği ve Ayna'nın
//    çevirdiği saldırı hedefin hanesine 1 yazılır. Ayna'dan dönen saldırı ayrıca döndüğü kişiye de 1 yazılır.
//    Boşa giden Sen al (parası yetmeyen) ve bombanın elden ele geçişleri sayılmaz.
//  - Sustur, Körebe ya da Kırmızı kartın etkisini gerçekten yaşayan, girebileceği sonraki oyuncu ihalesinde bu üçünden korunur.
//    Engellenen saldırı nefes hakkı vermez; Ayna'dan dönen, isabet ettiği kişiye verir.
//  - İftira, sahte iz ya da ad gerçekten göründüğünde harcanır: Kalkan tutarsa ya da saldırı iptal olursa bekler.
//  - Dönen saldırı yeniden Kalkan ya da Ayna aramaz; döndüğü kişi uygun hedef değilse iptal olur.
const LIMIT = 2;
const BREATH = ['mute', 'blind', 'redcard', 'tribute']; // Haraç (masa.js) nefes hakkı vermez ama hakkı olandan istenemez
const GUARDS = ['shield', 'mirror'];
const STEAL_MS = 6000;
// Kaç ihale sonra patlar, kaç puan. react: bombayı yeni alanın onu elinde tutmuş olması gereken süre (ihalenin ya da fitilin kalanı değil);
// teklif süresinin yarısını geçmez, yoksa 6 saniyelik hızlı ihalede her atış geç sayılırdı.
const BOMB = { min: 2, max: 4, points: -7, react: 5000 };

module.exports = (g) => {
  const { CARD, fail, rnd, shuffle } = g;
  const who = (room, id) => g.player(room, id);
  const hitsOf = (room, id) => room.stage?.hits?.[id] || 0;
  const count = (room, id, n = 1) => { room.stage.hits = { ...room.stage.hits, [id]: hitsOf(room, id) + n }; };
  const drop = (o, k) => { const c = { ...o }; delete c[k]; return c; };

  // Kırmızı kart gelecekte bir ihalede gerçekten işleyebilir mi: hedefin başka bir rakiple birlikte gireceği ihale kalmalı.
  function canBan(room, id) {
    const p = who(room, id);
    const rest = g.active(room).filter((x) => x.id !== id);
    return g.cat(room).slots.slice(room.stageIndex).some((s, i) => {
      const [mine, others] = [Math.max(0, g.need(room, p, s)), rest.reduce((n, x) => n + Math.max(0, g.need(room, x, s)), 0)];
      return mine > 0 && others > 0 && (i > 0 || mine + others >= 3);
    });
  }
  // Teklifin yeni sahibi olabilecek parası var mı: Yazı tura sınırı da sayılır. real: gerçek para (yansımada).
  const force = (room, a, id, viewer, real) => (real ? g.capOf(a, who(room, id)) : g.capOf(a, who(room, id), g.shownBudget(room, who(room, id), viewer)));
  const forceBid = (a) => g.shownHigh(a, null) + CARD.force;

  // Her saldırının kendi şartı. viewer: bakan oyuncu; null ise herkesin gördüğü hal (yansıma kararı da buna göre verilir, gizli bilgi sızmaz).
  const seat = (a, id, viewer) => {
    const st = a.status[id] && g.shownStatus(a, id, viewer);
    return st === 'in' ? null : st === 'muted' ? 'Zaten susturuldu' : 'Bu ihalede yok';
  };
  const WHY = {
    mute: (room, a, id, by, viewer) => seat(a, id, viewer) || (a.bidder === id ? 'Önde olan susturulamaz' : a.sealed?.[id] != null ? 'Zarfını verdi, susturulamaz' : null),
    blind: (room, a, id, by, viewer) => seat(a, id, viewer) || (a.blind?.includes(id) ? 'Gözü zaten bağlı' : null),
    redcard: (room, a, id) => (room.banned?.includes(id) ? 'Cezası zaten bekliyor' : !canBan(room, id) ? 'Gireceği ihale kalmadı' : null),
    force: (room, a, id, by, viewer) => seat(a, id, viewer) || (a.bidder === id ? 'Zaten önde' : force(room, a, id, viewer, viewer === null) < forceBid(a) ? 'Parası yetmiyor' : null),
    grabcard: (room, a, id, by) => (g.loot(room, who(room, by), id).length ? null : 'Alınacak kartı yok'),
    bomb: (room, a, id) => (g.isOn(room, who(room, id)) ? null : 'Bağlantısı yok'),
  };
  const isAttack = (key) => !!WHY[key];
  // Nefes hakkı: bu ihalede korunan ya da etkisini yeni yaşamış olan (Kırmızı kart sıradaki ihaleye işler).
  // Susturulmuş görünen de korunuyor görünür, yoksa numarası anlaşılırdı.
  const fakeMuted = (a, id, viewer) => id !== viewer && g.live(a) && a.fakePass?.[id] === 'muted';
  const breath = (room, a, key, id, viewer) => BREATH.includes(key) && (!!a.breath?.includes(id) || (key === 'redcard' && (!!room.breath?.[id] || fakeMuted(a, id, viewer))));
  function why(room, key, id, by, viewer = by) {
    const a = room.auction;
    const p = who(room, id);
    if (!p || p.left || id === by) return 'Bu kişi seçilemez';
    return WHY[key](room, a, id, by, viewer) || worn(room, key, id, viewer);
  }
  // Bu kişi şu an korunuyor mu: nefes hakkı ya da tur sınırı.
  const worn = (room, key, id, viewer) => (breath(room, room.auction, key, id, viewer) ? 'Nefes hakkı var' : null)
    || (hitsOf(room, id) + fakeMuted(room.auction, id, viewer) >= LIMIT ? `Bu turda ${LIMIT} saldırı yedi` : null);
  // Kartı kullanmadan önce gösterilen liste: seçilebilenler ve seçilemeyenlerin sebebi.
  const rivals = (room, p) => g.active(room).filter((x) => x.id !== p.id);
  const targets = (room, p, key) => rivals(room, p).filter((x) => !why(room, key, x.id, p.id)).map((x) => x.id);
  const barred = (room, p, key) => rivals(room, p).map((x) => ({ id: x.id, why: why(room, key, x.id, p.id) })).filter((x) => x.why);

  // ---------- gerçek etkiler ----------
  // by: etkinin sahibi (yansımada Ayna'yı kuran), id: isabet eden. rec: masadaki kart kaydı, ev: gizli olay.
  const APPLY = {
    mute(room, a, by, id) {
      a.muted = [...(a.muted || []), id];
      // Ters artırmada gizlice pas geçmiş olabilir: pası geçerli kalır, kart boşa gider ama belli edilmez.
      if (a.status[id] === 'in') a.status[id] = 'muted';
      if (a.mode === 'sealed') g.sealedDone(room); else g.checkResolve(room);
    },
    blind(room, a, by, id) { a.blind = [...(a.blind || []), id]; },
    redcard(room, a, by, id) { room.banned = [...(room.banned || []), id]; },
    force(room, a, by, id, rec) {
      const amount = forceBid(a);
      if (g.capOf(a, who(room, id)) < amount) { rec.dud = true; return; } // görünen parası yalandı: kart yanar, bunu sadece yapan anlar
      g.placeBid(room, id, amount, { forced: true });
    },
    grabcard(room, a, by, id, rec) {
      const opts = shuffle(g.loot(room, who(room, by), id)).slice(0, 2);
      a.steal = { by, from: id, opts, rec: a.cards.indexOf(rec), until: Date.now() + STEAL_MS / g.SPEED };
      // Seçecek bir şey yoksa ya da Ayna çevirdiyse beklenmez.
      if (opts.length < 2 || rec.end || who(room, by).bot) return finishSteal(room);
      rec.wait = true;
      g.later(room, 'çal', STEAL_MS, () => finishSteal(room));
    },
  };
  // Seçim yapıldı, süre doldu ya da ihale bitti: ilk uygun kart geçer. Bu arada kart harcandıysa sıradaki uygun olan.
  function finishSteal(room, key) {
    const a = room.auction;
    const s = a?.steal;
    if (!s) return;
    delete a.steal;
    const rec = a.cards[s.rec];
    delete rec.wait;
    const [thief, owner] = [who(room, s.by), who(room, s.from)];
    const free = thief && owner && !thief.left ? g.loot(room, thief, s.from) : [];
    const got = [key, ...s.opts, ...free].find((k) => k && free.includes(k));
    const ev = room.log?.findLast((x) => x.key === 'grabcard' && x.n === a.n && !x.stole && [x.by, x.target].includes(s.by));
    if (!got) { rec.dud = true; if (ev) ev.dud = true; return; }
    g.lost(room, s.from, got);
    room.cards = { ...room.cards, [s.from]: g.cardsOf(room, s.from).filter((k) => k !== got), [s.by]: [...g.cardsOf(room, s.by), got] };
    a.stole = { ...a.stole, [s.by]: got };
    a.lost = { ...a.lost, [s.from]: got };
    if (ev) ev.stole = got;
  }

  // Kartlar bu sırada el değiştirdiyse (Ortalığı karıştır) seçenekler hâlâ rakipte olanlara iner; seçim kalmadıysa biter.
  function reopenSteal(room) {
    const s = room.auction?.steal;
    if (!s) return;
    const free = g.loot(room, who(room, s.by), s.from);
    s.opts = s.opts.filter((k) => free.includes(k));
    if (s.opts.length < 2) finishSteal(room);
  }

  // ---------- saldırı ----------
  // Kartı oynayan p, seçtiği target. rec a.cards'a eklenmiş kayıt, ev gizli olay, print parmak izi. Uygun olmayan hedef game.js'te reddedilir.
  // Dönen: İftira gerçekten göründü mü.
  function strike(room, p, key, target, rec, ev, print) {
    const a = room.auction;
    const guard = room.guards?.[target];
    count(room, target);
    ev.hit = target;
    if (guard) {
      room.guards = drop(room.guards, target); // tetiklenmesi sahibinin kart hakkından düşmez
      if ('print' in rec) rec.print = null;
      const framed = !!print?.framed;
      Object.assign(ev, { print: null, framed: false, hit: null, end: guard });
      rec.end = guard;
      if (key === 'bomb') { throwBomb(room, p.id, target, true); return false; } // bomba atanın elinde kalır
      if (guard === 'shield') return false;
      const back = framed ? print.pid : p.id;
      if (why(room, key, back, target, null)) { rec.end = ev.end = 'cancel'; return false; }
      rec.back = ev.hit = back;
      count(room, back);
      effect(room, key, target, back, rec);
      return framed;
    }
    if (key === 'bomb') { ev.hit = null; throwBomb(room, p.id, target); return false; } // kime işlediği patlayınca belli olur
    effect(room, key, p.id, target, rec);
    if (rec.dud) { count(room, target, -1); ev.dud = true; ev.hit = null; return false; }
    return !!print?.framed;
  }
  function effect(room, key, by, id, rec) {
    const a = room.auction;
    if (key === 'mute' || key === 'blind') room.breath = { ...room.breath, [id]: true };
    APPLY[key](room, a, by, id, rec);
  }

  // Yeni oyuncu ihalesi: cezalılar dışarıda kalır (başka giren yoksa ceza bekler), nefes hakkı olanlar bu ihalede korunur.
  function seats(room, all, n) {
    const rest = all.filter((p) => !room.banned?.includes(p.id));
    const eligible = rest.length ? rest : all;
    const banned = all.filter((p) => !eligible.includes(p)).map((p) => p.id);
    for (const id of banned) {
      const e = room.log?.find((x) => x.key === 'redcard' && (x.hit ?? x.target) === id && !x.out);
      if (e) e.out = { n };
      room.breath = { ...room.breath, [id]: true };
    }
    if (banned.length) room.banned = room.banned.filter((id) => !banned.includes(id));
    const breath = eligible.filter((p) => room.breath?.[p.id]).map((p) => p.id);
    for (const id of breath) room.breath = drop(room.breath, id);
    return { eligible, banned, breath };
  }

  // ---------- elden ele bomba ----------
  // room.bomb: { by: başlatan, holder: tutan, from: son gönderen, left: kaç ihale sonra patlayacağı (hiçbir ekrana gitmez), at, sent: { kişi: attığı ihale }, path }
  // room.boom: herkese duyurulan son olay { id, type: 'throw' | 'guard' | 'boom' | 'fizz', from, to, item }.
  const tell = (room, e) => { room.boom = { id: (room.boom?.id || 0) + 1, ...e }; };
  const spots = (room) => g.active(room).reduce((n, p) => n + g.cat(room).slots.reduce((t, s) => t + Math.max(0, g.need(room, p, s)), 0), 0); // oyunda kalan ihale sayısı (en az)
  function throwBomb(room, by, to, held) {
    const n = room.auction.n;
    room.bomb = { by, holder: held ? by : to, from: held ? null : by, left: BOMB.min + rnd(BOMB.max - BOMB.min + 1), at: Date.now(), sent: { [by]: n }, path: held ? [by] : [by, to] };
    tell(room, { type: held ? 'guard' : 'throw', from: by, to });
  }
  // Bomba paniği: bombayı kimse atmadı, masaya düştü. Fitili kısadır.
  function dropBomb(room) {
    const to = shuffle(g.active(room).filter((p) => g.isOn(room, p)))[0];
    room.bomb = { by: null, holder: to.id, from: null, left: BOMB.min + rnd(2), at: Date.now(), sent: {}, path: [to.id] };
    tell(room, { type: 'drop', to: to.id });
    return to;
  }
  // Tutan kime atabilir. Son gönderene geri atılmaz; iki kişi kaldıysa atılır (yoksa hiç gitmezdi).
  function passWhy(room, p, x) {
    if (room.bomb.from === x.id && g.active(room).length > 2) return 'Bombayı sana o attı';
    return g.isOn(room, x) ? null : 'Bağlantısı yok';
  }
  function passes(room, p) {
    const b = room.bomb;
    if (!b || b.holder !== p.id) return null;
    const a = room.auction;
    const list = rivals(room, p).map((x) => ({ id: x.id, why: passWhy(room, p, x) }));
    const targets = list.filter((x) => !x.why).map((x) => x.id);
    const block = room.phase !== 'auction' || !g.live(a) || a.lot ? 'Oyuncu ihalesi sürerken atılır.' : b.sent[p.id] === a.n ? 'Bu ihalede attın. Sıradakinde yine atabilirsin.' : !targets.length ? 'Şu an atabileceğin kimse yok.' : null;
    return { targets, barred: list.filter((x) => x.why), block, react: reactMs(room) };
  }
  function passBomb(room, p, to) {
    const s = passes(room, p);
    if (!s) fail('Bomba sende değil.');
    if (s.block) fail(s.block);
    const no = s.barred.find((x) => x.id === to);
    if (no) fail(`${who(room, to).name}: ${no.why}.`);
    if (!s.targets.includes(to)) fail('Bir rakip seç.');
    const b = room.bomb;
    b.sent = { ...b.sent, [p.id]: room.auction.n };
    if (room.guards?.[to]) { room.guards = drop(room.guards, to); return tell(room, { type: 'guard', from: p.id, to }); }
    Object.assign(b, { holder: to, from: p.id, at: Date.now(), busy: 0, path: [...b.path, to] });
    tell(room, { type: 'throw', from: p.id, to });
  }
  const reactMs = (room) => Math.min(BOMB.react, room.settings.bidTime * 500);
  const fizz = (room, to = null) => { if (room.bomb) { room.bomb = null; tell(room, { type: 'fizz', to }); } };
  // Her oyuncu ihalesi bitince bir kez: süre dolduysa ya da oyunun son ihalesi bittiyse bomba patlar.
  function tick(room) {
    const a = room.auction;
    const b = room.bomb;
    if (!a || a.lot || a.ticked) return;
    a.ticked = true;
    if (!b) return;
    const last = !spots(room);
    if (--b.left > 0 && !last) return;
    // Yeni alan daha tepki verememişse bomba atanın elinde patlar: son anda atmak kurtarmaz.
    // Ekranını bir Masa isteği kapladıysa o süre sayılmaz.
    const ask = g.askedAt(room, b.holder);
    const held = Date.now() - b.at - (b.busy || 0) - (ask ? Date.now() - Math.max(ask, b.at) : 0);
    const fresh = b.from && held < reactMs(room) / g.SPEED;
    const p = who(room, fresh ? b.from : b.holder);
    if (!p || p.left) return fizz(room);
    // Bağlantısı kopan cezalandırılmaz: bomba bir ihale daha bekler, oyun bittiyse söner.
    if (!g.isOn(room, p)) { if (last) fizz(room, p.id); else b.left = 1; return; }
    const r = p.roster.at(-1);
    if (r) hurt(room, r); else room.burn = { ...room.burn, [p.id]: true }; // kadrosu boş: ilk alacağı kart yanar
    const ev = b.by && room.log?.findLast((x) => x.key === 'bomb' && x.t === 'act' && !x.out);
    if (ev) Object.assign(ev, { hit: p.id, out: { pid: p.id, item: r?.itemId || null }, last: fresh ? b.path.at(-3) || null : b.from, path: b.path });
    a.boom = { pid: p.id, item: r?.itemId || null };
    room.bomb = null;
    tell(room, { type: 'boom', to: p.id, item: r?.itemId || null, late: fresh ? b.holder : null });
  }
  function hurt(room, r, points = BOMB.points) {
    r.boost = (r.boost || 0) + points;
    r.bad = (r.bad || 0) + points;
    room.poisoned = { ...room.poisoned, [r.itemId]: (room.poisoned?.[r.itemId] || 0) + points };
  }
  // Kadrosu boşken bombaya yakalananın ilk kartı.
  function burn(room, p, itemId) {
    if (!room.burn?.[p.id]) return 0;
    room.burn = drop(room.burn, p.id);
    const ev = room.log?.find((x) => x.key === 'bomb' && x.out?.pid === p.id && !x.out.item);
    if (ev) ev.out.item = itemId;
    return BOMB.points;
  }
  function gone(room, p) {
    if (room.bomb?.holder === p.id) fizz(room, p.id);
    else if (room.bomb?.from === p.id) room.bomb.from = null;
    for (const k of ['guards', 'breath', 'burn']) if (room[k]?.[p.id]) room[k] = drop(room[k], p.id);
    if (room.banned) room.banned = room.banned.filter((id) => id !== p.id);
  }
  const bombBlock = (room) => (room.bomb ? 'Zaten dolaşan bir bomba var.' : spots(room) < BOMB.min ? 'Bombanın patlayacağı kadar ihale kalmadı.' : null);

  return { isAttack, why, worn, count, hurt, targets, barred, strike, finishSteal, reopenSteal, seats, passes, passBomb, dropBomb, tick, burn, fizz, gone, bombBlock };
};
Object.assign(module.exports, { LIMIT, GUARDS, BOMB });
