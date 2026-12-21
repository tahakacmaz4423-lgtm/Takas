// Kategori dosyasındaki her kayıt için Wikipedia'dan (Wikimedia Commons) fotoğraf linki bulur
// ve dosyanın "images" alanına yazar. Fotoğraflar serbest lisanslıdır.
//
// Kullanım:  node scripts/fetch-images.js futbol          (sadece eksikleri arar)
//            node scripts/fetch-images.js futbol --all    (hepsini yeniden arar)
//
// Yanlış ya da bulunamayan kişiler için kategori dosyasındaki "wikiTitles" alanına
// "Oyuncu Adı": "Wikipedia sayfa başlığı" ekleyip yeniden çalıştırabilirsin.
const fs = require('fs');
const path = require('path');

const id = process.argv[2] || 'futbol';
const all = process.argv.includes('--all');
const file = path.join(__dirname, '..', 'data', 'categories', `${id}.json`);
const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
const UA = 'TakasGame/1.0 (player image lookup script)';
// Sayfanın doğru kişi olduğunu anlamak için açıklamada aranacak kelimeler.
const MATCH = new RegExp(raw.wikiMatch || 'football|soccer|goalkeeper', 'i');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function summary(title) {
  const url = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, '_'))}`;
  for (let i = 0; i < 8; i++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(15000) });
      if (res.status === 404) return null;
      if (res.status === 429 || res.status >= 500) { await sleep(1500 * (i + 1)); continue; }
      if (!res.ok) return null;
      return res.json();
    } catch {
      await sleep(2000);
    }
  }
  return null;
}

async function find(name) {
  const forced = raw.wikiTitles?.[name];
  // Aynı adlı başka sayfalar için kategori dosyasındaki eklerle de denenir (ör. " (rapper)").
  const titles = forced ? [forced] : [name, ...(raw.wikiSuffixes || [' (footballer)']).map((x) => name + x)];
  for (const t of titles) {
    const s = await summary(t);
    await sleep(400);
    if (!s || s.type === 'disambiguation') continue;
    const text = `${s.description || ''} ${s.extract || ''}`.slice(0, 400);
    if (!forced && !MATCH.test(text)) continue;
    // thumb.wikimedia.org yerine yerleşik upload.wikimedia.org adresi kullanılır.
    const image = s.thumbnail?.source?.split('?')[0].replace('//thumb.wikimedia.org/', '//upload.wikimedia.org/') || null;
    return { title: s.titles?.canonical || t, image };
  }
  return null;
}

// Her kayıt tek satırda kalsın diye diziler sıkıştırılarak yazılır.
function save() {
  const text = JSON.stringify(raw, null, 2).replace(/\[\s*\n\s*("(?:[^"\\]|\\.)*",\s*\n\s*)+-?\d+\s*\n\s*\]/g, (m) =>
    JSON.stringify(JSON.parse(m)).replace(/","/g, '", "').replace(/",(-?\d)/, '", $1'),
  );
  fs.writeFileSync(file, text + '\n');
}

(async () => {
  raw.images = raw.images || {};
  const names = Object.values(raw.items).flat().map((r) => r[0]);
  const todo = names.filter((n) => all || !raw.images[n]);
  const missing = [];
  let done = 0;
  for (const n of todo) {
    const r = await find(n);
    if (r?.image) raw.images[n] = r.image;
    else missing.push(`${n}${r ? ' (sayfa var, fotoğraf yok)' : ' (sayfa bulunamadı)'}`);
    // Kesilirse kaldığı yerden devam edebilsin diye arada kaydet.
    if (++done % 10 === 0) { save(); console.log(`${done}/${todo.length}`); }
  }
  // Silinmiş kayıtların linklerini temizle.
  for (const n of Object.keys(raw.images)) if (!names.includes(n)) delete raw.images[n];
  save();
  console.log(`Fotoğraf bulundu: ${Object.keys(raw.images).length}/${names.length}`);
  if (missing.length) console.log('Bulunamayanlar:\n  ' + missing.join('\n  '));
})();
