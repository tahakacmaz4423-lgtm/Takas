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
2. **Koruma**: Herkes gizlice oyuncu sayısı kadar (en fazla 5) oyuncusunu korumaya alır.
3. **Takas**: Her rakipten aynı mevkide bir oyuncu alıp karşılığında kendi oyuncunu verebilirsin.
   İstediğin oyuncu korumadaysa hakkın yanar. Aynı oyuncu iki takasta istenirse ilki geçerli olur.
4. **Jokerler**: Bir oyuncuna +10 reyting, bir oyuncunu ücretsiz iade edip aynı mevkiden rastgele birini al.
5. **Final**: 11 oyuncunun reyting ortalaması en yüksek olan kazanır. Eşitlikte kalan bütçe kazanır.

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
npm test         # 3 bot oyunu baştan sona oynar (BOTS=2 veya BOTS=4 da olur)
```

- `server/game.js`: oyun kuralları
- `server/index.js`: sunucu ve gerçek zamanlı bağlantı (Socket.IO)
- `public/`: telefon arayüzü
- `data/categories/*.json`: oyuncu veritabanı

## Veritabanı ve yeni kategoriler

`data/categories/futbol.json` içinde mevkilere göre 298 aktif futbolcu var: `[isim, kulüp, ülke, reyting]`.

- **Sezon 2026-27**: Kulüpler Aralık 2026 itibarıyla Wikipedia'daki güncel kulüplere göre (yaz 2026 transferleri dahil,
  ör. Salah → Trabzonspor, Leão → Galatasaray, Lukaku → Fenerbahçe). Serbest oyuncular "Serbest" yazar.
- **Reytingler kariyere göre**: EA FC kullanılmıyor. Her oyuncunun Wikipedia'daki başarılar listesinden kazandığı
  kupalar ve ödüller, ayrıca oynadığı lig ve A milli maçlar sayılıp bir kariyer puanı çıkarılır, puan 66-99 arası reytinge çevrilir.
  Örnekler: Messi 98, Ronaldo 96, Benzema 93, Carvajal ve Casemiro 91 (6 ve 5 Şampiyonlar Ligi), Yamal 87.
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

Yeni kategori (ör. basketbolcular, arabalar) eklemek için aynı formatta yeni bir JSON dosyası koy:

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

Sunucu yeniden başlayınca kategori oda kurma ekranında seçilebilir. `layout` yoksa kadro liste olarak gösterilir.
Her mevki için, o mevkideki oyuncu sayısının en az 6 katı kayıt olması önerilir.

## Claude sayfası (artifact) sürümü

Sunucusuz sürüm: oyun motoru tarayıcıda çalışır, oda sahibinin telefonu "sunucu" olur.

```bash
node scripts/build-artifact.js --img <fotoğraf-klasörü>   # dist/artifact/index.html + img/
```

- **Tek başına dene**: botlarla oyun (herkes oynayabilir).
- **Arkadaşlarla**: oda sahibi "Oda kur" der, kodu paylaşır; arkadaşlar aynı sayfada kodu girer. Sayfanın arkadaşlarla *Contributor* (düzenleyebilir) olarak paylaşılması gerekir. Oda sahibinin ekranı açık kalmalı.
