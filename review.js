/* Scoring logic for the game review: win chances, accuracy, move grades and the coach's comments.
 * An "eval" is { depth, lines: [{ cp | mate, pv: [uci, ...] }] }, best line first, scores from White's side.
 * A "node" is one position in the move tree; see makeNode in analysis.js. */
const Review = (() => {
  const { Chess } = ChessRules;
  const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };
  const NAME = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };

  // Glyphs are drawn on an 18 x 18 grid. `f` shapes are filled, `s` shapes are stroked.
  const bang = x => `<path class="f" d="M${x - 1.35} 4.1q0-.7.7-.7h1.3q.7 0 .7.7l-.4 5.6q0 .6-.6.6h-.7q-.6 0-.6-.6z"/><circle class="f" cx="${x}" cy="12.9" r="1.4"/>`;
  const ask = x => `<path class="s" d="M${x - 2.1} 6.5c0-3.1 4.5-3.1 4.5-.2 0 1.9-2.3 1.9-2.3 4"/><circle class="f" cx="${x + .1}" cy="13.2" r="1.3"/>`;
  const CLASSES = {
    brilliant: ['Brilliant', bang(6.7) + bang(11.3), '#26c2a3'],
    great: ['Great', bang(9), '#749bbf'],
    best: ['Best', '<polygon class="f" points="9.00,3.00 10.5,6.84 14.61,7.08 11.43,9.69 12.47,13.67 9.00,11.45 5.53,13.67 6.57,9.69 3.39,7.08 7.5,6.84"/>', '#81b64c'],
    excellent: ['Excellent', '<path class="f" d="M3.9 8.2h1.7q.5 0 .5.5v4.6q0 .5-.5.5H3.9q-.5 0-.5-.5V8.7q0-.5.5-.5zM7 8.5l2-3.1.3-2q.2-.8 1-.6 1.5.4 1.2 2.2l-.4 2h2.4q1.2.1 1.1 1.2-.1.6-.5.8.5.4.3 1.1-.1.6-.6.8.3.4.1 1-.2.5-.7.7.2.4 0 .8-.3.7-1.3.7H9.3q-1.1 0-2.3-.8z"/>', '#81b64c'],
    good: ['Good', '<path class="s" d="M4.9 9.5l2.8 2.8 5.5-6.2"/>', '#95b776'],
    book: ['Book', '<path class="f" d="M8.5 5.5C7.2 4.5 5.3 4.3 3.4 4.6v7.9c1.9-.3 3.8-.1 5.1.9zM9.5 5.5c1.3-1 3.2-1.2 5.1-.9v7.9c-1.9-.3-3.8-.1-5.1.9z"/>', '#d5a47d'],
    forced: ['Forced', '<path class="f" d="M3.8 7.6h5V4.9q0-.6.5-.2l4.8 4q.3.3 0 .6l-4.8 4q-.5.4-.5-.2v-2.7h-5z"/>', '#96af8b'],
    inaccuracy: ['Inaccuracy', ask(6.3) + bang(12.1), '#f7c631'],
    mistake: ['Mistake', ask(8.9), '#ffa459'],
    miss: ['Miss', '<path class="s" d="M5.7 5.7l6.6 6.6M12.3 5.7l-6.6 6.6"/>', '#ff7769'],
    blunder: ['Blunder', `<g transform="translate(.9 .9) scale(.9)">${ask(5.2)}${ask(12.5)}</g>`, '#fa412d'],
  };
  const BAD = ['inaccuracy', 'mistake', 'miss', 'blunder'];

  // Win chance for White in percent. Mate counts like a ten-pawn lead.
  const centipawns = s => s.mate !== undefined ? (s.mate > 0 ? 1000 : -1000) : Math.max(-1000, Math.min(1000, s.cp));
  const winPct = s => 100 / (1 + Math.exp(-0.00368208 * centipawns(s)));
  const pov = (s, color) => (color === 'w' ? winPct(s) : 100 - winPct(s));
  const scoreText = s => s.mate !== undefined
    ? (s.over ? (s.mate > 0 ? '1-0' : '0-1') : (s.mate < 0 ? '-' : '') + 'M' + Math.abs(s.mate))
    : (s.cp > 0 ? '+' : '') + (s.cp / 100).toFixed(2);

  // Phases only move forward. The middlegame starts once pieces come off or a back rank empties, the endgame at six pieces.
  function phaseOf(fen, now) {
    const ranks = fen.split(' ')[0].split('/'), pieces = ranks.join('').replace(/[^nbrqNBRQ]/g, '').length;
    if (now === 'Endgame' || pieces <= 6) return 'Endgame';
    const sparse = ranks[0].replace(/[^a-z]/g, '').length < 4 || ranks[7].replace(/[^A-Z]/g, '').length < 4;
    return now === 'Middlegame' || pieces <= 10 || sparse ? 'Middlegame' : 'Opening';
  }

  // Accuracy per player. Chess.com's formula is private, so this one was fitted to its published accuracies for
  // 72 public games (144 scores, ratings from under 600 to over 2400). On games held out of the fit it lands about
  // 4 points away on average. The first two numbers shape the cost of a move, the last two set the scale.
  const FIT = { slope: 0.005, decay: 0.045, scale: 240, shift: -136.3 };
  function accuracy(nodes) {
    const win = nodes.map(n => 100 / (1 + Math.exp(-FIT.slope * centipawns(evalOf(n).lines[0]))));
    const out = { w: [], b: [] }, phases = {};
    let phase = 'Opening';
    for (let i = 1; i < nodes.length; i++) {
      const { color, uci } = nodes[i], isBest = evalOf(nodes[i - 1]).lines[0].pv[0] === uci;
      const drop = isBest ? 0 : Math.max(0, color === 'w' ? win[i - 1] - win[i] : win[i] - win[i - 1]);
      const quality = Math.exp(-FIT.decay * drop);
      out[color].push(quality);
      phase = phaseOf(nodes[i - 1].fen, phase);
      ((phases[phase] ||= { w: [], b: [] })[color]).push(quality);
    }
    const score = list => list.length ? Math.max(0, Math.min(100, FIT.scale * list.reduce((a, b) => a + b, 0) / list.length + FIT.shift)) : null;
    return { w: score(out.w), b: score(out.b), phases: Object.entries(phases).map(([name, p]) => ({ name, w: score(p.w), b: score(p.b) })) };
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

  // Coach Rocky's opening line for each grade. The move number picks one, so a move always gets the same line.
  const QUIPS = {
    brilliant: ['Stop everything. Look at this move!', 'You gave it away on purpose? I love it!', 'Frame this one. Put it on the wall!'],
    great: ['Yes! That was the only move, and you found it.', 'Huge find. Everything else lets it slip.'],
    best: ['Perfect. Nothing to add.', 'Exactly the move I wanted.', 'Clean. Keep going!'],
    excellent: ['Very nice.', 'Strong move. I approve.'],
    good: ['Fine move. Nothing wrong with it.', 'That works.'],
    book: ['Straight out of the opening books.', 'Theory. So far, so good.'],
    forced: ['No choice there. Moving on!'],
    inaccuracy: ['Hmm. There was a better move there.', 'Not terrible, but there was something better.'],
    mistake: ['Oh no. There was a better move there!', 'Wait, wait, wait. You had something much better!'],
    miss: ['They handed you a gift, and you left it on the table!', 'Your opponent slipped, and there was a better move to punish it!'],
    blunder: ['No! Not that one! There was a much better move!', 'My poor heart. Anything but that move!', 'Ouch. That one hurts. There was a much better move!'],
  };
  const quip = node => { const q = QUIPS[classify(node)]; return q ? q[node.num % q.length] : ''; };

  function sanOf(fen, uci) {
    try { return new Chess(fen).move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }).san; } catch { return null; }
  }

  function comment(node) {
    const cls = classify(node), e = pair(node);
    if (cls === 'book') return node.opening ? node.opening.slice(4) + '.' : '';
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
    return why.join(' ');
  }

  /* ---------- the Explain button ---------- */
  const SIDE = { w: 'White', b: 'Black' };
  const listed = a => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a.at(-1);

  // What one move does on the board, as phrases that follow "It": "captures the knight", "forks the king and rook".
  function facts(fen, uci) {
    const chess = new Chess(fen), all = chess.moves({ verbose: true }), m = all.find(x => x.lan === uci);
    if (!m) return [];
    const out = [], gain = m.captured ? captureGain(chess, m) : 0;
    chess.move(m);
    if (chess.isCheckmate()) return ['is checkmate'];
    if (m.promotion) out.push(`promotes to a ${NAME[m.promotion]}`);
    if (m.captured) out.push(`${gain >= VAL[m.captured] ? 'wins' : 'captures'} the ${NAME[m.captured]} on ${m.to}`);
    if (/^O-O/.test(m.san)) out.push('castles the king to safety');
    // Look at what the moved piece could take next if the opponent passed.
    const f = chess.fen().split(' ');
    f[1] = m.color; f[3] = '-';
    let hits = [];
    try {
      const pass = new Chess(f.join(' '), { skipValidation: true });
      hits = pass.moves({ verbose: true, square: m.to }).filter((x, i, a) => x.captured && a.findIndex(y => y.to === x.to) === i)
        .filter(x => x.captured !== 'k' && x.captured !== 'p' && captureGain(pass, x) >= 2).map(x => `the ${NAME[x.captured]} on ${x.to}`);
    } catch { /* some positions cannot be passed in */ }
    const check = chess.isCheck(), safe = !chess.moves({ verbose: true }).some(x => x.to === m.to && x.captured && captureGain(chess, x) > 0);
    if (check && hits.length && safe) out.push(`checks the king while attacking ${listed(hits)}`);
    else {
      if (check) out.push('gives check');
      if (hits.length > 1 && safe) out.push(`forks ${listed(hits)}`);
      else if (hits.length) out.push(`attacks ${listed(hits)}`);
    }
    if (!out.length && 'nb'.includes(m.piece) && m.from[1] === (m.color === 'w' ? '1' : '8')) out.push(`develops the ${NAME[m.piece]}`);
    if (!out.length && m.piece === 'p' && /^[de][45]$/.test(m.to)) out.push('takes space in the center');
    return out;
  }

  // Pieces the opponent can win straight away after this move.
  function hanging(fen) {
    const chess = new Chess(fen), seen = {};
    for (const m of chess.moves({ verbose: true })) if (m.captured && captureGain(chess, m) >= 2) seen[m.to] = `the ${NAME[m.captured]} on ${m.to}`;
    return Object.values(seen);
  }

  // Plays a line out, carrying on past the limit while pieces are still being taken, and never stopping mid-exchange.
  function follow(fen, pv, limit = 6) {
    const chess = new Chess(fen), steps = [];
    for (const uci of pv) {
      const m = chess.moves({ verbose: true }).find(x => x.lan === uci);
      if (!m || (steps.length >= limit && !m.captured)) break;
      const no = chess.moveNumber();
      chess.move(m);
      steps.push({ uci, to: m.to, captured: m.captured, text: (m.color === 'w' ? no + '. ' : steps.length ? '' : no + '… ') + m.san });
    }
    while (steps.length > 1 && steps.at(-1).captured && exchange(chess, steps.at(-1).to) > 0) { chess.undo(); steps.pop(); }
    let balance = 0;
    for (const p of chess.board().flat()) if (p && p.type !== 'k') balance += VAL[p.type] * (p.color === 'w' ? 1 : -1);
    return { steps, balance };
  }
  const worth = n => n >= 9 ? 'a queen or more' : n >= 5 ? 'about a rook' : n >= 3 ? 'about a piece' : n === 2 ? 'two pawns' : 'a pawn';
  function outcome(line, me, score) {
    const foe = me === 'w' ? 'b' : 'w', sign = me === 'w' ? 1 : -1;
    if (score.mate !== undefined) return `${SIDE[score.mate > 0 ? 'w' : 'b']} forces mate in ${Math.abs(score.mate)}.`;
    const up = line.balance * sign, edge = score.cp * sign, better = SIDE[edge > 0 ? me : foe];
    const material = up ? `${SIDE[me]} is ${worth(Math.abs(up))} ${up > 0 ? 'up' : 'down'}` : 'material is level';
    const verdict = Math.abs(edge) < 50 ? 'the position is about even'
      : `${better} ${Math.abs(edge) < 150 ? 'is slightly better' : Math.abs(edge) < 300 ? 'is clearly better' : 'is winning'}`;
    const clash = up * edge < 0 || (Math.abs(up) >= 2 && Math.abs(edge) < 50);
    return `After the line below, ${material}${clash ? ', but ' : ', and '}${verdict} (${scoreText(score)}).`;
  }

  // Sections for the coach card: { title, text, from, steps }, where the steps start at the node `from`.
  function explain(node) {
    const e = pair(node), cls = classify(node);
    if (!e) return null;
    const [before, after] = e, me = node.color, you = SIDE[me], bad = BAD.includes(cls), out = [];
    const a = after.lines[0], b = before.lines[0], did = facts(node.parent.fen, node.uci);
    const was = Math.round(pov(b, me)), now = Math.round(pov(a, me));
    if (did.length) out.push({ title: 'What it does', text: `${node.san} ${listed(did)}.` });
    if (a.over) return out;
    const reply = a.pv[0] && sanOf(node.fen, a.pv[0]);
    if (reply) {
      const line = follow(node.fen, a.pv), does = facts(node.fen, a.pv[0]), loose = bad ? hanging(node.fen) : [];
      out.push({ title: bad ? 'Why it goes wrong' : 'How play could continue', from: node, steps: line.steps,
        text: `${loose.length ? `It leaves ${listed(loose)} open to capture. ` : ''}${bad ? `${SIDE[me === 'w' ? 'b' : 'w']} answers with` : 'The best reply is'} ${reply}${does.length ? `, which ${listed(does)}` : ''}. ${outcome(line, me, a)}` });
    }
    if (bad) {
      const uci = b.pv[0], line = follow(node.parent.fen, b.pv), does = facts(node.parent.fen, uci);
      out.push({ title: 'What was better', from: node.parent, steps: line.steps, text: `${sanOf(node.parent.fen, uci)}${does.length ? ` ${listed(does)}` : ' keeps the position together'}. ${outcome(line, me, b)}` });
    }
    out.push({ title: 'Winning chances', text: now < was - 1 ? `${you} went from ${was}% to ${now}%.` : `${you} stays at about ${now}%.` });
    return out;
  }

  return { explain, CLASSES, BAD, VAL, winPct, scoreText, accuracy, reconcile, classify, comment, quip, sanOf, evalOf };
})();
