export const PREFS_STORAGE_KEY = 'vr_hub_prefs_v2';

export const DEFAULT_PREFS = Object.freeze({
  turnMode: 'smooth', // 'snap' | 'smooth'
  snapAngleDeg: 30,
  smoothTurnSpeed: 2.3,
  vignette: 'medium', // 'off' | 'medium' | 'strong'
  moveSpeed: 1.0,
  masterVol: 0.85,
  sfxVol: 1.0,
  reverbVol: 0.45,
  hrtf: true,
  handLocomotion: true,
  mrOcclusion: true,
  handedness: 'right' // 'right' | 'left'
});

const prefListeners = new Set();

function safeGetStorage() {
  try {
    if (typeof localStorage !== 'undefined') return localStorage;
  } catch {}
  return null;
}

export function getXRPrefs() {
  const storage = safeGetStorage();
  if (!storage) return { ...DEFAULT_PREFS };
  try {
    const raw = storage.getItem(PREFS_STORAGE_KEY);
    if (!raw) {
      const legacyRaw = storage.getItem('vr_hub_prefs_v1');
      if (legacyRaw) {
        const legacy = JSON.parse(legacyRaw);
        if (legacy && typeof legacy === 'object') {
          const { turnMode: _dropOldTurnMode, ...rest } = legacy;
          const migrated = sanitizePrefs({ ...DEFAULT_PREFS, ...rest });
          try { storage.setItem(PREFS_STORAGE_KEY, JSON.stringify(migrated)); } catch {}
          return migrated;
        }
      }
      return { ...DEFAULT_PREFS };
    }
    const parsed = JSON.parse(raw);
    return sanitizePrefs({ ...DEFAULT_PREFS, ...(parsed && typeof parsed === 'object' ? parsed : {}) });
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

function sanitizePrefs(p) {
  const clamp = (v, min, max, fb) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fb;
  };
  return {
    turnMode: p.turnMode === 'smooth' ? 'smooth' : 'snap',
    snapAngleDeg: clamp(p.snapAngleDeg, 15, 90, DEFAULT_PREFS.snapAngleDeg),
    smoothTurnSpeed: clamp(p.smoothTurnSpeed, 0.5, 5.0, DEFAULT_PREFS.smoothTurnSpeed),
    vignette: p.vignette === 'off' || p.vignette === 'strong' ? p.vignette : 'medium',
    moveSpeed: clamp(p.moveSpeed, 0.4, 2.0, DEFAULT_PREFS.moveSpeed),
    masterVol: clamp(p.masterVol, 0, 1, DEFAULT_PREFS.masterVol),
    sfxVol: clamp(p.sfxVol, 0, 1, DEFAULT_PREFS.sfxVol),
    reverbVol: clamp(p.reverbVol, 0, 1, DEFAULT_PREFS.reverbVol),
    hrtf: typeof p.hrtf === 'boolean' ? p.hrtf : DEFAULT_PREFS.hrtf,
    handLocomotion: typeof p.handLocomotion === 'boolean' ? p.handLocomotion : DEFAULT_PREFS.handLocomotion,
    mrOcclusion: typeof p.mrOcclusion === 'boolean' ? p.mrOcclusion : DEFAULT_PREFS.mrOcclusion,
    handedness: p.handedness === 'left' ? 'left' : 'right'
  };
}

export function setXRPrefs(partial) {
  const next = sanitizePrefs({ ...getXRPrefs(), ...(partial && typeof partial === 'object' ? partial : {}) });
  const storage = safeGetStorage();
  if (storage) {
    try {
      storage.setItem(PREFS_STORAGE_KEY, JSON.stringify(next));
    } catch {}
  }
  for (const fn of prefListeners) {
    try { fn(next); } catch {}
  }
  return next;
}

export function subscribeXRPrefs(fn) {
  if (typeof fn !== 'function') return () => {};
  prefListeners.add(fn);
  return () => prefListeners.delete(fn);
}

export function applyTextureSRGB(tex, THREE) {
  if (!tex || !THREE) return tex;
  if ('SRGBColorSpace' in THREE && 'colorSpace' in tex) {
    tex.colorSpace = THREE.SRGBColorSpace;
  } else if ('sRGBEncoding' in THREE && 'encoding' in tex) {
    tex.encoding = THREE.sRGBEncoding;
  }
  return tex;
}

export function configureQuestRenderer(renderer, THREE, { foveation = 1.0, exposure = 1.0, toneMapping = true } = {}) {
  if (!renderer || !THREE) return;
  if ('outputColorSpace' in renderer && 'SRGBColorSpace' in THREE) {
    renderer.outputColorSpace = THREE.SRGBColorSpace;
  } else if ('outputEncoding' in renderer && 'sRGBEncoding' in THREE) {
    renderer.outputEncoding = THREE.sRGBEncoding;
  }
  if (toneMapping && 'ACESFilmicToneMapping' in THREE) {
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = exposure;
  }
  try {
    renderer.xr?.setFoveation?.(foveation);
  } catch {}
}

export async function negotiateQuestFrameRate(xrSession, preferred = [90, 72, 120]) {
  if (!xrSession) return null;
  try {
    const supported = xrSession.supportedFrameRates;
    if (!supported || typeof xrSession.updateTargetFrameRate !== 'function') return null;
    const list = Array.from(supported);
    for (const rate of preferred) {
      if (list.includes(rate)) {
        await xrSession.updateTargetFrameRate(rate);
        return rate;
      }
    }
    if (list.length > 0) {
      await xrSession.updateTargetFrameRate(list[0]);
      return list[0];
    }
  } catch {}
  return null;
}

export function buildXRSessionInit(mode = 'immersive-vr', extra = {}) {
  const req = new Set(Array.isArray(extra.requiredFeatures) ? extra.requiredFeatures : ['local-floor']);
  const opt = new Set(Array.isArray(extra.optionalFeatures) ? extra.optionalFeatures : []);

  opt.add('local-floor');
  opt.add('bounded-floor');
  opt.add('hand-tracking');
  opt.add('layers');

  if (mode === 'immersive-ar') {
    opt.add('light-estimation');
    opt.add('plane-detection');
    opt.add('mesh-detection');
    opt.add('depth-sensing');
  }

  for (const r of req) opt.delete(r);

  const init = {
    ...extra,
    requiredFeatures: Array.from(req),
    optionalFeatures: Array.from(opt)
  };

  if (mode === 'immersive-ar' && !init.depthSensing) {
    init.depthSensing = {
      usagePreference: ['cpu-optimized', 'gpu-optimized'],
      dataFormatPreference: ['luminance-alpha', 'float32']
    };
  }
  return init;
}

const VIGNETTE_LEVELS = { off: 0, medium: 0.55, strong: 0.82 };

export function createComfortVignette(THREE, camera) {
  if (!THREE || !camera) {
    return { mesh: null, update: () => {}, dispose: () => {} };
  }

  const uniforms = {
    uIntensity: { value: 0 },
    uInner: { value: 0.42 },
    uOuter: { value: 0.92 }
  };

  const mat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    side: THREE.DoubleSide,
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uIntensity;
      uniform float uInner;
      uniform float uOuter;
      varying vec2 vUv;
      void main() {
        float d = length((vUv - 0.5) * 2.0);
        float mask = smoothstep(uInner, uOuter, d);
        gl_FragColor = vec4(0.0, 0.0, 0.0, mask * uIntensity);
      }
    `
  });

  const geo = new THREE.PlaneGeometry(2, 2);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'XRComfortVignette';
  mesh.position.set(0, 0, -0.25);
  mesh.renderOrder = 998;
  mesh.frustumCulled = false;
  mesh.visible = false;
  camera.add(mesh);

  let current = 0;
  let prefMode = getXRPrefs().vignette;
  const unsub = subscribeXRPrefs((p) => {
    prefMode = p.vignette;
  });

  return {
    mesh,
    update(dt, motion01 = 0) {
      const maxLevel = VIGNETTE_LEVELS[prefMode] ?? 0.55;
      const target = maxLevel * Math.min(1, Math.max(0, motion01));
      const step = Math.min(1, (dt || 0.016) * (target > current ? 10 : 6));
      current += (target - current) * step;
      uniforms.uIntensity.value = current;
      mesh.visible = current > 0.004;
    },
    dispose() {
      unsub();
      if (mesh.parent) mesh.parent.remove(mesh);
      geo.dispose();
      mat.dispose();
    }
  };
}

export function createLocomotionController(THREE, {
  playerRig,
  camera,
  moveSpeed = 3.2,
  sprintMultiplier = 1.6,
  vignette = null,
  onMove = null,
  onTurn = null,
  canMove = null
} = {}) {
  let prefs = getXRPrefs();
  const unsub = subscribeXRPrefs((p) => { prefs = p; });

  const fwd = new THREE.Vector3();
  const right = new THREE.Vector3();
  const moveVec = new THREE.Vector3();
  const camWorldQuat = new THREE.Quaternion();
  const handPinchOrigin = new THREE.Vector3();
  let handPinchWasActive = false;
  let snapLatch = false;
  let snapPulse = 0;

  function readStick(gp) {
    if (!gp || !gp.axes) return { x: 0, y: 0 };
    const x = gp.axes.length >= 4 ? (gp.axes[2] || 0) : (gp.axes[0] || 0);
    const y = gp.axes.length >= 4 ? (gp.axes[3] || 0) : (gp.axes[1] || 0);
    return { x, y };
  }

  return {
    update(xrSession, dt, hands = null) {
      const stepDt = Math.min(0.1, Math.max(0.001, dt || 0.016));
      if (snapPulse > 0) snapPulse = Math.max(0, snapPulse - stepDt * 3.5);

      if (typeof canMove === 'function' && !canMove()) {
        vignette?.update(stepDt, 0);
        return { moving: false, turning: false, motion01: 0 };
      }

      let leftGp = null;
      let rightGp = null;
      if (xrSession?.inputSources) {
        for (const src of xrSession.inputSources) {
          if (!src.gamepad || src.hand) continue;
          if (src.handedness === 'left') leftGp = src.gamepad;
          else if (src.handedness === 'right') rightGp = src.gamepad;
        }
      }

      const moveDeadzone = 0.14;
      const turnDeadzone = 0.12;
      let mx = 0;
      let mz = 0;
      let sprinting = false;
      let turnX = 0;

      if (leftGp) {
        const s = readStick(leftGp);
        const rawLen = Math.hypot(s.x, s.y);
        if (rawLen > moveDeadzone) {
          const scaled = Math.min(1, (rawLen - moveDeadzone) / (1 - moveDeadzone));
          const curved = 0.48 * scaled + 0.52 * scaled * scaled;
          mx = (s.x / rawLen) * curved;
          mz = (s.y / rawLen) * curved;
        }
        sprinting = Boolean(leftGp.buttons?.[3]?.pressed);
      }

      if (rightGp) {
        const s = readStick(rightGp);
        if (Math.abs(s.x) > turnDeadzone) {
          const u = Math.min(1, (Math.abs(s.x) - turnDeadzone) / (1 - turnDeadzone));
          turnX = Math.sign(s.x) * (0.42 * u + 0.58 * u * u);
        }
      }

      // Hand-tracking locomotion: left middle-pinch OR pointing+pinch drag moves in gaze/hand direction
      let handMoving = false;
      if (!leftGp && prefs.handLocomotion && hands?.left?.active) {
        const lh = hands.left;
        if (lh.middlePinch && !lh.gripping) {
          mz = -0.85;
          handMoving = true;
          handPinchWasActive = false;
        } else if (lh.pointing && lh.pinching && !lh.gripping && !lh.palmUp) {
          if (!handPinchWasActive) {
            handPinchOrigin.copy(lh.pinchPos);
            handPinchWasActive = true;
          } else {
            const dx = lh.pinchPos.x - handPinchOrigin.x;
            const dz = lh.pinchPos.z - handPinchOrigin.z;
            const dLen = Math.hypot(dx, dz);
            if (dLen > 0.03) {
              // Convert horizontal drag into movement relative to camera yaw
              camera.getWorldQuaternion(camWorldQuat);
              fwd.set(0, 0, -1).applyQuaternion(camWorldQuat);
              fwd.y = 0;
              if (fwd.lengthSq() > 1e-5) fwd.normalize();
              right.set(1, 0, 0).applyQuaternion(camWorldQuat);
              right.y = 0;
              if (right.lengthSq() > 1e-5) right.normalize();
              const dragGain = Math.min(1, (dLen - 0.03) / 0.14);
              const worldDragX = dx / dLen;
              const worldDragZ = dz / dLen;
              mx = (worldDragX * right.x + worldDragZ * right.z) * dragGain;
              mz = -(worldDragX * fwd.x + worldDragZ * fwd.z) * dragGain;
              handMoving = true;
            }
          }
        } else {
          handPinchWasActive = false;
        }
      } else {
        handPinchWasActive = false;
      }

      let moved = false;
      let motion01 = 0;
      const moveLen = Math.hypot(mx, mz);

      if (playerRig && camera && moveLen > 0.01) {
        camera.getWorldQuaternion(camWorldQuat);
        fwd.set(0, 0, -1).applyQuaternion(camWorldQuat);
        fwd.y = 0;
        if (fwd.lengthSq() > 1e-5) fwd.normalize();
        else fwd.set(0, 0, -1);

        right.set(1, 0, 0).applyQuaternion(camWorldQuat);
        right.y = 0;
        if (right.lengthSq() > 1e-5) right.normalize();
        else right.set(1, 0, 0);

        const speed = moveSpeed * prefs.moveSpeed * (sprinting ? sprintMultiplier : 1);
        const clampedLen = Math.min(1, moveLen);
        const nx = mx / moveLen;
        const nz = mz / moveLen;

        moveVec.set(0, 0, 0)
          .addScaledVector(right, nx * clampedLen * speed * stepDt)
          .addScaledVector(fwd, -nz * clampedLen * speed * stepDt);

        playerRig.position.add(moveVec);
        moved = true;
        motion01 = Math.max(motion01, clampedLen * (sprinting ? 1.0 : 0.72));
        onMove?.(moveVec, playerRig.position);
      }

      // Strictly YAW-only turning (never VR pitch!)
      let turned = false;
      if (playerRig) {
        if (prefs.turnMode === 'snap') {
          if (Math.abs(turnX) > 0.62) {
            if (!snapLatch) {
              const rad = ((turnX > 0 ? -1 : 1) * prefs.snapAngleDeg * Math.PI) / 180;
              playerRig.rotation.y += rad;
              snapLatch = true;
              snapPulse = 0.75;
              turned = true;
              onTurn?.(rad, playerRig.rotation.y);
            }
          } else if (Math.abs(turnX) < 0.35) {
            snapLatch = false;
          }
        } else if (Math.abs(turnX) > 0.001) {
          const delta = -turnX * prefs.smoothTurnSpeed * stepDt;
          playerRig.rotation.y += delta;
          turned = true;
          motion01 = Math.max(motion01, Math.min(1, Math.abs(turnX) * 0.9));
          onTurn?.(delta, playerRig.rotation.y);
        }
      }

      motion01 = Math.max(motion01, snapPulse);
      vignette?.update(stepDt, motion01);
      return { moving: moved || handMoving, turning: turned, motion01 };
    },
    recenter(cam = camera) {
      if (!playerRig || !cam) return;
      // Rotate rig slightly? Standard recenter brings rig XZ back while preserving head yaw
      playerRig.position.x = 0;
      playerRig.position.z = 0;
    },
    dispose() {
      unsub();
    }
  };
}
