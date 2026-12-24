// Kariyer reytingi: her oyuncunun Wikipedia sayfasındaki "Honours" (başarılar) bölümünden
// kazandığı kupaları, infobox'tan kulüp lig maçı ve A milli maç sayısını okur, bir kariyer puanı
// hesaplar ve bunu 66-99 arası reytinge çevirir. Sonuç kategori dosyasına yazılır.
//
// DİKKAT: Oyundaki reytingler artık elle ayarlı (kupa sayısı tek başına şişiriyordu). Bu betik normalde sadece
// kariyer özetlerini (`careers`) yeniler; reytingleri bu hesapla EZMEK için --puan gerekir.
//
// Kullanım:  node scripts/career-ratings.js futbol         (kariyer özetlerini yeniler)
//            node scripts/career-ratings.js futbol --dry   (hesabın listesini gösterir, yazmaz)
//            node scripts/career-ratings.js futbol --puan  (elle ayarlı reytingleri de ezer)
//
// Puanlar (kazanılan her kupa için):
//   Dünya Kupası 15 · Ballon d'Or 12 · Şampiyonlar Ligi 9 · Avrupa/Kıta şampiyonası 7
//   FIFA The Best 6 · Top 5 lig şampiyonluğu 5 · DK Altın Top 4 · Yashin 4 · Avrupa Ligi 3.5
//   Altın Ayakkabı 3 · Olimpiyat 3 · Kıta ŞL (Libertadores vb.) 3 · Diğer lig 2.5
//   Kulüpler DK 2.5 · Uluslar Ligi 2.5 · Konferans Ligi 2 · Golden Boy/Kopa 2
//   Süper Lig 1 · Türkiye Kupası 0.6
//   Kupa 1.5 · Kıtalararası 1.5 · Lig kupası 1 · 2. lig 0.8 · Süper kupa 0.5 · gençlik 0.3
//   Diğer bireysel ödüller 0.15 (en fazla 6)
// Oynayarak kazanma: her kupa, oyuncunun o takımda sezon başına oynadığı maçla çarpılır
//   (kulüpte sezonda 26+ lig maçı, milli takımda yılda 7+ maç = tam puan; altı (oran)^1.5, en az %20).
// Oynayarak geçen kariyer: her lig maçı 0.012, her A milli maç 0.05 puan.
// Kariyer reytingi = 68 + 5.96 × (ln(1 + puan) − 0.8), 66-99 arasına sınırlanır.
// Denge: oynanan reyting, oyuncunun güncel seviyesiyle ("baseRatings") kariyerin karışımıdır:
//   karışım = güncel × (1 − KARIYER_AGIRLIGI) + kariyer × KARIYER_AGIRLIGI
// Sonra aktif oyuncular AKTIF_ARALIK'a doğrusal olarak yayılır (%1'lik dilim → 72, %99'luk dilim → 94),
// böylece iyi oyuncuyla sıradan oyuncu arasındaki fark hissedilir.
// Güncel seviyesi olmayan efsaneler (emekliler) kariyer sırasına göre EFSANE_ARALIK'a eşit dağılır (hepsi 88+).
const KARIYER_AGIRLIGI = 0.7;
const AKTIF_ARALIK = [72, 94];
const EFSANE_ARALIK = [88, 94];
// Kariyer puanı bu sınırın altında kalan efsaneler 88'e çekilmez: her 5 puan eksik için 1 düşer (ör. Volkan Demirel).
const EFSANE_ALT_SINIR = 35;
const fs = require('fs');
const os = require('os');
const path = require('path');

const id = process.argv[2] || 'futbol';
const dry = process.argv.includes('--dry');
const overwrite = process.argv.includes('--puan');
const file = path.join(__dirname, '..', 'data', 'categories', `${id}.json`);
const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
const CACHE = path.join(os.tmpdir(), `takas-wikitext-${id}.json`);
const UA = 'player-data-lookup/1.0';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function download() {
  const cache = fs.existsSync(CACHE) ? JSON.parse(fs.readFileSync(CACHE, 'utf8')) : {};
  const names = Object.values(raw.items).flat().map((r) => r[0]).filter((n) => !cache[n]);
  const title = (n) => raw.wikiTitles?.[n] || n;
  for (let i = 0; i < names.length; i += 8) {
    const part = names.slice(i, i + 8);
    const url = 'https://en.wikipedia.org/w/api.php?' + new URLSearchParams({
      action: 'query', format: 'json', formatversion: '2', redirects: '1',
      prop: 'revisions', rvprop: 'content', rvslots: 'main', titles: part.map(title).join('|'),
    });
    let j = null;
    for (let k = 0; k < 25 && !j; k++) {
      try {
        const t = await (await fetch(url, { headers: { 'User-Agent': UA } })).text();
        if (t.startsWith('{')) j = JSON.parse(t);
      } catch {}
      if (!j) await sleep(3000 + k * 1500);
    }
    if (!j) throw new Error('Wikipedia yanıt vermedi, biraz sonra tekrar dene.');
    const norm = Object.fromEntries((j.query.normalized || []).map((x) => [x.from, x.to]));
    const red = Object.fromEntries((j.query.redirects || []).map((x) => [x.from, x.to]));
    const pages = Object.fromEntries(j.query.pages.map((p) => [p.title, p]));
    for (const n of part) {
      let t = title(n);
      t = red[norm[t] || t] || norm[t] || t;
      cache[n] = pages[t]?.revisions?.[0]?.slots?.main?.content || '';
    }
    fs.writeFileSync(CACHE, JSON.stringify(cache));
    console.log(`indirildi ${i + part.length}/${names.length}`);
    await sleep(1200);
  }
  return cache;
}

function strip(t){
  t=t.replace(/<ref[^>]*\/>/g,'').replace(/<ref[\s\S]*?<\/ref>/g,'').replace(/<!--[\s\S]*?-->/g,'');
  let prev;do{prev=t;t=t.replace(/\{\{[^{}]*\}\}/g,'');}while(t!==prev);
  t=t.replace(/\[\[(?:File|Image):[^\n]*\n/g,'\n');
  t=t.replace(/\[\[[^\]|]*\|([^\]]*)\]\]/g,'$1').replace(/\[\[([^\]]*)\]\]/g,'$1');
  return t.replace(/'''?/g,'');
}
const YEAR=/\b(?:19|20)\d{2}(?:[–-]\d{2,4})?\b/g;
const TOP5=['premier league','la liga','serie a','bundesliga','ligue 1'];
function classify(comp,individual){
  const c=comp.toLowerCase().replace(/\s+/g,' ').trim();
  if(individual){
    if(/(the best fifa men's player|fifa world player of the year)/.test(c))return ['FIFA The Best',6];
    if(/ballon d'or/.test(c)&&!/dream team|team|best young|kopa|yashin|gerd/.test(c))return ['Ballon d\'Or',12];
    if(/yashin/.test(c))return ['Yashin',4];
    if(/european golden shoe/.test(c))return ['Altın Ayakkabı',3];
    if(/world cup golden ball/.test(c)&&!/club/.test(c))return ['DK Altın Top',4];
    if(/golden boy|kopa/.test(c))return ['Golden Boy/Kopa',2];
    return ['bireysel',0.15];
  }
  // Takım kupası başlığı altında kalmış bireysel ödüller (turnuvanın takımı, en iyi oyuncu…) kupa sayılmaz.
  if(/team of|squad of|dream team|all-?star|all-time|\bbest\b|player|award|golden|top (?:goal)?scorer|assist|goal of|man of|\bxi\b|first |only |record/.test(c)&&!/players.? cup/.test(c))return ['bireysel',0.15];
  if(/under-|\bu-?\d\d\b|youth|junior|reserve|\bb team|primavera|uefa youth|next gen|toulon|maurice revello|premier league 2|professional development|fa youth/.test(c))return ['genç',0.3];
  if(/club world cup/.test(c))return ['Kulüpler DK',2.5];
  if(/intercontinental/.test(c))return ['Kıtalararası',1.5];
  if(/fifa world cup|^world cup$/.test(c))return ['Dünya Kupası',15];
  if(/olympic/.test(c))return ['Olimpiyat',3];
  if(/european championship|^uefa euro(?!pa)|^euro \d|copa américa|copa america|africa\w* cup of nations|afc asian cup|gold cup/.test(c))return ['Kıta kupası',7];
  if(/nations league|finalissima|cup of champions|confederations cup/.test(c))return ['Uluslar Ligi vb.',2.5];
  if(/cup winners.? cup/.test(c))return ['Avrupa Ligi',3.5];
  if(/uefa champions league|european cup/.test(c))return ['Şampiyonlar Ligi',9];
  if(/copa libertadores|caf champions|afc champions/.test(c))return ['Kıta ŞL',3];
  if(/europa league|uefa cup/.test(c))return ['Avrupa Ligi',3.5];
  if(/conference league/.test(c))return ['Konferans Ligi',2];
  if(/super ?cup|supercopa|supercoppa|supercup|community shield|trophée des champions|super kupa|charity shield|supertaça|johan cruyff shield|recopa/.test(c))return ['Süper kupa',0.5];
  if(/league cup|efl cup|carabao|coupe de la ligue|taça da liga/.test(c))return ['Lig kupası',1];
  if(TOP5.includes(c))return ['Top 5 lig',5];
  // Türkiye: Süper Lig ve Türkiye Kupası, diğer liglere göre daha az puan (Türk oyuncular şişmesin).
  if(/süper lig|super lig|turkish (?:super |first )?league/.test(c))return ['Türk ligi',1];
  if(/turkish cup|türkiye kupası|turkiye kupasi|ziraat/.test(c))return ['Türkiye Kupası',0.6];
  if(/championship|2\. bundesliga|segunda|serie b|ligue 2|1\. lig|second division|eerste divisie|liga 2/.test(c))return ['2. lig',0.8];
  if(/eredivisie|primeira liga|süper lig|super lig|saudi pro|pro league|premiership|mls|major league soccer|super league|ekstraklasa|superliga|campeonato|brasileiro|primera división|liga mx|league|liga|serie|division|bundesliga|allsvenskan|eliteserien|j1|k league|1\. hnl/.test(c))return ['Diğer lig',2.5];
  if(/cup|copa|coppa|pokal|coupe|taça|beker|kupa|trophy|fa cup|dfb/.test(c))return ['Kupa',1.5];
  return ['diğer',0.5];
}
// Oynama katsayısı: kupa, oyuncunun o takımda sezon başına oynadığı maça göre çarpılır.
// Kulüp: sezon başına 26+ lig maçı = tam puan (1.0), daha azı (oran)^1.5, en az 0.2.
// Milli takım: yılda 7+ A milli maç = tam puan, daha azı (oran)^1.5, en az 0.2.
const NOW = 2026.5; // 2026-27 sezonunun ortası
const CLUB_FULL = 26;
const NAT_FULL = 7;
const MIN_FACTOR = 0.2;
const POWER = 1.5; // 1'den büyük: az oynamanın cezası oranından daha sert
const clamp = (x) => Math.max(MIN_FACTOR, Math.min(1, x) ** POWER);
const key = (s) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/\(.*?\)|→|\bloan\b/g, ' ')
  .replace(/\b(fc|cf|afc|sc|ac|as|ssc|sl|ss|club|de|futbol|football|calcio|1\.|sv|vfl|rc|ogc|losc|tsg|rb|cd|ud|sd|rcd|ca)\b/g, ' ')
  .replace(/[^a-z0-9]+/g, ' ').trim();
function span(y) {
  const m = (y || '').match(/((?:19|20)\d{2})\s*(?:[–-]\s*((?:19|20)\d{2})?)?/);
  if (!m) return 1;
  const a = +m[1];
  const open = /[–-]\s*$/.test(y.replace(/<.*$/, '').trim()) || (/[–-]/.test(y) && !m[2]);
  const b = m[2] ? +m[2] : open ? NOW : a + 0.5;
  return Math.max(0.5, b - a);
}
function apps(t){
  const ib=t.slice(t.indexOf('{{Infobox'),t.indexOf('{{Infobox')+12000);
  const get=(re)=>{const o={};for(const m of ib.matchAll(re))o[m[1]]=m[2].replace(/<!--.*?-->|<ref.*$/g,'').replace(/\{\{[^}]*\}\}/g,'').replace(/\[\[[^\]|]*\|([^\]]*)\]\]/g,'$1').replace(/\[\[([^\]]*)\]\]/g,'$1').trim();return o;};
  const clubs=get(/\|\s*clubs(\d+)\s*=\s*([^\n]*)/g),caps=get(/\|\s*caps(\d+)\s*=\s*([^\n]*)/g),years=get(/\|\s*years(\d+)\s*=\s*([^\n]*)/g);
  let club=0;const per={};
  for(const [k,name] of Object.entries(clubs)){
    if(/reserve|\b[BC]$|\bII\b|castilla|under-2|U2\d|U19|academy|primavera|jong |youth|atletic|atlètic|futuro|next pro/i.test(name))continue;
    const n=parseInt(caps[k])||0;club+=n;
    const c=key(name);if(!c)continue;
    per[c]=per[c]||{apps:0,seasons:0};per[c].apps+=n;per[c].seasons+=span(years[k]);
  }
  const teams=get(/\|\s*national_team(\d+)\s*=\s*([^\n]*)/g),ncaps=get(/\|\s*national_caps(\d+)\s*=\s*([^\n]*)/g),nyears=get(/\|\s*national_years(\d+)\s*=\s*([^\n]*)/g);
  let nat=0;const natPer={};
  for(const [k,v] of Object.entries(ncaps)){const tm=teams[k]||'';if(/under|U-?\d\d|olympic|\bB\b|youth/i.test(tm))continue;const n=parseInt(v)||0;nat+=n;natPer[key(tm)]={apps:n,seasons:span(nyears[k])};}
  const clubFactor={},natFactor={};
  for(const [c,v] of Object.entries(per))clubFactor[c]=clamp(v.apps/v.seasons/CLUB_FULL);
  for(const [c,v] of Object.entries(natPer))natFactor[c]=clamp(v.apps/v.seasons/NAT_FULL);
  return {club,nat,clubFactor,natFactor};
}
// Başarılar bölümündeki takım başlığını (ör. "Real Madrid", "Spain") infobox'taki takımla eşleştirir.
function factorFor(heading,a){
  const h=key(heading);if(!h)return null;
  const all=[...Object.entries(a.clubFactor),...Object.entries(a.natFactor)];
  const exact=all.find(([c])=>c===h);if(exact)return exact[1];
  // En uzun ortak isim kazanır (ör. "Barcelona" başlığı "Barcelona C" yerine "Barcelona"yla eşleşsin).
  const part=all.filter(([c])=>(c.length>3&&h.includes(c))||(h.length>3&&c.includes(h))).sort((x,y)=>Math.abs(x[0].length-h.length)-Math.abs(y[0].length-h.length));
  if(part.length)return part[0][1];
  if(process.env.DEBUG_HEADINGS&&!/^(honours|individual|international|club|orders|records|decorations)/i.test(heading))console.error('eşleşmedi:',heading,'|',Object.keys(a.clubFactor).join(','));
  return null;
}
function honours(t,a){
  const i=t.search(/\n==\s*Honou?rs\s*==/);
  if(i<0)return {items:{},score:0,raw:0};
  let sec=t.slice(i+1);const j=sec.slice(5).search(/\n==[^=]/);if(j>=0)sec=sec.slice(0,j+5);
  sec=strip(sec);
  let individual=false,factor=1;const items={};let score=0,rawScore=0,indiv=0;
  for(const line of sec.split('\n')){
    const l=line.trim();
    if(/^(?:=+\s*|;\s*)?(?:as (?:a )?)?(?:managers?|managerial|coach|head coach|assistant manager)\s*=*$/i.test(l))break; // teknik direktörlük kupaları sayılmaz
    if(/^===?.*===?$/.test(l)||(/^[A-Z][^*:]{2,40}$/.test(l)&&!l.startsWith('*'))){
      const head=l.replace(/=/g,'').trim();
      individual=/individual|personal|orders|award|records/i.test(head);
      const f=factorFor(head,a);
      factor=f!=null?f:1; // eşleşmeyen başlık (gençlik takımı vb.): tam puan
      continue;
    }
    if(!l.startsWith('*'))continue;
    let body=l.replace(/^\*+\s*/,'');
    const k=body.indexOf(':');if(k<0)continue;
    let comp=body.slice(0,k);let yrs=body.slice(k+1);
    if(/runner|(?:second|third|fourth|fifth)[- ]place|finalist|silver|bronze|3rd|2nd|sixth|seventh|eighth|ninth|tenth|nomin|shortlist|candidate/i.test(comp))continue;
    if(/\b\d+(st|nd|rd|th)\b/.test(yrs))continue; // sıralama (ör. 26th), kazanılmış ödül değil
    yrs=yrs.split(/[;,(]?\s*(?:nomin|shortlist|runner|(?:second|third|fourth|fifth)[- ]place|finalist|silver|bronze)/i)[0];
    const n=(yrs.match(YEAR)||[]).length;if(!n)continue;
    const [name,pts]=classify(comp,individual);
    if(name==='bireysel'){indiv+=n*pts;continue;}
    items[name]=(items[name]||0)+n;
    const f=individual?1:factor;
    score+=n*pts*f;rawScore+=n*pts;
  }
  score+=Math.min(indiv,6);rawScore+=Math.min(indiv,6);
  return {items,score,raw:rawScore};
}

const rate = (x) => Math.max(66, Math.min(99, Math.round(68 + 5.96 * (Math.log(1 + x) - 0.8))));

// Oyunda gösterilen kısa kariyer özeti.
function summary(items, club, nat) {
  const n = (k) => items[k] || 0;
  const parts = [
    [n('Dünya Kupası'), 'Dünya Kupası'],
    [n("Ballon d'Or"), "Ballon d'Or"],
    [n('Kıta kupası'), 'Kıta şampiyonluğu'],
    [n('Şampiyonlar Ligi'), 'Şampiyonlar Ligi'],
    [n('Avrupa Ligi') + n('Kıta ŞL') + n('Konferans Ligi'), 'Avrupa/kıta kupası'],
    [n('Top 5 lig') + n('Diğer lig') + n('Türk ligi'), 'lig şampiyonluğu'],
    [n('Kupa') + n('Lig kupası') + n('Türkiye Kupası'), 'kupa'],
  ].filter(([c]) => c > 0).slice(0, 4).map(([c, t]) => `${c} ${t}`);
  parts.push(`${nat} milli maç`, `${club} lig maçı`);
  return parts.join(' · ');
}

(async () => {
  const W = await download();
  const rows = [];
  raw.careers = {};
  for (const list of Object.values(raw.items)) {
    for (const row of list) {
      const t = W[row[0]] || '';
      if (!t) { console.log(`Sayfa bulunamadı, reyting değişmedi: ${row[0]}`); continue; }
      const a = apps(t);
      const h = honours(t, a);
      const total = h.score + a.club * 0.012 + a.nat * 0.05;
      const career = rate(total);
      const base = raw.baseRatings?.[row[0]];
      // Önce ham değer; aralığa yayma bütün oyuncular hesaplandıktan sonra yapılır.
      const mix = base != null ? base * (1 - KARIYER_AGIRLIGI) + career * KARIYER_AGIRLIGI : total;
      rows.push({ row, name: row[0], old: row.at(-1), legend: base == null, mix, total, cut: h.raw - h.score });
      raw.careers[row[0]] = summary(h.items, a.club, a.nat);
    }
  }
  // Aktifler: %1 ile %99'luk dilimler arası doğrusal yayılır (Messi gibi tek bir uç herkesi sıkıştırmasın), aralık dışı kırpılır.
  const act = rows.filter((x) => !x.legend);
  const vs = act.map((x) => x.mix).sort((p, q) => p - q);
  const q = (f) => vs[Math.round(f * (vs.length - 1))];
  const [lo, hi] = [q(0.01), q(0.99)];
  for (const x of act) x.r = Math.max(AKTIF_ARALIK[0], Math.min(AKTIF_ARALIK[1], Math.round(AKTIF_ARALIK[0] + ((x.mix - lo) / (hi - lo)) * (AKTIF_ARALIK[1] - AKTIF_ARALIK[0]))));
  // Efsaneler: kariyer puanı sırasına göre EFSANE_ARALIK'a eşit dağılır.
  const leg = rows.filter((x) => x.legend).sort((p, q2) => p.total - q2.total);
  leg.forEach((x, i) => { x.r = Math.round(EFSANE_ARALIK[0] + (i / (leg.length - 1 || 1)) * (EFSANE_ARALIK[1] - EFSANE_ARALIK[0])); });
  for (const x of leg) if (x.total < EFSANE_ALT_SINIR) x.r = Math.round(EFSANE_ARALIK[0] - (EFSANE_ALT_SINIR - x.total) / 5);
  if (overwrite) for (const x of rows) x.row[x.row.length - 1] = x.r;
  for (const list of Object.values(raw.items)) list.sort((x, y) => y.at(-1) - x.at(-1));
  rows.sort((a, b) => b.r - a.r || b.total - a.total);
  for (const { name: n, old, r, total: t, cut, legend } of rows) console.log(`${String(r).padStart(3)} (önce ${old})${legend ? ' E' : '  '} ${t.toFixed(1).padStart(6)}${cut > 0.05 ? ` (oynamadığı için −${cut.toFixed(1)})` : ''}  ${n}  —  ${raw.careers[n]}`);
  if (dry) return;
  const text = JSON.stringify(raw, null, 2)
    .replace(/\[\s*\n\s*("(?:[^"\\]|\\.)*",\s*\n\s*)+-?\d+\s*\n\s*\]/g, (m) => JSON.stringify(JSON.parse(m)).replace(/","/g, '", "').replace(/",(-?\d)/, '", $1'))
    .replace(/\{\s*\n\s*"key": ("[^"]+"),\s*\n\s*"label": ("[^"]+"),\s*\n\s*"count": (\d+)\s*\n\s*\}/g, '{ "key": $1, "label": $2, "count": $3 }')
    .replace(/\[\s*\n\s*((?:"[A-Z]{2}",?\s*\n\s*)+)\]/g, (m) => JSON.stringify(JSON.parse(m)).replace(/,/g, ', '))
    .replace(/\[\s*\n\s*(\d+),\s*\n\s*("(?:[^"\\]|\\.)*")\s*\n\s*\]/g, '[$1, $2]')
    .replace(/"titles": \[\s*\n\s*((?:\[[^\]]*\],?\s*\n\s*)+)\]/, (m) => m.replace(/\s*\n\s*/g, ' ').replace('[ ', '[').replace(' ]', ']'))
    .replace(/"fields": \[\s*\n\s*("[^"]*"),\s*\n\s*("[^"]*")\s*\n\s*\]/, '"fields": [$1, $2]');
  fs.writeFileSync(file, text + '\n');
  console.log(`\n${rows.length} oyuncunun ${overwrite ? 'reytingi ve kariyeri' : 'kariyer özeti'} ${path.relative(process.cwd(), file)} dosyasına yazıldı.`);
})();
