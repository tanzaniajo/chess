/* Runs Stockfish in Web Workers. Everything happens on the viewer's own device. */
let engineFiles = null;
function loadEngineFiles() {
  return engineFiles ||= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    const unpack = () => {
      // The binary is handed over in a message, and the engine's own download call is answered with it.
      const shim = `{ let give; const wasm = new Promise(r => give = r);
        self.addEventListener('message', e => { if (e.data instanceof ArrayBuffer) { e.stopImmediatePropagation(); give(e.data); } });
        self.fetch = () => wasm.then(b => new Response(b, { headers: { 'content-type': 'application/wasm', 'content-length': String(b.byteLength) } })); }\n`;
      const url = URL.createObjectURL(new Blob([shim, window.STOCKFISH_JS], { type: 'text/javascript' }));
      const bytes = Uint8Array.from(atob(window.STOCKFISH_WASM), c => c.charCodeAt(0));
      window.STOCKFISH_JS = window.STOCKFISH_WASM = null;
      resolve({ url, bytes });
    };
    // The single-file build already carries the engine inside the page.
    if (window.STOCKFISH_JS) return unpack();
    s.src = 'vendor/stockfish.js';
    s.onload = unpack;
    s.onerror = () => reject(new Error('vendor/stockfish.js could not be loaded'));
    document.head.append(s);
  });
}

class Engine {
  constructor() { this.job = null; this.latest = 0; this.idle = Promise.resolve(); }

  start() {
    return this.ready ||= loadEngineFiles().then(({ url, bytes }) => new Promise((resolve, reject) => {
      const w = this.worker = new Worker(url + '#stockfish.wasm');
      w.onerror = e => reject(new Error(e.message || 'the engine worker failed to start'));
      w.onmessage = e => {
        const line = String(e.data);
        if (line === 'readyok') resolve(); else this.read(line);
      };
      w.postMessage(bytes.slice().buffer);
      for (const c of ['uci', 'setoption name Hash value 32', 'isready']) w.postMessage(c);
    }));
  }

  // Resolves with the final eval, or null when a newer request or stop() replaced this one before it began.
  async analyse(fen, { depth, lines, legal, onInfo }) {
    const id = ++this.latest;
    await this.start();
    if (this.job) this.worker.postMessage('stop');
    while (this.job) await this.idle;
    if (id !== this.latest) return null;
    let done;
    this.idle = new Promise(r => done = r);
    return new Promise(resolve => {
      this.job = { sign: fen.split(' ')[1] === 'w' ? 1 : -1, want: Math.min(lines, legal), byDepth: {}, best: null, onInfo,
        finish: r => { this.job = null; done(); resolve(r); } };
      this.worker.postMessage('setoption name MultiPV value ' + lines);
      this.worker.postMessage('position fen ' + fen);
      this.worker.postMessage(depth >= 99 ? 'go infinite' : 'go depth ' + depth);
    });
  }
  stop() { this.latest++; if (this.job) this.worker.postMessage('stop'); }

  read(line) {
    const job = this.job;
    if (!job) return;
    if (line.startsWith('bestmove')) return job.finish(job.best);
    const m = line.match(/^info depth (\d+) .*?multipv (\d+) score (cp|mate) (-?\d+) (?!lowerbound|upperbound).*? pv (.+)/);
    if (!m) return;
    const depth = +m[1], set = job.byDepth[depth] ||= [];
    set[m[2] - 1] = { [m[3]]: m[4] * job.sign || 0, pv: m[5].trim().split(/\s+/).slice(0, 14) };
    if (set.filter(Boolean).length < job.want) return;
    job.best = { depth, lines: set.slice() };
    job.onInfo?.(job.best);
  }
}
