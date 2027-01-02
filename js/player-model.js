import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { analyzeSkinDimensions } from './survival.js';

const MODEL_URLS = [
  './minecraft_player/scene.gltf',
  './public/minecraft_player/scene.gltf',
];
const FALLBACK_TEXTURE_URLS = [
  './minecraft_player/textures/Material_baseColor.png',
  './public/minecraft_player/textures/Material_baseColor.png',
];

// Total visual height matches the game's PLAYER_BOTTOM (1.25) + PLAYER_TOP (0.25) = 1.5 units.
const MODEL_HEIGHT = 1.5;
const PX = MODEL_HEIGHT / 32;
const TEX_SIZE = 64;
const UV_EPS = 0.002;

const customSkinTexCache = new Map();

export function processSkinImageToDataUrl(img) {
  const w = img && (img.naturalWidth || img.width) || 0;
  const h = img && (img.naturalHeight || img.height) || 0;
  const info = analyzeSkinDimensions(w, h);
  if (!info.valid) {
    throw new Error('Skin must be a 64x64 (or 64x32 legacy) PNG image.');
  }
  const canvas = document.createElement('canvas');
  canvas.width = TEX_SIZE;
  canvas.height = TEX_SIZE;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, TEX_SIZE, TEX_SIZE);
  if (info.legacy) {
    ctx.drawImage(img, 0, 0, TEX_SIZE, 32);
    // Upgrade 64x32 legacy skins by duplicating right leg & right arm into modern left limb UVs
    ctx.drawImage(canvas, 0, 16, 16, 16, 16, 48, 16, 16);
    ctx.drawImage(canvas, 40, 16, 16, 16, 32, 48, 16, 16);
  } else {
    ctx.drawImage(img, 0, 0, TEX_SIZE, TEX_SIZE);
  }
  return canvas.toDataURL('image/png');
}

export async function normalizeSkinFileToDataUrl(file) {
  if (!file) throw new Error('No skin file selected.');
  const rawUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read the skin file.'));
    reader.readAsDataURL(file);
  });
  const img = await new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Invalid PNG skin image.'));
    image.src = rawUrl;
  });
  return processSkinImageToDataUrl(img);
}

function loadCustomSkinTexture(dataUrl) {
  if (customSkinTexCache.has(dataUrl)) {
    return Promise.resolve(customSkinTexCache.get(dataUrl));
  }
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = TEX_SIZE;
        canvas.height = TEX_SIZE;
        const ctx = canvas.getContext('2d');
        ctx.imageSmoothingEnabled = false;
        ctx.clearRect(0, 0, TEX_SIZE, TEX_SIZE);
        ctx.drawImage(img, 0, 0, TEX_SIZE, TEX_SIZE);
        const tex = new THREE.CanvasTexture(canvas);
        tex.flipY = true;
        configureSkinTexture(tex);
        customSkinTexCache.set(dataUrl, tex);
        resolve(tex);
      } catch (err) {
        reject(err);
      }
    };
    img.onerror = () => reject(new Error('Could not decode custom skin texture.'));
    img.src = dataUrl;
  });
}

function createMinecraftBoxGeometry(w, h, d, u, v, inflate = 0) {
  const geom = new THREE.BoxGeometry(
    (w + inflate * 2) * PX,
    (h + inflate * 2) * PX,
    (d + inflate * 2) * PX,
  );
  const uv = geom.attributes.uv;

  const setFace = (faceIndex, x0, y0, fw, fh) => {
    const u0 = (x0 + UV_EPS) / TEX_SIZE;
    const u1 = (x0 + fw - UV_EPS) / TEX_SIZE;
    const vTop = 1 - (y0 + UV_EPS) / TEX_SIZE;
    const vBot = 1 - (y0 + fh - UV_EPS) / TEX_SIZE;
    const base = faceIndex * 4;
    uv.setXY(base + 0, u0, vTop);
    uv.setXY(base + 1, u1, vTop);
    uv.setXY(base + 2, u0, vBot);
    uv.setXY(base + 3, u1, vBot);
  };

  // Three.js BoxGeometry face order: +X (left), -X (right), +Y (top), -Y (bottom), +Z (front), -Z (back)
  setFace(0, u + d + w, v + d, d, h);
  setFace(1, u, v + d, d, h);
  setFace(2, u + d, v, w, d);
  setFace(3, u + d + w, v, w, d);
  setFace(4, u + d, v + d, w, h);
  setFace(5, u + d + w + d, v + d, w, h);

  uv.needsUpdate = true;
  return geom;
}

function configureSkinTexture(tex) {
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

function extractTextureFromGLTF(gltf) {
  let found = null;
  gltf.scene.traverse((child) => {
    if (found || !child.isMesh || !child.material) return;
    const mats = Array.isArray(child.material) ? child.material : [child.material];
    for (const m of mats) {
      if (m && m.map) {
        found = m.map;
        break;
      }
    }
  });
  return found;
}

function buildRigFromTexture(skinTex) {
  configureSkinTexture(skinTex);

  const innerMat = new THREE.MeshLambertMaterial({
    map: skinTex,
    emissive: 0xffe2b8,
    emissiveMap: skinTex,
    emissiveIntensity: 0,
    side: THREE.FrontSide,
    transparent: false,
    depthWrite: true,
  });

  const outerMat = new THREE.MeshLambertMaterial({
    map: skinTex,
    emissive: 0xffe2b8,
    emissiveMap: skinTex,
    emissiveIntensity: 0,
    alphaTest: 0.5,
    transparent: false,
    depthWrite: true,
    side: THREE.DoubleSide,
  });

  const root = new THREE.Group();
  root.name = 'player_zip_rig';

  // Inner motion group so walk bobbing does not disturb world ground contact.
  const bodyRoot = new THREE.Group();
  bodyRoot.position.set(0, 12 * PX, 0);
  root.add(bodyRoot);

  // Torso (8x12x4 px, spanning y = 12..24 px -> local y = 0..12 px)
  const torsoMesh = new THREE.Mesh(createMinecraftBoxGeometry(8, 12, 4, 16, 16), innerMat);
  torsoMesh.position.set(0, 6 * PX, 0);
  const torsoOut = new THREE.Mesh(createMinecraftBoxGeometry(8, 12, 4, 16, 32, 0.25), outerMat);
  torsoOut.position.copy(torsoMesh.position);
  bodyRoot.add(torsoMesh, torsoOut);

  // Head pivot at neck (y = 24 px -> local y = 12 px)
  const headPivot = new THREE.Group();
  headPivot.position.set(0, 12 * PX, 0);
  const headMesh = new THREE.Mesh(createMinecraftBoxGeometry(8, 8, 8, 0, 0), innerMat);
  headMesh.position.set(0, 4 * PX, 0);
  const headOut = new THREE.Mesh(createMinecraftBoxGeometry(8, 8, 8, 32, 0, 0.5), outerMat);
  headOut.position.copy(headMesh.position);
  headPivot.add(headMesh, headOut);
  bodyRoot.add(headPivot);

  // Left arm pivot at shoulder (x = +6 px, y = 22 px -> local y = 10 px)
  const leftArmPivot = new THREE.Group();
  leftArmPivot.position.set(6 * PX, 10 * PX, 0);
  const leftArmMesh = new THREE.Mesh(createMinecraftBoxGeometry(4, 12, 4, 32, 48), innerMat);
  leftArmMesh.position.set(0, -4 * PX, 0);
  const leftArmOut = new THREE.Mesh(createMinecraftBoxGeometry(4, 12, 4, 48, 48, 0.25), outerMat);
  leftArmOut.position.copy(leftArmMesh.position);
  leftArmPivot.add(leftArmMesh, leftArmOut);
  bodyRoot.add(leftArmPivot);

  // Right arm pivot at shoulder (x = -6 px, y = 22 px -> local y = 10 px)
  const rightArmPivot = new THREE.Group();
  rightArmPivot.position.set(-6 * PX, 10 * PX, 0);
  const rightArmMesh = new THREE.Mesh(createMinecraftBoxGeometry(4, 12, 4, 40, 16), innerMat);
  rightArmMesh.position.set(0, -4 * PX, 0);
  const rightArmOut = new THREE.Mesh(createMinecraftBoxGeometry(4, 12, 4, 40, 32, 0.25), outerMat);
  rightArmOut.position.copy(rightArmMesh.position);
  rightArmPivot.add(rightArmMesh, rightArmOut);
  bodyRoot.add(rightArmPivot);

  // Left leg pivot at hip (x = +2 px, y = 12 px)
  const leftLegPivot = new THREE.Group();
  leftLegPivot.position.set(2 * PX, 12 * PX, 0);
  const leftLegMesh = new THREE.Mesh(createMinecraftBoxGeometry(4, 12, 4, 16, 48), innerMat);
  leftLegMesh.position.set(0, -6 * PX, 0);
  const leftLegOut = new THREE.Mesh(createMinecraftBoxGeometry(4, 12, 4, 0, 48, 0.25), outerMat);
  leftLegOut.position.copy(leftLegMesh.position);
  leftLegPivot.add(leftLegMesh, leftLegOut);
  root.add(leftLegPivot);

  // Right leg pivot at hip (x = -2 px, y = 12 px)
  const rightLegPivot = new THREE.Group();
  rightLegPivot.position.set(-2 * PX, 12 * PX, 0);
  const rightLegMesh = new THREE.Mesh(createMinecraftBoxGeometry(4, 12, 4, 0, 16), innerMat);
  rightLegMesh.position.set(0, -6 * PX, 0);
  const rightLegOut = new THREE.Mesh(createMinecraftBoxGeometry(4, 12, 4, 0, 32, 0.25), outerMat);
  rightLegOut.position.copy(rightLegMesh.position);
  rightLegPivot.add(rightLegMesh, rightLegOut);
  root.add(rightLegPivot);

  // Ensure no frustum culling pops the character at steep orthographic angles.
  root.traverse((obj) => {
    if (obj.isMesh) {
      obj.castShadow = false;
      obj.receiveShadow = false;
      obj.frustumCulled = false;
      obj.renderOrder = 1;
      obj.matrixAutoUpdate = false;
      obj.updateMatrix();
    }
  });

  let walkPhase = 0;
  let idleTime = 0;
  let blendMove = 0;
  let blendSneak = 0;
  let blendSprint = 0;
  let swingPhase = 0;
  let lookYaw = 0;
  let lookPitch = 0;
  let curLookYaw = 0;
  let curLookPitch = 0;

  function setLook(yawRad, pitchRad) {
    lookYaw = Math.max(-0.85, Math.min(0.85, Number(yawRad) || 0));
    lookPitch = Math.max(-0.55, Math.min(0.55, Number(pitchRad) || 0));
  }

  function triggerSwing() {
    swingPhase = 1;
  }

  function update(dt, moveSpeed, grounded, flying, sneaking = false, sprinting = false) {
    const safeDt = Math.min(Math.max(dt, 0), 0.05);
    idleTime += safeDt;

    const targetMove = Math.min(1, moveSpeed / 4.5);
    const targetSneak = (sneaking && !flying) ? 1 : 0;
    const targetSprint = (sprinting && !sneaking && !flying && targetMove > 0.1) ? 1 : 0;

    blendMove += (targetMove - blendMove) * (1 - Math.exp(-12 * safeDt));
    blendSneak += (targetSneak - blendSneak) * (1 - Math.exp(-18 * safeDt));
    blendSprint += (targetSprint - blendSprint) * (1 - Math.exp(-10 * safeDt));

    if (blendMove > 0.01) {
      const rate = 5.5 + targetMove * 5.2 + blendSprint * 2.6 - blendSneak * 2.2;
      walkPhase += safeDt * Math.max(2.6, rate);
    }

    const walkSin = Math.sin(walkPhase);
    const walkAbs = Math.abs(Math.cos(walkPhase));
    const swingScale = 1 - 0.36 * blendSneak + 0.16 * blendSprint;
    const armSwing = walkSin * 0.72 * blendMove * swingScale;
    const legSwing = walkSin * 0.78 * blendMove * (1 - 0.34 * blendSneak + 0.12 * blendSprint);

    // Gentle idle breathing sway (slightly calmer when sneaking)
    const breatheAmp = 1 - 0.35 * blendSneak;
    const idleArmZ = 0.045 + Math.sin(idleTime * 2.1) * 0.02 * breatheAmp;
    const idleArmX = Math.sin(idleTime * 1.4) * 0.03 * breatheAmp;

    // Airborne / flying lift
    const airFactor = (!grounded && !flying) ? 1 : 0;
    const flyFactor = flying ? 1 : 0;

    // Anchor shortened legs directly to ground y = 0 so sneaking never clips or floats
    const legScaleY = 1 - 0.17 * blendSneak;
    const hipY = 12 * PX * legScaleY;
    const crouchBackZ = -1.6 * PX * blendSneak;

    const bobAmp = 0.035 * (1 - 0.55 * blendSneak + 0.25 * blendSprint);
    const idleBob = Math.sin(idleTime * 2.1) * 0.008 * (1 - blendMove) * breatheAmp;

    bodyRoot.position.y = hipY + walkAbs * bobAmp * blendMove + idleBob;
    bodyRoot.position.z = crouchBackZ;
    bodyRoot.rotation.x = blendSneak * 0.50 + flyFactor * 0.14 * blendMove + blendMove * 0.04 + blendSprint * 0.10;
    bodyRoot.rotation.y = Math.sin(walkPhase) * 0.055 * blendMove * blendSneak;

    // Legs stay grounded under crouched hips with subtle knee-tuck sway
    leftLegPivot.position.y = hipY;
    rightLegPivot.position.y = hipY;
    leftLegPivot.position.z = crouchBackZ;
    rightLegPivot.position.z = crouchBackZ;
    leftLegPivot.scale.y = legScaleY;
    rightLegPivot.scale.y = legScaleY;
    leftLegPivot.rotation.x = -legSwing + airFactor * 0.18 + flyFactor * 0.28 + blendSneak * 0.08;
    rightLegPivot.rotation.x = legSwing - airFactor * 0.18 + flyFactor * 0.12 + blendSneak * 0.08;

    // Arms (braced slightly forward/outward when sneaking; right arm swings when mining/placing)
    let actionSwing = 0;
    if (swingPhase > 0) {
      swingPhase = Math.max(0, swingPhase - safeDt * 5.5);
      actionSwing = -Math.sin(swingPhase * Math.PI) * 1.25;
    }

    const sneakArmX = -0.18 * blendSneak;
    const sneakArmZ = 0.09 * blendSneak;
    leftArmPivot.rotation.x = armSwing + idleArmX * (1 - blendMove) + sneakArmX - airFactor * 0.25 - flyFactor * 0.2;
    leftArmPivot.rotation.z = -idleArmZ * (1 - blendMove) - sneakArmZ - flyFactor * 0.12;

    rightArmPivot.rotation.x = -armSwing - idleArmX * (1 - blendMove) + sneakArmX + actionSwing - airFactor * 0.25 - flyFactor * 0.2;
    rightArmPivot.rotation.z = idleArmZ * (1 - blendMove) + sneakArmZ + flyFactor * 0.12;

    // Head counter-rotates against hunched torso so the player looks straight ahead naturally
    const lookBlend = 1 - Math.exp(-12 * safeDt);
    curLookYaw += (lookYaw - curLookYaw) * lookBlend;
    curLookPitch += (lookPitch - curLookPitch) * lookBlend;
    headPivot.position.y = 12 * PX - 0.55 * PX * blendSneak;
    headPivot.rotation.y = curLookYaw;
    headPivot.rotation.x = curLookPitch - 0.44 * blendSneak + Math.sin(idleTime * 1.5) * 0.025 * (1 - blendMove) + Math.abs(walkSin) * 0.03 * blendMove;
    headPivot.rotation.z = Math.cos(walkPhase) * 0.02 * blendMove * (1 - 0.4 * blendSneak);
  }

  const classicTex = skinTex;
  let currentSkinId = 'classic';
  let skinSeq = 0;

  function applyMaterialTexture(nextTex) {
    innerMat.map = nextTex;
    innerMat.emissiveMap = nextTex;
    innerMat.needsUpdate = true;
    outerMat.map = nextTex;
    outerMat.emissiveMap = nextTex;
    outerMat.needsUpdate = true;
  }

  function setSkin(skinId, customDataUrl = null) {
    const seq = ++skinSeq;
    if (skinId === 'custom' && typeof customDataUrl === 'string' && customDataUrl.startsWith('data:image/')) {
      currentSkinId = 'custom';
      if (customSkinTexCache.has(customDataUrl)) {
        applyMaterialTexture(customSkinTexCache.get(customDataUrl));
      } else {
        loadCustomSkinTexture(customDataUrl).then(tex => {
          if (seq !== skinSeq) return;
          applyMaterialTexture(tex);
        }).catch(() => {
          if (seq !== skinSeq) return;
          currentSkinId = 'classic';
          applyMaterialTexture(classicTex);
        });
      }
      return 'custom';
    }
    currentSkinId = 'classic';
    applyMaterialTexture(classicTex);
    return 'classic';
  }

  function setLight(intensity) {
    const clamped = Math.max(0, Math.min(1.5, Number(intensity) || 0));
    innerMat.emissiveIntensity = clamped;
    outerMat.emissiveIntensity = clamped;
  }

  return { group: root, update, triggerSwing, setLight, setLook, setSkin, getSkinId: () => currentSkinId };
}

function disposeGLTFResources(gltf) {
  gltf.scene.traverse((obj) => {
    if (!obj.isMesh) return;
    if (obj.geometry) obj.geometry.dispose();
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const m of mats) {
      if (m) m.dispose();
    }
  });
}

export async function loadPlayerModel() {
  const loader = new GLTFLoader();
  for (const url of MODEL_URLS) {
    try {
      const gltf = await loader.loadAsync(url);
      const skinTex = extractTextureFromGLTF(gltf);
      disposeGLTFResources(gltf);
      if (skinTex) {
        return buildRigFromTexture(skinTex);
      }
    } catch (err) {
      console.warn(`Could not load player GLTF from ${url}:`, err);
    }
  }

  const texLoader = new THREE.TextureLoader();
  let lastErr = null;
  for (const url of FALLBACK_TEXTURE_URLS) {
    try {
      const fallbackTex = await texLoader.loadAsync(url);
      fallbackTex.flipY = false;
      return buildRigFromTexture(fallbackTex);
    } catch (err) {
      lastErr = err;
      console.warn(`Could not load fallback player texture from ${url}:`, err);
    }
  }
  throw lastErr || new Error('Failed to load player model assets');
}
