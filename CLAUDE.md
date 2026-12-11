# CLAUDE.md — `mdp0223.github.io` (Hub WebXR + Juegos Standalone + Capa `/shared/`)

Este repositorio es el **Hub central (`https://mdp0223.github.io/`)**, aloja los juegos standalone `tomates/` (*Guerra de Tomates*) y `mira-larga/` (*Mira Larga*), y distribuye la **capa compartida `/shared/`** consumida por todos los juegos de la organización `mdp0223` (`la-lleca`, `palomas`, `ventana-roja`, `bloques-mr`, `sueno`).

## Estructura y módulos compartidos (`/shared/`)
- **`index.html` + `links.json`:** índice principal del Hub, selector de mapas escaneados, toggle **🧪 Emular Quest 3 en PC (IWER)** (`?emulate=1`), QR para Quest 3 y pestaña **Links VR / XR**.
- **`shared/xr-kit.js` (`createSharedXRExperience`):** fachada unificada compatible con Three.js `r149`–`r187` que coordina:
  - `shared/xr-hands.js` (`createHandTrackingSystem`): manos articuladas (`InstancedMesh`, <= 3 draw calls/mano), detección automática mano vs. control, pinch/puño/pistolita/palma-arriba y velocidad de lanzamiento.
  - `shared/xr-ui.js`: paneles espaciales (*lazy-follow* / muñeca / fijos), Menú Universal (`Juego` / `Confort` / `Audio 3D` / `Mapas` + botón `🎓 Repetir guía`) y flujo FTUE interactivo (`createOnboardingFlow`).
  - `shared/xr-comfort.js`: giro *snap/smooth* solo yaw, locomoción, viñeta periférica, negociación `90/72/120 Hz` y foveación.
  - `shared/xr-audio.js` (`createSpatialAudioEngine`): WebAudio 3D HRTF + convolver por entorno.
  - `shared/xr-mr.js` (`createMRRealismManager`): `light-estimation`, planos *shadow-catcher* y oclusión por profundidad.
  - `shared/xr-permissions.js` (`mountGamePermissionsButton`): botón y verificador de permisos previos a VR/MR/cámara.
  - `shared/map-loader.js`: cargador universal de mapas escaneados (`/shared/maps/manifest.json`) para `.glb` y *Gaussian Splats*.
  - `shared/iwer-loader.js`: cargador liviano de **IWER** (`?emulate=1`) compartido en GitHub Pages (`esm.sh`) y compatible con el bundle offline del Hub local (`/shared/vendor/iwer-dev.js`).
- **Juegos standalone en este repo:** `tomates/index.html` y `mira-larga/index.html` (sin paso de compilación; se sirven directo).

## Dirección de arte y presupuesto Meta Quest 3 (obligatorio)
- **Estilo visual:** «Dibujito Detallado» / *Stylized-PBR Pro* (ilustrado limpio, alto contraste, `ACESFilmicToneMapping`, `SRGBColorSpace`, IBL/HDRI donde aporte lectura en armas/ópticas).
- **Presupuesto Quest 3:** mantener **< 120 draw calls** objetivo (tope **200**), máximo **1 `DirectionalLight`** con sombras `1024×1024`, sin `EffectComposer`, usar `mergeGeometries` e `InstancedMesh`, y `renderer.xr.setFoveation(1)`.
- **No duplicar lógica:** cualquier mejora transversal de manos, UI espacial, FTUE, audio, confort, permisos o IWER debe vivir en `shared/`, no reescribirse por juego. (Si editás `vr-repos/shared/`, mantené paridad con `mdp0223.github.io/shared/`).

## Pruebas en PC (sin visor) y verificación Meta Quest
- **IWER en navegador PC:** abrí el Hub (local o `https://mdp0223.github.io/`) y activá **🧪 Emular Quest 3 en PC (IWER)**, o entrá directo con `?emulate=1` (`tomates/?emulate=1`, `mira-larga/?emulate=1`). No agregues `?emulate=1` a los enlaces QR/Meta Quest.
- **MCP `metavr`:** este repo incluye `.mcp.json`. Antes de afirmar APIs de WebXR/Horizon OS o permisos de Quest, verificá con `metavr` (docs oficiales, logs ADB y traces Perfetto si conectás un Quest 3 por USB/Wi-Fi).

## Flujo Git colaborativo (`mdp0223`)
- Antes de editar: `git fetch origin && git pull --rebase`.
- Probá en navegador (con `?emulate=1` y sin `?emulate=1`) verificando `0` errores de consola antes de hacer `git push origin main`.
