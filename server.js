const express = require('express');
const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { Server } = require('socket.io');
let PgPool = null;
try { ({ Pool: PgPool } = require('pg')); } catch (_) {}

const app = express();
app.use(express.json({ limit: '512kb' }));
app.use('/api', (req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') return res.status(204).end();
  next();
});
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' },
  transports: ['websocket', 'polling'],
  perMessageDeflate: false,
  pingInterval: 30000,
  pingTimeout: 20000
});

const PORT = process.env.PORT || 3000;
const DEFAULT_MAX_LOBBY = 10;
const LOBBY_WAIT_MS = 60 * 1000;
const ROUND_DURATION_MS = 5 * 60 * 1000;
const BASE_ROUND_DURATION_MS = 10 * 60 * 1000;
const BASE_MAX_HP = 1000;
const SPAWN_IMMUNITY_MS = 3000;
const TICK_MS = 83; // ~12 Hz bandwidth-optimized network tick

// =========================================================
// PRE-COMPRESSED STATIC ASSETS (BROTLI + GZIP + ETAG)
// =========================================================
function mountCompressedAsset(routePaths, fileName, contentType) {
  const fullPath = path.join(__dirname, fileName);
  if (!fs.existsSync(fullPath)) return;
  const raw = fs.readFileSync(fullPath);
  const etag = `"${crypto.createHash('sha1').update(raw).digest('hex').slice(0, 16)}"`;
  const br = zlib.brotliCompressSync(raw, {
    params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 }
  });
  const gz = zlib.gzipSync(raw, { level: 9 });

  app.get(routePaths, (req, res) => {
    res.setHeader('Content-Type', contentType);
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'public, max-age=300, must-revalidate');
    res.setHeader('Vary', 'Accept-Encoding');

    if (req.headers['if-none-match'] === etag) {
      return res.status(304).end();
    }
    const accept = String(req.headers['accept-encoding'] || '');
    if (accept.includes('br')) {
      res.setHeader('Content-Encoding', 'br');
      return res.send(br);
    }
    if (accept.includes('gzip')) {
      res.setHeader('Content-Encoding', 'gzip');
      return res.send(gz);
    }
    return res.send(raw);
  });
}

app.disable('x-powered-by');
mountCompressedAsset(['/', '/index.html'], 'index.html', 'text/html; charset=utf-8');
mountCompressedAsset('/styles.css', 'styles.css', 'text/css; charset=utf-8');
mountCompressedAsset('/game-content.js', 'game-content.js', 'application/javascript; charset=utf-8');
mountCompressedAsset('/game.js', 'game.js', 'application/javascript; charset=utf-8');

const faviconPath = path.join(__dirname, 'favicon.png');
const faviconBuf = fs.existsSync(faviconPath) ? fs.readFileSync(faviconPath) : null;
const faviconEtag = faviconBuf ? `"${crypto.createHash('sha1').update(faviconBuf).digest('hex').slice(0, 16)}"` : null;

app.get(['/favicon.png', '/favicon.ico'], (req, res) => {
  if (!faviconBuf) return res.status(404).end();
  res.setHeader('Content-Type', 'image/png');
  res.setHeader('ETag', faviconEtag);
  res.setHeader('Cache-Control', 'public, max-age=604800');
  if (req.headers['if-none-match'] === faviconEtag) return res.status(304).end();
  return res.send(faviconBuf);
});

// =========================================================
// CLOUD ACCOUNTS & MULTI-DEVICE SYNC (POSTGRES / NEON / SUPABASE)
// =========================================================
const DATABASE_URL = (process.env.DATABASE_URL || '').trim();
const AUTH_SECRET = process.env.AUTH_SECRET || crypto
  .createHash('sha256')
  .update((DATABASE_URL || 'laser_local_dev') + ':laser_auth_secret_v1')
  .digest('hex');

let dbPool = null;
let dbReady = false;
let dbInitPromise = null;
let dbLastError = !DATABASE_URL ? 'DATABASE_URL env var not set' : (!PgPool ? 'pg package not installed (push package.json)' : '');

if (DATABASE_URL && PgPool) {
  const isLocalDb = DATABASE_URL.includes('localhost') || DATABASE_URL.includes('127.0.0.1');
  dbPool = new PgPool({
    connectionString: DATABASE_URL,
    ssl: isLocalDb ? false : { rejectUnauthorized: false },
    max: 5,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000
  });
  dbPool.on('error', (err) => {
    dbLastError = err.message;
    console.error('[DB] Pool error:', err.message);
  });
}

async function ensureDbReady() {
  if (dbReady) return true;
  if (!dbPool) return false;
  if (!dbInitPromise) {
    dbInitPromise = (async () => {
      await dbPool.query(`
        CREATE TABLE IF NOT EXISTS laser_accounts (
          id SERIAL PRIMARY KEY,
          username TEXT NOT NULL,
          username_lower TEXT UNIQUE NOT NULL,
          pass_hash TEXT NOT NULL,
          profile JSONB NOT NULL DEFAULT '{}'::jsonb,
          elo INTEGER NOT NULL DEFAULT 1000,
          elo_games INTEGER NOT NULL DEFAULT 0,
          elo_peak INTEGER NOT NULL DEFAULT 1000,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      await dbPool.query(`ALTER TABLE laser_accounts ADD COLUMN IF NOT EXISTS elo INTEGER NOT NULL DEFAULT 1000`);
      await dbPool.query(`ALTER TABLE laser_accounts ADD COLUMN IF NOT EXISTS elo_games INTEGER NOT NULL DEFAULT 0`);
      await dbPool.query(`ALTER TABLE laser_accounts ADD COLUMN IF NOT EXISTS elo_peak INTEGER NOT NULL DEFAULT 1000`);
      await dbPool.query(`
        CREATE TABLE IF NOT EXISTS laser_friends (
          id SERIAL PRIMARY KEY,
          requester_id INTEGER NOT NULL REFERENCES laser_accounts(id) ON DELETE CASCADE,
          addressee_id INTEGER NOT NULL REFERENCES laser_accounts(id) ON DELETE CASCADE,
          status TEXT NOT NULL DEFAULT 'pending',
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          UNIQUE (requester_id, addressee_id),
          CHECK (requester_id <> addressee_id)
        )
      `);
      await dbPool.query(`CREATE INDEX IF NOT EXISTS idx_laser_friends_req ON laser_friends(requester_id)`);
      await dbPool.query(`CREATE INDEX IF NOT EXISTS idx_laser_friends_addr ON laser_friends(addressee_id)`);
      await dbPool.query(`CREATE INDEX IF NOT EXISTS idx_laser_accounts_elo ON laser_accounts(elo DESC, elo_games DESC, id ASC)`);
      dbReady = true;
      dbLastError = '';
      console.log('[DB] Cloud accounts, ELO & friends tables verified');
      return true;
    })().catch((err) => {
      dbLastError = err.code ? `${err.code}: ${err.message}` : err.message;
      console.error('[DB] Init failed:', dbLastError);
      dbInitPromise = null;
      return false;
    });
  }
  return dbInitPromise;
}

if (dbPool) ensureDbReady();

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, stored) {
  const parts = String(stored || '').split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const derived = crypto.scryptSync(String(password), salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

function signAuthToken(userId, username) {
  const payload = Buffer.from(JSON.stringify({
    uid: userId,
    u: username,
    exp: Date.now() + 90 * 24 * 60 * 60 * 1000 // 90 days
  })).toString('base64url');
  const sig = crypto.createHmac('sha256', AUTH_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyAuthToken(token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expected = crypto.createHmac('sha256', AUTH_SECRET).update(payload).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data || !data.uid || Date.now() > data.exp) return null;
    return data;
  } catch (_) {
    return null;
  }
}

function getBearerUser(req) {
  const hdr = String(req.headers.authorization || '');
  if (!hdr.startsWith('Bearer ')) return null;
  return verifyAuthToken(hdr.slice(7).trim());
}

function cleanAccountUsername(raw) {
  return String(raw || '').replace(/[^a-zA-Z0-9_\- ]/g, '').trim().slice(0, 16);
}

function getEloTier(elo) {
  const val = Number(elo) || 1000;
  if (val >= 1700) return { name: 'RADIANT', color: '#39ff88' };
  if (val >= 1500) return { name: 'PLASMA', color: '#ff33cc' };
  if (val >= 1300) return { name: 'NEON', color: '#00ffff' };
  if (val >= 1100) return { name: 'GOLD', color: '#ffd700' };
  if (val >= 900) return { name: 'SILVER', color: '#c8d6e5' };
  return { name: 'BRONZE', color: '#cd7f32' };
}

// Live presence registry for logged-in accounts: accountId -> Set<Socket>
const onlineAccounts = new Map();

function getAccountPresence(uid) {
  const socks = onlineAccounts.get(uid);
  if (!socks || socks.size === 0) {
    return { status: 'offline', lobbyId: null, lobbyName: null, gameMode: null, isPrivate: false };
  }
  let best = { status: 'online', lobbyId: null, lobbyName: null, gameMode: null, isPrivate: false };
  for (const s of socks) {
    const lid = s.data && s.data.lobbyId;
    if (!lid) continue;
    const lobby = lobbies.get(lid);
    if (!lobby) continue;
    if (lobby.status === 'playing') {
      return {
        status: 'in_match',
        lobbyId: lobby.id,
        lobbyName: lobby.name,
        gameMode: lobby.gameMode,
        isPrivate: !!lobby.isPrivate
      };
    }
    if (lobby.status === 'waiting') {
      best = {
        status: 'in_lobby',
        lobbyId: lobby.id,
        lobbyName: lobby.name,
        gameMode: lobby.gameMode,
        isPrivate: !!lobby.isPrivate
      };
    }
  }
  return best;
}

function emitToAccount(uid, eventName, payload) {
  const socks = onlineAccounts.get(uid);
  if (!socks) return false;
  let sent = false;
  for (const s of socks) {
    try { s.emit(eventName, payload); sent = true; } catch (_) {}
  }
  return sent;
}

async function notifyFriendsOfUser(uid, eventName = 'friendsUpdate', payload = {}) {
  if (!uid || !(await ensureDbReady())) return;
  try {
    const res = await dbPool.query(
      `SELECT CASE WHEN requester_id = $1 THEN addressee_id ELSE requester_id END AS fid
       FROM laser_friends
       WHERE status = 'accepted' AND (requester_id = $1 OR addressee_id = $1)`,
      [uid]
    );
    for (const row of res.rows) {
      emitToAccount(row.fid, eventName, payload);
    }
  } catch (_) {}
}

async function attachSocketAccount(socket, rawToken) {
  if (!socket) return null;
  if (!rawToken) {
    detachSocketAccount(socket);
    return null;
  }
  const parsed = verifyAuthToken(rawToken);
  if (!parsed || !parsed.uid) {
    detachSocketAccount(socket);
    return null;
  }
  if (socket.data.accountId === parsed.uid && socket.data._authToken === rawToken) {
    return { id: socket.data.accountId, username: socket.data.accountUsername, elo: socket.data.accountElo };
  }
  if (!(await ensureDbReady())) return null;
  try {
    const res = await dbPool.query(
      `SELECT id, username, elo, elo_games, elo_peak, profile->'progression'->'ownedWeapons' AS owned_weapons FROM laser_accounts WHERE id = $1`,
      [parsed.uid]
    );
    const row = res.rows[0];
    if (!row) {
      detachSocketAccount(socket);
      return null;
    }
    if (socket.data.accountId && socket.data.accountId !== row.id) {
      detachSocketAccount(socket);
    }
    socket.data.accountId = row.id;
    socket.data.accountUsername = row.username;
    socket.data.accountElo = Number(row.elo) || 1000;
    socket.data.accountEloGames = Number(row.elo_games) || 0;
    socket.data.accountEloPeak = Number(row.elo_peak) || 1000;
    const ow = Array.isArray(row.owned_weapons) ? row.owned_weapons.map(Number).filter(i => VALID_START_WEAPONS.has(i)) : [0];
    if (!ow.includes(0)) ow.unshift(0);
    socket.data.ownedWeapons = new Set(ow);
    socket.data._authToken = rawToken;
    let set = onlineAccounts.get(row.id);
    if (!set) { set = new Set(); onlineAccounts.set(row.id, set); }
    set.add(socket);
    notifyFriendsOfUser(row.id, 'friendsUpdate', { reason: 'presence' });
    return { id: row.id, username: row.username, elo: socket.data.accountElo };
  } catch (_) {
    return null;
  }
}

function detachSocketAccount(socket) {
  if (!socket || !socket.data || !socket.data.accountId) return;
  const uid = socket.data.accountId;
  socket.data.accountId = null;
  socket.data.accountUsername = null;
  socket.data.accountElo = null;
  socket.data.accountEloGames = null;
  socket.data.accountEloPeak = null;
  socket.data.ownedWeapons = null;
  socket.data._authToken = null;
  const set = onlineAccounts.get(uid);
  if (set) {
    set.delete(socket);
    if (set.size === 0) onlineAccounts.delete(uid);
  }
  notifyFriendsOfUser(uid, 'friendsUpdate', { reason: 'presence' });
}

// =========================================================
// SERVER-AUTHORITATIVE ECONOMY CATALOG & ANTI-TAMPER GUARDS
// =========================================================
const SHOP_PRICES = {
  weapon: { 0: 0, 9: 650, 1: 1200, 3: 1450, 5: 1600, 2: 2200, 6: 2500, 8: 3400, 4: 4200 },
  pose: {
    hero_stance: 0, cyber_shuffle: 100, victory_wave: 120, backflip_spin: 180,
    neon_breakdance: 250, turbo_cyclone: 320, zero_g_orbit: 220, cyber_moonwalk: 280, ion_overload: 360
  },
  music: {
    neon_synthwave: 0, cyberpulse_bass: 50, hyperdrive_arcade: 75, sakura_cyber: 85,
    midnight_vapor: 90, neon_funk: 110, solar_eclipse: 120, obsidian_dnb: 145
  },
  emote: {
    emote_laugh: 0, emote_angry: 0, emote_sad: 0, emote_skull: 0,
    emote_fire: 30, emote_cool: 30, emote_thumbs: 30, emote_mindblown: 40,
    emote_clown: 45, emote_crown: 60, emote_alien: 80, emote_dragon: 95,
    emote_diamond: 110, emote_robot: 35, emote_bullseye: 50, emote_rocket: 65,
    emote_swords: 75, emote_dynamite: 90, emote_saturn: 125
  }
};

const DAILY_TASK_IDS = new Set([
  'd_hs_3', 'd_streak_8', 'd_ko_10', 'd_chest_3', 'd_weap_4',
  'd_base_300', 'd_win_1', 'd_streak_4', 'd_air_30'
]);

const ACHIEVEMENT_REWARDS = {
  ach_first_blood: { rewardType: 'crystal', rewardVal: 25 },
  ach_weapon_collector: { rewardType: 'crystal', rewardVal: 25 },
  ach_quick_draw: { rewardType: 'emote', rewardVal: 'emote_bolt' },
  ach_loot_hunter: { rewardType: 'crystal', rewardVal: 30 },
  ach_veteran: { rewardType: 'crystal', rewardVal: 40 },
  ach_core_breaker: { rewardType: 'crystal', rewardVal: 40 },
  ach_champion: { rewardType: 'crystal', rewardVal: 50 },
  ach_hat_trick: { rewardType: 'emote', rewardVal: 'emote_trophy' },
  ach_sharpshooter: { rewardType: 'pose', rewardVal: 'laser_salute' },
  ach_unstoppable: { rewardType: 'music', rewardVal: 'overdrive_protocol' },
  ach_armory_master: { rewardType: 'crystal', rewardVal: 60 },
  ach_deadeye: { rewardType: 'crystal', rewardVal: 75 },
  ach_dynasty: { rewardType: 'music', rewardVal: 'quantum_rush' },
  ach_arena_legend: { rewardType: 'pose', rewardVal: 'levitation_nova' },
  ach_core_obliterator: { rewardType: 'crystal', rewardVal: 90 },
  ach_godlike: { rewardType: 'pose', rewardVal: 'shadow_kneel' },
  ach_centurion: { rewardType: 'crystal', rewardVal: 120 },
  ach_grand_champion: { rewardType: 'pose', rewardVal: 'starlight_spin' },
  ach_phantom_streak: { rewardType: 'pose', rewardVal: 'phantom_hover' },
  ach_treasure_emperor: { rewardType: 'crystal', rewardVal: 200 },
  ach_headhunter_elite: { rewardType: 'crystal', rewardVal: 250 },
  ach_siegebreaker: { rewardType: 'crystal', rewardVal: 300 },
  ach_warlord: { rewardType: 'music', rewardVal: 'apex_singularity' },
  ach_immortal: { rewardType: 'emote', rewardVal: 'emote_meteor' },
  ach_sky_dweller: { rewardType: 'emote', rewardVal: 'emote_wings' },
  ach_ascended_champ: { rewardType: 'pose', rewardVal: 'seraph_wings' },
  ach_arena_god: { rewardType: 'pose', rewardVal: 'supernova_ascension' },
  ach_hs_100: { rewardType: 'crystal', rewardVal: 125 },
  ach_slayer_250: { rewardType: 'crystal', rewardVal: 150 },
  ach_air_300: { rewardType: 'crystal', rewardVal: 150 },
  ach_streak_20: { rewardType: 'pose', rewardVal: 'hyper_dash' },
  ach_wins_25: { rewardType: 'crystal', rewardVal: 250 },
  ach_weapons_200: { rewardType: 'crystal', rewardVal: 250 },
  ach_chests_250: { rewardType: 'crystal', rewardVal: 300 },
  ach_ascend_25: { rewardType: 'crystal', rewardVal: 300 },
  ach_base_25000: { rewardType: 'crystal', rewardVal: 350 },
  ach_hs_500: { rewardType: 'crystal', rewardVal: 350 },
  ach_slayer_1000: { rewardType: 'pose', rewardVal: 'plasma_flurry' },
  ach_air_1800: { rewardType: 'music', rewardVal: 'void_requiem' },
  ach_streak_35: { rewardType: 'emote', rewardVal: 'emote_ghost' },
  ach_ascend_50: { rewardType: 'emote', rewardVal: 'emote_cyclone' },
  ach_base_50000: { rewardType: 'crystal', rewardVal: 500 },
  ach_hs_1000: { rewardType: 'crystal', rewardVal: 500 },
  ach_wins_100: { rewardType: 'pose', rewardVal: 'warp_blitz' },
  ach_streak_50: { rewardType: 'crystal', rewardVal: 600 },
  ach_slayer_2500: { rewardType: 'music', rewardVal: 'chromatic_blitz' },
  ach_wins_250: { rewardType: 'emote', rewardVal: 'emote_star' },
  ach_weapons_75: { rewardType: 'crystal', rewardVal: 85 },
  ach_chests_40: { rewardType: 'crystal', rewardVal: 85 },
  ach_ascend_5: { rewardType: 'crystal', rewardVal: 100 },
  ach_air_90: { rewardType: 'crystal', rewardVal: 110 },
  ach_base_5000: { rewardType: 'crystal', rewardVal: 130 },
  ach_streak_12: { rewardType: 'emote', rewardVal: 'emote_ice' },
  ach_hs_175: { rewardType: 'pose', rewardVal: 'comet_strike' },
  ach_weapons_500: { rewardType: 'crystal', rewardVal: 400 },
  ach_chests_500: { rewardType: 'emote', rewardVal: 'emote_fox' },
  ach_streak_40: { rewardType: 'pose', rewardVal: 'quantum_shadow' },
  ach_base_100000: { rewardType: 'emote', rewardVal: 'emote_volcano' },
  ach_ascend_100: { rewardType: 'emote', rewardVal: 'emote_glitch' },
  ach_hs_2000: { rewardType: 'crystal', rewardVal: 750 },
  ach_slayer_5000: { rewardType: 'pose', rewardVal: 'celestial_emperor' },
  ach_wins_500: { rewardType: 'crystal', rewardVal: 1000 },
  ach_ultra_air_180: { rewardType: 'crystal', rewardVal: 650 },
  ach_ultra_online_25: { rewardType: 'crystal', rewardVal: 700 },
  ach_ultra_chests_1000: { rewardType: 'crystal', rewardVal: 800 },
  ach_ultra_weapons_1000: { rewardType: 'crystal', rewardVal: 800 },
  ach_ultra_streak_65: { rewardType: 'crystal', rewardVal: 900 },
  ach_ultra_base_250k: { rewardType: 'crystal', rewardVal: 900 },
  ach_ultra_hs_3500: { rewardType: 'crystal', rewardVal: 1000 },
  ach_ultra_ascend_200: { rewardType: 'crystal', rewardVal: 1000 },
  ach_ultra_kos_10k: { rewardType: 'crystal', rewardVal: 1200 },
  ach_ultra_wins_750: { rewardType: 'crystal', rewardVal: 1400 },
  ach_ultra_online_100: { rewardType: 'crystal', rewardVal: 1500 },
  ach_ultra_base_500k: { rewardType: 'crystal', rewardVal: 1800 },
  ach_ultra_streak_100: { rewardType: 'crystal', rewardVal: 2000 },
  ach_ultra_hs_7500: { rewardType: 'crystal', rewardVal: 2000 },
  ach_ultra_wins_1000: { rewardType: 'crystal', rewardVal: 2200 },
  ach_ultra_kos_25k: { rewardType: 'crystal', rewardVal: 2500 }
};

const DEFAULT_SERVER_EMOTES = ['emote_laugh', 'emote_angry', 'emote_sad', 'emote_skull'];
const STAT_KEYS = ['kos', 'headshots', 'maxStreak', 'chests', 'weapons', 'baseDmg', 'wins', 'onlineWins', 'ascendWins', 'airSeconds'];
const offlineRewardCooldowns = new Map(); // uid -> lastRewardAtMs

function serverTodayKey() {
  const d = new Date();
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

function normalizeServerProgression(raw) {
  const src = (raw && typeof raw === 'object') ? raw : {};
  const ownedWeapons = Array.from(new Set(
    (Array.isArray(src.ownedWeapons) ? src.ownedWeapons : [0]).map(Number).filter(i => Object.prototype.hasOwnProperty.call(SHOP_PRICES.weapon, i))
  ));
  if (!ownedWeapons.includes(0)) ownedWeapons.unshift(0);
  const ownedPoses = Array.from(new Set(Array.isArray(src.ownedPoses) ? src.ownedPoses.map(String) : ['hero_stance']));
  if (!ownedPoses.includes('hero_stance')) ownedPoses.unshift('hero_stance');
  const ownedMusic = Array.from(new Set(Array.isArray(src.ownedMusic) ? src.ownedMusic.map(String) : ['neon_synthwave']));
  if (!ownedMusic.includes('neon_synthwave')) ownedMusic.unshift('neon_synthwave');
  const ownedEmotes = Array.from(new Set([...DEFAULT_SERVER_EMOTES, ...(Array.isArray(src.ownedEmotes) ? src.ownedEmotes.map(String) : [])]));

  const eqWeapon = ownedWeapons.includes(Number(src.equippedWeapon)) ? Number(src.equippedWeapon) : 0;
  const eqPose = ownedPoses.includes(String(src.equippedPose || '')) ? String(src.equippedPose) : 'hero_stance';
  const eqMusic = ownedMusic.includes(String(src.equippedMusic || '')) ? String(src.equippedMusic) : 'neon_synthwave';
  const eqEmotes = (Array.isArray(src.equippedEmotes) ? src.equippedEmotes.map(String) : DEFAULT_SERVER_EMOTES)
    .filter(id => ownedEmotes.includes(id)).slice(0, 4);

  const lifetime = {};
  const dailyProgress = {};
  for (const k of STAT_KEYS) {
    lifetime[k] = Math.max(0, Math.floor(Number(src.lifetime?.[k]) || 0));
    dailyProgress[k] = Math.max(0, Math.floor(Number(src.dailyProgress?.[k]) || 0));
  }

  const achievementsDone = Array.from(new Set(
    (Array.isArray(src.achievementsDone) ? src.achievementsDone : []).map(String).filter(id => !!ACHIEVEMENT_REWARDS[id])
  ));
  const achievementsReady = Array.from(new Set(
    (Array.isArray(src.achievementsReady) ? src.achievementsReady : []).map(String).filter(id => !!ACHIEVEMENT_REWARDS[id] && !achievementsDone.includes(id))
  ));
  const dailyClaimed = Array.from(new Set(
    (Array.isArray(src.dailyClaimed) ? src.dailyClaimed : []).map(String).filter(id => DAILY_TASK_IDS.has(id))
  )).slice(0, 4);
  const dailyReady = Array.from(new Set(
    (Array.isArray(src.dailyReady) ? src.dailyReady : []).map(String).filter(id => DAILY_TASK_IDS.has(id) && !dailyClaimed.includes(id))
  ));

  return {
    crystals: Math.max(0, Math.floor(Number(src.crystals) || 0)),
    ownedWeapons,
    equippedWeapon: eqWeapon,
    ownedPoses,
    equippedPose: eqPose,
    ownedMusic,
    equippedMusic: eqMusic,
    ownedEmotes,
    equippedEmotes: eqEmotes,
    lifetime,
    achievementsDone,
    achievementsReady,
    dailyDate: typeof src.dailyDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(src.dailyDate) ? src.dailyDate : serverTodayKey(),
    dailyProgress,
    dailyClaimed,
    dailyReady
  };
}

function sanitizeGuestRegistrationProfile(rawProfile) {
  const p = (rawProfile && typeof rawProfile === 'object') ? { ...rawProfile } : {};
  const prog = normalizeServerProgression(p.progression);
  // Prevent guest localStorage tampering from smuggling huge balances into a brand-new cloud account
  prog.crystals = Math.min(prog.crystals, 1500);
  p.progression = prog;
  return p;
}

function mergeProfileAuthoritative(dbProfile, clientProfile) {
  const existing = (dbProfile && typeof dbProfile === 'object') ? dbProfile : {};
  const incoming = (clientProfile && typeof clientProfile === 'object') ? clientProfile : {};
  const dbProg = normalizeServerProgression(existing.progression);
  const inProg = normalizeServerProgression(incoming.progression);

  // Server DB is strictly authoritative for crystals, owned items, and claimed rewards
  const mergedProg = {
    ...dbProg,
    equippedWeapon: dbProg.ownedWeapons.includes(inProg.equippedWeapon) ? inProg.equippedWeapon : dbProg.equippedWeapon,
    equippedPose: dbProg.ownedPoses.includes(inProg.equippedPose) ? inProg.equippedPose : dbProg.equippedPose,
    equippedMusic: dbProg.ownedMusic.includes(inProg.equippedMusic) ? inProg.equippedMusic : dbProg.equippedMusic,
    equippedEmotes: inProg.equippedEmotes.filter(id => dbProg.ownedEmotes.includes(id)).slice(0, 4),
    achievementsReady: inProg.achievementsReady.filter(id => !dbProg.achievementsDone.includes(id)),
    dailyReady: inProg.dailyReady.filter(id => !dbProg.dailyClaimed.includes(id))
  };

  // Monotonically merge gameplay stats with sane per-sync delta caps
  const MAX_SYNC_DELTA = {
    kos: 120, headshots: 100, maxStreak: 60, chests: 40, weapons: 60,
    baseDmg: 15000, wins: 5, onlineWins: 5, ascendWins: 5, airSeconds: 300
  };
  for (const k of STAT_KEYS) {
    const prev = dbProg.lifetime[k] || 0;
    const next = inProg.lifetime[k] || 0;
    if (next > prev) {
      mergedProg.lifetime[k] = Math.min(next, prev + (MAX_SYNC_DELTA[k] || 100));
    }
  }
  if (inProg.dailyDate !== dbProg.dailyDate) {
    mergedProg.dailyDate = inProg.dailyDate;
    mergedProg.dailyClaimed = [];
    mergedProg.dailyProgress = inProg.dailyProgress;
    mergedProg.dailyReady = inProg.dailyReady;
  } else {
    for (const k of STAT_KEYS) {
      const prev = dbProg.dailyProgress[k] || 0;
      const next = inProg.dailyProgress[k] || 0;
      if (next > prev) {
        mergedProg.dailyProgress[k] = Math.min(next, prev + (MAX_SYNC_DELTA[k] || 100));
      }
    }
  }

  return {
    ...existing,
    v: 1,
    username: existing.username || incoming.username || '',
    settings: (incoming.settings && typeof incoming.settings === 'object') ? incoming.settings : (existing.settings || {}),
    aiLab: incoming.aiLab !== undefined ? incoming.aiLab : (existing.aiLab || null),
    progression: mergedProg
  };
}

async function creditAccountCrystalsServer(uid, amount) {
  const add = Math.max(0, Math.floor(Number(amount) || 0));
  if (!uid || add <= 0 || !dbPool) return null;
  try {
    const cur = await dbPool.query(`SELECT profile FROM laser_accounts WHERE id = $1`, [uid]);
    if (!cur.rows[0]) return null;
    const prof = (cur.rows[0].profile && typeof cur.rows[0].profile === 'object') ? { ...cur.rows[0].profile } : {};
    const prog = normalizeServerProgression(prof.progression);
    prog.crystals += add;
    prof.progression = prog;
    await dbPool.query(`UPDATE laser_accounts SET profile = $1::jsonb, updated_at = NOW() WHERE id = $2`, [JSON.stringify(prof), uid]);
    return prog.crystals;
  } catch (err) {
    console.error('[DB] Credit crystals error:', err.message);
    return null;
  }
}

app.get('/api/auth/status', async (req, res) => {
  const ok = await ensureDbReady();
  res.json({ enabled: ok, reason: ok ? '' : dbLastError });
});

app.post('/api/auth/register', async (req, res) => {
  if (!(await ensureDbReady())) {
    return res.status(503).json({ error: dbLastError ? `DB error: ${dbLastError}` : 'Cloud accounts not connected yet.' });
  }
  const username = cleanAccountUsername(req.body?.username);
  const password = String(req.body?.password || '');
  const guestProfile = sanitizeGuestRegistrationProfile(req.body?.guestProfile);

  if (username.length < 2) return res.status(400).json({ error: 'Username must be at least 2 characters.' });
  if (password.length < 4) return res.status(400).json({ error: 'Password must be at least 4 characters.' });

  try {
    const lower = username.toLowerCase();
    const passHash = hashPassword(password);
    const result = await dbPool.query(
      `INSERT INTO laser_accounts (username, username_lower, pass_hash, profile, updated_at)
       VALUES ($1, $2, $3, $4::jsonb, NOW())
       RETURNING id, username, profile, elo, elo_games, elo_peak, updated_at`,
      [username, lower, passHash, JSON.stringify(guestProfile)]
    );
    const row = result.rows[0];
    const token = signAuthToken(row.id, row.username);
    return res.json({
      ok: true,
      token,
      userId: row.id,
      username: row.username,
      elo: Number(row.elo) || 1000,
      eloGames: Number(row.elo_games) || 0,
      eloPeak: Number(row.elo_peak) || 1000,
      profile: row.profile || {},
      updatedAt: row.updated_at
    });
  } catch (err) {
    if (err && err.code === '23505') {
      return res.status(409).json({ error: 'That username is already taken. Try logging in!' });
    }
    console.error('[DB] Register error:', err.message);
    return res.status(500).json({ error: 'Could not create account. Please try again.' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  if (!(await ensureDbReady())) {
    return res.status(503).json({ error: dbLastError ? `DB error: ${dbLastError}` : 'Cloud accounts not connected yet.' });
  }
  const username = cleanAccountUsername(req.body?.username);
  const password = String(req.body?.password || '');
  if (!username || !password) return res.status(400).json({ error: 'Enter username and password.' });

  try {
    const result = await dbPool.query(
      `SELECT id, username, pass_hash, profile, elo, elo_games, elo_peak, updated_at FROM laser_accounts WHERE username_lower = $1`,
      [username.toLowerCase()]
    );
    const row = result.rows[0];
    if (!row || !verifyPassword(password, row.pass_hash)) {
      return res.status(401).json({ error: 'Invalid username or password.' });
    }
    const token = signAuthToken(row.id, row.username);
    return res.json({
      ok: true,
      token,
      userId: row.id,
      username: row.username,
      elo: Number(row.elo) || 1000,
      eloGames: Number(row.elo_games) || 0,
      eloPeak: Number(row.elo_peak) || 1000,
      profile: row.profile || {},
      updatedAt: row.updated_at
    });
  } catch (err) {
    console.error('[DB] Login error:', err.message);
    return res.status(500).json({ error: 'Login failed. Please try again.' });
  }
});

app.get('/api/auth/me', async (req, res) => {
  if (!(await ensureDbReady())) {
    return res.status(503).json({ error: dbLastError ? `DB error: ${dbLastError}` : 'Cloud accounts not connected yet.' });
  }
  const auth = getBearerUser(req);
  if (!auth) return res.status(401).json({ error: 'Session expired.' });

  try {
    const result = await dbPool.query(
      `SELECT id, username, profile, elo, elo_games, elo_peak, updated_at FROM laser_accounts WHERE id = $1`,
      [auth.uid]
    );
    const row = result.rows[0];
    if (!row) return res.status(401).json({ error: 'Account not found.' });
    return res.json({
      ok: true,
      userId: row.id,
      username: row.username,
      elo: Number(row.elo) || 1000,
      eloGames: Number(row.elo_games) || 0,
      eloPeak: Number(row.elo_peak) || 1000,
      profile: row.profile || {},
      updatedAt: row.updated_at
    });
  } catch (err) {
    console.error('[DB] Me error:', err.message);
    return res.status(500).json({ error: 'Could not load account.' });
  }
});

app.post('/api/auth/sync', async (req, res) => {
  if (!(await ensureDbReady())) {
    return res.status(503).json({ error: dbLastError ? `DB error: ${dbLastError}` : 'Cloud accounts not connected yet.' });
  }
  const auth = getBearerUser(req);
  if (!auth) return res.status(401).json({ error: 'Session expired.' });
  const profile = (req.body?.profile && typeof req.body.profile === 'object') ? req.body.profile : null;
  if (!profile) return res.status(400).json({ error: 'Missing profile payload.' });

  try {
    const cur = await dbPool.query(`SELECT profile FROM laser_accounts WHERE id = $1`, [auth.uid]);
    if (!cur.rows[0]) return res.status(404).json({ error: 'Account not found.' });
    const merged = mergeProfileAuthoritative(cur.rows[0].profile, profile);
    const result = await dbPool.query(
      `UPDATE laser_accounts SET profile = $1::jsonb, updated_at = NOW() WHERE id = $2 RETURNING updated_at`,
      [JSON.stringify(merged), auth.uid]
    );
    return res.json({ ok: true, updatedAt: result.rows[0].updated_at, progression: merged.progression });
  } catch (err) {
    console.error('[DB] Sync error:', err.message);
    return res.status(500).json({ error: 'Sync failed.' });
  }
});

// Server-authoritative shop purchase (Crystals & unlocks verified strictly in DB)
app.post('/api/economy/buy', async (req, res) => {
  if (!(await ensureDbReady())) return res.status(503).json({ error: 'Cloud database unavailable.' });
  const auth = getBearerUser(req);
  if (!auth) return res.status(401).json({ error: 'Session expired.' });

  const category = String(req.body?.category || '');
  const rawItemId = req.body?.itemId;
  const priceTable = SHOP_PRICES[category];
  if (!priceTable) return res.status(400).json({ error: 'Invalid shop category.' });
  const key = category === 'weapon' ? Number(rawItemId) : String(rawItemId || '');
  if (!Object.prototype.hasOwnProperty.call(priceTable, key)) {
    return res.status(400).json({ error: 'Item is not purchasable.' });
  }
  const cost = priceTable[key];

  try {
    const cur = await dbPool.query(`SELECT profile FROM laser_accounts WHERE id = $1`, [auth.uid]);
    if (!cur.rows[0]) return res.status(404).json({ error: 'Account not found.' });
    const prof = (cur.rows[0].profile && typeof cur.rows[0].profile === 'object') ? { ...cur.rows[0].profile } : {};
    const prog = normalizeServerProgression(prof.progression);

    const listField = category === 'weapon' ? 'ownedWeapons' : (category === 'pose' ? 'ownedPoses' : (category === 'music' ? 'ownedMusic' : 'ownedEmotes'));
    if (prog[listField].includes(key)) {
      return res.json({ ok: true, progression: prog });
    }
    if (prog.crystals < cost) {
      return res.status(400).json({ error: 'Not enough Crystals.', progression: prog });
    }

    prog.crystals -= cost;
    prog[listField].push(key);
    if (category === 'weapon') prog.equippedWeapon = key;
    else if (category === 'pose') prog.equippedPose = key;
    else if (category === 'music') prog.equippedMusic = key;
    else if (category === 'emote' && prog.equippedEmotes.length < 4) prog.equippedEmotes.push(key);

    prof.progression = prog;
    await dbPool.query(`UPDATE laser_accounts SET profile = $1::jsonb, updated_at = NOW() WHERE id = $2`, [JSON.stringify(prof), auth.uid]);

    if (category === 'weapon') {
      const socks = onlineAccounts.get(auth.uid);
      if (socks) {
        for (const s of socks) s.data.ownedWeapons = new Set(prog.ownedWeapons);
      }
    }
    return res.json({ ok: true, progression: prog });
  } catch (err) {
    console.error('[DB] Buy error:', err.message);
    return res.status(500).json({ error: 'Purchase failed.' });
  }
});

// Server-authoritative Daily Task & Achievement reward claiming
app.post('/api/economy/claim', async (req, res) => {
  if (!(await ensureDbReady())) return res.status(503).json({ error: 'Cloud database unavailable.' });
  const auth = getBearerUser(req);
  if (!auth) return res.status(401).json({ error: 'Session expired.' });

  const type = String(req.body?.type || '');
  const id = String(req.body?.id || '');
  const clientDate = typeof req.body?.dateKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body.dateKey) ? req.body.dateKey : serverTodayKey();

  try {
    const cur = await dbPool.query(`SELECT profile FROM laser_accounts WHERE id = $1`, [auth.uid]);
    if (!cur.rows[0]) return res.status(404).json({ error: 'Account not found.' });
    const prof = (cur.rows[0].profile && typeof cur.rows[0].profile === 'object') ? { ...cur.rows[0].profile } : {};
    const prog = normalizeServerProgression(prof.progression);

    if (type === 'daily') {
      if (!DAILY_TASK_IDS.has(id)) return res.status(400).json({ error: 'Invalid daily task.' });
      if (prog.dailyDate !== clientDate) {
        prog.dailyDate = clientDate;
        prog.dailyClaimed = [];
        prog.dailyReady = [];
      }
      if (prog.dailyClaimed.includes(id) || prog.dailyClaimed.length >= 4) {
        return res.status(409).json({ error: 'Daily reward already claimed.', progression: prog });
      }
      prog.dailyClaimed.push(id);
      prog.dailyReady = prog.dailyReady.filter(x => x !== id);
      prog.crystals += 10;
    } else if (type === 'achievement') {
      const ach = ACHIEVEMENT_REWARDS[id];
      if (!ach) return res.status(400).json({ error: 'Invalid achievement.' });
      if (prog.achievementsDone.includes(id)) {
        return res.status(409).json({ error: 'Achievement already claimed.', progression: prog });
      }
      prog.achievementsDone.push(id);
      prog.achievementsReady = prog.achievementsReady.filter(x => x !== id);
      if (ach.rewardType === 'crystal') prog.crystals += ach.rewardVal;
      else if (ach.rewardType === 'pose' && !prog.ownedPoses.includes(ach.rewardVal)) prog.ownedPoses.push(ach.rewardVal);
      else if (ach.rewardType === 'music' && !prog.ownedMusic.includes(ach.rewardVal)) prog.ownedMusic.push(ach.rewardVal);
      else if (ach.rewardType === 'emote' && !prog.ownedEmotes.includes(ach.rewardVal)) prog.ownedEmotes.push(ach.rewardVal);
    } else {
      return res.status(400).json({ error: 'Invalid claim type.' });
    }

    prof.progression = prog;
    await dbPool.query(`UPDATE laser_accounts SET profile = $1::jsonb, updated_at = NOW() WHERE id = $2`, [JSON.stringify(prof), auth.uid]);
    return res.json({ ok: true, progression: prog });
  } catch (err) {
    console.error('[DB] Claim error:', err.message);
    return res.status(500).json({ error: 'Could not claim reward.' });
  }
});

// Cooldown-protected server-authoritative Offline match crystal payout
app.post('/api/economy/offline-reward', async (req, res) => {
  if (!(await ensureDbReady())) return res.status(503).json({ error: 'Cloud database unavailable.' });
  const auth = getBearerUser(req);
  if (!auth) return res.status(401).json({ error: 'Session expired.' });

  const now = Date.now();
  const lastAt = offlineRewardCooldowns.get(auth.uid) || 0;
  if (now - lastAt < 90000) {
    return res.status(429).json({ error: 'Match reward cooldown active.' });
  }
  offlineRewardCooldowns.set(auth.uid, now);

  const totalPlayers = Math.max(2, Math.min(10, Math.round(Number(req.body?.totalPlayers) || 10)));
  const won = !!req.body?.won;
  const rankIdx = Math.max(0, Math.min(totalPlayers - 1, Math.round(Number(req.body?.rankIdx) || (won ? 0 : Math.floor(totalPlayers / 2)))));
  const gameMode = String(req.body?.gameMode || 'ffa');
  const pool = (totalPlayers * 10) + 35;
  const placementShare = totalPlayers > 1 ? (totalPlayers - 1 - rankIdx) / (totalPlayers - 1) : 0.5;
  const playReward = Math.max(10, Math.round(pool * (0.16 + placementShare * 0.14)));
  const winReward = Math.max(playReward + 15, Math.round(pool * (gameMode === 'base_defense' ? (0.48 + placementShare * 0.12) : 0.58)));
  const awarded = won ? winReward : playReward;

  const newBalance = await creditAccountCrystalsServer(auth.uid, awarded);
  if (newBalance === null) return res.status(500).json({ error: 'Could not credit reward.' });
  return res.json({ ok: true, awarded, crystals: newBalance, pool, won, humanCount: 1, totalPlayers });
});

// Developer-only server crystal grant (requires ADMIN_SECRET env var in Render)
app.post('/api/admin/grant-crystals', async (req, res) => {
  const adminSecret = process.env.ADMIN_SECRET || '';
  if (!adminSecret) return res.status(404).json({ error: 'Not enabled.' });
  const provided = String(req.headers['x-admin-secret'] || '');
  const a = Buffer.from(provided);
  const b = Buffer.from(adminSecret);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(403).json({ error: 'Forbidden.' });
  }
  if (!(await ensureDbReady())) return res.status(503).json({ error: 'Database unavailable.' });
  const targetUser = cleanAccountUsername(req.body?.username);
  const amount = Math.floor(Number(req.body?.amount) || 0);
  if (!targetUser || amount <= 0 || amount > 1000000) return res.status(400).json({ error: 'Invalid username or amount.' });
  try {
    const r = await dbPool.query(`SELECT id FROM laser_accounts WHERE username_lower = $1`, [targetUser.toLowerCase()]);
    if (!r.rows[0]) return res.status(404).json({ error: 'User not found.' });
    const newBal = await creditAccountCrystalsServer(r.rows[0].id, amount);
    return res.json({ ok: true, username: targetUser, crystals: newBal });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/auth/update', async (req, res) => {
  if (!(await ensureDbReady())) {
    return res.status(503).json({ error: dbLastError ? `DB error: ${dbLastError}` : 'Cloud accounts not connected yet.' });
  }
  const auth = getBearerUser(req);
  if (!auth) return res.status(401).json({ error: 'Session expired.' });

  const newUsernameRaw = req.body?.newUsername;
  const currentPassword = req.body?.currentPassword;
  const newPassword = req.body?.newPassword;

  try {
    const curRes = await dbPool.query(
      `SELECT id, username, pass_hash FROM laser_accounts WHERE id = $1`,
      [auth.uid]
    );
    const row = curRes.rows[0];
    if (!row) return res.status(404).json({ error: 'Account not found.' });

    let updatedUsername = row.username;
    let updatedPassHash = row.pass_hash;

    if (typeof newUsernameRaw === 'string' && newUsernameRaw.trim().length > 0) {
      const cleaned = cleanAccountUsername(newUsernameRaw);
      if (cleaned.length < 2) return res.status(400).json({ error: 'Username must be at least 2 characters.' });
      updatedUsername = cleaned;
    }

    if (typeof newPassword === 'string' && newPassword.length > 0) {
      if (newPassword.length < 4) return res.status(400).json({ error: 'New password must be at least 4 characters.' });
      if (!verifyPassword(String(currentPassword || ''), row.pass_hash)) {
        return res.status(401).json({ error: 'Current password is incorrect.' });
      }
      updatedPassHash = hashPassword(newPassword);
    }

    const upd = await dbPool.query(
      `UPDATE laser_accounts
       SET username = $1, username_lower = $2, pass_hash = $3, updated_at = NOW()
       WHERE id = $4
       RETURNING id, username`,
      [updatedUsername, updatedUsername.toLowerCase(), updatedPassHash, row.id]
    );
    const saved = upd.rows[0];
    const freshToken = signAuthToken(saved.id, saved.username);
    return res.json({ ok: true, token: freshToken, username: saved.username });
  } catch (err) {
    if (err && err.code === '23505') {
      return res.status(409).json({ error: 'That username is already taken.' });
    }
    console.error('[DB] Update error:', err.message);
    return res.status(500).json({ error: 'Could not update account.' });
  }
});

app.post('/api/auth/delete', async (req, res) => {
  if (!(await ensureDbReady())) {
    return res.status(503).json({ error: dbLastError ? `DB error: ${dbLastError}` : 'Cloud accounts not connected yet.' });
  }
  const auth = getBearerUser(req);
  if (!auth) return res.status(401).json({ error: 'Session expired.' });

  try {
    await notifyFriendsOfUser(auth.uid, 'friendsUpdate', { reason: 'deleted' });
    await dbPool.query(`DELETE FROM laser_accounts WHERE id = $1`, [auth.uid]);
    return res.json({ ok: true });
  } catch (err) {
    console.error('[DB] Delete error:', err.message);
    return res.status(500).json({ error: 'Could not delete account.' });
  }
});

// =========================================================
// FRIENDS SYSTEM API (LOGGED-IN ACCOUNTS ONLY)
// =========================================================
app.get('/api/friends', async (req, res) => {
  if (!(await ensureDbReady())) {
    return res.status(503).json({ error: dbLastError ? `DB error: ${dbLastError}` : 'Cloud database unavailable.' });
  }
  const auth = getBearerUser(req);
  if (!auth) return res.status(401).json({ error: 'Log in to use Friends.' });

  try {
    const q = await dbPool.query(
      `SELECT f.id AS rel_id, f.requester_id, f.addressee_id, f.status, f.created_at,
              u.id AS other_id, u.username AS other_username, u.elo AS other_elo
       FROM laser_friends f
       JOIN laser_accounts u
         ON u.id = CASE WHEN f.requester_id = $1 THEN f.addressee_id ELSE f.requester_id END
       WHERE f.requester_id = $1 OR f.addressee_id = $1
       ORDER BY f.updated_at DESC`,
      [auth.uid]
    );
    const friends = [];
    const incoming = [];
    const outgoing = [];
    for (const row of q.rows) {
      const base = {
        id: row.other_id,
        username: row.other_username,
        elo: Number(row.other_elo) || 1000,
        tier: getEloTier(row.other_elo)
      };
      if (row.status === 'accepted') {
        const pres = getAccountPresence(row.other_id);
        friends.push({
          ...base,
          status: pres.status,
          lobbyId: pres.lobbyId,
          lobbyName: pres.lobbyName,
          gameMode: pres.gameMode,
          isPrivate: pres.isPrivate
        });
      } else if (row.addressee_id === auth.uid) {
        incoming.push({ ...base, createdAt: row.created_at });
      } else {
        outgoing.push({ ...base, createdAt: row.created_at });
      }
    }
    const statusOrder = { in_lobby: 0, online: 1, in_match: 2, offline: 3 };
    friends.sort((a, b) => (statusOrder[a.status] - statusOrder[b.status]) || a.username.localeCompare(b.username));
    return res.json({ ok: true, friends, incoming, outgoing });
  } catch (err) {
    console.error('[DB] Friends list error:', err.message);
    return res.status(500).json({ error: 'Could not load friends.' });
  }
});

app.post('/api/friends/request', async (req, res) => {
  if (!(await ensureDbReady())) {
    return res.status(503).json({ error: 'Cloud database unavailable.' });
  }
  const auth = getBearerUser(req);
  if (!auth) return res.status(401).json({ error: 'Log in to add friends.' });

  const targetName = cleanAccountUsername(req.body?.username);
  if (targetName.length < 2) return res.status(400).json({ error: 'Enter a valid username.' });

  try {
    const meRes = await dbPool.query(`SELECT id, username FROM laser_accounts WHERE id = $1`, [auth.uid]);
    const me = meRes.rows[0];
    if (!me) return res.status(401).json({ error: 'Account not found.' });

    const targetRes = await dbPool.query(
      `SELECT id, username FROM laser_accounts WHERE username_lower = $1`,
      [targetName.toLowerCase()]
    );
    const target = targetRes.rows[0];
    if (!target) return res.status(404).json({ error: `No account found named "${targetName}".` });
    if (target.id === auth.uid) return res.status(400).json({ error: "You can't add yourself as a friend." });

    const existingRes = await dbPool.query(
      `SELECT id, requester_id, addressee_id, status FROM laser_friends
       WHERE (requester_id = $1 AND addressee_id = $2) OR (requester_id = $2 AND addressee_id = $1)`,
      [auth.uid, target.id]
    );
    const existing = existingRes.rows[0];
    if (existing) {
      if (existing.status === 'accepted') {
        return res.status(409).json({ error: `You are already friends with ${target.username}.` });
      }
      if (existing.requester_id === target.id && existing.addressee_id === auth.uid) {
        await dbPool.query(
          `UPDATE laser_friends SET status = 'accepted', updated_at = NOW() WHERE id = $1`,
          [existing.id]
        );
        emitToAccount(target.id, 'friendsUpdate', { reason: 'accepted', by: me.username });
        emitToAccount(target.id, 'friendNotify', { msg: `${me.username} accepted your friend request!` });
        return res.json({ ok: true, status: 'accepted', message: `You are now friends with ${target.username}!` });
      }
      return res.status(409).json({ error: `Friend request to ${target.username} is already pending.` });
    }

    await dbPool.query(
      `INSERT INTO laser_friends (requester_id, addressee_id, status, created_at, updated_at)
       VALUES ($1, $2, 'pending', NOW(), NOW())`,
      [auth.uid, target.id]
    );
    emitToAccount(target.id, 'friendsUpdate', { reason: 'request', from: me.username });
    emitToAccount(target.id, 'friendNotify', { msg: `${me.username} sent you a friend request!` });
    return res.json({ ok: true, status: 'pending', message: `Friend request sent to ${target.username}!` });
  } catch (err) {
    console.error('[DB] Friend request error:', err.message);
    return res.status(500).json({ error: 'Could not send friend request.' });
  }
});

app.post('/api/friends/respond', async (req, res) => {
  if (!(await ensureDbReady())) {
    return res.status(503).json({ error: 'Cloud database unavailable.' });
  }
  const auth = getBearerUser(req);
  if (!auth) return res.status(401).json({ error: 'Log in required.' });

  const otherId = Number(req.body?.userId);
  const action = String(req.body?.action || '');
  if (!Number.isInteger(otherId) || otherId <= 0) return res.status(400).json({ error: 'Invalid user.' });
  if (action !== 'accept' && action !== 'decline') return res.status(400).json({ error: 'Invalid action.' });

  try {
    const meRes = await dbPool.query(`SELECT username FROM laser_accounts WHERE id = $1`, [auth.uid]);
    const myName = meRes.rows[0]?.username || 'A player';

    if (action === 'accept') {
      const upd = await dbPool.query(
        `UPDATE laser_friends SET status = 'accepted', updated_at = NOW()
         WHERE requester_id = $1 AND addressee_id = $2 AND status = 'pending'
         RETURNING id`,
        [otherId, auth.uid]
      );
      if (!upd.rows[0]) return res.status(404).json({ error: 'Request no longer pending.' });
      emitToAccount(otherId, 'friendsUpdate', { reason: 'accepted', by: myName });
      emitToAccount(otherId, 'friendNotify', { msg: `${myName} accepted your friend request!` });
      return res.json({ ok: true, status: 'accepted' });
    } else {
      await dbPool.query(
        `DELETE FROM laser_friends WHERE requester_id = $1 AND addressee_id = $2 AND status = 'pending'`,
        [otherId, auth.uid]
      );
      emitToAccount(otherId, 'friendsUpdate', { reason: 'declined' });
      return res.json({ ok: true, status: 'declined' });
    }
  } catch (err) {
    console.error('[DB] Friend respond error:', err.message);
    return res.status(500).json({ error: 'Could not update friend request.' });
  }
});

app.post('/api/friends/remove', async (req, res) => {
  if (!(await ensureDbReady())) {
    return res.status(503).json({ error: 'Cloud database unavailable.' });
  }
  const auth = getBearerUser(req);
  if (!auth) return res.status(401).json({ error: 'Log in required.' });

  const otherId = Number(req.body?.userId);
  if (!Number.isInteger(otherId) || otherId <= 0) return res.status(400).json({ error: 'Invalid user.' });

  try {
    await dbPool.query(
      `DELETE FROM laser_friends
       WHERE (requester_id = $1 AND addressee_id = $2) OR (requester_id = $2 AND addressee_id = $1)`,
      [auth.uid, otherId]
    );
    emitToAccount(otherId, 'friendsUpdate', { reason: 'removed' });
    return res.json({ ok: true });
  } catch (err) {
    console.error('[DB] Friend remove error:', err.message);
    return res.status(500).json({ error: 'Could not remove friend.' });
  }
});

// =========================================================
// GLOBAL ELO LEADERBOARD API
// =========================================================
app.get('/api/leaderboard', async (req, res) => {
  if (!(await ensureDbReady())) {
    return res.status(503).json({ error: dbLastError ? `DB error: ${dbLastError}` : 'Leaderboard database unavailable.' });
  }
  const auth = getBearerUser(req);
  try {
    const [topRes, countRes] = await Promise.all([
      dbPool.query(
        `SELECT id, username, elo, elo_games, elo_peak
         FROM laser_accounts
         ORDER BY elo DESC, elo_games DESC, id ASC
         LIMIT 50`
      ),
      dbPool.query(`SELECT COUNT(*)::int AS total FROM laser_accounts`)
    ]);

    const totalPlayers = countRes.rows[0]?.total || 0;
    const leaders = topRes.rows.map((row, idx) => {
      const eloVal = Number(row.elo) || 1000;
      const pres = getAccountPresence(row.id);
      return {
        rank: idx + 1,
        id: row.id,
        username: row.username,
        elo: eloVal,
        eloGames: Number(row.elo_games) || 0,
        eloPeak: Math.max(eloVal, Number(row.elo_peak) || 1000),
        tier: getEloTier(eloVal),
        online: pres.status !== 'offline'
      };
    });

    let me = null;
    if (auth && auth.uid) {
      const found = leaders.find(l => l.id === auth.uid);
      if (found) {
        me = found;
      } else {
        const myRes = await dbPool.query(
          `SELECT id, username, elo, elo_games, elo_peak,
                  (SELECT COUNT(*)::int + 1 FROM laser_accounts a2
                   WHERE (a2.elo > a1.elo)
                      OR (a2.elo = a1.elo AND a2.elo_games > a1.elo_games)
                      OR (a2.elo = a1.elo AND a2.elo_games = a1.elo_games AND a2.id < a1.id)
                  ) AS rank
           FROM laser_accounts a1
           WHERE id = $1`,
          [auth.uid]
        );
        const r = myRes.rows[0];
        if (r) {
          const eloVal = Number(r.elo) || 1000;
          me = {
            rank: Number(r.rank) || totalPlayers,
            id: r.id,
            username: r.username,
            elo: eloVal,
            eloGames: Number(r.elo_games) || 0,
            eloPeak: Math.max(eloVal, Number(r.elo_peak) || 1000),
            tier: getEloTier(eloVal),
            online: true
          };
        }
      }
    }

    return res.json({ ok: true, totalPlayers, leaders, me });
  } catch (err) {
    console.error('[DB] Leaderboard error:', err.message);
    return res.status(500).json({ error: 'Could not load global leaderboard.' });
  }
});

const NEON_COLORS = [
  '#00ffff', '#ff00ff', '#39ff14', '#ff6600', '#0088ff',
  '#ffff00', '#ff0055', '#aa00ff', '#00ffaa', '#ff3399'
];
const TEAM_COLORS = ['#00ffff', '#ff00ff'];
const TEAM_NAMES = ['CYAN TEAM', 'MAGENTA TEAM'];

const BOT_NAMES = [
  'VEX-01', 'NOVA-7', 'KAIRO', 'ZED-9', 'LYRA',
  'ORION', 'PULSE', 'CIPHER', 'ECHO-4', 'NEXUS'
];

const WEAPON_RANGES = [48, 44, 26, 34, 92, 58, 78, 4.2, 22, 46];

function getMinPlayersForMode() {
  return 2;
}

function normalizeGameMode(raw) {
  if (raw === 'base_defense') return 'base_defense';
  if (raw === 'ascend') return 'ascend';
  return 'ffa';
}

function normalizeMapSize(raw) {
  if (raw === 'small' || raw === 'large') return raw;
  return 'medium';
}

// =========================================================
// DETERMINISTIC SEEDED RANDOM MAP GENERATOR (FFA & 5v5 BASE DEFENSE)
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

function generateMapLayout(seed, opts = {}) {
  const mode = normalizeGameMode(opts.mode);
  const mapSize = normalizeMapSize(opts.mapSize);
  const S = mapSize === 'small' ? 0.78 : (mapSize === 'large' ? 1.22 : 1.0);
  const halfSize = Math.round(60 * S);
  const fullSize = halfSize * 2;

  const rng = createRNG(seed);
  const randRange = (min, max) => min + rng() * (max - min);
  const pick = (arr) => arr[Math.floor(rng() * arr.length)];

  // Base Defense keeps fixed North (Cyan) vs South (Magenta) symmetry; FFA rotates 0/90/180/270
  const rot = mode === 'base_defense' ? 0 : Math.floor(rng() * 4);
  const themes = [
    { f2: 0x00ffff, f3: 0xff00ff, l1: 0x00ffff, l2: 0xff00ff },
    { f2: 0x39ff14, f3: 0xff6600, l1: 0x39ff14, l2: 0xff6600 },
    { f2: 0x00aaff, f3: 0xffdd00, l1: 0x00aaff, l2: 0xffbb00 },
    { f2: 0xaa44ff, f3: 0x00ffaa, l1: 0xaa44ff, l2: 0x00ffaa }
  ];
  const theme = mode === 'base_defense'
    ? { f2: 0x00ffff, f3: 0xff00ff, l1: 0x00ffff, l2: 0xff00ff }
    : pick(themes);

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
  const teamSpawns = [[], []];
  const bases = [];
  const clearZones = [];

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

    // Solid 1.15m side railing colliders along staircase edges (blocks walking off, jumpable)
    const railSteps = 7;
    const rSegL = length / railSteps;
    const rStepH = (yTop - yBottom) / railSteps;
    const railT = 0.24;
    for (let i = 0; i < railSteps; i++) {
      const segY = yBottom + rStepH * (i + 0.5);
      for (const side of [-1, 1]) {
        if (rAxis === 'z') {
          const cz = p.z + rDir * (-length / 2 + rSegL * (i + 0.5));
          const rx = p.x + side * (width / 2 - railT / 2);
          aabbs.push({ minX: rx - railT / 2, maxX: rx + railT / 2, minY: segY, maxY: segY + 1.15, minZ: cz - rSegL / 2, maxZ: cz + rSegL / 2 });
        } else {
          const cx = p.x + rDir * (-length / 2 + rSegL * (i + 0.5));
          const rz = p.z + side * (width / 2 - railT / 2);
          aabbs.push({ minX: cx - rSegL / 2, maxX: cx + rSegL / 2, minY: segY, maxY: segY + 1.15, minZ: rz - railT / 2, maxZ: rz + railT / 2 });
        }
      }
    }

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

  function pushSpawn(x, y, z, team = null) {
    const p = rotPt(x, z);
    const sp = { x: p.x, y, z: p.z };
    spawns.push(sp);
    if (team === 0 || team === 1) teamSpawns[team].push(sp);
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

  // Outer perimeter brick walls (taller in Ascend for aerial combat)
  const wallH = mode === 'ascend' ? 44 : 24;
  pushBox(0, wallH / 2, -halfSize, fullSize + 2, wallH, 2);
  pushBox(0, wallH / 2, halfSize, fullSize + 2, wallH, 2);
  pushBox(-halfSize, wallH / 2, 0, 2, wallH, fullSize + 2);
  pushBox(halfSize, wallH / 2, 0, 2, wallH, fullSize + 2);

  if (mode === 'ascend') {
    // =========================================================
    // ASCEND MODE: GROUND MAZE + ROOFED SHELTER ROOMS + FLOATING BRICK PLATFORMS (NO RAILINGS)
    // =========================================================
    const rmOff = Math.round(halfSize - 15 * S);
    const roomCenters = [
      { x: -rmOff, z: -rmOff, openDir: 'e' },
      { x:  rmOff, z: -rmOff, openDir: 'w' },
      { x: -rmOff, z:  rmOff, openDir: 'e' },
      { x:  rmOff, z:  rmOff, openDir: 'w' },
      { x: 0,      z: -Math.round(halfSize * 0.45), openDir: 's' },
      { x: 0,      z:  Math.round(halfSize * 0.45), openDir: 'n' }
    ];
    const rw = 9.0, rh = 4.6, wt = 1.0;
    for (const rm of roomCenters) {
      // Solid brick roof on top of each maze shelter room
      pushBox(rm.x, rh + 0.35, rm.z, rw + 0.6, 0.7, rw + 0.6, true, theme.l1);
      // 3 enclosed walls + 1 doorway side
      if (rm.openDir !== 'n') pushBox(rm.x, rh / 2, rm.z - rw / 2, rw, rh, wt);
      if (rm.openDir !== 's') pushBox(rm.x, rh / 2, rm.z + rw / 2, rw, rh, wt);
      if (rm.openDir !== 'w') pushBox(rm.x - rw / 2, rh / 2, rm.z, wt, rh, rw);
      if (rm.openDir !== 'e') pushBox(rm.x + rw / 2, rh / 2, rm.z, wt, rh, rw);
      clearZones.push({ minX: rm.x - rw / 2 - 2.5, maxX: rm.x + rw / 2 + 2.5, minZ: rm.z - rw / 2 - 2.5, maxZ: rm.z + rw / 2 + 2.5 });
      const dx = rm.openDir === 'e' ? 2.2 : (rm.openDir === 'w' ? -2.2 : 0);
      const dz = rm.openDir === 's' ? 2.2 : (rm.openDir === 'n' ? -2.2 : 0);
      pushChest(rm.x - dx * 0.4, 0, rm.z - dz * 0.4, rm.x + dx * 0.5, rm.z + dz * 0.5, 0, true);
    }

    // Ground spawn points in open maze clearings
    const spOff = Math.round(halfSize - 8 * S);
    const spEdge = Math.round(halfSize * 0.45);
    const spPts = [
      [0, -spOff], [0, spOff], [-spOff, 0], [spOff, 0],
      [-spOff, -spEdge], [spOff, spEdge], [-spOff, spEdge], [spOff, -spEdge],
      [-Math.round(halfSize * 0.35), -Math.round(halfSize * 0.2)],
      [ Math.round(halfSize * 0.35),  Math.round(halfSize * 0.2)],
      [-Math.round(halfSize * 0.35),  Math.round(halfSize * 0.2)],
      [ Math.round(halfSize * 0.35), -Math.round(halfSize * 0.2)],
      [0, 0]
    ];
    for (const [sx, sz] of spPts) {
      pushSpawn(sx, 0, sz);
      clearZones.push({ minX: sx - 3.2, maxX: sx + 3.2, minZ: sz - 3.2, maxZ: sz + 3.2 });
    }

    // Procedural interlocking gray-brick ground maze corridors
    const cell = Math.round(13 * S);
    const gridN = Math.max(3, Math.floor((halfSize - 10) / cell));
    for (let gx = -gridN; gx <= gridN; gx++) {
      for (let gz = -gridN; gz <= gridN; gz++) {
        const cx = gx * cell;
        const cz = gz * cell;
        if (Math.abs(cx) > halfSize - 9 || Math.abs(cz) > halfSize - 9) continue;
        const horiz = rng() < 0.5;
        const w = horiz ? (cell * 0.72) : 1.1;
        const d = horiz ? 1.1 : (cell * 0.72);
        if (!overlapsClearZone(cx, cz, w, d)) {
          pushBox(cx, 2.3, cz, w, 4.6, d);
        }
      }
    }

    // Floating gray-brick platforms scattered across 4 aerial tiers (NO railings!)
    const tiers = [
      { y: 8.0,  count: Math.round(7 * S), wMin: 8,  wMax: 13, highTier: false, col: theme.l1 },
      { y: 14.5, count: Math.round(7 * S), wMin: 7,  wMax: 12, highTier: true,  col: theme.l2 },
      { y: 21.0, count: Math.round(6 * S), wMin: 7,  wMax: 11, highTier: true,  col: 0xffdd44 },
      { y: 27.5, count: Math.round(4 * S), wMin: 8,  wMax: 12, highTier: true,  col: 0xff55ff }
    ];
    const placedPlats = [];
    for (const tier of tiers) {
      let placed = 0;
      for (let tries = 0; tries < 90 && placed < tier.count; tries++) {
        const pw = Math.round((tier.wMin + rng() * (tier.wMax - tier.wMin)) * 10) / 10;
        const pd = Math.round((tier.wMin + rng() * (tier.wMax - tier.wMin)) * 10) / 10;
        const lim = halfSize - Math.max(pw, pd) * 0.5 - 5;
        const px = Math.round((rng() * 2 - 1) * lim);
        const pz = Math.round((rng() * 2 - 1) * lim);
        let tooClose = false;
        for (const op of placedPlats) {
          if (Math.abs(op.y - tier.y) < 4.5 && Math.abs(op.x - px) < (op.w + pw) * 0.55 + 3 && Math.abs(op.z - pz) < (op.d + pd) * 0.55 + 3) {
            tooClose = true; break;
          }
        }
        if (tooClose) continue;
        placedPlats.push({ x: px, y: tier.y, z: pz, w: pw, d: pd });
        // Gray-brick floating platform (marked isFloor: true for landing, brickFloor: true for brick visuals)
        const bIdx = boxes.length;
        pushBox(px, tier.y - 0.5, pz, pw, 1.0, pd, true, tier.col);
        boxes[bIdx].brickFloor = true;
        if (placed < Math.max(2, Math.ceil(tier.count * 0.55))) {
          pushChest(px, tier.y, pz, px + 1.8, pz, 0, tier.highTier);
        }
        if (tier.y <= 15 && placed < 2) pushSpawn(px, tier.y, pz);
        placed++;
      }
    }

    return { seed, mode, mapSize, halfSize, fullSize, rot, theme, boxes, aabbs, platforms, ramps, stairs, chests, spawns, teamSpawns, bases };
  }

  if (mode === 'base_defense') {
    // =========================================================
    // 5v5 SYMMETRICAL BASE DEFENSE ARENA (NORTH CYAN vs SOUTH MAGENTA)
    // =========================================================
    const baseZ = Math.round(halfSize - 11 * S);
    bases.push({ team: 0, x: 0, y: 0, z: -baseZ, color: TEAM_COLORS[0], name: 'CYAN BASE' });
    bases.push({ team: 1, x: 0, y: 0, z: baseZ,  color: TEAM_COLORS[1], name: 'MAGENTA BASE' });
    // Keep wide arena clearance around both base cores
    clearZones.push({ minX: -9, maxX: 9, minZ: -baseZ - 8, maxZ: -baseZ + 8 });
    clearZones.push({ minX: -9, maxX: 9, minZ: baseZ - 8,  maxZ: baseZ + 8 });

    // Center Floor 2 Neutral Bridge Hub (spans centerline z = 0)
    const hubW = Math.round(20 * S);
    const hubD = Math.round(16 * S);
    pushBox(0, 5.75, 0, hubW, 0.5, hubD, true, 0xffdd44);

    // Symmetrical West & East Floor 2 Flank Balconies (spanning both halves!)
    const flankW = Math.round(14 * S);
    const flankL = Math.round(44 * S);
    const flankX = Math.round(halfSize - 6 * S - flankW / 2);
    const flankInnerX = flankX - flankW / 2;
    pushBox(-flankX, 5.75, 0, flankW, 0.5, flankL, true, 0x00ffff);
    pushBox(flankX, 5.75, 0, flankW, 0.5, flankL, true, 0xff00ff);

    // West & East Connecting Bridges to Center Hub
    const bridgeLen = flankInnerX - hubW / 2;
    if (bridgeLen > 1) {
      pushBox(-(hubW / 2 + bridgeLen / 2), 5.75, 0, bridgeLen, 0.5, Math.round(7 * S), true, 0xffdd44);
      pushBox(hubW / 2 + bridgeLen / 2, 5.75, 0, bridgeLen, 0.5, Math.round(7 * S), true, 0xffdd44);
    }

    // Symmetrical Team Overlook Balconies defending each base (z = +-baseBalcZ)
    const baseBalcZ = Math.round(baseZ - 14 * S);
    const baseBalcW = Math.round(28 * S);
    const baseBalcD = Math.round(10 * S);
    pushBox(0, 5.75, -baseBalcZ, baseBalcW, 0.5, baseBalcD, true, 0x00ffff);
    pushBox(0, 5.75, baseBalcZ, baseBalcW, 0.5, baseBalcD, true, 0xff00ff);

    // North & South Center Bridges connecting Base Overlooks to Center Hub
    const nsBridgeLen = (baseBalcZ - baseBalcD / 2) - hubD / 2;
    if (nsBridgeLen > 1) {
      pushBox(0, 5.75, -(hubD / 2 + nsBridgeLen / 2), Math.round(7 * S), 0.5, nsBridgeLen, true, 0x00ffff);
      pushBox(0, 5.75, hubD / 2 + nsBridgeLen / 2, Math.round(7 * S), 0.5, nsBridgeLen, true, 0xff00ff);
    }

    // 4 Symmetrical Unobstructed Staircases (Floor 1 -> Floor 2)
    const stairL = 13;
    const stairZ = flankL / 2 + stairL / 2;
    pushStair(-flankX, -stairZ, 5.5, stairL, 0, 6, 'z', 1, 0x00ffff);
    pushStair(flankX, -stairZ, 5.5, stairL, 0, 6, 'z', 1, 0x00ffff);
    pushStair(-flankX, stairZ, 5.5, stairL, 0, 6, 'z', -1, 0xff00ff);
    pushStair(flankX, stairZ, 5.5, stairL, 0, 6, 'z', -1, 0xff00ff);

    // Symmetrical Floor 2 Cover Parapets
    pushBox(-flankInnerX - 0.4, 6.75, -Math.round(11 * S), 0.8, 1.5, Math.round(8 * S));
    pushBox(flankInnerX + 0.4, 6.75, -Math.round(11 * S), 0.8, 1.5, Math.round(8 * S));
    pushBox(-flankInnerX - 0.4, 6.75, Math.round(11 * S), 0.8, 1.5, Math.round(8 * S));
    pushBox(flankInnerX + 0.4, 6.75, Math.round(11 * S), 0.8, 1.5, Math.round(8 * S));

    // Symmetrical Base Defense Bunkers & Secret Flank Hiding Rooms on BOTH sides!
    for (const side of [-1, 1]) {
      // Defensive bunker wall in front of Base Core (leaving wide flank lanes)
      pushBox(0, 1.7, side * (baseZ - Math.round(7 * S)), Math.round(11 * S), 3.4, 1.4);
      // Support pillars under Center Hub
      pushBox(-hubW / 2 + 1.2, 2.75, side * (hubD / 2 - 1.2), 2.0, 5.5, 2.0);
      pushBox(hubW / 2 - 1.2, 2.75, side * (hubD / 2 - 1.2), 2.0, 5.5, 2.0);

      // Symmetrical Secret Corner Ambush Rooms (NW/NE for Cyan, SW/SE for Magenta)
      for (const sx of [-1, 1]) {
        const cx = sx * (halfSize - 7);
        const cz = side * (halfSize - 7);
        pushBox(cx, 0.7, side * (halfSize - 12.2), 9, 1.4, 1.0);
        pushBox(cx, 4.0, side * (halfSize - 12.2), 9, 2.8, 1.0);
        pushBox(sx * (halfSize - 12.2), 2.7, side * (halfSize - 8.6), 1.0, 5.4, 6.4);
        pushBox(cx, 5.3, cz, 11, 0.5, 11);
        clearZones.push({ minX: Math.min(cx - 7, sx * (halfSize - 14)), maxX: Math.max(cx + 7, sx * (halfSize - 14)), minZ: Math.min(cz - 7, side * (halfSize - 14)), maxZ: Math.max(cz + 7, side * (halfSize - 14)) });
      }
    }

    // Symmetrical Team Spawns (5 per team!)
    const spBackZ = halfSize - 6;
    const spMidZ = Math.round(baseZ - 6 * S);
    const spX = Math.round(16 * S);
    // Team 0 (Cyan, North z < 0)
    pushSpawn(-spX, 0, -spBackZ, 0);
    pushSpawn(spX, 0, -spBackZ, 0);
    pushSpawn(-Math.round(24 * S), 0, -spMidZ, 0);
    pushSpawn(Math.round(24 * S), 0, -spMidZ, 0);
    pushSpawn(0, 6, -baseBalcZ, 0);
    // Team 1 (Magenta, South z > 0)
    pushSpawn(-spX, 0, spBackZ, 1);
    pushSpawn(spX, 0, spBackZ, 1);
    pushSpawn(-Math.round(24 * S), 0, spMidZ, 1);
    pushSpawn(Math.round(24 * S), 0, spMidZ, 1);
    pushSpawn(0, 6, baseBalcZ, 1);

    // Symmetrical Chests (both teams get identical loot access + contested center Gold Chest!)
    pushChest(-(halfSize - 6), 0, -(halfSize - 6), -(halfSize - 8.5), -(halfSize - 8.5), Math.PI * 0.25, false);
    pushChest(halfSize - 6, 0, halfSize - 6, halfSize - 8.5, halfSize - 8.5, -Math.PI * 0.75, false);
    pushChest(-flankX, 6, -Math.round(10 * S), -flankX + 2.5, -Math.round(10 * S), Math.PI * 0.5, false);
    pushChest(flankX, 6, Math.round(10 * S), flankX - 2.5, Math.round(10 * S), -Math.PI * 0.5, false);
    pushChest(0, 6, 0, 2.6, 0, Math.PI * 0.5, true); // Contested Mid Gold Chest!
    pushChest(0, 0, 0, -2.6, 0, -Math.PI * 0.5, false);

    // Symmetrical Random Tactical Cover (mirrored across Z = 0 so both sides are 100% fair!)
    const pairCount = 5 + Math.floor(rng() * 4);
    for (let i = 0; i < pairCount; i++) {
      const cx = Math.round(randRange(-halfSize * 0.55, halfSize * 0.55));
      const cz = Math.round(randRange(8 * S, baseZ - 11 * S));
      const horiz = rng() < 0.5;
      const w = horiz ? randRange(6, 9) : 1.5;
      const d = horiz ? 1.5 : randRange(6, 9);
      const h = randRange(3.2, 4.2);
      if (overlapsClearZone(cx, -cz, w + 2, d + 2) || overlapsClearZone(cx, cz, w + 2, d + 2)) continue;
      pushBox(cx, h / 2, -cz, w, h, d);
      pushBox(cx, h / 2, cz, w, h, d);
      clearZones.push({ minX: cx - w / 2 - 2.5, maxX: cx + w / 2 + 2.5, minZ: -cz - d / 2 - 2.5, maxZ: -cz + d / 2 + 2.5 });
      clearZones.push({ minX: cx - w / 2 - 2.5, maxX: cx + w / 2 + 2.5, minZ: cz - d / 2 - 2.5, maxZ: cz + d / 2 + 2.5 });
    }

    addServerPlatformRailings(boxes, aabbs, ramps);
    return { seed, mode, mapSize, halfSize, fullSize, rot, theme, boxes, aabbs, platforms, ramps, stairs, chests, spawns, teamSpawns, bases };
  }

  // =========================================================
  // FREE-FOR-ALL (FFA) RANDOM 3-FLOOR ARENA (SCALED BY mapSize)
  // =========================================================
  const hubSize = Math.round(pick([20, 22, 24]) * S);
  const hubHalf = hubSize / 2;
  const sideBalcW = Math.round(pick([18, 20]) * S);
  const sideBalcL = Math.round(pick([40, 44]) * S);
  const sideBalcX = Math.round(halfSize - 6 * S - sideBalcW / 2);
  const sideInnerX = sideBalcX - sideBalcW / 2;
  const nsBalcW = Math.round(pick([40, 44]) * S);
  const nsBalcD = Math.round(pick([14, 16]) * S);
  const nsBalcZ = Math.round(halfSize - 8 * S - nsBalcD / 2);
  const nsInnerZ = nsBalcZ - nsBalcD / 2;
  const bridgeW = Math.max(5.5, Math.round(pick([6.5, 7.5, 8.5]) * S * 2) / 2);

  // Floor 2 Platforms (y = 6)
  pushBox(-sideBalcX, 5.75, 0, sideBalcW, 0.5, sideBalcL, true, theme.f2);
  pushBox(sideBalcX, 5.75, 0, sideBalcW, 0.5, sideBalcL, true, theme.f2);
  pushBox(0, 5.75, -nsBalcZ, nsBalcW, 0.5, nsBalcD, true, theme.f2);
  pushBox(0, 5.75, nsBalcZ, nsBalcW, 0.5, nsBalcD, true, theme.f2);
  pushBox(0, 5.75, 0, hubSize, 0.5, hubSize, true, theme.f2);

  // 4 Floor 2 Bridges
  const sideBridgeLen = sideInnerX - hubHalf;
  const nsBridgeLen = nsInnerZ - hubHalf;
  if (sideBridgeLen > 0.5) {
    pushBox(-(hubHalf + sideBridgeLen / 2), 5.75, 0, sideBridgeLen, 0.5, bridgeW, true, theme.f2);
    pushBox(hubHalf + sideBridgeLen / 2, 5.75, 0, sideBridgeLen, 0.5, bridgeW, true, theme.f2);
  }
  if (nsBridgeLen > 0.5) {
    pushBox(0, 5.75, -(hubHalf + nsBridgeLen / 2), bridgeW, 0.5, nsBridgeLen, true, theme.f2);
    pushBox(0, 5.75, hubHalf + nsBridgeLen / 2, bridgeW, 0.5, nsBridgeLen, true, theme.f2);
  }

  // 4 Unobstructed Staircases: Floor 1 -> Floor 2
  const stairL = Math.max(11, Math.round(14 * Math.min(1.05, S)));
  const stairZ = sideBalcL / 2 + stairL / 2;
  pushStair(-sideBalcX, -stairZ, 5.6, stairL, 0, 6, 'z', 1, theme.f2);
  pushStair(-sideBalcX, stairZ, 5.6, stairL, 0, 6, 'z', -1, theme.f2);
  pushStair(sideBalcX, -stairZ, 5.6, stairL, 0, 6, 'z', 1, theme.f2);
  pushStair(sideBalcX, stairZ, 5.6, stairL, 0, 6, 'z', -1, theme.f2);

  // Floor 2 Waist-High Cover + 2 Secret Balcony Sniper Cubbies
  const f2CovZ = Math.round(12 * S);
  pushBox(-(sideInnerX + 0.4), 6.75, -f2CovZ, 0.8, 1.5, Math.round(9 * S));
  pushBox(-(sideInnerX + 0.4), 6.75, f2CovZ, 0.8, 1.5, Math.round(9 * S));
  pushBox(sideInnerX + 0.4, 6.75, -f2CovZ, 0.8, 1.5, Math.round(9 * S));
  pushBox(sideInnerX + 0.4, 6.75, f2CovZ, 0.8, 1.5, Math.round(9 * S));

  const cubX = Math.round(15 * S);
  pushBox(cubX, 7.6, -(nsBalcZ - 2.0), Math.round(7 * S), 3.2, 0.8);
  pushBox(cubX - Math.round(3.5 * S), 7.6, -(nsBalcZ + 1.2), 0.8, 3.2, Math.round(6.5 * S));
  pushBox(-cubX, 7.6, nsBalcZ - 2.0, Math.round(7 * S), 3.2, 0.8);
  pushBox(-(cubX - Math.round(3.5 * S)), 7.6, nsBalcZ + 1.2, 0.8, 3.2, Math.round(6.5 * S));

  // Floor 3 Platforms (y = 12)
  const towerSize = Math.round(pick([16, 18]) * S);
  const towerHalf = towerSize / 2;
  const skyW = Math.max(4.5, Math.round(pick([5, 6]) * S * 2) / 2);
  const upBalcX = Math.round(halfSize - 16 * S);
  const upBalcW = Math.round(14 * S);
  const upBalcInnerX = upBalcX - upBalcW / 2;
  pushBox(0, 11.75, 0, towerSize, 0.5, towerSize, true, theme.f3);
  pushBox(-upBalcX, 11.75, 0, upBalcW, 0.5, Math.round(20 * S), true, theme.f3);
  pushBox(upBalcX, 11.75, 0, upBalcW, 0.5, Math.round(20 * S), true, theme.f3);
  const skyLen = upBalcInnerX - towerHalf;
  if (skyLen > 0.5) {
    pushBox(-(towerHalf + skyLen / 2), 11.75, 0, skyLen, 0.5, skyW, true, theme.f3);
    pushBox(towerHalf + skyLen / 2, 11.75, 0, skyLen, 0.5, skyW, true, theme.f3);
  }

  // Floor 2 -> Floor 3 Staircases + Landings
  const f3StairStartZ = nsInnerZ;
  const f3StairLen = Math.max(11, Math.min(16, Math.round(f3StairStartZ - towerHalf - 1)));
  const f3StairEndZ = f3StairStartZ - f3StairLen;
  const f3LandingLen = Math.max(6, f3StairEndZ - (towerHalf - 4));
  const f3LandingCenterZ = f3StairEndZ - f3LandingLen / 2;
  pushBox(-(towerHalf + 3.5), 11.75, -f3LandingCenterZ, 7, 0.5, f3LandingLen, true, theme.f3);
  pushBox(towerHalf + 3.5, 11.75, f3LandingCenterZ, 7, 0.5, f3LandingLen, true, theme.f3);
  pushStair(-(towerHalf + 4.2), -(f3StairStartZ - f3StairLen / 2), 4.6, f3StairLen, 6, 12, 'z', 1, theme.f3);
  pushStair(towerHalf + 4.2, f3StairStartZ - f3StairLen / 2, 4.6, f3StairLen, 6, 12, 'z', -1, theme.f3);

  // Floor 3 Cover Parapets
  pushBox(0, 12.8, -(towerHalf - 0.4), Math.round(7 * S), 1.6, 0.7);
  pushBox(0, 12.8, towerHalf - 0.4, Math.round(7 * S), 1.6, 0.7);

  // Floor 1 Center Pillars + Secret Under-Tower Shadow Vault
  const pilOff = hubHalf - 1.2;
  pushBox(-pilOff, 2.75, -pilOff, 2.2, 5.5, 2.2);
  pushBox(pilOff, 2.75, -pilOff, 2.2, 5.5, 2.2);
  pushBox(-pilOff, 2.75, pilOff, 2.2, 5.5, 2.2);
  pushBox(pilOff, 2.75, pilOff, 2.2, 5.5, 2.2);

  const vaultWallW = Math.max(6, hubSize - 7.5);
  pushBox(-2.0, 2.75, -pilOff, vaultWallW, 5.5, 1.1);
  pushBox(2.0, 2.75, pilOff, vaultWallW, 5.5, 1.1);
  pushBox(-pilOff, 2.75, 2.0, 1.1, 5.5, vaultWallW);
  pushBox(pilOff, 2.75, -2.0, 1.1, 5.5, vaultWallW);
  clearZones.push({ minX: -hubHalf - 2, maxX: hubHalf + 2, minZ: -hubHalf - 2, maxZ: hubHalf + 2 });

  // 4 Secret Corner Ambush Rooms (enclosed hideouts with roof & firing peek slit)
  const cornerSpecs = [
    { sx: -1, sz: -1 }, { sx: 1, sz: 1 }, { sx: 1, sz: -1 }, { sx: -1, sz: 1 }
  ];
  for (const cs of cornerSpecs) {
    const cx = cs.sx * (halfSize - 6.5);
    const cz = cs.sz * (halfSize - 6.5);
    pushBox(cx, 0.7, cs.sz * (halfSize - 11.8), 9.5, 1.4, 1.0);
    pushBox(cx, 4.0, cs.sz * (halfSize - 11.8), 9.5, 2.8, 1.0);
    pushBox(cs.sx * (halfSize - 11.8), 2.7, cs.sz * (halfSize - 8.2), 1.0, 5.4, 6.4);
    pushBox(cx, 5.3, cz, 11.5, 0.5, 11.5);
    clearZones.push({ minX: Math.min(cx - 7, cs.sx * (halfSize - 14)), maxX: Math.max(cx + 7, cs.sx * (halfSize - 14)), minZ: Math.min(cz - 7, cs.sz * (halfSize - 14)), maxZ: Math.max(cz + 7, cs.sz * (halfSize - 14)) });
  }

  // 2 Hidden Under-Balcony Shadow Bunkers
  for (const side of [-1, 1]) {
    const bx = side * (sideBalcX + 1.5);
    const bz = (side === -1 ? 1 : -1) * Math.round((rng() < 0.5 ? 9 : -9) * S);
    pushBox(bx - side * 4.8, 2.75, bz, 1.0, 5.5, 8.0);
    pushBox(bx, 2.75, bz + 4.2, 8.8, 5.5, 1.0);
    pushBox(bx, 0.75, bz - 4.2, 5.6, 1.5, 1.0);
    clearZones.push({ minX: bx - 7, maxX: bx + 7, minZ: bz - 7, maxZ: bz + 7 });
  }

  // 16 Spawns (12 first-floor + 4 balcony for respawns)
  const spDiag = Math.round(25 * S);
  const spNS = Math.round(halfSize - 14 * S);
  const spEW = Math.round(halfSize - 16 * S);
  const spMidX = Math.round(18 * S);
  const ffaGroundSpawns = [
    [0, -spNS], [0, spNS],
    [-spEW, 0], [spEW, 0],
    [-spDiag, -spDiag], [spDiag, spDiag],
    [spDiag, -spDiag], [-spDiag, spDiag],
    [-spMidX, -spNS], [spMidX, spNS],
    [spMidX, -spNS], [-spMidX, spNS]
  ];
  for (const [sx, sz] of ffaGroundSpawns) {
    pushSpawn(sx, 0, sz);
    clearZones.push({ minX: sx - 3.5, maxX: sx + 3.5, minZ: sz - 3.5, maxZ: sz + 3.5 });
  }
  pushSpawn(-sideBalcX, 6, -Math.round(9 * S));
  pushSpawn(sideBalcX, 6, Math.round(9 * S));
  pushSpawn(-Math.round(7 * S), 6, -nsBalcZ);
  pushSpawn(Math.round(7 * S), 6, nsBalcZ);

  // 8 Chests (including Secret Corner Rooms & Under-Tower Vault)
  pushChest(-(halfSize - 5.5), 0, -(halfSize - 5.5), -(halfSize - 8), -(halfSize - 8), Math.PI * 0.25, false);
  pushChest(halfSize - 5.5, 0, halfSize - 5.5, halfSize - 8, halfSize - 8, -Math.PI * 0.75, false);
  pushChest(0, 0, 0, 2.4, 0, Math.PI * 0.5, false);
  pushChest(-(sideBalcX + 3), 6, 0, -sideBalcX, 0, Math.PI * 0.5, false);
  pushChest(sideBalcX + 3, 6, 0, sideBalcX, 0, -Math.PI * 0.5, false);
  pushChest(0, 6, -(nsBalcZ + 2.5), 0, -nsBalcZ, 0, false);
  pushChest(0, 6, nsBalcZ + 2.5, 0, nsBalcZ, Math.PI, false);
  pushChest(0, 12, 0, 0, 2.8, 0, true);

  // Procedural Random Floor 1 Cover Walls, L-Bunkers & Pillars
  const coverCount = Math.round((12 + Math.floor(rng() * 7)) * S);
  const covBound = Math.round(halfSize * 0.6);
  for (let i = 0; i < coverCount; i++) {
    const cx = Math.round(randRange(-covBound, covBound));
    const cz = Math.round(randRange(-covBound, covBound));
    const shape = Math.floor(rng() * 3);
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

  addServerPlatformRailings(boxes, aabbs, ramps);
  return { seed, mode, mapSize, halfSize, fullSize, rot, theme, boxes, aabbs, platforms, ramps, stairs, chests, spawns, teamSpawns, bases };
}

function addServerPlatformRailings(boxes, aabbs, ramps) {
  const RAIL_H = 1.15;
  const RAIL_T = 0.24;
  const floorSlabs = boxes.filter(b => b.isFloor && (b.y + b.h / 2) > 2.0);
  const isBlockedEdgePt = (slab, px, pz, floorTop) => {
    for (const r of ramps) {
      if (Math.abs(r.endY - floorTop) > 1.2 && Math.abs(r.startY - floorTop) > 1.2) continue;
      if (px >= r.minX - 1.6 && px <= r.maxX + 1.6 && pz >= r.minZ - 1.6 && pz <= r.maxZ + 1.6) return true;
    }
    for (const o of boxes) {
      if (o === slab) continue;
      const oTop = o.y + o.h / 2;
      const oBot = o.y - o.h / 2;
      if (o.isFloor) {
        if (Math.abs(oTop - floorTop) < 0.9 &&
            px >= o.x - o.w / 2 - 0.6 && px <= o.x + o.w / 2 + 0.6 &&
            pz >= o.z - o.d / 2 - 0.6 && pz <= o.z + o.d / 2 + 0.6) return true;
      } else if (oTop > floorTop + 0.4 && oBot < floorTop + 0.6) {
        if (px >= o.x - o.w / 2 - 0.4 && px <= o.x + o.w / 2 + 0.4 &&
            pz >= o.z - o.d / 2 - 0.4 && pz <= o.z + o.d / 2 + 0.4) return true;
      }
    }
    return false;
  };

  for (const slab of floorSlabs) {
    const floorTop = slab.y + slab.h / 2;
    const minX = slab.x - slab.w / 2, maxX = slab.x + slab.w / 2;
    const minZ = slab.z - slab.d / 2, maxZ = slab.z + slab.d / 2;
    const edges = [
      { axis: 'x', fixed: minZ + RAIL_T / 2, from: minX, to: maxX, outZ: -0.7, outX: 0 },
      { axis: 'x', fixed: maxZ - RAIL_T / 2, from: minX, to: maxX, outZ:  0.7, outX: 0 },
      { axis: 'z', fixed: minX + RAIL_T / 2, from: minZ, to: maxZ, outX: -0.7, outZ: 0 },
      { axis: 'z', fixed: maxX - RAIL_T / 2, from: minZ, to: maxZ, outX:  0.7, outZ: 0 }
    ];
    for (const e of edges) {
      const len = e.to - e.from;
      const steps = Math.max(1, Math.round(len / 2.0));
      const stepSize = len / steps;
      let runStart = null;
      const flushRun = (runEnd) => {
        if (runStart === null || runEnd - runStart < 0.8) { runStart = null; return; }
        if (e.axis === 'x') {
          aabbs.push({ minX: runStart, maxX: runEnd, minY: floorTop, maxY: floorTop + RAIL_H, minZ: e.fixed - RAIL_T / 2, maxZ: e.fixed + RAIL_T / 2 });
        } else {
          aabbs.push({ minX: e.fixed - RAIL_T / 2, maxX: e.fixed + RAIL_T / 2, minY: floorTop, maxY: floorTop + RAIL_H, minZ: runStart, maxZ: runEnd });
        }
        runStart = null;
      };
      for (let i = 0; i < steps; i++) {
        const s0 = e.from + i * stepSize;
        const sm = s0 + stepSize * 0.5;
        const px = e.axis === 'x' ? sm : e.fixed + e.outX;
        const pz = e.axis === 'z' ? sm : e.fixed + e.outZ;
        if (isBlockedEdgePt(slab, px, pz, floorTop)) {
          flushRun(s0);
        } else if (runStart === null) {
          runStart = s0;
        }
      }
      flushRun(e.to);
    }
  }
}

function moveServerWithCollision(map, fromX, y, fromZ, toX, toZ, r = 0.55) {
  const dx = toX - fromX;
  const dz = toZ - fromZ;
  const dist = Math.hypot(dx, dz);
  const steps = Math.max(1, Math.ceil(dist / 0.25));
  let cx = fromX, cz = fromZ;
  for (let i = 0; i < steps; i++) {
    const res = resolveServerHorizontalCollision(map, cx + dx / steps, y, cz + dz / steps, r);
    cx = res.x;
    cz = res.z;
  }
  return { x: cx, z: cz };
}

// =========================================================
// ANTI-STUCK CIRCLE-VS-AABB PHYSICS & RAYCASTING
// =========================================================
function resolveServerHorizontalCollision(map, x, y, z, r = 0.55) {
  let rx = x;
  let rz = z;
  const feet = y + 0.72;
  const head = y + 1.8;
  const aabbs = map.aabbs;

  for (let iter = 0; iter < 3; iter++) {
    let pushed = false;
    for (let i = 0; i < aabbs.length; i++) {
      const b = aabbs[i];
      if (head <= b.minY || feet >= b.maxY) continue;

      const cx = Math.max(b.minX, Math.min(rx, b.maxX));
      const cz = Math.max(b.minZ, Math.min(rz, b.maxZ));
      const dx = rx - cx;
      const dz = rz - cz;
      const distSq = dx * dx + dz * dz;

      if (distSq < r * r) {
        pushed = true;
        if (distSq > 1e-8) {
          const dist = Math.sqrt(distSq);
          const overlap = (r - dist) + 0.01;
          rx += (dx / dist) * overlap;
          rz += (dz / dist) * overlap;
        } else {
          // Deep inside AABB: push cleanly out to the nearest face
          const penL = Math.abs(rx - b.minX);
          const penR = Math.abs(b.maxX - rx);
          const penN = Math.abs(rz - b.minZ);
          const penS = Math.abs(b.maxZ - rz);
          const m = Math.min(penL, penR, penN, penS);
          if (m === penL) rx = b.minX - r - 0.02;
          else if (m === penR) rx = b.maxX + r + 0.02;
          else if (m === penN) rz = b.minZ - r - 0.02;
          else rz = b.maxZ + r + 0.02;
        }
      }
    }
    if (!pushed) break;
  }

  const lim = map.halfSize - 1.6;
  rx = Math.max(-lim, Math.min(lim, rx));
  rz = Math.max(-lim, Math.min(lim, rz));
  return { x: rx, z: rz };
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
  return { x: from.x + dx * bestT, y: from.y + dy * bestT, z: from.z + dz * bestT, t: bestT };
}

function randomSpawn(map, team = null) {
  const list = (team === 0 || team === 1) && map.teamSpawns[team].length > 0
    ? map.teamSpawns[team]
    : map.spawns;
  return { ...list[Math.floor(Math.random() * list.length)] };
}

function pickFurthestSpawn(lobby, victim) {
  const map = lobby.map;
  const team = victim ? victim.team : null;
  const list = (lobby.gameMode === 'base_defense' && (team === 0 || team === 1) && map.teamSpawns[team].length > 0)
    ? map.teamSpawns[team]
    : map.spawns;
  const others = Object.values(lobby.players).filter(p => (!victim || p.id !== victim.id) && !p.dead);
  if (others.length === 0) return { ...list[Math.floor(Math.random() * list.length)] };

  let bestDistSq = -1;
  let bestSpawns = [];
  for (const sp of list) {
    let minDistSq = Infinity;
    for (const o of others) {
      const dx = sp.x - o.x;
      const dy = sp.y - o.y;
      const dz = sp.z - o.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < minDistSq) minDistSq = d2;
    }
    if (minDistSq > bestDistSq + 0.5) {
      bestDistSq = minDistSq;
      bestSpawns = [sp];
    } else if (Math.abs(minDistSq - bestDistSq) <= 0.5) {
      bestSpawns.push(sp);
    }
  }
  return { ...bestSpawns[Math.floor(Math.random() * bestSpawns.length)] };
}

function wrapAngle(a) { return Math.atan2(Math.sin(a), Math.cos(a)); }
function clampInt16(v) { return Math.max(-32768, Math.min(32767, Math.round(v))); }

function sanitizeUsername(raw, socketId) {
  const cleaned = String(raw || '').replace(/[^a-zA-Z0-9_\-\s]/g, '').trim().slice(0, 16);
  return cleaned || `PLAYER-${socketId.slice(0, 4).toUpperCase()}`;
}

// Weapon rarity tier ranking (0=Melee, 1=Common, 2=Uncommon, 3=Rare, 4=Epic, 5=Legendary)
const WEAPON_RARITY_RANK = [1, 3, 4, 3, 5, 3, 4, 0, 5, 2];
const WEAPON_POWER = [10, 25, 55, 35, 80, 40, 60, 5, 85, 20];
function pickBestWeapon(inv) {
  if (!Array.isArray(inv) || inv.length === 0) return 0;
  let best = inv[0];
  let bestPow = WEAPON_POWER[best] || 0;
  for (const w of inv) {
    const pow = WEAPON_POWER[w] || 0;
    if (pow > bestPow) { bestPow = pow; best = w; }
  }
  return best;
}

function rollChestWeapon(highTier) {
  // Chance to spawn a +50 HP Healing Heart (-1) instead of a gun
  if (Math.random() < (highTier ? 0.18 : 0.25)) return -1;
  if (highTier) {
    const r = Math.random();
    if (r < 0.27) return 6; // Solar DMR (Epic)
    if (r < 0.54) return 2; // Nova Scatter (Epic)
    if (r < 0.77) return 4; // Hyper Railgun (Legendary)
    return 8;               // Arc Shredder (Legendary)
  }
  const r = Math.random();
  if (r < 0.17) return 9; // Ion Pistol (Uncommon)
  if (r < 0.34) return 1; // Twin Striker (Rare)
  if (r < 0.51) return 3; // Vortex SMG (Rare)
  if (r < 0.67) return 5; // Triple Pulse (Rare)
  if (r < 0.79) return 2; // Nova Scatter (Epic)
  if (r < 0.90) return 6; // Solar DMR (Epic)
  if (r < 0.95) return 4; // Hyper Railgun (Legendary - 5%)
  return 8;               // Arc Shredder (Legendary - 5%)
}

// =========================================================
// BINARY PACKING HELPERS
// =========================================================
function quantizePos(v) { return clampInt16(v * 20); }
function quantizeYaw(a) { return clampInt16(wrapAngle(a) * 100); }

function buildDeltaStateBuffer(lobby) {
  const changed = [];
  const nowMs = Date.now();
  for (const p of Object.values(lobby.players)) {
    if (p.dead) continue;
    const qx = quantizePos(p.x);
    const qy = quantizePos(p.y);
    const qz = quantizePos(p.z);
    const qyaw = quantizeYaw(p.yaw);
    const qf = (p.crouching ? 1 : 0) | (nowMs < (p.immuneUntil || 0) ? 2 : 0);
    if (p._lx !== qx || p._ly !== qy || p._lz !== qz || p._lyaw !== qyaw || p._lf !== qf) {
      p._lx = qx; p._ly = qy; p._lz = qz; p._lyaw = qyaw; p._lf = qf;
      changed.push(p);
    }
  }
  if (changed.length === 0) return null;

  const buf = Buffer.allocUnsafe(changed.length * 10);
  let off = 0;
  for (const p of changed) {
    buf.writeUInt8(p.slot, off);
    buf.writeInt16LE(p._lx, off + 1);
    buf.writeInt16LE(p._ly, off + 3);
    buf.writeInt16LE(p._lz, off + 5);
    buf.writeInt16LE(p._lyaw, off + 7);
    buf.writeUInt8(p._lf || 0, off + 9);
    off += 10;
  }
  return buf;
}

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

function serializePlayerPublic(p) {
  return {
    id: p.id,
    slot: p.slot,
    name: p.name,
    isBot: !!p.isBot,
    team: p.team,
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
    crouching: !!p.crouching,
    immune: Date.now() < (p.immuneUntil || 0),
    weaponIdx: p.weaponIdx || 0
  };
}

function emitVitals(lobby, playersList) {
  const payload = playersList.map(p => [p.slot, p.hp, p.score, p.kos]);
  io.to(lobby.id).emit('v', payload);
}

// =========================================================
// MULTI-LOBBY MANAGER (PUBLIC & 4-DIGIT PRIVATE LOBBIES)
// =========================================================
const lobbies = new Map();
const privateCodes = new Map(); // 4-digit string -> lobbyId
let nextLobbyNumber = 1;

function generateUniquePrivateCode() {
  for (let tries = 0; tries < 50; tries++) {
    const code = String(1000 + Math.floor(Math.random() * 9000));
    if (!privateCodes.has(code)) return code;
  }
  return String(1000 + (Date.now() % 9000));
}

function sanitizeLobbyName(raw) {
  return String(raw || '').replace(/[^a-zA-Z0-9_\-\s#!?]/g, '').trim().slice(0, 24);
}

function serializeOpenLobbies() {
  const open = [];
  for (const lobby of lobbies.values()) {
    if (lobby.status !== 'waiting') continue;
    const humans = getHumanPlayers(lobby);
    if (humans.length === 0) continue;
    open.push({
      id: lobby.id,
      name: lobby.name,
      gameMode: lobby.gameMode,
      mapSize: lobby.mapSize,
      isPrivate: lobby.isPrivate,
      playerCount: humans.length,
      maxPlayers: lobby.maxPlayers,
      players: humans.map(p => p.name)
    });
  }
  return open;
}

function broadcastLobbyList() {
  io.to('lobby_browser').emit('lobbyList', serializeOpenLobbies());
}

function createLobby(opts = {}) {
  const num = nextLobbyNumber++;
  const id = `lobby_${num}`;
  const gameMode = normalizeGameMode(opts.gameMode);
  const mapSize = normalizeMapSize(opts.mapSize);
  const minPlayers = getMinPlayersForMode(gameMode);
  const maxPlayers = Math.max(minPlayers, Math.min(10, Number(opts.maxPlayers) || DEFAULT_MAX_LOBBY));
  const isPrivate = !!opts.isPrivate;
  const code = isPrivate ? generateUniquePrivateCode() : null;
  const customName = sanitizeLobbyName(opts.name);

  const mapSeed = Math.floor(Math.random() * 2147483646) + 1;
  const map = generateMapLayout(mapSeed, { mode: gameMode, mapSize });

  const modeTitle = gameMode === 'base_defense' ? 'BASE' : (gameMode === 'ascend' ? 'ASCEND' : 'LASER');
  const lobby = {
    id,
    name: customName || (isPrivate ? `PRIVATE #${code}` : `${modeTitle} ARENA #${num}`),
    isPrivate,
    code,
    gameMode,
    mapSize,
    minPlayers,
    maxPlayers,
    mapSeed,
    map,
    status: 'waiting', // 'waiting' | 'playing' | 'ended'
    createdAt: Date.now(),
    countdownEndsAt: null,
    roundEndsAt: 0,
    baseHp: [BASE_MAX_HP, BASE_MAX_HP],
    players: {},
    slotMap: new Map(),
    nextSlot: 0,
    chests: map.chests,
    droppedWeapons: {},
    nextDropSeq: 1
  };
  lobbies.set(id, lobby);
  if (code) privateCodes.set(code, id);
  return lobby;
}

function deleteLobby(lobbyId) {
  const lobby = lobbies.get(lobbyId);
  if (!lobby) return;
  for (const p of Object.values(lobby.players || {})) {
    if (p && p._disconnectTimer) {
      clearTimeout(p._disconnectTimer);
      p._disconnectTimer = null;
    }
  }
  if (lobby.code) privateCodes.delete(lobby.code);
  lobbies.delete(lobbyId);
  broadcastLobbyList();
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

function findOrCreatePublicLobby(gameMode) {
  const gm = normalizeGameMode(gameMode);
  for (const lobby of lobbies.values()) {
    if (!lobby.isPrivate && lobby.gameMode === gm && lobby.status === 'waiting' && getHumanPlayers(lobby).length < lobby.maxPlayers) {
      return lobby;
    }
  }
  return createLobby({ gameMode: gm, mapSize: 'medium', maxPlayers: DEFAULT_MAX_LOBBY, isPrivate: false });
}

function pickTeamForLobby(lobby) {
  if (lobby.gameMode !== 'base_defense') return null;
  let c0 = 0, c1 = 0;
  for (const p of Object.values(lobby.players)) {
    if (p.team === 0) c0++;
    else if (p.team === 1) c1++;
  }
  return c0 <= c1 ? 0 : 1;
}

function pickColorForLobby(lobby, team = null) {
  if (team === 0 || team === 1) return TEAM_COLORS[team];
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
    team: p.team,
    ready: !!p.ready,
    accountId: p.accountId || null,
    elo: typeof p.elo === 'number' ? p.elo : null
  }));
  const readyCount = humans.filter(p => p.ready).length;
  return {
    id: lobby.id,
    name: lobby.name,
    isPrivate: lobby.isPrivate,
    code: lobby.code,
    gameMode: lobby.gameMode,
    mapSize: lobby.mapSize,
    status: lobby.status,
    maxPlayers: lobby.maxPlayers,
    minPlayers: lobby.minPlayers,
    minReady: Math.max(lobby.minPlayers, humans.length),
    readyCount,
    countdownRemainingMs: lobby.countdownEndsAt !== null ? Math.max(0, lobby.countdownEndsAt - Date.now()) : null,
    players: humans
  };
}

function syncWaitingLobbyState(lobby) {
  if (!lobby || lobby.status !== 'waiting') return false;
  const humans = getHumanPlayers(lobby);
  if (humans.length < lobby.minPlayers) {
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
  const lim = lobby.map.halfSize - 2.0;
  const clampedX = Math.max(-lim, Math.min(lim, Number(x) || 0));
  const clampedZ = Math.max(-lim, Math.min(lim, Number(z) || 0));
  const safeY = getServerGroundHeight(lobby.map, clampedX, Math.max(0, Number(y) || 0) + 0.5, clampedZ);

  const rawIdx = Number(weaponIdx);
  const safeWIdx = rawIdx === -1 ? -1 : Math.max(0, Math.min(9, rawIdx || 0));
  const drop = {
    id,
    weaponIdx: safeWIdx,
    x: Math.round(clampedX * 10) / 10,
    y: Math.round(safeY * 10) / 10,
    z: Math.round(clampedZ * 10) / 10,
    createdAt: Date.now(),
    fromChest: !!fromChest
  };
  lobby.droppedWeapons[id] = drop;
  io.to(lobby.id).emit('ws', [drop.id, drop.weaponIdx, drop.x, drop.y, drop.z, drop.fromChest ? 1 : 0]);
  return drop;
}

function removeDroppedWeapon(lobby, dropId) {
  if (!lobby.droppedWeapons[dropId]) return false;
  delete lobby.droppedWeapons[dropId];
  io.to(lobby.id).emit('wr', dropId);
  return true;
}

function pickSpreadFirstFloorSpawns(spawns, count) {
  const ground = spawns.filter(s => Math.abs(s.y || 0) < 0.25);
  const pool = ground.length > 0 ? ground : spawns;
  if (pool.length === 0 || count <= 0) return [];
  const remaining = pool.slice();
  let maxOriginD2 = -1;
  for (const s of remaining) {
    const d2 = s.x * s.x + s.z * s.z;
    if (d2 > maxOriginD2) maxOriginD2 = d2;
  }
  const outerIndices = [];
  for (let i = 0; i < remaining.length; i++) {
    const d2 = remaining[i].x * remaining[i].x + remaining[i].z * remaining[i].z;
    if (d2 >= maxOriginD2 * 0.78) outerIndices.push(i);
  }
  const firstIdx = outerIndices.length > 0
    ? outerIndices[Math.floor(Math.random() * outerIndices.length)]
    : Math.floor(Math.random() * remaining.length);
  const chosen = [remaining.splice(firstIdx, 1)[0]];

  while (chosen.length < count) {
    if (remaining.length === 0) {
      chosen.push(pool[chosen.length % pool.length]);
      continue;
    }
    let bestIdx = 0;
    let bestMinD2 = -1;
    let bestSumD = -1;
    for (let i = 0; i < remaining.length; i++) {
      const cand = remaining[i];
      let minD2 = Infinity;
      let sumD = 0;
      for (const u of chosen) {
        const dx = cand.x - u.x;
        const dz = cand.z - u.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < minD2) minD2 = d2;
        sumD += Math.sqrt(d2);
      }
      if (minD2 > bestMinD2 + 1e-3 || (Math.abs(minD2 - bestMinD2) <= 1e-3 && sumD > bestSumD)) {
        bestMinD2 = minD2;
        bestSumD = sumD;
        bestIdx = i;
      }
    }
    chosen.push(remaining.splice(bestIdx, 1)[0]);
  }

  for (let i = chosen.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [chosen[i], chosen[j]] = [chosen[j], chosen[i]];
  }
  return chosen;
}

function fillLobbyWithBots(lobby, usedSpawnIndices, broadcastNewBots = false, preassignedSpawns = null) {
  let botCounter = Object.values(lobby.players).filter(p => p.isBot).length;
  const spawns = lobby.map.spawns;
  let spawnIdxCursor = 0;
  let preCursor = 0;

  while (Object.keys(lobby.players).length < lobby.maxPlayers) {
    const slot = allocateSlot(lobby);
    const id = `b${slot}`;
    const team = pickTeamForLobby(lobby);
    let spawn;
    if (team === 0 || team === 1) {
      spawn = randomSpawn(lobby.map, team);
    } else if (preassignedSpawns && preCursor < preassignedSpawns.length) {
      spawn = { ...preassignedSpawns[preCursor++] };
    } else {
      while (usedSpawnIndices.has(spawnIdxCursor) && spawnIdxCursor < spawns.length) spawnIdxCursor++;
      spawn = spawnIdxCursor < spawns.length ? { ...spawns[spawnIdxCursor++] } : randomSpawn(lobby.map);
    }
    const bot = {
      id,
      slot,
      name: BOT_NAMES[botCounter++ % BOT_NAMES.length],
      isBot: true,
      team,
      color: pickColorForLobby(lobby, team),
      x: spawn.x,
      y: spawn.y,
      z: spawn.z,
      yaw: team === 0 ? 0 : (team === 1 ? Math.PI : Math.atan2(-spawn.x, -spawn.z)),
      hp: 100,
      maxHp: 100,
      score: 0,
      kos: 0,
      deaths: 0,
      dead: false,
      crouching: false,
      immuneUntil: Date.now() + SPAWN_IMMUNITY_MS,
      lastDamagedAt: 0,
      _lastHealAt: 0,
      weaponIdx: 0,
      inventory: [0],
      targetX: spawn.x,
      targetZ: spawn.z,
      lastShot: 0,
      _lx: null, _ly: null, _lz: null, _lyaw: null, _lf: null
    };
    lobby.players[id] = bot;
    lobby.slotMap.set(slot, bot);
    if (broadcastNewBots) {
      io.to(lobby.id).emit('playerJoined', serializePlayerPublic(bot));
    }
  }
}

const VALID_START_WEAPONS = new Set([0, 1, 2, 3, 4, 5, 6, 8, 9]);
const DISCONNECT_GRACE_MS = 90000; // 90s grace period for mobile lock-screen / background tabs

function buildMatchStartPayload(lobby, targetPlayer) {
  const publicPlayers = {};
  for (const [id, p] of Object.entries(lobby.players)) {
    publicPlayers[id] = serializePlayerPublic(p);
  }
  return {
    selfId: targetPlayer ? targetPlayer.id : null,
    myInventory: targetPlayer && Array.isArray(targetPlayer.inventory) ? targetPlayer.inventory.slice() : [0, 7],
    lobbyId: lobby.id,
    lobbyName: lobby.name,
    gameMode: lobby.gameMode,
    mapSize: lobby.mapSize,
    mapSeed: lobby.mapSeed,
    suddenDeath: !!lobby.suddenDeath,
    roundRemainingMs: lobby.suddenDeath ? 0 : Math.max(0, (lobby.roundEndsAt || Date.now()) - Date.now()),
    baseHp: lobby.baseHp,
    players: publicPlayers,
    chests: lobby.chests.map(c => c.openUntil),
    droppedWeapons: Object.values(lobby.droppedWeapons).map(d => [d.id, d.weaponIdx, d.x, d.y, d.z, d.fromChest ? 1 : 0])
  };
}

function startLobbyMatch(lobby) {
  if (!lobby || lobby.status !== 'waiting') return;
  const humans = getHumanPlayers(lobby);
  if (humans.length === 0) {
    deleteLobby(lobby.id);
    return;
  }

  lobby.status = 'playing';
  lobby.suddenDeath = false;
  const roundDurMs = lobby.gameMode === 'base_defense' ? BASE_ROUND_DURATION_MS : ROUND_DURATION_MS;
  lobby.roundEndsAt = Date.now() + roundDurMs;
  lobby.baseHp = [BASE_MAX_HP, BASE_MAX_HP];
  lobby.baseAlert = [null, null];
  lobby.initialHumanCount = humans.length;

  const usedSpawnIndices = new Set();
  const teamCursors = [0, 0];
  const spreadFfaSpawns = lobby.gameMode === 'base_defense'
    ? null
    : pickSpreadFirstFloorSpawns(lobby.map.spawns, lobby.maxPlayers);

  humans.forEach((p, idx) => {
    let sp;
    if (lobby.gameMode === 'base_defense') {
      const t = p.team === 1 ? 1 : 0;
      const tList = lobby.map.teamSpawns[t];
      sp = tList[teamCursors[t]++ % tList.length];
      p.yaw = t === 0 ? Math.PI : 0; // Face center arena
    } else {
      sp = spreadFfaSpawns[idx % spreadFfaSpawns.length];
      p.yaw = Math.atan2(-sp.x, -sp.z);
    }
    p.x = sp.x; p.y = sp.y; p.z = sp.z;
    p.hp = 100; p.maxHp = 100;
    p.score = 0; p.kos = 0; p.deaths = 0;
    p.dead = false;
    p.crouching = false;
    p.immuneUntil = Date.now() + SPAWN_IMMUNITY_MS;
    p.lastDamagedAt = 0;
    p._lastHealAt = 0;
    const rawStartW = VALID_START_WEAPONS.has(Number(p.startWeaponIdx)) ? Number(p.startWeaponIdx) : 0;
    const startW = (p.accountId && p.allowedWeapons && !p.allowedWeapons.has(rawStartW)) ? 0 : rawStartW;
    p.weaponIdx = startW;
    p.inventory = startW === 0 ? [0, 7] : [startW, 7];
    p._lx = quantizePos(p.x);
    p._ly = quantizePos(p.y);
    p._lz = quantizePos(p.z);
    p._lyaw = quantizeYaw(p.yaw);
    p._lf = 2;
  });

  const botSpreadSpawns = spreadFfaSpawns ? spreadFfaSpawns.slice(humans.length) : null;
  fillLobbyWithBots(lobby, usedSpawnIndices, false, botSpreadSpawns);
  lobby.initialTotalPlayers = Object.keys(lobby.players).length;

  for (const p of Object.values(lobby.players)) {
    p._lx = quantizePos(p.x);
    p._ly = quantizePos(p.y);
    p._lz = quantizePos(p.z);
    p._lyaw = quantizeYaw(p.yaw);
  }

  for (const h of humans) {
    if (!h.disconnected) {
      io.to(h.id).emit('matchStart', buildMatchStartPayload(lobby, h));
    }
    if (h.accountId) notifyFriendsOfUser(h.accountId, 'friendsUpdate', { reason: 'matchStart' });
  }
  broadcastLobbyList();
}

function computeCrystalPrizePool(lobby, sorted, winTeam = null) {
  const results = {};
  const totalPlayers = Math.max(2, lobby.initialTotalPlayers || sorted.length || 2);
  const humanCount = Math.max(1, lobby.initialHumanCount || sorted.filter(p => !p.isBot).length || 1);
  const pool = (totalPlayers * 10) + (humanCount * 35) + (humanCount >= 2 ? 25 : 0);

  for (let rankIdx = 0; rankIdx < sorted.length; rankIdx++) {
    const p = sorted[rankIdx];
    if (p.isBot) continue;
    const won = (lobby.gameMode === 'base_defense' && winTeam !== null)
      ? (p.team === winTeam)
      : (rankIdx === 0);
    const placementShare = sorted.length > 1 ? (sorted.length - 1 - rankIdx) / (sorted.length - 1) : 0.5;
    const playReward = Math.max(10, Math.round(pool * (0.16 + placementShare * 0.14)));
    const winReward = Math.max(
      playReward + 15,
      Math.round(pool * (lobby.gameMode === 'base_defense' ? (0.48 + placementShare * 0.12) : 0.58))
    );
    const awarded = won ? winReward : playReward;
    results[p.id] = {
      crystals: awarded,
      pool,
      won,
      humanCount,
      totalPlayers,
      rank: rankIdx + 1,
      serverCredited: !!p.accountId
    };
    if (p.accountId) {
      creditAccountCrystalsServer(p.accountId, awarded);
    }
  }
  return results;
}

function computeRoundEloUpdates(lobby, sorted, winTeam = null) {
  const results = {};
  const totalPlayers = sorted.length;
  if (totalPlayers === 0) return results;

  const avgScore = sorted.reduce((sum, p) => sum + (p.score || 0), 0) / totalPlayers;
  const BOT_BASELINE_ELO = 950;

  for (let rankIdx = 0; rankIdx < totalPlayers; rankIdx++) {
    const p = sorted[rankIdx];
    if (p.isBot) continue;

    const myElo = typeof p.elo === 'number' ? p.elo : 1000;
    const myGames = Number(p.eloGames) || 0;

    // Average opponent ELO (in Base Defense: opposing team; in FFA/Ascend: all other players)
    const opps = lobby.gameMode === 'base_defense'
      ? sorted.filter(o => o.id !== p.id && o.team !== p.team)
      : sorted.filter(o => o.id !== p.id);
    const avgOppElo = opps.length > 0
      ? opps.reduce((acc, o) => acc + (o.isBot ? BOT_BASELINE_ELO : (typeof o.elo === 'number' ? o.elo : 1000)), 0) / opps.length
      : BOT_BASELINE_ELO;

    const expected = 1 / (1 + Math.pow(10, (avgOppElo - myElo) / 400));

    // Performance score in [0, 1] combining placement, K/D efficiency, and score share
    const placementPerf = totalPlayers > 1 ? (totalPlayers - 1 - rankIdx) / (totalPlayers - 1) : 0.5;
    const kdRatio = ((p.kos || 0) + 0.5) / ((p.deaths || 0) + 1.5);
    const kdPerf = Math.max(0, Math.min(1, kdRatio / 2.2));
    const scorePerf = avgScore > 0 ? Math.max(0, Math.min(1, (p.score || 0) / (avgScore * 1.8))) : 0.5;
    const indivPerf = placementPerf * 0.5 + kdPerf * 0.28 + scorePerf * 0.22;

    let actualPerf;
    if (lobby.gameMode === 'base_defense' && winTeam !== null) {
      const teamOutcome = p.team === winTeam ? 1.0 : 0.0;
      actualPerf = teamOutcome * 0.55 + indivPerf * 0.45;
    } else {
      actualPerf = placementPerf * 0.65 + (kdPerf * 0.55 + scorePerf * 0.45) * 0.35;
    }

    const kFactor = myGames < 10 ? 40 : 28;
    let delta = Math.round(kFactor * (actualPerf - expected));
    delta = Math.max(-35, Math.min(42, delta));
    const after = Math.max(100, myElo + delta);
    const appliedDelta = after - myElo;

    results[p.id] = {
      before: myElo,
      after,
      delta: appliedDelta,
      tier: getEloTier(after),
      isAccount: !!p.accountId
    };
    p.elo = after;
    p.eloGames = myGames + 1;

    if (p.accountId && dbPool) {
      const acctId = p.accountId;
      // Update cached ELO on all live sockets for this user immediately
      const socks = onlineAccounts.get(acctId);
      if (socks) {
        for (const s of socks) {
          s.data.accountElo = after;
          s.data.accountEloGames = p.eloGames;
          s.data.accountEloPeak = Math.max(Number(s.data.accountEloPeak) || 1000, after);
        }
      }
      dbPool.query(
        `UPDATE laser_accounts
         SET elo = $1, elo_games = elo_games + 1, elo_peak = GREATEST(elo_peak, $1), updated_at = NOW()
         WHERE id = $2`,
        [after, acctId]
      ).then(() => {
        notifyFriendsOfUser(acctId, 'friendsUpdate', { reason: 'elo' });
      }).catch((err) => {
        console.error('[DB] ELO update error:', err.message);
      });
    }
  }
  return results;
}

function endLobbyRound(lobby, forcedWinningTeam = null) {
  if (!lobby || lobby.status !== 'playing') return;
  lobby.status = 'ended';

  const all = Object.values(lobby.players);
  const sorted = all.sort((a, b) => (b.score - a.score) || (b.kos - a.kos));

  if (lobby.gameMode === 'base_defense') {
    let winTeam = forcedWinningTeam;
    if (winTeam === null) {
      if (lobby.baseHp[0] !== lobby.baseHp[1]) {
        winTeam = lobby.baseHp[0] > lobby.baseHp[1] ? 0 : 1;
      } else {
        const s0 = all.filter(p => p.team === 0).reduce((acc, p) => acc + p.score, 0);
        const s1 = all.filter(p => p.team === 1).reduce((acc, p) => acc + p.score, 0);
        winTeam = s0 >= s1 ? 0 : 1;
      }
    }
    const eloResults = computeRoundEloUpdates(lobby, sorted, winTeam);
    const crystalResults = computeCrystalPrizePool(lobby, sorted, winTeam);
    const teamPlayers = sorted.filter(p => p.team === winTeam);
    const mvp = teamPlayers[0] || sorted[0] || { name: 'CHAMPION', color: TEAM_COLORS[winTeam], score: 0, kos: 0 };

    const roPayload = {
      gameMode: 'base_defense',
      winningTeam: winTeam,
      winningTeamName: TEAM_NAMES[winTeam],
      baseHp: lobby.baseHp,
      eloResults,
      crystalResults,
      winner: {
        name: mvp.name,
        color: TEAM_COLORS[winTeam],
        score: mvp.score,
        kos: mvp.kos,
        poseId: mvp.poseId || 'hero_stance'
      },
      standings: sorted.slice(0, 6).map(p => [p.name, p.color, p.score, p.kos])
    };
    lobby.lastRoundOver = roPayload;
    io.to(lobby.id).emit('ro', roPayload);
  } else {
    const eloResults = computeRoundEloUpdates(lobby, sorted, null);
    const crystalResults = computeCrystalPrizePool(lobby, sorted, null);
    const top = sorted[0] || { name: 'CHAMPION', color: '#00ffff', score: 0, kos: 0 };
    const roPayload = {
      gameMode: lobby.gameMode || 'ffa',
      eloResults,
      crystalResults,
      winner: {
        name: top.name,
        color: top.color,
        score: top.score,
        kos: top.kos,
        poseId: top.poseId || 'hero_stance'
      },
      standings: sorted.slice(0, 5).map(p => [p.name, p.color, p.score, p.kos])
    };
    lobby.lastRoundOver = roPayload;
    io.to(lobby.id).emit('ro', roPayload);
  }

  setTimeout(() => {
    if (lobbies.get(lobby.id) === lobby) deleteLobby(lobby.id);
  }, 45000);
}

function addHumanToLobby(socket, lobby, rawUsername, poseId = 'hero_stance', guestElo = null, extraOpts = {}) {
  const slot = allocateSlot(lobby);
  const name = sanitizeUsername(socket.data.accountUsername || rawUsername, socket.id);
  const team = pickTeamForLobby(lobby);
  const spawn = randomSpawn(lobby.map, team);
  const resolvedElo = socket.data.accountId
    ? (Number(socket.data.accountElo) || 1000)
    : (Number.isFinite(Number(guestElo)) ? Math.max(100, Math.min(3500, Math.round(Number(guestElo)))) : 1000);
  const clientSessionId = (extraOpts && typeof extraOpts.clientSessionId === 'string' && extraOpts.clientSessionId.trim())
    ? extraOpts.clientSessionId.trim().slice(0, 64)
    : socket.id;
  const startWeaponIdx = (extraOpts && VALID_START_WEAPONS.has(Number(extraOpts.startWeaponIdx)))
    ? Number(extraOpts.startWeaponIdx)
    : 0;

  const p = {
    id: socket.id,
    clientSessionId,
    startWeaponIdx,
    allowedWeapons: socket.data.ownedWeapons || null,
    disconnected: false,
    disconnectedAt: 0,
    _disconnectTimer: null,
    slot,
    name,
    accountId: socket.data.accountId || null,
    elo: resolvedElo,
    eloGames: socket.data.accountId ? (Number(socket.data.accountEloGames) || 0) : 0,
    poseId: typeof poseId === 'string' ? poseId.slice(0, 32) : 'hero_stance',
    isBot: false,
    team,
    ready: false,
    color: pickColorForLobby(lobby, team),
    x: spawn.x,
    y: spawn.y,
    z: spawn.z,
    yaw: 0,
    hp: 100,
    maxHp: 100,
    score: 0,
    kos: 0,
    deaths: 0,
    dead: false,
    crouching: false,
    lastDamagedAt: 0,
    _lastHealAt: 0,
    weaponIdx: 0,
    inventory: [0],
    _lx: null, _ly: null, _lz: null, _lyaw: null, _lf: null
  };
  lobby.players[socket.id] = p;
  lobby.slotMap.set(slot, p);

  socket.data.lobbyId = lobby.id;
  socket.leave('lobby_browser');
  socket.join(lobby.id);

  syncWaitingLobbyState(lobby);

  socket.emit('lobbyJoined', {
    selfId: socket.id,
    lobby: serializeLobby(lobby)
  });
  broadcastLobbyUpdate(lobby);
  broadcastLobbyList();
  if (p.accountId) notifyFriendsOfUser(p.accountId, 'friendsUpdate', { reason: 'lobby' });
}

function finalizePlayerRemovalFromLobby(lobby, playerId) {
  if (!lobby) return;
  const existing = lobby.players[playerId];
  if (!existing) return;
  if (existing._disconnectTimer) {
    clearTimeout(existing._disconnectTimer);
    existing._disconnectTimer = null;
  }
  const acctId = existing.accountId;
  lobby.slotMap.delete(existing.slot);
  delete lobby.players[playerId];

  if (acctId) notifyFriendsOfUser(acctId, 'friendsUpdate', { reason: 'lobby' });

  const remainingHumans = getHumanPlayers(lobby).length;
  if (remainingHumans === 0) {
    deleteLobby(lobby.id);
    return;
  }

  if (lobby.status === 'waiting') {
    if (!syncWaitingLobbyState(lobby)) {
      broadcastLobbyUpdate(lobby);
    }
    broadcastLobbyList();
  } else if (lobby.status === 'playing') {
    io.to(lobby.id).emit('playerLeft', playerId);
    fillLobbyWithBots(lobby, new Set(), true);
  }
}

function removePlayerFromLobby(socket) {
  try {
    if (!socket || !socket.data) return;
    const lobbyId = socket.data.lobbyId;
    if (!lobbyId) return;
    socket.data.lobbyId = null;
    try { socket.leave(lobbyId); } catch (_) {}

    const lobby = lobbies.get(lobbyId);
    if (!lobby) {
      if (socket.data.accountId) notifyFriendsOfUser(socket.data.accountId, 'friendsUpdate', { reason: 'lobby' });
      return;
    }
    finalizePlayerRemovalFromLobby(lobby, socket.id);
  } catch (err) {
    console.error('[removePlayerFromLobby error]', err);
  }
}

function markPlayerDisconnected(socket) {
  try {
    if (!socket || !socket.data) return;
    const lobbyId = socket.data.lobbyId;
    if (!lobbyId) return;
    const lobby = lobbies.get(lobbyId);
    if (!lobby) { socket.data.lobbyId = null; return; }
    const p = lobby.players[socket.id];
    if (!p || p.isBot) { socket.data.lobbyId = null; return; }
    if (lobby.status === 'ended') {
      removePlayerFromLobby(socket);
      return;
    }
    // Keep player's spot in waiting/playing lobby for 90s so locking phone or switching apps never kicks them
    p.disconnected = true;
    p.disconnectedAt = Date.now();
    if (p._disconnectTimer) clearTimeout(p._disconnectTimer);
    const sid = p.clientSessionId;
    p._disconnectTimer = setTimeout(() => {
      if (lobbies.get(lobby.id) !== lobby) return;
      const cur = Object.values(lobby.players).find(x => !x.isBot && x.clientSessionId === sid);
      if (cur && cur.disconnected) {
        finalizePlayerRemovalFromLobby(lobby, cur.id);
      }
    }, DISCONNECT_GRACE_MS);
  } catch (err) {
    console.error('[markPlayerDisconnected error]', err);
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
  victim.crouching = false;
  victim.deaths = (victim.deaths || 0) + 1;
  if (attacker) {
    attacker.score += 100;
    attacker.kos += 1;
  }

  // Drop ALL collected weapons EXCEPT basic gun (0) and melee knife (7)
  const extraWeapons = (victim.inventory || []).filter(w => w !== 0 && w !== 7);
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
  victim.inventory = [0, 7];
  victim.weaponIdx = 0;

  // Escalating respawn time after each death (+1.5s per death, capped at 10s); NO respawns in Sudden Death!
  const RESPAWN_MS = lobby.suddenDeath ? 0 : Math.min(10000, 2500 + (victim.deaths - 1) * 1500);
  io.to(lobby.id).emit('ko', [
    attacker ? attacker.slot : -1,
    victim.slot,
    headshot ? 1 : 0,
    RESPAWN_MS,
    attacker ? attacker.name : '',
    victim.name || 'PLAYER'
  ]);

  emitVitals(lobby, attacker ? [victim, attacker] : [victim]);

  if (lobby.suddenDeath) {
    if (lobby.gameMode === 'base_defense') {
      const allPlayers = Object.values(lobby.players);
      const alive0 = allPlayers.filter(p => p.team === 0 && !p.dead).length;
      const alive1 = allPlayers.filter(p => p.team === 1 && !p.dead).length;
      if (alive0 === 0 && alive1 === 0) endLobbyRound(lobby);
      else if (alive0 === 0) endLobbyRound(lobby, 1);
      else if (alive1 === 0) endLobbyRound(lobby, 0);
    }
    return;
  }

  setTimeout(() => {
    if (!lobbies.has(lobby.id) || !lobby.players[victim.id] || lobby.status !== 'playing' || lobby.suddenDeath) return;
    const spawn = pickFurthestSpawn(lobby, victim);
    victim.x = spawn.x;
    victim.y = spawn.y;
    victim.z = spawn.z;
    victim.hp = victim.maxHp;
    victim.dead = false;
    victim.crouching = false;
    victim.immuneUntil = Date.now() + SPAWN_IMMUNITY_MS;
    victim.lastDamagedAt = 0;
    victim.lastAttackerId = null;
    victim.weaponIdx = 0;
    victim.inventory = [0, 7];
    victim._lx = quantizePos(victim.x);
    victim._ly = quantizePos(victim.y);
    victim._lz = quantizePos(victim.z);
    victim._lyaw = quantizeYaw(victim.yaw);
    victim._lf = 2;
    io.to(lobby.id).emit('rp', [victim.slot, victim.x, victim.y, victim.z, victim.hp]);
  }, RESPAWN_MS);
}

function applyBaseDamage(lobby, attacker, targetTeam, rawDmg) {
  if (!lobby || lobby.status !== 'playing' || lobby.gameMode !== 'base_defense') return;
  if (targetTeam !== 0 && targetTeam !== 1) return;
  if (attacker && attacker.team === targetTeam) return; // No friendly fire on own base

  const dmg = Math.min(110, Math.max(1, Math.round(Number(rawDmg) || 15)));
  lobby.baseHp[targetTeam] = Math.max(0, lobby.baseHp[targetTeam] - dmg);
  if (attacker) {
    attacker.score += Math.max(5, Math.round(dmg * 0.5));
    if (!lobby.baseAlert) lobby.baseAlert = [null, null];
    lobby.baseAlert[targetTeam] = { at: Date.now(), attackerId: attacker.id, x: attacker.x, z: attacker.z };
    emitVitals(lobby, [attacker]);
  }
  io.to(lobby.id).emit('bh', [lobby.baseHp[0], lobby.baseHp[1], targetTeam]);

  if (lobby.baseHp[targetTeam] <= 0) {
    endLobbyRound(lobby, 1 - targetTeam);
  }
}

// =========================================================
// SOCKET.IO CONNECTION & EVENTS
// =========================================================
app.get('/api/lobbies', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json(serializeOpenLobbies());
});

app.get('/api/stats', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ online: io.engine ? io.engine.clientsCount : 0 });
});

function broadcastOnlineCount() {
  const count = io.engine ? io.engine.clientsCount : 0;
  io.emit('onlineCount', count);
}

// Push lobby list to lobby_browser ONLY when the list actually changes (0 redundant bytes when idle)
let lastPushedLobbyJson = '';
const lobbyBrowserPushInterval = setInterval(() => {
  const room = io.sockets.adapter.rooms.get('lobby_browser');
  if (room && room.size > 0) {
    const list = serializeOpenLobbies();
    const json = JSON.stringify(list);
    if (json !== lastPushedLobbyJson) {
      lastPushedLobbyJson = json;
      io.to('lobby_browser').emit('lobbyList', list);
    }
  }
}, 3000);

io.on('connection', (socket) => {
  broadcastOnlineCount();

  // Authenticate socket for live Friends presence, invites & authoritative ELO
  socket.on('auth', async (token) => {
    const info = await attachSocketAccount(socket, typeof token === 'string' ? token : '');
    if (info) {
      socket.emit('authAck', { ok: true, userId: info.id, username: info.username, elo: info.elo });
    } else {
      socket.emit('authAck', { ok: false });
    }
  });

  // Invite an online accepted friend into the sender's current waiting lobby
  socket.on('inviteFriend', async (payload = {}) => {
    const myUid = socket.data.accountId;
    const friendId = Number(payload.friendId);
    if (!myUid) { socket.emit('inviteResult', { ok: false, msg: 'Log in to invite friends.' }); return; }
    if (!Number.isInteger(friendId) || friendId <= 0) return;
    const lobbyId = socket.data.lobbyId;
    const lobby = lobbyId ? lobbies.get(lobbyId) : null;
    if (!lobby || lobby.status !== 'waiting') {
      socket.emit('inviteResult', { ok: false, msg: 'Join or host a waiting lobby first to invite friends.' });
      return;
    }
    if (getHumanPlayers(lobby).length >= lobby.maxPlayers) {
      socket.emit('inviteResult', { ok: false, msg: 'Your lobby is already full.' });
      return;
    }
    if (!(await ensureDbReady())) {
      socket.emit('inviteResult', { ok: false, msg: 'Server database unavailable.' });
      return;
    }
    try {
      const check = await dbPool.query(
        `SELECT 1 FROM laser_friends
         WHERE status = 'accepted'
           AND ((requester_id = $1 AND addressee_id = $2) OR (requester_id = $2 AND addressee_id = $1))`,
        [myUid, friendId]
      );
      if (!check.rows[0]) {
        socket.emit('inviteResult', { ok: false, msg: 'You can only invite accepted friends.' });
        return;
      }
      const sent = emitToAccount(friendId, 'lobbyInvite', {
        fromId: myUid,
        fromUsername: socket.data.accountUsername || 'A friend',
        lobbyId: lobby.id,
        lobbyName: lobby.name,
        gameMode: lobby.gameMode,
        mapSize: lobby.mapSize,
        isPrivate: !!lobby.isPrivate,
        code: lobby.isPrivate ? lobby.code : null
      });
      if (!sent) {
        socket.emit('inviteResult', { ok: false, msg: 'Friend is currently offline.' });
      } else {
        socket.emit('inviteResult', { ok: true, msg: 'Lobby invite sent!' });
      }
    } catch (_) {
      socket.emit('inviteResult', { ok: false, msg: 'Could not send invite.' });
    }
  });

  // Live open lobby browser subscription
  socket.on('browseLobbies', () => {
    socket.join('lobby_browser');
    socket.emit('lobbyList', serializeOpenLobbies());
  });

  socket.on('leaveBrowser', () => {
    socket.leave('lobby_browser');
  });

  // Public matchmaking by game mode (fallback)
  socket.on('joinLobby', async (payload = {}) => {
    if (payload.authToken) await attachSocketAccount(socket, payload.authToken);
    if (socket.data.lobbyId) removePlayerFromLobby(socket);
    const lobby = findOrCreatePublicLobby(payload.gameMode);
    addHumanToLobby(socket, lobby, payload.username, payload.poseId, payload.guestElo, {
      clientSessionId: payload.clientSessionId,
      startWeaponIdx: payload.startWeaponIdx
    });
  });

  // Host a custom public or 4-digit private lobby
  const handleHostLobby = async (payload = {}, forcePrivate = null) => {
    if (payload.authToken) await attachSocketAccount(socket, payload.authToken);
    if (socket.data.lobbyId) removePlayerFromLobby(socket);
    const lobby = createLobby({
      name: payload.name,
      isPrivate: forcePrivate !== null ? forcePrivate : !!payload.isPrivate,
      gameMode: payload.gameMode,
      mapSize: payload.mapSize,
      maxPlayers: payload.maxPlayers
    });
    addHumanToLobby(socket, lobby, payload.username, payload.poseId, payload.guestElo, {
      clientSessionId: payload.clientSessionId,
      startWeaponIdx: payload.startWeaponIdx
    });
  };
  socket.on('hostLobby', (payload = {}) => handleHostLobby(payload, null));
  socket.on('hostPrivateLobby', (payload = {}) => handleHostLobby(payload, true));

  // Join a specific open lobby from the lobby browser (with 4-digit code if private)
  socket.on('joinLobbyById', async (payload = {}) => {
    if (payload.authToken) await attachSocketAccount(socket, payload.authToken);
    if (socket.data.lobbyId) removePlayerFromLobby(socket);
    const lobby = lobbies.get(payload.lobbyId);
    if (!lobby) {
      socket.emit('lobbyError', 'That lobby is no longer open.');
      socket.emit('lobbyList', serializeOpenLobbies());
      return;
    }
    if (lobby.status !== 'waiting') {
      socket.emit('lobbyError', 'That match has already started.');
      socket.emit('lobbyList', serializeOpenLobbies());
      return;
    }
    if (getHumanPlayers(lobby).length >= lobby.maxPlayers) {
      socket.emit('lobbyError', 'That lobby is full.');
      socket.emit('lobbyList', serializeOpenLobbies());
      return;
    }
    if (lobby.isPrivate) {
      const code = String(payload.code || '').replace(/\D/g, '').slice(0, 4);
      if (code !== lobby.code) {
        socket.emit('lobbyError', 'Incorrect 4-digit private code.');
        return;
      }
    }
    addHumanToLobby(socket, lobby, payload.username, payload.poseId, payload.guestElo, {
      clientSessionId: payload.clientSessionId,
      startWeaponIdx: payload.startWeaponIdx
    });
  });

  // Join an existing 4-digit private lobby directly by code
  socket.on('joinPrivateLobby', async (payload = {}) => {
    if (payload.authToken) await attachSocketAccount(socket, payload.authToken);
    if (socket.data.lobbyId) removePlayerFromLobby(socket);
    const code = String(payload.code || '').replace(/\D/g, '').slice(0, 4);
    const lobbyId = privateCodes.get(code);
    const lobby = lobbyId ? lobbies.get(lobbyId) : null;
    if (!lobby) {
      socket.emit('lobbyError', 'Invalid 4-digit lobby code.');
      return;
    }
    if (lobby.status !== 'waiting') {
      socket.emit('lobbyError', 'That match has already started.');
      return;
    }
    if (getHumanPlayers(lobby).length >= lobby.maxPlayers) {
      socket.emit('lobbyError', 'That private lobby is full.');
      return;
    }
    addHumanToLobby(socket, lobby, payload.username, payload.poseId, payload.guestElo, {
      clientSessionId: payload.clientSessionId,
      startWeaponIdx: payload.startWeaponIdx
    });
  });

  // Resume lobby or in-progress match after mobile lock screen / background sleep / reconnect
  socket.on('resumeSession', async (payload = {}) => {
    if (payload.authToken) await attachSocketAccount(socket, payload.authToken);
    const cid = typeof payload.clientSessionId === 'string' ? payload.clientSessionId.trim() : '';
    const prefLobbyId = typeof payload.lobbyId === 'string' ? payload.lobbyId : socket.data.lobbyId;

    let foundLobby = null;
    let foundPlayer = null;
    const searchLobbies = [];
    if (prefLobbyId && lobbies.has(prefLobbyId)) searchLobbies.push(lobbies.get(prefLobbyId));
    for (const l of lobbies.values()) {
      if (l !== foundLobby && !searchLobbies.includes(l)) searchLobbies.push(l);
    }
    for (const l of searchLobbies) {
      const p = l.players[socket.id]
        || (cid ? Object.values(l.players).find(x => !x.isBot && x.clientSessionId === cid) : null);
      if (p) {
        foundLobby = l;
        foundPlayer = p;
        break;
      }
    }

    if (!foundLobby || !foundPlayer) {
      socket.emit('sessionExpired');
      return;
    }

    if (foundPlayer._disconnectTimer) {
      clearTimeout(foundPlayer._disconnectTimer);
      foundPlayer._disconnectTimer = null;
    }
    const wasDisconnected = !!foundPlayer.disconnected;
    foundPlayer.disconnected = false;
    foundPlayer.disconnectedAt = 0;

    const oldId = foundPlayer.id;
    if (oldId !== socket.id) {
      delete foundLobby.players[oldId];
      foundPlayer.id = socket.id;
      foundLobby.players[socket.id] = foundPlayer;
      if (foundLobby.status === 'playing') {
        io.to(foundLobby.id).emit('playerRebound', [oldId, socket.id, foundPlayer.slot]);
      }
    }

    socket.data.lobbyId = foundLobby.id;
    socket.leave('lobby_browser');
    socket.join(foundLobby.id);

    if (foundLobby.status === 'waiting') {
      socket.emit('lobbyJoined', {
        selfId: socket.id,
        lobby: serializeLobby(foundLobby)
      });
      broadcastLobbyUpdate(foundLobby);
    } else if (foundLobby.status === 'playing') {
      if (wasDisconnected || oldId !== socket.id || !payload.alreadyInMatch) {
        socket.emit('matchStart', buildMatchStartPayload(foundLobby, foundPlayer));
      } else {
        socket.emit('matchSync', {
          roundRemainingMs: foundLobby.suddenDeath ? 0 : Math.max(0, (foundLobby.roundEndsAt || Date.now()) - Date.now()),
          suddenDeath: !!foundLobby.suddenDeath,
          baseHp: foundLobby.baseHp
        });
      }
    } else if (foundLobby.status === 'ended' && foundLobby.lastRoundOver) {
      const roCopy = { ...foundLobby.lastRoundOver };
      if (oldId !== socket.id) {
        if (roCopy.eloResults && roCopy.eloResults[oldId]) {
          roCopy.eloResults = { ...roCopy.eloResults, [socket.id]: roCopy.eloResults[oldId] };
        }
        if (roCopy.crystalResults && roCopy.crystalResults[oldId]) {
          roCopy.crystalResults = { ...roCopy.crystalResults, [socket.id]: roCopy.crystalResults[oldId] };
        }
      }
      socket.emit('ro', roCopy);
    }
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
    syncWaitingLobbyState(lobby);
  });

  socket.on('leaveLobby', () => {
    removePlayerFromLobby(socket);
  });

  // Shared in-match chat & emotes
  socket.on('chat', (payload) => {
    const lobbyId = socket.data.lobbyId;
    if (!lobbyId) return;
    const lobby = lobbies.get(lobbyId);
    if (!lobby) return;
    const p = lobby.players[socket.id];
    if (!p || p.isBot) return;
    const now = Date.now();
    if (now - (p._lastChatAt || 0) < 600) return;
    const rawText = typeof payload === 'string' ? payload : (payload && payload.text);
    const isEmote = !!(payload && payload.emote);
    const text = String(rawText || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 80);
    if (!text) return;
    p._lastChatAt = now;
    io.to(lobby.id).emit('chat', [p.name, p.color, text, isEmote ? 1 : 0]);
  });

  // Compact 10-byte binary move (includes crouch flag)
  socket.on('m', (raw) => {
    const lobby = getPlayingLobby(socket);
    if (!lobby) return;
    const p = lobby.players[socket.id];
    if (!p || p.dead) return;
    const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
    if (buf.byteLength < 8) return;
    const lim = lobby.map.halfSize - 1.2;
    p.x = Math.max(-lim, Math.min(lim, buf.readInt16LE(0) / 20));
    p.y = Math.max(0, Math.min(30, buf.readInt16LE(2) / 20));
    p.z = Math.max(-lim, Math.min(lim, buf.readInt16LE(4) / 20));
    p.yaw = buf.readInt16LE(6) / 100;
    p.crouching = buf.byteLength >= 10 ? !!(buf.readInt16LE(8) & 1) : false;
  });

  // Compact batched binary laser shot
  socket.on('b', (raw) => {
    const lobby = getPlayingLobby(socket);
    if (!lobby) return;
    const p = lobby.players[socket.id];
    if (!p || p.dead) return;
    p.immuneUntil = 0;
    const inBuf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
    if (inBuf.byteLength < 12 || inBuf.byteLength > 60) return;

    const outBuf = Buffer.allocUnsafe(1 + inBuf.byteLength);
    outBuf.writeUInt8(p.slot, 0);
    inBuf.copy(outBuf, 1);
    socket.to(lobby.id).emit('b', outBuf);
  });

  // Compact player hit tuple: [targetSlot, damage, headshotFlag, kbx*100, kby*100, kbz*100]
  socket.on('h', (arr) => {
    if (!Array.isArray(arr) || arr.length < 3) return;
    const lobby = getPlayingLobby(socket);
    if (!lobby) return;
    const attacker = lobby.players[socket.id];
    const victim = lobby.slotMap.get(arr[0]);
    if (!attacker || !victim || victim.dead) return;
    attacker.immuneUntil = 0;
    if (Date.now() < (victim.immuneUntil || 0)) return;
    if (lobby.gameMode === 'base_defense' && attacker.team === victim.team) return; // No friendly fire

    const maxRange = (WEAPON_RANGES[attacker.weaponIdx || 0] || 48) + 4;
    const dist = Math.hypot(victim.x - attacker.x, victim.y - attacker.y, victim.z - attacker.z);
    if (dist > maxRange) return;

    const dmg = Math.min(110, Math.max(1, Number(arr[1]) || 15));
    const isHead = !!arr[2];
    const kb = arr.length >= 6 ? { x: arr[3] / 100, y: arr[4] / 100, z: arr[5] / 100 } : null;

    victim.hp = Math.max(0, victim.hp - dmg);
    victim.lastDamagedAt = Date.now();
    victim.lastAttackerId = attacker.id;
    if (isHead) attacker.score += 25;

    if (!victim.isBot) {
      io.to(victim.id).emit('dm', [
        victim.hp,
        isHead ? 1 : 0,
        kb ? Math.round(kb.x * 100) : 0,
        kb ? Math.round(kb.y * 100) : 0,
        kb ? Math.round(kb.z * 100) : 0
      ]);
    } else if (kb) {
      // Sub-stepped anti-tunneling collision on bot knockback so bots never get pushed through walls
      const pushed = moveServerWithCollision(lobby.map, victim.x, victim.y, victim.z, victim.x + kb.x * 2.6, victim.z + kb.z * 2.6, 0.55);
      victim.x = pushed.x;
      victim.z = pushed.z;
    }

    if (victim.hp <= 0) {
      handleKO(lobby, attacker, victim, isHead);
    } else {
      emitVitals(lobby, [victim, attacker]);
    }
  });

  // Base Core hit in 5v5 Base Defense: [targetTeam, damage]
  socket.on('bh', (arr) => {
    if (!Array.isArray(arr) || arr.length < 2) return;
    const lobby = getPlayingLobby(socket);
    if (!lobby || lobby.gameMode !== 'base_defense') return;
    const attacker = lobby.players[socket.id];
    if (!attacker || attacker.dead) return;
    attacker.immuneUntil = 0;
    const targetTeam = Number(arr[0]);
    const base = lobby.map.bases[targetTeam];
    if (!base || attacker.team === targetTeam) return;

    const maxRange = (WEAPON_RANGES[attacker.weaponIdx || 0] || 48) + 6;
    const dist = Math.hypot(base.x - attacker.x, (base.y + 2.5) - (attacker.y + 1.5), base.z - attacker.z);
    if (dist > maxRange) return;

    applyBaseDamage(lobby, attacker, targetTeam, arr[1]);
  });

  socket.on('fd', (dmg) => {
    const lobby = getPlayingLobby(socket);
    if (!lobby) return;
    const p = lobby.players[socket.id];
    if (!p || p.dead) return;
    const now = Date.now();
    if (now < (p.immuneUntil || 0)) return;
    p.hp = Math.max(0, p.hp - Math.min(80, Number(dmg) || 0));
    socket.emit('dm', [p.hp, 0, 0, 0, 0]);
    if (p.hp <= 0) {
      const recentAttacker = (p.lastAttackerId && (now - (p.lastDamagedAt || 0) < 4000))
        ? lobby.players[p.lastAttackerId] || null
        : null;
      handleKO(lobby, recentAttacker, p, false);
    } else {
      p.lastDamagedAt = now;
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
    const dx = p.x - chest.x;
    const dz = p.z - chest.z;
    const dLen = Math.hypot(dx, dz);
    const dropDist = dLen > 0.2 ? Math.max(0.5, dLen - 0.35) : 0;
    const dropX = dLen > 0.2 ? (chest.x + (dx / dLen) * dropDist) : p.x;
    const dropZ = dLen > 0.2 ? (chest.z + (dz / dLen) * dropDist) : p.z;
    spawnDroppedWeapon(lobby, weaponIdx, dropX, p.y, dropZ, true);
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

    // +50 HP Healing Heart pickup (only collectible if not at full HP)
    if (drop.weaponIdx === -1) {
      if (p.hp >= p.maxHp) return;
      removeDroppedWeapon(lobby, dropId);
      p.hp = Math.min(p.maxHp, p.hp + 50);
      socket.emit('he', p.hp);
      emitVitals(lobby, [p]);
      return;
    }

    if (!Array.isArray(p.inventory)) p.inventory = [0, 7];
    if (p.inventory.includes(drop.weaponIdx)) return;

    const bestOwnedRank = p.inventory.reduce((mx, w) => Math.max(mx, WEAPON_RARITY_RANK[w] || 0), WEAPON_RARITY_RANK[p.weaponIdx || 0] || 0);
    removeDroppedWeapon(lobby, dropId);
    p.inventory.push(drop.weaponIdx);
    // Only auto-equip if the new weapon's rarity is strictly higher than the best rarity already owned
    if ((WEAPON_RARITY_RANK[drop.weaponIdx] || 0) > bestOwnedRank) {
      p.weaponIdx = drop.weaponIdx;
      io.to(lobby.id).emit('wc', [p.slot, p.weaponIdx]);
    }

    socket.emit('we', [p.weaponIdx, p.inventory, drop.weaponIdx]);
  });

  socket.on('sw', (weaponIdx) => {
    const lobby = getPlayingLobby(socket);
    if (!lobby) return;
    const p = lobby.players[socket.id];
    if (!p || p.dead || !Array.isArray(p.inventory)) return;
    const idx = Number(weaponIdx);
    if (p.inventory.includes(idx) && p.weaponIdx !== idx) {
      p.weaponIdx = idx;
      io.to(lobby.id).emit('wc', [p.slot, p.weaponIdx]);
    }
  });

  socket.on('disconnect', () => {
    try { socket.leave('lobby_browser'); } catch (_) {}
    markPlayerDisconnected(socket);
    detachSocketAccount(socket);
    setTimeout(broadcastOnlineCount, 50);
  });

  socket.on('error', (err) => {
    console.error('[socket error]', err);
    removePlayerFromLobby(socket);
    detachSocketAccount(socket);
  });
});

// =========================================================
// SERVER TICK (~12 Hz): LOBBY TIMERS + BOT AI + DELTA SYNC
// =========================================================
const BOT_WEAPON_STATS = [
  { idx: 0, damage: 18, fireRate: 260, pellets: 1, burst: 1, range: 48, knockback: 0.58, speedMult: 1.00, isMelee: false },
  { idx: 1, damage: 13, fireRate: 175, pellets: 2, burst: 1, range: 44, knockback: 0.46, speedMult: 1.06, isMelee: false },
  { idx: 2, damage: 11, fireRate: 620, pellets: 5, burst: 1, range: 26, knockback: 1.48, speedMult: 0.96, isMelee: false },
  { idx: 3, damage: 10, fireRate: 92,  pellets: 1, burst: 1, range: 34, knockback: 0.30, speedMult: 1.20, isMelee: false },
  { idx: 4, damage: 52, fireRate: 920, pellets: 1, burst: 1, range: 92, knockback: 2.10, speedMult: 0.94, isMelee: false },
  { idx: 5, damage: 15, fireRate: 460, pellets: 1, burst: 3, range: 58, knockback: 0.44, speedMult: 1.02, isMelee: false },
  { idx: 6, damage: 34, fireRate: 430, pellets: 1, burst: 1, range: 78, knockback: 1.05, speedMult: 0.98, isMelee: false },
  { idx: 7, damage: 48, fireRate: 360, pellets: 1, burst: 1, range: 3.6, knockback: 1.15, speedMult: 1.30, isMelee: true  },
  { idx: 8, damage: 10, fireRate: 780, pellets: 8, burst: 1, range: 22, knockback: 2.00, speedMult: 0.95, isMelee: false },
  { idx: 9, damage: 22, fireRate: 220, pellets: 1, burst: 1, range: 46, knockback: 0.50, speedMult: 1.24, isMelee: false }
];

function pickBotContextualWeapon(inv, targetDist, isSprinting, shootingBase) {
  const list = Array.isArray(inv) && inv.length > 0 ? inv : [0, 7];
  if (isSprinting && !shootingBase) {
    if (list.includes(7)) return 7;
    if (list.includes(9)) return 9;
    if (list.includes(3)) return 3;
  }
  let bestW = list[0];
  let bestSc = -Infinity;
  for (const wIdx of list) {
    const w = BOT_WEAPON_STATS[wIdx] || BOT_WEAPON_STATS[0];
    if (shootingBase && w.isMelee) continue;
    let sc = WEAPON_POWER[wIdx] || 10;
    if (w.isMelee) {
      sc = targetDist <= 3.6 ? 120 : (targetDist <= 6.5 ? 25 : -999);
    } else if (targetDist > w.range) {
      sc -= 80 + (targetDist - w.range) * 2;
    } else if (wIdx === 8 || wIdx === 2) {
      sc += targetDist < 12 ? 42 : (targetDist < 18 ? 10 : -35);
    } else if (wIdx === 3 || wIdx === 1) {
      sc += targetDist < 22 ? 26 : -12;
    } else if (wIdx === 4 || wIdx === 6) {
      sc += (targetDist > 22 || shootingBase) ? 38 : (targetDist < 9 ? -22 : 8);
    } else if (wIdx === 5) {
      sc += (targetDist >= 12 && targetDist <= 46) ? 20 : 4;
    } else if (wIdx === 9) {
      sc += targetDist < 24 ? 12 : 0;
    }
    if (sc > bestSc) { bestSc = sc; bestW = wIdx; }
  }
  return bestW;
}

function getBotRampWaypoint(bot, goalX, goalY, goalZ, ramps) {
  if (goalY <= bot.y + 1.4 || !Array.isArray(ramps) || ramps.length === 0) {
    return { x: goalX, z: goalZ };
  }
  let bestRamp = null;
  let bestScore = Infinity;
  for (const r of ramps) {
    if (r.startY > bot.y + 1.4 || r.endY <= bot.y + 1.4) continue;
    const midX = (r.minX + r.maxX) * 0.5;
    const midZ = (r.minZ + r.maxZ) * 0.5;
    const dir = Math.sign(r.endVal - r.startVal) || 1;
    const entryX = r.axis === 'x' ? r.startVal : midX;
    const entryZ = r.axis === 'z' ? r.startVal : midZ;
    const exitX = r.axis === 'x' ? r.endVal : midX;
    const exitZ = r.axis === 'z' ? r.endVal : midZ;
    // Prioritize the ramp whose TOP exit actually lands on the goal's balcony!
    const sc = Math.hypot(goalX - exitX, goalZ - exitZ) * 2.2 + Math.hypot(entryX - bot.x, entryZ - bot.z) * 0.7;
    if (sc < bestScore) { bestScore = sc; bestRamp = { r, midX, midZ, dir, entryX, entryZ, exitX, exitZ }; }
  }
  if (!bestRamp) return { x: goalX, z: goalZ };
  const { r, midX, midZ, dir, entryX, entryZ, exitX, exitZ } = bestRamp;
  if (r.axis === 'z') {
    const insideWidth = bot.x >= r.minX + 0.35 && bot.x <= r.maxX - 0.35;
    const onRamp = insideWidth && bot.z >= r.minZ - 0.5 && bot.z <= r.maxZ + 0.5;
    const alignedAtMouth = Math.abs(bot.x - midX) < 1.1 && Math.abs(bot.z - (entryZ - dir * 1.4)) < 2.2;
    if (onRamp || alignedAtMouth) return { x: midX, z: exitZ + dir * 1.6 };
    return { x: midX, z: entryZ - dir * 2.2 };
  } else {
    const insideWidth = bot.z >= r.minZ + 0.35 && bot.z <= r.maxZ - 0.35;
    const onRamp = insideWidth && bot.x >= r.minX - 0.5 && bot.x <= r.maxX + 0.5;
    const alignedAtMouth = Math.abs(bot.z - midZ) < 1.1 && Math.abs(bot.x - (entryX - dir * 1.4)) < 2.2;
    if (onRamp || alignedAtMouth) return { x: exitX + dir * 1.6, z: midZ };
    return { x: entryX - dir * 2.2, z: midZ };
  }
}

function botOpenChestIfNear(lobby, bot, now) {
  for (const chest of lobby.chests) {
    if (now < chest.openUntil) continue;
    if (Math.hypot(bot.x - chest.x, bot.y - chest.y, bot.z - chest.z) < 3.6) {
      chest.openUntil = now + 18000;
      io.to(lobby.id).emit('co', [chest.id, chest.openUntil]);
      const weaponIdx = rollChestWeapon(chest.highTier);
      const dx = bot.x - chest.x;
      const dz = bot.z - chest.z;
      const dLen = Math.hypot(dx, dz);
      const dropDist = dLen > 0.2 ? Math.max(0.5, dLen - 0.35) : 0;
      const dropX = dLen > 0.2 ? (chest.x + (dx / dLen) * dropDist) : bot.x;
      const dropZ = dLen > 0.2 ? (chest.z + (dz / dLen) * dropDist) : bot.z;
      spawnDroppedWeapon(lobby, weaponIdx, dropX, bot.y, dropZ, true);
      return true;
    }
  }
  return false;
}

const serverTickInterval = setInterval(() => {
  const now = Date.now();
  const botStep = 0.24 * (TICK_MS / 50);

  for (const lobby of Array.from(lobbies.values())) {
    try {
    if (lobby.status === 'ended') {
      if (getHumanPlayers(lobby).length === 0) deleteLobby(lobby.id);
      continue;
    }

    if (lobby.status === 'waiting') {
      const humans = getHumanPlayers(lobby);
      if (humans.length === 0) {
        deleteLobby(lobby.id);
        continue;
      }
      if (humans.length >= lobby.minPlayers && lobby.countdownEndsAt !== null && now >= lobby.countdownEndsAt) {
        startLobbyMatch(lobby);
      }
      continue;
    }

    if (!lobby.suddenDeath && lobby.roundEndsAt && now >= lobby.roundEndsAt) {
      if (lobby.gameMode === 'base_defense' && lobby.baseHp[0] === lobby.baseHp[1]) {
        // Trigger Sudden Death Overtime: no timer, no respawns!
        lobby.suddenDeath = true;
        lobby.roundEndsAt = 0;
        // Revive any currently-dead players at overtime start so both teams enter Sudden Death alive
        for (const p of Object.values(lobby.players)) {
          if (!p.dead) continue;
          const sp = pickFurthestSpawn(lobby, p);
          p.x = sp.x; p.y = sp.y; p.z = sp.z;
          p.hp = p.maxHp; p.dead = false; p.crouching = false;
          p.lastDamagedAt = 0; p.lastAttackerId = null;
          p.weaponIdx = 0; p.inventory = [0, 7];
          io.to(lobby.id).emit('rp', [p.slot, p.x, p.y, p.z, p.hp]);
        }
        io.to(lobby.id).emit('sd', 1);
      } else {
        endLobbyRound(lobby);
        continue;
      }
    }

    const list = Object.values(lobby.players);
    const roamLim = lobby.map.halfSize - 6;

    // Small passive heals over time for any player/bot out of combat for 3.5s
    const healedList = [];
    for (const p of list) {
      if (p.dead || p.hp >= p.maxHp) continue;
      if (now - (p.lastDamagedAt || 0) >= 3500 && now - (p._lastHealAt || 0) >= 750) {
        p.hp = Math.min(p.maxHp, p.hp + 2);
        p._lastHealAt = now;
        healedList.push(p);
      }
    }
    if (healedList.length > 0) emitVitals(lobby, healedList);

    // Expire old dropped weapons
    for (const dropId of Object.keys(lobby.droppedWeapons)) {
      const d = lobby.droppedWeapons[dropId];
      const ttl = d.weaponIdx === 0 ? 25000 : 60000;
      if (now - d.createdAt > ttl) removeDroppedWeapon(lobby, dropId);
    }

    for (const bot of list) {
      if (!bot.isBot || bot.dead) continue;

      const botEye = { x: bot.x, y: bot.y + 1.4, z: bot.z };
      const BOT_FOV_COS = Math.cos(65 * Math.PI / 180); // 130° realistic vision cone
      const botFwdX = Math.sin(bot.yaw);
      const botFwdZ = Math.cos(bot.yaw);
      const recentlyHit = (now - (bot.lastDamagedAt || 0)) < 2500;
      const isBaseMode = lobby.gameMode === 'base_defense';
      const isAscendMode = lobby.gameMode === 'ascend';
      const ownBase = isBaseMode ? lobby.map.bases[bot.team] : null;
      const enemyTeam = isBaseMode ? (1 - bot.team) : null;
      const enemyBase = isBaseMode ? lobby.map.bases[enemyTeam] : null;
      const botWIdx = bot.weaponIdx || 0;
      const botWPow = WEAPON_POWER[botWIdx] || 10;
      const isSniperBot = (botWIdx === 4 || botWIdx === 6);
      const maxSight = isBaseMode ? (isSniperBot ? 74 : 64) : (isSniperBot ? 58 : 44);

      // Dynamic 5v5 tactical awareness: detect own-base attacks/threats & enemy-base openings
      let enemiesNearOwnBase = 0;
      let enemiesNearEnemyBase = 0;
      let baseThreat = null;
      let bestThreatD = Infinity;
      if (isBaseMode && ownBase && enemyBase) {
        const alert = lobby.baseAlert && lobby.baseAlert[bot.team];
        if (alert && (now - alert.at) < 8000) {
          const alertAttacker = list.find(o => o.id === alert.attackerId && !o.dead && o.team !== bot.team);
          if (alertAttacker) {
            baseThreat = alertAttacker;
            bestThreatD = Math.hypot(alertAttacker.x - ownBase.x, alertAttacker.z - ownBase.z);
            enemiesNearOwnBase++;
          }
        }
        for (const o of list) {
          if (o.dead || o.team === bot.team) continue;
          const dToOwn = Math.hypot(o.x - ownBase.x, o.z - ownBase.z);
          if (dToOwn < 48) {
            enemiesNearOwnBase++;
            if (!baseThreat || dToOwn < bestThreatD) { baseThreat = o; bestThreatD = dToOwn; }
          }
          if (Math.hypot(o.x - enemyBase.x, o.z - enemyBase.z) < 38) enemiesNearEnemyBase++;
        }
      }
      const dOwnBase = ownBase ? Math.hypot(bot.x - ownBase.x, bot.z - ownBase.z) : Infinity;
      const activeAlert = isBaseMode && lobby.baseAlert && lobby.baseAlert[bot.team] && (now - lobby.baseAlert[bot.team].at) < 8000;
      const baseUnderAttack = isBaseMode && !!baseThreat;
      // When the base is actively being shot, rally ALL defenders + nearby teammates (<85m) to hunt down the shooter!
      const rallyDefend = baseUnderAttack && (activeAlert ? (dOwnBase < 85 || (bot.slot % 5) >= 2) : (dOwnBase < 58 || (bot.slot % 5) >= 3));
      const hasOpening = isBaseMode && !baseUnderAttack && enemiesNearEnemyBase <= 1;
      const isAttacker = isBaseMode && !rallyDefend && (((bot.slot % 5) < 4) || hasOpening);

      // 1) Smart threat-priority enemy targeting (multi-point chest+head LOS so balcony railings never blind bots!)
      let bestTarget = null;
      let bestTargetDist = maxSight;
      let bestScore = -Infinity;
      let bestTargetAimY = 1.3;
      let bestTargetHeadOnly = false;
      const lastAttackerObj = recentlyHit && bot.lastAttackerId ? list.find(o => o.id === bot.lastAttackerId && !o.dead && (!isBaseMode || o.team !== bot.team)) : null;
      for (const other of list) {
        if (other.id === bot.id || other.dead) continue;
        if (isBaseMode && other.team === bot.team) continue;
        const dx = other.x - bot.x;
        const dz = other.z - bot.z;
        const d = Math.hypot(dx, other.y - bot.y, dz);
        const isBaseAttacker = baseThreat && other.id === baseThreat.id;
        const effSight = isBaseAttacker ? Math.max(maxSight, 76) : maxSight;
        if (d >= effSight) continue;

        const hDist = Math.hypot(dx, dz);
        if (hDist > 12 && !recentlyHit && !(rallyDefend && isBaseAttacker)) {
          const fovDot = (dx * botFwdX + dz * botFwdZ) / hDist;
          if (fovDot < BOT_FOV_COS) continue;
        }
        const chestY = other.crouching ? 0.78 : 1.3;
        const headY = other.crouching ? 1.32 : 1.68;
        let visibleAimY = null;
        let headOnly = false;
        if (raycastServerWorld(lobby.map, botEye, { x: other.x, y: other.y + chestY, z: other.z }) === null) {
          visibleAimY = chestY;
        } else if (raycastServerWorld(lobby.map, botEye, { x: other.x, y: other.y + headY, z: other.z }) === null) {
          visibleAimY = headY;
          headOnly = true;
        }
        if (visibleAimY === null) continue;

        // Threat scoring: closer + low HP + actively attacking own base = top priority
        let score = (effSight + 4 - d) + (100 - other.hp) * 0.45;
        if (isBaseAttacker) {
          score += 95;
        } else if (ownBase) {
          const dToOwnBase = Math.hypot(other.x - ownBase.x, other.z - ownBase.z);
          if (dToOwnBase < 48) score += 55;
        }
        if (lastAttackerObj && other.id === lastAttackerObj.id) score += 35;
        if (score > bestScore) {
          bestScore = score;
          bestTarget = other;
          bestTargetDist = d;
          bestTargetAimY = visibleAimY;
          bestTargetHeadOnly = headOnly;
        }
      }

      // Check if enemy Base Core is visible & in range for Base Defense bots
      let canShootEnemyBase = false;
      let baseTargetPt = null;
      let dEnemyBase = Infinity;
      if (enemyBase) {
        baseTargetPt = { x: enemyBase.x, y: enemyBase.y + 2.6, z: enemyBase.z };
        dEnemyBase = Math.hypot(baseTargetPt.x - bot.x, baseTargetPt.y - botEye.y, baseTargetPt.z - bot.z);
        if (dEnemyBase < (isSniperBot ? 68 : 54) && raycastServerWorld(lobby.map, botEye, baseTargetPt) === null) {
          canShootEnemyBase = true;
        }
      }

      // 2) Human-like tactical movement (smooth turning, reaction delay, organic strafing, cover retreat, short-term memory)
      let desiredYaw = bot.yaw;
      let moveAngle = bot.yaw;
      let shouldMove = true;
      let moveScale = 1.0;

      // Helper: step bot.yaw smoothly like a human turning a mouse
      const turnToward = (targetAng, maxStep) => {
        const diff = wrapAngle(targetAng - bot.yaw);
        if (Math.abs(diff) <= maxStep) bot.yaw = targetAng;
        else bot.yaw = wrapAngle(bot.yaw + Math.sign(diff) * maxStep);
      };

      // Update human reaction timer when acquiring a new enemy
      if (bestTarget) {
        if (bot.aiTargetId !== bestTarget.id) {
          bot.aiTargetId = bestTarget.id;
          bot.aiReactUntil = now + (isBaseMode ? (110 + Math.random() * 90) : (210 + Math.random() * 160));
        }
        bot.aiLastSeen = { x: bestTarget.x, y: bestTarget.y, z: bestTarget.z, at: now };
      } else if (bot.aiTargetId && (!bot.aiLastSeen || now - bot.aiLastSeen.at > 2600)) {
        bot.aiTargetId = null;
      }

      // Organic per-bot strafe cadence instead of synchronized clock flips
      if (!bot.aiStrafeUntil || now > bot.aiStrafeUntil) {
        bot.aiStrafeDir = Math.random() < 0.5 ? 1 : -1;
        bot.aiStrafeUntil = now + 650 + Math.random() * 1150;
      }

      const lowHp = bot.hp < 28;

      // Dynamic contextual weapon switching (knife to sprint/melee, shotgun up close, sniper/rifle at range)
      if (!Array.isArray(bot.inventory)) bot.inventory = [0, 7];
      const engageDist = canShootEnemyBase && !bestTarget ? dEnemyBase : (bestTarget ? bestTargetDist : 99);
      const sprintingFar = !bestTarget && !canShootEnemyBase && Math.hypot((bot.targetX || 0) - bot.x, (bot.targetZ || 0) - bot.z) > 16;
      if (!bot.aiNextSwitchAt || now >= bot.aiNextSwitchAt) {
        const idealW = pickBotContextualWeapon(bot.inventory, engageDist, sprintingFar, canShootEnemyBase && !bestTarget);
        if (idealW !== bot.weaponIdx) {
          bot.weaponIdx = idealW;
          bot.aiNextSwitchAt = now + 750;
          io.to(lobby.id).emit('wc', [bot.slot, bot.weaponIdx]);
        }
      }
      const activeW = BOT_WEAPON_STATS[bot.weaponIdx || 0] || BOT_WEAPON_STATS[0];
      const isMeleeBot = !!activeW.isMelee;
      const isShotgunBot = (bot.weaponIdx === 2 || bot.weaponIdx === 8);
      const isSmgBot = (bot.weaponIdx === 3 || bot.weaponIdx === 1);
      const isLongBot = (bot.weaponIdx === 4 || bot.weaponIdx === 6);

      if (isBaseMode && canShootEnemyBase && !isMeleeBot && !rallyDefend && (isAttacker ? (!bestTarget || bestTargetDist > 14) : (!bestTarget || bestTargetDist > 20))) {
        const coreAng = Math.atan2(enemyBase.x - bot.x, enemyBase.z - bot.z);
        desiredYaw = coreAng;
        turnToward(desiredYaw, 0.72);
        moveAngle = dEnemyBase > (isShotgunBot ? 14 : 24) ? coreAng : (coreAng + bot.aiStrafeDir * (Math.PI / 2));
        moveScale = dEnemyBase > 24 ? 1.05 : 0.55;
        bot.crouching = false;
      } else if (bestTarget) {
        const toAng = Math.atan2(bestTarget.x - bot.x, bestTarget.z - bot.z);
        desiredYaw = toAng;
        turnToward(desiredYaw, isBaseMode ? 0.78 : 0.54);
        const targetAbove = bestTarget.y > bot.y + 1.8;
        if (isMeleeBot) {
          moveAngle = toAng + bot.aiStrafeDir * 0.14;
          moveScale = 1.05;
          bot.crouching = false;
        } else if (targetAbove && bestTargetDist < 13) {
          // Back up slightly to keep a clear upward firing angle instead of walking under the balcony
          moveAngle = toAng + Math.PI + bot.aiStrafeDir * 0.55;
          moveScale = 0.88;
          bot.crouching = false;
        } else if (lowHp && !rallyDefend && bestTargetDist < 24) {
          // Backpedal / disengage when low HP
          moveAngle = toAng + Math.PI + bot.aiStrafeDir * 0.45;
          moveScale = 0.94;
          bot.crouching = false;
        } else if (isShotgunBot && bestTargetDist > 10) {
          moveAngle = toAng + bot.aiStrafeDir * 0.32;
          moveScale = 1.02;
          bot.crouching = false;
        } else if (isLongBot && bestTargetDist < 15) {
          moveAngle = toAng + Math.PI + bot.aiStrafeDir * 0.42;
          moveScale = 0.88;
          bot.crouching = false;
        } else if (isSmgBot && bestTargetDist < 18) {
          moveAngle = toAng + bot.aiStrafeDir * (Math.PI * 0.52);
          moveScale = 1.0;
          bot.crouching = false;
        } else if (bestTargetDist < 10) {
          moveAngle = toAng + bot.aiStrafeDir * (Math.PI * 0.68);
          moveScale = 0.92;
          bot.crouching = false;
        } else if (bestTargetDist < 26) {
          moveAngle = toAng + bot.aiStrafeDir * (Math.PI * 0.48);
          moveScale = 0.84;
          if (!bot.aiCrouchUntil || now > bot.aiCrouchUntil) {
            bot.crouching = Math.random() < (isLongBot ? 0.42 : 0.22);
            bot.aiCrouchUntil = now + 800 + Math.random() * 1000;
          }
          if (bot.crouching) moveScale = 0.50;
        } else {
          moveAngle = toAng + bot.aiStrafeDir * 0.22;
          bot.crouching = false;
        }
      } else {
        bot.crouching = false;
        const allowLoot = now >= (bot.aiIgnoreLootUntil || 0);
        // Seek best dropped weapon BETTER than current gun (climbing ramps if on upper floor)
        let lootDrop = null;
        let bestLootScore = -Infinity;
        if (!Array.isArray(bot.inventory)) bot.inventory = [0];
        if (allowLoot && !rallyDefend) {
          for (const dropId of Object.keys(lobby.droppedWeapons)) {
            const d = lobby.droppedWeapons[dropId];
            if (d.weaponIdx === -1) {
              if (bot.hp < bot.maxHp * 0.85) {
                const dist3 = Math.hypot(d.x - bot.x, d.y - bot.y, d.z - bot.z);
                if (dist3 < 20) {
                  const sc = (bot.maxHp - bot.hp) * 1.6 - dist3;
                  if (sc > bestLootScore) { bestLootScore = sc; lootDrop = d; }
                }
              }
              continue;
            }
            const pow = WEAPON_POWER[d.weaponIdx] || 0;
            if (d.weaponIdx !== 0 && d.weaponIdx !== 7 && !bot.inventory.includes(d.weaponIdx) && pow > botWPow) {
              const dist3 = Math.hypot(d.x - bot.x, d.y - bot.y, d.z - bot.z);
              if (dist3 < (isBaseMode ? 18 : 30)) {
                const sc = pow * 1.4 - dist3;
                if (sc > bestLootScore) { bestLootScore = sc; lootDrop = d; }
              }
            }
          }
        }

        // If carrying weak/basic weapon, seek nearby ready chest without pulling off the base push
        let targetChest = null;
        if (allowLoot && !lootDrop && botWPow < (isBaseMode ? 22 : 55) && (!isBaseMode || (!rallyDefend && dEnemyBase > 34))) {
          let bestChestSc = -Infinity;
          for (const ch of lobby.chests) {
            if (now < ch.openUntil) continue;
            const dist3 = Math.hypot(ch.x - bot.x, ch.y - bot.y, ch.z - bot.z);
            if (dist3 > (isBaseMode ? 20 : 48)) continue;
            const sc = (ch.highTier ? 32 : 8) - dist3;
            if (sc > bestChestSc) { bestChestSc = sc; targetChest = ch; }
          }
        }

        if (rallyDefend && baseThreat) {
          // Immediately route (including climbing ramps/balconies!) to intercept the base attacker!
          const wp = getBotRampWaypoint(bot, baseThreat.x, baseThreat.y, baseThreat.z, lobby.map.ramps);
          bot.targetX = wp.x;
          bot.targetZ = wp.z;
          bot.aiPauseUntil = 0;
        } else if (lastAttackerObj) {
          // Under fire from unseen/elevated enemy: actively pursue & climb ramps to counter-attack!
          const wp = getBotRampWaypoint(bot, lastAttackerObj.x, lastAttackerObj.y, lastAttackerObj.z, lobby.map.ramps);
          bot.targetX = wp.x;
          bot.targetZ = wp.z;
          bot.aiPauseUntil = 0;
        } else if (lootDrop && (!isAttacker || dEnemyBase > 30)) {
          const wp = getBotRampWaypoint(bot, lootDrop.x, lootDrop.y, lootDrop.z, lobby.map.ramps);
          bot.targetX = wp.x;
          bot.targetZ = wp.z;
          bot.aiPauseUntil = 0;
        } else if (targetChest && (!isAttacker || (bot.slot % 4) === 0)) {
          const wp = getBotRampWaypoint(bot, targetChest.x, targetChest.y, targetChest.z, lobby.map.ramps);
          bot.targetX = wp.x;
          bot.targetZ = wp.z;
          bot.aiPauseUntil = 0;
        } else if (!isAttacker && !lowHp && bot.aiLastSeen && now - bot.aiLastSeen.at < 3000 && Math.hypot(bot.aiLastSeen.x - bot.x, bot.aiLastSeen.z - bot.z) > 3.2) {
          const wp = getBotRampWaypoint(bot, bot.aiLastSeen.x, bot.aiLastSeen.y || 0, bot.aiLastSeen.z, lobby.map.ramps);
          bot.targetX = wp.x;
          bot.targetZ = wp.z;
          bot.aiPauseUntil = 0;
        } else {
          const attackerWrongWay = isBaseMode && isAttacker && enemyBase && !isSniperBot && Math.abs(bot.z - enemyBase.z) > 20 &&
            ((bot.team === 0 && bot.targetZ < bot.z - 2) || (bot.team === 1 && bot.targetZ > bot.z + 2));
          if (attackerWrongWay || Math.hypot(bot.targetX - bot.x, bot.targetZ - bot.z) < 3.5 || Math.random() < 0.015) {
            if (!isBaseMode && (!bot.aiPauseUntil || now > bot.aiPauseUntil + 2500) && Math.random() < 0.35) {
              bot.aiPauseUntil = now + 350 + Math.random() * 550;
              bot.aiScanYaw = wrapAngle(bot.yaw + (Math.random() - 0.5) * 1.4);
            }
            if (isBaseMode && isAttacker && enemyBase && (isSniperBot || (bot.slot % 4) === 2) && bot.y < 4.5 && lobby.map.ramps.length > 0 && Math.abs(bot.z - enemyBase.z) < 42) {
              // High-ground attackers climb enemy-side balconies for elevated angles on the Base Core!
              const wp = getBotRampWaypoint(bot, enemyBase.x, 5.2, enemyBase.z + (bot.team === 0 ? -24 : 24), lobby.map.ramps);
              bot.targetX = wp.x;
              bot.targetZ = wp.z;
            } else if (isBaseMode && isAttacker && enemyBase) {
              // Push down open inner lanes (-14, 0, +14) away from corner hiding spots straight toward enemy Base Core
              const lane = ((bot.slot % 3) - 1) * 14;
              const zStep = 26;
              const zProgress = bot.team === 0 ? Math.min(enemyBase.z - 14, bot.z + zStep) : Math.max(enemyBase.z + 14, bot.z - zStep);
              const nearEnemyBase = Math.abs(bot.z - enemyBase.z) < 30;
              bot.targetX = nearEnemyBase ? (enemyBase.x + (Math.random() - 0.5) * 14) : (lane + (Math.random() - 0.5) * 4);
              bot.targetZ = nearEnemyBase ? (enemyBase.z + (bot.team === 0 ? -15 : 15)) : zProgress;
            } else if (isBaseMode && ownBase) {
              // Dedicated base defender patrols high-ground / forward sightlines watching both ground & balconies
              if ((bot.slot % 5) === 4 && bot.y < 4.5 && lobby.map.ramps.length > 0 && Math.random() < 0.65) {
                const wp = getBotRampWaypoint(bot, ownBase.x, 5.2, ownBase.z + (bot.team === 0 ? 22 : -22), lobby.map.ramps);
                bot.targetX = wp.x;
                bot.targetZ = wp.z;
              } else {
                bot.targetX = ownBase.x + (Math.random() - 0.5) * 20;
                bot.targetZ = ownBase.z + (bot.team === 0 ? 18 : -18) + (Math.random() - 0.5) * 10;
              }
            } else {
              bot.targetX = (Math.random() - 0.5) * (roamLim * 1.7);
              bot.targetZ = (Math.random() - 0.5) * (roamLim * 1.7);
            }
          }
        }

        if (bot.aiDetourUntil && now < bot.aiDetourUntil) {
          // Actively steering around a wall/corner (e.g. hiding spot doorway)
          moveAngle = bot.aiDetourAngle;
          turnToward(moveAngle, 0.55);
        } else if (bot.aiPauseUntil && now < bot.aiPauseUntil) {
          shouldMove = false;
          turnToward(bot.aiScanYaw || bot.yaw, 0.28);
        } else {
          moveAngle = Math.atan2(bot.targetX - bot.x, bot.targetZ - bot.z);
          turnToward(moveAngle, 0.46);
        }
      }

      if (shouldMove) {
        const wSpdMult = activeW.speedMult || 1.0;
        const modeStepMult = (isBaseMode ? (rallyDefend ? 1.40 : (isAttacker ? 1.26 : 1.14)) : 1.0) * wSpdMult;
        const step = botStep * modeStepMult * moveScale;
        const rawNx = bot.x + Math.sin(moveAngle) * step;
        const rawNz = bot.z + Math.cos(moveAngle) * step;
        const resolved = resolveServerHorizontalCollision(lobby.map, rawNx, bot.y, rawNz, 0.55);
        const onAnyRamp = lobby.map.ramps.some(r => bot.x >= r.minX && bot.x <= r.maxX && bot.z >= r.minZ && bot.z <= r.maxZ);
        if (Math.hypot(resolved.x - bot.x, resolved.z - bot.z) < step * 0.45 && !onAnyRamp) {
          // Probe open side directions to smoothly walk around walls & hiding-spot corners
          const pref = bot.aiDetourSide || ((bot.slot % 2 === 0) ? 1 : -1);
          const offsets = [pref * 1.45, -pref * 1.45, pref * 2.15, -pref * 2.15, Math.PI];
          let bestAng = moveAngle + pref * 1.5;
          let bestClear = -1;
          for (const off of offsets) {
            const ang = moveAngle + off;
            const probe = resolveServerHorizontalCollision(lobby.map, bot.x + Math.sin(ang) * 2.2, bot.y, bot.z + Math.cos(ang) * 2.2, 0.55);
            const clear = Math.hypot(probe.x - bot.x, probe.z - bot.z);
            if (clear > bestClear) {
              bestClear = clear;
              bestAng = ang;
              if (clear > 1.7) break;
            }
          }
          bot.aiDetourAngle = bestAng;
          bot.aiDetourUntil = now + 900;
          bot.aiDetourSide = Math.sin(bestAng - moveAngle) >= 0 ? 1 : -1;
          bot.targetX = Math.max(-roamLim, Math.min(roamLim, bot.x + Math.sin(bestAng) * 8));
          bot.targetZ = Math.max(-roamLim, Math.min(roamLim, bot.z + Math.cos(bestAng) * 8));
        }
        bot.x = resolved.x;
        bot.z = resolved.z;

        // Anti-corner-camp watchdog: if bot makes <1.8m net progress in 1.1s, break out toward open center lane
        if (!bot.aiProgAt) { bot.aiProgAt = now; bot.aiProgX = bot.x; bot.aiProgZ = bot.z; }
        else if (now - bot.aiProgAt > 1100) {
          if (Math.hypot(bot.x - bot.aiProgX, bot.z - bot.aiProgZ) < 1.8 && !canShootEnemyBase && !bestTarget && !onAnyRamp) {
            const escapeZ = isBaseMode && enemyBase ? (bot.z + Math.sign(enemyBase.z - bot.z) * 14) : 0;
            const escAng = Math.atan2(0 - bot.x, escapeZ - bot.z);
            bot.aiDetourAngle = escAng;
            bot.aiDetourUntil = now + 1150;
            bot.aiIgnoreLootUntil = now + 4500;
            bot.targetX = 0;
            bot.targetZ = Math.max(-roamLim, Math.min(roamLim, escapeZ));
          }
          bot.aiProgAt = now;
          bot.aiProgX = bot.x;
          bot.aiProgZ = bot.z;
        }
        const groundY = getServerGroundHeight(lobby.map, bot.x, bot.y + 0.5, bot.z);
        if (isAscendMode) {
          // Ascend bots fly freely using neon foot propulsion toward elevated targets/chests/platforms
          let desiredY = groundY;
          if (bestTarget) desiredY = Math.max(groundY, Math.min(31, bestTarget.y + 1.2));
          else {
            if (!bot.aiFlyUntil || now > bot.aiFlyUntil) {
              bot.aiCruiseY = Math.random() < 0.72 ? (8 + Math.random() * 21) : 0;
              bot.aiFlyUntil = now + 2600 + Math.random() * 2400;
            }
            desiredY = Math.max(groundY, bot.aiCruiseY || 0);
          }
          const dy = desiredY - bot.y;
          bot.y = Math.max(groundY, Math.min(32, bot.y + Math.max(-0.55, Math.min(0.65, dy * 0.22))));
        } else {
          bot.y = groundY;
        }
      }

      // Open ready chests on touch & auto-equip best collected weapon
      botOpenChestIfNear(lobby, bot, now);
      for (const dropId of Object.keys(lobby.droppedWeapons)) {
        const d = lobby.droppedWeapons[dropId];
        if (!Array.isArray(bot.inventory)) bot.inventory = [0, 7];
        if (Math.hypot(bot.x - d.x, bot.y - d.y, bot.z - d.z) >= 2.4) continue;
        if (d.weaponIdx === -1) {
          if (bot.hp < bot.maxHp) {
            bot.hp = Math.min(bot.maxHp, bot.hp + 50);
            removeDroppedWeapon(lobby, dropId);
            emitVitals(lobby, [bot]);
            break;
          }
          continue;
        }
        if (d.weaponIdx !== 0 && d.weaponIdx !== 7 && !bot.inventory.includes(d.weaponIdx)) {
          bot.inventory.push(d.weaponIdx);
          const nextW = pickBestWeapon(bot.inventory);
          if (nextW !== bot.weaponIdx) {
            bot.weaponIdx = nextW;
            io.to(lobby.id).emit('wc', [bot.slot, bot.weaponIdx]);
          }
          removeDroppedWeapon(lobby, dropId);
          break;
        }
      }

      // 3) Smart Weapon-Specific Firing: authentic cadence, multi-beam/burst/melee patterns & damage
      const prioritizeBase = isBaseMode && canShootEnemyBase && !isMeleeBot && dEnemyBase <= activeW.range + 4 && !rallyDefend && (isAttacker ? (!bestTarget || bestTargetDist > 14) : (!bestTarget || bestTargetDist > 20));
      const aimAligned = Math.abs(wrapAngle(desiredYaw - bot.yaw)) < (isMeleeBot ? 0.72 : 0.42);
      const wCdMult = isBaseMode ? 1.15 : 1.55;
      const baseShotCd = Math.max(200, (activeW.fireRate || 280) * (isBaseMode ? 1.15 : 1.65) + Math.random() * 140);
      const playerShotCd = Math.max(170, (activeW.fireRate || 280) * wCdMult + Math.random() * (isSmgBot ? 90 : 220));

      if (prioritizeBase && aimAligned && now - bot.lastShot > baseShotCd) {
        bot.lastShot = now;
        bot.immuneUntil = 0;
        const beamCnt = Math.min(5, activeW.pellets || activeW.burst || 1);
        const ends = [];
        for (let bi = 0; bi < beamCnt; bi++) {
          const sp = beamCnt > 1 ? 0.55 : 0.1;
          ends.push({ x: baseTargetPt.x + (Math.random() - 0.5) * sp, y: baseTargetPt.y + (Math.random() - 0.5) * sp, z: baseTargetPt.z + (Math.random() - 0.5) * sp });
        }
        io.to(lobby.id).emit('b', packBeamBuffer(bot.slot, botEye, ends));
        const wBaseDmg = Math.min(55, Math.round((activeW.damage || 18) * (activeW.pellets ? Math.min(3.2, activeW.pellets * 0.55) : (activeW.burst ? 1.8 : 1.15))));
        applyBaseDamage(lobby, bot, enemyTeam, Math.max(14, wBaseDmg));
      } else if (bestTarget && now >= (bestTarget.immuneUntil || 0) && aimAligned && bestTargetDist <= activeW.range + 1.5 && now >= (bot.aiReactUntil || 0) && now - bot.lastShot > playerShotCd) {
        bot.lastShot = now;
        bot.immuneUntil = 0;
        let actualHit = false;
        let headshot = false;
        let dmg = 16;
        if (isMeleeBot) {
          actualHit = true;
          dmg = 42;
        } else {
          const crouchPenalty = bestTarget.crouching ? 0.72 : 1.0;
          const targetAirborne = !isBaseMode && isAscendMode && (bestTarget.y > 1.2);
          const movePenalty = isBaseMode ? 1.0 : (targetAirborne ? 0.78 : 0.92);
          const wAccBonus = isLongBot ? 1.12 : (isShotgunBot ? 1.15 : (isSmgBot ? 0.88 : 1.0));
          const baseAcc = isBaseMode
            ? (bestTargetDist < 18 ? 0.78 : (bestTargetDist < 34 ? 0.60 : 0.42))
            : (bestTargetDist < 14 ? 0.54 : (bestTargetDist < 26 ? 0.36 : 0.21));
          const didHit = Math.random() < Math.min(0.92, baseAcc * wAccBonus * crouchPenalty * movePenalty);
          const pelletCount = activeW.pellets || 1;
          const burstCount = activeW.burst || 1;
          const visualBeams = Math.min(8, Math.max(pelletCount, burstCount));

          const from = botEye;
          const ends = [];
          actualHit = didHit;
          for (let bi = 0; bi < visualBeams; bi++) {
            const isPrimary = bi === 0;
            const spread = (isPrimary && didHit)
              ? (isBaseMode ? 0.14 : 0.18)
              : (isShotgunBot ? 1.85 : (isBaseMode ? 1.55 : 1.90));
            let to = {
              x: bestTarget.x + (Math.random() - 0.5) * spread,
              y: bestTarget.y + bestTargetAimY + (Math.random() - 0.5) * ((isPrimary && didHit) ? 0.18 : (isShotgunBot ? 1.1 : 0.70)),
              z: bestTarget.z + (Math.random() - 0.5) * spread
            };
            const wallHit = raycastServerWorld(lobby.map, from, to);
            if (wallHit) {
              to = { x: wallHit.x, y: wallHit.y, z: wallHit.z };
              if (isPrimary) actualHit = false;
            }
            ends.push(to);
          }
          io.to(lobby.id).emit('b', packBeamBuffer(bot.slot, from, ends));

          if (actualHit && now >= (bestTarget.immuneUntil || 0)) {
            const headChance = isBaseMode
              ? (bestTargetHeadOnly ? 0.38 : (isLongBot ? 0.28 : (bestTarget.crouching ? 0.12 : 0.22)))
              : (isLongBot ? 0.20 : (bestTarget.crouching ? 0.08 : 0.15));
            headshot = Math.random() < headChance;
            dmg = Math.round((activeW.damage || 18) * (isBaseMode ? 0.85 : 0.72));
            if (isShotgunBot) {
              const pelletsLanded = Math.max(1, Math.round(pelletCount * (bestTargetDist < 10 ? 0.55 : 0.32)));
              dmg = Math.round(pelletsLanded * (activeW.damage || 10) * 0.75);
            } else if (burstCount > 1) {
              dmg = Math.round((activeW.damage || 15) * (bestTargetDist < 20 ? 1.9 : 1.35));
            }
            if (headshot) dmg = Math.round(dmg * 1.55);
            dmg = Math.max(8, Math.min(82, dmg));
          }
        }

        if (actualHit && now >= (bestTarget.immuneUntil || 0)) {
          bestTarget.hp = Math.max(0, bestTarget.hp - dmg);
          bestTarget.lastDamagedAt = now;
          bestTarget.lastAttackerId = bot.id;
          if (headshot) bot.score += 25;

          const kbMag = (activeW.knockback || 0.7) * 1.1;
          const len = Math.max(0.1, Math.hypot(bestTarget.x - bot.x, bestTarget.z - bot.z));
          const kb = { x: (bestTarget.x - bot.x) / len * kbMag, y: Math.min(0.45, 0.22 + kbMag * 0.1), z: (bestTarget.z - bot.z) / len * kbMag };

          if (!bestTarget.isBot) {
            io.to(bestTarget.id).emit('dm', [
              bestTarget.hp,
              headshot ? 1 : 0,
              Math.round(kb.x * 100),
              Math.round(kb.y * 100),
              Math.round(kb.z * 100)
            ]);
          } else {
            const pushed = moveServerWithCollision(lobby.map, bestTarget.x, bestTarget.y, bestTarget.z, bestTarget.x + kb.x * 2.2, bestTarget.z + kb.z * 2.2, 0.55);
            bestTarget.x = pushed.x;
            bestTarget.z = pushed.z;
          }

          if (bestTarget.hp <= 0) {
            handleKO(lobby, bot, bestTarget, headshot);
          } else {
            emitVitals(lobby, [bestTarget, bot]);
          }
        }
      }
    }

    const deltaBuf = buildDeltaStateBuffer(lobby);
    if (deltaBuf) {
      io.to(lobby.id).emit('s', deltaBuf);
    }
    } catch (err) {
      console.error('[lobby tick error]', err);
    }
  }
}, TICK_MS);

function gracefulServerShutdown() {
  clearInterval(serverTickInterval);
  clearInterval(lobbyBrowserPushInterval);
  try { io.close(); } catch (_) {}
  try { server.close(() => process.exit(0)); } catch (_) { process.exit(0); }
  setTimeout(() => process.exit(0), 1500).unref();
}
process.on('SIGTERM', gracefulServerShutdown);
process.on('SIGINT', gracefulServerShutdown);

server.listen(PORT, () => {
  console.log(`LASER server running on port ${PORT}`);
});
