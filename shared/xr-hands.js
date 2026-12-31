import { applyTextureSRGB } from './xr-comfort.js';

export const HAND_JOINTS = Object.freeze([
  'wrist',
  'thumb-metacarpal', 'thumb-phalanx-proximal', 'thumb-phalanx-distal', 'thumb-tip',
  'index-finger-metacarpal', 'index-finger-phalanx-proximal', 'index-finger-phalanx-intermediate', 'index-finger-phalanx-distal', 'index-finger-tip',
  'middle-finger-metacarpal', 'middle-finger-phalanx-proximal', 'middle-finger-phalanx-intermediate', 'middle-finger-phalanx-distal', 'middle-finger-tip',
  'ring-finger-metacarpal', 'ring-finger-phalanx-proximal', 'ring-finger-phalanx-intermediate', 'ring-finger-phalanx-distal', 'ring-finger-tip',
  'pinky-finger-metacarpal', 'pinky-finger-phalanx-proximal', 'pinky-finger-phalanx-intermediate', 'pinky-finger-phalanx-distal', 'pinky-finger-tip'
]);

export const HAND_BONES = Object.freeze([
  ['thumb-metacarpal', 'thumb-phalanx-proximal'],
  ['thumb-phalanx-proximal', 'thumb-phalanx-distal'],
  ['thumb-phalanx-distal', 'thumb-tip'],
  ['index-finger-metacarpal', 'index-finger-phalanx-proximal'],
  ['index-finger-phalanx-proximal', 'index-finger-phalanx-intermediate'],
  ['index-finger-phalanx-intermediate', 'index-finger-phalanx-distal'],
  ['index-finger-phalanx-distal', 'index-finger-tip'],
  ['middle-finger-metacarpal', 'middle-finger-phalanx-proximal'],
  ['middle-finger-phalanx-proximal', 'middle-finger-phalanx-intermediate'],
  ['middle-finger-phalanx-intermediate', 'middle-finger-phalanx-distal'],
  ['middle-finger-phalanx-distal', 'middle-finger-tip'],
  ['ring-finger-metacarpal', 'ring-finger-phalanx-proximal'],
  ['ring-finger-phalanx-proximal', 'ring-finger-phalanx-intermediate'],
  ['ring-finger-phalanx-intermediate', 'ring-finger-phalanx-distal'],
  ['ring-finger-phalanx-distal', 'ring-finger-tip'],
  ['pinky-finger-metacarpal', 'pinky-finger-phalanx-proximal'],
  ['pinky-finger-phalanx-proximal', 'pinky-finger-phalanx-intermediate'],
  ['pinky-finger-phalanx-intermediate', 'pinky-finger-phalanx-distal'],
  ['pinky-finger-phalanx-distal', 'pinky-finger-tip'],
  ['wrist', 'middle-finger-metacarpal']
]);

const FINGER_BONES = HAND_BONES;

const THEMES = {
  cyan: { joint: 0x7dd3fc, tip: 0xe0f2fe, bone: 0x0ea5e9, palm: 0x0369a1, accent: 0x38bdf8 },
  tactical: { joint: 0xfde047, tip: 0xfef9c3, bone: 0xca8a04, palm: 0x713f12, accent: 0xfacc15 },
  emerald: { joint: 0x6ee7b7, tip: 0xd1fae5, bone: 0x10b981, palm: 0x047857, accent: 0x34d399 },
  dream: { joint: 0xc4b5fd, tip: 0xede9fe, bone: 0x8b5cf6, palm: 0x5b21b6, accent: 0xa78bfa }
};

export function createHandTrackingSystem(THREE, renderer, scene, {
  playerRig = null,
  theme = 'cyan',
  showRays = true,
  showPalmMenu = true,
  onMenuGesture = null
} = {}) {
  const palette = THEMES[theme] || THEMES.cyan;
  const hostParent = playerRig || scene;
  const handsGroup = new THREE.Group();
  handsGroup.name = 'XRSharedHands';
  hostParent.add(handsGroup);

  const jointGeo = new THREE.SphereGeometry(1, 10, 8);
  const boneGeo = new THREE.CylinderGeometry(0.82, 1.0, 1, 8);
  const palmGeo = new THREE.BoxGeometry(0.068, 0.016, 0.074);
  const orbGeo = new THREE.SphereGeometry(0.012, 10, 8);
  const tipRingGeo = new THREE.SphereGeometry(0.011, 10, 8);
  const dotGeo = new THREE.SphereGeometry(0.008, 8, 6);

  const xrHandsBySide = { left: null, right: null };
  const xrHandListeners = [];

  if (renderer?.xr && typeof renderer.xr.getHand === 'function') {
    for (let i = 0; i < 2; i++) {
      try {
        const h = renderer.xr.getHand(i);
        const onConn = (e) => {
          const side = e?.data?.handedness;
          if (side === 'left' || side === 'right') xrHandsBySide[side] = h;
        };
        const onDisc = (e) => {
          const side = e?.data?.handedness;
          if (side === 'left' || side === 'right') {
            if (xrHandsBySide[side] === h) xrHandsBySide[side] = null;
          }
        };
        h.addEventListener?.('connected', onConn);
        h.addEventListener?.('disconnected', onDisc);
        xrHandListeners.push({ h, onConn, onDisc });
      } catch {}
    }
  }

  function makePalmBadge() {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 96;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.roundRect(6, 6, 244, 84, 24);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 30px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('☰ MENÚ', 128, 49);

    const tex = applyTextureSRGB(new THREE.CanvasTexture(canvas), THREE);
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthTest: false, side: THREE.DoubleSide });
    const geo = new THREE.PlaneGeometry(0.11, 0.042);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = 950;
    mesh.visible = false;
    handsGroup.add(mesh);
    return { mesh, tex, mat, geo };
  }

  const palmBadge = showPalmMenu ? makePalmBadge() : null;

  function createHandRig(side) {
    const group = new THREE.Group();
    group.name = `XRHandRig_${side}`;
    group.visible = false;
    handsGroup.add(group);

    const jointMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: palette.joint,
      emissiveIntensity: 0.25,
      roughness: 0.35,
      metalness: 0.15,
      transparent: true,
      opacity: 0.9
    });
    const boneMat = new THREE.MeshStandardMaterial({
      color: palette.bone,
      emissive: palette.bone,
      emissiveIntensity: 0.18,
      roughness: 0.45,
      metalness: 0.1,
      transparent: true,
      opacity: 0.82
    });
    const palmMat = new THREE.MeshStandardMaterial({
      color: palette.palm,
      emissive: palette.palm,
      emissiveIntensity: 0.15,
      roughness: 0.55,
      metalness: 0.12,
      transparent: true,
      opacity: 0.65
    });

    const jointInst = new THREE.InstancedMesh(jointGeo, jointMat, HAND_JOINTS.length);
    jointInst.instanceMatrix.setUsage?.(THREE.DynamicDrawUsage);
    jointInst.frustumCulled = false;
    const baseColor = new THREE.Color(palette.joint);
    const tipColor = new THREE.Color(palette.tip);
    for (let i = 0; i < HAND_JOINTS.length; i++) {
      jointInst.setColorAt(i, HAND_JOINTS[i].endsWith('-tip') ? tipColor : baseColor);
    }
    if (jointInst.instanceColor) jointInst.instanceColor.needsUpdate = true;
    group.add(jointInst);

    const boneInst = new THREE.InstancedMesh(boneGeo, boneMat, FINGER_BONES.length);
    boneInst.instanceMatrix.setUsage?.(THREE.DynamicDrawUsage);
    boneInst.frustumCulled = false;
    group.add(boneInst);

    const palmMesh = new THREE.Mesh(palmGeo, palmMat);
    palmMesh.frustumCulled = false;
    group.add(palmMesh);

    const pinchMat = new THREE.MeshBasicMaterial({
      color: palette.tip,
      transparent: true,
      opacity: 0.85,
      depthTest: false
    });
    const pinchOrb = new THREE.Mesh(orbGeo, pinchMat);
    pinchOrb.renderOrder = 940;
    pinchOrb.visible = false;
    group.add(pinchOrb);

    const tipMat = new THREE.MeshBasicMaterial({
      color: palette.accent,
      transparent: true,
      opacity: 0.75,
      depthTest: false
    });
    const tipGlow = new THREE.Mesh(tipRingGeo, tipMat);
    tipGlow.renderOrder = 941;
    tipGlow.visible = false;
    group.add(tipGlow);

    const lineGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 0, -2.5)
    ]);
    const lineMat = new THREE.LineBasicMaterial({
      color: palette.accent,
      transparent: true,
      opacity: 0.62,
      depthTest: false,
      depthWrite: false,
      fog: false
    });
    const aimLine = new THREE.Line(lineGeo, lineMat);
    aimLine.renderOrder = 1005;
    aimLine.frustumCulled = false;
    aimLine.visible = false;
    handsGroup.add(aimLine);

    const dotMat = new THREE.MeshBasicMaterial({
      color: palette.tip,
      transparent: true,
      opacity: 0.9,
      depthTest: false
    });
    const aimDot = new THREE.Mesh(dotGeo, dotMat);
    aimDot.renderOrder = 945;
    aimDot.visible = false;
    handsGroup.add(aimDot);

    const state = {
      side,
      active: false,
      visible: false,
      visualHidden: false,
      joints: new Map(),
      localJoints: new Map(),
      wristPos: new THREE.Vector3(),
      wristQuat: new THREE.Quaternion(),
      palmPos: new THREE.Vector3(),
      palmQuat: new THREE.Quaternion(),
      palmNormal: new THREE.Vector3(0, 1, 0),
      indexTipPos: new THREE.Vector3(),
      indexTipDir: new THREE.Vector3(0, 0, -1),
      thumbTipPos: new THREE.Vector3(),
      pinchPos: new THREE.Vector3(),
      pinchStrength: 0,
      pinching: false,
      pinchJustStarted: false,
      pinchJustEnded: false,
      middlePinch: false,
      middlePinchJustStarted: false,
      gripStrength: 0,
      gripping: false,
      gripJustStarted: false,
      gripJustEnded: false,
      pointing: false,
      fingerGunFire: false,
      palmUp: false,
      palmUpHoldSec: 0,
      aimOrigin: new THREE.Vector3(),
      aimDir: new THREE.Vector3(0, 0, -1),
      aimRay: new THREE.Ray(new THREE.Vector3(), new THREE.Vector3(0, 0, -1)),
      velocity: new THREE.Vector3(),
      angularVelocity: new THREE.Vector3(),
      pokeProximity: 0,
      rayHitDist: null,
      rayHitPoint: null,
      _smoothOrigin: new THREE.Vector3(),
      _smoothDir: new THREE.Vector3(0, 0, -1),
      _hasSmooth: false,
      _prevWristWorld: new THREE.Vector3(),
      _prevWristQuat: new THREE.Quaternion(),
      _hasPrevKinematics: false,
      _history: [],
      _prevTriggerAngle: 0,
      _gunCooldown: 0,
      _menuCooldown: 0,
      _rig: { group, jointInst, boneInst, palmMesh, pinchOrb, tipGlow, aimLine, aimDot, jointMat, boneMat, palmMat, pinchMat, tipMat, lineMat, dotMat },
      getThrowVelocity(releaseOffset = null) {
        const hist = state._history;
        if (hist.length < 2) return state.velocity.clone();
        const latest = hist[hist.length - 1];
        const cutoff = latest.t - 0.085;
        let sumW = 0;
        const vSum = new THREE.Vector3();
        for (let i = 1; i < hist.length; i++) {
          const a = hist[i - 1];
          const b = hist[i];
          if (b.t < cutoff) continue;
          const dtSeg = b.t - a.t;
          if (dtSeg < 0.002 || dtSeg > 0.06) continue;
          const w = 0.4 + 0.6 * ((i + 1) / hist.length);
          vSum.x += ((b.pos.x - a.pos.x) / dtSeg) * w;
          vSum.y += ((b.pos.y - a.pos.y) / dtSeg) * w;
          vSum.z += ((b.pos.z - a.pos.z) / dtSeg) * w;
          sumW += w;
        }
        const out = sumW > 0 ? vSum.divideScalar(sumW) : state.velocity.clone();
        if (releaseOffset) {
          const whip = new THREE.Vector3().crossVectors(state.angularVelocity, releaseOffset);
          out.addScaledVector(whip, 0.85);
        }
        return out;
      }
    };

    return state;
  }

  const left = createHandRig('left');
  const right = createHandRig('right');
  const hands = { left, right };

  // Scratch objects (zero GC per frame)
  const tmpM = new THREE.Matrix4();
  const tmpP = new THREE.Vector3();
  const tmpQ = new THREE.Quaternion();
  const tmpS = new THREE.Vector3();
  const tmpA = new THREE.Vector3();
  const tmpB = new THREE.Vector3();
  const tmpDir = new THREE.Vector3();
  const upY = new THREE.Vector3(0, 1, 0);
  const camWorldPos = new THREE.Vector3();
  const camWorldQuat = new THREE.Quaternion();
  const rigWorldQuat = new THREE.Quaternion();
  const deltaQuat = new THREE.Quaternion();
  const tmpShoulder = new THREE.Vector3();
  const localRayEnd = new THREE.Vector3();
  const localRayStart = new THREE.Vector3();
  let clockSec = 0;

  function clearHand(st) {
    st.active = false;
    st.visible = false;
    st.pinchJustStarted = false;
    st.pinchJustEnded = false;
    st.middlePinchJustStarted = false;
    st.gripJustStarted = false;
    st.gripJustEnded = false;
    st.fingerGunFire = false;
    st.pinching = false;
    st.middlePinch = false;
    st.gripping = false;
    st.pointing = false;
    st.palmUp = false;
    st.palmUpHoldSec = 0;
    st._hasSmooth = false;
    st._hasPrevKinematics = false;
    st._history.length = 0;
    st._rig.group.visible = false;
    st._rig.aimLine.visible = false;
    st._rig.aimDot.visible = false;
  }

  function updateHandVisualsAndState(st, xrSource, xrFrame, refSpace, dt, camera) {
    const rig = st._rig;
    let validCount = 0;
    const canJointPose = xrFrame && refSpace && typeof xrFrame.getJointPose === 'function';
    const fallbackHand = xrHandsBySide[st.side];

    for (let i = 0; i < HAND_JOINTS.length; i++) {
      const name = HAND_JOINTS[i];
      let lp = null;
      let lq = null;
      let rad = name.endsWith('-tip') ? 0.0085 : name === 'wrist' ? 0.018 : 0.0105;

      if (canJointPose && xrSource.hand) {
        const jSpace = xrSource.hand.get?.(name);
        if (jSpace) {
          const jPose = xrFrame.getJointPose(jSpace, refSpace);
          if (jPose?.transform) {
            lp = jPose.transform.position;
            lq = jPose.transform.orientation;
            if (Number.isFinite(jPose.radius) && jPose.radius > 0.002) rad = jPose.radius;
          }
        }
      }

      if (!lp && fallbackHand?.joints?.[name]) {
        const jObj = fallbackHand.joints[name];
        if (jObj.visible !== false && jObj.position) {
          lp = jObj.position;
          lq = jObj.quaternion;
          if (Number.isFinite(jObj.jointRadius) && jObj.jointRadius > 0.002) rad = jObj.jointRadius;
        }
      }

      if (!lp) {
        tmpS.set(0, 0, 0);
        tmpM.compose(tmpP.set(0, 0, 0), tmpQ.set(0, 0, 0, 1), tmpS);
        rig.jointInst.setMatrixAt(i, tmpM);
        continue;
      }

      validCount++;
      let locEntry = st.localJoints.get(name);
      if (!locEntry) {
        locEntry = { pos: new THREE.Vector3(), quat: new THREE.Quaternion(), radius: rad };
        st.localJoints.set(name, locEntry);
      }
      locEntry.pos.set(lp.x, lp.y, lp.z);
      if (lq) locEntry.quat.set(lq.x, lq.y, lq.z, lq.w);
      else locEntry.quat.identity();
      locEntry.radius = rad;

      tmpS.setScalar(rad * 0.92);
      tmpM.compose(locEntry.pos, locEntry.quat, tmpS);
      rig.jointInst.setMatrixAt(i, tmpM);

      // Compute world-space joint entry
      let wEntry = st.joints.get(name);
      if (!wEntry) {
        wEntry = { pos: new THREE.Vector3(), quat: new THREE.Quaternion(), radius: rad };
        st.joints.set(name, wEntry);
      }
      wEntry.pos.copy(locEntry.pos);
      handsGroup.localToWorld(wEntry.pos);
      wEntry.quat.multiplyQuaternions(rigWorldQuat, locEntry.quat);
      wEntry.radius = rad;
    }

    if (validCount < 10) {
      clearHand(st);
      return;
    }

    st.active = true;
    st.visible = !st.visualHidden;
    rig.group.visible = st.visible;
    rig.jointInst.instanceMatrix.needsUpdate = true;

    // Finger bone segments
    for (let i = 0; i < FINGER_BONES.length; i++) {
      const [aName, bName] = FINGER_BONES[i];
      const ja = st.localJoints.get(aName);
      const jb = st.localJoints.get(bName);
      if (!ja || !jb) {
        tmpM.compose(tmpP.set(0, 0, 0), tmpQ.set(0, 0, 0, 1), tmpS.set(0, 0, 0));
        rig.boneInst.setMatrixAt(i, tmpM);
        continue;
      }
      tmpDir.subVectors(jb.pos, ja.pos);
      const len = tmpDir.length();
      if (len < 0.002) {
        tmpM.compose(ja.pos, tmpQ.identity(), tmpS.set(0, 0, 0));
        rig.boneInst.setMatrixAt(i, tmpM);
        continue;
      }
      tmpP.addVectors(ja.pos, jb.pos).multiplyScalar(0.5);
      tmpDir.divideScalar(len);
      tmpQ.setFromUnitVectors(upY, tmpDir);
      const r = Math.min(ja.radius, jb.radius) * 0.85;
      tmpS.set(r, len, r);
      tmpM.compose(tmpP, tmpQ, tmpS);
      rig.boneInst.setMatrixAt(i, tmpM);
    }
    rig.boneInst.instanceMatrix.needsUpdate = true;

    // Palm plate
    const midMeta = st.localJoints.get('middle-finger-metacarpal');
    const midProx = st.localJoints.get('middle-finger-phalanx-proximal');
    if (midMeta && midProx) {
      rig.palmMesh.visible = true;
      rig.palmMesh.position.lerpVectors(midMeta.pos, midProx.pos, 0.35);
      rig.palmMesh.quaternion.copy(midMeta.quat);
    } else {
      rig.palmMesh.visible = false;
    }

    // World kinematics
    const wWrist = st.joints.get('wrist');
    const wPalm = st.joints.get('middle-finger-metacarpal') || wWrist;
    const wThumbTip = st.joints.get('thumb-tip');
    const wIndexTip = st.joints.get('index-finger-tip');
    const wIndexDist = st.joints.get('index-finger-phalanx-distal');
    const wIndexProx = st.joints.get('index-finger-phalanx-proximal');
    const wMidTip = st.joints.get('middle-finger-tip');
    const wRingTip = st.joints.get('ring-finger-tip');
    const wPinkyTip = st.joints.get('pinky-finger-tip');

    if (wWrist) {
      st.wristPos.copy(wWrist.pos);
      st.wristQuat.copy(wWrist.quat);
      if (st._hasPrevKinematics && dt > 0.001) {
        st.velocity.subVectors(st.wristPos, st._prevWristWorld).divideScalar(dt);
        deltaQuat.copy(st._prevWristQuat).invert().premultiply(st.wristQuat);
        const angle = 2 * Math.acos(Math.min(1, Math.max(-1, deltaQuat.w)));
        const sinHalf = Math.sqrt(Math.max(0, 1 - deltaQuat.w * deltaQuat.w));
        if (sinHalf > 0.001 && angle > 0.0005) {
          st.angularVelocity.set(deltaQuat.x / sinHalf, deltaQuat.y / sinHalf, deltaQuat.z / sinHalf).multiplyScalar(angle / dt);
        } else {
          st.angularVelocity.set(0, 0, 0);
        }
      }
      st._prevWristWorld.copy(st.wristPos);
      st._prevWristQuat.copy(st.wristQuat);
      st._hasPrevKinematics = true;
      st._history.push({ t: clockSec, pos: st.wristPos.clone() });
      if (st._history.length > 14) st._history.shift();
    }

    if (wPalm) {
      st.palmPos.copy(wPalm.pos);
      st.palmQuat.copy(wPalm.quat);
      // In WebXR hand joints, -Y points out of the palm (toward what the palm faces)
      st.palmNormal.set(0, -1, 0).applyQuaternion(wPalm.quat).normalize();
    }

    if (wIndexTip) {
      st.indexTipPos.copy(wIndexTip.pos);
      if (wIndexDist) {
        st.indexTipDir.subVectors(wIndexTip.pos, wIndexDist.pos).normalize();
      }
    }
    if (wThumbTip) st.thumbTipPos.copy(wThumbTip.pos);

    // Pinch detection (thumb-tip to index-tip)
    const prevPinch = st.pinching;
    if (wThumbTip && wIndexTip) {
      st.pinchPos.lerpVectors(wThumbTip.pos, wIndexTip.pos, 0.5);
      const pinchDist = wThumbTip.pos.distanceTo(wIndexTip.pos);
      st.pinchStrength = Math.min(1, Math.max(0, 1 - (pinchDist - 0.016) / 0.045));
      st.pinching = prevPinch ? pinchDist < 0.036 : pinchDist < 0.024;
    } else {
      st.pinchStrength = 0;
      st.pinching = false;
    }
    st.pinchJustStarted = st.pinching && !prevPinch;
    st.pinchJustEnded = !st.pinching && prevPinch;

    // Middle finger pinch (used for hand locomotion toggle/glide)
    const prevMid = st.middlePinch;
    if (wThumbTip && wMidTip) {
      const midDist = wThumbTip.pos.distanceTo(wMidTip.pos);
      st.middlePinch = prevMid ? midDist < 0.038 : midDist < 0.025;
    } else {
      st.middlePinch = false;
    }
    st.middlePinchJustStarted = st.middlePinch && !prevMid;

    // Grip / fist detection (curl of middle, ring, pinky relative to palm)
    const prevGrip = st.gripping;
    if (wPalm && wMidTip && wRingTip && wPinkyTip) {
      const avgDist = (
        wMidTip.pos.distanceTo(wPalm.pos) +
        wRingTip.pos.distanceTo(wPalm.pos) +
        wPinkyTip.pos.distanceTo(wPalm.pos)
      ) / 3;
      st.gripStrength = Math.min(1, Math.max(0, 1 - (avgDist - 0.055) / 0.06));
      st.gripping = prevGrip ? avgDist < 0.088 : avgDist < 0.072;
    } else {
      st.gripStrength = 0;
      st.gripping = false;
    }
    st.gripJustStarted = st.gripping && !prevGrip;
    st.gripJustEnded = !st.gripping && prevGrip;

    // Pointing pose (index extended, others curled)
    if (wPalm && wIndexTip && wIndexProx) {
      const idxLen = wIndexTip.pos.distanceTo(wPalm.pos);
      st.pointing = idxLen > 0.11 && st.gripStrength > 0.45;
    } else {
      st.pointing = false;
    }

    // Finger-gun trigger gesture (pointing + thumb drops quickly toward index proximal)
    if (st._gunCooldown > 0) st._gunCooldown -= dt;
    st.fingerGunFire = false;
    if (st.pointing && wThumbTip && wIndexProx && st._gunCooldown <= 0) {
      const triggerDist = wThumbTip.pos.distanceTo(wIndexProx.pos);
      if (triggerDist < 0.045 && st._prevTriggerAngle >= 0.055) {
        st.fingerGunFire = true;
        st._gunCooldown = 0.22;
      }
      st._prevTriggerAngle = triggerDist;
    } else {
      st._prevTriggerAngle = 0.08;
    }

    // Palm-up facing camera detection (menu trigger)
    if (camera && wPalm) {
      tmpDir.subVectors(camWorldPos, st.palmPos).normalize();
      const facing = st.palmNormal.dot(tmpDir);
      st.palmUp = facing > 0.62 && !st.gripping;
      if (st.palmUp) st.palmUpHoldSec += dt;
      else st.palmUpHoldSec = 0;
    }

    // Stabilized aim ray (shoulder-to-pinch blend for comfortable pointer stability)
    if (camera) {
      const sideSign = st.side === 'left' ? -1 : 1;
      tmpShoulder.set(sideSign * 0.19, -0.22, 0.04).applyQuaternion(camWorldQuat).add(camWorldPos);
      tmpA.copy(st.pinchPos);
      tmpB.subVectors(tmpA, tmpShoulder);
      if (tmpB.lengthSq() > 0.01) tmpB.normalize();
      else tmpB.set(0, 0, -1).applyQuaternion(st.wristQuat);

      if (!st._hasSmooth) {
        st._smoothOrigin.copy(tmpA);
        st._smoothDir.copy(tmpB);
        st._hasSmooth = true;
      } else {
        const alpha = Math.min(1, dt * 18);
        st._smoothOrigin.lerp(tmpA, alpha);
        st._smoothDir.lerp(tmpB, alpha).normalize();
      }
      st.aimOrigin.copy(st._smoothOrigin);
      st.aimDir.copy(st._smoothDir);
      st.aimRay.origin.copy(st.aimOrigin);
      st.aimRay.direction.copy(st.aimDir);
    }

    // Feedback orbs & aim ray visual
    const lPinch = st.localJoints.get('thumb-tip') && st.localJoints.get('index-finger-tip');
    if (lPinch && st.visible && st.pinchStrength > 0.2) {
      rig.pinchOrb.visible = true;
      rig.pinchOrb.position.lerpVectors(
        st.localJoints.get('thumb-tip').pos,
        st.localJoints.get('index-finger-tip').pos,
        0.5
      );
      rig.pinchOrb.scale.setScalar(0.55 + st.pinchStrength * 0.8);
      rig.pinchMat.opacity = 0.3 + st.pinchStrength * 0.65;
    } else {
      rig.pinchOrb.visible = false;
    }

    const lTip = st.localJoints.get('index-finger-tip');
    if (lTip && st.visible && st.pokeProximity > 0.02) {
      rig.tipGlow.visible = true;
      rig.tipGlow.position.copy(lTip.pos);
      rig.tipGlow.scale.setScalar(0.75 + st.pokeProximity * 0.85);
      rig.tipMat.opacity = 0.25 + st.pokeProximity * 0.7;
    } else {
      rig.tipGlow.visible = false;
    }

    const shouldShowRay = showRays && st.visible && !st.gripping && st.pokeProximity < 0.35;
    if (shouldShowRay) {
      const dist = st.rayHitDist != null ? Math.min(6, Math.max(0.15, st.rayHitDist)) : 2.2;
      localRayStart.copy(st.aimOrigin);
      handsGroup.worldToLocal(localRayStart);
      localRayEnd.copy(st.aimOrigin).addScaledVector(st.aimDir, dist);
      handsGroup.worldToLocal(localRayEnd);

      const posAttr = rig.aimLine.geometry.attributes.position;
      posAttr.setXYZ(0, localRayStart.x, localRayStart.y, localRayStart.z);
      posAttr.setXYZ(1, localRayEnd.x, localRayEnd.y, localRayEnd.z);
      posAttr.needsUpdate = true;
      rig.aimLine.visible = true;
      rig.lineMat.opacity = st.pinching ? 0.92 : 0.44;

      if (st.rayHitPoint) {
        rig.aimDot.visible = true;
        rig.aimDot.position.copy(st.rayHitPoint);
        handsGroup.worldToLocal(rig.aimDot.position);
        rig.aimDot.scale.setScalar(st.pinching ? 1.35 : 0.9);
      } else {
        rig.aimDot.visible = false;
      }
    } else {
      rig.aimLine.visible = false;
      rig.aimDot.visible = false;
    }

    // Reset per-frame feedback targets (UI panels repopulate each frame)
    st.rayHitDist = null;
    st.rayHitPoint = null;
    st.pokeProximity = 0;
  }

  return {
    left,
    right,
    handsGroup,
    update(xrFrame, referenceSpace, dt, camera) {
      const stepDt = Math.min(0.1, Math.max(0.001, dt || 0.016));
      clockSec += stepDt;
      handsGroup.getWorldQuaternion(rigWorldQuat);
      if (camera) {
        camera.getWorldPosition(camWorldPos);
        camera.getWorldQuaternion(camWorldQuat);
      }

      const xrSession = renderer?.xr?.getSession?.();
      const sources = xrSession?.inputSources ? Array.from(xrSession.inputSources) : [];

      let leftHandSrc = null;
      let rightHandSrc = null;
      let leftCtrl = false;
      let rightCtrl = false;

      for (const src of sources) {
        if (src.hand) {
          if (src.handedness === 'left') leftHandSrc = src;
          else if (src.handedness === 'right') rightHandSrc = src;
        } else if (src.gamepad) {
          if (src.handedness === 'left') leftCtrl = true;
          else if (src.handedness === 'right') rightCtrl = true;
        }
      }

      if (leftHandSrc && !leftCtrl) {
        updateHandVisualsAndState(left, leftHandSrc, xrFrame, referenceSpace, stepDt, camera);
      } else {
        clearHand(left);
      }

      if (rightHandSrc && !rightCtrl) {
        updateHandVisualsAndState(right, rightHandSrc, xrFrame, referenceSpace, stepDt, camera);
      } else {
        clearHand(right);
      }

      // Palm Menu Badge on left hand
      if (palmBadge) {
        if (left._menuCooldown > 0) left._menuCooldown -= stepDt;
        const showBadge = left.active && left.visible && left.palmUp && left.palmUpHoldSec > 0.22;
        palmBadge.mesh.visible = showBadge;
        if (showBadge && camera) {
          tmpP.copy(left.palmPos).addScaledVector(left.palmNormal, 0.055);
          tmpA.copy(tmpP);
          handsGroup.worldToLocal(tmpA);
          palmBadge.mesh.position.copy(tmpA);
          palmBadge.mesh.lookAt(camWorldPos);

          if (left._menuCooldown <= 0) {
            const pokedByRight = right.active && right.indexTipPos.distanceTo(tmpP) < 0.052;
            const quickLeftPinch = left.pinchJustStarted;
            if (pokedByRight || quickLeftPinch) {
              left._menuCooldown = 0.7;
              onMenuGesture?.();
            }
          }
        }
      }

      return hands;
    },
    setVisualHidden(side, hidden) {
      const target = side === 'left' ? left : side === 'right' ? right : null;
      if (target) target.visualHidden = Boolean(hidden);
    },
    setRayHit(side, dist, point) {
      const target = side === 'left' ? left : side === 'right' ? right : null;
      if (!target) return;
      if (target.rayHitDist == null || dist < target.rayHitDist) {
        target.rayHitDist = dist;
        if (point) {
          if (!target.rayHitPoint) target.rayHitPoint = new THREE.Vector3();
          target.rayHitPoint.copy(point);
        }
      }
    },
    setPokeProximity(side, amount) {
      const target = side === 'left' ? left : side === 'right' ? right : null;
      if (!target) return;
      target.pokeProximity = Math.max(target.pokeProximity, Math.min(1, Math.max(0, amount)));
    },
    isUsingHands() {
      return left.active || right.active;
    },
    getTwoHandPose(controllers = []) {
      // Support both two tracked hands AND two physical controllers
      if (left.active && right.active) {
        const rear = right.palmPos;
        const front = left.palmPos;
        const dist = rear.distanceTo(front);
        if (dist > 0.12 && dist < 0.75) {
          const dir = new THREE.Vector3().subVectors(front, rear).normalize();
          return { active: true, rearPos: rear.clone(), frontPos: front.clone(), direction: dir, distance: dist, isHands: true };
        }
      }
      if (controllers.length >= 2 && controllers[0] && controllers[1]) {
        const p0 = new THREE.Vector3();
        const p1 = new THREE.Vector3();
        controllers[0].getWorldPosition(p0);
        controllers[1].getWorldPosition(p1);
        const dist = p0.distanceTo(p1);
        if (dist > 0.12 && dist < 0.75) {
          const dir = new THREE.Vector3().subVectors(p1, p0).normalize();
          return { active: true, rearPos: p0, frontPos: p1, direction: dir, distance: dist, isHands: false };
        }
      }
      return { active: false, rearPos: null, frontPos: null, direction: null, distance: 0, isHands: false };
    },
    dispose() {
      for (const { h, onConn, onDisc } of xrHandListeners) {
        h.removeEventListener?.('connected', onConn);
        h.removeEventListener?.('disconnected', onDisc);
      }
      if (handsGroup.parent) handsGroup.parent.remove(handsGroup);
      jointGeo.dispose();
      boneGeo.dispose();
      palmGeo.dispose();
      orbGeo.dispose();
      tipRingGeo.dispose();
      dotGeo.dispose();
      for (const st of [left, right]) {
        const r = st._rig;
        r.jointMat.dispose();
        r.boneMat.dispose();
        r.palmMat.dispose();
        r.pinchMat.dispose();
        r.tipMat.dispose();
        r.lineGeo?.dispose?.();
        r.aimLine.geometry.dispose();
        r.lineMat.dispose();
        r.dotMat.dispose();
      }
      if (palmBadge) {
        palmBadge.tex.dispose();
        palmBadge.mat.dispose();
        palmBadge.geo.dispose();
      }
    }
  };
}
