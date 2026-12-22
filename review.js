/* Scoring logic for the game review: win chances, accuracy, move grades and the coach's comments.
 * An "eval" is { depth, lines: [{ cp | mate, pv: [uci, ...] }] }, best line first, scores from White's side.
 * A "node" is one position in the move tree; see makeNode in analysis.js. */
const Review = (() => {
  const { Chess } = ChessRules;
  const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };
  const NAME = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };

  const CLASSES = {
    brilliant: ['Brilliant', '!!', '#1baca6'], great: ['Great', '!', '#5b8bb0'], best: ['Best', '★', '#6f9d3c'],
    excellent: ['Excellent', '✓', '#7da04c'], good: ['Good', '✓', '#6d8c62'], book: ['Book', '≡', '#a88865'],
    forced: ['Forced', '→', '#8a8782'], inaccuracy: ['Inaccuracy', '?!', '#d9a520'], mistake: ['Mistake', '?', '#e07b2c'],
    miss: ['Miss', '×', '#e8604c'], blunder: ['Blunder', '??', '#d8322a'],
  };
  const BAD = ['inaccuracy', 'mistake', 'miss', 'blunder'];

  // Win chance for White in percent. Mate counts like a ten-pawn lead.
  function winPct(s) {
    const cp = s.mate !== undefined ? (s.mate > 0 ? 1000 : -1000) : Math.max(-1000, Math.min(1000, s.cp));
    return 100 / (1 + Math.exp(-0.00368208 * cp));
  }
  const pov = (s, color) => (color === 'w' ? winPct(s) : 100 - winPct(s));
  const scoreText = s => s.mate !== undefined
    ? (s.over ? (s.mate > 0 ? '1-0' : '0-1') : (s.mate < 0 ? '-' : '') + 'M' + Math.abs(s.mate))
    : (s.cp > 0 ? '+' : '') + (s.cp / 100).toFixed(2);

  const moveAccuracy = drop => Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * Math.max(0, drop)) - 3.1669));

  // Accuracy per player: mean of a volatility-weighted mean and a harmonic mean (the method Lichess documents).
  function accuracy(nodes) {
    const win = nodes.map(n => winPct(evalOf(n).lines[0]));
    const moves = nodes.length - 1, size = Math.max(2, Math.min(8, Math.floor(moves / 10)));
    const out = { w: [], b: [] };
    for (let i = 0; i < moves; i++) {
      const start = Math.max(0, i + 2 - size), win_ = win.slice(start, start + size);
      const mean = win_.reduce((a, b) => a + b, 0) / win_.length;
      const sd = Math.sqrt(win_.reduce((a, b) => a + (b - mean) ** 2, 0) / win_.length);
      const color = nodes[i + 1].color;
      const drop = color === 'w' ? win[i] - win[i + 1] : win[i + 1] - win[i];
      out[color].push([moveAccuracy(drop), Math.max(0.5, Math.min(12, sd))]);
    }
    const score = list => {
      if (!list.length) return null;
      const weighted = list.reduce((a, [x, w]) => a + x * w, 0) / list.reduce((a, [, w]) => a + w, 0);
      const harmonic = list.length / list.reduce((a, [x]) => a + 1 / Math.max(x, 1), 0);
      return (weighted + harmonic) / 2;
    };
    return { w: score(out.w), b: score(out.b) };
  }

  // The search of a position can miss something the search of the next one sees, such as a mate after a sacrifice.
  // Where the two clearly disagree, carry the later result back one move, working from the end of the game.
  function reconcile(nodes) {
    for (let i = nodes.length - 1; i > 0; i--) {
      const node = nodes[i], p = nodes[i - 1], sign = node.color === 'w' ? 1 : -1;
      const s = node.rev.lines[0], at = p.rev.lines.findIndex(l => l.pv[0] === node.uci);
      const before = pov(p.rev.lines[Math.max(at, 0)], node.color), now = pov(s, node.color);
      if (at < 0 ? now - before < 5 : Math.abs(now - before) < 5) continue;
      const line = { pv: [node.uci, ...s.pv] };
      if (s.mate === undefined) line.cp = s.cp;
      else line.mate = s.over ? sign : s.mate * sign > 0 ? s.mate + sign : s.mate;
      const lines = p.rev.lines.filter((_, k) => k !== at).concat(line).sort((a, b) => pov(b, node.color) - pov(a, node.color));
      const fixed = { depth: p.rev.depth, lines };
      if (p.ev === p.rev) p.ev = fixed;
      p.rev = fixed;
    }
  }

  // Material the side to move can win on `sq` if both sides keep recapturing with the cheapest piece.
  function exchange(chess, sq) {
    const takes = chess.moves({ verbose: true }).filter(m => m.to === sq && m.captured);
    if (!takes.length) return 0;
    const m = takes.sort((a, b) => VAL[a.piece] - VAL[b.piece])[0];
    chess.move(m);
    const gain = VAL[m.captured] - exchange(chess, sq);
    chess.undo();
    return Math.max(0, gain);
  }
  function captureGain(chess, m) {
    chess.move(m);
    const gain = VAL[m.captured] - exchange(chess, m.to);
    chess.undo();
    return gain;
  }

  const isSacrifice = node => {
    const chess = new Chess(node.fen), paid = node.captured ? VAL[node.captured] : 0;
    return chess.moves({ verbose: true }).some(m => m.captured && m.captured !== 'p' && captureGain(chess, m) - paid >= 2);
  };

  // A reviewed game keeps its graded evals, so deeper live analysis does not shuffle the grades.
  const evalOf = n => n.rev || n.ev;
  function pair(node) {
    const p = node.parent;
    if (!p) return null;
    if (p.rev && node.rev) return [p.rev, node.rev];
    return p.ev && node.ev && p.ev.depth >= 10 && node.ev.depth >= 10 ? [p.ev, node.ev] : null;
  }
  function drop(node) {
    const e = pair(node);
    if (!e || e[0].lines[0].pv[0] === node.uci) return 0;
    return Math.max(0, pov(e[0].lines[0], node.color) - pov(e[1].lines[0], node.color));
  }

  function classify(node) {
    if (!node.parent) return null;
    if (node.book) return 'book';
    const e = pair(node);
    if (!e) return null;
    if (node.grade && node.grade.a === e[0] && node.grade.b === e[1]) return node.grade.v;
    const v = grade(node, e);
    node.grade = { a: e[0], b: e[1], v };
    return v;
  }
  function grade(node, [before, after]) {
    const p = node.parent;
    if (p.legal === 1) return 'forced';
    const was = pov(before.lines[0], node.color), now = pov(after.lines[0], node.color);
    const second = before.lines[1] && pov(before.lines[1], node.color);
    const isBest = before.lines[0].pv[0] === node.uci, lost = drop(node);
    if (lost <= 2) {
      if (now >= 50 && !(second >= 95) && !after.lines[0].over && isSacrifice(node)) return 'brilliant';
      const recapture = node.captured && p.captured && p.uci.slice(2, 4) === node.uci.slice(2, 4);
      if (isBest && second !== undefined && was - second >= 10 && !recapture && !easyCapture(node)) return 'great';
      return isBest || after.lines[0].over ? 'best' : 'excellent';
    }
    if (lost <= 5) return 'good';
    if (lost <= 10) return 'inaccuracy';
    if (now >= 40 && p.parent && drop(p) >= 10) return 'miss';
    return lost <= 20 ? 'mistake' : 'blunder';
  }
  function easyCapture(node) {
    if (!node.captured) return false;
    const chess = new Chess(node.parent.fen);
    const m = chess.moves({ verbose: true }).find(x => x.lan === node.uci);
    return captureGain(chess, m) >= 2;
  }

  function sanOf(fen, uci) {
    try { return new Chess(fen).move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }).san; } catch { return null; }
  }

  function comment(node) {
    const cls = classify(node), e = pair(node);
    if (cls === 'book') return 'A known opening move.';
    if (!cls) return '';
    const [before, after] = e, me = node.color === 'w' ? 1 : -1;
    const best = sanOf(node.parent.fen, before.lines[0].pv[0]);
    const a = after.lines[0], b = before.lines[0];
    if (a.over) return a.mate !== undefined ? 'Checkmate.' : 'The game ends in a draw here.';
    if (cls === 'forced') return 'The only legal move.';
    if (cls === 'brilliant') return 'Offers material, and the engine agrees it works.';
    if (cls === 'great') return `The one move that keeps the position. The next best scores ${scoreText(before.lines[1])}.`;
    if (cls === 'best') return a.mate * me > 0 ? `Best, with mate in ${Math.abs(a.mate)}.` : "The engine's first choice.";
    if (cls === 'excellent' || cls === 'good') return `${cls === 'good' ? 'Solid' : 'Nearly as strong as the top move'}. The engine slightly prefers ${best}.`;
    const why = [];
    if (a.mate * me < 0) why.push(`This allows mate in ${Math.abs(a.mate)}.`);
    else if (b.mate * me > 0 && !(a.mate * me > 0)) why.push(`This misses mate in ${Math.abs(b.mate)}.`);
    const chess = new Chess(node.fen);
    const reply = a.pv[0] && chess.moves({ verbose: true }).find(m => m.lan === a.pv[0]);
    if (reply && !(a.mate * me < 0)) {
      const wins = reply.captured && captureGain(chess, reply) - (node.captured ? VAL[node.captured] : 0) > 0;
      why.push(wins ? `${reply.san} wins a ${NAME[reply.captured]}.` : `The strongest reply is ${reply.san}.`);
    }
    if (cls === 'miss') why.unshift("This lets the opponent's last mistake go unpunished.");
    why.push(`${best} was best.`);
    return why.join(' ');
  }

  return { CLASSES, BAD, VAL, winPct, scoreText, accuracy, reconcile, classify, comment, sanOf, evalOf };
})();
