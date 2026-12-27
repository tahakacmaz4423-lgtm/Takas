// Gecenin Gerçekleri ve Sabıka Kaydı: sadece sunucunun gizli olay kaydından (room.log) cümle kurar.
// Kural: her cümle kayıttaki alanlarla doğrulanabilir olmalı. Niyet okunmaz, sesli konuşulanlar hakkında iddia yazılmaz.
// Çarkın kime çıktığı ve geliştirici modu kayıtta yoktur, burada da yazılmaz.
const crypto = require('crypto');
const rnd = (n) => crypto.randomInt(n);
const pick = (l) => l[rnd(l.length)];
const MAX = 8; // bir maçta en fazla bu kadar gerçek
const MEMORY = 3; // son bu kadar maçta söylenen cümle tekrar edilmez

// ---------- Türkçe ekler: Can'ı, Ece'nin, Mert'e, Ali'den ----------
const DIGIT = ['sıfır', 'bir', 'iki', 'üç', 'dört', 'beş', 'altı', 'yedi', 'sekiz', 'dokuz'];
const SOFT = /(kemal|cemal|celal|bilal|nihal|hilal|meral|zuhal|iclal|ikbal|resul)$/; // ince okunan "l": Kemal'in, Resul'ün
const TENS = ['', 'on', 'yirmi', 'otuz', 'kırk', 'elli', 'altmış', 'yetmiş', 'seksen', 'doksan'];
function suffix(name, kind) {
  let w = name.toLocaleLowerCase('tr').replace(/â/g, 'a').replace(/î/g, 'i').replace(/û/g, 'u').replace(/[^\p{L}\p{N}]/gu, '');
  const num = w.match(/\d+$/)?.[0];
  if (num) w = num.at(-1) !== '0' ? DIGIT[num.at(-1)] : TENS[num.at(-2)] || (num.length > 2 ? 'yüz' : 'sıfır');
  // Sesli harfi olmayan ad (MRT) harf harf okunur ve "e" ile biter.
  const last = w.match(/[aeıioöuü](?=[^aeıioöuü]*$)/)?.[0];
  if (!last) w = 'e';
  const v = SOFT.test(name.toLocaleLowerCase('tr')) ? { a: 'e', u: 'ü' }[last] || last : last || 'e';
  const open = /[aeıioöuü]$/.test(w);
  const hard = /[fstkçşhp]$/.test(w);
  const e = 'aıou'.includes(v) ? 'a' : 'e';
  const i = { a: 'ı', ı: 'ı', e: 'i', i: 'i', o: 'u', u: 'u', ö: 'ü', ü: 'ü' }[v];
  const end = { i: (open ? 'y' : '') + i, in: `${open ? 'n' : ''}${i}n`, e: (open ? 'y' : '') + e, de: (hard ? 't' : 'd') + e, den: `${hard ? 't' : 'd'}${e}n` }[kind];
  return `${name}'${end}`;
}

// ---------- cümleler ----------
// {by}, {to}: oyuncular. İki noktadan sonrası ek: i (Can'ı), in (Can'ın), e (Can'a), de, den. Diğerleri: item, card, as, price, real, shown, n.
const LINES = {
  zehir: ['{to}, {item} kartına ${price} verdi. Zehir {by:den} ikramdı.', '{item} zehirliydi. Şişe {by:in}, hesap {to:in}.', '{by} karta zehri koydu, {to} kartı kadroya koydu. Tam bir ekip işi.', '−10’un adresi: {to}. Göndereni: {by}.', '{to:in} kadrosundaki {item} zehirli. Aşçıya teşekkürler: {by}.', '{by} {item} kartını zehirledi, {to} afiyetle aldı.', '{item} için kazanan {to}, kazandıran {by}. Kazandırdığı: −10.'],
  kendi: ['{by} {item} kartını zehirledi. Sonra kendisi aldı. Alkış.', 'Zehri atan: {by}. Zehri yiyen: yine {by}.', '{by} bu gece kendine kazık atan tek kişi oldu: {item}, −10.', '{item} kartının zehrini {by} hazırladı, {by} içti.', '{by:in} en başarılı kurbanı: {by}.', 'Kazdığı kuyunun adı {item}, içindeki {by}.'],
  doping: ['{by} {item} kartına doping yaptı. Kart {to:e} gitti. Hayır işi.', '{to:in} +5 puanı {by:den} hediye. Geri verilmiyor.', '{by} iğneyi vurdu, {to} kartı aldı. Sponsorluk böyle bir şey.', '{item} kartının doktoru {by}, sahibi {to}.', '{by} bu gece {to:in} kadrosuna bedava çalıştı.', 'Doping {by:den}, puan {to:e}. Yanlış adrese teslimat.'],
  iftira: ['Parmak izi {to:i} gösterdi. {to} masumdu. Parmağın sahibi {by}.', '{by} işi yaptı, imzayı {to:in} adına attı.', '{to} o işi yapmadı. İzi oraya {by} koydu.', 'Dosya yeniden açıldı: suçlu {to} değil, {by}.', '{by:in} kazığında {to:in} izi vardı. Mahkeme {to:den} özür diler.', 'Sahte parmak izi atölyesi: {by}. Son müşterisi: {to}.', '{to} için beraat kararı çıktı. {by} salondan ayrılmasın.'],
  sustur: ['{to:i} susturan {by} idi.', '{to:in} ağzındaki bandın üstünde {by:in} parmağı var.', '{by} uzaktan kumandayı aldı, {to:in} sesini kapattı.', '{to} bir ihaleyi sessize alınmış geçirdi. Tuşa basan {by}.', 'Kim susturdu sorusunun cevabı: {by}. Susan: {to}.', '{by}, {to:e} bir ihalelik sessizlik hediye etti.'],
  korebe: ['{to:in} gözünü bağlayan {by} idi.', '{to} fiyatı göremezken {by} gayet iyi görüyordu.', 'Körebe oynatan {by}, ebe {to}.', '{by} ışıkları kapattı, karanlıkta {to} kaldı.', '{to:in} göz bandı {by:den}. İade alınmıyor.', '{to} bir ihaleyi radyodan takip etti. Yayını kesen {by}.'],
  kirmizi: ['{to:e} kırmızı kartı gösteren hakem {by} idi.', '{to} bir ihaleyi kulübeden izledi. Atan {by}.', 'VAR incelemesi bitti: {to:i} oyundan atan {by}.', '{by} cebinden kırmızıyı çıkardı, {to} soyunma odasına gitti.', '{to:in} bir maçlık cezası {by:den} geldi. İtiraz süresi doldu.', 'Kapıda {to:i} geri çeviren güvenlik: {by}.'],
  cal: ['{to:in} kayıp {card} kartı bulundu. {by:in} cebindeymiş.', '{by}, {to:den} {card} kartını aldı. Ödünç değildi.', '{to:in} elinden {card} kartını çeken {by} idi.', 'Kayıp eşya bürosu: {card}. Kaybeden {to}, bulan (!) {by}.', '{by} {to:in} eline uzandı, {card} ile geri döndü.', '{card} kartının yeni sahibi {by} oldu, eski sahibi {to} arkasından baktı.'],
  calkullan: ['{by}, {to:den} çaldığı {card} kartını bir de kullandı.', '{card} aslında {to:in} kartıydı. {by} çaldı ve oynadı.', '{to:in} {card} kartı sahneye çıktı, ama {by:in} elinden.', '{by} {card} kartını {to:den} çalıp harcadı. İade yok, fiş yok.', 'Mal {to:in}, kullanan {by}: {card}.', '{by} çalıntı {card} ile iş çevirdi. Asıl sahibi {to}.'],
  senal: ['{item} için o teklifi {to} vermedi. Üstüne {by} attı.', '{to} gerçekten basmamıştı. Basan {by}. Fatura: ${price}.', '{by} ısmarladı, {to} ödedi: {item}, ${price}.', '{to:in} {price} dolarlık {item} macerasının yazarı {by}.', '{item} kartını {to} istemedi, {by} çok istedi. {to:in} almasını yani.', '{by} parmağıyla {to:i} gösterdi, kart gitti: {item}, ${price}.'],
  bomba: ['Bombayı ortaya {by} attı, {to:in} elinde patladı: {item}, −7.', '{to:in} {item} kartı bombadan nasibini aldı. İlk fitili yakan {by}.', 'Patlama raporu: yer {to:in} kadrosu, ilk şüpheli {by}.', 'Sıcak patates bitti. Başlatan {by}, elinde kalan {to}.', '{item} artık yedi puan hafif. {by} başlattı, {to} taşıdı.', 'Bomba {by:den} çıktı, {to:in} {item} kartında durdu.', '{to} bombayı elinden çıkaramadı. Fatura {item} kartına, imza {by:e} ait.'],
  bombakendi: ['{by} bombayı masaya saldı, masa {by:e} geri verdi. Giden: {item}, −7.', 'Bombayı başlatan {by}. Bombayı patlatan yine {by}.', '{by} bir bomba gönderdi. Bomba adresi unutmamış.', '{by:in} {item} kartı, {by:in} bombasıyla gitti. Kısa film gibi.', 'Bumerang ödülü: {by}. Kaybı: {item}, yedi puan.', '{by} bombayı attı, bomba {by:e} patladı. Fizik işte.'],
  aynamasum: ['{by} suçu {to:in} üstüne yıktı, Ayna da saldırıyı {to:e} çevirdi. {to} hiçbir şey yapmamıştı.', 'Ayna bile kandı: {card} saldırısı {by:den} çıktı, masum {to:e} döndü.', '{to} o {card} yüzünden ceza çekti. Kartı atan {by}.', 'Bu gecenin mağduru {to}. {by:in} {card} kartı ona geri tepti.', '{by} attı, Ayna çevirdi, {to} yedi. {to:in} tek suçu masada oturmaktı.', 'Yanlış adrese iade: {card}. Gönderen {by}, teslim alan {to}.'],
  aynakendi: ['{by} {to:e} {card} attı, Ayna geri yolladı. Paket {by:e} teslim edildi.', '{by} kendi {card} kartına yakalandı. Aynayı tutan {to}.', '{to} hiç kıpırdamadı. {by} kendi kendini vurdu: {card}.', '{by:in} {card} kartı gitti, {to:in} Aynasına bakıp geri geldi.', 'Aynaya karşı {card}: {by} 0, {to} 1.', '{by} {to:i} avlamaya çıktı, {by} avlandı.'],
  kalkan: ['{by} {to:e} {card} attı, {guard} tuttu. Kart çöpe.', '{to:in} {guard} kartı çalıştı. {by:in} {card} hevesi yarım kaldı.', '{by} duvara tosladı. Duvarın adı {guard}, sahibi {to}.', '{card} geldi, {guard} çıktı, {to} güldü. Atan {by} imiş.', '{to} o saldırıdan sıyrıldı. Kartını boşa harcayan {by}.', '{by:in} {card} kartı {to:e} ulaşamadı. {guard} kapıdaydı.'],
  sahibine: ['{by} {to:den} {card} çaldı, sonra {to:e} attı. Buna cesaret denir.', '{to} kendi {card} kartıyla vuruldu. Tetikteki {by}.', '{by} çaldığı {card} kartını sahibine iade etti, ama ters taraftan.', '{card}: önce {to:in} elindeydi, sonra {to:in} başında patladı. Aradaki kişi {by}.', '{by} silahı {to:den} aldı, {to:e} doğrulttu.', 'Kendi {card} kartını yiyen {to}, kartı çalıp atan {by}.'],
  panzehirbos: ['Kartta zehir yoktu. {by:in} iğnesi sahteydi, {to:in} Panzehiri gerçekti.', '{to} Panzehiri sahte iğnenin üstüne döktü. İğneci {by}.', '{by} boş şırınga salladı, {to} ilacı bitirdi.', '{to} tertemiz bir kartı temizledi. {by} sadece dokunmuş gibi yapmıştı.', 'Panzehir harcandı: {to}. Ortada zehir yoktu, sahte iğne {by:den}.', '{by} şaka yaptı, {to} eczaneye koştu.'],
  temizledi: ['{by} {item} kartını yıkadı. {to:in} zehri lavaboya gitti.', '{to} zehirledi, {by} temizledi: {item}.', '{by:in} Panzehiri tuttu, {to:in} zehri tutmadı.', '{item} zehirliydi, artık değil. Zehir {to:den}, ilaç {by:den}.', '{to} şişeyi boşalttı, {by} sildi. {item} sapasağlam.', 'Acil servis {by}, {item} kartını kurtardı. Zehri koyan {to}.'],
  indirimgaz: ['Fiyat ${at} iken {by} sahte İndirim açtı. {to} kartı ${price} ile aldı: {item}.', '{by:in} indirimi yalandı. {to:in} ödediği ${price} gerçekti.', '{item}: {by:in} sahte İndiriminden önce ${at}, sonunda ${price}. Alan {to}.', '{by} elinde kupon varmış gibi yaptı, kartı {to} aldı: ${price}.', '{by:in} indirimi hiç yoktu. Fiyat ${at} noktasından ${price} noktasına geldi, alan {to}.', 'O etiket sahteydi. Yapıştıran {by}, kasada {to}: ${price}.'],
  indirimtam: ['{by} İndirimi varmış gibi yaptı, sonra {item} için tam ${price} ödedi.', '{by:in} kuponu sahteydi, kasa tam çekti: ${price}.', 'Ekranlarda İndirim yazıyordu. {by} {item} için ${price} bayıldı.', '{item} indirimli değildi. Etiketi {by} kendi yapıştırmıştı.', '{by} indirim tabelası astı, içeride tam fiyat ödedi: ${price}.', 'Sahte İndirimin sahibi {by}, faturası ${price}. Rol icabı.'],
  dopingkayip: ['{by} {item} kartına doping yaptı, teklif de verdi. Kartı {to} götürdü.', '{by:in} +5 puanlık iğnesi {to:in} kadrosunda çalışıyor.', '{by} besledi, {to} büyüttü: {item}.', '{by} {item} için hem iğne hem teklif harcadı. Kazanan {to}.', 'Dopingli {item} kaçtı. Kaçıran {by}, yakalayan {to}.', '{by} kendi güçlendirdiği kartı {to:e} kaptırdı: {item}.'],
  casusad: ['{to} {item} için casus yollamamıştı. Onun adına yollayan {by}.', 'O casusun maaşını {to} ödemiyordu. İşveren {by}.', '{by} {to:in} adına casus oynattı. {to} puana hiç bakmamıştı.', '{to:in} o yüzü {by:in} eseriydi. {item} kartına bakan yoktu.', 'Sahte casus, sahte müşteri. Senaryo {by}, başrol {to}.', '{by} {to:i} casusçu gösterdi. {to} yerinden kalkmamıştı.'],
  degistir: ['{to} {item} için öndeydi. Kartı {by} değiştirdi, geriye {now} kaldı.', '{by} el çabukluğuyla {item} kartını kaldırdı, {to:in} önüne {now} koydu.', '{to:in} {item} hayali {by:in} elinde bitti.', 'Kim değiştirdi? {by}. Önde kim vardı? {to}.', '{by} menüyü değiştirdi: {to} {item} istedi, {now} geldi.', '{item} gitti, {now} geldi, {to} baktı. Garson {by}.'],
  cark: ['{to} {item} için öndeydi, {by} masayı devirdi.', '{item} ihalesini iptal ettiren {by} idi. Önde {to} vardı.', '{by:in} dediği: ben alamıyorsam çark alsın. Önde kalan: {to}.', '{to:in} öndeyken çarka giden kartı {item}. Tekmeyi atan {by}.', '{by} ihaleyi çarka yolladı, {to:in} teklifi havada kaldı.', 'Masa devrildi. Deviren {by}, tabağı elinde kalan {to}.'],
  yalanyanlis: ['{by} YALAN’a bastı, {to} o sefer dürüsttü. Fatura: ${paid}.', '{to} doğru söylüyordu, {by} inanmadı. ${paid} güven vergisi.', '{by:in} burnu bu kez koku almadı: {to} temizdi.', '{by} {to:i} suçladı. Teklif blöf değildi.', 'Yanlış adama kelepçe: takan {by}, takılan {to}.', '{to:in} namusu ${paid} ile temize çıktı. Ödeyen {by}.'],
  yalandogru: ['{by} {to:in} blöfünü suçüstü yakaladı. Ödül: ${paid}.', '{to} blöf yaptı, {by} yemedi.', '{by:in} yalan makinesi çalışıyor. Son yakalanan: {to}.', '{to:in} {card} numarası {by:e} sökmedi.', '{by} bir baktı, {to:in} blöfünü gördü. ${paid} tahsil edildi.', 'Perde kapandı: {to} oynadı, {by} bilet parasını geri aldı.'],
  yukselt: ['{by} {item} için sahte teklif verdi, {to} gerçeğini verdi: ${price}.', '{item} fiyatını {by:in} sahte teklifi itti, {price} dolarla {to} ödedi.', '{by} hiç almayacaktı. {to} ${price} verip aldı: {item}.', 'Açık artırmada {to:in} rakibi bir ara hayaletti. Adı {by}.', '{to:in} {item} zaferi: ${price}. Yenilen rakip {by}, teklifi sahte.', '{by} gazı verdi, {to} {price} dolarla duvara dayandı.'],
  kaldi: ['{by} öndeydi ama almaya niyeti kalmamıştı. {item} ${price} ile {to:e} kaldı.', '{to} {item} için geçilmişti, sonra kart geri geldi. Bırakan {by}.', '{by} topu bıraktı, {to:in} kucağına düştü: {item}, ${price}.', '{item} için son teklifi {by} vermişti, kart {to:e} gitti. Teklif havaymış.', '{by} kapıdan sessizce çıktı, hesabı {to:e} bıraktı: ${price}.', '{to:in} aldığı {item}, {by:in} kaçtığı {item}.'],
  sisucuz: ['Masa ${shown} gördü, {by} ${real} teklif vermişti. {item} onun oldu.', '{by:in} ${shown} teklifinin içinden ${real} çıktı. Gerisi hava.', '{item} {real} dolara gitti. Rakiplerin gördüğü ${shown} rakamı {by:in} hayal gücü.', '{by} balonu ${shown} yaptı, kasada ${real} dedi: {item}.', 'Etiket ${shown}, gerçek ${real}. Etiketi yazan {by}.', '{by} {item} kartını ${real} teklifle aldı, herkes ${shown} sandı.'],
  sisgaz: ['{to} ${shown} rakamını geçmek için ${price} verdi. {by:in} gerçek teklifi ${real} idi.', '{by} ${real} dedi, ekran ${shown} dedi, {to} ${price} ödedi.', '{to:in} {item} faturasında {by:in} üflediği hava var.', '{item}: gerçek rakip teklifi ${real}, {to:in} geçtiği rakam ${shown}. Balon {by:den}.', '{by} balon şişirdi, {to} balona ${price} verdi.', '{to} ${shown} ile yarıştı. Öyle bir teklif hiç yoktu, {by} ${real} vermişti.'],
  sahtepas: ['{by} gitmiş gibi yaptı, dönüp {item} kartını aldı.', '{by} çekilmiş görünüyordu. {item} şimdi onda.', 'Cenazesi kalkmıştı, {by} ayağa kalkıp {item} aldı.', '{by} kapıyı çarptı ama içeride kaldı: {item}, ${price}.', '{item} ihalesinden çıkmış görünen {by}, kartla çıktı.', '{by:in} veda konuşması erkenmiş. {item} onun.'],
  sahtesus: ['{by:i} o ihalede kimse susturmamıştı. Kendisi susturulmuş göründü.', 'Susturulan {by} için fail aranıyordu. Fail yok, {by} oynadı.', '{by} ağzına bandı kendi yapıştırdı.', 'O susturma hiç olmadı. Başrolde {by}.', '{by} kurban rolündeydi. Senaryo da {by:in}.', 'Suç yok, suçlu yok, sadece {by} var: susturulmuş numarası.'],
  kilik: ['{to:in} ekranında {as} yazıyordu, içinden {item} çıktı. Terzi {by}.', '{by} {item} kartına {as} maskesi taktı, {to} maskeyi aldı.', 'Kutunun üstünde {as}, içinde {item}. Paketleyen {by}, açan {to}.', '{to:in} {as} sandığı kart {item} imiş. Makyaj {by:den}.', '{by} {to:e} {as} diye {item} yutturdu.', '{as} hiç satışta değildi. {by} öyle gösterdi, {to} {item} aldı.'],
  casus: ['{by} {item} kartına hiç bakmamıştı. Casusu maaşsız oyuncuydu.', '{by:in} casusu sahteydi. {item} kartının puanını o da bilmiyordu.', '{by} puana bakmış göründü. Baktığı yer duvardı.', '{item} için gönderilen casus {by:in} hayali arkadaşıymış.', '{by} {item} hakkında herkes kadar bilgisizdi, sadece daha havalı durdu.', 'Casus raporu boş çıktı. İmza: {by}.'],
  hedef: ['Bu gece {by:e} {n} kazık atıldı. Çayı siz ısmarlayın.', 'Gecenin hedef tahtası: {by}, {n} isabet.', '{by} {n} kazıkla geceyi zirvede kapattı.', '{n} kazık yiyen {by} hâlâ masada. Saygı.', 'En çok kazığı {by} yedi: {n}. Tarifi isteyen kendisine sorsun.', '{by} bu gece paratoner görevi gördü. {n} yıldırım.'],
  acemi: ['{by} iş üstünde gerçek parmak izini bıraktı. Eldiven önerilir.', 'O parmak izi sahte değildi. Sahiden {by}.', '{by:in} izi gerçekti. İnkâr dosyası kapandı.', 'Olay yerindeki {by} izi hakikiymiş. İftira değil, sakarlık.', '{by} kazığı attı, kartvizitini de bıraktı.', 'Laboratuvar onayladı: iz {by:in}, iş {by:in}.'],
  temiz: ['{by} bu gece kimseye kazık atmadı. Kayıtlara iki kez baktık.', 'Sicili temiz: {by}. Bu masada nadir görülür.', '{by} bütün maç kazıksız oynadı. Ya melek ya acemi.', 'Kazık sayısı sıfır: {by}.', '{by:in} dosyası boş. Şüpheli derecede boş.', '{by} için aranan suç bulunamadı.'],
  sakin: ['Bu gece kimse kimseye kazık atmadı. En şüphelisi de bu.', 'Kayıtta tek bir kazık yok. Kartlar buzdolabında mı kaldı?', 'Gecenin suç dosyası bomboş. Hepinize aferin, sıkıcı ama aferin.', 'Sıfır kazık. Bu oda yanlış oyunu açmış olabilir.', 'Kazık yok, kavga yok. Arkadaşlık kazandı, ne yazık ki.', 'Bu gece herkes uslu durdu. Bir daha olmasın.'],
};
const ICON = { bombakendi: '🪃', aynamasum: '🪞', aynakendi: '🪞', kalkan: '🛡️', sahibine: '🧤', panzehirbos: '🪡', temizledi: '🧴', indirimgaz: '🏷️', indirimtam: '🏷️', dopingkayip: '💉', casusad: '🕵️', zehir: '☠️', kendi: '🥄', doping: '💉', iftira: '🗣️', sustur: '🤐', korebe: '🙈', kirmizi: '⛔', cal: '🃏', calkullan: '🧤', senal: '🫵', bomba: '💣', degistir: '🔄', cark: '🎡', yalanyanlis: '🫵', yalandogru: '🕵️', yukselt: '💰', kaldi: '🏃', sisucuz: '🎈', sisgaz: '🎈', sahtepas: '😴', sahtesus: '🎬', kilik: '🥸', casus: '🕵️', hedef: '🎯', acemi: '🔍', temiz: '😇', sakin: '🕊️' };
// Ağırlık: gösterim hafiften ağıra gider; yer azsa ağır olan kalır.
const HEAVY = { bombakendi: 12, aynamasum: 13, aynakendi: 12, kalkan: 6, sahibine: 12, panzehirbos: 10, temizledi: 7, indirimgaz: 9, indirimtam: 7, dopingkayip: 8, casusad: 8, temiz: 1, casus: 2, acemi: 3, yalanyanlis: 4, doping: 5, korebe: 5, sustur: 6, yalandogru: 6, sahtepas: 7, kirmizi: 7, kaldi: 7, sisucuz: 8, yukselt: 8, sisgaz: 9, kilik: 9, cal: 9, degistir: 9, cark: 9, bomba: 10, hedef: 10, calkullan: 11, sahtesus: 11, zehir: 12, kendi: 13, senal: 14, iftira: 15, sakin: 1 };

const HARM = new Set(['mute', 'blind', 'force', 'redcard', 'grabcard', 'poison', 'bomb', 'swap', 'towheel']);
const acts = (room) => (room.log || []).filter((e) => e.t === 'act' && !e.dud);
const kaziks = (room) => acts(room).filter((e) => HARM.has(e.key));
// Kazığın kime isabet ettiği; kimseye işlemediyse (alınmayan zehirli kart, patlamayan bomba, Kalkan, iptal) null. Ayna'dan dönen ayrı anlatılır.
function victim(e) {
  if (e.end && e.key !== 'bomb') return null;
  const hit = 'hit' in e ? e.hit : e.target;
  const to = ['poison', 'force'].includes(e.key) ? e.out?.pid : ['swap', 'towheel'].includes(e.key) ? e.hurt : e.key === 'redcard' && !e.out ? null : e.key === 'grabcard' && !e.stole ? null : hit;
  return to && to !== e.by ? to : null;
}

// İftira ancak sahte iz ya da ad gerçekten ekranda göründüyse sayılır: zehirli kart satılmadıysa ya da zehir temizlendiyse iz hiç çıkmamıştır.
const frames = (room) => (room.log || []).filter((e) => e.t === 'frame' && !(room.log.some((x) => x.t === 'act' && x.n === e.n && x.by === e.by && x.key === e.key && (x.dud || (['poison', 'doping'].includes(x.key) && !x.out)))));

// Kayıttan çıkan bütün olaylar: { kind, by, to, ... }.
function events(room, cat, cards) {
  const out = [];
  const add = (kind, o) => out.push({ kind, ...o });
  const it = (id) => cat.byId[id]?.name;
  for (const e of acts(room)) {
    const to = victim(e);
    const o = { by: e.by, to };
    const card = cards[e.key]?.name;
    if (e.end === 'mirror' && e.hit) { add(e.hit === e.by ? 'aynakendi' : 'aynamasum', { by: e.by, to: e.hit === e.by ? e.target : e.hit, card }); continue; }
    if (['shield', 'mirror'].includes(e.end)) add('kalkan', { by: e.by, to: e.target, card, guard: cards[e.end].name });
    if (e.key === 'bomb' && e.out?.item && e.hit === e.by && e.path?.length > 1) add('bombakendi', { by: e.by, item: it(e.out.item) });
    if (e.key === 'poison' && e.out) add(to ? 'zehir' : 'kendi', { ...o, item: it(e.out.item), price: e.out.price, odd: !e.out.price });
    else if (e.key === 'doping' && e.out && e.out.pid !== e.by) add(e.out.tried ? 'dopingkayip' : 'doping', { by: e.by, to: e.out.pid, item: it(e.out.item) });
    else if (!to) continue;
    else if (e.key === 'mute') add('sustur', o);
    else if (e.key === 'blind') add('korebe', o);
    else if (e.key === 'redcard') add('kirmizi', o);
    else if (e.key === 'grabcard') add(e.used ? (e.on === to ? 'sahibine' : 'calkullan') : 'cal', { ...o, card: cards[e.stole].name });
    else if (e.key === 'force') add('senal', { ...o, item: it(e.out.item), price: e.out.price, odd: e.out.paid !== e.out.price });
    else if (e.key === 'bomb') { if (e.out?.item) add('bomba', { ...o, item: it(e.out.item) }); }
    else if (e.key === 'swap' && e.now) add('degistir', { ...o, item: it(e.item), now: it(e.now) });
    else if (e.key === 'towheel') add('cark', { ...o, item: it(e.item) });
  }
  for (const e of room.log || []) {
    if (e.t === 'cure' && !e.own) {
      const by = [...new Set((e.worked ? e.poisons : e.needles) || [])].find((id) => id !== e.by);
      if (by) add(...(e.worked ? ['temizledi', { by: e.by, to: by, item: it(e.item) }] : ['panzehirbos', { by, to: e.by }]));
    }
    if (e.t === 'yalan' && (e.truth || e.paid)) add(e.truth ? 'yalandogru' : 'yalanyanlis', { by: e.by, to: e.of, paid: e.paid, odd: !e.paid, card: e.key && cards[e.key].name });
    if (e.t !== 'bluff') continue;
    const o = { by: e.by, to: e.winner, item: it(e.item), price: e.price, caught: e.caught, odd: e.paid !== e.price };
    const other = e.winner && e.winner !== e.by;
    if (e.won && other) add('kaldi', { ...o, cost: e.price });
    else if (e.key === 'fbid' && other && e.price > e.fake) add('yukselt', { ...o, cost: e.price - e.prev });
    else if (e.key === 'puff' && !e.duel && e.winner === e.by && e.price === e.real) add('sisucuz', { by: e.by, item: o.item, real: e.real, shown: e.shown, caught: e.caught, odd: o.odd, cost: e.shown - e.real });
    else if (e.key === 'puff' && !e.duel && other && e.price > e.shown) add('sisgaz', { ...o, real: e.real, shown: e.shown, cost: e.price - e.real });
    else if (e.key === 'fpass' && e.look === 'sus') add('sahtesus', { by: e.by });
    else if (e.key === 'fpass' && e.winner === e.by) add('sahtepas', { by: e.by, item: o.item, price: e.price });
    else if (e.key === 'disguise' && other && e.as) add('kilik', { ...o, as: it(e.as) });
    // Kart değiştiyse casusun hangi karta yollandığı kayıtta kesin değildir.
    else if (e.key === 'fspy' && !e.spied && !acts(room).some((x) => x.key === 'swap' && x.n === e.n)) add(...(e.of && e.of !== e.by ? ['casusad', { by: e.by, to: e.of, item: o.item }] : ['casus', { by: e.by, item: o.item }]));
    // "Yüzünden" denmez: kayıt sadece sahte İndirimden sonra fiyatın yükseldiğini bilir.
    else if (e.key === 'fhalf' && other && e.at > 0 && e.price - e.at >= 3) add('indirimgaz', { ...o, at: e.at, cost: e.price - e.at });
    else if (e.key === 'fhalf' && e.winner === e.by && e.paid === e.price) add('indirimtam', { ...o, to: null });
  }
  for (const e of frames(room)) if (!e.mirror) add('iftira', { by: e.by, to: e.framed });
  // Özetler
  const k = kaziks(room);
  const here = room.players.filter((p) => !p.left).map((p) => p.id);
  const hits = here.map((id) => [id, k.filter((e) => victim(e) === id).length]).sort((x, y) => y[1] - x[1]);
  if (hits[0]?.[1] >= 2 && hits[0][1] > (hits[1]?.[1] || 0)) add('hedef', { by: hits[0][0], n: hits[0][1] });
  for (const id of new Set(acts(room).filter((e) => e.print && !e.framed && (!['poison', 'doping', 'bomb', 'force'].includes(e.key) || e.out)).map((e) => e.by))) add('acemi', { by: id });
  if (!k.length) add('sakin', {});
  else if (k.length >= 3) for (const id of here) if (!k.some((e) => e.by === id) && !frames(room).some((e) => e.by === id)) add('temiz', { by: id });
  return out;
}

function fill(room, line, o) {
  const who = (id) => room.players.find((p) => p.id === id)?.name || 'Biri';
  return line.replace(/\{(\w+)(?::(\w+))?\}/g, (_m, k, end) => {
    const v = ['by', 'to'].includes(k) ? who(o[k]) : String(o[k]);
    return end ? suffix(v, end) : v;
  });
}
// Son maçlarda söylenmeyen bir cümle; hepsi söylendiyse null. room.said: [bu maç, önceki, ...].
function fresh(room, kind, list, ok = () => true) {
  const said = new Set((room.said || []).flat());
  const free = list.map((_, i) => i).filter((i) => !said.has(`${kind}${i}`) && ok(list[i]));
  if (!free.length) return null;
  const i = pick(free);
  room.said[0].push(`${kind}${i}`);
  return list[i];
}

function write(room, cat, cards) {
  room.said = [[], ...(room.said || [])].slice(0, MEMORY + 1);
  const all = events(room, cat, cards).map((e) => ({ ...e, r: HEAVY[e.kind] + (e.cost || 0) / 20 + rnd(300) / 100 }));
  const best = all.filter((e) => e.cost && !e.caught).sort((x, y) => y.cost - x.cost)[0];
  if (best) { best.title = 'Gecenin blöfü'; best.r += 6; }
  const chosen = [];
  const same = (e) => chosen.filter((x) => x.kind === e.kind).length;
  const seen = (id) => chosen.some((x) => x.by === id || x.to === id);
  const ids = new Set(room.players.map((p) => p.id));
  const pool = all.filter((e) => [e.by, e.to].every((id) => !id || ids.has(id))).sort((x, y) => y.r - x.r);
  const take = (e) => { chosen.push(e); pool.splice(pool.indexOf(e), 1); };
  // Önce herkes en az bir olayda geçsin; sonra ağır ve henüz anlatılmamış türden olanlar.
  for (const p of room.players) if (!p.left && !seen(p.id)) { const e = pool.find((x) => (x.by === p.id || x.to === p.id) && !same(x)); if (e) take(e); }
  for (let limit = 1; limit <= 2; limit++) for (const e of pool.slice()) if (chosen.length < MAX && same(e) < limit) take(e);
  return chosen.sort((x, y) => HEAVY[x.kind] - HEAVY[y.kind] || x.r - y.r).map((e) => {
    // Bedava, yarı fiyat ya da iki katına giden kartta ihale fiyatı için "ödedi" denmez.
    const line = fresh(room, e.kind, LINES[e.kind], (l) => !(e.odd && /\{(price|paid)\}|gitti\. Rakip|kasada/.test(l)));
    return line && { icon: ICON[e.kind], title: e.title || (e.kind === 'hedef' ? 'Gecenin hedefi' : null), text: fill(room, line, e), who: [...new Set([e.by, e.to].filter(Boolean))] };
  }).filter(Boolean);
}

// Oylamanın cevabı: en çok kazık ve iftira işleyen kişi(ler).
const VERDICT = {
  bildi: ['Masa bildi. Gerçek hain {by}: {crimes}.', 'Kandıramadın {by}. Dosyada {crimes} var.', 'Doğru adres: {by}. Suç listesi: {crimes}.', 'Oylar da kayıtlar da {by} diyor: {crimes}.', '{by} için kaçış yok: {crimes}.', 'Jüri haklıymış. {by}: {crimes}.'],
  bilemedi: ['Masa {to:i} seçti. Gerçek hain {by}: {crimes}.', '{to} boşuna yandı. Asıl hain {by}, {crimes}.', '{by} rahat bir nefes aldı, oylar {to:e} gitti. Oysa {by:de} {crimes} vardı.', 'Yanlış kapı: {to}. Doğru kapı: {by}, {crimes}.', '{to:den} özür dileyin. Hain {by}: {crimes}.', 'Hain {by} ({crimes}). {to} sadece yanlış zamanda gülmüş olabilir.'],
  bolundu: ['Masa karar veremedi. Kayıtlar veriyor: {by}, {crimes}.', 'Oylar dağıldı, dosya dağılmadı: {by}, {crimes}.', 'Siz anlaşamadınız, biz yazdık: {by}, {crimes}.', 'Çoğunluk yok ama suçlu var: {by}, {crimes}.', 'Jüri bölündü. Kanıt bölünmedi: {by}, {crimes}.', 'Herkes başka yere baktı. Bakılacak yer {by} idi: {crimes}.'],
  cok: ['Bu gece tek hain yok: {names}, kişi başı {crimes}.', 'Hainlik kürsüsü paylaşıldı: {names}. Hepsinde {crimes}.', 'Beraberlik: {names}. Skor {crimes}.', '{names} aynı suçta buluştu: {crimes}.', 'Kupa ortak: {names}, {crimes}.', 'Hain aradık, ekip bulduk: {names}. Her birinde {crimes}.'],
  sessiz: ['Kimse oy vermedi, kayıtlar konuşuyor: {by}, {crimes}.', 'Masa sustu. Dosya susmadı: {by}, {crimes}.', 'Oy yok, hain var: {by}, {crimes}.', 'Kimse parmak kaldırmadı. {by} buna sevinmesin: {crimes}.'],
  yok: ['Hain yokmuş. Oylar boşa, arkadaşlık yerinde.', 'Kayıtlarda hain yok. Herkes herkesten özür dilesin.', 'Bu gece kimse hain değildi. Oy verdikleriniz sizi unutmayacak.', 'Suç yok, suçlu yok, sadece siz varsınız.', 'Hain bulunamadı. Şüphe kaldı.', 'Dosya boş. Oylarınız ayıp oldu.'],
};
function verdict(room) {
  const votes = {};
  for (const id of Object.values(room.truth.votes)) votes[id] = (votes[id] || 0) + 1;
  const counts = Object.entries(votes).map(([pid, n]) => ({ pid, n })).sort((x, y) => y.n - x.n);
  const crimes = room.players.map((p) => ({ pid: p.id, kazik: kaziks(room).filter((e) => e.by === p.id).length, iftira: frames(room).filter((e) => e.by === p.id).length }));
  const size = (c) => c.kazik + c.iftira;
  const max = Math.max(0, ...crimes.map(size));
  const worst = max ? crimes.filter((c) => size(c) === max) : [];
  const top = counts.filter((c) => c.n === counts[0].n);
  const kind = !max ? 'yok' : worst.length > 1 ? 'cok' : top.length === 1 && top[0].pid === worst[0].pid ? 'bildi' : top.length === 1 ? 'bilemedi' : counts.length ? 'bolundu' : 'sessiz';
  const say = (c) => [c.kazik && `${c.kazik} kazık`, c.iftira && `${c.iftira} iftira`].filter(Boolean).join(', ');
  const o = { by: worst[0]?.pid, to: top[0]?.pid, crimes: kind === 'cok' ? `${max} suç` : worst[0] && say(worst[0]), names: worst.map((c) => room.players.find((p) => p.id === c.pid).name).join(', ') };
  return { counts, villains: worst.map((c) => c.pid), text: fill(room, fresh(room, kind, VERDICT[kind], (l) => counts.length || kind !== 'yok' || !/oy/i.test(l)) || VERDICT[kind][0], o) };
}

// ---------- sabıka kaydı ----------
// Biten maçtan kalan hesap: [{ by, to, key, n }]. Sonraki maçın hazırlık ekranında hatırlatılır.
function grudges(room) {
  const sum = {};
  const add = (by, to, key) => { if (!to || to === by) return; const k = `${by}|${to}|${key}`; (sum[k] = sum[k] || { by, to, key, n: 0 }).n++; };
  for (const e of kaziks(room)) add(e.by, victim(e), e.key);
  for (const e of frames(room)) add(e.by, e.framed, 'ifra');
  return Object.values(sum);
}
const DID = {
  mute: ['seni {n}susturdu', '{to:i} {n}susturdun'], blind: ['gözünü {n}bağladı', '{to:in} gözünü {n}bağladın'], redcard: ['sana {n}kırmızı kart gösterdi', '{to:e} {n}kırmızı kart gösterdin'],
  grabcard: ['{n}kartını çaldı', '{to:in} {n}kartını çaldın'], force: ['istemediğin teklifi {n}üstüne attı', 'teklifi {n}{to:in} üstüne attın'], poison: ['aldığın kartı {n}zehirledi', '{to:in} aldığı kartı {n}zehirledin'],
  bomb: ['ortaya bomba attı, bomba {n}senin elinde patladı', 'ortaya bomba attın, bomba {n}{to:in} elinde patladı'], swap: ['sen öndeyken kartı {n}değiştirdi', '{to} öndeyken kartı {n}değiştirdin'], towheel: ['sen öndeyken masayı {n}devirdi', '{to} öndeyken masayı {n}devirdin'], ifra: ['suçunu {n}senin üstüne yıktı', 'suçunu {n}{to:in} üstüne yıktın'],
};
const TAIL = ['Hesap açık.', 'Unutma diye yazdık.', 'Karar senin.', 'Biz sadece hatırlatıyoruz.', 'Kartların hazır.', 'Not defterinden.'];
const GUILT = ['Arkanı kolla.', 'Bugün dikkatli gez.', 'Sıra sana gelebilir.', 'Fazla gülümseme.', 'Hesap günü yakın olabilir.'];
function reminders(room) {
  if (!room.past) return {};
  const here = new Set(room.players.map((p) => p.id));
  const past = room.past.filter((x) => here.has(x.by) && here.has(x.to));
  const top = (l) => { const m = Math.max(...l.map((x) => x.n)); return pick(l.filter((x) => x.n === m)); };
  return Object.fromEntries(room.players.filter((p) => !p.bot).map((p) => {
    const ate = past.filter((x) => x.to === p.id);
    const did = past.filter((x) => x.by === p.id);
    const x = ate.length ? top(ate) : did.length ? top(did) : null;
    if (!x) return [p.id, 'Geçen maç sana kimse kazık atmadı. Şimdilik.'];
    const line = (ate.length ? `Geçen maç {by} ${DID[x.key][0]}. ${pick(TAIL)}` : `Geçen maç ${DID[x.key][1]}. ${pick(GUILT)}`).replace('{n}', x.n > 1 ? `${x.n} kez ` : '');
    return [p.id, fill(room, line, x)];
  }));
}

module.exports = { write, verdict, grudges, reminders, events, suffix, victim, LINES, VERDICT };
