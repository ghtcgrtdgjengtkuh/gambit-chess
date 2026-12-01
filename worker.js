importScripts('engine.js');

self.onmessage = function (e) {
  var data = e.data || {};
  var move = null;
  try {
    var st = self.ChessEngine.parseFen(data.fen);
    move = self.ChessEngine.findBestMove(st, data.level || 2);
  } catch (err) {
    move = null;
  }
  self.postMessage({
    id: data.id,
    move: move ? { from: move.from, to: move.to, promo: move.promo || null } : null
  });
};
