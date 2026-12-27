// İhale kartları: jokerler (gerçek etki) ve blöfler (rakiplere yalan). Açık artırma sürerken kullanılır.
// Elde ne olduğu, kaç tane kaldığı rakiplere gösterilmez. Oyunun sonundaki jokerlerden ayrıdır.
// rounds: kullanılabildiği turlar; seated: false ise yarıştan çekilen de kullanabilir; min: en az kaç kişilik oyunda dağıtılır;
// targets: seçilebilecek rakipler (saldırılarda etki.js karar verir); options: seçilebilecek diğer şeyler [{ id, label }];
// ok: kategoriye uygun mu; secret: kullanıldığı an kimsenin ekranında bir şey değişmez; block: engel varsa sebebi; use: etkisi (hedefi döndürür).
// next: etkisi sıradaki karttadır. quiet: ihale bitince de açıklanmaz, kendi zamanında açıklanır.
// anon: imzasız iş. Kimin yaptığı maç sonuna kadar yazılmaz; sadece yapanın ekranında ve (varsa) parmak izinde ad görünür.
// whisper: yalnız yapan ve hedefi bilir, diğerleri olağan bir hamle görür. Fiyat ve görünüm etkileri game.js içindedir.
// table: Masa kartı (masa.js); step: önce options içinden seçim, sonra kişi (hedef "seçenek:kişi" olarak gelir); barred: seçilemeyenler ve sebebi.
// Yeni kart: etkisi aşağıdaki tabloya, sınıfı ve etkileşim kuralları META tablosuna yazılır.
const makeTable = require('./masa');
const RULES = {
  raise: { share: 0.2, min: 3, max: 8 }, hammer: 3000, poison: -10, doping: 5, force: 3, fake: [3, 8], puff: [3, 8], cash: 3, range: 5,
};
// Kart sınıfları. Dağıtım ve kart değiştirme sınıfa göre yapılır.
const CLASSES = {
  ekonomi: { name: 'Ekonomi', icon: '💰' },
  saldiri: { name: 'Saldırı', icon: '⚔️' },
  savunma: { name: 'Savunma', icon: '🛡️' },
  bilgi: { name: 'Bilgi', icon: '👁️' },
  risk: { name: 'Risk', icon: '🎲' },
  masa: { name: 'Masa', icon: '🍻' },
  blof: { name: 'Blöf', icon: '🎭' },
};
// Başlangıç eli: 1 Kazık, 1 Masa, 1 Koz, 3 Blöf. Her satırda, sayılan sınıflardan n kart gelir. Uygun kart yoksa eldeki türden (joker ya da blöf) başka kart gelir.
const DEAL = [
  { name: 'Kazık', from: ['saldiri'], n: 1 },
  { name: 'Masa', from: ['masa'], n: 1 },
  { name: 'Koz', from: ['ekonomi', 'savunma', 'bilgi', 'risk'], n: 1 },
  { name: 'Blöf', from: ['blof'], n: 3 },
];
// Kaos eli: 2 Kazık, 2 Masa, 1 Koz, 2 Blöf. İftira dağıtılmaz, herkesin maç başına bir ücretsiz hakkı vardır.
const DEAL_KAOS = [
  { name: 'Kazık', from: ['saldiri'], n: 2 },
  { name: 'Masa', from: ['masa'], n: 2 },
  { name: 'Koz', from: ['ekonomi', 'savunma', 'bilgi', 'risk'], n: 1 },
  { name: 'Blöf', from: ['blof'], n: 2 },
];
// cls: sınıfı; short: kartın üstündeki kısa yazı; when: ne zaman kullanılır (kesin kontrol rounds, seated, min ve block alanlarındadır);
// mix: başka kart ya da kuralla karşılaşınca ne olur. Mevcut etkileri anlatır, değiştirmez.
const META = {
  half: { cls: 'ekonomi', short: 'Kazanırsan yarı fiyat', when: 'Yarıştayken',
    mix: { raise: 'Pay, yarıya inmemiş ihale fiyatından hesaplanır.', fhalf: 'Rakipler ikisini ayırt edemez.' } },
  raise: { cls: 'ekonomi', short: 'Öndeki alırsa sana pay öder', when: 'Bir rakip öndeyken',
    mix: { half: 'Pay, ihale fiyatından hesaplanır.', coin: 'Kart bedavaya gelse de pay ödenir.', fbid: 'Kart öncekine kalırsa pay düşer.', escape: 'Kart öncekine kalırsa pay düşer.' } },
  doping: { cls: 'ekonomi', short: 'Satıştaki kart +5 puan', when: 'Yarıştayken',
    mix: { poison: 'Toplanır.', bomb: 'Toplanır.', doping: 'İki kişi yaparsa bir kez sayılır.', swap: 'Yeni gelen karta geçer.' } },
  mute: { cls: 'saldiri', short: 'Rakip teklif veremez', when: 'Yarıştayken',
    mix: { fpass: 'Çekilmiş görünen seçilemez.', escape: 'Öndeki kaçsa da susturulamaz.' } },
  force: { cls: 'saldiri', short: 'Teklifi rakibin üstüne at', when: 'Açık teklifte',
    mix: { fbid: 'Sahte teklifin üstüne gerçek teklif koyar.' } },
  poison: { cls: 'saldiri', short: 'Satıştaki kart −10 puan', when: 'Her ihalede',
    mix: { poison: 'İki kişi zehirlerse bir kez sayılır.', doping: 'Toplanır.', bomb: 'Toplanır.', swap: 'Yeni gelen karta geçer.' } },
  bomb: { cls: 'saldiri', short: 'Elden ele dolaşır, −7', when: 'Dolaşan bomba yokken',
    mix: { bomb: 'Aynı anda tek bomba olur.', shield: 'Bomba atanın elinde kalır.', mirror: 'Bomba atanın elinde kalır.', poison: 'Toplanır.' } },
  blind: { cls: 'saldiri', short: 'Rakip fiyatı göremez', when: 'Açık teklifte',
    mix: { yalan: 'Gözü bağlı olan suçlama yapamaz.' } },
  redcard: { cls: 'saldiri', short: 'Rakip ilk ihaleye giremez', when: 'Her ihalede',
    mix: { redcard: 'Cezası bekleyene ikinci kez verilmez; başka giren yoksa ceza bekler.' } },
  grabcard: { cls: 'saldiri', short: 'Rakipten bir kart çal', when: 'Her ihalede',
    mix: { grabcard: 'Sende olan kart çalınmaz.' } },
  hammer: { cls: 'savunma', short: 'Kalan süre 3 saniye', when: 'Teklif varken',
    mix: { force: 'Yeni teklif sayılır, süre 3 saniyeye döner.', swap: 'Yeni gelen karta 5 saniye verilir.', fspy: 'Süre en fazla 3 saniye olur.' } },
  shield: { cls: 'savunma', short: 'İlk saldırıyı engeller', when: 'Her ihalede kurulur',
    mix: { bomb: 'Bomba atanın elinde kalır.', mute: 'Engeller.', blind: 'Engeller.', redcard: 'Engeller.', force: 'Engeller.', grabcard: 'Engeller.', mirror: 'Aynı anda yalnız biri kurulu olur.', ifra: 'İz görünmez, İftira harcanmaz.' } },
  mirror: { cls: 'savunma', short: 'İlk saldırıyı geri çevirir', when: 'Her ihalede kurulur',
    mix: { bomb: 'Bomba atanın elinde kalır.', mute: 'Geri çevirir.', blind: 'Geri çevirir.', redcard: 'Geri çevirir.', force: 'Geri çevirir.', grabcard: 'Geri çevirir: atanın bir kartı sana geçer.', shield: 'Aynı anda yalnız biri kurulu olur.', ifra: 'Saldırı, adı kullanılan kişiye döner.' } },
  antidote: { cls: 'savunma', short: 'Eksi puanı siler', when: 'Her ihalede',
    mix: { poison: 'Siler.', bomb: 'Kadrondaki kartın bomba eksisini siler.', doping: 'Artı puana dokunmaz.', fneedle: 'Boşa gider.' } },
  scope: { cls: 'bilgi', short: 'Sıradakini ve aralığını gör', when: 'Sırada kart varken',
    mix: { swap: 'Değiştir kullanılırsa bilgi silinir.', disguise: 'Dürbün gerçeği gösterir.' } },
  coin: { cls: 'ekonomi', short: 'Ya bedava ya iki katı', when: 'Yarıştayken',
    mix: { raise: 'Kart bedavaya gelse de pay ödenir.', force: 'Paranın yarısını aşan teklif üstüne atılamaz.', puff: 'Şişen fiyat da paranın yarısını geçemez.' } },
  swap: { cls: 'risk', short: 'Kart gider, sıradaki gelir', when: 'Sırada kart varken',
    mix: { scope: 'Eski bilgi silinir.', disguise: 'Sıradakine kurulan perde onunla gelir.', yalan: 'Teklif aynı kaldığı için suçlama sürer.' } },
  towheel: { cls: 'risk', short: 'İhale iptal, kart çarka', when: 'İki kişi varken',
    mix: { fbid: 'Teklifler boşa gider.', yalan: 'İhale iptal sayılır, suçlama hakkı geri verilir.' } },
  pact: { cls: 'masa', short: 'Böl ya da Çal', when: 'Her ihalede',
    mix: { mix: 'Seçim sürerken eller karışsa da ortaklık sürer.' } },
  trojan: { cls: 'masa', short: 'Hediye mi tuzak mı?', when: 'Her ihalede',
    mix: { fcash: 'Tuzak, gerçekte ne varsa onu alır.' } },
  tribute: { cls: 'masa', short: 'Öde ya da −4 puan', when: 'Rakibin kadrosu boş değilken',
    mix: { shield: 'Haraç bir karardır, Kalkan tutmaz.', mirror: 'Haraç bir karardır, Ayna çevirmez.', mute: 'Nefes hakkı olandan haraç istenmez; ikisi de turdaki saldırı sınırına sayılır.', antidote: 'Kadrondaki kartın haraç eksisini siler.' } },
  bet: { cls: 'masa', short: 'Puanına iddiaya gir', when: 'Her ihalede',
    mix: { fspy: 'Bakmış görünüp iddiaya girebilirsin.', disguise: 'İddia gerçek karta girilir; rakip maskeyi görür.', swap: 'İddia ilk kartta kalır.', poison: 'İddiayı değiştirmez.', doping: 'İddiayı değiştirmez.' } },
  revenge: { cls: 'masa', short: 'Suçluyu bul, −6', when: 'İmzasız bir saldırı yediysen',
    mix: { ifra: 'Sahte iz seni masuma yollayabilir.', mole: 'Resmen açıklanan saldırının hesabı sorulmaz.', antidote: 'Kadrondaki kartın intikam eksisini siler.', shield: 'Kalkan tutmaz.' } },
  mole: { cls: 'masa', short: 'Kimin yaptığını öğren', when: 'Biten ihalelerde imzasız saldırı varken',
    mix: { ifra: 'Köstebek kanmaz, gerçeği görür.', revenge: 'Öğrendiğinle intikam alabilirsin; resmen açıklarsan alamazsın.' } },
  mix: { cls: 'masa', short: 'Herkesten bir kart kayar', when: 'İki kişide kart varken',
    mix: { grabcard: 'Seçim sürüyorsa kalan kartlardan yapılır.', shield: 'Kurulu Kalkan kalır.', mirror: 'Kurulu Ayna kalır.', ifra: 'İmzasızdır, sahte iz bırakabilir.' } },
  bribe: { cls: 'masa', short: 'Para ver, ihaleden çekilsin', when: 'Açık teklifte',
    mix: { duel: 'Düello başlarsa ya da ihale biterse teklif düşer, kart ve para geri döner.', fpass: 'Çekilmiş görünene teklif edilemez.', fbid: 'Çekilen, üstündeki teklif sahteyse kartı yine alabilir.' } },
  hitman: { cls: 'masa', short: 'Birine Sustur attır', when: 'Susturulabilecek biri varken',
    mix: { shield: 'Sustur’u Kalkan tutar.', mirror: 'Sustur tetikçiye döner.', revenge: 'Tetikçi de parayı veren de suçludur.', mole: 'Köstebek tetikçiyi görür, parayı vereni değil.' } },
  blackmail: { cls: 'masa', short: 'Öde ya da kartların görünsün', when: 'Rakibin elinde kart varken',
    mix: { shield: 'Şantaj bir karardır, Kalkan tutmaz.', mirror: 'Şantaj bir karardır, Ayna çevirmez.', grabcard: 'Açılan kart sonradan el değiştirebilir.' } },
  versus: { cls: 'masa', short: 'Mini çark, kaybeden öder', when: 'Her ihalede',
    mix: { fcash: 'Gerçek para konur; yetmiyorsa kabul edemez.' } },
  fspy: { cls: 'blof', short: 'Biri puana bakmış görünsün', when: 'Casus hakkı varken',
    mix: { fcash: 'Görünen paradan casus ücreti de düşer.', swap: 'Yeni karta bakılmamış sayılır.' } },
  fbid: { cls: 'blof', short: 'Almadan fiyatı yükselt', when: 'Bir rakip öndeyken',
    mix: { duel: 'Düello başlatacak kadar yükseltilemez.', escape: 'Üst üste gelirse gerçek teklife kadar geri gidilir.', yalan: 'Teklif öndeyken yakalanabilir.' } },
  fpass: { cls: 'blof', short: 'Çekilmiş görün', when: 'Önde değilken',
    mix: { mute: 'Rakip seni susturamaz; istersen susturulmuş görünürsün.', ifra: 'Susturulmuş görünürsen iftira ettiğin kişi suçlu görünür.' } },
  fcash: { cls: 'blof', short: '3 ihale paranı yanlış göster', when: 'Her ihalede',
    mix: { fspy: 'Etkiler toplanır.', coin: 'Öndeyken en az teklifinin iki katı paran görünür.', fbid: 'Öndeyken en az teklifin kadar paran görünür.' } },
  puff: { cls: 'blof', short: 'Teklifin fazla görünsün', when: 'Teklif vermeden önce',
    mix: { duel: 'Düello başlarsa şişirilen fiyat gerçek olur.', yalan: 'Şişirme sürerken yakalanabilir.' } },
  escape: { cls: 'blof', short: 'Öndeyken gizlice kaç', when: 'Sen öndeyken',
    mix: { fbid: 'Üst üste gelirse gerçek teklife kadar geri gidilir.', yalan: 'Kaçıştan sonra yakalanabilir; önceki suçlamayı doğru yapmaz.' } },
  disguise: { cls: 'blof', short: 'Sıradakini başkası göster', when: 'Sırada kart varken', mix: { scope: 'Dürbün gerçeği gösterir.' } },
  fneedle: { cls: 'blof', short: 'Karta dokunmuş gibi yap', when: 'Her ihalede',
    mix: { poison: 'Aynı uyarıyı verir.', doping: 'Aynı uyarıyı verir.', antidote: 'Panzehiri boşa harcatır.', ifra: 'İmzasızdır, sahte iz bırakabilir.' } },
  fhalf: { cls: 'blof', short: 'İndirimin varmış gibi yap', when: 'Yarıştayken',
    mix: { half: 'Aynı görünür ama tam fiyat ödersin.', coin: 'Adın yazan jokerle aynı ihalede kullanılmaz.' } },
  ifra: { cls: 'blof', short: 'Kazığını arkadaşına yık', when: 'Her ihalede',
    mix: { mute: 'İmzasız her işte olduğu gibi sahte parmak izi bırakır.', fpass: 'Susturulmuş görünürsen onu suçlu gösterir.' } },
};
const OPEN = ['open', 'mystery'];
const ALL = [...OPEN, 'sealed', 'duel', 'reverse'];
// Rakibi doğrudan hedef alanlar: hedef şartları ve etkileri etki.js içinde, burada sadece tanımları var.
const ATTACKS = ['mute', 'blind', 'redcard', 'force', 'grabcard', 'bomb'];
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
  const armed = (room, p) => (room.guards?.[p.id] ? 'Zaten kurulu bir savunman var.' : null);
  const noNext = (room) => (g.nextUp(room) ? null : 'Bu turda sırada kimse yok.');
  // Sıradaki kart yerine rakiplere gösterilecek kayıt. Bu maçta görülen ya da daha önce maske olan biri seçilmez: yalan hemen anlaşılırdı.
  // yildiz: mevkinin en iyi beşte biri; vasat: ortanın altı (en dipteki değil, o da inandırıcı olmaz).
  function double(room, kind) {
    const c = g.cat(room);
    const real = c.byId[g.nextUp(room)];
    const free = c.items.filter((x) => x.slot === real.slot && x.id !== real.id && x.id !== room.auction.item && !g.owned(room).has(x.id) && !room.shown.includes(x.id) && !room.masks?.includes(x.id)).sort((x, y) => y.rating - x.rating);
    const top = Math.ceil(free.length * 0.2);
    const low = free.slice(Math.max(top, Math.floor(free.length * 0.55)), Math.ceil(free.length * 0.85));
    return g.pick(kind === 'yildiz' ? free.slice(0, top) : low.length ? low : free.slice(-1));
  }

  const jokers = {
    half: {
      icon: '✂️', name: 'İndirim', desc: 'Bu ihaleyi kazanırsan yarı fiyat ödersin.', rounds: ALL,
      use: (room, p, a) => { a.half = add(a.half, p.id); },
    },
    coin: {
      icon: '🎰', name: 'Yazı tura', desc: 'Bu ihalede paranın en fazla yarısını teklif edebilirsin. Kazanırsan para atılır: ya bedava alırsın ya iki katını ödersin.', rounds: ALL,
      block: (room, p, a) => g.coinBlock(room, p, a),
      use: (room, p, a) => { a.coin = add(a.coin, p.id); },
    },
    scope: {
      icon: '🔭', name: 'Dürbün', desc: `Sırada kim var, puanı hangi ${R.range} puanlık aralıkta, sadece sen görürsün.`, rounds: ALL, seated: false, block: noNext,
      use: (room, p, a) => {
        const item = g.nextUp(room);
        const lo = Math.max(40, Math.min(100 - R.range, g.cat(room).byId[item].rating - g.rnd(R.range))); // gerçek puan aralığın neresinde, belli değil
        a.scope = { ...a.scope, [p.id]: { item, lo } };
        room.scoped = { ...room.scoped, [p.id]: { item, lo } }; // o kart satışa gelince hatırlatılır
      },
    },
    mute: {
      icon: '🤐', name: 'Sustur', anon: true, desc: 'Seçtiğin rakip bu ihalede artık teklif veremez. Öndekine işlemez.', rounds: [...OPEN, 'sealed', 'reverse'], seated: false, // çekilen de susturabilir: yoksa üç kişide kimin yaptığı hemen belli olurdu
    },
    shield: {
      icon: '🛡️', name: 'Kalkan', desc: 'Gizlice kurulur ve bekler. Sana gelen ilk saldırıyı engeller. Kimin attığını söylemez.', rounds: ALL, seated: false, secret: true,
      block: armed, use: (room, p) => { room.guards = { ...room.guards, [p.id]: 'shield' }; },
    },
    mirror: {
      icon: '🪞', name: 'Ayna', desc: 'Gizlice kurulur ve bekler. Sana gelen ilk saldırı atana döner, adı ortaya çıkar. İftira varsa suçu üstüne atılana döner.', rounds: ALL, seated: false, secret: true,
      block: armed, use: (room, p) => { room.guards = { ...room.guards, [p.id]: 'mirror' }; },
    },
    antidote: {
      icon: '🧴', name: 'Panzehir', desc: 'Satıştaki karttaki zehri ya da kadrondaki bir kartın zehir ve bomba eksisini siler. Artılara dokunmaz. Satıştaki kart temizse boşa gider, bunu kimse önceden söylemez.', rounds: ALL, seated: false,
      options: (room, p) => [{ id: 'sale', label: '🔨 Satıştaki kart' }, ...p.roster.filter((r) => r.bad < 0).map((r) => ({ id: r.itemId, label: `${g.cat(room).byId[r.itemId].name} (${r.bad})` }))],
      use: (room, p, a, target) => g.cure(room, p, target),
    },
    raise: {
      icon: '💸', name: 'Kabart', desc: `Şu an önde olan alırsa, fiyatın %20’sini sana öder ($${R.raise.min}-${R.raise.max}).`, rounds: [...OPEN, 'duel'], seated: false, leader: true,
      block: (room, p, a) => (!a.bidder ? 'Henüz önde olan yok.' : a.bidder === p.id ? 'Önde sen varsın, kendine kullanamazsın.' : null),
      use: (room, p, a, target) => {
        if (target && target !== a.bidder) fail('Önde olan değişti, tekrar bak.');
        a.raise = add(a.raise, { by: p.id, of: a.bidder });
        return a.bidder;
      },
    },
    force: {
      icon: '🫵', name: 'Sen al', anon: true, whisper: true, desc: `Fiyat $${R.force} artar ve teklif seçtiğin rakibin olur. Diğerleri onu kendi teklifi sanar. Parası yetmezse kart boşa gider.`, rounds: OPEN, seated: false,
    },
    hammer: {
      icon: '⏱️', name: 'Çekiç', desc: 'Kalan süre 3 saniyeye iner. Bu ihalede her yeni teklif süreyi en fazla 3 saniyeye getirir.', rounds: OPEN, seated: false,
      block: (room, p, a) => (!a.high ? 'Önce biri teklif vermeli.' : a.deadline - Date.now() <= R.hammer ? 'Zaten 3 saniyeden az kaldı.' : null),
      use: (room, p, a) => { a.hammer = true; a.deadline = 0; a.total = R.hammer; g.extend(room, R.hammer); },
    },
    poison: {
      icon: '☠️', name: 'Zehir', anon: true, touch: true, desc: `Satıştaki kart ${-R.poison} puan düşer. Herkes “Biri bu karta dokundu” görür, ne olduğu satılınca çıkar. Sen alırsan sana da işler.`, rounds: ALL, seated: false, secret: true,
      use: (room, p, a) => { a.poison = add(a.poison, p.id); }, // etkisi bir kez: addToRoster
    },
    bomb: {
      icon: '💣', name: 'Bomba', desc: 'Bombayı bir rakibin eline verirsin, kimde olduğunu herkes görür. Tutan, her ihalede bir kez başkasına atabilir. 2-4 ihale sonra patlar: tutanın son aldığı −7.', rounds: ALL, seated: false,
      block: (room) => g.bombBlock(room),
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
    },
    redcard: {
      icon: '⛔', name: 'Kırmızı kart', anon: true, desc: 'Seçtiğin rakip girebileceği ilk ihaleye giremez. Tur değişse de ceza bekler.', rounds: ALL, seated: false,
    },
    grabcard: {
      icon: '🃏', name: 'Kart çal', anon: true, desc: 'Seçtiğin rakibin iki kartını görür, birini alırsın. 6 saniyen var.', rounds: ALL, seated: false,
    },
    doping: {
      icon: '💉', name: 'Doping', anon: true, touch: true, desc: `Satıştaki kart ${R.doping} puan artar, kim alırsa ona yarar. Herkes “Biri bu karta dokundu” görür, ne olduğu satılınca çıkar.`, rounds: ALL, seated: false, secret: true,
      use: (room, p, a) => { a.doping = add(a.doping, p.id); },
    },
  };

  // Masa kartları: kuralları ve cevapları masa.js içinde, hepsi çekilenlere ve bu mevkide kadrosu dolanlara da açık.
  const T = makeTable.RULES;
  const table = {
    pact: {
      icon: '🤝', name: 'Ortaklık', targeted: true, desc: `Bir rakibe ortaklık önerirsin. Kabul ederse ikiniz de gizlice Böl ya da Çal seçersiniz. İkisi de Böl: $${T.pact.both} ve $${T.pact.both}. Biri çalarsa $${T.pact.steal} onun. İkisi de Çal: ikinizden de $${T.pact.lose} gider. Reddederse kart elinde kalır.`,
    },
    trojan: {
      icon: '🐴', name: 'Truva atı', targeted: true, step: 'Pakete ne koyuyorsun?', desc: `Rakibine paket yollarsın, içini sen seçersin. Hediyeyi açarsa o $${T.trojan.gift}, sen $${T.trojan.thanks} alırsın. Tuzağı açarsa $${T.trojan.trap} doları senin olur, açmazsa sen ona $${T.trojan.fine} ödersin.`,
    },
    tribute: {
      icon: '🦹', name: 'Haraç', targeted: true, desc: `Rakibin karar verir: ya sana $${T.tribute.pay} öder ya da son aldığı ${-T.tribute.points} puan düşer.`,
    },
    bet: {
      icon: '🎯', name: 'İddia', targeted: true, step: 'Sen hangi taraftasın?', desc: `Satıştaki kartın gerçek puanına iddiaya girersin. Kaybeden $${T.bet.stake} öder. Mevki sonunda puanlar açılınca belli olur; zehir, doping ve jokerler sayılmaz. Reddederse kart elinde kalır.`,
    },
    revenge: {
      icon: '⚔️', name: 'İntikam', targeted: true, min: 3, step: 'Neyin hesabı?', desc: `Sana yapılan imzasız bir saldırıyı, sonra suçluyu seçersin. Doğruysa son aldığı ${-T.revenge.points} puan düşer. Yanlışsa ona $${T.revenge.fine} ödersin.`,
    },
    mole: {
      icon: '🐀', name: 'Köstebek', min: 3, desc: 'Biten ihalelerdeki son imzasız saldırıyı gerçekte kimin yaptığını sadece sen öğrenirsin. İstersen maç bitmeden herkese resmen açıklarsın. İftira onu kandıramaz.',
    },
    mix: {
      icon: '🌪️', name: 'Ortalığı karıştır', anon: true, desc: 'Herkesin elinden rastgele bir kart bir başkasına geçer. Herkes neyi verdiğini ve neyi aldığını görür. Kurulu Kalkan ve Ayna durur.',
    },
    // Buradan aşağısı sadece Kaos'ta dağıtılır.
    bribe: {
      icon: '💼', name: 'Rüşvet', kaos: true, targeted: true, rounds: OPEN, desc: `Bir rakibe bu ihaleden çekilmesi için $${T.bribe.pay} teklif edersin. Kabul ederse para onun, ihalede yok. Önde olana teklif edilmez. Reddederse kart elinde kalır.`,
    },
    hitman: {
      icon: '🥷', name: 'Kiralık katil', kaos: true, targeted: true, secret: true, min: 3, step: 'Kim susturulsun?', ask: 'Kime yaptırıyorsun?', desc: `Bir arkadaşına $${T.hitman.pay} verip bir başkasına Sustur attırırsın. Teklifi sadece o görür. Kabul ederse Sustur onun elinden çıkar. Reddederse kart elinde kalır.`,
    },
    blackmail: {
      icon: '📸', name: 'Şantaj', kaos: true, targeted: true, desc: `Rakibin karar verir: ya sana $${T.blackmail.pay} öder ya da elindeki rastgele ${T.blackmail.cards} kart herkese açıklanır.`,
    },
    versus: {
      icon: '🌀', name: 'Ya sen ya ben', kaos: true, targeted: true, desc: `Rakibin kabul ederse ikiniz için bir mini çark döner, şans yarı yarıya. Kaybeden kazanana $${T.versus.stake} öder. Reddederse kart elinde kalır.`,
    },
  };
  for (const [k, c] of Object.entries(table)) {
    Object.assign(c, { rounds: c.rounds || ALL, seated: false, table: true, block: (room, p) => g.masa().block(room, p, k), use: (room, p, a, v) => g.masa().use[k](room, p, a, v) });
    if (c.targeted) Object.assign(c, { targets: (room, p) => g.masa().targets(room, p, k), barred: (room, p) => g.masa().barred(room, p, k) });
    if (c.step || k === 'mole') c.options = (room, p) => g.masa().options[k](room, p);
  }
  Object.assign(jokers, table);

  const NAMED = (k) => !jokers[k].anon && !jokers[k].secret; // kullananın adı herkese yazılan jokerler
  const bluffs = {
    fspy: {
      icon: '🕵️', name: 'Sahte casus', desc: 'Sen ya da seçtiğin arkadaşın casusla puana bakmış görünür. Yüzünü de sen seçersin: 🤩 iyi, 😬 kötü. Bedava, casus hakkı gitmez.', rounds: ALL,
      options: (room, p) => g.spyFaces(room, p).flatMap((x) => [['iyi', '🤩'], ['kotu', '😬']].map(([m, t]) => ({ id: `${x.id}:${m}`, label: `${t} ${x.id === p.id ? 'Sen' : x.name}` }))),
      block: (room, p) => need(g.spyFaces(room, p), 'Casusa hakkı ve parası olan kalmadı, kimse inanmaz.'),
      use: (room, p, a, target) => {
        const [id, mood] = String(target || '').split(':');
        if (!g.spyFaces(room, p).some((x) => x.id === id) || !['iyi', 'kotu'].includes(mood)) fail('Kim bakmış, yüzü nasıl görünsün, seç.');
        a.fakeSpies = add(a.fakeSpies, { pid: id, by: p.id, mood });
        g.looked(a, id);
        g.askMood(room, id, mood);
        if (a.mode !== 'reverse') g.extend(room, 5000);
        return target;
      },
    },
    fbid: {
      icon: '💰', name: 'Sahte teklif', desc: `Fiyatı seçtiğin kadar ($${R.fake[0]}-${R.fake[1]}) yükseltirsin. Kimse geçmezse kart sana kalmaz, bir önceki teklif verene onun fiyatından gider.`, rounds: OPEN, bids: true,
      options: (room, p, a) => g.fakeSteps(room, p).map((n) => ({ id: n, label: `+$${n}` })),
      block: (room, p, a) => (!a.bidder ? 'Önce başka biri teklif vermeli.' : a.bidder === p.id ? 'Önde zaten sen varsın.' : g.capOf(a, p) < g.shownHigh(a, p.id) + R.fake[0] ? 'Paran yetmiyor, kimse inanmaz.' : need(g.fakeSteps(room, p), 'Şu an gerçek teklif düello başlatır, sahtesi belli olur.')),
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
      icon: '💵', name: 'Sahte bütçe', desc: `Sıradaki ihaleden başlayarak ${R.cash} ihale boyunca rakipler paranı yanlış görür. Harcadıkça o da düşer, sonunda ortaya çıkar.`, rounds: ALL, seated: false, quiet: true,
      block: (room, p) => (room.cash?.[p.id] ? 'Sahte bütçen zaten sürüyor.' : need(g.cashOptions(room, p), 'Paranı inandırıcı şekilde değiştiremezsin.')),
      options: (room, p) => g.cashOptions(room, p).map(([id, n]) => ({ id, label: `${id === 'az' ? 'Az' : 'Çok'} göster: $${n}` })),
      use: (room, p, a, target) => {
        const hit = g.cashOptions(room, p).find(([id]) => id === target);
        if (!hit) fail('Az mı çok mu görünsün, seç.');
        room.cash = { ...room.cash, [p.id]: { off: hit[1] - p.budget, left: R.cash, on: false } };
      },
    },
    puff: {
      icon: '🎈', name: 'Şişirme', desc: `Bu ihaledeki sonraki teklifin rakiplere seçtiğin kadar ($${R.puff[0]}-${R.puff[1]}) fazla görünür. Kazanırsan gerçek fiyatı ödersin. Teklif vermezsen kart elinde kalır.`, rounds: OPEN, secret: true, quiet: true,
      options: () => span(R.puff).map((n) => ({ id: n, label: `+$${n}` })),
      block: (room, p, a) => (a.bidder === p.id ? 'Önde zaten sen varsın. Teklif vermeden önce kullan.' : g.capOf(a, p) < g.shownHigh(a, p.id) + 1 + R.puff[0] ? 'Paran o kadar yok, kimse inanmaz.' : null),
      use: (room, p, a, target) => { a.puffArm = { ...a.puffArm, [p.id]: choose(span(R.puff), Number(target), 'Kaç dolar fazla görünsün, seç.') }; },
    },
    escape: {
      icon: '🏃', name: 'Kaçış', desc: 'Öndeyken gizlice vazgeçersin. Kimse geçmezse kart bir önceki teklif verene, onun fiyatından kalır.', rounds: OPEN, secret: true,
      block: (room, p, a) => (a.bidder !== p.id ? 'Önce en yüksek teklif sende olmalı.' : !a.bids.some((b) => b.pid !== p.id && !g.player(room, b.pid)?.left) ? 'Senden önce teklif veren yok, kimseye kalmaz.' : null),
      use: (room, p, a) => { a.bids.at(-1).fake = true; },
    },
    disguise: {
      icon: '🥸', name: 'Kılık değiştir', desc: 'Sıradaki kart rakiplere bir yıldız ya da vasat biri gibi görünür. Gerçeği sadece sen bilirsin, satılınca maske düşer.', rounds: ALL, seated: false, secret: true, next: true, anon: true, block: noNext,
      options: () => [{ id: 'yildiz', label: '🌟 Yıldız göster' }, { id: 'vasat', label: '🥱 Vasat göster' }],
      use: (room, p, a, target) => {
        const as = double(room, choose(['yildiz', 'vasat'], target, 'Yıldız mı vasat mı görünsün, seç.'));
        if (!as) fail('Yerine geçecek kimse kalmadı.');
        room.masks = add(room.masks, as.id);
        veil(room, p, 'disguise', { as: as.id });
      },
    },
    fneedle: {
      icon: '🪡', name: 'Sahte iğne', anon: true, touch: true, desc: 'Herkes “Biri bu karta dokundu” görür ama hiçbir şey olmamıştır. Zehir mi doping mi diye düşünsünler. Satılınca ortaya çıkar.', rounds: ALL, seated: false, secret: true,
      use: () => {},
    },
    fhalf: {
      icon: '🏷️', name: 'Sahte indirim', desc: 'İndirim jokerini kullanmış görünürsün. Kazanırsan tam fiyatı ödersin.', rounds: ALL,
      block: (room, p, a) => (a.cards?.some((x) => x.pid === p.id && !x.fake && NAMED(x.key)) ? 'Bu ihalede adın yazan bir joker kullandın, ikincisine kimse inanmaz.' : null),
      use: (room, p, a) => { a.cards = add(a.cards, { pid: p.id, key: 'half', target: null, fake: true, high: a.high }); a.fakeHalf = add(a.fakeHalf, p.id); },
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
  for (const k of ATTACKS) all[k].attack = true;
  return all;
};
Object.assign(module.exports, { RULES, CLASSES, DEAL, DEAL_KAOS });
