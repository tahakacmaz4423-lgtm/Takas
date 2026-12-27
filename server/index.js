const http = require('http');
const os = require('os');
const path = require('path');
const express = require('express');
const { Server } = require('socket.io');
const game = require('./game');
const { listCategories } = require('./db');

const PORT = process.env.PORT || 3000;
const app = express();
const PUBLIC = path.join(__dirname, '..', 'public');

// Sürüm: arayüz dosyalarının özeti. Telefonlar eski app.js'i önbellekten kullanmasın diye
// sayfa her açılışta yeniden doğrulanır, dosyalar ?v=SÜRÜM ile istenir ve sürüm değişince
// açık sayfalar kendini yeniler.
const fs = require('fs');
const crypto = require('crypto');
const BUILD = crypto.createHash('sha1')
  .update(['index.html', 'app.js', 'style.css'].map((f) => fs.readFileSync(path.join(PUBLIC, f))).join('\0'))
  .digest('hex').slice(0, 8);
const indexHtml = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8')
  .replace('href="style.css"', `href="style.css?v=${BUILD}"`)
  .replace('src="app.js"', `src="app.js?v=${BUILD}"`);
const sendIndex = (_req, res) => res.set('Cache-Control', 'no-cache').type('html').send(indexHtml);
app.get(['/', '/index.html'], sendIndex);
app.use(express.static(PUBLIC, { setHeaders: (res) => res.set('Cache-Control', 'no-cache') }));
app.get('/api/categories', (_req, res) => res.json(listCategories()));
app.get('/healthz', (_req, res) => res.send('ok'));

const server = http.createServer(app);
// Mobil veride bağlantı sık kopar: uzun ping süreleri ve otomatik yeniden bağlanma.
const io = new Server(server, { pingInterval: 10000, pingTimeout: 20000 });

const conns = new Map(); // oda kodu -> Set<socket>

function online(code) {
  return new Set([...(conns.get(code) || [])].map((s) => s.data.pid));
}

function broadcast(room, only) {
  const set = conns.get(room.code);
  if (!set) return;
  const on = online(room.code);
  for (const s of set) if (!only || s.data.pid === only) s.emit('state', game.view(room, s.data.pid, on));
}
game.setOnChange(broadcast);
game.setOnline((room) => online(room.code));
game.setOnReact((room, r) => { for (const s of conns.get(room.code) || []) s.emit('react', r); });

function attach(socket, room, p) {
  detach(socket);
  socket.data.code = room.code;
  socket.data.pid = p.id;
  if (!conns.has(room.code)) conns.set(room.code, new Set());
  conns.get(room.code).add(socket);
  socket.emit('joined', { code: room.code, token: p.token, pid: p.id });
  broadcast(room);
}

function detach(socket) {
  const code = socket.data.code;
  if (!code) return;
  conns.get(code)?.delete(socket);
  socket.data.code = null;
  const room = game.rooms.get(code);
  if (room) { broadcast(room); game.presence(room); }
}

io.on('connection', (socket) => {
  socket.emit('build', BUILD);
  const handle = (fn) => (payload, ack) => {
    try {
      fn(payload || {});
      if (typeof ack === 'function') ack({ ok: true });
    } catch (e) {
      if (!(e instanceof game.GameError)) console.error(e);
      const msg = e instanceof game.GameError ? e.message : 'Bir hata oldu.';
      if (typeof ack === 'function') ack({ ok: false, error: msg });
      else socket.emit('toast', msg);
    }
  };

  socket.on('categories', (_p, ack) => typeof ack === 'function' && ack(listCategories()));

  socket.on(
    'create',
    handle(({ name, categoryId, emoji, bots }) => {
      const { room, p } = game.createRoom(name, categoryId || 'futbol', null, emoji);
      for (let i = 0; i < Math.min(3, Number(bots) || 0); i++) game.act(room, p, 'addBot');
      attach(socket, room, p);
    }),
  );

  socket.on(
    'join',
    handle(({ code, name, emoji }) => {
      const { room, p } = game.joinRoom(code, name, null, emoji);
      attach(socket, room, p);
    }),
  );

  // TV modu: odayı sadece izler, hiçbir gizli bilgi almaz ve hamle yapamaz.
  socket.on('tv', handle(({ code }) => {
    const room = game.rooms.get(String(code || '').toUpperCase().trim());
    if (!room) throw new game.GameError('Oda bulunamadı. Kodu kontrol et.');
    detach(socket);
    socket.data.code = room.code;
    socket.data.pid = null;
    if (!conns.has(room.code)) conns.set(room.code, new Set());
    conns.get(room.code).add(socket);
    socket.emit('state', game.view(room, null, online(room.code)));
  }));

  socket.on('resume', ({ code, token } = {}, ack) => {
    const r = game.resume(code, token);
    if (r) attach(socket, r.room, r.p);
    if (typeof ack === 'function') ack({ ok: !!r });
  });

  socket.on(
    'act',
    handle(({ type, ...payload }) => {
      const room = game.rooms.get(socket.data.code);
      const p = room?.players.find((x) => x.id === socket.data.pid);
      if (!room || !p) throw new game.GameError('Odaya bağlı değilsin.');
      game.act(room, p, type, payload);
      if (type === 'leave') {
        detach(socket);
        socket.emit('left');
      }
    }),
  );

  // Geliştirici modu: alttaki sürüm yazısına 5 kez dokununca açılır/kapanır (şifre yok).
  socket.on('dev', ({ off } = {}, ack) => {
    const room = game.rooms.get(socket.data.code);
    const p = room?.players.find((x) => x.id === socket.data.pid);
    if (p) game.setDev(room, p, !off);
    if (typeof ack === 'function') ack({ ok: !!p });
  });

  // Emoji / laf sokma: odadaki herkese anında gider, kaydedilmez.
  socket.on('react', ({ i } = {}) => {
    const room = game.rooms.get(socket.data.code);
    const p = room?.players.find((x) => x.id === socket.data.pid);
    const r = p && game.reaction(room, p, i);
    if (r) for (const s of conns.get(room.code) || []) s.emit('react', r);
  });

  socket.on('disconnect', () => detach(socket));
});

game.loadSaved();
server.listen(PORT, () => {
  console.log(`\nTakas oyunu çalışıyor: http://localhost:${PORT}`);
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal) console.log(`  Ağdaki adres: http://${a.address}:${PORT}`);
  }
});
