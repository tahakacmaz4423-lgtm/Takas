// Kaos modu: sosyal krizler, maç başında hazırlanan kriz planı, mevki sonu kartları ve sessiz geçen maçı canlandıran küçük olaylar.
// Klasik modda buradan hiçbir şey çalışmaz. Kartlar cards.js, Masa kuralları masa.js, çekiliş oranları cekilis.js içinde.
const RULES = {
  drops: { 2: 'masa', 4: 'saldiri', 6: 'masa' }, // kaçıncı mevki bitince herkese hangi sınıftan kart
  fastDrops: { 3: 'masa' },
  crises: [3, 4], social: 2, // normal maç: kriz sayısı ve en az kaçı sosyal
  fastCrises: [2, 2], fastSocial: 1,
  fund: 20,
  calm: 4, sparks: 2, // üst üste bu kadar sessiz futbolcu ihalesinden sonra olay; maç başına en çok bu kadar
};

module.exports = (g) => {
  const { rnd, pick, shuffle, active } = g;
  const on = (room) => room.settings.style === 'kaos' && room.settings.mode !== 'draft';

  // can: şu an olabilir mi; run: olur ve krize eklenecek alanları döndürür { text, mine, changes }. social: cevap ya da karşılıklı hamle ister.
  const EVENTS = {
    bombs: { social: true, icon: '💣', title: 'Bomba paniği', text: 'Masaya bomba düştü! Elinde patlamadan birine at.', can: (room) => !g.E().bombBlock(room) && active(room).some((p) => g.isOn(room, p)), run: (room) => ({ text: `Masaya bomba düştü, ilk tutan ${g.E().dropBomb(room).name}! Elinde patlamadan birine at.` }) },
    round: { social: true, icon: '🍻', title: 'Masa kuruldu', text: 'Herkese bir Masa kartı daha. Pazarlık vakti.', can: (room) => g.cardsOn(room), run: (room) => ({ mine: g.M().hand(room, 'masa') }) },
    duo: { social: true, icon: '🤝', title: 'Zoraki ortaklık', text: 'İki kişi gizlice seçecek: Böl mü, Çal mı?', can: (room) => g.M().canDuo(room), run: (room) => ({ text: g.M().duo(room) }) },
    leak: { social: true, icon: '📢', title: 'Dosya sızdı', text: 'Eski bir saldırının faili açıklandı.', can: (room) => g.M().canLeak(room), run: (room) => ({ text: g.M().leak(room) }) },
    shake: { icon: '🌪️', title: 'Kartlar karıştı', text: 'Herkesin elinden rastgele bir kart başkasına geçti.', can: (room) => g.M().canMix(room), run: (room) => ({ mine: g.M().shake(room, null) }) },
    stars: { icon: '🌠', title: 'Yıldız yağmuru', text: 'Bu mevkide yıldız çıkma ihtimali çok yüksek. Paranı hazırla.', rain: true, can: (room) => g.fairDraw(room) },
    fund: { icon: '💰', title: 'Mevki fonu', text: `Herkese sadece bu mevkide geçerli $${RULES.fund}. Harcamadığın geri gider.`, fund: true, can: () => true, run: (room) => ({ changes: active(room).map((p) => { p.budget += RULES.fund; p.fund = RULES.fund; return { pid: p.id, n: RULES.fund }; }) }) },
  };
  for (const c of Object.values(EVENTS)) c.kaos = true;
  const OLD = 0.35; // sosyal olmayan yere bu ihtimalle Klasik krizlerden biri gelir

  // Maç başında: hangi mevkide hangi kriz. Yan yana iki mevkiye gelmez; ilk mevkide olmaz.
  function plan(room) {
    if (!on(room) || !g.crisisOn(room)) return null;
    const fast = !!room.settings.fast;
    const size = g.cat(room).slots.length;
    const [lo, hi] = fast ? RULES.fastCrises : RULES.crises;
    const n = Math.min(lo + rnd(hi - lo + 1), Math.floor(size / 2));
    let at;
    do at = shuffle(Array.from({ length: size - 1 }, (_, i) => i + 1)).slice(0, n).sort((x, y) => x - y); while (at.some((x, i) => i && x - at[i - 1] < 2));
    const must = Math.min(n, fast ? RULES.fastSocial : RULES.social);
    const social = shuffle(Object.keys(EVENTS).filter((k) => EVENTS[k].social));
    const calm = shuffle(Object.keys(EVENTS).filter((k) => !EVENTS[k].social && (!EVENTS[k].rain || g.fairDraw(room))));
    const old = shuffle(g.oldCrises(room));
    const ids = social.splice(0, must);
    while (ids.length < n) ids.push(rnd(100) < 30 ? social.shift() : rnd(100) < OLD * 100 ? old.shift() : calm.shift());
    const order = shuffle(ids);
    // Sızacak dosya birikmiş olsun: ifşa ilk krize denk gelirse sona alınır.
    if (order[0] === 'leak') order.push(order.shift());
    return at.map((stage, i) => ({ stage, id: order[i] }));
  }
  const planned = (room, stage) => room.plan?.find((x) => x.stage === stage)?.id || null;
  // Plandaki o an olamıyorsa (ortada bomba varken bomba gibi) aynı türden başka biri gelir.
  function due(room) {
    const id = planned(room, room.stageIndex);
    if (!id) return null;
    const ok = (k) => !EVENTS[k] || EVENTS[k].can(room);
    if (ok(id)) return id;
    const used = room.plan.map((x) => x.id);
    const same = Object.keys(EVENTS).filter((k) => k !== id && !EVENTS[k].rain && ok(k) && !!EVENTS[k].social === !!EVENTS[id].social);
    return pick(same.some((k) => !used.includes(k)) ? same.filter((k) => !used.includes(k)) : same.length ? same : ['fund']);
  }

  // Mevki bitti: sırası geldiyse herkese kart.
  function stageEnd(room) {
    if (!on(room)) return;
    // Mevkiye özel paranın harcanmayanı geri gider.
    const back = active(room).reduce((s, p) => { const n = Math.min(p.fund || 0, p.budget); p.budget -= n; p.fund = 0; return s + n; }, 0);
    if (back) room.stage.fund = back;
    const done = room.stageIndex + 1;
    const cls = (room.settings.fast ? RULES.fastDrops : RULES.drops)[done];
    if (cls && g.cardsOn(room) && done < g.cat(room).slots.length) { g.M().drop(room, cls, done); mark(room); }
  }

  // ---------- sessizlik ----------
  const mark = (room) => { room.calmAt = [room.newsId || 0, room.boom?.id || 0]; };
  // Biten futbolcu ihalesi sessiz miydi: kart, blöf, suçlama, Masa isteği, bomba ya da düello yok.
  function listen(room) {
    const a = room.auction;
    if (!on(room) || !a || a.lot || a.heard) return;
    a.heard = true;
    const [news, boom] = room.calmAt || [0, 0];
    const busy = a.cards?.length || a.bluffed?.length || a.lies?.length || a.accuse?.length || a.mode === 'duel' || room.reqs?.length || room.bomb || (room.newsId || 0) !== news || (room.boom?.id || 0) !== boom;
    room.calm = busy ? 0 : (room.calm || 0) + 1;
    mark(room);
  }
  // Masa uyuduysa küçük bir sosyal olay: ihale durmaz, kriz ekranı açılmaz.
  function spark(room) {
    if (!on(room) || !g.crisisOn(room) || (room.calm || 0) < RULES.calm || (room.sparks || []).length >= RULES.sparks) return;
    const last = [room.crisis?.id, ...(room.sparks || [])];
    const ids = ['duo', 'bombs', 'leak'].filter((k) => !last.includes(k) && EVENTS[k].can(room));
    if (!ids.length) return;
    const id = pick(ids);
    const { text } = EVENTS[id].run(room);
    room.sparks = [...(room.sparks || []), id];
    room.calm = 0;
    g.M().tell(room, 'olay', { icon: EVENTS[id].icon, text: `Masa fazla sessizdi. ${text}` });
    mark(room);
  }

  return { on, EVENTS, plan, planned, due, stageEnd, listen, spark };
};
Object.assign(module.exports, { RULES });
