// Oyunu tek sayfalık Claude sayfası (artifact) olarak derler: dist/artifact/index.html (+ img/).
// Sunucu kodu (server/ içindeki her modül, index.js hariç) değiştirilmeden tarayıcıda çalıştırılır.
//
// Kullanım: node scripts/build-artifact.js [--img fotoğraf-klasörü]
//   Fotoğraf klasöründe <oyuncu-adı-slug>.jpg dosyaları varsa sayfaya eklenir
//   (Claude sayfaları dış sitelerden resim yükleyemez).
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'dist', 'artifact');
const imgArg = process.argv.indexOf('--img');
const IMG_SRC = imgArg > 0 ? process.argv[imgArg + 1] : null;
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const slug = (s) => s.toLocaleLowerCase('tr').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ı/g, 'i').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
// Bir <script> içine güvenle konacak metin.
// Açıklama satırları sayfaya girmez (sadece tümü açıklama olan satırlar çıkarılır; koda dokunulmaz).
const noComments = (s) => s.replace(/^[ \t]*\/\/.*\n/gm, '');
const safe = (s) => noComments(s).replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--');

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, 'img'), { recursive: true });
fs.cpSync(path.join(ROOT, 'public', 'ses'), path.join(OUT, 'ses'), { recursive: true }); // spiker sesleri

// Kategoriler: fotoğrafları yerel dosyalara çevir.
const catDir = path.join(ROOT, 'data', 'categories');
let photos = 0;
const cats = fs.readdirSync(catDir).filter((f) => f.endsWith('.json')).map((f) => {
  const raw = JSON.parse(fs.readFileSync(path.join(catDir, f), 'utf8'));
  const images = {};
  for (const name of Object.keys(raw.images || {})) {
    const file = `${slug(name)}.jpg`;
    const src = IMG_SRC && path.join(IMG_SRC, file);
    if (src && fs.existsSync(src) && fs.statSync(src).size > 1000) {
      fs.copyFileSync(src, path.join(OUT, 'img', file));
      images[name] = `img/${file}`;
      photos++;
    }
  }
  raw.images = images;
  delete raw.wikiTitles;
  return { file: f, json: JSON.stringify(raw).replace(/</g, '\\u003c') };
});

const css = read('public/style.css').replace(/\/\*[\s\S]*?\*\//g, '');
const body = read('public/index.html').match(/<body[^>]*>([\s\S]*?)<script/)[1].trim();
const bodyTag = read('public/index.html').match(/<body[^>]*>/)[0];
// Yeni bir sunucu dosyası eklenince burada bir şey değiştirmek gerekmesin: klasördeki her modül ilk istendiğinde çalışır.
const serverMods = fs.readdirSync(path.join(ROOT, 'server')).filter((f) => f.endsWith('.js') && f !== 'index.js').map((f) => f.slice(0, -3));
const mod = (name, src) => `make[${JSON.stringify('./' + name)}]=(function(){const module={exports:{}};(function(require,module,exports,__dirname,process){\n${src}\n})(req,module,module.exports,'',{env:{TAKAS_SPEED:(()=>{try{return localStorage.getItem('takas.speed')}catch{}})()}});return module.exports});`;

const html = `<!DOCTYPE html>
<html lang="tr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Takas</title>
<meta name="claude:search" content="Arkadaşlarla telefondan oynanan futbolcu açık artırma ve kadro kurma oyunu. Her oyuncunun 100 dolarlık bütçesi var; mevki mevki rastgele çıkan futbolculara teklif verilir, pas hakları biter ve çarkıfelek döner. 11'ler dolunca koruma, takas ve jokerler gelir, en yüksek kariyer reytingi ortalaması kazanır. Botlara karşı tek başına ya da canlı odada arkadaşlarla oynanır.">
<meta name="theme-color" content="#0b3d2c">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@600;700;800&family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet">
<style>
${css}
</style>
</head>
${bodyTag}
${body}
${cats.map((c) => `<script type="application/json" data-file="${c.file}">${c.json}</script>`).join('\n')}
<script>
{
const files = {};
document.querySelectorAll('script[type="application/json"][data-file]').forEach((s) => (files[s.dataset.file] = s.textContent));
const SAVE = 'takas.rooms';
const fsShim = {
  readdirSync: () => Object.keys(files),
  readFileSync: (f) => {
    const k = String(f).split('/').pop();
    if (k in files) return files[k];
    const v = localStorage.getItem(SAVE);
    if (v == null) throw new Error('kayıt yok');
    return v;
  },
  writeFileSync: (f, d) => { try { localStorage.setItem(SAVE, d); } catch {} },
};
const cryptoShim = {
  randomInt: (n) => crypto.getRandomValues(new Uint32Array(1))[0] % n,
  randomUUID: () => (crypto.randomUUID ? crypto.randomUUID() : Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('')),
  randomBytes: (n) => { const a = crypto.getRandomValues(new Uint8Array(n)); return { toString: () => Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('') }; },
};
const pathShim = { join: (...a) => a.filter(Boolean).join('/') };
const make = {};
const mods = { crypto: cryptoShim, fs: fsShim, path: pathShim };
const req = (n) => {
  if (!(n in mods)) { if (!make[n]) throw new Error('modül yok: ' + n); mods[n] = make[n](); }
  return mods[n];
};
${serverMods.map((m) => safe(mod(m, read(`server/${m}.js`)))).join('\n')}
window.TakasDB = req('./db');
window.TakasGame = req('./game');
}
</script>
<script>
${safe(read('artifact/shim.js'))}
</script>
<script>
${safe(read('public/app.js'))}
</script>
</body>
</html>
`;
fs.writeFileSync(path.join(OUT, 'index.html'), html);
console.log(`dist/artifact/index.html yazıldı (${Math.round(html.length / 1024)} KB), ${photos} fotoğraf.`);
