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

`data/categories/futbol.json` içinde mevkilere göre ~290 aktif futbolcu var: `[isim, kulüp, ülke, reyting]`.
Reytingler yaklaşıktır (EA FC tarzı). Kulüpler transferlerle değişmiş olabilir, dosyadan düzeltebilirsin.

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
