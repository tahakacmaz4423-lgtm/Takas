// İhale kartları: jokerler (gerçek etki) ve blöfler (rakiplere yalan). Açık artırma sürerken kullanılır.
// Elde ne olduğu, kaç tane kaldığı rakiplere gösterilmez. Oyunun sonundaki jokerlerden ayrıdır.
// rounds: kullanılabildiği turlar; seated: false ise yarıştan çekilen de kullanabilir; min: en az kaç kişilik oyunda dağıtılır;
// targets: seçilebilecek rakipler; options: seçilebilecek diğer şeyler [{ id, label }];
// ok: kategoriye uygun mu; secret: kullanıldığı an kimsenin ekranında bir şey değişmez; block: engel varsa sebebi; use: etkisi (hedefi döndürür).
// next: etkisi sıradaki karttadır. quiet: ihale bitince de açıklanmaz, kendi zamanında açıklanır.
// anon: imzasız iş. Kimin yaptığı maç sonuna kadar yazılmaz; sadece yapanın ekranında ve (varsa) parmak izinde ad görünür.
// whisper: yalnız yapan ve hedefi bilir, diğerleri olağan bir hamle görür. Fiyat ve görünüm etkileri game.js içindedir.
// Yeni kart: etkisi aşağıdaki tabloya, sınıfı ve etkileşim kuralları META tablosuna yazılır.
const RULES = {
  raise: 5, hammer: 3000, poison: -10, doping: 5, dice: 6, bomb: -5, force: 3, step: 5, fake: [3, 8], puff: [3, 8],
};
// Kart sınıfları. Dağıtım ve kart değiştirme sınıfa göre yapılır.
const CLASSES = {
  ekonomi: { name: 'Ekonomi', icon: '💰' },
  saldiri: { name: 'Saldırı', icon: '⚔️' },
  savunma: { name: 'Savunma', icon: '🛡️' },
  bilgi: { name: 'Bilgi', icon: '👁️' },
  risk: { name: 'Risk', icon: '🎲' },
  blof: { name: 'Blöf', icon: '🎭' },
};
// Başlangıç eli: her satırda, sayılan sınıflardan n kart gelir. Uygun kart yoksa eldeki türden (joker ya da blöf) başka kart gelir.
const DEAL = [
  { from: ['ekonomi'], n: 1 },
  { from: ['saldiri'], n: 1 },
  { from: ['savunma', 'bilgi', 'risk'], n: 1 },
  { from: ['blof'], n: 3 },
];
// cls: sınıfı; short: kartın üstündeki kısa yazı; when: ne zaman kullanılır (kesin kontrol rounds, seated, min ve block alanlarındadır);
// mix: başka kart ya da kuralla karşılaşınca ne olur. Mevcut etkileri anlatır, değiştirmez.
const META = {
  half: { cls: 'ekonomi', short: 'Kazanırsan yarı fiyat', when: 'Yarıştayken',
    mix: { coin: 'Önce yarı fiyat, sonra para atılır.', raise: 'Kabartma yarıya inmez, sonra eklenir.' } },
  raise: { cls: 'ekonomi', short: 'Öndeki alırsa $5 fazla öder', when: 'Bir rakip öndeyken',
    mix: { half: 'Yarı fiyattan sonra eklenir.', coin: 'Para atıldıktan sonra eklenir.', fbid: 'Kart öncekine kalırsa ona geçmez.', escape: 'Kart öncekine kalırsa ona geçmez.' } },
  big: { cls: 'ekonomi', short: 'Teklifler en az $5 artar', when: 'Açık teklifte',
    mix: { force: 'Sen al da en az $5 artırır.', big: 'İkinci kez kullanılamaz.' } },
  doping: { cls: 'ekonomi', short: 'Satıştaki kart +5 puan', when: 'Yarıştayken',
    mix: { poison: 'Toplanır.', dice: 'Toplanır.', bomb: 'Toplanır.', doping: 'İki kişi yaparsa bir kez sayılır.', swap: 'Yeni gelen karta geçer.' } },
  mute: { cls: 'saldiri', short: 'Rakip teklif veremez', when: 'Yarıştayken',
    mix: { back: 'Susturulan geri dönemez.', fpass: 'Çekilmiş görünen seçilemez.', escape: 'Öndeki kaçsa da susturulamaz.' } },
  force: { cls: 'saldiri', short: 'Teklifi rakibin üstüne at', when: 'Açık teklifte',
    mix: { big: 'En az büyük oyna kadar artırır.', fbid: 'Sahte teklifin üstüne gerçek teklif koyar.' } },
  poison: { cls: 'saldiri', short: 'Satıştaki kart −10 puan', when: 'Her ihalede',
    mix: { poison: 'İki kişi zehirlerse bir kez sayılır.', doping: 'Toplanır.', dice: 'Toplanır.', bomb: 'Toplanır.', swap: 'Yeni gelen karta geçer.' } },
  bomb: { cls: 'saldiri', short: 'Rakibin ilk kartı −5 puan', when: 'Her ihalede',
    mix: { bomb: 'Aynı kişide birden çok bomba bir kez sayılır.', poison: 'Toplanır.', doping: 'Toplanır.', dice: 'Toplanır.' } },
  blind: { cls: 'saldiri', short: 'Rakip fiyatı göremez', when: 'Açık teklifte',
    mix: { yalan: 'Gözü bağlı olan suçlama yapamaz.' } },
  redcard: { cls: 'saldiri', short: 'Rakip sıradakine giremez', when: 'Sırada kart varken',
    mix: { redcard: 'Aynı kişiye iki kez verilmez; kimse kalmıyorsa ceza sayılmaz.' } },
  grabcard: { cls: 'saldiri', short: 'Rakipten bir kart çal', when: 'Her ihalede',
    mix: { grabcard: 'Sende olan kart çalınmaz.' } },
  pass: { cls: 'savunma', short: '+1 pas hakkı', when: 'Her ihalede',
    mix: { towheel: 'Zorla açılan çarktan kurtarmaz.' } },
  back: { cls: 'savunma', short: 'Çekildiğin ihaleye dön', when: 'Çekildikten sonra',
    mix: { mute: 'Susturulduysan dönemezsin.', blind: 'Körebe sürer.' } },
  hammer: { cls: 'savunma', short: 'Kalan süre 3 saniye', when: 'Teklif varken',
    mix: { back: 'Geri dönüş süreyi yine uzatır.', force: 'Yeni teklif sayılır, süre uzar.' } },
  scope: { cls: 'bilgi', short: 'Sıradakini gör', when: 'Sırada kart varken',
    mix: { swap: 'Değiştir kullanılırsa bilgi silinir.', disguise: 'Dürbün gerçeği gösterir.' } },
  lens: { cls: 'bilgi', short: 'Puan aralığını gör', when: 'Her ihalede',
    mix: { swap: 'Değiştir kullanılırsa bilgi silinir.', poison: 'Zehir, doping ve zar aralığa girmez.' } },
  coin: { cls: 'risk', short: 'Ya bedava ya iki katı', when: 'Yarıştayken',
    mix: { half: 'Yarı fiyattan sonra atılır.', raise: 'Kabartma en son eklenir.' } },
  dice: { cls: 'risk', short: 'Puan ±6 rastgele oynar', when: 'Her ihalede',
    mix: { dice: 'Birden çok zar toplanır.', poison: 'Toplanır.', doping: 'Toplanır.', bomb: 'Toplanır.' } },
  swap: { cls: 'risk', short: 'Kart gider, sıradaki gelir', when: 'Sırada kart varken',
    mix: { scope: 'Eski bilgi silinir.', lens: 'Eski bilgi silinir.', disguise: 'Sıradakine kurulan perde onunla gelir.', yalan: 'Teklif aynı kaldığı için suçlama sürer.' } },
  towheel: { cls: 'risk', short: 'İhale iptal, kart çarka', when: 'İki kişi varken',
    mix: { fbid: 'Teklifler boşa gider.', yalan: 'İhale iptal sayılır, suçlama hakkı geri verilir.' } },
  fspy: { cls: 'blof', short: 'Puana bakmış görün', when: 'Casus hakkın varken',
    mix: { fcash: 'Görünen paradan casus ücreti de düşer.', swap: 'Değiştir kullanılırsa silinir.' } },
  fbid: { cls: 'blof', short: 'Almadan fiyatı yükselt', when: 'Bir rakip öndeyken',
    mix: { duel: 'Düello başlatacak kadar yükseltilemez.', escape: 'Üst üste gelirse gerçek teklife kadar geri gidilir.', yalan: 'Teklif öndeyken yakalanabilir.' } },
  fpass: { cls: 'blof', short: 'Çekilmiş görün', when: 'Önde değilken',
    mix: { mute: 'Rakip seni susturamaz; istersen susturulmuş görünürsün.', ifra: 'Susturulmuş görünürsen iftira ettiğin kişi suçlu görünür.', back: 'Gerçekte yarıştasın, geri dönmen gerekmez.' } },
  fcash: { cls: 'blof', short: 'Paranı yanlış göster', when: 'Her ihalede',
    mix: { fspy: 'Etkiler toplanır.', fbid: 'Öndeyken en az teklifin kadar paran görünür.' } },
  puff: { cls: 'blof', short: 'Teklifin fazla görünsün', when: 'Teklif vermeden önce',
    mix: { duel: 'Düello başlarsa şişirilen fiyat gerçek olur.', yalan: 'Şişirme sürerken yakalanabilir.' } },
  escape: { cls: 'blof', short: 'Öndeyken gizlice kaç', when: 'Sen öndeyken',
    mix: { fbid: 'Üst üste gelirse gerçek teklife kadar geri gidilir.', yalan: 'Kaçıştan sonra yakalanabilir; önceki suçlamayı doğru yapmaz.' } },
  disguise: { cls: 'blof', short: 'Sıradakini başkası göster', when: 'Sırada kart varken', mix: { hide: 'Kutu üstün gelir.', fog: 'Sahte kişinin adı da gizlenir.' } },
  hide: { cls: 'blof', short: 'Sıradakini kutuya sakla', when: 'Sırada kart varken', mix: { disguise: 'Kutu üstün gelir.', fog: 'Kutu üstün gelir.', golden: 'Kutu üstün gelir.' } },
  fog: { cls: 'blof', short: 'Sıradakinin adını gizle', when: 'Sırada kart varken', mix: { hide: 'Kutu üstün gelir.', golden: 'Bilgi satırında efsane yazar.' } },
  ifra: { cls: 'blof', short: 'Kazığını arkadaşına yık', when: 'Her ihalede',
    mix: { mute: 'İmzasız her işte olduğu gibi sahte parmak izi bırakır.', fpass: 'Susturulmuş görünürsen onu suçlu gösterir.' } },
  golden: { cls: 'blof', short: 'Sıradakini efsane göster', when: 'Sırada kart varken', mix: { hide: 'Kutu üstün gelir.', disguise: 'Sahte kişi efsane görünür.' } },
};
const OPEN = ['open', 'mystery'];
const ALL = [...OPEN, 'sealed', 'duel', 'reverse'];
const add = (list, id) => [...(list || []), id];

module.exports = (g) => {
  const R = RULES;
  const { fail } = g;
  const others = (room, p) => g.active(room).filter((x) => x.id !== p.id);
  const need = (list, msg) => (list.length ? null : msg);
  const choose = (list, id, msg) => { if (!list.includes(id)) fail(msg); return id; };
  const veil = (room, p, key, more) => { room.veil = add(room.veil, { pid: p.id, key, item: g.nextUp(room), ...more }); };
  const pickRival = (room, p) => others(room, p).map((x) => x.id);
  const span = ([lo, hi]) => Array.from({ length: hi - lo + 1 }, (_, i) => lo + i);
  const noNext = (room) => (g.nextUp(room) ? null : 'Bu turda sırada kimse yok.');
  // Sıradaki kart yerine rakiplere gösterilecek kayıt: mümkünse daha iyi biri.
  function double(room) {
    const c = g.cat(room);
    const real = c.byId[g.nextUp(room)];
    const free = c.items.filter((x) => x.slot === real.slot && x.id !== real.id && x.id !== room.auction.item && !g.owned(room).has(x.id) && !room.shown.includes(x.id)); // bu maçta görülen biri çıkarsa yalan hemen anlaşılır
    const better = free.filter((x) => x.rating >= real.rating + 4);
    return g.pick(better.length ? better : free);
  }

  const jokers = {
    half: {
      icon: '✂️', name: 'İndirim', desc: 'Bu ihaleyi kazanırsan yarı fiyat ödersin.', rounds: ALL,
      use: (room, p, a) => { a.half = add(a.half, p.id); },
    },
    coin: {
      icon: '🎰', name: 'Yazı tura', desc: 'Kazanırsan para atılır: ya bedava alırsın ya iki katını ödersin.', rounds: ALL,
      use: (room, p, a) => { a.coin = add(a.coin, p.id); },
    },
    pass: {
      icon: '🎟️', name: 'Ek pas', desc: '+1 pas hakkı, sadece şu anki tur için.', rounds: ALL, seated: false,
      block: (room) => (g.crisisNow(room)?.nopass ? 'Pas yasakken ek pas olmaz.' : null),
      use: (room, p, a) => {
        room.stage.passes[p.id] = (room.stage.passes[p.id] || 0) + 1;
        if (a.status[p.id] === 'refused') a.status[p.id] = 'passed'; // çarktan kurtulur
      },
    },
    back: {
      icon: '🔙', name: 'Geri dönüş', desc: 'Çekildiğin ya da pas geçtiğin ihaleye geri dönersin.', rounds: OPEN, seated: false, min: 3,
      block: (room, p, a) => (a.status[p.id] === 'in' ? 'Zaten ihaledesin.' : a.status[p.id] === 'muted' ? 'Bu ihalede susturuldun.' : p.budget <= g.shownHigh(a, p.id) ? 'Paran bu fiyatı geçmeye yetmiyor.' : null),
      use: (room, p, a) => { a.status[p.id] = 'in'; g.extend(room, 5000); },
    },
    scope: {
      icon: '🔭', name: 'Dürbün', desc: 'Sırada kim var, sadece sen görürsün. Puanı görünmez.', rounds: ALL, seated: false, block: noNext,
      use: (room, p, a) => { a.scope = { ...a.scope, [p.id]: g.nextUp(room) }; },
    },
    lens: {
      icon: '🔍', name: 'Mercek', desc: 'Satıştaki kartın puan aralığını (84-88 gibi) bedavaya, sadece sen görürsün.', rounds: ALL, seated: false, secret: true,
      use: (room, p, a) => { const lo = g.cat(room).byId[a.item].rating - g.rnd(5); a.lens = { ...a.lens, [p.id]: [lo, lo + 4] }; },
    },
    mute: {
      icon: '🤐', name: 'Sustur', anon: true, desc: 'Seçtiğin rakip bu ihalede artık teklif veremez. Öndekine işlemez.', rounds: [...OPEN, 'sealed', 'reverse'], seated: false, // çekilen de susturabilir: yoksa üç kişide kimin yaptığı hemen belli olurdu
      targets: (room, p, a) => g.muteTargets(p, a),
      block: (room, p, a) => need(g.muteTargets(p, a), 'Susturabileceğin kimse yok.'),
      use: (room, p, a, target) => {
        if (target && target === a.bidder) fail('Önde olan susturulamaz.');
        choose(g.muteTargets(p, a), target, 'Bu kişi susturulamaz.');
        a.muted = add(a.muted, target);
        // Ters artırmada gizlice pas geçmiş olabilir: pası geçerli kalır, joker boşa gider ama belli edilmez.
        if (a.status[target] === 'in') a.status[target] = 'muted';
        if (a.mode === 'sealed') g.sealedDone(room);
        else g.checkResolve(room);
        return target;
      },
    },
    raise: {
      icon: '💸', name: 'Kabart', desc: `Şu an önde olan alırsa $${R.raise} fazla öder.`, rounds: [...OPEN, 'duel'], seated: false, leader: true,
      block: (room, p, a) => (!a.bidder ? 'Henüz önde olan yok.' : a.bidder === p.id ? 'Önde sen varsın, kendine kullanamazsın.' : null),
      use: (room, p, a, target) => {
        if (target && target !== a.bidder) fail('Önde olan değişti, tekrar bak.');
        a.raise = { ...a.raise, [a.bidder]: (a.raise?.[a.bidder] || 0) + R.raise };
        return a.bidder;
      },
    },
    force: {
      icon: '🫵', name: 'Sen al', anon: true, whisper: true, desc: `Fiyat $${R.force} artar ve teklif seçtiğin rakibin olur. Diğerleri onu kendi teklifi sanar. Parası yetmezse kart boşa gider.`, rounds: OPEN, seated: false,
      targets: (room, p, a) => g.forceTargets(room, p),
      block: (room, p) => need(g.forceTargets(room, p), 'Üstüne atabileceğin kimse yok.'),
      use: (room, p, a, target) => {
        choose(g.forceTargets(room, p), target, 'Bu kişiye atılamaz.');
        const amount = g.shownHigh(a, p.id) + g.forceStep(a);
        if (g.player(room, target).budget < amount) { a.dud = true; return target; } // görünen parası yalandı: kart yanar, bunu sadece yapan anlar
        g.placeBid(room, target, amount, { forced: true });
        return target;
      },
    },
    hammer: {
      icon: '⏱️', name: 'Çekiç', desc: 'Kalan süre 3 saniyeye iner. Yeni teklif gelirse süre yine uzar.', rounds: OPEN, seated: false,
      block: (room, p, a) => (!a.high ? 'Önce biri teklif vermeli.' : a.deadline - Date.now() <= R.hammer ? 'Zaten 3 saniyeden az kaldı.' : null),
      use: (room, p, a) => { a.deadline = 0; a.total = R.hammer; g.extend(room, R.hammer); },
    },
    poison: {
      icon: '☠️', name: 'Zehir', anon: true, desc: `Satıştaki kart gizlice ${-R.poison} puan düşer. Satılana kadar kimse bilmez. Sen alırsan sana da işler.`, rounds: ALL, seated: false, secret: true,
      use: (room, p, a) => { a.poison = add(a.poison, p.id); }, // etkisi bir kez: addToRoster
    },
    bomb: {
      icon: '💣', name: 'Bomba', anon: true, desc: `Seçtiğin rakibe gizlice yapışır. Alacağı ilk kart ${-R.bomb} puan düşer, haberi aldıktan sonra olur.`, rounds: ALL, seated: false, secret: true,
      targets: (room, p) => g.bombTargets(room, p),
      block: (room, p) => need(g.bombTargets(room, p), 'Bomba yapıştıracak kimse yok.'),
      use: (room, p, a, target) => {
        choose(g.bombTargets(room, p), target, 'Bir rakip seç.');
        room.bombs = add(room.bombs, { by: p.id, pid: target });
        return target;
      },
    },
    dice: {
      icon: '🎲', name: 'Zar', anon: true, desc: `Satıştaki kartın puanı gizlice −${R.dice} ile +${R.dice} arası değişir. Kaç geldiğini satılınca herkes görür.`, rounds: ALL, seated: false, secret: true,
      use: (room, p, a) => { a.dice = add(a.dice, { by: p.id, n: (1 + g.rnd(R.dice)) * (g.rnd(2) ? 1 : -1) }); },
    },
    swap: {
      icon: '🔄', name: 'Değiştir', anon: true, desc: 'Satıştaki kart gider, yerine sıradaki gelir. Fiyat ve önde olan aynen kalır.', rounds: ALL, seated: false, block: noNext,
      use: (room) => g.swapItem(room),
    },
    towheel: {
      icon: '🎡', name: 'Çarka at', anon: true, desc: 'İhale iptal olur, kart bedavaya çarka girer. Bu ihaledeki herkes aday, kime çıkarsa onun.', rounds: [...OPEN, 'reverse'], seated: false,
      block: (room, p, a) => (Object.keys(a.status).length < 2 ? 'Çarka girecek başka kimse yok.' : null),
      use: (room, p, a) => { g.startWheel(room, Object.keys(a.status)); },
    },
    blind: {
      icon: '🙈', name: 'Körebe', anon: true, desc: 'Seçtiğin rakip bu ihalede fiyatı ve kimin önde olduğunu göremez.', rounds: OPEN, seated: false,
      targets: (room, p, a) => g.blindTargets(a, p),
      block: (room, p, a) => need(g.blindTargets(a, p), 'Gözünü bağlayabileceğin kimse yok.'),
      use: (room, p, a, target) => {
        a.blind = add(a.blind, choose(g.blindTargets(a, p), target, 'Bu kişi seçilemez.'));
        return target;
      },
    },
    redcard: {
      icon: '⛔', name: 'Kırmızı kart', anon: true, desc: 'Seçtiğin rakip sıradaki ihaleye giremez.', rounds: ALL, seated: false,
      targets: (room, p) => g.banTargets(room, p),
      block: (room, p) => noNext(room) || need(g.banTargets(room, p), 'Sıradaki ihaleye girecek rakip yok.'),
      use: (room, p, a, target) => {
        room.banned = add(room.banned, choose(g.banTargets(room, p), target, 'Bu kişi seçilemez.'));
        return target;
      },
    },
    big: {
      icon: '📈', name: 'Büyük oyna', desc: `Bu ihalede artık her teklif en az $${R.step} artırmak zorunda.`, rounds: OPEN, seated: false,
      block: (room, p, a) => (a.step ? 'Zaten büyük oynanıyor.' : null),
      use: (room, p, a) => { a.step = R.step; },
    },
    grabcard: {
      icon: '🃏', name: 'Kart çal', anon: true, desc: 'Seçtiğin rakibin elinden rastgele bir joker ya da blöf senin olur.', rounds: ALL, seated: false,
      targets: (room, p) => pickRival(room, p).filter((id) => g.loot(room, p, id).length),
      block: (room, p) => need(pickRival(room, p).filter((id) => g.loot(room, p, id).length), 'Rakiplerde çalınacak kart yok.'),
      use: (room, p, a, target) => {
        choose(pickRival(room, p).filter((id) => g.loot(room, p, id).length), target, 'Bu kişiden çalınacak kart yok.');
        const key = g.pick(g.loot(room, p, target));
        room.cards[target] = room.cards[target].filter((k) => k !== key);
        room.cards[p.id] = [...room.cards[p.id], key];
        a.stole = { ...a.stole, [p.id]: key };
        a.lost = { ...a.lost, [target]: key };
        return target;
      },
    },
    doping: {
      icon: '💉', name: 'Doping', anon: true, desc: `Satıştaki kart gizlice ${R.doping} puan artar. Kim alırsa ona yarar, satılınca belli olur.`, rounds: ALL, seated: false, secret: true,
      use: (room, p, a) => { a.doping = add(a.doping, p.id); },
    },
  };

  const bluffs = {
    fspy: {
      icon: '🕵️', name: 'Sahte casus', desc: 'Herkese casusla puana bakmış görünürsün ama bakmadın. Bedava, casus hakkın gitmez.', rounds: ALL,
      block: (room, p, a) => (a.spies.includes(p.id) ? 'Puana zaten gerçekten baktın.' : p.spyLeft < 1 || p.budget < g.SPY_COST ? 'Casusa hakkın ya da paran yok, kimse inanmaz.' : null),
      use: (room, p, a) => { a.fakeSpies = add(a.fakeSpies, p.id); if (a.mode !== 'reverse') g.extend(room, 5000); },
    },
    fbid: {
      icon: '💰', name: 'Sahte teklif', desc: `Fiyatı seçtiğin kadar ($${R.fake[0]}-${R.fake[1]}) yükseltirsin. Kimse geçmezse kart sana kalmaz, bir önceki teklif verene onun fiyatından gider.`, rounds: OPEN, bids: true,
      options: (room, p, a) => g.fakeSteps(room, p).map((n) => ({ id: n, label: `+$${n}` })),
      block: (room, p, a) => (!a.bidder ? 'Önce başka biri teklif vermeli.' : a.bidder === p.id ? 'Önde zaten sen varsın.' : p.budget < g.shownHigh(a, p.id) + Math.max(R.fake[0], g.minStep(a)) ? 'Paran yetmiyor, kimse inanmaz.' : need(g.fakeSteps(room, p), 'Şu an gerçek teklif düello başlatır, sahtesi belli olur.')),
      use: (room, p, a, target) => { g.placeBid(room, p.id, g.shownHigh(a, p.id) + choose(g.fakeSteps(room, p), Number(target), 'Kaç dolar yükselteceğini seç.'), { fake: true }); },
    },
    fpass: {
      icon: '😴', name: 'Sahte pas', desc: 'Çekilmiş ya da susturulmuş görünürsün ama ihaledesin. Son saniyede teklif verebilirsin. Başka rakip kalmazsa ihale biter.', rounds: OPEN,
      options: () => [{ id: 'pas', label: '😴 Çekilmiş' }, { id: 'sus', label: '🤐 Susturulmuş' }],
      block: (room, p, a) => (a.bidder === p.id ? 'En yüksek teklif sende, çekilmiş görünemezsin.' : g.lastRival(a, p.id) ? 'Başka rakip kalmadı. Çekilsen ihale biterdi, kimse inanmaz.' : null),
      use: (room, p, a, target) => {
        choose(['pas', 'sus'], target, 'Nasıl görüneceğini seç.');
        a.fakePass = { ...a.fakePass, [p.id]: target === 'sus' ? 'muted' : a.high > 0 ? 'withdrew' : g.passState(room, p.id) };
        if (target === 'sus') g.fakeMute(room, p);
        return target;
      },
    },
    fcash: {
      icon: '💵', name: 'Sahte bütçe', desc: 'Bu ihale boyunca rakipler paranı yanlış görür: çok az ya da çok fazla.', rounds: ALL,
      options: (room, p) => g.cashOptions(room, p).map(([id, n]) => ({ id, label: `${id === 'az' ? 'Az' : 'Çok'} göster: $${n}` })),
      use: (room, p, a, target) => {
        const hit = g.cashOptions(room, p).find(([id]) => id === target);
        if (!hit) fail('Az mı çok mu görünsün, seç.');
        a.fakeCash = { ...a.fakeCash, [p.id]: hit[1] - p.budget };
      },
    },
    puff: {
      icon: '🎈', name: 'Şişirme', desc: `Bu ihaledeki sonraki teklifin rakiplere seçtiğin kadar ($${R.puff[0]}-${R.puff[1]}) fazla görünür. Kazanırsan gerçek fiyatı ödersin. Teklif vermezsen kart elinde kalır.`, rounds: OPEN, secret: true, quiet: true,
      options: () => span(R.puff).map((n) => ({ id: n, label: `+$${n}` })),
      block: (room, p, a) => (a.bidder === p.id ? 'Önde zaten sen varsın. Teklif vermeden önce kullan.' : p.budget < g.shownHigh(a, p.id) + g.minStep(a) + R.puff[0] ? 'Paran o kadar yok, kimse inanmaz.' : null),
      use: (room, p, a, target) => { a.puffArm = { ...a.puffArm, [p.id]: choose(span(R.puff), Number(target), 'Kaç dolar fazla görünsün, seç.') }; },
    },
    escape: {
      icon: '🏃', name: 'Kaçış', desc: 'Öndeyken gizlice vazgeçersin. Kimse geçmezse kart bir önceki teklif verene, onun fiyatından kalır.', rounds: OPEN, secret: true,
      block: (room, p, a) => (a.bidder !== p.id ? 'Önce en yüksek teklif sende olmalı.' : !a.bids.some((b) => b.pid !== p.id && !g.player(room, b.pid)?.left) ? 'Senden önce teklif veren yok, kimseye kalmaz.' : null),
      use: (room, p, a) => { a.bids.at(-1).fake = true; },
    },
    disguise: {
      icon: '🥸', name: 'Kılık değiştir', desc: 'Sıradaki kart rakiplere başka biri gibi görünür. Gerçeği sadece sen bilirsin, satılınca maske düşer.', rounds: ALL, seated: false, secret: true, next: true, anon: true, block: noNext,
      use: (room, p) => {
        const as = double(room);
        if (!as) fail('Yerine geçecek kimse kalmadı.');
        veil(room, p, 'disguise', { as: as.id });
      },
    },
    hide: {
      icon: '📦', name: 'Kutuya sakla', desc: 'Sıradaki kart rakiplere gizli kutu olarak gelir. Kim olduğunu sadece sen görürsün.', rounds: ALL, seated: false, secret: true, next: true, anon: true, block: (room) => noNext(room) || g.boxBlock(room),
      use: (room, p) => veil(room, p, 'hide'),
    },
    fog: {
      icon: '🌫️', name: 'Sis', desc: 'Sıradaki kartın adı ve fotoğrafı rakiplerden saklanır, sadece bilgi satırını görürler.', rounds: ALL, seated: false, secret: true, next: true, anon: true, block: noNext,
      use: (room, p) => veil(room, p, 'fog'),
    },
    golden: {
      icon: '⭐', name: 'Sahte efsane', desc: 'Sıradaki kart rakiplere altın çerçeveli efsane gibi görünür.', rounds: ALL, seated: false, secret: true, next: true, anon: true, block: noNext,
      ok: (c) => c.items.some((x) => x.info?.includes('Efsane')),
      use: (room, p) => veil(room, p, 'golden'),
    },
    ifra: {
      icon: '🗣️', name: 'İftira', desc: 'Bir sonraki imzasız işin, seçtiğin arkadaşının parmak izini taşır. Gerçek maç sonunda açıklanır.', rounds: ALL, seated: false, secret: true, quiet: true, min: 3,
      targets: (room, p) => (g.active(room).length < 3 ? [] : pickRival(room, p)),
      block: (room, p) => (room.frames?.[p.id] ? 'Bir iftiran zaten hazır bekliyor.' : g.active(room).length < 3 ? 'İki kişi kaldınız, kimse inanmaz.' : null),
      use: (room, p, a, target) => {
        room.frames = { ...room.frames, [p.id]: choose(pickRival(room, p), target, 'Kime iftira atacağını seç.') };
        return target;
      },
    },
  };
  for (const b of Object.values(bluffs)) b.bluff = true;
  // YALAN ile yakalanabilen blöfler: öndeki teklif şu an bu blöfle mi ayakta? (sadece sunucuda, suçlama anında bakılır)
  const faked = (key) => (a) => !!a.bids.at(-1)?.fake && !!a.lies?.some((x) => x.key === key && x.pid === a.bidder);
  bluffs.fbid.caught = faked('fbid');
  bluffs.escape.caught = faked('escape');
  bluffs.puff.caught = (a) => a.bids.at(-1)?.shown != null;
  const all = { ...jokers, ...bluffs };
  for (const [k, c] of Object.entries(all)) Object.assign(c, META[k]);
  return all;
};
Object.assign(module.exports, { RULES, CLASSES, DEAL });
