(function () {
  const PIECE_UNICODE = {
    w: { K: '♔', Q: '♕', R: '♖', B: '♗', N: '♘', P: '♙' },
    b: { K: '♚', Q: '♛', R: '♜', B: '♝', N: '♞', P: '♟' },
  };
  const PIECE_VALUE = { P: 1, N: 3, B: 3, R: 5, Q: 9, K: 0 };

  const boardEl = document.getElementById('board');
  const statusEl = document.getElementById('status');
  const moveListEl = document.getElementById('move-list');
  const capturedByWhiteEl = document.getElementById('captured-by-white');
  const capturedByBlackEl = document.getElementById('captured-by-black');
  const promoOverlay = document.getElementById('promo-overlay');
  const promoBox = document.getElementById('promo-box');
  const newGameBtn = document.getElementById('new-game-btn');
  const undoBtn = document.getElementById('undo-btn');
  const flipBtn = document.getElementById('flip-btn');

  let state = createInitialState();
  let selected = null; // [r, c]
  let legalTargets = []; // moves for selected piece
  let flipped = false;
  let pendingPromotion = null; // { move }
  let lastMove = null; // { from, to }

  function squareElAt(r, c) {
    const index = r * 8 + c;
    return boardEl.children[index];
  }

  function displayCoords(r, c) {
    return flipped ? [7 - r, 7 - c] : [r, c];
  }

  function boardCoordsFromDisplay(dr, dc) {
    return flipped ? [7 - dr, 7 - dc] : [dr, dc];
  }

  function buildBoardDOM() {
    boardEl.innerHTML = '';
    for (let dr = 0; dr < 8; dr++) {
      for (let dc = 0; dc < 8; dc++) {
        const sq = document.createElement('div');
        const [r, c] = boardCoordsFromDisplay(dr, dc);
        const isLight = (r + c) % 2 === 0;
        sq.className = 'square ' + (isLight ? 'light' : 'dark');
        sq.dataset.r = r;
        sq.dataset.c = c;
        sq.addEventListener('click', onSquareClick);

        if (dc === 0) {
          const rankLabel = document.createElement('span');
          rankLabel.className = 'coord rank';
          rankLabel.textContent = 8 - r;
          sq.appendChild(rankLabel);
        }
        if (dr === 7) {
          const fileLabel = document.createElement('span');
          fileLabel.className = 'coord file';
          fileLabel.textContent = FILES[c];
          sq.appendChild(fileLabel);
        }
        boardEl.appendChild(sq);
      }
    }
  }

  function render() {
    for (let dr = 0; dr < 8; dr++) {
      for (let dc = 0; dc < 8; dc++) {
        const [r, c] = boardCoordsFromDisplay(dr, dc);
        const sqEl = squareElAt(dr, dc);
        sqEl.classList.remove('selected', 'last-move', 'in-check');

        // remove existing piece/dot/ring nodes, keep coord labels
        Array.from(sqEl.querySelectorAll('.piece, .dot, .ring')).forEach(n => n.remove());

        const piece = state.board[r][c];
        if (piece) {
          const span = document.createElement('span');
          span.className = 'piece piece-' + piece.color;
          span.textContent = PIECE_UNICODE[piece.color][piece.type];
          sqEl.appendChild(span);
        }

        if (selected && selected[0] === r && selected[1] === c) {
          sqEl.classList.add('selected');
        }
        if (lastMove && ((lastMove.from[0] === r && lastMove.from[1] === c) ||
                          (lastMove.to[0] === r && lastMove.to[1] === c))) {
          sqEl.classList.add('last-move');
        }
      }
    }

    for (const move of legalTargets) {
      const [dr, dc] = displayCoords(move.to[0], move.to[1]);
      const sqEl = squareElAt(dr, dc);
      const isCapture = move.capture;
      const marker = document.createElement('div');
      marker.className = isCapture ? 'ring' : 'dot';
      sqEl.appendChild(marker);
    }

    if (state.result === null) {
      const kingPos = findKing(state.board, state.turn);
      if (kingPos && isInCheck(state.board, state.turn)) {
        const [dr, dc] = displayCoords(kingPos[0], kingPos[1]);
        squareElAt(dr, dc).classList.add('in-check');
      }
    }

    renderStatus();
    renderCaptured();
  }

  function renderStatus() {
    const colorName = state.turn === 'w' ? 'White' : 'Black';
    if (state.result === 'checkmate') {
      const winner = state.turn === 'w' ? 'Black' : 'White';
      statusEl.textContent = `Checkmate — ${winner} wins`;
    } else if (state.result === 'stalemate') {
      statusEl.textContent = 'Stalemate — draw';
    } else if (state.result === 'draw') {
      statusEl.textContent = 'Draw (50-move rule)';
    } else if (isInCheck(state.board, state.turn)) {
      statusEl.textContent = `${colorName} to move — Check!`;
    } else {
      statusEl.textContent = `${colorName} to move`;
    }
  }

  function renderCaptured() {
    const capturedByWhite = []; // black pieces white has captured
    const capturedByBlack = [];
    for (const entry of state.history) {
      if (!entry.captured) continue;
      if (entry.captured.color === 'b') capturedByWhite.push(entry.captured.type);
      else capturedByBlack.push(entry.captured.type);
    }
    const sortByValue = (a, b) => PIECE_VALUE[b] - PIECE_VALUE[a];
    capturedByWhite.sort(sortByValue);
    capturedByBlack.sort(sortByValue);
    capturedByWhiteEl.textContent = capturedByWhite.map(t => PIECE_UNICODE.b[t]).join(' ');
    capturedByBlackEl.textContent = capturedByBlack.map(t => PIECE_UNICODE.w[t]).join(' ');
  }

  function renderMoveList() {
    moveListEl.innerHTML = '';
    for (let i = 0; i < state.history.length; i += 2) {
      const li = document.createElement('li');
      li.className = 'pair';
      const whiteSan = state.history[i]?.san || '';
      const blackSan = state.history[i + 1]?.san || '';
      const whiteSpan = document.createElement('span');
      whiteSpan.textContent = whiteSan;
      const blackSpan = document.createElement('span');
      blackSpan.textContent = blackSan;
      li.appendChild(whiteSpan);
      li.appendChild(blackSpan);
      moveListEl.appendChild(li);
    }
    moveListEl.scrollTop = moveListEl.scrollHeight;
  }

  function clearSelection() {
    selected = null;
    legalTargets = [];
  }

  function onSquareClick(e) {
    if (pendingPromotion) return;
    if (state.result) return;

    const r = Number(e.currentTarget.dataset.r);
    const c = Number(e.currentTarget.dataset.c);
    const piece = state.board[r][c];

    if (selected) {
      const move = legalTargets.find(m => m.to[0] === r && m.to[1] === c);
      if (move) {
        performMove(move);
        return;
      }
      if (piece && piece.color === state.turn) {
        selectSquare(r, c);
      } else {
        clearSelection();
        render();
      }
      return;
    }

    if (piece && piece.color === state.turn) {
      selectSquare(r, c);
    }
  }

  function selectSquare(r, c) {
    selected = [r, c];
    legalTargets = legalMovesForSquare(state, r, c);
    render();
  }

  function performMove(move) {
    if (move.promotion) {
      pendingPromotion = { move };
      showPromotionPicker(move);
      return;
    }
    finalizeMove(move);
  }

  function finalizeMove(move) {
    makeMove(state, move);
    lastMove = { from: move.from, to: move.to };
    clearSelection();
    render();
    renderMoveList();
  }

  function showPromotionPicker(move) {
    const color = state.board[move.from[0]][move.from[1]].color;
    promoBox.innerHTML = '';
    for (const type of ['Q', 'R', 'B', 'N']) {
      const div = document.createElement('div');
      div.className = 'promo-piece';
      div.textContent = PIECE_UNICODE[color][type];
      div.addEventListener('click', () => {
        const finalMove = { ...move, promotion: type };
        pendingPromotion = null;
        promoOverlay.classList.add('hidden');
        finalizeMove(finalMove);
      });
      promoBox.appendChild(div);
    }
    promoOverlay.classList.remove('hidden');
  }

  function newGame() {
    state = createInitialState();
    clearSelection();
    lastMove = null;
    pendingPromotion = null;
    promoOverlay.classList.add('hidden');
    render();
    renderMoveList();
  }

  function undo() {
    if (pendingPromotion) return;
    if (undoMove(state)) {
      const last = state.history[state.history.length - 1];
      lastMove = last ? { from: last.move.from, to: last.move.to } : null;
      clearSelection();
      render();
      renderMoveList();
    }
  }

  function flip() {
    flipped = !flipped;
    buildBoardDOM();
    render();
  }

  newGameBtn.addEventListener('click', newGame);
  undoBtn.addEventListener('click', undo);
  flipBtn.addEventListener('click', flip);

  // Hands the moves to the review page, or just opens it when no move has been played.
  document.getElementById('analyze-btn').addEventListener('click', () => {
    const moves = state.history.map((h, i) => (i % 2 ? '' : i / 2 + 1 + '. ') + h.san).join(' ');
    location.href = 'analysis.html' + (moves ? '#pgn=' + encodeURIComponent(moves) : '');
  });

  buildBoardDOM();
  render();
  renderMoveList();
})();
