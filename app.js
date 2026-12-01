/* ============================================================
   GAMBIT — интерфейс и игровая логика
   ============================================================ */
(function () {
  'use strict';

  var MQTT_URLS = (window.GAMBIT_MQTT_URLS && window.GAMBIT_MQTT_URLS.length)
    ? window.GAMBIT_MQTT_URLS.slice()
    : ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt'];

  function resolveRelayUrl() {
    var q = null;
    try { q = new URLSearchParams(window.location.search).get('relay'); } catch (e) { q = null; }
    if (q && /^wss?:\/\//.test(q)) return q;
    var cfg = (window.GAMBIT_RELAY_URL || '').trim();
    if (cfg) return cfg;
    var h = (window.location.hostname || '').toLowerCase();
    var selfHosted =
      h === 'localhost' || h === '127.0.0.1' || h === '[::1]' ||
      /\.trycloudflare\.com$/.test(h) || /\.loca\.lt$/.test(h) ||
      /\.ngrok-free\.app$/.test(h) || /\.ngrok\.app$/.test(h) ||
      /\.ngrok\.io$/.test(h) || /\.serveo\.net$/.test(h) ||
      /\.onrender\.com$/.test(h);
    if (selfHosted) {
      return (window.location.protocol === 'https:' ? 'wss://' : 'ws://') + window.location.host + '/ws';
    }
    return '';
  }

  var E = window.ChessEngine;
  var START = E.START_FEN;
  var FILES = 'abcdefgh';
  var LEVELS = { 1: 'Новичок', 2: 'Клубный', 3: 'Гроссмейстер' };
  var POINTS = { P: 1, N: 3, B: 3, R: 5, Q: 9 };
  var INITIAL = { P: 8, N: 2, B: 2, R: 2, Q: 1 };

  function $(s, r) { return (r || document).querySelector(s); }
  function colorOf(p) { return p === p.toUpperCase() ? 'w' : 'b'; }
  function other(c) { return c === 'w' ? 'b' : 'w'; }
  function plural(n, forms) {
    var a = Math.abs(n) % 100, b = a % 10;
    if (a > 10 && a < 20) return n + ' ' + forms[2];
    if (b > 1 && b < 5) return n + ' ' + forms[1];
    if (b === 1) return n + ' ' + forms[0];
    return n + ' ' + forms[2];
  }

  var el = {
    board: $('#board'), squares: $('#squares'), pieces: $('#pieces'),
    stripTop: $('#stripTop'), stripBottom: $('#stripBottom'),
    evalBar: $('#evalBar'), evalFill: $('#evalFill'),
    statusTitle: $('#statusTitle'), statusSub: $('#statusSub'),
    statusIcon: $('#statusIcon'), turnBadge: $('#turnBadge'),
    metaMode: $('#metaMode'), metaLevel: $('#metaLevel'),
    moves: $('#moves'), moveCount: $('#moveCount'),
    btnStart: $('#btnStart'), btnPrev: $('#btnPrev'), btnNext: $('#btnNext'), btnLive: $('#btnLive'),
    btnUndo: $('#btnUndo'), btnFlip: $('#btnFlip'), btnPgn: $('#btnPgn'), btnNewGame: $('#btnNewGame'),
    btnSound: $('#btnSound'), soundLabel: $('#soundLabel'),
    modalNew: $('#newGameModal'), optMode: $('#optMode'), optColor: $('#optColor'), optLevel: $('#optLevel'),
    fieldColor: $('#fieldColor'), fieldLevel: $('#fieldLevel'), fieldLobby: $('#fieldLobby'),
    btnCreateLobby: $('#btnCreateLobby'), btnJoinLobby: $('#btnJoinLobby'), lobbyInput: $('#lobbyInput'),
    lobbyCard: $('#lobbyCard'), lobbyCode: $('#lobbyCode'), lobbyRole: $('#lobbyRole'),
    lobbyStatus: $('#lobbyStatus'), btnCopyLobby: $('#btnCopyLobby'), btnLeaveLobby: $('#btnLeaveLobby'),
    btnStartGame: $('#btnStartGame'), btnCancelNew: $('#btnCancelNew'),
    modalPromo: $('#promoModal'), promoGrid: $('#promoGrid'), btnCancelPromo: $('#btnCancelPromo'),
    overlay: $('#resultOverlay'), resultGlyph: $('#resultGlyph'),
    resultTitle: $('#resultTitle'), resultSub: $('#resultSub'),
    btnRematch: $('#btnRematch'), btnReview: $('#btnReview'),
    toast: $('#toast')
  };

  /* ---------------- настройки ---------------- */
  function loadPrefs() {
    var p = {};
    try { p = JSON.parse(localStorage.getItem('gambit.prefs') || '{}') || {}; } catch (e) { p = {}; }
    return {
      mode: p.mode === 'local' ? 'local' : 'ai',
      color: (p.color === 'w' || p.color === 'b' || p.color === 'random') ? p.color : 'w',
      level: (p.level === 1 || p.level === 2 || p.level === 3) ? p.level : 2,
      sound: p.sound !== false,
      seenIntro: !!p.seenIntro
    };
  }
  function savePrefs() {
    try { localStorage.setItem('gambit.prefs', JSON.stringify(prefs)); } catch (e) {}
  }
  var prefs = loadPrefs();
  var game = {
    mode: 'ai',
    playerColor: 'w',
    level: 2,
    state: E.parseFen(START),
    snapshots: [START],
    moves: [],
    view: 0,
    flipped: false,
    selected: null,
    targets: [],
    thinking: false,
    result: null,
    overlayDismissed: false,
    pendingPromo: null,
    token: 0,
    sound: prefs.sound
  };
  var draft = { mode: 'ai', color: 'w', level: 2 };
  var drag = null;
  var toastTimer = null;
  var lobby = { code: null, role: null, peer: null, conn: null, ready: false, linked: false };
  var lobbyHelloTimer = null;

  /* ---------------- звук ---------------- */
  var Sound = {
    ac: null,
    unlocked: false,
    unlock: function () {
      try {
        if (!this.ac) {
          var C = window.AudioContext || window.webkitAudioContext;
          if (!C) return;
          this.ac = new C();
        }
        if (this.ac.state === 'suspended') this.ac.resume();
        this.unlocked = true;
      } catch (e) {}
    },
    tone: function (freq, dur, type, gain, when, slide) {
      if (!this.ac) return;
      try {
        var t = this.ac.currentTime + (when || 0);
        var o = this.ac.createOscillator();
        var g = this.ac.createGain();
        o.type = type || 'sine';
        o.frequency.setValueAtTime(freq, t);
        if (slide) o.frequency.exponentialRampToValueAtTime(slide, t + dur);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(gain || 0.05, t + 0.012);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        o.connect(g);
        g.connect(this.ac.destination);
        o.start(t);
        o.stop(t + dur + 0.04);
      } catch (e) {}
    },
    play: function (kind) {
      if (!game.sound || !this.unlocked) return;
      if (!this.ac) this.unlock();
      if (!this.ac) return;
      switch (kind) {
        case 'move':
          this.tone(252, 0.1, 'triangle', 0.055, 0, 188);
          break;
        case 'capture':
          this.tone(148, 0.15, 'square', 0.045, 0, 92);
          this.tone(92, 0.2, 'triangle', 0.07, 0.01);
          break;
        case 'castle':
          this.tone(212, 0.07, 'triangle', 0.05);
          this.tone(304, 0.09, 'triangle', 0.05, 0.075);
          break;
        case 'check':
          this.tone(660, 0.1, 'sine', 0.05);
          this.tone(884, 0.14, 'sine', 0.045, 0.09);
          break;
        case 'end':
          this.tone(392, 0.5, 'sine', 0.05);
          this.tone(494, 0.5, 'sine', 0.04, 0.02);
          this.tone(587, 0.55, 'sine', 0.04, 0.04);
          this.tone(196, 0.6, 'triangle', 0.04);
          break;
        case 'start':
          this.tone(392, 0.11, 'triangle', 0.05);
          this.tone(523, 0.11, 'triangle', 0.05, 0.085);
          this.tone(659, 0.16, 'triangle', 0.05, 0.17);
          break;
      }
    }
  };

  function toast(msg) {
    el.toast.textContent = msg;
    el.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.toast.classList.remove('show'); }, 2600);
  }


  /* ---------------- состояние отображения ---------------- */
  function isLive() { return game.view === game.snapshots.length - 1; }
  function viewState() {
    if (isLive()) return game.state;
    return E.parseFen(game.snapshots[game.view]);
  }
  function disp(idx) { return game.flipped ? 63 - idx : idx; }

  /* ---------------- доска ---------------- */
  function renderSquares() {
    var html = '';
    for (var p = 0; p < 64; p++) {
      var actual = game.flipped ? 63 - p : p;
      var row = actual >> 3, col = actual & 7;
      var cls = 'sq ' + ((row + col) % 2 === 0 ? 'light' : 'dark');
      var inner = '';
      if ((p >> 3) === 7) inner += '<span class="coord coord-file">' + FILES[col] + '</span>';
      if ((p & 7) === 0) inner += '<span class="coord coord-rank">' + (8 - row) + '</span>';
      html += '<div class="' + cls + '" data-sq="' + actual + '">' + inner + '</div>';
    }
    el.squares.innerHTML = html;
  }

  function renderPieces(anim) {
    var st = viewState();
    var size = el.board.clientWidth / 8;
    var anims = [];
    if (anim) {
      anims.push({ from: anim.from, to: anim.to });
      if (anim.castle) {
        var home = anim.color === 'w' ? 60 : 4;
        if (anim.castle === 'K') anims.push({ from: home + 3, to: home + 1 });
        else anims.push({ from: home - 4, to: home - 1 });
      }
    }
    el.pieces.innerHTML = '';
    var frag = document.createDocumentFragment();
    for (var i = 0; i < 64; i++) {
      var p = st.board[i];
      if (!p) continue;
      var white = p === p.toUpperCase();
      var code = (white ? 'w' : 'b') + p.toUpperCase();
      var pos = disp(i);
      var span = document.createElement('span');
      span.className = 'piece';
      span.dataset.sq = i;
      span.style.left = ((pos & 7) * 12.5) + '%';
      span.style.top = ((pos >> 3) * 12.5) + '%';
      var img = document.createElement('img');
      img.src = 'pieces/' + code + '.svg';
      img.alt = code;
      img.draggable = false;
      span.appendChild(img);
      frag.appendChild(span);
      for (var a = 0; a < anims.length; a++) {
        if (anims[a].to !== i) continue;
        var fp = disp(anims[a].from);
        var tp = pos;
        var dx = ((fp & 7) - (tp & 7)) * size;
        var dy = ((fp >> 3) - (tp >> 3)) * size;
        if (span.animate) {
          span.animate(
            [{ transform: 'translate(' + dx + 'px,' + dy + 'px)' }, { transform: 'translate(0,0)' }],
            { duration: 200, easing: 'cubic-bezier(.2,.85,.25,1)' }
          );
        }
      }
    }
    el.pieces.appendChild(frag);
  }

  function paintHighlights() {
    var st = viewState();
    var cells = el.squares.children;
    for (var i = 0; i < cells.length; i++) {
      cells[i].classList.remove('last', 'sel', 'hint', 'cap', 'check');
    }
    function cell(idx) { return cells[disp(idx)]; }

    if (game.view > 0) {
      var last = game.moves[game.view - 1];
      if (last) { cell(last.from).classList.add('last'); cell(last.to).classList.add('last'); }
    }
    if (isLive()) {
      if (game.selected !== null) cell(game.selected).classList.add('sel');
      for (var t = 0; t < game.targets.length; t++) {
        var m = game.targets[t];
        cell(m.to).classList.add(m.captured || m.ep ? 'cap' : 'hint');
      }
    }
    if (E.inCheck(st, st.turn)) {
      for (var j = 0; j < 64; j++) {
        if (st.board[j] === (st.turn === 'w' ? 'K' : 'k')) {
          cell(j).classList.add('check');
          break;
        }
      }
    }
  }

  /* ---------------- игроки ---------------- */
  function missingOf(st, color) {
    var counts = { P: 0, N: 0, B: 0, R: 0, Q: 0 };
    for (var i = 0; i < 64; i++) {
      var p = st.board[i];
      if (!p || colorOf(p) !== color) continue;
      var t = p.toUpperCase();
      if (t !== 'K' && counts[t] !== undefined) counts[t]++;
    }
    var out = [];
    ['Q', 'R', 'B', 'N', 'P'].forEach(function (t) {
      var n = INITIAL[t] - counts[t];
      for (var k = 0; k < n; k++) out.push(color + t);
    });
    return out;
  }
  function capturedBy(st, color) { return missingOf(st, other(color)); }
  function capturedPoints(codes) {
    var v = 0;
    for (var i = 0; i < codes.length; i++) v += POINTS[codes[i][1]] || 0;
    return v;
  }
  function playerMeta(color) {
    if (game.mode === 'local') {
      return {
        name: color === 'w' ? 'Белые' : 'Чёрные',
        sub: 'Локальный матч',
        initials: color === 'w' ? 'Б' : 'Ч',
        bot: false
      };
    }
    if (game.mode === 'online') {
      var mine = color === game.playerColor;
      return { name: mine ? 'Вы' : 'Соперник', sub: 'Онлайн · лобби', initials: mine ? 'Я' : '?', bot: false };
    }
    if (color === game.playerColor) return { name: 'Вы', sub: 'Игрок', initials: 'Я', bot: false };
    return { name: 'GAMBIT AI', sub: 'ИИ · ' + LEVELS[game.level], initials: 'AI', bot: true };
  }
  function fillStrip(node, color, st) {
    var meta = playerMeta(color);
    var active = isLive() && !game.result && st.turn === color;
    var caps = capturedBy(st, color);
    var diff = capturedPoints(caps) - capturedPoints(capturedBy(st, other(color)));
    var html = '<span class="avatar ' + (meta.bot ? 'bot' : '') + '">' + meta.initials + '</span>' +
      '<span class="player-id"><strong>' + meta.name + '</strong>' +
      '<span class="player-sub">' + meta.sub + '</span></span>' +
      '<span class="player-captured">';
    for (var i = 0; i < caps.length; i++) {
      html += '<img src="pieces/' + caps[i] + '.svg" alt="" draggable="false">';
    }
    html += '</span>';
    if (diff > 0) html += '<span class="player-material">+' + diff + '</span>';
    node.className = 'player-strip' + (active ? ' active' : '');
    node.innerHTML = html;
  }
  function renderPlayers() {
    var st = viewState();
    fillStrip(el.stripTop, game.flipped ? 'w' : 'b', st);
    fillStrip(el.stripBottom, game.flipped ? 'b' : 'w', st);
  }

  /* ---------------- оценка ---------------- */
  function renderEval() {
    var st = viewState();
    var cp;
    if (game.result && game.result.type === 'checkmate') {
      cp = game.result.winner === 'w' ? 1500 : -1500;
    } else {
      var e = E.evaluate(st);
      cp = st.turn === 'w' ? e : -e;
    }
    cp = Math.max(-1500, Math.min(1500, cp));
    var p = 1 / (1 + Math.pow(10, -cp / 420));
    el.evalFill.style.height = (p * 100).toFixed(1) + '%';
    el.evalBar.classList.toggle('flipped', !!game.flipped);
  }

  /* ---------------- статус ---------------- */
  function renderStatus() {
    var st = viewState();
    var title, sub, icon, badge, quiet = false;
    if (!isLive()) {
      title = 'История партии';
      sub = 'Вернитесь к текущей позиции, чтобы играть';
      icon = '♜';
      badge = 'Просмотр';
      quiet = true;
    } else if (game.result) {
      var r = game.result;
      badge = 'Итог';
      if (r.type === 'checkmate') {
        title = 'Мат';
        icon = '♛';
        sub = (r.winner === 'w' ? 'Белые' : 'Чёрные') + ' побеждают';
        if (game.mode === 'ai') sub += r.winner === game.playerColor ? ' · это вы!' : ' · ИИ сильнее сегодня';
      } else {
        title = 'Ничья';
        icon = '½';
        sub = r.reason;
      }
    } else if (game.thinking) {
      title = 'GAMBIT думает';
      icon = '♞';
      sub = 'Уровень: ' + LEVELS[game.level] + '<span class="dots"><i></i><i></i><i></i></span>';
      badge = 'ИИ';
    } else {
      var white = st.turn === 'w';
      title = white ? 'Ход белых' : 'Ход чёрных';
      icon = white ? '♔' : '♚';
      badge = white ? 'Белые' : 'Чёрные';
      if (game.mode === 'ai') {
        sub = st.turn === game.playerColor ? 'Ваш ход — за доской вы' : 'Соперник готовится';
      } else if (game.mode === 'online') {
        sub = st.turn === game.playerColor ? 'Ваш ход' : 'Ход соперника';
      } else {
        sub = white ? 'Ход первого игрока' : 'Ход второго игрока';
      }
      if (E.inCheck(st, st.turn)) sub = 'Шах! Нужно защитить короля';
    }
    el.statusTitle.textContent = title;
    el.statusSub.innerHTML = sub;
    el.statusIcon.textContent = icon;
    el.turnBadge.textContent = badge;
    el.turnBadge.classList.toggle('quiet', quiet);
    el.metaMode.textContent = game.mode === 'ai' ? 'Против ИИ' : (game.mode === 'online' ? 'Онлайн' : 'Два игрока');
    el.metaLevel.textContent = game.mode === 'ai' ? LEVELS[game.level] : (game.mode === 'online' ? ('Лобби ' + (lobby.code || '')) : 'Один экран');
  }

  /* ---------------- ходы ---------------- */
  function mvBtn(mv, ply) {
    var cls = 'mv' + (game.view === ply ? ' current' : '');
    return '<button class="' + cls + '" data-ply="' + ply + '" type="button">' + mv.san + '</button>';
  }
  function renderMoves() {
    var n = game.moves.length;
    el.moveCount.textContent = plural(n, ['ход', 'хода', 'ходов']);
    if (!n) {
      el.moves.innerHTML = '<div class="move-empty"><span>♟</span>Сделайте первый ход</div>';
      return;
    }
    var html = '';
    for (var i = 0; i < n; i += 2) {
      html += '<div class="mv-row"><span class="mv-no">' + (i / 2 + 1) + '.</span>';
      html += mvBtn(game.moves[i], i + 1);
      html += game.moves[i + 1] ? mvBtn(game.moves[i + 1], i + 2) : '<span></span>';
      html += '</div>';
    }
    el.moves.innerHTML = html;
    var cur = el.moves.querySelector('.mv.current');
    if (cur) {
      var top = cur.offsetTop - el.moves.clientHeight / 2 + cur.offsetHeight / 2;
      el.moves.scrollTop = Math.max(0, top);
    }
  }

  function renderOverlay() {
    var show = !!game.result && isLive() && !game.overlayDismissed;
    el.overlay.hidden = !show;
    if (!show) return;
    var r = game.result;
    if (r.type === 'checkmate') {
      el.resultGlyph.textContent = '♛';
      el.resultTitle.textContent = 'Мат';
      el.resultSub.textContent = (r.winner === 'w' ? 'Белые' : 'Чёрные') + ' побеждают' +
        (game.mode === 'ai' ? (r.winner === game.playerColor ? ' · это вы!' : ' · ИИ сильнее сегодня') : '');
    } else {
      el.resultGlyph.textContent = '½';
      el.resultTitle.textContent = 'Ничья';
      el.resultSub.textContent = r.reason || 'Партия завершена';
    }
  }

  function updateButtons() {
    var n = game.moves.length;
    el.btnUndo.disabled = n === 0;
    el.btnStart.disabled = game.view === 0;
    el.btnPrev.disabled = game.view === 0;
    el.btnNext.disabled = game.view >= n;
    el.btnLive.disabled = game.view >= n;
    el.btnSound.setAttribute('aria-pressed', String(!!game.sound));
    el.soundLabel.textContent = game.sound ? 'Звук вкл' : 'Звук выкл';
  }

  function render(opts) {
    opts = opts || {};
    renderSquares();
    renderPieces(opts.animate);
    paintHighlights();
    renderPlayers();
    renderStatus();
    renderEval();
    renderMoves();
    renderOverlay();
    updateButtons();
  }


  /* ---------------- новая партия ---------------- */
  function startGame(cfg) {
    if (cfg.mode !== 'online' && lobby.code) leaveLobby();
    var color = cfg.mode === 'local' ? 'w' : (cfg.color === 'random' ? (Math.random() < 0.5 ? 'w' : 'b') : cfg.color);
    game.mode = cfg.mode;
    game.level = cfg.level || 2;
    game.playerColor = color;
    game.state = E.parseFen(START);
    game.snapshots = [START];
    game.moves = [];
    game.view = 0;
    game.selected = null;
    game.targets = [];
    game.thinking = false;
    game.result = null;
    game.overlayDismissed = false;
    game.pendingPromo = null;
    game.token++;
    game.flipped = cfg.mode === 'local' ? false : color === 'b';
    prefs.mode = cfg.mode;
    prefs.color = cfg.mode === 'local' ? 'w' : cfg.color;
    prefs.level = game.level;
    savePrefs();
    closeModals();
    render();
    Sound.play('start');
    if (game.mode === 'ai' && game.state.turn !== game.playerColor) {
      setTimeout(maybeAiMove, 450);
    }
    if (game.mode === 'online' && lobby.ready) broadcastState();
  }

  /* ---------------- результат ---------------- */
  function positionTurn(fen) { return E.parseFen(fen).turn; }

  function threefold() {
    var key = E.posKey(game.state);
    var count = 0;
    for (var i = 0; i < game.snapshots.length; i++) {
      if (E.posKey(E.parseFen(game.snapshots[i])) === key) count++;
    }
    return count >= 3;
  }

  function detectResult() {
    var st = game.state;
    var res = null;
    if (!E.legalMoves(st).length) {
      if (E.inCheck(st, st.turn)) res = { type: 'checkmate', winner: other(st.turn) };
      else res = { type: 'draw', reason: 'Пат — ничья' };
    } else if (st.halfmove >= 100) {
      res = { type: 'draw', reason: 'Ничья по правилу 50 ходов' };
    } else if (E.insufficientMaterial(st)) {
      res = { type: 'draw', reason: 'Недостаточно материала' };
    } else if (threefold()) {
      res = { type: 'draw', reason: 'Троекратное повторение позиции' };
    }
    game.result = res;
    return res;
  }

  /* ---------------- ход ---------------- */
  function commitMove(move) {
    var st = game.state;
    var wasLive = isLive();
    var color = st.turn;
    var san = E.toSan(st, move);
    var captured = !!(move.captured || move.ep);
    E.makeMove(st, move);
    game.snapshots.push(E.toFen(st));
    game.moves.push({
      san: san,
      from: move.from,
      to: move.to,
      color: color,
      captured: captured,
      castle: !!move.castle
    });
    if (wasLive) game.view = game.snapshots.length - 1;
    game.selected = null;
    game.targets = [];
    var result = detectResult();
    render({ animate: { from: move.from, to: move.to, castle: move.castle, color: color } });

    if (result) Sound.play('end');
    else if (san.indexOf('#') >= 0) Sound.play('end');
    else if (san.indexOf('+') >= 0) Sound.play('check');
    else if (move.castle) Sound.play('castle');
    else if (captured) Sound.play('capture');
    else Sound.play('move');

    if (game.mode === 'online') broadcastState();
    if (!result) setTimeout(maybeAiMove, 280);
  }

  /* ---------------- выбор и ходы игрока ---------------- */
  function canPlay() {
    if (!isLive() || game.result || game.thinking || game.pendingPromo) return false;
    if (game.mode === 'ai' || game.mode === 'online') {
      if (game.state.turn !== game.playerColor) return false;
    }
    return true;
  }

  function legalFromTo(from, to) {
    return E.legalMoves(game.state).filter(function (m) { return m.from === from && m.to === to; });
  }

  function selectSquare(idx) {
    if (!canPlay()) return;
    var st = game.state;
    var p = st.board[idx];
    if (!p || colorOf(p) !== st.turn) { clearSelection(); return; }
    game.selected = idx;
    game.targets = E.legalMoves(st).filter(function (m) { return m.from === idx; });
    render();
  }

  function clearSelection() {
    if (game.selected === null && !game.targets.length) return;
    game.selected = null;
    game.targets = [];
    render();
  }

  function isTarget(idx) {
    for (var i = 0; i < game.targets.length; i++) if (game.targets[i].to === idx) return true;
    return false;
  }

  function attemptMove(from, to) {
    if (!canPlay()) return false;
    var cands = legalFromTo(from, to);
    if (!cands.length) return false;
    var promo = cands.some(function (m) { return m.promo; });
    game.selected = null;
    game.targets = [];
    if (promo) {
      openPromotion(from, to);
      return true;
    }
    commitMove(cands[0]);
    return true;
  }

  function openPromotion(from, to) {
    game.pendingPromo = { from: from, to: to };
    var color = game.state.turn;
    var names = { q: 'Ферзь', r: 'Ладья', b: 'Слон', n: 'Конь' };
    var html = '';
    ['q', 'r', 'b', 'n'].forEach(function (p) {
      var code = (color === 'w' ? 'w' : 'b') + p.toUpperCase();
      html += '<button class="promo-btn" data-promo="' + p + '" type="button" title="' + names[p] + '">' +
        '<img src="pieces/' + code + '.svg" alt="' + names[p] + '"></button>';
    });
    el.promoGrid.innerHTML = html;
    openModal(el.modalPromo);
    render();
  }

  /* ---------------- навигация по партии ---------------- */
  function setView(idx) {
    idx = Math.max(0, Math.min(game.snapshots.length - 1, idx));
    if (idx === game.view) return;
    game.view = idx;
    game.selected = null;
    game.targets = [];
    render();
    if (isLive()) setTimeout(maybeAiMove, 80);
  }

  /* ---------------- отмена ---------------- */
  function undo() {
    if (!game.moves.length) return;
    game.token++;
    game.thinking = false;
    game.pendingPromo = null;
    game.view = game.snapshots.length - 1;
    do {
      game.snapshots.pop();
      game.moves.pop();
    } while (game.snapshots.length > 1 && game.mode === 'ai' &&
      positionTurn(game.snapshots[game.snapshots.length - 1]) !== game.playerColor);
    game.state = E.parseFen(game.snapshots[game.snapshots.length - 1]);
    game.view = game.snapshots.length - 1;
    game.result = null;
    game.overlayDismissed = false;
    game.selected = null;
    game.targets = [];
    closeModals();
    render();
    Sound.play('move');
    setTimeout(maybeAiMove, 120);
  }

  function flipBoard() {
    game.flipped = !game.flipped;
    game.selected = null;
    game.targets = [];
    render();
  }

  /* ---------------- PGN ---------------- */
  function two(n) { return (n < 10 ? '0' : '') + n; }
  function buildPgn() {
    var d = new Date();
    var date = d.getFullYear() + '.' + two(d.getMonth() + 1) + '.' + two(d.getDate());
    var white, black;
    if (game.mode === 'ai') {
      white = game.playerColor === 'w' ? 'Игрок' : 'GAMBIT AI';
      black = game.playerColor === 'b' ? 'Игрок' : 'GAMBIT AI';
    } else {
      white = 'Белые';
      black = 'Чёрные';
    }
    var result = '*';
    if (game.result) {
      result = game.result.type === 'checkmate' ? (game.result.winner === 'w' ? '1-0' : '0-1') : '1/2-1/2';
    }
    var headers =
      '[Event "GAMBIT"]\n' +
      '[Site "gambit-chess"]\n' +
      '[Date "' + date + '"]\n' +
      '[White "' + white + '"]\n' +
      '[Black "' + black + '"]\n' +
      '[Result "' + result + '"]';
    var body = '';
    for (var i = 0; i < game.moves.length; i++) {
      if (i % 2 === 0) body += (i / 2 + 1) + '. ';
      body += game.moves[i].san + ' ';
    }
    body += result;
    return headers + '\n\n' + body.trim() + '\n';
  }

  function fallbackCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    ta.remove();
    toast(ok ? 'PGN скопирован в буфер обмена' : 'Не удалось скопировать PGN');
  }

  function copyPgn() {
    var text = buildPgn();
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        toast('PGN скопирован в буфер обмена');
      }, function () { fallbackCopy(text); });
    } else {
      fallbackCopy(text);
    }
  }


  /* ---------------- лобби ---------------- */
  var LOBBY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

  function genLobbyCode() {
    var code = '';
    for (var i = 0; i < 6; i++) code += LOBBY_ALPHABET.charAt(Math.floor(Math.random() * LOBBY_ALPHABET.length));
    return code;
  }

  function setLobbyStatus(text) {
    if (el.lobbyStatus) el.lobbyStatus.textContent = text;
  }

  function updateLobbyCard() {
    var active = game.mode === 'online' && !!lobby.code;
    if (el.lobbyCard) el.lobbyCard.hidden = !active;
    if (!active) return;
    if (el.lobbyCode) el.lobbyCode.textContent = lobby.code;
    if (el.lobbyRole) el.lobbyRole.textContent = lobby.role === 'host' ? 'Хост' : 'Гость';
    if (el.lobbyStatus) {
      el.lobbyStatus.textContent = lobby.role === 'host'
        ? (lobby.linked ? 'Соперник в лобби' : 'Ожидание соперника…')
        : (lobby.linked ? 'Подключено' : 'Подключение…');
    }
  }

  function stopHelloLoop() {
    if (lobbyHelloTimer) {
      clearInterval(lobbyHelloTimer);
      lobbyHelloTimer = null;
    }
  }

  function startHelloLoop() {
    if (lobby.role !== 'guest') return;
    stopHelloLoop();
    var tries = 0;
    function ping() {
      if (lobby.role !== 'guest' || !lobby.conn || !lobby.conn.open) return;
      if (lobby.linked) { stopHelloLoop(); return; }
      if (tries > 20) { stopHelloLoop(); return; }
      tries++;
      try { lobby.conn.send({ type: 'hello' }); } catch (e) {}
    }
    ping();
    lobbyHelloTimer = setInterval(ping, 1200);
  }

  function leaveLobby(silent) {
    stopHelloLoop();
    if (lobby.conn) {
      try {
        if (!silent) lobby.conn.send({ type: 'leave' });
        lobby.conn.close();
      } catch (e) {}
    }
    if (lobby.peer) {
      try { lobby.peer.destroy(); } catch (e) {}
    }
    lobby.conn = null;
    lobby.peer = null;
    lobby.code = null;
    lobby.role = null;
    lobby.ready = false;
    lobby.linked = false;
    if (el.lobbyCard) el.lobbyCard.hidden = true;
  }

  function broadcastState() {
    if (game.mode !== 'online' || !lobby.conn || !lobby.ready) return;
    if (!lobby.conn.open) return;
    try {
      lobby.conn.send({
        type: 'state',
        snapshots: game.snapshots.slice(),
        moves: game.moves.slice()
      });
    } catch (e) {}
  }

  function applyRemoteState(msg) {
    if (!msg || !msg.snapshots || !msg.snapshots.length) return;
    game.snapshots = msg.snapshots.slice();
    game.moves = (msg.moves || []).slice();
    game.state = E.parseFen(game.snapshots[game.snapshots.length - 1]);
    game.view = game.snapshots.length - 1;
    game.selected = null;
    game.targets = [];
    game.thinking = false;
    game.pendingPromo = null;
    game.overlayDismissed = false;
    lobby.ready = true;
    detectResult();
    render();
    if (game.result) Sound.play('end');
    updateLobbyCard();
  }

  function onLobbyMessage(e) {
    var msg = e.data || {};
    if (msg.type === 'hello') {
      var first = !lobby.linked;
      lobby.linked = true;
      lobby.ready = true;
      updateLobbyCard();
      broadcastState();
      if (first) toast('Соперник подключился к лобби');
    } else if (msg.type === 'state') {
      lobby.linked = true;
      stopHelloLoop();
      applyRemoteState(msg);
    } else if (msg.type === 'leave') {
      lobby.linked = false;
      lobby.ready = false;
      setLobbyStatus('Соперник вышел');
      toast('Соперник покинул лобби');
    }
  }

  var PEER_PREFIX = 'gambit-chess-v1-';

  function peerIdFor(code) { return PEER_PREFIX + code; }

  function makePeer(id) {
    if (typeof Peer === 'undefined') return null;
    try {
      return id ? new Peer(id, { debug: 1 }) : new Peer(null, { debug: 1 });
    } catch (e) {
      return null;
    }
  }

  function makeRelayConn(code, role, base) {
    if (typeof WebSocket === 'undefined') return null;
    var url = base + (base.indexOf('?') >= 0 ? '&' : '?') +
      'room=' + encodeURIComponent(code) + '&role=' + encodeURIComponent(role);
    var ws;
    try { ws = new WebSocket(url); } catch (e) { return null; }
    var handlers = { open: [], data: [], close: [], error: [] };
    var conn = {
      open: false,
      send: function (obj) {
        if (ws.readyState === 1) { try { ws.send(JSON.stringify(obj)); } catch (e) {} }
      },
      close: function () { try { ws.close(); } catch (e) {} },
      on: function (ev, cb) { (handlers[ev] || (handlers[ev] = [])).push(cb); }
    };
    ws.addEventListener('open', function () {
      conn.open = true;
      handlers.open.forEach(function (f) { f(); });
    });
    ws.addEventListener('message', function (e) {
      var data;
      try { data = JSON.parse(e.data); } catch (err) { return; }
      handlers.data.forEach(function (f) { f(data); });
    });
    ws.addEventListener('close', function () {
      conn.open = false;
      handlers.close.forEach(function (f) { f(); });
    });
    ws.addEventListener('error', function () {
      handlers.error.forEach(function (f) { f(); });
    });
    return conn;
  }

  function makeMqttConn(code, role) {
    if (typeof mqtt === 'undefined' || !MQTT_URLS.length) return null;
    var topic = 'gambit-chess/v1/' + code;
    var myId = 'g' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
    var handlers = { open: [], data: [], close: [], error: [] };
    var client = null;
    var connected = false;
    var ended = false;
    var urlIndex = 0;
    var conn = {
      open: false,
      send: function (obj) {
        if (!client || !connected) return;
        obj._from = myId;
        try { client.publish(topic, JSON.stringify(obj), { qos: 0 }); } catch (e) {}
      },
      close: function () {
        ended = true;
        try { if (client) client.end(true); } catch (e) {}
      },
      on: function (ev, cb) { (handlers[ev] || (handlers[ev] = [])).push(cb); }
    };
    function fire(ev, arg) {
      (handlers[ev] || []).forEach(function (f) { try { f(arg); } catch (e) {} });
    }
    function nextUrl() {
      if (ended || urlIndex >= MQTT_URLS.length) {
        conn.open = false;
        fire('error');
        fire('close');
        return;
      }
      var url = MQTT_URLS[urlIndex++];
      var settled = false;
      try {
        client = mqtt.connect(url, {
          clientId: myId + '_' + urlIndex,
          clean: true,
          reconnectPeriod: 0,
          connectTimeout: 8000,
          keepalive: 30
        });
      } catch (e) {
        nextUrl();
        return;
      }
      var timer = setTimeout(function () {
        if (settled) return;
        settled = true;
        try { client.end(true); } catch (e) {}
        nextUrl();
      }, 9000);
      client.on('connect', function () {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        client.subscribe(topic, { qos: 0 }, function (err) {
          if (err) { try { client.end(true); } catch (e) {} nextUrl(); return; }
          connected = true;
          conn.open = true;
          fire('open');
        });
      });
      client.on('message', function (t, payload) {
        if (t !== topic) return;
        var msg;
        try { msg = JSON.parse(payload.toString()); } catch (e) { return; }
        if (msg._from === myId) return;
        fire('data', msg);
      });
      client.on('error', function () {});
      client.on('close', function () {
        if (ended) return;
        if (settled) {
          connected = false;
          conn.open = false;
          fire('close');
        }
      });
    }
    nextUrl();
    return conn;
  }

  function attachConn(conn) {
    lobby.conn = conn;
    conn.on('open', function () {
      lobby.ready = true;
      updateLobbyCard();
      if (lobby.role === 'guest') {
        try { conn.send({ type: 'hello' }); } catch (e) {}
      }
    });
    conn.on('data', function (msg) { onLobbyMessage({ data: msg }); });
    conn.on('close', function () {
      lobby.ready = false;
      lobby.linked = false;
      setLobbyStatus('Соперник вышел');
    });
    conn.on('error', function () { setLobbyStatus('Ошибка соединения'); });
  }

  function createHostPeer(code, attempt) {
    var peer = makePeer(peerIdFor(code));
    if (!peer) { toast('Не удалось запустить онлайн-игру'); return; }
    lobby.peer = peer;
    peer.on('open', function () { setLobbyStatus('Ожидание соперника…'); });
    peer.on('connection', function (conn) { attachConn(conn); });
    peer.on('disconnected', function () { try { peer.reconnect(); } catch (e) {} });
    peer.on('error', function (err) {
      if (err && err.type === 'unavailable-id' && attempt < 3) {
        var next = genLobbyCode();
        lobby.code = next;
        updateLobbyCard();
        try { peer.destroy(); } catch (e) {}
        createHostPeer(next, attempt + 1);
      } else {
        setLobbyStatus('Ошибка соединения');
        toast('Не удалось создать лобби');
      }
    });
  }

  function createGuestPeer(code) {
    var peer = makePeer(null);
    if (!peer) { toast('Не удалось запустить онлайн-игру'); return; }
    lobby.peer = peer;
    peer.on('open', function () {
      var conn = peer.connect(peerIdFor(code), { reliable: true });
      attachConn(conn);
    });
    peer.on('error', function (err) {
      if (err && err.type === 'peer-unavailable') {
        setLobbyStatus('Лобби не найдено');
        toast('Лобби не найдено. Проверьте код');
      } else {
        setLobbyStatus('Ошибка соединения');
      }
    });
  }

  function joinLobby(code, role) {
    leaveLobby(true);
    lobby.code = code;
    lobby.role = role;
    lobby.ready = role === 'host';
    lobby.linked = false;
    startGame({ mode: 'online', color: role === 'host' ? 'w' : 'b', level: 2 });
    updateLobbyCard();
    var relayUrl = resolveRelayUrl();
    if (relayUrl) {
      setLobbyStatus(role === 'host' ? 'Ожидание соперника…' : 'Подключение…');
      var relay = makeRelayConn(code, role, relayUrl);
      if (!relay) { toast('Не удалось подключиться к серверу лобби'); return; }
      attachConn(relay);
      if (role === 'guest') startHelloLoop();
      if (role === 'host') toast('Лобби ' + code + ' создано. Поделитесь кодом');
    } else if (typeof mqtt !== 'undefined') {
      setLobbyStatus(role === 'host' ? 'Ожидание соперника…' : 'Подключение…');
      var mconn = makeMqttConn(code, role);
      if (!mconn) { toast('Не удалось подключиться к онлайн-сервису'); return; }
      attachConn(mconn);
      if (role === 'guest') startHelloLoop();
      if (role === 'host') toast('Лобби ' + code + ' создано. Поделитесь кодом');
    } else if (role === 'guest') {
      setLobbyStatus('Подключение…');
      createGuestPeer(code);
      startHelloLoop();
    } else {
      setLobbyStatus('Создание лобби…');
      createHostPeer(code, 0);
      toast('Лобби ' + code + ' создано. Поделитесь кодом');
    }
  }

  function createLobby() {
    joinLobby(genLobbyCode(), 'host');
  }

  function joinLobbyFromInput() {
    var v = (el.lobbyInput.value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (v.length < 4) { toast('Введите код лобби'); return; }
    joinLobby(v, 'guest');
  }

  function lobbyShareLink() {
    return window.location.origin + window.location.pathname + '?lobby=' + lobby.code;
  }

  function copyLobbyCode() {
    if (!lobby.code) return;
    var link = lobbyShareLink();
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(link).then(function () { toast('Ссылка на лобби скопирована'); }, function () { toast('Код лобби: ' + lobby.code); });
    } else {
      toast('Код лобби: ' + lobby.code);
    }
  }

  /* ---------------- модалки ---------------- */
  function openModal(m) {
    m.classList.add('open');
    m.setAttribute('aria-hidden', 'false');
  }
  function closeModals() {
    game.pendingPromo = null;
    var mods = [el.modalNew, el.modalPromo];
    for (var i = 0; i < mods.length; i++) {
      mods[i].classList.remove('open');
      mods[i].setAttribute('aria-hidden', 'true');
    }
  }
  function setupSeg(container, cb) {
    container.addEventListener('click', function (e) {
      var btn = e.target.closest('.seg-btn');
      if (!btn) return;
      var btns = container.querySelectorAll('.seg-btn');
      for (var i = 0; i < btns.length; i++) btns[i].classList.toggle('active', btns[i] === btn);
      cb(btn.dataset.value);
    });
  }
  function syncSeg(container, value) {
    var btns = container.querySelectorAll('.seg-btn');
    for (var i = 0; i < btns.length; i++) btns[i].classList.toggle('active', btns[i].dataset.value === value);
  }
  function updateDraftFields() {
    var local = draft.mode === 'local';
    var lobbyMode = draft.mode === 'lobby';
    el.fieldColor.style.display = (local || lobbyMode) ? 'none' : '';
    el.fieldLevel.style.display = (local || lobbyMode) ? 'none' : '';
    if (el.fieldLobby) el.fieldLobby.style.display = lobbyMode ? '' : 'none';
    if (el.btnStartGame) el.btnStartGame.style.display = lobbyMode ? 'none' : '';
  }
  function openNewGame() {
    var baseMode = prefs.mode === 'online' ? 'ai' : prefs.mode;
    draft = { mode: baseMode, color: prefs.color, level: prefs.level };
    syncSeg(el.optMode, draft.mode);
    syncSeg(el.optColor, draft.color);
    syncSeg(el.optLevel, String(draft.level));
    updateDraftFields();
    openModal(el.modalNew);
  }

  /* ---------------- ИИ ---------------- */
  var aiWorker = null;

  function initWorker() {
    if (typeof Worker === 'undefined') return;
    try {
      aiWorker = new Worker('worker.js');
      aiWorker.onmessage = function (e) {
        var d = e.data || {};
        handleAiMove(d.id, d.move);
      };
      aiWorker.onerror = function () {
        aiWorker = null;
      };
    } catch (e) {
      aiWorker = null;
    }
  }

  function handleAiMove(id, mv) {
    if (id !== game.token) return;
    game.thinking = false;
    if (!mv) { render(); return; }
    var cands = E.legalMoves(game.state).filter(function (m) {
      return m.from === mv.from && m.to === mv.to && (m.promo || null) === (mv.promo || null);
    });
    if (!cands.length) { render(); return; }
    commitMove(cands[0]);
  }

  function requestAi() {
    var fen = E.toFen(game.state);
    var id = ++game.token;
    game.thinking = true;
    render();
    if (aiWorker) {
      try {
        aiWorker.postMessage({ fen: fen, level: game.level, id: id });
        return;
      } catch (e) {
        aiWorker = null;
      }
    }
    setTimeout(function () {
      if (id !== game.token) return;
      var mv = null;
      try { mv = E.findBestMove(E.parseFen(fen), game.level); } catch (err) { mv = null; }
      handleAiMove(id, mv);
    }, 40);
  }

  function maybeAiMove() {
    if (game.mode !== 'ai' || game.result || game.thinking || !isLive()) return;
    if (game.state.turn === game.playerColor) return;
    requestAi();
  }

  /* ---------------- указатель ---------------- */
  function squareFromPoint(x, y) {
    var r = el.board.getBoundingClientRect();
    var cx = x - r.left, cy = y - r.top;
    if (cx < 0 || cy < 0 || cx > r.width || cy > r.height) return null;
    var col = Math.max(0, Math.min(7, Math.floor(cx / (r.width / 8))));
    var row = Math.max(0, Math.min(7, Math.floor(cy / (r.height / 8))));
    var p = row * 8 + col;
    return game.flipped ? 63 - p : p;
  }

  function positionGhost(x, y) {
    drag.ghost.style.left = x + 'px';
    drag.ghost.style.top = y + 'px';
  }

  function startDrag(idx, e) {
    var span = el.pieces.querySelector('[data-sq="' + idx + '"]');
    var rect = el.board.getBoundingClientRect();
    var size = rect.width / 8;
    var ghost = document.createElement('div');
    ghost.className = 'drag-ghost';
    ghost.style.width = size + 'px';
    ghost.style.height = size + 'px';
    if (span) ghost.innerHTML = span.innerHTML;
    document.body.appendChild(ghost);
    drag = { idx: idx, ghost: ghost, x: e.clientX, y: e.clientY, moved: false };
    positionGhost(e.clientX, e.clientY);
    if (span) span.style.opacity = '.35';
  }

  function onBoardDown(e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    Sound.unlock();
    if (!isLive()) {
      setView(game.snapshots.length - 1);
      return;
    }
    var idx = squareFromPoint(e.clientX, e.clientY);
    if (idx === null) return;
    if (!canPlay()) return;
    if (game.selected !== null) {
      if (game.selected === idx) { clearSelection(); return; }
      if (isTarget(idx)) { attemptMove(game.selected, idx); return; }
    }
    var p = game.state.board[idx];
    if (p && colorOf(p) === game.state.turn) {
      selectSquare(idx);
      startDrag(idx, e);
    } else {
      clearSelection();
    }
  }

  function onPointerMove(e) {
    if (!drag) return;
    if (Math.abs(e.clientX - drag.x) > 3 || Math.abs(e.clientY - drag.y) > 3) drag.moved = true;
    positionGhost(e.clientX, e.clientY);
  }

  function onPointerUp(e) {
    if (!drag) return;
    var d = drag;
    drag = null;
    d.ghost.remove();
    var span = el.pieces.querySelector('[data-sq="' + d.idx + '"]');
    if (span) span.style.opacity = '';
    var idx = squareFromPoint(e.clientX, e.clientY);
    if (idx !== null && idx !== d.idx && isTarget(idx)) {
      attemptMove(d.idx, idx);
      return;
    }
    if (d.moved && idx !== null && idx !== d.idx) clearSelection();
  }

  /* ---------------- клавиши ---------------- */
  function onKeyDown(e) {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    var tag = (e.target && e.target.tagName) || '';
    if (/INPUT|TEXTAREA|SELECT/.test(tag)) return;
    var k = e.key;
    if (k === 'ArrowLeft') { e.preventDefault(); setView(game.view - 1); }
    else if (k === 'ArrowRight') { e.preventDefault(); setView(game.view + 1); }
    else if (k === 'Home') { e.preventDefault(); setView(0); }
    else if (k === 'End') { e.preventDefault(); setView(game.snapshots.length - 1); }
    else if (k === 'f' || k === 'F' || k === 'а' || k === 'А') flipBoard();
    else if (k === 'u' || k === 'U' || k === 'г' || k === 'Г') undo();
    else if (k === 'Escape') { closeModals(); render(); }
  }

  function toggleSound() {
    game.sound = !game.sound;
    prefs.sound = game.sound;
    savePrefs();
    Sound.unlock();
    if (game.sound) Sound.play('start');
    updateButtons();
  }

  /* ---------------- события ---------------- */
  function bindEvents() {
    el.btnNewGame.addEventListener('click', openNewGame);
    el.btnCancelNew.addEventListener('click', closeModals);
    el.btnStartGame.addEventListener('click', function () {
      if (draft.mode === 'lobby') return;
      startGame({ mode: draft.mode, color: draft.color, level: draft.level });
    });
    if (el.btnCreateLobby) el.btnCreateLobby.addEventListener('click', createLobby);
    if (el.btnJoinLobby) el.btnJoinLobby.addEventListener('click', joinLobbyFromInput);
    if (el.lobbyInput) el.lobbyInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); joinLobbyFromInput(); }
    });
    if (el.btnCopyLobby) el.btnCopyLobby.addEventListener('click', copyLobbyCode);
    if (el.btnLeaveLobby) el.btnLeaveLobby.addEventListener('click', function () {
      leaveLobby();
      startGame({ mode: 'ai', color: 'w', level: prefs.level });
    });
    el.btnSound.addEventListener('click', toggleSound);
    el.btnUndo.addEventListener('click', undo);
    el.btnFlip.addEventListener('click', flipBoard);
    el.btnPgn.addEventListener('click', copyPgn);

    el.btnStart.addEventListener('click', function () { setView(0); });
    el.btnPrev.addEventListener('click', function () { setView(game.view - 1); });
    el.btnNext.addEventListener('click', function () { setView(game.view + 1); });
    el.btnLive.addEventListener('click', function () { setView(game.snapshots.length - 1); });

    el.btnReview.addEventListener('click', function () {
      game.overlayDismissed = true;
      renderOverlay();
    });
    el.btnRematch.addEventListener('click', function () {
      startGame({ mode: game.mode, color: game.mode === 'local' ? 'w' : game.playerColor, level: game.level });
    });

    el.btnCancelPromo.addEventListener('click', function () {
      closeModals();
      render();
    });

    el.moves.addEventListener('click', function (e) {
      var b = e.target.closest('.mv');
      if (!b) return;
      setView(parseInt(b.dataset.ply, 10));
    });

    el.promoGrid.addEventListener('click', function (e) {
      var b = e.target.closest('.promo-btn');
      if (!b || !game.pendingPromo) return;
      var from = game.pendingPromo.from, to = game.pendingPromo.to, promo = b.dataset.promo;
      var move = legalFromTo(from, to).filter(function (m) { return m.promo === promo; })[0];
      game.pendingPromo = null;
      closeModals();
      if (move) commitMove(move);
      else render();
    });

    setupSeg(el.optMode, function (v) { draft.mode = v; updateDraftFields(); });
    setupSeg(el.optColor, function (v) { draft.color = v; });
    setupSeg(el.optLevel, function (v) { draft.level = parseInt(v, 10); });

    [el.modalNew, el.modalPromo].forEach(function (m) {
      m.addEventListener('mousedown', function (e) {
        if (e.target === m) { closeModals(); render(); }
      });
    });

    el.board.addEventListener('pointerdown', onBoardDown);
    document.addEventListener('pointermove', onPointerMove);
    document.addEventListener('pointerup', onPointerUp);
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerdown', function () { Sound.unlock(); }, true);
    window.addEventListener('beforeunload', function () {
      if (lobby.conn) { try { lobby.conn.send({ type: 'leave' }); } catch (e) {} }
    });
  }

  /* ---------------- старт ---------------- */
  function boot() {
    initWorker();
    bindEvents();
    updateButtons();
    var joinMatch = /[?&]lobby=([A-Za-z0-9]+)/.exec(window.location.search);
    if (joinMatch) {
      joinLobby(joinMatch[1].toUpperCase(), 'guest');
    } else {
      startGame({ mode: prefs.mode, color: prefs.color, level: prefs.level });
    }
    if (!prefs.seenIntro) {
      setTimeout(function () {
        toast('Перетащите фигуру или нажмите на две клетки');
        prefs.seenIntro = true;
        savePrefs();
      }, 1500);
    }
  }

  window.__gambit = {
    game: game, render: render, startGame: startGame, commitMove: commitMove,
    attemptMove: attemptMove, selectSquare: selectSquare, setView: setView,
    undo: undo, flipBoard: flipBoard, maybeAiMove: maybeAiMove
  };

  boot();
})();

