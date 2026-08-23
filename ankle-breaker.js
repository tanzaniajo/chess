(() => {
  const W = 400, H = 600;
  const canvas = document.getElementById('court');
  const ctx = canvas.getContext('2d');

  const scoreEl = document.getElementById('score');
  const bestEl = document.getElementById('best');
  const comboEl = document.getElementById('combo');
  const livesEl = document.getElementById('lives');
  const startScreen = document.getElementById('start-screen');
  const gameOverScreen = document.getElementById('game-over-screen');
  const finalScoreEl = document.getElementById('final-score');
  const newBestEl = document.getElementById('new-best');
  const startBtn = document.getElementById('start-btn');
  const restartBtn = document.getElementById('restart-btn');
  const crossoverBtn = document.getElementById('crossover-btn');

  const HOOP = { x: W / 2, y: 62, r: 11 };
  const START_POS = { x: W / 2, y: 520 };
  const MAX_LIVES = 5;
  const SHOT_CLOCK_MAX = 10;

  let highScore = 0;
  try { highScore = parseInt(localStorage.getItem('ankleBreakerHighScore'), 10) || 0; } catch (e) { highScore = 0; }
  bestEl.textContent = highScore;

  const keys = new Set();
  let touchActive = false;
  let touchTarget = { x: START_POS.x, y: START_POS.y };

  window.addEventListener('keydown', (e) => {
    const k = e.key.toLowerCase();
    if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'w', 'a', 's', 'd', ' '].includes(k)) {
      e.preventDefault();
    }
    keys.add(k);
    if (k === ' ') attemptCrossover();
  });
  window.addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));

  function canvasPoint(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((clientX - rect.left) / rect.width) * W,
      y: ((clientY - rect.top) / rect.height) * H,
    };
  }

  canvas.addEventListener('pointerdown', (e) => {
    touchActive = true;
    touchTarget = canvasPoint(e.clientX, e.clientY);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (touchActive) touchTarget = canvasPoint(e.clientX, e.clientY);
  });
  window.addEventListener('pointerup', () => { touchActive = false; });

  crossoverBtn.addEventListener('click', () => attemptCrossover());

  let state = 'idle'; // idle | playing | over
  let score = 0, lives = MAX_LIVES, combo = 0, basketsMade = 0, level = 1;
  let shotClock = SHOT_CLOCK_MAX;
  let particles = [];
  let shake = 0;

  const player = { x: START_POS.x, y: START_POS.y, r: 14, vx: 0, vy: 0, lastDirX: 1, crossoverCd: 0, invuln: 0, dashT: 0, dashDx: 0, dashDy: 0 };
  const defender = { x: W / 2, y: 300, r: 15, broken: false, brokenT: 0, wobble: 0 };

  function guardSpotFor(px, py) {
    const dx = HOOP.x - px, dy = HOOP.y - py;
    const len = Math.hypot(dx, dy) || 1;
    const standoff = 78;
    return { x: px + (dx / len) * standoff, y: py + (dy / len) * standoff };
  }

  function resetPossession(fullResetDefender) {
    player.x = START_POS.x;
    player.y = START_POS.y;
    player.vx = 0; player.vy = 0;
    player.invuln = 0.4;
    shotClock = SHOT_CLOCK_MAX;
    if (fullResetDefender) {
      const spot = guardSpotFor(player.x, player.y);
      defender.x = spot.x;
      defender.y = spot.y;
      defender.broken = false;
      defender.brokenT = 0;
    }
  }

  function updateHud() {
    scoreEl.textContent = score;
    bestEl.textContent = highScore;
    comboEl.textContent = 'x' + combo;
    livesEl.textContent = '❤'.repeat(Math.max(lives, 0)) + '🖤'.repeat(MAX_LIVES - Math.max(lives, 0));
  }

  function addParticle(x, y, text, color) {
    particles.push({ x, y, text, color, life: 1, vy: -40 });
  }

  function attemptCrossover() {
    if (state !== 'playing') return;
    if (player.crossoverCd > 0) return;
    player.crossoverCd = 0.45;

    let dirX = touchActive ? Math.sign(touchTarget.x - player.x) || player.lastDirX : (
      (keys.has('arrowright') || keys.has('d')) ? 1 :
      (keys.has('arrowleft') || keys.has('a')) ? -1 : player.lastDirX
    );
    if (dirX === 0) dirX = player.lastDirX;

    player.dashT = 0.18;
    player.dashDx = dirX;
    player.dashDy = 0;
    player.invuln = 0.35;

    const dist = Math.hypot(player.x - defender.x, player.y - defender.y);
    const inRange = dist <= 95 && !defender.broken;

    if (!inRange) {
      return; // just a repositioning dash, no roll
    }

    const proximity = Math.max(0, 1 - dist / 95);
    const awarenessPenalty = Math.min(0.3, level * 0.035);
    const chance = Math.min(0.9, Math.max(0.15, proximity * 0.9 - awarenessPenalty));

    if (Math.random() < chance) {
      defender.broken = true;
      defender.brokenT = 1.1 + Math.random() * 0.3;
      combo += 1;
      const pts = 10 + Math.min(combo, 8) * 5;
      score += pts;
      addParticle(defender.x, defender.y - 20, 'ANKLE BROKEN! +' + pts, '#ff8c32');
      shake = 8;
    } else {
      combo = 0;
      addParticle(defender.x, defender.y - 20, 'blocked', '#8a8a99');
    }
    updateHud();
  }

  function turnover() {
    lives -= 1;
    combo = 0;
    shake = 12;
    addParticle(player.x, player.y - 20, 'TURNOVER', '#e8483a');
    updateHud();
    if (lives <= 0) {
      endGame();
    } else {
      resetPossession(true);
    }
  }

  function scoreBasket() {
    basketsMade += 1;
    const pts = 20 + combo * 5;
    score += pts;
    level = Math.floor(basketsMade / 3) + 1;
    addParticle(HOOP.x, HOOP.y + 10, '+' + pts, '#6aff9c');
    updateHud();
    resetPossession(true);
  }

  function endGame() {
    state = 'over';
    let isNew = false;
    if (score > highScore) {
      highScore = score;
      isNew = true;
      try { localStorage.setItem('ankleBreakerHighScore', String(highScore)); } catch (e) { /* ignore */ }
    }
    finalScoreEl.textContent = 'Score: ' + score;
    newBestEl.classList.toggle('hidden', !isNew);
    gameOverScreen.classList.remove('hidden');
    updateHud();
  }

  function startGame() {
    score = 0; lives = MAX_LIVES; combo = 0; basketsMade = 0; level = 1;
    particles = [];
    startScreen.classList.add('hidden');
    gameOverScreen.classList.add('hidden');
    resetPossession(true);
    state = 'playing';
    updateHud();
  }

  startBtn.addEventListener('click', startGame);
  restartBtn.addEventListener('click', startGame);

  function updatePlayer(dt) {
    player.crossoverCd = Math.max(0, player.crossoverCd - dt);
    player.invuln = Math.max(0, player.invuln - dt);

    let dx = 0, dy = 0;
    if (touchActive) {
      dx = touchTarget.x - player.x;
      dy = touchTarget.y - player.y;
      const len = Math.hypot(dx, dy);
      if (len > 4) { dx /= len; dy /= len; } else { dx = 0; dy = 0; }
    } else {
      if (keys.has('arrowleft') || keys.has('a')) dx -= 1;
      if (keys.has('arrowright') || keys.has('d')) dx += 1;
      if (keys.has('arrowup') || keys.has('w')) dy -= 1;
      if (keys.has('arrowdown') || keys.has('s')) dy += 1;
      const len = Math.hypot(dx, dy);
      if (len > 0) { dx /= len; dy /= len; }
    }
    if (dx !== 0) player.lastDirX = Math.sign(dx);

    const speed = 210;
    player.vx = dx * speed;
    player.vy = dy * speed;

    if (player.dashT > 0) {
      player.dashT -= dt;
      player.x += player.dashDx * 280 * dt;
    }

    player.x += player.vx * dt;
    player.y += player.vy * dt;

    player.x = Math.max(player.r, Math.min(W - player.r, player.x));
    player.y = Math.max(player.r + 8, Math.min(H - player.r - 8, player.y));
  }

  function updateDefender(dt) {
    if (defender.broken) {
      defender.brokenT -= dt;
      defender.wobble += dt * 14;
      if (defender.brokenT <= 0) {
        defender.broken = false;
      }
      return;
    }
    const predictX = player.x + player.vx * 0.12;
    const predictY = player.y + player.vy * 0.12;
    const spot = guardSpotFor(predictX, predictY);
    const dx = spot.x - defender.x, dy = spot.y - defender.y;
    const dist = Math.hypot(dx, dy) || 1;
    const speed = Math.min(255, 145 + level * 9);
    const step = Math.min(dist, speed * dt);
    defender.x += (dx / dist) * step;
    defender.y += (dy / dist) * step;
  }

  function checkCollisions() {
    const dist = Math.hypot(player.x - defender.x, player.y - defender.y);
    if (!defender.broken && player.invuln <= 0 && dist < player.r + defender.r - 4) {
      turnover();
      return;
    }
    const hoopDist = Math.hypot(player.x - HOOP.x, player.y - HOOP.y);
    if (hoopDist < HOOP.r + player.r - 2) {
      scoreBasket();
    }
  }

  function updateShotClock(dt) {
    shotClock -= dt;
    if (shotClock <= 0) {
      turnover();
    }
  }

  function drawCourt() {
    ctx.fillStyle = '#c98a4b';
    ctx.fillRect(0, 0, W, H);

    ctx.strokeStyle = 'rgba(244,228,200,0.55)';
    ctx.lineWidth = 3;

    // border
    ctx.strokeRect(6, 6, W - 12, H - 12);

    // key / paint
    ctx.strokeRect(W / 2 - 70, 0, 140, 170);

    // free-throw circle
    ctx.beginPath();
    ctx.arc(W / 2, 170, 45, 0, Math.PI * 2);
    ctx.stroke();

    // center circle
    ctx.beginPath();
    ctx.arc(W / 2, H - 60, 50, 0, Math.PI * 2);
    ctx.stroke();

    // three point arc
    ctx.beginPath();
    ctx.arc(W / 2, 40, 220, 0.25 * Math.PI, 0.75 * Math.PI);
    ctx.stroke();

    // backboard + rim
    ctx.fillStyle = '#eee';
    ctx.fillRect(W / 2 - 24, 18, 48, 6);
    ctx.strokeStyle = '#ff5c1a';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(HOOP.x, HOOP.y, HOOP.r, 0, Math.PI * 2);
    ctx.stroke();
  }

  function drawShotClock() {
    const pct = Math.max(0, shotClock / SHOT_CLOCK_MAX);
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.fillRect(W / 2 - 40, H - 24, 80, 10);
    ctx.fillStyle = pct < 0.3 ? '#e8483a' : '#ffd166';
    ctx.fillRect(W / 2 - 40, H - 24, 80 * pct, 10);
  }

  function drawPlayer() {
    ctx.save();
    if (player.invuln > 0) ctx.globalAlpha = 0.6 + 0.4 * Math.sin(Date.now() / 40);
    ctx.fillStyle = '#6aa9ff';
    ctx.beginPath();
    ctx.arc(player.x, player.y, player.r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#1a1a1f';
    ctx.beginPath();
    ctx.arc(player.x + player.lastDirX * 6, player.y + 4, 3.5, 0, Math.PI * 2);
    ctx.fill();
    // basketball
    ctx.fillStyle = '#ff8c32';
    ctx.beginPath();
    ctx.arc(player.x + player.lastDirX * 16, player.y + 10, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawDefender() {
    ctx.save();
    ctx.translate(defender.x, defender.y);
    if (defender.broken) {
      ctx.rotate(Math.PI / 2 + Math.sin(defender.wobble) * 0.08);
      ctx.globalAlpha = 0.85;
    }
    ctx.fillStyle = defender.broken ? '#8a8a99' : '#e8483a';
    ctx.beginPath();
    ctx.ellipse(0, 0, defender.r, defender.broken ? defender.r * 0.7 : defender.r, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    if (defender.broken) {
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 16px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('!', defender.x, defender.y - 24);
    }
  }

  function drawParticles(dt) {
    ctx.textAlign = 'center';
    particles.forEach((p) => {
      p.y += p.vy * dt;
      p.life -= dt * 0.9;
      ctx.globalAlpha = Math.max(0, p.life);
      ctx.fillStyle = p.color;
      ctx.font = 'bold 13px sans-serif';
      ctx.fillText(p.text, p.x, p.y);
    });
    ctx.globalAlpha = 1;
    particles = particles.filter((p) => p.life > 0);
  }

  let lastTime = performance.now();
  function loop(now) {
    let dt = (now - lastTime) / 1000;
    lastTime = now;
    dt = Math.min(dt, 0.05);

    ctx.save();
    if (shake > 0) {
      shake -= dt * 40;
      ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);
    }

    ctx.clearRect(-20, -20, W + 40, H + 40);
    drawCourt();

    if (state === 'playing') {
      updatePlayer(dt);
      updateDefender(dt);
      checkCollisions();
      updateShotClock(dt);
      drawShotClock();
    }

    drawDefender();
    drawPlayer();
    drawParticles(dt);

    ctx.restore();
    requestAnimationFrame(loop);
  }

  updateHud();
  requestAnimationFrame(loop);
})();
