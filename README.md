# Takas — açık artırma kadro oyunu

2-4 arkadaş, herkes kendi telefonundan (mobil veriyle) oynar. Her oyuncunun bütçesi $100.
Aktif futbolcular rastgele açık artırmaya çıkar, mevki mevki 11'ini tamamlarsın.
Reytingler o mevkinin turu bitince açıklanır.

## Oyun akışı

1. **Açık artırma**: Kaleci (1) → Stoper (2) → Sol bek (1) → Sağ bek (1) → Orta saha (3) → Sol kanat (1) → Sağ kanat (1) → Santrfor (1).
   - Rastgele bir oyuncu çıkar. Teklif verirsin, her teklif süreyi yeniler. Süre bitince en yüksek teklif alır.
   - Her mevkide o mevkideki oyuncu sayısı kadar **pas hakkın** var (stoperde 2).
   - Kimse teklif vermezse pas hakkı olanlar pas geçer. Pas hakkı bitip “istemiyorum” diyenler arasında
     **çarkıfelek** çevrilir, oyuncu kime gelirse ona bedava gider.
   - Mevkiyi tamamlayan o turu izler. Herkes tamamlayınca reytingler açıklanır.
2. **Kaptan ve koruma**: Herkes bir kaptan seçer; kaptan ortalamada iki kez sayılır. Kaptanlar takas başlayınca herkese açılır ama
   korunup korunmadıkları gizli kalır. Kaptanı takasla ya da hırsızla giden bonusunu kaybeder. Ardından herkes gizlice oyuncu sayısı kadar (en fazla 5) oyuncusunu korumaya alır.
3. **Takas**: Her rakipten aynı mevkide bir oyuncu alıp karşılığında kendi oyuncunu verebilirsin.
   İstediğin oyuncu korumadaysa hakkın yanar. Aynı oyuncu iki takasta istenirse ilki geçerli olur.
4. **Jokerler**: Herkese aşağıdakilerden rastgele 2 farklı joker gelir, rakipler kimde ne olduğunu sonuca kadar görmez:
   - **+10 reyting**: kendi oyuncuna +10.
   - **Ücretsiz iade**: oyuncunu ver, aynı mevkiden rastgele biri gelsin.
   - **Sabotaj**: rakibin bir oyuncusuna −8.
   - **Hırsız**: rakipten bir oyuncuyu, aynı mevkideki oyuncunla zorla takas et (koruma işe yaramaz).
   - **Hücum hattı / Orta saha motoru**: o hattaki bütün oyuncularına +3. **Savunma duvarı**: kaleci ve defansa +2.

   Sıra: önce hırsızlar, sonra iadeler, en son reyting jokerleri. Oyuncu o ana kadar el değiştirdiyse joker boşa gider.
5. **Oyundan çıkma**: Oyun sırasında üstteki "Oyundan çık" ile ayrılabilirsin. Kadron sonuçlarda görünür ama sıralamaya girmez; açık artırmada teklifin varsa geri alınır. Tek kişi kalırsa oda lobiye döner.
6. **Final**: 11 oyuncunun ortalaması (reyting + jokerler + takım uyumu, kaptan iki kez) en yüksek olan kazanır. Eşitlikte kalan bütçe kazanır.

**Draft modu** (lobide "Oyun modu" → "Draft (sırayla seçim)"): Para ve teklif yok. Her mevkide yapılacak seçimden oyuncu sayısı kadar
(en az 2) fazla kişilik bir havuz açılır, isimler ve kulüpler görünür ama reytingler gizlidir. Herkes sırayla birini seçer; sıra yılan
düzeninde döner (1-2-3-3-2-1) ve her mevkide başlayan kişi değişir. Süre dolarsa rastgele seçilir. Mevki bitince
reytingler açıklanır; sonra koruma, takas ve jokerler aynı şekilde devam eder. Draft'a özel ödüller: 💎 Gizli cevher
(geç turda seçilen yıldız) ve 📉 Draft hayal kırıklığı (ilk seçilip düşük çıkan).

**Ekstralar**
- 📩 **Kapalı zarf**: Açık artırmaların ~%18'i gizli teklifle olur (ilk iki oyuncu hariç). Herkes bir kez yazar (0 = istemiyorum),
  en yüksek teklif kazanır, eşitlikte kura. Kimse yazmazsa normal pas/çark kuralı.
- 🧪 **Takım uyumu**: Aynı kulüpten 2 oyuncu +1, 3+ oyuncu +2; aynı ülkeden 3 oyuncu +1, 4+ oyuncu +2 (oyuncu başına en fazla +3;
  "Efsane" ve "Serbest" kulüp sayılmaz). Açık artırmada "Kadronda 2 Türkiye oyuncusu var" gibi ipucu çıkar.
- 🏆 **Sezon tablosu**: Aynı odada arka arkaya oynanan oyunlarda 1. olan 3, 2. olan 1 puan alır. Oda sahibi sıfırlayabilir.
- 🔊 **Ses ve titreşim**: Teklif, geçilme, son 3 saniye, satış, çark ve galibiyet sesleri. Üstteki 🔊 ile kapatılır.
- 🎁 **Gizli kutu**: Açık artırmaların ~%12'sinde ne çıktığı satılana (ya da çarka düşene) kadar görünmez; sunucu içeriği göndermez.
- 🃏 **Açıklama anı**: Bir mevki bitince kartlar sırayla çevrilir. Pahalıya alınıp düşük çıkana kırmızı **FİYASKO**,
  ucuza ya da çarktan gelen 86+ olana yeşil **KELEPİR** damgası basılır.
- 🦁 **Profil emojisi**: Lobide herkes 24 emojiden birini seçer (odada herkesinki farklı), isminin yanında ve çarkta görünür; telefon hatırlar.
- 🤖 **Botlar**: Ana sayfadan tek başına oynanır ya da oda sahibi lobide bot ekler (en fazla 3). Üç karakter var; gizli puanı görmezler, tahmin ederler (`server/bots.js`, testi `test/bots.js`).
- 🎙️ **Spiker**: Önceden kaydedilmiş 25 cümle (`public/ses`, ElevenLabs). Her telefonda 🎙️ düğmesiyle ayrı kapatılır; hangi olayda ne denileceği `public/app.js` içindeki `announce`.
- ⭐ **Kadro gücü**: Finalde 90 ve üstü her kayıt 6 puan fazla sayılır (jokerler dahil).
- ⏬ **Ters artırma modu**: Lobide oyun modu olarak seçilir. Fiyat bütçenin %40'ından $1'e düşer, ilk basan o fiyata alır; istemeyenler gizli kalır. Gizli kutu bu modda daha sık (~%20) çıkar; zarf ve düello yoktur.
- ⚔️ **Düello**: İki kişi art arda 6 teklif verip bütçenin %12'sini geçince kalanlar son tekliflerini gizli yazar; çok yazan alır. Oyunda en çok 3 kez.
- 🏁 **Sonuç gösterisi**: Finalde kadrolar tek tek açılır, puanlar yarışır; "Atla" ile geçilir.
- 📈 **Form**: Her oyunda reytingler gizlice en fazla ±3 oynar, açıklanınca yanında yazar. Ezber işe yaramaz.
- 🌟 **Yıldız dağılımı** (sadece futbol ve Süper Lig, açık artırma): 90+ futbolcu, yarışabilecek kişi çokken daha sık, tek kişi kalınca daha seyrek gelir; art arda vasat gelince ihtimal artar ama garanti yoktur. Son maçlarda çıkanlar daha az çıkar. Oranlar `server/cekilis.js` içindeki `RULES`, testi `test/cekilis.js`, ölçümü `node test/dagilim.js`.
- 🕵️ **Casus**: Oyun başına 3 kez, $10 verip karttaki reytingi sadece kendin görürsün; baktığını herkes bilir.
- 🎯 **Kaça gider?**: Teklif veremeyen son fiyatı tahmin eder, tam bilen $1 kazanır.
- 🦈 **Tefeci**: Bütçesi $5 ve altına inen bir kez $20 borç alabilir, finalde ortalamasından 0.5 düşer.
- 🌪️ **Kriz kartı**: Tur başında herkesi etkileyen olay (vergi, prim, soygun, pas yasağı, zarf günü…), oyunda en çok 2 kez.
- 🎴 **İhale kartları**: Oyun başında herkese 35 kartlık havuzdan gizlice 1 Kazık, 1 Masa, 1 Koz ve 3 Blöf gelir (`server/cards.js` içindeki `DEAL`); uzun açık artırmada kadroların yarısı dolunca herkese bir kez bir Masa kartı daha düşer; aynı oyunda ve art arda oyunlarda aynı kartlar olabildiğince tekrar etmez. Bir ihalede kişi başı en çok 1 joker + 1 blöf kullanılır. Rakipler ve TV blöfleri gerçek sanır (sunucu onlara yalan görünümü gönderir), ihale bitince "🎭 Blöfmüş!" diye açıklanır. Ters artırmada bazı kartlar dağıtılmaz, draftta hiç yoktur. Bütün kartların listesi lobideki "Kart havuzu"nda, tanımları `server/cards.js` içindedir; etkileri rakibe sızdırmayan görünüm fonksiyonları `server/game.js` içindeki `shown...` fonksiyonlarıdır.
  - **Kart ihalesi**: arada bir (oyunda en çok 4, hızlı modda 2 kez, en az 1 kez) oyuncu yerine ekstra joker ya da blöf satılır. Pas hakkı harcanmaz, çark olmaz. Blöfün hangisi olduğunu sadece alan görür. Sıklığı `server/game.js` içindeki `LOT`.
  - **Kart hazırlığı**: İlk ihaleden önce 15 saniye. Herkes sadece kendi kartlarını görür, birini aynı sınıftan başkasıyla ücretsiz değiştirebilir (başka kart yoksa hak yanmaz). Herkes "Hazırım" deyince beklenmez. Süresi `server/game.js` içindeki `PREP_MS`.
  - 🫵 **YALAN**: Açık artırmada (gizli kutu dahil) öndeki rakibin teklifi blöf sanılırsa suçlanır; oyun boyunca 2 hak. Sahte teklif, Şişirme ve Kaçış yakalanır. Doğruysa blöfçüden $6 alınır, yanlışsa suçlanana $2 ödenir (bütçe eksiye düşmez). Sonuç ihale bitince açıklanır. Ayarı `server/game.js` içindeki `LIAR`.
  - 🔍 **İmzasız kazık**: Sustur, Körebe, Kırmızı kart, Kart çal, Sen al, Değiştir, Çarka at, Zehir, Doping ve Sahte iğne kimin attığını yazmaz (`server/cards.js` içindeki `anon`). %20 ihtimalle parmak izi kalır (`PRINT_CHANCE`). **İftira** blöfü sıradaki imzasız işte seçilen kişinin izini kesin bırakır; gerçek ve sahte iz telefonlara aynı veriyle gider.
  - 🔦 **Gecenin Gerçekleri**: Finalde önce gizli "Bu gecenin haini kim?" oylaması (15 saniye), sonra en çok 8 olay tek tek açılır ve hain açıklanır. Her cümle sunucudaki olay kaydından yazılır (`server/facts.js`); aynı cümle art arda dört oyunda tekrar etmez. Süreler `server/game.js` içindeki `TRUTH`.
  - 🗂️ **Sabıka kaydı**: Sonraki oyunun kart hazırlığında herkes sadece kendisine geçen oyunda yapılan kazığı görür. Kimin yaptığı finalde açıklandıysa adı yazar, açıklanmadıysa yazmaz ve hesabı İntikam kartıyla sorulabilir.
  - 🛡️ **Savunma**: Kalkan ve Ayna gizlice kurulur, ilk uygun saldırıyı bekler (Sustur, Körebe, Kırmızı kart, Sen al, Kart çal, Bomba). Kalkan durdurur, Ayna geri yollar; ikisi de saldıranın kartını harcatır. İftira varsa Ayna izin sahibine döner. Dönen saldırı bir daha dönmez. Aynı anda tek savunma kurulu olur; tetiklenmesi kart hakkı harcamaz.
  - 😮‍💨 **Nefes hakkı**: Sustur, Körebe ya da Kırmızı kart yiyen, katılabileceği sonraki oyuncu ihalesinde bu üçünden korunur. Bir turda bir kişiye en çok 2 doğrudan saldırı yapılır. Engellenen ve dönen saldırı da hedefin hakkından sayılır; dönen, çarptığı kişiye de 1 yazar. Bomba atışları sayılmaz.
  - 💣 **Elden ele bomba**: Kimde olduğu herkese açıktır. Tutan, ihale başına bir kez başkasına atar; kendisine atana hemen geri atamaz (oyunda 2 kişi kaldıysa atabilir). 2-4 oyuncu ihalesi sonra patlar, tutanın son aldığı −7 olur; kadrosu boşsa ilk alacağı kart yanar. Elinde patlayan kişi onu alalı 5 saniye olmadıysa bomba atanın elinde patlamış sayılır (süre, teklif süresinin yarısını geçmez: hızlı modda 3 saniye). Ekranında bir Masa isteği varken geçen süre sayılmaz. Bağlantısı kopanda bir ihale bekler, tutan ayrılırsa söner. Ayarları `server/etki.js` içindeki `BOMB`.
  - Her saldırı aynı yoldan geçer (`server/etki.js`): hedef uygun mu → nefes hakkı → İftira → Kalkan/Ayna → etki → olay kaydı → kişiye özel görünüm.
  - 🍻 **Masa kartları** (`server/masa.js`, sayılar `RULES` içinde): İstek ihaleyi durdurmaz; cevap için ihaleden bağımsız 10 saniye vardır ve ekranın üstündeki şeritten verilir. Bir kişi aynı anda en çok bir isteğin içindedir. Para önce masaya konur, süren teklife ayrılmış paraya dokunulmaz.
    - 🤝 **Ortaklık**: İkisi de gizlice Böl ya da Çal seçer. Böl–Böl +$8/+$8, Çal–Böl +$14/0, Çal–Çal −$5/−$5. Reddedilirse kart elde kalır; aynı kişiye o turda bir daha, oyunda ikiden fazla sorulmaz (İddia da böyle).
    - 🐴 **Truva atı**: Hediye açılırsa hedef $10, gönderen $5 alır. Tuzak açılırsa $10 gönderene geçer, açılmazsa gönderen $5 öder. İçindeki açılana kadar belli olmaz.
    - 🦹 **Haraç**: Hedef $8 öder ya da son aldığı −4 olur. Turda bir kişiden bir kez istenir, saldırı sınırına ve nefes hakkına uyar.
    - 🎯 **İddia**: Satıştaki kaydın gerçek puanı 85 ve üzeri mi, altı mı, $6'sına. Bir mevkide bu sınır anlamsızsa o mevkiyi ortadan bölen puan kullanılır. Mevki sonunda form dahil puanla ödenir.
    - ⚔️ **İntikam**: Sana yapılan imzasız bir saldırıyı ve suçluyu seçersin. Doğruysa onun son aldığı −6, yanlışsa ona $5. Açıklanmış saldırılar seçilemez.
    - 🐀 **Köstebek**: Biten ihalelerdeki son imzasız saldırının gerçek failini sadece kullanan öğrenir; isterse maç bitmeden herkese açıklar.
    - 🌪️ **Ortalığı karıştır**: Herkesin rastgele bir kartı başka birine geçer.
    - Bağlı olup cevap vermeyen: Ortaklık, İddia ve Truva atı'nda hayır, Haraç'ta öder (parası yetmiyorsa posta koyar), gizli seçimde Böl sayılır. Bağlantısı kopan cezalandırılmaz: istek düşer, kart ve para geri döner.
  - 25 joker: Kazık (Sustur, Sen al, Zehir, Bomba, Körebe, Kırmızı kart, Kart çal), Masa (yukarıdaki 7 kart), Koz (İndirim, Kabart, Doping, Yazı tura, Kalkan, Ayna, Panzehir, Çekiç, Dürbün, Değiştir, Çarka at)
  - 10 blöf: Sahte casus, Sahte teklif, Sahte pas, Sahte bütçe, Şişirme, Kaçış, Kılık değiştir, Sahte iğne, Sahte indirim, İftira
- 🔥 **Oyun tarzı: Kaos ya da Klasik** (lobide seçilir, varsayılan Kaos; draft modunda etkisi yok). Yukarıda anlatılan kurallar Klasik'tir. Kaos'un kuralları `server/kaos.js`, testi `test/kaos.js`. Kaos'ta değişenler:
  - Yıldız ihtimali 3-4 kişide %40, 2 kişide %30, tek kişide %10 (`server/cekilis.js` içindeki `KAOS`). Art arda altı futbolcu 86 altında gelirse, havuzda varsa sıradaki en az 86'dır.
  - Başta 2 Kazık, 2 Masa, 1 Koz, 2 Blöf (`DEAL_KAOS`). 2. ve 6. mevki sonunda birer Masa, 4. mevki sonunda bir Kazık; hızlı modda sadece 3. mevki sonunda bir Masa.
  - 🗣️ **İftira** kart değildir: herkesin maçta bir ücretsiz hakkı vardır, imzasız bir kartla birlikte kullanılır. İz hiç çıkmazsa (Kalkan gibi) hak yanmaz.
  - Dört yeni Masa kartı: 💼 **Rüşvet** ($8, ihaleden çekilsin), 🥷 **Kiralık katil** ($7, arkadaşına Sustur attır; teklifi sadece ikisi görür, para rakiplere mevki sonunda yansır), 📸 **Şantaj** ($6 öde ya da iki kartın açılsın), 🌀 **Ya sen ya ben** (yarı yarıya mini çark, kaybeden $10 öder).
  - Uzun maçta 3-4, hızlıda 2 kriz; uzun maçta en az ikisi sosyal. Yeni krizler: Bomba paniği, Masa kuruldu, Zoraki ortaklık, Dosya sızdı, Kartlar karıştı, Yıldız yağmuru, Mevki fonu (sadece o mevkide geçen $20).
  - Art arda dört futbolcu ihalesi sessiz geçerse küçük bir sosyal olay olur, maçta en çok iki kez.
- ⚡ **Hızlı mod**: 6 tur, kısa süreler. Hangi turların oynanacağını kategorideki `fast` listesi belirler.
- 😈 **Ceza çarkı** (şimdilik kapalı, `TAKAS_PENALTY=1` ile açılır): Lobide herkes gizlice bir ceza yazar, finalde sonuncu çevirir.
- 📸 **Kadro resmi**: Finalde paylaşmalık resim telefonda çizilir.
- 📺 **TV modu**: TV tarayıcısında `site-adresi/#tv` açılıp oda kodu yazılır. Sadece izler, gizli bilgi almaz.
  Kadro gücü, düello, form, casus, tefeci, kriz ve ihale kartlarını oda sahibi lobide açıp kapatır. Sayfa sürümünün bağlantı katmanı: `test/sayfa.js`. Kural testleri: `test/rules.js`; kart hazırlığı ve YALAN: `test/yalan.js`; imzasız kazık, parmak izi, İftira ve Gecenin Gerçekleri: `test/imza.js`; Kalkan, Ayna, İftira, bomba ve diğer kart etkileşimleri: `test/etkilesim.js`; Masa kartları: `test/masa.js`, 3 ve 4 kişilik gerçek bağlantıyla `test/masa-ag.js`; ağ, yeniden bağlanma ve gizlilik: `test/gizli.js`; 400 botlu maçla denetim ve istatistik: `test/kitle.js` (`MATCHES=1000 node test/kitle.js`).
- 🔨 **Satış anı**: Teklif bitince çekiç iner, kart alanın rengiyle ekranı kaplar; kapalı zarfta herkesin teklifi de burada yazar.
- 😂 **Tepkiler**: Sağ alttaki 😀 düğmesiyle emoji ya da hazır laf ("Çok pahalı kardeşim 💸") gönderilir, herkesin ekranında uçar.
- 🏆 **Ödül töreni**: Oyun sonunda Fiyasko, Kelepir, Çark şanslısı, Çark kurbanı, Takas kurbanı, Cimri dahi, Müsrif;
  ödül alamayana teselli ödülü.
- 📖 **Karne / hayat hikâyesi**: Herkese ortalamaya göre bir unvan, yıldızı, kara lekesi ve "X var ama Y…" yorumu.
  Yaşam tarzında baskın tarz, kız arkadaş, maaş ve ev de yazılır. Ayarı kategori dosyasındaki `story` alanında.

## İnternete kurma (mobil veriyle oynamak için)

Oyun bir sunucuda çalışmalı ki herkes kendi telefonundan linke girebilsin. En kolayı ücretsiz **Render**:

1. https://render.com adresinde GitHub hesabınla ücretsiz hesap aç.
2. **New → Blueprint** seç, bu depoyu (`Takas`) seç. `render.yaml` dosyası her şeyi ayarlar.
3. Kurulum bitince `https://takas-xxxx.onrender.com` gibi bir link verir. Bu linki telefonda aç.
4. Biri **Oda kur** der, **Davet linkini paylaş** ile WhatsApp'tan diğerlerine atar, onlar adını yazıp katılır.

Notlar:
- Ücretsiz planda sunucu 15 dakika kullanılmazsa uyur. İlk açılış 30-60 saniye sürebilir, sonra hızlıdır.
- Sunucu uyuyunca veya yeniden kurulunca açık odalar silinir. Oyun sırasında sorun olmaz.
- Telefon kilitlenir ya da bağlantı koparsa sayfa kendiliğinden geri bağlanır, oyun kaldığı yerden devam eder.

Alternatif (bilgisayardan): `npm install && npm start`, ardından başka bir terminalde
`npx cloudflared tunnel --url http://localhost:3000` komutu herkesin girebileceği geçici bir https linki verir.

## Geliştirme

```bash
npm install
npm start        # http://localhost:3000
npm test         # 3 bot oyunu baştan sona oynar (BOTS=2 veya BOTS=4, kategori için CAT=garaj, CAT=yasam ya da CAT=rap, draft için MODE=draft)
```

- `server/game.js`: oyun kuralları
- `server/index.js`: sunucu ve gerçek zamanlı bağlantı (Socket.IO)
- `public/`: telefon arayüzü
- `data/categories/*.json`: oyuncu veritabanı

## Veritabanı ve yeni kategoriler

`data/categories/futbol.json` içinde mevkilere göre 435 aktif futbolcu ve 157 efsane (Pelé, Maradona, Zidane, Ronaldo Nazário, Hagi, Metin Oktay…; kulüp alanı "Efsane") var: `[isim, kulüp, ülke, reyting]`.

- **Sezon 2026-27**: Kulüpler Aralık 2026 itibarıyla Wikipedia'daki güncel kulüplere göre (yaz 2026 transferleri dahil,
  ör. Salah → Trabzonspor, Leão → Galatasaray, Lukaku → Fenerbahçe). Serbest oyuncular "Serbest" yazar.
- **Reytingler elle ayarlı**: EA FC kullanılmıyor. Her oyuncuya kariyeri, zirvesi ve takımındaki payı birlikte düşünülerek
  tek tek puan verildi (72-95). Büyük takımda kupa toplamak tek başına yetmiyor: Ederson 86, Pacho 86, Asensio 82.
  Bir puanı değiştirmek için `futbol.json` içindeki satırın sonundaki sayıyı değiştirmek yeterli.
- **Kariyer özeti**: Reyting açıklanınca görünür (ör. "1 Dünya Kupası · 8 Ballon d'Or · …"); Wikipedia'dan gelir.

Eski kupa hesabı `scripts/career-ratings.js` içinde fikir almak için duruyor:

| Başarı | Puan | Başarı | Puan |
|---|---|---|---|
| Dünya Kupası | 15 | Avrupa Ligi | 3.5 |
| Ballon d'Or | 12 | Altın Ayakkabı, Olimpiyat | 3 |
| Şampiyonlar Ligi | 9 | Diğer lig şampiyonluğu, Uluslar Ligi | 2.5 |
| Avrupa Şampiyonası / Copa América vb. | 7 | Konferans Ligi, Golden Boy | 2 |
| FIFA The Best | 6 | Ulusal kupa | 1.5 |
| Top 5 lig şampiyonluğu | 5 | Lig kupası 1, süper kupa 0.5 | |
| Her lig maçı | 0.012 | Her A milli maç | 0.05 |

**Oynayarak kazanma katsayısı:** Kupa puanı, oyuncunun kupayı kazandığı takımda ne kadar oynadığıyla çarpılır.
Kulüpte sezon başına 26+ lig maçı, milli takımda yılda 7+ maç tam puan alır. Daha az oynayan için katsayı
(oran)^1.5 olur, en az %20. Yani sezonda 13 maç oynayan (oran 0.5) kupa puanının %35'ini alır.
Bireysel ödüller (Ballon d'Or vb.) çarpılmaz.

```bash
node scripts/career-ratings.js futbol         # sadece kariyer özetlerini yeniler
node scripts/career-ratings.js futbol --dry   # hesabın listesini gösterir
node scripts/career-ratings.js futbol --puan  # elle ayarlı reytingleri ezer
```
- **Fotoğraflar**: `images` alanında, Wikimedia Commons'taki serbest lisanslı fotoğraflara linkler.
  Fotoğrafı olmayan oyuncuda baş harfler gösterilir.

Oyuncu ekleyince ya da değiştirince fotoğrafları bulmak için:

```bash
node scripts/fetch-images.js futbol          # sadece fotoğrafı eksik olanları arar
node scripts/fetch-images.js futbol --all    # hepsini yeniden arar
```

Adı başka biriyle karışan oyuncular (ör. "Fred") için dosyadaki `wikiTitles` alanına
`"Fred": "Fred (footballer, born 1993)"` gibi Wikipedia sayfa başlığını yaz.

### Diğer kategoriler

- **Süper Lig Karması** (`superlig.json`): Ana ekranda Futbol'un alt seçeneği (`"parent": "futbol"`, `"tab"` düğmedeki kısa ad).
  2026-27 kadrolarından 170 oyuncu ve lige damga vurmuş 242 efsane: `[isim, kulüp, ülke, "Efsane" (varsa), reyting]`.
  Efsaneler Süper Lig'deki kulübüyle yazar. Uyum sadece kulüpten (`"chem": ["kulüp", null]`), yoksa Türk oyuncular bedava bonus alırdı.
  Güncel oyuncuların puanı `futbol.json` ile aynı; efsanelerinki Süper Lig'deki etkisine göre.
- **Garaj** (`garaj.json`): 10 arabalık garaj; Hiper araba 1, Süper spor 2, Grand tourer 1, Klasik 2, SUV 1,
  Lüks sedan 1, Elektrikli 1, Kült efsane 1. 113 araba, `[model, marka, ülke, puan]`. Uyum: aynı marka ve aynı ülke.
  Fotoğraflar Wikipedia'dan (`wikiMatch` araba kelimeleriyle eşleşir).
- **Yaşam Tarzı** (`yasam.json`): 12 kalemlik hayat; kız arkadaş, arkadaş çevresi, maaş, giyim, ev, tatil, meslek,
  ulaşım, yaşadığın yer, hobi, evcil hayvan, hafta sonu. `[kalem, not, tarz, prestij]`. Uyum sadece tarzdan
  (Lüks, Sade, Entel, Maceracı, Sporcu, Geleneksel): `"chem": [null, "tarz"]`. Fotoğraf yerine slot simgesi (`icon`) gösterilir.

- **Rapçiler** (`rap.json`): 10 kişilik ekip; Türkçe rap efsanesi 1, Lirik usta 1, Yeni nesil 2, Gurbet (Almanya) 1,
  Rap kraliçesi 1, ABD efsanesi 1, Global yıldız 2, Prodüktör 1. `[isim, ülke, tarz, puan]`. Uyum sadece tarzdan
  (Old school, Lirik, Trap, Drill, Melodik, Gangsta). Fotoğraflar Wikipedia'dan; aynı adlı sayfalar için
  `wikiSuffixes` (" (rapper)" gibi) ekleri denenir.

Oda sahibi kategoriyi oda kurarken ya da lobide "Kategori" menüsünden seçer.

Yeni kategori (ör. basketbolcular) eklemek için aynı formatta yeni bir JSON dosyası koy:

```json
{
  "id": "basketbol",
  "name": "Basketbolcular",
  "fields": ["Takım", "Ülke"],
  "slots": [{ "key": "PG", "label": "Oyun kurucu", "count": 1 }],
  "layout": [["PG"]],
  "items": { "PG": [["Oyuncu Adı", "Takım", "Ülke", 88]] }
}
```

İsteğe bağlı alanlar: `unit` (kayıt kelimesi: oyuncu, araba, kalem), `slotWord` (mevki, sınıf, kategori),
`ratingLabel` (Reyting, Puan, Prestij), `chem` (uyumun hangi alanlardan hesaplanacağı; `null` kapatır),
slotlarda `icon` (fotoğrafı olmayan kayıtlarda görünen simge).
`theme` arayüzün havasını seçer: `stadyum` (varsayılan, gece stadyumu), `neon` (rapçiler), `muzayede` (yaşam tarzı), `garaj`.
Renkler `public/style.css` içindeki `body[data-theme=...]` bloklarında; giriş ekranı da seçili kategorinin temasına geçer.

Sunucu yeniden başlayınca kategori oda kurma ekranında seçilebilir. `layout` yoksa kadro liste olarak gösterilir ve hat jokerleri gelmez.
Her mevki için, o mevkideki oyuncu sayısının en az 6 katı kayıt olması önerilir.

## Claude sayfası (artifact) sürümü

Sunucusuz sürüm: oyun motoru tarayıcıda çalışır, oda sahibinin telefonu "sunucu" olur.

```bash
node scripts/build-artifact.js --img <fotoğraf-klasörü>   # dist/artifact/index.html + img/ + ses/
```

- **Tek başına dene**: botlarla oyun (herkes oynayabilir).
- **Arkadaşlarla**: oda sahibi "Oda kur" der, kodu paylaşır; arkadaşlar aynı sayfada kodu girer. Sayfanın arkadaşlarla *Contributor* (düzenleyebilir) olarak paylaşılması gerekir. Oda sahibinin ekranı açık kalmalı.
