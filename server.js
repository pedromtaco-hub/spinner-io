const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);
app.use(express.static('public'));

const MAP_SIZE = 3000;
const players = {};
const COLORS = ['#a855f7','#3b82f6','#ec4899','#06b6d4','#f97316','#22c55e','#eab308','#ef4444'];

function makePlayer(id) {
  return {
    id, name: 'Blade',
    x: 600 + Math.random() * (MAP_SIZE - 1200),
    y: 600 + Math.random() * (MAP_SIZE - 1200),
    vx: 0, vy: 0,
    angle: 0, angularVel: 0.15,
    percentage: 0,
    color: COLORS[Math.floor(Math.random() * COLORS.length)],
    radius: 32, alive: true,
    respawnTimer: 0, boostCooldown: 0,
    lastHitBy: null,
    targetX: MAP_SIZE / 2, targetY: MAP_SIZE / 2,
    kills: 0, upgradePoints: 0,
    stats: { attack: 1, defense: 1, speed: 1, spin: 1 },
    hitFlash: 0,
  };
}

io.on('connection', (socket) => {
  console.log('Player joined:', socket.id);

  socket.on('setName', (name) => {
    if (players[socket.id]) players[socket.id].name = String(name || 'Blade').slice(0, 16);
  });

  socket.on('joinGame', () => {
    players[socket.id] = makePlayer(socket.id);
  });

  socket.on('move', (data) => {
    const p = players[socket.id];
    if (!p || !p.alive || typeof data.x !== 'number') return;
    p.targetX = data.x;
    p.targetY = data.y;
  });

  socket.on('boost', () => {
    const p = players[socket.id];
    if (!p || !p.alive || p.boostCooldown > 0) return;
    const dx = p.targetX - p.x;
    const dy = p.targetY - p.y;
    const d = Math.sqrt(dx * dx + dy * dy);
    if (d > 5) {
      const spd = 24 + p.stats.speed * 5;
      p.vx += (dx / d) * spd;
      p.vy += (dy / d) * spd;
    }
    p.boostCooldown = Math.max(20, 60 - p.stats.speed * 6);
    p.angularVel = Math.min(0.65, 0.35 + p.stats.spin * 0.06);
  });

  socket.on('upgrade', (stat) => {
    const p = players[socket.id];
    if (!p || p.upgradePoints < 1) return;
    if (!['attack','defense','speed','spin'].includes(stat)) return;
    if (p.stats[stat] >= 10) return;
    p.stats[stat]++;
    p.upgradePoints--;
    p.radius = 28 + p.stats.defense * 2;
  });

  socket.on('disconnect', () => {
    delete players[socket.id];
  });
});

setInterval(() => {
  const alive = [];

  for (const id in players) {
    const p = players[id];

    if (!p.alive) {
      p.respawnTimer--;
      if (p.respawnTimer <= 0) {
        p.alive = true; p.percentage = 0;
        p.x = 600 + Math.random() * (MAP_SIZE - 1200);
        p.y = 600 + Math.random() * (MAP_SIZE - 1200);
        p.vx = 0; p.vy = 0; p.lastHitBy = null; p.hitFlash = 0;
        io.to(id).emit('respawn');
      }
      continue;
    }

    alive.push(p);

    // Smooth steer
    const dx = p.targetX - p.x;
    const dy = p.targetY - p.y;
    const d = Math.sqrt(dx * dx + dy * dy);
    if (d > 5) {
      const accel = 0.8 + p.stats.speed * 0.18;
      p.vx += (dx / d) * accel;
      p.vy += (dy / d) * accel;
    }

    // Speed cap
    const spd = Math.sqrt(p.vx * p.vx + p.vy * p.vy);
    const maxSpd = 14 + p.stats.speed * 2.2;
    if (spd > maxSpd) { p.vx = (p.vx / spd) * maxSpd; p.vy = (p.vy / spd) * maxSpd; }

    // Smooth friction
    p.vx *= 0.91; p.vy *= 0.91;
    p.x += p.vx; p.y += p.vy;
    p.angle = (p.angle + p.angularVel) % (Math.PI * 2);
    p.angularVel = Math.max(0.08 + p.stats.spin * 0.012, p.angularVel * 0.9985);
    if (p.boostCooldown > 0) p.boostCooldown--;
    if (p.hitFlash > 0) p.hitFlash--;

    // Walls
    const def = p.stats.defense;
    const wallDmg = Math.max(2, 8 - def);
    if (p.x < p.radius)            { p.x = p.radius;            p.vx =  Math.abs(p.vx) * 0.75; p.percentage += wallDmg; p.hitFlash = 8; io.to(id).emit('hitWall'); }
    if (p.x > MAP_SIZE - p.radius) { p.x = MAP_SIZE - p.radius; p.vx = -Math.abs(p.vx) * 0.75; p.percentage += wallDmg; p.hitFlash = 8; io.to(id).emit('hitWall'); }
    if (p.y < p.radius)            { p.y = p.radius;            p.vy =  Math.abs(p.vy) * 0.75; p.percentage += wallDmg; p.hitFlash = 8; io.to(id).emit('hitWall'); }
    if (p.y > MAP_SIZE - p.radius) { p.y = MAP_SIZE - p.radius; p.vy = -Math.abs(p.vy) * 0.75; p.percentage += wallDmg; p.hitFlash = 8; io.to(id).emit('hitWall'); }

    if (p.percentage >= 100) {
      p.alive = false; p.respawnTimer = 180;
      io.to(id).emit('exploded');
      io.emit('explosion', { x: p.x, y: p.y, color: p.color });
      if (p.lastHitBy && players[p.lastHitBy]?.alive) {
        const k = players[p.lastHitBy];
        k.percentage = 0; k.kills++; k.upgradePoints++;
        io.to(k.id).emit('gotKill', { name: p.name, points: k.upgradePoints });
      }
      p.percentage = 0; p.lastHitBy = null;
    }
  }

  // Collisions
  for (let i = 0; i < alive.length; i++) {
    for (let j = i + 1; j < alive.length; j++) {
      const a = alive[i]; const b = alive[j];
      const dx = a.x - b.x; const dy = a.y - b.y;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist >= a.radius + b.radius || dist === 0) continue;

      const nx = dx / dist; const ny = dy / dist;

      // Smash knockback — scales with percentage + stats
      const aKnock = (1 + a.percentage / 18) * (4.5 + b.stats.spin * 1.0) * (1 + b.stats.attack * 0.18);
      const bKnock = (1 + b.percentage / 18) * (4.5 + a.stats.spin * 1.0) * (1 + a.stats.attack * 0.18);

      a.vx += nx * bKnock; a.vy += ny * bKnock;
      b.vx -= nx * aKnock; b.vy -= ny * aKnock;

      // Spin burst on hit
      a.angularVel = Math.min(0.65, a.angularVel + 0.18);
      b.angularVel = Math.min(0.65, b.angularVel + 0.18);

      // Damage
      const aDmg = Math.max(2, Math.floor((5 + b.stats.attack * 2.8) * (1 - a.stats.defense * 0.05)));
      const bDmg = Math.max(2, Math.floor((5 + a.stats.attack * 2.8) * (1 - b.stats.defense * 0.05)));
      a.percentage += aDmg; b.percentage += bDmg;
      a.lastHitBy = b.id; b.lastHitBy = a.id;
      a.hitFlash = 12; b.hitFlash = 12;

      io.to(a.id).emit('gotHit', { dmg: aDmg, by: b.name });
      io.to(b.id).emit('gotHit', { dmg: bDmg, by: a.name });

      // Separate cleanly
      const ov = (a.radius + b.radius - dist) / 2 + 1;
      a.x += nx * ov; a.y += ny * ov;
      b.x -= nx * ov; b.y -= ny * ov;
    }
  }

  const leaderboard = [...alive]
    .sort((a, b) => b.kills - a.kills || a.percentage - b.percentage)
    .slice(0, 8)
    .map(p => ({ name: p.name, kills: p.kills, percentage: Math.floor(p.percentage) }));

  io.emit('gameState', { players, leaderboard });

}, 1000 / 60);

server.listen(3000, () => console.log('🌀 http://localhost:3000'));