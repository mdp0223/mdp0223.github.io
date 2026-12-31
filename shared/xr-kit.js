export * from './xr-comfort.js';
export * from './xr-audio.js';
export * from './xr-hands.js';
export * from './xr-ui.js';
export * from './xr-mr.js';
export * from './xr-permissions.js';

import { configureQuestRenderer, negotiateQuestFrameRate, buildXRSessionInit, createComfortVignette, createLocomotionController, getXRPrefs, setXRPrefs } from './xr-comfort.js';
import { createSpatialAudioEngine } from './xr-audio.js';
import { createHandTrackingSystem } from './xr-hands.js';
import { createToastNotifier, createUniversalVRMenu, createOnboardingFlow } from './xr-ui.js';
import { createMRRealismManager } from './xr-mr.js';

export function createSharedXRExperience(THREE, {
  renderer,
  scene,
  camera,
  playerRig = null,
  gameId = 'game',
  gameTitle = 'Juego VR',
  environment = 'street',
  handTheme = 'cyan',
  showHandRays = true,
  directionalLight = null,
  hemisphereLight = null,
  floorY = 0,
  enableLocomotion = true,
  moveSpeed = 3.2,
  mapLoader = null,
  onboardingSteps = [],
  onboardingVersion = 1,
  autoStartOnboarding = true,
  extraMenuActions = [],
  controlsHint = [],
  allowSecondaryMenuButtons = false,
  menuDistance = 1.18,
  menuScale = 1.0,
  toastDistance = 1.25,
  toastYOffset = -0.24,
  toastScale = 1.0,
  onMenuOpen = null,
  onMenuClose = null,
  onAutoPause = null,
  onAutoResume = null,
  onRecenter = null,
  onRestart = null,
  onMapChange = null,
  onExitToHub = null
} = {}) {
  const audio = createSpatialAudioEngine(THREE, { environment });
  const vignette = createComfortVignette(THREE, camera);

  let menu = null;
  const hands = createHandTrackingSystem(THREE, renderer, scene, {
    playerRig,
    theme: handTheme,
    showRays: showHandRays,
    showPalmMenu: true,
    onMenuGesture: () => menu?.toggle()
  });

  const locomotion = enableLocomotion
    ? createLocomotionController(THREE, {
        playerRig: playerRig || camera,
        camera,
        moveSpeed,
        vignette,
        canMove: () => !menu?.isOpen
      })
    : {
        update: (_s, dt) => { vignette.update(dt, 0); return { moving: false, turning: false, motion01: 0 }; },
        recenter: (cam) => {
          if (typeof onRecenter === 'function') {
            onRecenter(cam || camera);
          } else if (playerRig && (cam || camera)) {
            playerRig.position.x = -(cam || camera).position.x;
          }
        },
        dispose: () => {}
      };

  const mr = createMRRealismManager(THREE, renderer, scene, {
    directionalLight,
    hemisphereLight,
    floorY
  });

  const toast = createToastNotifier(THREE, {
    scene,
    camera,
    renderer,
    distance: toastDistance,
    yOffset: toastYOffset,
    scale: toastScale
  });

  const onboarding = createOnboardingFlow(THREE, {
    scene,
    camera,
    renderer,
    audio,
    hands,
    toast,
    gameId,
    gameTitle,
    version: onboardingVersion,
    steps: onboardingSteps
  });

  menu = createUniversalVRMenu(THREE, {
    scene,
    camera,
    renderer,
    gameId,
    gameTitle,
    audio,
    hands,
    locomotion,
    mapLoader,
    onboarding,
    extraActions: extraMenuActions,
    controlsHint,
    allowSecondaryMenuButtons,
    distance: menuDistance,
    scale: menuScale,
    onOpen: () => onMenuOpen?.(),
    onResume: () => onMenuClose?.(),
    onRestart,
    onMapChange,
    onExitToHub
  });

  let activeSession = null;
  let systemPaused = false;
  let visibilityHandler = null;

  function triggerAutoPause(reason = 'visible-blurred') {
    if (systemPaused) return;
    systemPaused = true;
    try { audio.context?.suspend?.(); } catch {}
    if (activeSession && !menu.isOpen) menu.open();
    onAutoPause?.(reason);
  }

  function triggerAutoResume() {
    if (!systemPaused) return;
    systemPaused = false;
    try { audio.context?.resume?.(); } catch {}
    onAutoResume?.();
  }

  const docVisibilityHandler = () => {
    if (typeof document === 'undefined') return;
    if (document.hidden) {
      triggerAutoPause('document-hidden');
    } else if (!activeSession) {
      triggerAutoResume();
    }
  };
  const winBlurHandler = () => {
    if (typeof document === 'undefined') return;
    if (!activeSession && !document.hidden) {
      triggerAutoPause('window-blur');
    }
  };
  const winFocusHandler = () => {
    if (typeof document === 'undefined') return;
    if (!activeSession && !document.hidden && systemPaused) {
      triggerAutoResume();
    }
  };
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', docVisibilityHandler);
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('blur', winBlurHandler);
    window.addEventListener('focus', winFocusHandler);
  }

  async function onSessionStart(xrSession, isAR = false) {
    if (activeSession && visibilityHandler) {
      try { activeSession.removeEventListener('visibilitychange', visibilityHandler); } catch {}
    }
    activeSession = xrSession;
    systemPaused = false;
    visibilityHandler = () => {
      if (!activeSession) return;
      const st = activeSession.visibilityState;
      if (st && st !== 'visible') {
        triggerAutoPause(st);
      } else {
        triggerAutoResume();
      }
    };
    try { xrSession.addEventListener('visibilitychange', visibilityHandler); } catch {}

    configureQuestRenderer(renderer, THREE, { foveation: 1.0 });
    negotiateQuestFrameRate(xrSession);
    audio.unlock();
    await mr.onSessionStart(xrSession, isAR);
    if (autoStartOnboarding && onboarding.stepCount > 0) {
      onboarding.startIfNeeded();
    }
  }

  function onSessionEnd() {
    if (activeSession && visibilityHandler) {
      try { activeSession.removeEventListener('visibilitychange', visibilityHandler); } catch {}
    }
    visibilityHandler = null;
    activeSession = null;
    systemPaused = false;
    if (menu.isOpen) menu.close();
    onboarding.stop();
    mr.onSessionEnd();
  }

  function update(xrFrame, referenceSpace, dt, controllers = []) {
    const stepDt = Math.min(0.1, Math.max(0.001, dt || 0.016));
    audio.syncListener(camera);
    const sess = activeSession || renderer?.xr?.getSession?.() || null;

    if (sess && sess.visibilityState && sess.visibilityState !== 'visible') {
      triggerAutoPause(sess.visibilityState);
    } else if (sess && sess.visibilityState === 'visible' && systemPaused) {
      triggerAutoResume();
    }

    hands.update(xrFrame, referenceSpace, stepDt, camera);
    const mrEstimate = mr.update(xrFrame, referenceSpace, stepDt);
    const menuState = menu.update(stepDt, { controllers, xrSession: sess });
    const onboardingState = onboarding.update(stepDt, { camera, hands, controllers, xrSession: sess, menuOpen: menu.isOpen });
    const locoState = systemPaused
      ? { moving: false, turning: false, motion01: 0 }
      : locomotion.update(sess, stepDt, hands);
    toast.update(stepDt);

    return { hands, mrEstimate, menuState, onboardingState, locoState, systemPaused, paused: systemPaused || menu.isOpen };
  }

  return {
    audio,
    hands,
    vignette,
    locomotion,
    mr,
    toast,
    menu,
    onboarding,
    get isSystemPaused() { return systemPaused; },
    getXRPrefs,
    setXRPrefs,
    buildXRSessionInit,
    onSessionStart,
    onSessionEnd,
    update,
    dispose() {
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', docVisibilityHandler);
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('blur', winBlurHandler);
        window.removeEventListener('focus', winFocusHandler);
      }
      if (activeSession && visibilityHandler) {
        try { activeSession.removeEventListener('visibilitychange', visibilityHandler); } catch {}
      }
      onboarding.dispose();
      menu.dispose();
      toast.dispose();
      mr.dispose();
      locomotion.dispose();
      hands.dispose();
      vignette.dispose();
      audio.dispose();
    }
  };
}
