# Chess

Open `index.html` to play, or `analysis.html` to review a game. Both work straight from disk, with no install or server.

The review page runs Stockfish on your own device, so there is no account, quota or daily limit:

- Load a PGN, a FEN, a PGN file, or games by Chess.com or Lichess username (this last one needs internet).
- Every move is graded from brilliant to blunder, with accuracy for each side, an evaluation graph and a short explanation.
- Move pieces at any point to explore a variation, and use Retry to look for a better move.
- Keys: left and right step through moves, up and down jump to the start and end, `f` flips the board.

Grades and accuracy use published win-chance formulas, so they will be close to, but not the same as, Chess.com's own numbers.

| File | Purpose |
| --- | --- |
| `review.js` | Win chance, accuracy, move grades, comments |
| `engine.js` | Stockfish workers |
| `analysis.js` | Board, move tree, import, saving |
