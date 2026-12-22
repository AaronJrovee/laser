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

const BOT_NAMES = [
  'VEX-01', 'NOVA-7', 'KAIRO', 'ZED-9', 'LYRA',
  'ORION', 'PULSE', 'CIPHER', 'ECHO-4', 'NEXUS'
];

// =========================================================
// DETERMINISTIC SEEDED RANDOM MAP GENERATOR (SHARED WITH CLIENT)
// =========================================================
function createRNG(seed) {
  let s = (seed >>> 0) || 1;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeBoxAABB(x, y, z, w, h, d) {
  return { minX: x - w / 2, maxX: x + w / 2, minY: y - h / 2, maxY: y + h / 2, minZ: z - d / 2, maxZ: z + d / 2 };
}

function generateMapLayout(seed) {
  const rng = createRNG(seed);
  const randRange = (min, max) => min + rng() * (max - min);
  const pick = (arr) => arr[Math.floor(rng() * arr.length)];

  const rot = Math.floor(rng() * 4); // 0, 90, 180, 270 deg arena rotation
  const themes = [
    { f2: 0x00ffff, f3: 0xff00ff, l1: 0x00ffff, l2: 0xff00ff },
    { f2: 0x39ff14, f3: 0xff6600, l1: 0x39ff14, l2: 0xff6600 },
    { f2: 0x00aaff, f3: 0xffdd00, l1: 0x00aaff, l2: 0xffbb00 },
    { f2: 0xaa44ff, f3: 0x00ffaa, l1: 0xaa44ff, l2: 0x00ffaa }
  ];
  const theme = pick(themes);

  const rotPt = (x, z) => {
    if (rot === 1) return { x: -z, z: x };
    if (rot === 2) return { x: -x, z: -z };
    if (rot === 3) return { x: z, z: -x };
    return { x, z };
  };
  const rotDims = (w, d) => (rot % 2 === 1 ? { w: d, d: w } : { w, d });

  const boxes = [];
  const aabbs = [];
  const platforms = [];
  const ramps = [];
  const stairs = [];
  const chests = [];
  const spawns = [];
  const clearZones = []; // Keep staircases, chests & spawns 100% unobstructed

  function pushBox(x, y, z, w, h, d, isFloor = false, neonColor = null) {
    const p = rotPt(x, z);
    const dm = rotDims(w, d);
    boxes.push({ x: p.x, y, z: p.z, w: dm.w, h, d: dm.d, isFloor, neonColor });
    const aabb = makeBoxAABB(p.x, y, p.z, dm.w, h, dm.d);
    aabbs.push(aabb);
    if (isFloor) {
      platforms.push({ minX: aabb.minX, maxX: aabb.maxX, minZ: aabb.minZ, maxZ: aabb.maxZ, topY: aabb.maxY });
    }
  }

  function pushStair(x, z, width, length, yBottom, yTop, axis, dir, railColor) {
    const p = rotPt(x, z);
    let rAxis = axis;
    let rDir = dir;
    if (rot === 1) {
      if (axis === 'z') { rAxis = 'x'; rDir = -dir; } else { rAxis = 'z'; rDir = dir; }
    } else if (rot === 2) {
      rDir = -dir;
    } else if (rot === 3) {
      if (axis === 'z') { rAxis = 'x'; rDir = dir; } else { rAxis = 'z'; rDir = -dir; }
    }
    stairs.push({ x: p.x, z: p.z, width, length, yBottom, yTop, axis: rAxis, dir: rDir, railColor });

    if (rAxis === 'z') {
      const startZ = p.z - rDir * (length / 2);
      const endZ = p.z + rDir * (length / 2);
      ramps.push({
        minX: p.x - width / 2, maxX: p.x + width / 2,
        minZ: Math.min(startZ, endZ), maxZ: Math.max(startZ, endZ),
        axis: 'z', startVal: startZ, endVal: endZ, startY: yBottom, endY: yTop
      });
    } else {
      const startX = p.x - rDir * (length / 2);
      const endX = p.x + rDir * (length / 2);
      ramps.push({
        minX: Math.min(startX, endX), maxX: Math.max(startX, endX),
        minZ: p.z - width / 2, maxZ: p.z + width / 2,
        axis: 'x', startVal: startX, endVal: endX, startY: yBottom, endY: yTop
      });
    }

    // Reserve wide runway clearance in unrotated coords
    if (axis === 'z') {
      clearZones.push({ minX: x - width / 2 - 2.5, maxX: x + width / 2 + 2.5, minZ: z - length / 2 - 5, maxZ: z + length / 2 + 5 });
    } else {
      clearZones.push({ minX: x - length / 2 - 5, maxX: x + length / 2 + 5, minZ: z - width / 2 - 2.5, maxZ: z + width / 2 + 2.5 });
    }
  }

  function pushChest(x, y, z, dropX, dropZ, rotY, highTier) {
    const p = rotPt(x, z);
    const dp = rotPt(dropX, dropZ);
    chests.push({
      id: chests.length,
      x: p.x, y, z: p.z,
      dropX: dp.x, dropZ: dp.z,
      rotY: rotY - rot * (Math.PI / 2),
      openUntil: 0,
      highTier: !!highTier
    });
    if (y === 0) {
      clearZones.push({ minX: Math.min(x, dropX) - 2.5, maxX: Math.max(x, dropX) + 2.5, minZ: Math.min(z, dropZ) - 2.5, maxZ: Math.max(z, dropZ) + 2.5 });
    }
  }

  function pushSpawn(x, y, z) {
    const p = rotPt(x, z);
    spawns.push({ x: p.x, y, z: p.z });
    if (y === 0) clearZones.push({ minX: x - 3.5, maxX: x + 3.5, minZ: z - 3.5, maxZ: z + 3.5 });
  }

  function overlapsClearZone(x, z, w, d) {
    const minX = x - w / 2 - 1.2, maxX = x + w / 2 + 1.2;
    const minZ = z - d / 2 - 1.2, maxZ = z + d / 2 + 1.2;
    for (const cz of clearZones) {
      if (maxX > cz.minX && minX < cz.maxX && maxZ > cz.minZ && minZ < cz.maxZ) return true;
    }
    return false;
  }

  // Outer perimeter brick walls (120x120)
  pushBox(0, 12, -60, 122, 24, 2);
  pushBox(0, 12, 60, 122, 24, 2);
  pushBox(-60, 12, 0, 2, 24, 122);
  pushBox(60, 12, 0, 2, 24, 122);

  // Randomized Floor 2 dimensions
  const hubSize = pick([20, 22, 24]);
  const hubHalf = hubSize / 2;
  const sideBalcW = pick([18, 20]);
  const sideBalcL = pick([40, 44]);
  const sideBalcX = 54 - sideBalcW / 2; // outer edge at +-54
  const sideInnerX = sideBalcX - sideBalcW / 2;
  const nsBalcW = pick([40, 44]);
  const nsBalcD = pick([14, 16]);
  const nsBalcZ = 52 - nsBalcD / 2; // outer edge at +-52
  const nsInnerZ = nsBalcZ - nsBalcD / 2;
  const bridgeW = pick([6.5, 7.5, 8.5]);

  // Floor 2 Platforms (y = 6)
  pushBox(-sideBalcX, 5.75, 0, sideBalcW, 0.5, sideBalcL, true, theme.f2);
  pushBox(sideBalcX, 5.75, 0, sideBalcW, 0.5, sideBalcL, true, theme.f2);
  pushBox(0, 5.75, -nsBalcZ, nsBalcW, 0.5, nsBalcD, true, theme.f2);
  pushBox(0, 5.75, nsBalcZ, nsBalcW, 0.5, nsBalcD, true, theme.f2);
  pushBox(0, 5.75, 0, hubSize, 0.5, hubSize, true, theme.f2);

  // 4 Floor 2 Bridges
  const sideBridgeLen = sideInnerX - hubHalf;
  const nsBridgeLen = nsInnerZ - hubHalf;
  pushBox(-(hubHalf + sideBridgeLen / 2), 5.75, 0, sideBridgeLen, 0.5, bridgeW, true, theme.f2);
  pushBox(hubHalf + sideBridgeLen / 2, 5.75, 0, sideBridgeLen, 0.5, bridgeW, true, theme.f2);
  pushBox(0, 5.75, -(hubHalf + nsBridgeLen / 2), bridgeW, 0.5, nsBridgeLen, true, theme.f2);
  pushBox(0, 5.75, hubHalf + nsBridgeLen / 2, bridgeW, 0.5, nsBridgeLen, true, theme.f2);

  // 4 Unobstructed Staircases: Floor 1 -> Floor 2
  const stairL = 14;
  const stairZ = sideBalcL / 2 + stairL / 2;
  pushStair(-sideBalcX, -stairZ, 6, stairL, 0, 6, 'z', 1, theme.f2);
  pushStair(-sideBalcX, stairZ, 6, stairL, 0, 6, 'z', -1, theme.f2);
  pushStair(sideBalcX, -stairZ, 6, stairL, 0, 6, 'z', 1, theme.f2);
  pushStair(sideBalcX, stairZ, 6, stairL, 0, 6, 'z', -1, theme.f2);

  // Floor 2 Waist-High Cover + 2 Secret Balcony Sniper Cubbies!
  pushBox(-(sideInnerX + 0.4), 6.75, -12, 0.8, 1.5, 9);
  pushBox(-(sideInnerX + 0.4), 6.75, 12, 0.8, 1.5, 9);
  pushBox(sideInnerX + 0.4, 6.75, -12, 0.8, 1.5, 9);
  pushBox(sideInnerX + 0.4, 6.75, 12, 0.8, 1.5, 9);

  // Secret Floor 2 Sniper Cubbies tucked at back corners of North & South Balconies (enclosed hideouts with peek slits!)
  pushBox(16, 7.6, -(nsBalcZ - 2.2), 8, 3.2, 0.8);
  pushBox(12, 7.6, -(nsBalcZ + 1.5), 0.8, 3.2, 7.5);
  pushBox(-16, 7.6, nsBalcZ - 2.2, 8, 3.2, 0.8);
  pushBox(-12, 7.6, nsBalcZ + 1.5, 0.8, 3.2, 7.5);

  // Floor 3 Platforms (y = 12): Center Tower + Upper Balconies + Skybridges
  const towerSize = pick([16, 18]);
  const towerHalf = towerSize / 2;
  const skyW = pick([5, 6]);
  pushBox(0, 11.75, 0, towerSize, 0.5, towerSize, true, theme.f3);
  pushBox(-44, 11.75, 0, 16, 0.5, 22, true, theme.f3);
  pushBox(44, 11.75, 0, 16, 0.5, 22, true, theme.f3);
  const skyLen = 36 - towerHalf;
  pushBox(-(towerHalf + skyLen / 2), 11.75, 0, skyLen, 0.5, skyW, true, theme.f3);
  pushBox(towerHalf + skyLen / 2, 11.75, 0, skyLen, 0.5, skyW, true, theme.f3);

  // Floor 2 -> Floor 3 Staircases + Landings (always flush & unobstructed)
  const f3StairStartZ = nsInnerZ;
  const f3StairLen = 16;
  const f3StairEndZ = f3StairStartZ - f3StairLen;
  const f3LandingLen = Math.max(8, f3StairEndZ - (towerHalf - 4));
  const f3LandingCenterZ = f3StairEndZ - f3LandingLen / 2;
  pushBox(-(towerHalf + 4), 11.75, -f3LandingCenterZ, 8, 0.5, f3LandingLen, true, theme.f3);
  pushBox(towerHalf + 4, 11.75, f3LandingCenterZ, 8, 0.5, f3LandingLen, true, theme.f3);
  pushStair(-(towerHalf + 5), -(f3StairStartZ - f3StairLen / 2), 5, f3StairLen, 6, 12, 'z', 1, theme.f3);
  pushStair(towerHalf + 5, f3StairStartZ - f3StairLen / 2, 5, f3StairLen, 6, 12, 'z', -1, theme.f3);

  // Floor 3 Cover Parapets
  pushBox(0, 12.8, -(towerHalf - 0.4), 7, 1.6, 0.7);
  pushBox(0, 12.8, towerHalf - 0.4, 7, 1.6, 0.7);
  pushBox(-36.4, 12.8, -7.2, 0.7, 1.6, 6);
  pushBox(-36.4, 12.8, 7.2, 0.7, 1.6, 6);
  pushBox(36.4, 12.8, -7.2, 0.7, 1.6, 6);
  pushBox(36.4, 12.8, 7.2, 0.7, 1.6, 6);

  // Floor 1 Support Pillars under Center Hub
  const pilOff = hubHalf - 1.2;
  pushBox(-pilOff, 2.75, -pilOff, 2.2, 5.5, 2.2);
  pushBox(pilOff, 2.75, -pilOff, 2.2, 5.5, 2.2);
  pushBox(-pilOff, 2.75, pilOff, 2.2, 5.5, 2.2);
  pushBox(pilOff, 2.75, pilOff, 2.2, 5.5, 2.2);

  // =========================================================
  // SECRET HIDING SPOTS (FLOOR 1)
  // =========================================================
  // 1) Secret Under-Tower Shadow Vault (center ground floor, dark ambush room with staggered doorways!)
  const vaultWallW = hubSize - 7.5;
  pushBox(-2.2, 2.75, -(pilOff), vaultWallW, 5.5, 1.1);
  pushBox(2.2, 2.75, pilOff, vaultWallW, 5.5, 1.1);
  pushBox(-(pilOff), 2.75, 2.2, 1.1, 5.5, vaultWallW);
  pushBox(pilOff, 2.75, -2.2, 1.1, 5.5, vaultWallW);
  clearZones.push({ minX: -hubHalf - 2, maxX: hubHalf + 2, minZ: -hubHalf - 2, maxZ: hubHalf + 2 });

  // 2) 4 Secret Corner Ambush Rooms (enclosed nooks tucked in perimeter corners with narrow entry & peek slit!)
  const cornerSpecs = [
    { sx: -1, sz: -1 }, { sx: 1, sz: 1 }, { sx: 1, sz: -1 }, { sx: -1, sz: 1 }
  ];
  for (const cs of cornerSpecs) {
    const cx = cs.sx * 53;
    const cz = cs.sz * 53;
    // Front low wall + upper header leaves a sneaky peek/fire slit at y = 1.4..2.5!
    pushBox(cx, 0.7, cs.sz * 47.5, 10, 1.4, 1.0);
    pushBox(cx, 4.0, cs.sz * 47.5, 10, 2.8, 1.0);
    // Side wall with a narrow 3.2-unit hidden doorway at the back corner!
    pushBox(cs.sx * 47.5, 2.7, cs.sz * 51.2, 1.0, 5.4, 6.8);
    // Roof slab over the corner hiding room so balcony players can't see inside!
    pushBox(cx, 5.3, cz, 12, 0.5, 12);
    clearZones.push({ minX: Math.min(cx - 7, cs.sx * 46), maxX: Math.max(cx + 7, cs.sx * 46), minZ: Math.min(cz - 7, cs.sz * 46), maxZ: Math.max(cz + 7, cs.sz * 46) });
  }

  // 3) 2 Hidden Under-Balcony Shadow Bunkers (tucked beneath West & East Floor 2 overhangs!)
  for (const side of [-1, 1]) {
    const bx = side * (sideBalcX + 2.5);
    const bz = (side === -1 ? 1 : -1) * (rng() < 0.5 ? 10 : -10);
    pushBox(bx - side * 5.2, 2.75, bz, 1.0, 5.5, 8.5);
    pushBox(bx, 2.75, bz + 4.5, 9.5, 5.5, 1.0);
    pushBox(bx, 0.75, bz - 4.5, 6.2, 1.5, 1.0); // Low ambush peek wall + doorway gap
    clearZones.push({ minX: bx - 7, maxX: bx + 7, minZ: bz - 7, maxZ: bz + 7 });
  }

  // Spawns (Floor 1 open lanes + Floor 2 balconies)
  pushSpawn(0, 0, -45);
  pushSpawn(0, 0, 45);
  pushSpawn(-28, 0, -28);
  pushSpawn(28, 0, 28);
  pushSpawn(28, 0, -28);
  pushSpawn(-28, 0, 28);
  pushSpawn(-sideBalcX, 6, -10);
  pushSpawn(sideBalcX, 6, 10);
  pushSpawn(-8, 6, -nsBalcZ);
  pushSpawn(8, 6, nsBalcZ);

  // 8 Chests (including chests hidden in Secret Corner Rooms & Under-Tower Vault!)
  pushChest(-54, 0, -54, -51.5, -51.5, Math.PI * 0.25, false); // NW Secret Corner Room
  pushChest(54, 0, 54, 51.5, 51.5, -Math.PI * 0.75, false);    // SE Secret Corner Room
  pushChest(0, 0, 0, 2.4, 0, Math.PI * 0.5, false);            // Secret Under-Tower Center Vault!
  pushChest(-(sideBalcX + 4), 6, 0, -(sideBalcX + 1), 0, Math.PI * 0.5, false);
  pushChest(sideBalcX + 4, 6, 0, sideBalcX + 1, 0, -Math.PI * 0.5, false);
  pushChest(0, 6, -(nsBalcZ + 3), 0, -(nsBalcZ), 0, false);
  pushChest(0, 6, nsBalcZ + 3, 0, nsBalcZ, Math.PI, false);
  pushChest(0, 12, 0, 0, 2.8, 0, true);                        // Floor 3 Gold High-Tier Chest

  // Procedural Random Floor 1 Cover Walls, L-Bunkers & Pillars (strictly outside clearZones!)
  const coverCount = 12 + Math.floor(rng() * 7);
  for (let i = 0; i < coverCount; i++) {
    const cx = Math.round(randRange(-36, 36));
    const cz = Math.round(randRange(-36, 36));
    const shape = Math.floor(rng() * 3); // 0=wall, 1=L-cover, 2=pillar
    const horiz = rng() < 0.5;
    const w = shape === 2 ? 3.2 : (horiz ? randRange(6, 10) : 1.5);
    const d = shape === 2 ? 3.2 : (horiz ? 1.5 : randRange(6, 10));
    const h = shape === 2 ? 5.4 : randRange(3.2, 4.4);
    if (overlapsClearZone(cx, cz, w + 2, d + 2)) continue;
    pushBox(cx, h / 2, cz, w, h, d);
    clearZones.push({ minX: cx - w / 2 - 2.5, maxX: cx + w / 2 + 2.5, minZ: cz - d / 2 - 2.5, maxZ: cz + d / 2 + 2.5 });
    if (shape === 1) {
      const lx = cx + (horiz ? w / 2 : 3.2);
      const lz = cz + (horiz ? 3.2 : d / 2);
      const lw = horiz ? 1.5 : 5.5;
      const ld = horiz ? 5.5 : 1.5;
      if (!overlapsClearZone(lx, lz, lw, ld)) {
        pushBox(lx, h / 2, lz, lw, h, ld);
      }
    }
  }

  return { seed, rot, theme, boxes, aabbs, platforms, ramps, stairs, chests, spawns };
}

function getServerGroundHeight(map, x, y, z) {
  let ground = 0;
  for (const p of map.platforms) {
    if (x >= p.minX && x <= p.maxX && z >= p.minZ && z <= p.maxZ) {
      if (p.topY <= y + 1.0 && p.topY > ground) ground = p.topY;
    }
  }
  for (const r of map.ramps) {
    if (x >= r.minX && x <= r.maxX && z >= r.minZ && z <= r.maxZ) {
      const val = r.axis === 'z' ? z : x;
      const t = Math.max(0, Math.min(1, (val - r.startVal) / (r.endVal - r.startVal)));
      const ry = r.startY + t * (r.endY - r.startY);
      if (ry <= y + 1.2 && ry > ground) ground = ry;
    }
  }
  return ground;
}

// Fast 3D segment-vs-AABB raycast; returns null if clear LOS, or closest hit point { x, y, z, t }
function raycastServerWorld(map, from, to) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dz = to.z - from.z;
  let bestT = 1.0;
  let hit = false;
  const aabbs = map.aabbs;

  for (let i = 0; i < aabbs.length; i++) {
    const b = aabbs[i];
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

function randomSpawn(map) {
  const list = map.spawns;
  return { ...list[Math.floor(Math.random() * list.length)] };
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
    // Floor 3 Gold Chest favors Legendary (4, 8) and Epic (2, 6, 7)
    const r = Math.random();
    if (r < 0.25) return 4; // Hyper Railgun
    if (r < 0.48) return 8; // Arc Shredder
    if (r < 0.66) return 6; // Solar DMR
    if (r < 0.84) return 7; // Plasma Minigun
    return 2;               // Nova Scatter
  }
  // Standard chests roll across all 9 lootable weapons (1..9) with rarity weighting
  const r = Math.random();
  if (r < 0.14) return 9; // Ion Pistol (Uncommon)
  if (r < 0.28) return 1; // Twin Striker (Rare)
  if (r < 0.42) return 3; // Vortex SMG (Rare)
  if (r < 0.56) return 5; // Triple Pulse (Rare)
  if (r < 0.68) return 2; // Nova Scatter (Epic)
  if (r < 0.79) return 6; // Solar DMR (Epic)
  if (r < 0.89) return 7; // Plasma Minigun (Epic)
  if (r < 0.95) return 4; // Hyper Railgun (Legendary)
  return 8;               // Arc Shredder (Legendary)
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
  const mapSeed = Math.floor(Math.random() * 2147483646) + 1;
  const map = generateMapLayout(mapSeed);
  const lobby = {
    id,
    name: `ARENA #${num}`,
    mapSeed,
    map,
    status: 'waiting', // 'waiting' | 'playing' | 'ended'
    createdAt: Date.now(),
    countdownEndsAt: null, // Starts only when 2+ human players are present
    roundEndsAt: 0,
    players: {},
    slotMap: new Map(), // uint8 slot -> player
    nextSlot: 0,
    chests: map.chests,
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
  const safeY = getServerGroundHeight(lobby.map, clampedX, Math.max(0, Number(y) || 0) + 0.5, clampedZ);

  const drop = {
    id,
    weaponIdx: Math.max(0, Math.min(9, Number(weaponIdx) || 0)),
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
  const spawns = lobby.map.spawns;
  const nextFreeSpawn = () => {
    while (usedSpawnIndices.has(spawnIdxCursor) && spawnIdxCursor < spawns.length) {
      spawnIdxCursor++;
    }
    return spawnIdxCursor < spawns.length
      ? { ...spawns[spawnIdxCursor++] }
      : randomSpawn(lobby.map);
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
      inventory: [0],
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

  const spawns = lobby.map.spawns;
  const shuffledIndices = spawns.map((_, idx) => idx).sort(() => Math.random() - 0.5);
  const usedSpawnIndices = new Set();

  humans.forEach((p, idx) => {
    const spIdx = shuffledIndices[idx % shuffledIndices.length];
    usedSpawnIndices.add(spIdx);
    const sp = spawns[spIdx];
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
    p.inventory = [0];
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
    mapSeed: lobby.mapSeed,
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

  // Drop ALL collected weapons EXCEPT the basic weapon (idx 0)
  const extraWeapons = (victim.inventory || []).filter(w => w !== 0);
  extraWeapons.forEach((wIdx, idx) => {
    const spreadAng = (idx / Math.max(1, extraWeapons.length)) * Math.PI * 2;
    const rad = extraWeapons.length > 1 ? 1.1 : 0;
    spawnDroppedWeapon(
      lobby,
      wIdx,
      victim.x + Math.cos(spreadAng) * rad,
      victim.y,
      victim.z + Math.sin(spreadAng) * rad,
      false
    );
  });
  victim.inventory = [0];
  victim.weaponIdx = 0;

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
    const spawn = randomSpawn(lobby.map);
    victim.x = spawn.x;
    victim.y = spawn.y;
    victim.z = spawn.z;
    victim.hp = victim.maxHp;
    victim.dead = false;
    victim.weaponIdx = 0;
    victim.inventory = [0];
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
    const spawn = randomSpawn(lobby.map);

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
      inventory: [0],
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
  const WEAPON_RANGES = [48, 44, 26, 34, 92, 58, 78, 40, 22, 46]; // Per-weapon max range (+4u latency tolerance)
  socket.on('h', (arr) => {
    if (!Array.isArray(arr) || arr.length < 3) return;
    const lobby = getPlayingLobby(socket);
    if (!lobby) return;
    const attacker = lobby.players[socket.id];
    const victim = lobby.slotMap.get(arr[0]);
    if (!attacker || !victim || victim.dead) return;

    // Enforce max weapon range so out-of-range shots cannot damage far-away players
    const maxRange = (WEAPON_RANGES[attacker.weaponIdx || 0] || 48) + 4;
    const dist = Math.hypot(victim.x - attacker.x, victim.y - attacker.y, victim.z - attacker.z);
    if (dist > maxRange) return;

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
      victim.x = Math.max(-57, Math.min(57, victim.x + kb.x * 2.6));
      victim.z = Math.max(-57, Math.min(57, victim.z + kb.z * 2.6));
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

  // Collect dropped weapon into multi-weapon inventory (no forced drop of current weapon)
  socket.on('pw', (dropId) => {
    const lobby = getPlayingLobby(socket);
    if (!lobby) return;
    const p = lobby.players[socket.id];
    if (!p || p.dead) return;
    const drop = lobby.droppedWeapons[dropId];
    if (!drop) return;

    const dist = Math.hypot(p.x - drop.x, p.y - drop.y, p.z - drop.z);
    if (dist > 4.5) return;

    if (!Array.isArray(p.inventory)) p.inventory = [0];
    if (p.inventory.includes(drop.weaponIdx)) return; // Already carrying this weapon

    removeDroppedWeapon(lobby, dropId);
    p.inventory.push(drop.weaponIdx);
    p.weaponIdx = drop.weaponIdx;

    socket.emit('we', [p.weaponIdx, p.inventory]);
  });

  // Switch active weapon among collected inventory
  socket.on('sw', (weaponIdx) => {
    const lobby = getPlayingLobby(socket);
    if (!lobby) return;
    const p = lobby.players[socket.id];
    if (!p || p.dead || !Array.isArray(p.inventory)) return;
    const idx = Number(weaponIdx);
    if (p.inventory.includes(idx)) {
      p.weaponIdx = idx;
    }
  });

  // Optional manual drop of currently held non-basic weapon (G key)
  socket.on('dw', () => {
    const lobby = getPlayingLobby(socket);
    if (!lobby) return;
    const p = lobby.players[socket.id];
    if (!p || p.dead || !Array.isArray(p.inventory)) return;
    const cur = p.weaponIdx || 0;
    if (cur === 0) return; // Never drop the basic weapon
    p.inventory = p.inventory.filter(w => w !== cur);
    if (!p.inventory.includes(0)) p.inventory.unshift(0);
    p.weaponIdx = p.inventory[p.inventory.length - 1];
    spawnDroppedWeapon(lobby, cur, p.x, p.y, p.z, false);
    socket.emit('we', [p.weaponIdx, p.inventory]);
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
      bot.y = getServerGroundHeight(lobby.map, bot.x, bot.y + 0.5, bot.z);
      bot.yaw = angle;

      // Bots can collect additional non-basic dropped weapons they walk over
      for (const dropId of Object.keys(lobby.droppedWeapons)) {
        const d = lobby.droppedWeapons[dropId];
        if (!Array.isArray(bot.inventory)) bot.inventory = [0];
        if (d.weaponIdx !== 0 && !bot.inventory.includes(d.weaponIdx) && Math.hypot(bot.x - d.x, bot.y - d.y, bot.z - d.z) < 2.2) {
          bot.inventory.push(d.weaponIdx);
          if (d.weaponIdx > (bot.weaponIdx || 0)) bot.weaponIdx = d.weaponIdx;
          removeDroppedWeapon(lobby, dropId);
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
        if (raycastServerWorld(lobby.map, botEye, targetChest) === null) {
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
        const wallHit = raycastServerWorld(lobby.map, from, to);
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
          const kb = { x: (nearest.x - bot.x) / len * 0.9, y: 0.32, z: (nearest.z - bot.z) / len * 0.9 };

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
