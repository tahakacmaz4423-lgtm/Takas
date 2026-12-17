// Uçtan uca simülasyon: sunucuyu başlatır, 3 bot bağlanıp oyunu baştan sona oynar.
// Çalıştırma: npm test
const { spawn } = require('child_process');
const path = require('path');
const { io } = require('socket.io-client');

const PORT = 3999;
const URL = `http://localhost:${PORT}`;
const N = Number(process.env.BOTS) || 3;
const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'index.js')], {
  env: { ...process.env, PORT, TAKAS_SPEED: '40', TAKAS_SAVE: require('os').tmpdir() + '/takas-test-rooms.json' },
  stdio: ['ignore', 'pipe', 'inherit'],
});

const stats = { sold: 0, wheel: 0, discarded: 0, resumed: false };
const rnd = (n) => Math.floor(Math.random() * n);
const fail = (m) => { console.error('HATA:', m); srv.kill(); process.exit(1); };
setTimeout(() => fail('zaman aşımı'), 120000);

function bot(name, i, code) {
  return new Promise((resolve) => {
    const s = io(URL, { transports: ['websocket'] });
    const b = { s, name, i, done: false, seen: new Set() };
    s.on('connect', () => {
      if (b.session) return s.emit('resume', b.session, (r) => { if (!r.ok) fail('resume başarısız'); stats.resumed = true; });
      if (i === 0) s.emit('create', { name, categoryId: 'futbol' }, (r) => r.ok || fail(r.error));
      else s.emit('join', { name, code }, (r) => r.ok || fail(r.error));
    });
    s.on('joined', (j) => { b.session = { code: j.code, token: j.token }; resolve(b); });
    s.on('state', (st) => play(b, st));
  });
}

const act = (b, type, payload = {}) =>
  b.s.emit('act', { type, ...payload }, (r) => {
    if (!r.ok && !/Şu an|Zaten|artık|aşamasında değiliz/.test(r.error)) console.log(`  [${b.name}] reddedildi: ${r.error}`);
  });

function once(b, key, fn) {
  if (b.seen.has(key)) return;
  b.seen.add(key);
  setTimeout(fn, rnd(15));
}

function play(b, st) {
  const me = st.players.find((p) => p.id === st.me);
  const a = st.auction;
  if (st.phase === 'auction' && a) {
    if (a.state !== 'bidding') {
      once(b, `res${a.n}`, () => { if (b.i === 0) stats[a.state === 'sold' ? 'sold' : a.state === 'discarded' ? 'discarded' : 'wheel']++; });
      return;
    }
    if (a.status[st.me] !== 'in' || a.bidder === st.me) return;
    once(b, `a${a.n}-${a.high}`, () => {
      // Bot 1 hiç teklif vermez: pas hakları bitince çarka düşmesi test edilir.
      const wants = b.i !== 1 && Math.random() < 0.55 && me.budget > a.high;
      if (wants) act(b, 'bid', { amount: Math.min(me.budget, a.high + 1 + rnd(4)) });
      else act(b, 'pass');
    });
  } else if (['reveal', 'tradeResult', 'jokerResult'].includes(st.phase)) {
    if (b.i === 0) once(b, `next-${st.phase}-${st.stageIndex}`, () => act(b, 'next'));
  } else if (st.phase === 'protect' && !me.protected) {
    once(b, 'protect', () => act(b, 'protect', { ids: me.roster.slice(0, st.protectCount).map((r) => r.id) }));
  } else if (st.phase === 'trade' && !st.myTrade) {
    once(b, 'trade', () => {
      const prot = new Set(me.protected);
      const list = [];
      const used = new Set();
      for (const p of st.players.filter((x) => x.id !== st.me)) {
        const take = p.roster[rnd(p.roster.length)];
        const give = me.roster.find((r) => r.slot === take.slot && !prot.has(r.id) && !used.has(r.id));
        if (give) { used.add(give.id); list.push({ target: p.id, take: take.id, give: give.id }); }
      }
      act(b, 'trade', { list });
    });
  } else if (st.phase === 'joker' && !st.myJoker) {
    once(b, 'joker', () => act(b, 'joker', { boost: me.roster[0].id, reroll: me.roster[5].id }));
  } else if (st.phase === 'final' && !b.done) {
    b.done = true;
    check(st);
  }
}

let finished = 0;
function check(st) {
  if (++finished < N) return;
  const all = st.players.flatMap((p) => p.roster.map((r) => r.id));
  if (new Set(all).size !== all.length) fail('Aynı oyuncu iki kadroda');
  for (const p of st.players) {
    if (p.roster.length !== 11) fail(`${p.name} kadrosu ${p.roster.length}`);
    if (p.budget < 0) fail(`${p.name} bütçesi eksi`);
    for (const s of st.category.slots) {
      const c = p.roster.filter((r) => r.slot === s.key).length;
      if (c !== s.count) fail(`${p.name} ${s.key} sayısı ${c}`);
    }
    if (p.roster.some((r) => r.rating == null)) fail('Finalde gizli reyting kaldı');
  }
  if (!stats.wheel) fail('Çark hiç çalışmadı');
  if (!stats.resumed) fail('Yeniden bağlanma test edilmedi');
  console.log('Satış:', stats.sold, 'Çark:', stats.wheel, 'Boşa giden:', stats.discarded);
  console.log('Takaslar:', st.tradeResults.map((t) => t.result).join(', ') || '-');
  console.log('Jokerler:', st.jokerResults.map((j) => j.type).join(', '));
  for (const s of st.scores) console.log(`  ${st.players.find((p) => p.id === s.pid).name}: ort ${s.avg}, harcanan $${s.spent}`);
  console.log('TAMAM: oyun baştan sona sorunsuz oynandı.');
  srv.kill();
  process.exit(0);
}

srv.stdout.once('data', async () => {
  const host = await bot('Taha', 0);
  const bots = [host];
  for (let i = 1; i < N; i++) bots.push(await bot(['Ali', 'Can', 'Ece'][i - 1], i, host.session.code));
  // Bir botun bağlantısını oyun ortasında koparıp geri bağla (mobil veri kopması).
  setTimeout(() => { bots[2 % N].s.disconnect(); setTimeout(() => bots[2 % N].s.connect(), 300); }, 1500);
  act(host, 'start');
});
