/*
 * Minimal chess rules engine (no external deps).
 * Board coordinates: row 0 = rank 8 ... row 7 = rank 1, col 0 = file a ... col 7 = file h.
 * Pieces stored as { color: 'w'|'b', type: 'P'|'N'|'B'|'R'|'Q'|'K' } or null.
 */

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

function squareName(r, c) {
  return FILES[c] + (8 - r);
}

function opposite(color) {
  return color === 'w' ? 'b' : 'w';
}

function cloneBoard(board) {
  return board.map(row => row.map(sq => (sq ? { ...sq } : null)));
}

function inBounds(r, c) {
  return r >= 0 && r < 8 && c >= 0 && c < 8;
}

function createInitialState() {
  const board = Array.from({ length: 8 }, () => Array(8).fill(null));
  const backRank = ['R', 'N', 'B', 'Q', 'K', 'B', 'N', 'R'];
  for (let c = 0; c < 8; c++) {
    board[0][c] = { color: 'b', type: backRank[c] };
    board[1][c] = { color: 'b', type: 'P' };
    board[6][c] = { color: 'w', type: 'P' };
    board[7][c] = { color: 'w', type: backRank[c] };
  }
  return {
    board,
    turn: 'w',
    castling: { wK: true, wQ: true, bK: true, bQ: true },
    enPassant: null, // { r, c } square that can be captured onto
    halfmoveClock: 0,
    fullmoveNumber: 1,
    history: [], // list of { san, move, prevSnapshot }
    result: null, // null | 'checkmate' | 'stalemate' | 'draw'
  };
}

const KNIGHT_OFFSETS = [
  [-2, -1], [-2, 1], [-1, -2], [-1, 2],
  [1, -2], [1, 2], [2, -1], [2, 1],
];
const BISHOP_DIRS = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
const ROOK_DIRS = [[-1, 0], [1, 0], [0, -1], [0, 1]];
const KING_OFFSETS = [...BISHOP_DIRS, ...ROOK_DIRS];

// Squares attacked by the piece at (r,c). Used for check detection.
function attacksFromSquare(board, r, c) {
  const piece = board[r][c];
  if (!piece) return [];
  const attacks = [];
  const { color, type } = piece;

  if (type === 'P') {
    const dir = color === 'w' ? -1 : 1;
    for (const dc of [-1, 1]) {
      const nr = r + dir, nc = c + dc;
      if (inBounds(nr, nc)) attacks.push([nr, nc]);
    }
  } else if (type === 'N') {
    for (const [dr, dc] of KNIGHT_OFFSETS) {
      const nr = r + dr, nc = c + dc;
      if (inBounds(nr, nc)) attacks.push([nr, nc]);
    }
  } else if (type === 'K') {
    for (const [dr, dc] of KING_OFFSETS) {
      const nr = r + dr, nc = c + dc;
      if (inBounds(nr, nc)) attacks.push([nr, nc]);
    }
  } else {
    const dirs = type === 'B' ? BISHOP_DIRS : type === 'R' ? ROOK_DIRS : KING_OFFSETS;
    for (const [dr, dc] of dirs) {
      let nr = r + dr, nc = c + dc;
      while (inBounds(nr, nc)) {
        attacks.push([nr, nc]);
        if (board[nr][nc]) break;
        nr += dr; nc += dc;
      }
    }
  }
  return attacks;
}

function isSquareAttacked(board, tr, tc, byColor) {
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const piece = board[r][c];
      if (piece && piece.color === byColor) {
        const atks = attacksFromSquare(board, r, c);
        for (const [ar, ac] of atks) {
          if (ar === tr && ac === tc) return true;
        }
      }
    }
  }
  return false;
}

function findKing(board, color) {
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (p && p.color === color && p.type === 'K') return [r, c];
    }
  }
  return null;
}

function isInCheck(board, color) {
  const king = findKing(board, color);
  if (!king) return false;
  return isSquareAttacked(board, king[0], king[1], opposite(color));
}

// Pseudo-legal moves for the piece at (r,c) — does not check for leaving own king in check.
function pseudoMovesForSquare(state, r, c) {
  const { board } = state;
  const piece = board[r][c];
  if (!piece) return [];
  const { color, type } = piece;
  const moves = [];

  if (type === 'P') {
    const dir = color === 'w' ? -1 : 1;
    const startRow = color === 'w' ? 6 : 1;
    const promoRow = color === 'w' ? 0 : 7;

    const oneR = r + dir;
    if (inBounds(oneR, c) && !board[oneR][c]) {
      moves.push({ from: [r, c], to: [oneR, c], promotion: oneR === promoRow ? 'Q' : null });
      const twoR = r + 2 * dir;
      if (r === startRow && !board[twoR][c]) {
        moves.push({ from: [r, c], to: [twoR, c], doubleStep: true });
      }
    }
    for (const dc of [-1, 1]) {
      const nr = r + dir, nc = c + dc;
      if (!inBounds(nr, nc)) continue;
      const target = board[nr][nc];
      if (target && target.color !== color) {
        moves.push({ from: [r, c], to: [nr, nc], capture: true, promotion: nr === promoRow ? 'Q' : null });
      } else if (!target && state.enPassant && state.enPassant.r === nr && state.enPassant.c === nc) {
        moves.push({ from: [r, c], to: [nr, nc], capture: true, enPassant: true });
      }
    }
  } else if (type === 'N') {
    for (const [dr, dc] of KNIGHT_OFFSETS) {
      const nr = r + dr, nc = c + dc;
      if (!inBounds(nr, nc)) continue;
      const target = board[nr][nc];
      if (!target || target.color !== color) {
        moves.push({ from: [r, c], to: [nr, nc], capture: !!target });
      }
    }
  } else if (type === 'K') {
    for (const [dr, dc] of KING_OFFSETS) {
      const nr = r + dr, nc = c + dc;
      if (!inBounds(nr, nc)) continue;
      const target = board[nr][nc];
      if (!target || target.color !== color) {
        moves.push({ from: [r, c], to: [nr, nc], capture: !!target });
      }
    }
    // Castling
    const rights = state.castling;
    const homeRow = color === 'w' ? 7 : 0;
    if (r === homeRow && c === 4 && !isInCheck(board, color)) {
      const kingSide = color === 'w' ? rights.wK : rights.bK;
      const queenSide = color === 'w' ? rights.wQ : rights.bQ;
      const enemy = opposite(color);
      if (kingSide && !board[homeRow][5] && !board[homeRow][6] &&
          board[homeRow][7] && board[homeRow][7].type === 'R' && board[homeRow][7].color === color &&
          !isSquareAttacked(board, homeRow, 5, enemy) && !isSquareAttacked(board, homeRow, 6, enemy)) {
        moves.push({ from: [r, c], to: [homeRow, 6], castle: 'K' });
      }
      if (queenSide && !board[homeRow][1] && !board[homeRow][2] && !board[homeRow][3] &&
          board[homeRow][0] && board[homeRow][0].type === 'R' && board[homeRow][0].color === color &&
          !isSquareAttacked(board, homeRow, 3, enemy) && !isSquareAttacked(board, homeRow, 2, enemy)) {
        moves.push({ from: [r, c], to: [homeRow, 2], castle: 'Q' });
      }
    }
  } else {
    const dirs = type === 'B' ? BISHOP_DIRS : type === 'R' ? ROOK_DIRS : KING_OFFSETS;
    for (const [dr, dc] of dirs) {
      let nr = r + dr, nc = c + dc;
      while (inBounds(nr, nc)) {
        const target = board[nr][nc];
        if (!target) {
          moves.push({ from: [r, c], to: [nr, nc] });
        } else {
          if (target.color !== color) moves.push({ from: [r, c], to: [nr, nc], capture: true });
          break;
        }
        nr += dr; nc += dc;
      }
    }
  }

  return moves;
}

function applyMoveToBoard(board, move, state) {
  const [fr, fc] = move.from;
  const [tr, tc] = move.to;
  const piece = board[fr][fc];
  const captured = board[tr][tc];

  board[tr][tc] = { ...piece };
  board[fr][fc] = null;

  if (move.enPassant) {
    const capRow = piece.color === 'w' ? tr + 1 : tr - 1;
    board[capRow][tc] = null;
  }

  if (move.promotion) {
    board[tr][tc].type = move.promotion;
  }

  if (move.castle === 'K') {
    const homeRow = fr;
    board[homeRow][5] = board[homeRow][7];
    board[homeRow][7] = null;
  } else if (move.castle === 'Q') {
    const homeRow = fr;
    board[homeRow][3] = board[homeRow][0];
    board[homeRow][0] = null;
  }

  return captured;
}

function updateCastlingRights(castling, piece, from, to) {
  const rights = { ...castling };
  const [fr, fc] = from;
  if (piece.type === 'K') {
    if (piece.color === 'w') { rights.wK = false; rights.wQ = false; }
    else { rights.bK = false; rights.bQ = false; }
  }
  if (piece.type === 'R') {
    if (piece.color === 'w' && fr === 7 && fc === 0) rights.wQ = false;
    if (piece.color === 'w' && fr === 7 && fc === 7) rights.wK = false;
    if (piece.color === 'b' && fr === 0 && fc === 0) rights.bQ = false;
    if (piece.color === 'b' && fr === 0 && fc === 7) rights.bK = false;
  }
  // Rook captured on its home square
  const [tr, tc] = to;
  if (tr === 7 && tc === 0) rights.wQ = false;
  if (tr === 7 && tc === 7) rights.wK = false;
  if (tr === 0 && tc === 0) rights.bQ = false;
  if (tr === 0 && tc === 7) rights.bK = false;
  return rights;
}

// Returns legal moves for the piece at (r,c): pseudo-legal moves filtered to
// exclude any that leave the mover's own king in check.
function legalMovesForSquare(state, r, c) {
  const piece = state.board[r][c];
  if (!piece) return [];
  const pseudo = pseudoMovesForSquare(state, r, c);
  const legal = [];
  for (const move of pseudo) {
    const boardCopy = cloneBoard(state.board);
    applyMoveToBoard(boardCopy, move, state);
    if (!isInCheck(boardCopy, piece.color)) {
      legal.push(move);
    }
  }
  return legal;
}

function allLegalMoves(state, color) {
  const moves = [];
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const piece = state.board[r][c];
      if (piece && piece.color === color) {
        moves.push(...legalMovesForSquare(state, r, c));
      }
    }
  }
  return moves;
}

function pieceLetter(type) {
  return type === 'P' ? '' : type;
}

function disambiguation(state, move, piece) {
  // Find other pieces of the same type/color that could also move to `to`.
  const [tr, tc] = move.to;
  const [fr, fc] = move.from;
  let sameFile = false, sameRank = false, other = false;
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      if (r === fr && c === fc) continue;
      const p = state.board[r][c];
      if (!p || p.color !== piece.color || p.type !== piece.type) continue;
      const otherMoves = legalMovesForSquare(state, r, c);
      if (otherMoves.some(m => m.to[0] === tr && m.to[1] === tc)) {
        other = true;
        if (c === fc) sameFile = true;
        if (r === fr) sameRank = true;
      }
    }
  }
  if (!other) return '';
  if (!sameFile) return FILES[fc];
  if (!sameRank) return String(8 - fr);
  return FILES[fc] + String(8 - fr);
}

function moveToSAN(state, move, captured) {
  if (move.castle === 'K') return 'O-O';
  if (move.castle === 'Q') return 'O-O-O';

  const piece = state.board[move.from[0]][move.from[1]];
  const isCapture = !!captured || move.enPassant;
  let san = '';

  if (piece.type === 'P') {
    if (isCapture) san += FILES[move.from[1]] + 'x';
    san += squareName(move.to[0], move.to[1]);
    if (move.promotion) san += '=' + move.promotion;
  } else {
    san += pieceLetter(piece.type);
    san += disambiguation(state, move, piece);
    if (isCapture) san += 'x';
    san += squareName(move.to[0], move.to[1]);
  }
  return san;
}

// Applies a move to the game state (mutates state), returns info about the move for UI purposes.
function makeMove(state, move) {
  const piece = state.board[move.from[0]][move.from[1]];
  if (!piece) throw new Error('No piece at source square');

  const prevSnapshot = {
    board: cloneBoard(state.board),
    turn: state.turn,
    castling: { ...state.castling },
    enPassant: state.enPassant ? { ...state.enPassant } : null,
    halfmoveClock: state.halfmoveClock,
    fullmoveNumber: state.fullmoveNumber,
  };

  const san = moveToSAN(state, move, state.board[move.to[0]][move.to[1]]);
  const captured = applyMoveToBoard(state.board, move, state);

  state.castling = updateCastlingRights(state.castling, piece, move.from, move.to);

  if (move.doubleStep) {
    const midRow = (move.from[0] + move.to[0]) / 2;
    state.enPassant = { r: midRow, c: move.from[1] };
  } else {
    state.enPassant = null;
  }

  if (piece.type === 'P' || captured || move.enPassant) {
    state.halfmoveClock = 0;
  } else {
    state.halfmoveClock += 1;
  }

  if (state.turn === 'b') state.fullmoveNumber += 1;
  state.turn = opposite(state.turn);

  const opponentInCheck = isInCheck(state.board, state.turn);
  const opponentMoves = allLegalMoves(state, state.turn);
  let finalSan = san;
  let status = 'ok';

  if (opponentMoves.length === 0) {
    if (opponentInCheck) {
      finalSan += '#';
      status = 'checkmate';
      state.result = 'checkmate';
    } else {
      status = 'stalemate';
      state.result = 'stalemate';
    }
  } else if (opponentInCheck) {
    finalSan += '+';
    status = 'check';
  }

  if (state.halfmoveClock >= 100 && state.result === null) {
    state.result = 'draw';
    status = 'draw';
  }

  state.history.push({ san: finalSan, move, captured, prevSnapshot, color: piece.color });

  return { san: finalSan, captured, status };
}

function undoMove(state) {
  const last = state.history.pop();
  if (!last) return false;
  const snap = last.prevSnapshot;
  state.board = snap.board;
  state.turn = snap.turn;
  state.castling = snap.castling;
  state.enPassant = snap.enPassant;
  state.halfmoveClock = snap.halfmoveClock;
  state.fullmoveNumber = snap.fullmoveNumber;
  state.result = null;
  return true;
}

if (typeof module !== 'undefined') {
  module.exports = {
    createInitialState, legalMovesForSquare, allLegalMoves, makeMove, undoMove,
    isInCheck, findKing, squareName, opposite,
  };
}
