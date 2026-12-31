// Merges analysis.html with its styles, scripts and engine into analysis-single-file.html.
const fs = require('fs');
const path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, f), 'utf8');

const script = f => {
  const code = read(f);
  if (/<\/script|<!--/i.test(code)) throw new Error(f + ' contains text that would end an inline script early');
  return `<script>\n${code}\n</script>`;
};
const html = read('analysis.html')
  .replace(/<link rel="stylesheet" href="([^"]+)">/g, (_, f) => `<style>\n${read(f)}\n</style>`)
  .replace(/<script src="([^"]+)"><\/script>/g, (_, f) => (f === 'engine.js' ? script('vendor/stockfish.js') + '\n' : '') + script(f))
  .replace('<head>', () => `<head>
<!-- Contains Stockfish.js 18 (GPLv3, https://github.com/nmrugg/stockfish.js), chess.js (BSD-2-Clause),
     opening names from lichess-org/chess-openings (CC0) and the Cburnett pieces (GPLv2+ / BSD / CC BY-SA 3.0). -->`);

if (/(?:src|href)="(?!data:|#|https?:)[^"]+\.(?:js|css)"/.test(html.replace(/<script>[\s\S]*?<\/script>/g, ''))) throw new Error('a file was left out');
fs.writeFileSync(path.join(__dirname, 'analysis-single-file.html'), html);
console.log(`analysis-single-file.html, ${(html.length / 1e6).toFixed(1)} MB`);
