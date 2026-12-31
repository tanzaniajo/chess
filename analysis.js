(() => {
  const { Chess } = ChessRules, { CLASSES, BAD } = Review;
  const $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  const START = new Chess().fen();
  const SAMPLE = `[White "Paul Morphy"]\n[Black "Duke Karl / Count Isouard"]\n[Event "Paris Opera"]\n[Date "1858.??.??"]\n[Result "1-0"]\n\n1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6 7. Qb3 Qe7 8. Nc3 c6 9. Bg5 b5 10. Nxb5 cxb5 11. Bxb5+ Nbd7 12. O-O-O Rd8 13. Rxd7 Rxd7 14. Rd1 Qe6 15. Bxd7+ Nxd7 16. Qb8+ Nxb8 17. Rd8# 1-0`;
  const KEY = 'chess-review-v1';
  // Published pages on claude.ai cannot call other sites, so username search is only offered elsewhere.
  if (window.claude || /claude/.test(location.hostname)) $('online').hidden = true;

  const cfg = { depth: 15, lines: 3, live: 22, engine: true, arrows: true, user: '', site: 'chesscom', draft: '' };
  let root, cur, headers = {}, official = null, imported = false, flipped = false, tab = 'report';
  let selected = null, retry = null, explained = null, left = null, reviewing = null, liveError = '', saveTimer;
  const live = new Engine(), pool = [];

  /* ---------- move tree ---------- */
  const bookHash = s => {
    let a = 0xdeadbeef, b = 0x41c6ce57;
    for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
  };
  function makeNode(chess, parent, move) {
    const fen = chess.fen(), legal = chess.moves().length;
    const n = { fen, legal, parent, kids: [], check: chess.isCheck(), color: move?.color, san: move?.san, uci: move?.lan, captured: move?.captured,
      num: parent ? +parent.fen.split(' ')[5] : 0 };
    const at = OPENING_POSITIONS[bookHash(fen.split(' ').slice(0, 2).join(' '))];
    n.book = parent ? at !== undefined && (parent.book || !!parent.parent && parent.parent.book) : at !== undefined || fen === START;
    n.opening = at >= 0 ? OPENING_NAMES[at] : parent?.opening;
    const draw = chess.isStalemate() || chess.isInsufficientMaterial();
    if (chess.isCheckmate()) n.ev = { depth: 99, lines: [{ mate: move?.color === 'b' ? -1 : 1, over: true, pv: [] }] };
    else if (draw) n.ev = { depth: 99, lines: [{ cp: 0, over: true, pv: [] }] };
    n.over = !!n.ev;
    return n;
  }
  function addMove(node, spec) {
    const chess = new Chess(node.fen);
    const m = chess.move(typeof spec === 'string' && /^[a-h][1-8][a-h][1-8][nbrq]?$/.test(spec)
      ? { from: spec.slice(0, 2), to: spec.slice(2, 4), promotion: spec[4] } : spec);
    const had = node.kids.find(k => k.uci === m.lan);
    if (had) return had;
    const n = makeNode(chess, node, m);
    node.kids.push(n);
    return n;
  }
  // The game being reviewed: the imported moves, or the first line played on an empty board.
  function mainLine() {
    const out = [root];
    for (let n = root; (n = n.kids.find(k => k.game) || (!imported && n.kids[0]));) out.push(n);
    return out;
  }
  const isReviewed = line => line.length > 1 && line.every(n => n.rev);

  /* ---------- reading PGN and FEN ---------- */
  function checkedChess(fen) {
    const f = fen.trim().split(/\s+/);
    const chess = new Chess([f[0], f[1] || 'w', f[2] || '-', f[3] || '-', f[4] || '0', f[5] || '1'].join(' '));
    const other = chess.turn() === 'w' ? 'b' : 'w';
    const king = chess.board().flat().find(p => p && p.type === 'k' && p.color === other);
    if (chess.isAttacked(king.square, chess.turn())) throw new Error('the side that just moved is still in check');
    return chess;
  }
  function parsePgn(text) {
    const tags = {};
    let body = text.replace(/^\uFEFF/, '').replace(/\[(\w+)\s+"((?:[^"\\]|\\.)*)"\]/g, (_, k, v) => (tags[k] = v.replace(/\\(.)/g, '$1'), ''));
    body = body.replace(/\{[^}]*\}/g, ' ').replace(/;.*$/gm, ' ');
    for (let was; was !== body;) { was = body; body = body.replace(/\([^()]*\)/g, ' '); }
    const moves = body.replace(/\$\d+/g, ' ').replace(/\d+\s*\.(\s*\.\.)?|…/g, ' ').replace(/\be\.p\.?/g, ' ')
      .split(/\s+/).filter(t => t && !/^(1-0|0-1|1\/2-1\/2|\*|[.!?]+)$/.test(t)).map(t => t.replace(/[!?]+$/, '').replace(/0/g, 'O'));
    return { tags, moves };
  }
  function loadText(text) {
    text = text.trim();
    if (/^([pnbrqkPNBRQK1-8]+\/){7}[pnbrqkPNBRQK1-8]+(\s|$)/.test(text)) {
      let chess;
      try { chess = checkedChess(text); } catch (e) { throw new Error('That FEN is not a valid position: ' + e.message.replace(/^Invalid FEN: /, '') + '.'); }
      setGame(chess, {}, []);
      return;
    }
    const { tags, moves } = parsePgn(text);
    if (tags.Variant && !/^(standard|chess|from position)$/i.test(tags.Variant)) throw new Error(`This is a ${tags.Variant} game. Only standard chess can be reviewed.`);
    if (!moves.length && !tags.FEN) throw new Error('No moves found. Paste a full PGN, a list of moves, or a FEN.');
    let chess;
    try { chess = tags.FEN ? checkedChess(tags.FEN) : new Chess(); } catch (e) { throw new Error("This game's starting position is not valid: " + e.message + '.'); }
    setGame(chess, tags, moves);
  }
  function setGame(chess, tags, moves) {
    const r = makeNode(chess, null);
    let n = r;
    for (const m of moves) {
      try { n = addMove(n, m); } catch { throw new Error(`Could not read the move “${m}” after ${n.san ? moveNo(n) + n.san : 'the starting position'}.`); }
      n.game = true;
    }
    cancelReview();
    root = r; cur = r; headers = tags; official = null; imported = moves.length > 0; retry = selected = explained = left = null;
    const me = cfg.user.toLowerCase();
    flipped = !!me && (tags.Black || '').toLowerCase() === me;
  }

  /* ---------- live engine ---------- */
  const isBetter = (a, b) => !b || a.depth > b.depth || (a.depth >= 12 && a.lines.length > b.lines.length);
  function runLive() {
    const node = cur;
    if (!cfg.engine || reviewing || node.over) return live.stop();
    if (node.ev && node.ev.depth >= cfg.live && node.ev.lines.length >= Math.min(cfg.lines, node.legal)) return live.stop();
    live.analyse(node.fen, { depth: cfg.live, lines: cfg.lines, legal: node.legal, onInfo: ev => {
      if (!isBetter(ev, node.ev)) return;
      node.ev = ev;
      if (node === cur) liveDraw();
    } }).then(ev => { if (ev && node === cur) { render(); save(); } }, engineFailed);
  }
  let drawQueued = false;
  function liveDraw() {
    if (drawQueued) return;
    drawQueued = true;
    setTimeout(() => { drawQueued = false; renderEval(); renderLines(); renderArrows(); renderCoach(); renderBadge(); }, 120);
  }
  function engineFailed(e) { liveError = 'Engine could not start: ' + e.message; cancelReview(); render(); }

  /* ---------- full review ---------- */
  function cancelReview() { if (reviewing) { reviewing.cancelled = true; pool.forEach(e => e.stop()); reviewing = null; } }
  async function review() {
    cancelReview();
    const line = mainLine();
    if (line.length < 2) return;
    if (!imported) { line.slice(1).forEach(n => n.game = true); imported = true; }
    live.stop();
    const run = reviewing = { done: 0, total: line.length, cancelled: false };
    line.forEach(n => { n.rev = null; });
    render();
    const queue = line.slice(), workers = Math.max(1, Math.min(matchMedia('(max-width: 860px)').matches ? 3 : 4, (navigator.hardwareConcurrency || 2) - 1));
    while (pool.length < workers) pool.push(new Engine());
    const depth = cfg.depth;
    try {
      await Promise.all(pool.slice(0, workers).map(async engine => {
        for (let n; !run.cancelled && (n = queue.shift());) {
          const ev = n.over ? n.ev : await engine.analyse(n.fen, { depth, lines: 2, legal: n.legal });
          if (run.cancelled || !ev) return;
          n.rev = ev;
          if (isBetter(ev, n.ev)) n.ev = ev;
          run.done++;
          render();
        }
      }));
    } catch (e) { if (!run.cancelled) engineFailed(e); return; }
    if (run.cancelled) return;
    Review.reconcile(line);
    reviewing = null;
    render(); save(); runLive();
  }

  /* ---------- drawing ---------- */
  const icon = c => `<svg class="ic" viewBox="0 0 18 18" aria-hidden="true"><circle cx="9" cy="9" r="9" fill="${CLASSES[c][2]}"/><g class="sh" transform="translate(0 .5)">${CLASSES[c][1]}</g>${CLASSES[c][1]}</svg>`;
  const moveNo = n => n.num + (n.color === 'w' ? '. ' : '… ');
  const xy = sq => { const f = sq.charCodeAt(0) - 97, r = 8 - sq[1]; return flipped ? [7 - f, 7 - r] : [f, r]; };
  const sqAt = (x, y) => String.fromCharCode(97 + (flipped ? 7 - x : x)) + (flipped ? y + 1 : 8 - y);
  const hidden = () => retry && cur === retry;

  function render() { renderBoard(); renderEval(); renderPlayers(); renderGraph(); renderReport(); renderMoves(); renderCoach(); renderLines(); renderTabs(); }

  function renderBoard() {
    const last = cur.uci ? [cur.uci.slice(0, 2), cur.uci.slice(2, 4)] : [];
    const cls = Review.classify(cur);
    const tint = cls ? CLASSES[cls][2] + '99' : '#f5f68299';
    const targets = selected ? new Chess(cur.fen).moves({ square: selected, verbose: true }) : [];
    let s = '', p = '';
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
      const sq = sqAt(x, y), t = targets.find(m => m.to === sq);
      const hl = sq === selected ? '#f5f682b0' : last.includes(sq) ? tint : '';
      s += `<div class="sq${(x + y) % 2 ? '' : ' l'}${t ? ' t' + (t.captured ? ' x' : '') : ''}"${hl ? ` style="--hl:${hl}"` : ''}>` +
        (x ? '' : `<i class="r">${sq[1]}</i>`) + (y < 7 ? '' : `<i class="f">${sq[0]}</i>`) + '</div>';
    }
    for (const q of new Chess(cur.fen).board().flat()) if (q) {
      const [x, y] = xy(q.square);
      p += `<div class="pc ${q.color}${q.type}" data-sq="${q.square}" style="left:${x * 12.5}%;top:${y * 12.5}%"></div>`;
    }
    $('squares').innerHTML = s; $('pieces').innerHTML = p;
    $('board').setAttribute('aria-label', 'Chess board. ' + (cur.san ? 'Last move ' + moveNo(cur) + cur.san + '. ' : '') + 'Position ' + cur.fen);
    $('promo').hidden = true;
    renderBadge(); renderArrows();
  }
  function renderBadge() {
    const cls = Review.classify(cur), b = $('badge');
    b.hidden = !cls;
    if (!cls) return;
    const [x, y] = xy(cur.uci.slice(2, 4));
    b.innerHTML = icon(cls);
    b.style.left = Math.min(98, (x + .92) * 12.5) + '%'; b.style.top = Math.max(2, (y + .08) * 12.5) + '%';
  }
  function renderArrows() {
    const best = cfg.arrows && cfg.engine && !hidden() && cur.ev?.lines[0].pv[0];
    if (!best) { $('arrows').innerHTML = ''; return; }
    const [a, b] = [xy(best.slice(0, 2)), xy(best.slice(2, 4))].map(p => p.map(v => v + .5));
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]), ang = Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI;
    $('arrows').innerHTML = `<path transform="translate(${a}) rotate(${ang})" fill="#f0a52b" d="M.3-.1H${len - .38}V-.27L${len} 0 ${len - .38} .27V.1H.3z"/>`;
  }
  function renderEval() {
    let ev = hidden() ? null : cur.ev;
    const s = ev?.lines[0], w = s ? (s.mate !== undefined ? (s.mate > 0 ? 100 : 0) : Review.winPct(s)) : 50;
    $('evalbar').classList.toggle('flip', flipped);
    $('evalfill').style.transform = `scaleY(${w / 100})`;
    const t = $('evaltext'), white = w >= 50;
    t.textContent = !s ? '' : s.mate !== undefined ? Review.scoreText(s).replace('-M', 'M') : Math.abs(s.cp / 100).toFixed(1);
    t.style.color = white ? '#333' : '#fff';
    t.style.bottom = white !== flipped ? '4px' : ''; t.style.top = white !== flipped ? '' : '4px';
    $('evalbar').setAttribute('aria-label', 'Evaluation ' + (s ? Review.scoreText(s) : 'not available'));
  }
  function renderPlayers() {
    const line = mainLine(), acc = official || (isReviewed(line) ? Review.accuracy(line) : {});
    let mat = 0;
    for (const p of new Chess(cur.fen).board().flat()) if (p && p.type !== 'k') mat += Review.VAL[p.type] * (p.color === 'w' ? 1 : -1);
    for (const [id, c] of [['p-top', flipped ? 'w' : 'b'], ['p-bot', flipped ? 'b' : 'w']]) {
      const side = c === 'w' ? 'White' : 'Black', up = c === 'w' ? mat : -mat, elo = headers[side + 'Elo'];
      $(id).innerHTML = `<span class="dot" style="background:${c === 'w' ? '#fff' : '#111'}"></span><span class="name">${esc(headers[side] || side)}</span>` +
        `<small>${/^\d+$/.test(elo) ? '(' + elo + ') ' : ''}${up > 0 ? '+' + up : ''}</small>` + (acc[c] != null ? `<span class="acc" title="Accuracy">${acc[c].toFixed(1)}</span>` : '');
    }
  }
  function renderGraph() {
    const svg = $('graph'), W = svg.clientWidth, H = svg.clientHeight, line = mainLine();
    if (!W) return;
    const X = i => line.length < 2 ? 0 : i / (line.length - 1) * (W - 12) + 6, Y = n => H - Review.winPct(Review.evalOf(n).lines[0]) / 100 * (H - 12) - 6;
    const pts = line.map((n, i) => [n, i]).filter(([n]) => Review.evalOf(n));
    let g = '';
    if (pts.length > 1) {
      const d = pts.map(([n, i]) => X(i).toFixed(1) + ' ' + Y(n).toFixed(1));
      g += `<path fill="#fff" d="M0 ${H}V${Y(pts[0][0]).toFixed(1)}L${d.join('L')}H${pts.at(-1)[1] === line.length - 1 ? W : X(pts.at(-1)[1]).toFixed(1)}V${H}z"/>`;
    }
    g += `<path stroke="#8a8782" d="M0 ${H / 2}H${W}"/>`;
    const at = line.indexOf(cur);
    if (at >= 0) g += `<path stroke="#81b64c" stroke-width="2" d="M${X(at)} 0V${H}"/>`;
    for (const [n, i] of pts) { const c = Review.classify(n); if (['brilliant', 'great', 'miss', 'mistake', 'blunder'].includes(c)) g += `<circle cx="${X(i)}" cy="${Y(n)}" r="4.5" stroke="#262522" fill="${CLASSES[c][2]}"/>`; }
    svg.innerHTML = g;
  }
  const num = v => v == null ? '–' : v.toFixed(1);
  function renderReport() {
    const line = mainLine(), done = isReviewed(line);
    $('progress').hidden = !reviewing;
    if (reviewing) {
      $('progfill').style.width = reviewing.done / reviewing.total * 100 + '%';
      $('progtext').textContent = reviewing.done ? `Checked ${reviewing.done} of ${reviewing.total} positions` : 'Starting the engine…';
    }
    $('b-review').textContent = reviewing ? 'Stop' : done ? 'Review again' : 'Review game';
    $('b-review').disabled = line.length < 2;
    let h = '';
    if (liveError) h = `<p>${esc(liveError)}</p>`;
    else if (line.length < 2) h = '<p class="note">No moves yet. Play some on the board or load a game, then review it.</p>';
    else if (done) {
      const acc = Review.accuracy(line), n = {};
      line.slice(1).forEach(m => { const c = Review.classify(m); (n[c] ||= { w: 0, b: 0 })[m.color]++; });
      const cell = (c, s) => `<td>${n[c]?.[s] ? `<button data-cls="${c}" data-side="${s}" style="color:${CLASSES[c][2]}" aria-label="Next ${CLASSES[c][0]} move by ${s === 'w' ? 'White' : 'Black'}">${n[c][s]}</button>` : '0'}</td>`;
      h = `<table><col><col><col><tr><th></th><th>${esc(headers.White || 'White')}</th><th>${esc(headers.Black || 'Black')}</th></tr>
        <tr class="accs"><td>${official ? 'Chess.com accuracy' : 'Accuracy'}</td>${['w', 'b'].map(s => `<td><span>${num((official || acc)[s])}</span></td>`).join('')}</tr>` +
        (official ? `<tr><td>Accuracy here</td><td>${num(acc.w)}</td><td>${num(acc.b)}</td></tr>` : '') +
        acc.phases.map(p => `<tr class="phase"><td>${p.name}</td><td>${num(p.w)}</td><td>${num(p.b)}</td></tr>`).join('') +
        Object.keys(CLASSES).filter(c => c !== 'forced' || n[c]).map(c => `<tr><td><span class="cls">${icon(c)}${CLASSES[c][0]}</span></td>${cell(c, 'w')}${cell(c, 'b')}</tr>`).join('') + '</table>';
    } else if (!reviewing) h = '<p class="note">This game has not been reviewed yet.</p>';
    $('report').innerHTML = h;
  }
  let ids = [];
  function moveButton(n, withNo) {
    const c = Review.classify(n);
    return `<button data-n="${ids.push(n) - 1}"${n === cur ? ' class="on" aria-current="true"' : ''}>${c && (!n.game || !['best', 'excellent', 'good', 'forced'].includes(c)) ? icon(c) : ''}${withNo ? moveNo(n) : ''}${n.san}</button>`;
  }
  function variation(n, first = true) {
    let h = moveButton(n, first || n.color === 'w');
    const [next, ...alts] = n.kids;
    if (alts.length) h += alts.map(a => ' (' + variation(a) + ') ').join('');
    return h + (next ? variation(next, alts.length > 0) : '');
  }
  function renderMoves() {
    ids = [];
    const line = mainLine();
    let h = '';
    for (let i = 1; i < line.length; i++) {
      const n = line[i], alts = line[i - 1].kids.filter(k => k !== n);
      if (n.color === 'w' || i === 1 || h.endsWith('</div>')) h += `<span>${n.num}.</span>` + (n.color === 'b' ? '<span>…</span>' : '');
      h += moveButton(n);
      if (alts.length) h += (n.color === 'w' ? '<span></span>' : '') + alts.map(a => `<div class="var">${variation(a)}</div>`).join('');
    }
    const tail = line.at(-1).kids;
    if (tail.length) h += (line.at(-1).color === 'w' ? '<span></span>' : '') + tail.map(a => `<div class="var">${variation(a)}</div>`).join('');
    const box = $('moves');
    box.innerHTML = h || '<p>Move the pieces to start analyzing.</p>';
    const on = box.querySelector('.on');
    if (on) { const a = on.getBoundingClientRect(), b = box.getBoundingClientRect(); if (a.top < b.top || a.bottom > b.bottom) box.scrollTop += a.top - b.top - box.clientHeight / 2; }
    $('opening').textContent = cur.opening || '';
    $('b-del').hidden = !cur.parent || !!cur.game;
  }
  // Rocky is a rook whose eyes, brows and mouth follow the grade of the move.
  function drawFace(mood) {
    const M = {
      happy: ['M20 27l8-2M44 27l-8-2', '<path d="M24 40q8 9 16 0z" fill="#7a2e2e"/>', 3],
      calm: ['M20 26h8M36 26h8', '<path d="M26 42q6 3 12 0"/>', 3],
      worried: ['M20 27l8-3M44 27l-8-3', '<path d="M26 44q6-5 12 0"/>', 3],
      shocked: ['M19 22l8-2M45 22l-8-2', '<ellipse cx="32" cy="44" rx="5" ry="6" fill="#7a2e2e"/>', 4.5],
    }[mood];
    $('face').innerHTML = `<g stroke="#262421" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" fill="none">
      <path fill="#f4efe4" d="M10 6h9v6h8V6h10v6h8V6h9v13l-5 4v26l6 4v6H9v-6l6-4V23l-5-4z"/><path d="M15 23h34M15 49h34" stroke-width="1.5" opacity=".35"/><path d="${M[0]}"/>${M[1]}
      <g fill="#262421" stroke="none"><circle cx="24" cy="33" r="${M[2]}"/><circle cx="40" cy="33" r="${M[2]}"/></g><g fill="#fff" stroke="none"><circle cx="25" cy="32" r="1.1"/><circle cx="41" cy="32" r="1.1"/></g></g>`;
  }
  const MOOD = { brilliant: 'happy', great: 'happy', best: 'happy', excellent: 'happy', inaccuracy: 'worried', mistake: 'worried', miss: 'shocked', blunder: 'shocked' };
  function renderCoach() {
    const c = Review.classify(cur), el = $('coach');
    drawFace(hidden() ? 'calm' : MOOD[c] || 'calm');
    let h;
    if (hidden()) h = `<p><b>Find a better move for ${cur.fen.split(' ')[1] === 'w' ? 'White' : 'Black'}.</b> Play it on the board.</p><div class="row"><button data-act="reveal">Show answer</button></div>`;
    else if (!cur.parent) h = '<p>Step through the game, or move any piece to try your own ideas.</p>' + (nextKey() ? '<div class="row"><button data-act="key">First key move</button></div>' : '');
    else {
      const ev = Review.evalOf(cur);
      h = `<div class="head">${c ? icon(c) : ''}<span>${moveNo(cur)}${cur.san}${c ? ' · ' + CLASSES[c][0] : ''}</span>${ev ? `<span class="ev">${Review.scoreText(ev.lines[0])}</span>` : ''}</div>`;
      // Shown after "Show best move" or a successful retry: the better move beside the one played.
      const played = !cur.game && cur.parent.kids.find(k => k.game), found = played && BAD.includes(Review.classify(played)) && ['brilliant', 'great', 'best'].includes(c);
      const text = found ? `This was the move! ${cur.san} instead of ${played.san}. See the difference?` : c ? `${Review.quip(cur)} ${Review.comment(cur)}` : Review.comment(cur);
      h += `<p>${esc(text || (cfg.engine ? 'Evaluating this move…' : 'Turn the engine on to grade this move.'))}</p>`;
      const b = (BAD.includes(c) ? '<button class="primary" data-act="best">Show best move</button><button data-act="retry">Retry</button>' : '') + (cur.game && nextKey() ? '<button data-act="key">Next key move</button>' : '') +
        (!cur.game && imported ? '<button data-act="back">Back to game</button>' : '');
      const more = explained === cur && Review.explain(cur);
      if (more) h += `<div class="explain">${more.map((s, i) => `<h3>${s.title}</h3><p>${esc(s.text)}</p>` + (s.steps?.length ? `<div class="steps">${s.steps.map((m, k) => `<button data-s="${i}" data-k="${k}">${m.text}</button>`).join('')}</div>` : '')).join('')}</div>`;
      const ex = c ? `<button data-act="explain" aria-expanded="${!!more}">${more ? 'Hide explanation' : 'Explain'}</button>` : '';
      if (b || ex) h += `<div class="row">${ex}${b}</div>`;
    }
    if (el.dataset.h !== h && !el.matches(':active')) { el.dataset.h = h; el.innerHTML = h; }
  }
  function nextKey() {
    const line = mainLine();
    return line.slice(line.indexOf(cur) + 1).find(n => ['brilliant', 'great', 'miss', 'mistake', 'blunder'].includes(Review.classify(n)));
  }
  function renderLines() {
    const ev = hidden() ? null : cur.ev;
    $('engeval').textContent = ev ? Review.scoreText(ev.lines[0]) : '–';
    $('engstat').textContent = liveError || (cur.over ? 'Game over' : reviewing ? 'Reviewing the game' : !cfg.engine ? 'Engine off' : ev ? `Stockfish 18 lite, depth ${ev.depth}` : 'Thinking…');
    let h = '';
    if (ev && !cur.over && cfg.engine) for (const [i, l] of ev.lines.slice(0, cfg.lines).entries()) {
      const chess = new Chess(cur.fen);
      h += `<div class="pv"><b class="${(l.mate ?? l.cp) < 0 ? 'neg' : ''}">${Review.scoreText(l)}</b>`;
      l.pv.slice(0, 9).every((u, k) => {
        const no = chess.moveNumber(), w = chess.turn() === 'w';
        try { h += `<button data-line="${i}" data-k="${k}">${w ? no + '. ' : k ? '' : no + '… '}${chess.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }).san}</button>`; return true; } catch { return false; }
      });
      h += '</div>';
    }
    // Keep the height steady while the engine warms up on a new move.
    $('lines').style.minHeight = cfg.engine && !cur.over ? 38 * Math.min(cfg.lines, cur.legal) + 'px' : '';
    if ($('lines').matches(':active')) return;
    $('lines').innerHTML = h;
  }
  function renderTabs() {
    for (const t of ['report', 'moves', 'import']) { $('tab-' + t).hidden = t !== tab; $('t-' + t).setAttribute('aria-selected', t === tab); }
  }

  /* ---------- moving around ---------- */
  function go(node, slide = true) {
    if (!node) return;
    const from = cur;
    if (retry && node !== retry) retry = null;
    if (from.game && !node.game) left = from; // where "Back to game" returns to
    cur = node; selected = null; explained = null;
    render(); runLive(); save();
    const [m, back] = node.parent === from ? [node.uci, false] : from.parent === node ? [from.uci, true] : [];
    if (m && slide && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const [a, b] = [m.slice(0, 2), m.slice(2, 4)], at = back ? a : b, src = back ? b : a;
      const [x0, y0] = xy(src), [x1, y1] = xy(at);
      document.querySelector(`#pieces [data-sq=${at}]`)?.animate([{ transform: `translate(${(x0 - x1) * 100}%,${(y0 - y1) * 100}%)` }, { transform: 'none' }], { duration: 160, easing: 'ease-out' });
    }
  }
  const next = () => cur.kids.find(k => k.game) || cur.kids[0];
  const lastOf = n => { while (n.kids.length) n = n.kids.find(k => k.game) || n.kids[0]; return n; };
  function show(t) { tab = t; renderTabs(); renderGraph(); }

  function play(from, to, promotion, slide) {
    const options = new Chess(cur.fen).moves({ square: from, verbose: true }).filter(m => m.to === to);
    if (!options.length) return false;
    if (options[0].promotion && !promotion) {
      const c = cur.fen.split(' ')[1];
      $('promo').innerHTML = [...'qrbn'].map(p => `<button data-p="${p}" aria-label="Promote to ${({ q: 'queen', r: 'rook', b: 'bishop', n: 'knight' })[p]}"><span class="pc ${c}${p}"></span></button>`).join('');
      $('promo').hidden = false;
      $('promo').onclick = e => { const b = e.target.closest('button'); if (b) play(from, to, b.dataset.p, slide); else { selected = null; renderBoard(); } };
      return true;
    }
    tab = 'moves';
    go(addMove(cur, from + to + (promotion || '')), slide);
    return true;
  }

  const board = $('board');
  let drag = null;
  const squareFrom = e => {
    const r = board.getBoundingClientRect(), x = Math.floor((e.clientX - r.left) / r.width * 8), y = Math.floor((e.clientY - r.top) / r.height * 8);
    return x >= 0 && x < 8 && y >= 0 && y < 8 ? sqAt(x, y) : null;
  };
  board.addEventListener('pointerdown', e => {
    if (e.button || !$('promo').hidden) return;
    const sq = squareFrom(e), piece = sq && new Chess(cur.fen).get(sq);
    if (piece && piece.color === cur.fen.split(' ')[1]) {
      const was = selected === sq;
      selected = sq; renderBoard();
      drag = { sq, was, el: document.querySelector(`#pieces [data-sq=${sq}]`), x: e.clientX, y: e.clientY, moved: false };
      board.setPointerCapture(e.pointerId);
    } else if (selected && !(sq && play(selected, sq))) { selected = null; renderBoard(); }
  });
  board.addEventListener('pointermove', e => {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 5) return;
    drag.moved = true;
    if (!drag.el.isConnected) drag.el = document.querySelector(`#pieces [data-sq=${drag.sq}]`);
    if (!drag.el) { drag = null; return; }
    drag.el.classList.add('drag');
    drag.el.style.transform = `translate(${dx}px,${dy}px)`;
  });
  board.addEventListener('pointerup', e => {
    if (!drag) return;
    const d = drag; drag = null;
    if (d.moved) { const sq = squareFrom(e); if (!sq || !play(d.sq, sq, null, false)) { selected = null; renderBoard(); } }
    else if (d.was) { selected = null; renderBoard(); }
  });
  board.addEventListener('pointercancel', () => { drag = null; selected = null; renderBoard(); });

  $('b-first').onclick = () => go(root);
  $('b-prev').onclick = () => go(cur.parent);
  $('b-next').onclick = () => go(next());
  $('b-last').onclick = () => go(lastOf(cur));
  $('b-flip').onclick = () => { flipped = !flipped; render(); save(); };
  // Real full screen where the browser allows it. Elsewhere (iPhones, pages shown inside another app)
  // the board fills the page instead, with the side panel put away.
  const page = document.documentElement;
  const isFull = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
  function bigBoard(on) {
    page.classList.toggle('big', on);
    $('b-full').textContent = on || isFull() ? 'Exit full screen' : 'Full screen';
    if (on) scrollTo(0, 0); else renderGraph();
  }
  $('b-full').onclick = async () => {
    if (page.classList.contains('big')) return bigBoard(false);
    if (isFull()) return (document.exitFullscreen || document.webkitExitFullscreen).call(document);
    const request = page.requestFullscreen || page.webkitRequestFullscreen;
    if (!request || !(document.fullscreenEnabled || document.webkitFullscreenEnabled)) return bigBoard(true);
    try { await request.call(page); } catch { return bigBoard(true); }
    // Some apps accept the request and then do nothing.
    setTimeout(() => { if (!isFull()) bigBoard(true); }, 400);
  };
  for (const type of ['fullscreenchange', 'webkitfullscreenchange']) document.addEventListener(type, () => bigBoard(false));
  addEventListener('keydown', e => {
    if (e.target.closest('input,textarea,select') || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Escape' && page.classList.contains('big')) return bigBoard(false);
    const f = { ArrowLeft: 'b-prev', ArrowRight: 'b-next', ArrowUp: 'b-first', ArrowDown: 'b-last', Home: 'b-first', End: 'b-last', f: 'b-flip' }[e.key];
    if (f) { e.preventDefault(); $(f).click(); }
  });
  document.querySelector('.tabs').onclick = e => { if (e.target.dataset.tab) show(e.target.dataset.tab); };
  $('graph').onclick = e => {
    const r = $('graph').getBoundingClientRect(), line = mainLine();
    go(line[Math.max(0, Math.min(line.length - 1, Math.round((e.clientX - r.left - 6) / (r.width - 12) * (line.length - 1))))]);
  };
  $('moves').onclick = e => { const b = e.target.closest('[data-n]'); if (b) go(ids[b.dataset.n]); };
  $('lines').onclick = e => {
    const b = e.target.closest('[data-line]');
    if (!b) return;
    const pv = cur.ev.lines[b.dataset.line].pv;
    let n = cur;
    for (let k = 0; k <= b.dataset.k; k++) n = addMove(n, pv[k]);
    go(n);
  };
  $('coach').onclick = e => {
    const act = e.target.dataset.act, step = e.target.closest('[data-s]');
    if (step) {
      const s = Review.explain(cur)[step.dataset.s];
      let n = s.from;
      for (let k = 0; k <= step.dataset.k; k++) n = addMove(n, s.steps[k].uci);
      go(n);
    }
    if (act === 'explain') { explained = explained === cur ? null : cur; renderCoach(); }
    if (act === 'key') go(nextKey());
    if (act === 'best') go(addMove(cur.parent, Review.evalOf(cur.parent).lines[0].pv[0]));
    if (act === 'retry') { retry = cur.parent; go(cur.parent); }
    if (act === 'reveal') { const p = cur; retry = null; go(addMove(p, Review.evalOf(p).lines[0].pv[0])); }
    if (act === 'back') { let n = cur; while (n.parent && !n.game) n = n.parent; go(left && (left === n || left.parent === n) ? left : n); }
  };
  $('report').onclick = e => {
    const b = e.target.closest('[data-cls]');
    if (!b) return;
    const hits = mainLine().slice(1).filter(n => n.color === b.dataset.side && Review.classify(n) === b.dataset.cls);
    go(hits[(hits.indexOf(cur) + 1) % hits.length]);
  };
  $('b-review').onclick = () => { if (reviewing) { cancelReview(); render(); runLive(); } else review(); };
  $('b-del').onclick = () => { const p = cur.parent; p.kids.splice(p.kids.indexOf(cur), 1); go(p); };

  async function copy(btn, text) {
    const label = btn.textContent;
    try { await navigator.clipboard.writeText(text); btn.textContent = 'Copied'; }
    catch { $('i-text').value = text; btn.textContent = 'See New game tab'; }
    btn.disabled = true;
    setTimeout(() => { btn.textContent = label; btn.disabled = false; }, 1500);
  }
  function toPgn() {
    const tags = { Event: '?', Date: '????.??.??', White: 'White', Black: 'Black', Result: '*', ...headers };
    if (root.fen !== START) Object.assign(tags, { SetUp: '1', FEN: root.fen });
    const NAG = { brilliant: '!!', great: '!', inaccuracy: '?!', mistake: '?', miss: '?', blunder: '??' };
    const body = mainLine().slice(1).map((n, i) => (n.color === 'w' ? n.num + '. ' : i ? '' : n.num + '... ') + n.san + (NAG[Review.classify(n)] || ''));
    return Object.entries(tags).map(([k, v]) => `[${k} "${v.replace(/(["\\])/g, '\\$1')}"]`).join('\n') + '\n\n' + [...body, tags.Result].join(' ');
  }
  $('b-pgn').onclick = e => copy(e.target, toPgn());
  $('b-fen').onclick = e => copy(e.target, cur.fen);

  /* ---------- settings ---------- */
  for (const [id, key] of [['s-depth', 'depth'], ['s-lines', 'lines'], ['s-live', 'live']])
    $(id).onchange = e => { cfg[key] = +e.target.value; renderLines(); save(); if (key !== 'depth') runLive(); };
  for (const [id, key] of [['s-engine', 'engine'], ['s-arrows', 'arrows']])
    $(id).onchange = e => { cfg[key] = e.target.checked; render(); save(); runLive(); };
  $('i-text').oninput = e => { cfg.draft = e.target.value.slice(0, 200000); save(); };

  /* ---------- loading games ---------- */
  const msg = (t, err) => { $('i-msg').textContent = t; $('i-msg').classList.toggle('err', !!err); };
  let games = [], older = null, search = 0;
  function open(text, accuracies) {
    try { loadText(text); if (accuracies) official = { w: accuracies.white, b: accuracies.black }; } catch (e) { msg(e.message, true); return; }
    msg('');
    if (mainLine().length > 1) { tab = 'report'; review(); } else { tab = 'moves'; render(); runLive(); }
    save();
    if (matchMedia('(max-width: 860px)').matches) scrollTo(0, 0);
  }
  function openAny(text) {
    const parts = text.split(/\n(?=\s*\[Event\s+")/).filter(t => t.trim());
    if (parts.length < 2) return open(text);
    older = null;
    games = parts.map(t => { const { tags } = parsePgn(t); return gameRow(tags.White || 'White', tags.Black || 'Black', tags.Result, (tags.Date || '').replace(/\.\?\?/g, ''), t); });
    msg(`${games.length} games found. Choose one.`);
    renderGames();
  }
  const gameRow = (white, black, result, info, pgn, accuracies) => ({ accuracies, title: `${white} – ${black}`, sub: [result, info].filter(Boolean).join(' · '), pgn });
  function renderGames() {
    $('gamelist').innerHTML = games.map((g, i) => `<button data-g="${i}">${esc(g.title)}<small>${esc(g.sub)}</small></button>`).join('');
    $('b-older').hidden = !older;
  }
  $('b-load').onclick = () => openAny($('i-text').value);
  $('i-file').onchange = async e => { const f = e.target.files[0]; if (f) openAny(await f.text()); e.target.value = ''; };
  $('b-empty').onclick = () => { setGame(new Chess(), {}, []); tab = 'moves'; msg(''); render(); runLive(); save(); };
  $('gamelist').onclick = e => { const b = e.target.closest('[data-g]'); if (b) open(games[b.dataset.g].pgn, games[b.dataset.g].accuracies); };

  async function get(url, opt) {
    let r;
    try { r = await fetch(url, opt); } catch { throw new Error('Could not reach the site. Check your connection, or paste the PGN instead.'); }
    if (r.status === 404) throw new Error('No player with that username.');
    if (!r.ok) throw new Error(`The site answered with an error (${r.status}). Try again shortly, or paste the PGN.`);
    return r;
  }
  const day = ms => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  async function chesscom(user) {
    const { archives } = await (await get(`https://api.chess.com/pub/player/${encodeURIComponent(user.toLowerCase())}/games/archives`)).json();
    const months = archives.slice();
    return async () => {
      let out = [];
      while (!out.length && months.length) {
        const { games } = await (await get(months.at(-1))).json();
        months.pop();
        out = games.filter(g => g.rules === 'chess' && g.pgn).reverse().map(g => gameRow(`${g.white.username} (${g.white.rating})`, `${g.black.username} (${g.black.rating})`,
          g.white.result === 'win' ? '1-0' : g.black.result === 'win' ? '0-1' : '½-½', `${g.time_class} · ${day(g.end_time * 1000)}`, g.pgn, g.accuracies));
      }
      return { out, more: months.length > 0 };
    };
  }
  async function lichess(user) {
    let until = '';
    return async () => {
      const r = await get(`https://lichess.org/api/games/user/${encodeURIComponent(user)}?max=50&pgnInJson=true&perfType=ultraBullet,bullet,blitz,rapid,classical,correspondence${until}`, { headers: { Accept: 'application/x-ndjson' } });
      const list = (await r.text()).trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
      if (list.length) until = '&until=' + (list.at(-1).createdAt - 1);
      const who = p => (p.user?.name || 'Anonymous') + (p.rating ? ` (${p.rating})` : '');
      return { more: list.length === 50, out: list.map(g => gameRow(who(g.players.white), who(g.players.black), g.winner ? (g.winner === 'white' ? '1-0' : '0-1') : '½-½', `${g.speed} · ${day(g.createdAt)}`, g.pgn)) };
    };
  }
  async function loadMore(id) {
    $('b-older').disabled = true;
    try {
      const { out, more } = await older();
      if (id !== search) return;
      games = games.concat(out);
      if (!more) older = null;
      msg(games.length ? `${games.length} games loaded.` : 'This player has no standard games.');
      renderGames();
    } finally { $('b-older').disabled = false; }
  }
  $('online').onsubmit = async e => {
    e.preventDefault();
    const user = $('i-user').value.trim(), id = ++search;
    if (!user) return msg('Enter a username first.', true);
    cfg.user = user; cfg.site = $('i-site').value; save();
    games = []; older = null; renderGames(); msg('Looking up games…');
    try {
      const pager = await (cfg.site === 'lichess' ? lichess : chesscom)(user);
      if (id !== search) return;
      older = pager;
      await loadMore(id);
    } catch (err) { if (id === search) msg(err.message, true); }
  };
  $('b-older').onclick = () => loadMore(search).catch(err => msg(err.message, true));

  /* ---------- remember the last game on this device ---------- */
  const pack = n => [n.uci, n.over ? null : trim(n.rev), n.over ? null : n.ev === n.rev ? null : trim(n.ev), n.game ? 1 : 0, n.kids.map(pack)];
  const trim = e => e && { depth: e.depth, lines: e.lines.map(l => ({ ...l, pv: l.pv.slice(0, 9) })) };
  function unpack(n, [, rev, ev, game, kids]) {
    if (n.over) n.rev = game || !n.parent ? n.ev : null; else { n.rev = rev; n.ev = ev || rev || undefined; }
    if (game) n.game = true;
    for (const k of kids) unpack(addMove(n, k[0]), k);
  }
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      const path = []; for (let n = cur; n.parent; n = n.parent) path.unshift(n.parent.kids.indexOf(n));
      try { localStorage.setItem(KEY, JSON.stringify({ cfg, fen: root.fen, headers, official, imported, flipped, tab, path, tree: pack(root) })); } catch { /* storage full or blocked */ }
    }, 300);
  }
  function restore() {
    try {
      const s = JSON.parse(localStorage.getItem(KEY));
      if (!s) return false;
      Object.assign(cfg, s.cfg);
      const r = makeNode(new Chess(s.fen), null);
      unpack(r, s.tree);
      root = cur = r; ({ headers, official = null, imported, flipped, tab } = s);
      for (const i of s.path) cur = cur.kids[i];
      return true;
    } catch { return false; }
  }

  const restored = restore();
  $('s-depth').value = cfg.depth; $('s-lines').value = cfg.lines; $('s-live').value = cfg.live;
  $('s-engine').checked = cfg.engine; $('s-arrows').checked = cfg.arrows;
  $('i-user').value = cfg.user; $('i-site').value = cfg.site; $('i-text').value = cfg.draft;
  const handed = location.hash.startsWith('#pgn=') && decodeURIComponent(location.hash.slice(5));
  if (handed) { history.replaceState(null, '', location.pathname); open(handed); }
  if (!root) open(SAMPLE);
  else if (!handed) { render(); if (restored && imported && !isReviewed(mainLine())) review(); else runLive(); }
  new ResizeObserver(renderGraph).observe($('graph'));
})();
