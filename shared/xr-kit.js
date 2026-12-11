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
  onMenuOpen = null,
  onMenuClose = null,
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
    : { update: (_s, dt) => { vignette.update(dt, 0); return { moving: false, turning: false, motion01: 0 }; }, recenter: () => {}, dispose: () => {} };

  const mr = createMRRealismManager(THREE, renderer, scene, {
    directionalLight,
    hemisphereLight,
    floorY
  });

  const toast = createToastNotifier(THREE, { scene, camera, renderer });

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
    onResume: () => onMenuClose?.(),
    onRestart,
    onMapChange,
    onExitToHub
  });

  const origOpen = menu.open;
  menu.open = () => {
    origOpen();
    onMenuOpen?.();
  };

  let activeSession = null;

  async function onSessionStart(xrSession, isAR = false) {
    activeSession = xrSession;
    configureQuestRenderer(renderer, THREE, { foveation: 1.0 });
    negotiateQuestFrameRate(xrSession);
    audio.unlock();
    await mr.onSessionStart(xrSession, isAR);
    if (autoStartOnboarding && onboarding.stepCount > 0) {
      onboarding.startIfNeeded();
    }
  }

  function onSessionEnd() {
    activeSession = null;
    if (menu.isOpen) menu.close();
    onboarding.stop();
    mr.onSessionEnd();
  }

  function update(xrFrame, referenceSpace, dt, controllers = []) {
    const stepDt = Math.min(0.1, Math.max(0.001, dt || 0.016));
    audio.syncListener(camera);
    const sess = activeSession || renderer?.xr?.getSession?.() || null;

    hands.update(xrFrame, referenceSpace, stepDt, camera);
    const mrEstimate = mr.update(xrFrame, referenceSpace, stepDt);
    const menuState = menu.update(stepDt, { controllers, xrSession: sess });
    const onboardingState = onboarding.update(stepDt, { camera, hands, controllers, xrSession: sess, menuOpen: menu.isOpen });
    const locoState = locomotion.update(sess, stepDt, hands);
    toast.update(stepDt);

    return { hands, mrEstimate, menuState, onboardingState, locoState };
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
    getXRPrefs,
    setXRPrefs,
    buildXRSessionInit,
    onSessionStart,
    onSessionEnd,
    update,
    dispose() {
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
