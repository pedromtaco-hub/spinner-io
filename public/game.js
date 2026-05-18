const socket = io();
const canvas = document.getElementById('canvas');
const ctx = canvas.getContext('2d');
const menu = document.getElementById('menu');

let W = canvas.width  = window.innerWidth;
let H = canvas.height = window.innerHeight;
window.addEventListener('resize', () => {
  W = canvas.width  = window.innerWidth;
  H = canvas.height = window.innerHeight;
});

const MAP = 3000;
let myId = null;
let gs = { players: {}, leaderboard: [] };
let mouse = { x: W/2, y: H/2 };
let explosions = [];
let hitNumbers = [];
let killFeed = [];
let playerName = 'Blade';
let playing = false;
let boostCD = false;
let flashColor = null, flashA = 0;
let upgradeNotif = null;
let upgradePoints = 0;
let myStats = { attack:1, defense:1, speed:1, spin:1 };
let respawnCountdown = 0;
let respawnInterval = null;
let shakeX = 0, shakeY = 0;

// Trail storage: { [id]: [{x, y, alpha}] }
const trails = {};
const TRAIL_LEN = 28;

// Smooth render positions (client-side interpolation)
const renderPos = {};

// ── Menu ──────────────────────────────────────────────────
document.getElementById('playBtn').addEventListener('click', startGame);
document.getElementById('nameInput').addEventListener('keydown', e => {
  if (e.key === 'Enter') startGame();
});
function startGame() {
  playerName = (document.getElementById('nameInput').value.trim() || 'Blade').slice(0, 16);
  socket.emit('setName', playerName);
  socket.emit('joinGame');
  menu.style.display = 'none';
  playing = true;
}

// ── Upgrades ──────────────────────────────────────────────
const UKEYS   = { '1':'attack','2':'defense','3':'speed','4':'spin' };
const ULABELS = { attack:'⚔ ATK', defense:'🛡 DEF', speed:'💨 SPD', spin:'🌀 SPIN' };
window.addEventListener('keydown', e => {
  if (!playing || upgradePoints < 1) return;
  const stat = UKEYS[e.key]; if (!stat) return;
  if (myStats[stat] >= 10) return;
  socket.emit('upgrade', stat);
  myStats[stat]++;
  upgradePoints--;
  upgradeNotif = { text: ULABELS[stat] + ' → Lv ' + myStats[stat], life: 90 };
});

// ── Shake ─────────────────────────────────────────────────
function shake(amt) {
  shakeX = (Math.random() - .5) * amt;
  shakeY = (Math.random() - .5) * amt;
}

// ── Socket ────────────────────────────────────────────────
socket.on('connect', () => { myId = socket.id; });

socket.on('gameState', (state) => {
  // Smooth interpolation: blend toward new server position
  for (const id in state.players) {
    const p = state.players[id];
    if (!renderPos[id]) {
      renderPos[id] = { x: p.x, y: p.y, angle: p.angle };
    }
    if (!trails[id]) trails[id] = [];
    if (p.alive) {
      // Push trail point at current render position
      trails[id].push({ x: renderPos[id].x, y: renderPos[id].y });
      if (trails[id].length > TRAIL_LEN) trails[id].shift();
    } else {
      trails[id] = [];
    }
  }
  // Clean up disconnected players
  for (const id in trails) {
    if (!state.players[id]) { delete trails[id]; delete renderPos[id]; }
  }
  gs = state;
  if (!myId) myId = socket.id;
  const me = gs.players[myId];
  if (me) { upgradePoints = me.upgradePoints; myStats = { ...me.stats }; }
});

socket.on('explosion', (data) => {
  shake(20);
  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * Math.PI * 2 + Math.random() * 0.3;
    const s = 3 + Math.random() * 9;
    explosions.push({
      x: data.x, y: data.y,
      vx: Math.cos(a) * s, vy: Math.sin(a) * s,
      color: data.color, r: 10 + Math.random() * 12,
      alpha: 1, life: 75,
    });
  }
});

socket.on('gotHit', (data) => {
  shake(7);
  flashColor = '#ff4444'; flashA = 0.13;
  hitNumbers.push({
    x: W / 2 + (Math.random() - .5) * 80,
    y: H / 2 - 70 + (Math.random() - .5) * 30,
    text: '-' + data.dmg + '%',
    color: '#ef4444', life: 55, vy: -1.8,
  });
});

socket.on('hitWall', () => {
  shake(12);
  flashColor = '#ff8800'; flashA = 0.18;
});

socket.on('exploded', () => {
  shake(28);
  flashColor = '#ef4444'; flashA = 0.75;
  respawnCountdown = 3;
  if (respawnInterval) clearInterval(respawnInterval);
  respawnInterval = setInterval(() => {
    respawnCountdown--;
    if (respawnCountdown <= 0) { clearInterval(respawnInterval); respawnInterval = null; }
  }, 1000);
});

socket.on('respawn', () => {
  respawnCountdown = 0;
  if (respawnInterval) { clearInterval(respawnInterval); respawnInterval = null; }
  flashA = 0;
  if (myId) trails[myId] = [];
});

socket.on('gotKill', (data) => {
  shake(10);
  flashColor = '#22c55e'; flashA = 0.3;
  upgradePoints = data.points;
  hitNumbers.push({
    x: W / 2, y: H / 2 - 90,
    text: '⚔ KO! +1 POINT',
    color: '#22c55e', life: 90, vy: -1.2,
  });
  const msg = '⚔ Eliminated ' + data.name + '!  +1 upgrade point';
  killFeed.unshift(msg);
  if (killFeed.length > 4) killFeed.length = 4;
  setTimeout(() => { const i = killFeed.indexOf(msg); if (i !== -1) killFeed.splice(i, 1); }, 4000);
});

// ── Input ─────────────────────────────────────────────────
canvas.addEventListener('mousemove', e => { mouse.x = e.clientX; mouse.y = e.clientY; });
canvas.addEventListener('click', () => {
  if (!playing || boostCD) return;
  socket.emit('boost'); boostCD = true;
  setTimeout(() => { boostCD = false; }, Math.max(300, 1000 - myStats.speed * 70));
});

setInterval(() => {
  if (!playing || !myId) return;
  const me = gs.players[myId];
  if (!me || !me.alive) return;
  socket.emit('move', {
    x: me.x + (mouse.x - W / 2),
    y: me.y + (mouse.y - H / 2),
  });
}, 1000 / 60);

// ── Helpers ───────────────────────────────────────────────
function pctCol(p) {
  if (p < 30) return '#22c55e';
  if (p < 60) return '#eab308';
  if (p < 85) return '#f97316';
  return '#ef4444';
}

function rr(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x+r, y);
  ctx.lineTo(x+w-r, y); ctx.quadraticCurveTo(x+w, y, x+w, y+r);
  ctx.lineTo(x+w, y+h-r); ctx.quadraticCurveTo(x+w, y+h, x+w-r, y+h);
  ctx.lineTo(x+r, y+h); ctx.quadraticCurveTo(x, y+h, x, y+h-r);
  ctx.lineTo(x, y+r); ctx.quadraticCurveTo(x, y, x+r, y);
  ctx.closePath();
}

// ── Trail ─────────────────────────────────────────────────
function drawTrail(id, color, radius, camX, camY) {
  const trail = trails[id];
  if (!trail || trail.length < 2) return;
  for (let i = 0; i < trail.length; i++) {
    const t = trail[i];
    const progress = i / trail.length;
    const alpha = progress * progress * 0.55;
    const r = radius * 0.55 * progress;
    if (r < 1) continue;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.arc(t.x - camX, t.y - camY, r, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.shadowBlur = 8;
    ctx.shadowColor = color;
    ctx.fill();
    ctx.restore();
  }
}

// ── Beyblade spinner ──────────────────────────────────────
function drawSpinner(x, y, radius, angle, color, name, pct, isMe, stats) {
  const blades = 4 + Math.floor((stats?.spin || 1) / 4);

  ctx.save();
  ctx.translate(x, y);

  // Outer glow
  const glow = ctx.createRadialGradient(0, 0, radius * .4, 0, 0, radius * 2.6);
  glow.addColorStop(0, color + '66');
  glow.addColorStop(1, 'transparent');
  ctx.beginPath(); ctx.arc(0, 0, radius * 2.6, 0, Math.PI * 2);
  ctx.fillStyle = glow; ctx.fill();

  ctx.rotate(angle);

  // Outer teeth ring
  const teeth = blades * 3;
  for (let i = 0; i < teeth; i++) {
    const a = (i / teeth) * Math.PI * 2;
    const tw = (Math.PI * 2 / teeth) * 0.72;
    ctx.beginPath();
    ctx.arc(0, 0, radius * 1.18, a - tw/2, a + tw/2);
    ctx.arc(0, 0, radius * 0.88, a + tw/2, a - tw/2, true);
    ctx.closePath();
    ctx.fillStyle = i % 2 === 0 ? color : color + 'bb';
    ctx.fill();
    ctx.strokeStyle = '#00000033'; ctx.lineWidth = 1; ctx.stroke();
  }

  // Outer ring base
  ctx.beginPath(); ctx.arc(0, 0, radius * .9, 0, Math.PI * 2);
  ctx.fillStyle = color + 'cc'; ctx.fill();
  ctx.strokeStyle = '#ffffff22'; ctx.lineWidth = 2; ctx.stroke();

  // Colored segments
  const segs = blades * 2;
  for (let i = 0; i < segs; i++) {
    const a  = (i / segs) * Math.PI * 2;
    const na = ((i+1) / segs) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, radius * .76, a, na);
    ctx.closePath();
    ctx.fillStyle = i % 2 === 0 ? color + 'ff' : '#ffffff22';
    ctx.fill();
    ctx.strokeStyle = '#00000033'; ctx.lineWidth = 1; ctx.stroke();
  }

  // Middle white ring
  ctx.beginPath(); ctx.arc(0, 0, radius * .55, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffffdd'; ctx.fill();
  ctx.strokeStyle = color; ctx.lineWidth = 3; ctx.stroke();

  // Inner blades
  for (let b = 0; b < blades; b++) {
    ctx.rotate((Math.PI * 2) / blades);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.bezierCurveTo(radius*.22, -radius*.18, radius*.52, -radius*.12, radius*.52, 0);
    ctx.bezierCurveTo(radius*.52, radius*.12, radius*.22, radius*.18, 0, 0);
    ctx.fillStyle = color; ctx.fill();
    ctx.strokeStyle = '#ffffff33'; ctx.lineWidth = 1; ctx.stroke();
  }

  // Center hub
  ctx.beginPath(); ctx.arc(0, 0, radius * .32, 0, Math.PI * 2);
  ctx.fillStyle = '#1a1a2e'; ctx.fill();
  ctx.strokeStyle = color; ctx.lineWidth = 3; ctx.stroke();

  // Center dot
  ctx.beginPath(); ctx.arc(0, 0, radius * .14, 0, Math.PI * 2);
  ctx.fillStyle = '#fff'; ctx.fill();

  // Tip
  ctx.beginPath(); ctx.arc(0, 0, radius * .07, 0, Math.PI * 2);
  ctx.fillStyle = '#aaa'; ctx.fill();

  ctx.restore();

  // % label
  ctx.font = 'bold ' + Math.max(12, Math.floor(radius * .52)) + 'px Arial';
  ctx.textAlign = 'center';
  ctx.fillStyle = pctCol(pct);
  ctx.fillText(pct + '%', x, y - radius * 1.3 - 10);

  // Name
  ctx.fillStyle = isMe ? '#fff' : '#ffffffaa';
  ctx.font = Math.max(10, Math.floor(radius * .36)) + 'px Arial';
  ctx.fillText(name, x, y - radius * 1.3 - 26);

  if (isMe) {
    ctx.beginPath(); ctx.arc(x, y, radius * 1.35, 0, Math.PI * 2);
    ctx.strokeStyle = '#ffffff44'; ctx.lineWidth = 2;
    ctx.setLineDash([7, 5]); ctx.stroke(); ctx.setLineDash([]);
  }
}

// ── Grid ─────────────────────────────────────────────────
function drawGrid(camX, camY) {
  // Small grid
  ctx.strokeStyle = '#ffffff07'; ctx.lineWidth = 1;
  const sg = 80;
  for (let x = (-camX % sg + sg) % sg; x < W; x += sg) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
  }
  for (let y = (-camY % sg + sg) % sg; y < H; y += sg) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
  }
  // Big grid
  ctx.strokeStyle = '#ffffff13'; ctx.lineWidth = 1.5;
  const bg = 400;
  for (let x = (-camX % bg + bg) % bg; x < W; x += bg) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
  }
  for (let y = (-camY % bg + bg) % bg; y < H; y += bg) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
  }
  // Center cross
  ctx.strokeStyle = '#a855f733'; ctx.lineWidth = 1.5;
  ctx.setLineDash([10, 8]);
  const cx = MAP / 2 - camX, cy = MAP / 2 - camY;
  ctx.beginPath(); ctx.moveTo(cx, 0); ctx.lineTo(cx, H); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(0, cy); ctx.lineTo(W, cy); ctx.stroke();
  ctx.setLineDash([]);
}

// ── Upgrade panel ─────────────────────────────────────────
function drawUpgradePanel(stats, points) {
  const rows = [
    { k:'1', label:'⚔ ATK',  stat:'attack',  col:'#ef4444' },
    { k:'2', label:'🛡 DEF',  stat:'defense', col:'#3b82f6' },
    { k:'3', label:'💨 SPD',  stat:'speed',   col:'#22c55e' },
    { k:'4', label:'🌀 SPIN', stat:'spin',    col:'#a855f7' },
  ];
  const px = 14, bw = 96, rh = 30, gap = 6;
  const panelH = rows.length * (rh + gap) + 50;
  let py = H - panelH - 80;

  ctx.fillStyle = '#00000099';
  rr(px - 8, py - 40, 215, panelH + 10, 10); ctx.fill();
  ctx.strokeStyle = points > 0 ? '#a855f7aa' : '#ffffff11';
  ctx.lineWidth = 1; ctx.stroke();

  ctx.font = 'bold 12px Arial'; ctx.textAlign = 'left';
  ctx.fillStyle = points > 0 ? '#a855f7' : '#ffffff55';
  ctx.fillText(
    points > 0 ? '⬆ ' + points + ' point' + (points > 1 ? 's!' : '!') : 'Upgrades (earn by killing)',
    px, py - 20
  );

  rows.forEach(({ k, label, stat, col }) => {
    const val = stats[stat] || 1;
    const canUp = points > 0 && val < 10;
    ctx.fillStyle = '#ffffff22'; ctx.fillRect(px, py, bw, rh - 8);
    ctx.fillStyle = col + (canUp ? 'ff' : '88');
    ctx.fillRect(px, py, bw * (val / 10), rh - 8);
    ctx.fillStyle = canUp ? '#fff' : '#ffffff77';
    ctx.font = (canUp ? 'bold ' : '') + '12px Arial'; ctx.textAlign = 'left';
    ctx.fillText('[' + k + '] ' + label + '  ' + val + '/10', px + bw + 8, py + 14);
    py += rh + gap;
  });
}

// ── Main draw loop ────────────────────────────────────────
function draw() {
  requestAnimationFrame(draw);
  if (!playing || !myId) return;

  const me = gs.players[myId];

  // Smooth camera interpolation
  if (!renderPos[myId] && me) renderPos[myId] = { x: me.x, y: me.y };
  if (me?.alive && renderPos[myId]) {
    renderPos[myId].x += (me.x - renderPos[myId].x) * 0.18;
    renderPos[myId].y += (me.y - renderPos[myId].y) * 0.18;
  }

  const camX = me?.alive && renderPos[myId] ? renderPos[myId].x - W / 2 : 0;
  const camY = me?.alive && renderPos[myId] ? renderPos[myId].y - H / 2 : 0;

  // Decay shake smoothly
  shakeX *= 0.72; shakeY *= 0.72;

  ctx.save();
  ctx.translate(Math.round(shakeX), Math.round(shakeY));

  // Background
  ctx.fillStyle = '#0a0a18';
  ctx.fillRect(-20, -20, W + 40, H + 40);

  // Stars parallax
  for (let i = 0; i < 200; i++) {
    const sx = ((i * 139 + Math.abs(camX) * .06) % W + W) % W;
    const sy = ((i * 97  + Math.abs(camY) * .06) % H + H) % H;
    const big = i % 8 === 0;
    ctx.fillStyle = big ? '#ffffff30' : '#ffffff10';
    ctx.fillRect(sx, sy, big ? 2 : 1, big ? 2 : 1);
  }

  // Grid
  drawGrid(camX, camY);

  // Map border glow
  ctx.save();
  ctx.shadowBlur = 32; ctx.shadowColor = '#a855f7';
  ctx.strokeStyle = '#a855f788'; ctx.lineWidth = 6;
  ctx.strokeRect(-camX, -camY, MAP, MAP);
  ctx.restore();

  // Red wall danger zone
  if (me?.alive) {
    const margin = 180;
    if (me.x < margin || me.x > MAP - margin || me.y < margin || me.y > MAP - margin) {
      ctx.save();
      ctx.globalAlpha = 0.07 + 0.05 * Math.sin(Date.now() / 130);
      ctx.fillStyle = '#ef4444';
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
    }
  }

  // ── Trails FIRST (behind spinners) ──
  for (const id in gs.players) {
    const p = gs.players[id];
    if (!p?.alive) continue;
    drawTrail(id, p.color, p.radius, camX, camY);
  }

  // Explosions
  explosions = explosions.filter(e => e.life > 0);
  for (const e of explosions) {
    ctx.save(); ctx.globalAlpha = Math.max(0, e.alpha);
    ctx.beginPath(); ctx.arc(e.x - camX, e.y - camY, e.r, 0, Math.PI * 2);
    ctx.fillStyle = e.color;
    ctx.shadowBlur = 16; ctx.shadowColor = e.color;
    ctx.fill(); ctx.restore();
    e.x += e.vx; e.y += e.vy;
    e.vx *= .91; e.vy *= .91;
    e.r  *= .96; e.alpha -= 1 / e.life; e.life--;
  }

  // ── Players ──
  for (const id in gs.players) {
    const p = gs.players[id];
    if (!p?.alive) continue;

    // Smooth render position per player
    if (!renderPos[id]) renderPos[id] = { x: p.x, y: p.y, angle: p.angle };
    renderPos[id].x += (p.x - renderPos[id].x) * 0.22;
    renderPos[id].y += (p.y - renderPos[id].y) * 0.22;
    renderPos[id].angle = p.angle; // angle is fast so no interpolate

    drawSpinner(
      renderPos[id].x - camX,
      renderPos[id].y - camY,
      p.radius, p.angle,
      p.color, p.name,
      p.percentage, id === myId, p.stats
    );
  }

  // Screen flash
  if (flashA > 0) {
    ctx.fillStyle = flashColor; ctx.globalAlpha = flashA;
    ctx.fillRect(0, 0, W, H); ctx.globalAlpha = 1;
    flashA = Math.max(0, flashA - 0.04);
  }

  ctx.restore(); // end shake

  // ── Dead overlay ──
  if (me && !me.alive) {
    ctx.fillStyle = '#000000bb'; ctx.fillRect(0, 0, W, H);
    ctx.save();
    ctx.fillStyle = '#ef4444'; ctx.font = 'bold 62px Arial'; ctx.textAlign = 'center';
    ctx.shadowBlur = 40; ctx.shadowColor = '#ef4444';
    ctx.fillText('💥 EXPLODED!', W/2, H/2 - 70);
    ctx.restore();

    if (respawnCountdown > 0) {
      const col = respawnCountdown === 1 ? '#ef4444' : respawnCountdown === 2 ? '#f97316' : '#eab308';
      ctx.save();
      ctx.font = 'bold 130px Arial'; ctx.textAlign = 'center';
      ctx.globalAlpha = 0.95;
      ctx.fillStyle = col;
      ctx.shadowBlur = 60; ctx.shadowColor = col;
      ctx.fillText(String(respawnCountdown), W/2, H/2 + 55);
      ctx.restore();
      ctx.fillStyle = '#ffffff55'; ctx.font = '20px Arial'; ctx.textAlign = 'center';
      ctx.fillText('Respawning in ' + respawnCountdown + '...', W/2, H/2 + 105);
    } else {
      ctx.fillStyle = '#22c55e'; ctx.font = 'bold 28px Arial'; ctx.textAlign = 'center';
      ctx.shadowBlur = 20; ctx.shadowColor = '#22c55e';
      ctx.fillText('Respawning now...', W/2, H/2 + 30);
      ctx.shadowBlur = 0;
    }
    return;
  }

  // Damage bar
  if (me?.alive) {
    const bw = 340, bh = 28, bx = W/2 - 170, by = H - 66;
    ctx.fillStyle = '#00000099'; rr(bx-10, by-10, bw+20, bh+20, 8); ctx.fill();
    ctx.fillStyle = '#1a1a2e'; ctx.fillRect(bx, by, bw, bh);
    const pct = Math.min(me.percentage / 100, 1);
    const grad = ctx.createLinearGradient(bx, 0, bx + bw, 0);
    grad.addColorStop(0, '#22c55e'); grad.addColorStop(.5, '#eab308');
    grad.addColorStop(.8, '#f97316'); grad.addColorStop(1, '#ef4444');
    ctx.fillStyle = grad; ctx.fillRect(bx, by, bw * pct, bh);
    if (me.percentage > 70 && Math.floor(Date.now() / 170) % 2 === 0) {
      ctx.fillStyle = '#ffffff22'; ctx.fillRect(bx, by, bw * pct, bh);
    }
    ctx.fillStyle = '#fff'; ctx.font = 'bold 15px Arial'; ctx.textAlign = 'center';
    ctx.fillText(me.percentage + '% DAMAGE', W/2, by + 20);
    ctx.fillStyle = boostCD ? '#ffffff33' : '#ffffffaa';
    ctx.font = '12px Arial'; ctx.textAlign = 'right';
    ctx.fillText(boostCD ? '⚡ Recharging...' : '⚡ Click to DASH!', W - 14, H - 14);
  }

  // Floating hit numbers
  hitNumbers = hitNumbers.filter(n => n.life > 0);
  for (const n of hitNumbers) {
    ctx.globalAlpha = Math.min(1, n.life / 18);
    ctx.fillStyle = n.color;
    ctx.font = 'bold ' + (n.text.includes('KO') ? '22px' : '17px') + ' Arial';
    ctx.textAlign = 'center';
    ctx.fillText(n.text, n.x, n.y);
    ctx.globalAlpha = 1;
    n.y += n.vy; n.life--;
  }

  // Upgrade panel
  if (me?.alive) drawUpgradePanel(myStats, upgradePoints);

  // Upgrade notif
  if (upgradeNotif) {
    ctx.globalAlpha = Math.min(1, upgradeNotif.life / 25);
    ctx.fillStyle = '#a855f7'; ctx.font = 'bold 22px Arial'; ctx.textAlign = 'center';
    ctx.fillText('✅ ' + upgradeNotif.text, W/2, H/2 - 90);
    ctx.globalAlpha = 1;
    upgradeNotif.life--;
    if (upgradeNotif.life <= 0) upgradeNotif = null;
  }

  // Kill feed
  killFeed.forEach((msg, i) => {
    ctx.fillStyle = '#00000088'; rr(10, 10 + i * 32, 370, 26, 6); ctx.fill();
    ctx.fillStyle = '#22c55e'; ctx.font = 'bold 12px Arial'; ctx.textAlign = 'left';
    ctx.fillText(msg, 16, 28 + i * 32);
  });

  // Leaderboard
  const lb = gs.leaderboard || [];
  const lx = W - 228;
  ctx.fillStyle = '#00000099'; rr(lx, 10, 216, lb.length * 30 + 54, 10); ctx.fill();
  ctx.strokeStyle = '#a855f733'; ctx.lineWidth = 1; ctx.stroke();
  ctx.fillStyle = '#a855f7'; ctx.font = 'bold 13px Arial'; ctx.textAlign = 'right';
  ctx.fillText('🌀 LEADERBOARD', W - 18, 34);
  lb.forEach((e, i) => {
    const im = e.name === playerName;
    ctx.fillStyle = im ? '#a855f7' : '#ffffffbb';
    ctx.font = (im ? 'bold ' : '') + '12px Arial';
    ctx.fillText((i+1) + '. ' + e.name + '  ☠' + e.kills + '  ' + e.percentage + '%', W - 18, 60 + i * 30);
  });
}

draw();