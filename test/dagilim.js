// Yıldız dağılımı ölçümü: aynı odada art arda botlu maçlar oynatır (sahte saatle), çıkan futbolcuları sayar. Test değil, rapordur.
// STYLE=klasik node test/dagilim.js [motor klasörü]     ODA=40 MAC=5 ile örnek büyüklüğü. Eski sürümle karşılaştırmak için onun klasörü verilir.
const { fork } = require('child_process');
const path = require('path');
const ROOT = path.resolve(process.argv[2] || path.join(__dirname, '..'));
const ODA = Number(process.env.ODA) || 40, MAC = Number(process.env.MAC) || 5;
const MODES = ['futbol', 'superlig'].flatMap((cat) => [3, 4].flatMap((n) => [false, true].map((fast) => ({ cat, n, fast }))));

function worker(k, parts) {
  const clock = require('./saat');
  const G = require(ROOT + '/server/game');
  const { decide } = require(ROOT + '/server/bots');
  const { getCategory } = require(ROOT + '/server/db');
  const out = [];
  console.warn = console.error = () => {};
  let hook = null;
  G.setOnChange((r) => hook?.(r));
  for (const m of MODES) for (let o = k; o < ODA; o += parts) {
    clock.clear(); G.rooms.clear();
    const { room, p } = G.createRoom('İnsan', m.cat);
    for (let i = 1; i < m.n; i++) G.act(room, p, 'addBot');
    G.act(room, p, 'settings', { mode: 'auction', fast: m.fast, style: process.env.STYLE || 'kaos' });
    const base = getCategory(m.cat);
    const r = (id) => Math.max(40, Math.min(99, base.byId[id].rating + (room.form?.[id] || 0)));
    let before = [];
    for (let mac = 0; mac < MAC; mac++) {
      const g = { ...m, mac, lots: [], roster: null };
      let last = 0, slot = null, at = 0;
      hook = () => {
        const a = room.auction;
        if (a?.item && a.state === 'bidding' && a.n !== last) {
          last = a.n; at = slot === a.slot ? at + 1 : 1; slot = a.slot;
          const seats = Object.keys(a.status).map((id) => room.players.find((x) => x.id === id));
          g.lots.push({ id: a.item, r: r(a.item), slot, at, n: seats.length, rich: seats.filter((x) => x.budget > 0).length, a });
        }
        if (room.phase === 'protect' && !g.roster) g.roster = room.players.map((x) => x.roster.map((y) => r(y.itemId)));
      };
      G.act(room, p, 'start');
      let seen = null;
      const loop = () => {
        if (room.phase === 'final') return;
        try {
          if (['reveal', 'tradeResult', 'jokerResult'].includes(room.phase)) {
            const key = room.phase + room.stageIndex;
            if (seen === key) G.act(room, p, 'next'); else { seen = key; return setTimeout(loop, 5000); }
          } else {
            const x = decide(room, Object.assign(Object.create(p), { bot: { style: o % 3 } }), G.botView(room));
            if (x) G.act(room, p, x[0], x[1]);
          }
        } catch (e) { if (!(e instanceof G.GameError)) throw e; }
        setTimeout(loop, 700 + Math.random() * 1100);
      };
      loop();
      const t0 = Date.now();
      while (room.phase !== 'final' && Date.now() - t0 < 3 * 3600e3 && clock.step());
      if (room.phase !== 'final') throw new Error('maç bitmedi');
      const ids = g.lots.map((x) => x.id);
      if (new Set(ids).size !== ids.length) g.dup = true;
      g.lots = g.lots.map(({ a, ...x }) => ({ ...x, end: a.result?.type, price: a.result?.price || 0, was: before.includes(x.id) }));
      before = ids;
      out.push(g);
      hook = null;
      clock.clear();
      G.act(room, p, 'restart');
    }
  }
  process.send(out, () => process.exit(0));
}

function main() {
  const parts = Math.min(4, require('os').cpus().length);
  const all = [];
  let left = parts;
  for (let k = 0; k < parts; k++) {
    const c = fork(__filename, process.argv.slice(2), { env: { ...process.env, PARCA: `${k}/${parts}`, TAKAS_SPEED: '1', TAKAS_SAVE: path.join(require('os').tmpdir(), `takas-dagilim-${process.pid}-${k}.json`) } });
    c.on('message', (m) => all.push(...m));
    c.on('exit', (code) => { if (code) process.exitCode = 1; if (!--left) report(all); });
  }
}

function report(all) {
  if (process.env.HAM) require('fs').writeFileSync(process.env.HAM, JSON.stringify(all));
  const sum = (l, f) => l.reduce((s, x) => s + f(x), 0);
  const pct = (a, b) => +(b ? (100 * a) / b : 0).toFixed(1);
  const row = (gs) => {
    const L = gs.flatMap((g) => g.lots), st = L.filter((x) => x.r >= 90);
    const first = L.filter((x) => x.at <= 2), solo = L.filter((x) => x.rich <= 1);
    let runs = 0, long = 0;
    for (const g of gs) { let k = 0; for (const x of g.lots) { k = x.r < 86 ? k + 1 : 0; if (k === 4) runs++; long = Math.max(long, k); } }
    const later = gs.filter((g) => g.mac).flatMap((g) => g.lots), ros = gs.flatMap((g) => g.roster);
    return {
      maç: gs.length, 'ihale/maç': +(L.length / gs.length).toFixed(1), '90+/maç': +(st.length / gs.length).toFixed(1), '90+ %': pct(st.length, L.length), '95+/maç': +(L.filter((x) => x.r >= 95).length / gs.length).toFixed(2),
      'ilk iki ihale 90+ %': pct(first.filter((x) => x.r >= 90).length, first.length), 'tek kişi 90+ %': pct(solo.filter((x) => x.r >= 90).length, solo.length),
      '3+ kişilik 90+/maç': +(st.filter((x) => x.rich >= 3).length / gs.length).toFixed(1), 'yıldızların 3+ kişilik payı %': pct(st.filter((x) => x.rich >= 3).length, st.length), 'tek kişiye düşen yıldız %': pct(st.filter((x) => x.rich <= 1).length, st.length),
      '4+ vasat seri/maç': +(runs / gs.length).toFixed(2), 'en uzun seri': long, 'kadro ort.': +(sum(ros, (x) => sum(x, (y) => y) / x.length) / ros.length).toFixed(1), 'kadroda 90+': +(sum(ros, (x) => x.filter((y) => y >= 90).length) / ros.length).toFixed(1),
      'önceki maçtan tekrar %': pct(later.filter((x) => x.was).length, later.length), 'yıldız tekrarı %': pct(later.filter((x) => x.was && x.r >= 90).length, later.filter((x) => x.r >= 90).length), 'satış %': pct(L.filter((x) => x.end !== 'discarded').length, L.length),
    };
  };
  const cols = MODES.map((m) => [`${m.cat} ${m.n}k${m.fast ? ' hızlı' : ''}`, row(all.filter((g) => g.cat === m.cat && g.n === m.n && g.fast === m.fast))]);
  console.table(Object.fromEntries(Object.keys(cols[0][1]).map((k) => [k, Object.fromEntries(cols.map(([n, x]) => [n, x[k]]))])));
  if (all.some((g) => g.dup)) { console.log('HATA: aynı maçta tekrar'); process.exitCode = 1; }
}

if (process.env.PARCA) worker(...process.env.PARCA.split('/').map(Number)); else main();
