const PERM_STYLE_ID = 'xr-perm-styles';
const PERM_MODAL_ID = 'xr-perm-modal';

export const GAME_PERMISSION_PROFILES = Object.freeze({
  'bloques-mr': {
    title: 'Bloques MR',
    items: ['https', 'audio', 'xr-vr', 'xr-ar', 'hand-tracking']
  },
  'la-lleca': {
    title: 'La Lleca',
    items: ['https', 'audio', 'camera', 'xr-vr', 'xr-ar', 'hand-tracking']
  },
  palomas: {
    title: '¡Fuera palomas!',
    items: ['https', 'audio', 'camera', 'xr-vr', 'xr-ar', 'hand-tracking']
  },
  'ventana-roja': {
    title: 'Ventana Roja',
    items: ['https', 'audio', 'camera', 'xr-vr', 'xr-ar', 'hand-tracking']
  },
  tomates: {
    title: 'Guerra de Tomates',
    items: ['https', 'audio', 'xr-vr', 'hand-tracking']
  },
  'mira-larga': {
    title: 'Mira Larga',
    items: ['https', 'audio', 'xr-vr', 'hand-tracking']
  },
  sueno: {
    title: 'El Sueño Lúcido',
    items: ['https', 'audio', 'camera-optional', 'xr-vr', 'hand-tracking']
  }
});

let audioApproved = false;
let cameraApproved = false;
let cameraDeniedSession = false;
let lightSensorApproved = false;
let lightSensorDeniedSession = false;

function escHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => (
    c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '"' ? '&quot;' : '&#39;'
  ));
}

async function queryPermissionSafe(name) {
  if (typeof navigator === 'undefined' || !navigator.permissions?.query) return null;
  try {
    const res = await navigator.permissions.query({ name });
    return res?.state || null;
  } catch {
    return null;
  }
}

async function checkXrSupportedSafe(mode) {
  if (typeof navigator === 'undefined' || !navigator.xr?.isSessionSupported) return false;
  try {
    return await Promise.race([
      navigator.xr.isSessionSupported(mode),
      new Promise((resolve) => setTimeout(() => resolve(false), 2000))
    ]);
  } catch {
    return false;
  }
}

function getProfile(gameId, overrides) {
  const base = GAME_PERMISSION_PROFILES[gameId] || {
    title: gameId || 'Juego XR',
    items: ['https', 'audio', 'xr-vr', 'hand-tracking']
  };
  const items = Array.isArray(overrides?.items) ? overrides.items.slice() : base.items.slice();
  if (
    typeof window !== 'undefined' &&
    'AmbientLightSensor' in window &&
    items.some((id) => id === 'camera' || id === 'camera-optional') &&
    !items.includes('ambient-light')
  ) {
    items.push('ambient-light');
  }
  return { title: overrides?.title || base.title, items };
}

export async function checkGamePermissions(gameId, overrides = null) {
  const profile = getProfile(gameId, overrides);
  const results = [];
  const hasXR = typeof navigator !== 'undefined' && Boolean(navigator.xr);
  const secure = typeof window !== 'undefined' ? Boolean(window.isSecureContext) : true;

  for (const rawId of profile.items) {
    const optional = rawId.endsWith('-optional');
    const id = optional ? rawId.slice(0, -'-optional'.length) : rawId;

    if (id === 'https') {
      results.push({
        id,
        label: 'Conexión segura (HTTPS)',
        status: secure ? 'granted' : 'denied',
        optional: false,
        requestable: false,
        detail: secure
          ? 'Contexto seguro activo (necesario para WebXR y cámara).'
          : 'Abrí este juego por HTTPS o localhost; sin HTTPS el navegador bloquea VR y cámara.'
      });
      continue;
    }

    if (id === 'audio') {
      const AC = typeof window !== 'undefined' ? (window.AudioContext || window.webkitAudioContext) : null;
      if (!AC) {
        results.push({
          id,
          label: 'Audio espacial 3D',
          status: 'unsupported',
          optional: false,
          requestable: false,
          detail: 'Este navegador no expone Web Audio API.'
        });
        continue;
      }
      if (!audioApproved && typeof navigator !== 'undefined' && navigator.userActivation?.hasBeenActive) {
        // Still wait for explicit gesture check if needed; probe silently without forcing errors
        try {
          const probe = new AC();
          if (probe.state === 'running') audioApproved = true;
          probe.close?.().catch?.(() => {});
        } catch {}
      }
      results.push({
        id,
        label: 'Audio espacial 3D',
        status: audioApproved ? 'granted' : 'prompt',
        optional: false,
        requestable: true,
        detail: audioApproved
          ? 'Motor Web Audio desbloqueado y listo.'
          : 'Pendiente de desbloqueo con un toque para activar efectos y voces 3D.'
      });
      continue;
    }

    if (id === 'camera') {
      const hasMedia = typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia);
      if (!secure || !hasMedia) {
        results.push({
          id,
          label: optional ? 'Cámara / Sensor de luz (opcional)' : 'Cámara del visor / entorno',
          status: optional ? 'info' : 'denied',
          optional,
          requestable: false,
          detail: !secure
            ? 'Requiere HTTPS para acceder a las cámaras.'
            : 'Este navegador no expone getUserMedia para cámara.'
        });
        continue;
      }
      const permState = await queryPermissionSafe('camera');
      let status = 'prompt';
      if (permState === 'granted' || cameraApproved) status = 'granted';
      else if (permState === 'denied' || cameraDeniedSession) status = 'denied';
      results.push({
        id,
        label: optional ? 'Cámara para medir luz (opcional)' : 'Cámara (Cámara IA / medición de luz)',
        status,
        optional,
        requestable: status !== 'granted',
        detail:
          status === 'granted'
            ? 'Acceso a cámara concedido.'
            : status === 'denied'
              ? 'Permiso bloqueado en el navegador. Habilitalo desde el candado 🔒 de la barra de dirección.'
              : 'Todavía no aprobaste el uso de cámara para IA y análisis de luz.'
      });
      continue;
    }

    if (id === 'ambient-light') {
      const permState = await queryPermissionSafe('ambient-light-sensor');
      let status = 'prompt';
      if (permState === 'granted' || lightSensorApproved) status = 'granted';
      else if (permState === 'denied' || lightSensorDeniedSession) status = 'denied';
      results.push({
        id,
        label: 'Sensor de luz ambiental (opcional)',
        status,
        optional: true,
        requestable: status !== 'granted',
        detail:
          status === 'granted'
            ? 'Sensor de luminosidad activo.'
            : status === 'denied'
              ? 'Bloqueado en el navegador (se usa estimación horaria en su lugar).'
              : 'Opcional para leer lux del ambiente automáticamente.'
      });
      continue;
    }

    if (id === 'xr-vr' || id === 'xr-ar') {
      const isAR = id === 'xr-ar';
      const label = isAR ? 'Realidad Mixta (MR / Passthrough)' : 'Realidad Virtual (WebXR VR)';
      if (!secure || !hasXR) {
        results.push({
          id,
          label,
          status: 'info',
          optional: true,
          requestable: false,
          detail: !secure
            ? 'WebXR requiere HTTPS.'
            : 'Este dispositivo no tiene visor WebXR; podés jugar en pantalla/PC/móvil.'
        });
        continue;
      }
      const supported = await checkXrSupportedSafe(isAR ? 'immersive-ar' : 'immersive-vr');
      if (!supported) {
        results.push({
          id,
          label,
          status: 'info',
          optional: true,
          requestable: false,
          detail: isAR
            ? 'Passthrough MR no reportado por este navegador/visor (disponible en Meta Quest 3).'
            : 'Modo WebXR VR no disponible en este navegador (jugable en pantalla).'
        });
        continue;
      }
      const spatial = await queryPermissionSafe('xr-spatial-tracking');
      const status = spatial === 'denied' ? 'denied' : spatial === 'prompt' ? 'prompt' : 'granted';
      results.push({
        id,
        label,
        status,
        optional: false,
        requestable: status === 'prompt',
        detail:
          status === 'granted'
            ? `${isAR ? 'Realidad Mixta' : 'VR'} soportada y lista para iniciar.`
            : status === 'denied'
              ? 'Tracking espacial WebXR bloqueado. Desbloquealo desde el candado 🔒 de la barra de dirección.'
              : 'Listo: al entrar en XR por primera vez, Quest pedirá confirmar el acceso espacial.'
      });
      continue;
    }

    if (id === 'hand-tracking') {
      results.push({
        id,
        label: 'Hand Tracking (manos articuladas)',
        status: 'info',
        optional: true,
        requestable: false,
        detail: 'Se activa automáticamente en VR/MR si «Seguimiento de manos» está prendido en Configuración del Quest.'
      });
    }
  }

  const requiredPending = results.filter((r) => !r.optional && (r.status === 'prompt' || r.status === 'denied'));
  const deniedCount = results.filter((r) => r.status === 'denied').length;
  const pendingCount = results.filter((r) => !r.optional && r.status === 'prompt').length + results.filter((r) => !r.optional && r.status === 'denied').length;
  const requestablePending = results.filter((r) => r.requestable && (r.status === 'prompt' || r.status === 'denied')).length;

  return {
    gameId,
    title: profile.title,
    items: results,
    allOk: requiredPending.length === 0,
    deniedCount,
    pendingCount,
    requestablePending
  };
}

export async function requestSinglePermission(permId) {
  if (permId === 'audio') {
    const AC = typeof window !== 'undefined' ? (window.AudioContext || window.webkitAudioContext) : null;
    if (!AC) return false;
    try {
      const ctx = new AC();
      if (ctx.state === 'suspended') await ctx.resume();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      gain.gain.value = 0.0001;
      osc.connect(gain).connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.02);
      if (ctx.state === 'running') audioApproved = true;
      setTimeout(() => { ctx.close?.().catch?.(() => {}); }, 80);
      return audioApproved;
    } catch {
      return false;
    }
  }

  if (permId === 'camera') {
    if (!navigator.mediaDevices?.getUserMedia) return false;
    let stream = null;
    try {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 640 }, height: { ideal: 480 } }
        });
      } catch (err) {
        if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError') throw err;
        stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: true });
      }
      cameraApproved = true;
      cameraDeniedSession = false;
      return true;
    } catch (err) {
      if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError') {
        cameraDeniedSession = true;
      }
      return false;
    } finally {
      if (stream) {
        for (const t of stream.getTracks()) {
          try { t.stop(); } catch {}
        }
      }
    }
  }

  if (permId === 'ambient-light') {
    if (typeof window === 'undefined' || !('AmbientLightSensor' in window)) return false;
    try {
      const sensor = new window.AmbientLightSensor({ frequency: 1 });
      await new Promise((resolve) => {
        let settled = false;
        const finish = (ok) => {
          if (settled) return;
          settled = true;
          try { sensor.stop(); } catch {}
          if (ok) lightSensorApproved = true;
          resolve(ok);
        };
        sensor.addEventListener('reading', () => finish(true), { once: true });
        sensor.addEventListener('error', (ev) => {
          if (ev?.error?.name === 'NotAllowedError') lightSensorDeniedSession = true;
          finish(false);
        }, { once: true });
        sensor.start();
        setTimeout(() => finish(lightSensorApproved), 700);
      });
      return lightSensorApproved;
    } catch {
      return false;
    }
  }

  return false;
}

export async function requestPendingPermissions(gameId, overrides = null) {
  const before = await checkGamePermissions(gameId, overrides);
  for (const item of before.items) {
    if (!item.requestable || item.status === 'granted') continue;
    await requestSinglePermission(item.id);
  }
  return checkGamePermissions(gameId, overrides);
}

function injectPermStyles() {
  if (typeof document === 'undefined' || document.getElementById(PERM_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = PERM_STYLE_ID;
  style.textContent = `
    .xr-perm-anchor-wrap {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
      vertical-align: middle;
    }
    .xr-perm-btn {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 8px 13px;
      border-radius: 999px;
      border: 1px solid rgba(148, 163, 184, 0.45);
      background: rgba(15, 23, 42, 0.88);
      color: #f8fafc;
      font: 700 13px/1.15 system-ui, -apple-system, sans-serif;
      cursor: pointer;
      white-space: nowrap;
      transition: transform 0.12s ease, border-color 0.15s ease, background 0.15s ease;
    }
    .xr-perm-btn:hover { transform: translateY(-1px); border-color: #7dd3fc; }
    .xr-perm-btn.ok {
      border-color: rgba(74, 222, 128, 0.55);
      background: rgba(20, 83, 45, 0.72);
      color: #dcfce7;
    }
    .xr-perm-btn.warn {
      border-color: rgba(251, 191, 36, 0.7);
      background: rgba(120, 53, 15, 0.78);
      color: #fef3c7;
    }
    .xr-perm-btn.err {
      border-color: rgba(248, 113, 113, 0.75);
      background: rgba(127, 29, 29, 0.82);
      color: #fee2e2;
    }
    #${PERM_MODAL_ID} {
      position: fixed;
      inset: 0;
      z-index: 2147483000;
      display: none;
      align-items: center;
      justify-content: center;
      padding: 16px;
      background: rgba(2, 6, 23, 0.76);
      backdrop-filter: blur(8px);
      -webkit-backdrop-filter: blur(8px);
      font-family: system-ui, -apple-system, sans-serif;
      color: #f8fafc;
    }
    #${PERM_MODAL_ID}[data-open="1"] { display: flex; }
    #${PERM_MODAL_ID} .xrp-card {
      width: min(560px, 100%);
      max-height: 90vh;
      overflow-y: auto;
      border-radius: 18px;
      border: 1px solid rgba(56, 189, 248, 0.45);
      background: linear-gradient(180deg, rgba(15, 23, 42, 0.98), rgba(9, 13, 28, 0.98));
      box-shadow: 0 24px 60px rgba(0, 0, 0, 0.65);
      padding: 20px;
    }
    #${PERM_MODAL_ID} .xrp-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      margin-bottom: 12px;
    }
    #${PERM_MODAL_ID} .xrp-title {
      margin: 0;
      font-size: 19px;
      font-weight: 800;
    }
    #${PERM_MODAL_ID} .xrp-close {
      border: 1px solid rgba(148, 163, 184, 0.4);
      background: rgba(30, 41, 59, 0.85);
      color: #e2e8f0;
      border-radius: 10px;
      padding: 7px 12px;
      font-weight: 700;
      cursor: pointer;
    }
    #${PERM_MODAL_ID} .xrp-banner {
      padding: 10px 14px;
      border-radius: 12px;
      font-size: 14px;
      font-weight: 700;
      margin-bottom: 14px;
      border: 1px solid transparent;
    }
    #${PERM_MODAL_ID} .xrp-banner.ok {
      background: rgba(20, 83, 45, 0.55);
      border-color: rgba(74, 222, 128, 0.5);
      color: #bbf7d0;
    }
    #${PERM_MODAL_ID} .xrp-banner.warn {
      background: rgba(120, 53, 15, 0.55);
      border-color: rgba(251, 191, 36, 0.55);
      color: #fde68a;
    }
    #${PERM_MODAL_ID} .xrp-list {
      display: flex;
      flex-direction: column;
      gap: 9px;
      margin-bottom: 16px;
    }
    #${PERM_MODAL_ID} .xrp-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 10px 12px;
      border-radius: 12px;
      background: rgba(30, 41, 59, 0.65);
      border: 1px solid rgba(148, 163, 184, 0.22);
    }
    #${PERM_MODAL_ID} .xrp-row-main { min-width: 0; flex: 1; }
    #${PERM_MODAL_ID} .xrp-row-name { font-size: 14px; font-weight: 700; margin-bottom: 2px; }
    #${PERM_MODAL_ID} .xrp-row-desc { font-size: 12.5px; color: #cbd5e1; line-height: 1.35; }
    #${PERM_MODAL_ID} .xrp-row-actions {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-shrink: 0;
    }
    #${PERM_MODAL_ID} .xrp-pill {
      padding: 4px 10px;
      border-radius: 999px;
      font-size: 12px;
      font-weight: 800;
      white-space: nowrap;
    }
    #${PERM_MODAL_ID} .xrp-pill.granted { background: rgba(34, 197, 94, 0.22); color: #86efac; }
    #${PERM_MODAL_ID} .xrp-pill.prompt { background: rgba(245, 158, 11, 0.24); color: #fcd34d; }
    #${PERM_MODAL_ID} .xrp-pill.denied { background: rgba(239, 68, 68, 0.25); color: #fca5a5; }
    #${PERM_MODAL_ID} .xrp-pill.info { background: rgba(56, 189, 248, 0.2); color: #7dd3fc; }
    #${PERM_MODAL_ID} .xrp-pill.unsupported { background: rgba(148, 163, 184, 0.2); color: #cbd5e1; }
    #${PERM_MODAL_ID} .xrp-mini-btn {
      border: 1px solid rgba(56, 189, 248, 0.6);
      background: rgba(14, 116, 144, 0.65);
      color: #f0f9ff;
      border-radius: 9px;
      padding: 6px 10px;
      font-size: 12px;
      font-weight: 700;
      cursor: pointer;
    }
    #${PERM_MODAL_ID} .xrp-help {
      padding: 10px 12px;
      border-radius: 10px;
      background: rgba(127, 29, 29, 0.42);
      border: 1px solid rgba(248, 113, 113, 0.45);
      font-size: 12.5px;
      color: #fecaca;
      line-height: 1.4;
      margin-bottom: 14px;
    }
    #${PERM_MODAL_ID} .xrp-footer {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
      justify-content: flex-end;
    }
    #${PERM_MODAL_ID} .xrp-cta {
      border: 1px solid rgba(74, 222, 128, 0.65);
      background: linear-gradient(135deg, #16a34a, #15803d);
      color: #fff;
      border-radius: 12px;
      padding: 11px 16px;
      font-size: 14px;
      font-weight: 800;
      cursor: pointer;
    }
    #${PERM_MODAL_ID} .xrp-cta:disabled { opacity: 0.45; cursor: default; }
    #${PERM_MODAL_ID} .xrp-sec {
      border: 1px solid rgba(148, 163, 184, 0.4);
      background: rgba(30, 41, 59, 0.85);
      color: #e2e8f0;
      border-radius: 12px;
      padding: 11px 14px;
      font-size: 13.5px;
      font-weight: 700;
      cursor: pointer;
    }
  `;
  document.head.appendChild(style);
}

function getOrCreateModal() {
  let modal = document.getElementById(PERM_MODAL_ID);
  if (modal) return modal;
  modal = document.createElement('div');
  modal.id = PERM_MODAL_ID;
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-label', 'Verificación de permisos');
  modal.addEventListener('click', (e) => {
    if (e.target === modal) modal.dataset.open = '0';
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && modal.dataset.open === '1') modal.dataset.open = '0';
  });
  document.body.appendChild(modal);
  return modal;
}

const PILL_TEXT = {
  granted: '✅ Activo',
  prompt: '⚠️ Pendiente',
  denied: '⛔ Bloqueado',
  info: 'ℹ️ Auto / Info',
  unsupported: '— No disp.'
};

export function mountPermissionsButton({
  gameId,
  gameTitle = '',
  anchorSelector = 'a[href="/"]',
  anchorEl = null,
  permissions = null
} = {}) {
  if (typeof document === 'undefined') return null;
  injectPermStyles();

  const anchor = anchorEl || (anchorSelector ? document.querySelector(anchorSelector) : null);
  if (!anchor) return null;

  let wrap = anchor.parentElement;
  if (!wrap || !wrap.classList.contains('xr-perm-anchor-wrap')) {
    wrap = document.createElement('span');
    wrap.className = 'xr-perm-anchor-wrap';
    anchor.parentNode?.insertBefore(wrap, anchor);
    wrap.appendChild(anchor);
  }

  let btn = wrap.querySelector('.xr-perm-btn');
  if (!btn) {
    btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'xr-perm-btn';
    btn.textContent = '🔐 Permisos';
    btn.title = 'Verificar y aprobar permisos antes de jugar';
    wrap.appendChild(btn);
  }

  let lastReport = null;

  function applyBtnState(report) {
    lastReport = report;
    btn.classList.remove('ok', 'warn', 'err');
    if (report.allOk) {
      btn.classList.add('ok');
      btn.textContent = '✅ Permisos';
    } else if (report.deniedCount > 0) {
      btn.classList.add('err');
      btn.textContent = `⛔ Permisos (${report.pendingCount})`;
    } else {
      btn.classList.add('warn');
      btn.textContent = `⚠️ Permisos (${report.pendingCount})`;
    }
  }

  function renderModal(report) {
    const modal = getOrCreateModal();
    const hasBlocked = report.items.some((r) => r.status === 'denied');
    const needApprove = report.items.some((r) => r.requestable && r.status !== 'granted');
    const titleTxt = gameTitle || report.title;

    modal.innerHTML = `
      <div class="xrp-card">
        <div class="xrp-head">
          <h2 class="xrp-title">🔐 Permisos · ${escHtml(titleTxt)}</h2>
          <button type="button" class="xrp-close" data-xrp-close>Cerrar</button>
        </div>
        <div class="xrp-banner ${report.allOk ? 'ok' : 'warn'}">
          ${report.allOk
            ? '✅ Todos los permisos necesarios están activos.'
            : `⚠️ Hay ${report.pendingCount} permiso(s) por aprobar o habilitar antes de entrar.`}
        </div>
        <div class="xrp-list">
          ${report.items.map((it) => `
            <div class="xrp-row">
              <div class="xrp-row-main">
                <div class="xrp-row-name">${escHtml(it.label)}</div>
                <div class="xrp-row-desc">${escHtml(it.detail)}</div>
              </div>
              <div class="xrp-row-actions">
                <span class="xrp-pill ${escHtml(it.status)}">${PILL_TEXT[it.status] || it.status}</span>
                ${it.requestable && it.status === 'prompt'
                  ? `<button type="button" class="xrp-mini-btn" data-xrp-req="${escHtml(it.id)}">Aprobar</button>`
                  : ''}
              </div>
            </div>
          `).join('')}
        </div>
        ${hasBlocked ? `
          <div class="xrp-help">
            <b>Cómo desbloquear en Meta Quest Browser / Chrome:</b><br>
            Tocá el ícono de candado 🔒 (o ajustes) junto a la dirección web → <b>Permisos del sitio</b> → cambiá a <b>Permitir</b> (Cámara / WebXR / Sensores) y recargá la página.
          </div>
        ` : ''}
        <div class="xrp-footer">
          <button type="button" class="xrp-sec" data-xrp-recheck>🔄 Volver a verificar</button>
          ${needApprove
            ? `<button type="button" class="xrp-cta" data-xrp-approve-all>✅ Aprobar permisos pendientes</button>`
            : `<button type="button" class="xrp-cta" data-xrp-close>▶ Listo para jugar</button>`}
        </div>
      </div>
    `;

    modal.querySelectorAll('[data-xrp-close]').forEach((el) => {
      el.addEventListener('click', () => { modal.dataset.open = '0'; });
    });
    modal.querySelectorAll('[data-xrp-req]').forEach((el) => {
      el.addEventListener('click', async () => {
        el.disabled = true;
        await requestSinglePermission(el.dataset.xrpReq);
        const next = await refresh();
        renderModal(next);
      });
    });
    modal.querySelector('[data-xrp-recheck]')?.addEventListener('click', async () => {
      const next = await refresh();
      renderModal(next);
    });
    modal.querySelector('[data-xrp-approve-all]')?.addEventListener('click', async (e) => {
      e.currentTarget.disabled = true;
      const next = await requestPendingPermissions(gameId, permissions);
      applyBtnState(next);
      renderModal(next);
    });
  }

  async function refresh() {
    const rep = await checkGamePermissions(gameId, permissions);
    applyBtnState(rep);
    return rep;
  }

  btn.onclick = async () => {
    const rep = await refresh();
    const modal = getOrCreateModal();
    renderModal(rep);
    modal.dataset.open = '1';
  };

  refresh().catch(() => {});

  return {
    button: btn,
    refresh,
    open: async () => {
      const rep = lastReport || await refresh();
      const modal = getOrCreateModal();
      renderModal(rep);
      modal.dataset.open = '1';
    }
  };
}
