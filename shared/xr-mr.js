import { getXRPrefs } from './xr-comfort.js';

export function createMRRealismManager(THREE, renderer, scene, {
  directionalLight = null,
  hemisphereLight = null,
  floorY = 0,
  enableDepthOcclusion = true,
  enableShadowCatcher = true,
  shadowOpacity = 0.42
} = {}) {
  let lightProbe = null;
  let isArActive = false;
  let prefs = getXRPrefs();

  // Shadow-catcher floor + detected horizontal planes
  const catcherGroup = new THREE.Group();
  catcherGroup.name = 'XRMRShadowCatchers';
  catcherGroup.visible = false;
  scene.add(catcherGroup);

  const catcherMat = new THREE.ShadowMaterial({
    opacity: shadowOpacity,
    transparent: true
  });
  const fallbackFloorGeo = new THREE.PlaneGeometry(18, 18);
  fallbackFloorGeo.rotateX(-Math.PI / 2);
  const fallbackFloorMesh = new THREE.Mesh(fallbackFloorGeo, catcherMat);
  fallbackFloorMesh.position.y = floorY;
  fallbackFloorMesh.receiveShadow = true;
  catcherGroup.add(fallbackFloorMesh);

  const planeCatchers = new Map();
  let planePollTimer = 0;

  // Depth-sensing texture & uniforms
  let depthTex = null;
  let depthDataArr = null;
  let depthW = 0;
  let depthH = 0;
  let depthPausedByWatchdog = false;
  let depthMsEma = 0;
  let depthOverBudgetStreak = 0;

  const depthUniforms = {
    uDepthTex: { value: null },
    uDepthEnabled: { value: 0 },
    uRawValueToMeters: { value: 0.001 },
    uDepthResolution: { value: new THREE.Vector2(1, 1) },
    uDepthViewportScale: { value: new THREE.Vector2(1, 1) }
  };

  const patchedMaterials = new WeakSet();
  const tmpVec = new THREE.Vector3();
  const tmpColor = new THREE.Color();
  const targetDirPos = new THREE.Vector3();
  const targetDirColor = new THREE.Color();
  const targetSkyColor = new THREE.Color();
  const targetGroundColor = new THREE.Color();
  const lastEstimate = {
    active: false,
    luxApprox: 1.0,
    direction: new THREE.Vector3(0.4, 0.85, 0.35).normalize(),
    color: new THREE.Color(0xffffff)
  };

  function clearPlaneCatchers() {
    for (const mesh of planeCatchers.values()) {
      catcherGroup.remove(mesh);
      mesh.geometry?.dispose?.();
    }
    planeCatchers.clear();
  }

  function syncPlaneCatchers(xrFrame, referenceSpace) {
    if (!enableShadowCatcher || !xrFrame?.detectedPlanes || !referenceSpace) return;
    const seen = new Set();
    let hasFloorPlane = false;

    for (const plane of xrFrame.detectedPlanes) {
      if (plane.orientation !== 'horizontal' || !plane.polygon || plane.polygon.length < 3) continue;
      seen.add(plane);
      const pose = xrFrame.getPose(plane.planeSpace, referenceSpace);
      if (!pose) continue;

      let mesh = planeCatchers.get(plane);
      const polyCount = plane.polygon.length;
      if (!mesh || mesh.userData.polyCount !== polyCount || mesh.userData.lastChanged !== plane.lastChangedTime) {
        if (mesh) {
          catcherGroup.remove(mesh);
          mesh.geometry?.dispose?.();
        }
        const shape = new THREE.Shape();
        for (let i = 0; i < polyCount; i++) {
          const pt = plane.polygon[i];
          if (i === 0) shape.moveTo(pt.x, -pt.z);
          else shape.lineTo(pt.x, -pt.z);
        }
        shape.closePath();
        const geo = new THREE.ShapeGeometry(shape);
        geo.rotateX(-Math.PI / 2);
        mesh = new THREE.Mesh(geo, catcherMat);
        mesh.receiveShadow = true;
        mesh.userData = { polyCount, lastChanged: plane.lastChangedTime };
        catcherGroup.add(mesh);
        planeCatchers.set(plane, mesh);
      }

      const p = pose.transform.position;
      const q = pose.transform.orientation;
      mesh.position.set(p.x, p.y, p.z);
      mesh.quaternion.set(q.x, q.y, q.z, q.w);
      if (Math.abs(p.y - floorY) < 0.35) hasFloorPlane = true;
    }

    for (const [plane, mesh] of planeCatchers.entries()) {
      if (!seen.has(plane)) {
        catcherGroup.remove(mesh);
        mesh.geometry?.dispose?.();
        planeCatchers.delete(plane);
      }
    }

    fallbackFloorMesh.visible = !hasFloorPlane;
  }

  function updateDepthTexture(xrFrame, referenceSpace) {
    prefs = getXRPrefs();
    if (!enableDepthOcclusion || !prefs.mrOcclusion || depthPausedByWatchdog || !xrFrame || !referenceSpace) {
      depthUniforms.uDepthEnabled.value = 0;
      return false;
    }
    if (typeof xrFrame.getViewerPose !== 'function' || typeof xrFrame.getDepthInformation !== 'function') {
      depthUniforms.uDepthEnabled.value = 0;
      return false;
    }

    const t0 = performance.now();
    try {
      const viewerPose = xrFrame.getViewerPose(referenceSpace);
      const view = viewerPose?.views?.[0];
      if (!view) {
        depthUniforms.uDepthEnabled.value = 0;
        return false;
      }
      const depthInfo = xrFrame.getDepthInformation(view);
      if (!depthInfo || !depthInfo.data) {
        depthUniforms.uDepthEnabled.value = 0;
        return false;
      }

      const w = depthInfo.width;
      const h = depthInfo.height;
      const rawBytes = new Uint8Array(depthInfo.data);
      const needed = w * h * 4;
      if (!depthTex || depthW !== w || depthH !== h) {
        depthTex?.dispose?.();
        depthW = w;
        depthH = h;
        depthDataArr = new Uint8Array(needed);
        depthTex = new THREE.DataTexture(depthDataArr, w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
        depthTex.minFilter = THREE.LinearFilter;
        depthTex.magFilter = THREE.LinearFilter;
        depthTex.generateMipmaps = false;
        depthUniforms.uDepthTex.value = depthTex;
        depthUniforms.uDepthResolution.value.set(w, h);
      }

      // Convert luminance-alpha (16-bit LE) or float32 into RG normalized bytes for WebGL2 sampling
      if (rawBytes.byteLength >= w * h * 2 && rawBytes.byteLength < w * h * 4) {
        for (let i = 0, p = 0; i < w * h; i++, p += 4) {
          depthDataArr[p] = rawBytes[i * 2];
          depthDataArr[p + 1] = rawBytes[i * 2 + 1];
          depthDataArr[p + 2] = 0;
          depthDataArr[p + 3] = 255;
        }
      } else if (rawBytes.byteLength >= w * h * 4) {
        // float32 meters -> encode normalized 0..10m into RG
        const f32 = new Float32Array(depthInfo.data);
        const invScale = 1 / Math.max(1e-5, depthInfo.rawValueToMeters || 0.001);
        for (let i = 0, p = 0; i < w * h; i++, p += 4) {
          const raw16 = Math.min(65535, Math.max(0, Math.round(f32[i] * invScale)));
          depthDataArr[p] = raw16 & 0xff;
          depthDataArr[p + 1] = (raw16 >> 8) & 0xff;
          depthDataArr[p + 2] = 0;
          depthDataArr[p + 3] = 255;
        }
      }

      depthTex.needsUpdate = true;
      depthUniforms.uRawValueToMeters.value = depthInfo.rawValueToMeters || 0.001;
      depthUniforms.uDepthEnabled.value = 1;

      const costMs = performance.now() - t0;
      depthMsEma = depthMsEma ? depthMsEma * 0.85 + costMs * 0.15 : costMs;
      if (depthMsEma > 13.0) {
        depthOverBudgetStreak++;
        if (depthOverBudgetStreak > 12) {
          depthPausedByWatchdog = true;
          depthUniforms.uDepthEnabled.value = 0;
        }
      } else {
        depthOverBudgetStreak = 0;
      }
      return true;
    } catch {
      depthUniforms.uDepthEnabled.value = 0;
      return false;
    }
  }

  return {
    catcherGroup,
    depthUniforms,
    get lastEstimate() { return lastEstimate; },
    async onSessionStart(xrSession, isAR = false) {
      isArActive = Boolean(isAR);
      lightProbe = null;
      depthPausedByWatchdog = false;
      depthOverBudgetStreak = 0;
      catcherGroup.visible = isArActive && enableShadowCatcher;
      if (isArActive && xrSession && typeof xrSession.requestLightProbe === 'function') {
        try {
          lightProbe = await xrSession.requestLightProbe({ reflectionFormat: 'srgba8' });
        } catch {
          lightProbe = null;
        }
      }
    },
    onSessionEnd() {
      isArActive = false;
      lightProbe = null;
      catcherGroup.visible = false;
      depthUniforms.uDepthEnabled.value = 0;
      clearPlaneCatchers();
    },
    setFloorY(y) {
      fallbackFloorMesh.position.y = y;
    },
    applyDepthOcclusion(material) {
      if (!material || patchedMaterials.has(material) || !enableDepthOcclusion) return material;
      patchedMaterials.add(material);
      const prevCompile = material.onBeforeCompile;
      material.onBeforeCompile = (shader, glRenderer) => {
        if (typeof prevCompile === 'function') prevCompile(shader, glRenderer);
        shader.uniforms.uDepthTex = depthUniforms.uDepthTex;
        shader.uniforms.uDepthEnabled = depthUniforms.uDepthEnabled;
        shader.uniforms.uRawValueToMeters = depthUniforms.uRawValueToMeters;
        shader.uniforms.uDepthResolution = depthUniforms.uDepthResolution;

        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nvarying vec4 vMrClipPos;\nvarying float vMrViewDepth;')
          .replace(
            '#include <project_vertex>',
            '#include <project_vertex>\nvMrClipPos = gl_Position;\nvMrViewDepth = -mvPosition.z;'
          );

        shader.fragmentShader = shader.fragmentShader
          .replace(
            '#include <common>',
            `#include <common>
            uniform sampler2D uDepthTex;
            uniform float uDepthEnabled;
            uniform float uRawValueToMeters;
            varying vec4 vMrClipPos;
            varying float vMrViewDepth;`
          )
          .replace(
            '#include <dithering_fragment>',
            `#include <dithering_fragment>
            if (uDepthEnabled > 0.5 && vMrClipPos.w > 0.001) {
              vec2 dUv = (vMrClipPos.xy / vMrClipPos.w) * 0.5 + 0.5;
              if (dUv.x >= 0.0 && dUv.x <= 1.0 && dUv.y >= 0.0 && dUv.y <= 1.0) {
                vec4 dSample = texture2D(uDepthTex, vec2(dUv.x, 1.0 - dUv.y));
                float raw16 = dSample.r * 255.0 + dSample.g * 65280.0;
                float realMeters = raw16 * uRawValueToMeters;
                if (realMeters > 0.18 && realMeters + 0.04 < vMrViewDepth) {
                  discard;
                }
              }
            }`
          );
      };
      material.needsUpdate = true;
      return material;
    },
    update(xrFrame, referenceSpace, dt = 0.016) {
      if (!isArActive || !xrFrame) return lastEstimate;
      const stepDt = Math.min(0.1, Math.max(0.001, dt));
      const lerpAmt = Math.min(1, stepDt * 4.5);

      // 1. Light Estimation -> directionalLight + hemisphereLight
      if (lightProbe && typeof xrFrame.getLightEstimate === 'function') {
        try {
          const est = xrFrame.getLightEstimate(lightProbe);
          if (est) {
            lastEstimate.active = true;
            if (est.primaryLightDirection) {
              tmpVec.set(
                est.primaryLightDirection.x,
                Math.max(0.25, est.primaryLightDirection.y),
                est.primaryLightDirection.z
              ).normalize();
              lastEstimate.direction.lerp(tmpVec, lerpAmt).normalize();
              if (directionalLight) {
                targetDirPos.copy(lastEstimate.direction).multiplyScalar(15);
                directionalLight.position.lerp(targetDirPos, lerpAmt);
              }
            }
            if (est.primaryLightIntensity) {
              const r = est.primaryLightIntensity.x ?? 1;
              const g = est.primaryLightIntensity.y ?? 1;
              const b = est.primaryLightIntensity.z ?? 1;
              const lum = Math.max(0.05, 0.2126 * r + 0.7152 * g + 0.0722 * b);
              lastEstimate.luxApprox = Math.min(2.2, Math.max(0.45, lum));
              targetDirColor.setRGB(
                Math.min(1.5, Math.max(0.3, r / lum)),
                Math.min(1.5, Math.max(0.3, g / lum)),
                Math.min(1.5, Math.max(0.3, b / lum))
              );
              lastEstimate.color.lerp(targetDirColor, lerpAmt);
              if (directionalLight) {
                directionalLight.color.lerp(lastEstimate.color, lerpAmt);
                directionalLight.intensity += (lastEstimate.luxApprox * 1.35 - directionalLight.intensity) * lerpAmt;
              }
            }
            if (est.sphericalHarmonicsCoefficients && hemisphereLight) {
              const sh = est.sphericalHarmonicsCoefficients;
              // L0 + L1y approximate sky vs ground ambient
              const sr = Math.min(1.2, Math.max(0.15, (sh[0] || 0.5) + (sh[3] || 0) * 0.5));
              const sg = Math.min(1.2, Math.max(0.15, (sh[1] || 0.5) + (sh[4] || 0) * 0.5));
              const sb = Math.min(1.2, Math.max(0.15, (sh[2] || 0.5) + (sh[5] || 0) * 0.5));
              const gr = Math.min(1.0, Math.max(0.1, (sh[0] || 0.35) - (sh[3] || 0) * 0.4));
              const gg = Math.min(1.0, Math.max(0.1, (sh[1] || 0.35) - (sh[4] || 0) * 0.4));
              const gb = Math.min(1.0, Math.max(0.1, (sh[2] || 0.35) - (sh[5] || 0) * 0.4));
              targetSkyColor.setRGB(sr, sg, sb);
              targetGroundColor.setRGB(gr, gg, gb);
              hemisphereLight.color.lerp(targetSkyColor, lerpAmt);
              hemisphereLight.groundColor.lerp(targetGroundColor, lerpAmt);
            }
          }
        } catch {}
      }

      // 2. Plane Shadow Catchers (poll at ~2 Hz)
      planePollTimer += stepDt;
      if (planePollTimer >= 0.5) {
        planePollTimer = 0;
        syncPlaneCatchers(xrFrame, referenceSpace);
      }

      // 3. Depth-sensing occlusion
      updateDepthTexture(xrFrame, referenceSpace);

      return lastEstimate;
    },
    dispose() {
      clearPlaneCatchers();
      if (catcherGroup.parent) catcherGroup.parent.remove(catcherGroup);
      fallbackFloorGeo.dispose();
      catcherMat.dispose();
      depthTex?.dispose?.();
    }
  };
}
