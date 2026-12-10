import { getXRPrefs, subscribeXRPrefs } from './xr-comfort.js';

function createNoiseBuffer(ctx, durationSec = 1.0) {
  const len = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  return buf;
}

export function generateImpulseResponse(ctx, env = 'street') {
  const presets = {
    room: { dur: 0.55, decay: 4.8, lpHz: 4200, earlyTap: 0.018 },
    street: { dur: 1.25, decay: 2.8, lpHz: 3200, earlyTap: 0.045 },
    plaza: { dur: 1.65, decay: 2.2, lpHz: 3600, earlyTap: 0.065 },
    dream: { dur: 3.1, decay: 1.4, lpHz: 2600, earlyTap: 0.085 }
  };
  const cfg = presets[env] || presets.street;
  const len = Math.max(1, Math.floor(ctx.sampleRate * cfg.dur));
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  const earlyIdx = Math.floor(ctx.sampleRate * cfg.earlyTap);

  for (let ch = 0; ch < 2; ch++) {
    const out = buf.getChannelData(ch);
    let lp = 0;
    const alpha = Math.min(0.9, (2 * Math.PI * cfg.lpHz) / ctx.sampleRate);
    for (let i = 0; i < len; i++) {
      const t = i / len;
      const envGain = Math.pow(1 - t, cfg.decay);
      const raw = (Math.random() * 2 - 1) * envGain;
      lp += alpha * (raw - lp);
      let sample = lp * 0.45;
      if (i === earlyIdx + ch * 190) sample += 0.35;
      if (i === earlyIdx * 2 + ch * 310) sample += 0.2;
      out[i] = sample;
    }
  }
  return buf;
}

export function createSpatialAudioEngine(THREE, { environment = 'street', context = null } = {}) {
  let ctx = context || null;
  let masterGain = null;
  let dryGain = null;
  let reverbGain = null;
  let reverbSend = null;
  let convolver = null;
  let compressor = null;
  let noiseBuf = null;
  let currentEnv = environment;
  let prefs = getXRPrefs();

  const camPos = THREE ? new THREE.Vector3() : null;
  const camFwd = THREE ? new THREE.Vector3() : null;
  const camUp = THREE ? new THREE.Vector3() : null;
  const camQuat = THREE ? new THREE.Quaternion() : null;

  function applyVolumes() {
    if (!ctx || !masterGain || !reverbGain || !dryGain) return;
    const now = ctx.currentTime;
    masterGain.gain.setTargetAtTime(prefs.masterVol, now, 0.02);
    dryGain.gain.setTargetAtTime(prefs.sfxVol, now, 0.02);
    reverbGain.gain.setTargetAtTime(prefs.reverbVol * prefs.sfxVol, now, 0.02);
  }

  function ensureContext() {
    if (typeof window === 'undefined' && typeof AudioContext === 'undefined') return null;
    if (!ctx) {
      const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
    }
    if (!masterGain) {
      compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -10;
      compressor.knee.value = 18;
      compressor.ratio.value = 6;
      compressor.attack.value = 0.003;
      compressor.release.value = 0.16;

      masterGain = ctx.createGain();
      dryGain = ctx.createGain();
      reverbGain = ctx.createGain();
      reverbSend = ctx.createGain();
      convolver = ctx.createConvolver();
      convolver.buffer = generateImpulseResponse(ctx, currentEnv);

      dryGain.connect(masterGain);
      reverbSend.connect(convolver);
      convolver.connect(reverbGain);
      reverbGain.connect(masterGain);
      masterGain.connect(compressor);
      compressor.connect(ctx.destination);
      noiseBuf = createNoiseBuffer(ctx, 1.5);
      applyVolumes();
    }
    if (ctx.state === 'suspended') {
      try { ctx.resume(); } catch {}
    }
    return ctx;
  }

  const unsub = subscribeXRPrefs((p) => {
    prefs = p;
    applyVolumes();
  });

  function setEnvironment(env) {
    currentEnv = env || 'street';
    if (ctx && convolver) {
      try {
        convolver.buffer = generateImpulseResponse(ctx, currentEnv);
      } catch {}
    }
  }

  function syncListener(camera) {
    if (!ctx || !camera || !THREE) return;
    const listener = ctx.listener;
    if (!listener) return;
    camera.getWorldPosition(camPos);
    camera.getWorldQuaternion(camQuat);
    camFwd.set(0, 0, -1).applyQuaternion(camQuat).normalize();
    camUp.set(0, 1, 0).applyQuaternion(camQuat).normalize();

    const now = ctx.currentTime;
    if ('positionX' in listener && listener.positionX) {
      listener.positionX.setValueAtTime(camPos.x, now);
      listener.positionY.setValueAtTime(camPos.y, now);
      listener.positionZ.setValueAtTime(camPos.z, now);
      listener.forwardX.setValueAtTime(camFwd.x, now);
      listener.forwardY.setValueAtTime(camFwd.y, now);
      listener.forwardZ.setValueAtTime(camFwd.z, now);
      listener.upX.setValueAtTime(camUp.x, now);
      listener.upY.setValueAtTime(camUp.y, now);
      listener.upZ.setValueAtTime(camUp.z, now);
    } else if (typeof listener.setPosition === 'function') {
      listener.setPosition(camPos.x, camPos.y, camPos.z);
      listener.setOrientation(camFwd.x, camFwd.y, camFwd.z, camUp.x, camUp.y, camUp.z);
    }
  }

  function createSpatialNode(worldPos, {
    refDistance = 1.5,
    maxDistance = 75,
    rolloffFactor = 1.15,
    reverbAmount = 0.35,
    gain = 1.0,
    lowpassHz = 0
  } = {}) {
    const c = ensureContext();
    if (!c) return null;
    const inGain = c.createGain();
    inGain.gain.value = gain;

    let headNode = inGain;
    let filter = null;
    if (lowpassHz > 0) {
      filter = c.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = lowpassHz;
      inGain.connect(filter);
      headNode = filter;
    }

    const panner = c.createPanner();
    panner.panningModel = prefs.hrtf ? 'HRTF' : 'equalpower';
    panner.distanceModel = 'inverse';
    panner.refDistance = refDistance;
    panner.maxDistance = maxDistance;
    panner.rolloffFactor = rolloffFactor;

    const setPosition = (pos) => {
      if (!pos) return;
      const x = Array.isArray(pos) ? pos[0] : (pos.x ?? 0);
      const y = Array.isArray(pos) ? pos[1] : (pos.y ?? 0);
      const z = Array.isArray(pos) ? pos[2] : (pos.z ?? 0);
      if ('positionX' in panner && panner.positionX) {
        panner.positionX.setValueAtTime(x, c.currentTime);
        panner.positionY.setValueAtTime(y, c.currentTime);
        panner.positionZ.setValueAtTime(z, c.currentTime);
      } else if (typeof panner.setPosition === 'function') {
        panner.setPosition(x, y, z);
      }
    };
    setPosition(worldPos);

    const revSendNode = c.createGain();
    revSendNode.gain.value = reverbAmount;

    headNode.connect(panner);
    panner.connect(dryGain);
    panner.connect(revSendNode);
    revSendNode.connect(reverbSend);

    return {
      input: inGain,
      panner,
      filter,
      setPosition,
      disconnect() {
        try { inGain.disconnect(); } catch {}
        try { filter?.disconnect(); } catch {}
        try { panner.disconnect(); } catch {}
        try { revSendNode.disconnect(); } catch {}
      }
    };
  }

  function playSpatial(buildFn, worldPos = null, opts = {}) {
    const c = ensureContext();
    if (!c) return;
    const duration = opts.duration ?? 0.8;
    const node = worldPos ? createSpatialNode(worldPos, opts) : null;
    const dest = node ? node.input : dryGain;
    let revTap = null;
    if (!node && reverbSend) {
      revTap = c.createGain();
      revTap.gain.value = opts.reverbAmount ?? 0.22;
      revTap.connect(reverbSend);
    }
    const now = c.currentTime;
    try {
      buildFn(c, dest, now, revTap);
    } catch {}
    if (node || revTap) {
      setTimeout(() => {
        node?.disconnect();
        try { revTap?.disconnect(); } catch {}
      }, Math.ceil((duration + 0.15) * 1000));
    }
  }

  function playUi(type = 'click', worldPos = null) {
    playSpatial((c, dest, now) => {
      const osc = c.createOscillator();
      const g = c.createGain();
      if (type === 'hover') {
        osc.type = 'sine';
        osc.frequency.setValueAtTime(740, now);
        osc.frequency.exponentialRampToValueAtTime(920, now + 0.035);
        g.gain.setValueAtTime(0.05, now);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.045);
        osc.connect(g).connect(dest);
        osc.start(now);
        osc.stop(now + 0.05);
      } else if (type === 'poke' || type === 'confirm') {
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(type === 'confirm' ? 560 : 660, now);
        osc.frequency.exponentialRampToValueAtTime(type === 'confirm' ? 980 : 1080, now + 0.06);
        g.gain.setValueAtTime(0.16, now);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.09);
        osc.connect(g).connect(dest);
        osc.start(now);
        osc.stop(now + 0.1);
      } else if (type === 'error') {
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(240, now);
        osc.frequency.exponentialRampToValueAtTime(140, now + 0.16);
        g.gain.setValueAtTime(0.14, now);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
        osc.connect(g).connect(dest);
        osc.start(now);
        osc.stop(now + 0.19);
      } else {
        const up = type === 'open';
        osc.type = 'sine';
        osc.frequency.setValueAtTime(up ? 420 : 580, now);
        osc.frequency.exponentialRampToValueAtTime(up ? 760 : 410, now + 0.07);
        g.gain.setValueAtTime(0.12, now);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.085);
        osc.connect(g).connect(dest);
        osc.start(now);
        osc.stop(now + 0.095);
      }
    }, worldPos, { duration: 0.25, reverbAmount: 0.15, refDistance: 0.6 });
  }

  function playGunshot(profile = 'rifle', worldPos = null, opts = {}) {
    const specs = {
      sniper: { subF0: 140, subF1: 36, subDur: 0.22, noiseDur: 0.42, bpHz: 1150, q: 0.6, gain: 0.9, rev: 0.65 },
      shotgun: { subF0: 155, subF1: 38, subDur: 0.2, noiseDur: 0.36, bpHz: 920, q: 0.5, gain: 0.92, rev: 0.55 },
      rifle: { subF0: 175, subF1: 48, subDur: 0.14, noiseDur: 0.24, bpHz: 1500, q: 0.7, gain: 0.72, rev: 0.45 },
      pistol: { subF0: 210, subF1: 62, subDur: 0.1, noiseDur: 0.17, bpHz: 1850, q: 0.85, gain: 0.62, rev: 0.35 },
      bazooka: { subF0: 110, subF1: 24, subDur: 0.45, noiseDur: 0.65, bpHz: 480, q: 0.45, gain: 0.95, rev: 0.7 }
    };
    const s = specs[profile] || specs.rifle;
    playSpatial((c, dest, now, revTap) => {
      // Layer 1: Sub-bass thump
      const sub = c.createOscillator();
      const subG = c.createGain();
      sub.type = 'sine';
      sub.frequency.setValueAtTime(s.subF0, now);
      sub.frequency.exponentialRampToValueAtTime(s.subF1, now + s.subDur);
      subG.gain.setValueAtTime(s.gain * 0.85, now);
      subG.gain.exponentialRampToValueAtTime(0.0001, now + s.subDur);
      sub.connect(subG).connect(dest);
      sub.start(now);
      sub.stop(now + s.subDur + 0.02);

      // Layer 2: Mechanical bolt transient
      const bolt = c.createOscillator();
      const boltG = c.createGain();
      bolt.type = 'square';
      bolt.frequency.setValueAtTime(2400, now);
      bolt.frequency.exponentialRampToValueAtTime(550, now + 0.018);
      boltG.gain.setValueAtTime(s.gain * 0.25, now);
      boltG.gain.exponentialRampToValueAtTime(0.0001, now + 0.022);
      bolt.connect(boltG).connect(dest);
      bolt.start(now);
      bolt.stop(now + 0.025);

      // Layer 3: Shaped noise blast
      const src = c.createBufferSource();
      src.buffer = noiseBuf;
      const bp = c.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(s.bpHz, now);
      bp.frequency.exponentialRampToValueAtTime(Math.max(220, s.bpHz * 0.35), now + s.noiseDur);
      bp.Q.value = s.q;
      const ng = c.createGain();
      ng.gain.setValueAtTime(s.gain, now);
      ng.gain.exponentialRampToValueAtTime(0.0001, now + s.noiseDur);
      src.connect(bp).connect(ng).connect(dest);
      if (revTap) ng.connect(revTap);
      src.start(now);
      src.stop(now + s.noiseDur + 0.02);
    }, worldPos, {
      duration: s.noiseDur + 0.2,
      reverbAmount: opts.reverbAmount ?? s.rev,
      refDistance: opts.refDistance ?? 3.5,
      maxDistance: opts.maxDistance ?? 140
    });
  }

  function playImpact(surface = 'concrete', worldPos = null, intensity = 1.0) {
    const vol = Math.min(1, Math.max(0.15, intensity));
    playSpatial((c, dest, now, revTap) => {
      if (surface === 'glass') {
        for (let i = 0; i < 3; i++) {
          const t0 = now + i * 0.028;
          const osc = c.createOscillator();
          const g = c.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(2600 + i * 950 + Math.random() * 400, t0);
          g.gain.setValueAtTime(0.18 * vol, t0);
          g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.14);
          osc.connect(g).connect(dest);
          osc.start(t0);
          osc.stop(t0 + 0.16);
        }
      } else if (surface === 'metal') {
        const osc = c.createOscillator();
        const g = c.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(1180 + Math.random() * 320, now);
        osc.frequency.exponentialRampToValueAtTime(640, now + 0.24);
        g.gain.setValueAtTime(0.28 * vol, now);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.26);
        osc.connect(g).connect(dest);
        osc.start(now);
        osc.stop(now + 0.28);
      } else if (surface === 'splat') {
        const src = c.createBufferSource();
        src.buffer = noiseBuf;
        const lp = c.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(1350, now);
        lp.frequency.exponentialRampToValueAtTime(320, now + 0.14);
        const g = c.createGain();
        g.gain.setValueAtTime(0.45 * vol, now);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);
        src.connect(lp).connect(g).connect(dest);
        src.start(now);
        src.stop(now + 0.18);
      } else {
        // concrete / wood / block / flesh
        const osc = c.createOscillator();
        const og = c.createGain();
        osc.type = 'sine';
        const baseF = surface === 'wood' ? 190 : surface === 'block' ? 240 : 120;
        osc.frequency.setValueAtTime(baseF, now);
        osc.frequency.exponentialRampToValueAtTime(42, now + 0.09);
        og.gain.setValueAtTime(0.32 * vol, now);
        og.gain.exponentialRampToValueAtTime(0.0001, now + 0.1);
        osc.connect(og).connect(dest);
        osc.start(now);
        osc.stop(now + 0.11);

        const src = c.createBufferSource();
        src.buffer = noiseBuf;
        const bp = c.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = surface === 'wood' ? 900 : 1600;
        const ng = c.createGain();
        ng.gain.setValueAtTime(0.26 * vol, now);
        ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);
        src.connect(bp).connect(ng).connect(dest);
        if (revTap) ng.connect(revTap);
        src.start(now);
        src.stop(now + 0.12);
      }
    }, worldPos, { duration: 0.35, reverbAmount: 0.3, refDistance: 1.5 });
  }

  function playWhoosh(worldPos = null, speed = 1.0) {
    playSpatial((c, dest, now) => {
      const src = c.createBufferSource();
      src.buffer = noiseBuf;
      const bp = c.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.value = 1.6;
      const f0 = 300 + Math.min(2.5, speed) * 260;
      bp.frequency.setValueAtTime(f0, now);
      bp.frequency.exponentialRampToValueAtTime(f0 * 2.1, now + 0.08);
      bp.frequency.exponentialRampToValueAtTime(220, now + 0.2);
      const g = c.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.24, now + 0.06);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
      src.connect(bp).connect(g).connect(dest);
      src.start(now);
      src.stop(now + 0.24);
    }, worldPos, { duration: 0.28, reverbAmount: 0.2, refDistance: 1.0 });
  }

  function playBird(type = 'coo', worldPos = null) {
    playSpatial((c, dest, now) => {
      if (type === 'flutter' || type === 'spook') {
        const hits = type === 'spook' ? 5 : 3;
        for (let i = 0; i < hits; i++) {
          const t0 = now + i * 0.055;
          const src = c.createBufferSource();
          src.buffer = noiseBuf;
          const bp = c.createBiquadFilter();
          bp.type = 'bandpass';
          bp.frequency.value = 1200 + i * 180;
          const g = c.createGain();
          g.gain.setValueAtTime(0.22, t0);
          g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.045);
          src.connect(bp).connect(g).connect(dest);
          src.start(t0);
          src.stop(t0 + 0.05);
        }
        if (type === 'spook') {
          const osc = c.createOscillator();
          const g = c.createGain();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(980, now);
          osc.frequency.exponentialRampToValueAtTime(1480, now + 0.14);
          g.gain.setValueAtTime(0.14, now);
          g.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);
          osc.connect(g).connect(dest);
          osc.start(now);
          osc.stop(now + 0.17);
        }
      } else {
        const osc = c.createOscillator();
        const g = c.createGain();
        osc.type = 'sine';
        const f0 = type === 'hit' ? 520 : 620;
        const f1 = type === 'hit' ? 210 : 480;
        osc.frequency.setValueAtTime(f0, now);
        osc.frequency.exponentialRampToValueAtTime(f1, now + 0.18);
        g.gain.setValueAtTime(0.16, now);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
        osc.connect(g).connect(dest);
        osc.start(now);
        osc.stop(now + 0.24);
      }
    }, worldPos, { duration: 0.4, reverbAmount: 0.35, refDistance: 2.0 });
  }

  function playVehicle(type = 'horn', worldPos = null) {
    playSpatial((c, dest, now) => {
      if (type === 'crash') {
        const src = c.createBufferSource();
        src.buffer = noiseBuf;
        const lp = c.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 1800;
        const g = c.createGain();
        g.gain.setValueAtTime(0.55, now);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.45);
        src.connect(lp).connect(g).connect(dest);
        src.start(now);
        src.stop(now + 0.48);
        return;
      }
      if (type === 'brakes') {
        const osc = c.createOscillator();
        const g = c.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(2950, now);
        osc.frequency.linearRampToValueAtTime(2600, now + 0.3);
        g.gain.setValueAtTime(0.08, now);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.32);
        osc.connect(g).connect(dest);
        osc.start(now);
        osc.stop(now + 0.34);
        return;
      }
      // Dual-tone horn / siren
      const fA = type === 'siren' ? 680 : 392;
      const fB = type === 'siren' ? 880 : 494;
      for (const freq of [fA, fB]) {
        const osc = c.createOscillator();
        const g = c.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(freq, now);
        if (type === 'siren') {
          osc.frequency.linearRampToValueAtTime(freq * 1.18, now + 0.18);
          osc.frequency.linearRampToValueAtTime(freq, now + 0.36);
        }
        const lp = c.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 1900;
        g.gain.setValueAtTime(0.11, now);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.36);
        osc.connect(lp).connect(g).connect(dest);
        osc.start(now);
        osc.stop(now + 0.38);
      }
    }, worldPos, { duration: 0.55, reverbAmount: 0.4, refDistance: 4.5, maxDistance: 120 });
  }

  return {
    get context() { return ctx; },
    ensureContext,
    unlock: ensureContext,
    setEnvironment,
    syncListener,
    createSpatialNode,
    playSpatial,
    playUi,
    playGunshot,
    playImpact,
    playWhoosh,
    playBird,
    playVehicle,
    dispose() {
      unsub();
      if (ctx && !context) {
        try { ctx.close(); } catch {}
      }
    }
  };
}
