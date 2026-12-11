let bootPromise = null;

export async function ensureIwer({ forceInstall = true } = {}) {
  if (typeof window === 'undefined') return null;
  if (window.__vrHubIwerInitialized || window.xrdevice) {
    return window.xrdevice || null;
  }
  if (bootPromise) return bootPromise;

  bootPromise = (async () => {
    // 1) Prefer local Hub offline bundle when available (/shared/vendor/iwer-dev.js)
    try {
      await import(/* @vite-ignore */ '/shared/vendor/iwer-dev.js');
      if (window.xrdevice || window.__vrHubIwerInitialized) {
        return window.xrdevice || true;
      }
    } catch {
      // Running on GitHub Pages or standalone Vite dev without local-hub bundle
    }

    // 2) Fallback: lightweight ESM load from esm.sh (works on mdp0223.github.io and collaborator PCs)
    const { XRDevice, metaQuest3 } = await import(/* @vite-ignore */ 'https://esm.sh/iwer@2.9.2');
    const xrDevice = new XRDevice(metaQuest3);
    if (!forceInstall && xrDevice.isNativeXRAvailable()) {
      return null;
    }

    window.__vrHubIwerInitialized = true;
    xrDevice.installRuntime({ forceInstall });
    xrDevice.fovy = (75 / 180) * Math.PI;
    xrDevice.ipd = 0;

    if (xrDevice.controllers?.right) {
      xrDevice.controllers.right.position.set(0.18, 1.38, -0.38);
    }
    if (xrDevice.controllers?.left) {
      xrDevice.controllers.left.position.set(-0.18, 1.38, -0.38);
    }

    window.xrdevice = xrDevice;

    // Load SEM and DevUI non-blockingly so navigator.xr is ready right away
    import(/* @vite-ignore */ 'https://esm.sh/@iwer/sem@2.9.2')
      .then(({ SyntheticEnvironmentModule }) => {
        xrDevice.installSEM(SyntheticEnvironmentModule);
        const sem = xrDevice.sem;
        if (sem && typeof sem.loadDefaultEnvironment === 'function') {
          const envs = Array.isArray(sem.environments) ? sem.environments : [];
          const preferred =
            envs.find((id) => id === 'living_room') ||
            envs.find((id) => id === 'sunlit_living_room') ||
            envs[0];
          if (preferred) {
            sem.loadDefaultEnvironment(preferred).catch(() => {});
          }
        }
      })
      .catch((err) => {
        console.warn('[IWER SEM] No se pudo iniciar el entorno sintético:', err);
      });

    import(/* @vite-ignore */ 'https://esm.sh/@iwer/devui@2.9.2')
      .then(({ DevUI }) => {
        const mountDevUI = () => {
          try {
            xrDevice.installDevUI(DevUI);
          } catch (err) {
            console.warn('[IWER DevUI] Error iniciando DevUI:', err);
          }
        };
        if (document.body) {
          mountDevUI();
        } else {
          window.addEventListener('DOMContentLoaded', mountDevUI, { once: true });
        }
      })
      .catch((err) => {
        console.warn('[IWER DevUI] No se pudo cargar DevUI:', err);
      });

    console.info('[VR Hub] Emulador IWER (Meta Quest 3) activo en PC (shared loader).');
    return xrDevice;
  })().catch((err) => {
    bootPromise = null;
    throw err;
  });

  return bootPromise;
}

if (typeof window !== 'undefined' && /[?&](emulate|iwer)=1\b/i.test(window.location.search)) {
  ensureIwer({ forceInstall: true }).catch((err) => {
    console.warn('[VR Hub] No se pudo iniciar IWER:', err);
  });
}
