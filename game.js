(() => {
    // Auto-detect backend URL: same-origin on Render/localhost, remote Render server when hosted on itch.io / CrazyGames / local zip
    const API_BASE = (typeof location !== 'undefined' && (location.hostname === 'laserarena.onrender.com' || location.hostname === 'localhost' || location.hostname === '127.0.0.1'))
      ? ''
      : 'https://laserarena.onrender.com';

    // =========================================================
    // PROCEDURAL TEXTURES (GRAY BRICKS & DARK GRAY FLOOR)
    // =========================================================
    function makeBrickTexture() {
      const c = document.createElement('canvas');
      c.width = 256; c.height = 256;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#25282e';
      ctx.fillRect(0, 0, 256, 256);

      const rows = 8, cols = 4;
      const bh = 256 / rows, bw = 256 / cols;
      for (let r = 0; r < rows; r++) {
        const offset = (r % 2) * (bw / 2);
        for (let col = -1; col <= cols; col++) {
          const shade = 68 + Math.floor(Math.random() * 24);
          ctx.fillStyle = `rgb(${shade},${shade + 2},${shade + 5})`;
          ctx.fillRect(col * bw + offset + 2, r * bh + 2, bw - 4, bh - 4);
        }
      }
      const tex = new THREE.CanvasTexture(c);
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
      return tex;
    }

    function makeFloorTexture() {
      const c = document.createElement('canvas');
      c.width = 256; c.height = 256;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#1f2228';
      ctx.fillRect(0, 0, 256, 256);
      ctx.strokeStyle = '#2c3038';
      ctx.lineWidth = 3;
      ctx.strokeRect(2, 2, 252, 252);
      ctx.strokeStyle = '#262a32';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(128, 0); ctx.lineTo(128, 256);
      ctx.moveTo(0, 128); ctx.lineTo(256, 128);
      ctx.stroke();
      const tex = new THREE.CanvasTexture(c);
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(36, 36);
      return tex;
    }

    // =========================================================
    // THREE.JS SCENE & SPACIOUS 120x120 MULTI-FLOOR ARENA
    // =========================================================
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x000000);
    scene.fog = new THREE.FogExp2(0x050608, 0.0065);

    const IS_MOBILE = ('ontouchstart' in window || navigator.maxTouchPoints > 0) &&
      window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    if (IS_MOBILE) document.body.classList.add('is-mobile');
    let mobMoveX = 0, mobMoveZ = 0;
    let mobLbMaxRows = 4;

    const initW = Math.max(1, window.innerWidth || document.documentElement.clientWidth || 1280);
    const initH = Math.max(1, window.innerHeight || document.documentElement.clientHeight || 720);
    let _lastVpW = initW, _lastVpH = initH;
    const camera = new THREE.PerspectiveCamera(75, initW / initH, 0.1, 240);
    let renderer = null;
    const rendererTries = [
      { antialias: true, powerPreference: 'high-performance' },
      { antialias: false, powerPreference: 'default' },
      { antialias: false, failIfMajorPerformanceCaveat: false }
    ];
    for (const opts of rendererTries) {
      try {
        renderer = new THREE.WebGLRenderer(opts);
        break;
      } catch (_) {}
    }
    if (!renderer) {
      const st = document.getElementById('status-msg');
      if (st) {
        st.style.color = '#ff5577';
        st.textContent = 'WebGL failed to start in this browser — restart Chrome or enable Hardware Acceleration in chrome://settings/system.';
      }
      return;
    }
    renderer.setSize(initW, initH, false);
    renderer.setPixelRatio(IS_MOBILE ? Math.min(window.devicePixelRatio || 1, 3) : Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.domElement.addEventListener('webglcontextlost', (e) => { e.preventDefault(); });
    renderer.domElement.addEventListener('webglcontextrestored', () => { _lastVpW = 0; _lastVpH = 0; });
    document.body.appendChild(renderer.domElement);

    // Lighting (moody neon laser tag arena across all 3 floors — optimized light count for high FPS)
    scene.add(new THREE.HemisphereLight(0x88b4e8, 0x222a38, 0.98));
    const dirLight = new THREE.DirectionalLight(0xaaccff, 0.65);
    dirLight.position.set(35, 60, 28);
    scene.add(dirLight);
    const pt1 = new THREE.PointLight(0x00ffff, 0.95, 85); pt1.position.set(-42, 12, -26); scene.add(pt1);
    const pt2 = new THREE.PointLight(0xff00ff, 0.95, 85); pt2.position.set(42, 12, 26); scene.add(pt2);

    const brickTex = makeBrickTexture();
    brickTex.repeat.set(1, 1);
    const floorTex = makeFloorTexture();
    const slabFloorTex = floorTex.clone();
    slabFloorTex.needsUpdate = true;
    slabFloorTex.repeat.set(1, 1);
    // MeshLambertMaterial cuts GPU fragment shader cost ~70% vs PBR MeshStandardMaterial on large arena surfaces!
    const sharedBrickMat = new THREE.MeshLambertMaterial({ map: brickTex });
    const sharedFloorMat = new THREE.MeshLambertMaterial({ map: slabFloorTex });
    const floorMat = new THREE.MeshLambertMaterial({ map: floorTex });

    // World-scale UV mapping per BoxGeometry face so bricks never squish/stretch on short edges
    function scaleBoxUVs(geo, w, h, d, tileSize = 4) {
      const uv = geo.attributes.uv;
      const faceDims = [
        [d, h], // +X
        [d, h], // -X
        [w, d], // +Y
        [w, d], // -Y
        [w, h], // +Z
        [w, h]  // -Z
      ];
      for (let f = 0; f < 6; f++) {
        const uScale = faceDims[f][0] / tileSize;
        const vScale = faceDims[f][1] / tileSize;
        for (let i = 0; i < 4; i++) {
          const idx = f * 4 + i;
          uv.setXY(idx, uv.getX(idx) * uScale, uv.getY(idx) * vScale);
        }
      }
      uv.needsUpdate = true;
      return geo;
    }

    const COLLIDERS = []; // { minX, maxX, minY, maxY, minZ, maxZ }
    const RAMPS = [];     // { minX, maxX, minZ, maxZ, axis, startVal, endVal, startY, endY }
    const WORLD_MESHES = [];
    let mapGroup = new THREE.Group();
    scene.add(mapGroup);

    function addBox(x, y, z, w, h, d, isFloor = false, neonTrimColor = null, useBrickTex = false) {
      const geo = scaleBoxUVs(new THREE.BoxGeometry(w, h, d), w, h, d, 4);
      const mesh = new THREE.Mesh(geo, (isFloor && !useBrickTex) ? sharedFloorMat : sharedBrickMat);
      mesh.position.set(x, y, z);
      mapGroup.add(mesh);
      WORLD_MESHES.push(mesh);
      COLLIDERS.push({
        minX: x - w / 2, maxX: x + w / 2,
        minY: y - h / 2, maxY: y + h / 2,
        minZ: z - d / 2, maxZ: z + d / 2
      });

      // Glowing neon perimeter accent on balcony/floor slabs so floors stand out clearly
      if (isFloor && neonTrimColor !== null) {
        const trimMat = new THREE.MeshBasicMaterial({ color: neonTrimColor });
        const trimH = 0.1;
        const trimT = 0.08;
        const yTrim = y + h / 2 - 0.02;
        const s1 = new THREE.Mesh(new THREE.BoxGeometry(w + trimT, trimH, trimT), trimMat);
        s1.position.set(x, yTrim, z - d / 2);
        const s2 = new THREE.Mesh(new THREE.BoxGeometry(w + trimT, trimH, trimT), trimMat);
        s2.position.set(x, yTrim, z + d / 2);
        const s3 = new THREE.Mesh(new THREE.BoxGeometry(trimT, trimH, d + trimT), trimMat);
        s3.position.set(x - w / 2, yTrim, z);
        const s4 = new THREE.Mesh(new THREE.BoxGeometry(trimT, trimH, d + trimT), trimMat);
        s4.position.set(x + w / 2, yTrim, z);
        mapGroup.add(s1, s2, s3, s4);
      }

      return mesh;
    }

    function addStaircase(x, z, width, length, yBottom, yTop, axis, dir, railColor = 0x00ffff) {
      const steps = 14;
      const stepH = (yTop - yBottom) / steps;
      const stepL = length / steps;
      const stepMat = new THREE.MeshLambertMaterial({ color: 0x3b424f });
      const glowMat = new THREE.MeshBasicMaterial({ color: railColor });

      for (let i = 0; i < steps; i++) {
        const h = stepH * (i + 1);
        const geo = axis === 'z'
          ? new THREE.BoxGeometry(width, stepH, stepL)
          : new THREE.BoxGeometry(stepL, stepH, width);
        const m = new THREE.Mesh(geo, stepMat);
        const edgeGeo = axis === 'z'
          ? new THREE.BoxGeometry(width, 0.06, 0.08)
          : new THREE.BoxGeometry(0.08, 0.06, width);
        const edge = new THREE.Mesh(edgeGeo, glowMat);

        if (axis === 'z') {
          const cz = z + dir * (-length / 2 + stepL * (i + 0.5));
          m.position.set(x, yBottom + h - stepH / 2, cz);
          edge.position.set(x, yBottom + h + 0.01, cz - dir * (stepL / 2 - 0.04));
        } else {
          const cx = x + dir * (-length / 2 + stepL * (i + 0.5));
          m.position.set(cx, yBottom + h - stepH / 2, z);
          edge.position.set(cx - dir * (stepL / 2 - 0.04), yBottom + h + 0.01, z);
        }
        mapGroup.add(m, edge);
        WORLD_MESHES.push(m);
      }

      const slopeLen = Math.hypot(length, yTop - yBottom);
      const slopeAngle = Math.atan2(yTop - yBottom, length);
      const postMat = new THREE.MeshLambertMaterial({ color: 0x1e2430 });
      for (const side of [-1, 1]) {
        const railGeo = axis === 'z'
          ? new THREE.BoxGeometry(0.11, 0.10, slopeLen)
          : new THREE.BoxGeometry(slopeLen, 0.10, 0.11);
        const midGeo = axis === 'z'
          ? new THREE.BoxGeometry(0.06, 0.05, slopeLen)
          : new THREE.BoxGeometry(slopeLen, 0.05, 0.06);
        const rail = new THREE.Mesh(railGeo, glowMat);
        const midRail = new THREE.Mesh(midGeo, postMat);
        if (axis === 'z') {
          const rx = x + side * (width / 2 - 0.10);
          rail.position.set(rx, (yBottom + yTop) / 2 + 1.12, z);
          rail.rotation.x = -dir * slopeAngle;
          midRail.position.set(rx, (yBottom + yTop) / 2 + 0.60, z);
          midRail.rotation.x = -dir * slopeAngle;
        } else {
          const rz = z + side * (width / 2 - 0.10);
          rail.position.set(x, (yBottom + yTop) / 2 + 1.12, rz);
          rail.rotation.z = dir * slopeAngle;
          midRail.position.set(x, (yBottom + yTop) / 2 + 0.60, rz);
          midRail.rotation.z = dir * slopeAngle;
        }
        mapGroup.add(rail, midRail);
      }

      // Stepped 1.15m side railing colliders + vertical support posts (prevents walking off stairs, jumpable)
      const railSteps = 7;
      const rSegL = length / railSteps;
      const rStepH = (yTop - yBottom) / railSteps;
      const railT = 0.24;
      for (let i = 0; i < railSteps; i++) {
        const segY = yBottom + rStepH * (i + 0.5);
        for (const side of [-1, 1]) {
          if (axis === 'z') {
            const cz = z + dir * (-length / 2 + rSegL * (i + 0.5));
            const rx = x + side * (width / 2 - railT / 2);
            COLLIDERS.push({ minX: rx - railT / 2, maxX: rx + railT / 2, minY: segY, maxY: segY + 1.15, minZ: cz - rSegL / 2, maxZ: cz + rSegL / 2 });
            if (i % 2 === 0 || i === railSteps - 1) {
              const post = new THREE.Mesh(new THREE.BoxGeometry(0.10, 1.12, 0.10), postMat);
              post.position.set(x + side * (width / 2 - 0.10), segY + 0.56, cz);
              mapGroup.add(post);
            }
          } else {
            const cx = x + dir * (-length / 2 + rSegL * (i + 0.5));
            const rz = z + side * (width / 2 - railT / 2);
            COLLIDERS.push({ minX: cx - rSegL / 2, maxX: cx + rSegL / 2, minY: segY, maxY: segY + 1.15, minZ: rz - railT / 2, maxZ: rz + railT / 2 });
            if (i % 2 === 0 || i === railSteps - 1) {
              const post = new THREE.Mesh(new THREE.BoxGeometry(0.10, 1.12, 0.10), postMat);
              post.position.set(cx, segY + 0.56, z + side * (width / 2 - 0.10));
              mapGroup.add(post);
            }
          }
        }
      }

      if (axis === 'z') {
        const startZ = z - dir * (length / 2);
        const endZ = z + dir * (length / 2);
        RAMPS.push({
          minX: x - width / 2, maxX: x + width / 2,
          minZ: Math.min(startZ, endZ), maxZ: Math.max(startZ, endZ),
          axis: 'z', startVal: startZ, endVal: endZ, startY: yBottom, endY: yTop
        });
      } else {
        const startX = x - dir * (length / 2);
        const endX = x + dir * (length / 2);
        RAMPS.push({
          minX: Math.min(startX, endX), maxX: Math.max(startX, endX),
          minZ: z - width / 2, maxZ: z + width / 2,
          axis: 'x', startVal: startX, endVal: endX, startY: yBottom, endY: yTop
        });
      }
    }

    // =========================================================
    // DETERMINISTIC SEEDED RANDOM MAP & SECRET HIDING SPOTS GENERATOR
    // (Matches server.js bit-for-bit so all players share the exact arena)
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

    function generateMapLayout(seed, opts = {}) {
      const mode = opts.mode === 'base_defense' ? 'base_defense' : (opts.mode === 'ascend' ? 'ascend' : 'ffa');
      const mapSize = (opts.mapSize === 'small' || opts.mapSize === 'large') ? opts.mapSize : 'medium';
      const S = mapSize === 'small' ? 0.78 : (mapSize === 'large' ? 1.22 : 1.0);
      const halfSize = Math.round(60 * S);
      const fullSize = halfSize * 2;

      const rng = createRNG(seed);
      const randRange = (min, max) => min + rng() * (max - min);
      const pick = (arr) => arr[Math.floor(rng() * arr.length)];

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

      // Perimeter walls (taller in Ascend for aerial combat)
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
          const roofIdx = boxes.length;
          pushBox(rm.x, rh + 0.35, rm.z, rw + 0.6, 0.7, rw + 0.6, true, theme.l1);
          boxes[roofIdx].brickFloor = true;
          if (rm.openDir !== 'n') pushBox(rm.x, rh / 2, rm.z - rw / 2, rw, rh, wt);
          if (rm.openDir !== 's') pushBox(rm.x, rh / 2, rm.z + rw / 2, rw, rh, wt);
          if (rm.openDir !== 'w') pushBox(rm.x - rw / 2, rh / 2, rm.z, wt, rh, rw);
          if (rm.openDir !== 'e') pushBox(rm.x + rw / 2, rh / 2, rm.z, wt, rh, rw);
          clearZones.push({ minX: rm.x - rw / 2 - 2.5, maxX: rm.x + rw / 2 + 2.5, minZ: rm.z - rw / 2 - 2.5, maxZ: rm.z + rw / 2 + 2.5 });
          const dx = rm.openDir === 'e' ? 2.2 : (rm.openDir === 'w' ? -2.2 : 0);
          const dz = rm.openDir === 's' ? 2.2 : (rm.openDir === 'n' ? -2.2 : 0);
          pushChest(rm.x - dx * 0.4, 0, rm.z - dz * 0.4, rm.x + dx * 0.5, rm.z + dz * 0.5, 0, true);
        }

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

        return { seed, mode, mapSize, halfSize, fullSize, rot, theme, boxes, stairs, chests, spawns, teamSpawns, bases };
      }

      if (mode === 'base_defense') {
        const baseZ = Math.round(halfSize - 11 * S);
        bases.push({ team: 0, x: 0, y: 0, z: -baseZ, color: TEAM_COLORS[0], name: 'CYAN BASE' });
        bases.push({ team: 1, x: 0, y: 0, z: baseZ,  color: TEAM_COLORS[1], name: 'MAGENTA BASE' });
        clearZones.push({ minX: -9, maxX: 9, minZ: -baseZ - 8, maxZ: -baseZ + 8 });
        clearZones.push({ minX: -9, maxX: 9, minZ: baseZ - 8,  maxZ: baseZ + 8 });

        const hubW = Math.round(20 * S);
        const hubD = Math.round(16 * S);
        pushBox(0, 5.75, 0, hubW, 0.5, hubD, true, 0xffdd44);

        const flankW = Math.round(14 * S);
        const flankL = Math.round(44 * S);
        const flankX = Math.round(halfSize - 6 * S - flankW / 2);
        const flankInnerX = flankX - flankW / 2;
        pushBox(-flankX, 5.75, 0, flankW, 0.5, flankL, true, 0x00ffff);
        pushBox(flankX, 5.75, 0, flankW, 0.5, flankL, true, 0xff00ff);

        const bridgeLen = flankInnerX - hubW / 2;
        if (bridgeLen > 1) {
          pushBox(-(hubW / 2 + bridgeLen / 2), 5.75, 0, bridgeLen, 0.5, Math.round(7 * S), true, 0xffdd44);
          pushBox(hubW / 2 + bridgeLen / 2, 5.75, 0, bridgeLen, 0.5, Math.round(7 * S), true, 0xffdd44);
        }

        const baseBalcZ = Math.round(baseZ - 14 * S);
        const baseBalcW = Math.round(28 * S);
        const baseBalcD = Math.round(10 * S);
        pushBox(0, 5.75, -baseBalcZ, baseBalcW, 0.5, baseBalcD, true, 0x00ffff);
        pushBox(0, 5.75, baseBalcZ, baseBalcW, 0.5, baseBalcD, true, 0xff00ff);

        const nsBridgeLen = (baseBalcZ - baseBalcD / 2) - hubD / 2;
        if (nsBridgeLen > 1) {
          pushBox(0, 5.75, -(hubD / 2 + nsBridgeLen / 2), Math.round(7 * S), 0.5, nsBridgeLen, true, 0x00ffff);
          pushBox(0, 5.75, hubD / 2 + nsBridgeLen / 2, Math.round(7 * S), 0.5, nsBridgeLen, true, 0xff00ff);
        }

        const stairL = 13;
        const stairZ = flankL / 2 + stairL / 2;
        pushStair(-flankX, -stairZ, 5.5, stairL, 0, 6, 'z', 1, 0x00ffff);
        pushStair(flankX, -stairZ, 5.5, stairL, 0, 6, 'z', 1, 0x00ffff);
        pushStair(-flankX, stairZ, 5.5, stairL, 0, 6, 'z', -1, 0xff00ff);
        pushStair(flankX, stairZ, 5.5, stairL, 0, 6, 'z', -1, 0xff00ff);

        pushBox(-flankInnerX - 0.4, 6.75, -Math.round(11 * S), 0.8, 1.5, Math.round(8 * S));
        pushBox(flankInnerX + 0.4, 6.75, -Math.round(11 * S), 0.8, 1.5, Math.round(8 * S));
        pushBox(-flankInnerX - 0.4, 6.75, Math.round(11 * S), 0.8, 1.5, Math.round(8 * S));
        pushBox(flankInnerX + 0.4, 6.75, Math.round(11 * S), 0.8, 1.5, Math.round(8 * S));

        for (const side of [-1, 1]) {
          pushBox(0, 1.7, side * (baseZ - Math.round(7 * S)), Math.round(11 * S), 3.4, 1.4);
          pushBox(-hubW / 2 + 1.2, 2.75, side * (hubD / 2 - 1.2), 2.0, 5.5, 2.0);
          pushBox(hubW / 2 - 1.2, 2.75, side * (hubD / 2 - 1.2), 2.0, 5.5, 2.0);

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

        const spBackZ = halfSize - 6;
        const spMidZ = Math.round(baseZ - 6 * S);
        const spX = Math.round(16 * S);
        pushSpawn(-spX, 0, -spBackZ, 0);
        pushSpawn(spX, 0, -spBackZ, 0);
        pushSpawn(-Math.round(24 * S), 0, -spMidZ, 0);
        pushSpawn(Math.round(24 * S), 0, -spMidZ, 0);
        pushSpawn(0, 6, -baseBalcZ, 0);
        pushSpawn(-spX, 0, spBackZ, 1);
        pushSpawn(spX, 0, spBackZ, 1);
        pushSpawn(-Math.round(24 * S), 0, spMidZ, 1);
        pushSpawn(Math.round(24 * S), 0, spMidZ, 1);
        pushSpawn(0, 6, baseBalcZ, 1);

        pushChest(-(halfSize - 6), 0, -(halfSize - 6), -(halfSize - 8.5), -(halfSize - 8.5), Math.PI * 0.25, false);
        pushChest(halfSize - 6, 0, halfSize - 6, halfSize - 8.5, halfSize - 8.5, -Math.PI * 0.75, false);
        pushChest(-flankX, 6, -Math.round(10 * S), -flankX + 2.5, -Math.round(10 * S), Math.PI * 0.5, false);
        pushChest(flankX, 6, Math.round(10 * S), flankX - 2.5, Math.round(10 * S), -Math.PI * 0.5, false);
        pushChest(0, 6, 0, 2.6, 0, Math.PI * 0.5, true);
        pushChest(0, 0, 0, -2.6, 0, -Math.PI * 0.5, false);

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

        return { seed, mode, mapSize, halfSize, fullSize, rot, theme, boxes, stairs, chests, spawns, teamSpawns, bases };
      }

      // FFA 3-Floor Random Arena (scaled by mapSize)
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

      pushBox(-sideBalcX, 5.75, 0, sideBalcW, 0.5, sideBalcL, true, theme.f2);
      pushBox(sideBalcX, 5.75, 0, sideBalcW, 0.5, sideBalcL, true, theme.f2);
      pushBox(0, 5.75, -nsBalcZ, nsBalcW, 0.5, nsBalcD, true, theme.f2);
      pushBox(0, 5.75, nsBalcZ, nsBalcW, 0.5, nsBalcD, true, theme.f2);
      pushBox(0, 5.75, 0, hubSize, 0.5, hubSize, true, theme.f2);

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

      const stairL = Math.max(11, Math.round(14 * Math.min(1.05, S)));
      const stairZ = sideBalcL / 2 + stairL / 2;
      pushStair(-sideBalcX, -stairZ, 5.6, stairL, 0, 6, 'z', 1, theme.f2);
      pushStair(-sideBalcX, stairZ, 5.6, stairL, 0, 6, 'z', -1, theme.f2);
      pushStair(sideBalcX, -stairZ, 5.6, stairL, 0, 6, 'z', 1, theme.f2);
      pushStair(sideBalcX, stairZ, 5.6, stairL, 0, 6, 'z', -1, theme.f2);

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

      const f3StairStartZ = nsInnerZ;
      const f3StairLen = Math.max(11, Math.min(16, Math.round(f3StairStartZ - towerHalf - 1)));
      const f3StairEndZ = f3StairStartZ - f3StairLen;
      const f3LandingLen = Math.max(6, f3StairEndZ - (towerHalf - 4));
      const f3LandingCenterZ = f3StairEndZ - f3LandingLen / 2;
      pushBox(-(towerHalf + 3.5), 11.75, -f3LandingCenterZ, 7, 0.5, f3LandingLen, true, theme.f3);
      pushBox(towerHalf + 3.5, 11.75, f3LandingCenterZ, 7, 0.5, f3LandingLen, true, theme.f3);
      pushStair(-(towerHalf + 4.2), -(f3StairStartZ - f3StairLen / 2), 4.6, f3StairLen, 6, 12, 'z', 1, theme.f3);
      pushStair(towerHalf + 4.2, f3StairStartZ - f3StairLen / 2, 4.6, f3StairLen, 6, 12, 'z', -1, theme.f3);

      pushBox(0, 12.8, -(towerHalf - 0.4), Math.round(7 * S), 1.6, 0.7);
      pushBox(0, 12.8, towerHalf - 0.4, Math.round(7 * S), 1.6, 0.7);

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

      for (const side of [-1, 1]) {
        const bx = side * (sideBalcX + 1.5);
        const bz = (side === -1 ? 1 : -1) * Math.round((rng() < 0.5 ? 9 : -9) * S);
        pushBox(bx - side * 4.8, 2.75, bz, 1.0, 5.5, 8.0);
        pushBox(bx, 2.75, bz + 4.2, 8.8, 5.5, 1.0);
        pushBox(bx, 0.75, bz - 4.2, 5.6, 1.5, 1.0);
        clearZones.push({ minX: bx - 7, maxX: bx + 7, minZ: bz - 7, maxZ: bz + 7 });
      }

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

      pushChest(-(halfSize - 5.5), 0, -(halfSize - 5.5), -(halfSize - 8), -(halfSize - 8), Math.PI * 0.25, false);
      pushChest(halfSize - 5.5, 0, halfSize - 5.5, halfSize - 8, halfSize - 8, -Math.PI * 0.75, false);
      pushChest(0, 0, 0, 2.4, 0, Math.PI * 0.5, false);
      pushChest(-(sideBalcX + 3), 6, 0, -sideBalcX, 0, Math.PI * 0.5, false);
      pushChest(sideBalcX + 3, 6, 0, sideBalcX, 0, -Math.PI * 0.5, false);
      pushChest(0, 6, -(nsBalcZ + 2.5), 0, -nsBalcZ, 0, false);
      pushChest(0, 6, nsBalcZ + 2.5, 0, nsBalcZ, Math.PI, false);
      pushChest(0, 12, 0, 0, 2.8, 0, true);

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
          if (!overlapsClearZone(lx, lz, lw, ld)) pushBox(lx, h / 2, lz, lw, h, ld);
        }
      }

      return { seed, mode, mapSize, halfSize, fullSize, rot, theme, boxes, stairs, chests, spawns, teamSpawns, bases };
    }

    function buildBaseCores(bases) {
      baseCoreObjects.length = 0;
      BASE_HIT_MESHES.length = 0;
      if (!bases || bases.length === 0) return;

      for (const b of bases) {
        const col = new THREE.Color(b.color);
        const group = new THREE.Group();
        group.position.set(b.x, b.y, b.z);

        // Armored pedestal (added to COLLIDERS so players walk around it cleanly)
        const pedMat = new THREE.MeshStandardMaterial({ color: 0x161c28, metalness: 0.7, roughness: 0.35 });
        const ped = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 2.6, 1.0, 12), pedMat);
        ped.position.y = 0.5;
        group.add(ped);
        COLLIDERS.push({ minX: b.x - 2.2, maxX: b.x + 2.2, minY: 0, maxY: 4.8, minZ: b.z - 2.2, maxZ: b.z + 2.2 });

        // Glowing shootable energy crystal core
        const crystalMat = new THREE.MeshBasicMaterial({ color: col });
        const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(1.45, 0), crystalMat);
        crystal.position.y = 2.8;
        crystal.userData = { isBase: true, team: b.team };
        group.add(crystal);

        // Generous cylinder hitbox around core so shooting the enemy base feels super crisp
        const hitMesh = new THREE.Mesh(
          new THREE.CylinderGeometry(1.9, 1.9, 3.6, 10),
          new THREE.MeshBasicMaterial({ visible: false })
        );
        hitMesh.position.y = 2.6;
        hitMesh.userData = { isBase: true, team: b.team };
        group.add(hitMesh);
        BASE_HIT_MESHES.push(hitMesh);

        // Orbiting energy rings
        const ringMat = new THREE.MeshBasicMaterial({ color: col, side: THREE.DoubleSide, transparent: true, opacity: 0.75 });
        const ring1 = new THREE.Mesh(new THREE.TorusGeometry(2.1, 0.08, 8, 28), ringMat);
        ring1.position.y = 2.8;
        const ring2 = new THREE.Mesh(new THREE.TorusGeometry(2.45, 0.06, 8, 28), ringMat);
        ring2.position.y = 2.8;
        ring2.rotation.x = Math.PI / 2;
        group.add(ring1, ring2);

        const baseLight = new THREE.PointLight(col, 2.2, 26);
        baseLight.position.y = 3.5;
        group.add(baseLight);

        mapGroup.add(group);
        baseCoreObjects.push({ team: b.team, x: b.x, y: b.y, z: b.z, color: b.color, group, crystal, ring1, ring2, hitMesh });
      }
    }

    function updateBaseHUD() {
      const hudEl = document.getElementById('base-hud');
      if (currentGameMode !== 'base_defense') {
        hudEl.style.display = 'none';
        return;
      }
      hudEl.style.display = 'flex';
      document.getElementById('base0-hp-text').textContent = Math.max(0, Math.ceil(baseHp[0]));
      document.getElementById('base1-hp-text').textContent = Math.max(0, Math.ceil(baseHp[1]));
      document.getElementById('base0-hp-fill').style.width = Math.max(0, Math.min(100, (baseHp[0] / BASE_MAX_HP) * 100)) + '%';
      document.getElementById('base1-hp-fill').style.width = Math.max(0, Math.min(100, (baseHp[1] / BASE_MAX_HP) * 100)) + '%';
    }

    let CHEST_DATA = [];
    const chestMeshes = [];

    function buildChests() {
      const brownMat = new THREE.MeshStandardMaterial({ color: 0x6b3e1e, roughness: 0.7 });
      const goldMat  = new THREE.MeshStandardMaterial({ color: 0xffc400, metalness: 0.7, roughness: 0.25, emissive: 0x443000 });
      const highTierMat = new THREE.MeshStandardMaterial({ color: 0xffdd33, metalness: 0.85, roughness: 0.2, emissive: 0x664400 });

      CHEST_DATA.forEach((c) => {
        const group = new THREE.Group();
        group.position.set(c.x, c.y, c.z);
        group.rotation.y = c.rotY || 0;

        const trim = c.highTier ? highTierMat : goldMat;

        const base = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.9, 1.0), brownMat);
        base.position.y = 0.45;
        group.add(base);

        const band1 = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.14, 1.06), trim);
        band1.position.y = 0.85;
        group.add(band1);
        const lock = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.3, 0.12), trim);
        lock.position.set(0, 0.75, 0.54);
        group.add(lock);

        const lidPivot = new THREE.Group();
        lidPivot.position.set(0, 0.9, -0.5);
        const lid = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.35, 1.0), brownMat);
        lid.position.set(0, 0.18, 0.5);
        const lidGold = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.1, 1.06), trim);
        lidGold.position.set(0, 0.34, 0.5);
        lidPivot.add(lid, lidGold);
        group.add(lidPivot);

        mapGroup.add(group);
        chestMeshes.push({ data: c, group, lidPivot });
      });
    }

    function rebuildMap(seed, opts = {}) {
      scene.remove(mapGroup);
      mapGroup = new THREE.Group();
      scene.add(mapGroup);

      COLLIDERS.length = 0;
      RAMPS.length = 0;
      WORLD_MESHES.length = 0;
      chestMeshes.length = 0;

      const layout = generateMapLayout(seed, opts);
      currentGameMode = layout.mode;
      if (settingsUIReady) syncSettingsUI();
      currentMapSize = layout.mapSize;
      currentMapHalfSize = layout.halfSize;
      SPAWN_POINTS = layout.spawns;
      TEAM_SPAWNS = layout.teamSpawns;
      CHEST_DATA = layout.chests;
      baseHp = [BASE_MAX_HP, BASE_MAX_HP];

      pt1.color.setHex(layout.theme.l1);
      pt2.color.setHex(layout.theme.l2);

      // Ground Floor sized to arena fullSize
      const ground = new THREE.Mesh(new THREE.PlaneGeometry(layout.fullSize, layout.fullSize), floorMat);
      ground.rotation.x = -Math.PI / 2;
      mapGroup.add(ground);
      WORLD_MESHES.push(ground);

      // Centerline divider strip in 5v5 Base Defense
      if (layout.mode === 'base_defense') {
        const divider = new THREE.Mesh(
          new THREE.PlaneGeometry(layout.fullSize - 2, 0.7),
          new THREE.MeshBasicMaterial({ color: 0xffdd44, transparent: true, opacity: 0.55 })
        );
        divider.rotation.x = -Math.PI / 2;
        divider.position.y = 0.03;
        mapGroup.add(divider);
      }

      for (const b of layout.boxes) {
        addBox(b.x, b.y, b.z, b.w, b.h, b.d, b.isFloor, b.neonColor, !!b.brickFloor);
      }
      for (const st of layout.stairs) {
        addStaircase(st.x, st.z, st.width, st.length, st.yBottom, st.yTop, st.axis, st.dir, st.railColor);
      }
      if (layout.mode !== 'ascend') {
        buildPlatformRailings(layout.boxes);
      }
      buildBaseCores(layout.bases);
      buildChests();
      updateBaseHUD();
    }

    function buildPlatformRailings(boxes) {
      const RAIL_H = 1.15;
      const RAIL_T = 0.24;
      const postMat = new THREE.MeshLambertMaterial({ color: 0x1e2430 });
      const floorSlabs = boxes.filter(b => b.isFloor && (b.y + b.h / 2) > 2.0);

      const isBlockedEdgePt = (slab, px, pz, floorTop) => {
        for (const r of RAMPS) {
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
        const railCol = slab.neonColor !== null && slab.neonColor !== undefined ? slab.neonColor : 0x00ffff;
        const railNeonMat = new THREE.MeshBasicMaterial({ color: railCol });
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
            const segLen = runEnd - runStart;
            const segMid = (runStart + runEnd) * 0.5;
            if (e.axis === 'x') {
              COLLIDERS.push({ minX: runStart, maxX: runEnd, minY: floorTop, maxY: floorTop + RAIL_H, minZ: e.fixed - RAIL_T / 2, maxZ: e.fixed + RAIL_T / 2 });
              const topBar = new THREE.Mesh(new THREE.BoxGeometry(segLen, 0.08, 0.09), railNeonMat);
              topBar.position.set(segMid, floorTop + RAIL_H - 0.04, e.fixed);
              const midBar = new THREE.Mesh(new THREE.BoxGeometry(segLen, 0.05, 0.06), postMat);
              midBar.position.set(segMid, floorTop + RAIL_H * 0.52, e.fixed);
              mapGroup.add(topBar, midBar);
              const postCount = Math.max(2, Math.round(segLen / 3.2) + 1);
              for (let k = 0; k < postCount; k++) {
                const px = runStart + (k / (postCount - 1)) * segLen;
                const post = new THREE.Mesh(new THREE.BoxGeometry(0.10, RAIL_H, 0.10), postMat);
                post.position.set(px, floorTop + RAIL_H * 0.5, e.fixed);
                mapGroup.add(post);
              }
            } else {
              COLLIDERS.push({ minX: e.fixed - RAIL_T / 2, maxX: e.fixed + RAIL_T / 2, minY: floorTop, maxY: floorTop + RAIL_H, minZ: runStart, maxZ: runEnd });
              const topBar = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.08, segLen), railNeonMat);
              topBar.position.set(e.fixed, floorTop + RAIL_H - 0.04, segMid);
              const midBar = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.05, segLen), postMat);
              midBar.position.set(e.fixed, floorTop + RAIL_H * 0.52, segMid);
              mapGroup.add(topBar, midBar);
              const postCount = Math.max(2, Math.round(segLen / 3.2) + 1);
              for (let k = 0; k < postCount; k++) {
                const pz = runStart + (k / (postCount - 1)) * segLen;
                const post = new THREE.Mesh(new THREE.BoxGeometry(0.10, RAIL_H, 0.10), postMat);
                post.position.set(e.fixed, floorTop + RAIL_H * 0.5, pz);
                mapGroup.add(post);
              }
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
    rebuildMap(Math.floor(Math.random() * 2147483646) + 1, { mode: 'ffa', mapSize: 'medium' });

    // =========================================================
    // DROPPED WEAPON PICKUPS IN THE 3D WORLD
    // =========================================================
    const droppedWeapons = {}; // dropId -> { data, group, gunPivot, labelSprite, spawnTime, fromPos }
    let offlineDropSeq = 1;

    function createWeaponLabelSprite(weapon) {
      const c = document.createElement('canvas');
      c.width = 256; c.height = 56;
      const ctx = c.getContext('2d');

      ctx.fillStyle = 'rgba(0, 0, 0, 0.78)';
      ctx.fillRect(6, 6, c.width - 12, c.height - 12);
      ctx.strokeStyle = weapon.rarityColor;
      ctx.lineWidth = 3;
      ctx.strokeRect(6, 6, c.width - 12, c.height - 12);

      ctx.fillStyle = weapon.rarityColor;
      ctx.font = 'bold 12px Orbitron, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(weapon.rarity, c.width / 2, 23);

      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 15px Orbitron, sans-serif';
      ctx.fillText(weapon.name, c.width / 2, 43);

      const tex = new THREE.CanvasTexture(c);
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
        map: tex,
        transparent: true,
        depthTest: true,
        depthWrite: false
      }));
      sprite.scale.set(2.1, 0.48, 1);
      sprite.position.set(0, 1.45, 0);
      return sprite;
    }

    function addDroppedWeaponVisual(drop, originPos = null) {
      if (droppedWeapons[drop.id]) return droppedWeapons[drop.id];
      const isHeart = drop.weaponIdx === -1;
      const w = isHeart
        ? { idx: -1, name: '+50 HP HEART', rarity: 'HEAL', rarityColor: '#ff3377' }
        : (WEAPONS[drop.weaponIdx] || WEAPONS[0]);
      const rarityCol = new THREE.Color(w.rarityColor);

      const group = new THREE.Group();
      group.position.set(drop.x, drop.y, drop.z);

      // Glowing rarity ring on the floor
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.42, 0.62, 24),
        new THREE.MeshBasicMaterial({ color: rarityCol, side: THREE.DoubleSide, transparent: true, opacity: 0.85 })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.05;
      group.add(ring);

      const gunPivot = new THREE.Group();
      gunPivot.position.y = 0.68;

      if (isHeart) {
        // Vivid rotating 3D Red Healing Heart (+50 HP)
        const heartMat = new THREE.MeshStandardMaterial({
          color: 0xff1122,
          emissive: 0xcc0014,
          emissiveIntensity: 0.85,
          roughness: 0.22,
          metalness: 0.15
        });
        const hs = new THREE.Shape();
        hs.moveTo(0, -0.34);
        hs.bezierCurveTo(0.44, -0.02, 0.48, 0.38, 0.21, 0.38);
        hs.bezierCurveTo(0.07, 0.38, 0, 0.25, 0, 0.18);
        hs.bezierCurveTo(0, 0.25, -0.07, 0.38, -0.21, 0.38);
        hs.bezierCurveTo(-0.48, 0.38, -0.44, -0.02, 0, -0.34);
        const heartGeo = new THREE.ExtrudeGeometry(hs, {
          depth: 0.22,
          bevelEnabled: true,
          bevelSegments: 3,
          steps: 1,
          bevelSize: 0.05,
          bevelThickness: 0.05
        });
        heartGeo.center();
        const heartMesh = new THREE.Mesh(heartGeo, heartMat);
        gunPivot.add(heartMesh);
      } else {
        const darkMat = new THREE.MeshStandardMaterial({ color: 0x12151c, metalness: 0.65, roughness: 0.35 });
        const glowMat = new THREE.MeshBasicMaterial({ color: rarityCol });
        const bodyLen = (w.idx === 4 || w.idx === 6) ? 1.15 : (w.idx === 9 ? 0.56 : ((w.idx === 2 || w.idx === 8) ? 0.90 : 0.78));
        const bodyW = (w.idx === 2 || w.idx === 8) ? 0.22 : (w.idx === 9 ? 0.12 : 0.15);
        const body = new THREE.Mesh(new THREE.BoxGeometry(bodyW, 0.18, bodyLen), darkMat);
        const barrel = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, bodyLen * 0.55), darkMat);
        barrel.position.set(0, 0.04, -bodyLen * 0.62);
        const stripe = new THREE.Mesh(new THREE.BoxGeometry(bodyW + 0.02, 0.04, bodyLen * 0.85), glowMat);
        stripe.position.set(0, 0.05, 0);
        const tip = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.11, 0.07), glowMat);
        tip.position.set(0, 0.04, -bodyLen * 0.9);
        const grip = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.22, 0.14), darkMat);
        grip.position.set(0, -0.16, bodyLen * 0.22);
        gunPivot.add(body, barrel, stripe, tip, grip);
      }
      group.add(gunPivot);

      const labelSprite = createWeaponLabelSprite(w);
      group.add(labelSprite);

      scene.add(group);

      const entry = {
        data: drop,
        group,
        gunPivot,
        labelSprite,
        spawnTime: performance.now(),
        fromPos: originPos ? { x: originPos.x, y: originPos.y, z: originPos.z } : null
      };
      droppedWeapons[drop.id] = entry;
      return entry;
    }

    function removeDroppedWeaponVisual(dropId) {
      const entry = droppedWeapons[dropId];
      if (!entry) return;
      scene.remove(entry.group);
      delete droppedWeapons[dropId];
    }

    function spawnOfflineDroppedWeapon(weaponIdx, x, y, z, originPos = null) {
      const clampedX = Math.max(-57.5, Math.min(57.5, x));
      const clampedZ = Math.max(-57.5, Math.min(57.5, z));
      const groundY = getGroundHeight(clampedX, y + 0.6, clampedZ);
      const safeIdx = Number(weaponIdx) === -1 ? -1 : Math.max(0, Math.min(WEAPONS.length - 1, Number(weaponIdx) || 0));
      const drop = {
        id: `offline_drop_${offlineDropSeq++}`,
        weaponIdx: safeIdx,
        x: clampedX,
        y: groundY,
        z: clampedZ,
        createdAt: Date.now()
      };
      return addDroppedWeaponVisual(drop, originPos);
    }

    // =========================================================
    // FIRST-PERSON DISTINCT 3D GUN VIEWMODELS (UNIQUE LOOK PER WEAPON)
    // =========================================================
    const gunGroup = new THREE.Group();
    const gunModelRoot = new THREE.Group();
    const gunTip = new THREE.Object3D();
    gunTip.position.set(0, 0.03, -0.64);
    gunGroup.add(gunModelRoot, gunTip);
    const gunBodyMat = new THREE.MeshStandardMaterial({ color: 0x13161d, metalness: 0.65, roughness: 0.32 });
    const gunDarkMat = new THREE.MeshStandardMaterial({ color: 0x0a0c10, metalness: 0.75, roughness: 0.4 });
    const gunAccentMat = new THREE.MeshBasicMaterial({ color: 0x00ffff });
    const gunRarityMat = new THREE.MeshBasicMaterial({ color: 0xcccccc });
    let gunSpinCluster = null;

    function buildViewmodelForWeapon(wIdx) {
      while (gunModelRoot.children.length > 0) gunModelRoot.remove(gunModelRoot.children[0]);
      gunSpinCluster = null;
      const addBox = (w, h, d, mat, x = 0, y = 0, z = 0, parent = gunModelRoot) => {
        const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
        m.position.set(x, y, z);
        parent.add(m);
        return m;
      };
      const addCyl = (rt, rb, len, segs, mat, x = 0, y = 0, z = 0, parent = gunModelRoot) => {
        const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, len, segs), mat);
        m.rotation.x = Math.PI / 2;
        m.position.set(x, y, z);
        parent.add(m);
        return m;
      };

      if (wIdx === 1) {
        // Twin Striker: wide dual-barrel twin-linked blaster
        gunTip.position.set(0, 0.02, -0.68);
        addBox(0.20, 0.14, 0.56, gunBodyMat, 0, 0, 0);
        addCyl(0.032, 0.032, 0.42, 8, gunDarkMat, -0.055, 0.02, -0.44);
        addCyl(0.032, 0.032, 0.42, 8, gunDarkMat,  0.055, 0.02, -0.44);
        addBox(0.045, 0.045, 0.05, gunAccentMat, -0.055, 0.02, -0.66);
        addBox(0.045, 0.045, 0.05, gunAccentMat,  0.055, 0.02, -0.66);
        addBox(0.18, 0.022, 0.42, gunRarityMat, 0, 0.08, -0.04);
      } else if (wIdx === 2) {
        // Nova Scatter: chunky heavy wide-choke shotgun with under-tube
        gunTip.position.set(0, 0.045, -0.68);
        addBox(0.17, 0.18, 0.58, gunBodyMat, 0, 0, 0.02);
        addCyl(0.052, 0.052, 0.46, 10, gunDarkMat, 0, 0.045, -0.42);
        addCyl(0.038, 0.038, 0.40, 8, gunBodyMat, 0, -0.035, -0.38);
        addBox(0.14, 0.08, 0.18, gunRarityMat, 0, -0.04, -0.34);
        addBox(0.12, 0.07, 0.06, gunAccentMat, 0, 0.045, -0.66);
      } else if (wIdx === 3) {
        // Vortex SMG: compact stubby SMG with foregrip & angled mag
        gunTip.position.set(0, 0.03, -0.43);
        addBox(0.12, 0.14, 0.42, gunBodyMat, 0, 0.01, 0.04);
        addCyl(0.026, 0.026, 0.24, 8, gunDarkMat, 0, 0.03, -0.28);
        addBox(0.045, 0.16, 0.07, gunDarkMat, 0, -0.12, -0.04);
        addBox(0.035, 0.12, 0.04, gunBodyMat, 0, -0.10, -0.18);
        addBox(0.13, 0.022, 0.34, gunRarityMat, 0, 0.04, 0.02);
        addBox(0.055, 0.055, 0.04, gunAccentMat, 0, 0.03, -0.41);
      } else if (wIdx === 4) {
        // Hyper Railgun: long dual-rail electromagnetic sniper with glowing coils & scope
        gunTip.position.set(0, 0.02, -0.92);
        addBox(0.13, 0.15, 0.62, gunBodyMat, 0, 0, 0.06);
        addBox(0.035, 0.05, 0.72, gunDarkMat, -0.045, 0.02, -0.52);
        addBox(0.035, 0.05, 0.72, gunDarkMat,  0.045, 0.02, -0.52);
        for (let z = -0.26; z >= -0.78; z -= 0.16) {
          addBox(0.11, 0.08, 0.03, gunRarityMat, 0, 0.02, z);
        }
        addCyl(0.036, 0.042, 0.28, 10, gunDarkMat, 0, 0.13, -0.02);
        addBox(0.06, 0.06, 0.04, gunAccentMat, 0, 0.02, -0.90);
      } else if (wIdx === 5) {
        // Triple Pulse: 3-barrel triangular burst rifle with top carry rail
        gunTip.position.set(0, 0.025, -0.68);
        addBox(0.15, 0.16, 0.56, gunBodyMat, 0, 0, 0.02);
        addCyl(0.024, 0.024, 0.42, 8, gunDarkMat, 0, 0.065, -0.44);
        addCyl(0.024, 0.024, 0.42, 8, gunDarkMat, -0.045, -0.005, -0.44);
        addCyl(0.024, 0.024, 0.42, 8, gunDarkMat,  0.045, -0.005, -0.44);
        addBox(0.05, 0.06, 0.36, gunDarkMat, 0, 0.12, -0.02);
        addBox(0.11, 0.09, 0.04, gunAccentMat, 0, 0.025, -0.66);
        addBox(0.16, 0.022, 0.44, gunRarityMat, 0, 0.04, 0.0);
      } else if (wIdx === 6) {
        // Solar DMR: precision marksman rifle with elevated scope & side vents
        gunTip.position.set(0, 0.035, -0.86);
        addBox(0.13, 0.15, 0.62, gunBodyMat, 0, 0, 0.04);
        addCyl(0.03, 0.034, 0.58, 10, gunDarkMat, 0, 0.035, -0.54);
        addCyl(0.034, 0.038, 0.32, 10, gunDarkMat, 0, 0.135, -0.05);
        addBox(0.145, 0.03, 0.42, gunRarityMat, 0, 0.03, -0.10);
        addBox(0.07, 0.07, 0.05, gunAccentMat, 0, 0.035, -0.84);
      } else if (wIdx === 7) {
        // Neon Knife: sleek cybernetic energy blade + tactical hilt + guard
        gunTip.position.set(0, 0.02, -0.45);
        addBox(0.042, 0.048, 0.20, gunDarkMat, 0, -0.04, 0.12);
        addBox(0.11, 0.032, 0.035, gunBodyMat, 0, -0.02, 0.01);
        addBox(0.018, 0.068, 0.36, gunBodyMat, 0, 0.01, -0.18);
        addBox(0.022, 0.020, 0.38, gunRarityMat, 0, 0.044, -0.19);
        addBox(0.022, 0.016, 0.34, gunAccentMat, 0, -0.022, -0.17);
        const tipBlade = addBox(0.018, 0.048, 0.10, gunRarityMat, 0, 0.018, -0.40);
        tipBlade.rotation.x = 0.25;
      } else if (wIdx === 8) {
        // Arc Shredder: bulky wide shock-cannon with twin arc prongs & side plasma cells
        gunTip.position.set(0, 0.02, -0.68);
        addBox(0.22, 0.18, 0.52, gunBodyMat, 0, 0, 0.02);
        addBox(0.04, 0.06, 0.48, gunDarkMat, -0.11, 0.02, -0.40);
        addBox(0.04, 0.06, 0.48, gunDarkMat,  0.11, 0.02, -0.40);
        addBox(0.045, 0.045, 0.08, gunAccentMat, -0.11, 0.02, -0.66);
        addBox(0.045, 0.045, 0.08, gunAccentMat,  0.11, 0.02, -0.66);
        addCyl(0.04, 0.04, 0.32, 8, gunRarityMat, -0.13, 0.02, -0.04);
        addCyl(0.04, 0.04, 0.32, 8, gunRarityMat,  0.13, 0.02, -0.04);
        addBox(0.10, 0.08, 0.24, gunAccentMat, 0, 0.02, -0.36);
      } else if (wIdx === 9) {
        // Ion Pistol: sleek compact futuristic sidearm
        gunTip.position.set(0, 0.025, -0.18);
        addBox(0.09, 0.11, 0.36, gunBodyMat, 0, 0.02, 0.06);
        addBox(0.06, 0.12, 0.08, gunDarkMat, 0, -0.08, 0.16);
        addBox(0.095, 0.022, 0.30, gunRarityMat, 0, 0.08, 0.04);
        addBox(0.06, 0.06, 0.04, gunAccentMat, 0, 0.025, -0.14);
      } else {
        // 0: Pulse Carbine (classic balanced laser rifle)
        gunTip.position.set(0, 0.03, -0.65);
        addBox(0.14, 0.16, 0.65, gunBodyMat, 0, 0, 0);
        addBox(0.07, 0.07, 0.35, gunDarkMat, 0, 0.03, -0.45);
        addBox(0.15, 0.025, 0.55, gunAccentMat, 0, 0.04, -0.05);
        addBox(0.06, 0.025, 0.42, gunRarityMat, 0, 0.09, -0.08);
        addBox(0.09, 0.09, 0.05, gunAccentMat, 0, 0.03, -0.63);
      }
    }
    buildViewmodelForWeapon(0);

    // =========================================================
    // MUZZLE FLASH (FIRST-PERSON STARBURST + DYNAMIC LIGHT)
    // =========================================================
    function makeMuzzleFlashTexture(innerColor = '#ffffff', outerColor = '#00ffff') {
      const c = document.createElement('canvas');
      c.width = 128; c.height = 128;
      const ctx = c.getContext('2d');
      const cx = 64, cy = 64;

      // Radial glow base
      const grad = ctx.createRadialGradient(cx, cy, 2, cx, cy, 62);
      grad.addColorStop(0, innerColor);
      grad.addColorStop(0.28, outerColor);
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 128, 128);

      // Crisp starburst spikes
      ctx.save();
      ctx.translate(cx, cy);
      for (let i = 0; i < 8; i++) {
        ctx.rotate(Math.PI / 4);
        const len = i % 2 === 0 ? 58 : 38;
        const w = i % 2 === 0 ? 7 : 5;
        const sg = ctx.createLinearGradient(0, 0, len, 0);
        sg.addColorStop(0, '#ffffff');
        sg.addColorStop(0.45, outerColor);
        sg.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = sg;
        ctx.beginPath();
        ctx.moveTo(0, -w);
        ctx.lineTo(len, 0);
        ctx.lineTo(0, w);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();

      const tex = new THREE.CanvasTexture(c);
      return tex;
    }

    const muzzleFlashTex = makeMuzzleFlashTexture('#ffffff', '#ffffff');
    const muzzleFlashCoreMat = new THREE.SpriteMaterial({
      map: muzzleFlashTex,
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    const muzzleFlashGlowMat = new THREE.SpriteMaterial({
      map: muzzleFlashTex,
      color: 0x00ffff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });

    const muzzleFlashCore = new THREE.Sprite(muzzleFlashCoreMat);
    const muzzleFlashGlow = new THREE.Sprite(muzzleFlashGlowMat);
    muzzleFlashCore.position.set(0, 0.03, -0.71);
    muzzleFlashGlow.position.set(0, 0.03, -0.70);
    muzzleFlashCore.visible = false;
    muzzleFlashGlow.visible = false;

    const muzzleLight = new THREE.PointLight(0x00ffff, 0, 14);
    muzzleLight.position.set(0, 0.04, -0.75);

    gunGroup.add(muzzleFlashCore, muzzleFlashGlow, muzzleLight);
    gunGroup.position.set(0.32, -0.28, -0.55);
    camera.add(gunGroup);
    scene.add(camera);

    let muzzleFlashLife = 0;
    let muzzleFlashMax = 0.075;
    let muzzleFlashBaseScale = 0.38;

    function triggerLocalMuzzleFlash(weaponIdx, colorHex) {
      const col = new THREE.Color(colorHex);
      muzzleFlashGlowMat.color.copy(col);
      muzzleLight.color.copy(col);

      // Bigger, punchier flash for Nova Scatter & Hyper Railgun
      muzzleFlashBaseScale = weaponIdx === 4 ? 0.62 : (weaponIdx === 2 ? 0.54 : (weaponIdx === 3 ? 0.30 : 0.40));
      muzzleFlashMax = weaponIdx === 4 ? 0.11 : (weaponIdx === 2 ? 0.095 : 0.07);
      muzzleFlashLife = muzzleFlashMax;

      const rot = Math.random() * Math.PI * 2;
      muzzleFlashCoreMat.rotation = rot;
      muzzleFlashGlowMat.rotation = rot + 0.35;
      muzzleFlashCore.visible = true;
      muzzleFlashGlow.visible = true;
      muzzleLight.intensity = weaponIdx === 4 ? 5.5 : 3.2;
    }

    const worldMuzzleFlashes = [];
    function spawnWorldMuzzleFlash(pos, colorHex) {
      const mat = new THREE.SpriteMaterial({
        map: muzzleFlashTex,
        color: new THREE.Color(colorHex),
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      });
      mat.rotation = Math.random() * Math.PI * 2;
      const sprite = new THREE.Sprite(mat);
      sprite.position.set(pos.x, pos.y, pos.z);
      sprite.scale.set(0.85, 0.85, 1);
      scene.add(sprite);
      worldMuzzleFlashes.push({ sprite, mat, life: 0.08, maxLife: 0.08 });
    }

    // =========================================================
    // REMOTE PLAYERS / BOTS (FUTURISTIC ARMOR + LOS HP BAR + KO FADE)
    // =========================================================
    const entities = {}; // id -> { data, group, headMesh, bodyMesh, hpSprite, hpCanvas, hpCtx, hpTex, materials, fadingOut, fadeTimer }
    const koParticles = [];
    const fxRings = [];
    const MAX_FX_PARTICLES = 90;
    const MAX_FX_RINGS = 10;
    const MAX_ACTIVE_BEAMS = 28;
    const SHARED_SPARK_GEO = new THREE.BoxGeometry(1, 1, 1);
    const SHARED_RING_GEO = new THREE.RingGeometry(0.72, 1.0, 20);
    const SHARED_BEAM_GEO = new THREE.CylinderGeometry(0.05, 0.05, 1, 6);
    const SHARED_HALO_GEO = new THREE.CylinderGeometry(0.13, 0.13, 1, 6);

    // Pre-allocated PointLight pool permanently in scene (prevents WebGL shader recompiles on KO/chest/hit!)
    const fxLights = [];
    for (let i = 0; i < 2; i++) {
      const l = new THREE.PointLight(0x00ffff, 0, 18);
      scene.add(l);
      fxLights.push({ light: l, maxIntensity: 0, life: 0, maxLife: 0.24 });
    }
    window._localFootLight = new THREE.PointLight(0x00ffff, 0, 10);
    scene.add(window._localFootLight);

    // Ultra-fast zero-allocation AABB slab raycast against COLLIDERS + ground plane (50-100x faster than Three.js triangle raycast!)
    function raycastWorldDist(ox, oy, oz, dx, dy, dz, maxDist) {
      let closest = maxDist;
      if (dy < -1e-6 && oy > 0) {
        const tg = -oy / dy;
        if (tg > 0 && tg < closest) closest = tg;
      }
      const invX = Math.abs(dx) > 1e-8 ? 1 / dx : 1e12;
      const invY = Math.abs(dy) > 1e-8 ? 1 / dy : 1e12;
      const invZ = Math.abs(dz) > 1e-8 ? 1 / dz : 1e12;
      for (let i = 0, n = COLLIDERS.length; i < n; i++) {
        const b = COLLIDERS[i];
        let t1 = (b.minX - ox) * invX;
        let t2 = (b.maxX - ox) * invX;
        let tmin = t1 < t2 ? t1 : t2;
        let tmax = t1 > t2 ? t1 : t2;
        if (tmax < 0 || tmin >= closest) continue;

        t1 = (b.minY - oy) * invY;
        t2 = (b.maxY - oy) * invY;
        const tymin = t1 < t2 ? t1 : t2;
        const tymax = t1 > t2 ? t1 : t2;
        if (tymin > tmin) tmin = tymin;
        if (tymax < tmax) tmax = tymax;
        if (tmax < 0 || tmin > tmax || tmin >= closest) continue;

        t1 = (b.minZ - oz) * invZ;
        t2 = (b.maxZ - oz) * invZ;
        const tzmin = t1 < t2 ? t1 : t2;
        const tzmax = t1 > t2 ? t1 : t2;
        if (tzmin > tmin) tmin = tzmin;
        if (tzmax < tmax) tmax = tzmax;
        if (tmax >= 0 && tmin <= tmax && tmin < closest) {
          if (tmin > 0.05) closest = tmin;
        }
      }
      // Also occlude rays against staircases / ramps (RAMPS) so players under or behind stairs are properly hidden
      for (let i = 0, n = RAMPS.length; i < n; i++) {
        const r = RAMPS[i];
        let t1 = (r.minX - ox) * invX;
        let t2 = (r.maxX - ox) * invX;
        let tmin = t1 < t2 ? t1 : t2;
        let tmax = t1 > t2 ? t1 : t2;
        if (tmax < 0.05 || tmin >= closest) continue;

        t1 = (r.minZ - oz) * invZ;
        t2 = (r.maxZ - oz) * invZ;
        const tzmin = t1 < t2 ? t1 : t2;
        const tzmax = t1 > t2 ? t1 : t2;
        if (tzmin > tmin) tmin = tzmin;
        if (tzmax < tmax) tmax = tzmax;
        if (tmax < 0.05 || tmin > tmax || tmin >= closest) continue;

        const tEnter = tmin > 0.05 ? tmin : 0.05;
        const tExit = tmax < closest ? tmax : closest;
        const span = r.endVal - r.startVal;
        if (Math.abs(span) < 1e-5) continue;
        const slopeRate = (r.endY - r.startY) / span;
        const oCoord = r.axis === 'z' ? oz : ox;
        const dCoord = r.axis === 'z' ? dz : dx;
        // f(t) = rayY(t) - rampTopY(t) = f0 + fSlope * t; stair slab occupies [-0.65, 0.08]
        const f0 = oy - (r.startY + (oCoord - r.startVal) * slopeRate);
        const fSlope = dy - dCoord * slopeRate;
        const lo = -0.65, hi = 0.08;
        if (Math.abs(fSlope) < 1e-7) {
          if (f0 >= lo && f0 <= hi) closest = tEnter;
        } else {
          let ta = (lo - f0) / fSlope;
          let tb = (hi - f0) / fSlope;
          if (ta > tb) { const tmp = ta; ta = tb; tb = tmp; }
          const hitEnter = ta > tEnter ? ta : tEnter;
          const hitExit = tb < tExit ? tb : tExit;
          if (hitEnter <= hitExit && hitEnter < closest) {
            closest = hitEnter;
          }
        }
      }
      return closest;
    }

    function spawnShockwaveRing(x, y, z, colorHex, startRadius = 0.2, endRadius = 2.6, duration = 0.35, horizontal = true) {
      if (fxRings.length >= MAX_FX_RINGS) {
        const oldest = fxRings.shift();
        scene.remove(oldest.mesh);
        oldest.mat.dispose();
      }
      const mat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(colorHex),
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false
      });
      const mesh = new THREE.Mesh(SHARED_RING_GEO, mat);
      mesh.position.set(x, y, z);
      if (horizontal) mesh.rotation.x = -Math.PI / 2;
      else mesh.lookAt(camera.position);
      mesh.scale.setScalar(startRadius);
      scene.add(mesh);
      fxRings.push({ mesh, mat, startRadius, endRadius, life: duration, maxLife: duration, billboard: !horizontal });
    }

    function spawnFXLight(x, y, z, colorHex, intensity = 3.5, distance = 16, duration = 0.24) {
      // Reuse inactive or soonest-expiring pooled light — zero scene.add/remove shader stalls!
      let slot = fxLights[0];
      for (let i = 1; i < fxLights.length; i++) {
        if (fxLights[i].life < slot.life) slot = fxLights[i];
      }
      slot.light.color.set(colorHex);
      slot.light.position.set(x, y, z);
      slot.light.distance = distance;
      slot.light.intensity = intensity;
      slot.maxIntensity = intensity;
      slot.life = duration;
      slot.maxLife = duration;
    }

    function spawnSparkBurst(x, y, z, colorHex, count = 8, speed = 4.2, gravity = 8.0, sizeBase = 0.06, lifeBase = 0.32, upwardBias = 1.2) {
      const col = new THREE.Color(colorHex);
      const white = new THREE.Color(0xffffff);
      for (let i = 0; i < count; i++) {
        if (koParticles.length >= MAX_FX_PARTICLES) {
          const oldest = koParticles.shift();
          scene.remove(oldest.mesh);
          oldest.mat.dispose();
        }
        const useWhite = i % 3 === 0;
        const mat = new THREE.MeshBasicMaterial({
          color: useWhite ? white : col,
          transparent: true,
          opacity: 0.95,
          blending: THREE.AdditiveBlending,
          depthWrite: false
        });
        const sz = sizeBase * (0.7 + Math.random() * 0.7);
        const m = new THREE.Mesh(SHARED_SPARK_GEO, mat);
        m.scale.setScalar(sz);
        m.position.set(x + (Math.random() - 0.5) * 0.22, y + (Math.random() - 0.5) * 0.22, z + (Math.random() - 0.5) * 0.22);
        scene.add(m);
        const maxLife = lifeBase * (0.75 + Math.random() * 0.5);
        koParticles.push({
          mesh: m,
          mat,
          baseScale: sz,
          vx: (Math.random() - 0.5) * speed * 2,
          vy: upwardBias + (Math.random() - 0.3) * speed * 1.3,
          vz: (Math.random() - 0.5) * speed * 2,
          gravity,
          life: maxLife,
          maxLife
        });
      }
    }

    function spawnKOParticles(x, y, z, colorHex) {
      // Dramatic neon shard explosion + expanding shockwave ring + dynamic flash
      spawnSparkBurst(x, y + 1.2, z, colorHex, 28, 5.2, 5.0, 0.12, 0.85, 2.2);
      spawnShockwaveRing(x, y + 0.2, z, colorHex, 0.35, 4.2, 0.48, true);
      spawnShockwaveRing(x, y + 1.3, z, '#ffffff', 0.2, 2.5, 0.32, false);
      spawnFXLight(x, y + 1.4, z, colorHex, 4.8, 22, 0.35);
    }

    function spawnChestBurst(x, y, z) {
      spawnSparkBurst(x, y + 1.0, z, '#ffdd44', 18, 3.4, 3.2, 0.09, 0.72, 3.2);
      spawnShockwaveRing(x, y + 0.15, z, '#ffbb00', 0.3, 3.2, 0.45, true);
      spawnFXLight(x, y + 1.4, z, '#ffdd44', 3.6, 16, 0.32);
    }

    function spawnRespawnFX(x, y, z, colorHex) {
      spawnSparkBurst(x, y + 0.8, z, colorHex, 14, 2.2, -2.5, 0.09, 0.65, 2.8);
      spawnShockwaveRing(x, y + 0.12, z, colorHex, 0.25, 2.4, 0.42, true);
    }

    function buildWorldWeaponMesh(wIdx, accentMat, bodyMat, darkMat, rarityColorOverride = null) {
      const wDef = WEAPONS[wIdx] || WEAPONS[0];
      const rarMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(rarityColorOverride || wDef.rarityColor || wDef.color || '#00ffff'),
        transparent: true,
        opacity: 1
      });
      const root = new THREE.Group();
      root.userData.disposableMats = [rarMat];
      const addBox = (w, h, d, mat, x = 0, y = 0, z = 0) => {
        const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
        m.position.set(x, y, z);
        root.add(m);
        return m;
      };
      const addCyl = (rt, rb, len, segs, mat, x = 0, y = 0, z = 0) => {
        const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, len, segs), mat);
        m.rotation.x = Math.PI / 2;
        m.position.set(x, y, z);
        root.add(m);
        return m;
      };

      // All world weapons face +Z (matching remote avatar & victory stage orientation)
      if (wIdx === 1) {
        // Twin Striker: wide dual-barrel blaster
        addBox(0.20, 0.14, 0.56, bodyMat, 0, 0, 0.10);
        addCyl(0.032, 0.032, 0.42, 8, darkMat, -0.055, 0.02, 0.54);
        addCyl(0.032, 0.032, 0.42, 8, darkMat,  0.055, 0.02, 0.54);
        addBox(0.045, 0.045, 0.05, accentMat, -0.055, 0.02, 0.76);
        addBox(0.045, 0.045, 0.05, accentMat,  0.055, 0.02, 0.76);
        addBox(0.18, 0.024, 0.44, rarMat, 0, 0.08, 0.14);
      } else if (wIdx === 2) {
        // Nova Scatter: chunky heavy shotgun
        addBox(0.17, 0.18, 0.58, bodyMat, 0, 0, 0.08);
        addCyl(0.052, 0.052, 0.46, 8, darkMat, 0, 0.045, 0.52);
        addCyl(0.038, 0.038, 0.40, 8, bodyMat, 0, -0.035, 0.48);
        addBox(0.14, 0.08, 0.18, rarMat, 0, -0.04, 0.44);
        addBox(0.12, 0.07, 0.06, accentMat, 0, 0.045, 0.76);
      } else if (wIdx === 3) {
        // Vortex SMG: compact stubby SMG
        addBox(0.12, 0.14, 0.42, bodyMat, 0, 0.01, 0.08);
        addCyl(0.026, 0.026, 0.24, 8, darkMat, 0, 0.03, 0.38);
        addBox(0.045, 0.16, 0.07, darkMat, 0, -0.12, 0.14);
        addBox(0.035, 0.12, 0.04, bodyMat, 0, -0.10, 0.28);
        addBox(0.13, 0.024, 0.34, rarMat, 0, 0.05, 0.10);
        addBox(0.055, 0.055, 0.04, accentMat, 0, 0.03, 0.51);
      } else if (wIdx === 4) {
        // Hyper Railgun: long dual-rail sniper with coils & scope
        addBox(0.13, 0.15, 0.62, bodyMat, 0, 0, 0.06);
        addBox(0.035, 0.05, 0.76, darkMat, -0.045, 0.02, 0.62);
        addBox(0.035, 0.05, 0.76, darkMat,  0.045, 0.02, 0.62);
        for (let z = 0.36; z <= 0.88; z += 0.17) addBox(0.11, 0.08, 0.03, rarMat, 0, 0.02, z);
        addCyl(0.036, 0.042, 0.28, 8, darkMat, 0, 0.13, 0.12);
        addBox(0.06, 0.06, 0.05, accentMat, 0, 0.02, 1.02);
      } else if (wIdx === 5) {
        // Triple Pulse: 3-barrel burst rifle
        addBox(0.15, 0.16, 0.56, bodyMat, 0, 0, 0.08);
        addCyl(0.024, 0.024, 0.42, 8, darkMat, 0, 0.065, 0.54);
        addCyl(0.024, 0.024, 0.42, 8, darkMat, -0.045, -0.005, 0.54);
        addCyl(0.024, 0.024, 0.42, 8, darkMat,  0.045, -0.005, 0.54);
        addBox(0.05, 0.06, 0.36, darkMat, 0, 0.12, 0.12);
        addBox(0.11, 0.09, 0.04, accentMat, 0, 0.025, 0.76);
        addBox(0.16, 0.024, 0.44, rarMat, 0, 0.04, 0.10);
      } else if (wIdx === 6) {
        // Solar DMR: long precision rifle with scope
        addBox(0.13, 0.15, 0.62, bodyMat, 0, 0, 0.08);
        addCyl(0.03, 0.034, 0.58, 8, darkMat, 0, 0.035, 0.64);
        addCyl(0.034, 0.038, 0.32, 8, darkMat, 0, 0.135, 0.15);
        addBox(0.145, 0.03, 0.42, rarMat, 0, 0.03, 0.20);
        addBox(0.07, 0.07, 0.05, accentMat, 0, 0.035, 0.94);
      } else if (wIdx === 7) {
        // Neon Knife: glowing cybernetic energy blade
        addBox(0.046, 0.052, 0.22, darkMat, 0, -0.03, 0.04);
        addBox(0.12, 0.034, 0.04, bodyMat, 0, -0.01, 0.16);
        addBox(0.022, 0.075, 0.42, bodyMat, 0, 0.01, 0.38);
        addBox(0.026, 0.024, 0.44, rarMat, 0, 0.048, 0.39);
        addBox(0.026, 0.018, 0.38, accentMat, 0, -0.024, 0.37);
        const tip = addBox(0.022, 0.052, 0.12, rarMat, 0, 0.018, 0.62);
        tip.rotation.x = -0.25;
      } else if (wIdx === 8) {
        // Arc Shredder: bulky wide shock-cannon
        addBox(0.22, 0.18, 0.52, bodyMat, 0, 0, 0.08);
        addBox(0.04, 0.06, 0.48, darkMat, -0.11, 0.02, 0.50);
        addBox(0.04, 0.06, 0.48, darkMat,  0.11, 0.02, 0.50);
        addBox(0.045, 0.045, 0.08, accentMat, -0.11, 0.02, 0.76);
        addBox(0.045, 0.045, 0.08, accentMat,  0.11, 0.02, 0.76);
        addCyl(0.04, 0.04, 0.32, 8, rarMat, -0.13, 0.02, 0.14);
        addCyl(0.04, 0.04, 0.32, 8, rarMat,  0.13, 0.02, 0.14);
        addBox(0.10, 0.08, 0.24, accentMat, 0, 0.02, 0.46);
      } else if (wIdx === 9) {
        // Ion Pistol: sleek compact sidearm
        addBox(0.09, 0.11, 0.36, bodyMat, 0, 0.02, 0.14);
        addBox(0.06, 0.12, 0.08, darkMat, 0, -0.08, 0.04);
        addBox(0.095, 0.024, 0.30, rarMat, 0, 0.08, 0.16);
        addBox(0.06, 0.06, 0.04, accentMat, 0, 0.025, 0.34);
      } else {
        // 0: Pulse Carbine (classic balanced laser rifle)
        addBox(0.14, 0.16, 0.65, bodyMat, 0, 0, 0.14);
        addBox(0.07, 0.07, 0.35, darkMat, 0, 0.03, 0.59);
        addBox(0.15, 0.025, 0.55, accentMat, 0, 0.04, 0.19);
        addBox(0.06, 0.025, 0.42, rarMat, 0, 0.09, 0.22);
        addBox(0.09, 0.09, 0.05, accentMat, 0, 0.03, 0.77);
      }
      return root;
    }

    function syncEntityWeapon(ent) {
      if (!ent || !ent.weaponMount) return;
      const wIdx = ent.data.weaponIdx || 0;
      if (ent.equippedWeaponIdx === wIdx && ent.weaponMount.children.length > 0) return;
      // Clean up old weapon mesh & rarity material
      while (ent.weaponMount.children.length > 0) {
        const old = ent.weaponMount.children[0];
        ent.weaponMount.remove(old);
        if (old.userData && old.userData.disposableMats) {
          for (const m of old.userData.disposableMats) {
            const idx = ent.materials.indexOf(m);
            if (idx >= 0) ent.materials.splice(idx, 1);
            m.dispose();
          }
        }
      }
      const mesh = buildWorldWeaponMesh(wIdx, ent.neonMat, ent.armorMat, ent.rifleMat);
      ent.weaponMount.add(mesh);
      if (mesh.userData && mesh.userData.disposableMats) {
        for (const m of mesh.userData.disposableMats) ent.materials.push(m);
      }
      ent.equippedWeaponIdx = wIdx;
      drawEntityHP(ent);
    }

    function createArmorAvatar(p) {
      const group = new THREE.Group();
      const armorMat = new THREE.MeshStandardMaterial({ color: 0x1a1e26, metalness: 0.65, roughness: 0.35, transparent: true, opacity: 1 });
      const neonMat  = new THREE.MeshBasicMaterial({ color: new THREE.Color(p.color), transparent: true, opacity: 1 });
      const rifleMat = new THREE.MeshStandardMaterial({ color: 0x0b0c0f, transparent: true, opacity: 1 });

      // Legs & Upper Body group (upperGroup drops & compresses when crouching to shrink hitbox!)
      const legL = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.85, 0.34), armorMat);
      legL.position.set(-0.22, 0.425, 0);
      const legR = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.85, 0.34), armorMat);
      legR.position.set(0.22, 0.425, 0);

      // Neon propulsion thruster pads + glowing downward flame cones under both boots (visible in Ascend!)
      const flameMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(p.color), transparent: true, opacity: 0.88, depthWrite: false });
      const coreMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.92, depthWrite: false });
      const makeBootJet = (xOff) => {
        const jetGrp = new THREE.Group();
        jetGrp.position.set(xOff, 0.04, 0);
        const pad = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.10, 0.38), neonMat);
        const outerFlame = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.02, 0.68, 8), flameMat);
        outerFlame.position.y = -0.36;
        const innerFlame = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.01, 0.42, 6), coreMat);
        innerFlame.position.y = -0.22;
        jetGrp.add(pad, outerFlame, innerFlame);
        jetGrp.visible = false;
        return jetGrp;
      };
      const footGlowL = makeBootJet(-0.22);
      const footGlowR = makeBootJet(0.22);

      const upperGroup = new THREE.Group();

      // Torso (hit target)
      const bodyMesh = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.95, 0.48), armorMat);
      bodyMesh.position.set(0, 1.32, 0);
      bodyMesh.userData = { entityId: p.id, part: 'body' };

      // Glowing chest core & shoulder highlights
      const chestNeon = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.22, 0.51), neonMat);
      chestNeon.position.set(0, 1.42, 0);
      const shL = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.22, 0.5), neonMat);
      shL.position.set(-0.56, 1.66, 0);
      const shR = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.22, 0.5), neonMat);
      shR.position.set(0.56, 1.66, 0);

      // Helmet / Head (headshot target)
      const headMesh = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.52, 0.52), armorMat);
      headMesh.position.set(0, 2.08, 0);
      headMesh.userData = { entityId: p.id, part: 'head' };

      const visor = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.16, 0.14), neonMat);
      visor.position.set(0, 2.1, 0.22);

      // Equipped 3D weapon mount held forward in the exact facing/aiming (+Z) direction
      const weaponMount = new THREE.Group();
      weaponMount.position.set(0.44, 1.38, 0.24);

      upperGroup.add(bodyMesh, chestNeon, shL, shR, headMesh, visor, weaponMount);

      // High-res Floating Nametag + HP Bar + Equipped Weapon Label: only visible when player is on-screen & in line-of-sight
      const hpCanvas = document.createElement('canvas');
      hpCanvas.width = 320; hpCanvas.height = 114;
      const hpCtx = hpCanvas.getContext('2d');
      const hpTex = new THREE.CanvasTexture(hpCanvas);
      const hpSprite = new THREE.Sprite(new THREE.SpriteMaterial({
        map: hpTex,
        transparent: true,
        depthTest: false, // Strictly gated by per-frame on-screen + LOS raycast so it never clips into ceilings/cover
        depthWrite: false
      }));
      hpSprite.scale.set(2.65, 0.94, 1);
      hpSprite.position.set(0, 3.08, 0);
      hpSprite.visible = false;

      group.add(legL, legR, footGlowL, footGlowR, upperGroup, hpSprite);
      group.position.set(p.x, p.y, p.z);
      scene.add(group);

      const ent = {
        data: p,
        group,
        legL,
        legR,
        footGlowL,
        footGlowR,
        upperGroup,
        weaponMount,
        armorMat,
        neonMat,
        rifleMat,
        equippedWeaponIdx: -1,
        headMesh,
        bodyMesh,
        hpSprite,
        hpCanvas,
        hpCtx,
        hpTex,
        materials: [armorMat, neonMat, rifleMat],
        crouchAmt: 0,
        fadingOut: false,
        fadeTimer: 0,
        fadeStartY: p.y
      };
      syncEntityWeapon(ent);
      return ent;
    }

    function startEntityKOFade(ent) {
      if (!ent || ent.fadingOut) return;
      ent.fadingOut = true;
      ent.fadeTimer = 0;
      ent.fadeStartY = ent.group.position.y;
      ent.hpSprite.visible = false;
      ent.group.visible = true;
      spawnKOParticles(ent.group.position.x, ent.group.position.y, ent.group.position.z, ent.data.color);
    }

    function resetEntityVisual(ent) {
      if (!ent) return;
      ent.fadingOut = false;
      ent.fadeTimer = 0;
      ent.group.rotation.x = 0;
      for (const m of ent.materials) m.opacity = 1;
      ent.group.visible = true;
      spawnRespawnFX(ent.group.position.x, ent.group.position.y, ent.group.position.z, ent.data.color);
    }

    function drawEntityHP(ent) {
      const { hpCtx, hpCanvas, hpTex, data } = ent;
      const w = hpCanvas.width, h = hpCanvas.height;
      hpCtx.clearRect(0, 0, w, h);

      // Dark translucent nametag pill backdrop for high readability
      hpCtx.fillStyle = 'rgba(4, 8, 16, 0.78)';
      hpCtx.fillRect(10, 4, w - 20, 42);
      hpCtx.strokeStyle = data.color;
      hpCtx.lineWidth = 2.5;
      hpCtx.strokeRect(10, 4, w - 20, 42);

      // Large, crisp bold username
      hpCtx.fillStyle = '#ffffff';
      hpCtx.font = '900 25px Orbitron, Rajdhani, sans-serif';
      hpCtx.textAlign = 'center';
      hpCtx.textBaseline = 'middle';
      hpCtx.shadowColor = data.color;
      hpCtx.shadowBlur = 8;
      hpCtx.fillText(data.name, w / 2, 26);
      hpCtx.shadowBlur = 0;

      // Bold neon HP bar underneath (glowing cyan IMMUNE overlay while spawn-protected)
      const isImm = isEntityImmune(data);
      hpCtx.fillStyle = 'rgba(0, 0, 0, 0.85)';
      hpCtx.fillRect(18, 54, w - 36, 22);

      const pct = Math.max(0, Math.min(1, data.hp / (data.maxHp || 100)));
      if (isImm) {
        const grad = hpCtx.createLinearGradient(22, 58, w - 22, 58);
        grad.addColorStop(0, '#00b8ff');
        grad.addColorStop(0.5, '#8cfaff');
        grad.addColorStop(1, '#ffffff');
        hpCtx.fillStyle = grad;
        hpCtx.shadowColor = '#00f0ff';
        hpCtx.shadowBlur = 12;
        hpCtx.fillRect(22, 58, (w - 44) * pct, 14);
        hpCtx.strokeStyle = '#9bfaff';
        hpCtx.lineWidth = 3;
        hpCtx.strokeRect(18, 54, w - 36, 22);
        hpCtx.shadowBlur = 10;
        hpCtx.fillStyle = '#021622';
        hpCtx.font = '900 14px Orbitron, Rajdhani, sans-serif';
        hpCtx.textAlign = 'center';
        hpCtx.textBaseline = 'middle';
        hpCtx.fillText('IMMUNE', w / 2, 65.5);
        hpCtx.shadowBlur = 0;
      } else {
        hpCtx.fillStyle = data.color;
        hpCtx.fillRect(22, 58, (w - 44) * pct, 14);

        hpCtx.strokeStyle = data.color;
        hpCtx.lineWidth = 3;
        hpCtx.strokeRect(18, 54, w - 36, 22);
      }

      // Equipped weapon badge & label underneath HP bar
      const wDef = WEAPONS[data.weaponIdx || 0] || WEAPONS[0];
      const wColor = wDef.rarityColor || wDef.color || '#00ffff';
      hpCtx.fillStyle = 'rgba(4, 8, 16, 0.82)';
      hpCtx.fillRect(28, 82, w - 56, 26);
      hpCtx.strokeStyle = wColor;
      hpCtx.lineWidth = 2;
      hpCtx.strokeRect(28, 82, w - 56, 26);
      hpCtx.fillStyle = wColor;
      hpCtx.font = '800 16px Orbitron, Rajdhani, sans-serif';
      hpCtx.textAlign = 'center';
      hpCtx.textBaseline = 'middle';
      hpCtx.fillText(wDef.name, w / 2, 95);
      hpTex.needsUpdate = true;
    }

    // On-screen frustum + line-of-sight check: returns true only when player is actually visible on-screen
    const losRaycaster = new THREE.Raycaster();
    const _camFwd = new THREE.Vector3();
    const _samplePt = new THREE.Vector3();
    const _toPt = new THREE.Vector3();
    const _projPt = new THREE.Vector3();

    function isEntityVisibleFromCamera(ent) {
      if (!ent || ent.data.dead || !ent.group.visible) return false;
      camera.getWorldDirection(_camFwd);

      const gx = ent.group.position.x;
      const gy = ent.group.position.y;
      const gz = ent.group.position.z;

      // Facing + range check
      _toPt.set(gx - camera.position.x, (gy + 1.45) - camera.position.y, gz - camera.position.z);
      const approxDist = _toPt.length();
      if (approxDist > 145) return false;
      if (_toPt.dot(_camFwd) <= 0) return false;

      // Strict on-screen viewport check (NDC x/y within [-1.04, 1.04])
      _projPt.set(gx, gy + 1.5, gz).project(camera);
      if (Math.abs(_projPt.x) > 1.04 || Math.abs(_projPt.y) > 1.04 || _projPt.z < -1 || _projPt.z > 1) {
        return false;
      }

      // Fast AABB + stair-slab line-of-sight against world geometry (strictly inside actual body height)
      const isCrouched = !!(ent.data.crouching || ent.crouchAmt > 0.35);
      const offsets = isCrouched ? [1.36, 0.95, 0.58] : [1.92, 1.32, 0.78];
      const cx = camera.position.x, cy = camera.position.y, cz = camera.position.z;
      for (let i = 0; i < 3; i++) {
        const dx = gx - cx;
        const dy = (gy + offsets[i]) - cy;
        const dz = gz - cz;
        const dist = Math.hypot(dx, dy, dz);
        if (dist < 0.2) return true;
        const inv = 1 / dist;
        const hitD = raycastWorldDist(cx, cy, cz, dx * inv, dy * inv, dz * inv, dist);
        if (hitD >= dist - 0.18) return true;
      }
      return false;
    }

    let lastHpVisCheckAt = 0;
    function updateEntityHPVisibility() {
      const now = performance.now();
      const doLos = (now - lastHpVisCheckAt) >= 85;
      if (doLos) lastHpVisCheckAt = now;
      for (const id in entities) {
        const ent = entities[id];
        if (doLos) ent._lastLosVis = isEntityVisibleFromCamera(ent);
        const visible = !!ent._lastLosVis && !ent.data.dead && ent.group.visible;
        ent.hpSprite.visible = visible;
        if (visible) {
          // Scale nametag smoothly with distance so it stays big & readable across the arena
          const dist = camera.position.distanceTo(ent.group.position);
          const sf = Math.max(1.0, Math.min(3.8, dist / 13));
          ent.hpSprite.scale.set(2.65 * sf, 0.94 * sf, 1);
          ent.hpSprite.position.y = 3.08 + (sf - 1) * 0.42;
        }
      }
    }

    // =========================================================
    // GLOWING NEON LASER BEAMS (CLIPPED AGAINST WALLS & FLOORS)
    // =========================================================
    const activeBeams = [];
    const beamClipRaycaster = new THREE.Raycaster();

    const _beamUpVec = new THREE.Vector3(0, 1, 0);
    const _beamMuzzleTmp = new THREE.Vector3();
    const _beamDirTmp = new THREE.Vector3();

    function spawnLaserBeam(from, to, colorHex, attachToLocalMuzzle = false) {
      const start = new THREE.Vector3(from.x, from.y, from.z);
      const end   = new THREE.Vector3(to.x, to.y, to.z);
      const dirVec = end.clone().sub(start);
      let dist = dirVec.length();
      if (dist < 0.05) return;

      // Fast AABB clip against arena walls, pillars, and floors so lasers never pass through walls
      const dirNorm = dirVec.divideScalar(dist);
      let hitWall = false;
      if (dist > 0.1) {
        const sx = start.x + dirNorm.x * 0.06;
        const sy = start.y + dirNorm.y * 0.06;
        const sz = start.z + dirNorm.z * 0.06;
        const maxClip = dist - 0.06;
        const hitD = raycastWorldDist(sx, sy, sz, dirNorm.x, dirNorm.y, dirNorm.z, maxClip);
        if (hitD < maxClip - 0.01) {
          end.set(sx + dirNorm.x * hitD, sy + dirNorm.y * hitD, sz + dirNorm.z * hitD);
          dist = hitD + 0.06;
          hitWall = true;
          if (dist < 0.05) return;
        }
      }

      // Wall/floor impact sparks + quick glow ring
      if (hitWall || dist < 115) {
        spawnSparkBurst(end.x, end.y, end.z, colorHex, hitWall ? 6 : 4, 3.0, 9.0, 0.055, 0.24, 0.8);
        if (hitWall) spawnShockwaveRing(end.x, end.y, end.z, colorHex, 0.08, 0.55, 0.18, false);
      }

      if (activeBeams.length >= MAX_ACTIVE_BEAMS) {
        const oldB = activeBeams.shift();
        scene.remove(oldB.mesh);
        oldB.mat.dispose();
        oldB.haloMat.dispose();
      }
      const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(colorHex), transparent: true, opacity: 0.98 });
      const beam = new THREE.Mesh(SHARED_BEAM_GEO, mat);
      beam.frustumCulled = false;

      beam.position.copy(start).lerp(end, 0.5);
      beam.scale.set(1, dist, 1);
      beam.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), end.clone().sub(start).normalize());
      scene.add(beam);

      const haloMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(colorHex), transparent: true, opacity: 0.38, depthWrite: false });
      const halo = new THREE.Mesh(SHARED_HALO_GEO, haloMat);
      halo.frustumCulled = false;
      beam.add(halo);

      const maxLife = attachToLocalMuzzle ? 0.11 : 0.15;
      activeBeams.push({
        mesh: beam,
        mat,
        haloMat,
        life: maxLife,
        maxLife,
        end: end.clone(),
        baseDist: dist,
        attachToLocalMuzzle
      });
    }

    // =========================================================
    // LOCAL PLAYER STATE & OPTIMAL FPS MOUSE LOOK + CONTROLS
    // =========================================================
    let mode = null; // 'online' | 'offline'
    let socket = null;
    isPlaying = false;
    let isPaused = false;
    let pointerLocked = false;
    let lockAcquiredAt = 0;

    // Persisted FPS look settings (default: A/D strafes, full Mouse look/aim)
    const settings = {
      sens: Math.max(0.25, Math.min(2.5, parseFloat(localStorage.getItem('laser_sens')) || 1.0)),
      invertY: localStorage.getItem('laser_invertY') === 'true',
      adMode: localStorage.getItem('laser_adMode_v3') === 'turn' ? 'turn' : 'strafe',
      autoFire: false
    };

    const optSens = document.getElementById('opt-sens');
    const optSensVal = document.getElementById('opt-sens-val');
    const optInvert = document.getElementById('opt-invert');
    const optAutoFire = document.getElementById('opt-auto-fire');
    const optAdMode = document.getElementById('opt-ad-mode');
    const optMusic = document.getElementById('opt-music');
    const optMusicVal = document.getElementById('opt-music-val');
    const hudControlsEl = document.getElementById('hud-controls');

    var settingsUIReady = false;
    function syncSettingsUI() {
      optSens.value = settings.sens;
      optSensVal.textContent = settings.sens.toFixed(2) + 'x';
      optInvert.checked = settings.invertY;
      if (optAutoFire) optAutoFire.checked = !!settings.autoFire;
      optAdMode.value = settings.adMode;
      const mPct = MUSIC.getVolumePct();
      optMusic.value = mPct;
      optMusicVal.textContent = mPct + '%';
      const moveHint = settings.adMode === 'turn' ? 'W/S: Move &bull; A/D: Turn' : 'WASD: Move &amp; Strafe';
      const airHint = currentGameMode === 'ascend'
        ? 'SHIFT: Crouch / Slow in Air &bull; SHIFT+SPACE: Roll &bull; HOLD SPACE: Fly'
        : 'SHIFT: Crouch/Crawl &bull; SHIFT+SPACE: Roll &bull; SPACE: Jump';
      hudControlsEl.innerHTML = `${moveHint} &bull; ${airHint}<br/>L-CLICK: Shoot &bull; R-CLICK: Zoom &bull; R: Reload &bull; T/ENTER: Chat &bull; HOLD Z: Emotes &bull; ESC: Settings`;
      const mobJumpEl = document.getElementById('mob-jump-btn');
      if (mobJumpEl) mobJumpEl.textContent = currentGameMode === 'ascend' ? 'FLY' : 'JUMP';
    }
    settingsUIReady = true;
    syncSettingsUI();

    document.getElementById('settings-panel').addEventListener('click', (e) => e.stopPropagation());
    optSens.addEventListener('input', () => {
      settings.sens = parseFloat(optSens.value) || 1.0;
      localStorage.setItem('laser_sens', settings.sens);
      syncSettingsUI();
    });
    optInvert.addEventListener('change', () => {
      settings.invertY = optInvert.checked;
      localStorage.setItem('laser_invertY', settings.invertY);
    });
    if (optAutoFire) {
      optAutoFire.addEventListener('change', () => {
        settings.autoFire = optAutoFire.checked;
      });
    }
    optAdMode.addEventListener('change', () => {
      settings.adMode = optAdMode.value === 'turn' ? 'turn' : 'strafe';
      localStorage.setItem('laser_adMode_v3', settings.adMode);
      syncSettingsUI();
    });
    optMusic.addEventListener('input', () => {
      MUSIC.setVolume(parseInt(optMusic.value, 10) || 0);
      optMusicVal.textContent = MUSIC.getVolumePct() + '%';
    });

    // Local KO state & countdown ring elements
    const KO_RING_CIRCUMFERENCE = 2 * Math.PI * 58;
    const koOverlayEl = document.getElementById('ko-overlay');
    const koRingProgressEl = document.getElementById('ko-ring-progress');
    const koTimerNumEl = document.getElementById('ko-timer-num');
    const koByEl = document.getElementById('ko-by');
    let localKOStart = 0;
    let localKODuration = 2500;

    function startLocalKO(durationMs = 2500, killerName = '', headshot = false) {
      localPlayer.dead = true;
      localPlayer.crouching = false;
      localPlayer.crouchAmt = 0;
      localPlayer.rollTimer = 0;
      localPlayer.rollDelayTimer = 0;
      localPlayer.rollCooldown = 0;
      stanceBadgeEl.style.display = 'none';
      localKOStreak = 0;
      localPlayer._airStreak = 0;
      localPlayer._airStreakWhole = 0;
      cancelReload();
      clearBurstTimers();
      mouseDown = false;
      mobRapidFireOn = false;
      const mFireBtnKo = document.getElementById('mob-fire-btn');
      if (mFireBtnKo) { mFireBtnKo.classList.remove('active'); mFireBtnKo.textContent = 'FIRE'; }
      localKOStart = performance.now();
      localKODuration = durationMs;
      muzzleFlashLife = 0;
      muzzleFlashCore.visible = false;
      muzzleFlashGlow.visible = false;
      muzzleLight.intensity = 0;
      gunGroup.visible = false;
      document.getElementById('crosshair').style.opacity = '0';
      if (koByEl) {
        koByEl.textContent = killerName ? `KO'D BY ${killerName}${headshot ? ' [HEADSHOT]' : ''}` : '';
      }
      const koSubEl = document.getElementById('ko-sub');
      if (durationMs <= 0 || suddenDeathActive) {
        koRingProgressEl.style.strokeDashoffset = String(KO_RING_CIRCUMFERENCE);
        koTimerNumEl.textContent = 'OUT';
        koSubEl.textContent = 'SUDDEN DEATH — NO RESPAWNS • WAITING FOR MATCH END';
      } else {
        koRingProgressEl.style.strokeDashoffset = '0';
        koTimerNumEl.textContent = (durationMs / 1000).toFixed(1);
        koSubEl.textContent = durationMs > 2500
          ? `RESPAWN DELAY INCREASED (${(durationMs / 1000).toFixed(1)}s) — WEAPON DROPPED`
          : 'WEAPON DROPPED — RESPAWNING WITH PULSE CARBINE';
      }
      koOverlayEl.classList.add('active');
      SFX.setBooster(0);
    }

    const SPAWN_IMMUNITY_MS = 3000;
    function isEntityImmune(data, nowMs = performance.now()) {
      if (!data) return false;
      return !!data.immune || nowMs < (data.immuneUntil || 0);
    }

    function endLocalKO() {
      localPlayer.dead = false;
      if (isPlaying) MUSIC.setMode('combat');
      gunGroup.visible = true;
      document.getElementById('crosshair').style.opacity = '1';
      koOverlayEl.classList.remove('active');
    }

    const localPlayer = {
      id: 'local',
      name: 'YOU',
      color: NEON_COLORS[Math.floor(Math.random() * NEON_COLORS.length)],
      x: 0, y: 0, z: 34,
      vx: 0, vy: 0, vz: 0,
      yaw: 0, pitch: 0,
      hp: 100, maxHp: 100,
      score: 0, kos: 0, deaths: 0,
      dead: false,
      onGround: false,
      peakY: 0,
      crouching: false,
      crouchAmt: 0,
      rollTimer: 0,
      rollDelayTimer: 0,
      rollCooldown: 0,
      rollDirX: 0,
      rollDirZ: 0,
      rollSide: 0,
      lastDamagedAt: 0,
      healAccum: 0,
      weaponIdx: 0,
      inventory: [0],
      ammoByWeapon: { 0: WEAPONS[0].magSize },
      reloading: false,
      reloadStart: 0,
      reloadDuration: 0,
      weapon: WEAPONS[0],
      lastShot: 0
    };

    const reloadTrackEl = document.getElementById('reload-track');
    const reloadFillEl = document.getElementById('reload-fill');
    const chReloadEl = document.getElementById('crosshair-reload');
    const chReloadFillEl = document.getElementById('crosshair-reload-fill');
    const burstTimers = new Set();

    function clearBurstTimers() {
      for (const t of burstTimers) clearTimeout(t);
      burstTimers.clear();
    }

    function cancelReload() {
      if (!localPlayer.reloading) return;
      localPlayer.reloading = false;
      reloadTrackEl.classList.remove('active');
      chReloadEl.style.display = 'none';
      updateHUD();
    }

    function startReload() {
      if (localPlayer.dead || !isPlaying || isPaused || localPlayer.reloading) return;
      const w = localPlayer.weapon;
      if (w.isMelee) return;
      const curAmmo = localPlayer.ammoByWeapon[w.idx] ?? w.magSize;
      if (curAmmo >= w.magSize) return;
      clearBurstTimers();
      localPlayer.reloading = true;
      localPlayer.reloadStart = performance.now();
      localPlayer.reloadDuration = w.reloadMs || 1400;
      reloadTrackEl.classList.add('active');
      reloadFillEl.style.width = '0%';
      chReloadEl.style.display = 'flex';
      chReloadFillEl.style.width = '0%';
      SFX.reloadStart();
      updateHUD();
    }

    const WEAPON_RARITY_RANK = [1, 3, 4, 3, 5, 3, 4, 0, 5, 2];
    const WEAPON_POWER = [10, 25, 55, 35, 80, 40, 60, 5, 85, 20];
    function pickBestWeapon(inv) {
      if (!Array.isArray(inv) || inv.length === 0) return 0;
      let best = inv[0], bestPow = WEAPON_POWER[best] || 0;
      for (const w of inv) {
        const pow = WEAPON_POWER[w] || 0;
        if (pow > bestPow) { bestPow = pow; best = w; }
      }
      return best;
    }

    function setLocalWeapon(idx, inv = null, resetAmmo = false) {
      cancelReload();
      clearBurstTimers();
      if (resetAmmo) localPlayer.ammoByWeapon = {};
      if (Array.isArray(inv)) {
        localPlayer.inventory = inv.slice();
      }
      const safeIdx = Math.max(0, Math.min(WEAPONS.length - 1, idx || 0));
      if (!localPlayer.inventory.includes(safeIdx)) localPlayer.inventory.unshift(safeIdx);
      if (!localPlayer.inventory.some(w => w !== 7)) localPlayer.inventory.unshift(0);
      if (!localPlayer.inventory.includes(7)) localPlayer.inventory.push(7);
      for (const wId of localPlayer.inventory) {
        if (localPlayer.ammoByWeapon[wId] === undefined) {
          localPlayer.ammoByWeapon[wId] = (WEAPONS[wId] || WEAPONS[0]).magSize;
        }
      }
      localPlayer.weaponIdx = safeIdx;
      localPlayer.weapon = WEAPONS[safeIdx];
      gunRarityMat.color.set(localPlayer.weapon.rarityColor);
      buildViewmodelForWeapon(safeIdx);
      if (IS_MOBILE && typeof renderMobileWeaponBar === 'function') renderMobileWeaponBar();
      updateHUD();
    }

    function switchWeaponBySlotIndex(slotIdx) {
      if (localPlayer.dead || !isPlaying || isPaused) return;
      if (slotIdx < 0 || slotIdx >= localPlayer.inventory.length) return;
      const targetW = localPlayer.inventory[slotIdx];
      if (targetW === localPlayer.weaponIdx) return;
      setLocalWeapon(targetW);
      gunRecoil = 0.14;
      SFX.switch();
      if (mode === 'online' && socket) socket.emit('sw', targetW);
    }

    function cycleWeapon(delta) {
      if (localPlayer.dead || !isPlaying || isPaused) return;
      const inv = localPlayer.inventory;
      if (inv.length <= 1) return;
      const curPos = Math.max(0, inv.indexOf(localPlayer.weaponIdx));
      const nextPos = (curPos + delta + inv.length) % inv.length;
      switchWeaponBySlotIndex(nextPos);
    }

    let shakeIntensity = 0;
    let gunRecoil = 0;
    let swayX = 0;
    let swayY = 0;
    let walkBobPhase = 0;
    const keys = {};
    let mouseDown = false;
    let mobRapidFireOn = false;

    function requestOptimalPointerLock() {
      if (IS_MOBILE) {
        isPaused = false;
        document.getElementById('pause-overlay').style.display = 'none';
        MUSIC.start();
        return;
      }
      const el = renderer.domElement;
      if (!el.requestPointerLock) return;
      try {
        // Request unadjusted (raw) mouse movement when supported so OS acceleration doesn't affect FPS aim
        const promise = el.requestPointerLock({ unadjustedMovement: true });
        if (promise && typeof promise.catch === 'function') {
          promise.catch(() => {
            try { el.requestPointerLock(); } catch (_) {}
          });
        }
      } catch (_) {
        try { el.requestPointerLock(); } catch (__) {}
      }
    }

    document.addEventListener('pointerlockchange', () => {
      if (isUnloading || IS_MOBILE) return;
      pointerLocked = document.pointerLockElement === renderer.domElement;
      if (pointerLocked) {
        lockAcquiredAt = performance.now();
        isPaused = false;
        document.getElementById('pause-overlay').style.display = 'none';
        MUSIC.start();
      } else {
        mouseDown = false;
        adsDown = false;
        for (const k in keys) keys[k] = false;
        if (isPlaying && !chatOpen) {
          isPaused = true;
          openSettingsOverlay(true);
        }
      }
    });

    let chatOpen = false;
    const chatDockEl = document.getElementById('chat-dock');
    const chatInputEl = document.getElementById('chat-input');
    const chatEmoteBarEl = document.getElementById('chat-emote-bar');
    let WHEEL_EMOTES = PROGRESSION.getEquippedEmotes();
    const emoteWheelEl = document.getElementById('emote-wheel');
    const emoteWheelCenterEl = document.getElementById('emote-wheel-center');
    const emoteWheelDotEl = document.getElementById('emote-wheel-dot');
    let emoteWheelOpen = false;
    let wheelCursorX = 0, wheelCursorY = 0;
    let wheelSelectedIdx = -1;
    let wheelSlotEls = [];

    // Build / refresh the 4 equipped radial emote slots (Up, Right, Down, Left) & chat dock buttons
    function syncEmoteWheelUI() {
      WHEEL_EMOTES = PROGRESSION.getEquippedEmotes();
      for (const el of wheelSlotEls) el.remove();
      wheelSlotEls = WHEEL_EMOTES.map((emoji, i) => {
        const ang = (i / WHEEL_EMOTES.length) * Math.PI * 2 - Math.PI / 2;
        const r = 92;
        const el = document.createElement('div');
        el.className = 'wheel-slot';
        el.textContent = emoji;
        el.style.left = (138 + Math.cos(ang) * r) + 'px';
        el.style.top = (138 + Math.sin(ang) * r) + 'px';
        emoteWheelEl.appendChild(el);
        return el;
      });
      if (chatEmoteBarEl) {
        chatEmoteBarEl.innerHTML = WHEEL_EMOTES.map(em =>
          `<button class="emote-btn" data-emote="${em}">${em}</button>`
        ).join('');
      }
    }
    syncEmoteWheelUI();

    function updateEmoteWheelHighlight() {
      const dist = Math.hypot(wheelCursorX, wheelCursorY);
      emoteWheelDotEl.style.transform = `translate(${wheelCursorX}px, ${wheelCursorY}px)`;
      if (WHEEL_EMOTES.length === 0 || dist < 22) {
        wheelSelectedIdx = -1;
        emoteWheelCenterEl.textContent = WHEEL_EMOTES.length === 0 ? '—' : '×';
        emoteWheelCenterEl.style.fontSize = '20px';
      } else {
        const ang = Math.atan2(wheelCursorY, wheelCursorX);
        const norm = (ang + Math.PI / 2 + Math.PI * 2) % (Math.PI * 2);
        wheelSelectedIdx = Math.round(norm / (Math.PI * 2 / WHEEL_EMOTES.length)) % WHEEL_EMOTES.length;
        emoteWheelCenterEl.textContent = WHEEL_EMOTES[wheelSelectedIdx];
        emoteWheelCenterEl.style.fontSize = '30px';
      }
      for (let i = 0; i < wheelSlotEls.length; i++) {
        wheelSlotEls[i].classList.toggle('active', i === wheelSelectedIdx);
      }
    }
    window.syncEmoteWheelUI = syncEmoteWheelUI;

    function openEmoteWheel() {
      if (!isPlaying || isPaused || chatOpen || emoteWheelOpen) return;
      emoteWheelOpen = true;
      wheelCursorX = 0;
      wheelCursorY = 0;
      wheelSelectedIdx = -1;
      mouseDown = false;
      adsDown = false;
      emoteWheelEl.classList.add('open');
      updateEmoteWheelHighlight();
    }

    function closeEmoteWheel(triggerSend = false) {
      if (!emoteWheelOpen) return;
      const picked = triggerSend && wheelSelectedIdx >= 0 ? WHEEL_EMOTES[wheelSelectedIdx] : null;
      emoteWheelOpen = false;
      wheelSelectedIdx = -1;
      emoteWheelEl.classList.remove('open');
      if (picked) sendChatMessage(picked, true);
    }

    function openChatDock() {
      if (!isPlaying || isPaused || chatOpen) return;
      chatOpen = true;
      mouseDown = false;
      adsDown = false;
      for (const k in keys) keys[k] = false;
      chatDockEl.classList.add('open');
      if (document.pointerLockElement) {
        try { document.exitPointerLock(); } catch (_) {}
      }
      setTimeout(() => chatInputEl.focus(), 10);
    }

    function closeChatDock(reLock = true) {
      if (!chatOpen) return;
      chatOpen = false;
      chatInputEl.value = '';
      chatInputEl.blur();
      chatDockEl.classList.remove('open');
      if (reLock && isPlaying && !isPaused) {
        requestOptimalPointerLock();
      }
    }

    function sendChatMessage(text, isEmote = false) {
      const clean = String(text || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 80);
      if (!clean) return;
      if (mode === 'online' && socket && socket.connected) {
        socket.emit('chat', { text: clean, emote: isEmote });
      } else {
        addChatMessage(localPlayer.name || 'YOU', localPlayer.color || '#00ffff', clean, isEmote);
      }
    }

    document.getElementById('btn-chat-send').addEventListener('click', () => {
      sendChatMessage(chatInputEl.value, false);
      closeChatDock(true);
    });
    chatDockEl.addEventListener('click', (e) => {
      const emBtn = e.target.closest('.emote-btn');
      if (emBtn) {
        sendChatMessage(emBtn.dataset.emote, true);
        closeChatDock(true);
      }
    });
    chatInputEl.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.code === 'Enter') {
        e.preventDefault();
        sendChatMessage(chatInputEl.value, false);
        closeChatDock(true);
      } else if (e.code === 'Escape') {
        e.preventDefault();
        closeChatDock(true);
      }
    });

    window.addEventListener('keydown', (e) => {
      if (chatOpen) {
        if (e.code === 'Enter') {
          e.preventDefault();
          sendChatMessage(chatInputEl.value, false);
          closeChatDock(true);
        } else if (e.code === 'Escape') {
          e.preventDefault();
          closeChatDock(true);
        }
        return;
      }
      if (e.code === 'Escape' && !e.repeat) {
        if (!isPlaying) {
          e.preventDefault();
          const overlay = document.getElementById('pause-overlay');
          if (overlay.style.display === 'flex') {
            overlay.style.display = 'none';
            MUSIC.start();
          } else {
            openSettingsOverlay(false);
          }
          return;
        }
      }
      if (isPlaying && !isPaused && !e.repeat) {
        if (e.code === 'Enter' || e.code === 'KeyT') {
          e.preventDefault();
          closeEmoteWheel(false);
          openChatDock();
          return;
        }
        if (e.code === 'KeyZ') {
          e.preventDefault();
          openEmoteWheel();
          return;
        }
      }
      if (isPlaying && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
        e.preventDefault();
      }
      if (!keys[e.code] && isPlaying && !isPaused) {
        if (e.code === 'KeyE' || e.code === 'KeyF') tryInteract();
        else if (e.code === 'KeyR') startReload();
        else if (e.code === 'KeyQ') cycleWeapon(1);
        else if (e.code === 'Digit1') switchWeaponBySlotIndex(0);
        else if (e.code === 'Digit2') switchWeaponBySlotIndex(1);
        else if (e.code === 'Digit3') switchWeaponBySlotIndex(2);
        else if (e.code === 'Digit4') switchWeaponBySlotIndex(3);
        else if (e.code === 'Digit5') switchWeaponBySlotIndex(4);
        else if (e.code === 'Digit6') switchWeaponBySlotIndex(5);
        else if (e.code === 'Digit7') switchWeaponBySlotIndex(6);
        else if (e.code === 'Digit8') switchWeaponBySlotIndex(7);
        else if (e.code === 'Digit9') switchWeaponBySlotIndex(8);
        else if (e.code === 'Digit0') switchWeaponBySlotIndex(9);
      }
      keys[e.code] = true;
    });

    window.addEventListener('wheel', (e) => {
      if (!isPlaying || isPaused || localPlayer.dead) return;
      if (Math.abs(e.deltaY) < 4) return;
      cycleWeapon(e.deltaY > 0 ? 1 : -1);
    }, { passive: true });

    window.addEventListener('keyup', (e) => {
      keys[e.code] = false;
      if (e.code === 'KeyZ' && emoteWheelOpen) {
        closeEmoteWheel(true);
      }
    });

    window.addEventListener('blur', () => {
      mouseDown = false;
      adsDown = false;
      closeEmoteWheel(false);
      for (const k in keys) keys[k] = false;
    });

    function openSettingsOverlay(inMatch = isPlaying) {
      const overlay = document.getElementById('pause-overlay');
      const titleEl = overlay.querySelector('h2');
      const resumeBtn = document.getElementById('btn-resume');
      const quitBtn = document.getElementById('btn-quit');
      if (titleEl) titleEl.textContent = inMatch ? 'CLICK TO PLAY' : 'SETTINGS';
      if (resumeBtn) resumeBtn.textContent = inMatch ? 'RESUME' : 'CLOSE';
      if (quitBtn) {
        quitBtn.style.display = inMatch ? '' : 'none';
        quitBtn.textContent = (typeof inAiLabMatch !== 'undefined' && inAiLabMatch) ? 'QUIT TO AI LAB' : 'QUIT TO MENU';
      }
      overlay.style.display = 'flex';
      MUSIC.stop();
      SFX.setBooster(0);
    }

    function resumeFromPause() {
      initAudio();
      MUSIC.start();
      if (!isPlaying) {
        document.getElementById('pause-overlay').style.display = 'none';
        return;
      }
      requestOptimalPointerLock();
    }

    document.getElementById('pause-overlay').addEventListener('click', resumeFromPause);
    document.getElementById('btn-resume').addEventListener('click', (e) => {
      e.stopPropagation();
      resumeFromPause();
    });
    document.getElementById('btn-quit').addEventListener('click', (e) => {
      e.stopPropagation();
      returnToMainMenu('');
    });

    // Optimal raw FPS mouse look with spike protection & full pitch/yaw clamping
    const BASE_MOUSE_SENS = 0.0020;
    const MAX_PITCH = Math.PI / 2 - 0.04;
    let adsDown = false;
    let adsAmt = 0;

    // Prevent standard browser right-click context menu during gameplay / on canvas
    window.addEventListener('contextmenu', (e) => {
      if (isPlaying || e.target === renderer.domElement) e.preventDefault();
    });

    window.addEventListener('mousemove', (e) => {
      if (!isPlaying || isPaused) return;
      if (emoteWheelOpen) {
        if (Math.abs(e.movementX) > 250 || Math.abs(e.movementY) > 250) return;
        wheelCursorX += e.movementX * 0.85;
        wheelCursorY += e.movementY * 0.85;
        const dist = Math.hypot(wheelCursorX, wheelCursorY);
        if (dist > 105) {
          wheelCursorX = (wheelCursorX / dist) * 105;
          wheelCursorY = (wheelCursorY / dist) * 105;
        }
        updateEmoteWheelHighlight();
        return;
      }
      if (!pointerLocked || localPlayer.dead) return;
      // Ignore rare browser pointer-lock acquisition spike frames
      if (performance.now() - lockAcquiredAt < 35) return;
      if (Math.abs(e.movementX) > 250 || Math.abs(e.movementY) > 250) return;

      const adsSensMult = 1 - adsAmt * 0.45;
      const sens = BASE_MOUSE_SENS * settings.sens * adsSensMult;
      const yDir = settings.invertY ? -1 : 1;
      localPlayer.yaw -= e.movementX * sens;
      localPlayer.pitch = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, localPlayer.pitch - e.movementY * sens * yDir));

      // Subtle gun viewmodel sway trailing behind mouse look
      swayX = Math.max(-0.045, Math.min(0.045, swayX - e.movementX * 0.00018));
      swayY = Math.max(-0.035, Math.min(0.035, swayY + e.movementY * 0.00018));
    });

    renderer.domElement.addEventListener('mousedown', (e) => {
      if (!isPlaying || IS_MOBILE) return;
      if (e.button === 2) {
        e.preventDefault();
        if (pointerLocked && !isPaused) adsDown = true;
        return;
      }
      if (e.button !== 0) return;
      initAudio();
      if (!pointerLocked) {
        requestOptimalPointerLock();
        return;
      }
      if (isPaused) return;
      mouseDown = true;
      tryShoot();
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 2) adsDown = false;
      else if (e.button === 0) mouseDown = false;
    });

    // =========================================================
    // MOBILE TOUCH CONTROLS (JOYSTICK + LOOK/TAP-FIRE PAD + JUMP + WEAPON BAR + PAUSE)
    // =========================================================
    function renderMobileWeaponBar() {
      const bar = document.getElementById('mob-weapon-bar');
      if (!bar) return;
      const inv = localPlayer.inventory || [0, 7];
      bar.innerHTML = '';
      inv.forEach((wIdx, slotIdx) => {
        const w = WEAPONS[wIdx] || WEAPONS[0];
        const btn = document.createElement('div');
        btn.className = 'mob-w-slot' + (wIdx === localPlayer.weaponIdx ? ' active' : '');
        btn.style.borderLeftColor = w.rarityColor || '#aaa';
        const shortName = w.name.split(' ').slice(-1)[0];
        btn.textContent = shortName;
        btn.addEventListener('touchstart', (e) => {
          e.preventDefault();
          e.stopPropagation();
          initAudio();
          switchWeaponBySlotIndex(slotIdx);
        }, { passive: false });
        bar.appendChild(btn);
      });
    }

    if (IS_MOBILE) {
      const joyBase = document.getElementById('mob-joy-base');
      const joyKnob = document.getElementById('mob-joy-knob');
      const crouchBtn = document.getElementById('mob-crouch-btn');
      const scopeBtn = document.getElementById('mob-scope-btn');
      const lookZone = document.getElementById('mob-look-zone');
      const reloadBtn = document.getElementById('mob-reload-btn');
      const fireBtn = document.getElementById('mob-fire-btn');
      const jumpBtn = document.getElementById('mob-jump-btn');
      const pauseBtn = document.getElementById('mob-pause-btn');

      const syncMobScopeBtn = () => {
        if (!scopeBtn) return;
        scopeBtn.classList.toggle('active', !!adsDown);
        scopeBtn.textContent = adsDown ? 'SCOPED' : 'SCOPE';
      };
      if (scopeBtn) {
        scopeBtn.addEventListener('touchstart', (e) => {
          e.preventDefault();
          e.stopPropagation();
          initAudio();
          if (!isPlaying || isPaused || localPlayer.dead) return;
          if (localPlayer.weapon && localPlayer.weapon.isMelee) {
            adsDown = false;
            syncMobScopeBtn();
            return;
          }
          adsDown = !adsDown;
          syncMobScopeBtn();
        }, { passive: false });
      }

      let mobCrouchOn = false;
      const setMobCrouch = (on) => {
        mobCrouchOn = !!on;
        keys['ShiftLeft'] = mobCrouchOn;
        crouchBtn.classList.toggle('active', mobCrouchOn);
        crouchBtn.textContent = mobCrouchOn ? 'STAND' : 'CROUCH';
      };
      crouchBtn.addEventListener('touchstart', (e) => {
        e.preventDefault();
        e.stopPropagation();
        initAudio();
        if (!isPlaying || isPaused) return;
        setMobCrouch(!mobCrouchOn);
      }, { passive: false });

      let joyTouchId = null;
      let joyCenterX = 0, joyCenterY = 0;
      let JOY_MAX_R = 36;

      // Keep touch controls full-sized; shrink & bound all other HUD elements so NOTHING overlaps
      function layoutMobileUI() {
        const vw = Math.max(320, window.innerWidth || 390);
        const vh = Math.max(300, window.innerHeight || 667);
        const edge = 10;
        const gap = 8;
        const pauseSz = 46;

        // Larger, comfortable thumb-friendly controls (auto-adapting HUD above them so nothing overlaps)
        const joySz = vw < 360 ? 118 : 144;
        const padSz = vw < 360 ? 126 : 156;
        const wBarW = vw < 360 ? 54 : 66;
        const btnH = 46;
        const knobSz = Math.round(joySz * 0.39);
        const rightOffset = 6 + wBarW + gap;
        JOY_MAX_R = Math.max(26, Math.round((joySz - knobSz) * 0.5));

        // Shrink top HUD (HP bar + Timer) strictly to fit available width without colliding
        const hudScale = Math.max(0.42, Math.min(0.76, (vw - pauseSz - 32) / 620));

        // Scale scoreboard down & compute exact max rows that fit cleanly above the right controls
        const leftClusterH = edge + joySz + gap + btnH;
        const rightClusterH = edge + 62;
        const availLbH = Math.max(48, vh - rightClusterH - 22);
        const lbScale = Math.max(0.46, Math.min(hudScale * 0.88, 0.72));
        const lbMaxH = Math.max(54, Math.round(availLbH / lbScale));
        mobLbMaxRows = Math.max(1, Math.min(10, Math.floor((availLbH - 34 * lbScale) / (22 * lbScale))));
        const kfMaxH = Math.max(32, Math.round((vh - leftClusterH - 18 - 72 * hudScale - 48) / hudScale));
        const wbarMaxH = Math.max(84, Math.round(vh - pauseSz - 102));

        // Fit weapon-box cleanly in bottom-center if there's room, otherwise lift it above controls
        const centerGap = vw - (edge + joySz + 10) - (rightOffset + padSz + 10);
        let wboxBottom = edge;
        let wboxScale = Math.min(hudScale, 0.72);
        if (centerGap >= 150) {
          wboxScale = Math.max(0.46, Math.min(hudScale, (centerGap - 10) / 215));
        } else {
          wboxBottom = Math.max(leftClusterH, rightClusterH) + 10;
          wboxScale = Math.max(0.52, hudScale);
        }

        const rs = document.documentElement.style;
        rs.setProperty('--mob-joy', joySz + 'px');
        rs.setProperty('--mob-knob', knobSz + 'px');
        rs.setProperty('--mob-pad', padSz + 'px');
        rs.setProperty('--mob-btn-h', btnH + 'px');
        rs.setProperty('--mob-wbar-w', wBarW + 'px');
        rs.setProperty('--mob-wbar-maxh', wbarMaxH + 'px');
        rs.setProperty('--mob-gap', gap + 'px');
        rs.setProperty('--mob-edge', edge + 'px');
        rs.setProperty('--mob-right-offset', rightOffset + 'px');
        rs.setProperty('--mob-hud-scale', hudScale.toFixed(3));
        rs.setProperty('--mob-lb-scale', lbScale.toFixed(3));
        rs.setProperty('--mob-wbox-scale', wboxScale.toFixed(3));
        rs.setProperty('--mob-wbox-bottom', wboxBottom + 'px');
        rs.setProperty('--mob-lb-maxh', lbMaxH + 'px');
        rs.setProperty('--mob-kf-maxh', kfMaxH + 'px');
        rs.setProperty('--mob-pause-sz', pauseSz + 'px');
        if (typeof isPlaying !== 'undefined' && isPlaying && typeof updateHUD === 'function') updateHUD();
      }
      layoutMobileUI();
      window.addEventListener('resize', layoutMobileUI);
      window.addEventListener('orientationchange', () => setTimeout(layoutMobileUI, 120));

      const resetJoy = () => {
        joyTouchId = null;
        mobMoveX = 0;
        mobMoveZ = 0;
        joyKnob.style.transform = 'translate(0px, 0px)';
      };

      const touchStillActive = (touches, id) => {
        if (id === null || !touches) return false;
        for (let i = 0; i < touches.length; i++) {
          if (touches[i].identifier === id) return true;
        }
        return false;
      };

      const syncMobFireBtn = () => {
        const active = mobRapidFireOn || fireTouchId !== null;
        fireBtn.classList.toggle('active', active);
        fireBtn.textContent = mobRapidFireOn ? 'HOLD ●' : 'FIRE';
      };

      const resetAllMobileTouches = (clearRapid = true) => {
        resetJoy();
        lookTouchId = null;
        lookLastTapAt = 0;
        fireTouchId = null;
        jumpTouchId = null;
        keys['Space'] = false;
        jumpBtn.classList.remove('active');
        if (clearRapid) mobRapidFireOn = false;
        mouseDown = mobRapidFireOn;
        syncMobFireBtn();
      };

      joyBase.addEventListener('touchstart', (e) => {
        e.preventDefault();
        initAudio();
        if (joyTouchId !== null && !touchStillActive(e.touches, joyTouchId)) resetJoy();
        if (joyTouchId !== null) return;
        const t = e.changedTouches[0];
        joyTouchId = t.identifier;
        const rect = joyBase.getBoundingClientRect();
        joyCenterX = rect.left + rect.width * 0.5;
        joyCenterY = rect.top + rect.height * 0.5;
        const dx = t.clientX - joyCenterX;
        const dy = t.clientY - joyCenterY;
        const dist = Math.hypot(dx, dy);
        const clamped = Math.min(JOY_MAX_R, dist);
        const ang = Math.atan2(dy, dx);
        const cx = Math.cos(ang) * clamped;
        const cy = Math.sin(ang) * clamped;
        joyKnob.style.transform = `translate(${cx.toFixed(1)}px, ${cy.toFixed(1)}px)`;
        mobMoveX = cx / JOY_MAX_R;
        mobMoveZ = -cy / JOY_MAX_R;
      }, { passive: false });

      joyBase.addEventListener('touchmove', (e) => {
        e.preventDefault();
        if (joyTouchId === null) return;
        for (const t of e.changedTouches) {
          if (t.identifier !== joyTouchId) continue;
          const dx = t.clientX - joyCenterX;
          const dy = t.clientY - joyCenterY;
          const dist = Math.hypot(dx, dy);
          const clamped = Math.min(JOY_MAX_R, dist);
          const ang = Math.atan2(dy, dx);
          const cx = Math.cos(ang) * clamped;
          const cy = Math.sin(ang) * clamped;
          joyKnob.style.transform = `translate(${cx.toFixed(1)}px, ${cy.toFixed(1)}px)`;
          mobMoveX = cx / JOY_MAX_R;
          mobMoveZ = -cy / JOY_MAX_R;
        }
      }, { passive: false });

      window.addEventListener('touchend', (e) => {
        for (const t of e.changedTouches) {
          if (t.identifier === joyTouchId) resetJoy();
        }
      });
      window.addEventListener('touchcancel', (e) => {
        for (const t of e.changedTouches) {
          if (t.identifier === joyTouchId) resetJoy();
        }
      });

      // Full Right-Half Free-Look Surface: 1:1 mouse-like drag to look, short tap to fire, double-tap to toggle hold-fire!
      let lookTouchId = null;
      let lookLastX = 0, lookLastY = 0;
      let lookTotalMove = 0, lookStartAt = 0;
      let lookLastTapAt = 0, lookLastTapX = 0, lookLastTapY = 0;

      lookZone.addEventListener('touchstart', (e) => {
        e.preventDefault();
        initAudio();
        if (lookTouchId !== null && !touchStillActive(e.touches, lookTouchId)) lookTouchId = null;
        if (lookTouchId !== null) return;
        const t = e.changedTouches[0];
        lookTouchId = t.identifier;
        lookLastX = t.clientX;
        lookLastY = t.clientY;
        lookTotalMove = 0;
        lookStartAt = performance.now();
      }, { passive: false });

      lookZone.addEventListener('touchmove', (e) => {
        e.preventDefault();
        if (lookTouchId === null || !isPlaying || isPaused || localPlayer.dead) return;
        for (const t of e.changedTouches) {
          if (t.identifier !== lookTouchId) continue;
          const dx = t.clientX - lookLastX;
          const dy = t.clientY - lookLastY;
          lookLastX = t.clientX;
          lookLastY = t.clientY;
          const stepDist = Math.hypot(dx, dy);
          lookTotalMove += stepDist;
          // Smooth mouse-like free-look across the entire right half with gentle flick acceleration
          const flickMult = 1.0 + Math.min(0.75, stepDist * 0.02);
          const adsSensMult = 1 - adsAmt * 0.45;
          const sens = BASE_MOUSE_SENS * 4.8 * flickMult * settings.sens * adsSensMult;
          localPlayer.yaw -= dx * sens;
          const ySign = settings.invertY ? -1 : 1;
          localPlayer.pitch = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, localPlayer.pitch - dy * sens * 0.78 * ySign));
        }
      }, { passive: false });

      const endLookZone = (e) => {
        if (lookTouchId === null) return;
        for (const t of e.changedTouches) {
          if (t.identifier !== lookTouchId) continue;
          const nowT = performance.now();
          const elapsed = nowT - lookStartAt;
          if (lookTotalMove < 16 && elapsed < 240 && isPlaying && !isPaused && !localPlayer.dead) {
            const sincePrev = nowT - lookLastTapAt;
            const tapDelta = Math.hypot(t.clientX - lookLastTapX, t.clientY - lookLastTapY);
            if (sincePrev < 340 && tapDelta < 70) {
              // Double-tap toggles continuous hold-fire (persists through reloads until next double-tap!)
              mobRapidFireOn = !mobRapidFireOn;
              lookLastTapAt = 0;
              mouseDown = mobRapidFireOn || fireTouchId !== null;
              syncMobFireBtn();
              if (mobRapidFireOn) tryShoot();
            } else {
              lookLastTapAt = nowT;
              lookLastTapX = t.clientX;
              lookLastTapY = t.clientY;
              if (!mobRapidFireOn) tryShoot();
            }
          }
          lookTouchId = null;
        }
      };
      window.addEventListener('touchend', endLookZone);
      window.addEventListener('touchcancel', (e) => {
        for (const t of e.changedTouches) {
          if (t.identifier === lookTouchId) lookTouchId = null;
        }
      });

      // Reload button (next to Fire)
      reloadBtn.addEventListener('touchstart', (e) => {
        e.preventDefault();
        e.stopPropagation();
        initAudio();
        if (isPlaying && !isPaused && !localPlayer.dead) startReload();
        reloadBtn.classList.add('active');
        setTimeout(() => reloadBtn.classList.remove('active'), 140);
      }, { passive: false });

      // Manual Fire button (next to Reload — tap or hold)
      let fireTouchId = null;
      fireBtn.addEventListener('touchstart', (e) => {
        e.preventDefault();
        e.stopPropagation();
        initAudio();
        if (fireTouchId !== null && !touchStillActive(e.touches, fireTouchId)) {
          fireTouchId = null;
          mouseDown = mobRapidFireOn;
          syncMobFireBtn();
        }
        if (fireTouchId !== null) return;
        fireTouchId = e.changedTouches[0].identifier;
        if (isPlaying && !isPaused && !localPlayer.dead) {
          mouseDown = true;
          tryShoot();
        }
        syncMobFireBtn();
      }, { passive: false });
      const releaseFire = (e) => {
        for (const t of e.changedTouches) {
          if (t.identifier === fireTouchId) {
            fireTouchId = null;
            mouseDown = mobRapidFireOn;
            syncMobFireBtn();
          }
        }
      };
      window.addEventListener('touchend', releaseFire);
      window.addEventListener('touchcancel', (e) => {
        for (const t of e.changedTouches) {
          if (t.identifier === fireTouchId) {
            fireTouchId = null;
            mouseDown = mobRapidFireOn;
            syncMobFireBtn();
          }
        }
      });

      // Dedicated Holdable Jump / Fly button (tap to jump in Laser/Base, hold to fly smoothly in Ascend!)
      let jumpTouchId = null;
      jumpBtn.addEventListener('touchstart', (e) => {
        e.preventDefault();
        e.stopPropagation();
        initAudio();
        if (jumpTouchId !== null && !touchStillActive(e.touches, jumpTouchId)) {
          jumpTouchId = null;
          keys['Space'] = false;
          jumpBtn.classList.remove('active');
        }
        if (jumpTouchId !== null) return;
        jumpTouchId = e.changedTouches[0].identifier;
        keys['Space'] = true;
        jumpBtn.classList.add('active');
      }, { passive: false });
      const releaseJump = (e) => {
        for (const t of e.changedTouches) {
          if (t.identifier === jumpTouchId) {
            jumpTouchId = null;
            keys['Space'] = false;
            jumpBtn.classList.remove('active');
          }
        }
      };
      window.addEventListener('touchend', releaseJump);
      window.addEventListener('touchcancel', (e) => {
        for (const t of e.changedTouches) {
          if (t.identifier === jumpTouchId) {
            jumpTouchId = null;
            keys['Space'] = false;
            jumpBtn.classList.remove('active');
          }
        }
      });

      // Cleanly reset all touch state whenever leaving/returning to the page so touch IDs never desync
      window.addEventListener('blur', () => resetAllMobileTouches(true));
      window.addEventListener('focus', () => { resetAllMobileTouches(true); setTimeout(layoutMobileUI, 100); });
      window.addEventListener('pageshow', () => { resetAllMobileTouches(true); setTimeout(layoutMobileUI, 100); });
      document.addEventListener('visibilitychange', () => {
        resetAllMobileTouches(true);
        if (!document.hidden) setTimeout(layoutMobileUI, 120);
      });

      // Top-right Pause button
      pauseBtn.addEventListener('touchstart', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!isPlaying) return;
        resetJoy();
        setMobCrouch(false);
        keys['Space'] = false;
        isPaused = true;
        openSettingsOverlay(true);
      }, { passive: false });

      renderMobileWeaponBar();
    }

    // =========================================================
    // UI HELPERS (FLASHES, HEADSHOT TEXT, KILLFEED, HUD)
    // =========================================================
    let flashTimer = null;
    let flashBgTimer = null;
    function triggerFlash(color, alpha = 0.35) {
      const f = document.getElementById('flash');
      if (!f) return;
      clearTimeout(flashTimer);
      clearTimeout(flashBgTimer);
      f.style.background = color;
      f.style.opacity = alpha;
      flashTimer = setTimeout(() => {
        f.style.opacity = 0;
        // Clear background after fade so mobile Safari/Chrome never sample '#ff0022' for safe-area edge tinting
        flashBgTimer = setTimeout(() => { f.style.background = 'transparent'; }, 150);
      }, 90);
    }

    let hitBannerTimer = null;
    function showHitText(dmg) {
      const el = document.getElementById('hit-banner');
      if (typeof dmg === 'string') {
        el.textContent = dmg;
      } else {
        el.textContent = dmg ? `HIT! -${dmg}` : 'HIT!';
      }
      el.style.opacity = 1;
      el.style.transform = 'translate(-50%, -50%) scale(1.16)';
      clearTimeout(hitBannerTimer);
      hitBannerTimer = setTimeout(() => {
        el.style.opacity = 0;
        el.style.transform = 'translate(-50%, -50%) scale(0.75)';
      }, 420);
    }

    let hsTimer = null;
    function showHeadshotText(dmg) {
      const el = document.getElementById('headshot-banner');
      el.textContent = dmg ? `HEADSHOT! -${dmg}` : 'HEADSHOT!';
      el.style.opacity = 1;
      el.style.transform = 'translate(-50%, -50%) scale(1.12)';
      clearTimeout(hsTimer);
      hsTimer = setTimeout(() => {
        el.style.opacity = 0;
        el.style.transform = 'translate(-50%, -50%) scale(0.8)';
      }, 800);
    }

    let koDeclTimer = null;
    let localKOStreak = 0;
    function showKODeclaration(victimName, isHeadshot) {
      localKOStreak++;
      PROGRESSION.record('kos', 1);
      PROGRESSION.recordMax('maxStreak', localKOStreak);
      const el = document.getElementById('ko-declaration');
      const mainEl = document.getElementById('ko-decl-main');
      const subEl = document.getElementById('ko-decl-sub');
      const streakEl = document.getElementById('ko-decl-streak');

      mainEl.textContent = isHeadshot ? 'HEADSHOT KO!' : 'KO!';
      mainEl.style.color = isHeadshot ? '#ffdd00' : '#ff2a55';
      mainEl.style.textShadow = isHeadshot
        ? '0 0 24px #ffaa00, 0 0 48px #ff2200, 0 0 8px #ffffff'
        : '0 0 22px #ff2a55, 0 0 46px #ff0044, 0 0 8px #ffffff';
      subEl.textContent = `ELIMINATED ${victimName}  +100 PTS`;

      if (localKOStreak === 2) streakEl.textContent = 'DOUBLE KO!';
      else if (localKOStreak === 3) streakEl.textContent = 'TRIPLE KO!';
      else if (localKOStreak >= 4) streakEl.textContent = `${localKOStreak} KO STREAK!`;
      else streakEl.textContent = '';

      el.classList.remove('show');
      void el.offsetWidth; // Reflow to replay slam animation cleanly
      el.classList.add('show');
      triggerFlash(isHeadshot ? '#ffdd00' : '#00ffff', 0.16);

      clearTimeout(koDeclTimer);
      koDeclTimer = setTimeout(() => {
        el.classList.remove('show');
      }, 1750);
    }

    let subTimer = null;
    function showBanner(msg, color = '#00ffff') {
      const el = document.getElementById('banner-sub');
      el.textContent = msg;
      el.style.color = color;
      el.style.opacity = 1;
      clearTimeout(subTimer);
      subTimer = setTimeout(() => { el.style.opacity = 0; }, 2000);
    }

    function flashHitmarker(isHead) {
      const hm = document.getElementById('hitmarker');
      hm.style.opacity = 1;
      hm.style.filter = isHead ? 'drop-shadow(0 0 8px #ffdd00)' : 'none';
      setTimeout(() => { hm.style.opacity = 0; }, 110);
    }

    function addKillFeed(text) {
      const feed = document.getElementById('killfeed');
      const div = document.createElement('div');
      div.className = 'kf-item';
      div.textContent = text;
      feed.prepend(div);
      while (feed.children.length > 7) feed.lastChild.remove();
      setTimeout(() => div.remove(), 7500);
    }

    function addChatMessage(senderName, senderColor, text, isEmote = false) {
      const feed = document.getElementById('killfeed');
      const div = document.createElement('div');
      div.className = 'kf-item ' + (isEmote ? 'emote-msg' : 'chat-msg');
      const nameSpan = document.createElement('span');
      nameSpan.style.color = senderColor || '#00ffff';
      nameSpan.textContent = senderName + ': ';
      const msgSpan = document.createElement('span');
      msgSpan.style.color = isEmote ? '#ffeb88' : '#e6f5ff';
      msgSpan.textContent = text;
      div.appendChild(nameSpan);
      div.appendChild(msgSpan);
      feed.prepend(div);
      while (feed.children.length > 7) feed.lastChild.remove();
      setTimeout(() => div.remove(), 8500);
    }

    function updateFloorBadge() {
      const badge = document.getElementById('floor-badge');
      if (localPlayer.y >= 11.2) {
        badge.textContent = 'FLOOR 3 — UPPER BALCONY & TOWER';
        badge.style.color = '#ff44ff';
        badge.style.borderColor = '#ff00ff';
      } else if (localPlayer.y >= 5.2) {
        badge.textContent = 'FLOOR 2 — BALCONIES';
        badge.style.color = '#00ffff';
        badge.style.borderColor = '#00ffff';
      } else {
        badge.textContent = 'FLOOR 1 — GROUND ARENA';
        badge.style.color = '#39ff14';
        badge.style.borderColor = '#39ff14';
      }
    }

    function updateHUD() {
      const pct = Math.max(0, Math.min(100, (localPlayer.hp / localPlayer.maxHp) * 100));
      document.getElementById('hp-fill').style.width = pct + '%';
      document.getElementById('hp-text').textContent = `${Math.ceil(localPlayer.hp)} / ${localPlayer.maxHp}`;

      const w = localPlayer.weapon;
      const curAmmo = localPlayer.ammoByWeapon[w.idx] ?? w.magSize;
      document.getElementById('weapon-rarity').textContent = w.rarity;
      document.getElementById('weapon-rarity').style.color = w.rarityColor;
      document.getElementById('weapon-name').textContent = w.name;
      const shotInfo = w.burst > 1 ? `${w.burst}-Burst` : (w.pellets > 1 ? `${w.pellets}x Shot` : 'Single');
      document.getElementById('weapon-ability').textContent = `${w.ability} • ${shotInfo} • ${w.range}m`;
      document.getElementById('weapon-box').style.borderColor = w.rarityColor;

      const ammoEl = document.getElementById('ammo-text');
      const hintEl = document.getElementById('reload-hint');
      if (w.isMelee) {
        ammoEl.textContent = 'MELEE';
        ammoEl.classList.remove('low');
        hintEl.textContent = 'SLASH';
      } else {
        ammoEl.textContent = `${curAmmo} / ${w.magSize}`;
        ammoEl.classList.toggle('low', curAmmo <= Math.max(1, Math.floor(w.magSize * 0.25)));
        if (localPlayer.reloading) {
          hintEl.textContent = 'RELOADING...';
        } else if (curAmmo < w.magSize && curAmmo <= Math.max(2, Math.floor(w.magSize * 0.3))) {
          hintEl.textContent = '[R] RELOAD';
        } else {
          hintEl.textContent = `${(w.reloadMs / 1000).toFixed(1)}s RLD`;
        }
      }

      // Multi-weapon inventory hotbar (only touch DOM when changed to prevent lag on rapid hits)
      const hb = document.getElementById('weapon-hotbar');
      const hbHtml = localPlayer.inventory.map((wIdx, slotNum) => {
        const item = WEAPONS[wIdx] || WEAPONS[0];
        const isActive = wIdx === localPlayer.weaponIdx;
        const keyLabel = slotNum === 9 ? '0' : String(slotNum + 1);
        return `<div class="hotbar-slot ${isActive ? 'active' : ''}" style="border-color:${isActive ? item.rarityColor : '#334'}">
          <span class="hotbar-key" style="${isActive ? `background:${item.rarityColor};color:#000` : ''}">${keyLabel}</span>
          <span style="color:${isActive ? item.rarityColor : '#9ab'}">${item.name}</span>
        </div>`;
      }).join('');
      if (hbHtml !== window._lastHotbarHtml) {
        window._lastHotbarHtml = hbHtml;
        hb.innerHTML = hbHtml;
      }

      const fullList = [localPlayer, ...Object.values(entities).map(e => e.data)]
        .sort((a, b) => b.score - a.score);

      const sb = document.getElementById('score-list');
      let sbHtml;
      if (IS_MOBILE) {
        const maxRows = Math.max(1, mobLbMaxRows || 3);
        const myIdx = fullList.findIndex(p => p.id === localPlayer.id);
        let rows = [];
        if (fullList.length <= maxRows || myIdx < maxRows) {
          rows = fullList.slice(0, maxRows).map((p, idx) => ({ p, rank: idx + 1, sep: false }));
        } else {
          const topCount = Math.max(0, maxRows - 1);
          rows = fullList.slice(0, topCount).map((p, idx) => ({ p, rank: idx + 1, sep: false }));
          if (myIdx >= 0) rows.push({ p: fullList[myIdx], rank: myIdx + 1, sep: topCount > 0 });
        }
        sbHtml = rows.map(r =>
          `<div class="score-row" style="color:${r.p.id === localPlayer.id ? '#39ff14' : r.p.color}${r.sep ? ';border-top:1px dashed rgba(255,255,255,0.28);margin-top:2px;padding-top:2px;' : ''}">
            <span>#${r.rank} ${escapeHtml(r.p.name)}</span><span>${r.p.score} pts</span>
          </div>`
        ).join('');
      } else {
        const list = fullList.slice(0, 10);
        sbHtml = list.map(p =>
          `<div class="score-row" style="color:${p.id === localPlayer.id ? '#39ff14' : p.color}">
            <span>${escapeHtml(p.name)}</span><span>${p.score} pts</span>
          </div>`
        ).join('');
      }
      if (sbHtml !== window._lastScoreHtml) {
        window._lastScoreHtml = sbHtml;
        sb.innerHTML = sbHtml;
      }
    }

    // =========================================================
    // INTERACTION (OPEN CHESTS & COLLECT/SWAP DROPPED WEAPONS)
    // =========================================================
    function getNearestPickup() {
      let best = null;
      let bestDist = 2.9;
      for (const id in droppedWeapons) {
        const d = droppedWeapons[id].data;
        const dy = Math.abs(localPlayer.y - d.y);
        if (dy > 2.2) continue;
        const dist = Math.hypot(localPlayer.x - d.x, localPlayer.z - d.z);
        if (dist < bestDist) {
          bestDist = dist;
          best = droppedWeapons[id];
        }
      }
      return best;
    }

    function getNearestClosedChest() {
      const now = Date.now();
      let best = null;
      let bestDist = 3.2;
      for (const ch of chestMeshes) {
        if (now < ch.data.openUntil) continue;
        const dy = Math.abs(localPlayer.y - ch.data.y);
        if (dy > 2.0) continue;
        const dist = Math.hypot(localPlayer.x - ch.data.x, localPlayer.z - ch.data.z);
        if (dist < bestDist) {
          bestDist = dist;
          best = ch;
        }
      }
      return best;
    }

    function rollOfflineChestWeapon(highTier) {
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

    function triggerOpenChest(ch) {
      const now = Date.now();
      if (now < ch.data.openUntil) return;
      ch.data.openUntil = now + 18000;
      SFX.chest();
      spawnChestBurst(ch.data.x, ch.data.y, ch.data.z);
      triggerFlash('#ffbb00', 0.22);
      PROGRESSION.record('chests', 1);

      if (mode === 'online' && socket) {
        socket.emit('oc', ch.data.id);
        showBanner('CHEST OPENED!', '#ffdd44');
      } else {
        const rolledIdx = rollOfflineChestWeapon(ch.data.highTier);
        const dx = localPlayer.x - ch.data.x;
        const dz = localPlayer.z - ch.data.z;
        const dist = Math.hypot(dx, dz);
        const dropDist = dist > 0.2 ? Math.max(0.5, dist - 0.35) : 0;
        const dropX = dist > 0.2 ? (ch.data.x + (dx / dist) * dropDist) : localPlayer.x;
        const dropZ = dist > 0.2 ? (ch.data.z + (dz / dist) * dropDist) : localPlayer.z;
        spawnOfflineDroppedWeapon(
          rolledIdx,
          dropX,
          localPlayer.y,
          dropZ,
          { x: ch.data.x, y: ch.data.y + 0.9, z: ch.data.z }
        );
        if (rolledIdx === -1) {
          showBanner('CHEST DROPPED: +50 HP HEALING HEART', '#ff3377');
        } else {
          const chosen = WEAPONS[rolledIdx];
          showBanner(`CHEST DROPPED: ${chosen.name} (${chosen.rarity})`, chosen.rarityColor);
        }
      }
    }

    const pendingOnlinePickups = new Map(); // dropId -> timestamp (prevents duplicate emits while touching)

    function collectDroppedWeapon(dropData) {
      if (!dropData || localPlayer.dead) return false;
      const isHeart = dropData.weaponIdx === -1;
      if (isHeart) {
        if (localPlayer.hp >= localPlayer.maxHp) return false;
      } else if (localPlayer.inventory.includes(dropData.weaponIdx)) {
        return false;
      }

      if (mode === 'online' && socket) {
        const now = performance.now();
        const prevTs = pendingOnlinePickups.get(dropData.id) || 0;
        if (now - prevTs < 650) return false;
        pendingOnlinePickups.set(dropData.id, now);
        socket.emit('pw', dropData.id);
        return true;
      }

      const dx = dropData.x, dy = dropData.y, dz = dropData.z;
      removeDroppedWeaponVisual(dropData.id);
      if (isHeart) {
        const before = localPlayer.hp;
        localPlayer.hp = Math.min(localPlayer.maxHp, localPlayer.hp + 50);
        const gained = Math.round(localPlayer.hp - before);
        spawnSparkBurst(dx, dy + 0.7, dz, '#ff3377', 16, 3.4, 4.0, 0.08, 0.45, 1.6);
        spawnShockwaveRing(dx, dy + 0.15, dz, '#ff3377', 0.25, 2.0, 0.32, true);
        SFX.pickup();
        triggerFlash('#ff3377', 0.24);
        showBanner(`+${gained} HP HEALED!`, '#ff4488');
        updateHUD();
        return true;
      }

      const newIdx = dropData.weaponIdx;
      const bestOwnedRank = localPlayer.inventory.reduce((mx, w) => Math.max(mx, WEAPON_RARITY_RANK[w] || 0), WEAPON_RARITY_RANK[localPlayer.weaponIdx || 0] || 0);
      localPlayer.inventory.push(newIdx);
      const shouldAutoEquip = (WEAPON_RARITY_RANK[newIdx] || 0) > bestOwnedRank;
      const targetEquip = shouldAutoEquip ? newIdx : localPlayer.weaponIdx;
      setLocalWeapon(targetEquip);
      spawnSparkBurst(dx, dy + 0.7, dz, WEAPONS[newIdx].rarityColor, 14, 3.2, 4.5, 0.08, 0.45, 1.8);
      spawnShockwaveRing(dx, dy + 0.15, dz, WEAPONS[newIdx].rarityColor, 0.25, 2.0, 0.32, true);
      SFX.pickup();
      triggerFlash(WEAPONS[newIdx].rarityColor, 0.22);
      const autoNote = shouldAutoEquip ? ' (AUTO-EQUIPPED)' : '';
      showBanner(`COLLECTED ${WEAPONS[newIdx].name} (${WEAPONS[newIdx].rarity})${autoNote}`, WEAPONS[newIdx].rarityColor);
      PROGRESSION.record('weapons', 1);
      return true;
    }

    function tryInteract() {
      if (localPlayer.dead) return;

      const nearestDrop = getNearestPickup();
      if (nearestDrop) {
        if (localPlayer.inventory.includes(nearestDrop.data.weaponIdx)) {
          showBanner(`ALREADY CARRYING ${WEAPONS[nearestDrop.data.weaponIdx].name}`, '#aab');
        } else {
          collectDroppedWeapon(nearestDrop.data);
        }
        return;
      }

      const nearestChest = getNearestClosedChest();
      if (nearestChest) {
        triggerOpenChest(nearestChest);
      }
    }

    function updateInteractPrompt() {
      const prompt = document.getElementById('interact-prompt');
      if (localPlayer.dead || !isPlaying || isPaused) {
        prompt.style.opacity = 0;
        return;
      }

      const nearestDrop = getNearestPickup();
      if (nearestDrop) {
        const w = WEAPONS[nearestDrop.data.weaponIdx] || WEAPONS[0];
        if (localPlayer.inventory.includes(nearestDrop.data.weaponIdx)) {
          prompt.style.borderColor = '#556';
          prompt.innerHTML = `Already carrying <span style="color:${w.rarityColor}">${w.name}</span>`;
          prompt.style.opacity = 1;
          return;
        }
      }

      const nearestChest = getNearestClosedChest();
      if (nearestChest) {
        prompt.style.borderColor = '#ffbb00';
        prompt.innerHTML = `Press <span class="key-cap">E</span> (or walk closer) to open <span style="color:#ffdd44">${nearestChest.data.highTier ? 'GOLD TOWER CHEST' : 'WEAPON CHEST'}</span>`;
        prompt.style.opacity = 1;
        return;
      }

      prompt.style.opacity = 0;
    }

    // =========================================================
    // SHOOTING & TRUE 3D CROSSHAIR RAYCAST HIT DETECTION
    // =========================================================
    const raycaster = new THREE.Raycaster();
    const _aimEuler = new THREE.Euler(0, 0, 0, 'YXZ');
    const _aimQuat = new THREE.Quaternion();

    function getTrueAimDirection() {
      // Pure aim vector from yaw & pitch (never corrupted by visual recoil or screen shake)
      _aimEuler.set(localPlayer.pitch, localPlayer.yaw, 0, 'YXZ');
      _aimQuat.setFromEuler(_aimEuler);
      return new THREE.Vector3(0, 0, -1).applyQuaternion(_aimQuat).normalize();
    }

    function getCrosshairHoverPart() {
      const targets = [];
      for (const id in entities) {
        if (!entities[id].data.dead && entities[id].group.visible) {
          if (currentGameMode === 'base_defense' && entities[id].data.team === localPlayer.team) continue;
          targets.push(entities[id].headMesh, entities[id].bodyMesh);
        }
      }
      const enemyBaseMeshes = [];
      if (currentGameMode === 'base_defense' && !localPlayer.weapon.isMelee) {
        for (const bc of baseCoreObjects) {
          if (bc.team !== localPlayer.team && bc.hitMesh) enemyBaseMeshes.push(bc.hitMesh);
        }
      }
      if (targets.length === 0 && enemyBaseMeshes.length === 0) return null;

      const dir = getTrueAimDirection();
      const maxRange = localPlayer.weapon.range || 48;
      const maxDist = raycastWorldDist(camera.position.x, camera.position.y, camera.position.z, dir.x, dir.y, dir.z, maxRange);
      raycaster.set(camera.position, dir);
      raycaster.far = maxDist;
      if (targets.length > 0) {
        const playerHits = raycaster.intersectObjects(targets, false);
        if (playerHits.length > 0 && playerHits[0].distance < maxDist) {
          return playerHits[0].object.userData.part; // 'head' | 'body'
        }
      }
      if (enemyBaseMeshes.length > 0) {
        const baseHits = raycaster.intersectObjects(enemyBaseMeshes, false);
        if (baseHits.length > 0 && baseHits[0].distance < maxDist) {
          return 'base';
        }
      }
      return null;
    }
    let mobAutoLockAt = 0;
    let mobAutoReactionMs = 240;
    let mobAutoLastSeenAt = 0;

    function fireSingleVolley(w) {
      if (localPlayer.dead || isPaused || !isPlaying || localPlayer.weaponIdx !== w.idx) return;
      if (!w.isMelee) {
        const curAmmo = localPlayer.ammoByWeapon[w.idx] ?? w.magSize;
        if (curAmmo <= 0) {
          startReload();
          return;
        }
        localPlayer.ammoByWeapon[w.idx] = curAmmo - 1;
        updateHUD();
      }

      gunRecoil = w.isMelee ? 0.32 : Math.min(0.22, gunRecoil + 0.12);
      shakeIntensity = Math.max(shakeIntensity, w.shake);
      SFX.shoot(w.idx);
      if (!w.isMelee) {
        triggerLocalMuzzleFlash(w.idx, localPlayer.color);
        triggerFlash(localPlayer.color, 0.08);
      }

      const muzzlePos = new THREE.Vector3();
      gunTip.getWorldPosition(muzzlePos);

      const targets = [];
      for (const id in entities) {
        if (!entities[id].data.dead) {
          if (currentGameMode === 'base_defense' && entities[id].data.team === localPlayer.team) continue;
          targets.push(entities[id].headMesh, entities[id].bodyMesh);
        }
      }
      if (currentGameMode === 'base_defense') {
        for (const bm of BASE_HIT_MESHES) {
          if (bm.userData.team !== localPlayer.team) targets.push(bm);
        }
      }

      const baseDir = getTrueAimDirection();
      const onlineEndpoints = [];

      for (let i = 0; i < w.pellets; i++) {
        const dir = baseDir.clone();
        const effSpread = w.spread * (1 - adsAmt * 0.55);
        dir.x += (Math.random() - 0.5) * effSpread;
        dir.y += (Math.random() - 0.5) * effSpread;
        dir.z += (Math.random() - 0.5) * effSpread;
        dir.normalize();

        const weaponRange = w.range || 48;
        raycaster.set(camera.position, dir);
        raycaster.far = weaponRange;
        const worldHits = raycaster.intersectObjects(WORLD_MESHES, false);
        const maxDist = worldHits.length > 0 ? Math.min(weaponRange, worldHits[0].distance) : weaponRange;

        const playerHits = raycaster.intersectObjects(targets, false);
        let endPoint = camera.position.clone().addScaledVector(dir, maxDist);

        if (playerHits.length > 0 && playerHits[0].distance < maxDist) {
          const hit = playerHits[0];
          endPoint = hit.point;
          const ud = hit.object.userData;

          if (ud.isBase) {
            const targetTeam = ud.team;
            const dmg = w.damage;
            flashHitmarker(false);
            SFX.hitTarget(false);
            showHitText(dmg);
            spawnSparkBurst(hit.point.x, hit.point.y, hit.point.z, TEAM_COLORS[targetTeam], 10, 4.2, 7.0, 0.075, 0.3, 1.2);
            spawnShockwaveRing(hit.point.x, hit.point.y, hit.point.z, TEAM_COLORS[targetTeam], 0.14, 0.9, 0.22, false);
            if (mode === 'online' && socket) {
              socket.emit('bh', [targetTeam, dmg]);
            } else {
              applyOfflineBaseDamage(localPlayer, targetTeam, dmg);
            }
            PROGRESSION.record('baseDmg', dmg);
          } else {
            const { entityId, part } = ud;
            const targetEnt = entities[entityId];
            if (targetEnt && isEntityImmune(targetEnt.data)) {
              showHitText('IMMUNE');
              spawnSparkBurst(hit.point.x, hit.point.y, hit.point.z, '#88eeff', 6, 2.4, 4.0, 0.055, 0.22, 0.6);
            } else {
            const isHead = part === 'head';
            const dmg = Math.round(w.damage * (isHead ? w.headMult : 1));
            const kb = { x: dir.x * w.knockback, y: 0.25 * w.knockback, z: dir.z * w.knockback };

            flashHitmarker(isHead);
            if (isHead) {
              SFX.hitTarget(true);
              showHeadshotText(dmg);
              PROGRESSION.record('headshots', 1);
              spawnSparkBurst(hit.point.x, hit.point.y, hit.point.z, '#ffdd00', 14, 4.6, 6.5, 0.08, 0.36, 1.5);
              spawnShockwaveRing(hit.point.x, hit.point.y, hit.point.z, '#ffdd00', 0.12, 1.15, 0.24, false);
            } else {
              SFX.hitTarget(false);
              showHitText(dmg);
              spawnSparkBurst(hit.point.x, hit.point.y, hit.point.z, localPlayer.color, 9, 3.6, 7.5, 0.065, 0.28, 1.0);
            }

            if (mode === 'online' && socket) {
              const targetSlot = entities[entityId] ? entities[entityId].data.slot : -1;
              if (targetSlot >= 0) {
                socket.emit('h', [
                  targetSlot,
                  dmg,
                  isHead ? 1 : 0,
                  Math.round(kb.x * 100),
                  Math.round(kb.y * 100),
                  Math.round(kb.z * 100)
                ]);
              }
            } else {
              applyOfflineDamage(localPlayer, entities[entityId].data, dmg, isHead, kb);
            }
            }
          }
        }

        if (!w.isMelee) {
          spawnLaserBeam(muzzlePos, endPoint, localPlayer.color, true);
          if (mode === 'online' && socket) {
            onlineEndpoints.push(endPoint);
          }
        }
      }

      // Send ALL pellets in ONE compact binary packet (0.1u precision)
      if (!w.isMelee && mode === 'online' && socket && onlineEndpoints.length > 0) {
        const arr = new Int16Array(3 + onlineEndpoints.length * 3);
        arr[0] = Math.round(muzzlePos.x * 10);
        arr[1] = Math.round(muzzlePos.y * 10);
        arr[2] = Math.round(muzzlePos.z * 10);
        for (let i = 0; i < onlineEndpoints.length; i++) {
          const ep = onlineEndpoints[i];
          arr[3 + i * 3] = Math.round(ep.x * 10);
          arr[4 + i * 3] = Math.round(ep.y * 10);
          arr[5 + i * 3] = Math.round(ep.z * 10);
        }
        socket.emit('b', arr.buffer);
      }

      // Auto-reload when magazine hits 0 (skip for melee knife)
      if (!w.isMelee && (localPlayer.ammoByWeapon[w.idx] ?? 0) <= 0) {
        startReload();
      }
    }

    function tryShoot() {
      if (localPlayer.dead || isPaused || (!pointerLocked && !IS_MOBILE) || localPlayer.reloading) return;
      const now = performance.now();
      const w = localPlayer.weapon;
      if (now - localPlayer.lastShot < w.fireRate) return;

      const curAmmo = localPlayer.ammoByWeapon[w.idx] ?? w.magSize;
      if (curAmmo <= 0) {
        startReload();
        return;
      }

      localPlayer.lastShot = now;
      localPlayer.immuneUntil = 0; // Shooting immediately cancels spawn immunity
      fireSingleVolley(w);

      // Sequential burst shots (e.g. Triple Pulse fires 3 rapid shots per pull)
      const burstCount = w.burst || 1;
      if (burstCount > 1) {
        const gap = w.burstGap || 70;
        for (let b = 1; b < burstCount; b++) {
          const tid = setTimeout(() => {
            burstTimers.delete(tid);
            if (!localPlayer.reloading) fireSingleVolley(w);
          }, b * gap);
          burstTimers.add(tid);
        }
      }
    }

    // =========================================================
    // ANTI-STUCK CIRCLE-VS-AABB COLLISION & PHYSICS
    // =========================================================
    function resolveHorizontalCollision(x, y, z, r = 0.55, height = 1.8) {
      let rx = x;
      let rz = z;
      const feet = y + 0.72;
      const head = y + height;

      for (let iter = 0; iter < 3; iter++) {
        let pushed = false;
        for (let i = 0; i < COLLIDERS.length; i++) {
          const b = COLLIDERS[i];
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
              // Deep inside box -> push cleanly out to nearest face so player/bot can NEVER get stuck!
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

      const lim = currentMapHalfSize - 1.6;
      rx = Math.max(-lim, Math.min(lim, rx));
      rz = Math.max(-lim, Math.min(lim, rz));
      return { x: rx, z: rz };
    }

    function checkHorizontalCollision(nx, ny, nz) {
      const res = resolveHorizontalCollision(nx, ny, nz, 0.55);
      return Math.hypot(res.x - nx, res.z - nz) > 0.015;
    }

    function getGroundHeight(x, y, z) {
      let ground = 0;
      const r = 0.45;
      for (const b of COLLIDERS) {
        if (x + r > b.minX && x - r < b.maxX && z + r > b.minZ && z - r < b.maxZ) {
          if (b.maxY <= y + 0.78 && b.maxY > ground) {
            ground = b.maxY;
          }
        }
      }
      for (const rp of RAMPS) {
        if (x >= rp.minX && x <= rp.maxX && z >= rp.minZ && z <= rp.maxZ) {
          const val = rp.axis === 'z' ? z : x;
          const t = Math.max(0, Math.min(1, (val - rp.startVal) / (rp.endVal - rp.startVal)));
          const ry = rp.startY + t * (rp.endY - rp.startY);
          if (ry <= y + 1.2 && ry > ground) ground = ry;
        }
      }
      return ground;
    }

    const TURN_SPEED = 2.4;
    const stanceBadgeEl = document.getElementById('stance-badge');

    // Sub-stepped swept horizontal movement so high-speed knockback can NEVER tunnel through walls
    function moveWithCollision(fromX, y, fromZ, toX, toZ, r = 0.55, height = 1.8) {
      const dx = toX - fromX;
      const dz = toZ - fromZ;
      const dist = Math.hypot(dx, dz);
      const steps = Math.max(1, Math.ceil(dist / 0.25));
      let cx = fromX, cz = fromZ;
      for (let i = 0; i < steps; i++) {
        const res = resolveHorizontalCollision(cx + dx / steps, y, cz + dz / steps, r, height);
        cx = res.x;
        cz = res.z;
      }
      return { x: cx, z: cz };
    }

    function updateLocalPhysics(dt) {
      if (localPlayer.dead) return;

      let fwd = (keys['KeyW'] || keys['ArrowUp'] ? 1 : 0) - (keys['KeyS'] || keys['ArrowDown'] ? 1 : 0);
      const adInput = (keys['KeyD'] ? 1 : 0) - (keys['KeyA'] ? 1 : 0);
      const arrowLR = (keys['ArrowRight'] ? 1 : 0) - (keys['ArrowLeft'] ? 1 : 0);
      const shiftHeld = !!(keys['ShiftLeft'] || keys['ShiftRight']);

      let strafe = 0;
      let turnInput = 0;

      if (settings.adMode === 'strafe') {
        strafe = adInput;
        turnInput = arrowLR;
      } else {
        const combinedLR = Math.max(-1, Math.min(1, adInput + arrowLR));
        turnInput = combinedLR;
      }
      if (IS_MOBILE && (Math.abs(mobMoveX) > 0.08 || Math.abs(mobMoveZ) > 0.08)) {
        fwd = Math.max(-1, Math.min(1, fwd + mobMoveZ));
        strafe = Math.max(-1, Math.min(1, strafe + mobMoveX));
      }

      if (turnInput !== 0) {
        localPlayer.yaw -= turnInput * TURN_SPEED * dt;
      }

      // Tick roll & recovery timers
      if (localPlayer.rollTimer > 0) {
        localPlayer.rollTimer = Math.max(0, localPlayer.rollTimer - dt);
        if (localPlayer.rollTimer === 0) {
          // Burst ends -> brief recovery delay
          localPlayer.rollDelayTimer = 0.34;
        }
      } else if (localPlayer.rollDelayTimer > 0) {
        localPlayer.rollDelayTimer = Math.max(0, localPlayer.rollDelayTimer - dt);
      }
      if (localPlayer.rollCooldown > 0) {
        localPlayer.rollCooldown = Math.max(0, localPlayer.rollCooldown - dt);
      }

      // Disable crouch & roll in the air across ALL gamemodes!
      const isAscend = currentGameMode === 'ascend';
      const ASCEND_MAX_Y = 34.0;
      const jetHovering = isAscend && !localPlayer.onGround && shiftHeld && !keys['Space'];
      localPlayer.crouching = (shiftHeld && localPlayer.onGround) || localPlayer.rollTimer > 0;
      const targetCrouch = localPlayer.crouching ? 1 : 0;
      localPlayer.crouchAmt += (targetCrouch - localPlayer.crouchAmt) * Math.min(1, dt * 13);

      const sinY = Math.sin(localPlayer.yaw);
      const cosY = Math.cos(localPlayer.yaw);
      const moveX = (-sinY * fwd) + (cosY * strafe);
      const moveZ = (-cosY * fwd) + (-sinY * strafe);
      const len = Math.hypot(moveX, moveZ);

      let jetThrusting = false;

      // Space: In ASCEND, hold Space to fly via unlimited neon foot propulsion! Otherwise Roll/Jump on ground.
      if (isAscend && keys['Space'] && (!shiftHeld || !localPlayer.onGround)) {
        jetThrusting = true;
        if (localPlayer.y < ASCEND_MAX_Y) {
          localPlayer.vy = Math.min(11.8, Math.max(localPlayer.vy + 46 * dt, 5.4));
        } else {
          localPlayer.vy = Math.min(0, localPlayer.vy);
        }
        localPlayer.onGround = false;
        localPlayer.peakY = localPlayer.y;
      } else if (jetHovering) {
        // Shift in the air in ASCEND: smooth air-brake deceleration to a steady hover stop
        localPlayer.vy += (0 - localPlayer.vy) * Math.min(1, dt * 4.5);
        if (Math.abs(localPlayer.vy) < 0.12) localPlayer.vy = 0;
        if (Math.abs(localPlayer.vy) < 4.5) localPlayer.peakY = localPlayer.y;
      } else if (keys['Space'] && localPlayer.onGround) {
        if (shiftHeld) {
          if (localPlayer.rollTimer <= 0 && localPlayer.rollDelayTimer <= 0 && localPlayer.rollCooldown <= 0) {
            if (len > 0.01) {
              localPlayer.rollDirX = moveX / len;
              localPlayer.rollDirZ = moveZ / len;
            } else {
              localPlayer.rollDirX = -sinY;
              localPlayer.rollDirZ = -cosY;
            }
            localPlayer.rollSide = strafe !== 0 ? strafe : 1;
            localPlayer.rollTimer = 0.28;
            localPlayer.rollCooldown = 0.88;
            localPlayer.vx = localPlayer.rollDirX * 19.0;
            localPlayer.vz = localPlayer.rollDirZ * 19.0;
            SFX.roll();
          }
        } else if (localPlayer.rollTimer <= 0 && localPlayer.rollDelayTimer <= 0) {
          localPlayer.vy = 10.5 * (1 - adsAmt * 0.22);
          localPlayer.onGround = false;
          localPlayer.peakY = localPlayer.y;
        }
      }

      // Neon foot booster light, particles, and smooth continuous propelling booster audio in ASCEND
      if (!window._localFootLight) {
        window._localFootLight = new THREE.PointLight(0x00ffff, 0, 10);
        scene.add(window._localFootLight);
      }
      const movingInAir = isAscend && !localPlayer.onGround && Math.hypot(localPlayer.vx, localPlayer.vz) > 1.2;
      if (isAscend && (jetThrusting || jetHovering || movingInAir)) {
        window._localFootLight.color.set(localPlayer.color);
        window._localFootLight.position.set(localPlayer.x, localPlayer.y + 0.18, localPlayer.z);
        window._localFootLight.intensity = jetThrusting ? 3.4 : (jetHovering ? 2.4 : 1.5);
        SFX.setBooster(jetThrusting ? 1.0 : (jetHovering ? 0.55 : 0.22));
      } else {
        window._localFootLight.intensity = 0;
        SFX.setBooster(0);
      }

      const baseSpeed = 9.5 * localPlayer.weapon.speedMult;
      let wishVx = 0, wishVz = 0;

      if (localPlayer.rollTimer > 0) {
        // High-speed kinetic roll burst tapering slightly into the end of the roll
        const burstProg = localPlayer.rollTimer / 0.28;
        const rollSpeed = (12.5 + 7.0 * burstProg) * localPlayer.weapon.speedMult;
        wishVx = localPlayer.rollDirX * rollSpeed;
        wishVz = localPlayer.rollDirZ * rollSpeed;
        localPlayer.vx += (wishVx - localPlayer.vx) * Math.min(1, dt * 18);
        localPlayer.vz += (wishVz - localPlayer.vz) * Math.min(1, dt * 18);
      } else {
        // Post-roll recovery delay -> brief slowdown; crouching -> slow crawl; ADS zoom -> 45% slower move
        const adsSpeedMult = 1 - adsAmt * 0.45;
        const stanceMult = (localPlayer.rollDelayTimer > 0 ? 0.28 : (localPlayer.crouching ? 0.40 : 1.0)) * adsSpeedMult;
        if (len > 0.01) {
          wishVx = (moveX / len) * baseSpeed * stanceMult;
          wishVz = (moveZ / len) * baseSpeed * stanceMult;
        }
        localPlayer.vx += (wishVx - localPlayer.vx) * Math.min(1, dt * 12);
        localPlayer.vz += (wishVz - localPlayer.vz) * Math.min(1, dt * 12);
      }

      // Update stance badge UI
      if (localPlayer.rollTimer > 0) {
        stanceBadgeEl.style.display = 'block';
        stanceBadgeEl.textContent = 'ROLL';
        stanceBadgeEl.style.color = '#00ffff';
        stanceBadgeEl.style.borderColor = '#00ffff';
      } else if (localPlayer.rollDelayTimer > 0) {
        stanceBadgeEl.style.display = 'block';
        stanceBadgeEl.textContent = 'RECOVER';
        stanceBadgeEl.style.color = '#ff8844';
        stanceBadgeEl.style.borderColor = '#ff8844';
      } else if (localPlayer.crouching) {
        stanceBadgeEl.style.display = 'block';
        stanceBadgeEl.textContent = len > 0.01 ? 'CRAWL' : 'CROUCH';
        stanceBadgeEl.style.color = '#ffdd44';
        stanceBadgeEl.style.borderColor = '#ffdd44';
      } else {
        stanceBadgeEl.style.display = 'none';
      }

      // Advance subtle walk/crawl bob when moving on the ground
      const horizSpeed = Math.hypot(localPlayer.vx, localPlayer.vz);
      if (localPlayer.onGround && horizSpeed > 0.6 && localPlayer.rollTimer <= 0) {
        const bobRate = localPlayer.crouching ? 5.2 : (7.5 + horizSpeed * 0.45);
        walkBobPhase += dt * bobRate;
      }

      // Gravity (paused while thrusting or hovering in Ascend)
      if (!jetThrusting && !jetHovering) {
        localPlayer.vy -= (isAscend ? 19 : 26) * dt;
      }

      // Sub-stepped circle-vs-AABB depenetration (prevents knockback/roll wall tunneling!)
      const colRadius = localPlayer.crouching ? 0.46 : 0.55;
      const colHeight = localPlayer.crouching ? 1.15 : 1.8;
      const rawX = localPlayer.x + localPlayer.vx * dt;
      const rawZ = localPlayer.z + localPlayer.vz * dt;
      const res = moveWithCollision(localPlayer.x, localPlayer.y, localPlayer.z, rawX, rawZ, colRadius, colHeight);
      if (Math.abs(res.x - rawX) > 0.02) localPlayer.vx = 0;
      if (Math.abs(res.z - rawZ) > 0.02) localPlayer.vz = 0;
      localPlayer.x = res.x;
      localPlayer.z = res.z;

      // Vertical & Fall Damage (with solid underside/ceiling collision so you can't jump through stairs or roofs from under!)
      const prevY = localPlayer.y;
      localPlayer.y += localPlayer.vy * dt;
      if (localPlayer.vy > 0) {
        let ceilingY = Infinity;
        // Check staircase undersides (RAMPS)
        for (let i = 0; i < RAMPS.length; i++) {
          const rm = RAMPS[i];
          if (localPlayer.x >= rm.minX - colRadius && localPlayer.x <= rm.maxX + colRadius &&
              localPlayer.z >= rm.minZ - colRadius && localPlayer.z <= rm.maxZ + colRadius) {
            const val = rm.axis === 'z' ? localPlayer.z : localPlayer.x;
            const span = rm.endVal - rm.startVal;
            const t = Math.max(0, Math.min(1, span !== 0 ? (val - rm.startVal) / span : 0));
            const rampSurfaceY = rm.startY + t * (rm.endY - rm.startY);
            const undersideY = rampSurfaceY - 0.55;
            if (prevY + colHeight <= rampSurfaceY + 0.15 && undersideY >= prevY + 0.4 && undersideY < ceilingY) {
              ceilingY = undersideY;
            }
          }
        }
        // Check solid roofs, balconies, and floating platforms (COLLIDERS)
        for (let i = 0; i < COLLIDERS.length; i++) {
          const b = COLLIDERS[i];
          if (localPlayer.x >= b.minX - colRadius && localPlayer.x <= b.maxX + colRadius &&
              localPlayer.z >= b.minZ - colRadius && localPlayer.z <= b.maxZ + colRadius) {
            if (b.minY >= prevY + 0.6 && b.minY < ceilingY) {
              ceilingY = b.minY;
            }
          }
        }
        if (localPlayer.y + colHeight > ceilingY) {
          localPlayer.y = Math.max(prevY, ceilingY - colHeight);
          localPlayer.vy = 0;
        }
      }
      if (isAscend && localPlayer.y > ASCEND_MAX_Y) {
        localPlayer.y = ASCEND_MAX_Y;
        if (localPlayer.vy > 0) localPlayer.vy = 0;
      }
      if (localPlayer.y > localPlayer.peakY) localPlayer.peakY = localPlayer.y;

      const groundY = getGroundHeight(localPlayer.x, localPlayer.y, localPlayer.z);
      if (localPlayer.y <= groundY) {
        if (!localPlayer.onGround) {
          // In Ascend, compute effective fall height from actual downward impact speed (v^2 / 2g)
          // so braking with Shift or feathering Space reduces/prevents fall damage smoothly
          const fallDist = isAscend
            ? (Math.pow(Math.max(0, -localPlayer.vy), 2) / (2 * 19))
            : (localPlayer.peakY - groundY);
          if (fallDist > 7.5) {
            const fallDmg = Math.round((fallDist - 6.5) * 6.5);
            takeLocalDamage(fallDmg, null, true);
            if (mode === 'online' && socket) socket.emit('fd', fallDmg);
          }
        }
        localPlayer.y = groundY;
        localPlayer.vy = 0;
        localPlayer.onGround = true;
        localPlayer.peakY = groundY;
        localPlayer._airStreak = 0;
        localPlayer._airStreakWhole = 0;
      } else {
        localPlayer.onGround = false;
        // Track consecutive airborne seconds for airborne achievements & daily task
        localPlayer._airStreak = (localPlayer._airStreak || 0) + dt;
        const whole = Math.floor(localPlayer._airStreak);
        if (whole > (localPlayer._airStreakWhole || 0)) {
          localPlayer._airStreakWhole = whole;
          PROGRESSION.recordMax('airSeconds', whole);
        }
      }

      // Check Brown & Gold Chests proximity (opens chest & drops a weapon on the ground)
      const now = Date.now();
      for (const ch of chestMeshes) {
        const isOpen = now < ch.data.openUntil;
        if (!isOpen) {
          const d = Math.hypot(localPlayer.x - ch.data.x, localPlayer.y - ch.data.y, localPlayer.z - ch.data.z);
          if (d < 2.2) {
            triggerOpenChest(ch);
          }
        }
      }

      // Auto-collect dropped weapons on touch (if not already carried)
      for (const id in droppedWeapons) {
        const d = droppedWeapons[id].data;
        if (localPlayer.inventory.includes(d.weaponIdx)) continue;
        if (Math.abs(localPlayer.y - d.y) > 2.0) continue;
        if (Math.hypot(localPlayer.x - d.x, localPlayer.z - d.z) < 2.2) {
          collectDroppedWeapon(d);
        }
      }

      updateFloorBadge();
    }

    function takeLocalDamage(dmg, knockback, isFall = false, isHead = false) {
      if (localPlayer.dead || performance.now() < (localPlayer.immuneUntil || 0)) return;
      localPlayer.hp = Math.max(0, localPlayer.hp - dmg);
      localPlayer.lastDamagedAt = performance.now();
      localPlayer.healAccum = 0;
      shakeIntensity = Math.max(shakeIntensity, isFall ? 0.22 : (isHead ? 0.22 : 0.16));
      triggerFlash('#ff0022', isHead ? 0.46 : 0.38);
      SFX.hitUser(isHead);

      if (knockback) {
        localPlayer.vx += knockback.x * 16;
        localPlayer.vy += (knockback.y || 0.25) * 9;
        localPlayer.vz += knockback.z * 16;
        const hSpd = Math.hypot(localPlayer.vx, localPlayer.vz);
        if (hSpd > 22) {
          localPlayer.vx = (localPlayer.vx / hSpd) * 22;
          localPlayer.vz = (localPlayer.vz / hSpd) * 22;
        }
      }

      if (isFall) showBanner(`FALL DAMAGE -${dmg}`, '#ff4444');
      updateHUD();

      if (localPlayer.hp <= 0 && mode === 'offline') {
        const recentAttacker = (localPlayer.lastAttackerId && performance.now() - (localPlayer.lastAttackerAt || 0) < 4000)
          ? (entities[localPlayer.lastAttackerId] ? entities[localPlayer.lastAttackerId].data : null)
          : null;
        handleOfflineKO(recentAttacker, localPlayer, false);
      }
    }

    // =========================================================
    // USERNAME & SCENE RESET HELPERS
    // =========================================================
    const usernameInput = document.getElementById('username-input');
    const savedUsername = (localStorage.getItem('laser_username') || '').trim();
    if (savedUsername) usernameInput.value = savedUsername;

    // First-time Welcome Onboarding (only shown when no saved username is detected)
    (() => {
      const overlay = document.getElementById('welcome-overlay');
      if (!overlay || savedUsername) return;
      const steps = Array.from(overlay.querySelectorAll('.welcome-step'));
      const dots = Array.from(overlay.querySelectorAll('.welcome-dot'));
      const nameIn = document.getElementById('welcome-name-input');
      const nameErr = document.getElementById('welcome-name-err');
      const backBtn = document.getElementById('welcome-back');
      const nextBtn = document.getElementById('welcome-next');
      const skipBtn = document.getElementById('welcome-skip');
      const nameSpans = Array.from(overlay.querySelectorAll('.welcome-player-name'));
      let curStep = 0;

      function renderStep() {
        steps.forEach((el, i) => el.classList.toggle('active', i === curStep));
        dots.forEach((d, i) => {
          d.classList.toggle('active', i === curStep);
          d.classList.toggle('done', i < curStep);
        });
        backBtn.style.visibility = curStep > 0 ? 'visible' : 'hidden';
        skipBtn.style.visibility = curStep > 0 && curStep < steps.length - 1 ? 'visible' : 'hidden';
        nextBtn.innerHTML = curStep === steps.length - 1 ? 'ENTER THE ARENA' : 'NEXT &rarr;';
        if (curStep === 0) setTimeout(() => nameIn.focus(), 40);
      }

      function commitWelcomeName() {
        const cleaned = nameIn.value.replace(/[^a-zA-Z0-9_\-\s]/g, '').trim().slice(0, 16);
        if (!cleaned) {
          nameErr.textContent = 'PLEASE ENTER A USERNAME TO CONTINUE';
          nameIn.focus();
          return false;
        }
        nameErr.textContent = '';
        localStorage.setItem('laser_username', cleaned);
        usernameInput.value = cleaned;
        if (typeof window.refreshAccountUI === 'function') window.refreshAccountUI();
        nameSpans.forEach(s => { s.textContent = cleaned; });
        return true;
      }

      function closeWelcome() {
        overlay.classList.remove('open');
      }

      nameIn.addEventListener('input', () => {
        const cleaned = nameIn.value.replace(/[^a-zA-Z0-9_\-\s]/g, '').slice(0, 16);
        if (cleaned !== nameIn.value) nameIn.value = cleaned;
        if (cleaned.trim()) nameErr.textContent = '';
      });
      nameIn.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          if (commitWelcomeName()) { curStep = 1; renderStep(); }
        }
      });

      backBtn.addEventListener('click', () => {
        if (curStep > 0) { curStep--; renderStep(); }
      });
      skipBtn.addEventListener('click', closeWelcome);
      nextBtn.addEventListener('click', () => {
        if (curStep === 0) {
          if (!commitWelcomeName()) return;
        }
        if (curStep < steps.length - 1) {
          curStep++;
          renderStep();
        } else {
          closeWelcome();
        }
      });

      overlay.classList.add('open');
      renderStep();
    })();

    usernameInput.addEventListener('input', () => {
      const cleaned = usernameInput.value.replace(/[^a-zA-Z0-9_\-\s]/g, '').slice(0, 16);
      if (cleaned !== usernameInput.value) usernameInput.value = cleaned;
      localStorage.setItem('laser_username', cleaned.trim());
    });

    function getChosenUsername(fallback = 'YOU') {
      const val = usernameInput.value.replace(/[^a-zA-Z0-9_\-\s]/g, '').trim().slice(0, 16);
      if (val) localStorage.setItem('laser_username', val);
      return val || fallback;
    }

    const slotToId = {}; // uint8 slot -> entity/localPlayer id
    let lastSentQx = null, lastSentQy = null, lastSentQz = null, lastSentQyaw = null, lastSentFlags = null;
    const offlineRespawnTimers = new Set();

    // =========================================================
    // 5-MINUTE ROUND TIMER, 3-2-1 COUNTDOWN & 3D WINNER STAGE
    // =========================================================
    const ROUND_DURATION_MS = 5 * 60 * 1000;
    const BASE_ROUND_DURATION_MS = 10 * 60 * 1000;
    const roundTimerEl = document.getElementById('round-timer');
    const endCountdownEl = document.getElementById('end-countdown');
    const winnerOverlayEl = document.getElementById('winner-overlay');
    const winnerNameEl = document.getElementById('winner-name');
    const winnerStatsEl = document.getElementById('winner-stats');
    const winnerStandingsEl = document.getElementById('winner-standings');
    const winnerContinueEl = document.getElementById('winner-continue');

    let roundRemainingMs = ROUND_DURATION_MS;
    let roundEndsAt = 0;
    let suddenDeathActive = false;
    let lastEndCountdownSec = 0;
    let endCountdownHideTimer = null;
    let winnerScreenActive = false;
    let winnerCanContinue = false;
    let winnerUnlockTimer = null;
    let winnerPhase = 0;
    let winnerStage = null; // { root, bodyPivot, headPivot, armL, armR, legL, legR, ring, sparks }

    function formatRoundClock(ms) {
      const totalSec = Math.max(0, Math.ceil(ms / 1000));
      const m = Math.floor(totalSec / 60);
      const s = totalSec % 60;
      return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    }

    function resetEndCountdown() {
      lastEndCountdownSec = 0;
      clearTimeout(endCountdownHideTimer);
      endCountdownHideTimer = null;
      endCountdownEl.classList.remove('pop');
    }

    function updateRoundTimerDisplay(ms) {
      if (suddenDeathActive) {
        roundTimerEl.textContent = 'SUDDEN DEATH';
        roundTimerEl.classList.add('urgent');
        if (lastEndCountdownSec !== 0) resetEndCountdown();
        return;
      }
      roundTimerEl.textContent = formatRoundClock(ms);
      roundTimerEl.classList.toggle('urgent', ms <= 30000);

      if (isPlaying && !winnerScreenActive && ms > 0 && ms <= 3000) {
        const sec = Math.ceil(ms / 1000);
        if (sec >= 1 && sec <= 3 && sec !== lastEndCountdownSec) {
          lastEndCountdownSec = sec;
          endCountdownEl.textContent = String(sec);
          endCountdownEl.style.color = sec === 1 ? '#ffdd44' : '#ff2a55';
          endCountdownEl.style.textShadow = sec === 1
            ? '0 0 28px #ffaa00, 0 0 64px #ff3300, 0 0 12px #ffffff'
            : '0 0 28px #ff2a55, 0 0 64px #ff0044, 0 0 10px #ffffff';
          endCountdownEl.classList.remove('pop');
          void endCountdownEl.offsetWidth;
          endCountdownEl.classList.add('pop');
          SFX.countdown(sec);
          clearTimeout(endCountdownHideTimer);
          endCountdownHideTimer = setTimeout(() => {
            endCountdownEl.classList.remove('pop');
          }, 760);
        }
      } else if (ms <= 0 || ms > 3200) {
        if (lastEndCountdownSec !== 0) resetEndCountdown();
      }
    }

    function clearWinnerStage() {
      if (winnerStage) {
        scene.remove(winnerStage.root);
        winnerStage = null;
      }
      clearTimeout(winnerUnlockTimer);
      winnerUnlockTimer = null;
      winnerScreenActive = false;
      winnerCanContinue = false;
      winnerOverlayEl.style.display = 'none';
      winnerOverlayEl.classList.remove('ready-click');
      winnerContinueEl.classList.remove('visible');
    }

    function buildWinnerStage(colorHex) {
      clearWinnerStage();
      const root = new THREE.Group();
      root.position.set(0, 120, 0);

      const neonCol = new THREE.Color(colorHex || '#00ffff');
      const armorMat = new THREE.MeshStandardMaterial({ color: 0x1a1e26, metalness: 0.7, roughness: 0.3 });
      const neonMat = new THREE.MeshBasicMaterial({ color: neonCol });
      const podiumMat = new THREE.MeshStandardMaterial({ color: 0x141923, metalness: 0.6, roughness: 0.4 });

      // Glowing Victory Podium
      const podium = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 3.0, 0.5, 32), podiumMat);
      podium.position.y = -0.25;
      root.add(podium);

      const ring = new THREE.Mesh(
        new THREE.RingGeometry(2.55, 2.85, 40),
        new THREE.MeshBasicMaterial({ color: neonCol, side: THREE.DoubleSide })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.02;
      root.add(ring);

      const innerRing = new THREE.Mesh(
        new THREE.RingGeometry(1.5, 1.62, 32),
        new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide, transparent: true, opacity: 0.55 })
      );
      innerRing.rotation.x = -Math.PI / 2;
      innerRing.position.y = 0.03;
      root.add(innerRing);

      // Dedicated dramatic showcase lights
      const keyLight = new THREE.PointLight(neonCol, 2.2, 22);
      keyLight.position.set(2.8, 4.2, 3.8);
      const fillLight = new THREE.PointLight(0xffffff, 1.3, 20);
      fillLight.position.set(-3.2, 3.5, 3.2);
      const rimLight = new THREE.PointLight(0xff00ff, 1.4, 18);
      rimLight.position.set(0, 4.5, -3.5);
      root.add(keyLight, fillLight, rimLight);

      // Articulated Winner Character (for victory dance!)
      const bodyPivot = new THREE.Group();
      bodyPivot.position.set(0, 0.85, 0);
      root.add(bodyPivot);

      // Torso + chest core
      const torso = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.96, 0.5), armorMat);
      torso.position.y = 0.48;
      const chestNeon = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.24, 0.53), neonMat);
      chestNeon.position.y = 0.56;
      const beltNeon = new THREE.Mesh(new THREE.BoxGeometry(0.94, 0.09, 0.52), neonMat);
      beltNeon.position.y = 0.06;
      bodyPivot.add(torso, chestNeon, beltNeon);

      // Head / Helmet pivot
      const headPivot = new THREE.Group();
      headPivot.position.set(0, 1.0, 0);
      const helmet = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.54, 0.54), armorMat);
      helmet.position.y = 0.27;
      const visor = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.17, 0.57), neonMat);
      visor.position.y = 0.29;
      headPivot.add(helmet, visor);
      bodyPivot.add(headPivot);

      // Left & Right Arm shoulder + elbow pivots (right hand carries sleek neon laser rifle for cool hero pose)
      function makeArm(side) {
        const pivot = new THREE.Group();
        pivot.position.set(side * 0.62, 0.86, 0);
        const shoulder = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.24, 0.52), neonMat);
        const upperArm = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.40, 0.28), armorMat);
        upperArm.position.y = -0.18;
        const forearmPivot = new THREE.Group();
        forearmPivot.position.set(0, -0.38, 0);
        const lowerArm = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.40, 0.26), armorMat);
        lowerArm.position.y = -0.19;
        const cuff = new THREE.Mesh(new THREE.BoxGeometry(0.27, 0.1, 0.29), neonMat);
        cuff.position.y = -0.30;
        forearmPivot.add(lowerArm, cuff);
        pivot.add(shoulder, upperArm, forearmPivot);
        if (side === 1) {
          // Detailed Pulse Carbine held by the winner in all victory poses
          const poseGunBodyMat = new THREE.MeshStandardMaterial({ color: 0x161b24, metalness: 0.72, roughness: 0.28 });
          const poseGunDarkMat = new THREE.MeshStandardMaterial({ color: 0x0b0e14, metalness: 0.80, roughness: 0.22 });
          const carbine = buildWorldWeaponMesh(0, neonMat, poseGunBodyMat, poseGunDarkMat, colorHex || '#00ffff');
          carbine.position.set(0.05, -0.34, 0.08);
          carbine.scale.setScalar(1.12);
          forearmPivot.add(carbine);
        }
        pivot.userData.forearm = forearmPivot;
        return pivot;
      }
      const armL = makeArm(-1);
      const armR = makeArm(1);
      bodyPivot.add(armL, armR);

      // Left & Right Leg hip pivots — parented directly to bodyPivot so legs NEVER detach from torso!
      function makeLeg(side) {
        const pivot = new THREE.Group();
        pivot.position.set(side * 0.24, 0, 0);
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.33, 0.85, 0.35), armorMat);
        leg.position.y = -0.425;
        const shinGlow = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.12, 0.37), neonMat);
        shinGlow.position.y = -0.68;
        pivot.add(leg, shinGlow);
        return pivot;
      }
      const legL = makeLeg(-1);
      const legR = makeLeg(1);
      bodyPivot.add(legL, legR);

      // Radiant Neon Wings (ONLY shown during the Seraph Wings victory pose!)
      function makeWing(side) {
        const wingPivot = new THREE.Group();
        wingPivot.position.set(side * 0.24, 0.72, -0.28);
        const wingMatCore = new THREE.MeshBasicMaterial({ color: neonCol, transparent: true, opacity: 0.92, side: THREE.DoubleSide });
        const wingMatGlow = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.75, side: THREE.DoubleSide });
        const featherSpecs = [
          { len: 1.55, w: 0.22, y: 0.32, angZ: 0.42 },
          { len: 1.85, w: 0.24, y: 0.18, angZ: 0.22 },
          { len: 1.65, w: 0.22, y: 0.02, angZ: 0.02 },
          { len: 1.35, w: 0.20, y: -0.14, angZ: -0.18 },
          { len: 1.00, w: 0.18, y: -0.28, angZ: -0.36 }
        ];
        for (let i = 0; i < featherSpecs.length; i++) {
          const f = featherSpecs[i];
          const blade = new THREE.Mesh(new THREE.BoxGeometry(f.len, f.w, 0.04), i === 1 ? wingMatGlow : wingMatCore);
          blade.position.set(side * (f.len * 0.52), f.y, -i * 0.02);
          blade.rotation.z = side * f.angZ;
          wingPivot.add(blade);
        }
        wingPivot.visible = false;
        return wingPivot;
      }
      const wingL = makeWing(-1);
      const wingR = makeWing(1);
      bodyPivot.add(wingL, wingR);

      // Floating celebratory neon sparks orbiting the podium
      const sparks = [];
      for (let i = 0; i < 28; i++) {
        const sCol = i % 3 === 0 ? 0xffffff : (i % 3 === 1 ? neonCol : 0xffdd44);
        const sMesh = new THREE.Mesh(
          new THREE.BoxGeometry(0.08, 0.08, 0.08),
          new THREE.MeshBasicMaterial({ color: sCol })
        );
        const ang = Math.random() * Math.PI * 2;
        const rad = 1.1 + Math.random() * 2.4;
        const baseY = Math.random() * 3.8;
        sMesh.position.set(Math.cos(ang) * rad, baseY, Math.sin(ang) * rad);
        root.add(sMesh);
        sparks.push({ mesh: sMesh, ang, rad, speed: 0.6 + Math.random() * 1.1, rise: 0.5 + Math.random() * 1.1 });
      }

      scene.add(root);
      winnerStage = { root, bodyPivot, headPivot, armL, armR, legL, legR, wingL, wingR, ring, sparks };
    }

    function showWinnerScreen(winner, standings, extra = {}) {
      if (winnerScreenActive) return;

      isPlaying = false;
      isPaused = false;
      suddenDeathActive = false;
      if (typeof AILAB !== 'undefined') {
        if (AILAB.getMode() === 'record') AILAB.finishRecordingAndTrain();
        else AILAB.setMode(null);
      }
      mouseDown = false;
      localPlayer.dead = false;
      for (const t of offlineRespawnTimers) clearTimeout(t);
      offlineRespawnTimers.clear();
      if (document.pointerLockElement) {
        try { document.exitPointerLock(); } catch (_) {}
      }

      gunGroup.visible = false;
      document.getElementById('hud').style.display = 'none';
      document.getElementById('pause-overlay').style.display = 'none';
      koOverlayEl.classList.remove('active');

      if (socket) {
        socket.emit('leaveLobby');
        if (!(typeof ACCOUNT !== 'undefined' && ACCOUNT.isSignedIn())) {
          socket.disconnect();
          socket = null;
        }
      }
      activeOnlineLobbyId = null;

      const wName = winner && winner.name ? winner.name : 'CHAMPION';
      const wColor = winner && winner.color ? winner.color : '#00ffff';
      const wScore = winner ? (winner.score || 0) : 0;
      const wKos = winner ? (winner.kos || 0) : 0;

      const localWon = (extra && typeof extra.winningTeam === 'number')
        ? (extra.winningTeam === localPlayer.team)
        : (wName === localPlayer.name);
      if (localWon) {
        PROGRESSION.record('wins', 1);
        if (extra && extra.isOnlineMatch) PROGRESSION.record('onlineWins', 1);
        if (currentGameMode === 'ascend') PROGRESSION.record('ascendWins', 1);
      }

      // Compute & award Crystal prize pool (scales with # real players & # total players)
      let crystalRes = (extra && extra.crystalResult) ? extra.crystalResult : null;
      if (!crystalRes && !(extra && extra.skipCrystalReward)) {
        const totalPlayers = Math.max(2, (extra && extra.totalPlayers) || (1 + Object.keys(entities).length));
        const humanCount = Math.max(1, (extra && extra.humanCount) || 1);
        const pool = (totalPlayers * 10) + (humanCount * 35) + (humanCount >= 2 ? 25 : 0);
        const rankIdx = Math.max(0, (extra && typeof extra.rankIdx === 'number') ? extra.rankIdx : (localWon ? 0 : Math.floor(totalPlayers / 2)));
        const placementShare = totalPlayers > 1 ? (totalPlayers - 1 - rankIdx) / (totalPlayers - 1) : 0.5;
        const playReward = Math.max(10, Math.round(pool * (0.16 + placementShare * 0.14)));
        const winReward = Math.max(
          playReward + 15,
          Math.round(pool * (currentGameMode === 'base_defense' ? (0.48 + placementShare * 0.12) : 0.58))
        );
        crystalRes = {
          crystals: localWon ? winReward : playReward,
          pool,
          won: localWon,
          humanCount,
          totalPlayers
        };
      }
      if (crystalRes && crystalRes.crystals > 0) {
        const signedInForReward = typeof ACCOUNT !== 'undefined' && ACCOUNT.isSignedIn();
        if (signedInForReward) {
          if (crystalRes.serverCredited) {
            // Online match already credited authoritatively in Neon DB — pull fresh balance
            setTimeout(() => ACCOUNT.pullServerProgression(), 350);
          } else {
            // Offline match for logged-in user — claim via cooldown-protected server endpoint
            ACCOUNT.claimOfflineMatchReward({
              totalPlayers: crystalRes.totalPlayers,
              won: !!crystalRes.won,
              rankIdx: (extra && typeof extra.rankIdx === 'number') ? extra.rankIdx : 0,
              gameMode: currentGameMode
            });
          }
        } else {
          PROGRESSION.creditGuestMatch(crystalRes);
        }
      }

      winnerActivePoseId = (winner && winner.poseId)
        ? winner.poseId
        : (localWon ? PROGRESSION.getEquippedPose() : 'hero_stance');

      buildWinnerStage(wColor);
      winnerScreenActive = true;
      winnerCanContinue = false;
      winnerPhase = 0;

      const kickerEl = document.getElementById('winner-kicker');
      if (extra && extra.winningTeamName) {
        kickerEl.textContent = `${extra.winningTeamName} WINS! \u2022 MATCH MVP`;
        kickerEl.style.color = wColor;
      } else {
        kickerEl.textContent = 'ROUND COMPLETE \u2022 CHAMPION';
        kickerEl.style.color = '#ffdd44';
      }

      winnerNameEl.textContent = wName;
      winnerNameEl.style.color = wColor;
      winnerNameEl.style.textShadow = `0 0 24px ${wColor}, 0 0 54px ${wColor}`;
      winnerStatsEl.textContent = `${wScore} PTS \u2022 ${wKos} KOS`;

      const eloDeltaEl = document.getElementById('winner-elo-delta');
      if (eloDeltaEl) {
        const er = extra && extra.eloResult;
        if (er && typeof er.after === 'number') {
          const sign = er.delta > 0 ? '+' : '';
          const tier = er.tier || getEloTier(er.after);
          eloDeltaEl.className = er.delta > 0 ? 'gain' : (er.delta < 0 ? 'loss' : '');
          const guestHint = er.isAccount ? '' : ' \u2022 LOG IN TO SAVE';
          eloDeltaEl.innerHTML = `<span class="elo-tier-pill" style="color:${tier.color}">${tier.name}</span><span>ELO ${er.after} (${sign}${er.delta})${guestHint}</span>`;
          eloDeltaEl.style.display = 'inline-flex';
        } else {
          eloDeltaEl.style.display = 'none';
          eloDeltaEl.textContent = '';
        }
      }

      const crystalEl = document.getElementById('winner-crystal-reward');
      if (crystalEl) {
        if (crystalRes && crystalRes.crystals > 0) {
          const tag = crystalRes.won ? 'WIN BONUS' : 'PLAY REWARD';
          const realLbl = `${crystalRes.humanCount} REAL / ${crystalRes.totalPlayers} TOTAL`;
          crystalEl.className = crystalRes.won ? 'won' : '';
          crystalEl.innerHTML = `<span>+${crystalRes.crystals} CRYSTALS</span><span style="opacity:0.8;font-size:10px;">(${tag} &bull; POOL ${crystalRes.pool} &bull; ${realLbl})</span>`;
          crystalEl.style.display = 'inline-flex';
        } else {
          crystalEl.style.display = 'none';
          crystalEl.textContent = '';
        }
      }

      const rows = (standings || []).map((st, idx) =>
        `<div class="standing-row" style="color:${st[1]}">
          <span>#${idx + 1} ${escapeHtml(st[0])}</span>
          <span>${st[2]} pts (${st[3]} KO)</span>
        </div>`
      ).join('');
      winnerStandingsEl.innerHTML = rows;

      winnerOverlayEl.style.display = 'flex';
      winnerOverlayEl.classList.remove('ready-click');
      winnerContinueEl.classList.remove('visible');

      MUSIC.setMode('menu');
      SFX.victory();

      // Enable clicking to return home after 2 seconds (prevents accidental click-through right at round end)
      winnerUnlockTimer = setTimeout(() => {
        if (!winnerScreenActive) return;
        winnerCanContinue = true;
        winnerOverlayEl.classList.add('ready-click');
        winnerContinueEl.classList.add('visible');
      }, 2000);
    }

    winnerOverlayEl.addEventListener('click', () => {
      if (winnerScreenActive && winnerCanContinue) {
        returnToMainMenu('');
      }
    });

    let inAiLabMatch = false;
    function returnToMainMenu(statusText = '') {
      const wasOnline = (mode === 'online');
      const wasAiLab = inAiLabMatch || (typeof AILAB !== 'undefined' && !!AILAB.getMode());
      let aiTrainMsg = '';
      if (typeof AILAB !== 'undefined') {
        if (AILAB.getMode() === 'record') {
          const res = AILAB.finishRecordingAndTrain();
          aiTrainMsg = res.ok ? `TRAINED! LOSS: ${res.loss} (${res.samples} TOTAL SAMPLES)` : res.msg;
        } else {
          AILAB.setMode(null);
        }
      }
      inAiLabMatch = false;
      isPlaying = false;
      isPaused = false;
      inWaitingLobby = false;
      mouseDown = false;
      for (const k in keys) keys[k] = false;

      clearInterval(lobbyClockInterval);
      lobbyClockInterval = null;
      for (const t of offlineRespawnTimers) clearTimeout(t);
      offlineRespawnTimers.clear();

      if (document.pointerLockElement) {
        try { document.exitPointerLock(); } catch (_) {}
      }

      if (socket) {
        socket.emit('leaveLobby');
        if (!wasOnline && !(typeof ACCOUNT !== 'undefined' && ACCOUNT.isSignedIn())) {
          socket.disconnect();
          socket = null;
        }
      }
      activeOnlineLobbyId = null;

      clearWinnerStage();
      clearArenaEntities();
      resetEndCountdown();
      cancelReload();
      clearBurstTimers();
      endLocalKO();
      gunGroup.visible = true;

      for (let i = activeBeams.length - 1; i >= 0; i--) {
        scene.remove(activeBeams[i].mesh);
        activeBeams[i].mat.dispose();
        activeBeams[i].haloMat.dispose();
        activeBeams.splice(i, 1);
      }
      for (let i = koParticles.length - 1; i >= 0; i--) {
        scene.remove(koParticles[i].mesh);
        koParticles[i].mat.dispose();
        koParticles.splice(i, 1);
      }
      for (let i = worldMuzzleFlashes.length - 1; i >= 0; i--) {
        scene.remove(worldMuzzleFlashes[i].sprite);
        worldMuzzleFlashes[i].mat.dispose();
        worldMuzzleFlashes.splice(i, 1);
      }
      for (let i = fxRings.length - 1; i >= 0; i--) {
        scene.remove(fxRings[i].mesh);
        fxRings[i].mat.dispose();
        fxRings.splice(i, 1);
      }
      for (let i = 0; i < fxLights.length; i++) {
        fxLights[i].life = 0;
        fxLights[i].light.intensity = 0;
      }
      localKOStreak = 0;
      localPlayer._airStreak = 0;
      localPlayer._airStreakWhole = 0;
      document.getElementById('ko-declaration').classList.remove('show');

      mode = null;
      MUSIC.setMode('menu');
      document.getElementById('hud').style.display = 'none';
      document.getElementById('pause-overlay').style.display = 'none';
      document.getElementById('lobby-screen').style.display = 'none';
      document.getElementById('offline-setup').style.display = 'none';
      document.getElementById('ai-lab-setup').style.display = 'none';
      if (wasOnline) {
        openLobbyBrowser(statusText);
      } else if (wasAiLab) {
        document.getElementById('online-setup').style.display = 'none';
        document.getElementById('menu').style.display = 'none';
        document.getElementById('ai-lab-setup').style.display = 'flex';
        if (typeof AILAB !== 'undefined') AILAB.syncUI(aiTrainMsg || statusText);
      } else {
        document.getElementById('online-setup').style.display = 'none';
        document.getElementById('menu').style.display = 'flex';
        document.getElementById('status-msg').textContent = statusText;
      }
    }

    function clearArenaEntities() {
      for (const id of Object.keys(entities)) {
        scene.remove(entities[id].group);
        delete entities[id];
      }
      for (const s of Object.keys(slotToId)) delete slotToId[s];
      for (const dropId of Object.keys(droppedWeapons)) {
        removeDroppedWeaponVisual(dropId);
      }
      pendingOnlinePickups.clear();
      for (const ch of CHEST_DATA) ch.openUntil = 0;
      lastSentQx = lastSentQy = lastSentQz = lastSentQyaw = lastSentFlags = null;
    }

    // =========================================================
    // OFFLINE MODE BOT ENGINE (FFA OR 5v5 BASE DEFENSE)
    // =========================================================
    const BOT_NAMES = ['VEX-01', 'NOVA-7', 'KAIRO', 'ZED-9', 'LYRA', 'ORION', 'PULSE', 'CIPHER', 'ECHO-4'];

    function startOfflineMode(gameMode = 'ffa', mapSize = 'medium', maxPlayers = 10) {
      clearWinnerStage();
      clearArenaEntities();
      rebuildMap(Math.floor(Math.random() * 2147483646) + 1, { mode: gameMode, mapSize });
      mode = 'offline';
      localPlayer.id = 'local';
      localPlayer.name = getChosenUsername('YOU');
      localPlayer.team = gameMode === 'base_defense' ? 0 : null;
      localPlayer.color = gameMode === 'base_defense' ? TEAM_COLORS[0] : NEON_COLORS[0];
      localPlayer.hp = 100;
      localPlayer.score = 0;
      localPlayer.kos = 0;
      localPlayer.deaths = 0;
      localPlayer.dead = false;
      localPlayer.crouching = false;
      localPlayer.crouchAmt = 0;
      localPlayer.rollTimer = 0;
      localPlayer.rollDelayTimer = 0;
      localPlayer.rollCooldown = 0;
      localPlayer.lastDamagedAt = 0;
      localPlayer.healAccum = 0;
      localPlayer.immuneUntil = performance.now() + SPAWN_IMMUNITY_MS;
      resetEndCountdown();
      suddenDeathActive = false;
      const roundDurMs = gameMode === 'base_defense' ? BASE_ROUND_DURATION_MS : ROUND_DURATION_MS;
      roundRemainingMs = roundDurMs;
      roundEndsAt = Date.now() + roundDurMs;
      updateRoundTimerDisplay(roundRemainingMs);
      gunGroup.visible = true;
      gunAccentMat.color.set(localPlayer.color);
      const equippedStartGun = PROGRESSION.getEquippedWeapon();
      setLocalWeapon(equippedStartGun, equippedStartGun === 0 ? [0, 7] : [equippedStartGun, 7], true);

      const totalPlayers = Math.max(2, Math.min(10, Number(maxPlayers) || 10));
      const botCount = totalPlayers - 1;
      const cyanBotCount = Math.floor(botCount / 2);

      // For FFA & Ascend, place everyone on the first floor as far apart from each other as possible
      const spreadSpawns = gameMode === 'base_defense'
        ? null
        : pickSpreadFirstFloorSpawns(SPAWN_POINTS, totalPlayers);

      const sp = gameMode === 'base_defense' ? TEAM_SPAWNS[0][0] : spreadSpawns[0];
      localPlayer.x = sp.x; localPlayer.y = sp.y; localPlayer.z = sp.z;
      localPlayer.yaw = gameMode === 'base_defense' ? Math.PI : Math.atan2(-sp.x, -sp.z);
      localPlayer.peakY = sp.y;

      for (let i = 0; i < botCount; i++) {
        // Balanced teams in Base Defense (e.g. 2->1v1, 4->2v2, 10->5v5)
        const botTeam = gameMode === 'base_defense' ? (i < cyanBotCount ? 0 : 1) : null;
        const spawn = gameMode === 'base_defense'
          ? TEAM_SPAWNS[botTeam][(i + 1) % TEAM_SPAWNS[botTeam].length]
          : spreadSpawns[i + 1];
        const bot = {
          id: 'bot_' + i,
          name: BOT_NAMES[i],
          isBot: true,
          team: botTeam,
          color: gameMode === 'base_defense' ? TEAM_COLORS[botTeam] : NEON_COLORS[(i + 1) % NEON_COLORS.length],
          x: spawn.x, y: spawn.y, z: spawn.z,
          yaw: gameMode === 'base_defense' ? (botTeam === 0 ? Math.PI : 0) : Math.atan2(-spawn.x, -spawn.z),
          hp: 100, maxHp: 100,
          score: 0, kos: 0, deaths: 0, dead: false,
          immuneUntil: performance.now() + SPAWN_IMMUNITY_MS,
          lastDamagedAt: 0, healAccum: 0,
          weaponIdx: 0,
          inventory: [0],
          targetX: spawn.x, targetZ: spawn.z,
          lastShot: performance.now() + Math.random() * 1000
        };
        entities[bot.id] = createArmorAvatar(bot);
      }

      document.getElementById('offline-setup').style.display = 'none';
      enterGame();
      if (gameMode === 'base_defense') {
        showBanner('BASE — DEFEND CYAN BASE & DESTROY MAGENTA CORE!', '#00ffff');
      } else if (gameMode === 'ascend') {
        showBanner('ASCEND — HOLD SPACE FOR NEON FOOT PROPULSION!', '#ffdd44');
      }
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

    function startOfflineSuddenDeath() {
      if (suddenDeathActive) return;
      suddenDeathActive = true;
      resetEndCountdown();
      updateRoundTimerDisplay(0);
      showBanner('SUDDEN DEATH OVERTIME! NO RESPAWNS!', '#ff2244');
      SFX.countdown(1);
      // Cancel pending respawns and immediately revive anyone currently waiting to respawn so overtime starts fair
      for (const t of offlineRespawnTimers) clearTimeout(t);
      offlineRespawnTimers.clear();
      const all = [localPlayer, ...Object.values(entities).map(e => e.data)];
      for (const p of all) {
        if (!p.dead) continue;
        const pool = (TEAM_SPAWNS[p.team] && TEAM_SPAWNS[p.team].length > 0) ? TEAM_SPAWNS[p.team] : SPAWN_POINTS;
        const sp = pool[Math.floor(Math.random() * pool.length)];
        p.x = sp.x; p.y = sp.y; p.z = sp.z;
        p.hp = p.maxHp; p.dead = false;
        p.weaponIdx = 0; p.inventory = [0, 7];
        if (p.id === localPlayer.id) {
          localPlayer.vx = localPlayer.vy = localPlayer.vz = 0;
          localPlayer.peakY = sp.y;
          endLocalKO();
          setLocalWeapon(0, [0, 7], true);
        } else if (entities[p.id]) {
          entities[p.id].group.position.set(sp.x, sp.y, sp.z);
          resetEntityVisual(entities[p.id]);
          drawEntityHP(entities[p.id]);
        }
      }
      updateHUD();
    }

    function checkOfflineSuddenDeathWinner() {
      if (!suddenDeathActive || currentGameMode !== 'base_defense' || !isPlaying) return;
      const all = [localPlayer, ...Object.values(entities).map(e => e.data)];
      const alive0 = all.filter(p => p.team === 0 && !p.dead).length;
      const alive1 = all.filter(p => p.team === 1 && !p.dead).length;
      if (alive0 === 0 && alive1 === 0) finishOfflineBaseDefense(null);
      else if (alive0 === 0) finishOfflineBaseDefense(1);
      else if (alive1 === 0) finishOfflineBaseDefense(0);
    }

    function finishOfflineBaseDefense(winningTeam) {
      suddenDeathActive = false;
      const all = [localPlayer, ...Object.values(entities).map(e => e.data)]
        .sort((a, b) => (b.score - a.score) || (b.kos - a.kos));
      let winT = winningTeam;
      if (winT === null) {
        if (baseHp[0] !== baseHp[1]) winT = baseHp[0] > baseHp[1] ? 0 : 1;
        else {
          const s0 = all.filter(p => p.team === 0).reduce((a, p) => a + p.score, 0);
          const s1 = all.filter(p => p.team === 1).reduce((a, p) => a + p.score, 0);
          winT = s0 >= s1 ? 0 : 1;
        }
      }
      const mvp = all.find(p => p.team === winT) || all[0] || localPlayer;
      const myRankIdx = all.findIndex(p => p.id === localPlayer.id);
      showWinnerScreen(
        { name: mvp.name, color: TEAM_COLORS[winT], score: mvp.score, kos: mvp.kos },
        all.slice(0, 6).map(p => [p.name, p.color, p.score, p.kos]),
        { winningTeam: winT, winningTeamName: TEAM_NAMES[winT], totalPlayers: all.length, humanCount: 1, rankIdx: myRankIdx >= 0 ? myRankIdx : 0 }
      );
    }

    let lastBaseWarnAt = 0;
    const offlineBaseAlert = [null, null];
    function applyOfflineBaseDamage(attacker, targetTeam, dmg) {
      if (currentGameMode !== 'base_defense' || !isPlaying) return;
      if (attacker && attacker.team === targetTeam) return;
      baseHp[targetTeam] = Math.max(0, baseHp[targetTeam] - dmg);
      if (attacker) {
        attacker.score += Math.max(5, Math.round(dmg * 0.5));
        offlineBaseAlert[targetTeam] = { at: performance.now(), attackerId: attacker.id, x: attacker.x, z: attacker.z };
      }
      updateBaseHUD();
      updateHUD();

      if (targetTeam === localPlayer.team && performance.now() - lastBaseWarnAt > 3500) {
        lastBaseWarnAt = performance.now();
        showBanner('WARNING: YOUR BASE IS UNDER ATTACK!', '#ff3355');
      }

      if (baseHp[targetTeam] <= 0) {
        const bc = baseCoreObjects.find(b => b.team === targetTeam);
        if (bc) spawnKOParticles(bc.x, bc.y + 1.5, bc.z, bc.color);
        SFX.ko();
        finishOfflineBaseDefense(1 - targetTeam);
      }
    }

    function applyOfflineDamage(attacker, victim, dmg, headshot, knockback) {
      if (victim.dead || isEntityImmune(victim)) return;
      if (currentGameMode === 'base_defense' && attacker && attacker.team === victim.team) return;
      victim.hp = Math.max(0, victim.hp - dmg);
      victim.lastDamagedAt = performance.now();
      if (attacker) {
        victim.lastAttackerId = attacker.id;
        victim.lastAttackerAt = victim.lastDamagedAt;
      }
      victim.healAccum = 0;
      if (attacker && headshot) attacker.score += 25;

      if (victim.id === localPlayer.id) {
        takeLocalDamage(dmg, knockback, false, headshot);
      } else {
        if (knockback) {
          const pushed = moveWithCollision(victim.x, victim.y, victim.z, victim.x + knockback.x * 2.8, victim.z + knockback.z * 2.8, 0.55);
          victim.x = pushed.x;
          victim.z = pushed.z;
        }
        drawEntityHP(entities[victim.id]);
      }

      if (victim.hp <= 0) handleOfflineKO(attacker, victim, headshot);
      updateHUD();
    }

    function handleOfflineKO(attacker, victim, headshot) {
      if (victim.dead) return;
      victim.dead = true;
      victim.deaths = (victim.deaths || 0) + 1;
      if (attacker) { attacker.score += 100; attacker.kos += 1; }
      SFX.ko();

      // KO drops ALL collected weapons EXCEPT basic gun (0) and melee knife (7)
      const extraWeapons = (victim.inventory || []).filter(w => w !== 0 && w !== 7);
      extraWeapons.forEach((wIdx, idx) => {
        const spreadAng = (idx / Math.max(1, extraWeapons.length)) * Math.PI * 2;
        const rad = extraWeapons.length > 1 ? 1.1 : 0;
        spawnOfflineDroppedWeapon(
          wIdx,
          victim.x + Math.cos(spreadAng) * rad,
          victim.y,
          victim.z + Math.sin(spreadAng) * rad,
          { x: victim.x, y: victim.y + 1.1, z: victim.z }
        );
      });
      victim.inventory = [0, 7];
      victim.weaponIdx = 0;

      addKillFeed(`${attacker ? attacker.name : 'GRAVITY'} KO'd ${victim.name}${headshot ? ' [HEADSHOT]' : ''}`);
      if (attacker && attacker.id === localPlayer.id && victim.id !== localPlayer.id) {
        showKODeclaration(victim.name, headshot);
      }

      // Escalating respawn time after each death (+1.5s per death, capped at 10s); NO respawns in Sudden Death!
      const RESPAWN_MS = suddenDeathActive ? 0 : Math.min(10000, 2500 + (victim.deaths - 1) * 1500);
      if (victim.id === localPlayer.id) {
        startLocalKO(RESPAWN_MS, attacker ? attacker.name : 'GRAVITY', headshot);
      } else {
        startEntityKOFade(entities[victim.id]);
      }

      if (suddenDeathActive) {
        updateHUD();
        checkOfflineSuddenDeathWinner();
        return;
      }

      const tid = setTimeout(() => {
        offlineRespawnTimers.delete(tid);
        if (!isPlaying || mode !== 'offline' || suddenDeathActive) return;
        const pool = (currentGameMode === 'base_defense' && (victim.team === 0 || victim.team === 1) && TEAM_SPAWNS[victim.team].length > 0)
          ? TEAM_SPAWNS[victim.team]
          : SPAWN_POINTS;
        const others = [localPlayer, ...Object.values(entities).map(e => e.data)]
          .filter(p => p && p.id !== victim.id && !p.dead);
        let sp = pool[Math.floor(Math.random() * pool.length)];
        if (others.length > 0) {
          let bestDistSq = -1;
          let bestSpawns = [];
          for (const cand of pool) {
            let minDistSq = Infinity;
            for (const o of others) {
              const dx = cand.x - o.x;
              const dy = cand.y - o.y;
              const dz = cand.z - o.z;
              const d2 = dx * dx + dy * dy + dz * dz;
              if (d2 < minDistSq) minDistSq = d2;
            }
            if (minDistSq > bestDistSq + 0.5) {
              bestDistSq = minDistSq;
              bestSpawns = [cand];
            } else if (Math.abs(minDistSq - bestDistSq) <= 0.5) {
              bestSpawns.push(cand);
            }
          }
          sp = bestSpawns[Math.floor(Math.random() * bestSpawns.length)];
        }
        victim.x = sp.x; victim.y = sp.y; victim.z = sp.z;
        victim.hp = victim.maxHp; victim.dead = false;
        victim.immuneUntil = performance.now() + SPAWN_IMMUNITY_MS;
        victim.weaponIdx = 0;
        victim.inventory = [0, 7];
        if (victim.id === localPlayer.id) {
          localPlayer.vx = localPlayer.vy = localPlayer.vz = 0;
          localPlayer.peakY = sp.y;
          endLocalKO();
          setLocalWeapon(0, [0, 7], true);
        } else if (entities[victim.id]) {
          entities[victim.id].group.position.set(sp.x, sp.y, sp.z);
          resetEntityVisual(entities[victim.id]);
          drawEntityHP(entities[victim.id]);
        }
        updateHUD();
      }, RESPAWN_MS);
      offlineRespawnTimers.add(tid);
    }

    function pickBotContextualWeapon(inv, targetDist, isSprinting, shootingBase) {
      const list = Array.isArray(inv) && inv.length > 0 ? inv : [0, 7];
      // Out of combat & running a long distance: pull out Neon Knife / Ion Pistol / Vortex SMG for speed!
      if (isSprinting && !shootingBase) {
        if (list.includes(7)) return 7;
        if (list.includes(9)) return 9;
        if (list.includes(3)) return 3;
      }
      // Score every owned weapon for the current engagement distance
      let bestW = list[0];
      let bestSc = -Infinity;
      for (const wIdx of list) {
        const w = WEAPONS[wIdx] || WEAPONS[0];
        if (shootingBase && w.isMelee) continue;
        let sc = WEAPON_POWER[wIdx] || 10;
        if (w.isMelee) {
          sc = targetDist <= 3.6 ? 120 : (targetDist <= 6.5 ? 25 : -999);
        } else if (targetDist > w.range) {
          sc -= 80 + (targetDist - w.range) * 2;
        } else if (wIdx === 8 || wIdx === 2) {
          // Shotguns dominate close range (<15m), weak past 20m
          sc += targetDist < 12 ? 42 : (targetDist < 18 ? 10 : -35);
        } else if (wIdx === 3 || wIdx === 1) {
          // Vortex SMG / Twin Striker shine close-mid (6-24m)
          sc += targetDist < 22 ? 26 : -12;
        } else if (wIdx === 4 || wIdx === 6) {
          // Hyper Railgun / Solar DMR dominate long range (>22m) and Base Core sniping
          sc += (targetDist > 22 || shootingBase) ? 38 : (targetDist < 9 ? -22 : 8);
        } else if (wIdx === 5) {
          // Triple Pulse excels mid-long (14-45m)
          sc += (targetDist >= 12 && targetDist <= 46) ? 20 : 4;
        } else if (wIdx === 9) {
          sc += targetDist < 24 ? 12 : 0;
        }
        if (sc > bestSc) { bestSc = sc; bestW = wIdx; }
      }
      return bestW;
    }

    function getOfflineBotRampWaypoint(bot, goalX, goalY, goalZ) {
      if (goalY <= bot.y + 1.4 || RAMPS.length === 0) return { x: goalX, z: goalZ };
      let bestRamp = null, bestScore = Infinity;
      for (const r of RAMPS) {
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

    // =========================================================
    // AI LAB: IMITATION LEARNING ("WATCH ME PLAY") NEURAL NETWORK + IMPORT/EXPORT
    // =========================================================
    const AILAB = (() => {
      const STORE_KEY = 'laser_ailab_model_v1';
      const IN = 16, HID = 24, OUT = 6;
      const MAX_SAMPLES = 2400;

      function randW(scale) { return (Math.random() * 2 - 1) * scale; }
      function freshModel(name = 'MY_CLONE_AI', gameMode = 'ffa', maxPlayers = 6, mapSize = 'medium') {
        const s1 = Math.sqrt(2 / (IN + HID));
        const s2 = Math.sqrt(2 / (HID + OUT));
        return {
          version: 1,
          name,
          gameMode,
          maxPlayers,
          mapSize,
          modeLocked: false,
          tactics: { defendObs: 0, defendAct: 0, baseObs: 0, baseAct: 0, defendRate: 0.65, baseFocusRate: 0.72 },
          arch: [IN, HID, OUT],
          trained: false,
          samplesCount: 0,
          epochs: 0,
          loss: null,
          W1: Array.from({ length: HID }, () => Array.from({ length: IN }, () => randW(s1))),
          b1: new Array(HID).fill(0),
          W2: Array.from({ length: OUT }, () => Array.from({ length: HID }, () => randW(s2))),
          b2: new Array(OUT).fill(0)
        };
      }

      let model = freshModel();
      let dataset = [];
      let activeMode = null; // null | 'record' | 'fight'
      let lastRecAt = 0;
      let prevRecYaw = 0;

      try {
        const raw = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
        if (raw && raw.arch && raw.arch[0] === IN && raw.arch[1] === HID && raw.arch[2] === OUT && Array.isArray(raw.W1) && Array.isArray(raw.W2)) {
          model = raw;
        }
      } catch (_) {}

      function persist() {
        try { localStorage.setItem(STORE_KEY, JSON.stringify(model)); } catch (_) {}
        if (typeof window.scheduleCloudSync === 'function') window.scheduleCloudSync();
      }

      function forward(x) {
        const h = new Float32Array(HID);
        const W1 = model.W1, b1 = model.b1;
        for (let i = 0; i < HID; i++) {
          let s = b1[i];
          const row = W1[i];
          for (let j = 0; j < IN; j++) s += row[j] * x[j];
          h[i] = Math.tanh(s);
        }
        const out = new Float32Array(OUT);
        const W2 = model.W2, b2 = model.b2;
        for (let k = 0; k < OUT; k++) {
          let s = b2[k];
          const row = W2[k];
          for (let i = 0; i < HID; i++) s += row[i] * h[i];
          out[k] = k < 3 ? Math.tanh(s) : (1 / (1 + Math.exp(-Math.max(-12, Math.min(12, s)))));
        }
        return { h, out };
      }

      function train(epochs = 45, lr = 0.032) {
        if (dataset.length < 8) return { ok: false, msg: 'NEED AT LEAST 8 RECORDED SAMPLES TO TRAIN.' };
        const n = dataset.length;
        const idx = Array.from({ length: n }, (_, i) => i);
        const W1 = model.W1, b1 = model.b1, W2 = model.W2, b2 = model.b2;
        let lastLoss = 0;

        for (let ep = 0; ep < epochs; ep++) {
          for (let i = n - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            const tmp = idx[i]; idx[i] = idx[j]; idx[j] = tmp;
          }
          let epLoss = 0;
          const stepLr = lr * (1 - ep / (epochs * 1.4));
          for (let si = 0; si < n; si++) {
            const sample = dataset[idx[si]];
            const x = sample.x, y = sample.y;
            const { h, out } = forward(x);

            const dOut = new Float32Array(OUT);
            for (let k = 0; k < OUT; k++) {
              const err = out[k] - y[k];
              epLoss += err * err;
              dOut[k] = k < 3 ? err * (1 - out[k] * out[k]) : err * out[k] * (1 - out[k]);
            }

            const dH = new Float32Array(HID);
            for (let i = 0; i < HID; i++) {
              let g = 0;
              for (let k = 0; k < OUT; k++) g += dOut[k] * W2[k][i];
              dH[i] = g * (1 - h[i] * h[i]);
            }

            for (let k = 0; k < OUT; k++) {
              const dk = dOut[k] * stepLr;
              const row = W2[k];
              b2[k] -= dk;
              for (let i = 0; i < HID; i++) row[i] = row[i] * 0.9999 - dk * h[i];
            }
            for (let i = 0; i < HID; i++) {
              const di = dH[i] * stepLr;
              const row = W1[i];
              b1[i] -= di;
              for (let j = 0; j < IN; j++) row[j] = row[j] * 0.9999 - di * x[j];
            }
          }
          lastLoss = epLoss / (n * OUT);
        }

        model.trained = true;
        model.samplesCount += n;
        model.epochs += epochs;
        model.loss = Number(lastLoss.toFixed(4));
        dataset = [];
        persist();
        syncUI();
        return { ok: true, loss: model.loss, samples: model.samplesCount };
      }

      function buildStateVector(actor, allTargets, isLocalActor) {
        const fwdX = isLocalActor ? -Math.sin(actor.yaw) : Math.sin(actor.yaw);
        const fwdZ = isLocalActor ? -Math.cos(actor.yaw) : Math.cos(actor.yaw);
        const rightX = -fwdZ;
        const rightZ = fwdX;
        const eyeY = actor.y + 1.4;

        let bestE = null, bestED = 65;
        const isBase = currentGameMode === 'base_defense';
        for (const t of allTargets) {
          if (!t || t.id === actor.id || t.dead) continue;
          if (isBase && t.team === actor.team) continue;
          const dx = t.x - actor.x, dy = (t.y + 1.3) - eyeY, dz = t.z - actor.z;
          const d = Math.hypot(dx, dy, dz);
          if (d >= bestED || d < 0.2) continue;
          const hitD = raycastWorldDist(actor.x, eyeY, actor.z, dx / d, dy / d, dz / d, d);
          if (hitD >= d - 0.2) { bestED = d; bestE = t; }
        }

        let eSin = 0, eCos = 0, eDist = 1, eDy = 0;
        if (bestE) {
          const dx = bestE.x - actor.x, dz = bestE.z - actor.z;
          const hd = Math.max(0.01, Math.hypot(dx, dz));
          eCos = (dx * fwdX + dz * fwdZ) / hd;
          eSin = (dx * rightX + dz * rightZ) / hd;
          eDist = Math.min(1, bestED / 50);
          eDy = Math.max(-1, Math.min(1, (bestE.y - actor.y) / 10));
        }

        const wF = raycastWorldDist(actor.x, eyeY, actor.z, fwdX, 0, fwdZ, 16) / 16;
        const lX = (fwdX - rightX) * 0.7071, lZ = (fwdZ - rightZ) * 0.7071;
        const rX = (fwdX + rightX) * 0.7071, rZ = (fwdZ + rightZ) * 0.7071;
        const wL = raycastWorldDist(actor.x, eyeY, actor.z, lX, 0, lZ, 16) / 16;
        const wR = raycastWorldDist(actor.x, eyeY, actor.z, rX, 0, rZ, 16) / 16;
        const wB = raycastWorldDist(actor.x, eyeY, actor.z, -fwdX, 0, -fwdZ, 16) / 16;

        let cSin = 0, cCos = 0, cDist = 1, canSeeEnemyBase = 0, ownBaseUnderAttack = 0;
        let baseThreatObj = null;
        let objX = null, objZ = null, bestObjD = 45;
        if (isBase) {
          const ownB = baseCoreObjects.find(b => b.team === actor.team);
          const eb = baseCoreObjects.find(b => b.team === (1 - actor.team));
          if (ownB) {
            const alert = offlineBaseAlert[actor.team];
            if (alert && (performance.now() - alert.at) < 7500) {
              const aa = allTargets.find(t => t.id === alert.attackerId && !t.dead && t.team !== actor.team);
              if (aa) { ownBaseUnderAttack = 1; baseThreatObj = aa; }
            }
            if (!baseThreatObj) {
              let bestTD = 44;
              for (const t of allTargets) {
                if (!t || t.dead || t.team === actor.team) continue;
                const dO = Math.hypot(t.x - ownB.x, t.z - ownB.z);
                if (dO < bestTD) { bestTD = dO; ownBaseUnderAttack = 1; baseThreatObj = t; }
              }
            }
          }
          if (eb) {
            objX = eb.x; objZ = eb.z;
            bestObjD = Math.hypot(eb.x - actor.x, eb.z - actor.z);
            if (bestObjD < 62 && bestObjD > 0.2) {
              for (const ty of [eb.y + 2.6, eb.y + 1.5, eb.y + 3.4]) {
                const bDx = eb.x - actor.x, bDy = ty - eyeY, bDz = eb.z - actor.z;
                const bDist3 = Math.hypot(bDx, bDy, bDz);
                const hitD = raycastWorldDist(actor.x, eyeY, actor.z, bDx / bDist3, bDy / bDist3, bDz / bDist3, bDist3);
                if (hitD >= bDist3 - 0.35) { canSeeEnemyBase = 1; break; }
              }
            }
          }
        } else {
          const nowEp = Date.now();
          for (const ch of CHEST_DATA) {
            if (nowEp < ch.openUntil) continue;
            const d = Math.hypot(ch.x - actor.x, ch.z - actor.z);
            if (d < bestObjD) { bestObjD = d; objX = ch.x; objZ = ch.z; }
          }
        }
        if (objX !== null) {
          const dx = objX - actor.x, dz = objZ - actor.z;
          const hd = Math.max(0.01, Math.hypot(dx, dz));
          cCos = (dx * fwdX + dz * fwdZ) / hd;
          cSin = (dx * rightX + dz * rightZ) / hd;
          cDist = Math.min(1, bestObjD / 75);
        }

        const x = new Float32Array(IN);
        x[0] = bestE ? 1 : 0;
        x[1] = eSin;
        x[2] = eCos;
        x[3] = eDist;
        x[4] = eDy;
        x[5] = Math.max(0, Math.min(1, (actor.hp || 100) / (actor.maxHp || 100)));
        x[6] = wF;
        x[7] = wL;
        x[8] = wR;
        x[9] = wB;
        x[10] = cSin;
        x[11] = cCos;
        x[12] = cDist;
        // In Base Defense: 1 when own base is under attack; otherwise ground state
        x[13] = isBase ? ownBaseUnderAttack : (actor.onGround === false ? 0 : 1);
        // In Ascend: 1; in Base Defense: 1 when enemy Base Core is in clear line-of-sight!
        x[14] = currentGameMode === 'ascend' ? 1 : canSeeEnemyBase;
        x[15] = (performance.now() - (actor.lastDamagedAt || 0)) < 2500 ? 1 : 0;
        return { x, bestEnemy: bestE, bestEnemyDist: bestED, ownBaseUnderAttack: !!ownBaseUnderAttack, baseThreat: baseThreatObj, canSeeEnemyBase: !!canSeeEnemyBase };
      }

      function trainLiveStep() {
        const n = dataset.length;
        if (n < 12) return;
        const W1 = model.W1, b1 = model.b1, W2 = model.W2, b2 = model.b2;
        const batchSize = Math.min(n, 96);
        const lr = 0.025;
        let lossSum = 0;
        for (let ep = 0; ep < 3; ep++) {
          lossSum = 0;
          for (let b = 0; b < batchSize; b++) {
            const sample = dataset[Math.floor(Math.random() * n)];
            const x = sample.x, y = sample.y;
            const { h, out } = forward(x);
            const dOut = new Float32Array(OUT);
            for (let k = 0; k < OUT; k++) {
              const err = out[k] - y[k];
              lossSum += err * err;
              dOut[k] = k < 3 ? err * (1 - out[k] * out[k]) : err * out[k] * (1 - out[k]);
            }
            const dH = new Float32Array(HID);
            for (let i = 0; i < HID; i++) {
              let g = 0;
              for (let k = 0; k < OUT; k++) g += dOut[k] * W2[k][i];
              dH[i] = g * (1 - h[i] * h[i]);
            }
            for (let k = 0; k < OUT; k++) {
              const dk = dOut[k] * lr;
              const row = W2[k];
              b2[k] -= dk;
              for (let i = 0; i < HID; i++) row[i] = row[i] * 0.9999 - dk * h[i];
            }
            for (let i = 0; i < HID; i++) {
              const di = dH[i] * lr;
              const row = W1[i];
              b1[i] -= di;
              for (let j = 0; j < IN; j++) row[j] = row[j] * 0.9999 - di * x[j];
            }
          }
        }
        model.trained = true;
        model.loss = Number((lossSum / (batchSize * OUT)).toFixed(4));
      }

      let lastLiveTrainAt = 0;
      function recordTick(now, dt) {
        if (activeMode !== 'record' || !isPlaying || isPaused || localPlayer.dead) return;
        if (now - lastRecAt < 65) return;
        const stepDt = Math.max(0.02, (now - lastRecAt) / 1000);
        lastRecAt = now;

        const allTargets = [localPlayer, ...Object.values(entities).map(e => e.data)];
        const { x, ownBaseUnderAttack, baseThreat, canSeeEnemyBase } = buildStateVector(localPlayer, allTargets, true);

        const fwdIn = Math.max(-1, Math.min(1, ((keys['KeyW'] || keys['ArrowUp'] ? 1 : 0) - (keys['KeyS'] || keys['ArrowDown'] ? 1 : 0)) + (IS_MOBILE ? mobMoveZ : 0)));
        const strafeIn = Math.max(-1, Math.min(1, ((keys['KeyD'] ? 1 : 0) - (keys['KeyA'] ? 1 : 0)) + (IS_MOBILE ? mobMoveX : 0)));
        let dYaw = localPlayer.yaw - prevRecYaw;
        while (dYaw > Math.PI) dYaw -= Math.PI * 2;
        while (dYaw < -Math.PI) dYaw += Math.PI * 2;
        prevRecYaw = localPlayer.yaw;
        const turnIn = Math.max(-1, Math.min(1, (-dYaw / stepDt) / 4.5));
        const shotRecently = (now - (localPlayer.lastShot || 0)) < 240 ? 1 : 0;
        const crouchIn = localPlayer.crouching ? 1 : 0;
        const jumpIn = (keys['Space'] || !localPlayer.onGround) ? 1 : 0;

        // Learn Base Defense tactical priorities directly from your decisions!
        if (currentGameMode === 'base_defense') {
          if (!model.tactics) model.tactics = { defendObs: 0, defendAct: 0, baseObs: 0, baseAct: 0, defendRate: 0.65, baseFocusRate: 0.72 };
          const tc = model.tactics;
          if (ownBaseUnderAttack && baseThreat) {
            tc.defendObs++;
            const fX = -Math.sin(localPlayer.yaw), fZ = -Math.cos(localPlayer.yaw);
            const rX = -fZ, rZ = fX;
            const mvX = fX * fwdIn + rX * strafeIn;
            const mvZ = fZ * fwdIn + rZ * strafeIn;
            const toTx = baseThreat.x - localPlayer.x, toTz = baseThreat.z - localPlayer.z;
            const toTLen = Math.max(0.1, Math.hypot(toTx, toTz));
            const movingTowardThreat = (mvX * toTx + mvZ * toTz) / toTLen > 0.2;
            const facingThreat = (fX * toTx + fZ * toTz) / toTLen > 0.55;
            if (movingTowardThreat || (facingThreat && shotRecently)) tc.defendAct++;
            tc.defendRate = Math.max(0.20, Math.min(0.95, (tc.defendAct + 6) / (tc.defendObs + 10)));
          }
          if (canSeeEnemyBase) {
            tc.baseObs++;
            if (shotRecently || x[11] > 0.75) tc.baseAct++;
            tc.baseFocusRate = Math.max(0.30, Math.min(0.98, (tc.baseAct + 7) / (tc.baseObs + 10)));
          }
        }

        const y = new Float32Array([fwdIn, strafeIn, turnIn, shotRecently, crouchIn, jumpIn]);
        if (dataset.length >= MAX_SAMPLES) dataset.shift();
        dataset.push({ x, y });

        // Live online training every 1.4s so the AI opponent adapts to you in real time!
        if (dataset.length >= 16 && now - lastLiveTrainAt >= 1400) {
          lastLiveTrainAt = now;
          trainLiveStep();
        }

        const badge = document.getElementById('ailab-rec-badge');
        if (badge) {
          const info = getLevelInfo();
          badge.textContent = `● LIVE TRAINING • LV ${info.level} ${info.tier} (${info.strength}%) • ${info.totalSamples} SAMPLES • ESC TO FINISH`;
        }
      }

      const AI_TIERS = ['NOVICE', 'ROOKIE', 'TRAINEE', 'SKILLED', 'TACTICAL', 'VETERAN', 'ELITE', 'MASTER', 'CYBER ACE', 'GRANDMASTER'];
      function getLevelInfo() {
        const totalSamples = (model.samplesCount || 0) + dataset.length;
        const sampleScore = Math.min(75, (totalSamples / 1800) * 75);
        const fitScore = model.loss !== null ? Math.max(0, Math.min(25, ((0.30 - model.loss) / 0.25) * 25)) : 0;
        const strength = Math.max(0, Math.min(100, Math.round(sampleScore + fitScore)));
        const level = Math.max(1, Math.min(10, Math.floor(strength / 10) + 1));
        const tier = AI_TIERS[level - 1] || 'NOVICE';
        return { level, tier, strength, totalSamples };
      }

      function syncUI(msg = '') {
        const nameEl = document.getElementById('ailab-name');
        if (nameEl && document.activeElement !== nameEl) nameEl.value = model.name || 'MY_CLONE_AI';
        const st = document.getElementById('ailab-stat-status');
        const sp = document.getElementById('ailab-stat-samples');
        const ls = document.getElementById('ailab-stat-loss');
        const tierEl = document.getElementById('ailab-tier-label');
        const pctEl = document.getElementById('ailab-strength-pct');
        const fillEl = document.getElementById('ailab-level-fill');
        const fightBtn = document.getElementById('btn-ailab-fight');
        const statusMsg = document.getElementById('ailab-status');
        const lockNote = document.getElementById('ailab-mode-lock-note');
        const info = getLevelInfo();
        const mMode = model.gameMode || 'ffa';
        const mPlayers = model.maxPlayers || 6;
        const mSize = model.mapSize || 'medium';
        const modeMap = { ffa: 'ailab-mode-ffa', base_defense: 'ailab-mode-base', ascend: 'ailab-mode-ascend' };
        const modeLabels = { ffa: 'LASER', base_defense: 'BASE', ascend: 'ASCEND' };
        Object.entries(modeMap).forEach(([k, id]) => {
          const btn = document.getElementById(id);
          if (!btn) return;
          btn.classList.toggle('active', k === mMode);
          btn.disabled = !!model.modeLocked && k !== mMode;
          btn.style.opacity = (model.modeLocked && k !== mMode) ? '0.35' : '1';
        });
        const playersSel = document.getElementById('ailab-players');
        const sizeSel = document.getElementById('ailab-map-size');
        if (playersSel) {
          playersSel.value = String(mPlayers);
          playersSel.disabled = !!model.modeLocked;
          playersSel.style.opacity = model.modeLocked ? '0.55' : '1';
        }
        if (sizeSel) {
          sizeSel.value = mSize;
          sizeSel.disabled = !!model.modeLocked;
          sizeSel.style.opacity = model.modeLocked ? '0.55' : '1';
        }
        if (lockNote) {
          lockNote.textContent = model.modeLocked
            ? `LOCKED: ${modeLabels[mMode] || 'LASER'} • ${mPlayers}P • ${mSize.toUpperCase()} (RESET TO CHANGE)`
            : 'SELECT MODE, PLAYERS & MAP SIZE (LOCKS ON FIRST TRAINING)';
        }
        if (st) { st.textContent = `LV ${info.level}`; st.style.color = model.trained ? '#39ff14' : '#ffbb44'; }
        if (sp) sp.textContent = String(model.samplesCount || 0);
        if (ls) ls.textContent = model.loss !== null ? model.loss.toFixed(4) : '—';
        if (tierEl) tierEl.textContent = `STRENGTH: LV ${info.level} • ${info.tier}`;
        if (pctEl) pctEl.textContent = `${info.strength}%`;
        if (fillEl) fillEl.style.width = `${info.strength}%`;
        if (fightBtn) fightBtn.disabled = !model.trained;
        if (statusMsg && msg) statusMsg.textContent = msg;
      }

      function exportJSON() {
        const nameEl = document.getElementById('ailab-name');
        if (nameEl) model.name = (nameEl.value || 'MY_CLONE_AI').trim().slice(0, 18) || 'MY_CLONE_AI';
        persist();
        const blob = new Blob([JSON.stringify(model, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${model.name.replace(/[^a-zA-Z0-9_-]/g, '_')}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 500);
        syncUI(`EXPORTED ${a.download}`);
      }

      function importJSON(text) {
        try {
          const parsed = JSON.parse(text);
          if (!parsed || !Array.isArray(parsed.arch) || parsed.arch[0] !== IN || parsed.arch[1] !== HID || parsed.arch[2] !== OUT ||
              !Array.isArray(parsed.W1) || parsed.W1.length !== HID || !Array.isArray(parsed.W2) || parsed.W2.length !== OUT) {
            syncUI('INVALID MODEL FILE (ARCHITECTURE MISMATCH).');
            return;
          }
          model = parsed;
          if (!model.gameMode) model.gameMode = 'ffa';
          if (!model.maxPlayers) model.maxPlayers = 6;
          if (!model.mapSize) model.mapSize = 'medium';
          model.modeLocked = true;
          model.trained = true;
          dataset = [];
          persist();
          syncUI(`IMPORTED MODEL "${model.name}" (${model.samplesCount || 0} SAMPLES)!`);
        } catch (_) {
          syncUI('COULD NOT PARSE JSON FILE.');
        }
      }

      return {
        getMode: () => activeMode,
        setMode: (m) => {
          activeMode = m;
          const badge = document.getElementById('ailab-rec-badge');
          const stopBtn = document.getElementById('btn-stop-train');
          if (badge) badge.style.display = m === 'record' ? 'block' : 'none';
          if (stopBtn) stopBtn.style.display = m === 'record' ? 'inline-block' : 'none';
          if (m === 'record') {
            dataset = [];
            lastRecAt = performance.now();
            prevRecYaw = localPlayer.yaw || 0;
            if (badge) badge.textContent = '● REC AI: 0 SAMPLES (ESC TO STOP & TRAIN)';
          }
        },
        hasModel: () => !!model.trained,
        getLevelInfo,
        getTactics: () => model.tactics || { defendRate: 0.65, baseFocusRate: 0.72 },
        getGameMode: () => model.gameMode || 'ffa',
        getMaxPlayers: () => model.maxPlayers || 6,
        getMapSize: () => model.mapSize || 'medium',
        setGameMode: (gm) => {
          if (model.modeLocked) return;
          model.gameMode = (gm === 'base_defense' || gm === 'ascend') ? gm : 'ffa';
          persist();
          syncUI();
        },
        setConfig: (maxPlayers, mapSize) => {
          if (model.modeLocked) return;
          if (maxPlayers) model.maxPlayers = Math.max(2, Math.min(10, Number(maxPlayers) || 6));
          if (mapSize) model.mapSize = (mapSize === 'small' || mapSize === 'large') ? mapSize : 'medium';
          persist();
          syncUI();
        },
        lockMode: () => { model.modeLocked = true; persist(); syncUI(); },
        getName: () => model.name || 'CLONE_AI',
        setName: (n) => { model.name = (n || 'MY_CLONE_AI').trim().slice(0, 18) || 'MY_CLONE_AI'; persist(); },
        buildStateVector,
        forward,
        recordTick,
        finishRecordingAndTrain: () => {
          const res = train(45, 0.032);
          activeMode = null;
          const badge = document.getElementById('ailab-rec-badge');
          const stopBtn = document.getElementById('btn-stop-train');
          if (badge) badge.style.display = 'none';
          if (stopBtn) stopBtn.style.display = 'none';
          return res;
        },
        reset: () => {
          const nm = document.getElementById('ailab-name')?.value || 'MY_CLONE_AI';
          model = freshModel(nm);
          dataset = [];
          persist();
          syncUI('MODEL RESET TO FRESH WEIGHTS.');
        },
        exportJSON,
        importJSON,
        syncUI
      };
    })();

    function updateOfflineBots(dt) {
      const now = performance.now();
      const nowEpoch = Date.now();
      const allTargets = [localPlayer, ...Object.values(entities).map(e => e.data)];

      // Expire old dropped weapons in offline mode
      for (const dropId of Object.keys(droppedWeapons)) {
        const d = droppedWeapons[dropId].data;
        const ttl = d.weaponIdx === 0 ? 25000 : 60000;
        if (nowEpoch - d.createdAt > ttl) {
          removeDroppedWeaponVisual(dropId);
        }
      }

      const roamSpan = (currentMapHalfSize - 6) * 1.8;
      let botIdx = 0;
      for (const id in entities) {
        const bot = entities[id].data;
        const slotNum = botIdx++;
        if (bot.dead) continue;

        // Passive small heals over time for bots out of combat
        if (bot.hp < bot.maxHp && now - (bot.lastDamagedAt || 0) >= 3500) {
          bot.healAccum = (bot.healAccum || 0) + 3.0 * dt;
          if (bot.healAccum >= 1) {
            const gain = Math.floor(bot.healAccum);
            bot.healAccum -= gain;
            bot.hp = Math.min(bot.maxHp, bot.hp + gain);
            drawEntityHP(entities[id]);
          }
        }

        // Drive ALL bots in the match from the user's neural network + learned Base Defense priorities!
        if (AILAB.getMode() === 'record' || (AILAB.getMode() === 'fight' && AILAB.hasModel())) {
          const { x, bestEnemy, bestEnemyDist, ownBaseUnderAttack, baseThreat, canSeeEnemyBase } = AILAB.buildStateVector(bot, allTargets, false);
          const { out } = AILAB.forward(x);
          const nnFwd = out[0], nnStrafe = out[1], nnTurn = out[2];
          const nnShoot = out[3], nnCrouch = out[4], nnJump = out[5];

          const isBaseM = currentGameMode === 'base_defense';
          const tactics = AILAB.getTactics();
          const ownBObj = isBaseM ? baseCoreObjects.find(b => b.team === bot.team) : null;
          const ebObj = isBaseM ? baseCoreObjects.find(b => b.team === (1 - bot.team)) : null;
          const dOwnB = ownBObj ? Math.hypot(bot.x - ownBObj.x, bot.z - ownBObj.z) : Infinity;
          // Learned Base Defense decision: rally to defend own base based on learned defendRate & proximity!
          const aiShouldDefend = isBaseM && ownBaseUnderAttack && !!baseThreat &&
            (dOwnB < (32 + tactics.defendRate * 48) || ((slotNum % 5) / 5) < tactics.defendRate);

          let canHitBase = canSeeEnemyBase, ebPt = ebObj ? new THREE.Vector3(ebObj.x, ebObj.y + 2.6, ebObj.z) : null;

          bot.yaw = Math.atan2(Math.sin(bot.yaw - nnTurn * 3.8 * dt), Math.cos(bot.yaw - nnTurn * 3.8 * dt));
          if (aiShouldDefend && baseThreat) {
            const toT = Math.atan2(baseThreat.x - bot.x, baseThreat.z - bot.z);
            const diff = Math.atan2(Math.sin(toT - bot.yaw), Math.cos(toT - bot.yaw));
            bot.yaw = Math.atan2(Math.sin(bot.yaw + diff * Math.min(1, dt * 7.5)), Math.cos(bot.yaw + diff * Math.min(1, dt * 7.5)));
          } else if (isBaseM && canHitBase && ebObj && (!bestEnemy || bestEnemyDist > (10 + (1 - tactics.baseFocusRate) * 16))) {
            const toB = Math.atan2(ebObj.x - bot.x, ebObj.z - bot.z);
            const diff = Math.atan2(Math.sin(toB - bot.yaw), Math.cos(toB - bot.yaw));
            bot.yaw = Math.atan2(Math.sin(bot.yaw + diff * Math.min(1, dt * 7.0)), Math.cos(bot.yaw + diff * Math.min(1, dt * 7.0)));
          } else if (bestEnemy) {
            const toE = Math.atan2(bestEnemy.x - bot.x, bestEnemy.z - bot.z);
            const diff = Math.atan2(Math.sin(toE - bot.yaw), Math.cos(toE - bot.yaw));
            bot.yaw = Math.atan2(Math.sin(bot.yaw + diff * Math.min(1, dt * 6.5)), Math.cos(bot.yaw + diff * Math.min(1, dt * 6.5)));
          }
          bot.crouching = nnCrouch > 0.55 && currentGameMode !== 'ascend';

          const fX = Math.sin(bot.yaw), fZ = Math.cos(bot.yaw);
          const rX = -fZ, rZ = fX;
          let mvX = fX * nnFwd + rX * nnStrafe;
          let mvZ = fZ * nnFwd + rZ * nnStrafe;

          // Universal anti-corner / stuck watchdog for all AI Lab modes (Laser, Base, Ascend)
          const activelyFiring = (isBaseM && canHitBase && !aiShouldDefend) || (!!bestEnemy && bestEnemyDist < 26);
          if (bot._aiWatchAt === undefined) {
            bot._aiWatchX = bot.x; bot._aiWatchZ = bot.z; bot._aiWatchAt = now;
          } else if (now - bot._aiWatchAt > 1100) {
            const movedDist = Math.hypot(bot.x - bot._aiWatchX, bot.z - bot._aiWatchZ);
            if (movedDist < 2.2 && !activelyFiring) {
              // Pick an escape waypoint pulled toward open arena interior + randomized lateral offset
              const toCenterX = -bot.x, toCenterZ = -bot.z;
              const cLen = Math.max(1, Math.hypot(toCenterX, toCenterZ));
              const perpSign = (Math.random() < 0.5 ? -1 : 1);
              const px = -toCenterZ / cLen, pz = toCenterX / cLen;
              const escDist = 14 + Math.random() * 10;
              bot._aiEscX = Math.max(-(currentMapHalfSize - 6), Math.min(currentMapHalfSize - 6, bot.x + (toCenterX / cLen) * escDist + px * perpSign * 10));
              bot._aiEscZ = Math.max(-(currentMapHalfSize - 6), Math.min(currentMapHalfSize - 6, bot.z + (toCenterZ / cLen) * escDist + pz * perpSign * 10));
              bot._aiUnstickUntil = now + 1700;
              if (isBaseM) {
                const laneOff = Math.round(currentMapHalfSize * 0.38);
                bot._aiLane = (bot._aiLane || 0) === 0 ? (perpSign * laneOff) : -bot._aiLane;
              }
            }
            bot._aiWatchX = bot.x; bot._aiWatchZ = bot.z; bot._aiWatchAt = now;
          }

          if (bot._aiUnstickUntil && now < bot._aiUnstickUntil) {
            const ex = (bot._aiEscX || 0) - bot.x, ez = (bot._aiEscZ || 0) - bot.z;
            const eLen = Math.hypot(ex, ez);
            if (eLen < 2.5) {
              bot._aiUnstickUntil = 0;
            } else {
              mvX = ex / eLen;
              mvZ = ez / eLen;
              if (!bestEnemy) {
                const escYaw = Math.atan2(mvX, mvZ);
                const diff = Math.atan2(Math.sin(escYaw - bot.yaw), Math.cos(escYaw - bot.yaw));
                bot.yaw = Math.atan2(Math.sin(bot.yaw + diff * Math.min(1, dt * 8.0)), Math.cos(bot.yaw + diff * Math.min(1, dt * 8.0)));
              }
            }
          } else if (aiShouldDefend && baseThreat) {
            // Route directly (including climbing stairs/balconies!) to stop the base attacker
            const wp = getOfflineBotRampWaypoint(bot, baseThreat.x, baseThreat.y, baseThreat.z);
            const dx = wp.x - bot.x, dz = wp.z - bot.z;
            const dLen = Math.max(0.1, Math.hypot(dx, dz));
            mvX = mvX * 0.25 + (dx / dLen) * 1.0;
            mvZ = mvZ * 0.25 + (dz / dLen) * 1.0;
          } else if (isBaseM && ebObj && !canHitBase && (!bestEnemy || bestEnemyDist > 16)) {
            // Route around central fortifications along flanking lanes toward enemy Base Core
            if (bot._aiLane === undefined) {
              const laneOff = Math.round(currentMapHalfSize * 0.38);
              bot._aiLane = (slotNum % 3 === 0) ? -laneOff : ((slotNum % 3 === 1) ? laneOff : 0);
            }
            const distToEnemyBaseZ = Math.abs(bot.z - ebObj.z);
            const nearEnemyBase = distToEnemyBaseZ < 24;
            const navX = nearEnemyBase ? (ebObj.x + Math.sign(bot._aiLane || (slotNum % 2 ? 1 : -1)) * 7) : bot._aiLane;
            const navZ = nearEnemyBase ? (ebObj.z + (bot.team === 0 ? -12 : 12)) : (ebObj.z + (bot.team === 0 ? -16 : 16));
            const toBx = navX - bot.x, toBz = navZ - bot.z;
            const toBLen = Math.max(0.1, Math.hypot(toBx, toBz));
            const pushW = 0.75 + tactics.baseFocusRate * 0.55;
            mvX = mvX * 0.3 + (toBx / toBLen) * pushW;
            mvZ = mvZ * 0.3 + (toBz / toBLen) * pushW;
          } else if (!bestEnemy && Math.hypot(mvX, mvZ) < 0.25) {
            // Prevent idling when NN outputs near-zero motion with no enemy visible: roam toward nearest rival or center
            let huntT = null, huntD = Infinity;
            for (const t of allTargets) {
              if (!t || t.id === bot.id || t.dead) continue;
              if (isBaseM && t.team === bot.team) continue;
              const d = Math.hypot(t.x - bot.x, t.z - bot.z);
              if (d < huntD) { huntD = d; huntT = t; }
            }
            const gx = huntT ? huntT.x : 0, gz = huntT ? huntT.z : 0;
            const dx = gx - bot.x, dz = gz - bot.z, dLen = Math.max(0.1, Math.hypot(dx, dz));
            mvX = dx / dLen; mvZ = dz / dLen;
          }

          const mvLen = Math.hypot(mvX, mvZ);
          if (mvLen > 0.08) {
            const spd = (bot.crouching ? 3.8 : (aiShouldDefend ? 7.8 : 7.4)) * dt;
            const dirX = mvX / mvLen, dirZ = mvZ / mvLen;
            const res = resolveHorizontalCollision(bot.x + dirX * spd, bot.y, bot.z + dirZ * spd, 0.55);
            const onRamp = RAMPS.some(r => bot.x >= r.minX && bot.x <= r.maxX && bot.z >= r.minZ && bot.z <= r.maxZ);
            if (!onRamp && Math.hypot(res.x - bot.x, res.z - bot.z) < spd * 0.4) {
              // Try both perpendicular slide directions + diagonal back-out so 90-degree corners never trap the bot
              const side = (slotNum % 2 === 0 ? 1 : -1);
              const tries = [
                [-dirZ * side, dirX * side],
                [dirZ * side, -dirX * side],
                [-dirX * 0.55 - dirZ * side * 0.83, -dirZ * 0.55 + dirX * side * 0.83]
              ];
              let bestRes = res, bestMove = Math.hypot(res.x - bot.x, res.z - bot.z);
              for (const [ax, az] of tries) {
                const cand = resolveHorizontalCollision(bot.x + ax * spd, bot.y, bot.z + az * spd, 0.55);
                const cm = Math.hypot(cand.x - bot.x, cand.z - bot.z);
                if (cm > bestMove) { bestMove = cm; bestRes = cand; }
              }
              bot.x = bestRes.x; bot.z = bestRes.z;
            } else {
              bot.x = res.x; bot.z = res.z;
            }
          }
          const gY = getGroundHeight(bot.x, bot.y + 0.5, bot.z);
          if (currentGameMode === 'ascend') {
            const unstickFly = (bot._aiUnstickUntil && now < bot._aiUnstickUntil);
            const vy = (nnJump > 0.52 || unstickFly) ? 7.5 : -5.5;
            bot.y = Math.max(gY, Math.min(32, bot.y + vy * dt));
          } else {
            bot.y = gY;
          }

          // Allow AI Lab bots to open nearby chests & pick up weapons/hearts on touch
          for (const ch of CHEST_DATA) {
            if (nowEpoch < ch.openUntil) continue;
            if (Math.hypot(bot.x - ch.x, bot.y - ch.y, bot.z - ch.z) < 3.4) {
              ch.openUntil = nowEpoch + 18000;
              spawnChestBurst(ch.x, ch.y, ch.z);
              const wIdx = rollOfflineChestWeapon(ch.highTier);
              const dId = `off_${offlineDropSeq++}`;
              addDroppedWeaponVisual({ id: dId, weaponIdx: wIdx, x: ch.dropX, y: ch.y, z: ch.dropZ, fromChest: true, createdAt: nowEpoch }, { x: ch.x, y: ch.y + 0.9, z: ch.z });
              break;
            }
          }
          for (const dropId of Object.keys(droppedWeapons)) {
            const d = droppedWeapons[dropId].data;
            if (!Array.isArray(bot.inventory)) bot.inventory = [0, 7];
            if (Math.hypot(bot.x - d.x, bot.y - d.y, bot.z - d.z) >= 2.4) continue;
            if (d.weaponIdx === -1) {
              if (bot.hp < bot.maxHp) { bot.hp = Math.min(bot.maxHp, bot.hp + 50); removeDroppedWeaponVisual(dropId); drawEntityHP(entities[id]); break; }
              continue;
            }
            if (d.weaponIdx !== 0 && d.weaponIdx !== 7 && !bot.inventory.includes(d.weaponIdx)) {
              bot.inventory.push(d.weaponIdx);
              bot.weaponIdx = pickBestWeapon(bot.inventory);
              removeDroppedWeaponVisual(dropId);
              break;
            }
          }

          const lvlInfo = AILAB.getLevelInfo();
          const lvlFactor = (lvlInfo.level - 1) / 9;
          const aiW = WEAPONS[bot.weaponIdx || 0] || WEAPONS[0];
          const fireCd = Math.max(240, (aiW.fireRate || 280) * (1.35 - lvlFactor * 0.25));
          const focusDistThresh = 10 + (1 - tactics.baseFocusRate) * 14;
          const dBaseCore = ebObj ? Math.hypot(ebObj.x - bot.x, ebObj.z - bot.z) : Infinity;
          const baseInRange = ebObj && dBaseCore <= (aiW.range || 55) + 6;
          const wantBaseFocus = isBaseM && !aiShouldDefend && canHitBase && baseInRange && (!bestEnemy || bestEnemyDist > focusDistThresh);
          if ((wantBaseFocus || nnShoot > 0.40 || (aiShouldDefend && bestEnemy)) && now - (bot.lastShot || 0) > fireCd) {
            if (wantBaseFocus && ebPt) {
              bot.lastShot = now;
              bot.immuneUntil = 0;
              const bOrg = new THREE.Vector3(bot.x, bot.y + 1.4, bot.z);
              spawnLaserBeam(bOrg, ebPt, bot.color);
              spawnWorldMuzzleFlash(bOrg, bot.color);
              const baseDmg = Math.min(48, Math.round((aiW.damage || 18) * (1.05 + lvlFactor * 0.45)));
              applyOfflineBaseDamage(bot, 1 - bot.team, baseDmg);
            } else if (bestEnemy && !isEntityImmune(bestEnemy, now)) {
              bot.lastShot = now;
              bot.immuneUntil = 0;
              const bOrg = new THREE.Vector3(bot.x, bot.y + 1.4, bot.z);
              const acc = bestEnemyDist < 16 ? (0.36 + lvlFactor * 0.42) : (0.18 + lvlFactor * 0.34);
              const hit = Math.random() < acc;
              const sp = hit ? 0.18 : 1.7;
              const endPt = new THREE.Vector3(bestEnemy.x + (Math.random() - 0.5) * sp, bestEnemy.y + 1.3, bestEnemy.z + (Math.random() - 0.5) * sp);
              spawnLaserBeam(bOrg, endPt, bot.color);
              spawnWorldMuzzleFlash(bOrg, bot.color);
              if (hit) {
                const isH = Math.random() < (0.12 + lvlFactor * 0.12);
                const len = Math.max(0.1, Math.hypot(bestEnemy.x - bot.x, bestEnemy.z - bot.z));
                applyOfflineDamage(bot, bestEnemy, isH ? 24 : 14, isH, { x: (bestEnemy.x - bot.x) / len * 0.85, y: 0.28, z: (bestEnemy.z - bot.z) / len * 0.85 });
              }
            }
          }
          continue;
        }

        const BOT_FOV_COS = Math.cos(65 * Math.PI / 180);
        const botFwdX = Math.sin(bot.yaw);
        const botFwdZ = Math.cos(bot.yaw);
        const botOrigin = new THREE.Vector3(bot.x, bot.y + 1.4, bot.z);
        const recentlyHit = (now - (bot.lastDamagedAt || 0)) < 2500;
        const isBaseMode = currentGameMode === 'base_defense';
        const ownBase = isBaseMode ? baseCoreObjects.find(b => b.team === bot.team) : null;
        const enemyTeam = isBaseMode ? (1 - bot.team) : null;
        const enemyBase = isBaseMode ? baseCoreObjects.find(b => b.team === enemyTeam) : null;
        const botWIdx = bot.weaponIdx || 0;
        const botWPow = WEAPON_POWER[botWIdx] || 10;
        const isSniperBot = (botWIdx === 4 || botWIdx === 6);
        const maxSight = isBaseMode ? (isSniperBot ? 74 : 64) : (isSniperBot ? 58 : 44);

        let enemiesNearOwnBase = 0, enemiesNearEnemyBase = 0;
        let baseThreat = null, bestThreatD = Infinity;
        if (isBaseMode && ownBase && enemyBase) {
          const alert = offlineBaseAlert[bot.team];
          if (alert && (now - alert.at) < 8000) {
            const alertAttacker = allTargets.find(t => t.id === alert.attackerId && !t.dead && t.team !== bot.team);
            if (alertAttacker) {
              baseThreat = alertAttacker;
              bestThreatD = Math.hypot(alertAttacker.x - ownBase.x, alertAttacker.z - ownBase.z);
              enemiesNearOwnBase++;
            }
          }
          for (const t of allTargets) {
            if (t.dead || t.team === bot.team) continue;
            const dToOwn = Math.hypot(t.x - ownBase.x, t.z - ownBase.z);
            if (dToOwn < 48) {
              enemiesNearOwnBase++;
              if (!baseThreat || dToOwn < bestThreatD) { baseThreat = t; bestThreatD = dToOwn; }
            }
            if (Math.hypot(t.x - enemyBase.x, t.z - enemyBase.z) < 38) enemiesNearEnemyBase++;
          }
        }
        const dOwnBase = ownBase ? Math.hypot(bot.x - ownBase.x, bot.z - ownBase.z) : Infinity;
        const activeAlert = isBaseMode && offlineBaseAlert[bot.team] && (now - offlineBaseAlert[bot.team].at) < 8000;
        const baseUnderAttack = isBaseMode && !!baseThreat;
        // When the base is actively being shot, rally ALL defenders + nearby teammates (<85m) to hunt down the shooter!
        const rallyDefend = baseUnderAttack && (activeAlert ? (dOwnBase < 85 || (slotNum % 5) >= 2) : (dOwnBase < 58 || (slotNum % 5) >= 3));
        const hasOpening = isBaseMode && !baseUnderAttack && enemiesNearEnemyBase <= 1;
        const isAttacker = isBaseMode && !rallyDefend && (((slotNum % 5) < 4) || hasOpening);

        // 1) Smart threat-priority enemy targeting (multi-point chest+head LOS so balcony railings never blind bots!)
        let bestTarget = null, bestD = maxSight, bestScore = -Infinity, bestTargetAimY = 1.3, bestTargetHeadOnly = false;
        const lastAttackerObj = recentlyHit && bot.lastAttackerId ? allTargets.find(t => t.id === bot.lastAttackerId && !t.dead && (!isBaseMode || t.team !== bot.team)) : null;
        for (const t of allTargets) {
          if (t.id === bot.id || t.dead) continue;
          if (isBaseMode && t.team === bot.team) continue;
          const dx = t.x - bot.x;
          const dz = t.z - bot.z;
          const d = Math.hypot(dx, t.y - bot.y, dz);
          const isBaseAttacker = baseThreat && t.id === baseThreat.id;
          const effSight = isBaseAttacker ? Math.max(maxSight, 76) : maxSight;
          if (d >= effSight) continue;
          const hDist = Math.hypot(dx, dz);
          if (hDist > 12 && !recentlyHit && !(rallyDefend && isBaseAttacker)) {
            const fovDot = (dx * botFwdX + dz * botFwdZ) / hDist;
            if (fovDot < BOT_FOV_COS) continue;
          }
          const chestY = t.crouching ? 0.78 : 1.3;
          const headY = t.crouching ? 1.32 : 1.68;
          let visibleAimY = null;
          let headOnly = false;
          for (const candidateY of [chestY, headY]) {
            const tx = t.x - botOrigin.x;
            const ty = (t.y + candidateY) - botOrigin.y;
            const tz = t.z - botOrigin.z;
            const distToT = Math.hypot(tx, ty, tz);
            if (distToT < 0.2) { visibleAimY = candidateY; break; }
            const invD = 1 / distToT;
            const hitD = raycastWorldDist(botOrigin.x, botOrigin.y, botOrigin.z, tx * invD, ty * invD, tz * invD, distToT);
            if (hitD >= distToT - 0.18) {
              visibleAimY = candidateY;
              headOnly = (candidateY === headY);
              break;
            }
          }
          if (visibleAimY === null) continue;
          let score = (effSight + 4 - d) + (100 - t.hp) * 0.45;
          if (isBaseAttacker) score += 95;
          else if (ownBase && Math.hypot(t.x - ownBase.x, t.z - ownBase.z) < 48) score += 55;
          if (lastAttackerObj && t.id === lastAttackerObj.id) score += 35;
          if (score > bestScore) {
            bestScore = score;
            bestTarget = t;
            bestD = d;
            bestTargetAimY = visibleAimY;
            bestTargetHeadOnly = headOnly;
          }
        }

        // Check if enemy Base Core is visible & in range
        let canShootEnemyBase = false;
        let basePt = null;
        let dBase = Infinity;
        if (enemyBase) {
          basePt = new THREE.Vector3(enemyBase.x, enemyBase.y + 2.6, enemyBase.z);
          const bx = basePt.x - botOrigin.x, by = basePt.y - botOrigin.y, bz = basePt.z - botOrigin.z;
          dBase = Math.hypot(bx, by, bz);
          if (dBase < (isSniperBot ? 68 : 54) && dBase > 0.1) {
            const invB = 1 / dBase;
            const hitD = raycastWorldDist(botOrigin.x, botOrigin.y, botOrigin.z, bx * invB, by * invB, bz * invB, dBase);
            if (hitD >= dBase - 0.25) canShootEnemyBase = true;
          }
        }

        // 2) Human-like tactical movement (smooth turning, reaction delay, organic strafing, cover retreat, short-term memory)
        let desiredYaw = bot.yaw;
        let moveAngle = bot.yaw;
        let shouldMove = true;
        let moveScale = 1.0;

        const wrapYaw = (a) => Math.atan2(Math.sin(a), Math.cos(a));
        const turnToward = (targetAng, ratePerSec) => {
          const diff = wrapYaw(targetAng - bot.yaw);
          const step = ratePerSec * dt;
          if (Math.abs(diff) <= step) bot.yaw = targetAng;
          else bot.yaw = wrapYaw(bot.yaw + Math.sign(diff) * step);
        };

        if (bestTarget) {
          if (bot.aiTargetId !== bestTarget.id) {
            bot.aiTargetId = bestTarget.id;
            bot.aiReactUntil = now + (isBaseMode ? (110 + Math.random() * 90) : (210 + Math.random() * 160));
          }
          bot.aiLastSeen = { x: bestTarget.x, y: bestTarget.y, z: bestTarget.z, at: now };
        } else if (bot.aiTargetId && (!bot.aiLastSeen || now - bot.aiLastSeen.at > 2600)) {
          bot.aiTargetId = null;
        }

        if (!bot.aiStrafeUntil || now > bot.aiStrafeUntil) {
          bot.aiStrafeDir = Math.random() < 0.5 ? 1 : -1;
          bot.aiStrafeUntil = now + 650 + Math.random() * 1150;
        }

        const lowHp = bot.hp < 28;

        // Dynamic contextual weapon switching (knife to sprint/melee, shotgun up close, sniper/rifle at range)
        if (!Array.isArray(bot.inventory)) bot.inventory = [0, 7];
        const engageDist = canShootEnemyBase && !bestTarget ? dBase : (bestTarget ? bestD : 99);
        const sprintingFar = !bestTarget && !canShootEnemyBase && Math.hypot((bot.targetX || 0) - bot.x, (bot.targetZ || 0) - bot.z) > 16;
        if (!bot.aiNextSwitchAt || now >= bot.aiNextSwitchAt) {
          const idealW = pickBotContextualWeapon(bot.inventory, engageDist, sprintingFar, canShootEnemyBase && !bestTarget);
          if (idealW !== bot.weaponIdx) {
            bot.weaponIdx = idealW;
            bot.aiNextSwitchAt = now + 750;
          }
        }
        const activeW = WEAPONS[bot.weaponIdx || 0] || WEAPONS[0];
        const isMeleeBot = !!activeW.isMelee;
        const isShotgunBot = (bot.weaponIdx === 2 || bot.weaponIdx === 8);
        const isSmgBot = (bot.weaponIdx === 3 || bot.weaponIdx === 1);
        const isLongBot = (bot.weaponIdx === 4 || bot.weaponIdx === 6);

        if (isBaseMode && canShootEnemyBase && !isMeleeBot && !rallyDefend && (isAttacker ? (!bestTarget || bestD > 14) : (!bestTarget || bestD > 20))) {
          const coreAng = Math.atan2(enemyBase.x - bot.x, enemyBase.z - bot.z);
          desiredYaw = coreAng;
          turnToward(desiredYaw, 8.0);
          moveAngle = dBase > (isShotgunBot ? 14 : 24) ? coreAng : (coreAng + bot.aiStrafeDir * (Math.PI / 2));
          moveScale = dBase > 24 ? 1.05 : 0.55;
          bot.crouching = false;
        } else if (bestTarget) {
          const toAng = Math.atan2(bestTarget.x - bot.x, bestTarget.z - bot.z);
          desiredYaw = toAng;
          turnToward(desiredYaw, isBaseMode ? 8.8 : 6.4);
          const targetAbove = bestTarget.y > bot.y + 1.8;
          if (isMeleeBot) {
            // Knife bot: charge straight in at max sprint speed with slight juke!
            moveAngle = toAng + bot.aiStrafeDir * 0.14;
            moveScale = 1.05;
            bot.crouching = false;
          } else if (targetAbove && bestD < 13) {
            // Back up slightly to keep a clear upward firing angle instead of walking under the balcony
            moveAngle = toAng + Math.PI + bot.aiStrafeDir * 0.55;
            moveScale = 0.88;
            bot.crouching = false;
          } else if (lowHp && !rallyDefend && bestD < 24) {
            moveAngle = toAng + Math.PI + bot.aiStrafeDir * 0.45;
            moveScale = 0.94;
            bot.crouching = false;
          } else if (isShotgunBot && bestD > 10) {
            // Shotgun bot: aggressively close distance while weaving!
            moveAngle = toAng + bot.aiStrafeDir * 0.32;
            moveScale = 1.02;
            bot.crouching = false;
          } else if (isLongBot && bestD < 15) {
            // Sniper / DMR bot: kite backward to maintain long-range advantage!
            moveAngle = toAng + Math.PI + bot.aiStrafeDir * 0.42;
            moveScale = 0.88;
            bot.crouching = false;
          } else if (isSmgBot && bestD < 18) {
            // SMG / Twin Striker: fast aggressive circle-strafe!
            moveAngle = toAng + bot.aiStrafeDir * (Math.PI * 0.52);
            moveScale = 1.0;
            bot.crouching = false;
          } else if (bestD < 10) {
            moveAngle = toAng + bot.aiStrafeDir * (Math.PI * 0.68);
            moveScale = 0.92;
            bot.crouching = false;
          } else if (bestD < 26) {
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
          let lootDrop = null, bestLootScore = -Infinity;
          if (!Array.isArray(bot.inventory)) bot.inventory = [0];
          if (allowLoot && !rallyDefend) {
            for (const dropId of Object.keys(droppedWeapons)) {
              const d = droppedWeapons[dropId].data;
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

          let targetChest = null;
          if (allowLoot && !lootDrop && botWPow < (isBaseMode ? 22 : 55) && (!isBaseMode || (!rallyDefend && dBase > 34))) {
            let bestChestSc = -Infinity;
            for (const ch of CHEST_DATA) {
              if (nowEpoch < ch.openUntil) continue;
              const dist3 = Math.hypot(ch.x - bot.x, ch.y - bot.y, ch.z - bot.z);
              if (dist3 > (isBaseMode ? 20 : 48)) continue;
              const sc = (ch.highTier ? 32 : 8) - dist3;
              if (sc > bestChestSc) { bestChestSc = sc; targetChest = ch; }
            }
          }

          if (rallyDefend && baseThreat) {
            // Immediately route (including climbing ramps/balconies!) to intercept the base attacker!
            const wp = getOfflineBotRampWaypoint(bot, baseThreat.x, baseThreat.y, baseThreat.z);
            bot.targetX = wp.x;
            bot.targetZ = wp.z;
            bot.aiPauseUntil = 0;
          } else if (lastAttackerObj) {
            // Under fire from unseen/elevated enemy: actively pursue & climb ramps to counter-attack!
            const wp = getOfflineBotRampWaypoint(bot, lastAttackerObj.x, lastAttackerObj.y, lastAttackerObj.z);
            bot.targetX = wp.x;
            bot.targetZ = wp.z;
            bot.aiPauseUntil = 0;
          } else if (lootDrop && (!isAttacker || dBase > 30)) {
            const wp = getOfflineBotRampWaypoint(bot, lootDrop.x, lootDrop.y, lootDrop.z);
            bot.targetX = wp.x;
            bot.targetZ = wp.z;
            bot.aiPauseUntil = 0;
          } else if (targetChest && (!isAttacker || (slotNum % 4) === 0)) {
            const wp = getOfflineBotRampWaypoint(bot, targetChest.x, targetChest.y, targetChest.z);
            bot.targetX = wp.x;
            bot.targetZ = wp.z;
            bot.aiPauseUntil = 0;
          } else if (!isAttacker && !lowHp && bot.aiLastSeen && now - bot.aiLastSeen.at < 3000 && Math.hypot(bot.aiLastSeen.x - bot.x, bot.aiLastSeen.z - bot.z) > 3.2) {
            const wp = getOfflineBotRampWaypoint(bot, bot.aiLastSeen.x, bot.aiLastSeen.y || 0, bot.aiLastSeen.z);
            bot.targetX = wp.x;
            bot.targetZ = wp.z;
            bot.aiPauseUntil = 0;
          } else {
            const attackerWrongWay = isBaseMode && isAttacker && enemyBase && !isSniperBot && Math.abs(bot.z - enemyBase.z) > 20 &&
              ((bot.team === 0 && bot.targetZ < bot.z - 2) || (bot.team === 1 && bot.targetZ > bot.z + 2));
            if (attackerWrongWay || Math.hypot(bot.targetX - bot.x, bot.targetZ - bot.z) < 3.5 || Math.random() < 0.015) {
              if (!isBaseMode && (!bot.aiPauseUntil || now > bot.aiPauseUntil + 2500) && Math.random() < 0.35) {
                bot.aiPauseUntil = now + 350 + Math.random() * 550;
                bot.aiScanYaw = wrapYaw(bot.yaw + (Math.random() - 0.5) * 1.4);
              }
              if (isBaseMode && isAttacker && enemyBase && (isSniperBot || (slotNum % 4) === 2) && bot.y < 4.5 && RAMPS.length > 0 && Math.abs(bot.z - enemyBase.z) < 42) {
                // High-ground attackers climb enemy-side balconies for elevated angles on the Base Core!
                const wp = getOfflineBotRampWaypoint(bot, enemyBase.x, 5.2, enemyBase.z + (bot.team === 0 ? -24 : 24));
                bot.targetX = wp.x;
                bot.targetZ = wp.z;
              } else if (isBaseMode && isAttacker && enemyBase) {
                // Push down open inner lanes (-14, 0, +14) away from corner hiding spots straight toward enemy Base Core
                const lane = ((slotNum % 3) - 1) * 14;
                const zProgress = bot.team === 0 ? Math.min(enemyBase.z - 14, bot.z + 26) : Math.max(enemyBase.z + 14, bot.z - 26);
                const nearEnemyBase = Math.abs(bot.z - enemyBase.z) < 30;
                bot.targetX = nearEnemyBase ? (enemyBase.x + (Math.random() - 0.5) * 14) : (lane + (Math.random() - 0.5) * 4);
                bot.targetZ = nearEnemyBase ? (enemyBase.z + (bot.team === 0 ? -15 : 15)) : zProgress;
              } else if (isBaseMode && ownBase) {
                // Dedicated base defender patrols high-ground / forward sightlines watching both ground & balconies
                if ((slotNum % 5) === 4 && bot.y < 4.5 && RAMPS.length > 0 && Math.random() < 0.65) {
                  const wp = getOfflineBotRampWaypoint(bot, ownBase.x, 5.2, ownBase.z + (bot.team === 0 ? 22 : -22));
                  bot.targetX = wp.x;
                  bot.targetZ = wp.z;
                } else {
                  bot.targetX = ownBase.x + (Math.random() - 0.5) * 20;
                  bot.targetZ = ownBase.z + (bot.team === 0 ? 18 : -18) + (Math.random() - 0.5) * 10;
                }
              } else {
                bot.targetX = (Math.random() - 0.5) * roamSpan;
                bot.targetZ = (Math.random() - 0.5) * roamSpan;
              }
            }
          }

          if (bot.aiDetourUntil && now < bot.aiDetourUntil) {
            moveAngle = bot.aiDetourAngle;
            turnToward(moveAngle, 5.8);
          } else if (bot.aiPauseUntil && now < bot.aiPauseUntil) {
            shouldMove = false;
            turnToward(bot.aiScanYaw || bot.yaw, 3.2);
          } else {
            moveAngle = Math.atan2(bot.targetX - bot.x, bot.targetZ - bot.z);
            turnToward(moveAngle, 5.2);
          }
        }

        if (shouldMove) {
          const wSpdMult = activeW.speedMult || 1.0;
          const baseBotSpd = (isBaseMode ? (rallyDefend ? 8.2 : (isAttacker ? 7.3 : 6.6)) : 5.8) * wSpdMult;
          const step = baseBotSpd * moveScale * dt;
          const rawNx = bot.x + Math.sin(moveAngle) * step;
          const rawNz = bot.z + Math.cos(moveAngle) * step;
          const res = resolveHorizontalCollision(rawNx, bot.y, rawNz, 0.55);
          const onAnyRamp = RAMPS.some(r => bot.x >= r.minX && bot.x <= r.maxX && bot.z >= r.minZ && bot.z <= r.maxZ);
          if (Math.hypot(res.x - bot.x, res.z - bot.z) < step * 0.45 && !onAnyRamp) {
            // Probe open side directions to smoothly walk around walls & hiding-spot corners
            const lim = currentMapHalfSize - 6;
            const pref = bot.aiDetourSide || ((slotNum % 2 === 0) ? 1 : -1);
            const offsets = [pref * 1.45, -pref * 1.45, pref * 2.15, -pref * 2.15, Math.PI];
            let bestAng = moveAngle + pref * 1.5;
            let bestClear = -1;
            for (const off of offsets) {
              const ang = moveAngle + off;
              const probe = resolveHorizontalCollision(bot.x + Math.sin(ang) * 2.2, bot.y, bot.z + Math.cos(ang) * 2.2, 0.55);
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
            bot.targetX = Math.max(-lim, Math.min(lim, bot.x + Math.sin(bestAng) * 8));
            bot.targetZ = Math.max(-lim, Math.min(lim, bot.z + Math.cos(bestAng) * 8));
          }
          bot.x = res.x;
          bot.z = res.z;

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
              bot.targetZ = Math.max(-(currentMapHalfSize - 10), Math.min(currentMapHalfSize - 10, escapeZ));
            }
            bot.aiProgAt = now;
            bot.aiProgX = bot.x;
            bot.aiProgZ = bot.z;
          }
          const bGroundY = getGroundHeight(bot.x, bot.y + 0.5, bot.z);
          if (currentGameMode === 'ascend') {
            let desiredY = bGroundY;
            if (bestTarget) desiredY = Math.max(bGroundY, Math.min(31, bestTarget.y + 1.2));
            else {
              if (!bot.aiFlyUntil || now > bot.aiFlyUntil) {
                bot.aiCruiseY = Math.random() < 0.72 ? (8 + Math.random() * 21) : 0;
                bot.aiFlyUntil = now + 2600 + Math.random() * 2400;
              }
              desiredY = Math.max(bGroundY, bot.aiCruiseY || 0);
            }
            const dy = desiredY - bot.y;
            bot.y = Math.max(bGroundY, Math.min(32, bot.y + Math.max(-7.5 * dt, Math.min(8.5 * dt, dy * 2.4 * dt))));
          } else {
            bot.y = bGroundY;
          }
        }

        // Bots open ready chests on touch & auto-equip best collected weapon
        for (const ch of CHEST_DATA) {
          if (nowEpoch < ch.openUntil) continue;
          if (Math.hypot(bot.x - ch.x, bot.y - ch.y, bot.z - ch.z) < 3.6) {
            ch.openUntil = nowEpoch + 18000;
            spawnChestBurst(ch.x, ch.y, ch.z);
            const wIdx = rollOfflineChestWeapon(ch.highTier);
            const dId = `off_${offlineDropSeq++}`;
            addDroppedWeaponVisual({ id: dId, weaponIdx: wIdx, x: ch.dropX, y: ch.y, z: ch.dropZ, fromChest: true, createdAt: nowEpoch }, { x: ch.x, y: ch.y + 0.9, z: ch.z });
            break;
          }
        }
        for (const dropId of Object.keys(droppedWeapons)) {
          const d = droppedWeapons[dropId].data;
          if (!Array.isArray(bot.inventory)) bot.inventory = [0, 7];
          if (Math.hypot(bot.x - d.x, bot.y - d.y, bot.z - d.z) >= 2.4) continue;
          if (d.weaponIdx === -1) {
            if (bot.hp < bot.maxHp) {
              bot.hp = Math.min(bot.maxHp, bot.hp + 50);
              removeDroppedWeaponVisual(dropId);
              drawEntityHP(entities[id]);
              break;
            }
            continue;
          }
          if (d.weaponIdx !== 0 && d.weaponIdx !== 7 && !bot.inventory.includes(d.weaponIdx)) {
            bot.inventory.push(d.weaponIdx);
            bot.weaponIdx = pickBestWeapon(bot.inventory);
            removeDroppedWeaponVisual(dropId);
            break;
          }
        }

        // 3) Smart Weapon-Specific Firing: each weapon fires with its authentic cadence, multi-beam/burst/melee pattern & damage
        const prioritizeBase = isBaseMode && canShootEnemyBase && !isMeleeBot && dBase <= activeW.range + 4 && !rallyDefend && (isAttacker ? (!bestTarget || bestD > 14) : (!bestTarget || bestD > 20));
        const aimAligned = Math.abs(wrapYaw(desiredYaw - bot.yaw)) < (isMeleeBot ? 0.72 : 0.42);
        const wCdMult = isBaseMode ? 1.15 : 1.55;
        const baseShotCd = Math.max(200, (activeW.fireRate || 280) * (isBaseMode ? 1.15 : 1.65) + Math.random() * 140);
        const playerShotCd = Math.max(170, (activeW.fireRate || 280) * wCdMult + Math.random() * (isSmgBot ? 90 : 220));

        if (prioritizeBase && aimAligned && now - bot.lastShot > baseShotCd) {
          bot.lastShot = now;
          bot.immuneUntil = 0;
          const beamCnt = Math.min(5, activeW.pellets || activeW.burst || 1);
          for (let bi = 0; bi < beamCnt; bi++) {
            const sp = beamCnt > 1 ? 0.55 : 0.1;
            const bTarget = new THREE.Vector3(basePt.x + (Math.random() - 0.5) * sp, basePt.y + (Math.random() - 0.5) * sp, basePt.z + (Math.random() - 0.5) * sp);
            spawnLaserBeam(botOrigin, bTarget, bot.color);
          }
          spawnWorldMuzzleFlash(botOrigin, bot.color);
          const wBaseDmg = Math.min(55, Math.round((activeW.damage || 18) * (activeW.pellets ? Math.min(3.2, activeW.pellets * 0.55) : (activeW.burst ? 1.8 : 1.15))));
          applyOfflineBaseDamage(bot, enemyTeam, Math.max(14, wBaseDmg));
        } else if (bestTarget && !isEntityImmune(bestTarget, now) && aimAligned && bestD <= activeW.range + 1.5 && now >= (bot.aiReactUntil || 0) && now - bot.lastShot > playerShotCd) {
          bot.lastShot = now;
          bot.immuneUntil = 0;
          if (isMeleeBot) {
            // Neon Knife melee slash!
            spawnSparkBurst(bestTarget.x, bestTarget.y + 1.1, bestTarget.z, bot.color, 10, 3.2, 6.0, 0.08, 0.25, 1.0);
            const len = Math.max(0.1, Math.hypot(bestTarget.x - bot.x, bestTarget.z - bot.z));
            const kb = { x: (bestTarget.x - bot.x) / len * 1.15, y: 0.34, z: (bestTarget.z - bot.z) / len * 1.15 };
            applyOfflineDamage(bot, bestTarget, 42, false, kb);
          } else {
            const crouchPenalty = bestTarget.crouching ? 0.72 : 1.0;
            const targetAirborne = !isBaseMode && (currentGameMode === 'ascend' ? (bestTarget.y > 1.2) : !bestTarget.onGround);
            const movePenalty = isBaseMode ? 1.0 : (targetAirborne ? 0.78 : 0.92);
            const wAccBonus = isLongBot ? 1.12 : (isShotgunBot ? 1.15 : (isSmgBot ? 0.88 : 1.0));
            const baseAcc = isBaseMode
              ? (bestD < 18 ? 0.78 : (bestD < 34 ? 0.60 : 0.42))
              : (bestD < 14 ? 0.54 : (bestD < 26 ? 0.36 : 0.21));
            const didHit = Math.random() < Math.min(0.92, baseAcc * wAccBonus * crouchPenalty * movePenalty);
            const pelletCount = activeW.pellets || 1;
            const burstCount = activeW.burst || 1;
            const visualBeams = Math.min(8, Math.max(pelletCount, burstCount));

            let blockedByWall = false;
            for (let bi = 0; bi < visualBeams; bi++) {
              const isPrimary = bi === 0;
              const spread = (isPrimary && didHit)
                ? (isBaseMode ? 0.14 : 0.18)
                : (isShotgunBot ? 1.85 : (isBaseMode ? 1.55 : 1.90));
              const aimEnd = new THREE.Vector3(
                bestTarget.x + (Math.random() - 0.5) * spread,
                bestTarget.y + bestTargetAimY + ((isPrimary && didHit) ? 0 : (Math.random() - 0.5) * (isShotgunBot ? 1.1 : 0.65)),
                bestTarget.z + (Math.random() - 0.5) * spread
              );
              const shotDir = aimEnd.clone().sub(botOrigin);
              const shotDist = shotDir.length();
              if (shotDist > 0.1) {
                losRaycaster.set(botOrigin, shotDir.divideScalar(shotDist));
                losRaycaster.far = shotDist;
                const wallHits = losRaycaster.intersectObjects(WORLD_MESHES, false);
                if (wallHits.length > 0 && wallHits[0].distance < shotDist - 0.12) {
                  aimEnd.copy(wallHits[0].point);
                  if (isPrimary) blockedByWall = true;
                }
              }
              spawnLaserBeam(botOrigin, aimEnd, bot.color);
            }
            spawnWorldMuzzleFlash(botOrigin, bot.color);

            if (didHit && !blockedByWall) {
              const headChance = isBaseMode
                ? (bestTargetHeadOnly ? 0.38 : (isLongBot ? 0.28 : (bestTarget.crouching ? 0.12 : 0.22)))
                : (isLongBot ? 0.20 : (bestTarget.crouching ? 0.08 : 0.15));
              const isHead = Math.random() < headChance;
              let dmg = Math.round((activeW.damage || 18) * (isBaseMode ? 0.85 : 0.72));
              if (isShotgunBot) {
                const pelletsLanded = Math.max(1, Math.round(pelletCount * (bestD < 10 ? 0.55 : 0.32)));
                dmg = Math.round(pelletsLanded * (activeW.damage || 10) * 0.75);
              } else if (burstCount > 1) {
                dmg = Math.round((activeW.damage || 15) * (bestD < 20 ? 1.9 : 1.35));
              }
              if (isHead) dmg = Math.round(dmg * 1.55);
              dmg = Math.max(8, Math.min(82, dmg));
              const kbMag = (activeW.knockback || 0.7) * 1.1;
              const len = Math.max(0.1, Math.hypot(bestTarget.x - bot.x, bestTarget.z - bot.z));
              const kb = { x: (bestTarget.x - bot.x) / len * kbMag, y: Math.min(0.45, 0.22 + kbMag * 0.1), z: (bestTarget.z - bot.z) / len * kbMag };
              applyOfflineDamage(bot, bestTarget, dmg, isHead, kb);
            }
          }
        }
      }
    }

    // =========================================================
    // ONLINE MODE (MULTI-LOBBY MATCHMAKING + READY SYSTEM + 1-MIN TIMER)
    // =========================================================
    const lobbyScreenEl = document.getElementById('lobby-screen');
    const lobbyTitleEl = document.getElementById('lobby-title');
    const lobbyTimerEl = document.getElementById('lobby-timer');
    const lobbyReadyCountEl = document.getElementById('lobby-ready-count');
    const lobbyRosterEl = document.getElementById('lobby-roster');
    const btnReadyEl = document.getElementById('btn-ready');
    const btnLeaveLobbyEl = document.getElementById('btn-leave-lobby');

    let inWaitingLobby = false;
    let lobbyCountdownEndsAt = 0;
    let lobbyMinPlayers = 2;
    let lobbyClockInterval = null;
    let myOnlineSocketId = null;
    const lobbyCodeBoxEl = document.getElementById('lobby-code-box');
    const lobbyCodeValEl = document.getElementById('lobby-code-val');
    const lobbySubtitleEl = document.getElementById('lobby-subtitle');

    document.getElementById('btn-copy-code').addEventListener('click', () => {
      const code = lobbyCodeValEl.textContent.trim();
      if (navigator.clipboard && code) {
        navigator.clipboard.writeText(code).then(() => {
          const btn = document.getElementById('btn-copy-code');
          btn.textContent = 'COPIED!';
          setTimeout(() => { btn.textContent = 'COPY'; }, 1400);
        }).catch(() => {});
      }
    });

    function formatLobbyClock(ms) {
      const totalSec = Math.max(0, Math.ceil(ms / 1000));
      const m = Math.floor(totalSec / 60);
      const s = totalSec % 60;
      return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    }

    function updateLobbyClockUI() {
      if (!inWaitingLobby) return;
      if (lobbyCountdownEndsAt === null) {
        lobbyTimerEl.textContent = `WAIT ${lobbyMinPlayers}+`;
        lobbyTimerEl.style.color = '#7ee8ff';
        return;
      }
      const rem = Math.max(0, lobbyCountdownEndsAt - Date.now());
      lobbyTimerEl.textContent = formatLobbyClock(rem);
      lobbyTimerEl.style.color = rem <= 10000 ? '#ff3355' : '#ffdd44';
    }

    function escapeHtml(str) {
      return String(str).replace(/[&<>"']/g, (ch) => (
        { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
      ));
    }

    function renderLobbyScreen(lobby) {
      lobbyMinPlayers = lobby.minPlayers || 2;
      lobbyTitleEl.textContent = lobby.name || 'ARENA LOBBY';
      const modeLbl = lobby.gameMode === 'base_defense' ? 'BASE' : (lobby.gameMode === 'ascend' ? 'ASCEND' : 'LASER');
      const sizeLbl = String(lobby.mapSize || 'medium').toUpperCase();
      lobbySubtitleEl.textContent = `${modeLbl} \u2022 ${sizeLbl} MAP \u2022 ${lobbyMinPlayers}+ PLAYERS START TIMER \u2022 ALL READY STARTS NOW`;

      if (lobby.isPrivate && lobby.code) {
        lobbyCodeBoxEl.style.display = 'flex';
        lobbyCodeValEl.textContent = lobby.code;
      } else {
        lobbyCodeBoxEl.style.display = 'none';
      }

      lobbyCountdownEndsAt = lobby.countdownRemainingMs === null || lobby.countdownRemainingMs === undefined
        ? null
        : Date.now() + lobby.countdownRemainingMs;
      updateLobbyClockUI();

      const requiredReady = Math.max(lobbyMinPlayers, lobby.players.length);
      lobbyReadyCountEl.textContent = `${lobby.readyCount} / ${requiredReady}`;

      const me = lobby.players.find(p => p.id === myOnlineSocketId);
      const amReady = !!(me && me.ready);
      btnReadyEl.textContent = amReady ? 'READY ✓ (CANCEL)' : 'READY UP';
      btnReadyEl.classList.toggle('ready-active', amReady);

      const signedInNow = typeof ACCOUNT !== 'undefined' && ACCOUNT.isSignedIn();
      const myAcctId = signedInNow ? ACCOUNT.getUserId() : null;
      const invBtn = document.getElementById('btn-lobby-invite');
      if (invBtn) invBtn.style.display = signedInNow ? 'inline-block' : 'none';

      const slots = [];
      for (let i = 0; i < (lobby.maxPlayers || 10); i++) {
        const p = lobby.players[i];
        if (p) {
          const isMe = p.id === myOnlineSocketId;
          const eloPill = (p.accountId && typeof p.elo === 'number')
            ? (() => { const t = getEloTier(p.elo); return `<span class="lobby-elo-pill" style="color:${t.color}" title="${t.name} Tier">${p.elo}</span>`; })()
            : '';
          const canAddFriend = signedInNow && !isMe && p.accountId && p.accountId !== myAcctId
            && (typeof FRIENDS === 'undefined' || !FRIENDS.isFriendOrPending(p.accountId));
          const addBtn = canAddFriend
            ? `<button class="lobby-add-friend-btn" type="button" data-add-friend-name="${escapeHtml(p.name)}">+ FRIEND</button>`
            : '';
          slots.push(
            `<div class="lobby-slot" style="border-color:${isMe ? '#00ffff' : '#2b3c54'}">
              <span class="lobby-slot-name">
                <span class="lobby-dot" style="background:${p.color};box-shadow:0 0 8px ${p.color}"></span>
                <span style="color:${isMe ? '#39ff14' : '#fff'};overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(p.name)}${isMe ? ' (YOU)' : ''}</span>
                ${eloPill}
              </span>
              <span style="display:flex;align-items:center;gap:6px;flex:0 0 auto;">
                ${addBtn}
                <span class="ready-pill ${p.ready ? 'is-ready' : 'not-ready'}">${p.ready ? 'READY' : 'WAITING'}</span>
              </span>
            </div>`
          );
        } else {
          slots.push(
            `<div class="lobby-slot empty">
              <span>SLOT ${i + 1} &mdash; OPEN</span>
              <span class="ready-pill not-ready">BOT FILL</span>
            </div>`
          );
        }
      }
      lobbyRosterEl.innerHTML = slots.join('');
    }

    lobbyRosterEl.addEventListener('click', (e) => {
      const btn = e.target.closest('.lobby-add-friend-btn');
      if (!btn || btn.disabled) return;
      const uname = btn.getAttribute('data-add-friend-name');
      if (!uname || typeof FRIENDS === 'undefined') return;
      btn.disabled = true;
      btn.textContent = 'SENT';
      FRIENDS.sendRequest(uname, true);
    });

    function exitWaitingLobbyToMenu(message = '') {
      inWaitingLobby = false;
      activeOnlineLobbyId = null;
      clearInterval(lobbyClockInterval);
      lobbyClockInterval = null;
      lobbyScreenEl.style.display = 'none';
      if (socket) {
        socket.emit('leaveLobby');
      }
      openLobbyBrowser(message);
    }

    btnReadyEl.addEventListener('click', () => {
      initAudio();
      if (socket && inWaitingLobby) socket.emit('toggleReady');
    });

    btnLeaveLobbyEl.addEventListener('click', () => {
      exitWaitingLobbyToMenu('');
    });

    let pendingPrivateLobbyId = null;

    function escapeHtml(str) {
      return String(str || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }

    function renderLobbyBrowser(list) {
      const grid = document.getElementById('lobby-cards-grid');
      if (!grid) return;
      if (!Array.isArray(list) || list.length === 0) {
        grid.innerHTML = `<div class="browser-empty">NO LOBBIES</div>`;
        return;
      }
      grid.innerHTML = list.map((l) => {
        const isBase = l.gameMode === 'base_defense';
        const isAsc = l.gameMode === 'ascend';
        const fmtLabel = isBase ? 'BASE' : (isAsc ? 'ASCEND' : 'LASER');
        const sizeLabel = String(l.mapSize || 'medium').toUpperCase();
        const isFull = l.playerCount >= l.maxPlayers;
        const playerChips = (l.players && l.players.length > 0)
          ? l.players.map(n => `<span class="lobby-player-chip">${escapeHtml(n)}</span>`).join('')
          : `<span style="color:#6b8299;font-size:12px;">Waiting for players...</span>`;
        return `
          <div class="lobby-card ${l.isPrivate ? 'is-private' : ''}">
            <div class="lobby-card-head">
              <div class="lobby-card-name" title="${escapeHtml(l.name)}">${escapeHtml(l.name)}</div>
              <span class="lobby-badge ${l.isPrivate ? 'priv' : 'pub'}">${l.isPrivate ? '&#128274; PRIVATE' : 'PUBLIC'}</span>
            </div>
            <div class="lobby-card-meta">
              <span class="lobby-card-format ${isBase ? 'base' : ''}">${fmtLabel} &bull; ${sizeLabel}</span>
              <span class="lobby-card-cap">${l.playerCount} / ${l.maxPlayers}</span>
            </div>
            <div class="lobby-card-players">${playerChips}</div>
            <button class="menu-btn ${l.isPrivate ? 'offline' : ''} lobby-card-join" data-lobby-id="${escapeHtml(l.id)}" data-lobby-name="${escapeHtml(l.name)}" data-private="${l.isPrivate ? '1' : '0'}" ${isFull ? 'disabled' : ''}>
              ${isFull ? 'LOBBY FULL' : (l.isPrivate ? 'JOIN WITH 4-DIGIT CODE' : 'JOIN LOBBY')}
            </button>
          </div>`;
      }).join('');
    }

    let lobbyRefreshTimer = null;

    function ensureOnlineSocket() {
      const errEl = document.getElementById('online-err');
      if (typeof io === 'undefined') {
        errEl.textContent = 'Socket.IO not found. Deploy to Render or run server.js first, or play OFFLINE MODE.';
        const grid = document.getElementById('lobby-cards-grid');
        if (grid) grid.innerHTML = `<div class="browser-empty">NO LOBBIES</div>`;
        return null;
      }
      // Reuse existing connected OR currently-connecting socket so we never abort in-flight handshakes
      if (socket) {
        if (!socket.connected && !socket.active) socket.connect();
        return socket;
      }

      socket = API_BASE
        ? io(API_BASE, { transports: ['websocket', 'polling'] })
        : io({ transports: ['websocket', 'polling'] });

      socket.on('connect', () => {
        if (typeof ACCOUNT !== 'undefined' && ACCOUNT.getToken()) {
          socket.emit('auth', ACCOUNT.getToken());
        }
        if ((inWaitingLobby || (mode === 'online' && activeOnlineLobbyId)) && !winnerScreenActive) {
          socket.emit('resumeSession', {
            clientSessionId: CLIENT_SESSION_ID,
            lobbyId: activeOnlineLobbyId,
            alreadyInMatch: !!isPlaying,
            authToken: (typeof ACCOUNT !== 'undefined' && ACCOUNT.getToken) ? ACCOUNT.getToken() : ''
          });
        } else if (document.getElementById('online-setup').style.display === 'flex' && !inWaitingLobby && !isPlaying) {
          socket.emit('browseLobbies');
        }
      });

      socket.on('matchSync', (sync) => {
        if (!sync || !isPlaying || mode !== 'online') return;
        suddenDeathActive = !!sync.suddenDeath;
        if (typeof sync.roundRemainingMs === 'number') {
          roundRemainingMs = sync.roundRemainingMs;
          roundEndsAt = Date.now() + roundRemainingMs;
          updateRoundTimerDisplay(suddenDeathActive ? 0 : roundRemainingMs);
        }
        if (Array.isArray(sync.baseHp)) {
          baseHp = [sync.baseHp[0], sync.baseHp[1]];
          updateBaseHUD();
        }
      });

      socket.on('authAck', (ack) => {
        if (ack && ack.ok && typeof ACCOUNT !== 'undefined') {
          if (typeof ack.elo === 'number') ACCOUNT.syncServerElo(ack.elo, ack.userId);
        }
      });

      socket.on('friendsUpdate', () => {
        if (typeof FRIENDS !== 'undefined') FRIENDS.refresh();
      });

      socket.on('friendNotify', (data) => {
        if (typeof FRIENDS !== 'undefined' && data && data.msg) {
          FRIENDS.showNotify(data.msg);
          FRIENDS.refresh();
        }
      });

      socket.on('lobbyInvite', (inv) => {
        if (typeof FRIENDS !== 'undefined' && inv) FRIENDS.showInvite(inv);
      });

      socket.on('inviteResult', (res) => {
        if (typeof FRIENDS !== 'undefined' && res && res.msg) {
          FRIENDS.setStatus(res.msg, res.ok ? '#39ff88' : '#ff5577');
          if (!document.getElementById('friends-modal')?.classList.contains('open')) {
            FRIENDS.showNotify(res.msg);
          }
        }
      });

      let lastLobbyListAt = 0;

      socket.on('lobbyList', (list) => {
        lastLobbyListAt = Date.now();
        renderLobbyBrowser(list);
      });

      socket.on('onlineCount', (cnt) => {
        const el = document.getElementById('online-count-num');
        if (el && typeof cnt === 'number') el.textContent = Math.max(1, cnt);
      });

      socket.on('lobbyError', (msg) => {
        const privModal = document.getElementById('private-code-modal');
        if (privModal && privModal.classList.contains('open')) {
          document.getElementById('private-code-err').textContent = msg || 'Unable to join lobby.';
        } else {
          errEl.textContent = msg || 'Unable to join lobby.';
        }
      });

      socket.on('connect_error', () => {
        // On mobile lock-screen / background tabs, never kick player out of lobby — wait for wake-up reconnect
        if (document.hidden) return;
        if (inWaitingLobby) {
          if (lobbySubtitleEl) lobbySubtitleEl.textContent = 'RECONNECTING TO LOBBY...';
        } else {
          errEl.textContent = 'Could not reach server. Try again or play OFFLINE MODE.';
        }
      });

      socket.on('sessionExpired', () => {
        if (inWaitingLobby) {
          exitWaitingLobbyToMenu('Lobby closed while disconnected. Join or host a new lobby!');
        } else if (mode === 'online' && isPlaying) {
          activeOnlineLobbyId = null;
          returnToMainMenu('Disconnected from match.');
        }
      });

      socket.on('lobbyJoined', (res) => {
        errEl.textContent = '';
        document.getElementById('host-lobby-modal').classList.remove('open');
        document.getElementById('private-code-modal').classList.remove('open');
        pendingPrivateLobbyId = null;
        myOnlineSocketId = res.selfId;
        activeOnlineLobbyId = (res.lobby && res.lobby.id) ? res.lobby.id : activeOnlineLobbyId;
        inWaitingLobby = true;
        document.getElementById('menu').style.display = 'none';
        document.getElementById('online-setup').style.display = 'none';
        lobbyScreenEl.style.display = 'flex';
        renderLobbyScreen(res.lobby);
        clearInterval(lobbyClockInterval);
        lobbyClockInterval = setInterval(updateLobbyClockUI, 150);
      });

      socket.on('lobbyUpdate', (lobby) => {
        if (!inWaitingLobby) return;
        renderLobbyScreen(lobby);
      });

      socket.on('matchStart', (data) => {
        inWaitingLobby = false;
        clearInterval(lobbyClockInterval);
        lobbyClockInterval = null;
        lobbyScreenEl.style.display = 'none';

        clearWinnerStage();
        clearArenaEntities();
        if (data.mapSeed) {
          rebuildMap(data.mapSeed, { mode: data.gameMode || 'ffa', mapSize: data.mapSize || 'medium' });
        }
        if (Array.isArray(data.baseHp)) {
          baseHp = [data.baseHp[0], data.baseHp[1]];
          updateBaseHUD();
        }
        mode = 'online';
        myOnlineSocketId = data.selfId || socket.id;
        activeOnlineLobbyId = data.lobbyId || activeOnlineLobbyId;
        localPlayer.id = myOnlineSocketId;
        const me = data.players[localPlayer.id];
        if (!me) return;
        Object.assign(localPlayer, me);
        slotToId[me.slot] = localPlayer.id;
        localPlayer.peakY = localPlayer.y;
        localPlayer.vx = localPlayer.vy = localPlayer.vz = 0;
        localPlayer.pitch = 0;
        localPlayer.deaths = 0;
        localPlayer.crouching = false;
        localPlayer.crouchAmt = 0;
        localPlayer.rollTimer = 0;
        localPlayer.rollDelayTimer = 0;
        localPlayer.rollCooldown = 0;
        localPlayer.lastDamagedAt = 0;
        localPlayer.healAccum = 0;
        localPlayer.immuneUntil = me.immune ? (performance.now() + SPAWN_IMMUNITY_MS) : 0;
        resetEndCountdown();
        suddenDeathActive = !!data.suddenDeath;
        roundRemainingMs = typeof data.roundRemainingMs === 'number' ? data.roundRemainingMs : ROUND_DURATION_MS;
        roundEndsAt = Date.now() + roundRemainingMs;
        updateRoundTimerDisplay(roundRemainingMs);
        gunGroup.visible = true;
        gunAccentMat.color.set(localPlayer.color);
        const startW = me.weaponIdx || 0;
        const startInv = Array.isArray(data.myInventory) && data.myInventory.length > 0
          ? data.myInventory
          : (startW === 0 ? [0, 7] : [startW, 7]);
        setLocalWeapon(startW, startInv, true);

        if (Array.isArray(data.chests)) {
          data.chests.forEach((openUntil, idx) => {
            if (CHEST_DATA[idx]) CHEST_DATA[idx].openUntil = openUntil;
          });
        }

        if (Array.isArray(data.droppedWeapons)) {
          for (const tuple of data.droppedWeapons) {
            const drop = { id: tuple[0], weaponIdx: tuple[1], x: tuple[2], y: tuple[3], z: tuple[4], fromChest: !!tuple[5] };
            addDroppedWeaponVisual(drop);
          }
        }

        for (const id in data.players) {
          const p = data.players[id];
          slotToId[p.slot] = id;
          if (id === localPlayer.id) continue;
          entities[id] = createArmorAvatar(p);
        }

        enterGame();
        showBanner(`${data.lobbyName || 'MATCH'} STARTED!`, '#00ffff');
      });

      return socket;
    }

    let lobbyFetchInFlight = false;

    function requestLobbyListUpdate(forceHttp = true) {
      const onlineEl = document.getElementById('online-setup');
      if (!onlineEl || onlineEl.style.display !== 'flex' || inWaitingLobby || isPlaying) return;
      const sock = ensureOnlineSocket();
      if (sock && sock.connected) {
        sock.emit('browseLobbies');
      }
      if ((forceHttp || !sock || !sock.connected) && !lobbyFetchInFlight) {
        lobbyFetchInFlight = true;
        fetch(API_BASE + '/api/lobbies?t=' + Date.now(), { cache: 'no-store' })
          .then(r => (r.ok ? r.json() : null))
          .then(list => {
            if (Array.isArray(list) && onlineEl.style.display === 'flex' && !inWaitingLobby && !isPlaying) {
              renderLobbyBrowser(list);
            }
          })
          .catch(() => {})
          .finally(() => { lobbyFetchInFlight = false; });
      }
    }

    function openLobbyBrowser(errMsg = '') {
      document.getElementById('menu').style.display = 'none';
      document.getElementById('offline-setup').style.display = 'none';
      document.getElementById('lobby-screen').style.display = 'none';
      document.getElementById('online-setup').style.display = 'flex';
      document.getElementById('online-err').textContent = errMsg;
      const badge = document.getElementById('browser-callsign-badge');
      const chosen = (usernameInput ? usernameInput.value : (localStorage.getItem('laser_username') || '')).trim();
      if (badge) badge.textContent = chosen ? `USERNAME: ${chosen}` : '';
      requestLobbyListUpdate(true);
    }

    // Keep live "# ONLINE" badge synced & visible only on Title Screen and Open Lobbies browser
    const onlineBadgeEl = document.getElementById('online-count-badge');
    const onlineCountNumEl = document.getElementById('online-count-num');
    function updateOnlineBadgeVisibility() {
      if (!onlineBadgeEl) return;
      const onMenu = document.getElementById('menu').style.display !== 'none';
      const onBrowser = document.getElementById('online-setup').style.display === 'flex';
      onlineBadgeEl.style.display = (!isPlaying && !inWaitingLobby && !winnerScreenActive && (onMenu || onBrowser)) ? 'flex' : 'none';
    }
    function fetchOnlineCount() {
      updateOnlineBadgeVisibility();
      if (document.hidden || !onlineBadgeEl || onlineBadgeEl.style.display === 'none') return;
      // Skip HTTP polling when Socket.IO is connected (server pushes live 'onlineCount' automatically)
      if (socket && socket.connected) return;
      fetch(API_BASE + '/api/stats?t=' + Date.now(), { cache: 'no-store' })
        .then(r => (r.ok ? r.json() : null))
        .then(d => {
          if (d && typeof d.online === 'number' && onlineCountNumEl) {
            onlineCountNumEl.textContent = Math.max(0, d.online);
          }
        })
        .catch(() => {});
    }
    fetchOnlineCount();
    const onlineCountInterval = setInterval(fetchOnlineCount, 12000);

    // Fallback HTTP poll ONLY when Open Lobbies is visible AND Socket.IO is not yet connected (0 extra HTTP traffic when connected)
    lobbyRefreshTimer = setInterval(() => {
      if (document.hidden) return;
      const onlineEl = document.getElementById('online-setup');
      if (onlineEl && onlineEl.style.display === 'flex' && !inWaitingLobby && !isPlaying) {
        if (!socket || !socket.connected) {
          requestLobbyListUpdate(true);
        }
      }
    }, 3000);

    const CLIENT_SESSION_ID = (() => {
      try {
        let sid = sessionStorage.getItem('laser_client_session_v1');
        if (!sid) {
          sid = 's_' + Math.random().toString(36).slice(2, 12) + '_' + Date.now().toString(36);
          sessionStorage.setItem('laser_client_session_v1', sid);
        }
        return sid;
      } catch (_) {
        return 's_' + Math.random().toString(36).slice(2, 12);
      }
    })();
    let activeOnlineLobbyId = null;

    function requestOnlineSessionResume() {
      if (winnerScreenActive) return;
      if (!inWaitingLobby && !(mode === 'online' && activeOnlineLobbyId)) return;
      const s = ensureOnlineSocket();
      if (!s) return;
      const payload = {
        clientSessionId: CLIENT_SESSION_ID,
        lobbyId: activeOnlineLobbyId,
        alreadyInMatch: !!isPlaying,
        authToken: (typeof ACCOUNT !== 'undefined' && ACCOUNT.getToken) ? ACCOUNT.getToken() : ''
      };
      if (s.connected) {
        s.emit('resumeSession', payload);
      } else {
        s.connect();
      }
    }

    window.addEventListener('focus', () => {
      requestLobbyListUpdate(true);
      requestOnlineSessionResume();
    });
    window.addEventListener('pageshow', () => {
      requestOnlineSessionResume();
    });
    window.addEventListener('online', () => {
      requestOnlineSessionResume();
    });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) {
        requestLobbyListUpdate(true);
        requestOnlineSessionResume();
      }
    });

    document.getElementById('btn-refresh-lobbies')?.addEventListener('click', () => {
      lobbyFetchInFlight = false;
      requestLobbyListUpdate(true);
    });

    function connectOnlineWithAction(actionEvent, payload) {
      const s = ensureOnlineSocket();
      if (!s) return;
      const chosenName = getChosenUsername('');
      const poseId = PROGRESSION.getEquippedPose();
      const startWeaponIdx = PROGRESSION.getEquippedWeapon();
      const authToken = (typeof ACCOUNT !== 'undefined' && ACCOUNT.getToken) ? ACCOUNT.getToken() : '';
      const guestElo = (typeof ACCOUNT !== 'undefined' && ACCOUNT.getGuestElo) ? ACCOUNT.getGuestElo() : 1000;
      const fullPayload = {
        ...payload,
        username: chosenName,
        poseId,
        startWeaponIdx,
        clientSessionId: CLIENT_SESSION_ID,
        authToken,
        guestElo
      };
      if (s.connected) {
        s.emit(actionEvent, fullPayload);
      } else {
        s.once('connect', () => s.emit(actionEvent, fullPayload));
      }
    }

    // Bind gameplay socket listeners inside ensureOnlineSocket? Keep existing ones attached cleanly on socket creation:
    const _origEnsureOnlineSocket = ensureOnlineSocket;
    ensureOnlineSocket = function() {
      const existed = !!(socket && socket.connected);
      const s = _origEnsureOnlineSocket();
      if (s && !s._gameplayBound) {
        s._gameplayBound = true;
        bindOnlineGameplayListeners(s);
      }
      return s;
    };

    function bindOnlineGameplayListeners(socket) {

      socket.on('playerJoined', (p) => {
        slotToId[p.slot] = p.id;
        if (p.id === localPlayer.id || entities[p.id]) return;
        entities[p.id] = createArmorAvatar(p);
        updateHUD();
      });

      socket.on('playerRebound', (arr) => {
        if (!Array.isArray(arr) || arr.length < 3) return;
        const [oldId, newId, slot] = arr;
        slotToId[slot] = newId;
        if (oldId !== newId && entities[oldId]) {
          entities[newId] = entities[oldId];
          entities[newId].data.id = newId;
          delete entities[oldId];
        }
      });

      socket.on('playerLeft', (id) => {
        if (entities[id]) {
          delete slotToId[entities[id].data.slot];
          scene.remove(entities[id].group);
          delete entities[id];
          updateHUD();
        }
      });

      // Binary delta transforms: 10 bytes per moving player [uint8 slot, int16 x, y, z, yaw, uint8 flags]
      socket.on('s', (raw) => {
        const view = raw instanceof ArrayBuffer
          ? new DataView(raw)
          : new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
        const count = Math.floor(view.byteLength / 10);
        for (let i = 0; i < count; i++) {
          const off = i * 10;
          const slot = view.getUint8(off);
          const id = slotToId[slot];
          if (!id || id === localPlayer.id || !entities[id]) continue;
          const d = entities[id].data;
          d.x = view.getInt16(off + 1, true) / 20;
          d.y = view.getInt16(off + 3, true) / 20;
          d.z = view.getInt16(off + 5, true) / 20;
          d.yaw = view.getInt16(off + 7, true) / 100;
          const flags = view.getUint8(off + 9);
          d.crouching = !!(flags & 1);
          d.immune = !!(flags & 2);
          if (!d.immune) d.immuneUntil = 0;
        }
      });

      // Compact vitals/score updates: [[slot, hp, score, kos], ...]
      socket.on('v', (updates) => {
        if (!Array.isArray(updates)) return;
        for (const u of updates) {
          const id = slotToId[u[0]];
          if (!id) continue;
          if (id === localPlayer.id) {
            localPlayer.hp = u[1];
            localPlayer.score = u[2];
            localPlayer.kos = u[3];
          } else if (entities[id]) {
            const ent = entities[id];
            const oldHp = ent.data.hp;
            ent.data.hp = u[1];
            ent.data.score = u[2];
            ent.data.kos = u[3];
            if (oldHp !== ent.data.hp) drawEntityHP(ent);
          }
        }
        updateHUD();
      });

      // Binary batched laser beams: [uint8 shooterSlot, int16 fx, fy, fz, tx1, ty1, tz1, ...]
      socket.on('b', (raw) => {
        const view = raw instanceof ArrayBuffer
          ? new DataView(raw)
          : new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
        if (view.byteLength < 13) return;
        const slot = view.getUint8(0);
        const shooterId = slotToId[slot];
        const shooter = shooterId === localPlayer.id ? localPlayer : (entities[shooterId] && entities[shooterId].data);
        const color = shooter ? shooter.color : '#00ffff';

        const from = {
          x: view.getInt16(1, true) / 10,
          y: view.getInt16(3, true) / 10,
          z: view.getInt16(5, true) / 10
        };
        spawnWorldMuzzleFlash(from, color);
        for (let off = 7; off + 6 <= view.byteLength; off += 6) {
          const to = {
            x: view.getInt16(off, true) / 10,
            y: view.getInt16(off + 2, true) / 10,
            z: view.getInt16(off + 4, true) / 10
          };
          spawnLaserBeam(from, to, color);
        }
      });

      // Compact damaged packet: [hp, headshotFlag, kbx*100, kby*100, kbz*100]
      socket.on('dm', (d) => {
        localPlayer.hp = d[0];
        localPlayer.lastDamagedAt = performance.now();
        localPlayer.healAccum = 0;
        shakeIntensity = Math.max(shakeIntensity, d[1] ? 0.22 : 0.18);
        triggerFlash('#ff0022', d[1] ? 0.46 : 0.38);
        SFX.hitUser(!!d[1]);
        const kbx = (d[2] || 0) / 100;
        const kby = (d[3] || 0) / 100;
        const kbz = (d[4] || 0) / 100;
        if (kbx || kby || kbz) {
          localPlayer.vx += kbx * 20;
          localPlayer.vy += (kby || 0.25) * 10;
          localPlayer.vz += kbz * 20;
        }
        if (d[1]) showBanner('HIT BY HEADSHOT!', '#ff3344');
        updateHUD();
      });

      // Compact KO packet: [attackerSlot|-1, victimSlot, headshotFlag, respawnMs, attackerName?, victimName?]
      socket.on('ko', (k) => {
        SFX.ko();
        const attackerId = k[0] >= 0 ? slotToId[k[0]] : null;
        const victimId = slotToId[k[1]];
        const attackerObj = attackerId === localPlayer.id ? localPlayer : (entities[attackerId] && entities[attackerId].data);
        const victimObj = victimId === localPlayer.id ? localPlayer : (entities[victimId] && entities[victimId].data);
        const attackerName = attackerObj ? attackerObj.name : (k[4] || (k[0] < 0 ? 'GRAVITY' : 'PLAYER'));
        const victimName = victimObj ? victimObj.name : (k[5] || 'PLAYER');

        addKillFeed(`${attackerName} KO'd ${victimName}${k[2] ? ' [HEADSHOT]' : ''}`);
        if (attackerId === localPlayer.id && victimId !== localPlayer.id) {
          showKODeclaration(victimName, !!k[2]);
        }
        if (victimId === localPlayer.id) {
          startLocalKO(k[3] !== undefined ? k[3] : 2500, attackerName, !!k[2]);
        } else if (entities[victimId]) {
          entities[victimId].data.dead = true;
          startEntityKOFade(entities[victimId]);
        }
      });

      socket.on('sd', () => {
        suddenDeathActive = true;
        resetEndCountdown();
        updateRoundTimerDisplay(0);
        showBanner('SUDDEN DEATH OVERTIME! NO RESPAWNS!', '#ff2244');
        SFX.countdown(1);
      });

      // Compact respawn packet: [slot, x, y, z, hp]
      socket.on('rp', (p) => {
        const id = slotToId[p[0]];
        if (!id) return;
        if (id === localPlayer.id) {
          localPlayer.x = p[1]; localPlayer.y = p[2]; localPlayer.z = p[3];
          localPlayer.vx = localPlayer.vy = localPlayer.vz = 0;
          localPlayer.hp = p[4];
          localPlayer.peakY = p[2];
          lastSentQx = null; // Force sync on respawn
          localPlayer.immuneUntil = performance.now() + SPAWN_IMMUNITY_MS;
          endLocalKO();
          setLocalWeapon(0, [0], true);
          updateHUD();
        } else if (entities[id]) {
          const ent = entities[id];
          ent.data.x = p[1]; ent.data.y = p[2]; ent.data.z = p[3];
          ent.data.hp = p[4]; ent.data.dead = false;
          ent.data.immune = true;
          ent.data.immuneUntil = performance.now() + SPAWN_IMMUNITY_MS;
          ent.data.weaponIdx = 0;
          ent.group.position.set(p[1], p[2], p[3]);
          resetEntityVisual(ent);
          syncEntityWeapon(ent);
          drawEntityHP(ent);
        }
      });

      // Remote player/bot weapon equip change: [slot, weaponIdx]
      socket.on('wc', (pkt) => {
        if (!Array.isArray(pkt)) return;
        const id = slotToId[pkt[0]];
        if (!id || id === localPlayer.id || !entities[id]) return;
        entities[id].data.weaponIdx = Number(pkt[1]) || 0;
        syncEntityWeapon(entities[id]);
      });

      socket.on('co', (c) => {
        const ch = CHEST_DATA.find(x => x.id === c[0]);
        if (ch) {
          ch.openUntil = c[1];
          spawnChestBurst(ch.x, ch.y, ch.z);
        }
      });

      socket.on('ws', (tuple) => {
        const drop = { id: tuple[0], weaponIdx: tuple[1], x: tuple[2], y: tuple[3], z: tuple[4], fromChest: !!tuple[5] };
        let originPos = null;
        if (drop.fromChest) {
          const nearChest = CHEST_DATA.find(c => Math.hypot(c.dropX - drop.x, c.dropZ - drop.z) < 1.5 && Math.abs(c.y - drop.y) < 1.5);
          if (nearChest) originPos = { x: nearChest.x, y: nearChest.y + 0.9, z: nearChest.z };
        }
        addDroppedWeaponVisual(drop, originPos);
      });

      socket.on('wr', (dropId) => {
        removeDroppedWeaponVisual(dropId);
      });

      socket.on('he', (newHp) => {
        const before = localPlayer.hp;
        localPlayer.hp = Math.min(localPlayer.maxHp, Number(newHp) || localPlayer.hp);
        const gained = Math.max(0, Math.round(localPlayer.hp - before));
        spawnSparkBurst(localPlayer.x, localPlayer.y + 0.8, localPlayer.z, '#ff3377', 16, 3.4, 4.0, 0.08, 0.45, 1.6);
        spawnShockwaveRing(localPlayer.x, localPlayer.y + 0.15, localPlayer.z, '#ff3377', 0.25, 2.0, 0.32, true);
        SFX.pickup();
        triggerFlash('#ff3377', 0.24);
        showBanner(`+${gained} HP HEALED!`, '#ff4488');
        updateHUD();
      });

      socket.on('we', (info) => {
        const equipIdx = info[0];
        const inv = Array.isArray(info[1]) ? info[1] : [0, equipIdx];
        const pickedIdx = info[2] !== undefined ? info[2] : equipIdx;
        const wEquip = WEAPONS[equipIdx] || WEAPONS[0];
        const wPicked = WEAPONS[pickedIdx] || wEquip;
        const grew = inv.length > localPlayer.inventory.length;
        setLocalWeapon(equipIdx, inv);
        if (grew) {
          spawnSparkBurst(localPlayer.x, localPlayer.y + 0.8, localPlayer.z, wPicked.rarityColor, 14, 3.2, 4.5, 0.08, 0.45, 1.8);
          spawnShockwaveRing(localPlayer.x, localPlayer.y + 0.15, localPlayer.z, wPicked.rarityColor, 0.25, 2.0, 0.32, true);
          SFX.pickup();
          triggerFlash(wPicked.rarityColor, 0.22);
          const autoNote = equipIdx === pickedIdx ? ' (AUTO-EQUIPPED)' : '';
          showBanner(`COLLECTED ${wPicked.name} (${wPicked.rarity})${autoNote}`, wPicked.rarityColor);
          PROGRESSION.record('weapons', 1);
        } else {
          SFX.switch();
          showBanner(`EQUIPPED ${wEquip.name}`, wEquip.rarityColor);
        }
      });

      socket.on('chat', (c) => {
        if (!Array.isArray(c) || c.length < 3) return;
        addChatMessage(c[0], c[1], c[2], !!c[3]);
      });

      // Base HP update in 5v5 Base Defense: [base0Hp, base1Hp, hitTeam]
      socket.on('bh', (arr) => {
        if (!Array.isArray(arr) || arr.length < 2) return;
        baseHp[0] = arr[0];
        baseHp[1] = arr[1];
        updateBaseHUD();
        if (arr[2] === localPlayer.team && performance.now() - lastBaseWarnAt > 3500) {
          lastBaseWarnAt = performance.now();
          showBanner('WARNING: YOUR BASE IS UNDER ATTACK!', '#ff3355');
        }
      });

      // Round over -> show 3D dancing winner screen (with winning team name, online ELO & crystal prize pool)
      socket.on('ro', (data) => {
        const myId = myOnlineSocketId || (socket && socket.id);
        const myEloRes = (data && data.eloResults && myId && data.eloResults[myId]) ? data.eloResults[myId] : null;
        const myCrystalRes = (data && data.crystalResults && myId && data.crystalResults[myId]) ? data.crystalResults[myId] : null;
        if (myEloRes && typeof ACCOUNT !== 'undefined') {
          ACCOUNT.applyOnlineEloResult(myEloRes);
        }
        showWinnerScreen(data.winner, data.standings, {
          isOnlineMatch: true,
          winningTeam: typeof data.winningTeam === 'number' ? data.winningTeam : undefined,
          winningTeamName: data.winningTeamName || null,
          eloResult: myEloRes,
          crystalResult: myCrystalRes
        });
      });
    }

    function enterGame() {
      isPlaying = true;
      isPaused = false;
      mobRapidFireOn = false;
      mouseDown = false;
      const mFireBtn = document.getElementById('mob-fire-btn');
      if (mFireBtn) { mFireBtn.classList.remove('active'); mFireBtn.textContent = 'FIRE'; }
      document.getElementById('menu').style.display = 'none';
      document.getElementById('offline-setup').style.display = 'none';
      document.getElementById('online-setup').style.display = 'none';
      document.getElementById('hud').style.display = 'block';
      document.getElementById('pause-overlay').style.display = 'none';
      updateBaseHUD();
      updateFloorBadge();
      updateHUD();
      initAudio();
      MUSIC.setMode('combat');
      requestOptimalPointerLock();
      setTimeout(() => {
        if (!IS_MOBILE && isPlaying && document.pointerLockElement !== renderer.domElement) {
          isPaused = true;
          document.getElementById('pause-overlay').style.display = 'flex';
        }
      }, 120);
    }

    // =========================================================
    // MODE SELECTION & PRIVATE LOBBY UI HANDLERS
    // =========================================================
    let selOffMode = 'ffa';
    let selPubMode = 'ffa';
    let selPrivMode = 'ffa';

    function bindModeToggle(ffaBtnId, baseBtnId, onSelect, ascendBtnId = null) {
      const bFfa = document.getElementById(ffaBtnId);
      const bBase = document.getElementById(baseBtnId);
      const bAsc = ascendBtnId ? document.getElementById(ascendBtnId) : null;
      const setAct = (btn) => {
        bFfa.classList.toggle('active', btn === bFfa);
        bBase.classList.toggle('active', btn === bBase);
        if (bAsc) bAsc.classList.toggle('active', btn === bAsc);
      };
      bFfa.addEventListener('click', () => { setAct(bFfa); onSelect('ffa'); });
      bBase.addEventListener('click', () => { setAct(bBase); onSelect('base_defense'); });
      if (bAsc) bAsc.addEventListener('click', () => { setAct(bAsc); onSelect('ascend'); });
    }

    let selHostPrivate = false;
    bindModeToggle('off-mode-ffa', 'off-mode-base', (m) => { selOffMode = m; }, 'off-mode-ascend');
    bindModeToggle('priv-mode-ffa', 'priv-mode-base', (m) => { selPrivMode = m; }, 'priv-mode-ascend');
    bindModeToggle('host-vis-public', 'host-vis-private', (m) => { selHostPrivate = (m === 'base_defense'); });

    document.getElementById('btn-online').addEventListener('click', () => {
      initAudio();
      openLobbyBrowser('');
    });

    document.getElementById('btn-offline').addEventListener('click', () => {
      initAudio();
      AILAB.setMode(null);
      document.getElementById('menu').style.display = 'none';
      document.getElementById('offline-setup').style.display = 'flex';
    });

    // AI LAB UI handlers (mode, player count & map size all lock upon first creation/training)
    document.getElementById('ailab-mode-ffa').addEventListener('click', () => AILAB.setGameMode('ffa'));
    document.getElementById('ailab-mode-base').addEventListener('click', () => AILAB.setGameMode('base_defense'));
    document.getElementById('ailab-mode-ascend').addEventListener('click', () => AILAB.setGameMode('ascend'));
    document.getElementById('ailab-players').addEventListener('change', (e) => AILAB.setConfig(e.target.value, null));
    document.getElementById('ailab-map-size').addEventListener('change', (e) => AILAB.setConfig(null, e.target.value));
    AILAB.syncUI();

    document.getElementById('btn-ai-lab').addEventListener('click', () => {
      initAudio();
      AILAB.syncUI();
      document.getElementById('menu').style.display = 'none';
      document.getElementById('ai-lab-setup').style.display = 'flex';
    });
    document.getElementById('btn-ailab-back').addEventListener('click', () => {
      document.getElementById('ai-lab-setup').style.display = 'none';
      document.getElementById('menu').style.display = 'flex';
    });
    document.getElementById('ailab-name').addEventListener('input', (e) => {
      AILAB.setName(e.target.value);
    });
    document.getElementById('btn-ailab-record').addEventListener('click', () => {
      initAudio();
      AILAB.setConfig(document.getElementById('ailab-players')?.value, document.getElementById('ailab-map-size')?.value);
      AILAB.lockMode();
      const gm = AILAB.getGameMode();
      const mSize = AILAB.getMapSize();
      const maxP = AILAB.getMaxPlayers();
      document.getElementById('ai-lab-setup').style.display = 'none';
      startOfflineMode(gm, mSize, maxP);
      inAiLabMatch = true;
      AILAB.setMode('record');
      const mName = AILAB.getName();
      let ci = 1;
      for (const id in entities) {
        entities[id].data.name = maxP === 2 ? `${mName} [LIVE]` : `${mName} #${ci++}`;
        drawEntityHP(entities[id]);
      }
      updateHUD();
      showBanner('LIVE TRAINING ACTIVE — ALL BOTS LEARN YOUR STYLE IN REAL TIME!', '#ff5588');
    });
    document.getElementById('btn-ailab-fight').addEventListener('click', () => {
      if (!AILAB.hasModel()) { AILAB.syncUI('RECORD OR IMPORT A MODEL FIRST!'); return; }
      initAudio();
      const gm = AILAB.getGameMode();
      const mSize = AILAB.getMapSize();
      const maxP = AILAB.getMaxPlayers();
      document.getElementById('ai-lab-setup').style.display = 'none';
      startOfflineMode(gm, mSize, maxP);
      inAiLabMatch = true;
      AILAB.setMode('fight');
      const mName = AILAB.getName();
      let ci = 1;
      for (const id in entities) {
        entities[id].data.name = maxP === 2 ? mName : `${mName} #${ci++}`;
        drawEntityHP(entities[id]);
      }
      updateHUD();
      showBanner(`PLAYING AGAINST YOUR TRAINED AI: ${mName}`, '#d488ff');
    });
    document.getElementById('btn-stop-train').addEventListener('click', (e) => {
      e.stopPropagation();
      returnToMainMenu('');
    });
    document.getElementById('btn-ailab-export').addEventListener('click', () => AILAB.exportJSON());
    document.getElementById('btn-ailab-import').addEventListener('click', () => document.getElementById('ailab-file-input').click());
    document.getElementById('ailab-file-input').addEventListener('change', (e) => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      const reader = new FileReader();
      reader.onload = () => AILAB.importJSON(String(reader.result || ''));
      reader.readAsText(f);
      e.target.value = '';
    });
    // Reusable in-game confirmation popup modal (AI Lab Reset, Delete Account)
    let _confirmOnOk = null;
    function showConfirmModal({ title = 'ARE YOU SURE?', message = 'This cannot be undone.', confirmLabel = 'CONFIRM', onConfirm = null } = {}) {
      const m = document.getElementById('confirm-modal');
      if (!m) { if (onConfirm) onConfirm(); return; }
      const tEl = document.getElementById('confirm-title');
      const msgEl = document.getElementById('confirm-msg');
      const okBtn = document.getElementById('btn-confirm-ok');
      if (tEl) tEl.textContent = title;
      if (msgEl) msgEl.textContent = message;
      if (okBtn) okBtn.textContent = confirmLabel;
      _confirmOnOk = onConfirm;
      m.classList.add('open');
    }
    document.getElementById('btn-confirm-cancel')?.addEventListener('click', () => {
      _confirmOnOk = null;
      document.getElementById('confirm-modal')?.classList.remove('open');
    });
    document.getElementById('confirm-modal')?.addEventListener('click', (e) => {
      if (e.target === e.currentTarget) {
        _confirmOnOk = null;
        e.currentTarget.classList.remove('open');
      }
    });
    document.getElementById('btn-confirm-ok')?.addEventListener('click', () => {
      const fn = _confirmOnOk;
      _confirmOnOk = null;
      document.getElementById('confirm-modal')?.classList.remove('open');
      if (typeof fn === 'function') fn();
    });

    document.getElementById('btn-ailab-reset').addEventListener('click', () => {
      showConfirmModal({
        title: 'RESET AI LAB?',
        message: 'This will permanently erase your trained AI model, all recorded samples, and unlock mode/map selection. Are you sure?',
        confirmLabel: 'RESET AI',
        onConfirm: () => AILAB.reset()
      });
    });

    document.getElementById('btn-offline-back').addEventListener('click', () => {
      document.getElementById('offline-setup').style.display = 'none';
      document.getElementById('menu').style.display = 'flex';
    });

    document.getElementById('btn-online-back').addEventListener('click', () => {
      if (socket && socket.connected) socket.emit('leaveBrowser');
      document.getElementById('online-setup').style.display = 'none';
      document.getElementById('menu').style.display = 'flex';
    });

    document.getElementById('btn-start-offline').addEventListener('click', () => {
      initAudio();
      const mapSize = document.getElementById('off-map-size').value;
      const maxPlayers = parseInt(document.getElementById('off-max-players').value, 10) || 10;
      startOfflineMode(selOffMode, mapSize, maxPlayers);
    });

    // Host New Lobby modal open/close/create
    const hostModalEl = document.getElementById('host-lobby-modal');
    document.getElementById('btn-open-host-modal').addEventListener('click', () => {
      initAudio();
      document.getElementById('online-err').textContent = '';
      hostModalEl.classList.add('open');
      document.getElementById('host-lobby-name').focus();
    });
    document.getElementById('btn-host-cancel').addEventListener('click', () => {
      hostModalEl.classList.remove('open');
    });
    document.getElementById('btn-host-private').addEventListener('click', () => {
      initAudio();
      const mapSize = document.getElementById('priv-map-size').value;
      const rawCap = parseInt(document.getElementById('priv-max-players').value, 10) || 10;
      const lobbyName = document.getElementById('host-lobby-name').value.trim();
      connectOnlineWithAction('hostLobby', {
        name: lobbyName,
        gameMode: selPrivMode,
        mapSize,
        maxPlayers: Math.max(2, rawCap),
        isPrivate: selHostPrivate
      });
    });

    // Lobby cards click delegation (public join or private 4-digit code modal)
    const privCodeModalEl = document.getElementById('private-code-modal');
    const joinCodeInput = document.getElementById('join-code-input');
    joinCodeInput.addEventListener('input', () => {
      joinCodeInput.value = joinCodeInput.value.replace(/\D/g, '').slice(0, 4);
    });

    document.getElementById('lobby-cards-grid').addEventListener('click', (e) => {
      const btn = e.target.closest('.lobby-card-join');
      if (!btn || btn.disabled) return;
      initAudio();
      const lobbyId = btn.dataset.lobbyId;
      const isPriv = btn.dataset.private === '1';
      if (isPriv) {
        pendingPrivateLobbyId = lobbyId;
        document.getElementById('private-code-target-name').textContent = btn.dataset.lobbyName || 'PRIVATE LOBBY';
        document.getElementById('private-code-err').textContent = '';
        joinCodeInput.value = '';
        privCodeModalEl.classList.add('open');
        joinCodeInput.focus();
      } else {
        connectOnlineWithAction('joinLobbyById', { lobbyId });
      }
    });

    document.getElementById('btn-code-cancel').addEventListener('click', () => {
      privCodeModalEl.classList.remove('open');
      pendingPrivateLobbyId = null;
    });

    document.getElementById('btn-join-private').addEventListener('click', () => {
      initAudio();
      const code = joinCodeInput.value.replace(/\D/g, '').slice(0, 4);
      if (code.length !== 4) {
        document.getElementById('private-code-err').textContent = 'Enter a valid 4-digit lobby code.';
        return;
      }
      if (pendingPrivateLobbyId) {
        connectOnlineWithAction('joinLobbyById', { lobbyId: pendingPrivateLobbyId, code });
      } else {
        connectOnlineWithAction('joinPrivateLobby', { code });
      }
    });

    // =========================================================
    // MAIN GAME LOOP
    // =========================================================
    let lastTime = performance.now();
    let netSyncTimer = 0;
    let animFrameId = null;
    let isUnloading = false;
    const crosshairEl = document.getElementById('crosshair');
    const _poseFloorBox = new THREE.Box3();

    function cleanShutdown() {
      if (isUnloading) return;
      isUnloading = true;
      if (animFrameId !== null) {
        cancelAnimationFrame(animFrameId);
        animFrameId = null;
      }
      isPlaying = false;
      mouseDown = false;
      adsDown = false;
      try { clearInterval(onlineCountInterval); } catch (_) {}
      try { MUSIC.stop(); } catch (_) {}
      if (socket) {
        try {
          if (socket.io && socket.io.opts) socket.io.opts.reconnection = false;
          socket.removeAllListeners();
          socket.close();
        } catch (_) {}
        socket = null;
      }
      // Note: Do NOT synchronously call renderer.dispose(), audioCtx.close(), or exitPointerLock()
      // during pagehide/unload — Chromium's GPU & audio processes reclaim them asynchronously
      // without stalling the tab close/reload.
    }
    window.addEventListener('pagehide', cleanShutdown);

    function animate() {
      if (isUnloading) return;
      animFrameId = requestAnimationFrame(animate);
      const now = performance.now();
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      // Self-heal viewport/aspect inside embedded iframes (e.g. itch.io) that boot at 0x0 before layout settles
      const vpW = window.innerWidth || document.documentElement.clientWidth || 0;
      const vpH = window.innerHeight || document.documentElement.clientHeight || 0;
      if (vpW > 0 && vpH > 0 && (vpW !== _lastVpW || vpH !== _lastVpH || !Number.isFinite(camera.aspect))) {
        _lastVpW = vpW;
        _lastVpH = vpH;
        camera.aspect = vpW / vpH;
        camera.updateProjectionMatrix();
        renderer.setSize(vpW, vpH, false);
      }

      const onTitleMenu = !isPlaying && !winnerScreenActive && !inWaitingLobby &&
        (document.getElementById('menu').style.display !== 'none' || !!previewPoseId);
      updateOnlineBadgeVisibility();

      if (onTitleMenu && !winnerStage) {
        buildWinnerStage('#00ffff');
        gunGroup.visible = false;
      }

      if ((winnerScreenActive || onTitleMenu) && winnerStage) {
        if (Math.abs(camera.fov - 75) > 0.1) {
          camera.fov = 75;
          camera.updateProjectionMatrix();
        }
        adsDown = false;
        adsAmt = 0;
        winnerPhase += dt;
        const p = winnerPhase;
        const activePose = winnerScreenActive ? winnerActivePoseId : (previewPoseId || PROGRESSION.getEquippedPose());
        const breath = Math.sin(p * 1.9);
        const bp = winnerStage.bodyPivot;
        const hp = winnerStage.headPivot;
        const aL = winnerStage.armL, aR = winnerStage.armR;
        const lL = winnerStage.legL, lR = winnerStage.legR;

        bp.position.set(0, 0.85, 0);
        bp.rotation.set(0, 0, 0);
        hp.rotation.set(0, 0, 0);
        aL.rotation.set(0, 0, 0); aR.rotation.set(0, 0, 0);
        if (aL.userData.forearm) aL.userData.forearm.rotation.set(0, 0, 0);
        if (aR.userData.forearm) aR.userData.forearm.rotation.set(0, 0, 0);
        lL.rotation.set(0, 0, 0); lR.rotation.set(0, 0, 0);
        if (winnerStage.wingL && winnerStage.wingR) {
          winnerStage.wingL.visible = false;
          winnerStage.wingR.visible = false;
        }

        const smooth01 = (t) => { const c = Math.max(0, Math.min(1, t)); return c * c * (3 - 2 * c); };
        const lerpN = (a, b, t) => a + (b - a) * t;

        // Note on rig axes: Left limbs (x < 0) swing OUTWARD with NEGATIVE z; Right limbs (x > 0) swing OUTWARD with POSITIVE z.
        if (activePose === 'cyber_shuffle') {
          const beat = Math.sin(p * 4.8);
          const bounce = Math.abs(Math.sin(p * 4.8));
          bp.position.set(Math.sin(p * 2.4) * 0.22, 0.85 + bounce * 0.08, 0);
          bp.rotation.y = beat * 0.24;
          bp.rotation.z = -beat * 0.06;
          hp.rotation.y = -beat * 0.18;
          hp.rotation.x = Math.sin(p * 9.6) * 0.06;
          aL.rotation.x = -0.55 + beat * 0.45; aL.rotation.z = -0.22;
          aR.rotation.x = -0.55 - beat * 0.45; aR.rotation.z = 0.22;
          lL.rotation.x = beat * 0.38; lL.rotation.z = -0.08;
          lR.rotation.x = -beat * 0.38; lR.rotation.z = 0.08;
        } else if (activePose === 'victory_wave') {
          const wave = Math.sin(p * 5.2);
          bp.position.y = 0.85 + Math.abs(Math.sin(p * 2.6)) * 0.06;
          bp.rotation.y = 0.16 + Math.sin(p * 1.3) * 0.08;
          hp.rotation.x = -0.06 + Math.sin(p * 2.6) * 0.04;
          aL.rotation.x = -2.45 + wave * 0.16; aL.rotation.z = -0.35 + wave * 0.18;
          aR.rotation.x = -1.35 + breath * 0.05; aR.rotation.z = 0.18;
          lL.rotation.x = -0.10; lL.rotation.z = -0.10;
          lR.rotation.x = 0.10; lR.rotation.z = 0.10;
        } else if (activePose === 'backflip_spin') {
          const cyc = (p % 2.4) / 2.4;
          let flipU = 0, tuck = 0, settle = 0;
          if (cyc < 0.52) {
            flipU = smooth01(cyc / 0.52);
            tuck = Math.sin(flipU * Math.PI);
          } else {
            const landU = (cyc - 0.52) / 0.48;
            settle = Math.sin(Math.min(1, landU / 0.45) * Math.PI) * (landU < 0.45 ? 1 : 0);
          }
          const stance = 1 - tuck;
          bp.position.y = 0.85 + tuck * 0.95 - settle * 0.12 + breath * 0.015 * stance;
          bp.rotation.x = -flipU * Math.PI * 2 + settle * 0.12;
          bp.rotation.y = 0.24 * stance;
          aL.rotation.x = lerpN(-0.35, -1.25, tuck); aL.rotation.z = lerpN(-0.28, -0.38, tuck);
          aR.rotation.x = lerpN(-1.55, -1.25, tuck); aR.rotation.z = lerpN(0.20, 0.38, tuck);
          lL.rotation.x = lerpN(-0.18, 0.45, tuck); lL.rotation.z = lerpN(-0.14, -0.08, tuck);
          lR.rotation.x = lerpN(0.16, 0.45, tuck); lR.rotation.z = lerpN(0.14, 0.08, tuck);
        } else if (activePose === 'neon_breakdance') {
          const hop = Math.abs(Math.sin(p * 4.5));
          bp.position.set(Math.cos(p * 2.25) * 0.16, 0.85 + hop * 0.16, Math.sin(p * 2.25) * 0.12);
          bp.rotation.y = p * 2.8;
          bp.rotation.x = 0.14 * Math.sin(p * 2.25);
          aL.rotation.x = -1.4 + Math.sin(p * 5.6) * 0.55; aL.rotation.z = -0.55;
          aR.rotation.x = -1.4 + Math.cos(p * 5.6) * 0.55; aR.rotation.z = 0.55;
          lL.rotation.x = Math.sin(p * 5.6) * 0.48; lL.rotation.z = -0.16;
          lR.rotation.x = -Math.sin(p * 5.6) * 0.48; lR.rotation.z = 0.16;
        } else if (activePose === 'laser_salute') {
          bp.position.y = 0.85 + breath * 0.014;
          bp.rotation.y = -0.14 + Math.sin(p * 0.8) * 0.05;
          hp.rotation.y = 0.12;
          hp.rotation.x = -0.04;
          // Character's right arm (aL, facing +Z) bent cleanly at the elbow to salute the forehead brow
          aL.rotation.set(-2.70, -0.60, -0.10);
          if (aL.userData.forearm) aL.userData.forearm.rotation.set(0.80, 0, 0.80);
          aR.rotation.x = -1.15 + breath * 0.03; aR.rotation.z = 0.18; aR.rotation.y = -0.18;
          lL.rotation.x = -0.08; lL.rotation.z = -0.08;
          lR.rotation.x = 0.08; lR.rotation.z = 0.08;
        } else if (activePose === 'levitation_nova') {
          bp.position.y = 1.32 + Math.sin(p * 2.2) * 0.18;
          bp.rotation.y = p * 0.75;
          bp.rotation.x = -0.10 + Math.sin(p * 2.2) * 0.04;
          hp.rotation.x = -0.08;
          aL.rotation.x = -0.35; aL.rotation.z = -0.78 - Math.sin(p * 2.8) * 0.10;
          aR.rotation.x = -0.50; aR.rotation.z = 0.78 + Math.sin(p * 2.8) * 0.10;
          lL.rotation.x = 0.22 + Math.sin(p * 2.2) * 0.06; lL.rotation.z = -0.10;
          lR.rotation.x = -0.10 - Math.sin(p * 2.2) * 0.06; lR.rotation.z = 0.10;
        } else if (activePose === 'shadow_kneel') {
          bp.position.y = 0.68 + breath * 0.012;
          bp.rotation.y = 0.36;
          bp.rotation.x = 0.14;
          hp.rotation.y = -0.28 + Math.sin(p * 0.9) * 0.18;
          hp.rotation.x = -0.10;
          aL.rotation.x = -0.55; aL.rotation.z = -0.24;
          aR.rotation.x = -1.25 + breath * 0.02; aR.rotation.z = 0.18;
          lL.rotation.x = -0.55; lL.rotation.z = -0.14;
          lR.rotation.x = 0.48; lR.rotation.z = 0.14;
        } else if (activePose === 'starlight_spin') {
          bp.position.y = 1.38 + Math.sin(p * 2.8) * 0.18;
          bp.rotation.y = p * 2.1;
          bp.rotation.z = Math.sin(p * 2.0) * 0.10;
          hp.rotation.x = -0.12;
          aL.rotation.x = -2.25; aL.rotation.z = -0.68 - Math.sin(p * 3.4) * 0.14;
          aR.rotation.x = -2.25; aR.rotation.z = 0.68 + Math.sin(p * 3.4) * 0.14;
          lL.rotation.x = 0.16; lL.rotation.z = -0.14;
          lR.rotation.x = -0.16; lR.rotation.z = 0.14;
        } else if (activePose === 'phantom_hover') {
          const cyc = p % 2.6;
          const burst = cyc < 0.72 ? (0.5 - 0.5 * Math.cos((cyc / 0.72) * Math.PI)) * Math.PI * 2 : 0;
          bp.position.y = 1.28 + Math.sin(p * 3.2) * 0.14;
          bp.rotation.y = 0.28 + burst;
          bp.rotation.x = 0.10 * Math.sin(p * 2.0);
          hp.rotation.y = -0.20;
          aL.rotation.x = -0.95; aL.rotation.z = -0.48 - Math.sin(p * 4.0) * 0.12;
          aR.rotation.x = -1.25; aR.rotation.z = 0.48 + Math.sin(p * 4.0) * 0.12;
          lL.rotation.x = -0.32; lL.rotation.z = -0.14;
          lR.rotation.x = 0.24; lR.rotation.z = 0.14;
        } else if (activePose === 'seraph_wings') {
          const burstT = Math.min(1, p / 0.55);
          const burstScale = burstT < 1 ? (1 - Math.pow(1 - burstT, 3)) * (1 + Math.sin(burstT * Math.PI) * 0.18) : 1.0;
          const flap = Math.sin(p * 3.1);
          bp.position.y = 1.28 + Math.sin(p * 3.1 - 0.5) * 0.18;
          bp.rotation.y = Math.sin(p * 0.7) * 0.22;
          bp.rotation.x = -0.08 + flap * 0.04;
          hp.rotation.x = -0.10;
          aL.rotation.x = -0.45; aL.rotation.z = -0.58 - flap * 0.12;
          aR.rotation.x = -1.25; aR.rotation.z = 0.35 + flap * 0.08;
          lL.rotation.x = 0.20; lL.rotation.z = -0.10;
          lR.rotation.x = -0.12; lR.rotation.z = 0.10;
          if (winnerStage.wingL && winnerStage.wingR) {
            winnerStage.wingL.visible = true;
            winnerStage.wingR.visible = true;
            winnerStage.wingL.scale.setScalar(burstScale);
            winnerStage.wingR.scale.setScalar(burstScale);
            winnerStage.wingL.rotation.y = 0.42 + flap * 0.48;
            winnerStage.wingR.rotation.y = -0.42 - flap * 0.48;
            winnerStage.wingL.rotation.z = -0.10 + flap * 0.18;
            winnerStage.wingR.rotation.z = 0.10 - flap * 0.18;
          }
        } else if (activePose === 'supernova_ascension') {
          bp.position.y = 1.48 + Math.sin(p * 2.0) * 0.20;
          bp.rotation.y = p * 1.15;
          bp.rotation.x = -0.16 + Math.sin(p * 2.0) * 0.06;
          hp.rotation.x = -0.20;
          aL.rotation.x = -2.35 + Math.sin(p * 3.0) * 0.15; aL.rotation.z = -0.78 - Math.sin(p * 3.0) * 0.14;
          aR.rotation.x = -2.35 + Math.sin(p * 3.0) * 0.15; aR.rotation.z = 0.78 + Math.sin(p * 3.0) * 0.14;
          lL.rotation.x = 0.16; lL.rotation.z = -0.12;
          lR.rotation.x = -0.14; lR.rotation.z = 0.12;
        } else if (activePose === 'turbo_cyclone') {
          const surge = Math.abs(Math.sin(p * 3.6));
          bp.position.y = 0.96 + surge * 0.62;
          bp.rotation.y = p * 10.5;
          bp.rotation.z = Math.sin(p * 7.2) * 0.16;
          bp.rotation.x = -0.14;
          hp.rotation.x = -0.12;
          aL.rotation.x = -1.1; aL.rotation.z = -1.15 - surge * 0.28;
          aR.rotation.x = -1.1; aR.rotation.z = 1.15 + surge * 0.28;
          if (aL.userData.forearm) aL.userData.forearm.rotation.set(-0.55, 0, 0);
          if (aR.userData.forearm) aR.userData.forearm.rotation.set(-0.55, 0, 0);
          lL.rotation.x = 0.28 + Math.sin(p * 12) * 0.22; lL.rotation.z = -0.16;
          lR.rotation.x = -0.28 - Math.sin(p * 12) * 0.22; lR.rotation.z = 0.16;
        } else if (activePose === 'hyper_dash') {
          const cyc = (p * 1.45) % 4;
          const seg = Math.floor(cyc);
          const u = cyc - seg;
          const snap = 1 - Math.pow(1 - Math.min(1, u * 3.2), 3);
          const spots = [[-0.85, 0.35, 0.55], [0.85, 0.25, -0.55], [-0.55, -0.45, 0.35], [0.0, 0.15, 0.0]];
          const prev = spots[(seg + 3) % 4], cur = spots[seg];
          bp.position.set(prev[0] + (cur[0] - prev[0]) * snap, 0.85 + Math.sin(snap * Math.PI) * 0.28, prev[1] + (cur[1] - prev[1]) * snap);
          bp.rotation.y = prev[2] + (cur[2] - prev[2]) * snap;
          bp.rotation.x = 0.24 * Math.sin(snap * Math.PI);
          hp.rotation.y = -bp.rotation.y * 0.5;
          aL.rotation.x = -0.85 - Math.sin(p * 16) * 0.45; aL.rotation.z = -0.35;
          aR.rotation.x = -1.55 + Math.sin(p * 16) * 0.18; aR.rotation.z = 0.22;
          if (aL.userData.forearm) aL.userData.forearm.rotation.set(-0.85, 0, 0);
          lL.rotation.x = Math.sin(p * 18) * 0.65; lL.rotation.z = -0.12;
          lR.rotation.x = -Math.sin(p * 18) * 0.65; lR.rotation.z = 0.12;
        } else if (activePose === 'plasma_flurry') {
          const punch = Math.sin(p * 18.0);
          const kickCyc = (p * 1.1) % 1;
          const spinU = kickCyc > 0.64 ? ((kickCyc - 0.64) / 0.36) : 0;
          const spinSmooth = smooth01(spinU);
          const spinEnv = Math.sin(spinU * Math.PI);
          bp.position.y = 0.85 + spinEnv * 0.55 + Math.abs(punch) * 0.06 * (1 - spinEnv);
          bp.rotation.y = spinSmooth * Math.PI * 2 + punch * 0.32 * (1 - spinEnv);
          bp.rotation.x = 0.10 - spinEnv * 0.24;
          hp.rotation.y = -punch * 0.25 * (1 - spinEnv);
          aL.rotation.x = -1.45 + punch * 0.85; aL.rotation.z = -0.35 - spinEnv * 0.25;
          aR.rotation.x = -1.45 - punch * 0.85; aR.rotation.z = 0.35 + spinEnv * 0.25;
          if (aL.userData.forearm) aL.userData.forearm.rotation.set(-0.95 + Math.max(0, punch) * 0.75, 0, 0.25);
          if (aR.userData.forearm) aR.userData.forearm.rotation.set(-0.95 + Math.max(0, -punch) * 0.75, 0, -0.25);
          lL.rotation.x = lerpN(punch * 0.32, -1.15, spinEnv); lL.rotation.z = -0.18;
          lR.rotation.x = lerpN(-punch * 0.32, 0.45, spinEnv); lR.rotation.z = 0.18;
        } else if (activePose === 'warp_blitz') {
          const cyc = (p * 0.95) % 2.0;
          if (cyc < 0.78) {
            const u = cyc / 0.78;
            const su = smooth01(u);
            const arc = Math.sin(u * Math.PI);
            bp.position.set(0, 0.90 + arc * 1.15, 0);
            bp.rotation.x = -su * Math.PI * 4;
            bp.rotation.y = su * Math.PI * 2;
            aL.rotation.x = lerpN(-1.25, -1.8, arc); aL.rotation.z = lerpN(-0.45, -0.85, arc);
            aR.rotation.x = lerpN(-1.65, -1.8, arc); aR.rotation.z = lerpN(0.25, 0.85, arc);
            lL.rotation.x = lerpN(-0.25, 0.55, arc); lL.rotation.z = lerpN(-0.18, -0.10, arc);
            lR.rotation.x = lerpN(0.25, 0.55, arc); lR.rotation.z = lerpN(0.18, 0.10, arc);
            if (winnerStage.wingL && winnerStage.wingR) {
              winnerStage.wingL.visible = arc > 0.02;
              winnerStage.wingR.visible = arc > 0.02;
              winnerStage.wingL.scale.setScalar(Math.max(0.01, arc * 1.08));
              winnerStage.wingR.scale.setScalar(Math.max(0.01, arc * 1.08));
              winnerStage.wingL.rotation.y = 0.55 + Math.sin(p * 18) * 0.35;
              winnerStage.wingR.rotation.y = -0.55 - Math.sin(p * 18) * 0.35;
            }
          } else {
            const phaseIdx = Math.floor((cyc - 0.78) / (1.22 / 3)) % 3;
            const angles = [0.55, -0.55, 0.0];
            bp.position.set(phaseIdx === 0 ? -0.45 : (phaseIdx === 1 ? 0.45 : 0), 0.90 + Math.abs(Math.sin(p * 12)) * 0.08, 0);
            bp.rotation.y = angles[phaseIdx];
            bp.rotation.x = 0.06;
            hp.rotation.y = -angles[phaseIdx] * 0.6;
            aL.rotation.x = phaseIdx === 2 ? -1.45 : -1.25; aL.rotation.z = -0.45;
            aR.rotation.x = -1.65; aR.rotation.z = 0.25;
            lL.rotation.x = -0.25; lL.rotation.z = -0.18;
            lR.rotation.x = 0.25; lR.rotation.z = 0.18;
          }
        } else if (activePose === 'zero_g_orbit') {
          bp.position.set(Math.sin(p * 1.8) * 0.28, 1.38 + Math.sin(p * 2.6) * 0.22, Math.cos(p * 1.8) * 0.14);
          bp.rotation.z = p * 1.9;
          bp.rotation.y = Math.sin(p * 1.2) * 0.65;
          bp.rotation.x = Math.cos(p * 1.4) * 0.22;
          hp.rotation.z = -Math.sin(p * 1.9) * 0.2;
          aL.rotation.x = -0.65 + Math.sin(p * 3.0) * 0.25; aL.rotation.z = -1.15;
          aR.rotation.x = -0.65 - Math.sin(p * 3.0) * 0.25; aR.rotation.z = 1.15;
          lL.rotation.x = 0.25 + Math.sin(p * 2.8) * 0.22; lL.rotation.z = -0.14;
          lR.rotation.x = -0.15 - Math.sin(p * 2.8) * 0.22; lR.rotation.z = 0.14;
        } else if (activePose === 'cyber_moonwalk') {
          const beat = p * 5.6;
          const glide = Math.sin(p * 1.9) * 0.62;
          bp.position.set(glide, 0.86 + Math.abs(Math.sin(beat)) * 0.08, 0);
          bp.rotation.y = Math.cos(p * 1.9) * 0.55;
          bp.rotation.z = -Math.cos(p * 1.9) * 0.14;
          bp.rotation.x = 0.10;
          hp.rotation.y = -bp.rotation.y * 0.7;
          hp.rotation.x = 0.08 + Math.sin(beat * 2) * 0.06;
          aL.rotation.x = -0.95 + Math.sin(beat) * 0.65; aL.rotation.z = -0.35;
          aR.rotation.x = -1.65 + Math.cos(beat) * 0.35; aR.rotation.z = 0.28;
          if (aL.userData.forearm) aL.userData.forearm.rotation.set(-0.9, 0, 0.2);
          if (aR.userData.forearm) aR.userData.forearm.rotation.set(-1.15, 0, -0.25);
          lL.rotation.x = Math.sin(beat) * 0.55; lL.rotation.z = -0.10;
          lR.rotation.x = -Math.sin(beat) * 0.55; lR.rotation.z = 0.10;
        } else if (activePose === 'ion_overload') {
          const cyc = (p * 0.72) % 2.4;
          let charge = 0, surge = 0, spinU = 0;
          if (cyc < 0.90) {
            charge = Math.sin((cyc / 0.90) * Math.PI);
          } else {
            const u = (cyc - 0.90) / 1.50;
            surge = Math.sin(u * Math.PI);
            spinU = smooth01(u);
          }
          const vib = Math.sin(p * 42) * 0.022 * charge;
          bp.position.set(vib, lerpN(0.58 - charge * 0.07, 1.85, surge), 0);
          bp.rotation.x = lerpN(0.42, -0.18, surge);
          bp.rotation.y = 0.12 + spinU * Math.PI * 2;
          hp.rotation.x = lerpN(-0.22, -0.28, surge);
          aL.rotation.x = lerpN(-0.65, -2.65, surge); aL.rotation.z = lerpN(-0.55 - charge * 0.22, -0.78, surge);
          aR.rotation.x = lerpN(-0.65, -2.65, surge); aR.rotation.z = lerpN(0.55 + charge * 0.22, 0.78, surge);
          lL.rotation.x = lerpN(-0.68, 0.18, surge); lL.rotation.z = lerpN(-0.22, -0.16, surge);
          lR.rotation.x = lerpN(0.48, -0.12, surge); lR.rotation.z = lerpN(0.22, 0.16, surge);
          if (winnerStage.wingL && winnerStage.wingR) {
            winnerStage.wingL.visible = surge > 0.02;
            winnerStage.wingR.visible = surge > 0.02;
            if (surge > 0.02) {
              const ws = Math.max(0.01, surge * 1.25);
              winnerStage.wingL.scale.setScalar(ws);
              winnerStage.wingR.scale.setScalar(ws);
              winnerStage.wingL.rotation.y = 0.45 + Math.sin(p * 16) * 0.25;
              winnerStage.wingR.rotation.y = -0.45 - Math.sin(p * 16) * 0.25;
            }
          }
        } else if (activePose === 'comet_strike') {
          const cyc = (p * 0.75) % 2.4;
          let air = 0, flipU = 0, scan = 0;
          if (cyc < 1.0) {
            const u = cyc / 1.0;
            air = Math.sin(u * Math.PI);
            flipU = smooth01(u);
          } else {
            const holdU = (cyc - 1.0) / 1.4;
            scan = Math.sin(holdU * Math.PI * 2) * Math.sin(holdU * Math.PI);
          }
          const ground = 1 - air;
          bp.position.set(0, lerpN(0.62, 2.15, air), 0);
          bp.rotation.x = 0.42 * ground + flipU * Math.PI * 2;
          bp.rotation.y = -0.26 * ground + flipU * Math.PI * 2;
          hp.rotation.x = lerpN(-0.36, -0.10, air);
          hp.rotation.y = (0.26 + scan * 0.26) * ground;
          aL.rotation.x = lerpN(-1.35, -1.65, air); aL.rotation.z = lerpN(-0.28, -0.68, air);
          aR.rotation.x = lerpN(0.52, -1.65, air); aR.rotation.z = lerpN(0.52, 0.68, air);
          lL.rotation.x = lerpN(-0.76, 0.55, air); lL.rotation.z = lerpN(-0.22, -0.10, air);
          lR.rotation.x = lerpN(0.60, 0.55, air); lR.rotation.z = lerpN(0.22, 0.10, air);
        } else if (activePose === 'quantum_shadow') {
          const slot = Math.floor(p * 3.1) % 4;
          const xs = [-0.55, 0.55, -0.25, 0.25];
          const yaws = [0.68, -0.68, -0.35, 0.35];
          const sub = (p * 3.1) % 1;
          bp.position.set(xs[slot], 0.88 + Math.sin(sub * Math.PI) * 0.16, Math.cos(slot * 1.7) * 0.22);
          bp.rotation.y = yaws[slot];
          bp.rotation.x = 0.12;
          bp.rotation.z = slot % 2 === 0 ? -0.10 : 0.10;
          hp.rotation.y = -yaws[slot] * 0.72;
          aL.rotation.x = slot % 2 === 0 ? -1.85 : -1.15; aL.rotation.z = -0.45;
          aR.rotation.x = slot % 2 === 0 ? -1.35 : -2.05; aR.rotation.z = 0.38;
          if (aL.userData.forearm) aL.userData.forearm.rotation.set(-1.05, 0, 0.3);
          if (aR.userData.forearm) aR.userData.forearm.rotation.set(-1.05, 0, -0.3);
          lL.rotation.x = slot % 2 === 0 ? -0.36 : 0.28; lL.rotation.z = -0.18;
          lR.rotation.x = slot % 2 === 0 ? 0.28 : -0.36; lR.rotation.z = 0.18;
        } else if (activePose === 'celestial_emperor') {
          bp.position.set(0, 1.48 + Math.sin(p * 2.1) * 0.18, 0);
          bp.rotation.y = Math.sin(p * 0.85) * 0.45;
          bp.rotation.x = -0.12 + Math.sin(p * 1.6) * 0.06;
          hp.rotation.x = 0.08 + Math.sin(p * 1.3) * 0.05;
          hp.rotation.y = -bp.rotation.y * 0.45;
          aL.rotation.x = -1.15 + Math.sin(p * 2.4) * 0.16; aL.rotation.z = -1.05;
          aR.rotation.x = -1.85 + Math.cos(p * 2.4) * 0.14; aR.rotation.z = 0.85;
          lL.rotation.x = 0.18 + Math.sin(p * 2.0) * 0.08; lL.rotation.z = -0.12;
          lR.rotation.x = -0.22 - Math.sin(p * 2.0) * 0.08; lR.rotation.z = 0.12;
          if (winnerStage.wingL && winnerStage.wingR) {
            winnerStage.wingL.visible = true;
            winnerStage.wingR.visible = true;
            winnerStage.wingL.scale.setScalar(1.22);
            winnerStage.wingR.scale.setScalar(1.22);
            const flap = Math.sin(p * 3.4) * 0.36;
            winnerStage.wingL.rotation.y = 0.38 + flap;
            winnerStage.wingR.rotation.y = -0.38 - flap;
            winnerStage.wingL.rotation.z = 0.14 + Math.cos(p * 3.4) * 0.10;
            winnerStage.wingR.rotation.z = -0.14 - Math.cos(p * 3.4) * 0.10;
          }
        } else {
          // Default FREE pose: Hero Stance (anatomically grounded, outward limb clearance)
          bp.position.y = 0.85 + breath * 0.014;
          bp.rotation.y = 0.30;
          bp.rotation.z = -0.02;
          bp.rotation.x = -0.03 + breath * 0.010;
          hp.rotation.y = -0.24 + Math.sin(p * 0.7) * 0.05;
          hp.rotation.x = 0.05 + breath * 0.012;
          aR.rotation.x = -1.55 + breath * 0.02; aR.rotation.z = 0.18; aR.rotation.y = -0.12;
          aL.rotation.x = 0.14; aL.rotation.z = -0.24 - breath * 0.012; aL.rotation.y = 0.10;
          lL.rotation.x = -0.14; lL.rotation.z = -0.10;
          lR.rotation.x = 0.12; lR.rotation.z = 0.10;
        }

        // Prevent any part of any pose (feet, knees, arms, head, gun, or wings) from clipping through the podium floor
        bp.updateMatrixWorld(true);
        _poseFloorBox.setFromObject(bp);
        const podiumFloorY = winnerStage.root.position.y + 0.04;
        if (Number.isFinite(_poseFloorBox.min.y) && _poseFloorBox.min.y < podiumFloorY) {
          bp.position.y += (podiumFloorY - _poseFloorBox.min.y);
        }

        // Rotate neon podium ring & rise slow embers
        winnerStage.ring.rotation.z += dt * 0.85;
        for (const sp of winnerStage.sparks) {
          sp.ang += sp.speed * 0.55 * dt;
          sp.mesh.position.x = Math.cos(sp.ang) * sp.rad;
          sp.mesh.position.z = Math.sin(sp.ang) * sp.rad;
          sp.mesh.position.y += sp.rise * 0.65 * dt;
          if (sp.mesh.position.y > 4.2) sp.mesh.position.y = 0.1;
          sp.mesh.rotation.x += dt * 1.8;
          sp.mesh.rotation.y += dt * 2.2;
        }

        const camDist = onTitleMenu ? 5.1 : 4.1;
        const camAng = Math.sin(winnerPhase * 0.32) * 0.48;
        camera.position.set(Math.sin(camAng) * camDist, 121.35, Math.cos(camAng) * camDist);
        camera.lookAt(0, onTitleMenu ? 121.35 : 121.48, 0);
      } else if (isPlaying) {
        // Update round timer (or Sudden Death Overtime with no timer)
        if (mode === 'offline') {
          if (!isPaused && !suddenDeathActive) {
            roundRemainingMs = Math.max(0, roundRemainingMs - dt * 1000);
            updateRoundTimerDisplay(roundRemainingMs);
            if (roundRemainingMs <= 0) {
              if (currentGameMode === 'base_defense') {
                if (baseHp[0] === baseHp[1]) {
                  startOfflineSuddenDeath();
                } else {
                  finishOfflineBaseDefense(null);
                }
              } else {
                const allPlayers = [localPlayer, ...Object.values(entities).map(e => e.data)]
                  .sort((a, b) => (b.score - a.score) || (b.kos - a.kos));
                const top = allPlayers[0] || localPlayer;
                const myRankIdx = allPlayers.findIndex(p => p.id === localPlayer.id);
                showWinnerScreen(
                  { name: top.name, color: top.color, score: top.score, kos: top.kos },
                  allPlayers.slice(0, 5).map(p => [p.name, p.color, p.score, p.kos]),
                  { totalPlayers: allPlayers.length, humanCount: 1, rankIdx: myRankIdx >= 0 ? myRankIdx : 0 }
                );
              }
            }
          }
        } else if (mode === 'online') {
          updateRoundTimerDisplay(suddenDeathActive ? 0 : Math.max(0, roundEndsAt - Date.now()));
        }

        if (!isPaused && isPlaying) {
          if (mouseDown || (IS_MOBILE && mobRapidFireOn)) tryShoot();
          updateLocalPhysics(dt);
          if (mode === 'offline' && AILAB.getMode() === 'record') AILAB.recordTick(now, dt);
          if (mode === 'offline') {
            // Small passive heals over time for local player when out of combat
            if (!localPlayer.dead && localPlayer.hp < localPlayer.maxHp && now - (localPlayer.lastDamagedAt || 0) >= 3500) {
              localPlayer.healAccum = (localPlayer.healAccum || 0) + 3.0 * dt;
              if (localPlayer.healAccum >= 1) {
                const gain = Math.floor(localPlayer.healAccum);
                localPlayer.healAccum -= gain;
                localPlayer.hp = Math.min(localPlayer.maxHp, localPlayer.hp + gain);
                updateHUD();
              }
            }
            // Throttle offline bot AI raycasts to ~22Hz (smooth 60fps visual lerp runs every frame!)
            window._offlineBotDt = (window._offlineBotDt || 0) + dt;
            if (window._offlineBotDt >= 0.045) {
              updateOfflineBots(window._offlineBotDt);
              window._offlineBotDt = 0;
            }
          }
        }

        // Send compact 10-byte binary movement at 12 Hz ONLY when position/yaw/crouch changed
        if (mode === 'online' && socket && socket.connected && !localPlayer.dead) {
          netSyncTimer += dt;
          if (netSyncTimer >= 0.083) {
            netSyncTimer = 0;
            const qx = Math.round(localPlayer.x * 20);
            const qy = Math.round(localPlayer.y * 20);
            const qz = Math.round(localPlayer.z * 20);
            // Add PI so local camera (-Z forward) aligns with 3D avatar (+Z forward) & bots
            const facingYaw = localPlayer.yaw + Math.PI;
            const wrappedYaw = Math.atan2(Math.sin(facingYaw), Math.cos(facingYaw));
            const qyaw = Math.round(wrappedYaw * 100);
            const qflags = localPlayer.crouching ? 1 : 0;
            if (qx !== lastSentQx || qy !== lastSentQy || qz !== lastSentQz || qyaw !== lastSentQyaw || qflags !== lastSentFlags) {
              lastSentQx = qx; lastSentQy = qy; lastSentQz = qz; lastSentQyaw = qyaw; lastSentFlags = qflags;
              const moveBuf = new Int16Array(5);
              moveBuf[0] = qx; moveBuf[1] = qy; moveBuf[2] = qz; moveBuf[3] = qyaw; moveBuf[4] = qflags;
              socket.emit('m', moveBuf.buffer);
            }
          }
        }

        // Smoothly interpolate remote entities & animate KO fade-out dissolve
        const KO_FADE_DURATION = 0.85;
        for (const id in entities) {
          const e = entities[id];
          if (e.fadingOut) {
            e.fadeTimer += dt;
            const prog = Math.min(1, e.fadeTimer / KO_FADE_DURATION);
            const alpha = Math.max(0, 1 - prog * prog);
            for (const m of e.materials) m.opacity = alpha;
            e.group.position.y = e.fadeStartY + prog * 0.4;
            e.group.rotation.x = -prog * 0.35;
            e.hpSprite.visible = false;
            if (prog >= 1) {
              e.fadingOut = false;
              e.group.visible = false;
            }
          } else if (!e.data.dead) {
            e.group.position.lerp(new THREE.Vector3(e.data.x, e.data.y, e.data.z), Math.min(1, dt * 11));
            // Shortest angular interpolation so yaw wraps smoothly across +-PI
            let diff = e.data.yaw - e.group.rotation.y;
            while (diff > Math.PI) diff -= Math.PI * 2;
            while (diff < -Math.PI) diff += Math.PI * 2;
            e.group.rotation.y += diff * Math.min(1, dt * 14);

            // Smoothly compress avatar & hitboxes when crouching
            const targetC = e.data.crouching ? 1 : 0;
            e.crouchAmt += (targetC - e.crouchAmt) * Math.min(1, dt * 13);
            const legScaleY = 1 - e.crouchAmt * 0.48;
            e.legL.scale.y = legScaleY;
            e.legR.scale.y = legScaleY;
            e.legL.position.y = 0.425 * legScaleY;
            e.legR.position.y = 0.425 * legScaleY;
            e.upperGroup.position.y = -e.crouchAmt * 0.56;
            e.upperGroup.scale.y = 1 - e.crouchAmt * 0.14;

            // Simple transparency immunity visual + glowing overhead HP bar badge
            const entImmune = isEntityImmune(e.data, now);
            if (entImmune) {
              const immAlpha = 0.34 + Math.sin(now * 0.015) * 0.07;
              for (const m of e.materials) m.opacity = immAlpha;
              if (!e._wasImmuneVis) {
                e._wasImmuneVis = true;
                drawEntityHP(e);
              }
            } else if (e._wasImmuneVis) {
              for (const m of e.materials) m.opacity = 1;
              e._wasImmuneVis = false;
              drawEntityHP(e);
            }

            // Keep remote/bot 3D carried weapon synchronized
            if (typeof syncEntityWeapon === 'function') syncEntityWeapon(e);

            // Neon foot propulsion flame cones & trailing particles under airborne players/bots in Ascend mode!
            if (currentGameMode === 'ascend') {
              const eGround = getGroundHeight(e.group.position.x, e.group.position.y + 0.4, e.group.position.z);
              const airborne = e.group.position.y > eGround + 0.25;
              const flicker = 0.85 + Math.sin(now * 0.045 + (e.group.position.x || 0)) * 0.25;
              if (e.footGlowL) { e.footGlowL.visible = airborne; e.footGlowL.scale.set(1, flicker, 1); }
              if (e.footGlowR) { e.footGlowR.visible = airborne; e.footGlowR.scale.set(1, flicker, 1); }
              if (airborne && now - (e._lastJetFx || 0) > 55) {
                e._lastJetFx = now;
                spawnSparkBurst(e.group.position.x, e.group.position.y + 0.05, e.group.position.z, e.data.color || '#00ffff', 1, 0.9, 1.5, 0.06, 0.22, -1.6);
              }
            } else {
              if (e.footGlowL) e.footGlowL.visible = false;
              if (e.footGlowR) e.footGlowR.visible = false;
            }
          }
        }

        // Update local spawn immunity HUD pill & subtle viewmodel transparency
        const localImmRem = (!localPlayer.dead && localPlayer.immuneUntil) ? Math.max(0, localPlayer.immuneUntil - now) : 0;
        const hpBoxEl = document.getElementById('hp-container');
        const immPillEl = document.getElementById('immune-pill');
        if (localImmRem > 0) {
          if (hpBoxEl && !hpBoxEl.classList.contains('immune')) hpBoxEl.classList.add('immune');
          if (immPillEl) {
            immPillEl.classList.add('active');
            immPillEl.textContent = `IMMUNE • ${(localImmRem / 1000).toFixed(1)}s`;
          }
          const gOp = 0.48 + Math.sin(now * 0.015) * 0.08;
          gunBodyMat.transparent = true; gunBodyMat.opacity = gOp;
          gunDarkMat.transparent = true; gunDarkMat.opacity = gOp;
          localPlayer._wasLocalImmune = true;
        } else if (localPlayer._wasLocalImmune) {
          if (hpBoxEl) hpBoxEl.classList.remove('immune');
          if (immPillEl) immPillEl.classList.remove('active');
          gunBodyMat.transparent = false; gunBodyMat.opacity = 1;
          gunDarkMat.transparent = false; gunDarkMat.opacity = 1;
          localPlayer._wasLocalImmune = false;
        }

        // Update local KO countdown ring smoothly at 60fps
        if (localPlayer.dead && localKODuration > 0) {
          const elapsed = performance.now() - localKOStart;
          const remaining = Math.max(0, localKODuration - elapsed);
          const frac = Math.max(0, Math.min(1, remaining / localKODuration));
          koRingProgressEl.style.strokeDashoffset = (KO_RING_CIRCUMFERENCE * (1 - frac)).toFixed(2);
          koTimerNumEl.textContent = (remaining / 1000).toFixed(1);
        }

        // Animate 5v5 Base Defense Energy Cores
        for (const bc of baseCoreObjects) {
          bc.crystal.rotation.y += dt * 1.4;
          bc.crystal.position.y = 2.8 + Math.sin(now * 0.003 + bc.team) * 0.22;
          bc.ring1.rotation.x += dt * 1.8;
          bc.ring1.rotation.y += dt * 1.1;
          bc.ring2.rotation.z -= dt * 1.5;
          bc.ring2.rotation.x += dt * 0.9;
        }

        // Animate chest lids smoothly (open while on cooldown, closed when ready)
        const nowEpochAnim = Date.now();
        for (const ch of chestMeshes) {
          const isOpen = nowEpochAnim < ch.data.openUntil;
          const targetAngle = isOpen ? -Math.PI * 0.62 : 0;
          ch.lidPivot.rotation.x += (targetAngle - ch.lidPivot.rotation.x) * Math.min(1, dt * 8);
        }

        // Animate dropped weapons (smooth arc pop-out from chest + gentle hover spin)
        for (const dId in droppedWeapons) {
          const entry = droppedWeapons[dId];
          const age = (now - entry.spawnTime) / 1000;
          if (entry.fromPos && age < 0.42) {
            const u = age / 0.42;
            const su = 1 - Math.pow(1 - u, 2);
            const arcH = Math.sin(u * Math.PI) * 1.25;
            entry.group.position.set(
              entry.fromPos.x + (entry.data.x - entry.fromPos.x) * su,
              entry.fromPos.y + (entry.data.y - entry.fromPos.y) * su + arcH,
              entry.fromPos.z + (entry.data.z - entry.fromPos.z) * su
            );
          } else {
            entry.group.position.set(entry.data.x, entry.data.y + Math.sin(age * 3.2) * 0.08, entry.data.z);
          }
          if (entry.gunPivot) entry.gunPivot.rotation.y += dt * 1.8;
        }

        // First-person camera with impact shake, crouch eye-drop, and dodge-roll tilt
        shakeIntensity = Math.max(0, shakeIntensity - dt * 1.6);
        const sx = (Math.random() - 0.5) * shakeIntensity;
        const sy = (Math.random() - 0.5) * shakeIntensity;
        const rollArc = localPlayer.rollTimer > 0 ? Math.sin((localPlayer.rollTimer / 0.28) * Math.PI) : 0;
        const eyeHeight = 1.7 - localPlayer.crouchAmt * 0.68 - rollArc * 0.22;

        camera.position.set(localPlayer.x + sx, localPlayer.y + eyeHeight + sy, localPlayer.z);
        camera.rotation.order = 'YXZ';
        camera.rotation.y = localPlayer.yaw;
        camera.rotation.x = localPlayer.pitch;
        camera.rotation.z = rollArc * -0.22 * (localPlayer.rollSide || 1);
        camera.updateMatrixWorld();

        // Update HP bar visibility strictly based on line-of-sight
        updateEntityHPVisibility();

        // Highlight crosshair when aimed directly over a visible enemy body, head, or enemy Base Core
        if (!localPlayer.dead && !isPaused && (pointerLocked || IS_MOBILE)) {
          const hoverPart = getCrosshairHoverPart();
          crosshairEl.classList.toggle('head-locked', hoverPart === 'head');
          crosshairEl.classList.toggle('locked', hoverPart === 'body' || hoverPart === 'base');

          // Auto-Fire (always on mobile; optional OFF-by-default toggle in Settings on desktop) with 210-300ms human reaction delay
          if (IS_MOBILE || settings.autoFire) {
            if (hoverPart) {
              if (mobAutoLockAt === 0 || now - mobAutoLastSeenAt > 450) {
                mobAutoLockAt = now;
                mobAutoReactionMs = 210 + Math.random() * 90;
              }
              mobAutoLastSeenAt = now;
              if (now - mobAutoLockAt >= mobAutoReactionMs) {
                tryShoot();
              }
            } else if (now - mobAutoLastSeenAt > 450) {
              mobAutoLockAt = 0;
            }
          }
        } else {
          crosshairEl.classList.remove('locked', 'head-locked');
          mobAutoLockAt = 0;
        }

        updateInteractPrompt();

        // Smooth gun recoil, reload tilt, look sway, and walk bob on the viewmodel
        let reloadTilt = 0;
        let reloadDrop = 0;
        if (localPlayer.reloading && !localPlayer.dead) {
          const rElapsed = now - localPlayer.reloadStart;
          const rProg = Math.min(1, rElapsed / Math.max(100, localPlayer.reloadDuration));
          const pctStr = (rProg * 100).toFixed(1) + '%';
          reloadFillEl.style.width = pctStr;
          chReloadFillEl.style.width = pctStr;
          const dipCurve = Math.sin(rProg * Math.PI);
          reloadTilt = -dipCurve * 0.55;
          reloadDrop = -dipCurve * 0.14;
          if (rProg >= 1) {
            localPlayer.reloading = false;
            localPlayer.ammoByWeapon[localPlayer.weaponIdx] = localPlayer.weapon.magSize;
            reloadTrackEl.classList.remove('active');
            chReloadEl.style.display = 'none';
            SFX.reloadDone();
            updateHUD();
          }
        }

        // Smooth Right-Click / Mobile Toggle ADS Zoom (FOV + centered gun viewmodel + crosshair zoom; disabled for melee/roll/reload)
        if (IS_MOBILE) {
          if (localPlayer.dead || isPaused || localPlayer.weapon.isMelee) adsDown = false;
          const sBtn = document.getElementById('mob-scope-btn');
          if (sBtn) {
            const on = !!adsDown;
            if (sBtn.classList.contains('active') !== on) {
              sBtn.classList.toggle('active', on);
              sBtn.textContent = on ? 'SCOPED' : 'SCOPE';
            }
          }
        }
        const wantAds = adsDown && (pointerLocked || IS_MOBILE) && !isPaused && !localPlayer.dead && !localPlayer.reloading && localPlayer.rollTimer <= 0 && !localPlayer.weapon.isMelee;
        adsAmt += ((wantAds ? 1 : 0) - adsAmt) * Math.min(1, dt * 13);
        const zoomFov = localPlayer.weaponIdx === 4 ? 34 : (localPlayer.weaponIdx === 6 ? 42 : 50);
        const targetFov = 75 - (75 - zoomFov) * adsAmt;
        if (Math.abs(camera.fov - targetFov) > 0.04) {
          camera.fov = targetFov;
          camera.updateProjectionMatrix();
        }
        const chScale = 1 - adsAmt * 0.42;
        crosshairEl.style.transform = `translate(-50%, -50%) scale(${chScale.toFixed(3)})`;

        gunRecoil = Math.max(0, gunRecoil - dt * (localPlayer.weapon.isMelee ? 1.8 : 1.45));
        const swayDecay = Math.min(1, dt * 10);
        swayX += (0 - swayX) * swayDecay;
        swayY += (0 - swayY) * swayDecay;
        const adsDamp = 1 - adsAmt * 0.65;
        const moveAmp = localPlayer.onGround ? Math.min(1, Math.hypot(localPlayer.vx, localPlayer.vz) / 9.5) : 0;
        const bobX = Math.cos(walkBobPhase * 0.5) * 0.014 * moveAmp * adsDamp;
        const bobY = Math.abs(Math.sin(walkBobPhase)) * -0.016 * moveAmp * adsDamp;

        const gx = 0.32 - adsAmt * 0.24;
        const gy = -0.28 + adsAmt * 0.08;
        const gz = -0.55 + adsAmt * 0.09;
        if (localPlayer.weapon.isMelee) {
          const slash = Math.sin(Math.min(1, gunRecoil / 0.32) * Math.PI);
          gunGroup.position.set(gx - slash * 0.28 + swayX + bobX, gy - slash * 0.08 + swayY + bobY, gz - slash * 0.22);
          gunGroup.rotation.set(-slash * 0.95, swayX * 1.4 + slash * 0.65, slash * 0.85);
        } else {
          gunGroup.position.set(gx + swayX * adsDamp + bobX, gy + swayY * adsDamp + bobY + gunRecoil * 0.12 + reloadDrop, gz + gunRecoil);
          gunGroup.rotation.x = gunRecoil * 0.45 + reloadTilt;
          gunGroup.rotation.y = swayX * 1.4;
          gunGroup.rotation.z = reloadTilt * 0.45;
        }

        // Animate first-person muzzle flash & barrel light decay
        if (muzzleFlashLife > 0) {
          muzzleFlashLife = Math.max(0, muzzleFlashLife - dt);
          const frac = muzzleFlashLife / muzzleFlashMax;
          const sc = muzzleFlashBaseScale * (0.65 + 0.55 * frac);
          muzzleFlashCore.scale.set(sc * 0.65, sc * 0.65, 1);
          muzzleFlashGlow.scale.set(sc * 1.45, sc * 1.45, 1);
          muzzleFlashCoreMat.opacity = Math.min(1, frac * 1.4);
          muzzleFlashGlowMat.opacity = frac * 0.95;
          muzzleLight.intensity = frac * (localPlayer.weaponIdx === 4 ? 5.5 : 3.2);
          if (muzzleFlashLife <= 0) {
            muzzleFlashCore.visible = false;
            muzzleFlashGlow.visible = false;
            muzzleLight.intensity = 0;
          }
        }
      }

      // Fade out world muzzle flashes (remote players & bots)
      for (let i = worldMuzzleFlashes.length - 1; i >= 0; i--) {
        const mf = worldMuzzleFlashes[i];
        mf.life -= dt;
        if (mf.life <= 0) {
          scene.remove(mf.sprite);
          mf.mat.dispose();
          worldMuzzleFlashes.splice(i, 1);
        } else {
          const frac = mf.life / mf.maxLife;
          mf.mat.opacity = frac;
          const sc = 0.5 + 0.5 * frac;
          mf.sprite.scale.set(sc, sc, 1);
        }
      }

      // Fade out active laser beams (and keep local beams anchored to moving gun muzzle)
      for (let i = activeBeams.length - 1; i >= 0; i--) {
        const b = activeBeams[i];
        b.life -= dt;
        if (b.life <= 0) {
          scene.remove(b.mesh);
          b.mat.dispose();
          b.haloMat.dispose();
          activeBeams.splice(i, 1);
        } else {
          if (b.attachToLocalMuzzle && isPlaying && !localPlayer.dead) {
            gunTip.getWorldPosition(_beamMuzzleTmp);
            _beamDirTmp.subVectors(b.end, _beamMuzzleTmp);
            const curDist = _beamDirTmp.length();
            if (curDist > 0.05) {
              b.mesh.position.copy(_beamMuzzleTmp).lerp(b.end, 0.5);
              b.mesh.scale.set(1, curDist, 1);
              b.mesh.quaternion.setFromUnitVectors(_beamUpVec, _beamDirTmp.divideScalar(curDist));
            }
          }
          const alpha = b.life / (b.maxLife || 0.15);
          b.mat.opacity = alpha;
          b.haloMat.opacity = alpha * 0.36;
        }
      }

      // Update KO / impact / sparkle particles
      for (let i = koParticles.length - 1; i >= 0; i--) {
        const pt = koParticles[i];
        pt.life -= dt;
        if (pt.life <= 0) {
          scene.remove(pt.mesh);
          pt.mat.dispose();
          koParticles.splice(i, 1);
        } else {
          pt.mesh.position.x += pt.vx * dt;
          pt.mesh.position.y += pt.vy * dt;
          pt.mesh.position.z += pt.vz * dt;
          pt.vy -= (pt.gravity !== undefined ? pt.gravity : 8.0) * dt;
          const frac = pt.life / (pt.maxLife || 0.4);
          pt.mat.opacity = frac;
          pt.mesh.scale.setScalar((pt.baseScale || 0.08) * (0.35 + 0.65 * frac));
        }
      }

      // Update expanding shockwave rings
      for (let i = fxRings.length - 1; i >= 0; i--) {
        const r = fxRings[i];
        r.life -= dt;
        if (r.life <= 0) {
          scene.remove(r.mesh);
          r.mat.dispose();
          fxRings.splice(i, 1);
        } else {
          const prog = 1 - (r.life / r.maxLife);
          const sc = r.startRadius + (r.endRadius - r.startRadius) * (1 - Math.pow(1 - prog, 2));
          r.mesh.scale.setScalar(sc);
          r.mat.opacity = (1 - prog) * 0.9;
          if (r.billboard) r.mesh.lookAt(camera.position);
        }
      }

      // Fade pooled dynamic FX flash lights (never removes lights from scene -> zero WebGL shader recompiles!)
      for (let i = 0; i < fxLights.length; i++) {
        const fl = fxLights[i];
        if (fl.life > 0) {
          fl.life -= dt;
          fl.light.intensity = fl.life <= 0 ? 0 : fl.maxIntensity * (fl.life / fl.maxLife);
        }
      }

      renderer.render(scene, camera);
    }

    // =========================================================
    function getEloTier(elo) {
      const val = Number(elo) || 1000;
      if (val >= 1700) return { name: 'RADIANT', color: '#39ff88' };
      if (val >= 1500) return { name: 'PLASMA', color: '#ff33cc' };
      if (val >= 1300) return { name: 'NEON', color: '#00ffff' };
      if (val >= 1100) return { name: 'GOLD', color: '#ffd700' };
      if (val >= 900) return { name: 'SILVER', color: '#c8d6e5' };
      return { name: 'BRONZE', color: '#cd7f32' };
    }

    // CLOUD ACCOUNT, ELO & MULTI-DEVICE SYNC CONTROLLER
    // =========================================================
    const ACCOUNT = (() => {
      const TOKEN_KEY = 'laser_auth_token_v1';
      const USER_KEY = 'laser_auth_user_v1';
      const UID_KEY = 'laser_auth_uid_v1';
      const ELO_KEY = 'laser_auth_elo_v1';
      const GUEST_ELO_KEY = 'laser_guest_elo_v1';
      let token = localStorage.getItem(TOKEN_KEY) || '';
      let accountUser = localStorage.getItem(USER_KEY) || '';
      let accountUid = Number(localStorage.getItem(UID_KEY)) || null;
      let accountElo = Number(localStorage.getItem(ELO_KEY)) || 1000;
      let accountEloGames = 0;
      let accountEloPeak = accountElo;
      let guestElo = Number(localStorage.getItem(GUEST_ELO_KEY)) || 1000;
      let authMode = 'login';
      let syncTimer = null;
      let isSyncing = false;

      const openBtn = document.getElementById('btn-open-account');
      const btnLabel = document.getElementById('acct-btn-label');
      const friendsOpenBtn = document.getElementById('btn-open-friends');
      const browserFriendsBtn = document.getElementById('btn-browser-friends');
      const lobbyInviteBtn = document.getElementById('btn-lobby-invite');
      const menuEloBadge = document.getElementById('menu-elo-badge');
      const menuEloTier = document.getElementById('menu-elo-tier');
      const menuEloVal = document.getElementById('menu-elo-val');
      const acctEloTier = document.getElementById('acct-elo-tier');
      const acctEloVal = document.getElementById('acct-elo-val');
      const acctEloSub = document.getElementById('acct-elo-sub');
      const modal = document.getElementById('account-modal');
      const outView = document.getElementById('acct-signed-out-view');
      const inView = document.getElementById('acct-signed-in-view');
      const tabLogin = document.getElementById('acct-tab-login');
      const tabReg = document.getElementById('acct-tab-register');
      const guestNote = document.getElementById('acct-guest-note');
      const userInp = document.getElementById('acct-user-input');
      const passInp = document.getElementById('acct-pass-input');
      const submitBtn = document.getElementById('btn-acct-submit');
      const signedNameEl = document.getElementById('acct-signed-name');
      const syncMetaEl = document.getElementById('acct-sync-meta');
      const statusEl = document.getElementById('acct-status-msg');

      window.LASER_API_BASE = API_BASE;
      window.getLaserAuthToken = () => token;

      function setStatus(msg, color = '#7ceeff') {
        if (!statusEl) return;
        statusEl.style.color = color;
        statusEl.textContent = msg || '';
      }

      function syncSocketPresence() {
        if (token) {
          const s = ensureOnlineSocket();
          if (s && s.connected) s.emit('auth', token);
        } else if (socket && socket.connected) {
          socket.emit('auth', '');
        }
      }

      function updateEloStats(elo, games, peak, uid) {
        if (typeof uid === 'number' && uid > 0) {
          accountUid = uid;
          localStorage.setItem(UID_KEY, String(uid));
        }
        if (typeof elo === 'number' && Number.isFinite(elo)) {
          accountElo = Math.max(100, Math.round(elo));
          localStorage.setItem(ELO_KEY, String(accountElo));
        }
        if (typeof games === 'number' && Number.isFinite(games)) {
          accountEloGames = Math.max(0, Math.round(games));
        }
        if (typeof peak === 'number' && Number.isFinite(peak)) {
          accountEloPeak = Math.max(accountElo, Math.round(peak));
        } else {
          accountEloPeak = Math.max(accountEloPeak, accountElo);
        }
        refreshUI();
      }

      function applyOnlineEloResult(res) {
        if (!res || typeof res.after !== 'number') return;
        if (res.isAccount && token) {
          accountElo = Math.max(100, Math.round(res.after));
          accountEloGames += 1;
          accountEloPeak = Math.max(accountEloPeak, accountElo);
          localStorage.setItem(ELO_KEY, String(accountElo));
          refreshUI();
        } else {
          guestElo = Math.max(100, Math.round(res.after));
          localStorage.setItem(GUEST_ELO_KEY, String(guestElo));
        }
      }

      function collectFullProfile() {
        let aiModel = null;
        try { aiModel = JSON.parse(localStorage.getItem('laser_ailab_model_v1') || 'null'); } catch (_) {}
        return {
          v: 1,
          username: accountUser || (localStorage.getItem('laser_username') || '').trim(),
          progression: PROGRESSION.exportState(),
          settings: {
            sens: settings.sens,
            invertY: settings.invertY,
            adMode: settings.adMode,
            musicVol: MUSIC.getVolumePct()
          },
          aiLab: aiModel
        };
      }

      function applyCloudProfile(profile, merge = false) {
        if (!profile || typeof profile !== 'object') return;
        if (profile.progression) {
          PROGRESSION.importState(profile.progression, merge);
        }
        if (profile.username) {
          const clean = String(profile.username).trim().slice(0, 16);
          if (clean) {
            localStorage.setItem('laser_username', clean);
            const uEl = document.getElementById('username-input');
            if (uEl) uEl.value = clean;
          }
        }
        if (profile.settings && typeof profile.settings === 'object') {
          if (typeof profile.settings.sens === 'number') {
            settings.sens = Math.max(0.25, Math.min(2.5, profile.settings.sens));
            localStorage.setItem('laser_sens', settings.sens);
          }
          if (typeof profile.settings.invertY === 'boolean') {
            settings.invertY = profile.settings.invertY;
            localStorage.setItem('laser_invertY', String(settings.invertY));
          }
          if (profile.settings.adMode === 'turn' || profile.settings.adMode === 'strafe') {
            settings.adMode = profile.settings.adMode;
            localStorage.setItem('laser_adMode_v3', settings.adMode);
          }
          if (typeof profile.settings.musicVol === 'number') {
            MUSIC.setVolume(profile.settings.musicVol);
          }
          if (settingsUIReady) syncSettingsUI();
        }
        if (profile.aiLab && typeof profile.aiLab === 'object') {
          try {
            const cur = JSON.parse(localStorage.getItem('laser_ailab_model_v1') || 'null');
            if (!merge || !cur || (profile.aiLab.samplesCount || 0) >= (cur.samplesCount || 0)) {
              localStorage.setItem('laser_ailab_model_v1', JSON.stringify(profile.aiLab));
            }
          } catch (_) {}
        }
      }

      function refreshUI() {
        const signedIn = !!(token && accountUser);
        const guestName = (document.getElementById('username-input')?.value || localStorage.getItem('laser_username') || '').trim();
        if (openBtn) openBtn.classList.toggle('signed-in', signedIn);
        if (btnLabel) {
          btnLabel.textContent = signedIn
            ? `ACCOUNT: ${accountUser}`
            : (guestName ? `GUEST: ${guestName}` : 'ACCOUNT (GUEST)');
        }
        if (friendsOpenBtn) friendsOpenBtn.style.display = signedIn ? 'flex' : 'none';
        if (browserFriendsBtn) browserFriendsBtn.style.display = signedIn ? 'inline-flex' : 'none';
        if (lobbyInviteBtn) lobbyInviteBtn.style.display = signedIn ? 'inline-block' : 'none';

        const tier = getEloTier(accountElo);
        if (menuEloBadge) {
          menuEloBadge.style.display = signedIn ? 'flex' : 'none';
          menuEloBadge.style.borderColor = tier.color;
        }
        if (menuEloTier) {
          menuEloTier.textContent = tier.name;
          menuEloTier.style.color = tier.color;
        }
        if (menuEloVal) menuEloVal.textContent = String(accountElo);

        if (acctEloTier) {
          acctEloTier.textContent = tier.name;
          acctEloTier.style.color = tier.color;
        }
        if (acctEloVal) acctEloVal.textContent = String(accountElo);
        if (acctEloSub) {
          acctEloSub.textContent = `PEAK: ${Math.max(accountEloPeak, accountElo)} \u2022 ${accountEloGames} ONLINE MATCH${accountEloGames === 1 ? '' : 'ES'}`;
        }

        if (outView) outView.style.display = signedIn ? 'none' : 'block';
        if (inView) inView.style.display = signedIn ? 'block' : 'none';
        if (signedNameEl) signedNameEl.textContent = accountUser || '';
        const guestInp = document.getElementById('acct-guest-name-input');
        if (guestInp && document.activeElement !== guestInp) guestInp.value = guestName;
        const editUserInp = document.getElementById('acct-edit-user-input');
        if (editUserInp && document.activeElement !== editUserInp) editUserInp.value = accountUser || '';
      }
      window.refreshAccountUI = refreshUI;

      function setMode(m) {
        authMode = m === 'register' ? 'register' : 'login';
        if (tabLogin) tabLogin.classList.toggle('active', authMode === 'login');
        if (tabReg) tabReg.classList.toggle('active', authMode === 'register');
        if (guestNote) guestNote.style.display = authMode === 'register' ? 'block' : 'none';
        if (submitBtn) submitBtn.textContent = authMode === 'register' ? 'CREATE ACCOUNT & SAVE PROGRESS' : 'LOG IN';
        if (passInp) passInp.autocomplete = authMode === 'register' ? 'new-password' : 'current-password';
        setStatus('');
      }

      async function pushSync(keepalive = false) {
        if (!token || isSyncing) return;
        isSyncing = true;
        if (syncMetaEl) syncMetaEl.textContent = 'Syncing to cloud...';
        try {
          const resp = await fetch(API_BASE + '/api/auth/sync', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
            body: JSON.stringify({ profile: collectFullProfile() }),
            keepalive
          });
          if (resp.status === 401) {
            signOutLocal('Session expired — please log in again.');
          } else if (resp.ok) {
            const syncData = await resp.json().catch(() => ({}));
            if (syncData && syncData.progression) {
              PROGRESSION.applyServerState(syncData.progression);
            }
            if (syncMetaEl) syncMetaEl.textContent = `Synced to cloud (${new Date().toLocaleTimeString()})`;
          }
        } catch (_) {
          if (syncMetaEl) syncMetaEl.textContent = 'Offline — will sync when reconnected.';
        } finally {
          isSyncing = false;
        }
      }

      function scheduleSync() {
        if (!token) return;
        clearTimeout(syncTimer);
        syncTimer = setTimeout(() => pushSync(false), 1200);
      }
      window.scheduleCloudSync = scheduleSync;

      function signOutLocal(msg = '') {
        token = '';
        accountUser = '';
        accountUid = null;
        accountElo = 1000;
        accountEloGames = 0;
        accountEloPeak = 1000;
        localStorage.removeItem(TOKEN_KEY);
        localStorage.removeItem(USER_KEY);
        localStorage.removeItem(UID_KEY);
        localStorage.removeItem(ELO_KEY);
        clearTimeout(syncTimer);
        syncSocketPresence();
        if (typeof FRIENDS !== 'undefined') FRIENDS.clearLocal();
        refreshUI();
        if (msg) setStatus(msg, '#ffaa44');
      }

      async function handleSubmit() {
        const u = (userInp?.value || '').trim();
        const p = passInp?.value || '';
        if (u.length < 2) { setStatus('Username must be at least 2 characters.', '#ff5577'); return; }
        if (p.length < 4) { setStatus('Password must be at least 4 characters.', '#ff5577'); return; }

        if (submitBtn) submitBtn.disabled = true;
        setStatus(authMode === 'register' ? 'Creating account & saving guest progress...' : 'Logging in...', '#7ceeff');
        try {
          const endpoint = authMode === 'register' ? '/api/auth/register' : '/api/auth/login';
          const payload = authMode === 'register'
            ? { username: u, password: p, guestProfile: collectFullProfile() }
            : { username: u, password: p };
          const resp = await fetch(API_BASE + endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
          });
          const data = await resp.json().catch(() => ({}));
          if (!resp.ok || !data.ok) {
            setStatus(data.error || 'Could not authenticate. Check connection.', '#ff5577');
            return;
          }
          token = data.token;
          accountUser = data.username;
          localStorage.setItem(TOKEN_KEY, token);
          localStorage.setItem(USER_KEY, accountUser);
          localStorage.setItem('laser_username', accountUser);
          const uEl = document.getElementById('username-input');
          if (uEl) uEl.value = accountUser;
          if (passInp) passInp.value = '';

          updateEloStats(data.elo, data.eloGames, data.eloPeak, data.userId);
          if (authMode === 'login' && data.profile) {
            applyCloudProfile(data.profile, false);
          } else {
            await pushSync(false);
          }
          refreshUI();
          syncSocketPresence();
          if (typeof FRIENDS !== 'undefined') FRIENDS.refresh();
          const wOverlay = document.getElementById('welcome-overlay');
          if (wOverlay && wOverlay.classList.contains('open')) {
            wOverlay.classList.remove('open');
          }
          setStatus(authMode === 'register' ? 'Account created & guest progress saved!' : 'Logged in! Progress loaded from cloud.', '#39ff88');
        } catch (_) {
          setStatus('Server unreachable — try again when online.', '#ff5577');
        } finally {
          if (submitBtn) submitBtn.disabled = false;
        }
      }

      if (openBtn) {
        openBtn.addEventListener('click', () => {
          initAudio();
          setStatus('');
          if (!token && userInp && !userInp.value) {
            userInp.value = (document.getElementById('username-input')?.value || localStorage.getItem('laser_username') || '').trim();
          }
          refreshUI();
          if (modal) modal.classList.add('open');
        });
      }
      const welcomeLoginBtn = document.getElementById('btn-welcome-login');
      if (welcomeLoginBtn) {
        welcomeLoginBtn.addEventListener('click', () => {
          initAudio();
          setMode('login');
          setStatus('');
          refreshUI();
          if (modal) modal.classList.add('open');
        });
      }
      document.getElementById('btn-acct-save-guest')?.addEventListener('click', () => {
        const inp = document.getElementById('acct-guest-name-input');
        const cleaned = (inp?.value || '').replace(/[^a-zA-Z0-9_\- ]/g, '').trim().slice(0, 16);
        if (cleaned.length < 2) { setStatus('Username must be at least 2 characters.', '#ff5577'); return; }
        localStorage.setItem('laser_username', cleaned);
        const uEl = document.getElementById('username-input');
        if (uEl) uEl.value = cleaned;
        if (inp) inp.value = cleaned;
        refreshUI();
        setStatus(`Guest username updated to ${cleaned}!`, '#39ff88');
      });
      document.getElementById('btn-acct-save-user')?.addEventListener('click', async () => {
        if (!token) return;
        const inp = document.getElementById('acct-edit-user-input');
        const newU = (inp?.value || '').replace(/[^a-zA-Z0-9_\- ]/g, '').trim().slice(0, 16);
        if (newU.length < 2) { setStatus('Username must be at least 2 characters.', '#ff5577'); return; }
        setStatus('Updating username...', '#7ceeff');
        try {
          const resp = await fetch(API_BASE + '/api/auth/update', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
            body: JSON.stringify({ newUsername: newU })
          });
          const data = await resp.json().catch(() => ({}));
          if (!resp.ok || !data.ok) { setStatus(data.error || 'Could not update username.', '#ff5577'); return; }
          token = data.token;
          accountUser = data.username;
          localStorage.setItem(TOKEN_KEY, token);
          localStorage.setItem(USER_KEY, accountUser);
          localStorage.setItem('laser_username', accountUser);
          const uEl = document.getElementById('username-input');
          if (uEl) uEl.value = accountUser;
          refreshUI();
          syncSocketPresence();
          scheduleSync();
          setStatus(`Username changed to ${accountUser}!`, '#39ff88');
        } catch (_) {
          setStatus('Server unreachable — try again when online.', '#ff5577');
        }
      });
      document.getElementById('btn-acct-save-pass')?.addEventListener('click', async () => {
        if (!token) return;
        const curP = document.getElementById('acct-cur-pass-input')?.value || '';
        const newP = document.getElementById('acct-new-pass-input')?.value || '';
        if (!curP) { setStatus('Enter your current password.', '#ff5577'); return; }
        if (newP.length < 4) { setStatus('New password must be at least 4 characters.', '#ff5577'); return; }
        setStatus('Updating password...', '#7ceeff');
        try {
          const resp = await fetch(API_BASE + '/api/auth/update', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
            body: JSON.stringify({ currentPassword: curP, newPassword: newP })
          });
          const data = await resp.json().catch(() => ({}));
          if (!resp.ok || !data.ok) { setStatus(data.error || 'Could not update password.', '#ff5577'); return; }
          if (data.token) { token = data.token; localStorage.setItem(TOKEN_KEY, token); }
          const cEl = document.getElementById('acct-cur-pass-input');
          const nEl = document.getElementById('acct-new-pass-input');
          if (cEl) cEl.value = '';
          if (nEl) nEl.value = '';
          setStatus('Password updated!', '#39ff88');
        } catch (_) {
          setStatus('Server unreachable — try again when online.', '#ff5577');
        }
      });
      document.getElementById('btn-acct-close')?.addEventListener('click', () => modal?.classList.remove('open'));
      tabLogin?.addEventListener('click', () => setMode('login'));
      tabReg?.addEventListener('click', () => setMode('register'));
      submitBtn?.addEventListener('click', handleSubmit);
      passInp?.addEventListener('keydown', (e) => { if (e.key === 'Enter') handleSubmit(); });
      document.getElementById('btn-acct-sync-now')?.addEventListener('click', () => pushSync(false));
      document.getElementById('btn-acct-logout')?.addEventListener('click', () => {
        signOutLocal('Logged out — playing as Guest on this device.');
      });
      document.getElementById('btn-acct-delete')?.addEventListener('click', () => {
        if (!token) return;
        showConfirmModal({
          title: 'DELETE ACCOUNT?',
          message: `Permanently delete your cloud account "${accountUser}"? Your cloud save will be erased and cannot be recovered.`,
          confirmLabel: 'DELETE ACCOUNT',
          onConfirm: async () => {
            setStatus('Deleting account...', '#ff8899');
            try {
              const resp = await fetch(API_BASE + '/api/auth/delete', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` }
              });
              const data = await resp.json().catch(() => ({}));
              if (!resp.ok || !data.ok) {
                setStatus(data.error || 'Could not delete account.', '#ff5577');
                return;
              }
              signOutLocal('Account permanently deleted.');
            } catch (_) {
              setStatus('Server unreachable — try again when online.', '#ff5577');
            }
          }
        });
      });

      window.addEventListener('pagehide', () => {
        if (token && syncTimer) {
          clearTimeout(syncTimer);
          syncTimer = null;
          pushSync(true);
        }
      });

      // Auto-restore & sync cloud save, ELO & live presence on startup if already signed in
      refreshUI();
      if (token) {
        fetch(API_BASE + '/api/auth/me', { headers: { 'Authorization': `Bearer ${token}` } })
          .then(r => r.ok ? r.json() : (r.status === 401 ? { expired: true } : null))
          .then(data => {
            if (!data) return;
            if (data.expired) { signOutLocal(); return; }
            if (data.ok) {
              accountUser = data.username || accountUser;
              localStorage.setItem(USER_KEY, accountUser);
              updateEloStats(data.elo, data.eloGames, data.eloPeak, data.userId);
              if (data.profile) applyCloudProfile(data.profile, true);
              refreshUI();
              syncSocketPresence();
              if (typeof FRIENDS !== 'undefined') FRIENDS.refresh();
              scheduleSync();
            }
          })
          .catch(() => {});
      }

      async function pullServerProgression() {
        if (!token) return;
        try {
          const r = await fetch(API_BASE + '/api/auth/me', { headers: { 'Authorization': `Bearer ${token}` } });
          if (!r.ok) return;
          const d = await r.json().catch(() => ({}));
          if (d && d.ok && d.profile && d.profile.progression) {
            PROGRESSION.applyServerState(d.profile.progression);
          }
        } catch (_) {}
      }

      async function claimOfflineMatchReward(payload) {
        if (!token) return;
        try {
          const r = await fetch(API_BASE + '/api/economy/offline-reward', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
            body: JSON.stringify(payload || {})
          });
          const d = await r.json().catch(() => ({}));
          if (r.ok && d && typeof d.crystals === 'number') {
            PROGRESSION.syncServerBalance(d.crystals);
          }
        } catch (_) {}
      }

      return {
        pushSync,
        scheduleSync,
        pullServerProgression,
        claimOfflineMatchReward,
        getToken: () => token,
        isSignedIn: () => !!(token && accountUser),
        getUserId: () => accountUid,
        getUsername: () => accountUser,
        getElo: () => accountElo,
        getGuestElo: () => guestElo,
        syncServerElo: (elo, uid) => updateEloStats(elo, undefined, undefined, uid),
        applyOnlineEloResult
      };
    })();

    // =========================================================
    // FRIENDS SYSTEM CONTROLLER (LOGGED-IN ACCOUNTS ONLY)
    // =========================================================
    const FRIENDS = (() => {
      const modal = document.getElementById('friends-modal');
      const addInput = document.getElementById('friend-add-input');
      const addBtn = document.getElementById('btn-friend-add');
      const tabList = document.getElementById('friends-tab-list');
      const tabReqs = document.getElementById('friends-tab-reqs');
      const countVal = document.getElementById('friends-count-val');
      const reqBadge = document.getElementById('friends-req-badge');
      const tabBadge = document.getElementById('friends-tab-badge');
      const browserBadge = document.getElementById('browser-friends-badge');
      const statusEl = document.getElementById('friends-status-msg');
      const bodyEl = document.getElementById('friends-list-body');
      const inviteToast = document.getElementById('friend-invite-toast');
      const inviteMsg = document.getElementById('invite-toast-msg');
      const notifyToast = document.getElementById('friend-notify-toast');

      let activeTab = 'list';
      let friendsList = [];
      let incomingList = [];
      let outgoingList = [];
      let knownIds = new Set();
      let pendingInvite = null;
      let inviteHideTimer = null;
      let notifyHideTimer = null;
      let pollTimer = null;

      function setStatus(msg, color = '#7ceeff') {
        if (!statusEl) return;
        statusEl.style.color = color;
        statusEl.textContent = msg || '';
      }

      function showNotify(msg) {
        if (!notifyToast || !msg) return;
        notifyToast.textContent = msg;
        notifyToast.classList.add('open');
        clearTimeout(notifyHideTimer);
        notifyHideTimer = setTimeout(() => notifyToast.classList.remove('open'), 4500);
      }

      function updateBadges() {
        const inc = incomingList.length;
        if (countVal) countVal.textContent = String(friendsList.length);
        for (const el of [reqBadge, tabBadge, browserBadge]) {
          if (!el) continue;
          el.textContent = String(inc);
          el.style.display = inc > 0 ? 'inline-flex' : 'none';
        }
      }

      function formatModeLabel(m) {
        return m === 'base_defense' ? 'BASE' : (m === 'ascend' ? 'ASCEND' : 'LASER');
      }

      function render() {
        if (!bodyEl) return;
        if (activeTab === 'list') {
          if (friendsList.length === 0) {
            bodyEl.innerHTML = `<div class="friends-empty">No friends yet.<br/>Enter a player's username above to send a friend request!</div>`;
            return;
          }
          bodyEl.innerHTML = friendsList.map((f) => {
            const tier = f.tier || getEloTier(f.elo);
            const statusText = f.status === 'in_lobby'
              ? `IN LOBBY \u2022 ${escapeHtml(f.lobbyName || formatModeLabel(f.gameMode))}${f.isPrivate ? ' (PRIVATE)' : ''}`
              : (f.status === 'in_match'
                ? `IN MATCH \u2022 ${formatModeLabel(f.gameMode)}`
                : (f.status === 'online' ? 'ONLINE' : 'OFFLINE'));
            const canInvite = inWaitingLobby && f.status !== 'offline' && f.status !== 'in_match';
            const canJoin = !isPlaying && f.status === 'in_lobby' && f.lobbyId && !f.isPrivate;
            return `<div class="friend-row">
              <div class="friend-row-left">
                <span class="friend-presence-dot ${escapeHtml(f.status || 'offline')}"></span>
                <div class="friend-meta">
                  <div class="friend-name-line">
                    <span class="friend-name">${escapeHtml(f.username)}</span>
                    <span class="lobby-elo-pill" style="color:${tier.color}">${tier.name} ${f.elo || 1000}</span>
                  </div>
                  <div class="friend-status-txt">${statusText}</div>
                </div>
              </div>
              <div class="friend-actions">
                ${canInvite ? `<button class="friend-btn accept" type="button" data-f-act="invite" data-f-id="${f.id}">INVITE</button>` : ''}
                ${canJoin ? `<button class="friend-btn" type="button" data-f-act="join" data-f-lobby="${escapeHtml(f.lobbyId)}">JOIN</button>` : ''}
                <button class="friend-btn danger" type="button" data-f-act="remove" data-f-id="${f.id}" data-f-name="${escapeHtml(f.username)}" title="Remove Friend">&times;</button>
              </div>
            </div>`;
          }).join('');
        } else {
          if (incomingList.length === 0 && outgoingList.length === 0) {
            bodyEl.innerHTML = `<div class="friends-empty">No pending friend requests.</div>`;
            return;
          }
          let html = '';
          if (incomingList.length > 0) {
            html += `<div class="friends-subhead">INCOMING REQUESTS (${incomingList.length})</div>`;
            html += incomingList.map((r) => {
              const tier = r.tier || getEloTier(r.elo);
              return `<div class="friend-row">
                <div class="friend-row-left">
                  <div class="friend-meta">
                    <div class="friend-name-line">
                      <span class="friend-name">${escapeHtml(r.username)}</span>
                      <span class="lobby-elo-pill" style="color:${tier.color}">${tier.name} ${r.elo || 1000}</span>
                    </div>
                    <div class="friend-status-txt">Wants to be your friend</div>
                  </div>
                </div>
                <div class="friend-actions">
                  <button class="friend-btn accept" type="button" data-f-act="accept" data-f-id="${r.id}">ACCEPT</button>
                  <button class="friend-btn danger" type="button" data-f-act="decline" data-f-id="${r.id}">DECLINE</button>
                </div>
              </div>`;
            }).join('');
          }
          if (outgoingList.length > 0) {
            html += `<div class="friends-subhead" style="margin-top:8px;">SENT REQUESTS (${outgoingList.length})</div>`;
            html += outgoingList.map((r) => {
              const tier = r.tier || getEloTier(r.elo);
              return `<div class="friend-row">
                <div class="friend-row-left">
                  <div class="friend-meta">
                    <div class="friend-name-line">
                      <span class="friend-name">${escapeHtml(r.username)}</span>
                      <span class="lobby-elo-pill" style="color:${tier.color}">${tier.name} ${r.elo || 1000}</span>
                    </div>
                    <div class="friend-status-txt">Pending response...</div>
                  </div>
                </div>
                <div class="friend-actions">
                  <button class="friend-btn danger" type="button" data-f-act="cancel" data-f-id="${r.id}">CANCEL</button>
                </div>
              </div>`;
            }).join('');
          }
          bodyEl.innerHTML = html;
        }
      }

      async function refresh() {
        const tok = ACCOUNT.getToken();
        if (!tok) return;
        try {
          const resp = await fetch(API_BASE + '/api/friends', {
            headers: { 'Authorization': `Bearer ${tok}` }
          });
          const data = await resp.json().catch(() => ({}));
          if (!resp.ok || !data.ok) return;
          friendsList = Array.isArray(data.friends) ? data.friends : [];
          incomingList = Array.isArray(data.incoming) ? data.incoming : [];
          outgoingList = Array.isArray(data.outgoing) ? data.outgoing : [];
          knownIds = new Set([
            ...friendsList.map(f => f.id),
            ...incomingList.map(f => f.id),
            ...outgoingList.map(f => f.id)
          ]);
          updateBadges();
          if (modal && modal.classList.contains('open')) render();
        } catch (_) {}
      }

      async function sendRequest(rawUsername, quiet = false) {
        const tok = ACCOUNT.getToken();
        if (!tok) { setStatus('Log in to add friends.', '#ff5577'); return; }
        const uname = String(rawUsername || '').trim();
        if (uname.length < 2) { setStatus('Enter a username (min 2 chars).', '#ff5577'); return; }
        if (!quiet) setStatus('Sending request...', '#7ceeff');
        try {
          const resp = await fetch(API_BASE + '/api/friends/request', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${tok}` },
            body: JSON.stringify({ username: uname })
          });
          const data = await resp.json().catch(() => ({}));
          if (!resp.ok || !data.ok) {
            const err = data.error || 'Could not send request.';
            if (quiet) showNotify(err);
            else setStatus(err, '#ff5577');
            return;
          }
          if (addInput && !quiet) addInput.value = '';
          const okMsg = data.message || 'Friend request sent!';
          if (quiet) showNotify(okMsg);
          else setStatus(okMsg, '#39ff88');
          refresh();
        } catch (_) {
          if (!quiet) setStatus('Server unreachable.', '#ff5577');
        }
      }

      async function respond(userId, action) {
        const tok = ACCOUNT.getToken();
        if (!tok) return;
        try {
          const resp = await fetch(API_BASE + '/api/friends/respond', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${tok}` },
            body: JSON.stringify({ userId, action })
          });
          const data = await resp.json().catch(() => ({}));
          if (resp.ok && data.ok) {
            setStatus(action === 'accept' ? 'Friend added!' : 'Request declined.', action === 'accept' ? '#39ff88' : '#ffaa44');
            refresh();
          } else {
            setStatus(data.error || 'Could not update request.', '#ff5577');
          }
        } catch (_) {
          setStatus('Server unreachable.', '#ff5577');
        }
      }

      async function removeFriend(userId) {
        const tok = ACCOUNT.getToken();
        if (!tok) return;
        try {
          const resp = await fetch(API_BASE + '/api/friends/remove', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${tok}` },
            body: JSON.stringify({ userId })
          });
          if (resp.ok) {
            setStatus('Updated friends list.', '#ffaa44');
            refresh();
          }
        } catch (_) {}
      }

      function openModal() {
        if (!ACCOUNT.isSignedIn()) return;
        initAudio();
        setStatus('');
        setTab(incomingList.length > 0 && friendsList.length === 0 ? 'reqs' : activeTab);
        if (modal) modal.classList.add('open');
        render();
        refresh();
        clearInterval(pollTimer);
        pollTimer = setInterval(() => {
          if (modal && modal.classList.contains('open')) refresh();
          else clearInterval(pollTimer);
        }, 8000);
      }

      function closeModal() {
        if (modal) modal.classList.remove('open');
        clearInterval(pollTimer);
      }

      function setTab(t) {
        activeTab = t === 'reqs' ? 'reqs' : 'list';
        if (tabList) tabList.classList.toggle('active', activeTab === 'list');
        if (tabReqs) tabReqs.classList.toggle('active', activeTab === 'reqs');
        render();
      }

      function showInvite(inv) {
        if (!inv || !inv.lobbyId) return;
        if (isPlaying) {
          showNotify(`${inv.fromUsername} invited you to ${inv.lobbyName || 'a lobby'}!`);
          return;
        }
        pendingInvite = inv;
        const modeLbl = formatModeLabel(inv.gameMode);
        if (inviteMsg) {
          inviteMsg.textContent = `${inv.fromUsername} invited you to ${inv.lobbyName || 'Arena Lobby'} (${modeLbl})`;
        }
        if (inviteToast) inviteToast.classList.add('open');
        clearTimeout(inviteHideTimer);
        inviteHideTimer = setTimeout(() => {
          pendingInvite = null;
          if (inviteToast) inviteToast.classList.remove('open');
        }, 25000);
      }

      function dismissInvite() {
        pendingInvite = null;
        clearTimeout(inviteHideTimer);
        if (inviteToast) inviteToast.classList.remove('open');
      }

      function clearLocal() {
        friendsList = [];
        incomingList = [];
        outgoingList = [];
        knownIds.clear();
        updateBadges();
        closeModal();
        dismissInvite();
      }

      document.getElementById('btn-open-friends')?.addEventListener('click', openModal);
      document.getElementById('btn-browser-friends')?.addEventListener('click', openModal);
      document.getElementById('btn-lobby-invite')?.addEventListener('click', openModal);
      document.getElementById('btn-friends-close')?.addEventListener('click', closeModal);
      modal?.addEventListener('click', (e) => { if (e.target === modal) closeModal(); });
      tabList?.addEventListener('click', () => setTab('list'));
      tabReqs?.addEventListener('click', () => setTab('reqs'));
      addBtn?.addEventListener('click', () => sendRequest(addInput?.value || ''));
      addInput?.addEventListener('keydown', (e) => { if (e.key === 'Enter') sendRequest(addInput.value); });

      bodyEl?.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-f-act]');
        if (!btn) return;
        const act = btn.getAttribute('data-f-act');
        const fid = Number(btn.getAttribute('data-f-id'));
        if (act === 'accept') { respond(fid, 'accept'); return; }
        if (act === 'decline') { respond(fid, 'decline'); return; }
        if (act === 'cancel') { removeFriend(fid); return; }
        if (act === 'remove') {
          const fname = btn.getAttribute('data-f-name') || 'this friend';
          showConfirmModal({
            title: 'REMOVE FRIEND?',
            message: `Remove ${fname} from your friends list?`,
            confirmLabel: 'REMOVE',
            onConfirm: () => removeFriend(fid)
          });
          return;
        }
        if (act === 'invite') {
          const s = ensureOnlineSocket();
          if (s && s.connected) {
            s.emit('inviteFriend', { friendId: fid });
          } else {
            setStatus('Not connected to online server.', '#ff5577');
          }
          return;
        }
        if (act === 'join') {
          const lid = btn.getAttribute('data-f-lobby');
          if (!lid) return;
          closeModal();
          document.getElementById('account-modal')?.classList.remove('open');
          connectOnlineWithAction('joinLobbyById', { lobbyId: lid });
        }
      });

      document.getElementById('btn-invite-accept')?.addEventListener('click', () => {
        if (!pendingInvite || isPlaying) { dismissInvite(); return; }
        const inv = pendingInvite;
        dismissInvite();
        closeModal();
        document.getElementById('account-modal')?.classList.remove('open');
        if (winnerScreenActive) {
          clearWinnerStage();
          winnerOverlayEl.style.display = 'none';
          winnerScreenActive = false;
        }
        connectOnlineWithAction('joinLobbyById', { lobbyId: inv.lobbyId, code: inv.code || '' });
      });
      document.getElementById('btn-invite-dismiss')?.addEventListener('click', dismissInvite);

      return {
        refresh,
        sendRequest,
        openModal,
        closeModal,
        showInvite,
        showNotify,
        setStatus,
        clearLocal,
        isFriendOrPending: (uid) => knownIds.has(uid)
      };
    })();

    // =========================================================
    // GLOBAL ELO LEADERBOARD CONTROLLER
    // =========================================================
    const LEADERBOARD = (() => {
      const modal = document.getElementById('leaderboard-modal');
      const subtitleEl = document.getElementById('lb-subtitle');
      const bodyEl = document.getElementById('leaderboard-list-body');
      const meBarEl = document.getElementById('leaderboard-me-bar');

      async function load() {
        if (!bodyEl) return;
        bodyEl.innerHTML = `<div class="friends-empty">Loading global rankings...</div>`;
        try {
          const headers = {};
          const tok = ACCOUNT.getToken();
          if (tok) headers['Authorization'] = `Bearer ${tok}`;
          const resp = await fetch(API_BASE + '/api/leaderboard?t=' + Date.now(), { headers, cache: 'no-store' });
          const data = await resp.json().catch(() => ({}));
          if (!resp.ok || !data.ok) {
            bodyEl.innerHTML = `<div class="friends-empty">${escapeHtml(data.error || 'Could not load global leaderboard.')}</div>`;
            if (meBarEl) meBarEl.style.display = 'none';
            return;
          }

          const total = Number(data.totalPlayers) || 0;
          const leaders = Array.isArray(data.leaders) ? data.leaders : [];
          if (subtitleEl) {
            subtitleEl.textContent = `TOP ${Math.min(50, leaders.length)} OF ${total} RANKED ACCOUNT${total === 1 ? '' : 'S'} \u2022 PLAY ONLINE TO CLIMB`;
          }

          const signedIn = ACCOUNT.isSignedIn();
          const myUid = ACCOUNT.getUserId();

          if (leaders.length === 0) {
            bodyEl.innerHTML = `<div class="friends-empty">No ranked accounts yet.<br/>Create an account and play online to claim #1!</div>`;
          } else {
            bodyEl.innerHTML = leaders.map((p) => {
              const tier = p.tier || getEloTier(p.elo);
              const isMe = signedIn && myUid && p.id === myUid;
              const rankCls = p.rank <= 3 ? `rank-${p.rank}` : '';
              const canAdd = signedIn && !isMe && !FRIENDS.isFriendOrPending(p.id);
              const addBtn = canAdd
                ? `<button class="lobby-add-friend-btn" type="button" data-lb-add="${escapeHtml(p.username)}">+ FRIEND</button>`
                : '';
              const dotCls = p.online ? 'online' : 'offline';
              return `<div class="lb-row ${rankCls} ${isMe ? 'is-me' : ''}">
                <div class="lb-row-left">
                  <span class="lb-rank">#${p.rank}</span>
                  <span class="friend-presence-dot ${dotCls}" title="${p.online ? 'Online now' : 'Offline'}"></span>
                  <div class="lb-user-wrap">
                    <div class="lb-user-line">
                      <span class="lb-username">${escapeHtml(p.username)}${isMe ? ' (YOU)' : ''}</span>
                      <span class="lobby-elo-pill" style="color:${tier.color}">${tier.name}</span>
                    </div>
                    <div class="lb-meta">${p.eloGames} online match${p.eloGames === 1 ? '' : 'es'} &bull; Peak ${p.eloPeak}</div>
                  </div>
                </div>
                <div class="lb-row-right">
                  ${addBtn}
                  <span class="lb-elo-score" style="color:${tier.color}">${p.elo}</span>
                </div>
              </div>`;
            }).join('');
          }

          if (meBarEl) {
            if (data.me) {
              const t = data.me.tier || getEloTier(data.me.elo);
              meBarEl.innerHTML = `<span>YOUR RANK: #${data.me.rank} / ${total}</span><span style="display:flex;align-items:center;gap:8px;"><span class="lobby-elo-pill" style="color:${t.color}">${t.name}</span><span style="color:#fff">${data.me.elo} ELO</span></span>`;
              meBarEl.style.display = 'flex';
            } else if (!signedIn) {
              meBarEl.innerHTML = `<span>PLAYING AS GUEST</span><span style="color:#8ccae8">LOG IN TO APPEAR ON THE GLOBAL LEADERBOARD</span>`;
              meBarEl.style.display = 'flex';
            } else {
              meBarEl.style.display = 'none';
            }
          }
        } catch (_) {
          bodyEl.innerHTML = `<div class="friends-empty">Server unreachable — try again when online.</div>`;
          if (meBarEl) meBarEl.style.display = 'none';
        }
      }

      function openModal() {
        initAudio();
        if (modal) modal.classList.add('open');
        load();
      }

      function closeModal() {
        if (modal) modal.classList.remove('open');
      }

      document.getElementById('btn-open-leaderboard')?.addEventListener('click', openModal);
      document.getElementById('btn-browser-leaderboard')?.addEventListener('click', openModal);
      document.getElementById('menu-elo-badge')?.addEventListener('click', openModal);
      document.getElementById('btn-lb-refresh')?.addEventListener('click', load);
      document.getElementById('btn-lb-close')?.addEventListener('click', closeModal);
      modal?.addEventListener('click', (e) => { if (e.target === modal) closeModal(); });

      bodyEl?.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-lb-add]');
        if (!btn || btn.disabled) return;
        const uname = btn.getAttribute('data-lb-add');
        if (!uname) return;
        btn.disabled = true;
        btn.textContent = 'SENT';
        FRIENDS.sendRequest(uname, true);
      });

      return { openModal, closeModal, load };
    })();

    animate();

    function syncViewportSize() {
      const w = Math.max(1, window.innerWidth || document.documentElement.clientWidth || 1);
      const h = Math.max(1, window.innerHeight || document.documentElement.clientHeight || 1);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
    }
    window.addEventListener('resize', syncViewportSize);
    window.addEventListener('orientationchange', () => setTimeout(syncViewportSize, 120));
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', syncViewportSize);
    }
  })();
