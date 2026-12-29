// Shared Photorealistic PBR & HDRI loader for vr-repos (/shared/pbr/)
// Assets: Poly Haven CC0 1K HDRIs + Diffuse/Normal/Roughness photographic maps

const PBR_BASE = '/shared/pbr/';

export function loadPbrMaterial(THREE, setName, {
  repeatX = 1,
  repeatY = 1,
  color = 0xffffff,
  metalness = 0.1,
  roughness = 0.85,
  normalScale = 1.0,
  anisotropy = 4,
  transparent = false,
  opacity = 1.0,
  side = THREE.FrontSide
} = {}) {
  const loader = new THREE.TextureLoader();

  const configure = (tex, isColor) => {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
    tex.anisotropy = anisotropy;
    if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  };

  const map = configure(loader.load(`${PBR_BASE}${setName}_diff.jpg`), true);
  const normalMap = configure(loader.load(`${PBR_BASE}${setName}_nor.jpg`), false);
  const roughnessMap = configure(loader.load(`${PBR_BASE}${setName}_rough.jpg`), false);

  const mat = new THREE.MeshStandardMaterial({
    color,
    map,
    normalMap,
    normalScale: new THREE.Vector2(normalScale, normalScale),
    roughnessMap,
    roughness,
    metalness,
    transparent,
    opacity,
    side
  });

  mat.userData.pbrTextures = { map, normalMap, roughnessMap };
  return mat;
}

export function setPbrScrollOffset(material, offsetX, offsetY) {
  const t = material?.userData?.pbrTextures;
  if (!t) return;
  t.map.offset.set(offsetX, offsetY);
  t.normalMap.offset.set(offsetX, offsetY);
  t.roughnessMap.offset.set(offsetX, offsetY);
}

export async function loadPhotorealHDRI(THREE, RGBELoaderClass, renderer, hdrName = 'sky_day.hdr') {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const rgbe = new RGBELoaderClass();
  const tex = await rgbe.loadAsync(`${PBR_BASE}${hdrName}`);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  const envRT = pmrem.fromEquirectangular(tex);
  pmrem.dispose();
  return {
    background: tex,
    environment: envRT.texture,
    dispose() {
      tex.dispose();
      envRT.dispose();
    }
  };
}
