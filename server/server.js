'use strict';

const http = require('http');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 8080;
const MAX_ROOM = 2;

const rooms = new Map();

const server = http.createServer((req, res) => {
  res.writeHead(200, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Access-Control-Allow-Origin': '*'
  });
  res.end('GAMBIT relay is running\n');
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
  console.log('GAMBIT relay listening on port ' + PORT);
});
