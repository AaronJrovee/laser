const express = require('express');
const http = require('http');
const path = require('path');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' }
});

const PORT = process.env.PORT || 3000;
const MAX_LOBBY = 10;

// Serve index.html directly from the root folder
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

const NEON_COLORS = [
  '#00ffff', '#ff00ff', '#39ff14', '#ff6600', '#0088ff',
  '#ffff00', '#ff0055', '#aa00ff', '#00ffaa', '#ff3399'
];

// Multi-floor spawn points (Floor 1 ground + Floor 2 balconies)
const SPAWN_POINTS = [
  { x: -34, y: 0, z: 34 },  { x: 34, y: 0, z: -34 },
  { x: 0, y: 0, z: -35 },   { x: 0, y: 0, z: 35 },
  { x: -35, y: 0, z: 0 },   { x: 35, y: 0, z: 0 },
  { x: -28, y: 6, z: -8 },  { x: 28, y: 6, z: 8 },
  { x: -8, y: 6, z: -28 },  { x: 8, y: 6, z: 28 }
];

const BOT_NAMES = [
  'VEX-01', 'NOVA-7', 'KAIRO', 'ZED-9', 'LYRA',
  'ORION', 'PULSE', 'CIPHER', 'ECHO-4', 'NEXUS'
];

// Shared state
const players = {}; // Real players + bots
const chests = [
  { id: 0, x: -34, y: 0,  z: -34, dropX: -32,   dropZ: -32,  openUntil: 0, highTier: false },
  { id: 1, x: 34,  y: 0,  z: 34,  dropX: 32,    dropZ: 32,   openUntil: 0, highTier: false },
  { id: 2, x: -33, y: 6,  z: 0,   dropX: -30.5, dropZ: 0,    openUntil: 0, highTier: false },
  { id: 3, x: 33,  y: 6,  z: 0,   dropX: 30.5,  dropZ: 0,    openUntil: 0, highTier: false },
  { id: 4, x: 0,   y: 6,  z: -32, dropX: 0,     dropZ: -29.5, openUntil: 0, highTier: false },
  { id: 5, x: 0,   y: 6,  z: 32,  dropX: 0,     dropZ: 29.5, openUntil: 0, highTier: false },
  { id: 6, x: 0,   y: 12, z: 0,   dropX: 0,     dropZ: 2.2,  openUntil: 0, highTier: true }
];

// Platforms & ramps mirrored from client arena so server bots stay grounded
const PLATFORMS = [
  // Floor 2 (y = 6)
  { minX: -36, maxX: -20, minZ: -16, maxZ: 16, topY: 6 },
  { minX: 20,  maxX: 36,  minZ: -16, maxZ: 16, topY: 6 },
  { minX: -16, maxX: 16,  minZ: -34, maxZ: -22, topY: 6 },
  { minX: -16, maxX: 16,  minZ: 22,  maxZ: 34, topY: 6 },
  { minX: -8,  maxX: 8,   minZ: -8,  maxZ: 8,  topY: 6 },
  { minX: -20, maxX: -8,  minZ: -3,  maxZ: 3,  topY: 6 },
  { minX: 8,   maxX: 20,  minZ: -3,  maxZ: 3,  topY: 6 },
  { minX: -3,  maxX: 3,   minZ: -22, maxZ: -8, topY: 6 },
  { minX: -3,  maxX: 3,   minZ: 8,   maxZ: 22, topY: 6 },
  // Floor 3 (y = 12)
  { minX: -7,  maxX: 7,   minZ: -7,  maxZ: 7,  topY: 12 },
  { minX: -14, maxX: -7,  minZ: -10, maxZ: -4, topY: 12 },
  { minX: 7,   maxX: 14,  minZ: 4,   maxZ: 10, topY: 12 },
  { minX: -36, maxX: -24, minZ: -8,  maxZ: 8,  topY: 12 },
  { minX: 24,  maxX: 36,  minZ: -8,  maxZ: 8,  topY: 12 },
  { minX: -24, maxX: -7,  minZ: -2.25, maxZ: 2.25, topY: 12 },
  { minX: 7,   maxX: 24,  minZ: -2.25, maxZ: 2.25, topY: 12 }
];

const RAMPS = [
  // Floor 1 -> Floor 2
  { minX: -30.5, maxX: -25.5, minZ: -28, maxZ: -16, startZ: -28, endZ: -16, startY: 0, endY: 6 },
  { minX: -30.5, maxX: -25.5, minZ: 16,  maxZ: 28,  startZ: 28,  endZ: 16,  startY: 0, endY: 6 },
  { minX: 25.5,  maxX: 30.5,  minZ: -28, maxZ: -16, startZ: -28, endZ: -16, startY: 0, endY: 6 },
  { minX: 25.5,  maxX: 30.5,  minZ: 16,  maxZ: 28,  startZ: 28,  endZ: 16,  startY: 0, endY: 6 },
  // Floor 2 -> Floor 3
  { minX: -13,   maxX: -9,    minZ: -22, maxZ: -10, startZ: -22, endZ: -10, startY: 6, endY: 12 },
  { minX: 9,     maxX: 13,    minZ: 10,  maxZ: 22,  startZ: 22,  endZ: 10,  startY: 6, endY: 12 }
];

function getServerGroundHeight(x, y, z) {
  let ground = 0;
  for (const p of PLATFORMS) {
    if (x >= p.minX && x <= p.maxX && z >= p.minZ && z <= p.maxZ) {
      if (p.topY <= y + 1.0 && p.topY > ground) ground = p.topY;
    }
  }
  for (const r of RAMPS) {
    if (x >= r.minX && x <= r.maxX && z >= r.minZ && z <= r.maxZ) {
      const t = Math.max(0, Math.min(1, (z - r.startZ) / (r.endZ - r.startZ)));
      const ry = r.startY + t * (r.endY - r.startY);
      if (ry <= y + 1.2 && ry > ground) ground = ry;
    }
  }
  return ground;
}

const droppedWeapons = {}; // dropId -> { id, weaponIdx, x, y, z, createdAt, fromChest }
let nextDropSeq = 1;

function randomSpawn() {
  return { ...SPAWN_POINTS[Math.floor(Math.random() * SPAWN_POINTS.length)] };
}

function pickColor() {
  const used = new Set(Object.values(players).map(p => p.color));
  const available = NEON_COLORS.filter(c => !used.has(c));
  const pool = available.length > 0 ? available : NEON_COLORS;
  return pool[Math.floor(Math.random() * pool.length)];
}

function rollChestWeapon(highTier) {
  if (highTier) {
    // Floor 3 tower chest favors Epic & Legendary
    const r = Math.random();
    if (r < 0.45) return 4; // Hyper Railgun
    if (r < 0.80) return 2; // Nova Scatter
    return Math.random() < 0.5 ? 1 : 3;
  }
  return 1 + Math.floor(Math.random() * 4); // indices 1..4
}

function spawnDroppedWeapon(weaponIdx, x, y, z, fromChest = false) {
  const id = `drop_${Date.now()}_${nextDropSeq++}`;
  const clampedX = Math.max(-37.5, Math.min(37.5, Number(x) || 0));
  const clampedZ = Math.max(-37.5, Math.min(37.5, Number(z) || 0));
  const safeY = getServerGroundHeight(clampedX, Math.max(0, Number(y) || 0) + 0.5, clampedZ);

  const drop = {
    id,
    weaponIdx: Math.max(0, Math.min(4, Number(weaponIdx) || 0)),
    x: clampedX,
    y: safeY,
    z: clampedZ,
    createdAt: Date.now(),
    fromChest
  };
  droppedWeapons[id] = drop;
  io.emit('weaponSpawned', drop);
  return drop;
}

function removeDroppedWeapon(dropId) {
  if (!droppedWeapons[dropId]) return false;
  delete droppedWeapons[dropId];
  io.emit('weaponRemoved', dropId);
  return true;
}

function syncBots() {
  const allIds = Object.keys(players);
  const botIds = allIds.filter(id => players[id].isBot);

  // Add bots until lobby has 10 total entities
  let needed = MAX_LOBBY - allIds.length;
  let botCounter = 1;
  while (needed > 0) {
    const id = `bot_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const spawn = randomSpawn();
    players[id] = {
      id,
      name: BOT_NAMES[(botIds.length + botCounter++) % BOT_NAMES.length],
      isBot: true,
      color: pickColor(),
      x: spawn.x,
      y: spawn.y,
      z: spawn.z,
      yaw: Math.random() * Math.PI * 2,
      hp: 100,
      maxHp: 100,
      score: 0,
      kos: 0,
      dead: false,
      weaponIdx: 0,
      targetX: spawn.x,
      targetZ: spawn.z,
      lastShot: 0
    };
    needed--;
  }

  // Remove excess bots if players joined
  while (Object.keys(players).length > MAX_LOBBY) {
    const excessBot = Object.keys(players).find(id => players[id].isBot);
    if (!excessBot) break;
    delete players[excessBot];
    io.emit('playerLeft', excessBot);
  }
}

syncBots();

io.on('connection', (socket) => {
  const realCount = Object.values(players).filter(p => !p.isBot).length;
  if (realCount >= MAX_LOBBY) {
    socket.emit('lobbyFull');
    socket.disconnect();
    return;
  }

  // Remove one bot to make room
  const botToRemove = Object.keys(players).find(id => players[id].isBot);
  if (botToRemove) {
    delete players[botToRemove];
    io.emit('playerLeft', botToRemove);
  }

  const spawn = randomSpawn();
  players[socket.id] = {
    id: socket.id,
    name: `PLAYER-${socket.id.slice(0, 4).toUpperCase()}`,
    isBot: false,
    color: pickColor(),
    x: spawn.x,
    y: spawn.y,
    z: spawn.z,
    yaw: 0,
    hp: 100,
    maxHp: 100,
    score: 0,
    kos: 0,
    dead: false,
    weaponIdx: 0
  };

  socket.emit('init', {
    id: socket.id,
    players,
    chests,
    droppedWeapons
  });

  socket.broadcast.emit('playerJoined', players[socket.id]);

  socket.on('move', (data) => {
    const p = players[socket.id];
    if (!p || p.dead) return;
    p.x = data.x;
    p.y = data.y;
    p.z = data.z;
    p.yaw = data.yaw;
  });

  socket.on('shoot', (beam) => {
    const p = players[socket.id];
    if (!p || p.dead) return;
    socket.broadcast.emit('beam', {
      shooterId: socket.id,
      color: p.color,
      from: beam.from,
      to: beam.to
    });
  });

  socket.on('hit', (data) => {
    const attacker = players[socket.id];
    const victim = players[data.targetId];
    if (!attacker || !victim || victim.dead) return;

    const dmg = Math.min(110, Math.max(1, Number(data.damage) || 15));
    victim.hp = Math.max(0, victim.hp - dmg);
    attacker.score += data.headshot ? 25 : 10;

    if (!victim.isBot) {
      io.to(victim.id).emit('damaged', {
        hp: victim.hp,
        attackerId: attacker.id,
        headshot: !!data.headshot,
        knockback: data.knockback
      });
    } else if (data.knockback) {
      victim.x = Math.max(-37, Math.min(37, victim.x + data.knockback.x * 2));
      victim.z = Math.max(-37, Math.min(37, victim.z + data.knockback.z * 2));
    }

    if (victim.hp <= 0) {
      handleKO(attacker, victim, !!data.headshot);
    }
  });

  socket.on('fallDamage', (dmg) => {
    const p = players[socket.id];
    if (!p || p.dead) return;
    p.hp = Math.max(0, p.hp - Math.min(80, Number(dmg) || 0));
    socket.emit('damaged', { hp: p.hp, fall: true });
    if (p.hp <= 0) {
      handleKO(null, p, false);
    }
  });

  socket.on('openChest', (chestId) => {
    const p = players[socket.id];
    if (!p || p.dead) return;
    const chest = chests.find(c => c.id === chestId);
    if (!chest || Date.now() < chest.openUntil) return;
    const dist = Math.hypot(p.x - chest.x, p.y - chest.y, p.z - chest.z);
    if (dist > 5.0) return;

    chest.openUntil = Date.now() + 18000;
    io.emit('chestOpened', { id: chest.id, openUntil: chest.openUntil });

    const weaponIdx = rollChestWeapon(chest.highTier);
    spawnDroppedWeapon(weaponIdx, chest.dropX, chest.y, chest.dropZ, true);
  });

  socket.on('pickupWeapon', (dropId) => {
    const p = players[socket.id];
    if (!p || p.dead) return;
    const drop = droppedWeapons[dropId];
    if (!drop) return;

    const dist = Math.hypot(p.x - drop.x, p.y - drop.y, p.z - drop.z);
    if (dist > 4.5) return;

    const newWeaponIdx = drop.weaponIdx;
    const oldWeaponIdx = p.weaponIdx || 0;
    const dropX = drop.x;
    const dropY = drop.y;
    const dropZ = drop.z;

    removeDroppedWeapon(dropId);
    p.weaponIdx = newWeaponIdx;

    // Drop the player's previous weapon in exchange
    spawnDroppedWeapon(oldWeaponIdx, dropX, dropY, dropZ, false);

    socket.emit('weaponEquipped', { weaponIdx: newWeaponIdx, droppedWeaponIdx: oldWeaponIdx });
  });

  socket.on('disconnect', () => {
    delete players[socket.id];
    io.emit('playerLeft', socket.id);
    syncBots();
    io.emit('state', players);
  });
});

function handleKO(attacker, victim, headshot) {
  if (victim.dead) return;
  victim.dead = true;
  if (attacker) {
    attacker.score += 100;
    attacker.kos += 1;
  }

  // Drop victim's currently equipped weapon at their KO position
  spawnDroppedWeapon(victim.weaponIdx || 0, victim.x, victim.y, victim.z, false);

  io.emit('ko', {
    attackerId: attacker ? attacker.id : null,
    attackerName: attacker ? attacker.name : 'GRAVITY',
    victimId: victim.id,
    victimName: victim.name,
    headshot
  });

  setTimeout(() => {
    if (!players[victim.id]) return;
    const spawn = randomSpawn();
    victim.x = spawn.x;
    victim.y = spawn.y;
    victim.z = spawn.z;
    victim.hp = victim.maxHp;
    victim.dead = false;
    victim.weaponIdx = 0; // Respawn with default weapon
    io.emit('respawn', victim);
  }, 2500);
}

// Server tick: Bot AI + Drop cleanup + State broadcast (20 Hz)
setInterval(() => {
  const now = Date.now();
  const list = Object.values(players);

  // Expire old dropped weapons so the arena stays tidy
  for (const dropId of Object.keys(droppedWeapons)) {
    const d = droppedWeapons[dropId];
    const ttl = d.weaponIdx === 0 ? 25000 : 60000;
    if (now - d.createdAt > ttl) {
      removeDroppedWeapon(dropId);
    }
  }

  for (const bot of list) {
    if (!bot.isBot || bot.dead) continue;

    // Keep bots roaming comfortably on their current floor
    const dxT = bot.targetX - bot.x;
    const dzT = bot.targetZ - bot.z;
    if (Math.hypot(dxT, dzT) < 2 || Math.random() < 0.015) {
      if (bot.y >= 5) {
        // Patrol near their balcony bounds if spawned on Floor 2
        bot.targetX = Math.max(-34, Math.min(34, bot.x + (Math.random() - 0.5) * 14));
        bot.targetZ = Math.max(-32, Math.min(32, bot.z + (Math.random() - 0.5) * 14));
      } else {
        bot.targetX = (Math.random() - 0.5) * 68;
        bot.targetZ = (Math.random() - 0.5) * 68;
      }
    }

    const angle = Math.atan2(bot.targetX - bot.x, bot.targetZ - bot.z);
    bot.x = Math.max(-37, Math.min(37, bot.x + Math.sin(angle) * 0.22));
    bot.z = Math.max(-37, Math.min(37, bot.z + Math.cos(angle) * 0.22));
    bot.y = getServerGroundHeight(bot.x, bot.y + 0.5, bot.z);
    bot.yaw = angle;

    // Bots can pick up a higher-tier dropped weapon they walk over (dropping their current one)
    for (const dropId of Object.keys(droppedWeapons)) {
      const d = droppedWeapons[dropId];
      if (d.weaponIdx > (bot.weaponIdx || 0) && Math.hypot(bot.x - d.x, bot.y - d.y, bot.z - d.z) < 2.2) {
        const prev = bot.weaponIdx || 0;
        bot.weaponIdx = d.weaponIdx;
        removeDroppedWeapon(dropId);
        spawnDroppedWeapon(prev, d.x, d.y, d.z, false);
        break;
      }
    }

    // Find closest living enemy
    let nearest = null;
    let bestDist = 28;
    for (const other of list) {
      if (other.id === bot.id || other.dead) continue;
      const d = Math.hypot(other.x - bot.x, other.y - bot.y, other.z - bot.z);
      if (d < bestDist) {
        bestDist = d;
        nearest = other;
      }
    }

    if (nearest && now - bot.lastShot > 950 + Math.random() * 600) {
      bot.lastShot = now;
      bot.yaw = Math.atan2(nearest.x - bot.x, nearest.z - bot.z);
      const hitChance = bestDist < 14 ? 0.55 : 0.3;
      const didHit = Math.random() < hitChance;
      const spread = didHit ? 0.25 : 2.2;

      io.emit('beam', {
        shooterId: bot.id,
        color: bot.color,
        from: { x: bot.x, y: bot.y + 1.4, z: bot.z },
        to: {
          x: nearest.x + (Math.random() - 0.5) * spread,
          y: nearest.y + 1.2 + (Math.random() - 0.5) * 0.6,
          z: nearest.z + (Math.random() - 0.5) * spread
        }
      });

      if (didHit) {
        const headshot = Math.random() < 0.15;
        const dmg = headshot ? 24 : 12;
        nearest.hp = Math.max(0, nearest.hp - dmg);
        bot.score += headshot ? 25 : 10;

        const len = Math.max(0.1, Math.hypot(nearest.x - bot.x, nearest.z - bot.z));
        const kb = { x: (nearest.x - bot.x) / len * 0.7, y: 0.25, z: (nearest.z - bot.z) / len * 0.7 };

        if (!nearest.isBot) {
          io.to(nearest.id).emit('damaged', {
            hp: nearest.hp,
            attackerId: bot.id,
            headshot,
            knockback: kb
          });
        }

        if (nearest.hp <= 0) {
          handleKO(bot, nearest, headshot);
        }
      }
    }
  }

  io.emit('state', players);
}, 50);

server.listen(PORT, () => {
  console.log(`LASER server running on port ${PORT}`);
});
