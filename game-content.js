let isPlaying = false;
    window.addEventListener('error', (ev) => {
      try {
        const st = document.getElementById('status-msg');
        if (st && !st.textContent && ev && ev.message) {
          st.style.color = '#ff5577';
          st.textContent = `ERR: ${ev.message}`;
        }
      } catch (_) {}
    });
    // =========================================================
    // 10 WEAPONS (DIFFERENT RANGES, DAMAGE, RELOAD & SHOTS PER FIRE)
    // =========================================================
    const WEAPONS = [
      {
        idx: 0,
        name: 'PULSE CARBINE',
        rarity: 'COMMON',
        rarityColor: '#cccccc',
        ability: 'Balanced standard laser',
        damage: 18,
        headMult: 2.0,
        fireRate: 260,
        pellets: 1,
        burst: 1,
        spread: 0.006,
        range: 48,
        magSize: 18,
        reloadMs: 1350,
        knockback: 0.58,
        speedMult: 1.0,
        shake: 0.05
      },
      {
        idx: 1,
        name: 'TWIN STRIKER',
        rarity: 'RARE',
        rarityColor: '#00aaff',
        ability: '2-beam rapid dual blaster',
        damage: 13,
        headMult: 1.8,
        fireRate: 175,
        pellets: 2,
        burst: 1,
        spread: 0.022,
        range: 44,
        magSize: 16,
        reloadMs: 1450,
        knockback: 0.46,
        speedMult: 1.06,
        shake: 0.06
      },
      {
        idx: 2,
        name: 'NOVA SCATTER',
        rarity: 'EPIC',
        rarityColor: '#cc44ff',
        ability: '5-beam close shotgun',
        damage: 11,
        headMult: 1.7,
        fireRate: 620,
        pellets: 5,
        burst: 1,
        spread: 0.075,
        range: 26,
        magSize: 6,
        reloadMs: 1900,
        knockback: 1.48,
        speedMult: 0.96,
        shake: 0.14
      },
      {
        idx: 3,
        name: 'VORTEX SMG',
        rarity: 'RARE',
        rarityColor: '#00aaff',
        ability: 'Ultra fire rate + speed boost',
        damage: 10,
        headMult: 1.75,
        fireRate: 92,
        pellets: 1,
        burst: 1,
        spread: 0.030,
        range: 34,
        magSize: 32,
        reloadMs: 1200,
        knockback: 0.30,
        speedMult: 1.20,
        shake: 0.04
      },
      {
        idx: 4,
        name: 'HYPER RAILGUN',
        rarity: 'LEGENDARY',
        rarityColor: '#ffbb00',
        ability: 'Long-range high-impact sniper',
        damage: 52,
        headMult: 2.2,
        fireRate: 920,
        pellets: 1,
        burst: 1,
        spread: 0.001,
        range: 92,
        magSize: 4,
        reloadMs: 2200,
        knockback: 2.1,
        speedMult: 0.94,
        shake: 0.22
      },
      {
        idx: 5,
        name: 'TRIPLE PULSE',
        rarity: 'RARE',
        rarityColor: '#00aaff',
        ability: '3-round sequential burst rifle',
        damage: 15,
        headMult: 1.9,
        fireRate: 460,
        pellets: 1,
        burst: 3,
        burstGap: 68,
        spread: 0.011,
        range: 58,
        magSize: 21,
        reloadMs: 1500,
        knockback: 0.44,
        speedMult: 1.02,
        shake: 0.055
      },
      {
        idx: 6,
        name: 'SOLAR DMR',
        rarity: 'EPIC',
        rarityColor: '#cc44ff',
        ability: 'Precision marksman laser',
        damage: 34,
        headMult: 2.15,
        fireRate: 430,
        pellets: 1,
        burst: 1,
        spread: 0.002,
        range: 78,
        magSize: 8,
        reloadMs: 1750,
        knockback: 1.05,
        speedMult: 0.98,
        shake: 0.11
      },
      {
        idx: 7,
        name: 'NEON KNIFE',
        rarity: 'MELEE',
        rarityColor: '#ff4488',
        ability: 'Fast melee slash + max sprint',
        isMelee: true,
        damage: 48,
        headMult: 1.56,
        fireRate: 360,
        pellets: 1,
        burst: 1,
        spread: 0.0,
        range: 3.6,
        magSize: 999,
        reloadMs: 0,
        knockback: 1.15,
        speedMult: 1.30,
        shake: 0.07
      },
      {
        idx: 8,
        name: 'ARC SHREDDER',
        rarity: 'LEGENDARY',
        rarityColor: '#ffbb00',
        ability: '8-beam mega shock-shotgun',
        damage: 10,
        headMult: 1.65,
        fireRate: 780,
        pellets: 8,
        burst: 1,
        spread: 0.11,
        range: 22,
        magSize: 4,
        reloadMs: 2150,
        knockback: 2.0,
        speedMult: 0.95,
        shake: 0.19
      },
      {
        idx: 9,
        name: 'ION PISTOL',
        rarity: 'UNCOMMON',
        rarityColor: '#39ff14',
        ability: 'Fast reload + max mobility',
        damage: 22,
        headMult: 2.1,
        fireRate: 220,
        pellets: 1,
        burst: 1,
        spread: 0.005,
        range: 46,
        magSize: 12,
        reloadMs: 850,
        knockback: 0.50,
        speedMult: 1.24,
        shake: 0.045
      }
    ];

    const NEON_COLORS = [
      '#00ffff', '#ff00ff', '#39ff14', '#ff6600', '#0088ff',
      '#ffff00', '#ff0055', '#aa00ff', '#00ffaa', '#ff3399'
    ];

    // Dynamic spawn points & arena metadata populated by rebuildMap(seed, opts)
    const TEAM_COLORS = ['#00ffff', '#ff00ff'];
    const TEAM_NAMES = ['CYAN TEAM', 'MAGENTA TEAM'];
    const BASE_MAX_HP = 1000;
    let SPAWN_POINTS = [{ x: 0, y: 0, z: -45 }, { x: 0, y: 0, z: 45 }];
    let TEAM_SPAWNS = [[], []];
    let currentGameMode = 'ffa';       // 'ffa' | 'base_defense'
    let currentMapSize = 'medium';     // 'small' | 'medium' | 'large'
    let currentMapHalfSize = 60;
    let baseHp = [BASE_MAX_HP, BASE_MAX_HP];
    const baseCoreObjects = [];        // [{ team, x, y, z, group, crystal, ring1, ring2, hitMesh }]
    const BASE_HIT_MESHES = [];

    // =========================================================
    // DEEP, EXPLOSIVE WEB AUDIO SYNTH ENGINE
    // =========================================================
    let audioCtx = null;
    let noiseBuffer = null;
    let sfxMaster = null;

    function initAudio() {
      if (!audioCtx) {
        audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        // Master dynamics compressor so deep sub-bass and explosive hits stay tight & loud without clipping
        const comp = audioCtx.createDynamicsCompressor();
        comp.threshold.setValueAtTime(-14, audioCtx.currentTime);
        comp.knee.setValueAtTime(16, audioCtx.currentTime);
        comp.ratio.setValueAtTime(6, audioCtx.currentTime);
        comp.attack.setValueAtTime(0.003, audioCtx.currentTime);
        comp.release.setValueAtTime(0.14, audioCtx.currentTime);
        const masterGain = audioCtx.createGain();
        masterGain.gain.setValueAtTime(0.92, audioCtx.currentTime);
        comp.connect(masterGain);
        masterGain.connect(audioCtx.destination);
        sfxMaster = comp;

        // Pre-build 0.8s white noise buffer for explosive rumbles & crisp transients
        const len = Math.floor(audioCtx.sampleRate * 0.8);
        noiseBuffer = audioCtx.createBuffer(1, len, audioCtx.sampleRate);
        const data = noiseBuffer.getChannelData(0);
        for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      }
      if (audioCtx.state === 'suspended') audioCtx.resume();
      MUSIC.start();
    }

    function playFilteredTone(freqStart, freqEnd, duration, type = 'sawtooth', gainVal = 0.16, filterStart = 1200, filterEnd = 180, delay = 0) {
      if (!audioCtx || !sfxMaster) return;
      const t0 = audioCtx.currentTime + delay;
      const osc = audioCtx.createOscillator();
      const filter = audioCtx.createBiquadFilter();
      const gain = audioCtx.createGain();

      osc.type = type;
      osc.frequency.setValueAtTime(freqStart, t0);
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), t0 + duration);

      filter.type = 'lowpass';
      filter.Q.setValueAtTime(2.6, t0);
      filter.frequency.setValueAtTime(filterStart, t0);
      filter.frequency.exponentialRampToValueAtTime(Math.max(35, filterEnd), t0 + duration);

      gain.gain.setValueAtTime(0.001, t0);
      gain.gain.linearRampToValueAtTime(gainVal, t0 + 0.004);
      gain.gain.exponentialRampToValueAtTime(0.001, t0 + duration);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(sfxMaster);
      osc.start(t0);
      osc.stop(t0 + duration + 0.02);
    }

    function playSubPunch(freqStart, freqEnd, duration, gainVal = 0.28, delay = 0) {
      if (!audioCtx || !sfxMaster) return;
      const t0 = audioCtx.currentTime + delay;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freqStart, t0);
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), t0 + duration);

      gain.gain.setValueAtTime(0.001, t0);
      gain.gain.linearRampToValueAtTime(gainVal, t0 + 0.004);
      gain.gain.exponentialRampToValueAtTime(0.001, t0 + duration);

      osc.connect(gain);
      gain.connect(sfxMaster);
      osc.start(t0);
      osc.stop(t0 + duration + 0.02);
    }

    function playNoiseBurst(duration, cutoff, gainVal = 0.12, delay = 0, filterType = 'lowpass', q = 1.0) {
      if (!audioCtx || !noiseBuffer || !sfxMaster) return;
      const t0 = audioCtx.currentTime + delay;
      const src = audioCtx.createBufferSource();
      src.buffer = noiseBuffer;
      const filter = audioCtx.createBiquadFilter();
      filter.type = filterType;
      filter.Q.setValueAtTime(q, t0);
      filter.frequency.setValueAtTime(cutoff, t0);
      if (filterType === 'lowpass') {
        filter.frequency.exponentialRampToValueAtTime(Math.max(55, cutoff * 0.14), t0 + duration);
      }
      const gain = audioCtx.createGain();
      gain.gain.setValueAtTime(0.001, t0);
      gain.gain.linearRampToValueAtTime(gainVal, t0 + 0.004);
      gain.gain.exponentialRampToValueAtTime(0.001, t0 + duration);
      src.connect(filter);
      filter.connect(gain);
      gain.connect(sfxMaster);
      src.start(t0);
      src.stop(t0 + duration + 0.02);
    }

    const SFX = {
      shoot: (weaponIdx = 0) => {
        if (weaponIdx === 4) {
          // Hyper Railgun: seismic deep cannon detonation + plasma tail
          playSubPunch(125, 22, 0.48, 0.46);
          playFilteredTone(240, 34, 0.44, 'sawtooth', 0.28, 1500, 95);
          playFilteredTone(110, 26, 0.46, 'triangle', 0.26, 520, 65);
          playNoiseBurst(0.28, 1300, 0.24);
          playNoiseBurst(0.05, 3200, 0.12, 0, 'bandpass', 1.4);
        } else if (weaponIdx === 8) {
          // Arc Shredder: massive bass shock-shotgun blast
          playSubPunch(130, 24, 0.38, 0.48);
          playFilteredTone(195, 36, 0.34, 'sawtooth', 0.26, 1250, 100);
          playNoiseBurst(0.26, 1150, 0.26);
          playNoiseBurst(0.07, 2400, 0.14, 0, 'bandpass', 1.2);
        } else if (weaponIdx === 2) {
          // Nova Scatter: heavy concussive shotgun boom
          playSubPunch(140, 28, 0.32, 0.42);
          playFilteredTone(220, 44, 0.28, 'sawtooth', 0.23, 1100, 115);
          playNoiseBurst(0.20, 1050, 0.22);
        } else if (weaponIdx === 6) {
          // Solar DMR: heavy tactical rifle crack + deep thump
          playSubPunch(138, 32, 0.26, 0.36);
          playFilteredTone(290, 56, 0.24, 'sawtooth', 0.20, 1650, 140);
          playNoiseBurst(0.11, 1800, 0.16);
        } else if (weaponIdx === 7) {
          // Neon Knife: deeper, weighty cyber-blade slash whoosh
          playSubPunch(115, 42, 0.12, 0.22);
          playNoiseBurst(0.14, 1550, 0.24, 0, 'bandpass', 1.4);
          playFilteredTone(320, 95, 0.13, 'triangle', 0.16, 1100, 180);
        } else if (weaponIdx === 3) {
          // Vortex SMG: tight punchy sub-pulse
          playSubPunch(155, 44, 0.10, 0.26);
          playFilteredTone(340, 92, 0.095, 'sawtooth', 0.14, 1250, 210);
          playNoiseBurst(0.04, 1600, 0.08);
        } else if (weaponIdx === 9) {
          // Ion Pistol: crisp deep-bodied sidearm snap
          playSubPunch(165, 46, 0.14, 0.30);
          playFilteredTone(390, 105, 0.13, 'triangle', 0.18, 1550, 220);
          playNoiseBurst(0.05, 1900, 0.10);
        } else {
          // Pulse Carbine, Twin Striker, Triple Pulse: deep kinetic plasma punch
          playSubPunch(150, 34, 0.18, 0.34);
          playFilteredTone(310, 68, 0.16, 'sawtooth', 0.18, 1350, 160);
          playNoiseBurst(0.07, 1500, 0.12);
        }
      },
      reloadStart: () => {
        playSubPunch(125, 58, 0.11, 0.20);
        playFilteredTone(230, 145, 0.11, 'triangle', 0.12, 850, 260);
        playNoiseBurst(0.04, 1400, 0.06, 0.02, 'bandpass', 2.0);
      },
      reloadDone: () => {
        playSubPunch(175, 72, 0.10, 0.24);
        playFilteredTone(320, 520, 0.11, 'triangle', 0.14, 1500, 650, 0.025);
        playNoiseBurst(0.03, 2800, 0.08, 0.02, 'bandpass', 2.5);
      },
      // Distinct hit sound when USER hits an enemy TARGET
      hitTarget: (isHead = false) => {
        if (isHead) {
          // Visceral heavy bass confirm + sharp metallic-crystal crit snap
          playSubPunch(170, 48, 0.18, 0.34);
          playNoiseBurst(0.035, 3600, 0.16, 0, 'bandpass', 2.8);
          playFilteredTone(640, 960, 0.09, 'triangle', 0.17, 2600, 1100);
          playFilteredTone(960, 1280, 0.13, 'sine', 0.14, 3000, 1400, 0.04);
        } else {
          // Tight, rewarding target impact thock + crisp hitmarker click
          playSubPunch(185, 68, 0.095, 0.26);
          playNoiseBurst(0.028, 2800, 0.13, 0, 'bandpass', 2.4);
          playFilteredTone(460, 220, 0.07, 'triangle', 0.15, 1600, 420);
        }
      },
      // Distinct hit sound when USER is hit by an enemy or fall
      hitUser: (isHead = false) => {
        // Heavy, visceral first-person armor thud + low rumble
        playSubPunch(98, 24, 0.28, 0.44);
        playNoiseBurst(0.18, 380, 0.24);
        playFilteredTone(145, 42, 0.22, 'sawtooth', 0.16, 480, 90);
        if (isHead) {
          // Extra shield-crack transient when user takes a headshot
          playNoiseBurst(0.06, 1900, 0.16, 0, 'bandpass', 1.8);
          playFilteredTone(320, 110, 0.15, 'triangle', 0.14, 1100, 260);
        }
      },
      hit: () => SFX.hitTarget(false),
      head: () => SFX.hitTarget(true),
      hurt: () => SFX.hitUser(false),
      roll: () => {
        // Deep tactical dodge-roll burst whoosh + low kinetic thump
        playSubPunch(115, 36, 0.20, 0.30);
        playNoiseBurst(0.22, 680, 0.16, 0, 'lowpass', 1.2);
        playFilteredTone(180, 75, 0.18, 'triangle', 0.10, 620, 160);
      },
      // Subtle, blended low-pitched continuous booster vroom (level: 0 = off, 0.55 = hover, 1.0 = thrust)
      setBooster: (() => {
        let nodes = null;
        return (level = 0) => {
          if (!audioCtx || !sfxMaster) return;
          const now = audioCtx.currentTime;
          if (level > 0.01 && !nodes) {
            const master = audioCtx.createGain();
            master.gain.setValueAtTime(0.0001, now);
            master.connect(sfxMaster);

            const osc = audioCtx.createOscillator();
            osc.type = 'triangle';
            osc.frequency.setValueAtTime(48, now);
            const oscFlt = audioCtx.createBiquadFilter();
            oscFlt.type = 'lowpass';
            oscFlt.frequency.setValueAtTime(140, now);
            oscFlt.Q.setValueAtTime(0.8, now);
            const oscGain = audioCtx.createGain();
            oscGain.gain.setValueAtTime(0.09, now);
            osc.connect(oscFlt); oscFlt.connect(oscGain); oscGain.connect(master);
            osc.start(now);

            const sub = audioCtx.createOscillator();
            sub.type = 'sine';
            sub.frequency.setValueAtTime(36, now);
            const subGain = audioCtx.createGain();
            subGain.gain.setValueAtTime(0.11, now);
            sub.connect(subGain); subGain.connect(master);
            sub.start(now);

            let noiseFlt = null;
            if (noiseBuffer) {
              const nSrc = audioCtx.createBufferSource();
              nSrc.buffer = noiseBuffer;
              nSrc.loop = true;
              noiseFlt = audioCtx.createBiquadFilter();
              noiseFlt.type = 'lowpass';
              noiseFlt.frequency.setValueAtTime(240, now);
              noiseFlt.Q.setValueAtTime(0.7, now);
              const nGain = audioCtx.createGain();
              nGain.gain.setValueAtTime(0.06, now);
              nSrc.connect(noiseFlt); noiseFlt.connect(nGain); nGain.connect(master);
              nSrc.start(now);
            }
            nodes = { master, osc, oscFlt, sub, noiseFlt };
          }
          if (!nodes) return;
          const targetGain = level > 0.01 ? (level * 0.14) : 0.0001;
          nodes.master.gain.setTargetAtTime(targetGain, now, level > 0.01 ? 0.12 : 0.15);
          nodes.osc.frequency.setTargetAtTime(44 + level * 18, now, 0.12);
          nodes.oscFlt.frequency.setTargetAtTime(120 + level * 90, now, 0.12);
          nodes.sub.frequency.setTargetAtTime(34 + level * 12, now, 0.12);
          if (nodes.noiseFlt) nodes.noiseFlt.frequency.setTargetAtTime(200 + level * 180, now, 0.12);
        };
      })(),
      countdown: (sec) => {
        if (sec === 1) {
          // Intense final-second lock-in pulse
          playSubPunch(145, 38, 0.34, 0.40);
          playFilteredTone(440, 220, 0.26, 'triangle', 0.18, 1600, 420);
          playNoiseBurst(0.06, 1800, 0.09, 0, 'bandpass', 2.0);
        } else {
          // Deep resonant 3 / 2 countdown boom
          playSubPunch(115, 34, 0.28, 0.34);
          playFilteredTone(260, 130, 0.22, 'triangle', 0.15, 1100, 280);
        }
      },
      chest: () => {
        // Deep mechanical unlatch + warm resonant power chord
        playSubPunch(140, 48, 0.20, 0.30);
        playNoiseBurst(0.08, 900, 0.10);
        playFilteredTone(240, 360, 0.18, 'triangle', 0.16, 1100, 560, 0.04);
        playFilteredTone(360, 540, 0.25, 'triangle', 0.15, 1400, 680, 0.12);
      },
      pickup: () => {
        // Tactile weapon lock-in + deep confirm
        playSubPunch(180, 66, 0.12, 0.26);
        playNoiseBurst(0.035, 2200, 0.08, 0, 'bandpass', 2.2);
        playFilteredTone(320, 480, 0.12, 'triangle', 0.15, 1300, 620, 0.04);
      },
      switch: () => {
        playSubPunch(150, 82, 0.07, 0.16);
        playFilteredTone(380, 540, 0.065, 'triangle', 0.10, 1200, 480);
      },
      ko: () => {
        // Massive cinematic sub-bass detonation + filtered debris rumble
        playSubPunch(135, 20, 0.68, 0.50);
        playFilteredTone(185, 26, 0.62, 'sawtooth', 0.24, 920, 65);
        playNoiseBurst(0.45, 780, 0.28);
        playNoiseBurst(0.14, 2100, 0.14, 0, 'bandpass', 1.2);
      },
      victory: () => {
        // Deep cinematic cyber-brass triumph fanfare
        playSubPunch(110, 55, 0.42, 0.34, 0);
        playFilteredTone(220.0, 220.0, 0.26, 'sawtooth', 0.14, 900, 420, 0);
        playFilteredTone(277.2, 277.2, 0.26, 'sawtooth', 0.14, 1050, 480, 0.15);
        playFilteredTone(329.6, 329.6, 0.28, 'sawtooth', 0.15, 1200, 540, 0.30);
        playSubPunch(165, 55, 0.72, 0.40, 0.45);
        playFilteredTone(440.0, 440.0, 0.75, 'sawtooth', 0.18, 1600, 620, 0.45);
        playFilteredTone(220.0, 220.0, 0.75, 'triangle', 0.18, 800, 320, 0.45);
      }
    };

    // =========================================================
    // PROCEDURAL SYNTHWAVE ARENA MUSIC ENGINE (0 BYTES BANDWIDTH)
    // =========================================================
    const MUSIC = (() => {
      let masterGain = null;
      let timerId = null;
      let step = 0;
      let volume = Math.max(0, Math.min(1, (parseFloat(localStorage.getItem('laser_musicVol')) ?? 55) / 100));
      if (Number.isNaN(volume)) volume = 0.55;
      let modeState = 'menu'; // 'menu' | 'combat' | 'ko'

      // Selectable procedural synth tracks (current Neon Synthwave is default & free)
      const TRACKS = {
        neon_synthwave: {
          bpm: 124, bassType: 'sawtooth', leadType: 'square', arpType: 'triangle',
          bassRoots: [73.42, 58.27, 65.41, 55.00],
          arpOffsets: [1, 1.5, 2, 1.5, 1, 2, 1.5, 1.189],
          leadNotes: [
            293.66, 0, 349.23, 0, 440.00, 0, 349.23, 392.00,
            440.00, 0, 523.25, 0, 440.00, 0, 349.23, 0,
            349.23, 0, 440.00, 0, 466.16, 0, 440.00, 392.00,
            349.23, 0, 329.63, 0, 293.66, 0, 261.63, 0
          ]
        },
        cyberpulse_bass: {
          bpm: 128, bassType: 'sawtooth', leadType: 'sawtooth', arpType: 'square',
          bassRoots: [82.41, 82.41, 65.41, 73.42],
          arpOffsets: [1, 1.189, 1.5, 1, 2, 1.5, 1.189, 1],
          leadNotes: [
            329.63, 329.63, 0, 392.00, 493.88, 0, 392.00, 0,
            329.63, 0, 293.66, 329.63, 392.00, 0, 329.63, 0,
            261.63, 0, 329.63, 0, 392.00, 440.00, 392.00, 0,
            293.66, 0, 329.63, 0, 246.94, 0, 293.66, 0
          ]
        },
        hyperdrive_arcade: {
          bpm: 138, bassType: 'square', leadType: 'square', arpType: 'triangle',
          bassRoots: [87.31, 69.30, 77.78, 65.41],
          arpOffsets: [1, 1.25, 1.5, 2, 1.5, 1.25, 2, 1.5],
          leadNotes: [
            349.23, 440.00, 523.25, 0, 698.46, 0, 523.25, 440.00,
            466.16, 0, 587.33, 523.25, 466.16, 0, 392.00, 0,
            349.23, 392.00, 440.00, 523.25, 587.33, 0, 523.25, 0,
            659.25, 587.33, 523.25, 440.00, 392.00, 0, 349.23, 0
          ]
        },
        midnight_vapor: {
          bpm: 108, bassType: 'triangle', leadType: 'sine', arpType: 'sine',
          bassRoots: [55.00, 65.41, 73.42, 61.74],
          arpOffsets: [1, 1.5, 2, 2.5, 2, 1.5, 1.2, 1.5],
          leadNotes: [
            220.00, 0, 0, 261.63, 329.63, 0, 293.66, 0,
            261.63, 0, 0, 329.63, 392.00, 0, 329.63, 0,
            293.66, 0, 349.23, 0, 440.00, 0, 392.00, 0,
            329.63, 0, 293.66, 0, 246.94, 0, 220.00, 0
          ]
        },
        solar_eclipse: {
          bpm: 122, bassType: 'sawtooth', leadType: 'triangle', arpType: 'sawtooth',
          bassRoots: [65.41, 51.91, 58.27, 49.00],
          arpOffsets: [1, 1.5, 1.888, 2, 1.5, 1.888, 2, 1.5],
          leadNotes: [
            261.63, 0, 311.13, 392.00, 523.25, 0, 466.16, 392.00,
            415.30, 0, 392.00, 311.13, 392.00, 0, 0, 0,
            349.23, 0, 392.00, 466.16, 523.25, 0, 466.16, 392.00,
            311.13, 0, 293.66, 0, 261.63, 0, 246.94, 0
          ]
        },
        overdrive_protocol: {
          bpm: 146, bassType: 'sawtooth', leadType: 'square', arpType: 'sawtooth',
          bassRoots: [98.00, 87.31, 77.78, 73.42],
          arpOffsets: [1, 2, 1.5, 2, 1.189, 2, 1.5, 1.335],
          leadNotes: [
            392.00, 392.00, 466.16, 0, 587.33, 523.25, 466.16, 392.00,
            349.23, 0, 440.00, 523.25, 587.33, 0, 523.25, 440.00,
            311.13, 392.00, 466.16, 0, 622.25, 587.33, 466.16, 0,
            587.33, 0, 523.25, 466.16, 440.00, 392.00, 349.23, 0
          ]
        },
        quantum_rush: {
          bpm: 134, bassType: 'sawtooth', leadType: 'triangle', arpType: 'square',
          bassRoots: [61.74, 73.42, 82.41, 69.30],
          arpOffsets: [1, 1.5, 2, 1.5, 2.5, 2, 1.5, 1.25],
          leadNotes: [
            246.94, 0, 369.99, 493.88, 0, 440.00, 369.99, 0,
            293.66, 0, 440.00, 587.33, 0, 554.37, 493.88, 0,
            329.63, 493.88, 659.25, 0, 587.33, 493.88, 440.00, 0,
            369.99, 0, 440.00, 493.88, 369.99, 0, 329.63, 0
          ]
        },
        apex_singularity: {
          bpm: 152, bassType: 'sawtooth', leadType: 'sawtooth', arpType: 'square',
          bassRoots: [55.00, 61.74, 65.41, 49.00],
          arpOffsets: [1, 2, 1.5, 2.5, 2, 1.5, 3, 2],
          leadNotes: [
            440.00, 440.00, 523.25, 0, 659.25, 587.33, 523.25, 440.00,
            493.88, 0, 587.33, 659.25, 783.99, 0, 659.25, 587.33,
            523.25, 659.25, 783.99, 0, 880.00, 783.99, 659.25, 523.25,
            587.33, 0, 523.25, 493.88, 440.00, 0, 392.00, 0
          ]
        },
        sakura_cyber: {
          // Japanese pentatonic Hirajoshi koto-pluck cyber vibe
          bpm: 118, bassType: 'sine', leadType: 'triangle', arpType: 'sine',
          bassRoots: [73.42, 65.41, 55.00, 61.74],
          arpOffsets: [1, 1.498, 2, 2.245, 2.997, 2.245, 2, 1.498],
          leadNotes: [
            293.66, 0, 329.63, 440.00, 466.16, 0, 440.00, 329.63,
            587.33, 0, 466.16, 440.00, 329.63, 0, 293.66, 0,
            261.63, 0, 329.63, 392.00, 440.00, 0, 523.25, 440.00,
            466.16, 0, 440.00, 329.63, 293.66, 0, 0, 0
          ]
        },
        neon_funk: {
          // Bouncy syncopated synth-funk slap groove
          bpm: 116, bassType: 'square', leadType: 'triangle', arpType: 'square',
          bassRoots: [82.41, 98.00, 110.00, 92.50],
          arpOffsets: [1, 1.189, 1.498, 1.782, 2, 1.782, 1.498, 1.189],
          leadNotes: [
            329.63, 0, 392.00, 440.00, 0, 493.88, 440.00, 392.00,
            0, 329.63, 0, 293.66, 329.63, 0, 392.00, 0,
            440.00, 0, 493.88, 587.33, 0, 523.25, 493.88, 440.00,
            392.00, 0, 440.00, 392.00, 329.63, 0, 293.66, 0
          ]
        },
        obsidian_dnb: {
          // Blistering 172 BPM liquid Drum & Bass roller
          bpm: 172, bassType: 'sine', leadType: 'triangle', arpType: 'sine',
          bassRoots: [65.41, 58.27, 51.91, 55.00],
          arpOffsets: [1, 2, 1.5, 3, 2, 2.5, 1.5, 2],
          leadNotes: [
            523.25, 0, 0, 466.16, 0, 392.00, 0, 466.16,
            523.25, 0, 622.25, 0, 587.33, 0, 466.16, 0,
            415.30, 0, 0, 466.16, 0, 523.25, 0, 622.25,
            587.33, 0, 523.25, 0, 466.16, 0, 392.00, 0
          ]
        },
        void_requiem: {
          // Haunting Phrygian minor boss-arena choir & sawtooth anthem
          bpm: 130, bassType: 'sawtooth', leadType: 'sine', arpType: 'triangle',
          bassRoots: [61.74, 65.41, 55.00, 58.27],
          arpOffsets: [1, 1.059, 1.498, 2, 1.587, 1.498, 1.059, 1],
          leadNotes: [
            246.94, 0, 261.63, 0, 329.63, 0, 369.99, 329.63,
            392.00, 0, 369.99, 0, 329.63, 0, 261.63, 0,
            246.94, 0, 369.99, 0, 392.00, 0, 493.88, 392.00,
            369.99, 0, 329.63, 0, 261.63, 0, 246.94, 0
          ]
        },
        chromatic_blitz: {
          // Ultra-fast 164 BPM euphoric hyper-synth finale
          bpm: 164, bassType: 'sawtooth', leadType: 'square', arpType: 'square',
          bassRoots: [92.50, 110.00, 123.47, 82.41],
          arpOffsets: [1, 1.5, 2, 2.5, 3, 2.5, 2, 1.5],
          leadNotes: [
            369.99, 440.00, 554.37, 659.25, 739.99, 0, 659.25, 554.37,
            493.88, 587.33, 739.99, 0, 880.00, 739.99, 659.25, 554.37,
            493.88, 0, 659.25, 739.99, 987.77, 0, 880.00, 739.99,
            659.25, 587.33, 554.37, 493.88, 440.00, 0, 369.99, 0
          ]
        }
      };
      let currentTrackId = 'neon_synthwave';
      function getActiveTrack() { return TRACKS[currentTrackId] || TRACKS.neon_synthwave; }

      function ensureBus() {
        if (!audioCtx) return null;
        if (!masterGain) {
          masterGain = audioCtx.createGain();
          masterGain.gain.value = volume * 0.24;
          masterGain.connect(audioCtx.destination);
        }
        return masterGain;
      }

      function synthNote(freq, dur, type, vol, cutoffStart, cutoffEnd, t) {
        const bus = ensureBus();
        if (!bus || volume <= 0.001) return;
        const osc = audioCtx.createOscillator();
        const flt = audioCtx.createBiquadFilter();
        const g = audioCtx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, t);
        flt.type = 'lowpass';
        flt.Q.setValueAtTime(2.0, t);
        flt.frequency.setValueAtTime(cutoffStart, t);
        flt.frequency.exponentialRampToValueAtTime(Math.max(80, cutoffEnd), t + dur);
        g.gain.setValueAtTime(0.001, t);
        g.gain.linearRampToValueAtTime(vol, t + 0.01);
        g.gain.exponentialRampToValueAtTime(0.001, t + dur);
        osc.connect(flt); flt.connect(g); g.connect(bus);
        osc.start(t); osc.stop(t + dur + 0.02);
      }

      function synthKick(t, vol) {
        const bus = ensureBus();
        if (!bus || volume <= 0.001) return;
        const osc = audioCtx.createOscillator();
        const g = audioCtx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(125, t);
        osc.frequency.exponentialRampToValueAtTime(34, t + 0.14);
        g.gain.setValueAtTime(vol, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
        osc.connect(g); g.connect(bus);
        osc.start(t); osc.stop(t + 0.18);
      }

      function synthHat(t, vol) {
        const bus = ensureBus();
        if (!bus || !noiseBuffer || volume <= 0.001) return;
        const src = audioCtx.createBufferSource();
        src.buffer = noiseBuffer;
        const hp = audioCtx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.setValueAtTime(5500, t);
        const g = audioCtx.createGain();
        g.gain.setValueAtTime(vol, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.045);
        src.connect(hp); hp.connect(g); g.connect(bus);
        src.start(t); src.stop(t + 0.055);
      }

      function tickStep() {
        if (!audioCtx || audioCtx.state !== 'running' || volume <= 0.001) return;
        const tr = getActiveTrack();
        const t = audioCtx.currentTime + 0.02;
        const bar = Math.floor(step / 16) % 4;
        const beatStep = step % 16;
        const root = tr.bassRoots[bar];
        const inCombat = modeState === 'combat';
        const isKO = modeState === 'ko';

        // Driving 8th-note synthwave bassline
        if (beatStep % 2 === 0) {
          const oct = (beatStep % 4 === 2) ? 2 : 1;
          const cutoff = inCombat ? 920 : (isKO ? 320 : 540);
          synthNote(root * oct, 0.21, tr.bassType, isKO ? 0.16 : 0.26, cutoff, 160, t);
        }

        // Deep electronic kick & soft crisp hi-hat in combat (subtle pulse in menu)
        if (inCombat) {
          if (beatStep % 4 === 0) synthKick(t, 0.58);
          if (beatStep % 4 === 2) synthHat(t, 0.12);
          if (beatStep === 14) synthHat(t, 0.08);
        } else if (!isKO && beatStep % 8 === 0) {
          synthKick(t, 0.28);
        }

        // Atmospheric cyber arpeggio + combat lead melody
        if (inCombat) {
          const arpMult = tr.arpOffsets[beatStep % tr.arpOffsets.length];
          synthNote(root * 4 * arpMult, 0.11, tr.arpType, 0.09, 1800, 500, t);
          if (beatStep % 2 === 0) {
            const leadFreq = tr.leadNotes[(Math.floor(step / 2)) % tr.leadNotes.length];
            if (leadFreq > 0) {
              synthNote(leadFreq, 0.24, tr.leadType, 0.075, 1600, 420, t);
            }
          }
        } else if (!isKO && beatStep % 4 === 0) {
          const arpMult = tr.arpOffsets[(beatStep / 2) % tr.arpOffsets.length];
          synthNote(root * 4 * arpMult, 0.34, 'sine', 0.11, 1100, 380, t);
        }

        step = (step + 1) % 64;
      }

      function restartInterval() {
        if (timerId) { clearInterval(timerId); timerId = null; }
        const ms = Math.max(80, Math.round(60000 / (getActiveTrack().bpm * 4)));
        timerId = setInterval(tickStep, ms);
      }

      return {
        start() {
          ensureBus();
          if (timerId) return;
          restartInterval();
        },
        stop() {
          if (timerId) { clearInterval(timerId); timerId = null; }
        },
        setTrack(trackId) {
          if (!TRACKS[trackId]) return;
          currentTrackId = trackId;
          step = 0;
          if (timerId) restartInterval();
        },
        getTrack() { return currentTrackId; },
        setVolume(pct) {
          volume = Math.max(0, Math.min(1, pct / 100));
          localStorage.setItem('laser_musicVol', Math.round(volume * 100));
          if (masterGain && audioCtx) {
            masterGain.gain.setTargetAtTime(volume * 0.24, audioCtx.currentTime, 0.04);
          }
        },
        getVolumePct() { return Math.round(volume * 100); },
        setMode(m) { modeState = m; }
      };
    })();

    // =========================================================
    // PROGRESSION: CRYSTAL, DAILY TASKS, ACHIEVEMENTS, SHOP
    // =========================================================
    let winnerActivePoseId = 'hero_stance';
    let previewPoseId = null;
    let previewPrevScreen = null;

    const PROGRESSION = (() => {
      const STORAGE_KEY = 'laser_progression_v1';

      const POSES = [
        { id: 'hero_stance', name: 'HERO STANCE', cost: 0, tier: 'FREE', desc: 'Classic composed 3/4 stance with rifle over the shoulder.' },
        { id: 'cyber_shuffle', name: 'CYBER SHUFFLE', cost: 100, tier: 'COMMON', desc: 'Smooth rhythmic neon footwork and shoulder groove.' },
        { id: 'victory_wave', name: 'VICTORY WAVE', cost: 120, tier: 'RARE', desc: 'Triumphant cheering fist-pump and energetic wave.' },
        { id: 'backflip_spin', name: 'BACKFLIP SPIN', cost: 180, tier: 'EPIC', desc: 'Dynamic airborne jump-spin and full 360° celebratory flip.' },
        { id: 'neon_breakdance', name: 'NEON BREAKDANCE', cost: 250, tier: 'LEGENDARY', desc: 'High-energy twisting windmills and nonstop flair spins.' },
        { id: 'laser_salute', name: 'LASER SALUTE', cost: null, tier: 'ACHIEVEMENT', unlockHint: 'Unlock via Sharpshooter', desc: 'Crisp tactical visor salute and rifle presentation.' },
        { id: 'levitation_nova', name: 'LEVITATION NOVA', cost: null, tier: 'ACHIEVEMENT', unlockHint: 'Unlock via Arena Legend', desc: 'Zero-G hovering power pose with slow orbital rotation.' },
        { id: 'shadow_kneel', name: 'SHADOW KNEEL', cost: null, tier: 'ACHIEVEMENT', unlockHint: 'Unlock via Godlike Streak', desc: 'Dramatic low tactical kneel with slow visor scan.' },
        { id: 'starlight_spin', name: 'STARLIGHT SPIN', cost: null, tier: 'ACHIEVEMENT', unlockHint: 'Unlock via Grand Champion', desc: 'Soaring cosmic spin with wide triumphant arms.' },
        { id: 'phantom_hover', name: 'PHANTOM HOVER', cost: null, tier: 'MYTHIC', unlockHint: 'Unlock via Phantom Streak', desc: 'Zero-G battle meditation with sudden high-speed spin bursts.' },
        { id: 'supernova_ascension', name: 'SUPERNOVA ASCENSION', cost: null, tier: 'MYTHIC', unlockHint: 'Unlock via Arena God', desc: 'High-altitude radiant ascension with sweeping cosmic energy.' },
        { id: 'seraph_wings', name: 'SERAPH WINGS', cost: null, tier: 'MYTHIC', unlockHint: 'Unlock via Ascended Champion', desc: 'Radiant neon wings burst from your back and flap majestically.' },
        { id: 'turbo_cyclone', name: 'TURBO CYCLONE', cost: 320, tier: 'LEGENDARY', desc: 'Blazing high-speed corkscrew tornado spin with airborne surges.' },
        { id: 'hyper_dash', name: 'HYPER DASH', cost: null, tier: 'MYTHIC', unlockHint: 'Unlock via Lightning Reflexes', desc: 'Rapid zig-zag sprint dashes with sharp combat slides and snaps.' },
        { id: 'plasma_flurry', name: 'PLASMA FLURRY', cost: null, tier: 'MYTHIC', unlockHint: 'Unlock via Thousand Cuts', desc: 'Blistering high-speed martial arts punches, kicks, and jump-spins.' },
        { id: 'warp_blitz', name: 'WARP BLITZ', cost: null, tier: 'MYTHIC', unlockHint: 'Unlock via Apex Sovereign', desc: 'Ultra-fast phase-snap combat poses with rapid double-flips.' },
        { id: 'zero_g_orbit', name: 'ZERO-G ORBIT', cost: 220, tier: 'EPIC', desc: 'Smooth weightless side-barrel roll and floating thruster hover.' },
        { id: 'cyber_moonwalk', name: 'CYBER MOONWALK', cost: 280, tier: 'LEGENDARY', desc: 'Crisp high-tempo neon glide-step with rhythmic visor-snap groove.' },
        { id: 'ion_overload', name: 'ION OVERLOAD', cost: 360, tier: 'LEGENDARY', desc: 'Crouched ground-charge erupting into a skyward power surge with wing flash.' },
        { id: 'comet_strike', name: 'COMET STRIKE', cost: null, tier: 'MYTHIC', unlockHint: 'Unlock via Comet Marksman', desc: 'High-velocity mid-air dive into a three-point superhero landing.' },
        { id: 'quantum_shadow', name: 'QUANTUM SHADOW', cost: null, tier: 'MYTHIC', unlockHint: 'Unlock via Shadow Sovereign', desc: 'Rapid teleport-flicker stances with razor-sharp combat guards.' },
        { id: 'celestial_emperor', name: 'CELESTIAL EMPEROR', cost: null, tier: 'MYTHIC', unlockHint: 'Unlock via Laser Immortal', desc: 'High-altitude royal levitation with sweeping radiant wings.' }
      ];

      const MUSIC_ITEMS = [
        { id: 'neon_synthwave', name: 'NEON SYNTHWAVE', cost: 0, tier: 'FREE', bpm: 124, desc: 'Classic driving D-minor cyber synthwave.' },
        { id: 'cyberpulse_bass', name: 'CYBERPULSE BASS', cost: 50, tier: 'ELECTRO', bpm: 128, desc: 'Punchy dark-electro sub-bass and sharp synth stabs.' },
        { id: 'hyperdrive_arcade', name: 'HYPERDRIVE ARCADE', cost: 75, tier: 'ARCADE', bpm: 138, desc: 'Fast uplifting retro-arcade chiptune lead.' },
        { id: 'sakura_cyber', name: 'SAKURA CYBER', cost: 85, tier: 'PENTATONIC', bpm: 118, desc: 'Japanese pentatonic koto-plucks over deep neon sub-bass.' },
        { id: 'midnight_vapor', name: 'MIDNIGHT VAPOR', cost: 90, tier: 'CHILL', bpm: 108, desc: 'Smooth futuristic atmospheric synth groove.' },
        { id: 'neon_funk', name: 'NEON FUNK', cost: 110, tier: 'FUNK', bpm: 116, desc: 'Bouncy syncopated synth-funk slap groove and retro stabs.' },
        { id: 'solar_eclipse', name: 'SOLAR ECLIPSE', cost: 120, tier: 'ANTHEM', bpm: 122, desc: 'Dramatic heroic arena anthem with soaring melodies.' },
        { id: 'obsidian_dnb', name: 'OBSIDIAN DNB', cost: 145, tier: 'DNB', bpm: 172, desc: 'Blistering 172 BPM liquid Drum & Bass roller.' },
        { id: 'overdrive_protocol', name: 'OVERDRIVE PROTOCOL', cost: null, tier: 'ACHIEVEMENT', bpm: 146, unlockHint: 'Unlock via Unstoppable', desc: 'Relentless high-BPM boss-battle synthwave.' },
        { id: 'quantum_rush', name: 'QUANTUM RUSH', cost: null, tier: 'ACHIEVEMENT', bpm: 134, unlockHint: 'Unlock via Dynasty', desc: 'Soaring cyberpunk trance anthem for arena champions.' },
        { id: 'void_requiem', name: 'VOID REQUIEM', cost: null, tier: 'MYTHIC', bpm: 130, unlockHint: 'Unlock via Void Walker', desc: 'Haunting Phrygian minor boss-arena choir synth.' },
        { id: 'apex_singularity', name: 'APEX SINGULARITY', cost: null, tier: 'MYTHIC', bpm: 152, unlockHint: 'Unlock via Warlord', desc: 'Furious 152 BPM endgame boss-finale anthem.' },
        { id: 'chromatic_blitz', name: 'CHROMATIC BLITZ', cost: null, tier: 'MYTHIC', bpm: 164, unlockHint: 'Unlock via God of Laser', desc: 'Electric 164 BPM euphoric hyper-synth finale.' }
      ];

      const EMOTE_ITEMS = [
        { id: 'emote_laugh', emoji: '😂', name: 'LAUGH', cost: 0, tier: 'FREE', desc: 'Starter emote — classic laugh.' },
        { id: 'emote_angry', emoji: '😡', name: 'ANGRY', cost: 0, tier: 'FREE', desc: 'Starter emote — pure rage.' },
        { id: 'emote_sad', emoji: '😭', name: 'SAD', cost: 0, tier: 'FREE', desc: 'Starter emote — tragic KO.' },
        { id: 'emote_skull', emoji: '💀', name: 'SKULL', cost: 0, tier: 'FREE', desc: 'Starter emote — total wipeout.' },
        { id: 'emote_fire', emoji: '🔥', name: 'ON FIRE', cost: 30, tier: 'COMMON', desc: 'Show the arena you are heating up.' },
        { id: 'emote_cool', emoji: '😎', name: 'COOL', cost: 30, tier: 'COMMON', desc: 'Effortless style after a clean KO.' },
        { id: 'emote_thumbs', emoji: '👍', name: 'GG', cost: 30, tier: 'COMMON', desc: 'Respectful thumbs up to your rivals.' },
        { id: 'emote_mindblown', emoji: '🤯', name: 'MIND BLOWN', cost: 40, tier: 'RARE', desc: 'For wild long-range railgun shots.' },
        { id: 'emote_clown', emoji: '🤡', name: 'CLOWN', cost: 45, tier: 'RARE', desc: 'Playful taunt after an outplay.' },
        { id: 'emote_crown', emoji: '👑', name: 'CROWN', cost: 60, tier: 'EPIC', desc: 'Claim the throne at #1.' },
        { id: 'emote_alien', emoji: '👽', name: 'OUTWORLD', cost: 80, tier: 'RARE', desc: 'Aim that feels out of this world.' },
        { id: 'emote_dragon', emoji: '🐉', name: 'DRAGON', cost: 95, tier: 'EPIC', desc: 'Unleash legendary arena firepower.' },
        { id: 'emote_diamond', emoji: '💎', name: 'DIAMOND', cost: 110, tier: 'LEGENDARY', desc: 'Pure precision and prestige.' },
        { id: 'emote_robot', emoji: '🤖', name: 'BOT SLAYER', cost: 35, tier: 'COMMON', desc: 'Calculated cybernetic precision.' },
        { id: 'emote_bullseye', emoji: '🎯', name: 'BULLSEYE', cost: 50, tier: 'RARE', desc: 'Dead-center laser accuracy.' },
        { id: 'emote_rocket', emoji: '🚀', name: 'LIFTOFF', cost: 65, tier: 'RARE', desc: 'Blasting straight to #1 on the board.' },
        { id: 'emote_swords', emoji: '⚔️', name: 'DUELIST', cost: 75, tier: 'EPIC', desc: 'Challenge anyone to a 1v1 showdown.' },
        { id: 'emote_dynamite', emoji: '🧨', name: 'DETONATE', cost: 90, tier: 'EPIC', desc: 'Explosive plays and base-core demolition.' },
        { id: 'emote_saturn', emoji: '🪐', name: 'COSMIC', cost: 125, tier: 'LEGENDARY', desc: 'Orbital-level dominance over the arena.' },
        { id: 'emote_bolt', emoji: '⚡', name: 'HIGH VOLTAGE', cost: null, tier: 'ACHIEVEMENT', unlockHint: 'Unlock via Quick Draw', desc: 'Electric speed and reflexes.' },
        { id: 'emote_trophy', emoji: '🏆', name: 'TROPHY', cost: null, tier: 'ACHIEVEMENT', unlockHint: 'Unlock via Hat Trick', desc: 'Winner-exclusive championship flex.' },
        { id: 'emote_wings', emoji: '🪽', name: 'WINGS', cost: null, tier: 'ACHIEVEMENT', unlockHint: 'Unlock via Sky Dweller', desc: 'Earned by staying airborne for 1 minute consecutively.' },
        { id: 'emote_ice', emoji: '🧊', name: 'ICE COLD', cost: null, tier: 'MYTHIC', unlockHint: 'Unlock via Ice Veins', desc: 'Unshakable 12-KO streak composure.' },
        { id: 'emote_meteor', emoji: '☄️', name: 'METEOR', cost: null, tier: 'MYTHIC', unlockHint: 'Unlock via Immortal', desc: 'Ultra-rare 25 KO streak flex.' },
        { id: 'emote_ghost', emoji: '👻', name: 'PHANTOM', cost: null, tier: 'MYTHIC', unlockHint: 'Unlock via Ghost Protocol', desc: 'Earned by hitting a 35 KO streak.' },
        { id: 'emote_fox', emoji: '🦊', name: 'OUTPLAYED', cost: null, tier: 'MYTHIC', unlockHint: 'Unlock via Chest Tycoon', desc: 'Sly master of every vault and chest.' },
        { id: 'emote_volcano', emoji: '🌋', name: 'ERUPTION', cost: null, tier: 'MYTHIC', unlockHint: 'Unlock via Core Cataclysm', desc: 'Unstoppable 100,000 Base Core devastation.' },
        { id: 'emote_cyclone', emoji: '🌀', name: 'VORTEX', cost: null, tier: 'MYTHIC', unlockHint: 'Unlock via Sky Sovereign', desc: 'Master of the Ascend skies.' },
        { id: 'emote_glitch', emoji: '👾', name: 'APEX GLITCH', cost: null, tier: 'MYTHIC', unlockHint: 'Unlock via Ascend Deity', desc: '100 Ascend victories — breaking the simulation.' },
        { id: 'emote_star', emoji: '🌟', name: 'SUPERNOVA', cost: null, tier: 'MYTHIC', unlockHint: 'Unlock via Eternal Legend', desc: 'Ultimate 250-win legend flex.' }
      ];

      const DAILY_POOL = [
        { id: 'd_hs_3', name: 'PRECISION SHOTS', desc: 'Hit 3 headshots', stat: 'headshots', target: 3, reward: 10 },
        { id: 'd_streak_8', name: 'DOMINATION', desc: 'Get 8 KOs in a row', stat: 'maxStreak', target: 8, reward: 10 },
        { id: 'd_ko_10', name: 'TAGGER', desc: 'Score 10 total KOs', stat: 'kos', target: 10, reward: 10 },
        { id: 'd_chest_3', name: 'TREASURE RUN', desc: 'Open 3 weapon chests', stat: 'chests', target: 3, reward: 10 },
        { id: 'd_weap_4', name: 'ARSENAL', desc: 'Collect 4 dropped weapons', stat: 'weapons', target: 4, reward: 10 },
        { id: 'd_base_300', name: 'CORE ASSAULT', desc: 'Deal 300 Base Core damage', stat: 'baseDmg', target: 300, reward: 10 },
        { id: 'd_win_1', name: 'DAILY VICTOR', desc: 'Win 1 match', stat: 'wins', target: 1, reward: 10 },
        { id: 'd_streak_4', name: 'HOT STREAK', desc: 'Get 4 KOs in a row', stat: 'maxStreak', target: 4, reward: 10 },
        { id: 'd_air_30', name: 'SKY FLIGHT', desc: 'Stay airborne for 30s consecutively', stat: 'airSeconds', target: 30, reward: 10 }
      ];

      const ACHIEVEMENTS = [
        { id: 'ach_first_blood', name: 'FIRST BLOOD', desc: 'Score your very first KO', stat: 'kos', target: 1, rewardType: 'crystal', rewardVal: 25, rewardLabel: '+25 CRYSTAL' },
        { id: 'ach_weapon_collector', name: 'WEAPON COLLECTOR', desc: 'Collect 10 dropped weapons', stat: 'weapons', target: 10, rewardType: 'crystal', rewardVal: 25, rewardLabel: '+25 CRYSTAL' },
        { id: 'ach_quick_draw', name: 'QUICK DRAW', desc: 'Open 5 weapon chests', stat: 'chests', target: 5, rewardType: 'emote', rewardVal: 'emote_bolt', rewardLabel: 'EMOTE: ⚡' },
        { id: 'ach_loot_hunter', name: 'LOOT HUNTER', desc: 'Open 10 weapon chests', stat: 'chests', target: 10, rewardType: 'crystal', rewardVal: 30, rewardLabel: '+30 CRYSTAL' },
        { id: 'ach_veteran', name: 'LASER VETERAN', desc: 'Score 25 total KOs', stat: 'kos', target: 25, rewardType: 'crystal', rewardVal: 40, rewardLabel: '+40 CRYSTAL' },
        { id: 'ach_core_breaker', name: 'CORE BREAKER', desc: 'Deal 500 Base Core damage', stat: 'baseDmg', target: 500, rewardType: 'crystal', rewardVal: 40, rewardLabel: '+40 CRYSTAL' },
        { id: 'ach_champion', name: 'CHAMPION', desc: 'Win 1 match', stat: 'wins', target: 1, rewardType: 'crystal', rewardVal: 50, rewardLabel: '+50 CRYSTAL' },
        { id: 'ach_hat_trick', name: 'HAT TRICK', desc: 'Win 3 matches', stat: 'wins', target: 3, rewardType: 'emote', rewardVal: 'emote_trophy', rewardLabel: 'EMOTE: 🏆' },
        { id: 'ach_sharpshooter', name: 'SHARPSHOOTER', desc: 'Land 15 headshots total', stat: 'headshots', target: 15, rewardType: 'pose', rewardVal: 'laser_salute', rewardLabel: 'POSE: LASER SALUTE' },
        { id: 'ach_unstoppable', name: 'UNSTOPPABLE', desc: 'Reach a 5 KO streak', stat: 'maxStreak', target: 5, rewardType: 'music', rewardVal: 'overdrive_protocol', rewardLabel: 'MUSIC: OVERDRIVE' },
        { id: 'ach_armory_master', name: 'ARMORY MASTER', desc: 'Collect 35 dropped weapons', stat: 'weapons', target: 35, rewardType: 'crystal', rewardVal: 60, rewardLabel: '+60 CRYSTAL' },
        { id: 'ach_deadeye', name: 'DEADEYE', desc: 'Land 50 headshots total', stat: 'headshots', target: 50, rewardType: 'crystal', rewardVal: 75, rewardLabel: '+75 CRYSTAL' },
        { id: 'ach_dynasty', name: 'DYNASTY', desc: 'Win 5 matches', stat: 'wins', target: 5, rewardType: 'music', rewardVal: 'quantum_rush', rewardLabel: 'MUSIC: QUANTUM RUSH' },
        { id: 'ach_arena_legend', name: 'ARENA LEGEND', desc: 'Reach 50 total KOs', stat: 'kos', target: 50, rewardType: 'pose', rewardVal: 'levitation_nova', rewardLabel: 'POSE: LEVITATION NOVA' },
        { id: 'ach_core_obliterator', name: 'CORE OBLITERATOR', desc: 'Deal 2,500 Base Core damage', stat: 'baseDmg', target: 2500, rewardType: 'crystal', rewardVal: 90, rewardLabel: '+90 CRYSTAL' },
        { id: 'ach_godlike', name: 'GODLIKE STREAK', desc: 'Reach a 10 KO streak', stat: 'maxStreak', target: 10, rewardType: 'pose', rewardVal: 'shadow_kneel', rewardLabel: 'POSE: SHADOW KNEEL' },
        { id: 'ach_centurion', name: 'CENTURION', desc: 'Score 100 total KOs', stat: 'kos', target: 100, rewardType: 'crystal', rewardVal: 120, rewardLabel: '+120 CRYSTAL' },
        { id: 'ach_grand_champion', name: 'GRAND CHAMPION', desc: 'Win 15 matches', stat: 'wins', target: 15, rewardType: 'pose', rewardVal: 'starlight_spin', rewardLabel: 'POSE: STARLIGHT SPIN' },
        { id: 'ach_phantom_streak', name: 'PHANTOM STREAK', desc: 'Reach a 15 KO streak', stat: 'maxStreak', target: 15, rewardType: 'pose', rewardVal: 'phantom_hover', rewardLabel: 'POSE: PHANTOM HOVER' },
        { id: 'ach_treasure_emperor', name: 'TREASURE EMPEROR', desc: 'Open 100 weapon chests', stat: 'chests', target: 100, rewardType: 'crystal', rewardVal: 200, rewardLabel: '+200 CRYSTAL' },
        { id: 'ach_headhunter_elite', name: 'HEADHUNTER ELITE', desc: 'Land 250 headshots total', stat: 'headshots', target: 250, rewardType: 'crystal', rewardVal: 250, rewardLabel: '+250 CRYSTAL' },
        { id: 'ach_siegebreaker', name: 'SIEGEBREAKER', desc: 'Deal 10,000 Base Core damage', stat: 'baseDmg', target: 10000, rewardType: 'crystal', rewardVal: 300, rewardLabel: '+300 CRYSTAL' },
        { id: 'ach_warlord', name: 'WARLORD', desc: 'Score 500 total KOs', stat: 'kos', target: 500, rewardType: 'music', rewardVal: 'apex_singularity', rewardLabel: 'MUSIC: APEX SINGULARITY' },
        { id: 'ach_immortal', name: 'IMMORTAL', desc: 'Reach a 25 KO streak', stat: 'maxStreak', target: 25, rewardType: 'emote', rewardVal: 'emote_meteor', rewardLabel: 'EMOTE: ☄️' },
        { id: 'ach_sky_dweller', name: 'SKY DWELLER', desc: 'Stay airborne for 1:00 consecutively (60s)', stat: 'airSeconds', target: 60, rewardType: 'emote', rewardVal: 'emote_wings', rewardLabel: 'EMOTE: 🪽' },
        { id: 'ach_ascended_champ', name: 'ASCENDED CHAMPION', desc: 'Win Ascend 10 times', stat: 'ascendWins', target: 10, rewardType: 'pose', rewardVal: 'seraph_wings', rewardLabel: 'POSE: SERAPH WINGS' },
        { id: 'ach_arena_god', name: 'ARENA GOD', desc: 'Win 50 matches', stat: 'wins', target: 50, rewardType: 'pose', rewardVal: 'supernova_ascension', rewardLabel: 'POSE: SUPERNOVA' },
        { id: 'ach_hs_100', name: 'LASER SURGEON', desc: 'Land 100 headshots total', stat: 'headshots', target: 100, rewardType: 'crystal', rewardVal: 125, rewardLabel: '+125 CRYSTAL' },
        { id: 'ach_slayer_250', name: 'CYBER SLAYER', desc: 'Score 250 total KOs', stat: 'kos', target: 250, rewardType: 'crystal', rewardVal: 150, rewardLabel: '+150 CRYSTAL' },
        { id: 'ach_air_300', name: 'CLOUD RUNNER', desc: 'Stay airborne for 2:00 consecutively (120s)', stat: 'airSeconds', target: 120, rewardType: 'crystal', rewardVal: 150, rewardLabel: '+150 CRYSTAL' },
        { id: 'ach_streak_20', name: 'LIGHTNING REFLEXES', desc: 'Reach a 20 KO streak', stat: 'maxStreak', target: 20, rewardType: 'pose', rewardVal: 'hyper_dash', rewardLabel: 'POSE: HYPER DASH' },
        { id: 'ach_wins_25', name: 'CONQUEROR', desc: 'Win 25 matches', stat: 'wins', target: 25, rewardType: 'crystal', rewardVal: 250, rewardLabel: '+250 CRYSTAL' },
        { id: 'ach_weapons_200', name: 'ARSENAL OVERLORD', desc: 'Collect 200 dropped weapons', stat: 'weapons', target: 200, rewardType: 'crystal', rewardVal: 250, rewardLabel: '+250 CRYSTAL' },
        { id: 'ach_chests_250', name: 'VAULT RAIDER', desc: 'Open 250 weapon chests', stat: 'chests', target: 250, rewardType: 'crystal', rewardVal: 300, rewardLabel: '+300 CRYSTAL' },
        { id: 'ach_ascend_25', name: 'STRATOSPHERE KING', desc: 'Win Ascend 25 times', stat: 'ascendWins', target: 25, rewardType: 'crystal', rewardVal: 300, rewardLabel: '+300 CRYSTAL' },
        { id: 'ach_base_25000', name: 'FORTRESS CRUSHER', desc: 'Deal 25,000 Base Core damage', stat: 'baseDmg', target: 25000, rewardType: 'crystal', rewardVal: 350, rewardLabel: '+350 CRYSTAL' },
        { id: 'ach_hs_500', name: 'PHANTOM SNIPER', desc: 'Land 500 headshots total', stat: 'headshots', target: 500, rewardType: 'crystal', rewardVal: 350, rewardLabel: '+350 CRYSTAL' },
        { id: 'ach_slayer_1000', name: 'THOUSAND CUTS', desc: 'Score 1,000 total KOs', stat: 'kos', target: 1000, rewardType: 'pose', rewardVal: 'plasma_flurry', rewardLabel: 'POSE: PLASMA FLURRY' },
        { id: 'ach_air_1800', name: 'VOID WALKER', desc: 'Stay airborne for 2:30 consecutively (150s)', stat: 'airSeconds', target: 150, rewardType: 'music', rewardVal: 'void_requiem', rewardLabel: 'MUSIC: VOID REQUIEM' },
        { id: 'ach_streak_35', name: 'GHOST PROTOCOL', desc: 'Reach a 35 KO streak', stat: 'maxStreak', target: 35, rewardType: 'emote', rewardVal: 'emote_ghost', rewardLabel: 'EMOTE: 👻' },
        { id: 'ach_ascend_50', name: 'SKY SOVEREIGN', desc: 'Win Ascend 50 times', stat: 'ascendWins', target: 50, rewardType: 'emote', rewardVal: 'emote_cyclone', rewardLabel: 'EMOTE: 🌀' },
        { id: 'ach_base_50000', name: 'TITAN ANNIHILATOR', desc: 'Deal 50,000 Base Core damage', stat: 'baseDmg', target: 50000, rewardType: 'crystal', rewardVal: 500, rewardLabel: '+500 CRYSTAL' },
        { id: 'ach_hs_1000', name: 'HEADSHOT DEITY', desc: 'Land 1,000 headshots total', stat: 'headshots', target: 1000, rewardType: 'crystal', rewardVal: 500, rewardLabel: '+500 CRYSTAL' },
        { id: 'ach_wins_100', name: 'APEX SOVEREIGN', desc: 'Win 100 matches', stat: 'wins', target: 100, rewardType: 'pose', rewardVal: 'warp_blitz', rewardLabel: 'POSE: WARP BLITZ' },
        { id: 'ach_streak_50', name: 'UNTOUCHABLE GOD', desc: 'Reach a 50 KO streak', stat: 'maxStreak', target: 50, rewardType: 'crystal', rewardVal: 600, rewardLabel: '+600 CRYSTAL' },
        { id: 'ach_slayer_2500', name: 'GOD OF LASER', desc: 'Score 2,500 total KOs', stat: 'kos', target: 2500, rewardType: 'music', rewardVal: 'chromatic_blitz', rewardLabel: 'MUSIC: CHROMATIC BLITZ' },
        { id: 'ach_wins_250', name: 'ETERNAL LEGEND', desc: 'Win 250 matches', stat: 'wins', target: 250, rewardType: 'emote', rewardVal: 'emote_star', rewardLabel: 'EMOTE: 🌟' },
        { id: 'ach_weapons_75', name: 'QUICK HANDS', desc: 'Collect 75 dropped weapons', stat: 'weapons', target: 75, rewardType: 'crystal', rewardVal: 85, rewardLabel: '+85 CRYSTAL' },
        { id: 'ach_chests_40', name: 'LOCKPICKER', desc: 'Open 40 weapon chests', stat: 'chests', target: 40, rewardType: 'crystal', rewardVal: 85, rewardLabel: '+85 CRYSTAL' },
        { id: 'ach_ascend_5', name: 'ASCEND ACE', desc: 'Win Ascend 5 times', stat: 'ascendWins', target: 5, rewardType: 'crystal', rewardVal: 100, rewardLabel: '+100 CRYSTAL' },
        { id: 'ach_air_90', name: 'SKY ACROBAT', desc: 'Stay airborne for 1:30 consecutively (90s)', stat: 'airSeconds', target: 90, rewardType: 'crystal', rewardVal: 110, rewardLabel: '+110 CRYSTAL' },
        { id: 'ach_base_5000', name: 'SIEGE MASTER', desc: 'Deal 5,000 Base Core damage', stat: 'baseDmg', target: 5000, rewardType: 'crystal', rewardVal: 130, rewardLabel: '+130 CRYSTAL' },
        { id: 'ach_streak_12', name: 'ICE VEINS', desc: 'Reach a 12 KO streak', stat: 'maxStreak', target: 12, rewardType: 'emote', rewardVal: 'emote_ice', rewardLabel: 'EMOTE: 🧊' },
        { id: 'ach_hs_175', name: 'COMET MARKSMAN', desc: 'Land 175 headshots total', stat: 'headshots', target: 175, rewardType: 'pose', rewardVal: 'comet_strike', rewardLabel: 'POSE: COMET STRIKE' },
        { id: 'ach_weapons_500', name: 'ARMORY EMPEROR', desc: 'Collect 500 dropped weapons', stat: 'weapons', target: 500, rewardType: 'crystal', rewardVal: 400, rewardLabel: '+400 CRYSTAL' },
        { id: 'ach_chests_500', name: 'CHEST TYCOON', desc: 'Open 500 weapon chests', stat: 'chests', target: 500, rewardType: 'emote', rewardVal: 'emote_fox', rewardLabel: 'EMOTE: 🦊' },
        { id: 'ach_streak_40', name: 'SHADOW SOVEREIGN', desc: 'Reach a 40 KO streak', stat: 'maxStreak', target: 40, rewardType: 'pose', rewardVal: 'quantum_shadow', rewardLabel: 'POSE: QUANTUM SHADOW' },
        { id: 'ach_base_100000', name: 'CORE CATACLYSM', desc: 'Deal 100,000 Base Core damage', stat: 'baseDmg', target: 100000, rewardType: 'emote', rewardVal: 'emote_volcano', rewardLabel: 'EMOTE: 🌋' },
        { id: 'ach_ascend_100', name: 'ASCEND DEITY', desc: 'Win Ascend 100 times', stat: 'ascendWins', target: 100, rewardType: 'emote', rewardVal: 'emote_glitch', rewardLabel: 'EMOTE: 👾' },
        { id: 'ach_hs_2000', name: 'SNIPER OVERLORD', desc: 'Land 2,000 headshots total', stat: 'headshots', target: 2000, rewardType: 'crystal', rewardVal: 750, rewardLabel: '+750 CRYSTAL' },
        { id: 'ach_slayer_5000', name: 'LASER IMMORTAL', desc: 'Score 5,000 total KOs', stat: 'kos', target: 5000, rewardType: 'pose', rewardVal: 'celestial_emperor', rewardLabel: 'POSE: CELESTIAL EMPEROR' },
        { id: 'ach_wins_500', name: 'ARENA EMPEROR', desc: 'Win 500 matches', stat: 'wins', target: 500, rewardType: 'crystal', rewardVal: 1000, rewardLabel: '+1,000 CRYSTAL' },
        { id: 'ach_ultra_air_180', name: 'STRATOSPHERE GOD', desc: 'Stay airborne for 3:00 consecutively (180s)', stat: 'airSeconds', target: 180, rewardType: 'crystal', rewardVal: 650, rewardLabel: '+650 CRYSTAL' },
        { id: 'ach_ultra_online_25', name: 'ONLINE GLADIATOR', desc: 'Win 25 Play Online matches', stat: 'onlineWins', target: 25, rewardType: 'crystal', rewardVal: 700, rewardLabel: '+700 CRYSTAL' },
        { id: 'ach_ultra_chests_1000', name: 'MILLENNIUM VAULT', desc: 'Open 1,000 weapon chests', stat: 'chests', target: 1000, rewardType: 'crystal', rewardVal: 800, rewardLabel: '+800 CRYSTAL' },
        { id: 'ach_ultra_weapons_1000', name: 'GRAND ARSENAL', desc: 'Collect 1,000 dropped weapons', stat: 'weapons', target: 1000, rewardType: 'crystal', rewardVal: 800, rewardLabel: '+800 CRYSTAL' },
        { id: 'ach_ultra_streak_65', name: 'FLAWLESS PHANTOM', desc: 'Reach a 65 KO streak without dying', stat: 'maxStreak', target: 65, rewardType: 'crystal', rewardVal: 900, rewardLabel: '+900 CRYSTAL' },
        { id: 'ach_ultra_base_250k', name: 'CITADEL DEMOLISHER', desc: 'Deal 250,000 Base Core damage', stat: 'baseDmg', target: 250000, rewardType: 'crystal', rewardVal: 900, rewardLabel: '+900 CRYSTAL' },
        { id: 'ach_ultra_hs_3500', name: 'CYBERNETIC AIM', desc: 'Land 3,500 headshots total', stat: 'headshots', target: 3500, rewardType: 'crystal', rewardVal: 1000, rewardLabel: '+1,000 CRYSTAL' },
        { id: 'ach_ultra_ascend_200', name: 'HEAVENLY APEX', desc: 'Win Ascend 200 times', stat: 'ascendWins', target: 200, rewardType: 'crystal', rewardVal: 1000, rewardLabel: '+1,000 CRYSTAL' },
        { id: 'ach_ultra_kos_10k', name: 'LASER ANNIHILATOR', desc: 'Score 10,000 total KOs', stat: 'kos', target: 10000, rewardType: 'crystal', rewardVal: 1200, rewardLabel: '+1,200 CRYSTAL' },
        { id: 'ach_ultra_wins_750', name: 'IMMORTAL CHAMPION', desc: 'Win 750 matches', stat: 'wins', target: 750, rewardType: 'crystal', rewardVal: 1400, rewardLabel: '+1,400 CRYSTAL' },
        { id: 'ach_ultra_online_100', name: 'ONLINE OVERLORD', desc: 'Win 100 Play Online matches', stat: 'onlineWins', target: 100, rewardType: 'crystal', rewardVal: 1500, rewardLabel: '+1,500 CRYSTAL' },
        { id: 'ach_ultra_base_500k', name: 'WORLD BREAKER', desc: 'Deal 500,000 Base Core damage', stat: 'baseDmg', target: 500000, rewardType: 'crystal', rewardVal: 1800, rewardLabel: '+1,800 CRYSTAL' },
        { id: 'ach_ultra_streak_100', name: 'CENTURY STREAK', desc: 'Reach a 100 KO streak without dying', stat: 'maxStreak', target: 100, rewardType: 'crystal', rewardVal: 2000, rewardLabel: '+2,000 CRYSTAL' },
        { id: 'ach_ultra_hs_7500', name: 'ZERO-MISS LEGEND', desc: 'Land 7,500 headshots total', stat: 'headshots', target: 7500, rewardType: 'crystal', rewardVal: 2000, rewardLabel: '+2,000 CRYSTAL' },
        { id: 'ach_ultra_wins_1000', name: 'MILLENNIUM KING', desc: 'Win 1,000 matches', stat: 'wins', target: 1000, rewardType: 'crystal', rewardVal: 2200, rewardLabel: '+2,200 CRYSTAL' },
        { id: 'ach_ultra_kos_25k', name: 'EXTINCTION EVENT', desc: 'Score 25,000 total KOs', stat: 'kos', target: 25000, rewardType: 'crystal', rewardVal: 2500, rewardLabel: '+2,500 CRYSTAL' }
      ];

      const GUN_SHOP_ITEMS = [
        { idx: 0, cost: 0 },
        { idx: 9, cost: 650 },
        { idx: 1, cost: 1200 },
        { idx: 3, cost: 1450 },
        { idx: 5, cost: 1600 },
        { idx: 2, cost: 2200 },
        { idx: 6, cost: 2500 },
        { idx: 8, cost: 3400 },
        { idx: 4, cost: 4200 }
      ];
      const VALID_SHOP_GUN_INDICES = new Set(GUN_SHOP_ITEMS.map(g => g.idx));

      function todayKey() {
        const d = new Date();
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      }

      function getDailyTasksForDate(dateStr) {
        let h = 2166136261;
        for (let i = 0; i < dateStr.length; i++) { h ^= dateStr.charCodeAt(i); h = Math.imul(h, 16777619); }
        const copy = DAILY_POOL.slice();
        for (let i = copy.length - 1; i > 0; i--) {
          h = Math.imul(h ^ (h >>> 15), 2246822507);
          const j = (h >>> 0) % (i + 1);
          [copy[i], copy[j]] = [copy[j], copy[i]];
        }
        return copy.slice(0, 4);
      }

      const DEFAULT_EMOTES = ['emote_laugh', 'emote_angry', 'emote_sad', 'emote_skull'];

      function defaultState() {
        return {
          crystals: 0,
          ownedWeapons: [0],
          equippedWeapon: 0,
          ownedPoses: ['hero_stance'],
          equippedPose: 'hero_stance',
          ownedMusic: ['neon_synthwave'],
          equippedMusic: 'neon_synthwave',
          ownedEmotes: DEFAULT_EMOTES.slice(),
          equippedEmotes: DEFAULT_EMOTES.slice(),
          lifetime: { kos: 0, headshots: 0, maxStreak: 0, chests: 0, weapons: 0, baseDmg: 0, wins: 0, onlineWins: 0, ascendWins: 0, airSeconds: 0 },
          achievementsDone: [],
          achievementsReady: [],
          dailyDate: todayKey(),
          dailyProgress: { kos: 0, headshots: 0, maxStreak: 0, chests: 0, weapons: 0, baseDmg: 0, wins: 0, onlineWins: 0, ascendWins: 0, airSeconds: 0 },
          dailyClaimed: [],
          dailyReady: []
        };
      }

      function computeStateSig(st) {
        const core = JSON.stringify({
          c: st.crystals || 0,
          w: st.ownedWeapons || [0],
          p: st.ownedPoses || [],
          m: st.ownedMusic || [],
          e: st.ownedEmotes || [],
          a: st.achievementsDone || []
        });
        let h = 2166136261 ^ 0x5f3759df;
        for (let i = 0; i < core.length; i++) {
          h ^= core.charCodeAt(i);
          h = Math.imul(h, 16777619);
        }
        return (h >>> 0).toString(36);
      }

      let state = defaultState();
      try {
        const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
        if (saved && typeof saved === 'object') {
          const hadSig = typeof saved._sig === 'string' && saved._sig.length > 0;
          const sigOk = !hadSig || saved._sig === computeStateSig(saved);
          const cleanSaved = sigOk ? saved : { ...saved, crystals: 0, ownedWeapons: [0], equippedWeapon: 0 };
          state = {
            ...defaultState(),
            ...cleanSaved,
            lifetime: { ...defaultState().lifetime, ...(cleanSaved.lifetime || {}) },
            dailyProgress: { ...defaultState().dailyProgress, ...(cleanSaved.dailyProgress || {}) }
          };
          delete state._sig;
          if (!Array.isArray(state.achievementsReady)) state.achievementsReady = [];
          if (!Array.isArray(state.dailyReady)) state.dailyReady = [];
          state.achievementsReady = state.achievementsReady.filter(id => !state.achievementsDone.includes(id));
          state.dailyReady = state.dailyReady.filter(id => !state.dailyClaimed.includes(id));
          if (!Array.isArray(state.ownedWeapons)) state.ownedWeapons = [0];
          state.ownedWeapons = Array.from(new Set(state.ownedWeapons.map(Number).filter(i => VALID_SHOP_GUN_INDICES.has(i))));
          if (!state.ownedWeapons.includes(0)) state.ownedWeapons.unshift(0);
          if (!state.ownedWeapons.includes(Number(state.equippedWeapon))) state.equippedWeapon = 0;
          else state.equippedWeapon = Number(state.equippedWeapon);
          if (!state.ownedPoses.includes('hero_stance')) state.ownedPoses.push('hero_stance');
          if (!state.ownedMusic.includes('neon_synthwave')) state.ownedMusic.push('neon_synthwave');
          if (!Array.isArray(state.ownedEmotes)) state.ownedEmotes = DEFAULT_EMOTES.slice();
          for (const id of DEFAULT_EMOTES) { if (!state.ownedEmotes.includes(id)) state.ownedEmotes.push(id); }
          if (!Array.isArray(state.equippedEmotes)) {
            state.equippedEmotes = DEFAULT_EMOTES.slice();
          } else {
            state.equippedEmotes = state.equippedEmotes.filter(id => state.ownedEmotes.includes(id)).slice(0, 4);
          }
        }
      } catch (_) {}

      function persistLocal() {
        try {
          const stamped = { ...state, _sig: computeStateSig(state) };
          localStorage.setItem(STORAGE_KEY, JSON.stringify(stamped));
        } catch (_) {}
      }

      function ensureToday() {
        const tk = todayKey();
        if (state.dailyDate !== tk) {
          state.dailyDate = tk;
          state.dailyProgress = { kos: 0, headshots: 0, maxStreak: 0, chests: 0, weapons: 0, baseDmg: 0, wins: 0, onlineWins: 0, ascendWins: 0, airSeconds: 0 };
          state.dailyClaimed = [];
          state.dailyReady = [];
          save();
        }
      }

      function save() {
        persistLocal();
        syncCrystalCounters();
        syncClaimGlows();
        if (typeof window.scheduleCloudSync === 'function') window.scheduleCloudSync();
      }

      function applyAuthoritativeFields(prog) {
        if (!prog || typeof prog !== 'object') return;
        if (typeof prog.crystals === 'number' && Number.isFinite(prog.crystals)) {
          state.crystals = Math.max(0, Math.floor(prog.crystals));
        }
        if (Array.isArray(prog.ownedWeapons)) {
          state.ownedWeapons = Array.from(new Set(prog.ownedWeapons.map(Number).filter(i => VALID_SHOP_GUN_INDICES.has(i))));
          if (!state.ownedWeapons.includes(0)) state.ownedWeapons.unshift(0);
        }
        if (typeof prog.equippedWeapon === 'number' && state.ownedWeapons.includes(prog.equippedWeapon)) {
          state.equippedWeapon = prog.equippedWeapon;
        }
        if (Array.isArray(prog.ownedPoses)) {
          state.ownedPoses = Array.from(new Set(prog.ownedPoses));
          if (!state.ownedPoses.includes('hero_stance')) state.ownedPoses.unshift('hero_stance');
        }
        if (typeof prog.equippedPose === 'string' && state.ownedPoses.includes(prog.equippedPose)) {
          state.equippedPose = prog.equippedPose;
        }
        if (Array.isArray(prog.ownedMusic)) {
          state.ownedMusic = Array.from(new Set(prog.ownedMusic));
          if (!state.ownedMusic.includes('neon_synthwave')) state.ownedMusic.unshift('neon_synthwave');
        }
        if (typeof prog.equippedMusic === 'string' && state.ownedMusic.includes(prog.equippedMusic)) {
          state.equippedMusic = prog.equippedMusic;
          MUSIC.setTrack(state.equippedMusic);
        }
        if (Array.isArray(prog.ownedEmotes)) {
          state.ownedEmotes = Array.from(new Set([...DEFAULT_EMOTES, ...prog.ownedEmotes]));
        }
        if (Array.isArray(prog.equippedEmotes)) {
          state.equippedEmotes = prog.equippedEmotes.filter(id => state.ownedEmotes.includes(id)).slice(0, 4);
        }
        if (Array.isArray(prog.achievementsDone)) {
          state.achievementsDone = Array.from(new Set(prog.achievementsDone));
          state.achievementsReady = (state.achievementsReady || []).filter(id => !state.achievementsDone.includes(id));
        }
        if (Array.isArray(prog.dailyClaimed)) {
          state.dailyClaimed = Array.from(new Set(prog.dailyClaimed));
          state.dailyReady = (state.dailyReady || []).filter(id => !state.dailyClaimed.includes(id));
        }
        persistLocal();
        syncCrystalCounters();
        syncClaimGlows();
        if (typeof syncEmoteWheelUI === 'function') syncEmoteWheelUI();
        if (document.getElementById('hub-modal')?.classList.contains('open')) renderHub();
      }

      let economyBusy = false;
      function getAuthCreds() {
        let tok = '';
        try {
          if (typeof window.getLaserAuthToken === 'function') tok = window.getLaserAuthToken() || '';
        } catch (_) {
          tok = localStorage.getItem('laser_auth_token_v1') || '';
        }
        const base = typeof window.LASER_API_BASE === 'string' ? window.LASER_API_BASE : '';
        return { tok, base };
      }

      async function purchaseItem(category, itemId, localApplyFn) {
        if (economyBusy) return;
        const { tok, base } = getAuthCreds();
        if (!tok) {
          localApplyFn();
          return;
        }
        economyBusy = true;
        try {
          const resp = await fetch(base + '/api/economy/buy', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${tok}` },
            body: JSON.stringify({ category, itemId })
          });
          const data = await resp.json().catch(() => ({}));
          if (data && data.progression) applyAuthoritativeFields(data.progression);
          if (!resp.ok || !data.ok) {
            showToast('PURCHASE BLOCKED', 'ECONOMY CHECK', data.error || 'Could not complete purchase');
          } else {
            try { SFX.chest(); } catch (_) {}
          }
        } catch (_) {
          showToast('OFFLINE', 'PURCHASE FAILED', 'Connect online to buy items on a cloud account');
        } finally {
          economyBusy = false;
        }
      }

      function syncCrystalCounters() {
        document.querySelectorAll('.crystal-count-val').forEach(el => { el.textContent = state.crystals; });
      }

      function syncClaimGlows() {
        const hasDaily = (state.dailyReady || []).length > 0;
        const hasAch = (state.achievementsReady || []).length > 0;
        const hasAny = hasDaily || hasAch;
        document.getElementById('btn-open-hub')?.classList.toggle('has-claim', hasAny);
        document.getElementById('btn-browser-hub')?.classList.toggle('has-claim', hasAny);
        document.querySelector('.hub-tab[data-hub-tab="daily"]')?.classList.toggle('has-claim', hasDaily);
        document.querySelector('.hub-tab[data-hub-tab="achievements"]')?.classList.toggle('has-claim', hasAch);
      }

      async function claimDailyTask(taskId) {
        ensureToday();
        const todays = getDailyTasksForDate(state.dailyDate);
        const t = todays.find(x => x.id === taskId);
        if (!t || state.dailyClaimed.includes(t.id) || !state.dailyReady.includes(t.id) || economyBusy) return;
        const { tok, base } = getAuthCreds();
        if (tok) {
          economyBusy = true;
          try {
            const resp = await fetch(base + '/api/economy/claim', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${tok}` },
              body: JSON.stringify({ type: 'daily', id: t.id, dateKey: state.dailyDate })
            });
            const data = await resp.json().catch(() => ({}));
            if (data && data.progression) applyAuthoritativeFields(data.progression);
            if (resp.ok && data.ok) {
              try { SFX.chest(); } catch (_) {}
              showToast('REWARD COLLECTED', t.name, `+${t.reward} CRYSTAL ADDED`);
            }
          } catch (_) {
            showToast('OFFLINE', 'CLAIM FAILED', 'Connect online to collect cloud rewards');
          } finally {
            economyBusy = false;
          }
          return;
        }
        state.dailyReady = state.dailyReady.filter(id => id !== t.id);
        state.dailyClaimed.push(t.id);
        state.crystals += t.reward;
        save();
        try { SFX.chest(); } catch (_) {}
        showToast('REWARD COLLECTED', t.name, `+${t.reward} CRYSTAL ADDED`);
        renderHub();
      }

      async function claimAchievement(achId) {
        const a = ACHIEVEMENTS.find(x => x.id === achId);
        if (!a || state.achievementsDone.includes(a.id) || !state.achievementsReady.includes(a.id) || economyBusy) return;
        const { tok, base } = getAuthCreds();
        if (tok) {
          economyBusy = true;
          try {
            const resp = await fetch(base + '/api/economy/claim', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${tok}` },
              body: JSON.stringify({ type: 'achievement', id: a.id })
            });
            const data = await resp.json().catch(() => ({}));
            if (data && data.progression) applyAuthoritativeFields(data.progression);
            if (resp.ok && data.ok) {
              try { SFX.chest(); } catch (_) {}
              showToast('REWARD COLLECTED', a.name, a.rewardLabel);
            }
          } catch (_) {
            showToast('OFFLINE', 'CLAIM FAILED', 'Connect online to collect cloud rewards');
          } finally {
            economyBusy = false;
          }
          return;
        }
        state.achievementsReady = state.achievementsReady.filter(id => id !== a.id);
        state.achievementsDone.push(a.id);
        if (a.rewardType === 'crystal') {
          state.crystals += a.rewardVal;
        } else if (a.rewardType === 'pose' && !state.ownedPoses.includes(a.rewardVal)) {
          state.ownedPoses.push(a.rewardVal);
        } else if (a.rewardType === 'music' && !state.ownedMusic.includes(a.rewardVal)) {
          state.ownedMusic.push(a.rewardVal);
        } else if (a.rewardType === 'emote' && !state.ownedEmotes.includes(a.rewardVal)) {
          state.ownedEmotes.push(a.rewardVal);
        }
        save();
        try { SFX.chest(); } catch (_) {}
        showToast('REWARD COLLECTED', a.name, a.rewardLabel);
        renderHub();
      }

      function showToast(kicker, title, sub) {
        const wrap = document.getElementById('reward-toast-wrap');
        if (!wrap) return;
        const el = document.createElement('div');
        el.className = 'reward-toast';
        el.innerHTML = `<div class="reward-toast-kicker">${kicker}</div><div class="reward-toast-title">${title}</div><div class="reward-toast-sub">${sub}</div>`;
        wrap.appendChild(el);
        setTimeout(() => { el.remove(); }, 4200);
      }

      function checkUnlocks() {
        ensureToday();
        let changed = false;
        const todays = getDailyTasksForDate(state.dailyDate);
        for (const t of todays) {
          if (state.dailyClaimed.includes(t.id) || state.dailyReady.includes(t.id)) continue;
          const val = state.dailyProgress[t.stat] || 0;
          if (val >= t.target) {
            state.dailyReady.push(t.id);
            changed = true;
            showToast('DAILY TASK COMPLETE', t.name, `OPEN DAILY TASKS TO COLLECT +${t.reward} CRYSTAL`);
          }
        }
        for (const a of ACHIEVEMENTS) {
          if (state.achievementsDone.includes(a.id) || state.achievementsReady.includes(a.id)) continue;
          const val = state.lifetime[a.stat] || 0;
          if (val >= a.target) {
            state.achievementsReady.push(a.id);
            changed = true;
            showToast('ACHIEVEMENT READY', a.name, `OPEN ACHIEVEMENTS TO COLLECT ${a.rewardLabel}`);
          }
        }
        if (changed) {
          save();
          if (document.getElementById('hub-modal')?.classList.contains('open')) renderHub();
        }
      }

      const CRYSTAL_ICON = `<svg class="crystal-svg" viewBox="0 0 24 24" width="13" height="13"><polygon points="12,1.5 19.8,5.8 22.5,12 19.8,18.2 12,22.5 4.2,18.2 1.5,12 4.2,5.8" fill="#1e90ff" stroke="#7ceeff" stroke-width="1.3"/><polygon points="12,1.5 19.8,5.8 12,10.2 4.2,5.8" fill="#63dcff"/><polygon points="4.2,5.8 12,10.2 7.5,17 1.5,12" fill="#26a9ff"/><polygon points="19.8,5.8 22.5,12 16.5,17 12,10.2" fill="#0d6efd"/><polygon points="12,10.2 16.5,17 12,22.5 7.5,17" fill="#38c6ff"/><polygon points="7.5,17 12,22.5 4.2,18.2" fill="#0a4fb8"/><polygon points="16.5,17 19.8,18.2 12,22.5" fill="#093f94"/></svg>`;

      let activeTab = 'daily';
      function renderHub() {
        ensureToday();
        syncCrystalCounters();
        syncClaimGlows();
        const body = document.getElementById('hub-body');
        if (!body) return;
        document.querySelectorAll('.hub-tab').forEach(btn => {
          btn.classList.toggle('active', btn.dataset.hubTab === activeTab);
        });

        if (activeTab === 'daily') {
          const todays = getDailyTasksForDate(state.dailyDate).slice().sort((a, b) => {
            const ar = state.dailyReady.includes(a.id) ? 0 : (state.dailyClaimed.includes(a.id) ? 2 : 1);
            const br = state.dailyReady.includes(b.id) ? 0 : (state.dailyClaimed.includes(b.id) ? 2 : 1);
            return ar - br;
          });
          body.innerHTML = `<div class="hub-subnote"><span>TODAY (${state.dailyDate}) &mdash; COMPLETE &amp; COLLECT FOR +10 CRYSTAL EACH</span><span>${state.dailyClaimed.length} / ${todays.length} COLLECTED</span></div>` +
            todays.map(t => {
              const cur = Math.min(t.target, state.dailyProgress[t.stat] || 0);
              const ready = state.dailyReady.includes(t.id);
              const done = state.dailyClaimed.includes(t.id);
              const pct = Math.min(100, Math.round((cur / t.target) * 100));
              const rightHtml = ready
                ? `<button class="claim-btn" data-claim-daily="${t.id}">COLLECT +${t.reward} ${CRYSTAL_ICON}</button>`
                : `<div class="task-reward-tag">${done ? '&#10003; COLLECTED ' : `+${t.reward} `}${done ? '' : CRYSTAL_ICON}</div>`;
              return `<div class="task-row ${done ? 'done' : ''} ${ready ? 'claimable' : ''}">
                <div class="task-info">
                  <div class="task-name">${t.name}</div>
                  <div class="task-desc">${t.desc} (${cur} / ${t.target})</div>
                  <div class="task-bar-wrap"><div class="task-bar-fill" style="width:${pct}%"></div></div>
                </div>
                ${rightHtml}
              </div>`;
            }).join('');
        } else if (activeTab === 'achievements') {
          const orderedAchs = ACHIEVEMENTS.slice().sort((a, b) => {
            const ar = state.achievementsReady.includes(a.id) ? 0 : (state.achievementsDone.includes(a.id) ? 2 : 1);
            const br = state.achievementsReady.includes(b.id) ? 0 : (state.achievementsDone.includes(b.id) ? 2 : 1);
            return ar - br;
          });
          body.innerHTML = `<div class="hub-subnote"><span>ONE-TIME MILESTONES &mdash; COLLECT CRYSTAL, POSES, MUSIC &amp; EMOTES</span><span>${state.achievementsDone.length} / ${ACHIEVEMENTS.length} COLLECTED</span></div>` +
            orderedAchs.map(a => {
              const cur = Math.min(a.target, state.lifetime[a.stat] || 0);
              const ready = state.achievementsReady.includes(a.id);
              const done = state.achievementsDone.includes(a.id);
              const pct = Math.min(100, Math.round((cur / a.target) * 100));
              const rewardText = a.rewardType === 'crystal' ? `+${a.rewardVal} ${CRYSTAL_ICON}` : a.rewardLabel;
              const rightHtml = ready
                ? `<button class="claim-btn" data-claim-ach="${a.id}">COLLECT ${rewardText}</button>`
                : `<div class="task-reward-tag">${done ? '&#10003; ' : ''}${rewardText}</div>`;
              return `<div class="task-row ${done ? 'done' : ''} ${ready ? 'claimable' : ''}">
                <div class="task-info">
                  <div class="task-name">${a.name}</div>
                  <div class="task-desc">${a.desc} (${cur} / ${a.target})</div>
                  <div class="task-bar-wrap"><div class="task-bar-fill" style="width:${pct}%"></div></div>
                </div>
                ${rightHtml}
              </div>`;
            }).join('');
        } else if (activeTab === 'guns') {
          const eqW = WEAPONS[state.equippedWeapon] || WEAPONS[0];
          body.innerHTML = `<div class="hub-subnote"><span>START EVERY MATCH WITH YOUR EQUIPPED GUN (DROPS ON KO &rarr; RESPAWN WITH PULSE CARBINE)</span><span>EQUIPPED: ${eqW.name}</span></div>` +
            `<div class="shop-grid">` + GUN_SHOP_ITEMS.map(item => {
              const w = WEAPONS[item.idx];
              if (!w) return '';
              const owned = state.ownedWeapons.includes(item.idx);
              const equipped = state.equippedWeapon === item.idx;
              const unbuyable = !owned && state.crystals < item.cost;
              let btnHtml;
              if (equipped) btnHtml = `<button class="shop-btn equipped-btn" disabled>&#10003; EQUIPPED</button>`;
              else if (owned) btnHtml = `<button class="shop-btn" data-equip-weapon="${item.idx}">EQUIP</button>`;
              else btnHtml = `<button class="shop-btn" data-buy-weapon="${item.idx}" ${unbuyable ? 'disabled' : ''}>BUY ${item.cost.toLocaleString()} ${CRYSTAL_ICON}</button>`;
              const shotTxt = w.pellets > 1 ? `${w.damage}x${w.pellets} DMG` : (w.burst > 1 ? `${w.damage}x${w.burst} DMG` : `${w.damage} DMG`);
              return `<div class="shop-item ${equipped ? 'equipped' : ''} ${unbuyable ? 'unbuyable' : ''}" style="border-color:${equipped ? '#39ff14' : (w.rarityColor + '55')}">
                <div class="shop-item-head">
                  <div class="shop-item-name" style="color:${w.rarityColor}">${w.name}</div>
                  <span class="shop-item-tier" style="color:${w.rarityColor}; border-color:${w.rarityColor}">${w.rarity}</span>
                </div>
                <div class="shop-item-desc">${w.ability}</div>
                <div class="gun-shop-stats">${shotTxt} &bull; MAG ${w.magSize} &bull; ${w.range}m &bull; ${(w.reloadMs / 1000).toFixed(2)}s RLD</div>
                <div class="shop-item-actions">${btnHtml}</div>
              </div>`;
            }).join('') + `</div>`;
        } else if (activeTab === 'poses') {
          body.innerHTML = `<div class="hub-subnote"><span>VICTORY POSES PLAY ON THE TITLE SCREEN &amp; 3D WINNER SCREEN</span><span>EQUIPPED: ${POSES.find(p => p.id === state.equippedPose)?.name || 'HERO STANCE'}</span></div>` +
            `<div class="shop-grid">` + POSES.map(p => {
              const owned = state.ownedPoses.includes(p.id);
              const equipped = state.equippedPose === p.id;
              const unbuyable = !owned && (p.cost === null || state.crystals < p.cost);
              let btnHtml;
              if (equipped) btnHtml = `<button class="shop-btn equipped-btn" disabled>&#10003; EQUIPPED</button>`;
              else if (owned) btnHtml = `<button class="shop-btn" data-equip-pose="${p.id}">EQUIP</button>`;
              else if (p.cost === null) btnHtml = `<button class="shop-btn locked-btn" disabled>${p.unlockHint}</button>`;
              else btnHtml = `<button class="shop-btn" data-buy-pose="${p.id}" ${state.crystals < p.cost ? 'disabled' : ''}>BUY ${p.cost} ${CRYSTAL_ICON}</button>`;
              return `<div class="shop-item ${equipped ? 'equipped' : ''} ${unbuyable ? 'unbuyable' : ''}">
                <div class="shop-item-head">
                  <div class="shop-item-name">${p.name}</div>
                  <span class="shop-item-tier">${p.tier}</span>
                </div>
                <div class="shop-item-desc">${p.desc}</div>
                <div class="shop-item-actions">
                  <button class="shop-btn preview-btn" data-preview-pose="${p.id}" title="Preview 3D Pose">&#9654;</button>
                  ${btnHtml}
                </div>
              </div>`;
            }).join('') + `</div>`;
        } else if (activeTab === 'music') {
          body.innerHTML = `<div class="hub-subnote"><span>BACKGROUND MUSIC TRACKS &mdash; CLICK PREVIEW TO LISTEN</span><span>EQUIPPED: ${MUSIC_ITEMS.find(m => m.id === state.equippedMusic)?.name || 'NEON SYNTHWAVE'}</span></div>` +
            `<div class="shop-grid">` + MUSIC_ITEMS.map(m => {
              const owned = state.ownedMusic.includes(m.id);
              const equipped = state.equippedMusic === m.id;
              const unbuyable = !owned && (m.cost === null || state.crystals < m.cost);
              let btnHtml;
              if (equipped) btnHtml = `<button class="shop-btn equipped-btn" disabled>&#10003; EQUIPPED</button>`;
              else if (owned) btnHtml = `<button class="shop-btn" data-equip-music="${m.id}">EQUIP</button>`;
              else if (m.cost === null) btnHtml = `<button class="shop-btn locked-btn" disabled>${m.unlockHint}</button>`;
              else btnHtml = `<button class="shop-btn" data-buy-music="${m.id}" ${state.crystals < m.cost ? 'disabled' : ''}>BUY ${m.cost} ${CRYSTAL_ICON}</button>`;
              return `<div class="shop-item ${equipped ? 'equipped' : ''} ${unbuyable ? 'unbuyable' : ''}">
                <div class="shop-item-head">
                  <div class="shop-item-name">${m.name}</div>
                  <span class="shop-item-tier">${m.bpm} BPM</span>
                </div>
                <div class="shop-item-desc">${m.desc}</div>
                <div class="shop-item-actions">
                  <button class="shop-btn preview-btn" data-preview-music="${m.id}">&#9654;</button>
                  ${btnHtml}
                </div>
              </div>`;
            }).join('') + `</div>`;
        } else if (activeTab === 'emotes') {
          const equippedBar = state.equippedEmotes.length > 0
            ? state.equippedEmotes.map((id, idx) => {
                const em = EMOTE_ITEMS.find(x => x.id === id);
                return `${idx + 1}: ${em ? em.emoji : '😂'}`;
              }).join(' &nbsp;|&nbsp; ')
            : 'NONE SELECTED';
          const wheelFull = state.equippedEmotes.length >= 4;
          body.innerHTML = `<div class="hub-subnote"><span>SELECT UP TO 4 EMOTES (${state.equippedEmotes.length} / 4 EQUIPPED)</span><span>${equippedBar}</span></div>` +
            `<div class="shop-grid">` + EMOTE_ITEMS.map(em => {
              const owned = state.ownedEmotes.includes(em.id);
              const eqIdx = state.equippedEmotes.indexOf(em.id);
              const equipped = eqIdx >= 0;
              const unbuyable = !owned && (em.cost === null || state.crystals < em.cost);
              let btnHtml;
              if (equipped) btnHtml = `<button class="shop-btn equipped-btn" style="cursor:pointer;" data-unequip-emote="${em.id}">&#10003; SLOT ${eqIdx + 1} (DESELECT)</button>`;
              else if (owned) btnHtml = `<button class="shop-btn ${wheelFull ? 'locked-btn' : ''}" data-equip-emote="${em.id}" ${wheelFull ? 'disabled' : ''}>${wheelFull ? 'WHEEL FULL (4/4)' : 'SELECT'}</button>`;
              else if (em.cost === null) btnHtml = `<button class="shop-btn locked-btn" disabled>${em.unlockHint}</button>`;
              else btnHtml = `<button class="shop-btn" data-buy-emote="${em.id}" ${state.crystals < em.cost ? 'disabled' : ''}>BUY ${em.cost} ${CRYSTAL_ICON}</button>`;
              return `<div class="shop-item ${equipped ? 'equipped' : ''} ${unbuyable ? 'unbuyable' : ''}">
                <div class="shop-item-head">
                  <div class="shop-item-name"><span style="font-size:20px;margin-right:6px;">${em.emoji}</span>${em.name}</div>
                  <span class="shop-item-tier">${em.tier}</span>
                </div>
                <div class="shop-item-desc">${em.desc}</div>
                <div class="shop-item-actions">${btnHtml}</div>
              </div>`;
            }).join('') + `</div>`;
        }
      }

      // Initialize equipped music track & bind modal UI once DOM is ready
      MUSIC.setTrack(state.equippedMusic);
      ensureToday();
      syncCrystalCounters();
      syncClaimGlows();

      const hubModal = document.getElementById('hub-modal');
      const openHub = (tab) => {
        initAudio();
        if (tab) activeTab = tab;
        renderHub();
        hubModal.classList.add('open');
      };
      const closeHub = () => {
        hubModal.classList.remove('open');
        // Restore equipped track if user was previewing another track
        MUSIC.setTrack(state.equippedMusic);
        if (!isPlaying) MUSIC.setMode('menu');
      };

      const openHubSmart = () => {
        const defaultTab = (state.dailyReady.length === 0 && state.achievementsReady.length > 0) ? 'achievements' : 'daily';
        openHub(defaultTab);
      };
      document.getElementById('btn-open-hub')?.addEventListener('click', openHubSmart);
      document.getElementById('btn-browser-hub')?.addEventListener('click', openHubSmart);
      document.getElementById('btn-hub-close')?.addEventListener('click', closeHub);
      document.getElementById('btn-close-pose-preview')?.addEventListener('click', () => {
        previewPoseId = null;
        document.getElementById('pose-preview-bar').style.display = 'none';
        if (previewPrevScreen === 'online') {
          document.getElementById('online-setup').style.display = 'flex';
        } else {
          document.getElementById('menu').style.display = 'flex';
        }
        openHub('poses');
      });
      document.querySelectorAll('.hub-tab').forEach(btn => {
        btn.addEventListener('click', () => { activeTab = btn.dataset.hubTab; renderHub(); });
      });

      document.getElementById('hub-body')?.addEventListener('click', (e) => {
        const claimDaily = e.target.closest('[data-claim-daily]');
        if (claimDaily) { claimDailyTask(claimDaily.dataset.claimDaily); return; }
        const claimAch = e.target.closest('[data-claim-ach]');
        if (claimAch) { claimAchievement(claimAch.dataset.claimAch); return; }
        const buyWeapon = e.target.closest('[data-buy-weapon]');
        if (buyWeapon) {
          const wIdx = Number(buyWeapon.dataset.buyWeapon);
          const item = GUN_SHOP_ITEMS.find(g => g.idx === wIdx);
          if (item && state.crystals >= item.cost && !state.ownedWeapons.includes(wIdx)) {
            purchaseItem('weapon', wIdx, () => {
              state.crystals -= item.cost;
              state.ownedWeapons.push(wIdx);
              state.equippedWeapon = wIdx;
              save(); renderHub();
            });
          }
          return;
        }
        const eqWeapon = e.target.closest('[data-equip-weapon]');
        if (eqWeapon) {
          const wIdx = Number(eqWeapon.dataset.equipWeapon);
          if (state.ownedWeapons.includes(wIdx)) {
            state.equippedWeapon = wIdx;
            save(); renderHub();
          }
          return;
        }
        const buyPose = e.target.closest('[data-buy-pose]');
        if (buyPose) {
          const item = POSES.find(p => p.id === buyPose.dataset.buyPose);
          if (item && item.cost !== null && state.crystals >= item.cost && !state.ownedPoses.includes(item.id)) {
            purchaseItem('pose', item.id, () => {
              state.crystals -= item.cost;
              state.ownedPoses.push(item.id);
              state.equippedPose = item.id;
              save(); renderHub();
            });
          }
          return;
        }
        const eqPose = e.target.closest('[data-equip-pose]');
        if (eqPose && state.ownedPoses.includes(eqPose.dataset.equipPose)) {
          state.equippedPose = eqPose.dataset.equipPose;
          save(); renderHub();
          return;
        }
        const prevPose = e.target.closest('[data-preview-pose]');
        if (prevPose) {
          const item = POSES.find(p => p.id === prevPose.dataset.previewPose);
          if (item) {
            previewPoseId = item.id;
            winnerPhase = 0;
            hubModal.classList.remove('open');
            const menuEl = document.getElementById('menu');
            const onlineEl = document.getElementById('online-setup');
            previewPrevScreen = (onlineEl && onlineEl.style.display === 'flex') ? 'online' : 'menu';
            if (menuEl) menuEl.style.display = 'none';
            if (onlineEl) onlineEl.style.display = 'none';
            document.getElementById('pose-preview-name').textContent = item.name;
            document.getElementById('pose-preview-bar').style.display = 'flex';
          }
          return;
        }
        const buyMusic = e.target.closest('[data-buy-music]');
        if (buyMusic) {
          const item = MUSIC_ITEMS.find(m => m.id === buyMusic.dataset.buyMusic);
          if (item && item.cost !== null && state.crystals >= item.cost && !state.ownedMusic.includes(item.id)) {
            purchaseItem('music', item.id, () => {
              state.crystals -= item.cost;
              state.ownedMusic.push(item.id);
              state.equippedMusic = item.id;
              MUSIC.setTrack(item.id);
              save(); renderHub();
            });
          }
          return;
        }
        const eqMusic = e.target.closest('[data-equip-music]');
        if (eqMusic && state.ownedMusic.includes(eqMusic.dataset.equipMusic)) {
          state.equippedMusic = eqMusic.dataset.equipMusic;
          MUSIC.setTrack(state.equippedMusic);
          save(); renderHub();
          return;
        }
        const prevMusic = e.target.closest('[data-preview-music]');
        if (prevMusic) {
          initAudio();
          MUSIC.setTrack(prevMusic.dataset.previewMusic);
          MUSIC.setMode('combat');
          MUSIC.start();
          return;
        }
        const buyEmote = e.target.closest('[data-buy-emote]');
        if (buyEmote) {
          const item = EMOTE_ITEMS.find(x => x.id === buyEmote.dataset.buyEmote);
          if (item && item.cost !== null && state.crystals >= item.cost && !state.ownedEmotes.includes(item.id)) {
            purchaseItem('emote', item.id, () => {
              state.crystals -= item.cost;
              state.ownedEmotes.push(item.id);
              if (state.equippedEmotes.length < 4) state.equippedEmotes.push(item.id);
              save();
              if (typeof syncEmoteWheelUI === 'function') syncEmoteWheelUI();
              renderHub();
            });
          }
          return;
        }
        const eqEmote = e.target.closest('[data-equip-emote]');
        if (eqEmote && state.ownedEmotes.includes(eqEmote.dataset.equipEmote)) {
          const id = eqEmote.dataset.equipEmote;
          if (!state.equippedEmotes.includes(id) && state.equippedEmotes.length < 4) {
            state.equippedEmotes.push(id);
            save();
            if (typeof syncEmoteWheelUI === 'function') syncEmoteWheelUI();
            renderHub();
          }
          return;
        }
        const uneqEmote = e.target.closest('[data-unequip-emote]');
        if (uneqEmote) {
          const id = uneqEmote.dataset.unequipEmote;
          state.equippedEmotes = state.equippedEmotes.filter(x => x !== id);
          save();
          if (typeof syncEmoteWheelUI === 'function') syncEmoteWheelUI();
          renderHub();
          return;
        }
      });

      let lastGuestRewardAt = 0;
      return Object.freeze({
        record(stat, delta = 1) {
          ensureToday();
          state.lifetime[stat] = (state.lifetime[stat] || 0) + delta;
          state.dailyProgress[stat] = (state.dailyProgress[stat] || 0) + delta;
          save();
          checkUnlocks();
        },
        recordMax(stat, val) {
          ensureToday();
          let changed = false;
          if (val > (state.lifetime[stat] || 0)) { state.lifetime[stat] = val; changed = true; }
          if (val > (state.dailyProgress[stat] || 0)) { state.dailyProgress[stat] = val; changed = true; }
          if (changed) {
            save();
            checkUnlocks();
          }
        },
        applyServerState(prog) {
          applyAuthoritativeFields(prog);
        },
        syncServerBalance(newBalance) {
          if (typeof newBalance !== 'number' || !Number.isFinite(newBalance)) return;
          state.crystals = Math.max(0, Math.floor(newBalance));
          persistLocal();
          syncCrystalCounters();
          if (document.getElementById('hub-modal')?.classList.contains('open')) renderHub();
        },
        creditGuestMatch(meta) {
          // Guest-only bounded match payout with cooldown (signed-in accounts are credited strictly server-side)
          if (getAuthCreds().tok) return 0;
          const now = Date.now();
          if (now - lastGuestRewardAt < 25000) return 0;
          lastGuestRewardAt = now;
          const totalPlayers = Math.max(2, Math.min(10, Number(meta?.totalPlayers) || 10));
          const humanCount = Math.max(1, Math.min(totalPlayers, Number(meta?.humanCount) || 1));
          const pool = (totalPlayers * 10) + (humanCount * 35) + (humanCount >= 2 ? 25 : 0);
          const maxCap = Math.round(pool * 0.62);
          const amt = Math.max(10, Math.min(maxCap, Math.round(Number(meta?.crystals) || 10)));
          state.crystals = (state.crystals || 0) + amt;
          persistLocal();
          syncCrystalCounters();
          return amt;
        },
        getEquippedWeapon() {
          return state.ownedWeapons.includes(state.equippedWeapon) ? state.equippedWeapon : 0;
        },
        getOwnedWeapons() {
          return (state.ownedWeapons || [0]).slice();
        },
        getEquippedPose() { return state.equippedPose || 'hero_stance'; },
        getEquippedMusic() { return state.equippedMusic || 'neon_synthwave'; },
        getEquippedEmotes() {
          return (state.equippedEmotes || DEFAULT_EMOTES).slice(0, 4).map(id => {
            const found = EMOTE_ITEMS.find(x => x.id === id);
            return found ? found.emoji : '😂';
          });
        },
        exportState() {
          ensureToday();
          return JSON.parse(JSON.stringify(state));
        },
        importState(incoming, merge = false) {
          if (!incoming || typeof incoming !== 'object') return;
          const base = defaultState();
          const inc = {
            ...base,
            ...incoming,
            lifetime: { ...base.lifetime, ...(incoming.lifetime || {}) },
            dailyProgress: { ...base.dailyProgress, ...(incoming.dailyProgress || {}) }
          };
          if (merge) {
            // Server DB is strictly authoritative for economy & unlocks on signed-in accounts
            state.crystals = Math.max(0, Math.floor(Number(inc.crystals) || 0));
            state.ownedWeapons = Array.from(new Set((inc.ownedWeapons || [0]).map(Number).filter(i => VALID_SHOP_GUN_INDICES.has(i))));
            if (!state.ownedWeapons.includes(0)) state.ownedWeapons.unshift(0);
            state.ownedPoses = Array.from(new Set(inc.ownedPoses || ['hero_stance']));
            state.ownedMusic = Array.from(new Set(inc.ownedMusic || ['neon_synthwave']));
            state.ownedEmotes = Array.from(new Set([...DEFAULT_EMOTES, ...(inc.ownedEmotes || [])]));
            state.achievementsDone = Array.from(new Set(inc.achievementsDone || []));
            state.achievementsReady = Array.from(new Set([...(state.achievementsReady || []), ...(inc.achievementsReady || [])]))
              .filter(id => !state.achievementsDone.includes(id));
            for (const k of Object.keys(base.lifetime)) {
              state.lifetime[k] = Math.max(state.lifetime[k] || 0, inc.lifetime[k] || 0);
            }
            if (inc.dailyDate === todayKey()) {
              for (const k of Object.keys(base.dailyProgress)) {
                state.dailyProgress[k] = Math.max(state.dailyProgress[k] || 0, inc.dailyProgress[k] || 0);
              }
              state.dailyClaimed = Array.from(new Set(inc.dailyClaimed || []));
              state.dailyReady = Array.from(new Set([...(state.dailyReady || []), ...(inc.dailyReady || [])]))
                .filter(id => !state.dailyClaimed.includes(id));
            }
            if (typeof inc.equippedWeapon === 'number' && state.ownedWeapons.includes(inc.equippedWeapon)) state.equippedWeapon = inc.equippedWeapon;
            if (inc.equippedPose && state.ownedPoses.includes(inc.equippedPose)) state.equippedPose = inc.equippedPose;
            if (inc.equippedMusic && state.ownedMusic.includes(inc.equippedMusic)) state.equippedMusic = inc.equippedMusic;
            if (Array.isArray(inc.equippedEmotes) && inc.equippedEmotes.length > 0) {
              state.equippedEmotes = inc.equippedEmotes.filter(id => state.ownedEmotes.includes(id)).slice(0, 4);
            }
          } else {
            state = inc;
          }
          if (!Array.isArray(state.ownedWeapons)) state.ownedWeapons = [0];
          state.ownedWeapons = Array.from(new Set(state.ownedWeapons.map(Number).filter(i => VALID_SHOP_GUN_INDICES.has(i))));
          if (!state.ownedWeapons.includes(0)) state.ownedWeapons.unshift(0);
          if (!state.ownedWeapons.includes(Number(state.equippedWeapon))) state.equippedWeapon = 0;
          else state.equippedWeapon = Number(state.equippedWeapon);
          if (!state.ownedPoses.includes('hero_stance')) state.ownedPoses.push('hero_stance');
          if (!state.ownedMusic.includes('neon_synthwave')) state.ownedMusic.push('neon_synthwave');
          for (const id of DEFAULT_EMOTES) { if (!state.ownedEmotes.includes(id)) state.ownedEmotes.push(id); }
          state.equippedEmotes = (state.equippedEmotes || DEFAULT_EMOTES).filter(id => state.ownedEmotes.includes(id)).slice(0, 4);
          persistLocal();
          MUSIC.setTrack(state.equippedMusic || 'neon_synthwave');
          syncCrystalCounters();
          syncClaimGlows();
          if (typeof syncEmoteWheelUI === 'function') syncEmoteWheelUI();
          if (document.getElementById('hub-modal')?.classList.contains('open')) renderHub();
        }
      });
    })();

