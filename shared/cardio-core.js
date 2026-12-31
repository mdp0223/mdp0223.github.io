// Shared Cardio VR/MR Core (/shared/cardio-core.js)
// Global calibration, cardio session profile, unified 3D/2D feedback rig, haptics & synth tones.

export const GLOBAL_CAL_KEY = 'vr_cardio_calibration_v1';
export const GLOBAL_PROFILE_KEY = 'vr_cardio_profile_v1';

const DEFAULT_CAL = Object.freeze({
  standingY: 1.66,
  squatY: 1.18,
  wingspan: 1.48,
  calibrated: false
});

function getLocalDateKey() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function loadGlobalCalibration() {
  try {
    const raw = localStorage.getItem(GLOBAL_CAL_KEY);
    if (!raw) return { ...DEFAULT_CAL };
    const parsed = JSON.parse(raw);
    return {
      standingY: typeof parsed.standingY === 'number' ? Math.max(1.1, Math.min(2.2, parsed.standingY)) : DEFAULT_CAL.standingY,
      squatY: typeof parsed.squatY === 'number' ? Math.max(0.65, Math.min(1.65, parsed.squatY)) : DEFAULT_CAL.squatY,
      wingspan: typeof parsed.wingspan === 'number' ? Math.max(1.0, Math.min(2.2, parsed.wingspan)) : DEFAULT_CAL.wingspan,
      calibrated: Boolean(parsed.calibrated)
    };
  } catch {
    return { ...DEFAULT_CAL };
  }
}

export function saveGlobalCalibration(cal) {
  try {
    const payload = {
      standingY: Number(cal?.standingY) || DEFAULT_CAL.standingY,
      squatY: Number(cal?.squatY) || DEFAULT_CAL.squatY,
      wingspan: Number(cal?.wingspan) || DEFAULT_CAL.wingspan,
      calibrated: Boolean(cal?.calibrated),
      updatedAt: new Date().toISOString()
    };
    localStorage.setItem(GLOBAL_CAL_KEY, JSON.stringify(payload));
    return payload;
  } catch {
    return { ...DEFAULT_CAL };
  }
}

function emptyProfile() {
  return {
    todayDate: getLocalDateKey(),
    todayKcal: 0,
    todayMinutes: 0,
    todaySessions: 0,
    totalKcal: 0,
    totalMinutes: 0,
    totalSessions: 0,
    byGame: {}
  };
}

export function loadCardioProfile() {
  const today = getLocalDateKey();
  try {
    const raw = localStorage.getItem(GLOBAL_PROFILE_KEY);
    if (!raw) return emptyProfile();
    const p = { ...emptyProfile(), ...JSON.parse(raw) };
    if (!p.byGame || typeof p.byGame !== 'object') p.byGame = {};
    if (p.todayDate !== today) {
      p.todayDate = today;
      p.todayKcal = 0;
      p.todayMinutes = 0;
      p.todaySessions = 0;
    }
    return p;
  } catch {
    return emptyProfile();
  }
}

export function recordCardioSession({ gameId = 'unknown', score = 0, kcal = 0, durationSec = 0 } = {}) {
  const p = loadCardioProfile();
  const safeKcal = Math.max(0, Number(kcal) || 0);
  const safeMin = Math.max(0, (Number(durationSec) || 0) / 60);
  const safeScore = Math.max(0, Math.round(Number(score) || 0));

  p.todayKcal = Math.round((p.todayKcal + safeKcal) * 10) / 10;
  p.todayMinutes = Math.round((p.todayMinutes + safeMin) * 10) / 10;
  p.todaySessions += 1;

  p.totalKcal = Math.round((p.totalKcal + safeKcal) * 10) / 10;
  p.totalMinutes = Math.round((p.totalMinutes + safeMin) * 10) / 10;
  p.totalSessions += 1;

  const prev = p.byGame[gameId] || { sessions: 0, kcal: 0, minutes: 0, bestScore: 0 };
  p.byGame[gameId] = {
    sessions: prev.sessions + 1,
    kcal: Math.round((prev.kcal + safeKcal) * 10) / 10,
    minutes: Math.round((prev.minutes + safeMin) * 10) / 10,
    bestScore: Math.max(prev.bestScore || 0, safeScore),
    lastPlayedAt: new Date().toISOString()
  };

  try {
    localStorage.setItem(GLOBAL_PROFILE_KEY, JSON.stringify(p));
  } catch {}
  return p;
}

export function createFeedbackRig(THREE, camera, hitFlashEl = null) {
  const mat = new THREE.MeshBasicMaterial({
    color: 0xff1e42,
    transparent: true,
    opacity: 0,
    depthTest: false,
    side: THREE.DoubleSide
  });
  const geo = new THREE.RingGeometry(0.16, 0.55, 28);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'CardioFeedbackRing';
  mesh.position.set(0, 0, -0.35);
  mesh.renderOrder = 999;
  camera.add(mesh);

  let failTimer = 0;
  let failDuration = 0.62;
  let goodTimer = 0;
  let goodDuration = 0.24;
  let hitStopTimer = 0;
  let domTimeout = null;

  function flashDom(cls, ms) {
    if (!hitFlashEl) return;
    hitFlashEl.classList.remove('hit', 'good');
    void hitFlashEl.offsetWidth;
    hitFlashEl.classList.add(cls);
    clearTimeout(domTimeout);
    domTimeout = setTimeout(() => {
      hitFlashEl.classList.remove('hit', 'good');
    }, ms);
  }

  function triggerFail({ duration = 0.62, hitStop = 0.2 } = {}) {
    failDuration = Math.max(0.1, duration);
    failTimer = failDuration;
    hitStopTimer = Math.max(hitStopTimer, hitStop);
    mat.color.setHex(0xff1e42);
    mat.opacity = 0.64;
    flashDom('hit', Math.round(duration * 600));
  }

  function triggerGood({ colorHex = 0x34d399, duration = 0.24 } = {}) {
    goodDuration = Math.max(0.08, duration);
    goodTimer = goodDuration;
    mat.color.setHex(colorHex);
    mat.opacity = 0.28;
    flashDom('good', Math.round(duration * 800));
  }

  function update(dt) {
    const step = Math.max(0, Math.min(0.1, dt || 0.016));
    if (hitStopTimer > 0) hitStopTimer = Math.max(0, hitStopTimer - step);

    let failIntensity = 0;
    if (failTimer > 0) {
      failTimer = Math.max(0, failTimer - step);
      failIntensity = failTimer / failDuration;
      mat.color.setHex(0xff1e42);
      mat.opacity = failIntensity * 0.64;
    } else if (goodTimer > 0) {
      goodTimer = Math.max(0, goodTimer - step);
      mat.opacity = (goodTimer / goodDuration) * 0.28;
    } else {
      mat.opacity = 0;
    }

    return {
      hitStopActive: hitStopTimer > 0,
      failIntensity
    };
  }

  function dispose() {
    clearTimeout(domTimeout);
    camera.remove(mesh);
    geo.dispose();
    mat.dispose();
  }

  return { triggerFail, triggerGood, update, dispose, mesh };
}

export function pulseHaptics(renderer, side = 'both', intensity = 0.8, durationMs = 60) {
  const session = renderer?.xr?.getSession?.();
  if (!session) return;
  for (const src of session.inputSources) {
    if (side && side !== 'both' && src.handedness !== side) continue;
    try {
      const actuator = src.gamepad?.hapticActuators?.[0];
      if (actuator?.pulse) {
        actuator.pulse(intensity, durationMs);
      } else if (src.gamepad?.vibrationActuator?.playEffect) {
        src.gamepad.vibrationActuator.playEffect('dual-rumble', {
          startDelay: 0,
          duration: durationMs,
          strongMagnitude: Math.min(1, Math.max(0, intensity)),
          weakMagnitude: Math.min(1, Math.max(0, intensity * 0.65))
        });
      }
    } catch {}
  }
}

export function playSynthTone(xrKit, {
  freq = 520,
  endFreq = null,
  dur = 0.1,
  type = 'triangle',
  gain = 0.16,
  worldPos = null
} = {}) {
  if (!xrKit?.audio?.playSpatial) return;
  const targetFreq = endFreq == null ? freq * 1.22 : endFreq;
  xrKit.audio.playSpatial((ctx, dest, now) => {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, targetFreq), now + dur);
    g.gain.setValueAtTime(gain, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    osc.connect(g);
    g.connect(dest);
    osc.start(now);
    osc.stop(now + dur + 0.015);
  }, worldPos);
}
