'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 8080;
const MAX_ROOM = 2;
const ROOT = path.resolve(__dirname, '..');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8'
};

const rooms = new Map();

const server = http.createServer((req, res) => {
  let url;
  try {
    url = new URL(req.url, 'http://localhost');
  } catch (e) {
    res.writeHead(400);
    res.end('bad request');
    return;
  }

  if (url.pathname === '/health') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('ok');
    return;
  }

  let rel = decodeURIComponent(url.pathname);
  if (rel === '/' || rel === '') rel = '/index.html';

  if (rel.startsWith('/server/') || rel.indexOf('node_modules') >= 0) {
    res.writeHead(404);
    res.end('not found');
    return;
  }

  const file = path.normalize(path.join(ROOT, rel));
  if (file !== ROOT && !file.startsWith(ROOT + path.sep)) {
    res.writeHead(403);
    res.end('forbidden');
    return;
  }

  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('not found');
      return;
    }
    const ext = path.extname(file).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Access-Control-Allow-Origin': '*'
    });
    res.end(data);
  });
});

const wss = new WebSocketServer({ server, path: '/ws' });

function send(ws, obj) {
  if (ws.readyState === 1) {
    try { ws.send(JSON.stringify(obj)); } catch (e) {}
  }
}

wss.on('connection', (ws, req) => {
  let url;
  try {
    url = new URL(req.url, 'http://localhost');
  } catch (e) {
    ws.close(1008, 'bad url');
    return;
  }

  const room = (url.searchParams.get('room') || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  const role = url.searchParams.get('role') === 'host' ? 'host' : 'guest';

  if (!room || room.length > 16) {
    ws.close(1008, 'bad room');
    return;
  }

  let set = rooms.get(room);
  if (!set) {
    set = new Set();
    rooms.set(room, set);
  }
  if (set.size >= MAX_ROOM) {
    ws.close(1013, 'room full');
    return;
  }

  ws.room = room;
  ws.role = role;
  set.add(ws);

  const other = Array.from(set).find((c) => c !== ws);
  if (role === 'host' && other) send(ws, { type: 'hello' });

  ws.on('message', (raw) => {
    const current = rooms.get(room);
    if (!current) return;
    for (const c of current) {
      if (c !== ws && c.readyState === 1) {
        try { c.send(raw); } catch (e) {}
      }
    }
  });

  ws.on('close', () => {
    const current = rooms.get(room);
    if (!current) return;
    current.delete(ws);
    for (const c of current) send(c, { type: 'leave' });
    if (current.size === 0) rooms.delete(room);
  });

  ws.on('error', () => {});
});

server.listen(PORT, () => {
  console.log('GAMBIT server + relay listening on port ' + PORT);
  console.log('Local: http://localhost:' + PORT + '/');
});
