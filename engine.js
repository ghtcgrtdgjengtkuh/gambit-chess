/* ============================================================
   GAMBIT вЂ” chess rules engine + alpha-beta search
   Board index 0 = a8 ... 63 = h1 (row 0 is the top row)
   ============================================================ */
(function (root) {
  'use strict';

  var FILES = 'abcdefgh';
  var START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

  var WK = 1, WQ = 2, BK = 4, BQ = 8;

  var KNIGHT_D = [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]];
  var KING_D = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];
  var BISHOP_D = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
  var ROOK_D = [[-1, 0], [1, 0], [0, -1], [0, 1]];

  var MATE = 100000;
  var INF = 1000000;

  function inb(r, f) { return r >= 0 && r < 8 && f >= 0 && f < 8; }
  function colorOf(p) { return p === p.toUpperCase() ? 'w' : 'b'; }
  function sqName(i) { return FILES[i & 7] + (8 - (i >> 3)); }
  function sqToIdx(name) { return (8 - parseInt(name[1], 10)) * 8 + FILES.indexOf(name[0]); }

  /* ---------------- FEN ---------------- */
  function parseFen(fen) {
    var parts = fen.trim().split(/\s+/);
    var board = new Array(64).fill(null);
    var r = 0, f = 0;
    var placement = parts[0] || '';
    for (var i = 0; i < placement.length; i++) {
      var ch = placement[i];
      if (ch === '/') { r++; f = 0; }
      else if (ch >= '1' && ch <= '8') { f += parseInt(ch, 10); }
      else { board[r * 8 + f] = ch; f++; }
    }
    var castling = 0;
    var c = parts[2] || '-';
    if (c.indexOf('K') >= 0) castling |= WK;
    if (c.indexOf('Q') >= 0) castling |= WQ;
    if (c.indexOf('k') >= 0) castling |= BK;
    if (c.indexOf('q') >= 0) castling |= BQ;
    var ep = parts[3] && parts[3] !== '-' ? sqToIdx(parts[3]) : null;
    return {
      board: board,
      turn: parts[1] === 'b' ? 'b' : 'w',
      castling: castling,
      ep: ep,
      halfmove: parseInt(parts[4] || '0', 10) || 0,
      fullmove: parseInt(parts[5] || '1', 10) || 1
    };
  }

  function toFen(st) {
    var rows = [];
    for (var r = 0; r < 8; r++) {
      var row = '', empty = 0;
      for (var f = 0; f < 8; f++) {
        var p = st.board[r * 8 + f];
        if (p) {
          if (empty) { row += empty; empty = 0; }
          row += p;
        } else empty++;
      }
      if (empty) row += empty;
      rows.push(row);
    }
    var c = '';
    if (st.castling & WK) c += 'K';
    if (st.castling & WQ) c += 'Q';
    if (st.castling & BK) c += 'k';
    if (st.castling & BQ) c += 'q';
    if (!c) c = '-';
    return rows.join('/') + ' ' + st.turn + ' ' + c + ' ' +
      (st.ep === null || st.ep === undefined ? '-' : sqName(st.ep)) + ' ' +
      st.halfmove + ' ' + st.fullmove;
  }

  /* ---------------- attacks ---------------- */
  function isAttacked(st, sq, by) {
    var b = st.board;
    var r = sq >> 3, f = sq & 7;
    var pr = r + (by === 'w' ? 1 : -1);
    if (pr >= 0 && pr < 8) {
      var want = by === 'w' ? 'P' : 'p';
      if (f > 0 && b[pr * 8 + f - 1] === want) return true;
      if (f < 7 && b[pr * 8 + f + 1] === want) return true;
    }
    var i, rr, ff, p;
    var kN = by === 'w' ? 'N' : 'n';
    for (i = 0; i < 8; i++) {
      rr = r + KNIGHT_D[i][0]; ff = f + KNIGHT_D[i][1];
      if (inb(rr, ff) && b[rr * 8 + ff] === kN) return true;
    }
    var kK = by === 'w' ? 'K' : 'k';
    for (i = 0; i < 8; i++) {
      rr = r + KING_D[i][0]; ff = f + KING_D[i][1];
      if (inb(rr, ff) && b[rr * 8 + ff] === kK) return true;
    }
    var bq = by === 'w' ? 'BQ' : 'bq';
    for (i = 0; i < 4; i++) {
      rr = r + BISHOP_D[i][0]; ff = f + BISHOP_D[i][1];
      while (inb(rr, ff)) {
        p = b[rr * 8 + ff];
        if (p) { if (bq.indexOf(p) >= 0) return true; break; }
        rr += BISHOP_D[i][0]; ff += BISHOP_D[i][1];
      }
    }
    var rq = by === 'w' ? 'RQ' : 'rq';
    for (i = 0; i < 4; i++) {
      rr = r + ROOK_D[i][0]; ff = f + ROOK_D[i][1];
      while (inb(rr, ff)) {
        p = b[rr * 8 + ff];
        if (p) { if (rq.indexOf(p) >= 0) return true; break; }
        rr += ROOK_D[i][0]; ff += ROOK_D[i][1];
      }
    }
    return false;
  }

  function inCheck(st, color) {
    var king = color === 'w' ? 'K' : 'k';
    var enemy = color === 'w' ? 'b' : 'w';
    for (var i = 0; i < 64; i++) {
      if (st.board[i] === king) return isAttacked(st, i, enemy);
    }
    return false;
  }


  /* ---------------- move generation ---------------- */
  function genMoves(st, capturesOnly) {
    var b = st.board, us = st.turn, them = us === 'w' ? 'b' : 'w';
    var moves = [];
    var i, r, f, rr, ff, to, p, t;

    function push(from, target, extra) {
      var m = { from: from, to: target };
      if (extra) for (var k in extra) m[k] = extra[k];
      moves.push(m);
    }

    for (i = 0; i < 64; i++) {
      p = b[i];
      if (!p || colorOf(p) !== us) continue;
      t = p.toUpperCase();
      r = i >> 3; f = i & 7;

      if (t === 'P') {
        var d = us === 'w' ? -1 : 1;
        var promoRow = us === 'w' ? 0 : 7;
        var one = r + d;
        if (one >= 0 && one < 8 && !b[one * 8 + f] && !capturesOnly) {
          if (one === promoRow) {
            push(i, one * 8 + f, { promo: 'q' });
            push(i, one * 8 + f, { promo: 'r' });
            push(i, one * 8 + f, { promo: 'b' });
            push(i, one * 8 + f, { promo: 'n' });
          } else {
            push(i, one * 8 + f, {});
            var startRow = us === 'w' ? 6 : 1;
            var two = r + 2 * d;
            if (r === startRow && !b[two * 8 + f]) push(i, two * 8 + f, { double: true });
          }
        }
        for (var df = -1; df <= 1; df += 2) {
          ff = f + df; rr = r + d;
          if (ff < 0 || ff > 7 || rr < 0 || rr > 7) continue;
          to = rr * 8 + ff;
          var target = b[to];
          if (target && colorOf(target) === them) {
            if (rr === promoRow) {
              push(i, to, { promo: 'q', captured: target });
              push(i, to, { promo: 'r', captured: target });
              push(i, to, { promo: 'b', captured: target });
              push(i, to, { promo: 'n', captured: target });
            } else push(i, to, { captured: target });
          } else if (!target && st.ep === to) {
            push(i, to, { ep: true, captured: b[r * 8 + ff] });
          }
        }
        continue;
      }

      var dirs = null;
      if (t === 'N') dirs = KNIGHT_D;
      else if (t === 'K') dirs = KING_D;
      else if (t === 'B') dirs = BISHOP_D;
      else if (t === 'R') dirs = ROOK_D;
      else if (t === 'Q') dirs = BISHOP_D.concat(ROOK_D);

      if (t === 'N' || t === 'K') {
        for (var k2 = 0; k2 < dirs.length; k2++) {
          rr = r + dirs[k2][0]; ff = f + dirs[k2][1];
          if (!inb(rr, ff)) continue;
          to = rr * 8 + ff;
          var tp = b[to];
          if (tp && colorOf(tp) === us) continue;
          if (capturesOnly && !tp) continue;
          push(i, to, tp ? { captured: tp } : {});
        }
        if (t === 'K' && !capturesOnly) {
          var home = us === 'w' ? 60 : 4;
          if (i === home && !isAttacked(st, home, them)) {
            if (us === 'w') {
              if ((st.castling & WK) && !b[61] && !b[62] && b[63] === 'R' &&
                !isAttacked(st, 61, them) && !isAttacked(st, 62, them)) push(60, 62, { castle: 'K' });
              if ((st.castling & WQ) && !b[59] && !b[58] && !b[57] && b[56] === 'R' &&
                !isAttacked(st, 59, them) && !isAttacked(st, 58, them)) push(60, 58, { castle: 'Q' });
            } else {
              if ((st.castling & BK) && !b[5] && !b[6] && b[7] === 'r' &&
                !isAttacked(st, 5, them) && !isAttacked(st, 6, them)) push(4, 6, { castle: 'K' });
              if ((st.castling & BQ) && !b[3] && !b[2] && !b[1] && b[0] === 'r' &&
                !isAttacked(st, 3, them) && !isAttacked(st, 2, them)) push(4, 2, { castle: 'Q' });
            }
          }
        }
        continue;
      }

      for (var di = 0; di < dirs.length; di++) {
        rr = r + dirs[di][0]; ff = f + dirs[di][1];
        while (inb(rr, ff)) {
          to = rr * 8 + ff;
          var sp = b[to];
          if (sp) {
            if (colorOf(sp) === them) push(i, to, { captured: sp });
            break;
          }
          if (!capturesOnly) push(i, to, {});
          rr += dirs[di][0]; ff += dirs[di][1];
        }
      }
    }
    return moves;
  }


  function makeMove(st, m) {
    var b = st.board;
    var piece = b[m.from];
    var us = st.turn;
    var undo = {
      m: m,
      piece: piece,
      captured: m.captured || null,
      capSq: null,
      rookFrom: -1,
      rookTo: -1,
      rookPiece: null,
      castling: st.castling,
      ep: st.ep,
      halfmove: st.halfmove,
      fullmove: st.fullmove
    };

    b[m.from] = null;

    if (m.ep) {
      var capSq = (m.from >> 3) * 8 + (m.to & 7);
      undo.capSq = capSq;
      undo.captured = b[capSq];
      b[capSq] = null;
    }

    b[m.to] = m.promo ? (us === 'w' ? m.promo.toUpperCase() : m.promo) : piece;

    if (m.castle) {
      var home = us === 'w' ? 60 : 4;
      var rf, rt;
      if (m.castle === 'K') { rf = home + 3; rt = home + 1; }
      else { rf = home - 4; rt = home - 1; }
      undo.rookFrom = rf; undo.rookTo = rt;
      undo.rookPiece = b[rf];
      b[rt] = b[rf];
      b[rf] = null;
    }

    var rights = st.castling;
    if (piece === 'K') rights &= ~(WK | WQ);
    if (piece === 'k') rights &= ~(BK | BQ);
    if (m.from === 63 || m.to === 63) rights &= ~WK;
    if (m.from === 56 || m.to === 56) rights &= ~WQ;
    if (m.from === 7 || m.to === 7) rights &= ~BK;
    if (m.from === 0 || m.to === 0) rights &= ~BQ;
    st.castling = rights;

    st.ep = m.double ? ((m.from >> 3) + (us === 'w' ? -1 : 1)) * 8 + (m.from & 7) : null;
    st.halfmove = (piece.toUpperCase() === 'P' || undo.captured) ? 0 : st.halfmove + 1;
    if (us === 'b') st.fullmove++;
    st.turn = us === 'w' ? 'b' : 'w';
    return undo;
  }

  function unmakeMove(st, undo) {
    var b = st.board;
    var m = undo.m;
    b[m.from] = undo.piece;
    b[m.to] = null;
    if (undo.capSq !== null && undo.capSq >= 0) b[undo.capSq] = undo.captured;
    else if (undo.captured) b[m.to] = undo.captured;
    if (undo.rookFrom >= 0) {
      b[undo.rookFrom] = undo.rookPiece;
      b[undo.rookTo] = null;
    }
    st.castling = undo.castling;
    st.ep = undo.ep;
    st.halfmove = undo.halfmove;
    st.fullmove = undo.fullmove;
    st.turn = st.turn === 'w' ? 'b' : 'w';
  }

  function legalMoves(st) {
    var us = st.turn;
    var pseudo = genMoves(st, false);
    var out = [];
    for (var i = 0; i < pseudo.length; i++) {
      var u = makeMove(st, pseudo[i]);
      if (!inCheck(st, us)) out.push(pseudo[i]);
      unmakeMove(st, u);
    }
    return out;
  }

  /* ---------------- SAN ---------------- */
  function toSan(st, m) {
    var piece = st.board[m.from];
    var t = piece.toUpperCase();
    var san;
    if (m.castle) {
      san = m.castle === 'K' ? 'O-O' : 'O-O-O';
    } else if (t === 'P') {
      san = (m.captured || m.ep) ? FILES[m.from & 7] + 'x' + sqName(m.to) : sqName(m.to);
      if (m.promo) san += '=' + m.promo.toUpperCase();
    } else {
      var others = [];
      var all = legalMoves(st);
      for (var i = 0; i < all.length; i++) {
        var o = all[i];
        if (o.from === m.from || o.to !== m.to) continue;
        if (st.board[o.from].toUpperCase() === t) others.push(o);
      }
      var dis = '';
      if (others.length) {
        var sameFile = others.some(function (o) { return (o.from & 7) === (m.from & 7); });
        var sameRank = others.some(function (o) { return (o.from >> 3) === (m.from >> 3); });
        if (!sameFile) dis = FILES[m.from & 7];
        else if (!sameRank) dis = String(8 - (m.from >> 3));
        else dis = sqName(m.from);
      }
      san = t + dis + (m.captured ? 'x' : '') + sqName(m.to);
    }
    var u = makeMove(st, m);
    var enemy = st.turn;
    var checked = inCheck(st, enemy);
    var reply = legalMoves(st).length;
    unmakeMove(st, u);
    if (checked) san += reply ? '+' : '#';
    return san;
  }


  /* ---------------- evaluation ---------------- */
  var VAL = { P: 100, N: 320, B: 330, R: 500, Q: 900, K: 0 };

  var PST = {
    P: [0, 0, 0, 0, 0, 0, 0, 0,
      50, 50, 50, 50, 50, 50, 50, 50,
      10, 10, 20, 30, 30, 20, 10, 10,
      5, 5, 10, 25, 25, 10, 5, 5,
      0, 0, 0, 20, 20, 0, 0, 0,
      5, -5, -10, 0, 0, -10, -5, 5,
      5, 10, 10, -20, -20, 10, 10, 5,
      0, 0, 0, 0, 0, 0, 0, 0],
    N: [-50, -40, -30, -30, -30, -30, -40, -50,
      -40, -20, 0, 0, 0, 0, -20, -40,
      -30, 0, 10, 15, 15, 10, 0, -30,
      -30, 5, 15, 20, 20, 15, 5, -30,
      -30, 0, 15, 20, 20, 15, 0, -30,
      -30, 5, 10, 15, 15, 10, 5, -30,
      -40, -20, 0, 5, 5, 0, -20, -40,
      -50, -40, -30, -30, -30, -30, -40, -50],
    B: [-20, -10, -10, -10, -10, -10, -10, -20,
      -10, 0, 0, 0, 0, 0, 0, -10,
      -10, 0, 5, 10, 10, 5, 0, -10,
      -10, 5, 5, 10, 10, 5, 5, -10,
      -10, 0, 10, 10, 10, 10, 0, -10,
      -10, 10, 10, 10, 10, 10, 10, -10,
      -10, 5, 0, 0, 0, 0, 5, -10,
      -20, -10, -10, -10, -10, -10, -10, -20],
    R: [0, 0, 0, 0, 0, 0, 0, 0,
      5, 10, 10, 10, 10, 10, 10, 5,
      -5, 0, 0, 0, 0, 0, 0, -5,
      -5, 0, 0, 0, 0, 0, 0, -5,
      -5, 0, 0, 0, 0, 0, 0, -5,
      -5, 0, 0, 0, 0, 0, 0, -5,
      -5, 0, 0, 0, 0, 0, 0, -5,
      0, 0, 0, 5, 5, 0, 0, 0],
    Q: [-20, -10, -10, -5, -5, -10, -10, -20,
      -10, 0, 0, 0, 0, 0, 0, -10,
      -10, 0, 5, 5, 5, 5, 0, -10,
      -5, 0, 5, 5, 5, 5, 0, -5,
      0, 0, 5, 5, 5, 5, 0, -5,
      -10, 5, 5, 5, 5, 5, 0, -10,
      -10, 0, 5, 0, 0, 0, 0, -10,
      -20, -10, -10, -5, -5, -10, -10, -20],
    K: [-30, -40, -40, -50, -50, -40, -40, -30,
      -30, -40, -40, -50, -50, -40, -40, -30,
      -30, -40, -40, -50, -50, -40, -40, -30,
      -30, -40, -40, -50, -50, -40, -40, -30,
      -20, -30, -30, -40, -40, -30, -30, -20,
      -10, -20, -20, -20, -20, -20, -20, -10,
      20, 20, 0, 0, 0, 0, 20, 20,
      20, 30, 10, 0, 0, 10, 30, 20]
  };

  var KING_END = [-50, -40, -30, -20, -20, -30, -40, -50,
    -30, -20, -10, 0, 0, -10, -20, -30,
    -30, -10, 20, 30, 30, 20, -10, -30,
    -30, -10, 30, 40, 40, 30, -10, -30,
    -30, -10, 30, 40, 40, 30, -10, -30,
    -30, -10, 20, 30, 30, 20, -10, -30,
    -30, -30, 0, 0, 0, 0, -30, -30,
    -50, -30, -30, -30, -30, -30, -30, -50];

  function evaluate(st) {
    var b = st.board;
    var score = 0, nonPawn = 0, wb = 0, bb = 0;
    var i, p, t, white, sq;
    for (i = 0; i < 64; i++) {
      p = b[i];
      if (!p) continue;
      t = p.toUpperCase();
      if (t === 'B') { if (p === 'B') wb++; else bb++; }
      if (t !== 'P' && t !== 'K') nonPawn += VAL[t];
    }
    var endgame = nonPawn < 1500;
    for (i = 0; i < 64; i++) {
      p = b[i];
      if (!p) continue;
      t = p.toUpperCase();
      white = p === t;
      sq = white ? i : (i ^ 56);
      var v = VAL[t] + PST[t][sq];
      if (t === 'K' && endgame) v += (KING_END[sq] - PST.K[sq]);
      score += white ? v : -v;
    }
    if (wb >= 2) score += 30;
    if (bb >= 2) score -= 30;
    return st.turn === 'w' ? score : -score;
  }

  /* ---------------- draws ---------------- */
  function insufficientMaterial(st) {
    var b = st.board, minors = [], pawnsHeavy = false;
    for (var i = 0; i < 64; i++) {
      var p = b[i];
      if (!p) continue;
      var t = p.toUpperCase();
      if (t === 'K') continue;
      if (t === 'P' || t === 'R' || t === 'Q') { pawnsHeavy = true; break; }
      minors.push({ t: t, color: p === t ? 'w' : 'b', light: (((i >> 3) + (i & 7)) % 2 === 0) });
    }
    if (pawnsHeavy) return false;
    if (minors.length <= 1) return true;
    if (minors.length === 2 && minors[0].t === 'B' && minors[1].t === 'B' &&
      minors[0].color !== minors[1].color && minors[0].light === minors[1].light) return true;
    return false;
  }

  function posKey(st) {
    var f = toFen(st).split(' ');
    return f[0] + ' ' + f[1] + ' ' + f[2] + ' ' + f[3];
  }

  /* ---------------- perft (tests) ---------------- */
  function perft(st, depth) {
    if (depth === 0) return 1;
    var moves = legalMoves(st);
    var n = 0;
    for (var i = 0; i < moves.length; i++) {
      var u = makeMove(st, moves[i]);
      n += perft(st, depth - 1);
      unmakeMove(st, u);
    }
    return n;
  }


  /* ---------------- search ---------------- */
  var nodes = 0;
  var deadline = 0;
  var aborting = false;

  function orderMoves(st, moves) {
    var b = st.board;
    var scored = moves.map(function (m) {
      var s = 0;
      if (m.captured) s += 1000 + VAL[m.captured.toUpperCase()] * 10 - VAL[b[m.from].toUpperCase()];
      if (m.promo) s += 900;
      if (m.castle) s += 60;
      return { m: m, s: s };
    });
    scored.sort(function (a, b) { return b.s - a.s; });
    return scored.map(function (x) { return x.m; });
  }

  function quiesce(st, alpha, beta, qply) {
    if (aborting) return 0;
    nodes++;
    if ((nodes & 511) === 0 && performance.now() > deadline) { aborting = true; return 0; }
    var us = st.turn;
    var checked = inCheck(st, us);
    if (!checked) {
      var stand = evaluate(st);
      if (qply >= 4 || stand >= beta) return stand;
      if (stand > alpha) alpha = stand;
    }
    var moves = orderMoves(st, genMoves(st, !checked));
    var best = checked ? -INF : alpha;
    var any = false;
    for (var i = 0; i < moves.length; i++) {
      var m = moves[i];
      if (!checked && !m.captured) continue;
      var u = makeMove(st, m);
      if (inCheck(st, us)) { unmakeMove(st, u); continue; }
      any = true;
      var sc = -quiesce(st, -beta, -alpha, qply + 1);
      unmakeMove(st, u);
      if (aborting) return 0;
      if (sc > best) best = sc;
      if (sc > alpha) alpha = sc;
      if (alpha >= beta) break;
    }
    if (checked && !any) return -MATE + qply;
    return best === -INF ? evaluate(st) : best;
  }

  function search(st, depth, alpha, beta, ply) {
    if (aborting) return 0;
    nodes++;
    if ((nodes & 511) === 0 && performance.now() > deadline) { aborting = true; return 0; }
    if (depth <= 0) return quiesce(st, alpha, beta, 0);
    var us = st.turn;
    var moves = orderMoves(st, genMoves(st, false));
    var legal = 0, best = -INF;
    for (var i = 0; i < moves.length; i++) {
      var u = makeMove(st, moves[i]);
      if (inCheck(st, us)) { unmakeMove(st, u); continue; }
      legal++;
      var sc = -search(st, depth - 1, -beta, -alpha, ply + 1);
      unmakeMove(st, u);
      if (aborting) return 0;
      if (sc > best) best = sc;
      if (sc > alpha) alpha = sc;
      if (alpha >= beta) break;
    }
    if (legal === 0) return inCheck(st, us) ? -MATE + ply : 0;
    return best;
  }

  function findBestMove(st, level) {
    var maxDepth = level >= 3 ? 6 : level === 2 ? 4 : 2;
    var budget = level >= 3 ? 2400 : level === 2 ? 1100 : 450;
    deadline = performance.now() + budget;
    aborting = false;
    nodes = 0;

    var rootMoves = orderMoves(st, legalMoves(st));
    if (!rootMoves.length) return null;

    var best = rootMoves[0];
    var bestScore = -INF;
    var scored = [];

    for (var depth = 1; depth <= maxDepth; depth++) {
      if (performance.now() > deadline) break;
      var iterBest = null, iterScore = -INF, iter = [];
      for (var i = 0; i < rootMoves.length; i++) {
        if (performance.now() > deadline) { aborting = true; break; }
        var m = rootMoves[i];
        var u = makeMove(st, m);
        var sc = -search(st, depth - 1, -INF, INF, 1);
        unmakeMove(st, u);
        if (aborting) break;
        iter.push({ m: m, score: sc });
        if (sc > iterScore) { iterScore = sc; iterBest = m; }
      }
      if (aborting) break;
      if (iterBest) {
        best = iterBest;
        bestScore = iterScore;
        scored = iter;
        var rank = {};
        for (var j = 0; j < iter.length; j++) rank[iter[j].m.from + ':' + iter[j].m.to + ':' + (iter[j].m.promo || '')] = iter[j].score;
        rootMoves.sort(function (a, b) {
          var ka = a.from + ':' + a.to + ':' + (a.promo || '');
          var kb = b.from + ':' + b.to + ':' + (b.promo || '');
          var sa = rank.hasOwnProperty(ka) ? rank[ka] : -INF;
          var sb = rank.hasOwnProperty(kb) ? rank[kb] : -INF;
          return sb - sa;
        });
      }
      if (Math.abs(bestScore) > MATE - 1000) break;
    }

    if (scored.length) {
      var window_ = level === 1 ? 90 : 8;
      if (st.fullmove <= 4) window_ = level === 1 ? 120 : 25;
      var pool = scored.filter(function (x) { return x.score >= bestScore - window_; });
      if (pool.length > 1) {
        var pick = pool[Math.floor(Math.random() * pool.length)];
        return pick.m;
      }
    }
    return best;
  }


  var API = {
    START_FEN: START_FEN,
    parseFen: parseFen,
    toFen: toFen,
    genMoves: genMoves,
    legalMoves: legalMoves,
    makeMove: makeMove,
    unmakeMove: unmakeMove,
    inCheck: inCheck,
    isAttacked: isAttacked,
    toSan: toSan,
    sqName: sqName,
    evaluate: evaluate,
    insufficientMaterial: insufficientMaterial,
    posKey: posKey,
    perft: perft,
    findBestMove: findBestMove
  };

  root.ChessEngine = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof self !== 'undefined' ? self : this);

