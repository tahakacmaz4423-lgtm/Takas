// Sayfa sürümünün bağlantı katmanı (artifact/shim.js): ev sahibi sayfayı yenilerken gönderilen hamle kaybolmaz, iki kez de işlenmez.
// Sayfa açmadan: her "telefon" kendi motor kopyası ve kendi kaydıyla çalışır, aradaki kanal ve belge taklittir.
// Başka bir shim dosyasını denemek için: node test/sayfa.js <shim.js>
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const SHIM = fs.readFileSync(process.argv[2] || path.join(ROOT, 'artifact', 'shim.js'), 'utf8');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, ms, msg) => { for (let t = Date.now(); Date.now() - t < ms; await wait(20)) { const v = f(); if (v) return v; } throw new Error(msg); };
const saves = [];

// ---------- taklit kanal ve belge ----------
const docs = {};
const watchers = [];
const chans = {};
let drop = null; // (konu, veri) => true ise mesaj yolda kaybolur
const db = { doc: (k) => ({
  set: async (v) => { docs[k] = JSON.stringify(v); for (const w of watchers) if (w.k === k) w.f({ exists: true, data: () => JSON.parse(docs[k]) }); },
  onSnapshot: (f) => { const w = { k, f }; watchers.push(w); if (docs[k]) setTimeout(() => f({ exists: true, data: () => JSON.parse(docs[k]) }), 1); return () => watchers.splice(watchers.indexOf(w), 1); },
}) };
const roomApi = { join: async (name) => {
  const me = { on: {}, peers: null, pres: null };
  const all = (chans[name] = chans[name] || []);
  all.push(me);
  const peers = () => all.forEach((x) => x.peers?.({ peers: all.map((y) => ({ presence: y.pres })) }));
  me.api = {
    presence: async (p) => { me.pres = p; peers(); },
    onPeers: (f) => { me.peers = f; return () => { me.peers = null; }; },
    on: (t, f) => { (me.on[t] = me.on[t] || []).push(f); return () => { me.on[t] = me.on[t].filter((x) => x !== f); }; },
    emit: async (t, d) => { if (drop?.(t, d)) return; const s = JSON.stringify(d); setTimeout(() => all.forEach((x) => x !== me && (x.on[t] || []).forEach((f) => f({ data: JSON.parse(s) }))), 5); },
    leave: async () => { all.splice(all.indexOf(me), 1); peers(); },
  };
  me.drop = me.api.leave;
  phoneNow.links.push(me);
  return me.api;
} };
let phoneNow = null;

// Bir telefon: kendi motoru (server/ modülleri baştan yüklenir), kendi hafızası.
function phone(id, disk = {}, save = path.join(os.tmpdir(), `takas-sayfa-${process.pid}-${id}.json`)) {
  saves.push(save);
  process.env.TAKAS_SAVE = save;
  for (const k of Object.keys(require.cache)) if (k.startsWith(path.join(ROOT, 'server'))) delete require.cache[k];
  const G = require('../server/game');
  const local = { getItem: (k) => disk[k] ?? null, setItem: (k, v) => { disk[k] = v; } };
  disk['takas.cid'] = JSON.stringify(id);
  const window = { TakasGame: G, TakasDB: require('../server/db'), claude: { use: async (n) => (n === 'db' ? db : roomApi) } };
  const me = { id, G, disk, save, links: [], state: null };
  new Function('window', 'localStorage', SHIM)(window, local);
  me.io = window.io();
  me.io.on('state', (s) => { me.state = s; });
  me.ask = (ev, d) => { phoneNow = me; return new Promise((r) => me.io.emit(ev, d, r)); };
  me.close = () => { for (const l of me.links) l.drop(); G.setOnChange(() => {}); G.rooms.clear(); }; // sayfa kapandı
  return me;
}

(async () => {
  let host = phone('evsahibi1');
  assert((await host.ask('create', { name: 'Can', categoryId: 'futbol' })).ok);
  const code = [...host.G.rooms.keys()][0];
  const guest = phone('misafir01');
  assert((await guest.ask('join', { name: 'Ece', code })).ok);
  const room = () => host.G.rooms.get(code);
  await host.ask('act', { type: 'settings', style: 'klasik', bidTime: 30, extras: { crisis: false } });
  await host.ask('act', { type: 'start' });
  for (const p of [host, guest]) assert((await p.ask('act', { type: 'ready' })).ok);
  const reopen = () => { Object.assign(room().auction, { mode: 'open', boxed: false }); };
  reopen();
  // Hamle tekrar tekrar gelse de bir kez işlenir: ilk cevap yolda kaybolursa misafir aynı hamleyi yeniden yollar.
  let lost = 0;
  drop = (t) => t === 'res' && lost++ < 1;
  assert((await guest.ask('act', { type: 'bid', amount: 5 })).ok, 'cevabı kaybolan teklif');
  drop = null;
  assert.deepEqual([room().auction.bids.length, room().auction.high, lost > 1], [1, 5, true]);
  // Reddedilen hamlenin sebebi de aynen döner.
  lost = 0;
  drop = (t) => t === 'res' && lost++ < 1;
  const no = await guest.ask('act', { type: 'bid', amount: 5 });
  drop = null;
  assert(!no.ok && !/cevap gelmedi/.test(no.error), no.error);
  console.log('✓ cevabı kaybolan hamle yeniden gider, bir kez işlenir');

  // Ev sahibi sayfayı yeniliyor: kapandıktan sonra ve yeniden bağlanmadan önce gelen hamle.
  await until(() => fs.existsSync(host.save) && fs.readFileSync(host.save, 'utf8').includes('"high":5'), 5000, 'oda kaydedilmedi');
  host.close();
  const t0 = Date.now();
  const sent = guest.ask('act', { type: 'pass' }); // o anda karşıda kimse yok
  await wait(1500);
  host = phone('evsahibi1', host.disk, host.save);
  assert((await host.ask('resume', { code, token: 'host' })).ok);
  const r = await sent;
  assert(!/cevap gelmedi|Gönderilemedi/.test(r.error || ''), `yenileme sırasında gönderilen hamle: ${r.error}`);
  console.log(`✓ ev sahibi yenilerken gönderilen hamle ${((Date.now() - t0) / 1000).toFixed(1)} sn sonra ulaştı (${r.ok ? 'işlendi' : r.error})`);
  // Aynı istek yenilemeden sonra yeniden gelirse de bir kez işlenir: işlenenler odayla birlikte saklanır.
  assert(room().acks.length > 0 && room().acks.length <= 20);
  // Ev sahibi hiç yoksa beklemenin sonu var.
  host.close();
  const none = await guest.ask('act', { type: 'pass' });
  assert(/cevap gelmedi/.test(none.error));
  console.log('✓ ev sahibi hiç dönmezse süre sonunda söylenir');
  console.log('TAMAM: sayfa bağlantı testleri geçti.');
})().catch((e) => { console.error('HATA:', e.message); process.exitCode = 1; }).finally(() => { for (const f of saves) fs.rmSync(f, { force: true }); process.exit(); });
