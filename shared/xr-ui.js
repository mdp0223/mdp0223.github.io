import { applyTextureSRGB, getXRPrefs, setXRPrefs } from './xr-comfort.js';

function wrapCanvasText(ctx, text, maxWidth) {
  const paragraphs = String(text || '').split('\n');
  const lines = [];
  for (const para of paragraphs) {
    const words = para.trim().split(/\s+/).filter(Boolean);
    if (!words.length) {
      lines.push('');
      continue;
    }
    let current = words[0];
    for (let i = 1; i < words.length; i++) {
      const candidate = `${current} ${words[i]}`;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
      } else {
        lines.push(current);
        current = words[i];
      }
    }
    lines.push(current);
  }
  return lines;
}

function configureCrispTexture(tex, THREE, renderer) {
  applyTextureSRGB(tex, THREE);
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  try {
    const maxA = renderer?.capabilities?.getMaxAnisotropy?.() || 4;
    tex.anisotropy = Math.min(8, maxA);
  } catch {}
  tex.needsUpdate = true;
  return tex;
}

export function createSpatialPanel(THREE, {
  width = 0.72,
  height = 0.48,
  pxWidth = 1152,
  pxHeight = 768,
  title = '',
  subtitle = '',
  mode = 'lazyFollow', // 'lazyFollow' | 'worldFixed' | 'wrist'
  distance = 1.25,
  yOffset = -0.04,
  followDeadzoneDeg = 22,
  followSpeed = 5.5,
  interactive = true,
  alwaysOnTop = false,
  renderer = null,
  scene = null,
  accentColor = '#38bdf8'
} = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = pxWidth;
  canvas.height = pxHeight;
  const ctx = canvas.getContext('2d');
  const texture = configureCrispTexture(new THREE.CanvasTexture(canvas), THREE, renderer);

  const geo = new THREE.PlaneGeometry(width, height);
  const mat = new THREE.MeshBasicMaterial({
    map: texture,
    transparent: true,
    depthTest: !alwaysOnTop,
    depthWrite: !alwaysOnTop,
    fog: false,
    side: THREE.DoubleSide
  });

  const group = new THREE.Group();
  group.name = `XRSpatialPanel_${title || 'panel'}`;
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = alwaysOnTop ? 1010 : 910;
  group.add(mesh);

  // Lightweight 3D cursor dot (eliminates 90 Hz 1200x820 CanvasTexture + mipmap stalls on Quest 3!)
  const cursorGeo = new THREE.CircleGeometry(0.011, 14);
  const cursorMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.95,
    depthTest: false,
    depthWrite: false,
    fog: false,
    side: THREE.DoubleSide
  });
  const cursorMesh = new THREE.Mesh(cursorGeo, cursorMat);
  cursorMesh.renderOrder = alwaysOnTop ? 1012 : 912;
  cursorMesh.visible = false;
  mesh.add(cursorMesh);

  if (scene) scene.add(group);

  const widgets = [];
  let hoveredId = null;
  let cursorUV = null;
  let lastSig = '';
  let dirty = true;
  let isVisible = true;
  let pressZOffset = 0;

  // Layout cursor in pixel space
  const headerH = title ? 92 : 24;
  let curY = headerH + 14;
  const padX = 28;
  const innerW = pxWidth - padX * 2;

  // Interaction state
  const pokeLatch = { left: new Set(), right: new Set() };
  const ctrlWasPressed = [false, false];
  const activeSliderDrag = { source: null, widget: null };
  let quadLayer = null;

  const tmpRay = new THREE.Ray();
  const tmpOrigin = new THREE.Vector3();
  const tmpDir = new THREE.Vector3();
  const tmpQuat = new THREE.Quaternion();
  const tmpLocalPt = new THREE.Vector3();
  const tmpWorldPt = new THREE.Vector3();
  const tmpCamPos = new THREE.Vector3();
  const tmpCamQuat = new THREE.Quaternion();
  const tmpFwd = new THREE.Vector3();
  const tmpCurDir = new THREE.Vector3();
  const targetPos = new THREE.Vector3();
  const panelPlane = new THREE.Plane();
  let isFollowing = false;
  const planeNormal = new THREE.Vector3();
  const planeCoplanar = new THREE.Vector3();
  const rayHit = new THREE.Vector3();

  function clearWidgets() {
    widgets.length = 0;
    curY = headerH + 14;
    dirty = true;
  }

  function addRowRect(h = 62, gap = 12, customRect = null) {
    if (customRect) return customRect;
    const rect = { x: padX, y: curY, w: innerW, h };
    curY += h + gap;
    return rect;
  }

  function addTabs({ id = 'tabs', tabs = [], activeId = '', onSelect = null }) {
    const h = 54;
    const gap = 10;
    const y = curY;
    const wEach = (innerW - gap * Math.max(0, tabs.length - 1)) / Math.max(1, tabs.length);
    tabs.forEach((tab, idx) => {
      widgets.push({
        kind: 'tab',
        id: `${id}:${tab.id}`,
        tabId: tab.id,
        label: tab.label,
        active: tab.id === activeId,
        rect: { x: padX + idx * (wEach + gap), y, w: wEach, h },
        onClick: () => onSelect?.(tab.id)
      });
    });
    curY += h + 16;
    dirty = true;
  }

  function addButton({ id, label, sublabel = '', tone = 'default', rect = null, onClick = null }) {
    const r = addRowRect(62, 12, rect);
    widgets.push({ kind: 'button', id, label, sublabel, tone, rect: r, onClick });
    dirty = true;
    return r;
  }

  function addButtonGrid(items = [], cols = 2, rowH = 62, gap = 12) {
    const colW = (innerW - gap * (cols - 1)) / cols;
    let maxRow = 0;
    items.forEach((item, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      maxRow = Math.max(maxRow, row + 1);
      const r = {
        x: padX + col * (colW + gap),
        y: curY + row * (rowH + gap),
        w: colW,
        h: rowH
      };
      if (item.kind === 'toggle') {
        widgets.push({ kind: 'toggle', ...item, rect: r });
      } else if (item.kind === 'cycle') {
        widgets.push({ kind: 'cycle', ...item, rect: r });
      } else {
        widgets.push({ kind: 'button', tone: 'default', ...item, rect: r });
      }
    });
    curY += maxRow * (rowH + gap);
    dirty = true;
  }

  function addToggle({ id, label, value = false, rect = null, onChange = null }) {
    const r = addRowRect(58, 12, rect);
    widgets.push({ kind: 'toggle', id, label, value: Boolean(value), rect: r, onChange });
    dirty = true;
    return r;
  }

  function addCycle({ id, label, valueLabel = '', rect = null, onNext = null }) {
    const r = addRowRect(58, 12, rect);
    widgets.push({ kind: 'cycle', id, label, valueLabel, rect: r, onNext });
    dirty = true;
    return r;
  }

  function addSlider({ id, label, min = 0, max = 1, value = 0.5, format = null, rect = null, onChange = null }) {
    const r = addRowRect(66, 12, rect);
    widgets.push({ kind: 'slider', id, label, min, max, value, format, rect: r, onChange });
    dirty = true;
    return r;
  }

  function addText({ id = 'txt', text = '', color = '#cbd5e1', fontSize = 22, align = 'left', height: th = 36, wrap = false, lineHeight = null } = {}) {
    const r = addRowRect(th, 8);
    widgets.push({ kind: 'text', id, text, color, fontSize, align, rect: r, wrap, lineHeight });
    dirty = true;
    return r;
  }

  function computeSignature() {
    const wSig = widgets.map((w) => {
      const hov = w.id === hoveredId ? '1' : '0';
      return `${w.id}:${w.label || ''}:${w.value ?? ''}:${w.valueLabel || ''}:${w.active ? 1 : 0}:${w.text || ''}:${hov}`;
    }).join('|');
    return `${title}|${subtitle}|${wSig}`;
  }

  function draw(force = false) {
    const sig = computeSignature();
    if (!force && !dirty && sig === lastSig) return false;
    lastSig = sig;
    dirty = false;

    ctx.clearRect(0, 0, pxWidth, pxHeight);

    // Outer glass backdrop
    const grad = ctx.createLinearGradient(0, 0, 0, pxHeight);
    grad.addColorStop(0, 'rgba(15, 23, 42, 0.94)');
    grad.addColorStop(1, 'rgba(8, 13, 28, 0.96)');
    ctx.fillStyle = grad;
    ctx.strokeStyle = accentColor;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.roundRect(6, 6, pxWidth - 12, pxHeight - 12, 28);
    ctx.fill();
    ctx.stroke();

    if (title) {
      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 34px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(title, padX, 44);
      if (subtitle) {
        ctx.fillStyle = '#94a3b8';
        ctx.font = '20px system-ui, -apple-system, sans-serif';
        ctx.fillText(subtitle, padX, 76);
      }
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(padX, headerH + 2);
      ctx.lineTo(pxWidth - padX, headerH + 2);
      ctx.stroke();
    }

    for (const w of widgets) {
      const { x, y, w: rw, h: rh } = w.rect;
      const isHov = w.id === hoveredId;

      if (w.kind === 'text') {
        ctx.fillStyle = w.color || '#cbd5e1';
        const fSize = w.fontSize || 22;
        ctx.font = `${w.fontWeight ? `${w.fontWeight} ` : ''}${fSize}px system-ui, -apple-system, sans-serif`;
        ctx.textAlign = w.align || 'left';
        const tx = w.align === 'center' ? x + rw / 2 : w.align === 'right' ? x + rw : x;
        const rawText = String(w.text || '');
        if (w.wrap || rawText.includes('\n')) {
          ctx.textBaseline = 'top';
          const lh = w.lineHeight || Math.round(fSize * 1.32);
          const lines = wrapCanvasText(ctx, rawText, rw - 8);
          const maxLines = Math.max(1, Math.floor(rh / lh));
          for (let li = 0; li < Math.min(lines.length, maxLines); li++) {
            ctx.fillText(lines[li], tx, y + 4 + li * lh);
          }
        } else {
          ctx.textBaseline = 'middle';
          ctx.fillText(rawText, tx, y + rh / 2);
        }
        continue;
      }

      if (w.kind === 'tab') {
        ctx.fillStyle = w.active ? 'rgba(56, 189, 248, 0.28)' : isHov ? 'rgba(51, 65, 85, 0.85)' : 'rgba(30, 41, 59, 0.72)';
        ctx.strokeStyle = w.active ? '#38bdf8' : isHov ? '#7dd3fc' : 'rgba(148, 163, 184, 0.35)';
        ctx.lineWidth = w.active ? 3 : 2;
        ctx.beginPath();
        ctx.roundRect(x, y, rw, rh, 14);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = w.active ? '#f8fafc' : '#cbd5e1';
        ctx.font = 'bold 23px system-ui, -apple-system, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(w.label, x + rw / 2, y + rh / 2);
        continue;
      }

      if (w.kind === 'slider') {
        ctx.fillStyle = isHov ? 'rgba(30, 41, 59, 0.92)' : 'rgba(15, 23, 42, 0.78)';
        ctx.strokeStyle = isHov ? accentColor : 'rgba(148, 163, 184, 0.3)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.roundRect(x, y, rw, rh, 14);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#e2e8f0';
        ctx.font = 'bold 22px system-ui, sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(w.label, x + 16, y + 22);

        const norm = Math.min(1, Math.max(0, (w.value - w.min) / Math.max(1e-5, w.max - w.min)));
        const valText = typeof w.format === 'function' ? w.format(w.value) : `${Math.round(norm * 100)}%`;
        ctx.fillStyle = '#38bdf8';
        ctx.textAlign = 'right';
        ctx.fillText(valText, x + rw - 16, y + 22);

        const barX = x + 18;
        const barY = y + 46;
        const barW = rw - 36;
        ctx.fillStyle = 'rgba(71, 85, 105, 0.65)';
        ctx.beginPath();
        ctx.roundRect(barX, barY - 5, barW, 10, 5);
        ctx.fill();

        ctx.fillStyle = accentColor;
        ctx.beginPath();
        ctx.roundRect(barX, barY - 5, Math.max(10, barW * norm), 10, 5);
        ctx.fill();

        ctx.fillStyle = '#f8fafc';
        ctx.beginPath();
        ctx.arc(barX + barW * norm, barY, 10, 0, Math.PI * 2);
        ctx.fill();
        continue;
      }

      // button / toggle / cycle
      let bg = isHov ? 'rgba(51, 65, 85, 0.92)' : 'rgba(30, 41, 59, 0.8)';
      let stroke = isHov ? accentColor : 'rgba(148, 163, 184, 0.35)';
      if (w.tone === 'primary') {
        bg = isHov ? 'rgba(14, 165, 233, 0.45)' : 'rgba(14, 165, 233, 0.25)';
        stroke = '#38bdf8';
      } else if (w.tone === 'danger') {
        bg = isHov ? 'rgba(239, 68, 68, 0.4)' : 'rgba(239, 68, 68, 0.2)';
        stroke = '#f87171';
      } else if (w.tone === 'active' || (w.kind === 'toggle' && w.value)) {
        bg = isHov ? 'rgba(34, 197, 94, 0.35)' : 'rgba(34, 197, 94, 0.2)';
        stroke = '#4ade80';
      }

      ctx.fillStyle = bg;
      ctx.strokeStyle = stroke;
      ctx.lineWidth = isHov ? 3 : 2;
      ctx.beginPath();
      ctx.roundRect(x, y, rw, rh, 14);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 24px system-ui, -apple-system, sans-serif';
      ctx.textBaseline = 'middle';

      if (w.kind === 'toggle') {
        ctx.textAlign = 'left';
        ctx.fillText(w.label, x + 18, y + rh / 2);
        ctx.fillStyle = w.value ? '#4ade80' : '#94a3b8';
        ctx.textAlign = 'right';
        ctx.fillText(w.value ? 'ON ●' : 'OFF ○', x + rw - 18, y + rh / 2);
      } else if (w.kind === 'cycle') {
        ctx.textAlign = 'left';
        ctx.fillText(w.label, x + 18, y + rh / 2);
        ctx.fillStyle = '#38bdf8';
        ctx.textAlign = 'right';
        ctx.fillText(w.valueLabel || '', x + rw - 18, y + rh / 2);
      } else {
        ctx.textAlign = 'center';
        ctx.fillText(w.label, x + rw / 2, w.sublabel ? y + rh * 0.38 : y + rh / 2);
        if (w.sublabel) {
          ctx.fillStyle = '#94a3b8';
          ctx.font = '17px system-ui, sans-serif';
          ctx.fillText(w.sublabel, x + rw / 2, y + rh * 0.72);
        }
      }
    }

    texture.needsUpdate = true;
    return true;
  }

  function widgetAtPixel(px, py) {
    for (const w of widgets) {
      if (w.kind === 'text') continue;
      const { x, y, w: rw, h: rh } = w.rect;
      if (px >= x && px <= x + rw && py >= y && py <= y + rh) {
        return w;
      }
    }
    return null;
  }

  function triggerWidget(w, pxX, audio, hitPos, isPoke = false) {
    if (!w) return;
    if (w.kind === 'slider') {
      const barX = w.rect.x + 18;
      const barW = Math.max(1, w.rect.w - 36);
      const t = Math.min(1, Math.max(0, (pxX - barX) / barW));
      const nextVal = w.min + t * (w.max - w.min);
      w.value = nextVal;
      w.onChange?.(nextVal);
      dirty = true;
      return;
    }
    audio?.playUi?.(isPoke ? 'poke' : 'click', hitPos);
    if (w.kind === 'toggle') {
      w.value = !w.value;
      w.onChange?.(w.value);
    } else if (w.kind === 'cycle') {
      w.onNext?.();
    } else {
      w.onClick?.();
    }
    dirty = true;
  }

  function raycastPanel(ray) {
    mesh.updateWorldMatrix(true, false);
    planeNormal.set(0, 0, 1).applyQuaternion(mesh.getWorldQuaternion(tmpQuat)).normalize();
    mesh.getWorldPosition(planeCoplanar);
    panelPlane.setFromNormalAndCoplanarPoint(planeNormal, planeCoplanar);
    const hit = ray.intersectPlane(panelPlane, rayHit);
    if (!hit) return null;
    const dist = ray.origin.distanceTo(hit);
    if (dist <= 0.05 || dist > 6.0) return null;
    tmpLocalPt.copy(hit);
    mesh.worldToLocal(tmpLocalPt);
    const u = tmpLocalPt.x / width + 0.5;
    const v = tmpLocalPt.y / height + 0.5;
    if (u < 0 || u > 1 || v < 0 || v > 1) return null;
    return { u, v, dist, point: hit.clone() };
  }

  function snapInFrontOf(camera, dist = distance) {
    if (!camera) return;
    camera.getWorldPosition(tmpCamPos);
    camera.getWorldQuaternion(tmpCamQuat);
    tmpFwd.set(0, 0, -1).applyQuaternion(tmpCamQuat);
    tmpFwd.y = 0;
    if (tmpFwd.lengthSq() < 1e-4) tmpFwd.set(0, 0, -1);
    else tmpFwd.normalize();
    group.position.copy(tmpCamPos).addScaledVector(tmpFwd, dist);
    group.position.y = tmpCamPos.y + yOffset;
    group.lookAt(tmpCamPos.x, group.position.y, tmpCamPos.z);
    group.updateMatrixWorld(true);
  }

  function updatePlacement(dt, camera) {
    if (!camera || !isVisible) return;
    if (mode === 'lazyFollow') {
      const poseCam = (renderer?.xr?.isPresenting && typeof renderer.xr.getCamera === 'function')
        ? renderer.xr.getCamera()
        : camera;
      poseCam.getWorldPosition(tmpCamPos);
      poseCam.getWorldQuaternion(tmpCamQuat);
      tmpFwd.set(0, 0, -1).applyQuaternion(tmpCamQuat);
      tmpFwd.y = 0;
      if (tmpFwd.lengthSq() < 1e-4) tmpFwd.set(0, 0, -1);
      else tmpFwd.normalize();

      tmpCurDir.subVectors(group.position, tmpCamPos);
      tmpCurDir.y = 0;
      const curDist = tmpCurDir.length();
      if (curDist < 0.08) {
        isFollowing = false;
        snapInFrontOf(poseCam, distance);
        return;
      }
      tmpCurDir.divideScalar(curDist);
      const angleDeg = (Math.acos(Math.min(1, Math.max(-1, tmpCurDir.dot(tmpFwd)))) * 180) / Math.PI;
      const dyAbs = Math.abs(group.position.y - (tmpCamPos.y + yOffset));
      const dDistAbs = Math.abs(curDist - distance);

      // Hysteresis prevents boundary jitter
      const startDeg = Math.max(followDeadzoneDeg + 6, 32);
      if (!isFollowing && (angleDeg > startDeg || dDistAbs > 0.45 || dyAbs > 0.30)) {
        isFollowing = true;
      } else if (isFollowing && angleDeg < 6 && dDistAbs < 0.08 && dyAbs < 0.06) {
        isFollowing = false;
      }

      if (isFollowing) {
        // Arc around camera horizontally (NEVER straight-line lerp through near-plane!)
        const curYaw = Math.atan2(tmpCurDir.x, tmpCurDir.z);
        const tgtYaw = Math.atan2(tmpFwd.x, tmpFwd.z);
        let dYaw = tgtYaw - curYaw;
        while (dYaw > Math.PI) dYaw -= Math.PI * 2;
        while (dYaw < -Math.PI) dYaw += Math.PI * 2;
        const alpha = Math.min(1, dt * followSpeed);
        const nextYaw = curYaw + dYaw * alpha;
        const minSafeDist = Math.max(0.45, distance * 0.82);
        const nextDist = Math.max(minSafeDist, curDist + (distance - curDist) * alpha);
        const nextY = group.position.y + (tmpCamPos.y + yOffset - group.position.y) * alpha;
        group.position.set(
          tmpCamPos.x + Math.sin(nextYaw) * nextDist,
          nextY,
          tmpCamPos.z + Math.cos(nextYaw) * nextDist
        );
      }
      group.lookAt(tmpCamPos.x, group.position.y, tmpCamPos.z);
    }
    mesh.position.z += (pressZOffset - mesh.position.z) * Math.min(1, dt * 16);
  }

  function interact(dt, { camera = null, controllers = [], hands = null, audio = null, xrSession = null } = {}) {
    updatePlacement(dt, camera);
    if (!isVisible || !interactive) {
      draw();
      return { hovered: null, hit: false };
    }

    let nextHover = null;
    let nextUV = null;
    let anyHit = false;
    let targetPressZ = 0;

    // 1. Direct Index-Finger Poke (both hands)
    if (hands) {
      for (const side of ['left', 'right']) {
        const h = hands[side];
        if (!h?.active) {
          pokeLatch[side].clear();
          continue;
        }
        tmpLocalPt.copy(h.indexTipPos);
        group.worldToLocal(tmpLocalPt);
        const u = tmpLocalPt.x / width + 0.5;
        const v = tmpLocalPt.y / height + 0.5;
        const inBounds = u >= -0.05 && u <= 1.05 && v >= -0.05 && v <= 1.05;
        const zDist = tmpLocalPt.z;

        if (inBounds && zDist > -0.04 && zDist < 0.16) {
          const prox = Math.max(0, 1 - Math.max(0, zDist) / 0.14);
          hands.setPokeProximity?.(side, prox);
        }

        if (u >= 0 && u <= 1 && v >= 0 && v <= 1 && zDist > -0.032 && zDist < 0.045) {
          const pxX = u * pxWidth;
          const pxY = (1 - v) * pxHeight;
          const w = widgetAtPixel(pxX, pxY);
          nextUV = { x: u, y: v };
          anyHit = true;
          if (w) {
            nextHover = w.id;
            if (zDist < 0.022) {
              targetPressZ = -0.012;
              if (w.kind === 'slider') {
                triggerWidget(w, pxX, audio, h.indexTipPos, true);
              } else if (!pokeLatch[side].has(w.id)) {
                pokeLatch[side].add(w.id);
                triggerWidget(w, pxX, audio, h.indexTipPos, true);
              }
            } else if (zDist > 0.03) {
              pokeLatch[side].delete(w.id);
            }
          }
        } else {
          pokeLatch[side].clear();
        }
      }

      // 2. Hand Pinch-Ray
      for (const side of ['left', 'right']) {
        const h = hands[side];
        if (!h?.active || h.gripping || h.pokeProximity > 0.4) continue;
        const res = raycastPanel(h.aimRay);
        if (res) {
          anyHit = true;
          hands.setRayHit?.(side, res.dist, res.point);
          nextUV = { x: res.u, y: res.v };
          const pxX = res.u * pxWidth;
          const pxY = (1 - res.v) * pxHeight;
          const w = widgetAtPixel(pxX, pxY);
          if (w) {
            nextHover = w.id;
            if (h.pinchJustStarted) {
              if (w.kind === 'slider') {
                activeSliderDrag.source = `hand:${side}`;
                activeSliderDrag.widget = w;
              }
              triggerWidget(w, pxX, audio, res.point, false);
            } else if (h.pinching && activeSliderDrag.source === `hand:${side}` && activeSliderDrag.widget === w) {
              triggerWidget(w, pxX, audio, res.point, false);
            }
          }
          if (!h.pinching && activeSliderDrag.source === `hand:${side}`) {
            activeSliderDrag.source = null;
            activeSliderDrag.widget = null;
          }
        }
      }
    }

    // 3. Controller Trigger-Rays
    const sessionSources = xrSession?.inputSources ? Array.from(xrSession.inputSources) : [];
    for (let i = 0; i < controllers.length; i++) {
      const ctrl = controllers[i];
      if (!ctrl) continue;
      // Match gamepad by controller's own inputSource first, then fallback by index
      let gp = ctrl.userData?.inputSource?.gamepad || ctrl.userData?.gamepad || null;
      if (!gp) {
        const src = sessionSources[i];
        if (src && !src.hand && src.gamepad) gp = src.gamepad;
      }

      ctrl.getWorldPosition(tmpOrigin);
      ctrl.getWorldQuaternion(tmpQuat);
      tmpDir.set(0, 0, -1).applyQuaternion(tmpQuat).normalize();
      tmpRay.set(tmpOrigin, tmpDir);

      const res = raycastPanel(tmpRay);
      const pressed = Boolean(gp?.buttons?.[0]?.pressed);
      const justPressed = pressed && !ctrlWasPressed[i];
      ctrlWasPressed[i] = pressed;

      if (res) {
        anyHit = true;
        nextUV = { x: res.u, y: res.v };
        const pxX = res.u * pxWidth;
        const pxY = (1 - res.v) * pxHeight;
        const w = widgetAtPixel(pxX, pxY);
        if (w) {
          nextHover = w.id;
          if (justPressed) {
            if (w.kind === 'slider') {
              activeSliderDrag.source = `ctrl:${i}`;
              activeSliderDrag.widget = w;
            }
            triggerWidget(w, pxX, audio, res.point, false);
          } else if (pressed && activeSliderDrag.source === `ctrl:${i}` && activeSliderDrag.widget === w) {
            triggerWidget(w, pxX, audio, res.point, false);
          }
        }
      }
      if (!pressed && activeSliderDrag.source === `ctrl:${i}`) {
        activeSliderDrag.source = null;
        activeSliderDrag.widget = null;
      }
    }

    if (nextHover && nextHover !== hoveredId) {
      audio?.playUi?.('hover', group.getWorldPosition(tmpWorldPt));
    }
    hoveredId = nextHover;
    cursorUV = nextUV;
    if (nextUV) {
      cursorMesh.position.set((nextUV.x - 0.5) * width, (nextUV.y - 0.5) * height, 0.004);
      cursorMesh.visible = true;
    } else {
      cursorMesh.visible = false;
    }
    pressZOffset = targetPressZ;

    draw();
    return { hovered: hoveredId, hit: anyHit };
  }

  function tryAttachQuadLayer(xrSession, referenceSpace) {
    try {
      if (!xrSession || !referenceSpace || typeof XRWebGLBinding === 'undefined' || !renderer) return null;
      if (!xrSession.enabledFeatures?.includes?.('layers')) return null;
      const gl = renderer.getContext();
      const binding = new XRWebGLBinding(xrSession, gl);
      if (typeof binding.createQuadLayer !== 'function') return null;
      quadLayer = binding.createQuadLayer({
        space: referenceSpace,
        viewPixelWidth: pxWidth,
        viewPixelHeight: pxHeight,
        layout: 'mono',
        width: width * 0.5,
        height: height * 0.5
      });
      return quadLayer;
    } catch {
      return null;
    }
  }

  draw(true);

  return {
    group,
    mesh,
    canvas,
    ctx,
    texture,
    get visible() { return isVisible; },
    setVisible(v) {
      isVisible = Boolean(v);
      group.visible = isVisible;
    },
    show(camera) {
      isVisible = true;
      group.visible = true;
      if (camera) snapInFrontOf(camera, distance);
      draw(true);
    },
    hide() {
      isVisible = false;
      group.visible = false;
    },
    snapInFrontOf,
    clearWidgets,
    addTabs,
    addButton,
    addButtonGrid,
    addToggle,
    addCycle,
    addSlider,
    addText,
    draw,
    interact,
    tryAttachQuadLayer,
    dispose() {
      if (group.parent) group.parent.remove(group);
      cursorGeo.dispose();
      cursorMat.dispose();
      geo.dispose();
      mat.dispose();
      texture.dispose();
      quadLayer?.destroy?.();
    }
  };
}

export function createWristHud(THREE, {
  width = 0.24,
  height = 0.125,
  pxWidth = 512,
  pxHeight = 266,
  hand = 'left',
  scene = null,
  renderer = null
} = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = pxWidth;
  canvas.height = pxHeight;
  const ctx = canvas.getContext('2d');
  const tex = configureCrispTexture(new THREE.CanvasTexture(canvas), THREE, renderer);
  const geo = new THREE.PlaneGeometry(width, height);
  const mat = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    opacity: 0,
    depthTest: false,
    depthWrite: false,
    side: THREE.DoubleSide
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = `XRWristHud_${hand}`;
  mesh.renderOrder = 996;
  mesh.visible = false;
  if (scene) scene.add(mesh);

  let lastSig = '';
  const tmpPos = new THREE.Vector3();
  const tmpCamPos = new THREE.Vector3();
  const tmpNormal = new THREE.Vector3();
  const tmpToCam = new THREE.Vector3();
  const tmpQuat = new THREE.Quaternion();

  function setLines(lines = [], { title = '', accent = '#38bdf8' } = {}) {
    const sig = `${title}|${accent}|${lines.join('|')}`;
    if (sig === lastSig) return;
    lastSig = sig;
    ctx.clearRect(0, 0, pxWidth, pxHeight);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
    ctx.strokeStyle = accent;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.roundRect(6, 6, pxWidth - 12, pxHeight - 12, 20);
    ctx.fill();
    ctx.stroke();

    let y = 34;
    if (title) {
      ctx.fillStyle = accent;
      ctx.font = 'bold 26px system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(title, 22, y);
      y += 38;
    }
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 24px ui-monospace, monospace';
    for (const line of lines) {
      ctx.fillText(String(line), 22, y);
      y += 34;
    }
    tex.needsUpdate = true;
  }

  function update(dt, { camera, hands = null, controller = null } = {}) {
    if (!camera) return;
    const h = hands?.[hand];
    let anchorPos = null;

    if (h?.active) {
      anchorPos = h.wristPos;
      tmpNormal.copy(h.palmNormal);
    } else if (controller) {
      controller.getWorldPosition(tmpPos);
      controller.getWorldQuaternion(tmpQuat);
      anchorPos = tmpPos;
      tmpNormal.set(0, 1, 0).applyQuaternion(tmpQuat);
    }

    if (!anchorPos) {
      mesh.visible = false;
      return;
    }

    camera.getWorldPosition(tmpCamPos);
    mesh.position.copy(anchorPos);
    mesh.position.y += 0.085;
    tmpToCam.subVectors(tmpCamPos, mesh.position).normalize();
    const dot = tmpNormal.dot(tmpToCam);
    const targetOp = dot > 0.35 ? Math.min(1, (dot - 0.35) / 0.35) : 0;
    mat.opacity += (targetOp - mat.opacity) * Math.min(1, (dt || 0.016) * 10);
    mesh.visible = mat.opacity > 0.03;
    if (mesh.visible) {
      mesh.lookAt(tmpCamPos);
    }
  }

  return {
    mesh,
    setLines,
    update,
    dispose() {
      if (mesh.parent) mesh.parent.remove(mesh);
      geo.dispose();
      mat.dispose();
      tex.dispose();
    }
  };
}

export function createToastNotifier(THREE, {
  scene,
  camera,
  renderer = null,
  distance = 1.25,
  yOffset = -0.24,
  scale = 1.0
} = {}) {
  const panel = createSpatialPanel(THREE, {
    width: 0.62 * scale,
    height: 0.13 * scale,
    pxWidth: 860,
    pxHeight: 176,
    title: '',
    mode: 'lazyFollow',
    distance,
    yOffset,
    followDeadzoneDeg: 18,
    followSpeed: 8,
    interactive: false,
    alwaysOnTop: true,
    renderer,
    scene,
    accentColor: '#38bdf8'
  });
  panel.hide();
  let ttl = 0;

  function showToast(text, durationOrOpts = 2.8, color = '#f8fafc') {
    let dur = 2.8;
    let col = color;
    if (durationOrOpts && typeof durationOrOpts === 'object') {
      dur = Number(durationOrOpts.duration) || 2.8;
      if (durationOrOpts.color) col = durationOrOpts.color;
    } else if (Number.isFinite(Number(durationOrOpts))) {
      dur = Number(durationOrOpts);
    }
    panel.clearWidgets();
    panel.addText({ id: 'toast', text, color: col, fontSize: 26, align: 'center', height: 112, wrap: true });
    ttl = Math.max(0.5, dur);
    panel.show(camera);
  }

  function update(dt) {
    if (ttl > 0) {
      ttl -= dt || 0.016;
      panel.interact(dt, { camera });
      if (ttl <= 0) panel.hide();
    }
  }

  return {
    panel,
    show: showToast,
    update,
    dispose: () => panel.dispose()
  };
}

export function createOnboardingFlow(THREE, {
  scene,
  camera,
  renderer = null,
  audio = null,
  hands = null,
  toast = null,
  gameId = 'game',
  gameTitle = 'Juego VR',
  version = 1,
  steps = [],
  storageKey = null,
  accentColor = '#38bdf8',
  onStepComplete = null,
  onComplete = null
} = {}) {
  const key = storageKey || `vr_ftue_v${version}_${gameId}`;
  let stepList = Array.isArray(steps) ? steps.slice() : [];
  let active = false;
  let idx = 0;
  let elapsed = 0;
  let stepJustDoneTimer = 0;
  let wasHiddenByMenu = false;
  let stepStartHeadY = null;
  let prevTrigger = false;
  let prevGrip = false;
  let prevBtnA = false;
  let prevPinch = false;
  const tmpHeadPos = new THREE.Vector3();

  function readDone() {
    try {
      return typeof localStorage !== 'undefined' && localStorage.getItem(key) === '1';
    } catch {
      return false;
    }
  }

  function writeDone(done) {
    try {
      if (typeof localStorage === 'undefined') return;
      if (done) localStorage.setItem(key, '1');
      else localStorage.removeItem(key);
    } catch {}
  }

  let completed = readDone();

  const panel = createSpatialPanel(THREE, {
    width: 0.74,
    height: 0.36,
    pxWidth: 1080,
    pxHeight: 520,
    title: '',
    mode: 'lazyFollow',
    distance: 1.28,
    yOffset: 0.16,
    followDeadzoneDeg: 24,
    followSpeed: 6,
    interactive: true,
    alwaysOnTop: true,
    renderer,
    scene,
    accentColor
  });
  panel.hide();

  function rebuild() {
    panel.clearWidgets();
    const total = stepList.length;
    if (!total) return;
    const safeIdx = Math.min(Math.max(0, idx), total - 1);
    const step = stepList[safeIdx];
    const dots = stepList.map((_, i) => (i < safeIdx ? '✓' : i === safeIdx ? '●' : '○')).join(' ');
    const isLast = safeIdx >= total - 1;
    const doneNow = stepJustDoneTimer > 0;

    panel.addText({
      id: 'ftue_hdr',
      text: `🎓 ${gameTitle} · Paso ${safeIdx + 1}/${total}   ${dots}`,
      color: '#38bdf8',
      fontSize: 23,
      align: 'left',
      height: 40
    });
    panel.addText({
      id: 'ftue_title',
      text: doneNow ? `✅ ¡Bien! ${step.title || ''}` : (step.title || ''),
      color: doneNow ? '#4ade80' : '#f8fafc',
      fontSize: 32,
      align: 'left',
      height: 48
    });
    panel.addText({
      id: 'ftue_body',
      text: step.body || step.instruction || step.text || '',
      color: '#e2e8f0',
      fontSize: 26,
      align: 'left',
      height: 156,
      wrap: true
    });
    panel.addText({
      id: 'ftue_hint',
      text: step.hint || (typeof step.check === 'function' ? 'Se completa automáticamente al realizar la acción.' : ''),
      color: '#94a3b8',
      fontSize: 20,
      align: 'left',
      height: 42
    });
    panel.addButtonGrid([
      {
        id: 'ftue_next',
        label: isLast ? '🎉 ¡Empezar!' : '✓ Siguiente',
        tone: 'primary',
        onClick: () => next()
      },
      {
        id: 'ftue_skip',
        label: '⏭ Saltar guía',
        onClick: () => skip()
      }
    ], 2, 66, 16);
    panel.draw(true);
  }

  function advanceOrFinish() {
    const finishedStep = stepList[idx];
    onStepComplete?.(finishedStep, idx);
    if (idx < stepList.length - 1) {
      idx += 1;
      elapsed = 0;
      stepJustDoneTimer = 0;
      stepStartHeadY = null;
      rebuild();
      panel.show(camera);
    } else {
      writeDone(true);
      completed = true;
      active = false;
      wasHiddenByMenu = false;
      panel.hide();
      toast?.show?.('✅ Guía completada · ¡A jugar!', 2.4, '#4ade80');
      onComplete?.();
    }
  }

  function triggerStepDone() {
    if (!active || stepJustDoneTimer > 0) return;
    stepJustDoneTimer = 0.55;
    audio?.playUi?.('confirm');
    rebuild();
  }

  function start(force = false) {
    if (!stepList.length) return false;
    if (!force && readDone()) return false;
    active = true;
    idx = 0;
    elapsed = 0;
    stepJustDoneTimer = 0;
    wasHiddenByMenu = false;
    stepStartHeadY = null;
    prevTrigger = false;
    prevGrip = false;
    prevBtnA = false;
    prevPinch = false;
    rebuild();
    panel.show(camera);
    return true;
  }

  function startIfNeeded() {
    return start(false);
  }

  function stop() {
    active = false;
    wasHiddenByMenu = false;
    stepJustDoneTimer = 0;
    panel.hide();
  }

  function skip() {
    writeDone(true);
    completed = true;
    active = false;
    wasHiddenByMenu = false;
    stepJustDoneTimer = 0;
    panel.hide();
    audio?.playUi?.('close');
  }

  function reset() {
    writeDone(false);
    completed = false;
    idx = 0;
    elapsed = 0;
    stepJustDoneTimer = 0;
    stepStartHeadY = null;
  }

  function next() {
    if (!active) return;
    stepJustDoneTimer = 0;
    advanceOrFinish();
  }

  function completeStep(stepId) {
    if (!active) return false;
    const cur = stepList[idx];
    if (!cur || (stepId && cur.id !== stepId)) return false;
    triggerStepDone();
    return true;
  }

  function setSteps(newSteps = []) {
    stepList = Array.isArray(newSteps) ? newSteps.slice() : [];
    if (active) {
      if (!stepList.length) stop();
      else {
        idx = Math.min(idx, stepList.length - 1);
        rebuild();
      }
    }
  }

  function update(dt, ctx = {}) {
    if (!active || !stepList.length) {
      return { active: false, completed, stepIndex: idx, stepId: null };
    }
    const stepDt = Math.min(0.1, Math.max(0.001, dt || 0.016));
    const cam = ctx.camera || camera;
    const h = ctx.hands || hands;

    if (ctx.menuOpen) {
      if (panel.visible) {
        panel.hide();
        wasHiddenByMenu = true;
      }
      return { active: true, pausedByMenu: true, completed, stepIndex: idx, stepId: stepList[idx]?.id || null };
    }
    if (wasHiddenByMenu) {
      wasHiddenByMenu = false;
      panel.show(cam);
    }

    const panelRes = panel.interact(stepDt, { ...ctx, camera: cam, hands: h, audio });

    if (stepJustDoneTimer > 0) {
      stepJustDoneTimer -= stepDt;
      if (stepJustDoneTimer <= 0) {
        advanceOrFinish();
      }
      return { active, completed, stepIndex: idx, stepId: stepList[idx]?.id || null };
    }

    elapsed += stepDt;

    if (cam?.getWorldPosition) {
      cam.getWorldPosition(tmpHeadPos);
      if (stepStartHeadY === null) stepStartHeadY = tmpHeadPos.y;
    }
    const headMovedDown = stepStartHeadY !== null && (stepStartHeadY - tmpHeadPos.y) >= 0.20;

    let rawTrigger = false;
    let rawGrip = false;
    let rawBtnA = false;
    const sess = ctx.xrSession || renderer?.xr?.getSession?.();
    if (sess?.inputSources) {
      for (const src of sess.inputSources) {
        if (src.hand || !src.gamepad?.buttons) continue;
        if (src.gamepad.buttons[0]?.pressed) rawTrigger = true;
        if (src.gamepad.buttons[1]?.pressed) rawGrip = true;
        if (src.gamepad.buttons[4]?.pressed) rawBtnA = true;
      }
    }
    const rawPinch = Boolean(h?.left?.pinching || h?.right?.pinching);

    const anyTriggerPressed = rawTrigger && !prevTrigger;
    const anyGripPressed = rawGrip && !prevGrip;
    const anyButtonAPressed = rawBtnA && !prevBtnA;
    const anyPinch = rawPinch && !prevPinch;

    prevTrigger = rawTrigger;
    prevGrip = rawGrip;
    prevBtnA = rawBtnA;
    prevPinch = rawPinch;

    const step = stepList[idx];
    if (step && !panelRes?.hit && elapsed >= 0.45) {
      const stepCtx = {
        elapsed,
        dt: stepDt,
        anyTriggerPressed,
        anyGripPressed,
        anyButtonAPressed,
        anyPinch,
        headMovedDown,
        headY: tmpHeadPos.y,
        startHeadY: stepStartHeadY,
        hands: h,
        xrSession: sess,
        controllers: ctx.controllers
      };
      const matched =
        (typeof step.check === 'function' && step.check(stepCtx)) ||
        (typeof step.autoAdvanceSec === 'number' && elapsed >= step.autoAdvanceSec);
      if (matched) {
        triggerStepDone();
      }
    }

    return { active, completed, stepIndex: idx, stepId: stepList[idx]?.id || null };
  }

  return {
    panel,
    get isActive() { return active; },
    get isCompleted() { return completed; },
    get currentIndex() { return idx; },
    get currentStep() { return stepList[idx] || null; },
    get stepCount() { return stepList.length; },
    start,
    startIfNeeded,
    stop,
    skip,
    reset,
    next,
    completeStep,
    setSteps,
    update,
    dispose: () => panel.dispose()
  };
}

export function createUniversalVRMenu(THREE, {
  scene,
  camera,
  renderer,
  gameId = 'game',
  gameTitle = 'Juego VR',
  audio = null,
  hands = null,
  locomotion = null,
  mapLoader = null,
  onboarding = null,
  onOpen = null,
  onResume = null,
  onRestart = null,
  onMapChange = null,
  onExitToHub = null,
  extraActions = [],
  controlsHint = [],
  allowSecondaryMenuButtons = false,
  distance = 1.18,
  scale = 1.0
} = {}) {
  let activeTab = 'game';
  let isOpen = false;
  let mapsList = [];
  let mapsLoaded = false;
  const hintLines = Array.isArray(controlsHint) ? controlsHint : (controlsHint ? [String(controlsHint)] : []);

  const panel = createSpatialPanel(THREE, {
    width: 0.82 * scale,
    height: 0.56 * scale,
    pxWidth: 1200,
    pxHeight: 820,
    title: `🥽 ${gameTitle}`,
    subtitle: 'Menú Universal XR · Pellizcá, apuntá o tocá directo con el dedo',
    mode: 'lazyFollow',
    distance,
    yOffset: -0.02,
    followDeadzoneDeg: 28,
    alwaysOnTop: true,
    renderer,
    scene
  });
  panel.hide();

  // Lightweight controller pointer laser beams shown ONLY while the menu is open
  const rayMat = new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.78, depthTest: false, depthWrite: false, fog: false });
  const menuRays = [0, 1].map(() => {
    const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -1.8)]);
    const l = new THREE.Line(g, rayMat);
    l.renderOrder = 1008;
    l.frustumCulled = false;
    l.visible = false;
    if (scene) scene.add(l);
    return l;
  });
  const tmpRayO = new THREE.Vector3();
  const tmpRayQ = new THREE.Quaternion();
  const tmpRayD = new THREE.Vector3();
  const tmpRayEnd = new THREE.Vector3();

  async function ensureManifestLoaded() {
    if (mapsLoaded) return;
    mapsLoaded = true;
    try {
      if (mapLoader?.fetchSharedMapsManifest) {
        const res = await mapLoader.fetchSharedMapsManifest();
        mapsList = Array.isArray(res?.maps) ? res.maps : [];
      } else {
        const res = await fetch(`/shared/maps/manifest.json?_t=${Date.now()}`, { cache: 'no-store' });
        if (res.ok) {
          const data = await res.json();
          mapsList = Array.isArray(data?.maps) ? data.maps : [];
        }
      }
      if (isOpen && activeTab === 'maps') rebuild();
    } catch {}
  }

  async function exitToHub() {
    if (typeof onExitToHub === 'function') {
      onExitToHub();
      return;
    }
    try {
      const sess = renderer?.xr?.getSession?.();
      if (sess) await sess.end();
    } catch {}
    if (typeof window !== 'undefined') {
      window.location.href = '/';
    }
  }

  function rebuild() {
    const prefs = getXRPrefs();
    panel.clearWidgets();

    const baseTabs = [
      { id: 'game', label: '🎮 Juego' },
      { id: 'comfort', label: '🧭 Confort' },
      { id: 'audio', label: '🔊 Audio 3D' },
      { id: 'maps', label: '🗺️ Mapas' }
    ];
    if (hintLines.length > 0) baseTabs.push({ id: 'controls', label: '📖 Controles' });
    panel.addTabs({
      tabs: baseTabs,
      activeId: activeTab,
      onSelect: (t) => {
        activeTab = t;
        if (t === 'maps') ensureManifestLoaded();
        rebuild();
      }
    });

    if (activeTab === 'game') {
      const actions = [
        { id: 'resume', label: '▶ Reanudar', tone: 'primary', onClick: () => close() },
        ...(typeof onRestart === 'function' ? [{ id: 'restart', label: '🔄 Reiniciar', onClick: () => { close(); onRestart(); } }] : []),
        ...extraActions.map((a, idx) => ({
          id: a.id || `extra_${idx}`,
          label: typeof a.label === 'function' ? a.label() : a.label,
          tone: typeof a.tone === 'function' ? a.tone() : (a.tone || 'default'),
          onClick: () => {
            a.onClick?.();
            if (a.closeAfter !== false) close();
            else rebuild();
          }
        })),
        ...(onboarding && onboarding.stepCount > 0 ? [{ id: 'replay_ftue', label: '🎓 Repetir guía', onClick: () => { close(); onboarding.reset(); onboarding.start(true); } }] : []),
        { id: 'hub', label: '🏠 Volver al Hub', tone: 'danger', onClick: () => exitToHub() }
      ];
      panel.addButtonGrid(actions, 2, 60, 12);
      if (hintLines.length > 0) {
        panel.addText({
          id: 'ctrl_hdr',
          text: '📖 Controles y cómo jugar:',
          color: '#38bdf8',
          fontSize: 22,
          align: 'left',
          height: 30
        });
        for (let i = 0; i < Math.min(5, hintLines.length); i++) {
          panel.addText({
            id: `ctrl_${i}`,
            text: hintLines[i],
            color: '#e2e8f0',
            fontSize: 19,
            align: 'left',
            height: 30,
            wrap: true
          });
        }
      } else {
        panel.addText({
          text: '🖐️ Manos: Pellizco = Elegir/Disparar · Puño = Agarrar · Índice = Tocar UI · Palma izq. / Y = Menú',
          color: '#94a3b8',
          fontSize: 19,
          align: 'center',
          height: 44
        });
      }
    } else if (activeTab === 'controls') {
      panel.addText({ id: 'ch_title', text: `📖 Guía rápida · ${gameTitle}`, color: '#38bdf8', fontSize: 26, align: 'center', height: 42 });
      for (let i = 0; i < hintLines.length; i++) {
        panel.addText({ id: `ch_${i}`, text: hintLines[i], color: '#f1f5f9', fontSize: 22, align: 'left', height: 48, wrap: true });
      }
      panel.addText({
        id: 'ch_menu',
        text: allowSecondaryMenuButtons
          ? '⏸️ Pausa: Botón Y / X / B, palma izq. mirando hacia vos o botón Meta'
          : '⏸️ Pausa: Botón Y (izq.), palma izq. mirando hacia vos o botón Meta',
        color: '#facc15',
        fontSize: 20,
        align: 'center',
        height: 44,
        wrap: true
      });
    } else if (activeTab === 'comfort') {
      panel.addButtonGrid([
        {
          kind: 'cycle',
          id: 'turnMode',
          label: 'Giro',
          valueLabel: prefs.turnMode === 'snap' ? `Snap ${prefs.snapAngleDeg}°` : 'Suave',
          onNext: () => {
            if (prefs.turnMode === 'snap' && prefs.snapAngleDeg === 30) setXRPrefs({ turnMode: 'snap', snapAngleDeg: 45 });
            else if (prefs.turnMode === 'snap') setXRPrefs({ turnMode: 'smooth' });
            else setXRPrefs({ turnMode: 'snap', snapAngleDeg: 30 });
            rebuild();
          }
        },
        {
          kind: 'cycle',
          id: 'vignette',
          label: 'Viñeta',
          valueLabel: prefs.vignette === 'off' ? 'Off' : prefs.vignette === 'strong' ? 'Alta' : 'Media',
          onNext: () => {
            const next = prefs.vignette === 'off' ? 'medium' : prefs.vignette === 'medium' ? 'strong' : 'off';
            setXRPrefs({ vignette: next });
            rebuild();
          }
        },
        {
          kind: 'toggle',
          id: 'handLoco',
          label: 'Mover con manos',
          value: prefs.handLocomotion,
          onChange: (v) => { setXRPrefs({ handLocomotion: v }); rebuild(); }
        },
        {
          kind: 'toggle',
          id: 'mrOcc',
          label: 'Oclusión MR',
          value: prefs.mrOcclusion,
          onChange: (v) => { setXRPrefs({ mrOcclusion: v }); rebuild(); }
        },
        {
          kind: 'cycle',
          id: 'handedness',
          label: 'Mano dominante',
          valueLabel: prefs.handedness === 'left' ? 'Izquierda' : 'Derecha',
          onNext: () => {
            setXRPrefs({ handedness: prefs.handedness === 'left' ? 'right' : 'left' });
            rebuild();
          }
        }
      ], 2, 62, 14);
      panel.addSlider({
        id: 'moveSpeed',
        label: 'Velocidad de movimiento',
        min: 0.6,
        max: 1.6,
        value: prefs.moveSpeed,
        format: (v) => `${v.toFixed(2)}×`,
        onChange: (v) => setXRPrefs({ moveSpeed: v })
      });
      panel.addButton({
        id: 'recenter',
        label: '🎯 Recentrar posición',
        onClick: () => { locomotion?.recenter?.(camera); }
      });
    } else if (activeTab === 'audio') {
      panel.addSlider({
        id: 'masterVol',
        label: 'Volumen Maestro',
        min: 0,
        max: 1,
        value: prefs.masterVol,
        onChange: (v) => setXRPrefs({ masterVol: v })
      });
      panel.addSlider({
        id: 'sfxVol',
        label: 'Efectos (SFX)',
        min: 0,
        max: 1,
        value: prefs.sfxVol,
        onChange: (v) => setXRPrefs({ sfxVol: v })
      });
      panel.addSlider({
        id: 'reverbVol',
        label: 'Reverberación espacial',
        min: 0,
        max: 1,
        value: prefs.reverbVol,
        onChange: (v) => setXRPrefs({ reverbVol: v })
      });
      panel.addButtonGrid([
        {
          kind: 'toggle',
          id: 'hrtf',
          label: 'Audio 3D HRTF',
          value: prefs.hrtf,
          onChange: (v) => { setXRPrefs({ hrtf: v }); rebuild(); }
        },
        {
          id: 'testAudio',
          label: '🔊 Probar 3D',
          tone: 'primary',
          onClick: () => {
            if (camera) {
              const p = new THREE.Vector3(1.5, 0, -1.8).applyQuaternion(camera.quaternion).add(camera.position);
              audio?.playUi?.('confirm', p);
            }
          }
        }
      ], 2, 60, 14);
    } else if (activeTab === 'maps') {
      const currentMapId = mapLoader?.getSelectedMapFromUrlOrStorage?.() || '';
      const mapBtns = [
        {
          id: 'map_default',
          label: '🏛️ Mapa por defecto',
          tone: !currentMapId ? 'active' : 'default',
          onClick: () => {
            mapLoader?.setSelectedMapInStorage?.('');
            onMapChange?.('');
            close();
          }
        },
        ...mapsList.slice(0, 5).map((m) => ({
          id: `map_${m.id}`,
          label: `🗺️ ${m.name || m.id}`,
          tone: currentMapId === m.id ? 'active' : 'default',
          onClick: () => {
            mapLoader?.setSelectedMapInStorage?.(m.id);
            onMapChange?.(m.id);
            close();
          }
        }))
      ];
      panel.addButtonGrid(mapBtns, 2, 60, 12);
      if (mapLoader?.setVrCalibrationActive) {
        panel.addButton({
          id: 'calMap',
          label: '🧭 Calibrar escala / piso del mapa en VR',
          tone: 'primary',
          onClick: () => {
            close();
            mapLoader.setVrCalibrationActive(true, camera);
          }
        });
      }
      panel.addText({
        text: mapsList.length ? `${mapsList.length} escaneos disponibles en /shared/maps/` : 'Sin escaneos extra en /shared/maps/manifest.json',
        color: '#94a3b8',
        fontSize: 19,
        align: 'center',
        height: 36
      });
    }

    panel.draw(true);
  }

  function open() {
    isOpen = true;
    rebuild();
    panel.show(camera);
    audio?.playUi?.('open');
    onOpen?.();
  }

  function close() {
    if (!isOpen) return;
    isOpen = false;
    panel.hide();
    for (const r of menuRays) r.visible = false;
    audio?.playUi?.('close');
    onResume?.();
  }

  function toggle() {
    if (isOpen) close();
    else open();
  }

  const isBtnActive = (gp, idx) => {
    const b = gp?.buttons?.[idx];
    return Boolean(b?.pressed || (b?.value ?? 0) > 0.5);
  };

  let menuBtnLatch = false;
  function update(dt, ctx = {}) {
    const sess = ctx.xrSession || renderer?.xr?.getSession?.();
    let menuPressed = false;
    const sources = sess?.inputSources ? Array.from(sess.inputSources) : [];
    for (const src of sources) {
      if (src.hand || !src.gamepad) continue;
      const gp = src.gamepad;
      if (src.handedness === 'left' && isBtnActive(gp, 5)) menuPressed = true;
      if (isBtnActive(gp, 6) || isBtnActive(gp, 7)) menuPressed = true;
      if (allowSecondaryMenuButtons) {
        if (src.handedness === 'left' && isBtnActive(gp, 4)) menuPressed = true;
        if (src.handedness === 'right' && isBtnActive(gp, 5)) menuPressed = true;
      }
    }
    if (!menuPressed && Array.isArray(ctx.controllers)) {
      for (const c of ctx.controllers) {
        const gp = c?.userData?.inputSource?.gamepad || c?.userData?.gamepad;
        if (!gp) continue;
        const h = c.userData?.handedness;
        if (h === 'left' && isBtnActive(gp, 5)) menuPressed = true;
        if (allowSecondaryMenuButtons && ((h === 'left' && isBtnActive(gp, 4)) || (h === 'right' && isBtnActive(gp, 5)))) menuPressed = true;
      }
    }
    if (menuPressed && !menuBtnLatch) {
      menuBtnLatch = true;
      toggle();
    } else if (!menuPressed) {
      menuBtnLatch = false;
    }

    if (!isOpen) {
      for (const r of menuRays) r.visible = false;
      return { open: false, hit: false };
    }

    // Update visible laser rays for Touch controllers while menu is open
    const ctrls = Array.isArray(ctx.controllers) ? ctx.controllers : [];
    for (let i = 0; i < menuRays.length; i++) {
      const c = ctrls[i];
      const r = menuRays[i];
      const usingHandSide = c?.userData?.handedness ? hands?.isUsingHands?.(c.userData.handedness) : false;
      if (c && renderer?.xr?.isPresenting && !usingHandSide) {
        c.getWorldPosition(tmpRayO);
        c.getWorldQuaternion(tmpRayQ);
        tmpRayD.set(0, 0, -1).applyQuaternion(tmpRayQ).normalize();
        tmpRayEnd.copy(tmpRayO).addScaledVector(tmpRayD, 2.2);
        const posAttr = r.geometry.attributes.position;
        posAttr.setXYZ(0, tmpRayO.x, tmpRayO.y, tmpRayO.z);
        posAttr.setXYZ(1, tmpRayEnd.x, tmpRayEnd.y, tmpRayEnd.z);
        posAttr.needsUpdate = true;
        r.visible = true;
      } else {
        r.visible = false;
      }
    }

    const res = panel.interact(dt, { ...ctx, camera, hands, audio, xrSession: sess });
    return { open: true, hit: res.hit };
  }

  return {
    panel,
    get isOpen() { return isOpen; },
    open,
    close,
    toggle,
    rebuild,
    update,
    dispose: () => {
      for (const r of menuRays) {
        if (r.parent) r.parent.remove(r);
        r.geometry.dispose();
      }
      rayMat.dispose();
      panel.dispose();
    }
  };
}
