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
const BREATH = ['mute', 'blind', 'redcard'];
const GUARDS = ['shield', 'mirror'];
const STEAL_MS = 6000;

module.exports = (g) => {
  const { CARD, shuffle } = g;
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
    return WHY[key](room, a, id, by, viewer) || (breath(room, a, key, id, viewer) ? 'Nefes hakkı var' : null)
      || (hitsOf(room, id) + fakeMuted(a, id, viewer) >= LIMIT ? `Bu turda ${LIMIT} saldırı yedi` : null);
  }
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
    room.cards = { ...room.cards, [s.from]: g.cardsOf(room, s.from).filter((k) => k !== got), [s.by]: [...g.cardsOf(room, s.by), got] };
    a.stole = { ...a.stole, [s.by]: got };
    a.lost = { ...a.lost, [s.from]: got };
    if (ev) ev.stole = got;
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
      if (guard === 'shield') return false;
      const back = framed ? print.pid : p.id;
      if (why(room, key, back, target, null)) { rec.end = ev.end = 'cancel'; return false; }
      rec.back = ev.hit = back;
      count(room, back);
      effect(room, key, target, back, rec);
      return framed;
    }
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

  return { isAttack, why, targets, barred, strike, finishSteal, seats };
};
Object.assign(module.exports, { LIMIT, GUARDS });
