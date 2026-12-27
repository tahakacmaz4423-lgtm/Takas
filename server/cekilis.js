// Yıldız dağılımı: futbolcu ihalelerinde sıradaki kayıt düz zarla değil, kontrollü ağırlıkla çekilir.
// Amaç: 90+ futbolcu en çok kişinin yarışabildiği anda gelsin; sayıları patlamasın, sırası ezberlenemesin.
// Kimin ne yaptığına, kim olduğuna bakmaz. Bir kez çekilen kayıt sonradan değiştirilmez (Dürbün, Kılık değiştir, Değiştir ona güvenir).
const RULES = {
  cats: ['futbol', 'superlig'], // sadece bu kategoriler, sadece açık artırma modu
  star: 90, // forma göre değişmiş puanla
  elite: 95, // nadir kalır: payı havuzdaki doğal payı kadardır,
  eliteMid: 0.23, // …sadece kalabalık ihalelere kayar (yıldız ihtimali bunun üstündeyken biraz fazla, altındayken az)
  good: 86, // bunun altı "vasat" sayılır
  odds: [0, 0.1, 0.25, 0.3, 0.35], // teklif verebilen kişi sayısına göre yıldız ihtimali
  sold: 0.9, // sıradaki kayıt önceden çekildiği için: şimdiki ihalenin satışla bitme tahmini
  bench: 6, // 90+ sayısı bundan azsa mevkinin en iyileriyle tamamlanır…
  benchMin: 85, // …ama bu puanın altına inilmez
  each: 0.07, // kalan her yıldız adayı ihtimali en fazla bu kadar taşır: az yıldızlı mevkide aynı isimler dönmesin
  dry: 3, dryMax: 3, starLift: 0.15, goodLift: 1, max: 0.45, // art arda bu kadar vasattan sonra ihtimaller basamak basamak artar (en çok 3 basamak); garanti yok
  recent: [0.3, 0.55, 0.8], // son maçlarda çıkanın ağırlığı (1, 2, 3 maç önce)
  recentStar: [0.12, 0.35, 0.65], // yıldızlarda daha sert
};
// Kaos: rekabet varken daha çok yıldız. sure: art arda bu kadar vasattan sonra, havuzda varsa sıradaki en az "good" (90+ garantisi değildir).
// rain: Yıldız yağmuru krizinde ihtimal çarpanı ve üst sınırı; 95+ payı onda da artmaz.
const KAOS = { ...RULES, odds: [0, 0.1, 0.3, 0.4, 0.4], eliteMid: 0.27, max: 0.5, sure: 6, rain: { lift: 1.6, max: 0.65 } };

// Sıradaki ihalede kaç kişi yarışacak, henüz belli değil: şimdiki satılırsa alan kişi çıkabilir. Olasılıkların ortalaması alınır.
// left: teklif verebilecek kişilerin bu mevkideki açıkları; open: şu anda bir ihale açık mı.
function starChance(left, open, R = RULES) {
  const oddsFor = (n) => R.odds[Math.max(1, Math.min(R.odds.length - 1, n))];
  if (!open) return oddsFor(left.length);
  let p = (1 - R.sold) * oddsFor(left.length);
  let w = 1 - R.sold;
  for (const need of left) {
    const n = left.length - (need === 1 ? 1 : 0);
    if (!n) continue; // mevki biter, sıradaki hiç görünmez
    p += (R.sold / left.length) * oddsFor(n);
    w += R.sold / left.length;
  }
  return p / w;
}

// Son görünenlerin kaçı üst üste vasattı.
function dryRun(ratings) {
  let n = 0;
  while (n < ratings.length && ratings[ratings.length - 1 - n] < RULES.good) n++;
  return n;
}

// all: mevkinin bütün kayıtları (formlu puanla), pool: bu maçta henüz çıkmayanlar, chance: starChance sonucu,
// dry: üst üste vasat sayısı, recent: son maçlarda çıkanlar (yeniden eskiye id listeleri).
// Dönen: { item, tier } olarak ağırlıklı seçim. Ağırlık hiçbir kayıtta sıfır değildir; havuz küçükse de kilitlenmez.
function tiers({ all, pool, chance, dry = 0, rules: R = RULES, rain = false }) {
  if (R.sure && dry >= R.sure && pool.some((x) => x.rating >= R.good)) pool = pool.filter((x) => x.rating >= R.good);
  const sorted = all.slice().sort((x, y) => y.rating - x.rating);
  const stars = new Set(sorted.filter((x, i) => x.rating >= R.star || (i < R.bench && x.rating >= R.benchMin)).map((x) => x.id));
  const elite = pool.filter((x) => x.rating >= R.elite);
  const star = pool.filter((x) => stars.has(x.id) && x.rating < R.elite);
  const good = pool.filter((x) => !stars.has(x.id) && x.rating >= R.good);
  const rest = pool.filter((x) => !stars.has(x.id) && x.rating < R.good);
  const steps = Math.max(0, Math.min(R.dryMax, dry - R.dry + 1));
  const lift = 1 + R.starLift * steps;
  const boost = rain && R.rain ? R.rain.lift : 1;
  let p = Math.min(boost > 1 ? R.rain.max : R.max, chance * lift * boost, (elite.length + star.length) * R.each * lift * boost);
  if (!good.length && !rest.length) p = 1;
  const share = all.filter((x) => x.rating >= R.elite).length / all.length;
  const pe = elite.length ? (star.length ? Math.min(p, (share * chance) / R.eliteMid) : p) : 0;
  const g = good.length * (1 + R.goodLift * steps);
  const base = g + rest.length || 1;
  return [[elite, pe], [star, p - pe], [good, ((1 - p) * g) / base], [rest, ((1 - p) * rest.length) / base]].filter(([l, w]) => l.length && w > 0);
}

function draw(opts, random) {
  const { recent = [] } = opts;
  const roll = (list, weight) => {
    let r = random() * list.reduce((s, x) => s + weight(x), 0);
    for (const x of list) if ((r -= weight(x)) < 0) return x;
    return list[list.length - 1];
  };
  const [list] = roll(tiers(opts), ([, w]) => w);
  return roll(list, (x) => {
    const i = recent.findIndex((ids) => ids.includes(x.id));
    return i < 0 ? 1 : (x.rating >= RULES.star ? RULES.recentStar : RULES.recent)[i] ?? 1;
  });
}

module.exports = { RULES, KAOS, starChance, dryRun, tiers, draw };
