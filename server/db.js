// Kategori veritabanı: data/categories/*.json dosyalarını yükler.
// Yeni kategori eklemek için aynı formatta yeni bir JSON dosyası koymak yeterli.
const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', 'data', 'categories');
const categories = new Map();

function slug(s) {
  return s
    .toLocaleLowerCase('tr')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ı/g, 'i')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function load() {
  categories.clear();
  for (const file of fs.readdirSync(DIR).filter((f) => f.endsWith('.json'))) {
    const raw = JSON.parse(fs.readFileSync(path.join(DIR, file), 'utf8'));
    const items = [];
    const byId = {};
    for (const slot of raw.slots) {
      const list = raw.items[slot.key] || [];
      for (const row of list) {
        const [name, ...rest] = row;
        const rating = rest.pop();
        const id = `${slot.key}-${slug(name)}`;
        if (byId[id]) throw new Error(`${file}: tekrar eden kayıt ${id}`);
        const item = { id, name, slot: slot.key, rating, info: rest, image: raw.images?.[name] || null, career: raw.careers?.[name] || null };
        items.push(item);
        byId[id] = item;
      }
      const need = slot.count * 6;
      if (list.length < need) {
        console.warn(`Uyarı: ${file} ${slot.key} için ${list.length} kayıt var, en az ${need} önerilir.`);
      }
    }
    categories.set(raw.id, {
      id: raw.id,
      name: raw.name,
      description: raw.description || '',
      parent: raw.parent || null, // başka bir kategorinin alt seçeneği (ör. superlig → futbol)
      tab: raw.tab || null, // alt seçenek düğmesinde yazan kısa ad
      fields: raw.fields || [],
      ratingLabel: raw.ratingLabel || 'Reyting',
      // Uyum (kimya) hangi bilgi alanlarından hesaplanır: [ikili alan, üçlü alan]; null kapalı demek.
      chem: raw.chem || (raw.fields || []).slice(0, 2).map((f) => f.toLocaleLowerCase('tr')),
      unit: raw.unit || 'oyuncu', // kayıt için kullanılan kelime (oyuncu, araba, kalem…)
      slotWord: raw.slotWord || 'mevki', // slot için kullanılan kelime (mevki, sınıf, kategori…)
      theme: raw.theme || 'stadyum', // arayüz teması: stadyum, neon, muzayede, garaj (style.css)
      story: raw.story || null, // oyun sonu karnesi: başlıklar, tarz adları, öne çıkan slotlar
      slots: raw.slots,
      layout: raw.layout || null,
      fast: raw.fast || raw.slots.slice(0, 6).map((s) => s.key), // hızlı modda oynanan slotlar (her birinden bir kayıt)
      items,
      byId,
    });
  }
}

load();

// Giriş ekranında kayan kartlar için her kategoriden birkaç yüksek puanlı örnek (puan gönderilmez).
function sample(c, n = 10) {
  const top = c.items.filter((i) => i.rating >= 86);
  const from = top.filter((i) => i.image);
  return (from.length >= 4 ? from : top)
    .map((i) => [Math.random(), i])
    .sort((x, y) => x[0] - y[0])
    .slice(0, n)
    .map(([, i]) => ({ name: i.name, image: i.image || null, icon: c.slots.find((s) => s.key === i.slot)?.icon || null }));
}

module.exports = {
  getCategory: (id) => categories.get(id),
  listCategories: () =>
    [...categories.values()].map((c) => ({
      id: c.id,
      name: c.name,
      description: c.description,
      size: c.items.length,
      theme: c.theme,
      parent: c.parent,
      tab: c.tab,
      sample: sample(c),
    })),
};
