const express = require('express');
const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' },
  transports: ['websocket', 'polling'],
  perMessageDeflate: false, // Tiny binary packets are smaller without deflate framing
  pingInterval: 30000,
  pingTimeout: 20000
});

const PORT = process.env.PORT || 3000;
const MAX_LOBBY = 10;
const LOBBY_WAIT_MS = 60 * 1000;     // 1 minute countdown before auto-start
const ROUND_DURATION_MS = 5 * 60 * 1000; // 5 minute match round timer
const MIN_READY_TO_START = 2;        // Start immediately when 2+ players are ready
const TICK_MS = 83;                  // ~12 Hz bandwidth-optimized network tick

// =========================================================
// PRE-COMPRESSED STATIC INDEX.HTML (BROTLI + GZIP + ETAG)
// =========================================================
const indexPath = path.join(__dirname, 'index.html');
const rawHtml = fs.readFileSync(indexPath);
const htmlEtag = `"${crypto.createHash('sha1').update(rawHtml).digest('hex').slice(0, 16)}"`;
const htmlBrotli = zlib.brotliCompressSync(rawHtml, {
  params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 }
});
const htmlGzip = zlib.gzipSync(rawHtml, { level: 9 });

app.disable('x-powered-by');
app.get('/', (req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('ETag', htmlEtag);
  res.setHeader('Cache-Control', 'public, max-age=300, must-revalidate');
  res.setHeader('Vary', 'Accept-Encoding');

  if (req.headers['if-none-match'] === htmlEtag) {
    return res.status(304).end();
  }

  const accept = String(req.headers['accept-encoding'] || '');
  if (accept.includes('br')) {
    res.setHeader('Content-Encoding', 'br');
    return res.send(htmlBrotli);
  }
  if (accept.includes('gzip')) {
    res.setHeader('Content-Encoding', 'gzip');
    return res.send(htmlGzip);
  }
  return res.send(rawHtml);
});

const NEON_COLORS = [
  '#00ffff', '#ff00ff', '#39ff14', '#ff6600', '#0088ff',
  '#ffff00', '#ff0055', '#aa00ff', '#00ffaa', '#ff3399'
];

// Multi-floor spawn points across spacious 120x120 arena (Floor 1 + Floor 2 balconies)
const SPAWN_POINTS = [
  { x: -52, y: 0, z: 52 },  { x: 52, y: 0, z: -52 },
  { x: 0, y: 0, z: -53 },   { x: 0, y: 0, z: 53 },
  { x: -54, y: 0, z: 0 },   { x: 54, y: 0, z: 0 },
  { x: -44, y: 6, z: -12 }, { x: 44, y: 6, z: 12 },
  { x: -12, y: 6, z: -44 }, { x: 12, y: 6, z: 44 }
];

const BOT_NAMES = [
  'VEX-01', 'NOVA-7', 'KAIRO', 'ZED-9', 'LYRA',
  'ORION', 'PULSE', 'CIPHER', 'ECHO-4', 'NEXUS'
];

function createFreshChests() {
  return [
    { id: 0, x: -52, y: 0,  z: -52, dropX: -49.5, dropZ: -49.5, openUntil: 0, highTier: false },
    { id: 1, x: 52,  y: 0,  z: 52,  dropX: 49.5,  dropZ: 49.5,  openUntil: 0, highTier: false },
    { id: 2, x: -50, y: 6,  z: 0,   dropX: -47,   dropZ: 0,     openUntil: 0, highTier: false },
    { id: 3, x: 50,  y: 6,  z: 0,   dropX: 47,    dropZ: 0,     openUntil: 0, highTier: false },
    { id: 4, x: 0,   y: 6,  z: -49, dropX: 0,     dropZ: -46,   openUntil: 0, highTier: false },
    { id: 5, x: 0,   y: 6,  z: 49,  dropX: 0,     dropZ: 46,    openUntil: 0, highTier: false },
    { id: 6, x: 0,   y: 12, z: 0,   dropX: 0,     dropZ: 2.8,   openUntil: 0, highTier: true }
  ];
}

// Platforms & ramps mirrored from 120x120 client arena so server bots stay grounded
const PLATFORMS = [
  // Floor 2 (y = 6)
  { minX: -54, maxX: -34, minZ: -22, maxZ: 22,  topY: 6 },
  { minX: 34,  maxX: 54,  minZ: -22, maxZ: 22,  topY: 6 },
  { minX: -22, maxX: 22,  minZ: -52, maxZ: -36, topY: 6 },
  { minX: -22, maxX: 22,  minZ: 36,  maxZ: 52,  topY: 6 },
  { minX: -11, maxX: 11,  minZ: -11, maxZ: 11,  topY: 6 },
  { minX: -34, maxX: -11, minZ: -3.5, maxZ: 3.5, topY: 6 },
  { minX: 11,  maxX: 34,  minZ: -3.5, maxZ: 3.5, topY: 6 },
  { minX: -3.5, maxX: 3.5, minZ: -36, maxZ: -11, topY: 6 },
  { minX: -3.5, maxX: 3.5, minZ: 11,  maxZ: 36,  topY: 6 },
  // Floor 3 (y = 12)
  { minX: -9,  maxX: 9,   minZ: -9,  maxZ: 9,   topY: 12 },
  { minX: -17, maxX: -9,  minZ: -20, maxZ: -5,  topY: 12 },
  { minX: 9,   maxX: 17,  minZ: 5,   maxZ: 20,  topY: 12 },
  { minX: -52, maxX: -36, minZ: -11, maxZ: 11,  topY: 12 },
  { minX: 36,  maxX: 52,  minZ: -11, maxZ: 11,  topY: 12 },
  { minX: -36, maxX: -9,  minZ: -2.75, maxZ: 2.75, topY: 12 },
  { minX: 9,   maxX: 36,  minZ: -2.75, maxZ: 2.75, topY: 12 }
];

const RAMPS = [
  // Floor 1 -> Floor 2
  { minX: -47,   maxX: -41,   minZ: -36, maxZ: -22, startZ: -36, endZ: -22, startY: 0, endY: 6 },
  { minX: -47,   maxX: -41,   minZ: 22,  maxZ: 36,  startZ: 36,  endZ: 22,  startY: 0, endY: 6 },
  { minX: 41,    maxX: 47,    minZ: -36, maxZ: -22, startZ: -36, endZ: -22, startY: 0, endY: 6 },
  { minX: 41,    maxX: 47,    minZ: 22,  maxZ: 36,  startZ: 36,  endZ: 22,  startY: 0, endY: 6 },
  // Floor 2 -> Floor 3
  { minX: -16.5, maxX: -11.5, minZ: -36, maxZ: -20, startZ: -36, endZ: -20, startY: 6, endY: 12 },
  { minX: 11.5,  maxX: 16.5,  minZ: 20,  maxZ: 36,  startZ: 36,  endZ: 20,  startY: 6, endY: 12 }
];

// Solid world AABBs (walls, pillars, cover, and floor slabs) so server bots never shoot through walls
function makeBoxAABB(x, y, z, w, h, d) {
  return { minX: x - w / 2, maxX: x + w / 2, minY: y - h / 2, maxY: y + h / 2, minZ: z - d / 2, maxZ: z + d / 2 };
}

const WORLD_AABBS = [
  // Perimeter walls
  makeBoxAABB(0, 12, -60, 122, 24, 2),
  makeBoxAABB(0, 12, 60, 122, 24, 2),
  makeBoxAABB(-60, 12, 0, 2, 24, 122),
  makeBoxAABB(60, 12, 0, 2, 24, 122),
  // Floor 1 support pillars & tactical cover
  makeBoxAABB(-10, 2.75, -10, 2.2, 5.5, 2.2),
  makeBoxAABB(10, 2.75, -10, 2.2, 5.5, 2.2),
  makeBoxAABB(-10, 2.75, 10, 2.2, 5.5, 2.2),
  makeBoxAABB(10, 2.75, 10, 2.2, 5.5, 2.2),
  makeBoxAABB(-22, 2.1, -22, 8, 4.2, 1.5),
  makeBoxAABB(22, 2.1, 22, 8, 4.2, 1.5),
  makeBoxAABB(22, 2.1, -22, 8, 4.2, 1.5),
  makeBoxAABB(-22, 2.1, 22, 8, 4.2, 1.5),
  makeBoxAABB(0, 1.7, -24, 9, 3.4, 1.5),
  makeBoxAABB(0, 1.7, 24, 9, 3.4, 1.5),
  makeBoxAABB(-24, 1.7, 0, 1.5, 3.4, 9),
  makeBoxAABB(24, 1.7, 0, 1.5, 3.4, 9),
  makeBoxAABB(-46, 2.2, -48, 8, 4.4, 1.5),
  makeBoxAABB(46, 2.2, 48, 8, 4.4, 1.5),
  makeBoxAABB(46, 2.2, -48, 8, 4.4, 1.5),
  makeBoxAABB(-46, 2.2, 48, 8, 4.4, 1.5),
  // Floor 2 cover parapets
  makeBoxAABB(-34.4, 6.75, -13, 0.8, 1.5, 10),
  makeBoxAABB(-34.4, 6.75, 13, 0.8, 1.5, 10),
  makeBoxAABB(34.4, 6.75, -13, 0.8, 1.5, 10),
  makeBoxAABB(34.4, 6.75, 13, 0.8, 1.5, 10),
  makeBoxAABB(12, 6.75, -36.4, 10, 1.5, 0.8),
  makeBoxAABB(-12, 6.75, 36.4, 10, 1.5, 0.8),
  // Floor 3 cover parapets
  makeBoxAABB(0, 12.8, -8.6, 8, 1.6, 0.7),
  makeBoxAABB(0, 12.8, 8.6, 8, 1.6, 0.7),
  makeBoxAABB(-36.4, 12.8, -7.2, 0.7, 1.6, 6),
  makeBoxAABB(-36.4, 12.8, 7.2, 0.7, 1.6, 6),
  makeBoxAABB(36.4, 12.8, -7.2, 0.7, 1.6, 6),
  makeBoxAABB(36.4, 12.8, 7.2, 0.7, 1.6, 6),
  // Floor 2 & Floor 3 solid slabs
  ...PLATFORMS.map(p => ({ minX: p.minX, maxX: p.maxX, minY: p.topY - 0.5, maxY: p.topY, minZ: p.minZ, maxZ: p.maxZ }))
];

// Fast 3D segment-vs-AABB raycast; returns null if clear LOS, or closest hit point { x, y, z, t }
function raycastServerWorld(from, to) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dz = to.z - from.z;
  let bestT = 1.0;
  let hit = false;

  for (let i = 0; i < WORLD_AABBS.length; i++) {
    const b = WORLD_AABBS[i];
    let tmin = 0.0;
    let tmax = bestT;

    if (Math.abs(dx) < 1e-8) {
      if (from.x < b.minX || from.x > b.maxX) continue;
    } else {
      const invD = 1 / dx;
      let t1 = (b.minX - from.x) * invD;
      let t2 = (b.maxX - from.x) * invD;
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
      if (t1 > tmin) tmin = t1;
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) continue;
    }

    if (Math.abs(dy) < 1e-8) {
      if (from.y < b.minY || from.y > b.maxY) continue;
    } else {
      const invD = 1 / dy;
      let t1 = (b.minY - from.y) * invD;
      let t2 = (b.maxY - from.y) * invD;
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
      if (t1 > tmin) tmin = t1;
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) continue;
    }

    if (Math.abs(dz) < 1e-8) {
      if (from.z < b.minZ || from.z > b.maxZ) continue;
    } else {
      const invD = 1 / dz;
      let t1 = (b.minZ - from.z) * invD;
      let t2 = (b.maxZ - from.z) * invD;
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
      if (t1 > tmin) tmin = t1;
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) continue;
    }

    if (tmin > 0.001 && tmin < bestT) {
      bestT = tmin;
      hit = true;
    }
  }

  if (!hit) return null;
  return {
    x: from.x + dx * bestT,
    y: from.y + dy * bestT,
    z: from.z + dz * bestT,
    t: bestT
  };
}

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

function randomSpawn() {
  return { ...SPAWN_POINTS[Math.floor(Math.random() * SPAWN_POINTS.length)] };
}

function wrapAngle(a) {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

function clampInt16(v) {
  return Math.max(-32768, Math.min(32767, Math.round(v)));
}

function sanitizeUsername(raw, socketId) {
  const cleaned = String(raw || '')
    .replace(/[^a-zA-Z0-9_\-\s]/g, '')
    .trim()
    .slice(0, 16);
  return cleaned || `PLAYER-${socketId.slice(0, 4).toUpperCase()}`;
}

function rollChestWeapon(highTier) {
  if (highTier) {
    const r = Math.random();
    if (r < 0.45) return 4;
    if (r < 0.80) return 2;
    return Math.random() < 0.5 ? 1 : 3;
  }
  return 1 + Math.floor(Math.random() * 4);
}

// =========================================================
// BINARY PACKING HELPERS (SLASHES GAME TRAFFIC BY ~95%+)
// =========================================================
function quantizePos(v) { return clampInt16(v * 20); } // 5cm precision
function quantizeYaw(a) { return clampInt16(wrapAngle(a) * 100); }

// Pack changed player transforms: 9 bytes per moving player [uint8 slot, int16 x, int16 y, int16 z, int16 yaw]
function buildDeltaStateBuffer(lobby) {
  const changed = [];
  for (const p of Object.values(lobby.players)) {
    if (p.dead) continue;
    const qx = quantizePos(p.x);
    const qy = quantizePos(p.y);
    const qz = quantizePos(p.z);
    const qyaw = quantizeYaw(p.yaw);
    if (p._lx !== qx || p._ly !== qy || p._lz !== qz || p._lyaw !== qyaw) {
      p._lx = qx; p._ly = qy; p._lz = qz; p._lyaw = qyaw;
      changed.push(p);
    }
  }
  if (changed.length === 0) return null;

  const buf = Buffer.allocUnsafe(changed.length * 9);
  let off = 0;
  for (const p of changed) {
    buf.writeUInt8(p.slot, off);
    buf.writeInt16LE(p._lx, off + 1);
    buf.writeInt16LE(p._ly, off + 3);
    buf.writeInt16LE(p._lz, off + 5);
    buf.writeInt16LE(p._lyaw, off + 7);
    off += 9;
  }
  return buf;
}

// Pack a single or multi-pellet laser shot: 1 byte slot + (3 + N*3) int16 coords (0.1u precision)
function packBeamBuffer(shooterSlot, from, toList) {
  const count = Math.min(8, toList.length);
  const buf = Buffer.allocUnsafe(1 + (3 + count * 3) * 2);
  buf.writeUInt8(shooterSlot, 0);
  buf.writeInt16LE(clampInt16(from.x * 10), 1);
  buf.writeInt16LE(clampInt16(from.y * 10), 3);
  buf.writeInt16LE(clampInt16(from.z * 10), 5);
  let off = 7;
  for (let i = 0; i < count; i++) {
    const t = toList[i];
    buf.writeInt16LE(clampInt16(t.x * 10), off);
    buf.writeInt16LE(clampInt16(t.y * 10), off + 2);
    buf.writeInt16LE(clampInt16(t.z * 10), off + 4);
    off += 6;
  }
  return buf;
}

// Strip server-only AI/delta fields when sending initial player roster
function serializePlayerPublic(p) {
  return {
    id: p.id,
    slot: p.slot,
    name: p.name,
    isBot: !!p.isBot,
    color: p.color,
    x: Math.round(p.x * 20) / 20,
    y: Math.round(p.y * 20) / 20,
    z: Math.round(p.z * 20) / 20,
    yaw: Math.round(wrapAngle(p.yaw) * 100) / 100,
    hp: p.hp,
    maxHp: p.maxHp,
    score: p.score,
    kos: p.kos,
    dead: !!p.dead,
    weaponIdx: p.weaponIdx || 0
  };
}

function emitVitals(lobby, playersList) {
  const payload = playersList.map(p => [p.slot, p.hp, p.score, p.kos]);
  io.to(lobby.id).emit('v', payload);
}

// =========================================================
// MULTI-LOBBY MANAGER
// =========================================================
const lobbies = new Map();
let nextLobbyNumber = 1;

function createLobby() {
  const num = nextLobbyNumber++;
  const id = `lobby_${num}`;
  const lobby = {
    id,
    name: `ARENA #${num}`,
    status: 'waiting', // 'waiting' | 'playing' | 'ended'
    createdAt: Date.now(),
    countdownEndsAt: null, // Starts only when 2+ human players are present
    roundEndsAt: 0,
    players: {},
    slotMap: new Map(), // uint8 slot -> player
    nextSlot: 0,
    chests: createFreshChests(),
    droppedWeapons: {},
    nextDropSeq: 1
  };
  lobbies.set(id, lobby);
  return lobby;
}

function allocateSlot(lobby) {
  for (let i = 0; i < 255; i++) {
    const candidate = (lobby.nextSlot + i) % 255;
    if (!lobby.slotMap.has(candidate)) {
      lobby.nextSlot = (candidate + 1) % 255;
      return candidate;
    }
  }
  return 0;
}

function getHumanPlayers(lobby) {
  return Object.values(lobby.players).filter(p => !p.isBot);
}

function findOrCreateOpenLobby() {
  for (const lobby of lobbies.values()) {
    if (lobby.status === 'waiting' && getHumanPlayers(lobby).length < MAX_LOBBY) {
      return lobby;
    }
  }
  return createLobby();
}

function pickColorForLobby(lobby) {
  const used = new Set(Object.values(lobby.players).map(p => p.color));
  const available = NEON_COLORS.filter(c => !used.has(c));
  const pool = available.length > 0 ? available : NEON_COLORS;
  return pool[Math.floor(Math.random() * pool.length)];
}

function serializeLobby(lobby) {
  const humans = getHumanPlayers(lobby).map(p => ({
    id: p.id,
    name: p.name,
    color: p.color,
    ready: !!p.ready
  }));
  const readyCount = humans.filter(p => p.ready).length;
  return {
    id: lobby.id,
    name: lobby.name,
    status: lobby.status,
    maxPlayers: MAX_LOBBY,
    minPlayers: MIN_READY_TO_START,
    minReady: Math.max(MIN_READY_TO_START, humans.length),
    readyCount,
    countdownRemainingMs: lobby.countdownEndsAt !== null ? Math.max(0, lobby.countdownEndsAt - Date.now()) : null,
    players: humans
  };
}

// Enforce: 2+ players required to run the 1-min timer; 2+ players & ALL present ready starts immediately
function syncWaitingLobbyState(lobby) {
  if (!lobby || lobby.status !== 'waiting') return false;
  const humans = getHumanPlayers(lobby);
  if (humans.length < MIN_READY_TO_START) {
    lobby.countdownEndsAt = null;
    return false;
  }
  if (lobby.countdownEndsAt === null) {
    lobby.countdownEndsAt = Date.now() + LOBBY_WAIT_MS;
  }
  if (humans.every(p => p.ready)) {
    startLobbyMatch(lobby);
    return true;
  }
  return false;
}

function broadcastLobbyUpdate(lobby) {
  io.to(lobby.id).emit('lobbyUpdate', serializeLobby(lobby));
}

function spawnDroppedWeapon(lobby, weaponIdx, x, y, z, fromChest = false) {
  const id = `d${lobby.nextDropSeq++}`;
  const clampedX = Math.max(-57.5, Math.min(57.5, Number(x) || 0));
  const clampedZ = Math.max(-57.5, Math.min(57.5, Number(z) || 0));
  const safeY = getServerGroundHeight(clampedX, Math.max(0, Number(y) || 0) + 0.5, clampedZ);

  const drop = {
    id,
    weaponIdx: Math.max(0, Math.min(4, Number(weaponIdx) || 0)),
    x: Math.round(clampedX * 10) / 10,
    y: Math.round(safeY * 10) / 10,
    z: Math.round(clampedZ * 10) / 10,
    createdAt: Date.now(),
    fromChest: !!fromChest
  };
  lobby.droppedWeapons[id] = drop;
  // Compact tuple: [id, weaponIdx, x, y, z, fromChest?1:0]
  io.to(lobby.id).emit('ws', [drop.id, drop.weaponIdx, drop.x, drop.y, drop.z, drop.fromChest ? 1 : 0]);
  return drop;
}

function removeDroppedWeapon(lobby, dropId) {
  if (!lobby.droppedWeapons[dropId]) return false;
  delete lobby.droppedWeapons[dropId];
  io.to(lobby.id).emit('wr', dropId);
  return true;
}

function fillLobbyWithBots(lobby, usedSpawnIndices, broadcastNewBots = false) {
  let botCounter = Object.values(lobby.players).filter(p => p.isBot).length;
  let spawnIdxCursor = 0;
  const nextFreeSpawn = () => {
    while (usedSpawnIndices.has(spawnIdxCursor) && spawnIdxCursor < SPAWN_POINTS.length) {
      spawnIdxCursor++;
    }
    return spawnIdxCursor < SPAWN_POINTS.length
      ? { ...SPAWN_POINTS[spawnIdxCursor++] }
      : randomSpawn();
  };

  while (Object.keys(lobby.players).length < MAX_LOBBY) {
    const slot = allocateSlot(lobby);
    const id = `b${slot}`;
    const spawn = nextFreeSpawn();
    const bot = {
      id,
      slot,
      name: BOT_NAMES[botCounter++ % BOT_NAMES.length],
      isBot: true,
      color: pickColorForLobby(lobby),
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
      lastShot: 0,
      _lx: null, _ly: null, _lz: null, _lyaw: null
    };
    lobby.players[id] = bot;
    lobby.slotMap.set(slot, bot);
    if (broadcastNewBots) {
      io.to(lobby.id).emit('playerJoined', serializePlayerPublic(bot));
    }
  }
}

function startLobbyMatch(lobby) {
  if (!lobby || lobby.status !== 'waiting') return;
  const humans = getHumanPlayers(lobby);
  if (humans.length === 0) {
    lobbies.delete(lobby.id);
    return;
  }

  lobby.status = 'playing';
  lobby.roundEndsAt = Date.now() + ROUND_DURATION_MS;

  const shuffledIndices = SPAWN_POINTS.map((_, idx) => idx).sort(() => Math.random() - 0.5);
  const usedSpawnIndices = new Set();

  humans.forEach((p, idx) => {
    const spIdx = shuffledIndices[idx % shuffledIndices.length];
    usedSpawnIndices.add(spIdx);
    const sp = SPAWN_POINTS[spIdx];
    p.x = sp.x;
    p.y = sp.y;
    p.z = sp.z;
    p.yaw = Math.atan2(-sp.x, -sp.z);
    p.hp = 100;
    p.maxHp = 100;
    p.score = 0;
    p.kos = 0;
    p.dead = false;
    p.weaponIdx = 0;
    p._lx = quantizePos(p.x);
    p._ly = quantizePos(p.y);
    p._lz = quantizePos(p.z);
    p._lyaw = quantizeYaw(p.yaw);
  });

  fillLobbyWithBots(lobby, usedSpawnIndices, false);

  const publicPlayers = {};
  for (const [id, p] of Object.entries(lobby.players)) {
    p._lx = quantizePos(p.x);
    p._ly = quantizePos(p.y);
    p._lz = quantizePos(p.z);
    p._lyaw = quantizeYaw(p.yaw);
    publicPlayers[id] = serializePlayerPublic(p);
  }

  io.to(lobby.id).emit('matchStart', {
    lobbyId: lobby.id,
    lobbyName: lobby.name,
    roundRemainingMs: ROUND_DURATION_MS,
    players: publicPlayers,
    chests: lobby.chests.map(c => c.openUntil),
    droppedWeapons: Object.values(lobby.droppedWeapons).map(d => [d.id, d.weaponIdx, d.x, d.y, d.z, d.fromChest ? 1 : 0])
  });
}

function endLobbyRound(lobby) {
  if (!lobby || lobby.status !== 'playing') return;
  lobby.status = 'ended';

  const sorted = Object.values(lobby.players).sort((a, b) => (b.score - a.score) || (b.kos - a.kos));
  const top = sorted[0] || { name: 'CHAMPION', color: '#00ffff', score: 0, kos: 0 };

  io.to(lobby.id).emit('ro', {
    winner: {
      name: top.name,
      color: top.color,
      score: top.score,
      kos: top.kos
    },
    standings: sorted.slice(0, 5).map(p => [p.name, p.color, p.score, p.kos])
  });

  // Clean up ended lobby automatically after a short grace window
  setTimeout(() => {
    if (lobbies.get(lobby.id) === lobby) {
      lobbies.delete(lobby.id);
    }
  }, 15000);
}

function removePlayerFromLobby(socket) {
  const lobbyId = socket.data.lobbyId;
  if (!lobbyId) return;
  socket.data.lobbyId = null;
  socket.leave(lobbyId);

  const lobby = lobbies.get(lobbyId);
  if (!lobby) return;

  const existing = lobby.players[socket.id];
  if (existing) {
    lobby.slotMap.delete(existing.slot);
    delete lobby.players[socket.id];
  }

  const remainingHumans = getHumanPlayers(lobby).length;
  if (remainingHumans === 0) {
    lobbies.delete(lobbyId);
    return;
  }

  if (lobby.status === 'waiting') {
    if (!syncWaitingLobbyState(lobby)) {
      broadcastLobbyUpdate(lobby);
    }
  } else if (lobby.status === 'playing') {
    io.to(lobby.id).emit('playerLeft', socket.id);
    fillLobbyWithBots(lobby, new Set(), true);
  }
}

function getPlayingLobby(socket) {
  const lobbyId = socket.data.lobbyId;
  if (!lobbyId) return null;
  const lobby = lobbies.get(lobbyId);
  if (!lobby || lobby.status !== 'playing') return null;
  return lobby;
}

function handleKO(lobby, attacker, victim, headshot) {
  if (!lobby || victim.dead) return;
  victim.dead = true;
  if (attacker) {
    attacker.score += 100;
    attacker.kos += 1;
  }

  spawnDroppedWeapon(lobby, victim.weaponIdx || 0, victim.x, victim.y, victim.z, false);

  const RESPAWN_MS = 2500;
  // Compact KO packet: [attackerSlot|-1, victimSlot, headshot?1:0, respawnMs]
  io.to(lobby.id).emit('ko', [
    attacker ? attacker.slot : -1,
    victim.slot,
    headshot ? 1 : 0,
    RESPAWN_MS
  ]);

  emitVitals(lobby, attacker ? [victim, attacker] : [victim]);

  setTimeout(() => {
    if (!lobbies.has(lobby.id) || !lobby.players[victim.id]) return;
    const spawn = randomSpawn();
    victim.x = spawn.x;
    victim.y = spawn.y;
    victim.z = spawn.z;
    victim.hp = victim.maxHp;
    victim.dead = false;
    victim.weaponIdx = 0;
    victim._lx = quantizePos(victim.x);
    victim._ly = quantizePos(victim.y);
    victim._lz = quantizePos(victim.z);
    victim._lyaw = quantizeYaw(victim.yaw);
    // Compact respawn packet: [slot, x, y, z, hp]
    io.to(lobby.id).emit('rp', [victim.slot, victim.x, victim.y, victim.z, victim.hp]);
  }, RESPAWN_MS);
}

// =========================================================
// SOCKET.IO CONNECTION & COMPACT EVENTS
// =========================================================
io.on('connection', (socket) => {
  socket.on('joinLobby', (payload = {}) => {
    if (socket.data.lobbyId) removePlayerFromLobby(socket);

    const lobby = findOrCreateOpenLobby();
    const slot = allocateSlot(lobby);
    const name = sanitizeUsername(payload.username, socket.id);
    const spawn = randomSpawn();

    const p = {
      id: socket.id,
      slot,
      name,
      isBot: false,
      ready: false,
      color: pickColorForLobby(lobby),
      x: spawn.x,
      y: spawn.y,
      z: spawn.z,
      yaw: 0,
      hp: 100,
      maxHp: 100,
      score: 0,
      kos: 0,
      dead: false,
      weaponIdx: 0,
      _lx: null, _ly: null, _lz: null, _lyaw: null
    };
    lobby.players[socket.id] = p;
    lobby.slotMap.set(slot, p);

    socket.data.lobbyId = lobby.id;
    socket.join(lobby.id);

    syncWaitingLobbyState(lobby);

    socket.emit('lobbyJoined', {
      selfId: socket.id,
      lobby: serializeLobby(lobby)
    });
    broadcastLobbyUpdate(lobby);
  });

  socket.on('toggleReady', () => {
    const lobbyId = socket.data.lobbyId;
    if (!lobbyId) return;
    const lobby = lobbies.get(lobbyId);
    if (!lobby || lobby.status !== 'waiting') return;

    const p = lobby.players[socket.id];
    if (!p || p.isBot) return;

    p.ready = !p.ready;
    broadcastLobbyUpdate(lobby);

    // Start immediately only if 2+ players are present AND ALL present players are ready
    syncWaitingLobbyState(lobby);
  });

  socket.on('leaveLobby', () => {
    removePlayerFromLobby(socket);
  });

  // Compact 8-byte binary move: [int16 qx, int16 qy, int16 qz, int16 qyaw]
  socket.on('m', (raw) => {
    const lobby = getPlayingLobby(socket);
    if (!lobby) return;
    const p = lobby.players[socket.id];
    if (!p || p.dead) return;
    const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
    if (buf.byteLength < 8) return;
    p.x = Math.max(-59, Math.min(59, buf.readInt16LE(0) / 20));
    p.y = Math.max(0, Math.min(30, buf.readInt16LE(2) / 20));
    p.z = Math.max(-59, Math.min(59, buf.readInt16LE(4) / 20));
    p.yaw = buf.readInt16LE(6) / 100;
  });

  // Compact batched binary laser shot: [int16 fx, fy, fz, tx1, ty1, tz1, ...]
  socket.on('b', (raw) => {
    const lobby = getPlayingLobby(socket);
    if (!lobby) return;
    const p = lobby.players[socket.id];
    if (!p || p.dead) return;
    const inBuf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
    if (inBuf.byteLength < 12 || inBuf.byteLength > 60) return;

    // Prepend 1-byte shooter slot and relay raw binary directly (zero JSON parse/stringify!)
    const outBuf = Buffer.allocUnsafe(1 + inBuf.byteLength);
    outBuf.writeUInt8(p.slot, 0);
    inBuf.copy(outBuf, 1);
    socket.to(lobby.id).emit('b', outBuf);
  });

  // Compact hit tuple: [targetSlot, damage, headshotFlag, kbx*100, kby*100, kbz*100]
  socket.on('h', (arr) => {
    if (!Array.isArray(arr) || arr.length < 3) return;
    const lobby = getPlayingLobby(socket);
    if (!lobby) return;
    const attacker = lobby.players[socket.id];
    const victim = lobby.slotMap.get(arr[0]);
    if (!attacker || !victim || victim.dead) return;

    const dmg = Math.min(110, Math.max(1, Number(arr[1]) || 15));
    const isHead = !!arr[2];
    const kb = arr.length >= 6 ? { x: arr[3] / 100, y: arr[4] / 100, z: arr[5] / 100 } : null;

    victim.hp = Math.max(0, victim.hp - dmg);
    attacker.score += isHead ? 25 : 10;

    if (!victim.isBot) {
      io.to(victim.id).emit('dm', [
        victim.hp,
        isHead ? 1 : 0,
        kb ? Math.round(kb.x * 100) : 0,
        kb ? Math.round(kb.y * 100) : 0,
        kb ? Math.round(kb.z * 100) : 0
      ]);
    } else if (kb) {
      victim.x = Math.max(-57, Math.min(57, victim.x + kb.x * 2));
      victim.z = Math.max(-57, Math.min(57, victim.z + kb.z * 2));
    }

    if (victim.hp <= 0) {
      handleKO(lobby, attacker, victim, isHead);
    } else {
      emitVitals(lobby, [victim, attacker]);
    }
  });

  socket.on('fd', (dmg) => {
    const lobby = getPlayingLobby(socket);
    if (!lobby) return;
    const p = lobby.players[socket.id];
    if (!p || p.dead) return;
    p.hp = Math.max(0, p.hp - Math.min(80, Number(dmg) || 0));
    socket.emit('dm', [p.hp, 0, 0, 0, 0]);
    if (p.hp <= 0) {
      handleKO(lobby, null, p, false);
    } else {
      emitVitals(lobby, [p]);
    }
  });

  socket.on('oc', (chestId) => {
    const lobby = getPlayingLobby(socket);
    if (!lobby) return;
    const p = lobby.players[socket.id];
    if (!p || p.dead) return;
    const chest = lobby.chests.find(c => c.id === chestId);
    if (!chest || Date.now() < chest.openUntil) return;
    const dist = Math.hypot(p.x - chest.x, p.y - chest.y, p.z - chest.z);
    if (dist > 5.0) return;

    chest.openUntil = Date.now() + 18000;
    io.to(lobby.id).emit('co', [chest.id, chest.openUntil]);

    const weaponIdx = rollChestWeapon(chest.highTier);
    spawnDroppedWeapon(lobby, weaponIdx, chest.dropX, chest.y, chest.dropZ, true);
  });

  socket.on('pw', (dropId) => {
    const lobby = getPlayingLobby(socket);
    if (!lobby) return;
    const p = lobby.players[socket.id];
    if (!p || p.dead) return;
    const drop = lobby.droppedWeapons[dropId];
    if (!drop) return;

    const dist = Math.hypot(p.x - drop.x, p.y - drop.y, p.z - drop.z);
    if (dist > 4.5) return;

    const newWeaponIdx = drop.weaponIdx;
    const oldWeaponIdx = p.weaponIdx || 0;
    const dropX = drop.x;
    const dropY = drop.y;
    const dropZ = drop.z;

    removeDroppedWeapon(lobby, dropId);
    p.weaponIdx = newWeaponIdx;

    spawnDroppedWeapon(lobby, oldWeaponIdx, dropX, dropY, dropZ, false);

    socket.emit('we', [newWeaponIdx, oldWeaponIdx]);
  });

  socket.on('disconnect', () => {
    removePlayerFromLobby(socket);
  });
});

// =========================================================
// SERVER TICK (~12 Hz): LOBBY TIMERS + PER-LOBBY BOT AI + DELTA SYNC
// =========================================================
setInterval(() => {
  const now = Date.now();
  const botStep = 0.24 * (TICK_MS / 50); // Preserve identical bot walk speed at 12 Hz

  for (const lobby of lobbies.values()) {
    if (lobby.status === 'ended') {
      if (getHumanPlayers(lobby).length === 0) lobbies.delete(lobby.id);
      continue;
    }

    if (lobby.status === 'waiting') {
      const humans = getHumanPlayers(lobby);
      if (humans.length === 0) {
        lobbies.delete(lobby.id);
        continue;
      }
      if (humans.length >= MIN_READY_TO_START && lobby.countdownEndsAt !== null && now >= lobby.countdownEndsAt) {
        startLobbyMatch(lobby);
      }
      continue;
    }

    // End match when 5-minute round timer expires
    if (lobby.roundEndsAt && now >= lobby.roundEndsAt) {
      endLobbyRound(lobby);
      continue;
    }

    // Active playing lobby
    const list = Object.values(lobby.players);

    // Expire old dropped weapons
    for (const dropId of Object.keys(lobby.droppedWeapons)) {
      const d = lobby.droppedWeapons[dropId];
      const ttl = d.weaponIdx === 0 ? 25000 : 60000;
      if (now - d.createdAt > ttl) {
        removeDroppedWeapon(lobby, dropId);
      }
    }

    for (const bot of list) {
      if (!bot.isBot || bot.dead) continue;

      const dxT = bot.targetX - bot.x;
      const dzT = bot.targetZ - bot.z;
      if (Math.hypot(dxT, dzT) < 2.5 || Math.random() < 0.025) {
        if (bot.y >= 5) {
          bot.targetX = Math.max(-52, Math.min(52, bot.x + (Math.random() - 0.5) * 20));
          bot.targetZ = Math.max(-50, Math.min(50, bot.z + (Math.random() - 0.5) * 20));
        } else {
          bot.targetX = (Math.random() - 0.5) * 106;
          bot.targetZ = (Math.random() - 0.5) * 106;
        }
      }

      const angle = Math.atan2(bot.targetX - bot.x, bot.targetZ - bot.z);
      bot.x = Math.max(-57, Math.min(57, bot.x + Math.sin(angle) * botStep));
      bot.z = Math.max(-57, Math.min(57, bot.z + Math.cos(angle) * botStep));
      bot.y = getServerGroundHeight(bot.x, bot.y + 0.5, bot.z);
      bot.yaw = angle;

      // Bots can pick up a higher-tier dropped weapon they walk over
      for (const dropId of Object.keys(lobby.droppedWeapons)) {
        const d = lobby.droppedWeapons[dropId];
        if (d.weaponIdx > (bot.weaponIdx || 0) && Math.hypot(bot.x - d.x, bot.y - d.y, bot.z - d.z) < 2.2) {
          const prev = bot.weaponIdx || 0;
          bot.weaponIdx = d.weaponIdx;
          removeDroppedWeapon(lobby, dropId);
          spawnDroppedWeapon(lobby, prev, d.x, d.y, d.z, false);
          break;
        }
      }

      // Find closest living enemy in this lobby with unobstructed line-of-sight (never shoot through walls)
      const botEye = { x: bot.x, y: bot.y + 1.4, z: bot.z };
      let nearest = null;
      let bestDist = 30;
      for (const other of list) {
        if (other.id === bot.id || other.dead) continue;
        const d = Math.hypot(other.x - bot.x, other.y - bot.y, other.z - bot.z);
        if (d >= bestDist) continue;
        const targetChest = { x: other.x, y: other.y + 1.3, z: other.z };
        if (raycastServerWorld(botEye, targetChest) === null) {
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

        const from = botEye;
        let to = {
          x: nearest.x + (Math.random() - 0.5) * spread,
          y: nearest.y + 1.25 + (Math.random() - 0.5) * (didHit ? 0.3 : 0.6),
          z: nearest.z + (Math.random() - 0.5) * spread
        };
        const wallHit = raycastServerWorld(from, to);
        let actualHit = didHit;
        if (wallHit) {
          to = { x: wallHit.x, y: wallHit.y, z: wallHit.z };
          actualHit = false;
        }
        io.to(lobby.id).emit('b', packBeamBuffer(bot.slot, from, [to]));

        if (actualHit) {
          const headshot = Math.random() < 0.15;
          const dmg = headshot ? 24 : 12;
          nearest.hp = Math.max(0, nearest.hp - dmg);
          bot.score += headshot ? 25 : 10;

          const len = Math.max(0.1, Math.hypot(nearest.x - bot.x, nearest.z - bot.z));
          const kb = { x: (nearest.x - bot.x) / len * 0.7, y: 0.25, z: (nearest.z - bot.z) / len * 0.7 };

          if (!nearest.isBot) {
            io.to(nearest.id).emit('dm', [
              nearest.hp,
              headshot ? 1 : 0,
              Math.round(kb.x * 100),
              Math.round(kb.y * 100),
              Math.round(kb.z * 100)
            ]);
          }

          if (nearest.hp <= 0) {
            handleKO(lobby, bot, nearest, headshot);
          } else {
            emitVitals(lobby, [nearest, bot]);
          }
        }
      }
    }

    // Broadcast ONLY changed quantized transforms in compact 9-byte/entity binary
    const deltaBuf = buildDeltaStateBuffer(lobby);
    if (deltaBuf) {
      io.to(lobby.id).emit('s', deltaBuf);
    }
  }
}, TICK_MS);

server.listen(PORT, () => {
  console.log(`LASER server running on port ${PORT} (HTML: ${rawHtml.length}B raw -> ${htmlBrotli.length}B br / ${htmlGzip.length}B gzip)`);
});
