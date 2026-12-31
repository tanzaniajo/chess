# Chess

Open `index.html` to play, or `analysis.html` to review a game. Both work straight from disk, with no install or server.

`analysis-single-file.html` is the whole review page in one file, engine included, so it can be copied or sent on its own. After changing the review page, rebuild it with `node build-single-file.js`.

The review page runs Stockfish on your own device, so there is no account, quota or daily limit:

- Load a PGN, a FEN, a PGN file, or games by Chess.com or Lichess username (this last one needs internet).
- Every move is graded from brilliant to blunder, with accuracy for each side, an evaluation graph and a short explanation.
- Move pieces at any point to explore a variation, and use Retry to look for a better move.
- Keys: left and right step through moves, up and down jump to the start and end, `f` flips the board.

Accuracy is fitted to Chess.com's published scores for 72 public games and lands about 4 points away on average. Grades use the expected-points limits reported for Chess.com, with this project's own rules for Brilliant, Great and Miss. Games loaded by Chess.com username show the official accuracy when Chess.com has one.

| File | Purpose |
| --- | --- |
| `review.js` | Win chance, accuracy, move grades, comments |
| `engine.js` | Stockfish workers |
| `analysis.js` | Board, move tree, import, saving |
