const BASE_URL = new URL('./', import.meta.url);
const VENDOR_THREE_URL = new URL('./vendor/three-loaders.js', BASE_URL).href;
const VENDOR_SPARK_URL = new URL('./vendor/spark.js', BASE_URL).href;
const BASIS_PATH = new URL('./libs/basis/', BASE_URL).href;
const DRACO_PATH = new URL('./libs/draco/', BASE_URL).href;
const DEFAULT_MANIFEST_URL = new URL('./maps/manifest.json', BASE_URL).href;

export const SHARED_MAP_STORAGE_KEY = 'vr_hub_selected_map';
export const LOCAL_FILE_MAP_ID = '__local_file__';

const CAL_STORAGE_PREFIX = 'vr_shared_map_cal:';
const IDB_NAME = 'vr_shared_maps_local_db';
const IDB_STORE = 'temp_files';
const IDB_KEY = 'active_test_map';

let threeBundlePromise = null;
let sparkBundlePromise = null;
let activeState = null;

async function getThreeBundle() {
  if (!threeBundlePromise) {
    threeBundlePromise = import(VENDOR_THREE_URL);
  }
  return threeBundlePromise;
}

async function getSparkBundle() {
  if (!sparkBundlePromise) {
    sparkBundlePromise = import(VENDOR_SPARK_URL);
  }
  return sparkBundlePromise;
}

export async function fetchSharedMapsManifest(url = DEFAULT_MANIFEST_URL) {
  try {
    const sep = url.includes('?') ? '&' : '?';
    const res = await fetch(`${url}${sep}_t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) return { version: 1, maps: [] };
    const data = await res.json();
    return {
      version: data?.version || 1,
      updatedAt: data?.updatedAt || null,
      maps: Array.isArray(data?.maps) ? data.maps : []
    };
  } catch {
    return { version: 1, maps: [] };
  }
}

export function getSelectedMapFromUrlOrStorage() {
  try {
    const qs = new URLSearchParams(window.location.search);
    if (qs.has('map')) {
      const raw = (qs.get('map') || '').trim();
      const normalized = raw === 'default' || raw === 'none' ? '' : raw;
      try {
        if (normalized) localStorage.setItem(SHARED_MAP_STORAGE_KEY, normalized);
        else localStorage.removeItem(SHARED_MAP_STORAGE_KEY);
      } catch {}
      return normalized;
    }
    return (localStorage.getItem(SHARED_MAP_STORAGE_KEY) || '').trim();
  } catch {
    return '';
  }
}

export function setSelectedMapInStorage(mapId) {
  try {
    const val = (mapId || '').trim();
    if (val) localStorage.setItem(SHARED_MAP_STORAGE_KEY, val);
    else localStorage.removeItem(SHARED_MAP_STORAGE_KEY);
  } catch {}
}

function openLocalDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB no disponible'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveLocalTestMapBlob(file) {
  if (!file) return null;
  const buf = await file.arrayBuffer();
  const payload = {
    name: file.name,
    size: file.size,
    type: /\.(splat|ply|spz|ksplat)$/i.test(file.name) ? 'splat' : 'glb',
    bytes: buf,
    savedAt: Date.now()
  };
  try {
    const db = await openLocalDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(payload, IDB_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {}

  // Also upload to local-hub.mjs temp endpoint if running locally so Quest 3 receives it via QR/LAN
  try {
    await fetch(`/__hub/temp-map?name=${encodeURIComponent(file.name)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: buf
    });
  } catch {}

  setSelectedMapInStorage(LOCAL_FILE_MAP_ID);
  return payload;
}

export async function loadLocalTestMapBlob() {
  // Try Hub server temp endpoint first (works on Quest 3 across LAN/tunnel!)
  try {
    const metaRes = await fetch('/__hub/temp-map/meta.json', { cache: 'no-store' });
    if (metaRes.ok) {
      const meta = await metaRes.json();
      if (meta?.visualUrl) {
        return meta;
      }
    }
  } catch {}

  // Fallback to local browser IndexedDB
  try {
    const db = await openLocalDb();
    const record = await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(IDB_KEY);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    if (record?.bytes) {
      return {
        id: LOCAL_FILE_MAP_ID,
        name: record.name || 'Prueba local',
        type: record.type || 'glb',
        bytes: record.bytes,
        fileName: record.name || 'local.glb',
        spawnPoint: [0, 0, 0],
        scale: 1,
        rotationY: 0,
        floorOffset: 0
      };
    }
  } catch {}
  return null;
}

function loadCalibration(mapId, entry) {
  const defaults = {
    offsetX: 0,
    offsetZ: 0,
    floorOffset: Number(entry?.floorOffset) || 0,
    rotationY: Number(entry?.rotationY) || 0,
    scale: Math.max(0.05, Number(entry?.scale) || 1)
  };
  try {
    const raw = localStorage.getItem(CAL_STORAGE_PREFIX + mapId);
    if (!raw) return defaults;
    const saved = JSON.parse(raw);
    return {
      offsetX: Number.isFinite(saved.offsetX) ? saved.offsetX : defaults.offsetX,
      offsetZ: Number.isFinite(saved.offsetZ) ? saved.offsetZ : defaults.offsetZ,
      floorOffset: Number.isFinite(saved.floorOffset) ? saved.floorOffset : defaults.floorOffset,
      rotationY: Number.isFinite(saved.rotationY) ? saved.rotationY : defaults.rotationY,
      scale: Number.isFinite(saved.scale) ? Math.max(0.05, saved.scale) : defaults.scale
    };
  } catch {
    return defaults;
  }
}

function saveCalibration(mapId, cal) {
  try {
    localStorage.setItem(CAL_STORAGE_PREFIX + mapId, JSON.stringify(cal));
  } catch {}
}

function createStudioEnvironment(hostTHREE, renderer) {
  if (!hostTHREE || !renderer || typeof hostTHREE.PMREMGenerator !== 'function') return null;
  try {
    const pmrem = new hostTHREE.PMREMGenerator(renderer);
    const studio = new hostTHREE.Scene();
    studio.background = new hostTHREE.Color(0xd8e0e8);
    const hemi = new hostTHREE.HemisphereLight(0xffffff, 0x444b54, 1.35);
    studio.add(hemi);
    const key = new hostTHREE.DirectionalLight(0xfff4e0, 1.8);
    key.position.set(4, 8, 5);
    studio.add(key);
    const fill = new hostTHREE.DirectionalLight(0xcbe2ff, 0.9);
    fill.position.set(-5, 4, -4);
    studio.add(fill);
    const tex = pmrem.fromScene(studio, 0.04).texture;
    pmrem.dispose();
    return tex;
  } catch {
    return null;
  }
}

function configureGltfPbrMaterials(root, THREE) {
  root.traverse((o) => {
    if (!o.isMesh) return;
    o.castShadow = false;
    o.receiveShadow = true;
    const g = o.geometry;
    if (g?.attributes?.uv) {
      if (!g.attributes.uv1) g.setAttribute('uv1', g.attributes.uv);
      if (!g.attributes.uv2) g.setAttribute('uv2', g.attributes.uv);
    }
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of mats) {
      if (!m) continue;
      if (m.map && 'colorSpace' in m.map) m.map.colorSpace = THREE.SRGBColorSpace;
      if (m.emissiveMap && 'colorSpace' in m.emissiveMap) m.emissiveMap.colorSpace = THREE.SRGBColorSpace;
      if (m.normalMap && 'colorSpace' in m.normalMap) m.normalMap.colorSpace = THREE.NoColorSpace;
      if (m.roughnessMap && 'colorSpace' in m.roughnessMap) m.roughnessMap.colorSpace = THREE.NoColorSpace;
      if (m.metalnessMap && 'colorSpace' in m.metalnessMap) m.metalnessMap.colorSpace = THREE.NoColorSpace;
      if (m.aoMap && 'colorSpace' in m.aoMap) m.aoMap.colorSpace = THREE.NoColorSpace;
      if ('envMapIntensity' in m && m.envMapIntensity === undefined) m.envMapIntensity = 1.0;
      m.needsUpdate = true;
    }
  });
}

function adoptTextureToHost(srcTex, hostTHREE, texCache) {
  if (!srcTex) return null;
  if (texCache.has(srcTex)) return texCache.get(srcTex);

  let dst;
  if (srcTex.isCompressedTexture && typeof hostTHREE.CompressedTexture === 'function') {
    dst = new hostTHREE.CompressedTexture(
      srcTex.mipmaps,
      srcTex.image?.width || 0,
      srcTex.image?.height || 0,
      srcTex.format,
      srcTex.type,
      srcTex.mapping,
      srcTex.wrapS,
      srcTex.wrapT,
      srcTex.magFilter,
      srcTex.minFilter,
      srcTex.anisotropy,
      srcTex.colorSpace
    );
    dst.generateMipmaps = false;
  } else if (srcTex.isDataTexture && typeof hostTHREE.DataTexture === 'function') {
    dst = new hostTHREE.DataTexture(
      srcTex.image?.data,
      srcTex.image?.width || 1,
      srcTex.image?.height || 1,
      srcTex.format,
      srcTex.type,
      srcTex.mapping,
      srcTex.wrapS,
      srcTex.wrapT,
      srcTex.magFilter,
      srcTex.minFilter,
      srcTex.anisotropy,
      srcTex.colorSpace
    );
  } else {
    dst = new hostTHREE.Texture(
      srcTex.image,
      srcTex.mapping,
      srcTex.wrapS,
      srcTex.wrapT,
      srcTex.magFilter,
      srcTex.minFilter,
      srcTex.format,
      srcTex.type,
      srcTex.anisotropy,
      srcTex.colorSpace
    );
    dst.generateMipmaps = srcTex.generateMipmaps;
  }

  dst.flipY = srcTex.flipY;
  dst.channel = srcTex.channel ?? 0;
  if (dst.offset && srcTex.offset) dst.offset.set(srcTex.offset.x, srcTex.offset.y);
  if (dst.repeat && srcTex.repeat) dst.repeat.set(srcTex.repeat.x, srcTex.repeat.y);
  dst.needsUpdate = true;
  texCache.set(srcTex, dst);
  return dst;
}

function adoptGeometryToHost(srcGeo, hostTHREE, geoCache) {
  if (!srcGeo) return null;
  if (geoCache.has(srcGeo)) return geoCache.get(srcGeo);
  const dst = new hostTHREE.BufferGeometry();
  for (const [name, attr] of Object.entries(srcGeo.attributes || {})) {
    if (!attr) continue;
    if (attr.isInterleavedBufferAttribute) {
      const arr = new Float32Array(attr.count * attr.itemSize);
      for (let i = 0; i < attr.count; i++) {
        for (let k = 0; k < attr.itemSize; k++) {
          arr[i * attr.itemSize + k] = attr.getComponent(i, k);
        }
      }
      dst.setAttribute(name, new hostTHREE.BufferAttribute(arr, attr.itemSize, false));
    } else {
      dst.setAttribute(name, new hostTHREE.BufferAttribute(attr.array, attr.itemSize, attr.normalized));
    }
  }
  if (srcGeo.index) {
    dst.setIndex(new hostTHREE.BufferAttribute(srcGeo.index.array, 1, false));
  }
  dst.computeBoundingBox();
  dst.computeBoundingSphere();
  geoCache.set(srcGeo, dst);
  return dst;
}

function adoptMaterialToHost(srcMat, hostTHREE, matCache, texCache) {
  if (!srcMat) return new hostTHREE.MeshStandardMaterial({ color: 0xcccccc, roughness: 0.9 });
  if (matCache.has(srcMat)) return matCache.get(srcMat);

  const dst = new hostTHREE.MeshStandardMaterial({
    name: srcMat.name || '',
    color: srcMat.color ? new hostTHREE.Color(srcMat.color.r, srcMat.color.g, srcMat.color.b) : new hostTHREE.Color(0xffffff),
    emissive: srcMat.emissive ? new hostTHREE.Color(srcMat.emissive.r, srcMat.emissive.g, srcMat.emissive.b) : new hostTHREE.Color(0x000000),
    emissiveIntensity: srcMat.emissiveIntensity ?? 1,
    roughness: srcMat.roughness ?? 0.9,
    metalness: srcMat.metalness ?? 0.0,
    opacity: srcMat.opacity ?? 1,
    transparent: Boolean(srcMat.transparent),
    alphaTest: srcMat.alphaTest ?? 0,
    side: srcMat.side ?? hostTHREE.FrontSide,
    vertexColors: Boolean(srcMat.vertexColors),
    envMapIntensity: srcMat.envMapIntensity ?? 1.0,
    aoMapIntensity: srcMat.aoMapIntensity ?? 1.0,
    map: adoptTextureToHost(srcMat.map, hostTHREE, texCache),
    normalMap: adoptTextureToHost(srcMat.normalMap, hostTHREE, texCache),
    roughnessMap: adoptTextureToHost(srcMat.roughnessMap, hostTHREE, texCache),
    metalnessMap: adoptTextureToHost(srcMat.metalnessMap, hostTHREE, texCache),
    aoMap: adoptTextureToHost(srcMat.aoMap, hostTHREE, texCache),
    emissiveMap: adoptTextureToHost(srcMat.emissiveMap, hostTHREE, texCache)
  });
  matCache.set(srcMat, dst);
  return dst;
}

function adoptNodeToHost(srcNode, hostTHREE, caches) {
  let dst;
  if (srcNode.isMesh) {
    const geo = adoptGeometryToHost(srcNode.geometry, hostTHREE, caches.geo);
    const mat = Array.isArray(srcNode.material)
      ? srcNode.material.map((m) => adoptMaterialToHost(m, hostTHREE, caches.mat, caches.tex))
      : adoptMaterialToHost(srcNode.material, hostTHREE, caches.mat, caches.tex);
    dst = new hostTHREE.Mesh(geo, mat);
    dst.castShadow = srcNode.castShadow;
    dst.receiveShadow = srcNode.receiveShadow;
  } else {
    dst = new hostTHREE.Group();
  }
  dst.name = srcNode.name || '';
  dst.position.set(srcNode.position.x, srcNode.position.y, srcNode.position.z);
  dst.quaternion.set(srcNode.quaternion.x, srcNode.quaternion.y, srcNode.quaternion.z, srcNode.quaternion.w);
  dst.scale.set(srcNode.scale.x, srcNode.scale.y, srcNode.scale.z);
  dst.visible = srcNode.visible;
  for (const child of srcNode.children) {
    dst.add(adoptNodeToHost(child, hostTHREE, caches));
  }
  return dst;
}

function adoptSceneToHostThree(srcRoot, hostTHREE, loaderTHREE) {
  if (!hostTHREE || hostTHREE === loaderTHREE) return srcRoot;
  const caches = { geo: new Map(), mat: new Map(), tex: new Map() };
  return adoptNodeToHost(srcRoot, hostTHREE, caches);
}

function disposeObjectTree(root) {
  if (!root) return;
  root.traverse((o) => {
    if (o.geometry && typeof o.geometry.dispose === 'function') o.geometry.dispose();
    if (o.material) {
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (!m) continue;
        for (const key of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap']) {
          if (m[key] && typeof m[key].dispose === 'function') m[key].dispose();
        }
        if (typeof m.dispose === 'function') m.dispose();
      }
    }
  });
}

function parseSplatToPoints(buffer, fileName, THREE) {
  const isPly = /\.ply$/i.test(fileName || '');
  const u8 = new Uint8Array(buffer);
  let positions;
  let colors;

  if (isPly) {
    const endMarker = 'end_header';
    const textHead = new TextDecoder().decode(u8.subarray(0, Math.min(u8.length, 16384)));
    const idx = textHead.indexOf(endMarker);
    if (idx < 0) throw new Error('PLY inválido');
    let headerEnd = idx + endMarker.length;
    if (textHead[headerEnd] === '\r') headerEnd++;
    if (textHead[headerEnd] === '\n') headerEnd++;
    const lines = textHead.slice(0, idx).split(/\r?\n/);
    let vCount = 0;
    let format = 'ascii';
    const props = [];
    let inVertex = false;
    for (const l of lines) {
      const p = l.trim().split(/\s+/);
      if (p[0] === 'format') format = p[1] || 'ascii';
      else if (p[0] === 'element') {
        inVertex = p[1] === 'vertex';
        if (inVertex) vCount = Number(p[2]) || 0;
      } else if (p[0] === 'property' && inVertex) {
        props.push({ name: p[2], type: p[1] });
      }
    }
    const maxPts = 140000;
    const stride = Math.max(1, Math.ceil(vCount / maxPts));
    const kept = Math.ceil(vCount / stride);
    positions = new Float32Array(kept * 3);
    colors = new Float32Array(kept * 3);
    const ix = props.findIndex((p) => p.name === 'x');
    const iy = props.findIndex((p) => p.name === 'y');
    const iz = props.findIndex((p) => p.name === 'z');
    const ir = props.findIndex((p) => p.name === 'red' || p.name === 'f_dc_0');
    const ig = props.findIndex((p) => p.name === 'green' || p.name === 'f_dc_1');
    const ib = props.findIndex((p) => p.name === 'blue' || p.name === 'f_dc_2');
    const isSh = ir >= 0 && props[ir].name === 'f_dc_0';

    if (format === 'ascii') {
      const bodyLines = new TextDecoder().decode(u8.subarray(headerEnd)).split(/\r?\n/);
      let w = 0;
      for (let i = 0; i < Math.min(vCount, bodyLines.length); i += stride) {
        const toks = bodyLines[i].trim().split(/\s+/);
        if (toks.length < 3) continue;
        positions[w * 3] = Number(toks[ix >= 0 ? ix : 0]) || 0;
        positions[w * 3 + 1] = Number(toks[iy >= 0 ? iy : 1]) || 0;
        positions[w * 3 + 2] = Number(toks[iz >= 0 ? iz : 2]) || 0;
        if (ir >= 0 && ig >= 0 && ib >= 0) {
          if (isSh) {
            const C0 = 0.28209479177387814;
            colors[w * 3] = Math.min(1, Math.max(0, 0.5 + C0 * (Number(toks[ir]) || 0)));
            colors[w * 3 + 1] = Math.min(1, Math.max(0, 0.5 + C0 * (Number(toks[ig]) || 0)));
            colors[w * 3 + 2] = Math.min(1, Math.max(0, 0.5 + C0 * (Number(toks[ib]) || 0)));
          } else {
            const s = /uchar|uint8/i.test(props[ir].type) ? 1 / 255 : 1;
            colors[w * 3] = (Number(toks[ir]) || 0) * s;
            colors[w * 3 + 1] = (Number(toks[ig]) || 0) * s;
            colors[w * 3 + 2] = (Number(toks[ib]) || 0) * s;
          }
        } else {
          colors[w * 3] = colors[w * 3 + 1] = colors[w * 3 + 2] = 0.85;
        }
        w++;
      }
    } else {
      const le = format === 'binary_little_endian';
      const sizes = { char: 1, uchar: 1, int8: 1, uint8: 1, short: 2, ushort: 2, int16: 2, uint16: 2, int: 4, uint: 4, int32: 4, uint32: 4, float: 4, float32: 4, double: 8, float64: 8 };
      const rowBytes = props.reduce((acc, p) => acc + (sizes[p.type] || 4), 0);
      const offsets = [];
      let cur = 0;
      for (const p of props) {
        offsets.push(cur);
        cur += sizes[p.type] || 4;
      }
      const view = new DataView(buffer, headerEnd);
      const readAt = (base, idxP) => {
        const t = props[idxP]?.type;
        const o = base + offsets[idxP];
        if (t === 'uchar' || t === 'uint8') return view.getUint8(o);
        if (t === 'double' || t === 'float64') return view.getFloat64(o, le);
        return view.getFloat32(o, le);
      };
      let w = 0;
      for (let i = 0; i < vCount; i += stride) {
        const base = i * rowBytes;
        if (base + rowBytes > view.byteLength) break;
        positions[w * 3] = readAt(base, ix >= 0 ? ix : 0);
        positions[w * 3 + 1] = readAt(base, iy >= 0 ? iy : 1);
        positions[w * 3 + 2] = readAt(base, iz >= 0 ? iz : 2);
        if (ir >= 0 && ig >= 0 && ib >= 0) {
          if (isSh) {
            const C0 = 0.28209479177387814;
            colors[w * 3] = Math.min(1, Math.max(0, 0.5 + C0 * readAt(base, ir)));
            colors[w * 3 + 1] = Math.min(1, Math.max(0, 0.5 + C0 * readAt(base, ig)));
            colors[w * 3 + 2] = Math.min(1, Math.max(0, 0.5 + C0 * readAt(base, ib)));
          } else {
            const s = /uchar|uint8/i.test(props[ir].type) ? 1 / 255 : 1;
            colors[w * 3] = readAt(base, ir) * s;
            colors[w * 3 + 1] = readAt(base, ig) * s;
            colors[w * 3 + 2] = readAt(base, ib) * s;
          }
        } else {
          colors[w * 3] = colors[w * 3 + 1] = colors[w * 3 + 2] = 0.85;
        }
        w++;
      }
    }
  } else {
    // Standard 32-byte .splat binary layout
    const splatCount = Math.floor(buffer.byteLength / 32);
    const stride = Math.max(1, Math.ceil(splatCount / 140000));
    const kept = Math.ceil(splatCount / stride);
    positions = new Float32Array(kept * 3);
    colors = new Float32Array(kept * 3);
    const view = new DataView(buffer);
    let w = 0;
    for (let i = 0; i < splatCount; i += stride) {
      const off = i * 32;
      positions[w * 3] = view.getFloat32(off, true);
      positions[w * 3 + 1] = view.getFloat32(off + 4, true);
      positions[w * 3 + 2] = view.getFloat32(off + 8, true);
      colors[w * 3] = view.getUint8(off + 24) / 255;
      colors[w * 3 + 1] = view.getUint8(off + 25) / 255;
      colors[w * 3 + 2] = view.getUint8(off + 26) / 255;
      w++;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const mat = new THREE.PointsMaterial({ size: 0.032, vertexColors: true, sizeAttenuation: true });
  return new THREE.Points(geo, mat);
}

async function createConfiguredGltfLoader(renderer) {
  const { THREE, GLTFLoader, KTX2Loader, DRACOLoader, MeshoptDecoder } = await getThreeBundle();
  const manager = new THREE.LoadingManager();
  const ktx2 = new KTX2Loader(manager).setTranscoderPath(BASIS_PATH);
  if (renderer) {
    try {
      ktx2.detectSupport(renderer);
    } catch {}
  }
  const draco = new DRACOLoader(manager).setDecoderPath(DRACO_PATH);
  const gltfLoader = new GLTFLoader(manager);
  gltfLoader.setKTX2Loader(ktx2);
  gltfLoader.setDRACOLoader(draco);
  gltfLoader.setMeshoptDecoder(MeshoptDecoder);
  return { THREE, gltfLoader, ktx2, draco };
}

async function loadGltfRoot(urlOrBytes, renderer, hostTHREE) {
  const { THREE: loaderTHREE, gltfLoader } = await createConfiguredGltfLoader(renderer);
  let gltf;
  if (urlOrBytes instanceof ArrayBuffer) {
    gltf = await new Promise((resolve, reject) => {
      gltfLoader.parse(urlOrBytes, '', resolve, reject);
    });
  } else {
    gltf = await gltfLoader.loadAsync(urlOrBytes);
  }
  configureGltfPbrMaterials(gltf.scene, loaderTHREE);
  return adoptSceneToHostThree(gltf.scene, hostTHREE, loaderTHREE);
}

function collectColliderMeshes(root) {
  const meshes = [];
  if (!root) return meshes;
  root.traverse((o) => {
    if (o.isMesh) {
      o.visible = true;
      meshes.push(o);
    }
  });
  return meshes;
}

function applyCalibrationTransforms() {
  if (!activeState) return;
  const { mapRoot, colliderRoot, cal } = activeState;
  const rad = (cal.rotationY * Math.PI) / 180;
  for (const root of [mapRoot, colliderRoot]) {
    if (!root) continue;
    root.position.set(cal.offsetX, cal.floorOffset, cal.offsetZ);
    root.rotation.set(0, rad, 0);
    root.scale.setScalar(cal.scale);
    root.updateMatrixWorld(true);
  }
}

function getEffectiveSpawnPoint(entry, cal) {
  const base = Array.isArray(entry?.spawnPoint) ? entry.spawnPoint : [0, 0, 0];
  return [
    (Number(base[0]) || 0) + (cal?.offsetX || 0),
    (Number(base[1]) || 0),
    (Number(base[2]) || 0) + (cal?.offsetZ || 0)
  ];
}

export function isVrCalibrationActive() {
  return Boolean(activeState?.calibratingVR);
}

export function setVrCalibrationActive(active, camera = null) {
  if (!activeState) return false;
  activeState.calibratingVR = Boolean(active);
  if (!activeState.calibratingVR) {
    saveCalibration(activeState.id, activeState.cal);
  }
  if (camera) ensureVrCalHud(camera);
  notifyHudListeners();
  return activeState.calibratingVR;
}

export function getActiveSharedMap() {
  return activeState;
}

export function unloadSharedMap(sceneArg = null) {
  if (!activeState) return;
  const scene = sceneArg || activeState.scene;

  if (activeState.mapRoot && scene) {
    scene.remove(activeState.mapRoot);
  }
  if (activeState.sparkRenderer && scene) {
    scene.remove(activeState.sparkRenderer);
  }
  if (activeState.splatMesh && typeof activeState.splatMesh.dispose === 'function') {
    try { activeState.splatMesh.dispose(); } catch {}
  }
  if (activeState.vrHudMesh && activeState.vrHudParent) {
    activeState.vrHudParent.remove(activeState.vrHudMesh);
    disposeObjectTree(activeState.vrHudMesh);
  }
  disposeObjectTree(activeState.visualRoot);
  disposeObjectTree(activeState.colliderRoot);

  if (scene && activeState.injectedEnvTex) {
    if (scene.environment === activeState.injectedEnvTex) {
      scene.environment = activeState.prevEnvTex ?? null;
    }
    if (typeof activeState.injectedEnvTex.dispose === 'function') {
      activeState.injectedEnvTex.dispose();
    }
  }

  for (const saved of activeState.hiddenDefaults) {
    if (saved.obj) saved.obj.visible = saved.prevVisible;
  }

  const onRestore = activeState.onRestore;
  activeState = null;
  if (typeof onRestore === 'function') {
    try { onRestore(); } catch {}
  }
  notifyHudListeners();
}

export async function loadSharedMapFromLocalFile(scene, file, options = {}) {
  if (!file) return null;
  const saved = await saveLocalTestMapBlob(file);
  return loadSharedMap(scene, LOCAL_FILE_MAP_ID, {
    ...options,
    _localOverride: saved
  });
}

export async function loadSharedMap(scene, mapId, options = {}) {
  if (!scene) throw new Error('loadSharedMap requiere scene');
  if (!mapId) {
    unloadSharedMap(scene);
    return null;
  }

  unloadSharedMap(scene);

  let entry = null;
  if (mapId === LOCAL_FILE_MAP_ID) {
    entry = options._localOverride || (await loadLocalTestMapBlob());
    if (!entry) throw new Error('No hay archivo local de prueba guardado.');
  } else {
    const manifest = await fetchSharedMapsManifest(options.manifestUrl || DEFAULT_MANIFEST_URL);
    entry = manifest.maps.find((m) => m.id === mapId) || null;
    if (!entry) throw new Error(`Mapa "${mapId}" no encontrado en /shared/maps/manifest.json`);
  }

  const hostTHREE = options.THREE || null;
  const renderer = options.renderer || null;
  const bundle = await getThreeBundle();
  const THREE = hostTHREE || bundle.THREE;

  // Ensure PBR materials receive IBL if host game has no HDRI environment
  let prevEnvTex = scene.environment ?? null;
  let injectedEnvTex = null;
  if (!scene.environment && renderer && options.autoEnvironment !== false) {
    injectedEnvTex = createStudioEnvironment(THREE, renderer);
    if (injectedEnvTex) scene.environment = injectedEnvTex;
  }

  const mapRoot = new THREE.Group();
  mapRoot.name = `SharedMap:${entry.id}`;
  scene.add(mapRoot);

  // Detached colliderRoot: NOT added to scene (0 GPU draw calls) yet visible = true so Raycaster works!
  const colliderRoot = new THREE.Group();
  colliderRoot.name = `SharedMapColliders:${entry.id}`;
  colliderRoot.visible = true;

  let visualRoot = null;
  let sparkRenderer = null;
  let splatMesh = null;

  try {
    if (entry.type === 'splat') {
      const hostRev = hostTHREE?.REVISION ? parseInt(hostTHREE.REVISION, 10) : 187;
      const canSpark = renderer && (!hostTHREE || hostRev >= 180);
      let sparkLoaded = false;

      if (canSpark) {
        try {
          const spark = await getSparkBundle();
          sparkRenderer = new spark.SparkRenderer({ renderer });
          scene.add(sparkRenderer);
          splatMesh = entry.bytes
            ? new spark.SplatMesh({ fileBytes: new Uint8Array(entry.bytes), fileName: entry.fileName || entry.name })
            : new spark.SplatMesh({ url: entry.visualUrl, fileName: entry.visualUrl });
          if (splatMesh.initialized) await splatMesh.initialized;
          mapRoot.add(splatMesh);
          visualRoot = splatMesh;
          sparkLoaded = true;
        } catch (err) {
          console.warn('[map-loader] SparkJS fallback a nube de puntos:', err);
          if (sparkRenderer) {
            scene.remove(sparkRenderer);
            sparkRenderer = null;
          }
        }
      }

      if (!sparkLoaded) {
        const rawBuf = entry.bytes || (await fetch(entry.visualUrl).then((r) => r.arrayBuffer()));
        const pts = parseSplatToPoints(rawBuf, entry.fileName || entry.visualUrl, THREE);
        mapRoot.add(pts);
        visualRoot = pts;
      }

      if (entry.colliderUrl) {
        const colScene = await loadGltfRoot(entry.colliderUrl, renderer, hostTHREE);
        colliderRoot.add(colScene);
      } else {
        // Provide an invisible fallback ground plane collider for floor raycasts
        const floorGeo = new THREE.PlaneGeometry(40, 40);
        floorGeo.rotateX(-Math.PI / 2);
        const floorMesh = new THREE.Mesh(floorGeo, new THREE.MeshBasicMaterial());
        colliderRoot.add(floorMesh);
      }
    } else {
      visualRoot = await loadGltfRoot(entry.bytes || entry.visualUrl, renderer, hostTHREE);
      mapRoot.add(visualRoot);

      if (entry.colliderUrl) {
        const colScene = await loadGltfRoot(entry.colliderUrl, renderer, hostTHREE);
        colliderRoot.add(colScene);
      } else {
        // Reuse visual meshes in colliderRoot? No, just use visualRoot meshes directly for raycast
      }
    }
  } catch (err) {
    scene.remove(mapRoot);
    if (sparkRenderer) scene.remove(sparkRenderer);
    if (injectedEnvTex) {
      scene.environment = prevEnvTex;
      injectedEnvTex.dispose?.();
    }
    throw err;
  }

  const cal = loadCalibration(entry.id, entry);
  const hiddenDefaults = [];
  if (Array.isArray(options.defaultObjects)) {
    for (const obj of options.defaultObjects) {
      if (!obj) continue;
      hiddenDefaults.push({ obj, prevVisible: obj.visible });
      obj.visible = false;
    }
  }

  const colliderMeshes = entry.colliderUrl
    ? collectColliderMeshes(colliderRoot)
    : collectColliderMeshes(visualRoot);

  activeState = {
    id: entry.id,
    entry,
    scene,
    THREE,
    renderer,
    mapRoot,
    visualRoot,
    colliderRoot: entry.colliderUrl ? colliderRoot : null,
    colliderMeshes,
    sparkRenderer,
    splatMesh,
    cal,
    spawnPoint: getEffectiveSpawnPoint(entry, cal),
    floorY: cal.floorOffset,
    hiddenDefaults,
    prevEnvTex,
    injectedEnvTex,
    onRestore: options.onRestore || null,
    onCalibrate: options.onCalibrate || null,
    calibratingVR: false,
    bothStickHoldSec: 0,
    vrToggleCooldown: 0,
    vrHudMesh: null,
    vrHudCtx: null,
    vrHudTex: null,
    vrHudParent: null,
    vrLastDrawSig: ''
  };

  applyCalibrationTransforms();

  if (typeof options.onActivate === 'function') {
    try { options.onActivate(activeState); } catch {}
  }
  notifyHudListeners();
  return activeState;
}

function ensureVrCalHud(camera) {
  if (!activeState || !camera) return;
  const THREE = activeState.THREE;
  if (!activeState.vrHudMesh) {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 280;
    const ctx = canvas.getContext('2d');
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthTest: false });
    const geo = new THREE.PlaneGeometry(0.58, 0.254);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = 999;
    mesh.position.set(0, -0.06, -1.25);
    camera.add(mesh);
    activeState.vrHudMesh = mesh;
    activeState.vrHudCtx = ctx;
    activeState.vrHudTex = tex;
    activeState.vrHudParent = camera;
  }
  activeState.vrHudMesh.visible = activeState.calibratingVR;

  const { cal } = activeState;
  const sig = `${cal.floorOffset.toFixed(2)}|${cal.offsetX.toFixed(2)}|${cal.offsetZ.toFixed(2)}|${cal.rotationY.toFixed(1)}|${cal.scale.toFixed(2)}`;
  if (sig === activeState.vrLastDrawSig) return;
  activeState.vrLastDrawSig = sig;

  const ctx = activeState.vrHudCtx;
  ctx.clearRect(0, 0, 640, 280);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.roundRect(6, 6, 628, 268, 20);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#38bdf8';
  ctx.font = 'bold 26px system-ui, sans-serif';
  ctx.fillText(`🧭 CALIBRACIÓN VR · ${activeState.entry.name}`, 24, 46);

  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 24px ui-monospace, monospace';
  ctx.fillText(`Piso Y: ${cal.floorOffset.toFixed(2)} m   |   Giro Y: ${cal.rotationY.toFixed(0)}°`, 24, 96);
  ctx.fillText(`X: ${cal.offsetX.toFixed(2)} m   |   Z: ${cal.offsetZ.toFixed(2)} m   |   Escala: ${cal.scale.toFixed(2)}`, 24, 134);

  ctx.fillStyle = '#cbd5e1';
  ctx.font = '20px system-ui, sans-serif';
  ctx.fillText('Stick Izq: mover mapa X/Z   ·   Stick Der Y: subir/bajar piso', 24, 184);
  ctx.fillText('Stick Der X: rotar mapa    ·   Botón A: Guardar y salir   ·   B/X: Reset', 24, 218);
  ctx.fillStyle = '#4ade80';
  ctx.fillText('Mantené L3 + R3 o abrilo desde Menú Universal (Palma izq. → Mapas)', 24, 252);

  activeState.vrHudTex.needsUpdate = true;
}

export function updateSharedMapCalibrationVR(xrSession, dt, options = {}) {
  if (!activeState || !xrSession || !xrSession.inputSources) return false;
  const stepDt = Math.min(0.1, Math.max(0.001, dt || 0.016));
  if (activeState.vrToggleCooldown > 0) activeState.vrToggleCooldown -= stepDt;

  let leftGp = null;
  let rightGp = null;
  for (const src of xrSession.inputSources) {
    if (!src.gamepad) continue;
    if (src.handedness === 'left') leftGp = src.gamepad;
    else if (src.handedness === 'right') rightGp = src.gamepad;
  }

  const leftClick = Boolean(leftGp?.buttons?.[3]?.pressed);
  const rightClick = Boolean(rightGp?.buttons?.[3]?.pressed);
  if (leftClick && rightClick && activeState.vrToggleCooldown <= 0) {
    activeState.bothStickHoldSec += stepDt;
    if (activeState.bothStickHoldSec >= 0.35) {
      activeState.calibratingVR = !activeState.calibratingVR;
      activeState.bothStickHoldSec = 0;
      activeState.vrToggleCooldown = 0.65;
      if (!activeState.calibratingVR) {
        saveCalibration(activeState.id, activeState.cal);
      }
      if (options.camera) ensureVrCalHud(options.camera);
      notifyHudListeners();
    }
  } else {
    activeState.bothStickHoldSec = 0;
  }

  if (!activeState.calibratingVR) {
    if (activeState.vrHudMesh) activeState.vrHudMesh.visible = false;
    return false;
  }

  const lx = leftGp ? (leftGp.axes.length >= 4 ? leftGp.axes[2] : leftGp.axes[0] || 0) : 0;
  const ly = leftGp ? (leftGp.axes.length >= 4 ? leftGp.axes[3] : leftGp.axes[1] || 0) : 0;
  const rx = rightGp ? (rightGp.axes.length >= 4 ? rightGp.axes[2] : rightGp.axes[0] || 0) : 0;
  const ry = rightGp ? (rightGp.axes.length >= 4 ? rightGp.axes[3] : rightGp.axes[1] || 0) : 0;

  let changed = false;
  if (Math.abs(lx) > 0.16) {
    activeState.cal.offsetX += lx * 1.2 * stepDt;
    changed = true;
  }
  if (Math.abs(ly) > 0.16) {
    activeState.cal.offsetZ += ly * 1.2 * stepDt;
    changed = true;
  }
  if (Math.abs(ry) > 0.16) {
    activeState.cal.floorOffset -= ry * 0.65 * stepDt;
    changed = true;
  }
  if (Math.abs(rx) > 0.16) {
    activeState.cal.rotationY += rx * 55 * stepDt;
    changed = true;
  }

  if (rightGp?.buttons?.[4]?.pressed && activeState.vrToggleCooldown <= 0) {
    // Button A: save and exit calibration
    activeState.calibratingVR = false;
    activeState.vrToggleCooldown = 0.5;
    saveCalibration(activeState.id, activeState.cal);
    if (options.camera) ensureVrCalHud(options.camera);
    notifyHudListeners();
    return true;
  }

  if ((rightGp?.buttons?.[5]?.pressed || leftGp?.buttons?.[5]?.pressed) && activeState.vrToggleCooldown <= 0) {
    // Button B/X: reset to manifest values
    activeState.cal = {
      offsetX: 0,
      offsetZ: 0,
      floorOffset: Number(activeState.entry?.floorOffset) || 0,
      rotationY: Number(activeState.entry?.rotationY) || 0,
      scale: Math.max(0.05, Number(activeState.entry?.scale) || 1)
    };
    activeState.vrToggleCooldown = 0.4;
    changed = true;
  }

  if (changed) {
    applyCalibrationTransforms();
    activeState.spawnPoint = getEffectiveSpawnPoint(activeState.entry, activeState.cal);
    activeState.floorY = activeState.cal.floorOffset;
    saveCalibration(activeState.id, activeState.cal);
    if (typeof activeState.onCalibrate === 'function') {
      try { activeState.onCalibrate(activeState.cal); } catch {}
    }
    notifyHudListeners();
  }

  if (options.camera) ensureVrCalHud(options.camera);
  return true;
}

export function buildManifestJsonSnippet(state = activeState) {
  if (!state) return '';
  const { entry, cal } = state;
  const obj = {
    id: entry.id,
    name: entry.name,
    type: entry.type,
    visualUrl: entry.visualUrl,
    ...(entry.colliderUrl ? { colliderUrl: entry.colliderUrl } : {}),
    spawnPoint: getEffectiveSpawnPoint(entry, cal).map((n) => Number(n.toFixed(3))),
    scale: Number(cal.scale.toFixed(3)),
    rotationY: Number(cal.rotationY.toFixed(1)),
    floorOffset: Number(cal.floorOffset.toFixed(3)),
    createdAt: entry.createdAt || new Date().toISOString()
  };
  return JSON.stringify(obj, null, 2);
}

export async function copyManifestSnippet(state = activeState) {
  const txt = buildManifestJsonSnippet(state);
  if (!txt) return false;
  try {
    await navigator.clipboard.writeText(txt);
    return true;
  } catch {
    return txt;
  }
}

const hudListeners = new Set();
function notifyHudListeners() {
  for (const fn of hudListeners) {
    try { fn(activeState); } catch {}
  }
}

export function mountSharedMapHud(options = {}) {
  if (typeof document === 'undefined') return null;
  if (document.getElementById('vr-shared-map-hud')) return null;

  const sp = new URLSearchParams(window.location.search || '');
  const isDebug = sp.get('debug') === '1' || sp.get('dev') === '1' || options.debug === true;

  const wrap = document.createElement('div');
  wrap.id = 'vr-shared-map-hud';
  wrap.style.cssText = [
    'position:fixed',
    'right:12px',
    'bottom:12px',
    'z-index:9999',
    'font-family:system-ui,-apple-system,sans-serif',
    'font-size:12px',
    'color:#f1f5f9',
    'display:none',
    'flex-direction:column',
    'align-items:flex-end',
    'gap:6px',
    'pointer-events:auto'
  ].join(';');
  wrap.hidden = true;

  const pill = document.createElement('div');
  pill.style.cssText = 'background:rgba(15,23,42,0.88);border:1px solid #334155;border-radius:12px;padding:7px 10px;display:flex;align-items:center;gap:6px;flex-wrap:wrap;backdrop-filter:blur(8px);max-width:92vw;';

  const titleEl = document.createElement('span');
  titleEl.style.cssText = 'font-weight:700;color:#38bdf8;';

  const btnCal = document.createElement('button');
  btnCal.type = 'button';
  btnCal.textContent = '🧭 Calibrar';
  btnCal.style.cssText = 'background:#1e293b;color:#f1f5f9;border:1px solid #475569;border-radius:8px;padding:4px 8px;cursor:pointer;font-weight:700;';

  const btnCopy = document.createElement('button');
  btnCopy.type = 'button';
  btnCopy.textContent = '📋 Copiar JSON';
  btnCopy.style.cssText = btnCal.style.cssText;

  const btnDefault = document.createElement('button');
  btnDefault.type = 'button';
  btnDefault.textContent = '✕ Mapa defecto';
  btnDefault.style.cssText = 'background:rgba(239,68,68,0.2);color:#fecaca;border:1px solid #f87171;border-radius:8px;padding:4px 8px;cursor:pointer;font-weight:700;';

  if (isDebug) {
    pill.append(titleEl, btnCal, btnCopy, btnDefault);
  } else {
    pill.append(titleEl, btnDefault);
  }

  const calBox = document.createElement('div');
  calBox.hidden = true;
  calBox.style.cssText = 'background:rgba(15,23,42,0.95);border:1px solid #38bdf8;border-radius:12px;padding:10px 12px;width:270px;display:none;flex-direction:column;gap:6px;';

  const makeSlider = (label, min, max, step, key) => {
    const row = document.createElement('label');
    row.style.cssText = 'display:grid;grid-template-columns:72px 1fr 48px;align-items:center;gap:6px;font-size:11px;';
    const txt = document.createElement('span');
    txt.textContent = label;
    const input = document.createElement('input');
    input.type = 'range';
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    const val = document.createElement('span');
    val.style.cssText = 'text-align:right;font-family:ui-monospace,monospace;color:#38bdf8;';
    input.addEventListener('input', () => {
      if (!activeState) return;
      activeState.cal[key] = Number(input.value);
      applyCalibrationTransforms();
      activeState.spawnPoint = getEffectiveSpawnPoint(activeState.entry, activeState.cal);
      activeState.floorY = activeState.cal.floorOffset;
      saveCalibration(activeState.id, activeState.cal);
      if (typeof activeState.onCalibrate === 'function') activeState.onCalibrate(activeState.cal);
      val.textContent = Number(input.value).toFixed(key === 'rotationY' ? 0 : 2);
    });
    row.append(txt, input, val);
    calBox.appendChild(row);
    return { input, val, key };
  };

  const sliders = [
    makeSlider('Piso Y (m)', -4, 4, 0.02, 'floorOffset'),
    makeSlider('Offset X', -6, 6, 0.05, 'offsetX'),
    makeSlider('Offset Z', -6, 6, 0.05, 'offsetZ'),
    makeSlider('Giro Y (°)', -180, 180, 1, 'rotationY'),
    makeSlider('Escala', 0.2, 3, 0.02, 'scale')
  ];

  const vrTip = document.createElement('div');
  vrTip.style.cssText = 'font-size:10.5px;color:#94a3b8;';
  vrTip.textContent = 'En VR: mantené L3 + R3 (clics en ambos sticks) para calibrar con los joysticks.';
  calBox.appendChild(vrTip);

  wrap.append(calBox, pill);
  document.body.appendChild(wrap);

  const sync = (st) => {
    if (!st) {
      wrap.hidden = true;
      wrap.style.display = 'none';
      calBox.hidden = true;
      calBox.style.display = 'none';
      return;
    }
    wrap.hidden = false;
    wrap.style.display = 'flex';
    titleEl.textContent = `🗺️ ${st.entry.name}`;
    if (isDebug) {
      for (const s of sliders) {
        s.input.value = String(st.cal[s.key] ?? 0);
        s.val.textContent = Number(st.cal[s.key] ?? 0).toFixed(s.key === 'rotationY' ? 0 : 2);
      }
    } else {
      calBox.hidden = true;
      calBox.style.display = 'none';
    }
  };

  btnCal.addEventListener('click', () => {
    const opening = calBox.hidden || calBox.style.display === 'none';
    calBox.hidden = !opening;
    calBox.style.display = opening ? 'flex' : 'none';
  });

  btnCopy.addEventListener('click', async () => {
    const res = await copyManifestSnippet(activeState);
    if (res === true) {
      btnCopy.textContent = '✅ Copiado';
      setTimeout(() => { btnCopy.textContent = '📋 Copiar JSON'; }, 1500);
    } else if (typeof res === 'string') {
      window.prompt('Copiá este bloque para /shared/maps/manifest.json:', res);
    }
  });

  btnDefault.addEventListener('click', () => {
    setSelectedMapInStorage('');
    unloadSharedMap();
    if (typeof options.onClear === 'function') {
      options.onClear();
    } else {
      const u = new URL(window.location.href);
      u.searchParams.delete('map');
      window.location.href = u.toString();
    }
  });

  hudListeners.add(sync);
  sync(activeState);
  return { destroy: () => { hudListeners.delete(sync); wrap.remove(); } };
}
