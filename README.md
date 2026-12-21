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
- ⏬ **Ters artırma modu**: Lobide oyun modu olarak seçilir. Fiyat bütçenin %40'ından $1'e düşer, ilk basan o fiyata alır; istemeyenler gizli kalır. Zarf, gizli kutu ve düello bu modda yoktur.
- ⚔️ **Düello**: İki kişi art arda 6 teklif verip bütçenin %12'sini geçince kalanlar son tekliflerini gizli yazar; çok yazan alır. Oyunda en çok 3 kez.
- 🏁 **Sonuç gösterisi**: Finalde kadrolar tek tek açılır, puanlar yarışır; "Atla" ile geçilir.
- 📈 **Form**: Her oyunda reytingler gizlice en fazla ±5 oynar, açıklanınca yanında yazar. Ezber işe yaramaz.
- 🕵️ **Casus**: Oyun başına 3 kez, $10 verip karttaki reytingi sadece kendin görürsün; baktığını herkes bilir.
- 🎯 **Kaça gider?**: Teklif veremeyen son fiyatı tahmin eder, tam bilen $1 kazanır.
- 🦈 **Tefeci**: Bütçesi $5 ve altına inen bir kez $20 borç alabilir, finalde ortalamasından 0.5 düşer.
- 🌪️ **Kriz kartı**: Tur başında herkesi etkileyen olay (vergi, prim, soygun, pas yasağı, zarf günü…), oyunda en çok 2 kez.
- ⚡ **Hızlı mod**: 6 tur, kısa süreler. Hangi turların oynanacağını kategorideki `fast` listesi belirler.
- 😈 **Ceza çarkı** (şimdilik kapalı, `TAKAS_PENALTY=1` ile açılır): Lobide herkes gizlice bir ceza yazar, finalde sonuncu çevirir.
- 📸 **Kadro resmi**: Finalde paylaşmalık resim telefonda çizilir.
- 📺 **TV modu**: TV tarayıcısında `site-adresi/#tv` açılıp oda kodu yazılır. Sadece izler, gizli bilgi almaz.
  Kadro gücü, düello, form, casus, tefeci ve krizi oda sahibi lobide açıp kapatır. Kural testleri: `test/rules.js`.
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

`data/categories/futbol.json` içinde mevkilere göre 298 aktif futbolcu ve 57 efsane (Xavi, Iniesta, Kroos, Hazard, Zlatan, Arda Turan…; kulüp alanı "Efsane") var: `[isim, kulüp, ülke, reyting]`.

- **Sezon 2026-27**: Kulüpler Aralık 2026 itibarıyla Wikipedia'daki güncel kulüplere göre (yaz 2026 transferleri dahil,
  ör. Salah → Trabzonspor, Leão → Galatasaray, Lukaku → Fenerbahçe). Serbest oyuncular "Serbest" yazar.
- **Reytingler kariyere göre**: EA FC kullanılmıyor. Her oyuncunun Wikipedia'daki başarılar listesinden kazandığı
  kupalar ve ödüller, ayrıca oynadığı lig ve A milli maçlar sayılıp bir kariyer puanı çıkarılır, puan 66-99 arası reytinge çevrilir.
- **Denge (kariyer ağırlıklı)**: Oyundaki reyting %30 oyuncunun güncel seviyesi (`baseRatings`) + %70 kariyer reytingidir;
  kupası bol oyuncular öne çıkar. Sonra aktif oyuncular 72-94 arasına yayılır (%1 ve %99'luk dilimlere göre), böylece
  iyi oyuncuyla sıradan oyuncu arasındaki fark hissedilir. Efsaneler kariyer sırasına göre 88-94 arasına eşit dağılır.
  Ayarlar `scripts/career-ratings.js` içinde: `KARIYER_AGIRLIGI`, `AKTIF_ARALIK`, `EFSANE_ARALIK`.
  Örnekler: Messi, Ronaldo, Mbappé, Rodri, Dembélé 94 · Benzema 93 · Vinícius 92 · Yamal, Pedri, Haaland 91 · Kane, Bellingham 90 ·
  Saliba 82 · Kenan Yıldız 80 · efsanelerde Xavi 94, Hazard 90.
- **Türk ligi**: Süper Lig şampiyonluğu 1 puan, Türkiye Kupası 0,6 puan sayılır (diğer liglerde 2,5 ve 1,5), Türk oyuncular şişmesin.
  Kariyer puanı 35'in altında kalan efsaneler 88'e çekilmez (`EFSANE_ALT_SINIR`): Arda Turan 87, Emre ve Burak 86, Volkan 84.
  Oyunda reyting açıklanınca oyuncunun kariyer özeti de görünür (ör. "1 Dünya Kupası · 8 Ballon d'Or · …").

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
Bireysel ödüller (Ballon d'Or vb.) çarpılmaz. Örnek: yedekken 2 Şampiyonlar Ligi kazanan Kepa 86'dan 82'ye,
Brahim Díaz 87'den 82'ye indi; hep oynayarak kazanan Messi, Kimmich, Rodri yerinde kaldı.

Reytingleri yeniden hesaplamak için (ör. sezon ortasında yeni kupalar eklenince):

```bash
node scripts/career-ratings.js futbol --dry   # sadece listeyi gösterir
node scripts/career-ratings.js futbol         # dosyaya yazar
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
node scripts/build-artifact.js --img <fotoğraf-klasörü>   # dist/artifact/index.html + img/
```

- **Tek başına dene**: botlarla oyun (herkes oynayabilir).
- **Arkadaşlarla**: oda sahibi "Oda kur" der, kodu paylaşır; arkadaşlar aynı sayfada kodu girer. Sayfanın arkadaşlarla *Contributor* (düzenleyebilir) olarak paylaşılması gerekir. Oda sahibinin ekranı açık kalmalı.
