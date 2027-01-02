import * as THREE from 'three';
import {settings,OPT_PRESETS,saveSettings,setSettingsDraftMode,resetSettings,createStarterInventorySlots,DEFAULT_KEYBINDS,DEFAULT_CONTROLLER_BINDS} from './js/settings.js';
import {hash,smooth,noise,height,biome,WORLD_SEED,hydrologyAt,staticWaterAt,isSubmergedSandAt,terrainBlockCodeAt,collectChunkBiomeProps,isCaveAt,hasExposedCaveInColumn,BIOME_ID,BIOME_LABEL,BIOME_RARITY,WATER_KIND,NO_WATER_TOP,DEFAULT_TERRAIN_CONFIG,setTerrainConfig,getTerrainConfig,getTerrainConfigVersion,getSeaLevel} from './js/terrain.js';
import {createTerrainGraphs} from './js/terrain-graph.js';
import {loadPlayerModel,normalizeSkinFileToDataUrl} from './js/player-model.js';
import {SURVIVAL_MAX_HP,SURVIVAL_MAX_HUNGER,getFoodStats,calcFallDamage,getVitalIconStates,eatFoodState,stepSurvivalNeeds} from './js/survival.js';
import {createAudioEngine} from './js/audio.js';
import {createAMPE} from './js/ampe.js';
import {initCustomDropdowns} from './js/ui-dropdown.js';
import {createRegionBatcher} from './js/region-batcher.js';
import {createChatSystem} from './js/chat-commands.js';
import {createVirtualKeyboard} from './js/virtual-keyboard.js';
import {createTouchControls} from './js/touch-controls.js';
import {RENDER_BACKENDS,createConfiguredRenderer,getBackendMeta} from './js/render-backend.js';
import {ITEMS,ITEM_MAP,CREATIVE_TABS,BLOCK_TYPE_CODE,CODE_TO_BLOCK,BLOCK_HEX_COLORS,EMISSIVE_BLOCKS,NON_SOLID_BLOCKS,getItemDef,isBlockItem,getMiningSpeedMultiplier,getCategoryLabel,getItemIconUrl} from './js/items.js';
import {MAX_AUTO_RENDER_DISTANCE,ABSOLUTE_MAX_RENDER_DISTANCE,computeAutoScanRadius,computeAutoFogRange,compareChunkPriority,computeResidencyLimit} from './js/auto-distance.js';
import {
 createHeightmapGreedyWorkspace,
 meshHeightmapBinaryGreedy4,
 createEditedSliceMerger,
 addHorizGreedyCell,
 flushHorizGreedyBuckets,
 addVertGreedyCell,
 flushVertGreedyBuckets,
 createOutlineSpanMerger,
 addOutlineEdgeCell,
 flushOutlineEdgeSpans,
 calcAOLevel,
 aoLevelToFloat
} from './js/voxel-mesher-core.js';
import {createHorizonOcclusionCuller} from './js/occlusion-culler.js';
import {WATER_TICK_MS,createWaterSim,getWaterSurfaceHeight,buildWaterGeometryData,computeWaterSubmersion,stepWaterBuoyancyAndDrag} from './js/water.js';
const audio=createAudioEngine(settings);
function buildTerrainConfigFromSettings(){
 const minH=Math.max(-64,Math.min(-12,Math.round(Number.isFinite(Number(settings.terrainMinHeight))?Number(settings.terrainMinHeight):DEFAULT_TERRAIN_CONFIG.minHeight)));
 const maxH=Math.max(Math.max(minH+24,32),Math.min(128,Math.round(Number.isFinite(Number(settings.terrainMaxHeight))?Number(settings.terrainMaxHeight):DEFAULT_TERRAIN_CONFIG.maxHeight)));
 return {
  seed:Number.isFinite(Number(settings.terrainSeed))?(Math.round(Number(settings.terrainSeed))|0):DEFAULT_TERRAIN_CONFIG.seed,
  octaves:Math.max(1,Math.min(6,Math.round(Number(settings.terrainOctaves)||DEFAULT_TERRAIN_CONFIG.octaves))),
  frequency:Math.max(0.004,Math.min(0.05,Number.isFinite(Number(settings.terrainFrequency))?Number(settings.terrainFrequency):DEFAULT_TERRAIN_CONFIG.frequency)),
  lacunarity:Math.max(1.2,Math.min(3.5,Number.isFinite(Number(settings.terrainLacunarity))?Number(settings.terrainLacunarity):DEFAULT_TERRAIN_CONFIG.lacunarity)),
  persistence:Math.max(0.2,Math.min(0.85,Number.isFinite(Number(settings.terrainPersistence))?Number(settings.terrainPersistence):DEFAULT_TERRAIN_CONFIG.persistence)),
  amplitude:Math.max(0.25,Math.min(3.0,Number.isFinite(Number(settings.terrainAmplitude))?Number(settings.terrainAmplitude):DEFAULT_TERRAIN_CONFIG.amplitude)),
  scale:Math.max(0.25,Math.min(4.0,Number.isFinite(Number(settings.terrainScale))?Number(settings.terrainScale):DEFAULT_TERRAIN_CONFIG.scale)),
  warpStrength:Math.max(0,Math.min(64,Number.isFinite(Number(settings.terrainWarpStrength))?Number(settings.terrainWarpStrength):DEFAULT_TERRAIN_CONFIG.warpStrength)),
  minHeight:minH,
  maxHeight:maxH,
  seaLevel:0,
  cavesEnabled:settings.terrainCavesEnabled!==false,
  erosionEnabled:settings.terrainErosionEnabled!==false,
  riversEnabled:settings.terrainRiversEnabled!==false,
  cliffStyle:settings.terrainCliffStyle==='stone'?'stone':'dirt',
  biomeMapSpan:[1600,3400,5600].includes(Number(settings.terrainBiomeMapSpan))?Number(settings.terrainBiomeMapSpan):3400
 };
}
setTerrainConfig(buildTerrainConfigFromSettings());
const ampe=createAMPE();
const horizonCuller=createHorizonOcclusionCuller({binCount:256});
const cullSectorItems=[];
let autoRenderDist=14;
const SKY_BG_COLOR=new THREE.Color(0x6ab2ff);
const SKY_HORIZON_COLOR=new THREE.Color(0xa8d8ff);
const VOID_BG_COLOR=new THREE.Color(0x1e1e1e);
const DAY_CYCLE_SECONDS=1200; // Full day + night cycle = 20 minutes
const DAY_OUTLINE_COLOR=new THREE.Color(0x000000);
const NIGHT_OUTLINE_COLOR=new THREE.Color(0x000000);
const DAY_NIGHT_KEYS=[
 {t:0.00,sky:0xeaa276,hor:0xffcca2,sun:0xffaf6e,sunI:1.18,hSky:0xdcb9c6,hGnd:0x52453b,hI:1.00,sh:0.55},
 {t:0.05,sky:0x8ec3ff,hor:0xffddb8,sun:0xffe2b0,sunI:1.58,hSky:0xc2e2ff,hGnd:0x5c6648,hI:1.48,sh:0.94},
 {t:0.14,sky:0x76b8f2,hor:0xb9e2f5,sun:0xffefc4,sunI:1.72,hSky:0xbae0ff,hGnd:0x5d6a49,hI:1.68,sh:1.00},
 {t:0.25,sky:0x6eb3f0,hor:0xbfe4f7,sun:0xfff2cf,sunI:1.78,hSky:0xc2e4ff,hGnd:0x606e4b,hI:1.74,sh:1.00},
 {t:0.36,sky:0x74b7f0,hor:0xb9e1f2,sun:0xffebc0,sunI:1.70,hSky:0xbcdfff,hGnd:0x5c6948,hI:1.64,sh:1.00},
 {t:0.45,sky:0x8aadde,hor:0xf7bc84,sun:0xffc980,sunI:1.52,hSky:0xd6c3d4,hGnd:0x5a4c3f,hI:1.38,sh:0.92},
 {t:0.495,sky:0x65689e,hor:0xff925c,sun:0xff8c52,sunI:0.48,hSky:0xb08fb5,hGnd:0x36303a,hI:0.78,sh:0.18},
 {t:0.525,sky:0x2b345c,hor:0x5e557d,sun:0x8fa6d4,sunI:0.06,hSky:0x4b5b8a,hGnd:0x1e2438,hI:0.50,sh:0.00},
 {t:0.60,sky:0x131c38,hor:0x263459,sun:0x9eb8eb,sunI:0.44,hSky:0x3d507d,hGnd:0x171e30,hI:0.50,sh:0.42},
 {t:0.75,sky:0x0c1328,hor:0x1a2647,sun:0xaac4f5,sunI:0.52,hSky:0x3a4e7c,hGnd:0x141b2b,hI:0.48,sh:0.50},
 {t:0.90,sky:0x131b36,hor:0x243154,sun:0x9db6e8,sunI:0.44,hSky:0x3d507d,hGnd:0x171e30,hI:0.50,sh:0.42},
 {t:0.965,sky:0x2d365e,hor:0x73597a,sun:0xd9997c,sunI:0.06,hSky:0x565980,hGnd:0x232234,hI:0.54,sh:0.00},
 {t:0.985,sky:0x9e717c,hor:0xe69f7c,sun:0xff9c66,sunI:0.45,hSky:0x9c8299,hGnd:0x362f34,hI:0.74,sh:0.18},
 {t:1.00,sky:0xeaa276,hor:0xffcca2,sun:0xffaf6e,sunI:1.12,hSky:0xdcb9c6,hGnd:0x4b4039,hI:0.98,sh:0.52}
].map(k=>({
 t:k.t,
 sky:new THREE.Color(k.sky),
 hor:new THREE.Color(k.hor),
 sun:new THREE.Color(k.sun),
 sunI:k.sunI,
 hSky:new THREE.Color(k.hSky),
 hGnd:new THREE.Color(k.hGnd),
 hI:k.hI,
 sh:k.sh
}));
let worldTimeOfDay=((Number(settings.timeOfDay)%1)+1)%1;
if(!Number.isFinite(worldTimeOfDay))worldTimeOfDay=0.16;
const dnSky=new THREE.Color(),dnHor=new THREE.Color(),dnSun=new THREE.Color(),dnHSky=new THREE.Color(),dnHGnd=new THREE.Color(),dnDir=new THREE.Vector3(-0.4,0.85,0.34).normalize();
let dnSunI=1.72,dnHemiI=1.8,dnShadowFactor=1,dnDaylight=1;
const scene=new THREE.Scene();scene.background=SKY_BG_COLOR.clone();scene.fog=null;
// Keep gameplay coordinates unchanged while rendering every world unit at half size.
const worldRoot=new THREE.Group();worldRoot.scale.setScalar(1);worldRoot.matrixAutoUpdate=false;worldRoot.updateMatrix();scene.add(worldRoot);
const staticSectorRoot=new THREE.Group();staticSectorRoot.matrixAutoUpdate=false;staticSectorRoot.matrixWorldAutoUpdate=false;staticSectorRoot.updateMatrix();staticSectorRoot.updateMatrixWorld(true);worldRoot.add(staticSectorRoot);
const CAMERA_DISTANCE_SCALE=8;
const DEFAULT_CAMERA_DISTANCE=24*CAMERA_DISTANCE_SCALE;
const DEFAULT_HALF_HEIGHT=18;
// Keep terrain inside the camera depth range with clean precision while using a PerspectiveCamera matched to the existing framing.
const isoCamera=new THREE.PerspectiveCamera(2*Math.atan(DEFAULT_HALF_HEIGHT/DEFAULT_CAMERA_DISTANCE)*180/Math.PI,(window.innerHeight>window.innerWidth?window.innerHeight/Math.max(window.innerWidth,1):window.innerWidth/Math.max(window.innerHeight,1)),2,1500);
const camera=isoCamera;
camera.layers.enable(1);
let cameraYaw=Math.PI/4,cameraPitch=.82,cameraTargetYaw=cameraYaw,cameraTargetPitch=cameraPitch,cameraDistance=DEFAULT_CAMERA_DISTANCE,dragging=false,dragMoved=false,lastPointerX=0,lastPointerY=0;
let touchControls=null;
const bootRenderBackend=settings.renderBackend||'auto';
const {renderer,info:activeRenderInfo}=createConfiguredRenderer(THREE,bootRenderBackend);
renderer.setClearColor(scene.background,1);
let resolutionPercent=Math.max(25,Math.min(100,Number(settings.resolution)||100));
let renderScale=1,adaptiveResScale=1;
const isForceLandscape=()=>window.innerHeight>window.innerWidth;
const getViewWidth=()=>isForceLandscape()?window.innerHeight:window.innerWidth;
const getViewHeight=()=>isForceLandscape()?window.innerWidth:window.innerHeight;
const toViewCoords=(x,y)=>isForceLandscape()?[y,window.innerWidth-x]:[x,y];
const fromViewCoords=(vx,vy)=>isForceLandscape()?[window.innerWidth-vy,vx]:[vx,vy];
const toViewRect=r=>isForceLandscape()?{left:r.top,right:r.bottom,top:window.innerWidth-r.right,bottom:window.innerWidth-r.left,width:r.height,height:r.width}:r;
function applyResolution(){
 resolutionPercent=Math.max(25,Math.min(100,Number(settings.resolution)||100));
 settings.resolution=resolutionPercent;
 const qScale=settings.graphicsQuality==='low'?.82:1;
 const swCap=activeRenderInfo.isSoftware?1:2;
 const maxDpr=Math.max(1,Math.min(swCap,Number(settings.maxPixelRatio)||2));
 const baseDpr=Math.max(.5,Math.min(maxDpr,window.devicePixelRatio||1));
 const adapt=settings.adaptiveResolution?adaptiveResScale:1;
 renderScale=Math.max(.25,Math.min(maxDpr,baseDpr*(resolutionPercent/100)*qScale*adapt));
 renderer.setPixelRatio(renderScale);
 renderer.setSize(getViewWidth(),getViewHeight(),false);
}
applyResolution();
renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.shadowMap.enabled=false;isoCamera.zoom=1;isoCamera.updateProjectionMatrix();document.body.appendChild(renderer.domElement);
renderer.domElement.addEventListener('webglcontextlost',e=>{e.preventDefault();ampe.stats.contextLostCount++;if(pendingRafId){cancelAnimationFrame(pendingRafId);pendingRafId=0}if(pendingFrameTimer){clearTimeout(pendingFrameTimer);pendingFrameTimer=0}},false);
renderer.domElement.addEventListener('webglcontextrestored',()=>{lastShadowPX=NaN;lastShadowDirtyVer=-1;lastPushDNTime=-1;lastPushSky=-1;last=performance.now();nextFrameDeadline=0;scheduleNextFrame()},false);
const hemiLight=new THREE.HemisphereLight(0xd9efff,0x586344,1.8);scene.add(hemiLight);
const sun=new THREE.DirectionalLight(0xfff1d2,1.65);sun.position.set(-35,65,25);sun.castShadow=false;sun.shadow.mapSize.set(512,512);sun.shadow.camera.left=-42;sun.shadow.camera.right=42;sun.shadow.camera.top=42;sun.shadow.camera.bottom=-42;sun.shadow.bias=-0.00035;scene.add(sun);
let playerLightOn=false;
function isPlayerLightActive(){return false;}
const LIGHT_R=12,LIGHT_DIM=LIGHT_R*2+1,LIGHT_ATLAS_SIZE=LIGHT_DIM*5;
const lightAtlasData=new Uint8Array(LIGHT_ATLAS_SIZE*LIGHT_ATLAS_SIZE*4);
const lightTex=new THREE.DataTexture(lightAtlasData,LIGHT_ATLAS_SIZE,LIGHT_ATLAS_SIZE,THREE.RGBAFormat,THREE.UnsignedByteType);
lightTex.magFilter=THREE.NearestFilter;lightTex.minFilter=THREE.NearestFilter;
lightTex.wrapS=THREE.ClampToEdgeWrapping;lightTex.wrapT=THREE.ClampToEdgeWrapping;
lightTex.generateMipmaps=false;lightTex.flipY=false;lightTex.needsUpdate=true;
let SHADOW_MAP_SIZE=1024,SHADOW_HALF=Math.max(20,Math.min(64,Number(settings.shadowDistance)||40));
const SHADOW_DIST=110,SHADOW_FAR=240;
let USE_DEPTH_TEX_SHADOW=false,shadowDepthTex=null,shadowRT=null,shadowDepthMat=null;
if(renderer.capabilities.isWebGL2){
 try{
  shadowDepthTex=new THREE.DepthTexture(SHADOW_MAP_SIZE,SHADOW_MAP_SIZE,THREE.UnsignedIntType);
  shadowDepthTex.format=THREE.DepthFormat;
  shadowDepthTex.minFilter=THREE.NearestFilter;
  shadowDepthTex.magFilter=THREE.NearestFilter;
  shadowRT=new THREE.WebGLRenderTarget(SHADOW_MAP_SIZE,SHADOW_MAP_SIZE,{
   minFilter:THREE.NearestFilter,
   magFilter:THREE.NearestFilter,
   format:THREE.RGBAFormat,
   type:THREE.UnsignedByteType,
   depthBuffer:true,
   stencilBuffer:false,
   depthTexture:shadowDepthTex
  });
  shadowDepthMat=new THREE.ShaderMaterial({
   vertexShader:'void main(){gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
   fragmentShader:'void main(){}',
   colorWrite:false,
   depthWrite:true,
   side:THREE.FrontSide
  });
  USE_DEPTH_TEX_SHADOW=true;
 }catch{
  if(shadowDepthTex){shadowDepthTex.dispose();shadowDepthTex=null}
  if(shadowRT){shadowRT.dispose();shadowRT=null}
  USE_DEPTH_TEX_SHADOW=false;
 }
}
if(!USE_DEPTH_TEX_SHADOW){
 shadowRT=new THREE.WebGLRenderTarget(SHADOW_MAP_SIZE,SHADOW_MAP_SIZE,{
  minFilter:THREE.NearestFilter,
  magFilter:THREE.NearestFilter,
  format:THREE.RGBAFormat,
  type:THREE.UnsignedByteType,
  depthBuffer:true,
  stencilBuffer:false
 });
 shadowDepthMat=new THREE.MeshDepthMaterial({depthPacking:THREE.RGBADepthPacking,side:THREE.FrontSide});
}
const shadowCam=new THREE.OrthographicCamera(-SHADOW_HALF,SHADOW_HALF,SHADOW_HALF,-SHADOW_HALF,4,SHADOW_FAR);
shadowCam.layers.set(2);
camera.layers.enable(2);
const shadowFrustum=new THREE.Frustum(),shadowViewProj=new THREE.Matrix4();
const shadowBiasMatrix=new THREE.Matrix4().set(
 0.5,0,0,0.5,
 0,0.5,0,0.5,
 0,0,0.5,0.5,
 0,0,0,1
);
const shadowMatrix=new THREE.Matrix4(),shadowRight=new THREE.Vector3(),shadowUp=new THREE.Vector3(),shadowCenter=new THREE.Vector3(),shadowPrevClearColor=new THREE.Color();
const hiddenShadowObjs=[];
const miningUniforms={
 uMiningActive:{value:0},
 uPlayerWorld:{value:new THREE.Vector3(0,0,0)},
 uFeetY:{value:0},
 uCamHoriz:{value:new THREE.Vector2(-Math.SQRT1_2,-Math.SQRT1_2)},
 uCaveRadius:{value:settings.miningRadius??20},
 uCaveHeight:{value:settings.miningHeight??8},
 uCaveDepth:{value:20},
 uHemiSky:{value:new THREE.Color(0xd9efff).multiplyScalar(1.8/Math.PI)},
 uHemiGround:{value:new THREE.Color(0x586344).multiplyScalar(1.8/Math.PI)},
 uSunColor:{value:new THREE.Color(0xfff1d2).multiplyScalar(1.65/Math.PI)},
 uSunDir:{value:new THREE.Vector3(-35,65,25).normalize()},
 uOutlineColor:{value:new THREE.Color(0x000000)},
 uPlayerLightPos:{value:new THREE.Vector3(0,0,0)},
 uPlayerLightIntensity:{value:0},
 uLightTex:{value:lightTex},
 uLightOrigin:{value:new THREE.Vector3(0,0,0)},
 uLightReady:{value:0},
 uCaveOccludeActive:{value:0},
 uTransparencyOpacity:{value:settings.transparencyOpacity/100},
 uTransparencyRadius:{value:settings.transparencyRadius??20},
 uOutlineWidth:{value:settings.outlineWidth??0.04},
 uTileGridEnabled:{value:settings.tileGridEnabled===false?0:1},
 uTileGridOpacity:{value:Math.max(0,Math.min(0.4,(Number.isFinite(Number(settings.tileGridOpacity))?Number(settings.tileGridOpacity):14)/100))},
 uSeaLevel:{value:0},
 uToCam:{value:new THREE.Vector3(0.5,0.7,0.5).normalize()},
 uPlayerCenter:{value:new THREE.Vector3(0,0,0)},
 uFogColor:{value:SKY_BG_COLOR.clone()},
 uFogHorizonColor:{value:SKY_HORIZON_COLOR.clone()},
 uFogStart:{value:112},
 uFogStartSq:{value:112*112},
 uFogEnd:{value:224},
 uFogInvSpan:{value:1/112},
 uFogEnabled:{value:settings.fogEnabled===false?0:1},
 uFogDensity:{value:(Number(settings.fogDensity)??100)/100},
 uFogHeightFalloff:{value:(Number(settings.fogHeightFalloff)??0)/100},
 uShadowMap:{value:USE_DEPTH_TEX_SHADOW?shadowDepthTex:shadowRT.texture},
 uShadowMatrix:{value:shadowMatrix},
 uShadowEnabled:{value:settings.shadowsEnabled?1:0},
 uShadowOpacity:{value:(settings.shadowOpacity??55)/100},
 uShadowSoftness:{value:(Number(settings.shadowSoftness)??50)/100},
 uShadowBias:{value:(Number(settings.shadowBias)??50)/100},
 uShadowTint:{value:new THREE.Color(0.58,0.78,1.18)},
 uShadowTexelSize:{value:1/SHADOW_MAP_SIZE},
 uShadowTexelWorld:{value:(SHADOW_HALF*2)/SHADOW_MAP_SIZE},
 uShadowFadeStart:{value:SHADOW_HALF*0.78},
 uShadowFadeEnd:{value:SHADOW_HALF*0.98},
 uShadowCenter:{value:shadowCenter},
 uShadowRange:{value:SHADOW_HALF},
 uHalfVec:{value:new THREE.Vector3(-35,65,25).normalize().add(new THREE.Vector3(0.5,0.7,0.5).normalize()).normalize()},
 uSunHorizNorm:{value:new THREE.Vector2(-35,25).normalize()},
 uShadowQuality:{value:settings.shadowQuality==='low'||settings.shadowQuality==='medium'?0:settings.shadowQuality==='ultra'?2:1},
 uSmoothLighting:{value:settings.smoothLighting?1:0},
 uBrightness:{value:(Number(settings.brightness)??100)/100},
 uQualityLevel:{value:settings.graphicsQuality==='low'?0:settings.graphicsQuality==='medium'?1:2},
 uAmbientOcclusion:{value:settings.ambientOcclusion===false?0:1},
 uSimpleLighting:{value:settings.simpleLighting?1:0},
 uToneMapping:{value:settings.toneMappingCurve===false?0:1},
 uSimpleTorch:{value:settings.simpleTorch?1:0},
 uSimpleFog:{value:settings.simpleFog?1:0},
 uShadowFilterMode:{value:settings.shadowFilterMode==='hard'?0:settings.shadowFilterMode==='pcf4'?1:2},
 uDiscardUnlitVoid:{value:settings.discardUnlitVoid?1:0},
 uEnhancedShaders:{value:settings.enhancedShaders?1:0},
 uShaderQuality:{value:settings.shaderQuality==='ultra'?2:settings.shaderQuality==='high'?1:0},
 uShaderSpecular:{value:(settings.shaderSpecular??55)/100},
 uShaderRimLight:{value:(settings.shaderRimLight??45)/100},
 uShaderMicroDetail:{value:(settings.shaderMicroDetail??50)/100},
 uShaderAerialScattering:{value:(settings.shaderAerialScattering??60)/100},
 uShaderVibrancy:{value:(settings.shaderVibrancy??105)/100},
 uShaderSunBloom:{value:(settings.shaderSunBloom??40)/100}
};
let miningMode=false,smoothCaveOcclude=0,caveOccludeTarget=0,cachedOccludeKey='';
const camHorizVec=new THREE.Vector2(),toCamVec=new THREE.Vector3();
function syncHalfVecUniform(){
 miningUniforms.uHalfVec.value.copy(miningUniforms.uSunDir.value).add(miningUniforms.uToCam.value).normalize();
}
function syncSunHorizUniform(){
 const sx=miningUniforms.uSunDir.value.x,sz=miningUniforms.uSunDir.value.z;
 const len=Math.sqrt(sx*sx+sz*sz);
 if(len>0.001)miningUniforms.uSunHorizNorm.value.set(sx/len,sz/len);
 else miningUniforms.uSunHorizNorm.value.set(0,0);
}
const terrainVertexShader=`
attribute float aSkyLight;
attribute float aAO;
varying vec3 vColor;
varying vec3 vNormalDir;
varying vec3 vWorldPos;
varying float vSkyLight;
varying float vAO;
 void main() {
 vColor = color;
 vSkyLight = aSkyLight;
 vAO = aAO;
 vNormalDir = normal;
 vec4 worldPosition = modelMatrix * vec4(position, 1.0);
 vWorldPos = worldPosition.xyz;
 gl_Position = projectionMatrix * viewMatrix * worldPosition;
}
`;
const caveCutHelpers=`
uniform float uMiningActive;
uniform vec3 uPlayerWorld;
uniform float uFeetY;
uniform vec2 uCamHoriz;
uniform float uCaveRadius;
uniform float uCaveHeight;
uniform float uCaveDepth;
uniform float uCaveOccludeActive;
uniform float uTransparencyOpacity;
uniform float uTransparencyRadius;
uniform vec3 uToCam;
uniform vec3 uPlayerCenter;

bool isOutsideCaveSlice(vec3 wp, vec3 rawNormal) {
 if (uMiningActive < 0.5) return false;
 vec3 voxel = floor(wp - rawNormal * 0.05);
 vec3 blockCenter = voxel + 0.5;
 vec2 deltaXZ = blockCenter.xz - uPlayerWorld.xz;
 if (abs(deltaXZ.x) > uCaveRadius + 0.502 || abs(deltaXZ.y) > uCaveRadius + 0.502) return true;
 if (blockCenter.y < uFeetY - uCaveDepth - 0.502 || blockCenter.y > uFeetY + uCaveHeight + 0.502) return true;
 float r = max(0.5, uTransparencyRadius);
 vec3 v = blockCenter - uPlayerCenter;
 float t = dot(v, uToCam);
 if (uToCam.y >= -0.15) {
  // Looking down or level: keep floor blocks below the player visible in all directions,
  // keep back/side walls & overhead ceiling visible, and clear camera-side blocks along the sightline cone up to r.
  if (voxel.y < floor(uFeetY + 0.05)) return false;
 } else {
  // Looking up from below: keep the overhead ceiling visible in all directions and clear camera-side blocks below within r.
  if (voxel.y >= floor(uFeetY + 1.5)) return false;
 }
 if (t > 0.55) {
  float maxPerp = min(r, 1.15 + max(0.0, t - 0.55) * 0.85);
  vec3 perp = v - uToCam * t;
  if (dot(perp, perp) < maxPerp * maxPerp) return true;
 }
 return false;
}

bool isCameraSideOccluded(vec3 wp, vec3 rawNormal, bool isOutline) {
 if (uMiningActive >= 0.5 || uCaveOccludeActive < 0.5) return false;
 // uTransparencyOpacity: 0.0 = 0% transparent (solid), 1.0 = 100% transparent (hidden).
 if (uTransparencyOpacity <= 0.001) return false;
 vec3 voxel = floor(wp - rawNormal * 0.05);
 if (uToCam.y >= -0.15) {
  if (voxel.y < floor(uFeetY + 0.05)) return false;
 } else {
  if (voxel.y >= floor(uFeetY + 1.5)) return false;
 }
 vec3 blockCenter = voxel + 0.5;
 vec3 v = blockCenter - uPlayerCenter;
 float t = dot(v, uToCam);
 float r = max(0.5, uTransparencyRadius);
 if (isOutline) {
  vec3 vo = wp - uPlayerCenter;
  float to = dot(vo, uToCam);
  if (to <= 0.55) return false;
  vec3 po = vo - uToCam * to;
  float ro = max(0.45, min(r, 1.15 + max(0.0, to - 0.55) * 0.85) - 0.02);
  return dot(po, po) < ro * ro;
 }
 if (t <= 0.55) return false;
 float maxPerp = min(r, 1.15 + max(0.0, t - 0.55) * 0.85);
 vec3 perp = v - uToCam * t;
 return dot(perp, perp) < maxPerp * maxPerp;
}
`;
const lightAtlasHelpers=`
uniform sampler2D uLightTex;
uniform vec3 uLightOrigin;
uniform float uLightReady;
uniform float uSmoothLighting;
uniform float uSimpleTorch;

vec2 fetchLightCell(vec3 local) {
 if (local.x < 0.0 || local.x > 24.0 || local.y < 0.0 || local.y > 24.0 || local.z < 0.0 || local.z > 24.0) {
  return vec2(-1.0);
 }
 float sy = floor(local.y * 0.2);
 float sx = local.y - sy * 5.0;
 vec2 uv = (vec2(sx * 25.0 + local.x, sy * 25.0 + local.z) + 0.5) * 0.008;
 vec4 s = texture2D(uLightTex, uv);
 return s.a > 0.5 ? s.rg : vec2(-1.0);
}

vec2 sampleLightAtlas(vec3 samplePos) {
 if (uLightReady < 0.5) return vec2(0.0);
 if (uSmoothLighting < 0.5 || uSimpleTorch > 0.5) {
  vec2 flatCell = fetchLightCell(floor(samplePos - uLightOrigin + 12.0));
  return flatCell.x >= 0.0 ? flatCell : vec2(0.0);
 }
 vec3 p = samplePos - uLightOrigin + 12.0 - 0.5;
 vec3 i0 = floor(p);
 vec3 f = clamp(p - i0, 0.0, 1.0);
 vec2 sum = vec2(0.0);
 float wSum = 0.0;
 for (int dx = 0; dx <= 1; dx++) {
  float wx = dx == 0 ? (1.0 - f.x) : f.x;
  for (int dy = 0; dy <= 1; dy++) {
   float wy = dy == 0 ? (1.0 - f.y) : f.y;
   for (int dz = 0; dz <= 1; dz++) {
    float wz = dz == 0 ? (1.0 - f.z) : f.z;
    vec2 cell = fetchLightCell(i0 + vec3(float(dx), float(dy), float(dz)));
    if (cell.x >= 0.0) {
     float w = wx * wy * wz;
     sum += cell * w;
     wSum += w;
    }
   }
  }
 }
 if (wSum > 0.0001) return sum / wSum;
 vec2 c = fetchLightCell(floor(samplePos - uLightOrigin + 12.0));
 return c.x >= 0.0 ? c : vec2(0.0);
}
`;
function buildTerrainLightingHelpers(isEnhanced){
 return `
${lightAtlasHelpers}
uniform vec3 uHemiSky;
uniform vec3 uHemiGround;
uniform vec3 uSunColor;
uniform vec3 uSunDir;
uniform vec3 uPlayerLightPos;
uniform float uPlayerLightIntensity;
varying vec3 vColor;
varying vec3 vNormalDir;
varying vec3 vWorldPos;
varying float vSkyLight;
varying float vAO;

float computePlayerLightFactor(vec3 worldPos, vec3 n) {
 if (uPlayerLightIntensity <= 0.001) return 0.0;
 vec3 toLight = uPlayerLightPos - worldPos;
 float distSq = dot(toLight, toLight);
 if (distSq > 132.25) return 0.0;
 vec2 vis = sampleLightAtlas(worldPos + n * 0.42);
 float directVis = vis.r;
 float bounceVis = vis.g;
 float dist = sqrt(max(distSq, 0.0001));
 if (dist < 2.8) bounceVis = max(bounceVis, smoothstep(2.8, 0.65, dist) * 0.34);
 if (directVis <= 0.001 && bounceVis <= 0.001) return 0.0;
 vec3 lDir = toLight / dist;
 float atten = uPlayerLightIntensity / (1.0 + distSq * 0.14);
 float rangeFade = clamp(1.0 - dist / 12.0, 0.0, 1.0);
 rangeFade = rangeFade * rangeFade * rangeFade * (rangeFade * (rangeFade * 6.0 - 15.0) + 10.0);
 float lambert = max(dot(n, lDir), 0.42);
 return (directVis * lambert * 1.38 + bounceVis * 0.80) * atten * rangeFade;
}

uniform vec3 uFogColor;
uniform vec3 uFogHorizonColor;
uniform float uFogStart;
uniform float uFogStartSq;
uniform float uFogEnd;
uniform float uFogInvSpan;
uniform float uFogEnabled;
uniform float uFogDensity;
uniform float uFogHeightFalloff;
uniform float uSimpleFog;
uniform vec2 uSunHorizNorm;
${isEnhanced?`
uniform float uShaderQuality;
uniform float uShaderSpecular;
uniform float uShaderRimLight;
uniform float uShaderMicroDetail;
uniform float uShaderAerialScattering;
uniform float uShaderVibrancy;
uniform float uShaderSunBloom;
`:''}

vec3 applyWorldFog(vec3 col, vec3 worldPos) {
 if (uFogEnabled < 0.5) return col;
 vec2 fd = worldPos.xz - uPlayerCenter.xz;
 float distSq = dot(fd, fd);
 if (distSq <= uFogStartSq) return col;
 float dist = sqrt(distSq);
 float f = clamp((dist - uFogStart) * uFogInvSpan, 0.0, 1.0);
 f = f * f * (3.0 - 2.0 * f);
 float mid = f * (1.0 - f) * 4.0;
 float hScale = 1.0;
 if (uFogHeightFalloff > 0.001) {
  float dh = max(0.0, worldPos.y - 62.0);
  hScale = mix(1.0, exp(-dh * 0.032), uFogHeightFalloff);
 }
 vec3 shade = uSimpleFog > 0.5 ? uFogColor : mix(uFogColor, uFogHorizonColor, 0.25 + mid * 0.45);
 ${isEnhanced?`
 if (uShaderAerialScattering > 0.001) {
  float sunAlign = clamp(dot(fd / dist, uSunHorizNorm), 0.0, 1.0);
  if (sunAlign > 0.001) {
   shade += uSunColor * (pow(sunAlign, 3.2) * 0.38 * uShaderAerialScattering * (0.28 + 0.72 * mid));
  }
 }
 `:''}
 float blend = clamp(f * (0.76 + 0.24 * f) * uFogDensity * hScale, 0.0, 1.0);
 return mix(col, shade, blend);
}

uniform sampler2D uShadowMap;
uniform mat4 uShadowMatrix;
uniform float uShadowEnabled;
uniform float uShadowOpacity;
uniform float uShadowSoftness;
uniform float uShadowBias;
uniform vec3 uShadowTint;
uniform float uShadowTexelSize;
uniform float uShadowTexelWorld;
uniform float uShadowFadeStart;
uniform float uShadowFadeEnd;
uniform vec3 uShadowCenter;
uniform float uShadowRange;
uniform float uShadowQuality;
uniform float uShadowFilterMode;
uniform vec3 uHalfVec;
uniform float uAmbientOcclusion;
uniform float uSimpleLighting;
uniform float uToneMapping;
uniform float uBrightness;
uniform float uQualityLevel;

${USE_DEPTH_TEX_SHADOW?'#define USE_DEPTH_TEX_SHADOW 1':''}
const vec4 K_UNPACK_DEPTH = (255.0 / 256.0) / vec4(256.0 * 256.0 * 256.0, 256.0 * 256.0, 256.0, 1.0);

float sampleShadowDepth(vec2 uv) {
#ifdef USE_DEPTH_TEX_SHADOW
 return texture2D(uShadowMap, uv).r;
#else
 return dot(texture2D(uShadowMap, uv), K_UNPACK_DEPTH);
#endif
}

float computeSunShadow(vec3 worldPos, vec3 n, float skyLight, float rawNdl) {
 if (uShadowEnabled < 0.5 || uShadowOpacity <= 0.001 || skyLight <= 0.05) return 0.0;
 float faceLight = smoothstep(-0.08, 0.12, rawNdl);
 if (faceLight <= 0.001) return 0.0;
 vec3 dCenter = worldPos - uShadowCenter;
 float edgeDist = max(abs(dCenter.x), max(abs(dCenter.z), abs(dCenter.y) * 0.5));
 float edgeFade = 1.0 - smoothstep(uShadowFadeStart, uShadowFadeEnd, edgeDist);
 if (edgeFade <= 0.001) return 0.0;
 float ndl = max(rawNdl, 0.0);
 float normalOffset = clamp(uShadowTexelWorld * (0.24 + 0.36 * (1.0 - ndl)), 0.012, 0.065);
 vec3 proj = (uShadowMatrix * vec4(worldPos + n * normalOffset, 1.0)).xyz;
 if (proj.x < 0.0 || proj.x > 1.0 || proj.y < 0.0 || proj.y > 1.0 || proj.z < 0.0 || proj.z > 1.0) return 0.0;
 float biasScale = mix(0.35, 2.1, uShadowBias);
 float bias = ((uShadowQuality > 1.5 ? 0.00028 : 0.00042) + 0.00055 * (1.0 - ndl)) * biasScale;
 float receiverZ = proj.z - bias;
 float weight = uShadowOpacity * edgeFade * faceLight;
 if (uShadowFilterMode < 0.5 || uShadowQuality < 0.5 || uSmoothLighting < 0.5 || uQualityLevel < 0.5) {
  return (receiverZ > sampleShadowDepth(proj.xy) ? 1.0 : 0.0) * weight;
 }
 float sum = 0.0;
 float softScale = mix(0.45, 2.25, uShadowSoftness);
 float ts = uShadowTexelSize * (uShadowQuality > 1.5 ? 1.25 : 1.1) * softScale;
 vec2 uv = proj.xy;
 ${isEnhanced?`
 if (uShadowFilterMode < 1.5) {
  float ht = ts * 0.5;
  sum += (receiverZ > sampleShadowDepth(uv + vec2(-ht, -ht)) ? 1.0 : 0.0);
  sum += (receiverZ > sampleShadowDepth(uv + vec2(ht, -ht)) ? 1.0 : 0.0);
  sum += (receiverZ > sampleShadowDepth(uv + vec2(-ht, ht)) ? 1.0 : 0.0);
  sum += (receiverZ > sampleShadowDepth(uv + vec2(ht, ht)) ? 1.0 : 0.0);
  return (sum * 0.25) * weight;
 }
 for (int dx = -1; dx <= 1; dx++) {
  float ox = float(dx) * ts;
  for (int dy = -1; dy <= 1; dy++) {
   sum += (receiverZ > sampleShadowDepth(uv + vec2(ox, float(dy) * ts)) ? 1.0 : 0.0);
  }
 }
 return (sum * 0.11111111) * weight;
 `:`
 float ht = ts * 0.5;
 sum += (receiverZ > sampleShadowDepth(uv + vec2(-ht, -ht)) ? 1.0 : 0.0);
 sum += (receiverZ > sampleShadowDepth(uv + vec2(ht, -ht)) ? 1.0 : 0.0);
 sum += (receiverZ > sampleShadowDepth(uv + vec2(-ht, ht)) ? 1.0 : 0.0);
 sum += (receiverZ > sampleShadowDepth(uv + vec2(ht, ht)) ? 1.0 : 0.0);
 return (sum * 0.25) * weight;
 `}
}

${isEnhanced?`
vec3 computeVoxelLightWithLocal(vec3 baseCol, vec3 n, vec3 worldPos, float skyLight, float localAmt) {
 float hemiMix = 0.5 * n.y + 0.5;
 vec3 indirect = uSimpleLighting > 0.5 ? uHemiSky : mix(uHemiGround, uHemiSky, hemiMix);
 float sunDot = dot(n, uSunDir);
 float sh = computeSunShadow(worldPos, n, skyLight, sunDot);
 float ndlRaw = max(sunDot, 0.0);
 float isTop = smoothstep(0.35, 0.85, n.y);
 float ndlSmooth = mix(clamp(sunDot * 0.50 + 0.18, 0.0, 1.0), clamp(sunDot * 0.72 + 0.30, 0.0, 1.0), isTop);
 float ndl = uSimpleLighting > 0.5 ? ndlRaw : mix(ndlRaw, ndlSmooth, uSmoothLighting);
 vec3 skyShadowFill = mix(vec3(1.0), uShadowTint, sh * 0.92);
 vec3 direct = uSunColor * ndl * (1.0 - sh);
 float bounceSun = (1.0 - sh * 0.78) * 0.06 * smoothstep(-0.35, 0.85, sunDot);
 vec3 skyLighting = (indirect * skyShadowFill * (1.0 - sh * 0.34) + direct + uSunColor * bounceSun) * skyLight;
 vec3 localLighting = vec3(1.0, 0.84, 0.56) * (localAmt + 0.09 * smoothstep(0.0, 0.85, localAmt));
 float rawAo = mix(1.0, vAO, uSmoothLighting * uAmbientOcclusion);
 float ao = rawAo < 0.999 ? pow(max(rawAo, 0.0), 1.32) : 1.0;
 vec3 lit = baseCol * ao * (skyLighting + localLighting) * uBrightness;
 if (skyLight > 0.08) {
  float spec = pow(max(dot(n, uHalfVec), 0.0), uShaderQuality > 1.5 ? 28.0 : 20.0) * (1.0 - sh) * (0.16 * uShaderSpecular);
  float f1 = 1.0 - max(dot(n, uToCam), 0.0);
  float fresnel = (f1 * f1 * f1) * (0.18 * uShaderRimLight);
  float sd = max(sunDot, 0.0);
  float sunBloom = (sd * sd) * (1.0 - sh) * (0.12 * uShaderSunBloom);
  float sssWrap = smoothstep(-0.25, 0.90, sunDot) * (1.0 - sh * 0.72) * clamp(n.y * 0.5 + 0.5, 0.25, 1.0) * (0.085 * uShaderSunBloom);
  lit += (uSunColor * (spec + sunBloom) + baseCol * uSunColor * sssWrap + mix(uHemiSky, uFogHorizonColor, 0.35) * fresnel) * skyLight * ao;
 }
 if (abs(uShaderVibrancy - 1.0) > 0.005) {
  float lum = dot(lit, vec3(0.2126, 0.7152, 0.0722));
  lit = max(vec3(0.0), mix(vec3(lum), lit, uShaderVibrancy));
 }
 if (uToneMapping < 0.5) return lit;
 vec3 x = max(vec3(0.0), lit * (uShaderQuality > 1.5 ? 0.88 : 0.84));
 return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}
`:`
vec3 computeVoxelLightWithLocal(vec3 baseCol, vec3 n, vec3 worldPos, float skyLight, float localAmt) {
 float hemiMix = 0.5 * n.y + 0.5;
 vec3 indirect = uSimpleLighting > 0.5 ? uHemiSky : mix(uHemiGround, uHemiSky, hemiMix);
 float sunDot = dot(n, uSunDir);
 float sh = computeSunShadow(worldPos, n, skyLight, sunDot);
 float ndlRaw = max(sunDot, 0.0);
 float isTop = smoothstep(0.35, 0.85, n.y);
 float ndlSmooth = mix(clamp(sunDot * 0.52 + 0.20, 0.0, 1.0), clamp(sunDot * 0.72 + 0.30, 0.0, 1.0), isTop);
 float ndl = uSimpleLighting > 0.5 ? ndlRaw : mix(ndlRaw, ndlSmooth, uSmoothLighting);
 vec3 skyShadowFill = mix(vec3(1.0), uShadowTint, sh * 0.90);
 vec3 direct = uSunColor * ndl * (1.0 - sh);
 vec3 skyLighting = (indirect * skyShadowFill * (1.0 - sh * 0.28) + direct) * skyLight;
 vec3 localLighting = vec3(1.0, 0.84, 0.56) * localAmt;
 float rawAo = mix(1.0, vAO, uSmoothLighting * uAmbientOcclusion);
 float ao = rawAo < 0.999 ? pow(max(rawAo, 0.0), 1.25) : 1.0;
 vec3 lit = baseCol * ao * (skyLighting + localLighting) * uBrightness;
 if (uToneMapping < 0.5) return lit;
 vec3 x = max(vec3(0.0), lit * 0.86);
 return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}
`}
`;
}
const terrainLightingHelpers=buildTerrainLightingHelpers(true);
const terrainLightingHelpersStd=buildTerrainLightingHelpers(false);
const tileGridHelpers=`
uniform float uTileGridEnabled;
uniform float uTileGridOpacity;
vec3 applyTileGrid(vec3 col, vec3 wp, vec3 n) {
 if (uTileGridEnabled < 0.5 || uTileGridOpacity < 0.001) return col;
 vec2 distXZ = wp.xz - uPlayerCenter.xz;
 float d2 = dot(distXZ, distXZ);
 float fade = 1.0 - smoothstep(900.0, 9216.0, d2);
 if (fade <= 0.002) return col;
 float lineMask = 0.0;
 float weight = 1.0;
 if (abs(n.y) > 0.75) {
  vec2 g = abs(fract(wp.xz - 0.5) - 0.5) / max(fwidth(wp.xz), vec2(0.0005));
  lineMask = 1.0 - min(min(g.x, g.y), 1.0);
 } else {
  vec2 faceUV = abs(n.x) > 0.5 ? wp.zy : wp.xy;
  vec2 g = abs(fract(faceUV - 0.5) - 0.5) / max(fwidth(faceUV), vec2(0.0005));
  lineMask = 1.0 - min(min(g.x, g.y), 1.0);
  weight = 0.42;
 }
 float amt = lineMask * uTileGridOpacity * weight * fade;
 return mix(col, col * 0.42, clamp(amt, 0.0, 0.65));
}
`;
function makeTerrainCutoutMaterial(isEnhanced){
 const helpers=isEnhanced?terrainLightingHelpers:terrainLightingHelpersStd;
 const m=new THREE.ShaderMaterial({
  vertexColors:true,
  side:THREE.FrontSide,
  transparent:false,
  depthTest:true,
  depthWrite:true,
  vertexShader:terrainVertexShader,
  fragmentShader:`
${caveCutHelpers}
${helpers}
${tileGridHelpers}
uniform float uDiscardUnlitVoid;
void main() {
 if (isOutsideCaveSlice(vWorldPos, vNormalDir) || isCameraSideOccluded(vWorldPos, vNormalDir, false)) {
  discard;
 }
 vec3 n = gl_FrontFacing ? vNormalDir : -vNormalDir;
 float localAmt = computePlayerLightFactor(vWorldPos, n);
 float effectiveSky = vSkyLight;
 float totalLight = effectiveSky + localAmt;
 if (totalLight <= 0.008) {
  // Keep only immediate cave floor/wall/ceiling beside the player black when unlit; discard distant unlit void blocks.
  vec3 pd = vWorldPos - uPlayerCenter;
  if (uDiscardUnlitVoid > 0.5 || dot(pd, pd) > 5.5225) discard;
  gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
  #include <colorspace_fragment>
  return;
 }
 vec3 lit = computeVoxelLightWithLocal(vColor, n, vWorldPos, effectiveSky, localAmt);
 lit = applyTileGrid(lit, vWorldPos, n);
 lit = applyWorldFog(lit, vWorldPos);
 gl_FragColor = vec4(lit, 1.0);
 #include <colorspace_fragment>
}
`
 });
 m.extensions={derivatives:true};
 m.uniforms=miningUniforms;
 return m;
}
function makeTerrainEarlyZMaterial(isEnhanced){
 const helpers=isEnhanced?terrainLightingHelpers:terrainLightingHelpersStd;
 const m=new THREE.ShaderMaterial({
  vertexColors:true,
  side:THREE.FrontSide,
  transparent:false,
  depthTest:true,
  depthWrite:true,
  vertexShader:terrainVertexShader,
  fragmentShader:`
uniform vec3 uPlayerCenter;
uniform vec3 uToCam;
${helpers}
${tileGridHelpers}
void main() {
 vec3 lit = computeVoxelLightWithLocal(vColor, vNormalDir, vWorldPos, vSkyLight, computePlayerLightFactor(vWorldPos, vNormalDir));
 lit = applyTileGrid(lit, vWorldPos, vNormalDir);
 lit = applyWorldFog(lit, vWorldPos);
 gl_FragColor = vec4(lit, 1.0);
 #include <colorspace_fragment>
}
`
 });
 m.extensions={derivatives:true};
 m.uniforms=miningUniforms;
 return m;
}
const mat=makeTerrainCutoutMaterial(true);
const matStd=makeTerrainCutoutMaterial(false);

const terrainOutlineMat=new THREE.ShaderMaterial({
 side:THREE.FrontSide,
 transparent:false,
 depthTest:true,
 depthWrite:false,
 polygonOffset:true,
 polygonOffsetFactor:-1,
 polygonOffsetUnits:-2,
 vertexShader:`
attribute float aSkyLight;
varying vec3 vWorldPos;
varying float vSkyLight;
void main() {
 vSkyLight = aSkyLight;
 vec4 worldPosition = vec4(position, 1.0);
 vWorldPos = worldPosition.xyz;
 gl_Position = projectionMatrix * viewMatrix * worldPosition;
}
`,
 fragmentShader:`
${caveCutHelpers}
${lightAtlasHelpers}
uniform vec3 uOutlineColor;
uniform vec3 uPlayerLightPos;
uniform float uPlayerLightIntensity;
uniform vec3 uFogColor;
uniform vec3 uFogHorizonColor;
uniform float uFogStart;
uniform float uFogStartSq;
uniform float uFogEnd;
uniform float uFogInvSpan;
uniform float uFogEnabled;
uniform float uSimpleFog;
uniform float uBrightness;
varying vec3 vWorldPos;
varying float vSkyLight;
void main() {
 if (isOutsideCaveSlice(vWorldPos, vec3(0.0, 1.0, 0.0)) || isCameraSideOccluded(vWorldPos, vec3(0.0, 1.0, 0.0), true)) {
  discard;
 }
 float lightAmt = vSkyLight;
 if (uPlayerLightIntensity > 0.001) {
  float distSq = dot(uPlayerLightPos - vWorldPos, uPlayerLightPos - vWorldPos);
  if (distSq < 144.0) {
   vec2 vis = sampleLightAtlas(vWorldPos + vec3(0.0, 0.12, 0.0));
   float occ = max(vis.r, vis.g * 0.55);
   if (occ > 0.001) {
    float dist = sqrt(max(distSq, 0.0001));
    float fade = clamp(1.0 - dist / 12.0, 0.0, 1.0);
    lightAmt += occ * uPlayerLightIntensity * fade * fade / (1.0 + distSq * 0.16);
   }
  }
 }
 if (lightAmt <= 0.008) {
  discard;
 }
 vec3 outCol = uOutlineColor * clamp(lightAmt, 0.0, 1.0) * uBrightness;
 if (uFogEnabled > 0.5) {
  vec2 fd = vWorldPos.xz - uPlayerCenter.xz;
  float fDistSq = dot(fd, fd);
  if (fDistSq > uFogStartSq) {
   float fDist = sqrt(fDistSq);
   float f = clamp((fDist - uFogStart) * uFogInvSpan, 0.0, 1.0);
   f = f * f * (3.0 - 2.0 * f);
   float mid = f * (1.0 - f) * 4.0;
   vec3 fogCol = uSimpleFog > 0.5 ? uFogColor : mix(uFogColor, uFogHorizonColor, 0.25 + mid * 0.45);
   outCol = mix(outCol, fogCol, min(0.94, f * (0.78 + 0.22 * f)));
  }
 }
 gl_FragColor = vec4(outCol, 1.0);
 #include <colorspace_fragment>
}
`
});
terrainOutlineMat.uniforms=miningUniforms;
// Zero-visual-change Early-Z fast-path shader variants for unedited surface sectors
// (no discard instruction => unlocks GPU hardware Early-Z / Hi-Z hidden-surface rejection).
const matEarlyZ=makeTerrainEarlyZMaterial(true);
const matStdEarlyZ=makeTerrainEarlyZMaterial(false);
const terrainOutlineMatEarlyZ=new THREE.ShaderMaterial({
 side:THREE.FrontSide,
 transparent:false,
 depthTest:true,
 depthWrite:false,
 polygonOffset:true,
 polygonOffsetFactor:-1,
 polygonOffsetUnits:-2,
 vertexShader:`
attribute float aSkyLight;
varying vec3 vWorldPos;
varying float vSkyLight;
void main() {
 vSkyLight = aSkyLight;
 vec4 worldPosition = vec4(position, 1.0);
 vWorldPos = worldPosition.xyz;
 gl_Position = projectionMatrix * viewMatrix * worldPosition;
}
`,
 fragmentShader:`
${lightAtlasHelpers}
uniform vec3 uOutlineColor;
uniform vec3 uPlayerLightPos;
uniform float uPlayerLightIntensity;
uniform vec3 uPlayerCenter;
uniform vec3 uFogColor;
uniform vec3 uFogHorizonColor;
uniform float uFogStart;
uniform float uFogStartSq;
uniform float uFogEnd;
uniform float uFogInvSpan;
uniform float uFogEnabled;
uniform float uSimpleFog;
uniform float uBrightness;
varying vec3 vWorldPos;
varying float vSkyLight;
void main() {
 float lightAmt = vSkyLight;
 if (uPlayerLightIntensity > 0.001) {
  float distSq = dot(uPlayerLightPos - vWorldPos, uPlayerLightPos - vWorldPos);
  if (distSq < 144.0) {
   vec2 vis = sampleLightAtlas(vWorldPos + vec3(0.0, 0.12, 0.0));
   float occ = max(vis.r, vis.g * 0.55);
   if (occ > 0.001) {
    float dist = sqrt(max(distSq, 0.0001));
    float fade = clamp(1.0 - dist / 12.0, 0.0, 1.0);
    lightAmt += occ * uPlayerLightIntensity * fade * fade / (1.0 + distSq * 0.16);
   }
  }
 }
 vec3 outCol = uOutlineColor * clamp(lightAmt, 0.0, 1.0) * uBrightness;
 if (uFogEnabled > 0.5) {
  vec2 fd = vWorldPos.xz - uPlayerCenter.xz;
  float fDistSq = dot(fd, fd);
  if (fDistSq > uFogStartSq) {
   float fDist = sqrt(fDistSq);
   float f = clamp((fDist - uFogStart) * uFogInvSpan, 0.0, 1.0);
   f = f * f * (3.0 - 2.0 * f);
   float mid = f * (1.0 - f) * 4.0;
   vec3 fogCol = uSimpleFog > 0.5 ? uFogColor : mix(uFogColor, uFogHorizonColor, 0.25 + mid * 0.45);
   outCol = mix(outCol, fogCol, min(0.94, f * (0.78 + 0.22 * f)));
  }
 }
 gl_FragColor = vec4(outCol, 1.0);
 #include <colorspace_fragment>
}
`
});
terrainOutlineMatEarlyZ.uniforms=miningUniforms;
// Zero-visual-change branch-free shader variant cache (exact bit-identical GLSL with dead runtime branches eliminated).
const terrainShaderVariantCache=new Map();
const outlineShaderVariantCache=new Map();
let lastTerrainVariantMask=-1,lastOutlineVariantMask=-1;
function buildTerrainVariantMat(isEnhanced,isEarlyZ,flags){
 const useShadow=(flags&1)!==0;
 const useFog=(flags&2)!==0;
 const usePL=(flags&4)!==0;
 const useMicro=(flags&8)!==0;
 const shadowFn=useShadow?`computeSunShadow(worldPos, n, skyLight, sunDot)`:`0.0`;
 const plFn=usePL?`computePlayerLightFactor(worldPos, n)`:`0.0`;
 const fogCall=useFog?`lit = applyWorldFog(lit, vWorldPos);`:``;
 const helpers=isEnhanced?terrainLightingHelpers:terrainLightingHelpersStd;
 let fragBody;
 if(isEarlyZ){
  fragBody=`
uniform vec3 uPlayerCenter;
uniform vec3 uToCam;
${helpers}
void main() {
 vec3 lit = computeVoxelLightWithLocal(vColor, vNormalDir, vWorldPos, vSkyLight, ${usePL?`computePlayerLightFactor(vWorldPos, vNormalDir)`:`0.0`});
 ${fogCall}
 gl_FragColor = vec4(lit, 1.0);
 #include <colorspace_fragment>
}`;
 }else{
  fragBody=`
${caveCutHelpers}
${helpers}
uniform float uDiscardUnlitVoid;
void main() {
 if (isOutsideCaveSlice(vWorldPos, vNormalDir) || isCameraSideOccluded(vWorldPos, vNormalDir, false)) {
  discard;
 }
 vec3 n = gl_FrontFacing ? vNormalDir : -vNormalDir;
 float localAmt = ${usePL?`computePlayerLightFactor(vWorldPos, n)`:`0.0`};
 float effectiveSky = vSkyLight;
 float totalLight = effectiveSky + localAmt;
 if (totalLight <= 0.008) {
  vec3 pd = vWorldPos - uPlayerCenter;
  if (uDiscardUnlitVoid > 0.5 || dot(pd, pd) > 5.5225) discard;
  gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
  #include <colorspace_fragment>
  return;
 }
 vec3 lit = computeVoxelLightWithLocal(vColor, n, vWorldPos, effectiveSky, localAmt);
 ${fogCall}
 gl_FragColor = vec4(lit, 1.0);
 #include <colorspace_fragment>
}`;
 }
 // Dead-branch stripping for exact compile-time specialization (100% identical math when enabled)
 if(!useShadow){
  fragBody=fragBody.replace('float sh = computeSunShadow(worldPos, n, skyLight, sunDot);','float sh = 0.0;');
 }else{
  fragBody=fragBody.replace('float sh = computeSunShadow(worldPos, n, skyLight, sunDot);',`float sh = ${shadowFn};`);
 }
 if(!useMicro && isEnhanced){
  fragBody=fragBody.replace(/if \(uShaderMicroDetail > 0\.001\) \{[\s\S]*?\n \}\n/,'');
 }
 const m=new THREE.ShaderMaterial({
  vertexColors:true,
  side:THREE.FrontSide,
  transparent:false,
  depthTest:true,
  depthWrite:true,
  vertexShader:terrainVertexShader,
  fragmentShader:fragBody
 });
 m.uniforms=miningUniforms;
 return m;
}
function getTerrainVariant(isEnhanced,isEarlyZ,flags){
 const key=(isEnhanced?64:0)|(isEarlyZ?32:0)|(flags&31);
 let m=terrainShaderVariantCache.get(key);
 if(!m){
  m=buildTerrainVariantMat(isEnhanced,isEarlyZ,flags);
  terrainShaderVariantCache.set(key,m);
 }
 return m;
}
function getOutlineVariant(isEarlyZ,flags){
 const useFog=(flags&2)!==0;
 const usePL=(flags&4)!==0;
 const key=(isEarlyZ?32:0)|(useFog?2:0)|(usePL?4:0);
 let m=outlineShaderVariantCache.get(key);
 if(!m){
  const plBlock=usePL?`
 if (uPlayerLightIntensity > 0.001) {
  float distSq = dot(uPlayerLightPos - vWorldPos, uPlayerLightPos - vWorldPos);
  if (distSq < 144.0) {
   vec2 vis = sampleLightAtlas(vWorldPos + vec3(0.0, 0.12, 0.0));
   float occ = max(vis.r, vis.g * 0.55);
   if (occ > 0.001) {
    float dist = sqrt(max(distSq, 0.0001));
    float fade = clamp(1.0 - dist / 12.0, 0.0, 1.0);
    lightAmt += occ * uPlayerLightIntensity * fade * fade / (1.0 + distSq * 0.16);
   }
  }
 }`:``;
  const fogBlock=useFog?`
 if (uFogEnabled > 0.5) {
  vec2 fd = vWorldPos.xz - uPlayerCenter.xz;
  float fDistSq = dot(fd, fd);
  if (fDistSq > uFogStartSq) {
   float fDist = sqrt(fDistSq);
   float f = clamp((fDist - uFogStart) * uFogInvSpan, 0.0, 1.0);
   f = f * f * (3.0 - 2.0 * f);
   float mid = f * (1.0 - f) * 4.0;
   vec3 fogCol = uSimpleFog > 0.5 ? uFogColor : mix(uFogColor, uFogHorizonColor, 0.25 + mid * 0.45);
   outCol = mix(outCol, fogCol, min(0.94, f * (0.78 + 0.22 * f)));
  }
 }`:``;
  const baseCut=isEarlyZ?``:`
 if (isOutsideCaveSlice(vWorldPos, vec3(0.0, 1.0, 0.0)) || isCameraSideOccluded(vWorldPos, vec3(0.0, 1.0, 0.0), true)) {
  discard;
 }`;
  m=new THREE.ShaderMaterial({
   side:THREE.FrontSide,
   transparent:false,
   depthTest:true,
   depthWrite:false,
   polygonOffset:true,
   polygonOffsetFactor:-1,
   polygonOffsetUnits:-2,
   vertexShader:`attribute float aSkyLight; varying vec3 vWorldPos; varying float vSkyLight; void main(){ vSkyLight=aSkyLight; vec4 wp=vec4(position,1.0); vWorldPos=wp.xyz; gl_Position=projectionMatrix*viewMatrix*wp; }`,
   fragmentShader:`
${isEarlyZ?'':caveCutHelpers}
${usePL?lightAtlasHelpers:''}
uniform vec3 uOutlineColor;
uniform vec3 uPlayerLightPos;
uniform float uPlayerLightIntensity;
${isEarlyZ?'uniform vec3 uPlayerCenter;':''}
uniform vec3 uFogColor;
uniform vec3 uFogHorizonColor;
uniform float uFogStart;
uniform float uFogStartSq;
uniform float uFogEnd;
uniform float uFogInvSpan;
uniform float uFogEnabled;
uniform float uSimpleFog;
uniform float uBrightness;
varying vec3 vWorldPos;
varying float vSkyLight;
void main() {${baseCut}
 float lightAmt = vSkyLight;${plBlock}
 ${isEarlyZ?'':'if (lightAmt <= 0.008) discard;'}
 vec3 outCol = uOutlineColor * clamp(lightAmt, 0.0, 1.0) * uBrightness;${fogBlock}
 gl_FragColor = vec4(outCol, 1.0);
 #include <colorspace_fragment>
}`
  });
  m.uniforms=miningUniforms;
  outlineShaderVariantCache.set(key,m);
 }
 return m;
}
function computeActiveShaderFlags(){
 const useShadow=(miningUniforms.uShadowEnabled.value>0.5&&miningUniforms.uShadowOpacity.value>0.001)?1:0;
 const useFog=(miningUniforms.uFogEnabled.value>0.5)?2:0;
 const usePL=(miningUniforms.uPlayerLightIntensity.value>0.001)?4:0;
 const useMicro=(miningUniforms.uShaderMicroDetail.value>0.001)?8:0;
 return useShadow|useFog|usePL|useMicro;
}
function syncActiveTerrainShaderVariants(){
 const flags=computeActiveShaderFlags();
 const wantSide=(miningMode||smoothCaveOcclude>=.5)?THREE.DoubleSide:THREE.FrontSide;
 const wantOutSide=(miningMode&&toCamVec.y<-.05)?THREE.DoubleSide:THREE.FrontSide;
 const tMask=(flags<<2)|(wantSide===THREE.DoubleSide?1:0)|(wantOutSide===THREE.DoubleSide?2:0);
 if(tMask===lastTerrainVariantMask&&flags===lastOutlineVariantMask)return;
 lastTerrainVariantMask=tMask;
 lastOutlineVariantMask=flags;
 const cutout=getTerrainVariant(true,false,flags);
 const earlyZ=getTerrainVariant(true,true,flags);
 const cutoutStd=getTerrainVariant(false,false,flags);
 const earlyZStd=getTerrainVariant(false,true,flags);
 const outline=getOutlineVariant(false,flags);
 const outlineEZ=getOutlineVariant(true,flags);
 cutout.side=wantSide;
 cutoutStd.side=wantSide;
 outline.side=wantOutSide;
 regionBatcher.setMaterials({cutout,earlyZ,cutoutStd,earlyZStd,outline,outlineEarlyZ:outlineEZ});
}
const CH=16,MIN_Y=-64,MAX=128,loaded=new Map(),edits=new Map(),editsByChunk=new Map(),editsByColumn=new Map(),columnEditTops=new Map(),ray=new THREE.Raycaster();ray.far=4;
const regionBatcher=createRegionBatcher({
 THREE,
 worldRoot,
 sectorParent:staticSectorRoot,
 CH,
 terrainMat:mat,
 terrainMatEarlyZ:matEarlyZ,
 terrainMatStd:matStd,
 terrainMatStdEarlyZ:matStdEarlyZ,
 outlineMat:terrainOutlineMat,
 outlineMatEarlyZ:terrainOutlineMatEarlyZ,
 getSharedQuadIndexAttr:()=>getSharedQuadIndexAttr(),
 isOutlineChunkVisible:(cx,cz)=>isChunkOutlineEnabled(cx,cz)
});
regionBatcher.setEnhancedShaders(Boolean(settings.enhancedShaders));
function isChunkOutlineEnabled(cx,cz){
 if(settings.outlinesEnabled===false)return false;
 const maxChunks=Math.max(0,Math.round(Number(settings.outlineDrawDistance)||0));
 if(maxChunks<=0)return true;
 const pcx=Math.floor(player.x/CH),pcz=Math.floor(player.z/CH);
 const dx=cx-pcx,dz=cz-pcz;
 return (dx*dx+dz*dz)<=maxChunks*maxChunks;
}
let cullDirty=true,lastCullCamX=NaN,lastCullCamY=NaN,lastCullCamZ=NaN,lastCullYaw=NaN,lastCullPitch=NaN,lastCullFogEnd=NaN,lastCullFogOn=-1,lastCullSecVer=-1,lastCullEnabled=-1,lastCullMining=-1,lastCullCaveR=-1,lastCullFov=NaN,lastCullAspect=NaN,lastOrderPCX=NaN,lastOrderPCZ=NaN;
// Reuse recently unloaded chunk meshes to avoid regenerating terrain when revisiting it.
const reusableChunkMeshes=new Map();
const STREAM_STEP=Math.max(4,Math.floor(settings.streamStep||12));let streamSampleX=0,streamSampleZ=0,streamDirectionX=0,streamDirectionZ=0;
const ISO_YAW=Math.PI/4;let yaw=ISO_YAW,fly=false,grounded=false,vy=0,selected=null,settingsOpen=false,inventoryOpen=false,lastScaleCheck=0;

// FOV changes the perspective viewing frustum only; the camera/player distance and framing stay matched.
function getDevMaxRenderDistance(){
 return Math.max(6,Math.min(ABSOLUTE_MAX_RENDER_DISTANCE,Math.round(Number(settings.maxRenderDistance)||MAX_AUTO_RENDER_DISTANCE)));
}
function applyFov(){
 const halfHeight=DEFAULT_HALF_HEIGHT*Math.tan(settings.cameraFov*Math.PI/360)/Math.tan(55*Math.PI/360);
 const targetDist=Math.max(cameraDistance,1);
 isoCamera.fov=Math.max(1,Math.min(120,2*Math.atan(halfHeight/targetDist)*180/Math.PI));
 isoCamera.aspect=getViewWidth()/Math.max(getViewHeight(),1);
 const devMaxFar=Math.max(1500,cameraDistance+getDevMaxRenderDistance()*CH+CH*8);
 isoCamera.far=(settings.tightFarClip&&settings.fogEnabled!==false)?Math.max(cameraDistance+120,cameraDistance+miningUniforms.uFogEnd.value+CH*2):devMaxFar;
 isoCamera.updateProjectionMatrix();
 cullDirty=true;
}
const player=new THREE.Vector3(0,35,0),keys={};
const PLAYER_RADIUS=.16,PLAYER_BOTTOM=1.25,PLAYER_TOP=.25;
let groundProbeDirty=true,cachedGroundTop=MIN_Y;
let gpCap=NaN,gpFloorX=0,gpFloorZ=0,gpMinX=0,gpMaxX=0,gpMinZ=0,gpMaxZ=0;
const avatar=new THREE.Group();
const shadow=new THREE.Mesh(new THREE.CircleGeometry(.62,20),new THREE.MeshBasicMaterial({color:0x172316,transparent:true,opacity:.34,depthWrite:false,side:THREE.DoubleSide}));
shadow.userData.segs=20;
shadow.rotation.x=-Math.PI/2;shadow.renderOrder=1;shadow.layers.set(1);worldRoot.add(shadow);
function applyShadowCircleDetail(){
 const req=Number(settings.shadowCircleSegments)||20;
 const segs=req<=8?8:req<=12?12:20;
 if(shadow.userData.segs===segs)return;
 shadow.userData.segs=segs;
 const old=shadow.geometry;
 shadow.geometry=new THREE.CircleGeometry(.62,segs);
 if(old)old.dispose();
}
let playerModel=null,playerFacingYaw=cameraYaw,playerTargetFacingYaw=cameraYaw,playerMoveSpeed=0;
worldRoot.add(avatar);
loadPlayerModel().then(model=>{
 playerModel=model;
 if(model.setSkin)model.setSkin(settings.playerSkin||'classic',settings.customSkinDataUrl||null);
 model.group.traverse(obj=>{if(obj&&obj.isMesh)obj.layers.enable(2)});
 avatar.add(model.group);
}).catch(err=>{
 console.error('Failed to load player.zip 3D model:',err);
});
const stats=document.querySelector('#stats');
// Safe IEEE-754 integer coordinate keys (cover x,z in ±1,048,576, y in [-64..191]) — zero string/GC churn.
const COORD_BIAS=1048576,COORD_SPAN=2097152;
function chunkKey(cx,cz){return (cx+COORD_BIAS)*COORD_SPAN+(cz+COORD_BIAS)}
function colKey(x,z){return (x+COORD_BIAS)*COORD_SPAN+(z+COORD_BIAS)}
function decodeChunkX(k){return Math.floor(k/COORD_SPAN)-COORD_BIAS}
function decodeChunkZ(k){return (k%COORD_SPAN)-COORD_BIAS}
function key(x,y,z){return ((x+COORD_BIAS)*COORD_SPAN+(z+COORD_BIAS))*256+(y+64)}
function decodeVoxelX(vk){return Math.floor(Math.floor(vk/256)/COORD_SPAN)-COORD_BIAS}
function decodeVoxelZ(vk){return (Math.floor(vk/256)%COORD_SPAN)-COORD_BIAS}
function decodeVoxelY(vk){return (vk%256)-64}
function packU8(v){const n=Math.round(v*255);return n<0?0:n>255?255:n}
function packNormArr(src){const out=new Int8Array(src.length);for(let i=0;i<src.length;i++)out[i]=src[i]*127;return out}
function packU8Arr(src){const out=new Uint8Array(src.length);for(let i=0;i<src.length;i++){const n=Math.round(src[i]*255);out[i]=n<0?0:n>255?255:n}return out}
function packEditPacket(cx,cz){
 if(!editsByChunk.size)return null;
 const buf=[];
 for(let ecx=cx-1;ecx<=cx+1;ecx++)for(let ecz=cz-1;ecz<=cz+1;ecz++){
  const set=editsByChunk.get(chunkKey(ecx,ecz));if(!set)continue;
  for(const vk of set){
   const ev=edits.get(vk);
   buf.push(decodeVoxelX(vk),decodeVoxelY(vk),decodeVoxelZ(vk),ev?(BLOCK_TYPE_CODE[ev]||3):0);
  }
 }
 return buf.length?new Int32Array(buf):null;
}
function chunkRenderOrder(cx,cz){
 const dx=(cx*CH+CH*.5)-player.x,dz=(cz*CH+CH*.5)-player.z;
 return -200+Math.min(199,Math.floor(Math.hypot(dx,dz)/CH));
}
let worldEditVersion=0,shadowDirtyVersion=1;
function markShadowDirtyIfNearPos(wx,wz){
 const pad=SHADOW_HALF*1.55+CH;
 const dx=wx-player.x,dz=wz-player.z;
 if(dx*dx+dz*dz<=pad*pad)shadowDirtyVersion++;
}
function markShadowDirtyIfNearChunk(cx,cz){
 const pad=SHADOW_HALF*1.55+CH*1.5;
 const dx=(cx*CH+CH*0.5)-player.x,dz=(cz*CH+CH*0.5)-player.z;
 if(dx*dx+dz*dz<=pad*pad)shadowDirtyVersion++;
}
function setBlockEdit(x,y,z,value){
 const k=key(x,y,z),chunk=chunkKey(Math.floor(x/CH),Math.floor(z/CH)),column=colKey(x,z);
 edits.set(k,value);worldEditVersion++;
 markShadowDirtyIfNearPos(x,z);
 let chunkKeys=editsByChunk.get(chunk);if(!chunkKeys){chunkKeys=new Set();editsByChunk.set(chunk,chunkKeys)}chunkKeys.add(k);
 let columnKeys=editsByColumn.get(column);if(!columnKeys){columnKeys=new Set();editsByColumn.set(column,columnKeys)}columnKeys.add(k);
}
function refreshEditedColumnTop(x,z){
 groundProbeDirty=true;
 const column=colKey(x,z);
 let top=MIN_Y-1;const columnKeys=editsByColumn.get(column);
 if(columnKeys)for(const k of columnKeys){const v=edits.get(k);if(!v)continue;const y=decodeVoxelY(k);if(y>top)top=y}
 if(top>=MIN_Y)columnEditTops.set(column,top);else columnEditTops.delete(column);
}
let waterSystem=null,waterEditVersion=0,waterMeshDirty=true,waterTickAccum=0,waterWasInWater=false,playerInWater=false,waterVelX=0,waterVelZ=0,smoothUnderwaterBlend=0,underwaterCamActive=false,lastUnderwaterRestore=true;
const staticWaterVoids=new Set();
const voidsByChunk=new Map();
const staticWaterMeshes=new Map();
const waterfallBaseMap=new Map();
const staticWaterGroup=new THREE.Group();
staticWaterGroup.name='staticWaterGroup';
staticWaterGroup.matrixAutoUpdate=false;
staticWaterGroup.updateMatrix();
function isStaticWaterVoided(x,y,z){
 return staticWaterVoids.size>0&&staticWaterVoids.has(key(x,y,z));
}
function addStaticWaterVoid(x,y,z){
 const vk=key(x,y,z);
 if(staticWaterVoids.has(vk))return false;
 staticWaterVoids.add(vk);
 const cid=chunkKey(Math.floor(x/CH),Math.floor(z/CH));
 let s=voidsByChunk.get(cid);
 if(!s){s=new Set();voidsByChunk.set(cid,s);}
 s.add(vk);
 worldEditVersion++;
 return true;
}
function removeStaticWaterVoid(x,y,z){
 const vk=key(x,y,z);
 if(!staticWaterVoids.delete(vk))return false;
 const cid=chunkKey(Math.floor(x/CH),Math.floor(z/CH));
 const s=voidsByChunk.get(cid);
 if(s){s.delete(vk);if(s.size===0)voidsByChunk.delete(cid);}
 worldEditVersion++;
 return true;
}
function packVoidPacket(cx,cz){
 if(!voidsByChunk.size)return null;
 const list=[];
 for(let dcx=cx-1;dcx<=cx+1;dcx++)for(let dcz=cz-1;dcz<=cz+1;dcz++){
  const s=voidsByChunk.get(chunkKey(dcx,dcz));
  if(!s)continue;
  for(const vk of s){
   const vx=decodeVoxelX(vk),vz=decodeVoxelZ(vk);
   if(vx<cx*CH-1||vx>(cx+1)*CH||vz<cz*CH-1||vz>(cz+1)*CH)continue;
   list.push(vx,decodeVoxelY(vk),vz);
  }
 }
 return list.length?new Int32Array(list):null;
}
function unifiedWaterAt(x,y,z){
 if(waterSystem){
  const dyn=waterSystem.get(x,y,z);
  if(dyn)return dyn;
 }
 if(isStaticWaterVoided(x,y,z))return null;
 return staticWaterAt(x,y,z);
}
function wakeLocalStaticWaterNeighbors(x,y,z){
 if(!waterSystem)return;
 const dirs=[[1,0,0],[-1,0,0],[0,0,1],[0,0,-1],[0,1,0]];
 for(let i=0;i<dirs.length;i++){
  const nx=x+dirs[i][0],ny=y+dirs[i][1],nz=z+dirs[i][2];
  if(isStaticWaterVoided(nx,ny,nz))continue;
  const sw=staticWaterAt(nx,ny,nz);
  if(sw&&y<=sw.topY){
   // Spill dynamic water directly into the newly dug trench cell; static water stays dormant & zero-cost!
   if(!waterSystem.has(x,y,z)){
    waterSystem.placeSource(x,y,z);
    waterMeshDirty=true;
   }
   break;
  }
 }
}
const isFlowerType=t=>t==='flower_red'||t==='flower_yellow'||t==='flower_blue'||t==='flower_white';
const isSplitTopType=t=>t==='grass'||t==='forest_grass'||t==='meadow_grass'||t==='island_grass'||t==='snow';
function block(x,y,z){
 if(y<MIN_Y)return null;
 if(unifiedWaterAt(x,y,z))return 'water';
 if(edits.size){const k=key(x,y,z);if(edits.has(k))return edits.get(k)}
 const code=terrainBlockCodeAt(x,y,z);
 return code>0?(CODE_TO_BLOCK[code]||null):null;
}
function isSolidBlockType(t){return t!==null&&!NON_SOLID_BLOCKS.has(t)}
function isOpaqueBlockType(t){return t!==null&&!NON_SOLID_BLOCKS.has(t)}
const colors=Object.fromEntries(Object.entries(BLOCK_HEX_COLORS).map(([k,hex])=>[k,new THREE.Color(hex)]));
const faces=[
{d:[1,0,0],v:[[1,0,0],[1,1,0],[1,1,1],[1,0,1]]},{d:[-1,0,0],v:[[0,0,1],[0,1,1],[0,1,0],[0,0,0]]},
{d:[0,1,0],v:[[0,1,1],[1,1,1],[1,1,0],[0,1,0]]},{d:[0,-1,0],v:[[0,0,0],[1,0,0],[1,0,1],[0,0,1]]},
{d:[0,0,1],v:[[1,0,1],[1,1,1],[0,1,1],[0,0,1]]},{d:[0,0,-1],v:[[0,0,0],[0,1,0],[1,1,0],[1,0,0]]}];
const fastGreedyWS=createHeightmapGreedyWorkspace(CH);
const syncEditedMerger=createEditedSliceMerger(CH);
const syncOutlineMerger=createOutlineSpanMerger(CH);
const SYNC_STRIDE=CH+2;
const syncSandGrid=new Uint8Array(SYNC_STRIDE*SYNC_STRIDE);
const syncWTopGrid=new Int16Array(SYNC_STRIDE*SYNC_STRIDE);
const syncSurfGrid=new Uint8Array(SYNC_STRIDE*SYNC_STRIDE);
const syncBiomeIdGrid=new Uint8Array(SYNC_STRIDE*SYNC_STRIDE);
const syncMtnMaskGrid=new Float32Array(SYNC_STRIDE*SYNC_STRIDE);
const syncLocalColTop=new Int16Array(CH*CH);
const syncPropMap=new Map();
const syncPropHalo=new Set();
let syncPropBuf=new Int32Array(512*4);
let syncPropLen=0;
let syncVertCap=4096,syncIdxCap=6144,syncEdgeCap=2048;
let syncPosBuf=new Float32Array(syncVertCap*3);
let syncNrmBuf=new Int8Array(syncVertCap*3);
let syncColBuf=new Uint8Array(syncVertCap*3);
let syncAoBuf=new Uint8Array(syncVertCap);
let syncSkyBuf=new Uint8Array(syncVertCap);
let syncIdxBuf=new Uint32Array(syncIdxCap);
let syncEdgePosBuf=new Float32Array(syncEdgeCap*3);
let syncEdgeSkyBuf=new Uint8Array(syncEdgeCap);
function ensureSyncVertCap(needed){
 if(needed<=syncVertCap)return;
 let next=syncVertCap;while(next<needed)next*=2;
 const np=new Float32Array(next*3);np.set(syncPosBuf);syncPosBuf=np;
 const nn=new Int8Array(next*3);nn.set(syncNrmBuf);syncNrmBuf=nn;
 const nc=new Uint8Array(next*3);nc.set(syncColBuf);syncColBuf=nc;
 const na=new Uint8Array(next);na.set(syncAoBuf);syncAoBuf=na;
 const ns=new Uint8Array(next);ns.set(syncSkyBuf);syncSkyBuf=ns;
 syncVertCap=next;
}
function ensureSyncIdxCap(needed){
 if(needed<=syncIdxCap)return;
 let next=syncIdxCap;while(next<needed)next*=2;
 const ni=new Uint32Array(next);ni.set(syncIdxBuf);syncIdxBuf=ni;
 syncIdxCap=next;
}
function ensureSyncEdgeCap(needed){
 if(needed<=syncEdgeCap)return;
 let next=syncEdgeCap;while(next<needed)next*=2;
 const ne=new Float32Array(next*3);ne.set(syncEdgePosBuf);syncEdgePosBuf=ne;
 const ns=new Uint8Array(next);ns.set(syncEdgeSkyBuf);syncEdgeSkyBuf=ns;
 syncEdgeCap=next;
}
const SYNC_NON_SOLID_CODE=c=>c===BLOCK_TYPE_CODE.torch||c===BLOCK_TYPE_CODE.water||c===BLOCK_TYPE_CODE.flower_red||c===BLOCK_TYPE_CODE.flower_yellow||c===BLOCK_TYPE_CODE.flower_blue||c===BLOCK_TYPE_CODE.flower_white;
const SYNC_FLOWER_CODE=c=>c===BLOCK_TYPE_CODE.flower_red||c===BLOCK_TYPE_CODE.flower_yellow||c===BLOCK_TYPE_CODE.flower_blue||c===BLOCK_TYPE_CODE.flower_white;
function buildFastTerrainChunk(cx,cz){
 const x0=cx*CH,z0=cz*CH,stride=fastGreedyWS.stride,heights=fastGreedyWS.heights;
 if(editsByChunk.size){
  for(let ecx=cx-1;ecx<=cx+1;ecx++)for(let ecz=cz-1;ecz<=cz+1;ecz++){
   const editKeys=editsByChunk.get(chunkKey(ecx,ecz));if(!editKeys)continue;
   for(const vk of editKeys){const ex=decodeVoxelX(vk),ez=decodeVoxelZ(vk);if(ex>=x0-1&&ex<=x0+CH&&ez>=z0-1&&ez<=z0+CH)return null}
  }
 }
 let anySyncWater=false;
 for(let x=-1;x<=CH;x++){
  const row=(x+1)*stride,wx=x0+x;
  for(let z=-1;z<=CH;z++){
   const info=hydrologyAt(wx,z0+z);
   const gi=row+z+1;
   heights[gi]=info.h;
   syncSandGrid[gi]=info.isSand?1:0;
   syncWTopGrid[gi]=info.waterTop;
   if(info.waterTop!==NO_WATER_TOP&&x>=0&&x<CH&&z>=0&&z<CH)anySyncWater=true;
   syncSurfGrid[gi]=info.surfaceCode??(info.isSand?BLOCK_TYPE_CODE.sand:BLOCK_TYPE_CODE.grass);
   syncBiomeIdGrid[gi]=info.biomeId??BIOME_ID.PLAIN;
   syncMtnMaskGrid[gi]=info.mtnMask||0;
  }
 }
 const cfg=getTerrainConfig();
 if(cfg.cavesEnabled!==false){
  for(let lx=0;lx<CH;lx+=2){
   const row=(lx+1)*stride;
   for(let lz=0;lz<CH;lz+=2){
    const gi=row+lz+1;
    if(hasExposedCaveInColumn(x0+lx,z0+lz,heights[gi],syncMtnMaskGrid[gi]))return null;
   }
  }
 }
 syncPropMap.clear();syncPropHalo.clear();syncPropLen=0;
 collectChunkBiomeProps(cx,cz,CH,(px,py,pz,pc)=>{
  syncPropMap.set(key(px,py,pz),pc);
  if(syncPropLen+4>syncPropBuf.length){const nb=new Int32Array(syncPropBuf.length*2);nb.set(syncPropBuf);syncPropBuf=nb;}
  syncPropBuf[syncPropLen++]=px;syncPropBuf[syncPropLen++]=py;syncPropBuf[syncPropLen++]=pz;syncPropBuf[syncPropLen++]=pc;
 },(hx,hy,hz)=>{syncPropHalo.add(key(hx,hy,hz));});

 let vCount=0,iCount=0,eCount=0;
 const emitQuad=(x0p,y0p,z0p,x1p,y1p,z1p,x2p,y2p,z2p,x3p,y3p,z3p,nx,ny,nz,cr,cg,cb,a0,a1,a2,a3,sl)=>{
  if(vCount+4>syncVertCap)ensureSyncVertCap(vCount+4);
  if(iCount+6>syncIdxCap)ensureSyncIdxCap(iCount+6);
  const o3=vCount*3;
  syncPosBuf[o3]=x0p;syncPosBuf[o3+1]=y0p;syncPosBuf[o3+2]=z0p;
  syncPosBuf[o3+3]=x1p;syncPosBuf[o3+4]=y1p;syncPosBuf[o3+5]=z1p;
  syncPosBuf[o3+6]=x2p;syncPosBuf[o3+7]=y2p;syncPosBuf[o3+8]=z2p;
  syncPosBuf[o3+9]=x3p;syncPosBuf[o3+10]=y3p;syncPosBuf[o3+11]=z3p;
  const inx=nx*127,iny=ny*127,inz=nz*127;
  syncNrmBuf[o3]=inx;syncNrmBuf[o3+1]=iny;syncNrmBuf[o3+2]=inz;
  syncNrmBuf[o3+3]=inx;syncNrmBuf[o3+4]=iny;syncNrmBuf[o3+5]=inz;
  syncNrmBuf[o3+6]=inx;syncNrmBuf[o3+7]=iny;syncNrmBuf[o3+8]=inz;
  syncNrmBuf[o3+9]=inx;syncNrmBuf[o3+10]=iny;syncNrmBuf[o3+11]=inz;
  const ucr=packU8(cr),ucg=packU8(cg),ucb=packU8(cb);
  syncColBuf[o3]=ucr;syncColBuf[o3+1]=ucg;syncColBuf[o3+2]=ucb;
  syncColBuf[o3+3]=ucr;syncColBuf[o3+4]=ucg;syncColBuf[o3+5]=ucb;
  syncColBuf[o3+6]=ucr;syncColBuf[o3+7]=ucg;syncColBuf[o3+8]=ucb;
  syncColBuf[o3+9]=ucr;syncColBuf[o3+10]=ucg;syncColBuf[o3+11]=ucb;
  syncAoBuf[vCount]=packU8(a0);syncAoBuf[vCount+1]=packU8(a1);syncAoBuf[vCount+2]=packU8(a2);syncAoBuf[vCount+3]=packU8(a3);
  const usl=packU8(sl);
  syncSkyBuf[vCount]=usl;syncSkyBuf[vCount+1]=usl;syncSkyBuf[vCount+2]=usl;syncSkyBuf[vCount+3]=usl;
  if(a0+a2>a1+a3){
   syncIdxBuf[iCount]=vCount;syncIdxBuf[iCount+1]=vCount+1;syncIdxBuf[iCount+2]=vCount+2;
   syncIdxBuf[iCount+3]=vCount;syncIdxBuf[iCount+4]=vCount+2;syncIdxBuf[iCount+5]=vCount+3;
  }else{
   syncIdxBuf[iCount]=vCount+1;syncIdxBuf[iCount+1]=vCount+2;syncIdxBuf[iCount+2]=vCount+3;
   syncIdxBuf[iCount+3]=vCount+1;syncIdxBuf[iCount+4]=vCount+3;syncIdxBuf[iCount+5]=vCount;
  }
  vCount+=4;iCount+=6;
 };
 const emitEdgeQuad=(x0p,y0p,z0p,x1p,y1p,z1p,x2p,y2p,z2p,x3p,y3p,z3p,slByte)=>{
  if(eCount+4>syncEdgeCap)ensureSyncEdgeCap(eCount+4);
  const o3=eCount*3;
  syncEdgePosBuf[o3]=x0p;syncEdgePosBuf[o3+1]=y0p;syncEdgePosBuf[o3+2]=z0p;
  syncEdgePosBuf[o3+3]=x1p;syncEdgePosBuf[o3+4]=y1p;syncEdgePosBuf[o3+5]=z1p;
  syncEdgePosBuf[o3+6]=x2p;syncEdgePosBuf[o3+7]=y2p;syncEdgePosBuf[o3+8]=z2p;
  syncEdgePosBuf[o3+9]=x3p;syncEdgePosBuf[o3+10]=y3p;syncEdgePosBuf[o3+11]=z3p;
  syncEdgeSkyBuf[eCount]=slByte;syncEdgeSkyBuf[eCount+1]=slByte;syncEdgeSkyBuf[eCount+2]=slByte;syncEdgeSkyBuf[eCount+3]=slByte;
  eCount+=4;
 };
 const simpleCliffs=Boolean(settings.simpleCliffs);
 const edgeWidth=settings.outlinesEnabled===false?0:settings.outlineWidth,halfOW=edgeWidth*0.5,edgeY=.004;
 const disableAO=settings.ambientOcclusion===false;
 const cliffNorms=[[1,0,0],[-1,0,0],[0,0,1],[0,0,-1]];
 const cliffShades=[.83,.83,.92,.92];
 const TOP_SEAM_EPS=0.0015;
 const gStats=meshHeightmapBinaryGreedy4(fastGreedyWS,{
  disableAO,
  halfOW,
  surfaceCodes:syncSurfGrid,
  onTopQuad:(x,z,w,d,h,a0,a1,a2,a3,scArg)=>{
   const wx=x0+x,wz=z0+z,top=h+1;
   const sc=scArg||syncSurfGrid[(x+1)*stride+(z+1)];
   const c=colors[CODE_TO_BLOCK[sc]||'grass']||colors.grass;
   emitQuad(wx-TOP_SEAM_EPS,top,wz+d+TOP_SEAM_EPS,wx+w+TOP_SEAM_EPS,top,wz+d+TOP_SEAM_EPS,wx+w+TOP_SEAM_EPS,top,wz-TOP_SEAM_EPS,wx-TOP_SEAM_EPS,top,wz-TOP_SEAM_EPS,0,1,0,c.r*1.13,c.g*1.13,c.b*1.13,a0,a1,a2,a3,1);
  },
  onCliffSpan:(dir,x,z,len,lo,h,bL,bR,tL,tR)=>{
   const n=cliffNorms[dir],nx=n[0],ny=n[1],nz=n[2],shade=cliffShades[dir],top=h+1;
   const span=Math.max(0.001,top-lo);
   const emitBand=(yLo,yHi,color)=>{
    const tl=(yLo-lo)/span,th=(yHi-lo)/span;
    const al=bL+(tL-bL)*tl,ar=bR+(tR-bR)*tl,ahL=bL+(tL-bL)*th,ahR=bR+(tR-bR)*th;
    const wx=x0+x,wz=z0+z,cr=color.r*shade,cg=color.g*shade,cb=color.b*shade;
    if(dir===0)emitQuad(wx+1,yLo,wz,wx+1,yHi,wz,wx+1,yHi,wz+len,wx+1,yLo,wz+len,nx,ny,nz,cr,cg,cb,ar,ahR,ahL,al,1);
    else if(dir===1)emitQuad(wx,yLo,wz+len,wx,yHi,wz+len,wx,yHi,wz,wx,yLo,wz,nx,ny,nz,cr,cg,cb,ar,ahR,ahL,al,1);
    else if(dir===2)emitQuad(wx+len,yLo,wz+1,wx+len,yHi,wz+1,wx,yHi,wz+1,wx,yLo,wz+1,nx,ny,nz,cr,cg,cb,ar,ahR,ahL,al,1);
    else emitQuad(wx,yLo,wz,wx,yHi,wz,wx+len,yHi,wz,wx+len,yLo,wz,nx,ny,nz,cr,cg,cb,ar,ahR,ahL,al,1);
   };
   const gi=(x+1)*stride+(z+1);
   const sc=syncSurfGrid[gi];
   const bid=syncBiomeIdGrid[gi];
   const sType=CODE_TO_BLOCK[sc]||'grass';
   if(sType==='alpine_stone'||sType==='stone'){emitBand(lo,top,colors[sType]||colors.stone);return}
   if(syncSandGrid[gi]===1){
    const wt=syncWTopGrid[gi];
    if(wt!==NO_WATER_TOP&&wt>h){
     const depth=wt-h;
     const stoneTop=depth>=9?h:h-1;
     if(lo<stoneTop)emitBand(lo,stoneTop,colors.stone);
     const sandLo=Math.max(lo,stoneTop);
     if(sandLo<top)emitBand(sandLo,top,colors.sand);
     return;
    }
    if(bid===BIOME_ID.SAND){
     const ssTop=h-3;
     if(lo<ssTop)emitBand(lo,ssTop,colors.stone);
     const ssLo=Math.max(lo,ssTop);
     if(ssLo<h)emitBand(ssLo,h,colors.sandstone||colors.dirt);
     emitBand(Math.max(lo,h),top,colors.sand);
     return;
    }
    if(simpleCliffs){if(lo<h)emitBand(lo,h,colors.dirt);emitBand(Math.max(lo,h),top,colors.sand);return}
    const stoneTop=h-3;
    if(lo<stoneTop)emitBand(lo,stoneTop,colors.stone);
    const dirtStart=Math.max(lo,stoneTop);
    if(dirtStart<h)emitBand(dirtStart,h,colors.dirt);
    emitBand(Math.max(lo,h),top,colors.sand);
    return;
   }
   if(simpleCliffs){emitBand(lo,top,isSplitTopType(sType)?colors.dirt:(colors[sType]||colors.dirt));return}
   const stoneTop=h-3;
   if(lo<stoneTop)emitBand(lo,stoneTop,(bid===BIOME_ID.MOUNTAIN)?(colors.alpine_stone||colors.stone):colors.stone);
   const dirtStart=Math.max(lo,stoneTop);
   if(isSplitTopType(sType)){
    const underCol=(sType==='snow'&&bid===BIOME_ID.MOUNTAIN)?(colors.alpine_stone||colors.stone):colors.dirt;
    if(dirtStart<h+.75)emitBand(dirtStart,h+.75,underCol);
    emitBand(h+.75,top,colors[sType]||colors.grass);
    return;
   }
   emitBand(lo,top,colors[sType]||colors.dirt);
  },
  onOutlineSpan:(dir,x,z,len,h)=>{
   const y=h+1+edgeY,wx=x0+x,wz=z0+z;
   if(dir===0)emitEdgeQuad(wx+1-halfOW,y,wz,wx+1-halfOW,y,wz+len,wx+1+halfOW,y,wz+len,wx+1+halfOW,y,wz,255);
   else if(dir===1)emitEdgeQuad(wx-halfOW,y,wz,wx-halfOW,y,wz+len,wx+halfOW,y,wz+len,wx+halfOW,y,wz,255);
   else if(dir===2)emitEdgeQuad(wx,y,wz+1+halfOW,wx+len,y,wz+1+halfOW,wx+len,y,wz+1-halfOW,wx,y,wz+1-halfOW,255);
   else emitEdgeQuad(wx,y,wz+halfOW,wx+len,y,wz+halfOW,wx+len,y,wz-halfOW,wx,y,wz-halfOW,255);
  }
 });
 let propQuads=0,propNaive=0;
 if(syncPropLen>0){
  const isPropGroundOpaque=(wx,wy,wz)=>{
   const lx=wx-x0,lz=wz-z0;
   if(lx>=-1&&lx<=CH&&lz>=-1&&lz<=CH&&wy<=heights[(lx+1)*stride+(lz+1)])return true;
   const vk=key(wx,wy,wz);
   const pv=syncPropMap.get(vk);
   if(pv!==undefined)return !SYNC_NON_SOLID_CODE(pv);
   return syncPropHalo.has(vk);
  };
  const propAOLvl=(bx,by,bz,ax,ay,az,bx2,by2,bz2)=>{
   if(disableAO)return 3;
   const s1=isPropGroundOpaque(bx+ax,by+ay,bz+az)?1:0;
   const s2=isPropGroundOpaque(bx+bx2,by+by2,bz+bz2)?1:0;
   const cr=isPropGroundOpaque(bx+ax+bx2,by+ay+by2,bz+az+bz2)?1:0;
   return calcAOLevel(s1,s2,cr);
  };
  const emitPropBox=(bx0,by0,bz0,bx1,by1,bz1,cr,cg,cb,sl)=>{
   for(let fi=0;fi<faces.length;fi++){
    const f=faces[fi],n=f.d,fv=f.v;
    const shade=n[1]===1?1.13:n[1]===-1?.65:n[0]!==0?.83:.92;
    emitQuad(
     fv[0][0]?bx1:bx0,fv[0][1]?by1:by0,fv[0][2]?bz1:bz0,
     fv[1][0]?bx1:bx0,fv[1][1]?by1:by0,fv[1][2]?bz1:bz0,
     fv[2][0]?bx1:bx0,fv[2][1]?by1:by0,fv[2][2]?bz1:bz0,
     fv[3][0]?bx1:bx0,fv[3][1]?by1:by0,fv[3][2]?bz1:bz0,
     n[0],n[1],n[2],cr*shade,cg*shade,cb*shade,1,1,1,1,sl
    );
   }
  };
  if(halfOW>0)syncLocalColTop.fill(-32768);
  const fvTop=faces[2].v;
  for(let i=0;i<syncPropLen;i+=4){
   const x=syncPropBuf[i],y=syncPropBuf[i+1],z=syncPropBuf[i+2],t=syncPropBuf[i+3];
   if(SYNC_FLOWER_CODE(t)){
    const fCol=colors[CODE_TO_BLOCK[t]||'flower_yellow']||colors.flower_yellow;
    emitPropBox(x+0.44,y,z+0.44,x+0.56,y+0.34,z+0.56,0.06,0.26,0.04,0.96);
    emitPropBox(x+0.30,y+0.30,z+0.30,x+0.70,y+0.54,z+0.70,fCol.r,fCol.g,fCol.b,1.0);
    propQuads+=12;propNaive+=12;continue;
   }
   if(halfOW>0){const ci=(x-x0)*CH+(z-z0);if(y>syncLocalColTop[ci])syncLocalColTop[ci]=y;}
   if(isPropGroundOpaque(x,y+1,z))continue;
   propNaive++;
   const ny=y+1;
   const k0=propAOLvl(x,ny,z,-1,0,0,0,0,1),k1=propAOLvl(x,ny,z,1,0,0,0,0,1);
   const k2=propAOLvl(x,ny,z,1,0,0,0,0,-1),k3=propAOLvl(x,ny,z,-1,0,0,0,0,-1);
   if(k0===k1&&k1===k2&&k2===k3){
    const bKey=(((((y-MIN_Y)&255)<<6)|(t&63))<<2|(k0&3))*256+255;
    addHorizGreedyCell(syncEditedMerger,bKey,x-x0,z-z0);
   }else{
    const type=CODE_TO_BLOCK[t]||'stone';
    const c=(type==='log'||type==='birch_log')?colors.wood:(colors[type]||colors.stone);
    emitQuad(
     x+fvTop[0][0],y+fvTop[0][1],z+fvTop[0][2],x+fvTop[1][0],y+fvTop[1][1],z+fvTop[1][2],
     x+fvTop[2][0],y+fvTop[2][1],z+fvTop[2][2],x+fvTop[3][0],y+fvTop[3][1],z+fvTop[3][2],
     0,1,0,c.r*1.13,c.g*1.13,c.b*1.13,aoLevelToFloat(k0),aoLevelToFloat(k1),aoLevelToFloat(k2),aoLevelToFloat(k3),1
    );
    propQuads++;
   }
  }
  propQuads+=flushHorizGreedyBuckets(syncEditedMerger,(bKey,lx,lz,w,d)=>{
   const high=Math.floor(bKey/256),aoF=aoLevelToFloat(high&3),t=(high>>>2)&63,y=((high>>>8)&255)+MIN_Y;
   const type=CODE_TO_BLOCK[t]||'stone';
   const c=(type==='log'||type==='birch_log')?colors.wood:(colors[type]||colors.stone);
   const wx0=x0+lx,wx1=wx0+w,wz0=z0+lz,wz1=wz0+d,wy=y+1;
   emitQuad(wx0,wy,wz1,wx1,wy,wz1,wx1,wy,wz0,wx0,wy,wz0,0,1,0,c.r*1.13,c.g*1.13,c.b*1.13,aoF,aoF,aoF,aoF,1);
  });
  for(let fi=0;fi<faces.length;fi++){
   if(fi===2)continue;
   const f=faces[fi],n=f.d,fv=f.v,nx=n[0],ny=n[1],nz=n[2],v0=fv[0];
   const ux=fv[1][0]-v0[0],uy=fv[1][1]-v0[1],uz=fv[1][2]-v0[2];
   const vx=fv[3][0]-v0[0],vy=fv[3][1]-v0[1],vz=fv[3][2]-v0[2];
   const ua=ux!==0?0:uy!==0?1:2,va=vx!==0?0:vy!==0?1:2;
   const us=ua===0?ux:ua===1?uy:uz,vs=va===0?vx:va===1?vy:vz;
   const du0x=ua===0?-us:0,du0y=ua===1?-us:0,du0z=ua===2?-us:0;
   const du1x=ua===0?us:0,du1y=ua===1?us:0,du1z=ua===2?us:0;
   const dv0x=va===0?-vs:0,dv0y=va===1?-vs:0,dv0z=va===2?-vs:0;
   const dv1x=va===0?vs:0,dv1y=va===1?vs:0,dv1z=va===2?vs:0;
   const shade=ny===1?1.13:ny===-1?.65:nx!==0?.83:.92;
   for(let i=0;i<syncPropLen;i+=4){
    const x=syncPropBuf[i],y=syncPropBuf[i+1],z=syncPropBuf[i+2],t=syncPropBuf[i+3];
    if(SYNC_NON_SOLID_CODE(t))continue;
    const ax=x+nx,ay=y+ny,az=z+nz;
    if(isPropGroundOpaque(ax,ay,az))continue;
    propNaive++;
    const k0=propAOLvl(ax,ay,az,du0x,du0y,du0z,dv0x,dv0y,dv0z),k1=propAOLvl(ax,ay,az,du1x,du1y,du1z,dv0x,dv0y,dv0z);
    const k2=propAOLvl(ax,ay,az,du1x,du1y,du1z,dv1x,dv1y,dv1z),k3=propAOLvl(ax,ay,az,du0x,du0y,du0z,dv1x,dv1y,dv1z);
    if(k0===k1&&k1===k2&&k2===k3){
     if(fi===3)addHorizGreedyCell(syncEditedMerger,(((((y-MIN_Y)&255)<<6)|(t&63))<<2|(k0&3))*256+255,x-x0,z-z0);
     else addVertGreedyCell(syncEditedMerger,(((((((fi===0||fi===1?x-x0:z-z0)&15)<<6)|(t&63))<<2)|(k0&3))<<8)|255,y,fi===0||fi===1?z-z0:x-x0);
     continue;
    }
    const c=colors[CODE_TO_BLOCK[t]||'stone']||colors.stone;
    emitQuad(
     x+fv[0][0],y+fv[0][1],z+fv[0][2],x+fv[1][0],y+fv[1][1],z+fv[1][2],
     x+fv[2][0],y+fv[2][1],z+fv[2][2],x+fv[3][0],y+fv[3][1],z+fv[3][2],
     nx,ny,nz,c.r*shade,c.g*shade,c.b*shade,aoLevelToFloat(k0),aoLevelToFloat(k1),aoLevelToFloat(k2),aoLevelToFloat(k3),1
    );
    propQuads++;
   }
   if(fi===3){
    propQuads+=flushHorizGreedyBuckets(syncEditedMerger,(bKey,lx,lz,w,d)=>{
     const high=Math.floor(bKey/256),aoF=aoLevelToFloat(high&3),t=(high>>>2)&63,y=((high>>>8)&255)+MIN_Y;
     const c=colors[CODE_TO_BLOCK[t]||'stone']||colors.stone;
     emitQuad(x0+lx,y,z0+lz,x0+lx+w,y,z0+lz,x0+lx+w,y,z0+lz+d,x0+lx,y,z0+lz+d,0,-1,0,c.r*0.65,c.g*0.65,c.b*0.65,aoF,aoF,aoF,aoF,1);
    });
   }else{
    propQuads+=flushVertGreedyBuckets(syncEditedMerger,(sigKey,hStart,startY,hLen,hY)=>{
     const aoF=aoLevelToFloat((sigKey>>>8)&3),t=(sigKey>>>10)&63,plane=(sigKey>>>16)&15;
     const c=colors[CODE_TO_BLOCK[t]||'stone']||colors.stone,cr=c.r*shade,cg=c.g*shade,cb=c.b*shade,y0=startY,y1=startY+hY;
     if(fi===0)emitQuad(x0+plane+1,y0,z0+hStart,x0+plane+1,y1,z0+hStart,x0+plane+1,y1,z0+hStart+hLen,x0+plane+1,y0,z0+hStart+hLen,1,0,0,cr,cg,cb,aoF,aoF,aoF,aoF,1);
     else if(fi===1)emitQuad(x0+plane,y0,z0+hStart+hLen,x0+plane,y1,z0+hStart+hLen,x0+plane,y1,z0+hStart,x0+plane,y0,z0+hStart,-1,0,0,cr,cg,cb,aoF,aoF,aoF,aoF,1);
     else if(fi===4)emitQuad(x0+hStart+hLen,y0,z0+plane+1,x0+hStart+hLen,y1,z0+plane+1,x0+hStart,y1,z0+plane+1,x0+hStart,y0,z0+plane+1,0,0,1,cr,cg,cb,aoF,aoF,aoF,aoF,1);
     else emitQuad(x0+hStart,y0,z0+plane,x0+hStart,y1,z0+plane,x0+hStart+hLen,y1,z0+plane,x0+hStart+hLen,y0,z0+plane,0,0,-1,cr,cg,cb,aoF,aoF,aoF,aoF,1);
    });
   }
  }
  if(halfOW>0){
   const propTopLookup=(wx,wz)=>{
    const lx=wx-x0,lz=wz-z0;
    if(lx>=0&&lx<CH&&lz>=0&&lz<CH){const pt=syncLocalColTop[lx*CH+lz];if(pt!==-32768)return pt;}
    return (lx>=-1&&lx<=CH&&lz>=-1&&lz<=CH)?heights[(lx+1)*stride+(lz+1)]:MIN_Y;
   };
   for(let i=0;i<syncPropLen;i+=4){
    if(SYNC_NON_SOLID_CODE(syncPropBuf[i+3]))continue;
    const wx=syncPropBuf[i],wy=syncPropBuf[i+1],wz=syncPropBuf[i+2],lx=wx-x0,lz=wz-z0;
    if(syncLocalColTop[lx*CH+lz]!==wy)continue;
    if(wy>propTopLookup(wx+1,wz)&&!isPropGroundOpaque(wx+1,wy,wz))addOutlineEdgeCell(syncOutlineMerger,0,wy,255,lx,lz);
    if(wy>propTopLookup(wx-1,wz)&&!isPropGroundOpaque(wx-1,wy,wz))addOutlineEdgeCell(syncOutlineMerger,1,wy,255,lx,lz);
    if(wy>propTopLookup(wx,wz+1)&&!isPropGroundOpaque(wx,wy,wz+1))addOutlineEdgeCell(syncOutlineMerger,2,wy,255,lz,lx);
    if(wy>propTopLookup(wx,wz-1)&&!isPropGroundOpaque(wx,wy,wz-1))addOutlineEdgeCell(syncOutlineMerger,3,wy,255,lz,lx);
   }
   flushOutlineEdgeSpans(syncOutlineMerger,(dir,a,b,len,wy,slByte)=>{
    const y=wy+1+edgeY;
    if(dir===0)emitEdgeQuad(x0+a+1-halfOW,y,z0+b,x0+a+1-halfOW,y,z0+b+len,x0+a+1+halfOW,y,z0+b+len,x0+a+1+halfOW,y,z0+b,slByte);
    else if(dir===1)emitEdgeQuad(x0+a-halfOW,y,z0+b,x0+a-halfOW,y,z0+b+len,x0+a+halfOW,y,z0+b+len,x0+a+halfOW,y,z0+b,slByte);
    else if(dir===2)emitEdgeQuad(x0+b,y,z0+a+1+halfOW,x0+b+len,y,z0+a+1+halfOW,x0+b+len,y,z0+a+1-halfOW,x0+b,y,z0+a+1-halfOW,slByte);
    else emitEdgeQuad(x0+b,y,z0+a+halfOW,x0+b+len,y,z0+a+halfOW,x0+b+len,y,z0+a-halfOW,x0+b,y,z0+a-halfOW,slByte);
   });
  }
 }
 ampe.stats.greedyQuads+=(gStats.topQuads+gStats.cliffQuads+propQuads);
 ampe.stats.naiveFaces+=(gStats.naiveTopFaces+gStats.naiveCliffFaces+propNaive);
 const posArr=syncPosBuf.slice(0,vCount*3);
 const nrmArr=syncNrmBuf.slice(0,vCount*3);
 const colArr=syncColBuf.slice(0,vCount*3);
 const aoArr=syncAoBuf.slice(0,vCount);
 const skyArr=syncSkyBuf.slice(0,vCount);
 const idxArr=vCount<=65535?new Uint16Array(syncIdxBuf.subarray(0,iCount)):syncIdxBuf.slice(0,iCount);
 const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.BufferAttribute(posArr,3));g.setAttribute('normal',new THREE.BufferAttribute(nrmArr,3,true));g.setAttribute('color',new THREE.BufferAttribute(colArr,3,true));g.setAttribute('aAO',new THREE.BufferAttribute(aoArr,1,true));g.setAttribute('aSkyLight',new THREE.BufferAttribute(skyArr,1,true));g.setIndex(new THREE.BufferAttribute(idxArr,1));g.computeBoundingSphere();g.computeBoundingBox();
 const mesh=new THREE.Mesh(g,mat);mesh.frustumCulled=true;mesh.receiveShadow=false;mesh.castShadow=false;mesh.matrixAutoUpdate=false;mesh.updateMatrix();mesh.userData.chunk=[cx,cz];mesh.userData.cxMid=cx*CH+CH*.5;mesh.userData.czMid=cz*CH+CH*.5;mesh.userData.isEdited=false;mesh.userData.useFloatPos=true;mesh.userData.minSurfaceH=gStats.minSurfaceH;mesh.userData.noWater=!anySyncWater;
 if(g.boundingBox)mesh.userData.worldBox=g.boundingBox.clone();
 if(edgeWidth>0&&eCount>0){
  const eQuads=eCount>>2;
  const eg=new THREE.BufferGeometry();eg.setAttribute('position',new THREE.BufferAttribute(syncEdgePosBuf.slice(0,eCount*3),3));eg.setAttribute('aSkyLight',new THREE.BufferAttribute(syncEdgeSkyBuf.slice(0,eCount),1,true));
  const useShared=settings.sharedOutlineIndices!==false&&eCount<=65532;
  if(useShared){
   eg.setIndex(getSharedQuadIndexAttr());
   eg.setDrawRange(0,eQuads*6);
  }else{
   const ei=eCount<=65535?new Uint16Array(eQuads*6):new Uint32Array(eQuads*6);
   for(let q=0;q<eQuads;q++){const b=q*4,o=q*6;ei[o]=b;ei[o+1]=b+1;ei[o+2]=b+2;ei[o+3]=b;ei[o+4]=b+2;ei[o+5]=b+3}
   eg.setIndex(new THREE.BufferAttribute(ei,1));
  }
  eg.computeBoundingSphere();
  const outline=new THREE.Mesh(eg,terrainOutlineMat);outline.frustumCulled=true;outline.renderOrder=3;outline.layers.set(1);outline.matrixAutoUpdate=false;outline.updateMatrix();if(useShared)outline.userData.sharedQuadIndex=true;mesh.add(outline);
 }
 return mesh;
}
let sharedQuadAttr16=null;
function getSharedQuadIndexAttr(){
 if(sharedQuadAttr16)return sharedQuadAttr16;
 const maxQuads=16383;
 const arr=new Uint16Array(maxQuads*6);
 for(let q=0;q<maxQuads;q++){const b=q*4,o=q*6;arr[o]=b;arr[o+1]=b+1;arr[o+2]=b+2;arr[o+3]=b;arr[o+4]=b+2;arr[o+5]=b+3}
 sharedQuadAttr16=new THREE.BufferAttribute(arr,1);
 return sharedQuadAttr16;
}
function build(cx,cz){
 const fastMesh=buildFastTerrainChunk(cx,cz);if(fastMesh)return fastMesh;
const x0=cx*CH,z0=cz*CH,hs=new Int16Array((CH+2)*(CH+2)),bs=new Uint8Array((CH+2)*(CH+2)),sGrid=new Uint8Array((CH+2)*(CH+2)),bGrid=new Uint8Array((CH+2)*(CH+2)),wtGrid=new Int16Array((CH+2)*(CH+2)),mmGrid=new Float32Array((CH+2)*(CH+2));
const idx=(x,z)=>(x+1)*(CH+2)+(z+1);
for(let x=-1;x<=CH;x++)for(let z=-1;z<=CH;z++){let wx=x0+x,wz=z0+z,inf=hydrologyAt(wx,wz),gi=idx(x,z);hs[gi]=inf.h;bs[gi]=inf.isSand?1:0;sGrid[gi]=inf.surfaceCode??(inf.isSand?BLOCK_TYPE_CODE.sand:BLOCK_TYPE_CODE.grass);bGrid[gi]=inf.biomeId??BIOME_ID.PLAIN;wtGrid[gi]=inf.waterTop;mmGrid[gi]=inf.mtnMask||0}
const cfg=getTerrainConfig();
const cavesOn=cfg.cavesEnabled!==false;
const propMap=new Map(),editTops=new Map(),editedCandidateYs=new Map(),emissiveSources=[];
const addCand=(wx,wy,wz)=>{
 if(wx<x0||wx>=x0+CH||wz<z0||wz>=z0+CH)return;
 const candidateColumn=colKey(wx,wz);let ys=editedCandidateYs.get(candidateColumn);
 if(!ys){ys=new Set();editedCandidateYs.set(candidateColumn,ys)}
 ys.add(wy);
};
collectChunkBiomeProps(cx,cz,CH,(px,py,pz,pc)=>{
 const pName=CODE_TO_BLOCK[pc];
 if(!pName)return;
 propMap.set(key(px,py,pz),pName);
 addCand(px,py,pz);
 if(!NON_SOLID_BLOCKS.has(pName)){const ck=colKey(px,pz);editTops.set(ck,Math.max(editTops.get(ck)??(MIN_Y-1),py))}
});
const typeAt=(x,y,z)=>{
 const k=key(x,y,z);
 if(edits.has(k))return edits.get(k);
 if(y<MIN_Y)return null;
 let lx=x-x0,lz=z-z0;
 if(lx>=-1&&lx<=CH&&lz>=-1&&lz<=CH){
  let i=idx(lx,lz),h=hs[i];
  if(y>h){const pv=propMap.get(k);return pv||null}
  if(cavesOn&&isCaveAt(x,y,z,h,mmGrid[i]))return null;
  if(y===h)return CODE_TO_BLOCK[sGrid[i]]||'grass';
  const bid=bGrid[i];
  if(bid===BIOME_ID.SAND)return y>h-4?'sand':y>h-10?'sandstone':'stone';
  if(bid===BIOME_ID.MOUNTAIN&&(h>=cfg.seaLevel+14||sGrid[i]===BLOCK_TYPE_CODE.alpine_stone))return 'alpine_stone';
  if(wtGrid[i]!==NO_WATER_TOP&&wtGrid[i]>h)return y>=h-1?'sand':'stone';
  if(y>h-4)return 'dirt';
  return 'stone';
 }
 return block(x,y,z);
};
const isOpaqueAt=(x,y,z)=>{const t=typeAt(x,y,z);return t!==null&&!NON_SOLID_BLOCKS.has(t)};
for(let ecx=cx-1;ecx<=cx+1;ecx++)for(let ecz=cz-1;ecz<=cz+1;ecz++){
 const editKeys=editsByChunk.get(chunkKey(ecx,ecz));if(!editKeys)continue;
 for(const k of editKeys){
  const ex=decodeVoxelX(k),ey=decodeVoxelY(k),ez=decodeVoxelZ(k),value=edits.get(k),col=colKey(ex,ez);
  if(value&&EMISSIVE_BLOCKS.has(value))emissiveSources.push(ex,ey,ez);
  if(ecx===cx&&ecz===cz&&value&&!NON_SOLID_BLOCKS.has(value))editTops.set(col,Math.max(editTops.get(col)??(MIN_Y-1),ey));
  for(const [dx,dz,dy] of [[0,0,0],[0,0,-1],[0,0,1],[-1,0,0],[1,0,0],[0,-1,0],[0,1,0]])addCand(ex+dx,ey+dy,ez+dz);
 }
}
const blocks=[];
const hasExposedNeighbor=(x,y,z)=>{
 if(!isOpaqueAt(x,y,z))return true;
 const ncx=Math.floor(x/CH),ncz=Math.floor(z/CH);
 return (ncx!==cx||ncz!==cz)&&!loaded.has(chunkKey(ncx,ncz));
};
for(let x=0;x<CH;x++)for(let z=0;z<CH;z++){
 const wx=x0+x,wz=z0+z,ck=colKey(wx,wz),baseH=hs[idx(x,z)],h=Math.max(baseH,editTops.get(ck)??-1);
 const candidates=new Set([MIN_Y,baseH,h]);
 for(const nh of [hs[idx(x+1,z)],hs[idx(x-1,z)],hs[idx(x,z+1)],hs[idx(x,z-1)]]){
  for(let y=Math.max(MIN_Y,nh+1);y<=h;y++)candidates.add(y);
 }
 if(cavesOn&&hasExposedCaveInColumn(wx,wz,baseH,mmGrid[idx(x,z)])){
  for(let y=Math.max(MIN_Y,baseH-9);y<=baseH;y++)candidates.add(y);
 }
 if(x===0&&!loaded.has(chunkKey(cx-1,cz))||x===CH-1&&!loaded.has(chunkKey(cx+1,cz))||z===0&&!loaded.has(chunkKey(cx,cz-1))||z===CH-1&&!loaded.has(chunkKey(cx,cz+1))){
  if(editsByChunk.size>0){
   for(let y=MIN_Y;y<=h;y++)candidates.add(y);
  }else{
   const minNb=Math.min(hs[idx(x+1,z)],hs[idx(x-1,z)],hs[idx(x,z+1)],hs[idx(x,z-1)]);
   for(let y=Math.max(MIN_Y,Math.min(minNb+1,baseH-14));y<=h;y++)candidates.add(y);
  }
 }
 const editedYs=editedCandidateYs.get(ck);
 if(editedYs)for(const y of editedYs)if(y>=MIN_Y&&y<=MAX)candidates.add(y);
 for(const y of candidates){
  const type=typeAt(wx,y,wz);if(!type||type==='water')continue;
  if(NON_SOLID_BLOCKS.has(type)||(y>MIN_Y&&!isOpaqueAt(wx,y-1,wz))||!isOpaqueAt(wx,y+1,wz)||
     hasExposedNeighbor(wx+1,y,wz)||hasExposedNeighbor(wx-1,y,wz)||
     hasExposedNeighbor(wx,y,wz+1)||hasExposedNeighbor(wx,y,wz-1)){
   blocks.push([wx,y,wz,type]);
  }
 }
}
const SKY_FALLOFF=[1,.72,.48,.28,.14,.06,.02,0];
const EMIT_FALLOFF=[1,.95,.82,.64,.44,.25];
const MAX_SKY_DEPTH=6;
const airSkyCache=new Map();
const isSkyOpenAt=(x,y,z)=>{
 const ck=colKey(x,z);
 const lx=x-x0,lz=z-z0;
 const baseCh=(lx>=-1&&lx<=CH&&lz>=-1&&lz<=CH)?hs[idx(lx,lz)]:height(x,z);
 const top=Math.max(baseCh,columnEditTops.get(ck)??(MIN_Y-1));
 if(y>top)return true;
 if(!editsByColumn.has(ck)&&propMap.size===0&&!cavesOn)return false;
 for(let cy=y;cy<=top;cy++){if(isOpaqueAt(x,cy,z))return false}
 return true;
};
const getAirSkyLight=(ax,ay,az)=>{
 const ck=key(ax,ay,az);
 if(airSkyCache.has(ck))return airSkyCache.get(ck);
 if(isOpaqueAt(ax,ay,az)){airSkyCache.set(ck,0);return 0}
 let best=0;
 if(isSkyOpenAt(ax,ay,az)){
  best=1;
 }else{
  const visited=new Set([ck]);
  const queue=[[ax,ay,az,0]];
  let qi=0;
  while(qi<queue.length&&qi<140){
   const [qx,qy,qz,d]=queue[qi++];
   if(d>=MAX_SKY_DEPTH)continue;
   const nd=d+1;
   for(const [ox,oy,oz] of [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]]){
    const nx=qx+ox,ny=qy+oy,nz=qz+oz;
    if(ny<MIN_Y||ny>MAX+1)continue;
    const nk=key(nx,ny,nz);
    if(visited.has(nk)||isOpaqueAt(nx,ny,nz))continue;
    visited.add(nk);
    if(isSkyOpenAt(nx,ny,nz)){
     const val=SKY_FALLOFF[nd]??0;
     if(val>best)best=val;
     qi=queue.length;
     break;
    }
    queue.push([nx,ny,nz,nd]);
   }
  }
 }
 if(best<1&&emissiveSources.length>0){
  for(let ei=0;ei<emissiveSources.length;ei+=3){
   const md=Math.abs(ax-emissiveSources[ei])+Math.abs(ay-emissiveSources[ei+1])+Math.abs(az-emissiveSources[ei+2]);
   if(md<=5){const ev=EMIT_FALLOFF[md];if(ev>best)best=ev}
  }
 }
 airSkyCache.set(ck,best);
 return best;
};
const positions=[],normals=[],cols=[],aoValues=[],skyLights=[],indices=[];let count=0;
const vertexAOLvlSync=(bx,by,bz,ax,ay,az,bx2,by2,bz2)=>{
 const s1=isOpaqueAt(bx+ax,by+ay,bz+az)?1:0;
 const s2=isOpaqueAt(bx+bx2,by+by2,bz+bz2)?1:0;
 const cr=isOpaqueAt(bx+ax+bx2,by+ay+by2,bz+az+bz2)?1:0;
 return calcAOLevel(s1,s2,cr);
};
const packSLByte=v=>{const n=Math.round(v*255);return n<0?0:n>255?255:n};
const emitQuadSync=(x0p,y0p,z0p,x1p,y1p,z1p,x2p,y2p,z2p,x3p,y3p,z3p,nx,ny,nz,cr,cg,cb,a0,a1,a2,a3,sl)=>{
 positions.push(x0p,y0p,z0p,x1p,y1p,z1p,x2p,y2p,z2p,x3p,y3p,z3p);
 normals.push(nx,ny,nz,nx,ny,nz,nx,ny,nz,nx,ny,nz);
 cols.push(cr,cg,cb,cr,cg,cb,cr,cg,cb,cr,cg,cb);
 aoValues.push(a0,a1,a2,a3);
 skyLights.push(sl,sl,sl,sl);
 if(a0+a2>a1+a3)indices.push(count,count+1,count+2,count,count+2,count+3);
 else indices.push(count+1,count+2,count+3,count+1,count+3,count);
 count+=4;
};
const emitBoxSync=(bx0,by0,bz0,bx1,by1,bz1,cr,cg,cb,sl)=>{
 for(let fi=0;fi<faces.length;fi++){
  const f=faces[fi],n=f.d,fv=f.v;
  const shade=n[1]===1?1.13:n[1]===-1?.65:n[0]!==0?.83:.92;
  emitQuadSync(
   fv[0][0]?bx1:bx0,fv[0][1]?by1:by0,fv[0][2]?bz1:bz0,
   fv[1][0]?bx1:bx0,fv[1][1]?by1:by0,fv[1][2]?bz1:bz0,
   fv[2][0]?bx1:bx0,fv[2][1]?by1:by0,fv[2][2]?bz1:bz0,
   fv[3][0]?bx1:bx0,fv[3][1]?by1:by0,fv[3][2]?bz1:bz0,
   n[0],n[1],n[2],cr*shade,cg*shade,cb*shade,1,1,1,1,sl
  );
 }
};

let editedGreedyQuads=0,editedNaiveFaces=0;
// Binary Greedy 4.0: Top faces (+Y) coalesced across 2D horizontal XZ bitmasks + custom 3D torches & flowers
const fvTop=faces[2].v;
for(let i=0;i<blocks.length;i++){
 const b=blocks[i],x=b[0],y=b[1],z=b[2],type=b[3];
 if(type==='water')continue;
 if(type==='torch'){
  emitBoxSync(x+0.42,y,z+0.42,x+0.58,y+0.60,z+0.58,0.26,0.10,0.03,0.92);
  emitBoxSync(x+0.40,y+0.60,z+0.40,x+0.60,y+0.82,z+0.60,1.0,0.78,0.18,1.0);
  editedGreedyQuads+=12;editedNaiveFaces+=12;
  continue;
 }
 if(isFlowerType(type)){
  const fCol=colors[type]||colors.flower_yellow;
  emitBoxSync(x+0.44,y,z+0.44,x+0.56,y+0.34,z+0.56,0.06,0.26,0.04,0.96);
  emitBoxSync(x+0.30,y+0.30,z+0.30,x+0.70,y+0.54,z+0.70,fCol.r,fCol.g,fCol.b,1.0);
  editedGreedyQuads+=12;editedNaiveFaces+=12;
  continue;
 }
 if(isOpaqueAt(x,y+1,z))continue;
 editedNaiveFaces++;
 const tCode=BLOCK_TYPE_CODE[type]||3;
 const sl=EMISSIVE_BLOCKS.has(type)?1:getAirSkyLight(x,y+1,z);
 const ny=y+1;
 const k0=vertexAOLvlSync(x,ny,z,-1,0,0,0,0,1);
 const k1=vertexAOLvlSync(x,ny,z,1,0,0,0,0,1);
 const k2=vertexAOLvlSync(x,ny,z,1,0,0,0,0,-1);
 const k3=vertexAOLvlSync(x,ny,z,-1,0,0,0,0,-1);
 if(k0===k1&&k1===k2&&k2===k3){
  const slByte=packSLByte(sl);
  const bKey=(((((y-MIN_Y)&255)<<6)|(tCode&63))<<2|(k0&3))*256+slByte;
  addHorizGreedyCell(syncEditedMerger,bKey,x-x0,z-z0);
 }else{
  const color=(type==='log'||type==='birch_log')?colors.wood:(colors[type]||colors.stone);
  emitQuadSync(
   x+fvTop[0][0],y+fvTop[0][1],z+fvTop[0][2],
   x+fvTop[1][0],y+fvTop[1][1],z+fvTop[1][2],
   x+fvTop[2][0],y+fvTop[2][1],z+fvTop[2][2],
   x+fvTop[3][0],y+fvTop[3][1],z+fvTop[3][2],
   0,1,0,color.r*1.13,color.g*1.13,color.b*1.13,
   aoLevelToFloat(k0),aoLevelToFloat(k1),aoLevelToFloat(k2),aoLevelToFloat(k3),sl
  );
  editedGreedyQuads++;
 }
}
editedGreedyQuads+=flushHorizGreedyBuckets(syncEditedMerger,(bKey,lx,lz,w,d)=>{
 const slByte=bKey&255;
 const high=Math.floor(bKey/256);
 const aoF=aoLevelToFloat(high&3);
 const tCode=(high>>>2)&63;
 const y=((high>>>8)&255)+MIN_Y;
 const type=CODE_TO_BLOCK[tCode]||'stone';
 const color=(type==='log'||type==='birch_log')?colors.wood:(colors[type]||colors.stone);
 const sl=slByte/255;
 const wx0=x0+lx,wx1=wx0+w,wz0=z0+lz,wz1=wz0+d,wy=y+1;
 emitQuadSync(wx0,wy,wz1,wx1,wy,wz1,wx1,wy,wz0,wx0,wy,wz0,0,1,0,color.r*1.13,color.g*1.13,color.b*1.13,aoF,aoF,aoF,aoF,sl);
});

// Binary Greedy 4.0: Bottom (-Y) & 4 Vertical faces (+X,-X,+Z,-Z) with full 2D slice merging
for(let fi=0;fi<faces.length;fi++){
 if(fi===2)continue;
 const f=faces[fi],n=f.d,fv=f.v;
 const nx=n[0],ny=n[1],nz=n[2];
 const v0=fv[0];
 const ux=fv[1][0]-v0[0],uy=fv[1][1]-v0[1],uz=fv[1][2]-v0[2];
 const vx=fv[3][0]-v0[0],vy=fv[3][1]-v0[1],vz=fv[3][2]-v0[2];
 const ua=ux!==0?0:uy!==0?1:2;
 const va=vx!==0?0:vy!==0?1:2;
 const us=ua===0?ux:ua===1?uy:uz;
 const vs=va===0?vx:va===1?vy:vz;
 const du0x=ua===0?-us:0,du0y=ua===1?-us:0,du0z=ua===2?-us:0;
 const du1x=ua===0?us:0,du1y=ua===1?us:0,du1z=ua===2?us:0;
 const dv0x=va===0?-vs:0,dv0y=va===1?-vs:0,dv0z=va===2?-vs:0;
 const dv1x=va===0?vs:0,dv1y=va===1?vs:0,dv1z=va===2?vs:0;
 const shade=ny===1?1.13:ny===-1?0.65:nx!==0?0.83:0.92;
 const verticalOnU=Math.abs(uy)>Math.abs(vy);
 for(let i=0;i<blocks.length;i++){
  const b=blocks[i],x=b[0],y=b[1],z=b[2],type=b[3];
  if(NON_SOLID_BLOCKS.has(type))continue;
  if(fi===3&&y<=MIN_Y)continue;
  const ax=x+nx,ay=y+ny,az=z+nz;
  const neighborExists=isOpaqueAt(ax,ay,az);
  const ncx=Math.floor(ax/CH),ncz=Math.floor(az/CH);
  const crossesChunk=ncx!==cx||ncz!==cz;
  if(neighborExists&&(!crossesChunk||loaded.has(chunkKey(ncx,ncz))))continue;
  editedNaiveFaces++;
  const tCode=BLOCK_TYPE_CODE[type]||3;
  const k0=vertexAOLvlSync(ax,ay,az,du0x,du0y,du0z,dv0x,dv0y,dv0z);
  const k1=vertexAOLvlSync(ax,ay,az,du1x,du1y,du1z,dv0x,dv0y,dv0z);
  const k2=vertexAOLvlSync(ax,ay,az,du1x,du1y,du1z,dv1x,dv1y,dv1z);
  const k3=vertexAOLvlSync(ax,ay,az,du0x,du0y,du0z,dv1x,dv1y,dv1z);
  const sl=EMISSIVE_BLOCKS.has(type)?1:getAirSkyLight(ax,ay,az);
  const uniformAO=(k0===k1&&k1===k2&&k2===k3);
  const splitLip=isSplitTopType(type)&&ny===0;
  if(fi===3&&uniformAO){
   const slByte=packSLByte(sl);
   const bKey=(((((y-MIN_Y)&255)<<6)|(tCode&63))<<2|(k0&3))*256+slByte;
   addHorizGreedyCell(syncEditedMerger,bKey,x-x0,z-z0);
   continue;
  }
  if(fi!==3&&!splitLip&&uniformAO){
   const plane=(fi===0||fi===1)?(x-x0):(z-z0);
   const horizBit=(fi===0||fi===1)?(z-z0):(x-x0);
   const slByte=packSLByte(sl);
   const sigKey=((((((plane&15)<<6)|(tCode&63))<<2)|(k0&3))<<8)|slByte;
   addVertGreedyCell(syncEditedMerger,sigKey,y,horizBit);
   continue;
  }
  const a0=aoLevelToFloat(k0),a1=aoLevelToFloat(k1),a2=aoLevelToFloat(k2),a3=aoLevelToFloat(k3);
  const p0x=x+fv[0][0],p0y=y+fv[0][1],p0z=z+fv[0][2];
  const p1x=x+fv[1][0],p1y=y+fv[1][1],p1z=z+fv[1][2];
  const p2x=x+fv[2][0],p2y=y+fv[2][1],p2z=z+fv[2][2];
  const p3x=x+fv[3][0],p3y=y+fv[3][1],p3z=z+fv[3][2];
  if(splitLip){
   const topY=Math.max(p0y,p1y,p2y,p3y),cutY=topY-0.25;
   const lowAx=p0x,lowAy=p0y,lowAz=p0z;
   const lowBx=verticalOnU?p3x:p1x,lowBy=verticalOnU?p3y:p1y,lowBz=verticalOnU?p3z:p1z;
   const highAx=verticalOnU?p1x:p3x,highAy=verticalOnU?p1y:p3y,highAz=verticalOnU?p1z:p3z;
   const highBx=p2x,highBy=p2y,highBz=p2z;
   const tA=Math.max(0,Math.min(1,(cutY-lowAy)/(highAy-lowAy)));
   const tB=Math.max(0,Math.min(1,(cutY-lowBy)/(highBy-lowBy)));
   const midAx=lowAx+(highAx-lowAx)*tA,midAy=lowAy+(highAy-lowAy)*tA,midAz=lowAz+(highAz-lowAz)*tA;
   const midBx=lowBx+(highBx-lowBx)*tB,midBy=lowBy+(highBy-lowBy)*tB,midBz=lowBz+(highBz-lowBz)*tB;
   const aoLowA=a0,aoLowB=verticalOnU?a3:a1;
   const aoHighA=verticalOnU?a1:a3,aoHighB=a2;
   const aoMidA=aoLowA+(aoHighA-aoLowA)*tA,aoMidB=aoLowB+(aoHighB-aoLowB)*tB;
   const dCol=colors.dirt,gCol=colors[type]||colors.grass;
   if(verticalOnU){
    emitQuadSync(p0x,p0y,p0z,midAx,midAy,midAz,midBx,midBy,midBz,p3x,p3y,p3z,nx,ny,nz,dCol.r*shade,dCol.g*shade,dCol.b*shade,aoLowA,aoMidA,aoMidB,aoLowB,sl);
    emitQuadSync(midAx,midAy,midAz,p1x,p1y,p1z,p2x,p2y,p2z,midBx,midBy,midBz,nx,ny,nz,gCol.r*shade,gCol.g*shade,gCol.b*shade,aoMidA,aoHighA,aoHighB,aoMidB,sl);
   }else{
    emitQuadSync(p0x,p0y,p0z,p1x,p1y,p1z,midBx,midBy,midBz,midAx,midAy,midAz,nx,ny,nz,dCol.r*shade,dCol.g*shade,dCol.b*shade,aoLowA,aoLowB,aoMidB,aoMidA,sl);
    emitQuadSync(midAx,midAy,midAz,midBx,midBy,midBz,p2x,p2y,p2z,p3x,p3y,p3z,nx,ny,nz,gCol.r*shade,gCol.g*shade,gCol.b*shade,aoMidA,aoMidB,aoHighB,aoHighA,sl);
   }
   editedGreedyQuads+=2;
  }else{
   const color=colors[type]||colors.stone;
   emitQuadSync(p0x,p0y,p0z,p1x,p1y,p1z,p2x,p2y,p2z,p3x,p3y,p3z,nx,ny,nz,color.r*shade,color.g*shade,color.b*shade,a0,a1,a2,a3,sl);
   editedGreedyQuads++;
  }
 }
 if(fi===3){
  editedGreedyQuads+=flushHorizGreedyBuckets(syncEditedMerger,(bKey,lx,lz,w,d)=>{
   const slByte=bKey&255;
   const high=Math.floor(bKey/256);
   const aoF=aoLevelToFloat(high&3);
   const tCode=(high>>>2)&63;
   const y=((high>>>8)&255)+MIN_Y;
   const color=colors[CODE_TO_BLOCK[tCode]||'stone']||colors.stone;
   const sl=slByte/255;
   const wx0=x0+lx,wx1=wx0+w,wz0=z0+lz,wz1=wz0+d;
   emitQuadSync(wx0,y,wz0,wx1,y,wz0,wx1,y,wz1,wx0,y,wz1,0,-1,0,color.r*0.65,color.g*0.65,color.b*0.65,aoF,aoF,aoF,aoF,sl);
  });
 }else{
  editedGreedyQuads+=flushVertGreedyBuckets(syncEditedMerger,(sigKey,hStart,startY,hLen,hY)=>{
   const slByte=sigKey&255;
   const aoF=aoLevelToFloat((sigKey>>>8)&3);
   const tCode=(sigKey>>>10)&63;
   const plane=(sigKey>>>16)&15;
   const color=colors[CODE_TO_BLOCK[tCode]||'stone']||colors.stone;
   const sl=slByte/255;
   const cr=color.r*shade,cg=color.g*shade,cb=color.b*shade;
   const y0=startY,y1=startY+hY;
   if(fi===0){
    const wx=x0+plane+1,wz0=z0+hStart,wz1=wz0+hLen;
    emitQuadSync(wx,y0,wz0,wx,y1,wz0,wx,y1,wz1,wx,y0,wz1,1,0,0,cr,cg,cb,aoF,aoF,aoF,aoF,sl);
   }else if(fi===1){
    const wx=x0+plane,wz0=z0+hStart,wz1=wz0+hLen;
    emitQuadSync(wx,y0,wz1,wx,y1,wz1,wx,y1,wz0,wx,y0,wz0,-1,0,0,cr,cg,cb,aoF,aoF,aoF,aoF,sl);
   }else if(fi===4){
    const wz=z0+plane+1,wx0=x0+hStart,wx1=wx0+hLen;
    emitQuadSync(wx1,y0,wz,wx1,y1,wz,wx0,y1,wz,wx0,y0,wz,0,0,1,cr,cg,cb,aoF,aoF,aoF,aoF,sl);
   }else{
    const wz=z0+plane,wx0=x0+hStart,wx1=wx0+hLen;
    emitQuadSync(wx0,y0,wz,wx0,y1,wz,wx1,y1,wz,wx1,y0,wz,0,0,-1,cr,cg,cb,aoF,aoF,aoF,aoF,sl);
   }
  });
 }
}
ampe.stats.greedyQuads+=editedGreedyQuads;
ampe.stats.naiveFaces+=editedNaiveFaces;
const vertCountB=positions.length/3;
const idxB=vertCountB<=65535?new Uint16Array(indices):new Uint32Array(indices);
const nrmArrB=packNormArr(normals),colArrB=packU8Arr(cols),aoArrB=packU8Arr(aoValues),skyArrB=packU8Arr(skyLights);
const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));g.setAttribute('normal',new THREE.BufferAttribute(nrmArrB,3,true));g.setAttribute('color',new THREE.BufferAttribute(colArrB,3,true));g.setAttribute('aAO',new THREE.BufferAttribute(aoArrB,1,true));g.setAttribute('aSkyLight',new THREE.BufferAttribute(skyArrB,1,true));g.setIndex(new THREE.BufferAttribute(idxB,1));g.computeBoundingSphere();g.computeBoundingBox();const mesh=new THREE.Mesh(g,mat);
mesh.frustumCulled=true;mesh.receiveShadow=false;mesh.castShadow=false;mesh.matrixAutoUpdate=false;mesh.updateMatrix();mesh.userData.chunk=[cx,cz];mesh.userData.cxMid=cx*CH+CH*.5;mesh.userData.czMid=cz*CH+CH*.5;mesh.userData.isEdited=true;
if(g.boundingBox)mesh.userData.worldBox=g.boundingBox.clone();
mesh.userData.edgeSkirts={};

const edgePositions=[],edgeSkyValues=[];
const edgeWidth=settings.outlinesEnabled===false?0:settings.outlineWidth,halfOW=edgeWidth*.5,edgeY=.004;
const topByColumn=new Map();
for(const [wx,wy,wz,type] of blocks){if(NON_SOLID_BLOCKS.has(type))continue;const k=colKey(wx,wz);topByColumn.set(k,Math.max(topByColumn.get(k)??-Infinity,wy))}
function addTopEdgeSpanX(x,z0p,z1p,y,sl){
 edgePositions.push(x-halfOW,y,z0p,x-halfOW,y,z1p,x+halfOW,y,z1p,x+halfOW,y,z0p);
 edgeSkyValues.push(sl,sl,sl,sl);
}
function addTopEdgeSpanZ(x0p,x1p,z,y,sl){
 edgePositions.push(x0p,y,z+halfOW,x1p,y,z+halfOW,x1p,y,z-halfOW,x0p,y,z-halfOW);
 edgeSkyValues.push(sl,sl,sl,sl);
}
function actualColumnTop(wx,wz){
 let top=Math.max(height(wx,wz),editTops.get(colKey(wx,wz))??-1);
 while(top>=0&&!isOpaqueAt(wx,top,wz))top--;
 return top;
}
if(edgeWidth>0){
 for(const [wx,wy,wz,type] of blocks){
  if(NON_SOLID_BLOCKS.has(type))continue;
  if(topByColumn.get(colKey(wx,wz))!==wy)continue;
  const slByte=packSLByte(getAirSkyLight(wx,wy+1,wz));
  const lx=wx-x0,lz=wz-z0;
  const east=topByColumn.get(colKey(wx+1,wz))??actualColumnTop(wx+1,wz);
  const west=topByColumn.get(colKey(wx-1,wz))??actualColumnTop(wx-1,wz);
  const south=topByColumn.get(colKey(wx,wz+1))??actualColumnTop(wx,wz+1);
  const north=topByColumn.get(colKey(wx,wz-1))??actualColumnTop(wx,wz-1);
  if(wy>east)addOutlineEdgeCell(syncOutlineMerger,0,wy,slByte,lx,lz);
  if(wy>west)addOutlineEdgeCell(syncOutlineMerger,1,wy,slByte,lx,lz);
  if(wy>south)addOutlineEdgeCell(syncOutlineMerger,2,wy,slByte,lz,lx);
  if(wy>north)addOutlineEdgeCell(syncOutlineMerger,3,wy,slByte,lz,lx);
 }
 flushOutlineEdgeSpans(syncOutlineMerger,(dir,a,b,len,wy,slByte)=>{
  const y=wy+1+edgeY,sl=slByte/255;
  if(dir===0)addTopEdgeSpanX(x0+a+1,z0+b,z0+b+len,y,sl);
  else if(dir===1)addTopEdgeSpanX(x0+a,z0+b,z0+b+len,y,sl);
  else if(dir===2)addTopEdgeSpanZ(x0+b,x0+b+len,z0+a+1,y,sl);
  else addTopEdgeSpanZ(x0+b,x0+b+len,z0+a,y,sl);
 });
}
if(edgePositions.length){
 const eVerts=edgePositions.length/3,eQuads=eVerts>>2;
 const eg=new THREE.BufferGeometry();eg.setAttribute('position',new THREE.Float32BufferAttribute(edgePositions,3));eg.setAttribute('aSkyLight',new THREE.BufferAttribute(packU8Arr(edgeSkyValues),1,true));
 const useShared=settings.sharedOutlineIndices!==false&&eVerts<=65532;
 if(useShared){
  eg.setIndex(getSharedQuadIndexAttr());
  eg.setDrawRange(0,eQuads*6);
 }else{
  const idxE=eVerts<=65535?new Uint16Array(eQuads*6):new Uint32Array(eQuads*6);
  for(let q=0;q<eQuads;q++){const b=q*4,o=q*6;idxE[o]=b;idxE[o+1]=b+1;idxE[o+2]=b+2;idxE[o+3]=b;idxE[o+4]=b+2;idxE[o+5]=b+3}
  eg.setIndex(new THREE.BufferAttribute(idxE,1));
 }
 eg.computeBoundingSphere();eg.computeBoundingBox();
 const outline=new THREE.Mesh(eg,terrainOutlineMat);
 outline.frustumCulled=true;outline.renderOrder=3;outline.layers.set(1);outline.matrixAutoUpdate=false;outline.updateMatrix();if(useShared)outline.userData.sharedQuadIndex=true;mesh.add(outline);
}
return mesh
}
function chunkId(x,z){return chunkKey(Math.floor(x/CH),Math.floor(z/CH))}
function refreshLoadedChunkNeighbors(removedChunks){
 // Unedited procedural terrain chunks compute side faces purely from height(),
 // so only neighbors with nearby edits depend on adjacent chunk residency.
 if(!editsByChunk.size||!removedChunks.length)return;
 const affected=new Set();
 for(let i=0;i<removedChunks.length;i++){
  const rc=removedChunks[i],cx=rc[0],cz=rc[1];
  for(const [dx,dz] of [[-1,0],[1,0],[0,-1],[0,1]]){
   const nx=cx+dx,nz=cz+dz;
   const id=chunkKey(nx,nz);
   if(loaded.has(id)&&hasNearbyChunkEdits(nx,nz))affected.add(id);
  }
 }
 for(const id of affected){
  if(editRebuildQueued.has(id))continue;
  const cx=decodeChunkX(id),cz=decodeChunkZ(id);
  editRebuildQueued.add(id);
  editRebuildQueue.push({cx,cz,id});
 }
 if(affected.size)scheduleEditRebuilds();
}
const chunkQueue=[],queued=new Set(),wantedChunks=new Set(),frameChunks=new Set(),playerCoreChunks=new Set();
const chunkCandidates=new Map(),chunkCandidateList=[],chunkPendingList=[];
const chunkFrustum=new THREE.Frustum(),chunkViewProjection=new THREE.Matrix4();
const chunkBox=new THREE.Box3(),chunkCorner=new THREE.Vector3();
const chunkRayOrigin=new THREE.Vector3(),chunkRayDirection=new THREE.Vector3();
let lastChunkRefresh=0,lastChunkCameraYaw=NaN,lastChunkCameraPitch=NaN,lastChunkPlayerCX=NaN,lastChunkPlayerCZ=NaN,lastChunkRenderDist=NaN,lastChunkPX=NaN,lastChunkPZ=NaN,lastChunkFov=NaN,lastChunkAspect=NaN,lastChunkCamDist=NaN;
function updateFogRange(){
 const scale=Math.max(.5,Math.min(1,(Number(settings.fogCutoffScale)||100)/100));
 const startPct=Math.max(10,Math.min(95,Number(settings.fogStartPercent)||52));
 const {fogStart,fogEnd}=computeAutoFogRange(autoRenderDist,CH,scale,startPct);
 miningUniforms.uFogStart.value=fogStart;
 miningUniforms.uFogStartSq.value=fogStart*fogStart;
 miningUniforms.uFogEnd.value=fogEnd;
 miningUniforms.uFogInvSpan.value=1/Math.max(fogEnd-fogStart,0.001);
 miningUniforms.uFogDensity.value=Math.max(0.1,Math.min(2.0,(Number(settings.fogDensity)??100)/100));
 miningUniforms.uFogHeightFalloff.value=Math.max(0,Math.min(1,(Number(settings.fogHeightFalloff)??0)/100));
 if(settings.tightFarClip)applyFov();
}
updateFogRange();
function updateChunks(now=performance.now(),force=false){
 const pcx=Math.floor(player.x/CH),pcz=Math.floor(player.z/CH);
 const cameraTurned=Math.abs(cameraYaw-lastChunkCameraYaw)>.015||Math.abs(cameraPitch-lastChunkCameraPitch)>.015;
 const playerMovedChunk=pcx!==lastChunkPlayerCX||pcz!==lastChunkPlayerCZ;
 const mdx=player.x-lastChunkPX,mdz=player.z-lastChunkPZ;
 const playerMovedFine=Number.isNaN(lastChunkPX)||(mdx*mdx+mdz*mdz)>=9;
 const frustumChanged=camera.fov!==lastChunkFov||Math.abs(camera.aspect-lastChunkAspect)>.02||Math.abs(cameraDistance-lastChunkCamDist)>2;
 const renderChanged=autoRenderDist!==lastChunkRenderDist;
 if(!force&&!playerMovedChunk&&!playerMovedFine&&!cameraTurned&&!frustumChanged&&!renderChanged)return;
 if(!force&&now-lastChunkRefresh<((cameraTurned||frustumChanged)?8:20))return;
 lastChunkRefresh=now;lastChunkCameraYaw=cameraYaw;lastChunkCameraPitch=cameraPitch;lastChunkPlayerCX=pcx;lastChunkPlayerCZ=pcz;
 lastChunkPX=player.x;lastChunkPZ=player.z;lastChunkFov=camera.fov;lastChunkAspect=camera.aspect;lastChunkCamDist=cameraDistance;
 camera.updateMatrixWorld();
 camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
 chunkViewProjection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
 chunkFrustum.setFromProjectionMatrix(chunkViewProjection);
 const devMaxRD=getDevMaxRenderDistance();
 const scanRadius=computeAutoScanRadius({
  isPerspective:Boolean(camera.isPerspectiveCamera),
  fovDeg:camera.fov,
  uiFovDeg:settings.cameraFov,
  aspect:camera.aspect,
  cameraDistance,
  zoom:camera.zoom,
  orthoWidth:camera.isOrthographicCamera?Math.abs(camera.right-camera.left):64,
  orthoHeight:camera.isOrthographicCamera?Math.abs(camera.top-camera.bottom):36,
  cameraPitch,
  chunkSize:CH,
  haloMargin:1,
  maxDistance:devMaxRD
 });
 autoRenderDist=scanRadius;
 settings.renderDistance=devMaxRD;
 if(scanRadius!==lastChunkRenderDist){
  lastChunkRenderDist=scanRadius;
  updateFogRange();
 }
 const maxChunkRadiusSq=(scanRadius*CH+.5*CH)*(scanRadius*CH+.5*CH);
 const scanCX=pcx,scanCZ=pcz;
 frameChunks.clear();
 chunkBox.min.y=MIN_Y-2;
 chunkBox.max.y=MAX+2;
 const pad=CH*.75;
 for(let cx=scanCX-scanRadius;cx<=scanCX+scanRadius;cx++){
  const cdx=(cx*CH+CH*.5)-player.x;
  const cdxSq=cdx*cdx;
  if(cdxSq>maxChunkRadiusSq)continue;
  chunkBox.min.x=cx*CH-pad;
  chunkBox.max.x=(cx+1)*CH+pad;
  for(let cz=scanCZ-scanRadius;cz<=scanCZ+scanRadius;cz++){
   const cdz=(cz*CH+CH*.5)-player.z;
   if(cdxSq+cdz*cdz>maxChunkRadiusSq)continue;
   chunkBox.min.z=cz*CH-pad;
   chunkBox.max.z=(cz+1)*CH+pad;
   if(chunkFrustum.intersectsBox(chunkBox))frameChunks.add(chunkKey(cx,cz));
  }
 }
 // Track recent movement and prefetch ahead of player motion.
 const moveDX=player.x-streamSampleX,moveDZ=player.z-streamSampleZ;
 if(moveDX*moveDX+moveDZ*moveDZ>=.04){const inv=1/Math.hypot(moveDX,moveDZ);streamDirectionX=moveDX*inv;streamDirectionZ=moveDZ*inv;streamSampleX=player.x;streamSampleZ=player.z;}
 // Always keep a tight player-centered core resident so rapid turns never reveal unloaded edges beside the player.
 playerCoreChunks.clear();
 const coreRadius=Math.min(4,Math.max(2,scanRadius-1));
 for(let dx=-coreRadius;dx<=coreRadius;dx++)for(let dz=-coreRadius;dz<=coreRadius;dz++)playerCoreChunks.add(chunkKey(pcx+dx,pcz+dz));
 wantedChunks.clear();
 chunkCandidates.clear();
 const addCandidate=(id,priority,ignoreCap=false)=>{
  const old=chunkCandidates.get(id);
  if(old&&priority>=old.priority)return;
  const cx=decodeChunkX(id),cz=decodeChunkZ(id);
  const dx=(cx*CH+CH*.5)-player.x,dz=(cz*CH+CH*.5)-player.z;
  const distSq=dx*dx+dz*dz;
  if(!ignoreCap&&distSq>maxChunkRadiusSq)return;
  chunkCandidates.set(id,{id,cx,cz,priority,distance:distSq});
 };
 for(const id of playerCoreChunks)addCandidate(id,0,true);
 for(const id of frameChunks)addCandidate(id,1,true);
 // Always load every chunk visible in frame PLUS a +1 chunk ring halo (clamped to max 30 chunks).
 let haloCount=0;
 const maxHaloCapSq=(devMaxRD*CH+.5*CH)*(devMaxRD*CH+.5*CH);
 for(const id of frameChunks){
  const cx=decodeChunkX(id),cz=decodeChunkZ(id);
  for(let dx=-1;dx<=1;dx++)for(let dz=-1;dz<=1;dz++){
   if(!dx&&!dz)continue;
   const nid=chunkKey(cx+dx,cz+dz);
   if(frameChunks.has(nid)||chunkCandidates.has(nid))continue;
   const hdx=((cx+dx)*CH+CH*.5)-player.x,hdz=((cz+dz)*CH+CH*.5)-player.z;
   if(hdx*hdx+hdz*hdz<=maxHaloCapSq){addCandidate(nid,2,true);haloCount++}
  }
 }
 const prefetchMode=settings.chunkPrefetchMode||'full';
 if(prefetchMode!=='off'&&settings.ampePredictiveLoading!==false){
  const turnDirX=-Math.sin(cameraTargetYaw),turnDirZ=-Math.cos(cameraTargetYaw);
  const yawCX=Math.floor((player.x+turnDirX*CH*2.5)/CH),yawCZ=Math.floor((player.z+turnDirZ*CH*2.5)/CH);
  const yawR=prefetchMode==='reduced'?1:2;
  for(let dx=-yawR;dx<=yawR;dx++)for(let dz=-yawR;dz<=yawR;dz++)addCandidate(chunkKey(yawCX+dx,yawCZ+dz),1.4);
  if(streamDirectionX||streamDirectionZ){
   const aheadCX=Math.floor((player.x+streamDirectionX*STREAM_STEP)/CH),aheadCZ=Math.floor((player.z+streamDirectionZ*STREAM_STEP)/CH);
   for(let dx=-1;dx<=1;dx++)for(let dz=-1;dz<=1;dz++)addCandidate(chunkKey(aheadCX+dx,aheadCZ+dz),1.3);
  }
 }
 const residencyLimit=computeResidencyLimit(scanRadius,frameChunks.size+haloCount,playerCoreChunks.size);
 chunkCandidateList.length=0;
 for(const item of chunkCandidates.values())chunkCandidateList.push(item);
 chunkCandidateList.sort((a,b)=>a.priority-b.priority||a.distance-b.distance);
 const limit=Math.min(chunkCandidateList.length,residencyLimit);
 for(let i=0;i<limit;i++)wantedChunks.add(chunkCandidateList[i].id);
 for(let i=chunkQueue.length-1;i>=0;i--){
  const q=chunkQueue[i];
  if(!wantedChunks.has(q.id)){
   queued.delete(q.id);
   const lastIdx=chunkQueue.length-1;
   if(i<lastIdx)chunkQueue[i]=chunkQueue[lastIdx];
   chunkQueue.pop();
  }
 }
 // Prioritize pending chunks: bootCore > core > frame > +1 halo > distance to player.
 chunkPendingList.length=0;
 let missingInFrame=0;
 for(const id of frameChunks)if(!loaded.has(id))missingInFrame++;
 for(const id of wantedChunks)if(!loaded.has(id)&&!queued.has(id)&&!workerQueued.has(id)){
  const entry=chunkCandidates.get(id);
  const cx=entry?entry.cx:decodeChunkX(id);
  const cz=entry?entry.cz:decodeChunkZ(id);
  const dx=(cx*CH+CH*.5)-player.x,dz=(cz*CH+CH*.5)-player.z;
  chunkPendingList.push({cx,cz,id,priority:dx*dx+dz*dz,frame:frameChunks.has(id),core:playerCoreChunks.has(id)});
 }
 for(let i=0;i<chunkPendingList.length;i++){const q=chunkPendingList[i];chunkQueue.push(q);queued.add(q.id)}
 if(chunkQueue.length){
  for(let i=0;i<chunkQueue.length;i++){
   const q=chunkQueue[i];
   q.frame=frameChunks.has(q.id);q.core=playerCoreChunks.has(q.id);
   q.bootCore=!gameReady&&Math.abs(q.cx-pcx)<=2&&Math.abs(q.cz-pcz)<=2;
   const dx=(q.cx*CH+CH*.5)-player.x,dz=(q.cz*CH+CH*.5)-player.z;
   q.priority=dx*dx+dz*dz;
  }
  chunkQueue.sort(compareChunkPriority);
 }
 ampe.stats.autoRenderDist=autoRenderDist;
 ampe.stats.frameChunkCount=frameChunks.size;
 ampe.stats.haloChunkCount=haloCount;
 ampe.stats.missingInFrame=missingInFrame;
 const removedChunks=editsByChunk.size?[]:null;
 for(const [id,m] of loaded){
  if(!wantedChunks.has(id)){
   if(removedChunks&&m.userData.chunk)removedChunks.push(m.userData.chunk);
   cacheChunkMesh(id,m);loaded.delete(id);loadedVersion++;
  }
 }
 if(playerMovedChunk||force){
  if(settings.outlineDrawDistance>0&&(lastOrderPCX!==pcx||lastOrderPCZ!==pcz)){
   regionBatcher.markOutlineRangeDirty(pcx,pcz,lastOrderPCX,lastOrderPCZ,settings.outlineDrawDistance);
  }
  regionBatcher.updateSectorRenderOrders(player.x,player.z);
  lastOrderPCX=pcx;lastOrderPCZ=pcz;
 }
 if(removedChunks&&removedChunks.length)refreshLoadedChunkNeighbors(removedChunks);
}
let lastChunkBuild=0,loadedVersion=0,lastWatchdogMs=0;
const terrainWorkers=[];
const workerQueued=new Set();
const workerJobs=new Map();
const workerJobOwners=new Map();
const workerJobStartedAt=new Map();
let nextTerrainWorker=0,terrainJobSeq=1;
const pendingWorkerChunks=[];
let pendingWorkerHead=0;
const workerRecyclePools=[];
const editRebuildSeqMap=new Map();
let editSeqCounter=1;
function pushWorkerRecycle(wi,data){
 if(wi<0||!data||!data.positions||!data.positions.buffer)return;
 let pool=workerRecyclePools[wi];
 if(!pool){pool=[];workerRecyclePools[wi]=pool}
 if(pool.length>=6)return;
 pool.push({
  pos:data.positions,
  nrm:data.normals,
  col:data.colors,
  ao:data.aoLights,
  sky:data.skyLights,
  idx:data.indices,
  edgePos:data.edgePositions,
  edgeSky:data.edgeSkyLights
 });
}
function popWorkerRecycle(wi){
 const pool=workerRecyclePools[wi];
 return (pool&&pool.length)?pool.pop():null;
}
function integrateWorkerChunk(data,fromWorkerIdx=-1){
 if(data.terrainVersion!==undefined&&data.terrainVersion!==getTerrainConfigVersion()){pushWorkerRecycle(fromWorkerIdx,data);return}
 const id=data.id;
 const isOutline=Boolean(data.isOutline);
 const isEditRebuild=Boolean(data.isEditRebuild);
 const isReplace=isOutline||isEditRebuild;
 if(isOutline&&data.jobSeq!==outlineRebuildActiveSeq){pushWorkerRecycle(fromWorkerIdx,data);return}
 if(isEditRebuild&&data.editSeq!==(editRebuildSeqMap.get(id)||0)){pushWorkerRecycle(fromWorkerIdx,data);return}
 if(data.error){
  if(wantedChunks.has(id)&&(!loaded.has(id)||isReplace)){
   const cx=decodeChunkX(id),cz=decodeChunkZ(id),fallback=build(cx,cz);
   const old=loaded.get(id);
   showChunkMesh(id,fallback);
   if(old)disposeChunkMesh(old);
   if(!isEditRebuild&&hasNearbyChunkEdits(cx,cz))refreshLoadedChunkNeighbors([[cx,cz]]);
  }
  return;
 }
 if(!wantedChunks.has(id)){pushWorkerRecycle(fromWorkerIdx,data);return}
 if(!isReplace&&loaded.has(id)){pushWorkerRecycle(fromWorkerIdx,data);return}
 const cx=data.cx,cz=data.cz;
 // If an unedited chunk arrived after edits were placed nearby, rebuild synchronously with authoritative edits.
 if(!data.hasEditPacket&&!isEditRebuild&&!isOutline&&hasNearbyChunkEdits(cx,cz)){
  pushWorkerRecycle(fromWorkerIdx,data);
  const old=loaded.get(id);
  const fallback=build(cx,cz);
  showChunkMesh(id,fallback);
  if(old)disposeChunkMesh(old);
  refreshLoadedChunkNeighbors([[cx,cz]]);
  return;
 }
 const geometry=new THREE.BufferGeometry();
 geometry.setAttribute('position',new THREE.BufferAttribute(data.positions,3));
 geometry.setAttribute('normal',new THREE.BufferAttribute(data.normals,3,data.normals instanceof Int8Array));
 geometry.setAttribute('color',new THREE.BufferAttribute(data.colors,3,data.colors instanceof Uint8Array));
 const vertCount=data.positions.length/3;
 const aoArr=data.aoLights||new Uint8Array(vertCount).fill(255);
 geometry.setAttribute('aAO',new THREE.BufferAttribute(aoArr,1,aoArr instanceof Uint8Array));
 const skyArr=data.skyLights||new Uint8Array(vertCount).fill(255);
 geometry.setAttribute('aSkyLight',new THREE.BufferAttribute(skyArr,1,skyArr instanceof Uint8Array));
 geometry.setIndex(new THREE.BufferAttribute(data.indices,1));
 const hasWorkerBounds=Number.isFinite(data.minY)&&Number.isFinite(data.maxY);
 if(!hasWorkerBounds){geometry.computeBoundingSphere();geometry.computeBoundingBox();}
 const mesh=new THREE.Mesh(geometry,mat);
 if(fromWorkerIdx>=0)mesh._workerIdx=fromWorkerIdx;
 mesh.frustumCulled=true;mesh.receiveShadow=false;mesh.castShadow=false;mesh.matrixAutoUpdate=false;mesh.updateMatrix();mesh.userData.chunk=[cx,cz];mesh.userData.cxMid=cx*CH+CH*.5;mesh.userData.czMid=cz*CH+CH*.5;mesh.userData.isEdited=Boolean(data.hasEditPacket||isEditRebuild);mesh.userData.useFloatPos=Boolean(data.useFloatPos);mesh.userData.minSurfaceH=Number.isFinite(data.minSurfaceH)?data.minSurfaceH:-Infinity;mesh.userData.fromWorker=true;mesh.userData.noWater=!(data.waterPositions&&data.waterPositions.length);
 if(data.dirCounts)mesh.userData.dirCounts=data.dirCounts;
 const cMinY=hasWorkerBounds?data.minY:(geometry.boundingBox?geometry.boundingBox.min.y:MIN_Y);
 const cMaxY=hasWorkerBounds?data.maxY:(geometry.boundingBox?geometry.boundingBox.max.y:MAX);
 mesh.userData.worldBox=new THREE.Box3(new THREE.Vector3(cx*CH,cMinY,cz*CH),new THREE.Vector3((cx+1)*CH,cMaxY+1.01,(cz+1)*CH));
 if(data.edgePositions&&data.edgePositions.length){
  const eVertCount=data.edgePositions.length/3,qc=eVertCount>>2;
  const edgeSky=data.edgeSkyLights&&data.edgeSkyLights.length===eVertCount?data.edgeSkyLights:new Uint8Array(eVertCount).fill(255);
  const eg=new THREE.BufferGeometry();
  eg.setAttribute('position',new THREE.BufferAttribute(data.edgePositions,3));
  eg.setAttribute('aSkyLight',new THREE.BufferAttribute(edgeSky,1,edgeSky instanceof Uint8Array));
  let useShared=false;
  if(data.edgeIndices){
   eg.setIndex(new THREE.BufferAttribute(data.edgeIndices,1));
  }else if(settings.sharedOutlineIndices!==false&&eVertCount<=65532){
   useShared=true;
   eg.setIndex(getSharedQuadIndexAttr());
   eg.setDrawRange(0,qc*6);
  }else{
   const ei=eVertCount<=65535?new Uint16Array(qc*6):new Uint32Array(qc*6);
   for(let q=0;q<qc;q++){const b=q*4,o=q*6;ei[o]=b;ei[o+1]=b+1;ei[o+2]=b+2;ei[o+3]=b;ei[o+4]=b+2;ei[o+5]=b+3}
   eg.setIndex(new THREE.BufferAttribute(ei,1));
  }
  eg.computeBoundingSphere();
  const outline=new THREE.Mesh(eg,terrainOutlineMat);
  outline.frustumCulled=true;outline.renderOrder=3;outline.layers.set(1);outline.matrixAutoUpdate=false;outline.updateMatrix();if(useShared)outline.userData.sharedQuadIndex=true;mesh.add(outline);
 }
 if(data.greedyQuads>0)ampe.stats.greedyQuads+=data.greedyQuads;
 if(data.naiveFaces>0)ampe.stats.naiveFaces+=data.naiveFaces;
 const chunkBytes=(data.positions.byteLength|0)+(data.normals.byteLength|0)+(data.colors.byteLength|0)+(aoArr.byteLength|0)+(skyArr.byteLength|0)+(data.indices.byteLength|0)+(data.edgePositions?data.edgePositions.byteLength|0:0);
 ampe.stats.avgChunkBytes=ampe.stats.avgChunkBytes>0?Math.round(ampe.stats.avgChunkBytes*0.92+chunkBytes*0.08):chunkBytes;
 const prev=isReplace?loaded.get(id):null;
 showChunkMesh(id,mesh);
 applyStaticChunkWater(id,data);
 if(prev&&prev!==mesh)disposeChunkMesh(prev);
}
function processPendingWorkerChunks(){
 const avail=pendingWorkerChunks.length-pendingWorkerHead;
 if(avail<=0){if(pendingWorkerChunks.length){pendingWorkerChunks.length=0;pendingWorkerHead=0;}ampe.stats.uploadsLastFrame=0;return 0}
 const t0=performance.now();
 if(!gameReady){
  let n=0;
  while(pendingWorkerHead<pendingWorkerChunks.length){
   const d=pendingWorkerChunks[pendingWorkerHead++];
   integrateWorkerChunk(d,d._wi!==undefined?d._wi:-1);
   n++;
  }
  pendingWorkerChunks.length=0;pendingWorkerHead=0;
  regionBatcher.flush(64,0,player.x,player.z,true);
  ampe.stats.uploadsLastFrame=n;
  if(n>ampe.stats.peakUploads)ampe.stats.peakUploads=n;
  return performance.now()-t0;
 }
 // Compact queue when head advanced past halfway so sorting operates only on live items
 if(pendingWorkerHead>0){
  if(pendingWorkerHead>=pendingWorkerChunks.length){pendingWorkerChunks.length=0;pendingWorkerHead=0;ampe.stats.uploadsLastFrame=0;return 0}
  pendingWorkerChunks.splice(0,pendingWorkerHead);
  pendingWorkerHead=0;
 }
 // Prioritize in-frame & core chunks so visible missing terrain appears instantly.
 if(pendingWorkerChunks.length>1){
  const px=player.x,pz=player.z;
  for(let i=0;i<pendingWorkerChunks.length;i++){
   const d=pendingWorkerChunks[i];
   d._pri=d.isEditRebuild?0:d.isOutline?3:playerCoreChunks.has(d.id)?0.5:frameChunks.has(d.id)?1:2;
   const dx=(d.cx*CH+CH*.5)-px,dz=(d.cz*CH+CH*.5)-pz;
   d._dist=dx*dx+dz*dz;
  }
  pendingWorkerChunks.sort((a,b)=>(a._pri-b._pri)||(a._dist-b._dist));
 }
 const useAdapt=settings.ampeAdaptiveScheduler!==false;
 const hasVisibleMissing=pendingWorkerChunks.length>0&&pendingWorkerChunks[0]._pri<=1;
 const userCap=Math.max(1,Math.min(24,Math.floor(Number(settings.chunkSpeed)||20)));
 const maxCount=hasVisibleMissing?Math.max(userCap,36):Math.min(userCap,useAdapt?ampe.scheduler.maxUploadsPerFrame:20);
 const budgetMs=hasVisibleMissing?16.0:(useAdapt?ampe.scheduler.uploadBudgetMs:6.5);
 const deadline=t0+budgetMs;
 let count=0;
 while(pendingWorkerHead<pendingWorkerChunks.length){
  const d=pendingWorkerChunks[pendingWorkerHead];
  const nextIsVis=d._pri<=1;
  if(!nextIsVis&&(count>=maxCount||performance.now()>=deadline))break;
  pendingWorkerChunks[pendingWorkerHead++]=null;
  integrateWorkerChunk(d,d._wi!==undefined?d._wi:-1);
  count++;
 }
 if(pendingWorkerHead>=pendingWorkerChunks.length){pendingWorkerChunks.length=0;pendingWorkerHead=0}
 if(count>0)regionBatcher.flush(gameReady?(hasVisibleMissing?48:16):64,gameReady?(hasVisibleMissing?14.0:6.0):50,player.x,player.z,!gameReady||hasVisibleMissing);
 ampe.stats.uploadsLastFrame=count;
 if(count>ampe.stats.peakUploads)ampe.stats.peakUploads=count;
 return performance.now()-t0;
}
const workerInFlight=[];
function sortChunkQueue(){
 if(!chunkQueue.length)return;
 const pcx=Math.floor(player.x/CH),pcz=Math.floor(player.z/CH);
 for(let i=0;i<chunkQueue.length;i++){
  const q=chunkQueue[i];
  q.frame=frameChunks.has(q.id);q.core=playerCoreChunks.has(q.id);
  q.bootCore=!gameReady&&Math.abs(q.cx-pcx)<=2&&Math.abs(q.cz-pcz)<=2;
  const dx=(q.cx*CH+CH*.5)-player.x,dz=(q.cz*CH+CH*.5)-player.z;
  q.priority=dx*dx+dz*dz;
 }
 chunkQueue.sort((a,b)=>(Number(b.bootCore)-Number(a.bootCore))||(Number(b.core)-Number(a.core))||(Number(b.frame)-Number(a.frame))||(a.priority-b.priority));
}
function createTerrainWorker(){
 const worker=new Worker(new URL('./js/terrain-worker.js',import.meta.url),{type:'module'});
 const handleWorkerFailure=()=>{
  worker.terminate();
  const failedJobs=[];
  for(const [id,owner] of workerJobOwners)if(owner===worker){
   const job=workerJobs.get(id);
   workerQueued.delete(id);workerJobs.delete(id);workerJobOwners.delete(id);workerJobStartedAt.delete(id);
   if(job&&wantedChunks.has(id)&&!loaded.has(id))failedJobs.push(job);
  }
  const index=terrainWorkers.indexOf(worker);
  if(index>=0){
   terrainWorkers.splice(index,1);
   workerInFlight.splice(index,1);
   workerRecyclePools.splice(index,1);
   for(let i=0;i<terrainWorkers.length;i++)terrainWorkers[i]._poolIdx=i;
  }
  if(terrainWorkers.length)nextTerrainWorker%=terrainWorkers.length;
  for(const job of failedJobs){if(!queued.has(job.id)){chunkQueue.push(job);queued.add(job.id)}}
  if(failedJobs.length)sortChunkQueue();
 };
 worker.onmessage=({data})=>{
  if(!data||data.id===undefined)return;
  const id=data.id;
  const wi=worker._poolIdx;
  if(wi>=0&&wi<workerInFlight.length&&workerInFlight[wi]>0)workerInFlight[wi]--;
  data._wi=wi;
  let droppedJob=null;
  if(!data.isOutline&&!data.isEditRebuild){
   droppedJob=workerJobs.get(id)||null;
   workerQueued.delete(id);workerJobs.delete(id);workerJobOwners.delete(id);workerJobStartedAt.delete(id);
  }
  if(data.terrainVersion!==undefined&&data.terrainVersion!==getTerrainConfigVersion()){
   pushWorkerRecycle(wi,data);
   if(droppedJob&&wantedChunks.has(id)&&!loaded.has(id)&&!queued.has(id)){
    chunkQueue.push(droppedJob);queued.add(id);sortChunkQueue();
   }
   return;
  }
  if(!gameReady){
   try{
    integrateWorkerChunk(data,wi);
   }catch(err){
    console.warn('Chunk integrate failed, rebuilding synchronously:',err);
    if(wantedChunks.has(id)&&!loaded.has(id)){
     const cx=decodeChunkX(id),cz=decodeChunkZ(id);
     showChunkMesh(id,build(cx,cz));
    }
   }
  }else if(wantedChunks.has(id)||data.isOutline||data.isEditRebuild){
   pendingWorkerChunks.push(data);
  }else{
   pushWorkerRecycle(wi,data);
  }
 };
 worker.onerror=err=>{
  console.warn('Terrain worker error, falling back:',err&&err.message||err);
  handleWorkerFailure();
 };
 worker.onmessageerror=err=>{
  console.warn('Terrain worker message error, falling back:',err);
  handleWorkerFailure();
 };
 return worker;
}
function initTerrainWorkers(){
 for(const worker of terrainWorkers)worker.terminate();
 terrainWorkers.length=0;
 workerInFlight.length=0;
 workerRecyclePools.length=0;
 nextTerrainWorker=0;
 const requeue=[];
 for(const [id,job] of workerJobs){
  if(job&&wantedChunks.has(id)&&!loaded.has(id))requeue.push(job);
 }
 workerQueued.clear();workerJobs.clear();workerJobOwners.clear();workerJobStartedAt.clear();
 for(const job of requeue){if(!queued.has(job.id)){chunkQueue.push(job);queued.add(job.id)}}
 try{
  const hc=navigator.hardwareConcurrency||4;
  const prefW=Number(settings.workerThreads);
  const workerCount=(Number.isFinite(prefW)&&prefW>=1)?Math.min(12,Math.max(1,Math.round(prefW))):Math.min(8,Math.max(2,hc>=8?hc-1:hc>=6?hc-1:hc>=4?hc-1:2));
  for(let i=0;i<workerCount;i++){
   const w=createTerrainWorker();
   w._poolIdx=i;
   terrainWorkers.push(w);
   workerInFlight.push(0);
   workerRecyclePools.push([]);
  }
  broadcastTerrainConfigToWorkers(getTerrainConfig());
 }catch(error){
  for(const worker of terrainWorkers)worker.terminate();
  terrainWorkers.length=0;
  workerInFlight.length=0;
  workerRecyclePools.length=0;
 }
}
function broadcastTerrainConfigToWorkers(cfg){
 const payload={type:'setTerrainConfig',config:cfg||getTerrainConfig(),version:getTerrainConfigVersion()};
 for(const worker of terrainWorkers){
  try{worker.postMessage(payload)}catch{}
 }
}
initTerrainWorkers();
function hasNearbyChunkEdits(cx,cz){
 if(!editsByChunk.size)return false;
 for(let ecx=cx-1;ecx<=cx+1;ecx++)for(let ecz=cz-1;ecz<=cz+1;ecz++){
  if(editsByChunk.has(chunkKey(ecx,ecz)))return true;
 }
 return false;
}
function dispatchEditedChunkToWorker(id,cx,cz,isOutline){
 const packet=packEditPacket(cx,cz);
 const voidPacket=packVoidPacket(cx,cz);
 const wi=ampe.pickLeastBusyWorker(terrainWorkers,workerInFlight);
 if(wi<0)return;
 const worker=terrainWorkers[wi];
 workerInFlight[wi]=(workerInFlight[wi]||0)+1;
 const editSeq=editSeqCounter++;
 editRebuildSeqMap.set(id,editSeq);
 const recycle=popWorkerRecycle(wi);
 const msg={
  id,cx,cz,
  outlineWidth:settings.outlinesEnabled===false?0:settings.outlineWidth,
  simpleCliffs:Boolean(settings.simpleCliffs),
  disableAO:settings.ambientOcclusion===false,
  skipEdgeIndices:true,
  jobSeq:isOutline?outlineRebuildActiveSeq:terrainJobSeq,
  isOutline:Boolean(isOutline),
  isEditRebuild:!isOutline,
  editSeq,
  neighborMask:chunkNeighborMask(cx,cz),
  editPacket:packet,
  voidPacket,
  recycle
 };
 const transfer=[];
 if(packet)transfer.push(packet.buffer);
 if(voidPacket)transfer.push(voidPacket.buffer);
 if(recycle){
  if(recycle.pos)transfer.push(recycle.pos.buffer);
  if(recycle.nrm)transfer.push(recycle.nrm.buffer);
  if(recycle.col)transfer.push(recycle.col.buffer);
  if(recycle.ao)transfer.push(recycle.ao.buffer);
  if(recycle.sky)transfer.push(recycle.sky.buffer);
  if(recycle.idx)transfer.push(recycle.idx.buffer);
  if(recycle.edgePos)transfer.push(recycle.edgePos.buffer);
  if(recycle.edgeSky)transfer.push(recycle.edgeSky.buffer);
 }
 if(transfer.length)worker.postMessage(msg,transfer);
 else worker.postMessage(msg);
}
// Process up to the configured chunk count each frame (maximum 20).
// Keep chunk builds on the fast terrain mesher whenever a chunk has no edits.
function processChunkQueue(){
 const nowMs=performance.now();
 const watchdogMs=gameReady?6000:2000;
 if(workerJobStartedAt.size&&nowMs-lastWatchdogMs>=400){
  lastWatchdogMs=nowMs;
  for(const [id,started] of workerJobStartedAt){
   if(nowMs-started>watchdogMs){
    const job=workerJobs.get(id);
    workerQueued.delete(id);workerJobs.delete(id);workerJobOwners.delete(id);workerJobStartedAt.delete(id);
    if(job&&wantedChunks.has(id)&&!loaded.has(id)){
     const fresh=build(job.cx,job.cz);
     showChunkMesh(id,fresh);
     if(hasNearbyChunkEdits(job.cx,job.cz))refreshLoadedChunkNeighbors([[job.cx,job.cz]]);
     break;
    }
   }
  }
 }
 if(!gameReady&&!chunkQueue.length&&!workerQueued.size){
  updateChunks(nowMs,true);
 }
 if(!chunkQueue.length)return;
 const baseDispatch=terrainWorkers.length?Math.max(1,Math.min(32,Math.floor(Number(settings.chunkSpeed)||20))):(!gameReady?10:8);
 const firstIsVisible=chunkQueue[0]&&(chunkQueue[0].core||chunkQueue[0].frame||chunkQueue[0].bootCore);
 const maxDispatch=firstIsVisible?Math.max(baseDispatch,96):((gameReady&&settings.ampeAdaptiveScheduler!==false)?Math.max(1,Math.round(baseDispatch*ampe.scheduler.dispatchScale)):baseDispatch);
 const maxInFlight=terrainWorkers.length?Math.min(48,Math.max(12,terrainWorkers.length*6)):0;
 const bgInFlightCap=Math.max(8,Math.round(maxInFlight*0.75));
 let dispatched=0,syncBuilt=0,cacheAttached=0;
 while(chunkQueue.length&&dispatched<maxDispatch&&cacheAttached<48){
  let q;
  while(chunkQueue.length&&!q){
   const next=chunkQueue.shift();queued.delete(next.id);
   if(!loaded.has(next.id)&&wantedChunks.has(next.id)&&!workerQueued.has(next.id))q=next;
  }
  if(!q)break;
  const isUrgentVis=Boolean(q.bootCore||q.core||q.frame);
  let m=reusableChunkMeshes.get(q.id);
  const needsEditCheck=hasNearbyChunkEdits(q.cx,q.cz);
  if(m&&(m.userData.isEdited||needsEditCheck)&&m.userData.neighborMask!==chunkNeighborMask(q.cx,q.cz)){
   reusableChunkMeshes.delete(q.id);ampe.trackCacheRemove(q.id);disposeChunkMesh(m);m=null;
  }else if(m){reusableChunkMeshes.delete(q.id);ampe.trackCacheRemove(q.id);ampe.stats.cacheHits++}
  if(m){
   showChunkMesh(q.id,m);
   if(needsEditCheck)refreshLoadedChunkNeighbors([[q.cx,q.cz]]);
   cacheAttached++;
   lastChunkBuild=nowMs;
   continue;
  }
  if((!terrainWorkers.length||(gameReady&&isUrgentVis&&workerQueued.size>=8))&&syncBuilt<14&&(syncBuilt<4||(performance.now()-nowMs)<10)){
   // Instant synchronous Binary Greedy 4.0 fallback for urgent visible chunks when moving/turning fast
   const fresh=build(q.cx,q.cz);
   showChunkMesh(q.id,fresh);
   if(hasNearbyChunkEdits(q.cx,q.cz))refreshLoadedChunkNeighbors([[q.cx,q.cz]]);
   syncBuilt++;
  }else if(terrainWorkers.length&&workerQueued.size<(isUrgentVis?maxInFlight:bgInFlightCap)){
   ampe.stats.cacheMisses++;
   const hasEdits=hasNearbyChunkEdits(q.cx,q.cz);
   const wi=ampe.pickLeastBusyWorker(terrainWorkers,workerInFlight);
   const worker=terrainWorkers[wi>=0?wi:0];
   if(wi>=0)workerInFlight[wi]=(workerInFlight[wi]||0)+1;
   workerQueued.add(q.id);workerJobs.set(q.id,q);workerJobOwners.set(q.id,worker);workerJobStartedAt.set(q.id,nowMs);
   const ow=settings.outlinesEnabled===false?0:settings.outlineWidth;
   const sc=Boolean(settings.simpleCliffs),da=settings.ambientOcclusion===false;
   const recycle=wi>=0?popWorkerRecycle(wi):null;
   const transfer=[];
   if(recycle){
    if(recycle.pos)transfer.push(recycle.pos.buffer);
    if(recycle.nrm)transfer.push(recycle.nrm.buffer);
    if(recycle.col)transfer.push(recycle.col.buffer);
    if(recycle.ao)transfer.push(recycle.ao.buffer);
    if(recycle.sky)transfer.push(recycle.sky.buffer);
    if(recycle.idx)transfer.push(recycle.idx.buffer);
    if(recycle.edgePos)transfer.push(recycle.edgePos.buffer);
    if(recycle.edgeSky)transfer.push(recycle.edgeSky.buffer);
   }
   const voidPacket=packVoidPacket(q.cx,q.cz);
   if(hasEdits||voidPacket){
    const packet=hasEdits?packEditPacket(q.cx,q.cz):null;
    const editSeq=editSeqCounter++;
    editRebuildSeqMap.set(q.id,editSeq);
    const msg={id:q.id,cx:q.cx,cz:q.cz,outlineWidth:ow,simpleCliffs:sc,disableAO:da,skipEdgeIndices:true,jobSeq:terrainJobSeq,editSeq,neighborMask:chunkNeighborMask(q.cx,q.cz),editPacket:packet,voidPacket,recycle};
    if(packet)transfer.push(packet.buffer);
    if(voidPacket)transfer.push(voidPacket.buffer);
    if(transfer.length)worker.postMessage(msg,transfer);
    else worker.postMessage(msg);
   }else{
    const msg={id:q.id,cx:q.cx,cz:q.cz,outlineWidth:ow,simpleCliffs:sc,disableAO:da,skipEdgeIndices:true,jobSeq:terrainJobSeq,recycle};
    if(transfer.length)worker.postMessage(msg,transfer);
    else worker.postMessage(msg);
   }
   ampe.stats.workerDispatched++;
  }else{
   chunkQueue.unshift(q);queued.add(q.id);
   break;
  }
  lastChunkBuild=nowMs;dispatched++;
 }
}
function applyChunkOutlineVisibility(mesh,cx,cz){
 if(!mesh||!mesh.children.length)return;
 let vis=settings.outlinesEnabled!==false;
 const maxChunks=Math.max(0,Math.round(Number(settings.outlineDrawDistance)||0));
 if(vis&&maxChunks>0){
  const pcx=Math.floor(player.x/CH),pcz=Math.floor(player.z/CH);
  const dx=cx-pcx,dz=cz-pcz;
  vis=(dx*dx+dz*dz)<=maxChunks*maxChunks;
 }
 for(let i=0;i<mesh.children.length;i++){
  const child=mesh.children[i];
  if(child.material===terrainOutlineMat)child.visible=vis;
 }
}
function updateAllChunkOutlineVisibility(){
 regionBatcher.markAllDirty();
 regionBatcher.flush(64,0,player.x,player.z,true);
 cullDirty=true;
}
const SYNC_WATER_SURF_OFF=8/9;
const SYNC_H_STRIDE=CH+2;
const syncWTop=new Int16Array(SYNC_H_STRIDE*SYNC_H_STRIDE);
const syncWBase=new Int16Array(SYNC_H_STRIDE*SYNC_H_STRIDE);
const syncWH=new Int16Array(SYNC_H_STRIDE*SYNC_H_STRIDE);
const syncWKind=new Uint8Array(SYNC_H_STRIDE*SYNC_H_STRIDE);
const syncWFx=new Float32Array(SYNC_H_STRIDE*SYNC_H_STRIDE);
const syncWFz=new Float32Array(SYNC_H_STRIDE*SYNC_H_STRIDE);
const syncWDrop=new Uint8Array(SYNC_H_STRIDE*SYNC_H_STRIDE);
const syncWMerged=new Uint8Array(CH*CH);
function buildStaticChunkWaterSync(cx,cz){
 const x0=cx*CH,z0=cz*CH;
 let anyWater=false;
 for(let x=-1;x<=CH;x++){
  const wx=x0+x,row=(x+1)*SYNC_H_STRIDE;
  for(let z=-1;z<=CH;z++){
   const wz=z0+z,i=row+z+1;
   const info=hydrologyAt(wx,wz);
   syncWH[i]=info.h;
   syncWTop[i]=info.waterTop;
   syncWBase[i]=info.waterBase;
   syncWKind[i]=info.kind;
   syncWFx[i]=info.flowX;
   syncWFz[i]=info.flowZ;
   syncWDrop[i]=info.wfDrop;
   if(info.waterTop!==NO_WATER_TOP&&x>=0&&x<CH&&z>=0&&z<CH)anyWater=true;
  }
 }
 if(!anyWater)return {waterPositions:null,waterfallBases:null};
 const swPos=[],swNrm=[],swUv=[],swFlow=[],swSky=[],swIdx=[],wfBases=[];
 let swVCount=0;
 const emitQ=(x0p,y0p,z0p,x1p,y1p,z1p,x2p,y2p,z2p,x3p,y3p,z3p,nx,ny,nz,u0,v0,u1,v1,fx,fz,light)=>{
  swPos.push(x0p,y0p,z0p,x1p,y1p,z1p,x2p,y2p,z2p,x3p,y3p,z3p);
  for(let i=0;i<4;i++){swNrm.push(nx,ny,nz);swFlow.push(fx,fz);swSky.push(light)}
  swUv.push(u0,v0,u1,v0,u1,v1,u0,v1);
  swIdx.push(swVCount,swVCount+1,swVCount+2,swVCount,swVCount+2,swVCount+3);
  swVCount+=4;
 };
 const hasEdits=editsByChunk.size>0&&hasNearbyChunkEdits(cx,cz);
 const isCellOpen=(lx,lz)=>{
  const gi=(lx+1)*SYNC_H_STRIDE+lz+1;
  const wt=syncWTop[gi];
  if(wt===NO_WATER_TOP)return false;
  const wx=x0+lx,wz=z0+lz;
  if(isStaticWaterVoided(wx,wt,wz))return false;
  if(hasEdits&&isSolidBlockType(edits.get(key(wx,wt,wz))??null))return false;
  return true;
 };
 syncWMerged.fill(0);
 for(let x=0;x<CH;x++){
  for(let z=0;z<CH;z++){
   const ci=x*CH+z;
   if(syncWMerged[ci])continue;
   if(!isCellOpen(x,z)){syncWMerged[ci]=1;continue;}
   const gi=(x+1)*SYNC_H_STRIDE+z+1;
   const wt=syncWTop[gi],fx=syncWFx[gi],fz=syncWFz[gi];
   let d=1;
   while(z+d<CH){
    const nci=x*CH+(z+d);
    if(syncWMerged[nci]||!isCellOpen(x,z+d))break;
    if(syncWTop[(x+1)*SYNC_H_STRIDE+(z+d+1)]!==wt)break;
    d++;
   }
   let w=1;
   outer:while(x+w<CH){
    for(let k=0;k<d;k++){
     const nci=(x+w)*CH+(z+k);
     if(syncWMerged[nci]||!isCellOpen(x+w,z+k))break outer;
     if(syncWTop[(x+w+1)*SYNC_H_STRIDE+(z+k+1)]!==wt)break outer;
    }
    w++;
   }
   for(let dx=0;dx<w;dx++)for(let dz=0;dz<d;dz++)syncWMerged[(x+dx)*CH+(z+dz)]=1;
   const wx=x0+x,wz=z0+z,yTop=wt+SYNC_WATER_SURF_OFF;
   const fMag=Math.hypot(fx,fz);
   const uFx=fMag>0.01?fx*1.1:0,uFz=fMag>0.01?fz*1.1:0;
   emitQ(wx,yTop,wz+d,wx+w,yTop,wz+d,wx+w,yTop,wz,wx,yTop,wz,0,1,0,0,0,w,d,uFx,uFz,1.0);
  }
 }
 const DIRS=[[1,0,0.88],[-1,0,0.88],[0,1,0.92],[0,-1,0.92]];
 for(let d=0;d<4;d++){
  const dx=DIRS[d][0],dz=DIRS[d][1],light=DIRS[d][2];
  for(let x=0;x<CH;x++){
   for(let z=0;z<CH;z++){
    if(!isCellOpen(x,z))continue;
    const gi=(x+1)*SYNC_H_STRIDE+z+1;
    const wt=syncWTop[gi],wb=syncWBase[gi],wk=syncWKind[gi],wdrop=syncWDrop[gi];
    const ngi=(x+dx+1)*SYNC_H_STRIDE+(z+dz+1);
    const nh=syncWH[ngi],nwt=syncWTop[ngi];
    const effNwt=(nwt!==NO_WATER_TOP&&isStaticWaterVoided(x0+x+dx,nwt,z0+z+dz))?NO_WATER_TOP:nwt;
    const topY=wt+SYNC_WATER_SURF_OFF;
    const solidTop=nh+1;
    if(hasEdits&&solidTop<wt+1){
     const wxN=x0+x+dx,wzN=z0+z+dz;
     if(isSolidBlockType(edits.get(key(wxN,wt,wzN))??null)&&solidTop<=wt){
      let allSolid=true;
      for(let cy=Math.max(wb,nh+1);cy<=wt;cy++){if(!isSolidBlockType(edits.get(key(wxN,cy,wzN))??null)){allSolid=false;break;}}
      if(allSolid)continue;
     }
    }
    const nWaterTop=(effNwt!==NO_WATER_TOP)?(effNwt+SYNC_WATER_SURF_OFF):-1e9;
    const loY=Math.max(Math.max(wb,solidTop),nWaterTop);
    if(topY-loY<=0.02)continue;
    const drop=topY-loY,wx=x0+x,wz=z0+z;
    const isFalling=wk===WATER_KIND.WATERFALL&&drop>=2.0;
    const fy=isFalling?-1.45:0;
    if(d===0)emitQ(wx+1,loY,wz+1,wx+1,loY,wz,wx+1,topY,wz,wx+1,topY,wz+1,1,0,0,0,0,1,drop,0,fy,light);
    else if(d===1)emitQ(wx,loY,wz,wx,loY,wz+1,wx,topY,wz+1,wx,topY,wz,-1,0,0,0,0,1,drop,0,fy,light);
    else if(d===2)emitQ(wx,loY,wz+1,wx+1,loY,wz+1,wx+1,topY,wz+1,wx,topY,wz+1,0,0,1,0,0,1,drop,0,fy,light);
    else emitQ(wx+1,loY,wz,wx,loY,wz,wx,topY,wz,wx+1,topY,wz,0,0,-1,0,0,1,drop,0,fy,light);
    if((isFalling||drop>=4.0)&&wdrop>=3)wfBases.push(wx+0.5+dx*0.58,loY+0.08,wz+0.5+dz*0.58,drop);
   }
  }
 }
 if(swVCount===0)return {waterPositions:null,waterfallBases:null};
 return {
  waterPositions:new Float32Array(swPos),
  waterNormals:new Float32Array(swNrm),
  waterUvs:new Float32Array(swUv),
  waterFlows:new Float32Array(swFlow),
  waterSkyLights:new Float32Array(swSky),
  waterIndices:swVCount<=65535?new Uint16Array(swIdx):new Uint32Array(swIdx),
  waterfallBases:wfBases.length?new Float32Array(wfBases):null
 };
}
function showChunkMesh(id,mesh){
 loaded.set(id,mesh);
 regionBatcher.addChunk(id,mesh);
 const ch=mesh&&mesh.userData&&mesh.userData.chunk;
 let sw=staticWaterMeshes.get(id);
 // Safety guard: guarantee synchronous fallback & cached chunks ALWAYS attach static water!
 if(!sw&&ch&&!mesh.userData.fromWorker&&!mesh.userData.noWater){
  const wd=buildStaticChunkWaterSync(ch[0],ch[1]);
  if(wd.waterPositions&&wd.waterPositions.length){
   applyStaticChunkWater(id,wd);
   sw=staticWaterMeshes.get(id);
  }else{
   mesh.userData.noWater=true;
  }
 }
 if(sw)sw.visible=true;
 if(ch)markShadowDirtyIfNearChunk(ch[0],ch[1]);
 loadedVersion++;
 cullDirty=true;
}
function hideChunkMesh(id,mesh){
 const sw=staticWaterMeshes.get(id);
 if(sw)sw.visible=false;
 if(mesh){
  regionBatcher.removeChunk(id,mesh);
  const ch=mesh.userData&&mesh.userData.chunk;
  if(ch)markShadowDirtyIfNearChunk(ch[0],ch[1]);
 }
}
function disposeStaticChunkWater(id){
 const sw=staticWaterMeshes.get(id);
 if(sw){
  staticWaterGroup.remove(sw);
  if(sw.geometry)sw.geometry.dispose();
  staticWaterMeshes.delete(id);
 }
 waterfallBaseMap.delete(id);
}
function applyStaticChunkWater(id,data){
 const old=staticWaterMeshes.get(id);
 if(old){
  staticWaterGroup.remove(old);
  if(old.geometry)old.geometry.dispose();
  staticWaterMeshes.delete(id);
 }
 if(data.waterfallBases&&data.waterfallBases.length>=4){
  waterfallBaseMap.set(id,data.waterfallBases);
 }else{
  waterfallBaseMap.delete(id);
 }
 if(!data.waterPositions||!data.waterPositions.length)return;
 const wg=new THREE.BufferGeometry();
 wg.setAttribute('position',new THREE.BufferAttribute(data.waterPositions,3));
 wg.setAttribute('normal',new THREE.BufferAttribute(data.waterNormals,3));
 wg.setAttribute('uv',new THREE.BufferAttribute(data.waterUvs,2));
 wg.setAttribute('aFlow',new THREE.BufferAttribute(data.waterFlows,2));
 wg.setAttribute('aSkyLight',new THREE.BufferAttribute(data.waterSkyLights,1));
 wg.setIndex(new THREE.BufferAttribute(data.waterIndices,1));
 wg.computeBoundingSphere();
 const wm=new THREE.Mesh(wg,waterMat);
 wm.frustumCulled=true;
 wm.renderOrder=4;
 wm.layers.set(1);
 wm.matrixAutoUpdate=false;
 wm.updateMatrix();
 wm.visible=loaded.has(id);
 staticWaterGroup.add(wm);
 staticWaterMeshes.set(id,wm);
}
function disposeChunkMesh(mesh){
 const ch=mesh&&mesh.userData&&mesh.userData.chunk;
 if(ch){
  const id=chunkKey(ch[0],ch[1]);
  if(loaded.get(id)===mesh){
   loaded.delete(id);
   regionBatcher.removeChunk(id,mesh);
   disposeStaticChunkWater(id);
  }
 }
 if(mesh&&mesh._workerIdx!==undefined&&mesh.geometry&&mesh.geometry.attributes.position){
  pushWorkerRecycle(mesh._workerIdx,{
   positions:mesh.geometry.attributes.position.array,
   normals:mesh.geometry.attributes.normal?mesh.geometry.attributes.normal.array:null,
   colors:mesh.geometry.attributes.color?mesh.geometry.attributes.color.array:null,
   aoLights:mesh.geometry.attributes.aAO?mesh.geometry.attributes.aAO.array:null,
   skyLights:mesh.geometry.attributes.aSkyLight?mesh.geometry.attributes.aSkyLight.array:null,
   indices:mesh.geometry.index?mesh.geometry.index.array:null
  });
 }
 if(mesh.geometry)mesh.geometry.dispose();
 for(const child of mesh.children){if(child.userData&&child.userData.sharedQuadIndex&&child.geometry)child.geometry.setIndex(null);if(child.geometry)child.geometry.dispose();if(child.material&&child.material!==terrainOutlineMat&&child.material!==waterMat){if(Array.isArray(child.material))child.material.forEach(m=>{if(m!==terrainOutlineMat&&m!==waterMat)m.dispose()});else child.material.dispose()}}
}
function chunkNeighborMask(cx,cz){return (loaded.has(chunkKey(cx-1,cz))?1:0)|(loaded.has(chunkKey(cx+1,cz))?2:0)|(loaded.has(chunkKey(cx,cz-1))?4:0)|(loaded.has(chunkKey(cx,cz+1))?8:0)}
function cacheChunkMesh(id,mesh){
 const ch=mesh.userData.chunk;
 const cx=ch?ch[0]:decodeChunkX(id);
 const cz=ch?ch[1]:decodeChunkZ(id);
 mesh.userData.neighborMask=chunkNeighborMask(cx,cz);
 hideChunkMesh(id,mesh);
 if(reusableChunkMeshes.has(id)){ampe.trackCacheRemove(id);disposeChunkMesh(reusableChunkMeshes.get(id))}
 reusableChunkMeshes.set(id,mesh);
 ampe.trackCacheAdd(id,mesh);
 const isMobile=/Android|iPhone|iPad|iPod/i.test(navigator.userAgent||'');
 const maxBytes=isMobile?(24*1024*1024):(64*1024*1024);
 const maxCount=isMobile?96:256;
 while(reusableChunkMeshes.size>maxCount||(reusableChunkMeshes.size>8&&ampe.stats.cachedBytes>maxBytes)){
  const oldest=reusableChunkMeshes.keys().next().value;
  const stale=reusableChunkMeshes.get(oldest);
  reusableChunkMeshes.delete(oldest);
  ampe.trackCacheRemove(oldest);
  disposeChunkMesh(stale);
 }
 if(editRebuildSeqMap.size>512){
  for(const [k] of editRebuildSeqMap){
   if(!loaded.has(k)&&!editsByChunk.has(k))editRebuildSeqMap.delete(k);
  }
 }
}
function invalidateCachedChunk(id){const cached=reusableChunkMeshes.get(id);if(!cached)return;reusableChunkMeshes.delete(id);ampe.trackCacheRemove(id);disposeChunkMesh(cached);}
// Mesh edits off the main thread via terrain workers. Keep the old chunk visible
// until its replacement arrives, and coalesce repeated edits to the same chunk.
const editRebuildQueue=[],editRebuildQueued=new Set();
let editRebuildScheduled=false;
function processEditRebuildQueue(){
 const budget=terrainWorkers.length?Math.max(6,terrainWorkers.length*2):2;
 let built=0;
 while(editRebuildQueue.length&&built<budget){
  const job=editRebuildQueue.shift();editRebuildQueued.delete(job.id);
  const old=loaded.get(job.id);
  if(old){
   if(terrainWorkers.length){
    dispatchEditedChunkToWorker(job.id,job.cx,job.cz,false);
   }else{
    const fresh=build(job.cx,job.cz);
    showChunkMesh(job.id,fresh);disposeChunkMesh(old);
   }
  }else if(!queued.has(job.id)){
   chunkQueue.push({cx:job.cx,cz:job.cz,id:job.id});queued.add(job.id);
  }
  built++;
 }
 if(editRebuildQueue.length&&!editRebuildScheduled){
  editRebuildScheduled=true;
  requestAnimationFrame(()=>{editRebuildScheduled=false;processEditRebuildQueue();});
 }
}
function scheduleEditRebuilds(){
 processEditRebuildQueue();
}
function rebuildAt(x,z){
 const cx=Math.floor(x/CH),cz=Math.floor(z/CH),lx=((x%CH)+CH)%CH,lz=((z%CH)+CH)%CH;
 const affected=[[cx,cz]];
 if(lx===0)affected.push([cx-1,cz]);if(lx===CH-1)affected.push([cx+1,cz]);
 if(lz===0)affected.push([cx,cz-1]);if(lz===CH-1)affected.push([cx,cz+1]);
 for(const [a,b] of affected){
  const id=chunkKey(a,b);
  invalidateCachedChunk(id);
  if(editRebuildQueued.has(id))continue;
  editRebuildQueued.add(id);editRebuildQueue.push({cx:a,cz:b,id});
 }
 processEditRebuildQueue();
}
const mouseNDC=new THREE.Vector2(0,0),rayCandidates=[];
let cachedCanvasRect=null;
const invalidateCanvasRect=()=>{cachedCanvasRect=null};
function getCanvasRect(){
 if(settings.cachePointerRect!==false&&cachedCanvasRect&&cachedCanvasRect.width>0&&cachedCanvasRect.height>0)return cachedCanvasRect;
 const r=renderer.domElement.getBoundingClientRect();
 if(r.width>0&&r.height>0)cachedCanvasRect=r;
 return r;
}
addEventListener('scroll',invalidateCanvasRect,{passive:true});
function updateMouseNDC(e){const [px,py]=toViewCoords(e.clientX,e.clientY);const vw=Math.max(1,getViewWidth()),vh=Math.max(1,getViewHeight());mouseNDC.set((px/vw)*2-1,-(py/vh)*2+1)}
const selection=new THREE.Group();
const faceOutline=new THREE.Group();selection.add(faceOutline);
const selectionMaterial=new THREE.MeshBasicMaterial({color:0x000000,transparent:false,opacity:1,depthTest:true,depthWrite:true,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1,side:THREE.DoubleSide});
const selectionOutline=new THREE.Mesh(new THREE.BufferGeometry(),selectionMaterial);
selectionOutline.renderOrder=9999;selectionOutline.frustumCulled=false;selectionOutline.layers.set(1);faceOutline.add(selectionOutline)
const highlightMaterial=new THREE.MeshBasicMaterial({color:0x000000,transparent:true,opacity:settings.highlightOpacity,depthTest:true,depthWrite:false,side:THREE.FrontSide});
const highlightMesh=new THREE.Group();highlightMesh.renderOrder=998;highlightMesh.frustumCulled=false;
const highlightFaceGeometry=new THREE.PlaneGeometry(1,1);
const highlightFaceTransforms=[
 [0,0,.503,0,0,0],[0,0,-.503,0,Math.PI,0],
 [.503,0,0,0,Math.PI/2,0],[-.503,0,0,0,-Math.PI/2,0],
 [0,.503,0,-Math.PI/2,0,0],[0,-.503,0,Math.PI/2,0,0]
];
for(const [x,y,z,rx,ry,rz] of highlightFaceTransforms){
 const face=new THREE.Mesh(highlightFaceGeometry,highlightMaterial);
 face.position.set(x,y,z);face.rotation.set(rx,ry,rz);face.renderOrder=998;face.frustumCulled=false;face.layers.set(1);face.matrixAutoUpdate=false;face.updateMatrix();
 highlightMesh.add(face);
}
selection.add(highlightMesh);
selection.renderOrder=998;selection.frustumCulled=false;selection.visible=false;worldRoot.add(selection);
function updateSelectionThickness(){
 const t=Math.max(.002,Math.min(.2,settings.selectionWidth)),outer=.5,inner=outer-t;
 const p=[[-outer,-outer,0],[outer,-outer,0],[outer,outer,0],[-outer,outer,0],[-inner,-inner,0],[inner,-inner,0],[inner,inner,0],[-inner,inner,0]];
 const indices=[];
 for(let i=0;i<4;i++){const n=(i+1)%4;indices.push(i,n,n+4,i,n+4,i+4)}
 const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(p.flat(),3));g.setIndex(indices);g.computeVertexNormals();g.computeBoundingSphere();
 const old=selectionOutline.geometry;selectionOutline.geometry=g;if(old)old.dispose();
}
function applySelectionStyle(){
 const outline=settings.selectionMode!=='highlight',highlight=settings.selectionMode!=='outline'&&settings.selectionHighlightShell!==false;
 faceOutline.visible=outline;highlightMesh.visible=highlight;
 selectionMaterial.color.set(settings.outlineColor||'#000000');
 const color=settings.highlightColor==='white'?0xffffff:0x000000;
 highlightMaterial.color.setHex(color);
 highlightMaterial.opacity=settings.highlightOpacity;
}
updateSelectionThickness();applySelectionStyle();
const selNormal=new THREE.Vector3(),selPoint=new THREE.Vector3(),selCenter=new THREE.Vector3(),selUpZ=new THREE.Vector3(0,0,1);
let selectionTick=0,lastSelX=NaN,lastSelY=NaN,lastSelZ=NaN,lastSelYaw=NaN,lastSelPitch=NaN,lastSelNdcX=NaN,lastSelNdcY=NaN,lastSelFov=NaN,lastSelMode=false,lastSelEditVer=-1,lastSelWaterVer=-1,lastSelSlot=-1,lastSelRange=0;
function updateSelection(now){
 if(now-selectionTick<50)return;selectionTick=now;
 const mr=Math.max(1,Math.min(15,Number(settings.miningRange)||8));
 if(lastSelX===player.x&&lastSelY===player.y&&lastSelZ===player.z&&lastSelYaw===cameraYaw&&lastSelPitch===cameraPitch&&lastSelNdcX===mouseNDC.x&&lastSelNdcY===mouseNDC.y&&lastSelFov===settings.cameraFov&&lastSelMode===miningMode&&lastSelEditVer===worldEditVersion&&lastSelWaterVer===waterEditVersion&&lastSelSlot===selectedHotbarSlot&&lastSelRange===mr)return;
 lastSelX=player.x;lastSelY=player.y;lastSelZ=player.z;lastSelYaw=cameraYaw;lastSelPitch=cameraPitch;lastSelNdcX=mouseNDC.x;lastSelNdcY=mouseNDC.y;lastSelFov=settings.cameraFov;lastSelMode=miningMode;lastSelEditVer=worldEditVersion;lastSelWaterVer=waterEditVersion;lastSelSlot=selectedHotbarSlot;lastSelRange=mr;
 refreshTarget();
 if(!selected){selection.visible=false;return}
 // Resolve the selected voxel centre and world-space face normal independently.
 if(selected.object)selNormal.copy(selected.face.normal).transformDirection(selected.object.matrixWorld).normalize();
 else selNormal.copy(selected.face.normal);
 selPoint.copy(selected.point).addScaledVector(selNormal,-.001);
 selCenter.set(Math.floor(selPoint.x)+.5,Math.floor(selPoint.y)+.5,Math.floor(selPoint.z)+.5);
 selection.position.copy(selCenter);
 // Keep the outline outside the highlight shell so transparent highlight pixels cannot tint its colour.
 faceOutline.position.copy(selNormal).multiplyScalar(.506);
 faceOutline.quaternion.setFromUnitVectors(selUpZ,selNormal);
 selection.visible=true;
}
const cameraTargetPosition=new THREE.Vector3(),cameraOrbitOffset=new THREE.Vector3();
let shadowColumnX=NaN,shadowColumnZ=NaN,shadowGroundY=0,viewBobPhase=0,footstepPhase=0;
let sneakActive=false,sprintActive=false,smoothSneakOffset=0,lastForwardTapAt=0,kbDoubleSprint=false;
let gpDoubleSprint=false,gpUpState=0,lastGpUpTapAt=0;
function updateCamera(dt=.016,rx=player.x,ry=player.y,rz=player.z){
 yaw=cameraTargetYaw;
 // At the exact top-down/bottom-up angle, world-up is parallel to the viewing direction.
 // Use the horizontal limiting up-vector and smooth sign flip so mining mode supports full unlimited vertical rotation.
 const cp=Math.cos(cameraPitch),sp=Math.sin(cameraPitch);
 if(Math.abs(cp)<1e-4){const s=sp>=0?1:-1;camera.up.set(-Math.sin(cameraYaw)*s,0,-Math.cos(cameraYaw)*s)}
 else camera.up.set(0,cp>=0?1:-1,0);
 // Track actual surface (including mined tunnels and placed blocks) for the ground shadow.
 const columnX=Math.floor(rx),columnZ=Math.floor(rz);
 if(columnX!==shadowColumnX||columnZ!==shadowColumnZ||groundProbeDirty){
  shadowColumnX=columnX;shadowColumnZ=columnZ;shadowGroundY=cachedGroundTopAt(rx,rz,ry-PLAYER_BOTTOM+.08);
 }
 // Keep camera zoom locked at 1x and attached to the player so player size stays constant at every altitude.
 const altAbove=Math.max(0,(ry-PLAYER_BOTTOM)-shadowGroundY);
 if(isoCamera.zoom!==1){isoCamera.zoom=1;isoCamera.updateProjectionMatrix()}
 let bobOffsetY=0;
 if(settings.viewBobbing&&!fly&&grounded&&playerMoveSpeed>.25&&typeof gameStarted!=='undefined'&&gameStarted&&!settingsOpen){
  const moveFactor=Math.min(1.35,playerMoveSpeed/Math.max(1,Number(settings.speed)||6));
  const safeDt=Math.min(Math.max(dt,0),.05);
  viewBobPhase+=safeDt*(7.5+moveFactor*4.8);
  bobOffsetY=Math.sin(viewBobPhase)*.085*Math.min(1.2,moveFactor);
 }else{
  viewBobPhase=0;
 }
 const crouchTarget=sneakActive&&!fly?-0.18:0;
 smoothSneakOffset+=(crouchTarget-smoothSneakOffset)*(1-Math.exp(-16*Math.min(Math.max(dt,0),.05)));
 // Reuse camera vectors to avoid allocating new objects in the per-frame loop.
 cameraTargetPosition.set(rx,ry-.35+bobOffsetY+smoothSneakOffset,rz);
 // Spherical unit direction vector: no redundant sqrt/normalize needed
 toCamVec.set(Math.sin(cameraYaw)*cp,sp,Math.cos(cameraYaw)*cp);
 cameraOrbitOffset.copy(toCamVec).multiplyScalar(cameraDistance);
 camera.position.copy(cameraTargetPosition).add(cameraOrbitOffset);camera.lookAt(cameraTargetPosition);
 // Keep feet firmly anchored to the block; the 3D rig animates the crouch posture directly.
 avatar.position.set(rx,ry-1.25,rz);avatar.rotation.y=playerFacingYaw;avatar.visible=true;
 miningUniforms.uPlayerWorld.value.set(Math.floor(rx)+.5,ry-.45,Math.floor(rz)+.5);
 miningUniforms.uPlayerCenter.value.set(rx,ry-.5,rz);
 miningUniforms.uFeetY.value=ry-PLAYER_BOTTOM;
 camHorizVec.set(-Math.sin(cameraYaw),-Math.cos(cameraYaw));
 miningUniforms.uCamHoriz.value.copy(camHorizVec);
 miningUniforms.uToCam.value.copy(toCamVec);
 syncHalfVecUniform();
 miningUniforms.uCaveRadius.value=Math.max(3,Math.min(20,settings.miningRadius??8));
 miningUniforms.uCaveHeight.value=Math.max(0,Math.min(8,settings.miningHeight??4));
 miningUniforms.uMiningActive.value=miningMode?1:0;
 const useRealShadow=Boolean(settings.shadowsEnabled)&&!settings.blobShadowOnly&&(Number(settings.shadowOpacity)>0)&&!miningMode&&smoothSkyBlend>.05&&dnShadowFactor>.04;
 shadow.position.set(player.x,shadowGroundY+.035,player.z);shadow.visible=!useRealShadow;
 const sScale=Math.max(.35,1/(1+altAbove*.045));
 shadow.scale.set(sScale,sScale,1);
 const wantTerrainDouble=(miningMode||smoothCaveOcclude>=.5)?THREE.DoubleSide:THREE.FrontSide;
 if(mat.side!==wantTerrainDouble)mat.side=wantTerrainDouble;
 if(matStd.side!==wantTerrainDouble)matStd.side=wantTerrainDouble;
 const wantOutlineSide=(miningMode&&toCamVec.y<-.05)?THREE.DoubleSide:THREE.FrontSide;
 if(terrainOutlineMat.side!==wantOutlineSide)terrainOutlineMat.side=wantOutlineSide;
 regionBatcher.setEarlyZMode(!miningMode&&(smoothCaveOcclude<.005||miningUniforms.uTransparencyOpacity.value<=.001));
}
function clampCameraPitch(val){
 return miningMode?val:Math.max(.45,Math.min(Math.PI/2,val));
}
let lastShadowSunX=NaN,lastShadowSunY=NaN,lastShadowSunZ=NaN,lastShadowPX=NaN,lastShadowPY=NaN,lastShadowPZ=NaN,lastShadowDirtyVer=-1,lastShadowEnabled=false,lastShadowNearCount=-1,lastShadowHalf=-1,lastShadowMapSize=-1,shadowIdleSkips=0,shadowFrameCounter=0;
function renderShadowPass(){
 const baseShadowOpacity=Math.max(0,Math.min(1,(Number(settings.shadowOpacity)??55)/100));
 const effectiveOpacity=baseShadowOpacity*dnShadowFactor;
 const active=Boolean(settings.shadowsEnabled)&&!settings.blobShadowOnly&&effectiveOpacity>.005&&!miningMode&&smoothSkyBlend>.05;
 miningUniforms.uShadowOpacity.value=effectiveOpacity;
 miningUniforms.uShadowEnabled.value=active?1:0;
 if(!active){lastShadowEnabled=false;return}
 const useIdleCache=settings.shadowIdleCache!==false;
 const useFrustumCull=settings.shadowFrustumCull!==false;
 // Only invalidate shadows when a chunk/edit inside the active shadow box changed (ignores far-horizon loads!)
 const mustUpdate=!lastShadowEnabled||Number.isNaN(lastShadowPX)||shadowDirtyVersion!==lastShadowDirtyVer||SHADOW_HALF!==lastShadowHalf||SHADOW_MAP_SIZE!==lastShadowMapSize;
 const rate=Math.max(1,Number(settings.shadowUpdateRate)||1);
 if(!mustUpdate&&rate>1&&(shadowFrameCounter++%rate!==0))return;
 shadowFrameCounter=0;
 const maxShadowDist=SHADOW_HALF*1.45+CH*0.75;
 const maxShadowDistSq=maxShadowDist*maxShadowDist;
 const sunDir=miningUniforms.uSunDir.value;
 const sunChanged=Math.abs(sunDir.x-lastShadowSunX)>.0022||Math.abs(sunDir.y-lastShadowSunY)>.0022||Math.abs(sunDir.z-lastShadowSunZ)>.0022;
 let nearCount=lastShadowNearCount;
 if(!useFrustumCull){
  nearCount=0;
  for(const m of loaded.values()){
   const c=m.userData.chunk;
   if(c){
    const mx=m.userData.cxMid!==undefined?m.userData.cxMid:(c[0]*CH+CH*.5);
    const mz=m.userData.czMid!==undefined?m.userData.czMid:(c[1]*CH+CH*.5);
    const dx=mx-player.x,dz=mz-player.z;
    if(dx*dx+dz*dz<=maxShadowDistSq)nearCount++;
   }
  }
 }
 const texelWorld=(SHADOW_HALF*2)/SHADOW_MAP_SIZE;
 const snapThreshold=Math.max(.025,texelWorld*.35);
 const idleSame=!mustUpdate&&!sunChanged&&Math.abs(player.x-lastShadowPX)<snapThreshold&&Math.abs(player.y-lastShadowPY)<snapThreshold&&Math.abs(player.z-lastShadowPZ)<snapThreshold&&(useFrustumCull||nearCount===lastShadowNearCount);
 if(idleSame&&(useIdleCache||shadowIdleSkips<8)){if(!useIdleCache)shadowIdleSkips++;return}
 shadowIdleSkips=0;
 lastShadowEnabled=true;
 lastShadowPX=player.x;lastShadowPY=player.y;lastShadowPZ=player.z;
 lastShadowSunX=sunDir.x;lastShadowSunY=sunDir.y;lastShadowSunZ=sunDir.z;
 lastShadowDirtyVer=shadowDirtyVersion;lastShadowNearCount=nearCount;
 lastShadowHalf=SHADOW_HALF;lastShadowMapSize=SHADOW_MAP_SIZE;
 if(Math.abs(sunDir.y)<0.98){
  shadowRight.set(0,1,0).cross(sunDir).normalize();
 }else{
  shadowRight.set(1,0,0).cross(sunDir).normalize();
 }
 shadowUp.copy(sunDir).cross(shadowRight).normalize();
 const rSnap=Math.round(player.dot(shadowRight)/texelWorld)*texelWorld;
 const uSnap=Math.round(player.dot(shadowUp)/texelWorld)*texelWorld;
 const fSnap=player.dot(sunDir);
 shadowCenter.set(0,0,0).addScaledVector(shadowRight,rSnap).addScaledVector(shadowUp,uSnap).addScaledVector(sunDir,fSnap);
 shadowCam.position.copy(shadowCenter).addScaledVector(sunDir,SHADOW_DIST);
 shadowCam.up.copy(shadowUp);
 shadowCam.lookAt(shadowCenter);
 shadowCam.updateMatrixWorld();
 shadowCam.matrixWorldInverse.copy(shadowCam.matrixWorld).invert();
 shadowViewProj.multiplyMatrices(shadowCam.projectionMatrix,shadowCam.matrixWorldInverse);
 shadowFrustum.setFromProjectionMatrix(shadowViewProj);
 shadowMatrix.copy(shadowBiasMatrix).multiply(shadowViewProj);
 miningUniforms.uShadowCenter.value.copy(shadowCenter);
 // Sun-direction normal-bucket culling mask (skips back-facing sector sides in shadow pass)
 let sunDirMask=0;
 if(sunDir.x>-0.001)sunDirMask|=1;
 if(sunDir.x<0.001)sunDirMask|=2;
 if(sunDir.y>-0.001)sunDirMask|=4;
 if(sunDir.y<0.001)sunDirMask|=8;
 if(sunDir.z>-0.001)sunDirMask|=16;
 if(sunDir.z<0.001)sunDirMask|=32;
 hiddenShadowObjs.length=0;
 const secList=regionBatcher.getSectorList();
 const maxShadowPad=maxShadowDist+CH*2.9;
 const maxShadowPadSq=maxShadowPad*maxShadowPad;
 let sDirCulled=0;
 for(let i=0;i<secList.length;i++){
  const sec=secList[i];
  if(!sec.arenaBuilt)continue;
  sec.shadowSavedVis=sec.hasVisible;
  sec.shadowSavedDirMask=sec.dirVisMask;
  const dx=sec.midX-player.x,dz=sec.midZ-player.z;
  const farOut=dx*dx+dz*dz>maxShadowPadSq;
  const culled=farOut||(useFrustumCull&&!shadowFrustum.intersectsBox(sec.worldBox));
  if(culled){
   for(let d=0;d<6;d++){const dm=sec.dirMeshes[d];if(dm)dm.visible=false}
  }else{
   for(let d=0;d<6;d++){
    const dm=sec.dirMeshes[d];
    if(!dm)continue;
    const ok=sec.dirIdxTails[d]>0&&((sunDirMask&(1<<d))!==0);
    dm.visible=ok;
    if(!ok&&sec.dirActiveCounts[d]>0)sDirCulled++;
   }
  }
  hiddenShadowObjs.push(sec);
 }
 regionBatcher.stats.shadowDirCulled=sDirCulled;
 const prevTarget=renderer.getRenderTarget();
 const prevSort=renderer.sortObjects;
 const prevBg=scene.background;
 scene.background=null;
 scene.overrideMaterial=shadowDepthMat;
 renderer.sortObjects=false;
 renderer.setRenderTarget(shadowRT);
 let prevAlpha=1;
 if(USE_DEPTH_TEX_SHADOW){
  renderer.clear(false,true,false);
 }else{
  prevAlpha=renderer.getClearAlpha();
  renderer.getClearColor(shadowPrevClearColor);
  renderer.setClearColor(0xffffff,1);
  renderer.clear(true,true,false);
 }
 renderer.render(scene,shadowCam);
 renderer.sortObjects=prevSort;
 scene.overrideMaterial=null;
 scene.background=prevBg;
 renderer.setRenderTarget(prevTarget);
 if(!USE_DEPTH_TEX_SHADOW)renderer.setClearColor(shadowPrevClearColor,prevAlpha);
 for(let i=0;i<hiddenShadowObjs.length;i++){
  const sec=hiddenShadowObjs[i];
  sec.hasVisible=sec.shadowSavedVis;
  sec.dirVisMask=sec.shadowSavedDirMask;
  regionBatcher.applySectorMeshVisibility(sec);
 }
 hiddenShadowObjs.length=0;
}
let camInertiaYaw=0,camInertiaPitch=0;
function smoothArrowCamera(dt){
 const safeDt=Math.min(dt,.05);
 if(Math.abs(camInertiaYaw)>0.002||Math.abs(camInertiaPitch)>0.002){
  cameraTargetYaw+=camInertiaYaw*safeDt;
  cameraTargetPitch=clampCameraPitch(cameraTargetPitch+camInertiaPitch*safeDt);
  const decay=Math.exp(-6.5*safeDt);
  camInertiaYaw*=decay;
  camInertiaPitch*=decay;
 }else{
  camInertiaYaw=0;camInertiaPitch=0;
 }
 const blend=1-Math.exp(-14*safeDt);
 const yawDelta=Math.atan2(Math.sin(cameraTargetYaw-cameraYaw),Math.cos(cameraTargetYaw-cameraYaw));
 cameraYaw+=yawDelta*blend;
 cameraPitch+=(cameraTargetPitch-cameraPitch)*blend;
}
function getHitVoxel(hit){
 const pt=hit.point,n=hit.face?hit.face.normal:null;
 return [Math.floor(pt.x-(n?n.x*.05:0)),Math.floor(pt.y-(n?n.y*.05:.05)),Math.floor(pt.z-(n?n.z*.05:0))];
}
function isInsideCaveSlice(hit){
 if(!hit)return false;
 const [vx0,vy0,vz0]=getHitVoxel(hit);
 const cx=vx0+.5,cy=vy0+.5,cz=vz0+.5;
 const pw=miningUniforms.uPlayerWorld.value,pc=miningUniforms.uPlayerCenter.value,tc=miningUniforms.uToCam.value;
 const dx=Math.abs(cx-pw.x),dz=Math.abs(cz-pw.z);
 const feetY=miningUniforms.uFeetY.value;
 const r=miningUniforms.uCaveRadius.value;
 const h=miningUniforms.uCaveHeight.value;
 const d=miningUniforms.uCaveDepth.value;
 if(dx>r+.502||dz>r+.502)return false;
 if(cy<feetY-d-.502||cy>feetY+h+.502)return false;
 const tr=Math.max(.5,miningUniforms.uTransparencyRadius.value);
 const vx=cx-pc.x,vy=cy-pc.y,vz=cz-pc.z;
 const t=vx*tc.x+vy*tc.y+vz*tc.z;
 if(tc.y>=-.15){
  if(vy0<Math.floor(feetY+.05))return true;
 }else{
  if(vy0>=Math.floor(feetY+1.5))return true;
 }
 if(t>.55){
  const maxPerp=Math.min(tr,1.15+Math.max(0,t-.55)*.85);
  const px=vx-tc.x*t,py=vy-tc.y*t,pz=vz-tc.z*t;
  if(px*px+py*py+pz*pz<maxPerp*maxPerp)return false;
 }
 return true;
}
function isCameraSideHiddenJS(hit){
 if(miningMode||caveOccludeTarget<.5||!hit)return false;
 if(miningUniforms.uTransparencyOpacity.value<=.45)return false;
 const [vx0,vy0,vz0]=getHitVoxel(hit);
 const tc=miningUniforms.uToCam.value;
 if(tc.y>=-.15){
  if(vy0<Math.floor(miningUniforms.uFeetY.value+.05))return false;
 }else{
  if(vy0>=Math.floor(miningUniforms.uFeetY.value+1.5))return false;
 }
 const pc=miningUniforms.uPlayerCenter.value;
 const vx=(vx0+.5)-pc.x,vy=(vy0+.5)-pc.y,vz=(vz0+.5)-pc.z;
 const t=vx*tc.x+vy*tc.y+vz*tc.z;
 if(t<=.55)return false;
 const px=vx-tc.x*t,py=vy-tc.y*t,pz=vz-tc.z*t;
 const tr=Math.max(.5,miningUniforms.uTransparencyRadius.value);
 const maxPerp=Math.min(tr,1.15+Math.max(0,t-.55)*.85);
 return px*px+py*py+pz*pz<maxPerp*maxPerp;
}
function isRayBlockedTowardCam(ox,oy,oz,tc){
 const maxS=Math.min(cameraDistance,220);
 if(settings.ddaOcclusionRays!==false){
  const dx=tc.x,dy=tc.y,dz=tc.z;
  const startS=0.05;
  const px=ox+dx*startS,py=oy+dy*startS,pz=oz+dz*startS;
  let bx=Math.floor(px),by=Math.floor(py),bz=Math.floor(pz);
  const stepX=dx>0?1:dx<0?-1:0,stepY=dy>0?1:dy<0?-1:0,stepZ=dz>0?1:dz<0?-1:0;
  const tDeltaX=stepX?Math.abs(1/dx):1e30,tDeltaY=stepY?Math.abs(1/dy):1e30,tDeltaZ=stepZ?Math.abs(1/dz):1e30;
  let tMaxX=stepX?startS+(stepX>0?bx+1-px:px-bx)*tDeltaX:1e30;
  let tMaxY=stepY?startS+(stepY>0?by+1-py:py-by)*tDeltaY:1e30;
  let tMaxZ=stepZ?startS+(stepZ>0?bz+1-pz:pz-bz)*tDeltaZ:1e30;
  let t=startS;
  while(t<=maxS){
   if(stepY>=0&&by>MAX)break;
   if(stepY<=0&&by<MIN_Y)break;
   if(by>MIN_Y&&by<=MAX&&block(bx,by,bz)!==null)return true;
   if(tMaxX<tMaxY){
    if(tMaxX<tMaxZ){t=tMaxX;tMaxX+=tDeltaX;bx+=stepX}
    else{t=tMaxZ;tMaxZ+=tDeltaZ;bz+=stepZ}
   }else{
    if(tMaxY<tMaxZ){t=tMaxY;tMaxY+=tDeltaY;by+=stepY}
    else{t=tMaxZ;tMaxZ+=tDeltaZ;bz+=stepZ}
   }
  }
  return false;
 }
 let lastBX=2147483647,lastBY=2147483647,lastBZ=2147483647;
 for(let s=.05;s<=maxS;s+=.35){
  const by=Math.floor(oy+tc.y*s);
  if(tc.y>=0&&by>MAX)break;
  if(tc.y<0&&by<MIN_Y)break;
  if(by<=MIN_Y||by>MAX)continue;
  const bx=Math.floor(ox+tc.x*s),bz=Math.floor(oz+tc.z*s);
  if(bx===lastBX&&by===lastBY&&bz===lastBZ)continue;
  lastBX=bx;lastBY=by;lastBZ=bz;
  if(block(bx,by,bz)!==null)return true;
 }
 return false;
}
function checkCameraSideBlocked(){
 const tc=toCamVec;
 return isRayBlockedTowardCam(player.x,player.y+.5,player.z,tc)
  ||isRayBlockedTowardCam(player.x,player.y+1.1,player.z,tc)
  ||isRayBlockedTowardCam(player.x,player.y,player.z,tc);
}
const culledBlockVert=`
varying vec3 vColor;
varying vec3 vNormalDir;
varying vec3 vWorldPos;
varying float vSkyLight;
varying float vAO;
void main() {
 vColor = color;
 vSkyLight = aSkyLight;
 vAO = 1.0;
 vNormalDir = normal;
 vec4 worldPosition = vec4(position, 1.0);
 vWorldPos = worldPosition.xyz;
 gl_Position = projectionMatrix * viewMatrix * worldPosition;
}
`;
function makeCulledBlockMaterial(isTransparent,isEnhanced){
 const helpers=isEnhanced?terrainLightingHelpers:terrainLightingHelpersStd;
 const m=new THREE.ShaderMaterial({
  vertexColors:true,
  transparent:isTransparent,
  depthTest:true,
  depthWrite:!isTransparent,
  side:THREE.FrontSide,
  polygonOffset:!isTransparent,
  polygonOffsetFactor:isTransparent?0:1,
  polygonOffsetUnits:isTransparent?0:1,
  vertexShader:'attribute float aSkyLight;\n'+culledBlockVert,
  fragmentShader:`
uniform vec3 uPlayerCenter;
uniform vec3 uToCam;
${helpers}
uniform float uTransparencyOpacity;
void main() {
 vec3 n = gl_FrontFacing ? vNormalDir : -vNormalDir;
 float localAmt = computePlayerLightFactor(vWorldPos, n);
 float effectiveSky = vSkyLight;
 if (effectiveSky + localAmt <= 0.008) discard;
 vec3 lit = computeVoxelLightWithLocal(vColor, n, vWorldPos, effectiveSky, localAmt);
 lit = applyWorldFog(lit, vWorldPos);
 float alpha = ${isTransparent?'clamp(1.0 - uTransparencyOpacity, 0.0, 1.0)':'1.0'};
 gl_FragColor = vec4(lit, alpha);
 #include <colorspace_fragment>
}
`
 });
 m.uniforms=miningUniforms;
 return m;
}
const transGeom=new THREE.BufferGeometry();
const transMatEnh=makeCulledBlockMaterial(true,true);
const transMatStd=makeCulledBlockMaterial(true,false);
const transMesh=new THREE.Mesh(transGeom,settings.enhancedShaders?transMatEnh:transMatStd);
transMesh.visible=false;transMesh.frustumCulled=false;transMesh.renderOrder=2;transMesh.layers.set(1);transMesh.matrixAutoUpdate=false;transMesh.updateMatrix();
worldRoot.add(transMesh);

// ===== Voxel Water System: Translucent Procedural Texture, Animated Sloped Mesh & Underwater Fog =====
const UNDERWATER_FOG_BASE=new THREE.Color(0x3e8c9e);
const UNDERWATER_FOG_NIGHT=new THREE.Color(0x12323d);
const underwaterTintEl=document.getElementById('underwaterTint');
function createWaterTexture(){
 const size=4;
 const c=document.createElement('canvas');
 c.width=size;c.height=size;
 const ctx=c.getContext('2d');
 // Clean smooth calm teal-blue water matching Reference Image 3 (zero stripes/speckles)
 ctx.fillStyle='#56b5c4';
 ctx.fillRect(0,0,size,size);
 const tex=new THREE.CanvasTexture(c);
 tex.wrapS=THREE.RepeatWrapping;
 tex.wrapT=THREE.RepeatWrapping;
 tex.magFilter=THREE.LinearFilter;
 tex.minFilter=THREE.LinearFilter;
 tex.colorSpace=THREE.SRGBColorSpace;
 tex.needsUpdate=true;
 return tex;
}
const waterTex=createWaterTexture();
const waterUniforms={
 uWaterMap:{value:waterTex},
 uTime:{value:0},
 uUnderwaterCam:{value:0},
 uSunDir:miningUniforms.uSunDir,
 uSunColor:miningUniforms.uSunColor,
 uHemiSky:miningUniforms.uHemiSky,
 uHemiGround:miningUniforms.uHemiGround,
 uPlayerCenter:miningUniforms.uPlayerCenter,
 uFogColor:miningUniforms.uFogColor,
 uFogHorizonColor:miningUniforms.uFogHorizonColor,
 uFogStart:miningUniforms.uFogStart,
 uFogStartSq:miningUniforms.uFogStartSq,
 uFogEnd:miningUniforms.uFogEnd,
 uFogInvSpan:miningUniforms.uFogInvSpan,
 uFogEnabled:miningUniforms.uFogEnabled,
 uFogDensity:miningUniforms.uFogDensity,
 uFogHeightFalloff:miningUniforms.uFogHeightFalloff,
 uSimpleFog:miningUniforms.uSimpleFog,
 uSeaLevel:miningUniforms.uSeaLevel
};
const waterMat=new THREE.ShaderMaterial({
 transparent:true,
 depthWrite:false,
 side:THREE.FrontSide,
 uniforms:waterUniforms,
 vertexShader:`
  attribute vec2 aFlow;
  attribute float aSkyLight;
  uniform float uTime;
  varying vec2 vUv;
  varying vec2 vFlow;
  varying vec3 vNormal;
  varying vec3 vWorldPos;
  varying float vSkyLight;
  void main(){
   vec3 p=position;
   vUv=uv;
   vFlow=aFlow;
   vNormal=normal;
   vSkyLight=aSkyLight;
   vec4 wp=modelMatrix*vec4(p,1.0);
   vWorldPos=wp.xyz;
   gl_Position=projectionMatrix*viewMatrix*wp;
  }
 `,
 fragmentShader:`
  uniform sampler2D uWaterMap;
  uniform float uTime;
  uniform float uUnderwaterCam;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uHemiSky;
  uniform vec3 uHemiGround;
  uniform vec3 uPlayerCenter;
  uniform vec3 uFogColor;
  uniform vec3 uFogHorizonColor;
  uniform float uFogStart;
  uniform float uFogStartSq;
  uniform float uFogEnd;
  uniform float uFogInvSpan;
  uniform float uFogEnabled;
  uniform float uFogDensity;
  uniform float uFogHeightFalloff;
  uniform float uSimpleFog;
  uniform float uSeaLevel;
  varying vec2 vUv;
  varying vec2 vFlow;
  varying vec3 vNormal;
  varying vec3 vWorldPos;
  varying float vSkyLight;
  void main(){
   float flowLen=length(vFlow);
   vec2 drift=flowLen>0.01 ? vFlow*(uTime*0.30) : vec2(uTime*0.016, uTime*0.012);
   vec2 uvA=vUv-drift;
   vec3 albedo=texture2D(uWaterMap,uvA).rgb;
   vec3 n=normalize(vNormal);
   float ndl=max(dot(n,normalize(uSunDir)),0.0);
   float hemiMix=n.y*0.5+0.5;
   vec3 lit=albedo*(uSunColor*(0.58+ndl*0.58)+mix(uHemiGround,uHemiSky,hemiMix)*1.02)*max(0.35,vSkyLight);
   // Subtle cool sky sheen on horizontal water tops so stepped sand shelves gleam cleanly through
   if(n.y>0.85){lit+=uHemiSky*0.055;}
   vec3 x=max(vec3(0.0),lit*0.95);
   vec3 col=clamp((x*(2.51*x+0.03))/(x*(2.43*x+0.59)+0.14),0.0,1.0);
   if(uFogEnabled>0.5){
    vec2 fd=vWorldPos.xz-uPlayerCenter.xz;
    float distSq=dot(fd,fd);
    if(distSq>uFogStartSq){
     float dist=sqrt(distSq);
     float f=clamp((dist-uFogStart)*uFogInvSpan,0.0,1.0);
     f=f*f*(3.0-2.0*f);
     float mid=f*(1.0-f)*4.0;
     float hScale=1.0;
     if(uFogHeightFalloff>0.001){
      float dh=max(0.0,vWorldPos.y-(uSeaLevel-2.0));
      hScale=mix(1.0,exp(-dh*0.032),uFogHeightFalloff);
     }
     vec3 fogCol=uSimpleFog>0.5?uFogColor:mix(uFogColor,uFogHorizonColor,0.25+mid*0.45);
     col=mix(col,fogCol,clamp(f*(0.76+0.24*f)*uFogDensity*hScale,0.0,1.0));
    }
   }
   float alpha=uUnderwaterCam>0.5?0.42:0.56;
   gl_FragColor=vec4(col,clamp(alpha,0.36,0.70));
   #include <colorspace_fragment>
  }
 `
});
const waterGeom=new THREE.BufferGeometry();
const waterMesh=new THREE.Mesh(waterGeom,waterMat);
waterMesh.visible=false;
waterMesh.frustumCulled=false;
waterMesh.renderOrder=4;
waterMesh.layers.set(1);
waterMesh.matrixAutoUpdate=false;
waterMesh.updateMatrix();
worldRoot.add(waterMesh);
worldRoot.add(staticWaterGroup);

// ===== Pooled Subtle Waterfall Splash Particles (Zero Per-Frame Allocation, Distance-Culled) =====
const MAX_SPLASH_PARTICLES=180;
const splashPos=new Float32Array(MAX_SPLASH_PARTICLES*3);
const splashVel=new Float32Array(MAX_SPLASH_PARTICLES*3);
const splashAge=new Float32Array(MAX_SPLASH_PARTICLES);
const splashLife=new Float32Array(MAX_SPLASH_PARTICLES);
splashPos.fill(-9999);
splashLife.fill(0);
let splashCursor=0,splashSpawnAccum=0;
function createSplashDotTexture(){
 const c=document.createElement('canvas');c.width=16;c.height=16;
 const ctx=c.getContext('2d');
 const g=ctx.createRadialGradient(8,8,1,8,8,7.5);
 g.addColorStop(0,'rgba(232,248,252,0.85)');
 g.addColorStop(0.55,'rgba(195,232,242,0.42)');
 g.addColorStop(1,'rgba(195,232,242,0.0)');
 ctx.fillStyle=g;ctx.fillRect(0,0,16,16);
 const t=new THREE.CanvasTexture(c);
 t.needsUpdate=true;
 return t;
}
const splashGeom=new THREE.BufferGeometry();
const splashPosAttr=new THREE.BufferAttribute(splashPos,3);
splashPosAttr.setUsage(THREE.DynamicDrawUsage);
splashGeom.setAttribute('position',splashPosAttr);
const splashMat=new THREE.PointsMaterial({
 map:createSplashDotTexture(),
 color:0xffffff,
 size:0.62,
 sizeAttenuation:true,
 transparent:true,
 opacity:0.62,
 depthWrite:false
});
const splashPoints=new THREE.Points(splashGeom,splashMat);
splashPoints.frustumCulled=false;
splashPoints.renderOrder=5;
splashPoints.layers.set(1);
splashPoints.visible=false;
worldRoot.add(splashPoints);
function updateWaterfallSplashParticles(dt){
 if(waterfallBaseMap.size===0&&splashPoints.visible===false)return;
 let active=0;
 const d=Math.min(0.05,Math.max(0,dt));
 for(let i=0;i<MAX_SPLASH_PARTICLES;i++){
  if(splashLife[i]<=0)continue;
  splashAge[i]+=d;
  if(splashAge[i]>=splashLife[i]){
   splashLife[i]=0;
   splashPos[i*3+1]=-9999;
   continue;
  }
  const o=i*3;
  splashVel[o+1]-=4.6*d;
  splashPos[o]+=splashVel[o]*d;
  splashPos[o+1]+=splashVel[o+1]*d;
  splashPos[o+2]+=splashVel[o+2]*d;
  active++;
 }
 if(waterfallBaseMap.size>0&&d>0){
  splashSpawnAccum+=d;
  if(splashSpawnAccum>=0.045){
   splashSpawnAccum=0;
   const px=player.x,pz=player.z;
   const maxDistSq=110*110;
   for(const arr of waterfallBaseMap.values()){
    for(let j=0;j<arr.length;j+=4){
     const bx=arr[j],by=arr[j+1],bz=arr[j+2],drop=arr[j+3];
     const dx=bx-px,dz=bz-pz;
     if(dx*dx+dz*dz>maxDistSq)continue;
     const idx=splashCursor;
     splashCursor=(splashCursor+1)%MAX_SPLASH_PARTICLES;
     const o=idx*3;
     const ang=Math.random()*Math.PI*2;
     const spd=0.55+Math.random()*0.95;
     splashPos[o]=bx+(Math.random()-0.5)*0.65;
     splashPos[o+1]=by+Math.random()*0.22;
     splashPos[o+2]=bz+(Math.random()-0.5)*0.65;
     splashVel[o]=Math.cos(ang)*spd;
     splashVel[o+1]=1.2+Math.min(1.6,drop*0.09)*Math.random()+0.5;
     splashVel[o+2]=Math.sin(ang)*spd;
     splashAge[idx]=0;
     splashLife[idx]=0.48+Math.random()*0.42;
     active++;
    }
   }
  }
 }
 if(active>0||splashPoints.visible){
  splashPosAttr.needsUpdate=true;
  splashPoints.visible=active>0;
 }
}
function isSolidForWater(x,y,z){
 if(y<MIN_Y)return true;
 if(y>MAX)return false;
 if(edits.size){
  const k=key(x,y,z);
  if(edits.has(k)){
   const ev=edits.get(k);
   return ev!==null&&ev!=='torch'&&ev!=='water';
  }
 }
 const h=height(x,z);
 return y<=h;
}
waterSystem=createWaterSim({
 isSolid:isSolidForWater,
 isWashable:(x,y,z)=>edits.size>0&&edits.get(key(x,y,z))==='torch',
 onWashAway:(x,y,z)=>{
  setBlockEdit(x,y,z,null);
  spawnBreakParticles(x,y,z,'torch');
  refreshEditedColumnTop(x,z);
  rebuildAt(x,z);
 },
 onCellChange:()=>{
  waterEditVersion++;
  waterMeshDirty=true;
 },
 minY:MIN_Y,
 maxY:MAX
});
function rebuildWaterMesh(){
 waterMeshDirty=false;
 if(!waterSystem||waterSystem.cells.size===0){
  waterMesh.visible=false;
  return;
 }
 const data=buildWaterGeometryData(waterSystem.cells,isSolidForWater,(x,y,z)=>getTransSkyLight(x,y,z),(x,y,z)=>isStaticWaterVoided(x,y,z)?null:staticWaterAt(x,y,z));
 if(data.vertexCount===0){
  waterMesh.visible=false;
  return;
 }
 waterGeom.setAttribute('position',new THREE.BufferAttribute(data.positions,3));
 waterGeom.setAttribute('normal',new THREE.BufferAttribute(data.normals,3));
 waterGeom.setAttribute('uv',new THREE.BufferAttribute(data.uvs,2));
 waterGeom.setAttribute('aFlow',new THREE.BufferAttribute(data.flows,2));
 waterGeom.setAttribute('aSkyLight',new THREE.BufferAttribute(data.skyLights,1));
 waterGeom.setIndex(new THREE.BufferAttribute(data.indices,1));
 waterGeom.computeBoundingSphere();
 waterMesh.visible=true;
}
function isCameraUnderwater(){
 const wx=Math.floor(camera.position.x),wy=Math.floor(camera.position.y),wz=Math.floor(camera.position.z);
 const cell=unifiedWaterAt(wx,wy,wz);
 if(!cell)return false;
 const hasAbove=Boolean(unifiedWaterAt(wx,wy+1,wz));
 const topY=wy+getWaterSurfaceHeight(cell.level,cell.falling,hasAbove);
 return camera.position.y<topY;
}
let cachedTransMeshKey='',cachedSkyMapEditVer=-1;
const transSkyCache=new Map();
function getTransSkyLight(x,y,z){
 if(cachedSkyMapEditVer!==worldEditVersion){transSkyCache.clear();cachedSkyMapEditVer=worldEditVersion}
 if(transSkyCache.size>4096)transSkyCache.clear();
 const k=key(x,y,z);
 let v=transSkyCache.get(k);
 if(v===undefined){v=worldSkyLightAt(x,y,z);transSkyCache.set(k,v)}
 return v;
}
function pushCulledBlockFace(buf,bx,by,bz,fi,type,skyLight){
 const f=faces[fi],n=f.d,fv=f.v;
 const shade=n[1]===1?1.13:n[1]===-1?.65:n[0]!==0?.83:.92;
 const col=colors[type]||colors.stone;
 const addQ=(pts,c)=>{
  const base=buf.vCount;
  for(let i=0;i<4;i++){
   buf.pos.push(bx+pts[i][0],by+pts[i][1],bz+pts[i][2]);
   buf.norm.push(n[0],n[1],n[2]);
   buf.col.push(c.r*shade,c.g*shade,c.b*shade);
   buf.sky.push(skyLight);
  }
  buf.idx.push(base,base+1,base+2,base,base+2,base+3);
  buf.vCount+=4;
 };
 if(type==='grass'&&n[1]===0){
  const lowerPts=fv.map(p=>[p[0],Math.min(p[1],.75),p[2]]);
  const upperPts=fv.map(p=>[p[0],Math.max(p[1],.75),p[2]]);
  addQ(lowerPts,colors.dirt);
  addQ(upperPts,colors.grass);
 }else{
  addQ(fv,col);
 }
}
function uploadCulledGeom(geom,buf){
 if(!buf.vCount){return false}
 geom.setAttribute('position',new THREE.Float32BufferAttribute(buf.pos,3));
 geom.setAttribute('normal',new THREE.Float32BufferAttribute(buf.norm,3));
 geom.setAttribute('color',new THREE.Float32BufferAttribute(buf.col,3));
 geom.setAttribute('aSkyLight',new THREE.Float32BufferAttribute(buf.sky,1));
 geom.setIndex(buf.idx);
 geom.computeBoundingSphere();
 return true;
}
function rebuildAutoTransparencyMeshes(){
 const amount=miningUniforms.uTransparencyOpacity.value;
 if(miningMode||!settings.autoBlockTransparency||caveOccludeTarget<.5||amount<=.001||amount>=.999){
  transMesh.visible=false;
  return;
 }
 const r=Math.max(.5,Math.min(20,Number(settings.transparencyRadius)||20));
 // Render smooth transparent faces for nearby blocks while the shader cuts the entire sightline even in deep caves.
 const maxT=Math.max(8,Math.min(24,Number(settings.transparencyMaxDist)||24));
 const pc=miningUniforms.uPlayerCenter.value,tc=miningUniforms.uToCam.value;
 const lookingDownOrLevel=tc.y>=-.15;
 const minVoxelY=lookingDownOrLevel?Math.floor(miningUniforms.uFeetY.value+.05):MIN_Y;
 const maxVoxelY=lookingDownOrLevel?MAX:(Math.floor(miningUniforms.uFeetY.value+1.5)-1);
 const rSq=r*r;
 const transList=[],removedSet=new Set();
 const ax=Math.abs(tc.x),ay=Math.abs(tc.y),az=Math.abs(tc.z);
 const checkVoxel=(bx,by,bz)=>{
  if(by<minVoxelY||by>maxVoxelY||by<MIN_Y||by>MAX)return;
  const vx=(bx+.5)-pc.x,vy=(by+.5)-pc.y,vz=(bz+.5)-pc.z;
  const t=vx*tc.x+vy*tc.y+vz*tc.z;
  if(t<=.55||t>maxT)return;
  const maxPerp=Math.min(r,1.15+Math.max(0,t-.55)*.85);
  const px=vx-tc.x*t,py=vy-tc.y*t,pz=vz-tc.z*t;
  if(px*px+py*py+pz*pz>=maxPerp*maxPerp)return;
  const type=block(bx,by,bz);
  if(!type)return;
  removedSet.add(key(bx,by,bz));
  transList.push({x:bx,y:by,z:bz,t,type});
 };
 // Skip unedited subterranean stone interior columns so large transparency radii stay fast with zero lag.
 let colLo=1,colHi=0;
 const hasColEdits=editsByColumn.size>0;
 const computeColumnSpan=(bx,bz,yMin,yMax)=>{
  if(hasColEdits&&(editsByColumn.has(colKey(bx,bz))||editsByColumn.has(colKey(bx-1,bz))||editsByColumn.has(colKey(bx+1,bz))||editsByColumn.has(colKey(bx,bz-1))||editsByColumn.has(colKey(bx,bz+1)))){
   colLo=yMin;colHi=yMax;return;
  }
  const h0=height(bx,bz);
  if(h0<yMin){colLo=1;colHi=0;return}
  const minNb=Math.min(h0,height(bx-1,bz),height(bx+1,bz),height(bx,bz-1),height(bx,bz+1));
  colLo=Math.max(yMin,minNb);colHi=Math.min(yMax,h0);
 };
 const tMin=.55,tMax=maxT;
 if(ax>=ay&&ax>=az){
  const p0=pc.x+tc.x*tMin,p1=pc.x+tc.x*tMax;
  const xStart=Math.floor(Math.min(p0,p1)-r-.6),xEnd=Math.floor(Math.max(p0,p1)+r+.6);
  const padY=Math.ceil(r*Math.sqrt(1+ay*ay/(ax*ax))+.6);
  const padZ=Math.ceil(r*Math.sqrt(1+az*az/(ax*ax))+.6);
  for(let bx=xStart;bx<=xEnd;bx++){
   const tEst=((bx+.5)-pc.x)/tc.x;
   if(tEst<-r-1||tEst>maxT+r+1)continue;
   const tClamped=Math.max(tMin,Math.min(tMax,tEst));
   const cy=pc.y+tc.y*tClamped,cz=pc.z+tc.z*tClamped;
   const y0=Math.max(minVoxelY,MIN_Y,Math.floor(cy-padY)),y1=Math.min(maxVoxelY,MAX,Math.ceil(cy+padY));
   const z0=Math.floor(cz-padZ),z1=Math.ceil(cz+padZ);
   for(let bz=z0;bz<=z1;bz++){
    computeColumnSpan(bx,bz,y0,y1);
    for(let by=colLo;by<=colHi;by++)checkVoxel(bx,by,bz);
   }
  }
 }else if(ay>=az){
  const p0=pc.y+tc.y*tMin,p1=pc.y+tc.y*tMax;
  const yStart=Math.max(minVoxelY,MIN_Y,Math.floor(Math.min(p0,p1)-r-.6)),yEnd=Math.min(maxVoxelY,MAX,Math.floor(Math.max(p0,p1)+r+.6));
  const c0x=pc.x+tc.x*tMin,c1x=pc.x+tc.x*tMax,c0z=pc.z+tc.z*tMin,c1z=pc.z+tc.z*tMax;
  const xStart=Math.floor(Math.min(c0x,c1x)-r-.6),xEnd=Math.ceil(Math.max(c0x,c1x)+r+.6);
  const zStart=Math.floor(Math.min(c0z,c1z)-r-.6),zEnd=Math.ceil(Math.max(c0z,c1z)+r+.6);
  for(let bx=xStart;bx<=xEnd;bx++){
   for(let bz=zStart;bz<=zEnd;bz++){
    computeColumnSpan(bx,bz,yStart,yEnd);
    for(let by=colLo;by<=colHi;by++)checkVoxel(bx,by,bz);
   }
  }
 }else{
  const p0=pc.z+tc.z*tMin,p1=pc.z+tc.z*tMax;
  const zStart=Math.floor(Math.min(p0,p1)-r-.6),zEnd=Math.floor(Math.max(p0,p1)+r+.6);
  const padX=Math.ceil(r*Math.sqrt(1+ax*ax/(az*az))+.6);
  const padY=Math.ceil(r*Math.sqrt(1+ay*ay/(az*az))+.6);
  for(let bz=zStart;bz<=zEnd;bz++){
   const tEst=((bz+.5)-pc.z)/tc.z;
   if(tEst<-r-1||tEst>maxT+r+1)continue;
   const tClamped=Math.max(tMin,Math.min(tMax,tEst));
   const cx=pc.x+tc.x*tClamped,cy=pc.y+tc.y*tClamped;
   const x0=Math.floor(cx-padX),x1=Math.ceil(cx+padX);
   const y0=Math.max(minVoxelY,MIN_Y,Math.floor(cy-padY)),y1=Math.min(maxVoxelY,MAX,Math.ceil(cy+padY));
   for(let bx=x0;bx<=x1;bx++){
    computeColumnSpan(bx,bz,y0,y1);
    for(let by=colLo;by<=colHi;by++)checkVoxel(bx,by,bz);
   }
  }
 }
 // Sort back-to-front so transparent outer faces blend cleanly over the player.
 transList.sort((a,b)=>b.t-a.t);
 const transBuf={pos:[],norm:[],col:[],sky:[],idx:[],vCount:0};
 const baseSky=Math.max(0,Math.min(1,cachedSkyTarget));
 for(let i=0;i<transList.length;i++){
  const item=transList[i];
  for(let fi=0;fi<6;fi++){
   const d=faces[fi].d;
   const nx=item.x+d[0],ny=item.y+d[1],nz=item.z+d[2];
   if(ny<MIN_Y||ny>MAX){
    pushCulledBlockFace(transBuf,item.x,item.y,item.z,fi,item.type,baseSky);
    continue;
   }
   const nk=key(nx,ny,nz);
   // Skip internal shared faces between adjacent transparent blocks so there is zero X-ray clutter.
   if(removedSet.has(nk))continue;
   if(block(nx,ny,nz)===null){
    const fSky=Math.max(baseSky,getTransSkyLight(nx,ny,nz));
    pushCulledBlockFace(transBuf,item.x,item.y,item.z,fi,item.type,fSky);
   }
  }
 }
 transMesh.visible=uploadCulledGeom(transGeom,transBuf);
}
let occOX=NaN,occOY=NaN,occOZ=NaN,occYaw=NaN,occPitch=NaN,occEdit=-1,occTR=NaN,occTO=NaN,occSky=-1;
function updateCameraOcclusion(){
 if(miningMode||!settings.autoBlockTransparency||settings.cameraOcclusionCheck===false){
  caveOccludeTarget=0;
  smoothCaveOcclude=0;
  cachedOccludeKey='';
  cachedTransMeshKey='';
  occOX=NaN;
  miningUniforms.uCaveOccludeActive.value=0;
  transMesh.visible=false;
  return;
 }
 const qx=Math.floor(player.x*4),qy=Math.floor(player.y*4),qz=Math.floor(player.z*4);
 const qYaw=Math.round(cameraYaw*32),qPitch=Math.round(cameraPitch*32);
 const oChanged=qx!==occOX||qy!==occOY||qz!==occOZ||qYaw!==occYaw||qPitch!==occPitch||worldEditVersion!==occEdit||cachedOccludeKey==='';
 if(oChanged){
  occOX=qx;occOY=qy;occOZ=qz;occYaw=qYaw;occPitch=qPitch;occEdit=worldEditVersion;
  cachedOccludeKey='1';
  caveOccludeTarget=checkCameraSideBlocked()?1:0;
 }
 smoothCaveOcclude=caveOccludeTarget;
 miningUniforms.uCaveOccludeActive.value=smoothCaveOcclude;
 const tr=settings.transparencyRadius??20,to=settings.transparencyOpacity??70,qSky=Math.round(cachedSkyTarget*10);
 if(oChanged||tr!==occTR||to!==occTO||qSky!==occSky||cachedTransMeshKey===''){
  occTR=tr;occTO=to;occSky=qSky;
  cachedTransMeshKey='1';
  rebuildAutoTransparencyMeshes();
 }
}
function sampleLightAtlasHitJS(wx,wy,wz){
 if(!playerLightOn||miningUniforms.uLightReady.value<.5||!lightTex.image||!lightTex.image.data)return false;
 const org=miningUniforms.uLightOrigin.value;
 const lx=Math.floor(wx-org.x+LIGHT_R),ly=Math.floor(wy-org.y+LIGHT_R),lz=Math.floor(wz-org.z+LIGHT_R);
 if(lx<0||lx>=LIGHT_DIM||ly<0||ly>=LIGHT_DIM||lz<0||lz>=LIGHT_DIM)return false;
 const sx=ly%5,sy=Math.floor(ly/5);
 const idx=((sy*LIGHT_DIM+lz)*LIGHT_ATLAS_SIZE+sx*LIGHT_DIM+lx)*4;
 const data=lightTex.image.data;
 return data[idx+3]>128&&(data[idx]>2||data[idx+1]>2);
}
function isHitVisibleInWorld(hit){
 if(!hit||!hit.face)return false;
 const pc=miningUniforms.uPlayerCenter.value;
 const p=hit.point,n=hit.face.normal;
 const clampY=Math.max(player.y-PLAYER_BOTTOM,Math.min(player.y+PLAYER_TOP,p.y));
 const reachDist=Math.hypot(p.x-player.x,p.y-clampY,p.z-player.z);
 const miningRange=Math.max(1,Math.min(15,Number(settings.miningRange)||8));
 if(reachDist>miningRange)return false;
 const dist=Math.hypot(p.x-pc.x,p.y-pc.y,p.z-pc.z);
 // Unlit blocks beyond the player's immediate dark radius are invisible and unmineable.
 const nx=Math.floor(p.x+n.x*.05),ny=Math.floor(p.y+n.y*.05),nz=Math.floor(p.z+n.z*.05);
 const sky=getTransSkyLight(nx,ny,nz);
 if(sky>.008)return true;
 if(dist<=2.35)return true;
 if(playerLightOn&&dist<=12&&sampleLightAtlasHitJS(nx,ny,nz))return true;
 return false;
}
const ddaHit={point:new THREE.Vector3(),face:{normal:new THREE.Vector3()},object:null,distance:0};
function refreshTarget(){
 const miningRange=Math.max(1,Math.min(15,Number(settings.miningRange)||8));
 ray.far=cameraDistance+CH*2;
 camera.updateMatrixWorld();
 ray.setFromCamera(mouseNDC,camera);
 const ox=ray.ray.origin.x,oy=ray.ray.origin.y,oz=ray.ray.origin.z;
 const dx=ray.ray.direction.x,dy=ray.ray.direction.y,dz=ray.ray.direction.z;
 const rMax=miningRange+3.5;
 const proj=(player.x-ox)*dx+(player.y-oy)*dy+(player.z-oz)*dz;
 const tExit=Math.min(cameraDistance+CH*2,proj+rMax);
 if(tExit<=0){selected=null;return}
 // Start at the ray entry into the world Y slab [MIN_Y-1, MAX+1] so air traversal is skipped.
 let tStart=0;
 if(Math.abs(dy)>1e-6){
  const t1=(MIN_Y-1-oy)/dy,t2=(MAX+1-oy)/dy;
  const tLo=Math.min(t1,t2),tHi=Math.max(t1,t2);
  if(tHi<0||tLo>tExit){selected=null;return}
  if(tLo>tStart)tStart=tLo;
 }else if(oy<MIN_Y-1||oy>MAX+1){
  selected=null;return;
 }
 // In mining or active occlusion mode we can also jump closer to the player reach shell when not hitting solid foreground.
 const filterSlice=miningMode;
 const filterOcc=smoothCaveOcclude>.5;
 if((filterSlice||filterOcc)&&proj-rMax>tStart+16){
  tStart=Math.max(tStart,proj-rMax-16);
 }
 const sx=ox+dx*tStart,sy=oy+dy*tStart,sz=oz+dz*tStart;
 let bx=Math.floor(sx),by=Math.floor(sy),bz=Math.floor(sz);
 const stepX=dx>0?1:dx<0?-1:0;
 const stepY=dy>0?1:dy<0?-1:0;
 const stepZ=dz>0?1:dz<0?-1:0;
 const tDeltaX=stepX?Math.abs(1/dx):1e30;
 const tDeltaY=stepY?Math.abs(1/dy):1e30;
 const tDeltaZ=stepZ?Math.abs(1/dz):1e30;
 let tMaxX=stepX>0?(bx+1-sx)*tDeltaX:stepX<0?(sx-bx)*tDeltaX:1e30;
 let tMaxY=stepY>0?(by+1-sy)*tDeltaY:stepY<0?(sy-by)*tDeltaY:1e30;
 let tMaxZ=stepZ>0?(bz+1-sz)*tDeltaZ:stepZ<0?(sz-bz)*tDeltaZ:1e30;
 let lastAxis=-1,tCur=tStart;
 const maxSteps=512;
 selected=null;
 ddaHit.isWaterSource=false;
 ddaHit.waterVoxel=null;
 const heldForRay=getSelectedHotbarStack();
 const targetWaterSources=Boolean(heldForRay&&getItemDef(heldForRay.id)?.action==='emptyBucket');
 for(let i=0;i<maxSteps&&tCur<=tExit;i++){
  if(by>=MIN_Y&&by<=MAX){
   const bType=block(bx,by,bz);
   const uw=bType==='water'&&targetWaterSources?unifiedWaterAt(bx,by,bz):null;
   const isWSource=Boolean(uw&&uw.level===0&&!uw.falling);
   if(bType!==null&&(bType!=='water'||isWSource)){
    let nx=0,ny=0,nz=0;
    if(lastAxis===0)nx=-stepX;
    else if(lastAxis===1)ny=-stepY;
    else if(lastAxis===2)nz=-stepZ;
    else{
     // If ray began directly inside a solid voxel, pick dominant reverse axis.
     const ax=Math.abs(dx),ay=Math.abs(dy),az=Math.abs(dz);
     if(ax>=ay&&ax>=az)nx=-stepX;else if(ay>=az)ny=-stepY;else nz=-stepZ;
    }
    let hx=ox+dx*tCur,hy=oy+dy*tCur,hz=oz+dz*tCur;
    if(lastAxis===0)hx=stepX>0?bx:bx+1;
    else if(lastAxis===1)hy=stepY>0?by:by+1;
    else if(lastAxis===2)hz=stepZ>0?bz:bz+1;
    ddaHit.point.set(hx,hy,hz);
    ddaHit.face.normal.set(nx,ny,nz);
    ddaHit.distance=tCur;
    ddaHit.isWaterSource=isWSource;
    ddaHit.waterVoxel=isWSource?[bx,by,bz]:null;
    if(filterSlice){
     if(isInsideCaveSlice(ddaHit)&&!isCameraSideHiddenJS(ddaHit)&&(isWSource||isHitVisibleInWorld(ddaHit))){
      selected=ddaHit;return;
     }
    }else if(filterOcc){
     if(!isCameraSideHiddenJS(ddaHit)&&(isWSource||isHitVisibleInWorld(ddaHit))){
      selected=ddaHit;return;
     }
    }else{
     selected=(isWSource||isHitVisibleInWorld(ddaHit))?ddaHit:null;
     return;
    }
   }
  }
  if(tMaxX<tMaxY){
   if(tMaxX<tMaxZ){bx+=stepX;tCur=tStart+tMaxX;tMaxX+=tDeltaX;lastAxis=0}
   else{bz+=stepZ;tCur=tStart+tMaxZ;tMaxZ+=tDeltaZ;lastAxis=2}
  }else{
   if(tMaxY<tMaxZ){by+=stepY;tCur=tStart+tMaxY;tMaxY+=tDeltaY;lastAxis=1}
   else{bz+=stepZ;tCur=tStart+tMaxZ;tMaxZ+=tDeltaZ;lastAxis=2}
  }
 }
}
const breakParticles=[];
const particleGeometry=new THREE.BoxGeometry(.14,.14,.14);
const particleMaterials=Object.fromEntries(Object.entries(BLOCK_HEX_COLORS).map(([k,hex])=>[k,new THREE.MeshBasicMaterial({color:hex})]));
const particleGroup=new THREE.Group();
particleGroup.matrixAutoUpdate=false;particleGroup.updateMatrix();
worldRoot.add(particleGroup);
const particlePool=[];
// AMPE GPU Instanced Particle System (single draw call for all break particles)
const MAX_INST_PARTICLES=256;
const instParticleMat=new THREE.MeshBasicMaterial({color:0xffffff});
const instParticleMesh=new THREE.InstancedMesh(particleGeometry,instParticleMat,MAX_INST_PARTICLES);
instParticleMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
instParticleMesh.count=0;
instParticleMesh.frustumCulled=false;
instParticleMesh.renderOrder=4;
instParticleMesh.layers.set(1);
instParticleMesh.matrixAutoUpdate=false;
instParticleMesh.updateMatrix();
const PARTICLE_COLORS=Object.fromEntries(Object.entries(BLOCK_HEX_COLORS).map(([k,hex])=>[k,new THREE.Color(hex)]));
instParticleMesh.setColorAt(0,PARTICLE_COLORS.stone);
worldRoot.add(instParticleMesh);
const instParticles=[];
const instParticleSlotPool=[];
const _ipMat=new THREE.Matrix4(),_ipPos=new THREE.Vector3(),_ipQuat=new THREE.Quaternion(),_ipScale=new THREE.Vector3(),_ipEuler=new THREE.Euler();
function clearLegacyParticles(){
 for(let i=breakParticles.length-1;i>=0;i--){
  const p=breakParticles[i];
  particleGroup.remove(p.mesh);
  if(particlePool.length<120)particlePool.push(p.mesh);
 }
 breakParticles.length=0;
}
function clearInstParticles(){
 for(let i=instParticles.length-1;i>=0;i--)instParticleSlotPool.push(instParticles[i]);
 instParticles.length=0;
 instParticleMesh.count=0;
}
function spawnBreakParticles(bx,by,bz,type){
 const mode=settings.blockParticles||'full';
 if(mode==='off')return;
 let pCount=settings.graphicsQuality==='low'?4:settings.graphicsQuality==='medium'?7:10;
 if(mode==='reduced')pCount=Math.max(2,Math.floor(pCount*0.4));
 if(settings.ampeInstancedParticles!==false){
  const col=PARTICLE_COLORS[type]||PARTICLE_COLORS.stone;
  for(let i=0;i<pCount;i++){
   if(instParticles.length>=MAX_INST_PARTICLES)break;
   const slot=instParticleSlotPool.pop()||{x:0,y:0,z:0,vx:0,vy:0,vz:0,rx:0,ry:0,ax:0,ay:0,life:0,maxLife:0.64};
   slot.x=bx+.2+Math.random()*.6;slot.y=by+.2+Math.random()*.6;slot.z=bz+.2+Math.random()*.6;
   slot.vx=(Math.random()-.5)*4.2;slot.vy=1.8+Math.random()*2.8;slot.vz=(Math.random()-.5)*4.2;
   slot.rx=(Math.random()-.5)*8;slot.ry=(Math.random()-.5)*8;slot.ax=0;slot.ay=0;
   slot.life=.42+Math.random()*.22;slot.maxLife=.64;
   const idx=instParticles.length;
   instParticles.push(slot);
   instParticleMesh.setColorAt(idx,col);
   _ipPos.set(slot.x,slot.y,slot.z);_ipEuler.set(0,0,0);_ipQuat.setFromEuler(_ipEuler);_ipScale.setScalar(1);
   _ipMat.compose(_ipPos,_ipQuat,_ipScale);
   instParticleMesh.setMatrixAt(idx,_ipMat);
  }
  instParticleMesh.count=instParticles.length;
  instParticleMesh.instanceMatrix.needsUpdate=true;
  if(instParticleMesh.instanceColor)instParticleMesh.instanceColor.needsUpdate=true;
  ampe.stats.activeParticles=instParticles.length;
  return;
 }
 const pMat=particleMaterials[type]||particleMaterials.stone;
 for(let i=0;i<pCount;i++){
  const mesh=particlePool.pop()||new THREE.Mesh(particleGeometry,pMat);
  mesh.material=pMat;
  mesh.scale.setScalar(1);
  mesh.position.set(bx+.2+Math.random()*.6,by+.2+Math.random()*.6,bz+.2+Math.random()*.6);
  mesh.renderOrder=4;
  mesh.layers.set(1);
  particleGroup.add(mesh);
  breakParticles.push({
   mesh,
   vx:(Math.random()-.5)*4.2,
   vy:1.8+Math.random()*2.8,
   vz:(Math.random()-.5)*4.2,
   rx:(Math.random()-.5)*8,
   ry:(Math.random()-.5)*8,
   life:.42+Math.random()*.22,
   maxLife:.64
  });
 }
}
function updateBreakParticles(dt){
 if(instParticles.length){
  let colorDirty=false;
  const colArr=instParticleMesh.instanceColor?instParticleMesh.instanceColor.array:null;
  for(let i=instParticles.length-1;i>=0;i--){
   const p=instParticles[i];
   p.life-=dt;
   if(p.life<=0){
    const lastIdx=instParticles.length-1;
    instParticleSlotPool.push(p);
    if(i!==lastIdx){
     instParticles[i]=instParticles[lastIdx];
     if(colArr){
      const o=i*3,l=lastIdx*3;
      colArr[o]=colArr[l];colArr[o+1]=colArr[l+1];colArr[o+2]=colArr[l+2];
      colorDirty=true;
     }
    }
    instParticles.pop();
    continue;
   }
   p.vy-=13*dt;
   p.x+=p.vx*dt;p.y+=p.vy*dt;p.z+=p.vz*dt;
   p.ax+=p.rx*dt;p.ay+=p.ry*dt;
   const s=Math.max(.01,p.life/p.maxLife);
   _ipPos.set(p.x,p.y,p.z);_ipEuler.set(p.ax,p.ay,0);_ipQuat.setFromEuler(_ipEuler);_ipScale.setScalar(s);
   _ipMat.compose(_ipPos,_ipQuat,_ipScale);
   instParticleMesh.setMatrixAt(i,_ipMat);
  }
  instParticleMesh.count=instParticles.length;
  instParticleMesh.instanceMatrix.needsUpdate=true;
  if(colorDirty&&instParticleMesh.instanceColor)instParticleMesh.instanceColor.needsUpdate=true;
 }
 if(breakParticles.length){
  for(let i=breakParticles.length-1;i>=0;i--){
   const p=breakParticles[i];
   p.life-=dt;
   if(p.life<=0){
    particleGroup.remove(p.mesh);
    if(particlePool.length<120)particlePool.push(p.mesh);
    const lastIdx=breakParticles.length-1;
    if(i!==lastIdx)breakParticles[i]=breakParticles[lastIdx];
    breakParticles.pop();
    continue;
   }
   p.vy-=13*dt;
   p.mesh.position.x+=p.vx*dt;
   p.mesh.position.y+=p.vy*dt;
   p.mesh.position.z+=p.vz*dt;
   p.mesh.rotation.x+=p.rx*dt;
   p.mesh.rotation.y+=p.ry*dt;
   const s=Math.max(.01,p.life/p.maxLife);
   p.mesh.scale.setScalar(s);
  }
 }
 ampe.stats.activeParticles=instParticles.length+breakParticles.length;
}
function setMiningMode(enabled){
 miningMode=Boolean(enabled);
 miningUniforms.uMiningActive.value=miningMode?1:0;
 if(!miningMode)cameraTargetPitch=Math.max(.45,Math.min(Math.PI/2,cameraTargetPitch));
 selected=null;selection.visible=false;
 cachedOccludeKey='';cachedTransMeshKey='';
 updateCameraOcclusion();
 if(touchControls)touchControls.syncActionVisuals();
}
function toggleMiningMode(){setMiningMode(!miningMode)}
function worldSkyLightAt(x,y,z){
 const top=Math.max(height(x,z),columnEditTops.get(colKey(x,z))??(MIN_Y-1));
 if(y>top)return 1;
 const checkOpen=(cx,cy,cz)=>{
  const ck=colKey(cx,cz);
  const cTop=Math.max(height(cx,cz),columnEditTops.get(ck)??(MIN_Y-1));
  if(cy>cTop)return true;
  if(!editsByColumn.has(ck))return false;
  for(let yy=cy;yy<=cTop;yy++){if(isOpaqueBlockType(block(cx,yy,cz)))return false}
  return true;
 };
 if(checkOpen(x,y,z))return 1;
 const falloff=[1,.72,.48,.28,.14,.06,.02,0];
 const visited=new Set([key(x,y,z)]),queue=[[x,y,z,0]];
 let qi=0;
 while(qi<queue.length&&qi<140){
  const [qx,qy,qz,d]=queue[qi++];
  if(d>=6)continue;
  const nd=d+1;
  for(const [ox,oy,oz] of [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]]){
   const nx=qx+ox,ny=qy+oy,nz=qz+oz;
   if(ny<MIN_Y||ny>MAX+1)continue;
   const nk=key(nx,ny,nz);
   if(visited.has(nk)||isOpaqueBlockType(block(nx,ny,nz)))continue;
   visited.add(nk);
   if(checkOpen(nx,ny,nz))return falloff[nd]??0;
   queue.push([nx,ny,nz,nd]);
  }
 }
 return 0;
}
let smoothPlayerSky=1,cachedSkyKey='',cachedSkyTarget=1,lastShadowOpacity=-1;
let lightingWorker=null,lightingWorkerBusy=false,pendingLightReq=null,recycledLightAtlas=null,lightJobSeq=0,lightLastKey='',lightLastOriginX=0,lightLastOriginY=0,lightLastOriginZ=0;
const LIGHT_ATLAS_BYTES=LIGHT_ATLAS_SIZE*LIGHT_ATLAS_SIZE*4;
function applyLightAtlasResult(ox,oy,oz,atlas){
 const prev=lightTex.image.data;
 if(prev&&prev!==atlas&&prev instanceof Uint8Array&&prev.length===LIGHT_ATLAS_BYTES){
  recycledLightAtlas=prev;
 }
 lightTex.image.data=atlas;
 lightTex.needsUpdate=true;
 miningUniforms.uLightOrigin.value.set(ox,oy,oz);
 miningUniforms.uLightReady.value=1;
}
function computeLightAtlasSync(ox,oy,oz){
 const cellCount=LIGHT_DIM*LIGHT_DIM*LIGHT_DIM;
 const solid=new Uint8Array(cellCount);
 const distMap=new Int8Array(cellCount);distMap.fill(-1);
 for(let lx=0;lx<LIGHT_DIM;lx++){
  const wx=ox+lx-LIGHT_R;
  for(let ly=0;ly<LIGHT_DIM;ly++){
   const wy=oy+ly-LIGHT_R,base=(lx*LIGHT_DIM+ly)*LIGHT_DIM;
   for(let lz=0;lz<LIGHT_DIM;lz++){if(isOpaqueBlockType(block(wx,wy,oz+lz-LIGHT_R)))solid[base+lz]=1}
  }
 }
 const strideX=LIGHT_DIM*LIGHT_DIM,strideY=LIGHT_DIM,maxAirSteps=LIGHT_R+2;
 const queue=new Int32Array(cellCount);let qHead=0,qTail=0;
 const startIdx=(LIGHT_R*LIGHT_DIM+LIGHT_R)*LIGHT_DIM+LIGHT_R;
 if(!solid[startIdx]){distMap[startIdx]=0;queue[qTail++]=startIdx}
 while(qHead<qTail){
  const idx=queue[qHead++],d=distMap[idx];if(d>=maxAirSteps)continue;
  const nd=d+1,lx=Math.floor(idx/strideX),rem=idx-lx*strideX,ly=Math.floor(rem/strideY),lz=rem-ly*strideY;
  if(lx+1<LIGHT_DIM){const ni=idx+strideX;if(!solid[ni]&&distMap[ni]===-1){distMap[ni]=nd;queue[qTail++]=ni}}
  if(lx-1>=0){const ni=idx-strideX;if(!solid[ni]&&distMap[ni]===-1){distMap[ni]=nd;queue[qTail++]=ni}}
  if(ly+1<LIGHT_DIM){const ni=idx+strideY;if(!solid[ni]&&distMap[ni]===-1){distMap[ni]=nd;queue[qTail++]=ni}}
  if(ly-1>=0){const ni=idx-strideY;if(!solid[ni]&&distMap[ni]===-1){distMap[ni]=nd;queue[qTail++]=ni}}
  if(lz+1<LIGHT_DIM){const ni=idx+1;if(!solid[ni]&&distMap[ni]===-1){distMap[ni]=nd;queue[qTail++]=ni}}
  if(lz-1>=0){const ni=idx-1;if(!solid[ni]&&distMap[ni]===-1){distMap[ni]=nd;queue[qTail++]=ni}}
 }
 const hasLOS=(tx,ty,tz)=>{
  const dx=tx-LIGHT_R,dy=ty-LIGHT_R,dz=tz-LIGHT_R;
  let ix=LIGHT_R,iy=LIGHT_R,iz=LIGHT_R;
  const sx=dx>0?1:dx<0?-1:0,sy=dy>0?1:dy<0?-1:0,sz=dz>0?1:dz<0?-1:0;
  const ddx=sx?Math.abs(1/dx):1e9,ddy=sy?Math.abs(1/dy):1e9,ddz=sz?Math.abs(1/dz):1e9;
  let mx=sx?.5*ddx:1e9,my=sy?.5*ddy:1e9,mz=sz?.5*ddz:1e9;
  for(let s=0;s<48;s++){
   if(ix===tx&&iy===ty&&iz===tz)return true;
   if(mx<my){if(mx<mz){ix+=sx;mx+=ddx}else{iz+=sz;mz+=ddz}}
   else if(my<mz){iy+=sy;my+=ddy}else{iz+=sz;mz+=ddz}
   if(ix===tx&&iy===ty&&iz===tz)return true;
   if(ix<0||ix>=LIGHT_DIM||iy<0||iy>=LIGHT_DIM||iz<0||iz>=LIGHT_DIM)return false;
   if(solid[(ix*LIGHT_DIM+iy)*LIGHT_DIM+iz])return false;
  }
  return true;
 };
 const atlas=recycledLightAtlas||(new Uint8Array(LIGHT_ATLAS_BYTES));
 recycledLightAtlas=null;
 atlas.fill(0);
 for(let i=0;i<qTail;i++){
  const idx=queue[i],airDist=distMap[idx];
  const lx=Math.floor(idx/strideX),rem=idx-lx*strideX,ly=Math.floor(rem/strideY),lz=rem-ly*strideY;
  if((lx-LIGHT_R)**2+(ly-LIGHT_R)**2+(lz-LIGHT_R)**2>LIGHT_R*LIGHT_R)continue;
  const bounce=Math.max(0,1-airDist/(maxAirSteps+.5));
  const sx=ly%5,sy=Math.floor(ly/5),outIdx=((sy*LIGHT_DIM+lz)*LIGHT_ATLAS_SIZE+sx*LIGHT_DIM+lx)*4;
  atlas[outIdx]=(airDist<=1||hasLOS(lx,ly,lz))?255:0;
  atlas[outIdx+1]=Math.round(bounce*bounce*255);
  atlas[outIdx+3]=255;
 }
 applyLightAtlasResult(ox,oy,oz,atlas);
}
function dispatchLightWorker(ox,oy,oz){
 lightingWorkerBusy=true;
 const localEdits=gatherLocalEdits(ox,oy,oz);
 const recycleAtlas=recycledLightAtlas;
 recycledLightAtlas=null;
 const transfer=[];
 if(localEdits)transfer.push(localEdits.buffer);
 if(recycleAtlas)transfer.push(recycleAtlas.buffer);
 lightingWorker.postMessage({jobId:++lightJobSeq,ox,oy,oz,localEdits,recycleAtlas},transfer);
}
function initLightingWorker(){
 try{
  lightingWorker=new Worker(new URL('./js/lighting-worker.js',import.meta.url),{type:'module'});
  lightingWorker.onmessage=({data})=>{
   lightingWorkerBusy=false;
   if(!data||data.error){
    if(data&&data.error)computeLightAtlasSync(lightLastOriginX,lightLastOriginY,lightLastOriginZ);
   }else if(data.jobId>=lightJobSeq-1){
    applyLightAtlasResult(data.ox,data.oy,data.oz,data.atlas);
   }else if(data.atlas instanceof Uint8Array&&data.atlas.length===LIGHT_ATLAS_BYTES){
    recycledLightAtlas=data.atlas;
   }
   if(pendingLightReq&&lightingWorker){
    const req=pendingLightReq;pendingLightReq=null;
    dispatchLightWorker(req[0],req[1],req[2]);
   }
  };
  lightingWorker.onerror=()=>{
   lightingWorkerBusy=false;pendingLightReq=null;
   try{if(lightingWorker)lightingWorker.terminate()}catch{}
   lightingWorker=null;
   setTimeout(()=>{if(!lightingWorker)initLightingWorker()},2500);
  };
 }catch{lightingWorker=null}
}
initLightingWorker();
function gatherLocalEdits(ox,oy,oz){
 if(!editsByChunk.size)return null;
 const minX=ox-LIGHT_R,maxX=ox+LIGHT_R,minY=oy-LIGHT_R,maxY=oy+LIGHT_R,minZ=oz-LIGHT_R,maxZ=oz+LIGHT_R;
 const minCX=Math.floor(minX/CH),maxCX=Math.floor(maxX/CH),minCZ=Math.floor(minZ/CH),maxCZ=Math.floor(maxZ/CH);
 const buf=[];
 for(let cx=minCX;cx<=maxCX;cx++)for(let cz=minCZ;cz<=maxCZ;cz++){
  const set=editsByChunk.get(chunkKey(cx,cz));if(!set)continue;
  for(const k of set){
   const x=decodeVoxelX(k),y=decodeVoxelY(k),z=decodeVoxelZ(k);
   if(x>=minX&&x<=maxX&&y>=minY&&y<=maxY&&z>=minZ&&z<=maxZ){
    buf.push(x,y,z,isOpaqueBlockType(edits.get(k))?1:0);
   }
  }
 }
 return buf.length?new Int32Array(buf):null;
}
let lastSyncLightMs=0;
function requestPlayerLightVolume(ox,oy,oz){
 lightLastOriginX=ox;lightLastOriginY=oy;lightLastOriginZ=oz;
 if(lightingWorker){
  if(lightingWorkerBusy){pendingLightReq=[ox,oy,oz];return}
  dispatchLightWorker(ox,oy,oz);
 }else{
  const now=performance.now();
  if(now-lastSyncLightMs<100)return;
  lastSyncLightMs=now;
  computeLightAtlasSync(ox,oy,oz);
 }
}
const timeOfDayEl=document.getElementById('timeOfDay'),timeOfDayValEl=document.getElementById('timeOfDayVal');
let lastTimeUiMin=-1;
function formatWorldTimeLabel(t){
 const norm=((t%1)+1)%1;
 // t=0.0 -> 06:00, t=0.25 -> 12:00, t=0.5 -> 18:00, t=0.75 -> 00:00
 const totalMin=Math.floor((norm*1440+360)%1440);
 const hh=String(Math.floor(totalMin/60)).padStart(2,'0');
 const mm=String(totalMin%60).padStart(2,'0');
 let phase='Night';
 if(norm<0.06||norm>=0.97)phase='Sunrise';
 else if(norm<0.19)phase='Morning';
 else if(norm<0.33)phase='Day';
 else if(norm<0.44)phase='Afternoon';
 else if(norm<0.515)phase='Sunset';
 else if(norm<0.57)phase='Dusk';
 else if(norm>=0.92)phase='Dawn';
 return hh+':'+mm+' · '+phase;
}
function getRealWorldTimeNorm(){
 const d=new Date();
 const mins=d.getHours()*60+d.getMinutes()+d.getSeconds()/60;
 return (((mins-360)/1440)%1+1)%1;
}
function formatRealClockString(){
 const d=new Date();
 return String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0')+':'+String(d.getSeconds()).padStart(2,'0');
}
function syncRangeFill(el){
 if(!el||el.type!=='range')return;
 const min=Number(el.min);
 const max=Number(el.max);
 const val=Number(el.value);
 const lo=Number.isFinite(min)?min:0;
 const hi=Number.isFinite(max)?max:100;
 const pct=hi>lo?Math.max(0,Math.min(100,((val-lo)/(hi-lo))*100)):0;
 el.style.setProperty('--range-pct',pct.toFixed(1)+'%');
}
let fps=0;
let activeSettingsTab='video';
function syncPerfPanelStats(){
 const setTxt=(id,val)=>{const el=document.getElementById(id);if(el&&el.textContent!==val)el.textContent=val};
 if(!document.getElementById('perfStatFps'))return;
 const s=(typeof ampe!=='undefined'&&ampe.snapshot)?ampe.snapshot():null;
 const info=(typeof renderer!=='undefined'&&renderer.info)?renderer.info:null;
 const ti=(typeof getTickInfo==='function')?getTickInfo():null;
 setTxt('perfStatFps',fps>0?fps+' FPS':'-- FPS');
 setTxt('perfStatAvgFps',s&&s.estFps>0?s.estFps+' FPS':'-- FPS');
 setTxt('perfStatFrameMs',s?s.avgFrameMs.toFixed(1)+' ms':'-- ms');
 setTxt('perfStatP95Ms',s?s.p95FrameMs.toFixed(1)+' ms':'-- ms');
 const tris=info&&info.render?(info.render.triangles||0):0;
 const calls=info&&info.render?(info.render.calls||0):0;
 setTxt('perfStatTriangles',tris.toLocaleString());
 setTxt('perfStatDrawCalls',String(calls));
 setTxt('perfStatRenderMs',s?s.avgRenderMs.toFixed(2)+' ms':'-- ms');
 setTxt('perfStatShadowMs',s?s.avgShadowMs.toFixed(2)+' ms':'-- ms');
 setTxt('perfStatMspt',ti?ti.mspt.toFixed(2)+' ms ('+ti.measuredBlockTps+' TPS)':'-- ms');
 setTxt('perfStatUploadMs',s?s.avgUploadMs.toFixed(2)+' ms':'-- ms');
 setTxt('perfStatStability',s?s.stabilityPct+'%':'--%');
 setTxt('perfStatChunks',loaded.size+' / '+wantedChunks.size);
 setTxt('perfStatAutoDist',autoRenderDist+' / '+getDevMaxRenderDistance()+' ch (F+1)');
 setTxt('perfStatGreedy',s?s.greedySavingsPct+'% saved':'--');
 setTxt('perfStatGeoTex',info&&info.memory?info.memory.geometries+' / '+info.memory.textures:'--');
 setTxt('perfStatCulled',s?s.frustumCulled+'F · '+s.occlusionCulled+'O':'--');
 const bufW=renderer&&renderer.domElement?renderer.domElement.width:0;
 const bufH=renderer&&renderer.domElement?renderer.domElement.height:0;
 setTxt('perfStatBuffer',bufW&&bufH?`${bufW}×${bufH} (${renderScale.toFixed(2)}×)`:'--');
 const mem=(typeof performance!=='undefined'&&performance.memory)?performance.memory:null;
 setTxt('perfStatMemory',mem?(mem.usedJSHeapSize/1048576).toFixed(1)+' MB':'N/A');
}
function syncSettingsGameInfo(){
 const fpsEl=document.getElementById('settingsInfoFps');
 if(fpsEl)fpsEl.textContent=(fps>0?fps+' FPS':'-- FPS');
 const timeTextEl=document.getElementById('settingsInfoTimeText');
 const timeWrapEl=document.getElementById('settingsInfoTime');
 if(timeTextEl||timeWrapEl){
  const norm=((worldTimeOfDay%1)+1)%1;
  const parts=formatWorldTimeLabel(norm).split(' · ');
  const hhmm=parts[0]||'12:00';
  const phase=parts[1]||'Day';
  if(timeTextEl)timeTextEl.textContent=`${phase} (${hhmm})`;
  if(timeWrapEl)timeWrapEl.classList.toggle('is-night',phase==='Night'||phase==='Dusk');
 }
 if(settingsOpen&&activeSettingsTab==='performance')syncPerfPanelStats();
}
function syncTimeUi(force=false){
 if(!timeOfDayEl&&!timeOfDayValEl)return;
 const norm=((worldTimeOfDay%1)+1)%1;
 const sliderMin=Math.round(norm*1440);
 const rwt=Boolean(settings.realWorldTime);
 if(timeOfDayEl){
  timeOfDayEl.disabled=rwt;
  if(document.activeElement!==timeOfDayEl)timeOfDayEl.value=String(sliderMin);
  syncRangeFill(timeOfDayEl);
 }
 if(!force&&sliderMin===lastTimeUiMin&&!rwt)return;
 lastTimeUiMin=sliderMin;
 if(timeOfDayValEl)timeOfDayValEl.value=formatWorldTimeLabel(norm)+(rwt?' (Real)':'');
 if(settingsOpen)syncSettingsGameInfo();
}
function syncWorldTabUi(){
 const seedEl=document.getElementById('worldDataSeedVal');
 if(seedEl)seedEl.textContent=String(WORLD_SEED);
 const spawnEl=document.getElementById('worldDataSpawnVal');
 if(spawnEl){
  const sy=(typeof groundTopAt==='function'?groundTopAt(0,0):height(0,0)+1);
  spawnEl.textContent=`0 / ${sy.toFixed(1)} / 0`;
 }
 const clkEl=document.getElementById('worldDataRealClockVal');
 if(clkEl)clkEl.textContent=formatRealClockString();
 const posEl=document.getElementById('worldDataPosVal');
 if(posEl)posEl.textContent=`${player.x.toFixed(1)} / ${player.y.toFixed(1)} / ${player.z.toFixed(1)}`;
 const chEl=document.getElementById('worldDataChunksVal');
 if(chEl)chEl.textContent=`${loaded.size} / ${edits.size}`;
 const tkEl=document.getElementById('worldDataTickVal');
 if(tkEl&&typeof getTickInfo==='function'){
  const ti=getTickInfo();
  tkEl.textContent=`${ti.blockTps} TPS (${ti.speed.toFixed(2)}× · MSPT ${ti.mspt.toFixed(1)}ms)`;
 }
}
function evaluateDayNight(t){
 const norm=((t%1)+1)%1;
 let a=DAY_NIGHT_KEYS[0],b=DAY_NIGHT_KEYS[DAY_NIGHT_KEYS.length-1];
 for(let i=0;i<DAY_NIGHT_KEYS.length-1;i++){
  if(norm>=DAY_NIGHT_KEYS[i].t&&norm<=DAY_NIGHT_KEYS[i+1].t){
   a=DAY_NIGHT_KEYS[i];b=DAY_NIGHT_KEYS[i+1];break;
  }
 }
 const span=Math.max(1e-5,b.t-a.t);
 const raw=(norm-a.t)/span;
 const f=raw*raw*(3-2*raw);
 dnSky.lerpColors(a.sky,b.sky,f);
 dnHor.lerpColors(a.hor,b.hor,f);
 dnSun.lerpColors(a.sun,b.sun,f);
 dnHSky.lerpColors(a.hSky,b.hSky,f);
 dnHGnd.lerpColors(a.hGnd,b.hGnd,f);
 dnSunI=a.sunI+(b.sunI-a.sunI)*f;
 dnHemiI=a.hI+(b.hI-a.hI)*f;
 dnShadowFactor=a.sh+(b.sh-a.sh)*f;
 // Daylight factor (1 during day, 0 during night) for ambient/outlines/contact shadow balance.
 dnDaylight=Math.max(0,Math.min(1,(dnHemiI-0.48)/1.32));
 // Smooth cross-isometric sun arc so cliff faces and terraces show vivid 3D relief and crisp cast shadows.
 if(norm<0.515){
  const u=Math.max(0,Math.min(1,norm/0.515));
  const ang=u*Math.PI;
  const sinA=Math.sin(ang),cosA=Math.cos(ang);
  dnDir.set(-sinA*0.56-cosA*0.35,Math.max(0.28,sinA*0.80),cosA*0.72+sinA*0.26).normalize();
 }else{
  const u=Math.max(0,Math.min(1,(norm-0.515)/0.485));
  const ang=u*Math.PI;
  const sinA=Math.sin(ang),cosA=Math.cos(ang);
  dnDir.set(cosA*0.80,Math.max(0.32,sinA*0.86),-(0.28+0.16*sinA)).normalize();
 }
 const sunAngDeg=Number(settings.shadowSunAngle)||0;
 if(sunAngDeg){
  const rad=sunAngDeg*Math.PI/180,cA=Math.cos(rad),sA=Math.sin(rad);
  const ox=dnDir.x,oz=dnDir.z;
  dnDir.x=ox*cA-oz*sA;
  dnDir.z=ox*sA+oz*cA;
  dnDir.normalize();
 }
}
evaluateDayNight(settings.realWorldTime?getRealWorldTimeNorm():worldTimeOfDay);
let smoothPlayerLightAmt=0,smoothLightPosInit=false,smoothSkyBlend=1,lastBgBlend=-1,lastBgTime=-1,lastDayNightPushMs=-1,skyCachePX=NaN,skyCachePY=NaN,skyCachePZ=NaN,skyCacheVer=-1,lightOrgX=NaN,lightOrgY=NaN,lightOrgZ=NaN,lightOrgVer=-1,lastPushDNTime=-1,lastPushSky=-1,lastPushSunI=-1,lastPushHemiI=-1,lastPushPlayerLight=-1;
const smoothLightPos=new THREE.Vector3();
function updateLightingSystem(dt,nowSec){
 const safeDt=Math.min(dt,.05);
 if(settings.realWorldTime){
  worldTimeOfDay=getRealWorldTimeNorm();
  settings.timeOfDay=worldTimeOfDay;
 }else if(settings.dayNightCycle!==false&&gameStarted&&!settingsOpen&&tickSpeed>0){
  dayNightTickAccum+=safeDt*tickSpeed;
  const dnStep=1/DAY_NIGHT_BASE_TPS;
  let dnSteps=0;
  while(dayNightTickAccum>=dnStep&&dnSteps<20){
   dayNightTickAccum-=dnStep;
   worldTimeOfDay=(worldTimeOfDay+dnStep/DAY_CYCLE_SECONDS)%1;
   dnSteps++;
  }
  if(dayNightTickAccum>dnStep*20)dayNightTickAccum=0;
 }
 const dnRate=Math.max(0,Number(settings.dayNightUpdateRate)||0);
 const nowMs=nowSec*1000;
 const shouldPushDayNight=dnRate===0||lastBgTime<0||lastDayNightPushMs<0||(nowMs-lastDayNightPushMs>=dnRate);
 if(shouldPushDayNight){
  lastDayNightPushMs=nowMs;
  evaluateDayNight(worldTimeOfDay);
 }
 if(settingsOpen){syncTimeUi(false);syncWorldTabUi()}
 const pbx=Math.floor(player.x),pby=Math.floor(player.y),pbz=Math.floor(player.z);
 if(pbx!==skyCachePX||pby!==skyCachePY||pbz!==skyCachePZ||worldEditVersion!==skyCacheVer){
  skyCachePX=pbx;skyCachePY=pby;skyCachePZ=pbz;skyCacheVer=worldEditVersion;
  cachedSkyTarget=worldSkyLightAt(pbx,pby,pbz);
 }
 const effectiveSkyTarget=cachedSkyTarget;
 smoothPlayerSky+=(effectiveSkyTarget-smoothPlayerSky)*(1-Math.exp(-5.5*safeDt));
 // Dynamic sky Outdoors & above ground; dark grey (#1e1e1e) void immediately in mining mode or deep cave dark.
 const targetSkyBlend=(!miningMode&&effectiveSkyTarget>=.15)?1:0;
 if(miningMode)smoothSkyBlend=0;
 else smoothSkyBlend+=(targetSkyBlend-smoothSkyBlend)*(1-Math.exp(-5.0*safeDt));
 underwaterCamActive=isCameraUnderwater();
 const wantWaterSide=underwaterCamActive?THREE.DoubleSide:THREE.FrontSide;
 if(waterMat.side!==wantWaterSide)waterMat.side=wantWaterSide;
 const targetUw=underwaterCamActive?1:0;
 smoothUnderwaterBlend+=(targetUw-smoothUnderwaterBlend)*(1-Math.exp(-12*safeDt));
 if(waterUniforms)waterUniforms.uUnderwaterCam.value=smoothUnderwaterBlend;
 if(underwaterTintEl)underwaterTintEl.style.opacity=smoothUnderwaterBlend>0.01?(smoothUnderwaterBlend*0.92).toFixed(3):'0';
 if(smoothUnderwaterBlend>0.005){
  lastUnderwaterRestore=false;
  const uwColor=UNDERWATER_FOG_NIGHT.clone().lerp(UNDERWATER_FOG_BASE,Math.max(0.18,dnDaylight));
  scene.background.lerpColors(VOID_BG_COLOR,dnSky,smoothSkyBlend).lerp(uwColor,smoothUnderwaterBlend*0.92);
  renderer.setClearColor(scene.background,1);
  miningUniforms.uFogColor.value.copy(scene.background);
  miningUniforms.uFogHorizonColor.value.lerpColors(VOID_BG_COLOR,dnHor,smoothSkyBlend).lerp(uwColor,smoothUnderwaterBlend*0.92);
  const scale=Math.max(.5,Math.min(1,(Number(settings.fogCutoffScale)||100)/100));
  const startPct=Math.max(10,Math.min(95,Number(settings.fogStartPercent)||52));
  const {fogStart:normStart,fogEnd:normEnd}=computeAutoFogRange(autoRenderDist,CH,scale,startPct);
  const uwStart=normStart+(1.2-normStart)*smoothUnderwaterBlend;
  const uwEnd=normEnd+(18.0-normEnd)*smoothUnderwaterBlend;
  miningUniforms.uFogStart.value=uwStart;
  miningUniforms.uFogStartSq.value=uwStart*uwStart;
  miningUniforms.uFogEnd.value=uwEnd;
  miningUniforms.uFogInvSpan.value=1/Math.max(uwEnd-uwStart,0.001);
  miningUniforms.uFogEnabled.value=1;
  lastBgBlend=-1;
 }else{
  if(!lastUnderwaterRestore){
   lastUnderwaterRestore=true;
   miningUniforms.uFogEnabled.value=settings.fogEnabled!==false?1:0;
   updateFogRange();
   lastBgBlend=-1;
  }
  if(Math.abs(smoothSkyBlend-lastBgBlend)>.002||(shouldPushDayNight&&Math.abs(worldTimeOfDay-lastBgTime)>.00025)){
   lastBgBlend=smoothSkyBlend;lastBgTime=worldTimeOfDay;
   scene.background.lerpColors(VOID_BG_COLOR,dnSky,smoothSkyBlend);
   renderer.setClearColor(scene.background,1);
   miningUniforms.uFogColor.value.copy(scene.background);
   miningUniforms.uFogHorizonColor.value.lerpColors(VOID_BG_COLOR,dnHor,smoothSkyBlend);
   const fMode=settings.fogColorMode||'auto';
   if(fMode==='warm'){
    miningUniforms.uFogColor.value.lerp(new THREE.Color(0xffe7c2),0.26*smoothSkyBlend);
    miningUniforms.uFogHorizonColor.value.lerp(new THREE.Color(0xffdfa8),0.32*smoothSkyBlend);
   }else if(fMode==='cool'){
    miningUniforms.uFogColor.value.lerp(new THREE.Color(0x9ec8e8),0.26*smoothSkyBlend);
    miningUniforms.uFogHorizonColor.value.lerp(new THREE.Color(0x88b8df),0.32*smoothSkyBlend);
   }else if(fMode==='crisp'){
    miningUniforms.uFogColor.value.lerp(new THREE.Color(0xeef6ff),0.28*smoothSkyBlend);
    miningUniforms.uFogHorizonColor.value.lerp(new THREE.Color(0xf6fbff),0.34*smoothSkyBlend);
   }
  }
 }
 // Synchronize Three.js scene lights (player rig) and terrain ShaderMaterial uniforms from the exact same cycle.
 const useLightCache=settings.lightUniformCache!==false;
 if(!useLightCache||shouldPushDayNight||lastPushDNTime!==worldTimeOfDay||lastPushSky<0){
  lastPushDNTime=worldTimeOfDay;
  const invPi=1/Math.PI;
  sun.position.copy(dnDir).multiplyScalar(100);
  sun.color.copy(dnSun);
  hemiLight.color.copy(dnHSky);
  hemiLight.groundColor.copy(dnHGnd);
  miningUniforms.uSunDir.value.copy(dnDir);
  syncSunHorizUniform();
  syncHalfVecUniform();
  miningUniforms.uSunColor.value.copy(dnSun).multiplyScalar(dnSunI*invPi);
  miningUniforms.uHemiSky.value.copy(dnHSky).multiplyScalar(dnHemiI*invPi);
  miningUniforms.uHemiGround.value.copy(dnHGnd).multiplyScalar(dnHemiI*invPi);
  miningUniforms.uOutlineColor.value.lerpColors(NIGHT_OUTLINE_COLOR,DAY_OUTLINE_COLOR,dnDaylight);
 }
 const nextSunI=dnSunI*smoothPlayerSky;
 const nextHemiI=dnHemiI*smoothPlayerSky;
 if(!useLightCache||Math.abs(nextSunI-lastPushSunI)>1e-4||Math.abs(nextHemiI-lastPushHemiI)>1e-4){
  lastPushSunI=nextSunI;lastPushHemiI=nextHemiI;lastPushSky=smoothPlayerSky;
  sun.intensity=nextSunI;
  hemiLight.intensity=nextHemiI;
 }
 let nextShadowOpacity=(0.18+0.16*dnDaylight)*smoothPlayerSky;
 smoothPlayerLightAmt=0;
 miningUniforms.uPlayerLightIntensity.value=0;
 if(playerModel&&playerModel.setLight&&(!useLightCache||lastPushPlayerLight!==0)){
  lastPushPlayerLight=0;
  playerModel.setLight(0);
 }
 if(Math.abs(nextShadowOpacity-lastShadowOpacity)>.003){
  lastShadowOpacity=nextShadowOpacity;
  shadow.material.opacity=nextShadowOpacity;
 }
}
function blockOverlapsPlayer(x,y,z,placeType=''){
 if(placeType==='torch'||placeType==='water')return false;
 const r=.16,bodyBottom=player.y-1.25,bodyTop=player.y+.25;
 return x<player.x+r&&x+1>player.x-r&&z<player.z+r&&z+1>player.z-r&&y<bodyTop&&y+1>bodyBottom;
}
let spyglassZoomed=false;
function useHeldUtilityItem(def,hitTarget){
 if(!def||!def.action)return false;
 if(def.action==='toggleFly'){
  toggleFly();
  audio.playUiClick();
  showHotbarToast(fly?'Flight: ON':'Flight: OFF');
  return true;
 }
 if(def.action==='advanceTime'){
  applyWorldTimeImmediate((worldTimeOfDay+0.08)%1);
  audio.playUiClick();
  showHotbarToast('Time: '+formatWorldTimeLabel(worldTimeOfDay));
  return true;
 }
 if(def.action==='teleportSpawn'){
  const sy=groundTopAt(0,0)+PLAYER_BOTTOM;
  teleportPlayer(0,sy,0);
  audio.playUiClick();
  showHotbarToast('Returned to Spawn');
  return true;
 }
 if(def.action==='toggleZoom'){
  spyglassZoomed=!spyglassZoomed;
  const baseFov=Math.max(5,Math.min(115,Number(settings.cameraFov)||55));
  isoCamera.fov=spyglassZoomed?Math.max(12,Math.round(baseFov*0.42)):baseFov;
  isoCamera.updateProjectionMatrix();
  audio.playUiClick();
  showHotbarToast(spyglassZoomed?'Spyglass Zoom: ON':'Spyglass Zoom: OFF');
  return true;
 }
 if(def.action==='placeWater'&&hitTarget&&isHitVisibleInWorld(hitTarget)){
  const p=hitTarget.point,n=hitTarget.face.normal;
  const x=Math.floor(p.x+n.x*.501),y=Math.floor(p.y+n.y*.501),z=Math.floor(p.z+n.z*.501);
  const existing=block(x,y,z);
  if(y>=MIN_Y&&y<=MAX&&(existing===null||existing==='water'||existing==='torch')&&waterSystem){
   waterSystem.placeSource(x,y,z);
   waterMeshDirty=true;
   audio.playPlace('water');
   if((settings.gameMode||'creative')==='survival'){
    const cur=inventorySlots[selectedHotbarSlot];
    if(cur&&cur.id==='water_bucket'){
     inventorySlots[selectedHotbarSlot]={id:'empty_bucket',count:1};
     persistInventorySlots();
     renderHotbar();
     if(inventoryOpen)renderInventorySlots();
    }
   }
   refreshTarget();
   if(playerModel)playerModel.triggerSwing();
   return true;
  }
 }
  if(def.action==='emptyBucket'&&hitTarget&&hitTarget.isWaterSource&&hitTarget.waterVoxel){
   const [wx,wy,wz]=hitTarget.waterVoxel;
   const isDynSrc=Boolean(waterSystem&&waterSystem.isSource(wx,wy,wz));
   const isStatSrc=!isDynSrc&&!isStaticWaterVoided(wx,wy,wz)&&Boolean(staticWaterAt(wx,wy,wz));
   if(isDynSrc||isStatSrc){
    if(isDynSrc){
     waterSystem.removeWater(wx,wy,wz);
     waterMeshDirty=true;
    }else{
     addStaticWaterVoid(wx,wy,wz);
     rebuildAt(wx,wz);
    }
   audio.playBreak('water');
   if((settings.gameMode||'creative')==='survival'){
    const cur=inventorySlots[selectedHotbarSlot];
    if(cur&&cur.id==='empty_bucket'){
     inventorySlots[selectedHotbarSlot]={id:'water_bucket',count:1};
     persistInventorySlots();
     renderHotbar();
     if(inventoryOpen)renderInventorySlots();
    }
   }
   refreshTarget();
   if(playerModel)playerModel.triggerSwing();
   return true;
  }
 }
 return false;
}
function pickBlockFromWorld(){
 if((settings.gameMode||'creative')!=='creative')return;
 refreshTarget();if(!selected||!isHitVisibleInWorld(selected))return;
 const p=selected.point,n=selected.face.normal;
 const x=Math.floor(p.x-n.x*.001),y=Math.floor(p.y-n.y*.001),z=Math.floor(p.z-n.z*.001);
 const bType=block(x,y,z);
 if(!bType||!ITEM_MAP.has(bType))return;
 const existingIdx=inventorySlots.slice(0,9).findIndex(s=>s&&s.id===bType);
 if(existingIdx>=0){
  selectHotbarSlot(existingIdx,true);
  return;
 }
 inventorySlots[selectedHotbarSlot]={id:bType,count:getItemDef(bType)?.maxStack||64};
 persistInventorySlots();
 renderHotbar();
 renderInventorySlots();
 audio.playUiClick();
 showHotbarToast(getItemDef(bType)?.name||bType);
}
function edit(place){
 if(playerDead)return;
 refreshTarget();
 if(place){
  const held=getSelectedHotbarStack();
  if(!held)return;
  const food=getFoodStats(held.id);
  if(food&&(settings.gameMode||'creative')==='survival'){
   const res=eatFoodState({hp:survivalHp,hunger:survivalHunger,saturation:survivalSat},held.id);
   if(res.consumed){
    survivalHunger=res.hunger;
    survivalSat=res.saturation;
    consumeHotbarSlot(selectedHotbarSlot,1);
    audio.playUiClick();
    renderSurvivalBars(true);
    if(playerModel)playerModel.triggerSwing();
    showHotbarToast(`Ate ${food.name} (+${food.hunger} Hunger)`);
   }else{
    showHotbarToast('Hunger is full');
   }
   return;
  }
  const def=getItemDef(held.id);
  if(def&&def.action){
   useHeldUtilityItem(def,selected);
   return;
  }
  if(!isBlockItem(held.id))return;
  if(!selected||!isHitVisibleInWorld(selected))return;
  const p=selected.point,n=selected.face.normal;
  const x=Math.floor(p.x+n.x*.501),y=Math.floor(p.y+n.y*.501),z=Math.floor(p.z+n.z*.501);
  if(y<MIN_Y||y>MAX)return;
  const curBlock=block(x,y,z);
  if((curBlock!==null&&(curBlock!=='water'||held.id==='torch'))||blockOverlapsPlayer(x,y,z,held.id))return;
  const placeType=held.id;
  setBlockEdit(x,y,z,placeType);
  if(waterSystem)waterSystem.notifyBlockChange(x,y,z);
  audio.playPlace(placeType);
  if((settings.gameMode||'creative')==='survival'){
   consumeHotbarSlot(selectedHotbarSlot,1);
  }
  refreshEditedColumnTop(x,z);
  shadowColumnX=NaN;
  rebuildAt(x,z);
  cachedOccludeKey='';cachedTransMeshKey='';
  updateCameraOcclusion();
  refreshTarget();
  if(playerModel)playerModel.triggerSwing();
  if(gpCursorConnected)triggerGpRumble(22,.12,.04);
  return;
 }
 if(!selected||selected.isWaterSource||!isHitVisibleInWorld(selected))return;
 const p=selected.point,n=selected.face.normal;
 const x=Math.floor(p.x-n.x*.001),y=Math.floor(p.y-n.y*.001),z=Math.floor(p.z-n.z*.001);
 if(y<=MIN_Y||y>MAX)return;
 const prevType=block(x,y,z);
 if(prevType===null||prevType==='water')return;
 setBlockEdit(x,y,z,null);
 if(waterSystem)waterSystem.notifyBlockChange(x,y,z);
 wakeLocalStaticWaterNeighbors(x,y,z);
 spawnBreakParticles(x,y,z,prevType);
 audio.playBreak(prevType);
 if((settings.gameMode||'creative')==='survival'){
  giveItemToInventory(prevType,1);
 }
 refreshEditedColumnTop(x,z);
 shadowColumnX=NaN;
 rebuildAt(x,z);
 cachedOccludeKey='';cachedTransMeshKey='';
 updateCameraOcclusion();
 refreshTarget();
 if(playerModel)playerModel.triggerSwing();
 if(gpCursorConnected)triggerGpRumble(32,.22,.10);
}
let gameStarted=false,gameReady=false,isMiningHeld=false,isTouchMiningHeld=false,nextHoldMineAt=0;
const playButton=document.querySelector('#play'),loadStatus=document.querySelector('#loadStatus');
function syncOrientationState(){
 document.body.classList.toggle('force-landscape',isForceLandscape());
 invalidateCanvasRect();
}
async function tryLockLandscape(){
 try{
  if(screen.orientation&&typeof screen.orientation.lock==='function'){
   await screen.orientation.lock('landscape').catch(()=>{});
  }
 }catch{}
 syncOrientationState();
}
syncOrientationState();
tryLockLandscape();
addEventListener('orientationchange',()=>{setTimeout(()=>{syncOrientationState();applyFov();applyResolution();if(inventoryOpen)resizeInvPreview();if(pauseMenuOpen)resizePausePreview()},80);tryLockLandscape()});
document.addEventListener('fullscreenchange',()=>{if(document.fullscreenElement)tryLockLandscape();syncOrientationState()});
document.addEventListener('pointerdown',()=>{tryLockLandscape()},{once:true,passive:true});
playButton.onclick=()=>{if(!gameReady)return;audio.unlock();audio.playUiClick();tryLockLandscape();gameStarted=true;pauseMenuOpen=false;document.body.classList.remove('pause-open');const pm=document.getElementById('pauseMenu');if(pm)pm.hidden=true;document.querySelector('#start').style.display='none';document.body.classList.add('game-active');const cr=document.querySelector('#cross');if(cr){cr.style.left=(getViewWidth()/2)+'px';cr.style.top=(getViewHeight()/2)+'px'}syncCrosshairVisibility();renderSurvivalBars(true)};
const panel=document.querySelector('#settings');
const settingsPanelEl=panel?panel.querySelector('.settings-panel'):null;
if(panel){
 panel.addEventListener('pointerdown',e=>{
  if(e.target===panel&&settingsOpen){audio.playUiClick();stopListeningBind();closeSettings()}
 });
}
let lastJumpTapAt=0;
function syncAllRuntimeSystems(){
 if(typeof applyGraphicsQuality==='function')applyGraphicsQuality(settings.graphicsQuality);
 if(typeof applyResolution==='function')applyResolution();
 if(typeof applyShadowSettings==='function')applyShadowSettings();
 if(typeof applyShadowsEnabled==='function')applyShadowsEnabled(settings.shadowsEnabled!==false);
 if(typeof applySmoothLighting==='function')applySmoothLighting(settings.smoothLighting!==false);
 if(typeof applyAutoTransparency==='function')applyAutoTransparency(settings.autoBlockTransparency!==false);
 if(typeof applyUiDisplaySettings==='function')applyUiDisplaySettings();
 if(typeof applySelectionStyle==='function')applySelectionStyle();
 if(typeof updateSelectionThickness==='function')updateSelectionThickness();
 if(typeof applyOptimizationUniforms==='function')applyOptimizationUniforms();
 if(typeof applyShadowCircleDetail==='function')applyShadowCircleDetail();
 if(typeof updateAllChunkOutlineVisibility==='function')updateAllChunkOutlineVisibility();
 if(typeof applyLanguage==='function')applyLanguage(settings.language||'en');
 if(typeof applyMaxFps==='function')applyMaxFps(settings.maxFps);
 if(typeof applyFogOrFovSync==='function')applyFogOrFovSync();
 if(typeof syncGameModeUi==='function')syncGameModeUi();
 if(crossEl)crossEl.classList.toggle('inverted',Boolean(settings.invertCursor));
 if(virtualKeyboard)virtualKeyboard.applySettings();
 if(typeof syncNativeKeyboardMode==='function')syncNativeKeyboardMode();
 if(typeof audio!=='undefined'&&audio.updateAmbient)audio.updateAmbient(smoothPlayerSky);
 miningUniforms.uBrightness.value=Math.max(.5,Math.min(1.5,(Number(settings.brightness)??100)/100));
 miningUniforms.uShadowOpacity.value=Math.max(0,Math.min(1,(Number(settings.shadowOpacity)??55)/100));
 miningUniforms.uFogEnabled.value=settings.fogEnabled!==false?1:0;
 miningUniforms.uOutlineWidth.value=Number(settings.outlineWidth)??0.08;
 nextFrameDeadline=0;
 if(typeof scheduleNextFrame==='function')scheduleNextFrame();
}
let pauseMenuOpen=false,settingsReturnToPause=false;
let pauseRenderer=null,pauseScene=null,pauseCamera=null,pauseModel=null,pauseModelLoading=false;
let pauseRotYaw=0.28,pauseRotTargetYaw=0.28,pauseDragging=false,pauseDragLastX=0;
const pauseMenuEl=document.getElementById('pauseMenu');
const pauseMainActionsEl=document.getElementById('pauseMainActions');
const pauseSkinPanelEl=document.getElementById('pauseSkinPanel');
const skinClassicBtnEl=document.getElementById('skinClassicBtn');
const skinUploadBtnEl=document.getElementById('skinUploadBtn');
const skinFileInputEl=document.getElementById('skinFileInput');
const pauseSkinStatusEl=document.getElementById('pauseSkinStatus');
const pausePlayerStageEl=document.getElementById('pausePlayerStage');
const pausePlayerCanvasEl=document.getElementById('pausePlayerCanvas');
const pausePlayerNameEl=document.getElementById('pausePlayerName');
const pausePlayerModeEl=document.getElementById('pausePlayerMode');

let survivalHp=SURVIVAL_MAX_HP,survivalHunger=SURVIVAL_MAX_HUNGER,survivalSat=5;
let survivalExhaustion=0,survivalRegenTimer=0,survivalStarveTimer=0;
let playerDead=false,survivalFallStartY=NaN,survivalWasAirborne=false,survivalJumpedThisStep=false;
let lastRenderedHp=-1,lastRenderedHunger=-1;
const survivalBarsEl=document.getElementById('survivalBars');
const deathScreenEl=document.getElementById('deathScreen');
const deathReasonEl=document.getElementById('deathReasonText');
const respawnBtnEl=document.getElementById('respawnBtn');
let survivalHeartEls=[],survivalHungerEls=[];

function syncCrosshairVisibility(){
 const el=(typeof crossEl!=='undefined'&&crossEl)?crossEl:document.querySelector('#cross');
 if(!el)return;
 const visible=Boolean(gameStarted&&!settingsOpen&&!inventoryOpen&&!pauseMenuOpen&&!playerDead);
 el.style.display=visible?'block':'none';
}

function initSurvivalBars(){
 if(!survivalBarsEl||survivalHeartEls.length)return;
 const heartRow=document.createElement('div');
 heartRow.className='vital-row vital-row--hearts';
 heartRow.setAttribute('aria-label','Health');
 const hungerRow=document.createElement('div');
 hungerRow.className='vital-row vital-row--hunger';
 hungerRow.setAttribute('aria-label','Hunger');
 const heartSvg='<svg viewBox="0 0 18 18" aria-hidden="true"><path class="v-bg" d="M3 3h4v2h4V3h4v2h2v5l-8 7-8-7V5h2z"/><path class="v-fill" d="M3 4h3v2h3v9.8L2 9.6V5h1z"/><path class="v-fill v-fill-right" d="M12 4h3v1h1v4.6l-7 6.2V6h3z"/><rect class="v-hi" x="3.5" y="5.5" width="2" height="2"/><rect class="v-hi v-hi-right" x="12.5" y="5.5" width="1.5" height="1.5"/></svg>';
 const hungerSvg='<svg viewBox="0 0 18 18" aria-hidden="true"><path class="v-bg" d="M7 2h6l3 3v5l-4 4-3-1-3 3-3-3 3-3-1-3z"/><path class="v-bone" d="M2.5 14l2.5-2.5 1.5 1.5L4 15.5z"/><path class="v-fill" d="M6.5 6.5L10 3v8.5l-2.5 1-2-2z"/><path class="v-fill v-fill-right" d="M10 3h2.8L15 5.2v4.3l-3.5 3.5-1.5-.5z"/><rect class="v-hi" x="8" y="4.5" width="1.5" height="1.5"/><rect class="v-hi v-hi-right" x="11" y="4.5" width="1.5" height="1.5"/></svg>';
 for(let i=0;i<10;i++){
  const hIcon=document.createElement('span');
  hIcon.className='vital-icon is-heart is-full';
  hIcon.innerHTML=heartSvg;
  heartRow.appendChild(hIcon);
  survivalHeartEls.push(hIcon);
  const fIcon=document.createElement('span');
  fIcon.className='vital-icon is-hunger is-full';
  fIcon.innerHTML=hungerSvg;
  hungerRow.appendChild(fIcon);
  survivalHungerEls.push(fIcon);
 }
 survivalBarsEl.innerHTML='';
 survivalBarsEl.appendChild(heartRow);
 survivalBarsEl.appendChild(hungerRow);
}

function renderSurvivalBars(force=false){
 if(!survivalBarsEl)return;
 if(!survivalHeartEls.length)initSurvivalBars();
 const hpInt=Math.max(0,Math.min(SURVIVAL_MAX_HP,Math.round(survivalHp)));
 const hungerInt=Math.max(0,Math.min(SURVIVAL_MAX_HUNGER,Math.round(survivalHunger)));
 if(!force&&hpInt===lastRenderedHp&&hungerInt===lastRenderedHunger)return;
 lastRenderedHp=hpInt;
 lastRenderedHunger=hungerInt;
 const hStates=getVitalIconStates(hpInt,SURVIVAL_MAX_HP);
 const fStates=getVitalIconStates(hungerInt,SURVIVAL_MAX_HUNGER);
 for(let i=0;i<10;i++){
  const hel=survivalHeartEls[i];
  const hs=hStates[i];
  if(hel){
   hel.classList.toggle('is-full',hs==='full');
   hel.classList.toggle('is-half',hs==='half');
   hel.classList.toggle('is-empty',hs==='empty');
  }
  const fel=survivalHungerEls[9-i];
  const fs=fStates[i];
  if(fel){
   fel.classList.toggle('is-full',fs==='full');
   fel.classList.toggle('is-half',fs==='half');
   fel.classList.toggle('is-empty',fs==='empty');
  }
 }
}

function triggerPlayerDeath(reason='Fell from a high place'){
 if(playerDead)return;
 playerDead=true;
 survivalHp=0;
 survivalWasAirborne=false;
 survivalFallStartY=NaN;
 isMiningHeld=false;
 isTouchMiningHeld=false;
 gpMoveX=0;gpMoveY=0;gpJumpHeld=false;gpDownHeld=false;gpMineHeld=false;gpPlaceHeld=false;
 if(touchControls)touchControls.cancelAll();
 if(inventoryOpen)setInventoryOpen(false);
 if(pauseMenuOpen)setPauseMenuOpen(false);
 if(settingsOpen)setSettingsOverlayVisible(false);
 if(chatSystem&&chatSystem.isOpen())chatSystem.close();
 if(virtualKeyboard&&virtualKeyboard.isOpen())virtualKeyboard.close();
 renderSurvivalBars(true);
 if(deathReasonEl)deathReasonEl.textContent=reason||'You died';
 if(deathScreenEl)deathScreenEl.hidden=false;
 document.body.classList.add('death-open');
 syncCrosshairVisibility();
}

function respawnFromDeath(){
 playerDead=false;
 survivalHp=SURVIVAL_MAX_HP;
 survivalHunger=SURVIVAL_MAX_HUNGER;
 survivalSat=5;
 survivalExhaustion=0;
 survivalRegenTimer=0;
 survivalStarveTimer=0;
 survivalWasAirborne=false;
 survivalFallStartY=NaN;
 survivalJumpedThisStep=false;
 if(fly)disableFly();
 const sy=(typeof groundTopAt==='function'?groundTopAt(0,0):height(0,0)+1)+PLAYER_BOTTOM;
 teleportPlayer(0,sy,0);
 if(deathScreenEl)deathScreenEl.hidden=true;
 document.body.classList.remove('death-open');
 renderSurvivalBars(true);
 syncCrosshairVisibility();
 showHotbarToast('Respawned');
}
if(respawnBtnEl){
 respawnBtnEl.addEventListener('click',()=>{
  audio.playUiClick();
  respawnFromDeath();
 });
}

function setSkinStatus(msg,isError=false){
 if(!pauseSkinStatusEl)return;
 pauseSkinStatusEl.textContent=msg||'';
 pauseSkinStatusEl.classList.toggle('is-error',Boolean(isError));
}
function syncSkinSelectionUi(){
 const isCustom=settings.playerSkin==='custom'&&Boolean(settings.customSkinDataUrl);
 if(skinClassicBtnEl)skinClassicBtnEl.classList.toggle('is-selected',!isCustom);
 if(skinUploadBtnEl)skinUploadBtnEl.classList.toggle('is-selected',isCustom);
}
function applyPlayerSkin(skinId,customDataUrl=settings.customSkinDataUrl){
 const useCustom=skinId==='custom'&&Boolean(customDataUrl);
 const resolved=useCustom?'custom':'classic';
 const texData=useCustom?customDataUrl:null;
 settings.playerSkin=resolved;
 if(useCustom)settings.customSkinDataUrl=customDataUrl;
 if(playerModel&&playerModel.setSkin)playerModel.setSkin(resolved,texData);
 if(invModel&&invModel.setSkin)invModel.setSkin(resolved,texData);
 if(pauseModel&&pauseModel.setSkin)pauseModel.setSkin(resolved,texData);
 syncSkinSelectionUi();
 saveSettings();
}
function ensurePausePreview(){
 if(!pausePlayerCanvasEl||!pausePlayerStageEl)return;
 if(!pauseRenderer){
  try{
   pauseRenderer=new THREE.WebGLRenderer({canvas:pausePlayerCanvasEl,alpha:true,antialias:false,powerPreference:'default'});
   pauseRenderer.outputColorSpace=THREE.SRGBColorSpace;
   pauseRenderer.setClearColor(0x000000,0);
   pauseScene=new THREE.Scene();
   pauseCamera=new THREE.PerspectiveCamera(30,0.72,0.1,20);
   pauseCamera.position.set(0,0.88,3.25);
   pauseCamera.lookAt(0,0.74,0);
   const hemi=new THREE.HemisphereLight(0xf6f9ff,0x495366,1.25);
   const key=new THREE.DirectionalLight(0xffffff,1.18);
   key.position.set(2.2,3.4,4.2);
   const rim=new THREE.DirectionalLight(0xb9d0f2,0.5);
   rim.position.set(-2.5,1.8,-2.8);
   pauseScene.add(hemi,key,rim);
  }catch(err){
   console.warn('Could not initialize pause player preview:',err);
   pauseRenderer=null;
   return;
  }
 }
 if(!pauseModel&&!pauseModelLoading){
  pauseModelLoading=true;
  loadPlayerModel().then(m=>{
   pauseModel=m;
   if(m.setSkin)m.setSkin(settings.playerSkin||'classic',settings.customSkinDataUrl||null);
   pauseModel.group.position.set(0,0,0);
   pauseModel.group.rotation.set(0,pauseRotYaw,0);
   if(pauseScene)pauseScene.add(pauseModel.group);
   pauseModelLoading=false;
  }).catch(err=>{
   console.warn('Could not load pause player model:',err);
   pauseModelLoading=false;
  });
 }else if(pauseModel&&pauseModel.setSkin){
  pauseModel.setSkin(settings.playerSkin||'classic',settings.customSkinDataUrl||null);
 }
 resizePausePreview();
}
function resizePausePreview(){
 if(!pauseRenderer||!pauseCamera||!pausePlayerStageEl)return;
 const rect=pausePlayerStageEl.getBoundingClientRect();
 const fl=window.innerHeight>window.innerWidth;
 const w=Math.max(60,Math.round(pausePlayerStageEl.clientWidth||(fl?rect.height:rect.width)||180));
 const h=Math.max(80,Math.round(pausePlayerStageEl.clientHeight||(fl?rect.width:rect.height)||240));
 const dpr=Math.min(2,window.devicePixelRatio||1);
 pauseRenderer.setPixelRatio(dpr);
 pauseRenderer.setSize(w,h,false);
 pauseCamera.aspect=w/h;
 pauseCamera.updateProjectionMatrix();
}
function renderPausePreview(dt){
 if(!pauseMenuOpen||!pauseRenderer||!pauseScene||!pauseCamera)return;
 const safeDt=Math.min(Math.max(dt,0),0.05);
 if(!pauseDragging)pauseRotTargetYaw+=safeDt*0.28;
 pauseRotYaw+=(pauseRotTargetYaw-pauseRotYaw)*(1-Math.exp(-10*safeDt));
 if(pauseModel){
  pauseModel.group.rotation.y=pauseRotYaw;
  pauseModel.update(safeDt,0,true,false,false,false);
 }
 pauseRenderer.render(pauseScene,pauseCamera);
}
function setPauseMenuOpen(next){
 const willOpen=Boolean(next);
 if(willOpen&&!gameStarted)return;
 if(willOpen===pauseMenuOpen)return;
 pauseMenuOpen=willOpen;
 isMiningHeld=false;
 isTouchMiningHeld=false;
 lastJumpTapAt=0;
 pauseDragging=false;
 if(touchControls)touchControls.cancelAll();
 if(willOpen){
  if(inventoryOpen)setInventoryOpen(false);
  if(settingsOpen)setSettingsOverlayVisible(false);
  if(chatSystem&&chatSystem.isOpen())chatSystem.close();
  if(virtualKeyboard&&virtualKeyboard.isOpen())virtualKeyboard.close();
  if(pauseMainActionsEl)pauseMainActionsEl.hidden=false;
  if(pauseSkinPanelEl)pauseSkinPanelEl.hidden=true;
  if(pausePlayerNameEl)pausePlayerNameEl.textContent=settings.playerName||'Explorer';
  if(pausePlayerModeEl)pausePlayerModeEl.textContent=(settings.gameMode==='survival'?'Survival':'Creative');
  syncSkinSelectionUi();
  setSkinStatus('');
  if(pauseMenuEl)pauseMenuEl.hidden=false;
  document.body.classList.add('pause-open');
  requestAnimationFrame(()=>{if(pauseMenuOpen)ensurePausePreview()});
 }else{
  if(pauseMenuEl)pauseMenuEl.hidden=true;
  document.body.classList.remove('pause-open');
 }
 syncCrosshairVisibility();
}
function togglePauseMenu(){
 if(playerDead)return;
 setPauseMenuOpen(!pauseMenuOpen);
}
function saveAndQuitToTitle(){
 saveWorldToStorage(true);
 saveSettings(true);
 pauseMenuOpen=false;
 settingsReturnToPause=false;
 if(pauseMenuEl)pauseMenuEl.hidden=true;
 document.body.classList.remove('pause-open','game-active');
 gameStarted=false;
 syncCrosshairVisibility();
 const startEl=document.getElementById('start');
 if(startEl)startEl.style.display='grid';
 if(loadStatus)loadStatus.textContent='World saved';
 if(playButton){playButton.disabled=false;playButton.textContent='RESUME WORLD'}
}
if(pausePlayerStageEl){
 pausePlayerStageEl.addEventListener('pointerdown',e=>{
  e.preventDefault();
  e.stopPropagation();
  pauseDragging=true;
  pauseDragLastX=toViewCoords(e.clientX,e.clientY)[0];
  try{pausePlayerStageEl.setPointerCapture(e.pointerId)}catch{}
 });
 pausePlayerStageEl.addEventListener('pointermove',e=>{
  if(!pauseDragging)return;
  const x=toViewCoords(e.clientX,e.clientY)[0];
  pauseRotTargetYaw+=(x-pauseDragLastX)*0.014;
  pauseDragLastX=x;
 });
 const endPauseDrag=()=>{pauseDragging=false};
 pausePlayerStageEl.addEventListener('pointerup',endPauseDrag);
 pausePlayerStageEl.addEventListener('pointercancel',endPauseDrag);
}
const pauseResumeBtn=document.getElementById('pauseResumeBtn');
if(pauseResumeBtn)pauseResumeBtn.onclick=()=>{audio.playUiClick();setPauseMenuOpen(false)};
const pauseSettingsBtn=document.getElementById('pauseSettingsBtn');
if(pauseSettingsBtn)pauseSettingsBtn.onclick=()=>{
 audio.playUiClick();
 settingsReturnToPause=true;
 setPauseMenuOpen(false);
 openSettingsSession();
};
const pauseSkinBtn=document.getElementById('pauseSkinBtn');
if(pauseSkinBtn)pauseSkinBtn.onclick=()=>{
 audio.playUiClick();
 if(pauseMainActionsEl)pauseMainActionsEl.hidden=true;
 if(pauseSkinPanelEl)pauseSkinPanelEl.hidden=false;
 syncSkinSelectionUi();
 setSkinStatus(settings.playerSkin==='custom'&&settings.customSkinDataUrl?'Custom skin active':'Classic skin active');
};
const pauseSkinBackBtn=document.getElementById('pauseSkinBackBtn');
if(pauseSkinBackBtn)pauseSkinBackBtn.onclick=()=>{
 audio.playUiClick();
 if(pauseSkinPanelEl)pauseSkinPanelEl.hidden=true;
 if(pauseMainActionsEl)pauseMainActionsEl.hidden=false;
};
if(skinClassicBtnEl){
 skinClassicBtnEl.addEventListener('click',()=>{
  audio.playUiClick();
  applyPlayerSkin('classic');
  setSkinStatus('Classic skin applied');
  if(pauseModel&&pauseModel.triggerSwing)pauseModel.triggerSwing();
 });
}
if(skinUploadBtnEl&&skinFileInputEl){
 skinUploadBtnEl.addEventListener('click',()=>{
  audio.playUiClick();
  skinFileInputEl.click();
 });
 skinFileInputEl.addEventListener('change',async()=>{
  const file=skinFileInputEl.files&&skinFileInputEl.files[0];
  skinFileInputEl.value='';
  if(!file)return;
  try{
   setSkinStatus('Loading skin…');
   const dataUrl=await normalizeSkinFileToDataUrl(file);
   applyPlayerSkin('custom',dataUrl);
   setSkinStatus('Custom skin applied!');
   if(pauseModel&&pauseModel.triggerSwing)pauseModel.triggerSwing();
  }catch(err){
   setSkinStatus(err&&err.message?err.message:'Invalid skin PNG image.',true);
  }
 });
}
const pauseQuitBtn=document.getElementById('pauseQuitBtn');
if(pauseQuitBtn)pauseQuitBtn.onclick=()=>{
 audio.playUiClick();
 saveAndQuitToTitle();
};
function setSettingsOverlayVisible(open){
 settingsOpen=open;
 isMiningHeld=false;
 isTouchMiningHeld=false;
 lastJumpTapAt=0;
 if(touchControls){
  if(open&&touchControls.isEditingLayout())touchControls.closeLayoutEditor(false);
  touchControls.cancelAll();
 }
 if(virtualKeyboard&&virtualKeyboard.isOpen())virtualKeyboard.close();
 if(settingsOpen&&inventoryOpen)setInventoryOpen(false);
 if(settingsOpen&&pauseMenuOpen){pauseMenuOpen=false;if(pauseMenuEl)pauseMenuEl.hidden=true;document.body.classList.remove('pause-open')}
 if(settingsOpen&&chatSystem)chatSystem.close();
 document.body.classList.toggle('settings-open',settingsOpen);
 panel.classList.toggle('open',settingsOpen);
 syncCrosshairVisibility();
 if(!settingsOpen){
  if(typeof customDropdowns!=='undefined')customDropdowns.close();
  hideGpCursor();
 }else{
  syncTimeUi(true);
  syncWorldTabUi();
  syncSettingsGameInfo();
  document.querySelectorAll('#settings input[type="range"]').forEach(syncRangeFill);
  drawCursorCurveGraph();
  if(gpCursorConnected)showGpCursorAtPanelCenter();
 }
}
function openSettingsSession(){
 if(settingsOpen)return;
 setSettingsDraftMode(false);
 setSettingsOverlayVisible(true);
 syncFullscreenSwitch();
 if(typeof clearSettingsSearch==='function')clearSettingsSearch();
}
function closeSettings(){
 stopListeningBind();
 if(!settingsOpen)return;
 setSettingsDraftMode(false);
 saveSettings(true);
 setSettingsOverlayVisible(false);
 if(settingsReturnToPause&&gameStarted){
  settingsReturnToPause=false;
  setPauseMenuOpen(true);
 }
}
function toggleSettings(){
 if(settingsOpen)closeSettings();
 else openSettingsSession();
}
function enableFly(){fly=true;vy=0;grounded=false;survivalWasAirborne=false;survivalFallStartY=NaN;if(touchControls)touchControls.syncActionVisuals()}
function disableFly(){fly=false;vy=0;if(touchControls)touchControls.syncActionVisuals()}
function toggleFly(){if(fly)disableFly();else enableFly()}
function handleJumpTap(now){
 if(lastJumpTapAt&&now-lastJumpTapAt<=340){
  lastJumpTapAt=0;
  toggleFly();
  return;
 }
 lastJumpTapAt=now;
}
const hudEl=document.getElementById('hud');
function keyCodeLabel(code){
 if(!code)return '—';
 if(code==='Mouse0')return 'Left Click';
 if(code==='Mouse1')return 'Middle Click';
 if(code==='Mouse2')return 'Right Click';
 if(code==='Space')return 'Space';
 if(code==='ShiftLeft')return 'L Shift';
 if(code==='ShiftRight')return 'R Shift';
 if(code==='ControlLeft')return 'L Ctrl';
 if(code==='ControlRight')return 'R Ctrl';
 if(code==='AltLeft')return 'L Alt';
 if(code==='AltRight')return 'R Alt';
 if(code==='Tab')return 'Tab';
 if(code==='CapsLock')return 'Caps Lock';
 if(code==='Slash')return '/';
 if(code.startsWith('Key'))return code.slice(3);
 if(code.startsWith('Digit'))return code.slice(5);
 if(code.startsWith('Numpad'))return 'Num '+code.slice(6);
 if(code.startsWith('Arrow'))return code.slice(5)+' Arrow';
 return code;
}
function gpButtonLabel(idx,action=''){
 if(idx<0){
  if(action==='toggleFly')return 'Unbound (2× B)';
  return 'Unbound';
 }
 const map={0:'A',1:'B',2:'X',3:'Y',4:'L1 / LB',5:'R1 / RB',6:'L2 / LT',7:'R2 / RT',8:'Select / View',9:'Start / Menu',10:'L3',11:'R3',12:'D-Up',13:'D-Down',14:'D-Left',15:'D-Right'};
 return map[idx]??('Btn '+idx);
}
let listeningBind=null,gpListenWaitRelease=false;
function stopListeningBind(){
 if(!listeningBind)return;
 listeningBind.btn.classList.remove('listening');
 listeningBind=null;
 gpListenWaitRelease=false;
 refreshKeybindLabels();
}
function refreshKeybindLabels(){
 document.querySelectorAll('[data-kb-bind]').forEach(btn=>{
  const action=btn.dataset.kbBind;
  if(listeningBind&&listeningBind.type==='kb'&&listeningBind.action===action){
   btn.textContent='Press key / click…';
   btn.classList.add('listening');
  }else{
   btn.classList.remove('listening');
   btn.textContent=keyCodeLabel((settings.keybinds&&settings.keybinds[action])||DEFAULT_KEYBINDS[action]);
  }
 });
 document.querySelectorAll('[data-gp-bind]').forEach(btn=>{
  const action=btn.dataset.gpBind;
  if(listeningBind&&listeningBind.type==='gp'&&listeningBind.action===action){
   btn.textContent='Press button…';
   btn.classList.add('listening');
  }else{
   btn.classList.remove('listening');
   const val=(settings.controllerBinds&&typeof settings.controllerBinds[action]==='number')?settings.controllerBinds[action]:DEFAULT_CONTROLLER_BINDS[action];
   btn.textContent=gpButtonLabel(val,action);
  }
 });
}
function assignKeybind(action,newCode){
 const binds=settings.keybinds||(settings.keybinds={...DEFAULT_KEYBINDS});
 const prev=binds[action];
 if(prev===newCode)return;
 for(const k of Object.keys(binds)){
  if(k!==action&&binds[k]===newCode){binds[k]=prev;break}
 }
 binds[action]=newCode;
 saveSettings();
}
function assignControllerBind(action,newBtn){
 const binds=settings.controllerBinds||(settings.controllerBinds={...DEFAULT_CONTROLLER_BINDS});
 const prev=binds[action];
 if(prev===newBtn)return;
 for(const k of Object.keys(binds)){
  if(k!==action&&binds[k]===newBtn){binds[k]=prev;break}
 }
 binds[action]=newBtn;
 saveSettings();
}
function updateFovLive(delta){
 const next=Math.max(5,Math.min(115,Math.round(Number(settings.cameraFov||55)+delta)));
 if(next===settings.cameraFov)return;
 settings.cameraFov=next;
 const fovEl=document.getElementById('cameraFov'),fovOut=document.getElementById('cameraFovVal');
 if(fovEl){fovEl.value=String(next);syncRangeFill(fovEl)}
 if(fovOut)fovOut.value=next+'°';
 applyFov();
 updateChunks(performance.now(),true);
 saveSettings();
}
const DEFAULT_CURVE_POINTS=[{x:0.25,y:0.14},{x:0.50,y:0.44},{x:0.75,y:0.78}];
let gpCursorConnected=false,physicalKeyboardDetected=false,playerNameInputEl=null,virtualKeyboard=null,chatSystem=null;
let gpRightStickLiveMag=0,cursorCurveCanvasEl=null,curvePointsReadoutEl=null,curveDragIdx=-1;

// ===== Simulation Tick Architecture (Default: 20 TPS Blocks / 60 TPS Physics / 1 TPS Day-Night; Max: 1000 TPS) =====
const PHYSICS_BASE_TPS=60;
const BLOCK_UPDATE_BASE_TPS=20;
const DAY_NIGHT_BASE_TPS=1;
const MAX_BLOCK_TPS=1000;
const MAX_TICK_SPEED=MAX_BLOCK_TPS/BLOCK_UPDATE_BASE_TPS;
let tickSpeed=1,physicsTickAccum=0,blockTickAccum=0,dayNightTickAccum=0,worldBlockTicks=0;
let tickMeasureStart=performance.now(),tickMeasureBlocks=0,tickMeasurePhys=0;
let measuredBlockTps=20,measuredPhysTps=60,lastMsptMs=0;
let prevPlayerX=player.x,prevPlayerY=player.y,prevPlayerZ=player.z;
function getTickInfo(){
 return {
  speed:tickSpeed,
  maxTps:MAX_BLOCK_TPS,
  physicsTps:Math.round(PHYSICS_BASE_TPS*tickSpeed*100)/100,
  blockTps:Math.round(BLOCK_UPDATE_BASE_TPS*tickSpeed*100)/100,
  dayNightTps:Math.round(DAY_NIGHT_BASE_TPS*tickSpeed*100)/100,
  measuredBlockTps,
  measuredPhysTps,
  mspt:lastMsptMs,
  blockTicks:worldBlockTicks
 };
}
function setTickSpeed(next){
 const v=Math.max(0,Math.min(MAX_TICK_SPEED,Number(next)));
 tickSpeed=Number.isFinite(v)?v:1;
 if(tickSpeed===0){physicsTickAccum=0;blockTickAccum=0;dayNightTickAccum=0;measuredBlockTps=0;measuredPhysTps=0}
 syncWorldTabUi();
 return getTickInfo();
}

// ===== Comprehensive On-Screen Game Info Overlay (D-Pad Right / F3 / /info) =====
const debugInfoEl=document.getElementById('debugInfo');
const debugLeftEl=document.getElementById('debugLeft');
const debugRightEl=document.getElementById('debugRight');
let debugInfoOpen=false,lastDebugInfoUpdate=0;
function toggleDebugInfo(force){
 debugInfoOpen=typeof force==='boolean'?force:!debugInfoOpen;
 if(debugInfoEl)debugInfoEl.hidden=!debugInfoOpen;
 document.body.classList.toggle('debug-info-open',debugInfoOpen);
 if(debugInfoOpen)updateDebugInfo(performance.now(),true);
 return debugInfoOpen;
}
function facingCardinal(yawRad){
 const deg=(((yawRad*180/Math.PI)%360)+360)%360;
 const dirs=['N','NE','E','SE','S','SW','W','NW'];
 return {deg,dir:dirs[Math.round(deg/45)%8]};
}
function updateDebugInfo(now,force=false){
 if(!debugInfoOpen||!debugLeftEl||!debugRightEl)return;
 if(!force&&now-lastDebugInfoUpdate<220)return;
 lastDebugInfoUpdate=now;
 const s=ampe.snapshot();
 const info=renderer.info;
 const bx=Math.floor(player.x),by=Math.floor(player.y),bz=Math.floor(player.z);
 const cx=Math.floor(bx/CH),cz=Math.floor(bz/CH);
 const lx=((bx%CH)+CH)%CH,lz=((bz%CH)+CH)%CH;
 const hInfo=hydrologyAt(bx,bz);
 const surfH=hInfo.h;
 const bio=biome(bx,bz,surfH);
 const bioLbl=BIOME_LABEL[bio]||bio;
 const bioRar=BIOME_RARITY[bio]||'';
 const f=facingCardinal(cameraYaw);
 const pitchDeg=Math.round(cameraPitch*180/Math.PI);
 const ti=getTickInfo();
 const vw=Math.round(getViewWidth()),vh=Math.round(getViewHeight());
 const bufW=renderer.domElement?renderer.domElement.width:0;
 const bufH=renderer.domElement?renderer.domElement.height:0;
 const dpr=(window.devicePixelRatio||1).toFixed(2);
 const stateTags=[];
 if(fly)stateTags.push('FLY');
 else stateTags.push(grounded?'GROUND':'AIR');
 if(sneakActive)stateTags.push('SNEAK');
 if(sprintActive)stateTags.push('SPRINT');
 if(miningMode)stateTags.push('MINING');
 const mem=(typeof performance!=='undefined'&&performance.memory)?performance.memory:null;
 const memLine=mem?`Mem: ${(mem.usedJSHeapSize/1048576).toFixed(1)} / ${(mem.totalJSHeapSize/1048576).toFixed(1)} MB (Limit ${(mem.jsHeapSizeLimit/1048576).toFixed(0)} MB)`:'Mem: N/A';
 const gpName=activeGamepadRef?(activeGamepadRef.id||'Connected').slice(0,28):'None';
 const linesL=[
  [`Voxel Wilds — iSO Adventure  [${activeRenderInfo.shortApi}]`, 'head'],
  [`FPS: ${fps} (Avg ${s.estFps}) · ${s.avgFrameMs.toFixed(1)}ms · Cap: ${settings.maxFps>0?settings.maxFps:'Unlim'}${settings.vsync?' VSync':''}`, fps<30?'warn':'hi'],
  [`Render: ${activeRenderInfo.modeTag} · Driver: ${activeRenderInfo.hostBackend}`, ''],
  [`Tick: ${ti.blockTps} TPS (${ti.speed.toFixed(2)}×) · Actual: ${ti.measuredBlockTps} TPS · Max: 1000`, ''],
  [`Physics: ${ti.measuredPhysTps}/${ti.physicsTps} TPS · MSPT: ${ti.mspt.toFixed(2)}ms · Ticks: ${worldBlockTicks.toLocaleString()}`, ''],
  [`XYZ: ${player.x.toFixed(2)} / ${player.y.toFixed(2)} / ${player.z.toFixed(2)}`, 'hi'],
  [`Block: ${bx} ${by} ${bz}  |  Chunk: ${cx}, ${cz} [${lx}, ${lz}]`, ''],
  [`Facing: ${f.dir} (${f.deg.toFixed(1)}°) · Pitch: ${pitchDeg}° · FOV: ${Math.round(settings.cameraFov)}°`, ''],
  [`State: ${stateTags.join(' ')} · Spd: ${playerMoveSpeed.toFixed(2)} · Vy: ${vy.toFixed(2)}`, ''],
  [`Biome: ${bioLbl}${bioRar?` (${bioRar})`:''} · T:${(hInfo.temp??0.5).toFixed(2)} M:${(hInfo.moisture??0.5).toFixed(2)}${hInfo.isRiver?' · River':''} · Y:${surfH}`, ''],
  [`Time: ${formatWorldTimeLabel(worldTimeOfDay)} · Cycle: ${settings.dayNightCycle!==false?'ON':'OFF'}${settings.realWorldTime?' (Real)':''}`, ''],
  [`Seed: ${settings.terrainSeed??WORLD_SEED} · Procedural 3D Biomes · Edits: ${edits.size.toLocaleString()} · Slot: ${selectedHotbarSlot+1}/9`, '']
 ];
 const tris=info.render.triangles||0;
 const linesR=[
  ['Engine & Rendering Stats', 'head'],
  [`GPU: ${activeRenderInfo.gpuName.slice(0,44)}`, ''],
  [`Triangles: ${tris.toLocaleString()} · Calls: ${info.render.calls} · Lines: ${info.render.lines||0}`, 'hi'],
  [`Geo: ${info.memory.geometries} · Textures: ${info.memory.textures} · Prog: ${info.programs?info.programs.length:0}`, ''],
  [`Chunks: ${loaded.size} loaded / ${wantedChunks.size} want · Queue: ${chunkQueue.length}`, ''],
  [`Pool: ${reusableChunkMeshes.size} · Pending: ${pendingWorkerChunks.length} · Sectors: ${s.sectorCount}`, ''],
  [`Culled: Frustum ${s.frustumCulled} · Occlusion ${s.occlusionCulled} · Early-Z: ${s.earlyZActive?'ON':'Cutout'}`, ''],
  [`Passes: Render ${s.avgRenderMs.toFixed(1)}ms · Shadow ${s.avgShadowMs.toFixed(1)}ms · Upload ${s.avgUploadMs?s.avgUploadMs.toFixed(1):'0.0'}ms`, ''],
  [`Workers: ${s.workerActive} active · Cache Hit: ${s.cacheHitRate}% · Batches: ${s.batchRebuilds}`, ''],
  [`Display: ${vw}×${vh} · Buf: ${bufW}×${bufH} · DPR: ${dpr} · Scale: ${renderScale.toFixed(2)}`, ''],
  [`Graphics: ${settings.graphicsQuality} · Shd: ${settings.enhancedShaders?settings.shaderQuality:'std'} · Res: ${settings.resolution}% · Auto Dist: ${autoRenderDist}/${getDevMaxRenderDistance()} ch (F+1)`, ''],
  [`Binary Greedy 4.0: ${s.greedySavingsPct}% saved · Avg Chunk: ${s.avgChunkBytes?Math.round(s.avgChunkBytes/1024)+'KB':'--'} · Halo: ${s.haloChunkCount}`, ''],
  [`Input: ${gpName} · D-Pad: ${gpDpadMode.toUpperCase()}`, ''],
  [memLine, '']
 ];
 const buildHtml=rows=>rows.map(([txt,cls])=>`<div class="debug-line${cls==='head'?' debug-line--head':cls==='hi'?' debug-line--hi':cls==='warn'?' debug-line--warn':''}">${txt.replace(/&/g,'&amp;').replace(/</g,'&lt;')}</div>`).join('');
 debugLeftEl.innerHTML=buildHtml(linesL);
 debugRightEl.innerHTML=buildHtml(linesR);
}

// ===== 9-Slot Hotbar & Unified 36-Slot Inventory Data =====
const HOTBAR_SIZE=9;
const TOTAL_INV_SLOTS=36;
let inventorySlots=Array.isArray(settings.inventorySlots)&&settings.inventorySlots.length===TOTAL_INV_SLOTS
 ?settings.inventorySlots.map(s=>s?{id:s.id,count:Math.max(1,Math.min(64,Number(s.count)||1))}:null)
 :createStarterInventorySlots();
let selectedHotbarSlot=Math.max(0,Math.min(8,Math.round(Number(settings.hotbarSlot)||0)));
let hotbarEl=null,hotbarSlots=[],hotbarToastEl=null,hotbarToastTimer=0,wheelHotbarAccum=0;

function persistInventorySlots(){
 settings.inventorySlots=inventorySlots.map(s=>s?{id:s.id,count:s.count}:null);
 saveSettings();
}
function getSelectedHotbarStack(){
 return inventorySlots[selectedHotbarSlot]||null;
}
function isHoldingLightItem(){
 const held=getSelectedHotbarStack();
 if(!held)return false;
 const def=getItemDef(held.id);
 return Boolean(def&&def.light);
}
function showHotbarToast(label){
 if(!hotbarToastEl)hotbarToastEl=document.getElementById('hotbarItemLabel');
 if(!hotbarToastEl)return;
 if(!label){
  hotbarToastEl.classList.remove('is-visible');
  return;
 }
 hotbarToastEl.textContent=label;
 hotbarToastEl.classList.add('is-visible');
 if(hotbarToastTimer)clearTimeout(hotbarToastTimer);
 hotbarToastTimer=setTimeout(()=>{
  if(hotbarToastEl)hotbarToastEl.classList.remove('is-visible');
 },1900);
}
function renderSlotContents(container,stack,hideSingleCount=true){
 container.innerHTML='';
 if(!stack||!stack.id)return;
 const def=getItemDef(stack.id);
 const img=document.createElement('img');
 img.className=container.classList.contains('hotbar-well')?'hotbar-item-icon':'inv-item-icon';
 img.alt=def?def.name:stack.id;
 img.draggable=false;
 img.src=getItemIconUrl(stack.id);
 container.appendChild(img);
 if(stack.count>1||(!hideSingleCount&&stack.count===1)){
  const cnt=document.createElement('span');
  cnt.className=container.classList.contains('hotbar-well')?'hotbar-item-count':'inv-item-count';
  cnt.textContent=String(stack.count);
  container.appendChild(cnt);
 }
}
function consumeHotbarSlot(slotIdx,amount=1){
 const s=inventorySlots[slotIdx];
 if(!s)return;
 s.count-=amount;
 if(s.count<=0)inventorySlots[slotIdx]=null;
 persistInventorySlots();
 renderHotbar();
 if(inventoryOpen)renderInventorySlots();
}
function giveItemToInventory(id,amount=64){
 const def=getItemDef(id);
 if(!def)return false;
 let rem=Math.max(1,Math.round(amount));
 const maxS=def.maxStack||64;
 // 1. Merge into matching stacks first (hotbar then storage)
 if(maxS>1){
  for(let i=0;i<TOTAL_INV_SLOTS&&rem>0;i++){
   const s=inventorySlots[i];
   if(s&&s.id===id&&s.count<maxS){
    const add=Math.min(rem,maxS-s.count);
    s.count+=add;
    rem-=add;
   }
  }
 }
 // 2. Fill empty slots (hotbar 0..8 first, then storage 9..35)
 for(let i=0;i<TOTAL_INV_SLOTS&&rem>0;i++){
  if(!inventorySlots[i]){
   const add=Math.min(rem,maxS);
   inventorySlots[i]={id,count:add};
   rem-=add;
  }
 }
 persistInventorySlots();
 renderHotbar();
 if(inventoryOpen)renderInventorySlots();
 return rem<amount;
}

function renderHotbar(){
 if(!hotbarEl)hotbarEl=document.getElementById('hotbar');
 if(!hotbarEl)return;
 if(!hotbarSlots.length){
  hotbarEl.innerHTML='';
  for(let i=0;i<HOTBAR_SIZE;i++){
   const slot=document.createElement('button');
   slot.type='button';
   slot.className='hotbar-slot';
   slot.setAttribute('role','option');
   slot.setAttribute('aria-label',`Hotbar Slot ${i+1}`);
   const well=document.createElement('div');
   well.className='hotbar-well';
   slot.appendChild(well);
   slot.addEventListener('pointerdown',e=>{
    e.preventDefault();
    e.stopPropagation();
    selectHotbarSlot(i,true);
   });
   hotbarEl.appendChild(slot);
   hotbarSlots.push(slot);
  }
  const invBtn=document.createElement('button');
  invBtn.type='button';
  invBtn.className='hotbar-slot hotbar-slot--inv';
  invBtn.setAttribute('aria-label','Open Inventory');
  invBtn.title='Inventory';
  const invWell=document.createElement('div');
  invWell.className='hotbar-well';
  invWell.innerHTML='<svg class="hotbar-inv-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="6" cy="12" r="2.2"/><circle cx="12" cy="12" r="2.2"/><circle cx="18" cy="12" r="2.2"/></svg>';
  invBtn.appendChild(invWell);
  invBtn.addEventListener('pointerdown',e=>{
   e.preventDefault();
   e.stopPropagation();
   audio.playUiClick();
   toggleInventory();
  });
  hotbarEl.appendChild(invBtn);
  hotbarEl.addEventListener('wheel',e=>{
   if(!gameStarted||settingsOpen||inventoryOpen||(chatSystem&&chatSystem.isOpen()))return;
   e.preventDefault();
   e.stopPropagation();
   const dir=e.deltaY>0?1:e.deltaY<0?-1:0;
   if(dir)stepHotbar(dir);
  },{passive:false});
 }
 for(let i=0;i<hotbarSlots.length;i++){
  const sel=i===selectedHotbarSlot;
  const well=hotbarSlots[i].firstElementChild;
  const st=inventorySlots[i];
  const def=st?getItemDef(st.id):null;
  hotbarSlots[i].classList.toggle('is-selected',sel);
  hotbarSlots[i].setAttribute('aria-selected',String(sel));
  hotbarSlots[i].title=def?def.name:`Hotbar Slot ${i+1}`;
  if(well)renderSlotContents(well,st,true);
 }
 for(let i=0;i<invHotbarSlots.length;i++){
  const sel=i===selectedHotbarSlot;
  invHotbarSlots[i].classList.toggle('is-selected',sel);
  invHotbarSlots[i].setAttribute('aria-selected',String(sel));
 }
 const invSlotBtn=hotbarEl.querySelector('.hotbar-slot--inv');
 if(invSlotBtn){
  invSlotBtn.classList.toggle('is-selected',Boolean(inventoryOpen));
  invSlotBtn.setAttribute('aria-pressed',String(Boolean(inventoryOpen)));
 }
}
function selectHotbarSlot(idx,playSfx=false){
 const next=((idx%HOTBAR_SIZE)+HOTBAR_SIZE)%HOTBAR_SIZE;
 const changed=next!==selectedHotbarSlot;
 selectedHotbarSlot=next;
 settings.hotbarSlot=next;
 renderHotbar();
 const held=getSelectedHotbarStack();
 const def=held?getItemDef(held.id):null;
 if(def)showHotbarToast(def.name);
 else if(changed)showHotbarToast('');
 if(changed){
  if(playSfx)audio.playUiClick();
  saveSettings();
 }
}
function stepHotbar(delta){
 selectHotbarSlot(selectedHotbarSlot+(delta>=0?1:-1),true);
}

// ===== Dual-Pane Creative & Survival Inventory Screen =====
const invEl=document.getElementById('inventory');
const invShellEl=document.getElementById('invShell');
const invPanelEl=document.getElementById('invPanel');
const invCreativePanelEl=document.getElementById('invCreativePanel');
const invCreativeTabsEl=document.getElementById('invCreativeTabs');
const invCreativeSearchEl=document.getElementById('invCreativeSearch');
const invSearchClearEl=document.getElementById('invSearchClear');
const invAllResetBtnEl=document.getElementById('invAllResetBtn');
const invModeToggleBtnEl=document.getElementById('invModeToggleBtn');
const invCreativeGridEl=document.getElementById('invCreativeGrid');
const invCreativeLabelEl=document.getElementById('invCreativeLabel');
const invCreativeTrashEl=document.getElementById('invCreativeTrash');
const invCursorItemEl=document.getElementById('invCursorItem');
const invTooltipEl=document.getElementById('invTooltip');
const invPlayerBoxEl=document.getElementById('invPlayerBox');
const invPlayerCanvasEl=document.getElementById('invPlayerCanvas');
let invInitialized=false,invHotbarSlots=[],invMainSlotEls=[],invCraftSlotEls=[],invCraftOutEl=null;
let invRenderer=null,invScene=null,invCamera=null,invModel=null,invModelLoading=false;
let invRotYaw=0.22,invRotTargetYaw=0.22,invDragging=false,invDragLastX=0;
let invLookTargetYaw=0,invLookTargetPitch=0;
let activeCreativeTab='all',creativeSearchQuery='';
let heldCursor=null; // { id, count } | null
let craftSlots=[null,null,null,null];
let lastInvPointerX=getViewWidth()/2,lastInvPointerY=getViewHeight()/2;

function resolveCraftRecipe(slots){
 const items=slots.filter(Boolean);
 if(!items.length)return null;
 // 1x Log or Birch Log -> 4 Oak Planks
 if(items.length===1&&(items[0].id==='log'||items[0].id==='birch_log')){
  return {id:'wood',count:4};
 }
 // 4x Oak Planks -> 1 Crafting Table
 if(items.length===4&&items.every(s=>s.id==='wood')){
  return {id:'crafting_table',count:1};
 }
 // 4x Stone -> 4 Bricks, or 4x Cobble -> 4 Stone, or 4x Glowstone -> 4 Sea Lantern
 if(items.length===4&&items.every(s=>s.id==='stone'))return {id:'brick',count:4};
 if(items.length===4&&items.every(s=>s.id==='cobble'))return {id:'stone',count:4};
 if(items.length===4&&items.every(s=>s.id==='glowstone'))return {id:'sea_lantern',count:4};
 // Wood + Coal Ore OR Wood + Dirt -> 4 Torches
 if(items.length===2){
  const ids=items.map(s=>s.id);
  if(ids.includes('wood')&&(ids.includes('coal_ore')||ids.includes('dirt'))){
   return {id:'torch',count:4};
  }
 }
 return null;
}

function updateInvCursorVisual(vx=lastInvPointerX,vy=lastInvPointerY){
 if(!invCursorItemEl)return;
 if(!inventoryOpen||!heldCursor){
  invCursorItemEl.hidden=true;
  invCursorItemEl.innerHTML='';
  return;
 }
 invCursorItemEl.hidden=false;
 invCursorItemEl.style.left=Math.round(vx)+'px';
 invCursorItemEl.style.top=Math.round(vy)+'px';
 if(invCursorItemEl.dataset.curId!==heldCursor.id||invCursorItemEl.dataset.curCnt!==String(heldCursor.count)){
  invCursorItemEl.dataset.curId=heldCursor.id;
  invCursorItemEl.dataset.curCnt=String(heldCursor.count);
  invCursorItemEl.innerHTML='';
  const img=document.createElement('img');
  img.src=getItemIconUrl(heldCursor.id);
  img.alt='';
  invCursorItemEl.appendChild(img);
  if(heldCursor.count>1){
   const sp=document.createElement('span');
   sp.textContent=String(heldCursor.count);
   invCursorItemEl.appendChild(sp);
  }
 }
}

function showInvTooltip(itemId,vx,vy,sub=''){
 if(!invTooltipEl||!inventoryOpen){return}
 const def=getItemDef(itemId);
 if(!def){invTooltipEl.hidden=true;return}
 const subText=sub||(def.hint?def.hint:(def.isBlock?'Block':getCategoryLabel(def.cat)));
 invTooltipEl.innerHTML=`<div class="inv-tooltip-name"></div>${subText?'<div class="inv-tooltip-sub"></div>':''}`;
 invTooltipEl.querySelector('.inv-tooltip-name').textContent=def.name;
 if(subText)invTooltipEl.querySelector('.inv-tooltip-sub').textContent=subText;
 invTooltipEl.hidden=false;
 const vw=getViewWidth(),vh=getViewHeight();
 const tx=Math.min(vw-190,Math.max(8,vx+14));
 const ty=Math.min(vh-52,Math.max(8,vy-14));
 invTooltipEl.style.left=Math.round(tx)+'px';
 invTooltipEl.style.top=Math.round(ty)+'px';
}
function hideInvTooltip(){
 if(invTooltipEl)invTooltipEl.hidden=true;
}

function syncGameModeUi(){
 const isSurvival=(settings.gameMode||'creative')==='survival';
 document.body.classList.toggle('survival-mode',isSurvival);
 if(invShellEl)invShellEl.classList.toggle('is-survival',isSurvival);
 if(invModeToggleBtnEl)invModeToggleBtnEl.textContent=isSurvival?'Survival':'Creative';
 const gmSel=document.getElementById('gameModeSelect');
 if(gmSel)gmSel.value=isSurvival?'survival':'creative';
 if(typeof customDropdowns!=='undefined')customDropdowns.syncAll();
 renderSurvivalBars(true);
}

function setGameMode(nextMode){
 const clean=nextMode==='survival'?'survival':'creative';
 settings.gameMode=clean;
 if(clean==='survival'){
  if(heldCursor)heldCursor=null;
  if(fly)disableFly();
 }
 updateInvCursorVisual();
 syncGameModeUi();
 if(inventoryOpen)requestAnimationFrame(()=>{if(inventoryOpen)resizeInvPreview();if(pauseMenuOpen)resizePausePreview()});
 saveSettings();
 return clean;
}

function renderCreativeCatalog(){
 if(!invCreativeGridEl)return;
 const q=creativeSearchQuery.trim().toLowerCase();
 const filtered=ITEMS.filter(it=>{
  if(activeCreativeTab!=='all'&&it.cat!==activeCreativeTab)return false;
  if(!q)return true;
  return it.name.toLowerCase().includes(q)||it.id.toLowerCase().includes(q)||(it.tags&&it.tags.includes(q));
 });
 if(invCreativeTabsEl){
  [...invCreativeTabsEl.querySelectorAll('.inv-creative-tab')].forEach(btn=>{
   const act=btn.dataset.catId===activeCreativeTab;
   btn.classList.toggle('is-active',act);
   btn.setAttribute('aria-selected',String(act));
  });
 }
 if(invCreativeLabelEl){
  invCreativeLabelEl.textContent=q?`Search (${filtered.length})`:getCategoryLabel(activeCreativeTab);
 }
 if(invSearchClearEl)invSearchClearEl.hidden=!q;
 invCreativeGridEl.innerHTML='';
 if(!filtered.length){
  const empty=document.createElement('div');
  empty.className='inv-creative-empty';
  empty.textContent='No matching blocks or items';
  invCreativeGridEl.appendChild(empty);
  return;
 }
 for(const item of filtered){
  const btn=document.createElement('button');
  btn.type='button';
  btn.className='inv-slot';
  btn.setAttribute('aria-label',item.name);
  btn.title=item.name;
  renderSlotContents(btn,{id:item.id,count:1},true);
  btn.addEventListener('pointerdown',e=>{
   e.preventDefault();
   e.stopPropagation();
   const [vx,vy]=toViewCoords(e.clientX,e.clientY);
   lastInvPointerX=vx;lastInvPointerY=vy;
   audio.playUiClick();
   const stackSize=e.button===2?1:(item.maxStack||64);
   if(e.shiftKey){
    // Shift+Click adds a fresh stack directly into hotbar/storage (can repeat multiple times!)
    giveItemToInventory(item.id,item.maxStack||64);
    showHotbarToast(`Added ${item.name}`);
   }else if(heldCursor&&heldCursor.id===item.id&&e.button===2){
    heldCursor.count=Math.min(item.maxStack||64,heldCursor.count+1);
   }else{
    heldCursor={id:item.id,count:stackSize};
   }
   updateInvCursorVisual(vx,vy);
  });
  btn.addEventListener('click',e=>{
   if(e.detail===0){
    audio.playUiClick();
    if(e.shiftKey)giveItemToInventory(item.id,item.maxStack||64);
    else heldCursor={id:item.id,count:item.maxStack||64};
    updateInvCursorVisual();
   }
  });
  btn.addEventListener('pointerenter',e=>{
   const [vx,vy]=toViewCoords(e.clientX,e.clientY);
   showInvTooltip(item.id,vx,vy,item.hint||'Creative Catalog (Unlimited)');
  });
  btn.addEventListener('pointerleave',hideInvTooltip);
  invCreativeGridEl.appendChild(btn);
 }
}

function handleInventorySlotInteraction(slotArr,idx,btnIdx,isShift,onHotbarSync=false){
 const current=slotArr[idx];
 const defCur=current?getItemDef(current.id):null;
 const creative=(settings.gameMode||'creative')==='creative';
 // Quick-move between Main Storage (9..35) <-> Hotbar (0..8) when holding Shift
 if(isShift&&slotArr===inventorySlots){
  if(!current)return;
  const start=idx<9?9:0,end=idx<9?36:9;
  // First merge into matching
  const maxS=defCur?.maxStack||64;
  for(let i=start;i<end&&current.count>0;i++){
   const t=slotArr[i];
   if(t&&t.id===current.id&&t.count<maxS){
    const mv=Math.min(current.count,maxS-t.count);
    t.count+=mv;current.count-=mv;
   }
  }
  for(let i=start;i<end&&current.count>0;i++){
   if(!slotArr[i]){
    slotArr[i]={id:current.id,count:current.count};
    current.count=0;
   }
  }
  if(current.count<=0)slotArr[idx]=null;
  audio.playUiClick();
  persistInventorySlots();
  renderInventorySlots();
  renderHotbar();
  return;
 }
 // Right-click: drop 1 item from cursor (or pick half in survival if cursor empty)
 if(btnIdx===2){
  if(heldCursor){
   const heldDef=getItemDef(heldCursor.id);
   const maxS=heldDef?.maxStack||64;
   if(!current){
    slotArr[idx]={id:heldCursor.id,count:creative?maxS:1};
    if(!creative){
     heldCursor.count--;
     if(heldCursor.count<=0)heldCursor=null;
    }
   }else if(current.id===heldCursor.id&&current.count<maxS){
    current.count++;
    if(!creative){
     heldCursor.count--;
     if(heldCursor.count<=0)heldCursor=null;
    }
   }else if(creative){
    slotArr[idx]={id:heldCursor.id,count:maxS};
   }
  }else if(current){
   if(creative){
    // Right-click in Creative copies the slot item onto cursor cleanly
    heldCursor={id:current.id,count:defCur?.maxStack||64};
   }else{
    const take=Math.ceil(current.count/2);
    heldCursor={id:current.id,count:take};
    current.count-=take;
    if(current.count<=0)slotArr[idx]=null;
   }
  }
 }else{
  // Left-click: pick up, merge, or swap
  if(heldCursor){
   const heldDef=getItemDef(heldCursor.id);
   const maxS=heldDef?.maxStack||64;
   if(!current){
    slotArr[idx]={id:heldCursor.id,count:heldCursor.count};
    heldCursor=null;
   }else if(current.id===heldCursor.id){
    if(current.count<maxS){
     const add=Math.min(heldCursor.count,maxS-current.count);
     current.count+=add;
     heldCursor.count-=add;
     if(heldCursor.count<=0)heldCursor=null;
    }else if(creative){
     heldCursor=null;
    }
   }else{
    slotArr[idx]={id:heldCursor.id,count:heldCursor.count};
    heldCursor=current;
   }
  }else if(current){
   heldCursor=current;
   slotArr[idx]=null;
  }
 }
 audio.playUiClick();
 if(slotArr===inventorySlots)persistInventorySlots();
 if(onHotbarSync)selectHotbarSlot(idx,false);
 renderInventorySlots();
 renderHotbar();
 updateInvCursorVisual();
}

function handleCraftOutputClick(){
 const res=resolveCraftRecipe(craftSlots);
 if(!res)return;
 const maxS=getItemDef(res.id)?.maxStack||64;
 if(heldCursor){
  if(heldCursor.id!==res.id||heldCursor.count+res.count>maxS)return;
  heldCursor.count+=res.count;
 }else{
  heldCursor={id:res.id,count:res.count};
 }
 for(let i=0;i<craftSlots.length;i++){
  if(craftSlots[i]){
   craftSlots[i].count--;
   if(craftSlots[i].count<=0)craftSlots[i]=null;
  }
 }
 audio.playUiClick();
 renderInventorySlots();
 updateInvCursorVisual();
}

function renderInventorySlots(){
 for(let i=0;i<invMainSlotEls.length;i++){
  const el=invMainSlotEls[i];
  const st=inventorySlots[9+i];
  const def=st?getItemDef(st.id):null;
  el.title=def?def.name:`Inventory Slot ${i+1}`;
  renderSlotContents(el,st,true);
 }
 for(let i=0;i<invHotbarSlots.length;i++){
  const el=invHotbarSlots[i];
  const st=inventorySlots[i];
  const def=st?getItemDef(st.id):null;
  el.title=def?def.name:`Hotbar Slot ${i+1}`;
  renderSlotContents(el,st,true);
 }
 for(let i=0;i<invCraftSlotEls.length;i++){
  renderSlotContents(invCraftSlotEls[i],craftSlots[i],true);
 }
 if(invCraftOutEl){
  const res=resolveCraftRecipe(craftSlots);
  renderSlotContents(invCraftOutEl,res,true);
 }
}

function makeInvSlotBtn(label,onPointerAction,getItemIdFn=null){
 const btn=document.createElement('button');
 btn.type='button';
 btn.className='inv-slot';
 btn.setAttribute('aria-label',label);
 if(onPointerAction){
  btn.addEventListener('pointerdown',e=>{
   e.preventDefault();
   e.stopPropagation();
   const [vx,vy]=toViewCoords(e.clientX,e.clientY);
   lastInvPointerX=vx;lastInvPointerY=vy;
   onPointerAction(e.button,e.shiftKey);
  });
  btn.addEventListener('click',e=>{
   if(e.detail===0)onPointerAction(0,e.shiftKey);
  });
 }
 btn.addEventListener('contextmenu',e=>e.preventDefault());
 if(getItemIdFn){
  btn.addEventListener('pointerenter',e=>{
   const id=getItemIdFn();
   if(!id)return;
   const [vx,vy]=toViewCoords(e.clientX,e.clientY);
   showInvTooltip(id,vx,vy);
  });
  btn.addEventListener('pointerleave',hideInvTooltip);
 }
 return btn;
}

function initInventoryUi(){
 if(invInitialized||!invEl)return;
 invInitialized=true;
 if(invCreativeTabsEl){
  invCreativeTabsEl.innerHTML='';
  for(const tab of CREATIVE_TABS){
   const btn=document.createElement('button');
   btn.type='button';
   btn.className='inv-creative-tab';
   btn.dataset.catId=tab.id;
   btn.setAttribute('role','tab');
   btn.setAttribute('aria-label',tab.label);
   btn.title=tab.label;
   const img=document.createElement('img');
   img.src=getItemIconUrl(tab.icon);
   img.alt='';
   btn.appendChild(img);
   btn.addEventListener('pointerdown',e=>{
    e.preventDefault();
    e.stopPropagation();
    audio.playUiClick();
    activeCreativeTab=tab.id;
    renderCreativeCatalog();
   });
   btn.addEventListener('click',e=>{
    if(e.detail===0){
     audio.playUiClick();
     activeCreativeTab=tab.id;
     renderCreativeCatalog();
    }
   });
   invCreativeTabsEl.appendChild(btn);
  }
 }
 if(invAllResetBtnEl){
  invAllResetBtnEl.innerHTML=`<img src="${getItemIconUrl('brick')}" alt="">`;
  invAllResetBtnEl.addEventListener('click',()=>{
   audio.playUiClick();
   activeCreativeTab='all';
   creativeSearchQuery='';
   if(invCreativeSearchEl)invCreativeSearchEl.value='';
   renderCreativeCatalog();
  });
 }
 if(invModeToggleBtnEl){
  invModeToggleBtnEl.addEventListener('click',()=>{
   audio.playUiClick();
   const next=(settings.gameMode||'creative')==='creative'?'survival':'creative';
   setGameMode(next);
  });
 }
 if(invCreativeSearchEl){
  invCreativeSearchEl.addEventListener('input',()=>{
   creativeSearchQuery=invCreativeSearchEl.value;
   renderCreativeCatalog();
  });
  invCreativeSearchEl.addEventListener('keydown',e=>{
   e.stopPropagation();
   recordHardwareKey(e);
   if(e.key==='Escape'){invCreativeSearchEl.blur()}
  });
  invCreativeSearchEl.addEventListener('pointerdown',()=>{
   syncNativeKeyboardMode();
   if(shouldShowVirtualKeyboard()&&virtualKeyboard){
    virtualKeyboard.open(invCreativeSearchEl,{
     mode:'text',
     title:'Search Blocks & Items',
     onInput:()=>{creativeSearchQuery=invCreativeSearchEl.value;renderCreativeCatalog()},
     onSubmit:()=>{gpSuppressA=true;gpSuppressB=true;invCreativeSearchEl.blur()},
     onCancel:()=>{gpSuppressA=true;gpSuppressB=true;invCreativeSearchEl.blur()}
    });
   }
  });
 }
 if(invSearchClearEl){
  invSearchClearEl.addEventListener('click',()=>{
   audio.playUiClick();
   creativeSearchQuery='';
   if(invCreativeSearchEl)invCreativeSearchEl.value='';
   renderCreativeCatalog();
  });
 }
 if(invCreativeTrashEl){
  invCreativeTrashEl.addEventListener('pointerdown',e=>{
   e.preventDefault();
   e.stopPropagation();
   audio.playUiClick();
   if(e.shiftKey&&(settings.gameMode||'creative')==='creative'){
    inventorySlots=new Array(TOTAL_INV_SLOTS).fill(null);
    heldCursor=null;
    persistInventorySlots();
    renderInventorySlots();
    renderHotbar();
    updateInvCursorVisual();
    showHotbarToast('Cleared Inventory');
    return;
   }
   heldCursor=null;
   updateInvCursorVisual();
  });
  invCreativeTrashEl.addEventListener('click',e=>{
   if(e.detail===0){
    audio.playUiClick();
    heldCursor=null;
    updateInvCursorVisual();
   }
  });
 }
 const armorCol=document.getElementById('invArmorCol');
 if(armorCol){
  armorCol.innerHTML='';
  ['Helmet','Chestplate','Leggings','Boots'].forEach(name=>{
   armorCol.appendChild(makeInvSlotBtn(`${name} Slot`));
  });
 }
 const craftGrid=document.getElementById('invCraftGrid');
 if(craftGrid){
  craftGrid.innerHTML='';
  invCraftSlotEls=[];
  for(let i=0;i<4;i++){
   const btn=makeInvSlotBtn(`Crafting Slot ${i+1}`,(b,sh)=>handleInventorySlotInteraction(craftSlots,i,b,sh,false),()=>craftSlots[i]?.id);
   craftGrid.appendChild(btn);
   invCraftSlotEls.push(btn);
  }
 }
 const craftOut=document.getElementById('invCraftOutput');
 if(craftOut){
  craftOut.innerHTML='';
  invCraftOutEl=makeInvSlotBtn('Crafting Output',()=>handleCraftOutputClick(),()=>resolveCraftRecipe(craftSlots)?.id);
  craftOut.appendChild(invCraftOutEl);
 }
 const mainGrid=document.getElementById('invMainGrid');
 if(mainGrid){
  mainGrid.innerHTML='';
  invMainSlotEls=[];
  for(let i=0;i<27;i++){
   const btn=makeInvSlotBtn(`Inventory Slot ${i+1}`,(b,sh)=>handleInventorySlotInteraction(inventorySlots,9+i,b,sh,false),()=>inventorySlots[9+i]?.id);
   mainGrid.appendChild(btn);
   invMainSlotEls.push(btn);
  }
 }
 const hotbarGrid=document.getElementById('invHotbarGrid');
 if(hotbarGrid){
  hotbarGrid.innerHTML='';
  invHotbarSlots=[];
  for(let i=0;i<HOTBAR_SIZE;i++){
   const btn=makeInvSlotBtn(`Hotbar Slot ${i+1}`,(b,sh)=>{
    if(!heldCursor&&!inventorySlots[i])selectHotbarSlot(i,true);
    else handleInventorySlotInteraction(inventorySlots,i,b,sh,true);
   },()=>inventorySlots[i]?.id);
   btn.setAttribute('role','option');
   hotbarGrid.appendChild(btn);
   invHotbarSlots.push(btn);
  }
 }
 invEl.addEventListener('contextmenu',e=>e.preventDefault());
 invEl.addEventListener('pointerdown',e=>{
  if(e.target===invEl){
   audio.playUiClick();
   if(heldCursor){heldCursor=null;updateInvCursorVisual()}
   else setInventoryOpen(false);
  }
 });
 invEl.addEventListener('pointermove',e=>{
  if(e.pointerType==='mouse'&&gpCursorVisible)hideGpCursor();
  const [px,py]=toViewCoords(e.clientX,e.clientY);
  lastInvPointerX=px;lastInvPointerY=py;
  if(heldCursor)updateInvCursorVisual(px,py);
  if(invTooltipEl&&!invTooltipEl.hidden){
   const vw=getViewWidth(),vh=getViewHeight();
   invTooltipEl.style.left=Math.round(Math.min(vw-190,Math.max(8,px+14)))+'px';
   invTooltipEl.style.top=Math.round(Math.min(vh-52,Math.max(8,py-14)))+'px';
  }
  if(!inventoryOpen||!invPlayerBoxEl)return;
  if(invDragging){
   const dx=px-invDragLastX;
   invDragLastX=px;
   invRotTargetYaw+=dx*0.015;
   return;
  }
  const r=toViewRect(invPlayerBoxEl.getBoundingClientRect());
  if(!r.width||!r.height)return;
  const cx=r.left+r.width*.5;
  const cy=r.top+r.height*.32;
  const nx=Math.max(-1,Math.min(1,(px-cx)/Math.max(160,r.width*1.4)));
  const ny=Math.max(-1,Math.min(1,(py-cy)/Math.max(160,r.height*1.1)));
  invLookTargetYaw=nx*0.62;
  invLookTargetPitch=ny*0.36;
 });
 if(invPlayerBoxEl){
  invPlayerBoxEl.addEventListener('pointerdown',e=>{
   e.preventDefault();
   e.stopPropagation();
   invDragging=true;
   invDragLastX=toViewCoords(e.clientX,e.clientY)[0];
   try{invPlayerBoxEl.setPointerCapture(e.pointerId)}catch{}
  });
  const endDrag=()=>{invDragging=false};
  invPlayerBoxEl.addEventListener('pointerup',endDrag);
  invPlayerBoxEl.addEventListener('pointercancel',endDrag);
 }
 invEl.addEventListener('wheel',e=>{
  if(!inventoryOpen)return;
  const insideGrid=e.target&&typeof e.target.closest==='function'&&e.target.closest('.inv-creative-grid-wrap');
  if(insideGrid)return;
  e.preventDefault();
  e.stopPropagation();
  const dir=e.deltaY>0?1:e.deltaY<0?-1:0;
  if(dir)stepHotbar(dir);
 },{passive:false});
 syncGameModeUi();
 renderCreativeCatalog();
 renderInventorySlots();
 renderHotbar();
}
function ensureInvPreview(){
 if(!invPlayerCanvasEl||!invPlayerBoxEl)return;
 if(!invRenderer){
  try{
   invRenderer=new THREE.WebGLRenderer({canvas:invPlayerCanvasEl,alpha:true,antialias:false,powerPreference:'default'});
   invRenderer.outputColorSpace=THREE.SRGBColorSpace;
   invRenderer.setClearColor(0x000000,0);
   invScene=new THREE.Scene();
   invCamera=new THREE.PerspectiveCamera(32,0.72,0.1,20);
   invCamera.position.set(0,0.92,3.45);
   invCamera.lookAt(0,0.76,0);
   const hemi=new THREE.HemisphereLight(0xf6f9ff,0x495366,1.15);
   const key=new THREE.DirectionalLight(0xffffff,1.15);
   key.position.set(2.2,3.2,4.0);
   const rim=new THREE.DirectionalLight(0xb9d0f2,0.45);
   rim.position.set(-2.5,1.8,-2.8);
   invScene.add(hemi,key,rim);
  }catch(err){
   console.warn('Could not initialize inventory player preview:',err);
   invRenderer=null;
   return;
  }
 }
 if(!invModel&&!invModelLoading){
  invModelLoading=true;
  loadPlayerModel().then(m=>{
   invModel=m;
   if(m.setSkin)m.setSkin(settings.playerSkin||'classic',settings.customSkinDataUrl||null);
   invModel.group.position.set(0,0,0);
   invModel.group.rotation.set(0,invRotYaw,0);
   if(invScene)invScene.add(invModel.group);
   invModelLoading=false;
  }).catch(err=>{
   console.warn('Could not load inventory player model:',err);
   invModelLoading=false;
  });
 }
 resizeInvPreview();
}
function resizeInvPreview(){
 if(!invRenderer||!invCamera||!invPlayerBoxEl)return;
 const w=Math.max(40,Math.round(invPlayerBoxEl.clientWidth||invPlayerBoxEl.getBoundingClientRect().width));
 const h=Math.max(60,Math.round(invPlayerBoxEl.clientHeight||invPlayerBoxEl.getBoundingClientRect().height));
 const dpr=Math.min(2,window.devicePixelRatio||1);
 invRenderer.setPixelRatio(dpr);
 invRenderer.setSize(w,h,false);
 invCamera.aspect=w/h;
 invCamera.updateProjectionMatrix();
}
function renderInvPreview(dt){
 if(!inventoryOpen||!invRenderer||!invScene||!invCamera)return;
 const safeDt=Math.min(Math.max(dt,0),0.05);
 invRotYaw+=(invRotTargetYaw-invRotYaw)*(1-Math.exp(-14*safeDt));
 if(invModel){
  invModel.group.rotation.y=invRotYaw;
  if(invModel.setLook){
   const front=Math.cos(invRotYaw);
   invModel.setLook(invLookTargetYaw*(front>=0?1:-0.45),invLookTargetPitch);
  }
  invModel.update(safeDt,0,true,false,false,false);
 }
 invRenderer.render(invScene,invCamera);
}
function setInventoryOpen(next){
 const willOpen=Boolean(next);
 if(willOpen===inventoryOpen)return;
 if(willOpen)initInventoryUi();
 inventoryOpen=willOpen;
 isMiningHeld=false;
 isTouchMiningHeld=false;
 invDragging=false;
 lastJumpTapAt=0;
 if(touchControls)touchControls.cancelAll();
 if(inventoryOpen){
  if(settingsOpen)closeSettings();
  if(chatSystem&&chatSystem.isOpen())chatSystem.close();
  if(virtualKeyboard&&virtualKeyboard.isOpen())virtualKeyboard.close();
  if(invEl)invEl.hidden=false;
  document.body.classList.add('inventory-open');
  if(typeof applyUiDisplaySettings==='function')applyUiDisplaySettings();
  syncGameModeUi();
  renderCreativeCatalog();
  renderInventorySlots();
  invLookTargetYaw=0;invLookTargetPitch=0;
  invRotTargetYaw=0.2;invRotYaw=0.2;
  renderHotbar();
  updateInvCursorVisual();
  requestAnimationFrame(()=>{
   if(!inventoryOpen)return;
   ensureInvPreview();
   if(gpCursorConnected)showGpCursorAtPanelCenter();
  });
 }else{
  heldCursor=null;
  hideInvTooltip();
  updateInvCursorVisual();
  // Return any items left inside the 2x2 crafting grid safely back to player inventory
  let returned=false;
  for(let i=0;i<craftSlots.length;i++){
   if(craftSlots[i]){giveItemToInventory(craftSlots[i].id,craftSlots[i].count);craftSlots[i]=null;returned=true}
  }
  if(returned){persistInventorySlots();renderInventorySlots();renderHotbar()}
  if(invEl)invEl.hidden=true;
  document.body.classList.remove('inventory-open');
  hideGpCursor();
 }
 syncCrosshairVisibility();
}
function toggleInventory(){
 setInventoryOpen(!inventoryOpen);
}
function applyRadialDeadzone(x,y,dz,out){
 const mag=Math.hypot(x,y);
 const d=Math.max(0,Math.min(.95,Number(dz)||0));
 if(mag<=d||mag<1e-6){
  out[0]=0;out[1]=0;
  return out;
 }
 const scaled=Math.min(1,(mag-d)/Math.max(1e-4,1-d));
 out[0]=(x/mag)*scaled;
 out[1]=(y/mag)*scaled;
 return out;
}
function getCustomCurvePoints(){
 const raw=settings.cursorCurvePoints;
 if(!Array.isArray(raw)||raw.length!==3)return DEFAULT_CURVE_POINTS.map(p=>({...p}));
 return raw;
}
function evalCustomCurve(mag,pts=getCustomCurvePoints()){
 const m=Math.max(0,Math.min(1,mag));
 if(m<=0)return 0;
 if(m>=1)return 1;
 const xs=[0,pts[0].x,pts[1].x,pts[2].x,1];
 const ys=[0,pts[0].y,pts[1].y,pts[2].y,1];
 const n=xs.length;
 const d=new Array(n-1),ms=new Array(n);
 for(let i=0;i<n-1;i++){
  const dx=Math.max(1e-4,xs[i+1]-xs[i]);
  d[i]=(ys[i+1]-ys[i])/dx;
 }
 ms[0]=d[0];ms[n-1]=d[n-2];
 for(let i=1;i<n-1;i++){
  ms[i]=d[i-1]*d[i]<=0?0:(d[i-1]+d[i])*0.5;
 }
 for(let i=0;i<n-1;i++){
  if(Math.abs(d[i])<1e-6){ms[i]=0;ms[i+1]=0}
  else{
   const a=ms[i]/d[i],b=ms[i+1]/d[i],s=a*a+b*b;
   if(s>9){const t=3/Math.sqrt(s);ms[i]=t*a*d[i];ms[i+1]=t*b*d[i]}
  }
 }
 let seg=0;
 while(seg<n-2&&m>xs[seg+1])seg++;
 const h=Math.max(1e-4,xs[seg+1]-xs[seg]);
 const t=(m-xs[seg])/h,t2=t*t,t3=t2*t;
 const h00=2*t3-3*t2+1,h10=t3-2*t2+t,h01=-2*t3+3*t2,h11=t3-t2;
 return Math.max(0,Math.min(1,h00*ys[seg]+h10*h*ms[seg]+h01*ys[seg+1]+h11*h*ms[seg+1]));
}
function applySensitivityCurve(mag,curve=settings.cursorCurve||'smooth'){
 const m=Math.max(0,Math.min(1,mag));
 if(curve==='linear')return m;
 if(curve==='quadratic')return m*m;
 if(curve==='cubic')return m*m*m;
 if(curve==='fast')return Math.sqrt(m);
 if(curve==='custom')return evalCustomCurve(m);
 // Default: Smooth S-curve (gentle center precision + full max speed)
 return m*m*(3-2*m);
}
function drawCursorCurveGraph(){
 const canvas=cursorCurveCanvasEl||document.getElementById('cursorCurveCanvas');
 if(!canvas)return;
 cursorCurveCanvasEl=canvas;
 if(!curvePointsReadoutEl)curvePointsReadoutEl=document.getElementById('curvePointsReadout');
 const pts=getCustomCurvePoints();
 const curveMode=settings.cursorCurve||'smooth';
 if(curvePointsReadoutEl){
  if(curveMode==='custom'){
   curvePointsReadoutEl.textContent=pts.map(p=>`${Math.round(p.x*100)}%→${Math.round(p.y*100)}%`).join(' · ');
  }else{
   const labels={linear:'Linear (1:1)',smooth:'Smooth S-Curve',quadratic:'Quadratic',cubic:'Cubic',fast:'Fast'};
   curvePointsReadoutEl.textContent=(labels[curveMode]||curveMode)+' · Drag handles for Custom';
  }
 }
 const rect=toViewRect(canvas.getBoundingClientRect());
 const cssW=Math.max(220,Math.round(canvas.clientWidth||rect.width||340));
 const cssH=Math.max(130,Math.round(canvas.clientHeight||rect.height||170));
 const dpr=Math.min(2,window.devicePixelRatio||1);
 if(canvas.width!==Math.round(cssW*dpr)||canvas.height!==Math.round(cssH*dpr)){
  canvas.width=Math.round(cssW*dpr);
  canvas.height=Math.round(cssH*dpr);
 }
 const ctx=canvas.getContext('2d');
 if(!ctx)return;
 ctx.save();
 ctx.scale(dpr,dpr);
 ctx.clearRect(0,0,cssW,cssH);
 const padL=22,padR=14,padT=12,padB=18;
 const gw=cssW-padL-padR,gh=cssH-padT-padB;
 const toX=u=>padL+u*gw,toY=v=>padT+(1-v)*gh;
 // Grid
 ctx.strokeStyle='rgba(255,255,255,0.07)';
 ctx.lineWidth=1;
 ctx.font='10px "JetBrains Mono",ui-monospace,monospace';
 ctx.fillStyle='#8f93a0';
 for(let i=0;i<=4;i++){
  const f=i/4,x=toX(f),y=toY(f);
  ctx.beginPath();ctx.moveTo(x,padT);ctx.lineTo(x,padT+gh);ctx.stroke();
  ctx.beginPath();ctx.moveTo(padL,y);ctx.lineTo(padL+gw,y);ctx.stroke();
  if(i===1||i===2||i===3){
   ctx.fillText(String(i*25),2,y+3);
  }
 }
 // Linear reference diagonal
 ctx.save();
 ctx.setLineDash([4,4]);
 ctx.strokeStyle='rgba(255,255,255,0.16)';
 ctx.beginPath();ctx.moveTo(toX(0),toY(0));ctx.lineTo(toX(1),toY(1));ctx.stroke();
 ctx.restore();
 // Curve fill + stroke (monochrome studio white)
 ctx.beginPath();
 ctx.moveTo(toX(0),toY(0));
 const steps=64;
 for(let i=1;i<=steps;i++){
  const u=i/steps;
  ctx.lineTo(toX(u),toY(applySensitivityCurve(u,curveMode)));
 }
 ctx.lineTo(toX(1),toY(0));
 ctx.closePath();
 const grad=ctx.createLinearGradient(0,padT,0,padT+gh);
 grad.addColorStop(0,'rgba(255,255,255,0.18)');
 grad.addColorStop(1,'rgba(255,255,255,0.01)');
 ctx.fillStyle=grad;
 ctx.fill();
 ctx.beginPath();
 for(let i=0;i<=steps;i++){
  const u=i/steps,x=toX(u),y=toY(applySensitivityCurve(u,curveMode));
  if(i===0)ctx.moveTo(x,y);else ctx.lineTo(x,y);
 }
 ctx.strokeStyle='#f5f5f5';
 ctx.lineWidth=2.2;
 ctx.stroke();
 // Control handles (always interactive)
 for(let i=0;i<pts.length;i++){
  const hx=toX(pts[i].x),hy=toY(pts[i].y);
  const active=i===curveDragIdx;
  ctx.beginPath();
  ctx.arc(hx,hy,active?7:5.5,0,Math.PI*2);
  ctx.fillStyle=active?'#ffffff':(curveMode==='custom'?'#e5e5e5':'rgba(255,255,255,0.55)');
  ctx.fill();
  ctx.lineWidth=2;
  ctx.strokeStyle='#1b1c21';
  ctx.stroke();
 }
 // Live stick deflection indicator
 if(gpCursorConnected&&gpRightStickLiveMag>0.01){
  const u=Math.max(0,Math.min(1,gpRightStickLiveMag));
  const v=applySensitivityCurve(u,curveMode);
  ctx.beginPath();
  ctx.arc(toX(u),toY(v),4.5,0,Math.PI*2);
  ctx.fillStyle='#f4f5f8';
  ctx.fill();
  ctx.strokeStyle='#1b1c21';
  ctx.lineWidth=1.5;
  ctx.stroke();
 }
 ctx.restore();
}
function shouldBlockNativeKeyboard(){
 if(settings.deviceDefaultKeyboard===true)return false;
 return true;
}
function shouldShowVirtualKeyboard(){
 if(settings.deviceDefaultKeyboard===true)return false;
 if(settings.virtualKeyboard===false)return false;
 if(settings.vkHideWithKeyboard!==false&&physicalKeyboardDetected&&!gpCursorConnected)return false;
 return true;
}
function syncNativeKeyboardMode(){
 const mode=shouldBlockNativeKeyboard()?'none':'text';
 if(playerNameInputEl)playerNameInputEl.inputMode=mode;
 if(typeof invCreativeSearchEl!=='undefined'&&invCreativeSearchEl)invCreativeSearchEl.inputMode=mode;
 if(typeof settingsSearchInputEl!=='undefined'&&settingsSearchInputEl)settingsSearchInputEl.inputMode=mode;
 if(chatSystem&&chatSystem.getInput){
  const ci=chatSystem.getInput();
  if(ci)ci.inputMode=mode;
 }
 if(touchControls)touchControls.applySettings();
}
function recordHardwareKey(e){
 if(!e||!e.isTrusted)return;
 if(e.keyCode===229||!e.code||e.code==='Unidentified'||String(e.key||'').startsWith('Process'))return;
 if(!physicalKeyboardDetected){
  physicalKeyboardDetected=true;
  syncNativeKeyboardMode();
 }
 if(settings.vkHideWithKeyboard!==false&&virtualKeyboard&&virtualKeyboard.isOpen()){
  virtualKeyboard.close();
 }
}
document.addEventListener('keydown',e=>{
 recordHardwareKey(e);
 audio.unlock();
 if(listeningBind&&listeningBind.type==='kb'&&!e.repeat){
  e.preventDefault();e.stopPropagation();
  if(e.code==='Escape'){stopListeningBind();return}
  assignKeybind(listeningBind.action,e.code);
  audio.playUiClick();
  stopListeningBind();
  return;
 }
 const kb=settings.keybinds||DEFAULT_KEYBINDS;
 if(!gameStarted&&!settingsOpen&&e.code==='KeyA'&&!e.repeat){
  const tag=e.target&&e.target.tagName;
  if(tag==='INPUT'||tag==='TEXTAREA'||tag==='SELECT')return;
  if(gameReady){e.preventDefault();playButton.onclick()}
  return;
 }
 if(playerDead){
  if((e.code==='Enter'||e.code==='Space')&&!e.repeat){e.preventDefault();audio.playUiClick();respawnFromDeath()}
  return;
 }
 if(e.code===kb.openSettings&&!e.repeat){
  const tag=e.target&&e.target.tagName;
  if(tag==='INPUT'&&(e.target.type==='text'||e.target.type==='search'))return;
  e.preventDefault();audio.playUiClick();toggleSettings();return;
 }
 if(e.code==='Escape'&&!e.repeat){
  e.preventDefault();audio.playUiClick();
  if(listeningBind){stopListeningBind();return}
  if(settingsOpen){closeSettings();return}
  if(inventoryOpen){setInventoryOpen(false);return}
  if(pauseMenuOpen){
   if(pauseSkinPanelEl&&!pauseSkinPanelEl.hidden){
    pauseSkinPanelEl.hidden=true;
    if(pauseMainActionsEl)pauseMainActionsEl.hidden=false;
   }else{
    setPauseMenuOpen(false);
   }
   return;
  }
  if(gameStarted&&!(chatSystem&&chatSystem.isOpen())){
   setPauseMenuOpen(true);
   return;
  }
 }
 if(e.code==='F3'&&!e.repeat){
  e.preventDefault();audio.playUiClick();toggleDebugInfo();return;
 }
 if(e.code===(kb.openInventory||'KeyR')&&!e.repeat){
  const tag=e.target&&e.target.tagName;
  const inFieldNow=tag==='INPUT'||tag==='TEXTAREA'||tag==='SELECT';
  if(!inFieldNow&&gameStarted&&!settingsOpen&&!pauseMenuOpen&&!(chatSystem&&chatSystem.isOpen())){
   e.preventDefault();audio.playUiClick();toggleInventory();return;
  }
 }
 if(settingsOpen||inventoryOpen||pauseMenuOpen||playerDead)return;
 if(chatSystem&&chatSystem.isOpen())return;
 const tag=e.target&&e.target.tagName;
 const inField=tag==='INPUT'||tag==='TEXTAREA'||tag==='SELECT';
 if(!inField&&gameStarted&&!e.repeat){
  if(e.code===(kb.openChat||'KeyT')){e.preventDefault();isMiningHeld=false;chatSystem.open('');return}
  if(e.code===(kb.openCommand||'Slash')||e.key==='/'){e.preventDefault();isMiningHeld=false;chatSystem.open('/');return}
  if(e.code>='Digit1'&&e.code<='Digit9'){e.preventDefault();selectHotbarSlot(Number(e.code.slice(5))-1,true);return}
 }
 if(!inField&&e.code===kb.moveForward&&!e.repeat){
  const tNow=performance.now();
  if(lastForwardTapAt&&tNow-lastForwardTapAt<=340){kbDoubleSprint=true;lastForwardTapAt=0}
  else lastForwardTapAt=tNow;
 }
 if(!inField&&e.code===kb.toggleMining&&!e.repeat){e.preventDefault();toggleMiningMode();updateCameraOcclusion();refreshTarget();return}
 if(!inField&&e.code===kb.toggleFly&&!e.repeat){e.preventDefault();toggleFly();return}
 if(!inField&&e.code===kb.fovUp){e.preventDefault();updateFovLive(e.repeat?2:5);return}
 if(!inField&&e.code===kb.fovDown){e.preventDefault();updateFovLive(e.repeat?-2:-5);return}
 if(!inField&&e.code===kb.resetCamera&&!e.repeat){e.preventDefault();cameraTargetYaw=ISO_YAW;cameraTargetPitch=.82;return}
 if(!inField&&e.code===kb.mineBlock&&!e.repeat){e.preventDefault();isMiningHeld=true;edit(false);nextHoldMineAt=performance.now()+Math.max(50,Number(settings.blockBreakDelay)||260);return}
 if(!inField&&e.code===kb.placeBlock&&!e.repeat){e.preventDefault();edit(true);return}
 if(e.code.startsWith("Arrow")||e.code==="Numpad8"||e.code==="Numpad5"||e.code==="Numpad4"||e.code==="Numpad6"){
  if(inField)return;
  e.preventDefault();
  const yInvert=settings.invertCameraY?-1:1;
  if(e.code==="ArrowLeft"||e.code==="Numpad4")cameraTargetYaw-=.075*settings.arrowTurn;
  if(e.code==="ArrowRight"||e.code==="Numpad6")cameraTargetYaw+=.075*settings.arrowTurn;
  // Up / Numpad 8 raises the camera; Down / Numpad 5 lowers it (no pitch limit in mining mode ONLY).
  if(e.code==="ArrowUp"||e.code==="Numpad8")cameraTargetPitch=clampCameraPitch(cameraTargetPitch+.045*settings.arrowTurn*yInvert);
  if(e.code==="ArrowDown"||e.code==="Numpad5")cameraTargetPitch=clampCameraPitch(cameraTargetPitch-.06*settings.arrowTurn*yInvert);
  return;
 }
 if(e.code==='Space'||e.code===kb.jumpFlyUp){
  e.preventDefault();
 }
 keys[e.code]=true;
});
document.addEventListener('pointerdown',e=>{
 if(listeningBind&&listeningBind.type==='kb'&&e.target!==listeningBind.btn){
  e.preventDefault();e.stopPropagation();
  assignKeybind(listeningBind.action,'Mouse'+e.button);
  audio.playUiClick();
  stopListeningBind();
 }
},true);
const I18N={
 en:{tabGeneral:'General',tabGame:'Game',tabVideo:'Video',tabVisuals:'Visuals',tabShaders:'Shaders',tabPerformance:'Performance',tabGameplay:'Gameplay',tabWorld:'World',tabKeyboard:'Keyboard',tabController:'Controller',tabTouch:'Touch',tabAudio:'Audio',tabInterface:'Interface',tabAbout:'About',tabControl:'Keyboard',tabLanguage:'Interface',tabProfile:'General',tabGraphics:'Video',tabControls:'Keyboard',tabAccessibility:'Interface',tabOptimization:'Performance',grpGameInfo:'Game Info',grpLanguage:'Language',grpDataMgmt:'Data Management',grpGraphics:'Core Graphics',grpShaders:'Shader Pipeline & Lighting',grpPerf:'Optimization Presets',grpOther:'Other Settings',grpReset:'Reset Settings',btnBack:'Back',btnApply:'Apply',title:'ISO ADVENTURE — Settings',on:'On',off:'Off'},
 es:{tabGeneral:'General',tabGame:'Partida',tabVideo:'Vídeo',tabVisuals:'Visuales',tabShaders:'Shaders',tabPerformance:'Rendimiento',tabGameplay:'Juego',tabWorld:'Mundo',tabKeyboard:'Teclado',tabController:'Mando',tabTouch:'Táctil',tabAudio:'Audio',tabInterface:'Interfaz',tabAbout:'Acerca de',tabControl:'Teclado',tabLanguage:'Interfaz',tabProfile:'General',tabGraphics:'Vídeo',tabControls:'Teclado',tabAccessibility:'Interfaz',tabOptimization:'Rendimiento',grpGameInfo:'Info del juego',grpLanguage:'Idioma',grpDataMgmt:'Gestión de datos',grpGraphics:'Gráficos',grpShaders:'Shaders e Iluminación',grpPerf:'Optimización',grpOther:'Otros ajustes',grpReset:'Restablecer',btnBack:'Volver',btnApply:'Aplicar',title:'ISO ADVENTURE — Ajustes',on:'On',off:'Off'},
 fr:{tabGeneral:'Général',tabGame:'Partie',tabVideo:'Vidéo',tabVisuals:'Visuels',tabShaders:'Shaders',tabPerformance:'Performance',tabGameplay:'Jeu',tabWorld:'Monde',tabKeyboard:'Clavier',tabController:'Manette',tabTouch:'Tactile',tabAudio:'Audio',tabInterface:'Interface',tabAbout:'À propos',tabControl:'Clavier',tabLanguage:'Interface',tabProfile:'Général',tabGraphics:'Vidéo',tabControls:'Clavier',tabAccessibility:'Interface',tabOptimization:'Performance',grpGameInfo:'Infos du jeu',grpLanguage:'Langue',grpDataMgmt:'Gestion des données',grpGraphics:'Graphismes',grpShaders:'Shaders & Éclairage',grpPerf:'Optimisation',grpOther:'Autres options',grpReset:'Réinitialiser',btnBack:'Retour',btnApply:'Appliquer',title:'ISO ADVENTURE — Paramètres',on:'On',off:'Off'},
 de:{tabGeneral:'Allgemein',tabGame:'Partie',tabVideo:'Video',tabVisuals:'Grafikdetails',tabShaders:'Shader',tabPerformance:'Leistung',tabGameplay:'Spiel',tabWorld:'Welt',tabKeyboard:'Tastatur',tabController:'Controller',tabTouch:'Touch',tabAudio:'Audio',tabInterface:'Oberfläche',tabAbout:'Über',tabControl:'Tastatur',tabLanguage:'Oberfläche',tabProfile:'Allgemein',tabGraphics:'Video',tabControls:'Tastatur',tabAccessibility:'Oberfläche',tabOptimization:'Leistung',grpGameInfo:'Spielinfo',grpLanguage:'Sprache',grpDataMgmt:'Datenverwaltung',grpGraphics:'Grafik',grpShaders:'Shader & Beleuchtung',grpPerf:'Optimierung',grpOther:'Sonstiges',grpReset:'Zurücksetzen',btnBack:'Zurück',btnApply:'Übernehmen',title:'ISO ADVENTURE — Einstellungen',on:'On',off:'Off'},
 hi:{tabGeneral:'सामान्य',tabGame:'गेम',tabVideo:'वीडियो',tabVisuals:'दृश्य',tabShaders:'शेडर्स',tabPerformance:'प्रदर्शन',tabGameplay:'गेमप्ले',tabWorld:'दुनिया',tabKeyboard:'कीबोर्ड',tabController:'कंट्रोलर',tabTouch:'टच',tabAudio:'ऑडियो',tabInterface:'इंटरफ़ेस',tabAbout:'परिचय',tabControl:'कीबोर्ड',tabLanguage:'इंटरफ़ेस',tabProfile:'सामान्य',tabGraphics:'वीडियो',tabControls:'कीबोर्ड',tabAccessibility:'इंटरफ़ेस',tabOptimization:'प्रदर्शन',grpGameInfo:'गेम जानकारी',grpLanguage:'भाषा',grpDataMgmt:'डेटा प्रबंधन',grpGraphics:'ग्राफ़िक्स सेटिंग्स',grpShaders:'शेडर और लाइटिंग',grpPerf:'ऑप्टिमाइज़ेशन',grpOther:'अन्य सेटिंग्स',grpReset:'रीसेट',btnBack:'वापस',btnApply:'लागू करें',title:'ISO ADVENTURE — सेटिंग्स',on:'चालू',off:'बंद'},
 ja:{tabGeneral:'一般',tabGame:'ゲーム',tabVideo:'ビデオ',tabVisuals:'ビジュアル',tabShaders:'シェーダー',tabPerformance:'パフォーマンス',tabGameplay:'ゲームプレイ',tabWorld:'ワールド',tabKeyboard:'キーボード',tabController:'コントローラー',tabTouch:'タッチ',tabAudio:'オーディオ',tabInterface:'インターフェース',tabAbout:'情報',tabControl:'キーボード',tabLanguage:'インターフェース',tabProfile:'一般',tabGraphics:'ビデオ',tabControls:'キーボード',tabAccessibility:'インターフェース',tabOptimization:'パフォーマンス',grpGameInfo:'ゲーム情報',grpLanguage:'言語',grpDataMgmt:'データ管理',grpGraphics:'グラフィック設定',grpShaders:'シェーダーとライティング',grpPerf:'最適化',grpOther:'その他の設定',grpReset:'リセット',btnBack:'戻る',btnApply:'適用',title:'ISO ADVENTURE — 設定',on:'オン',off:'オフ'}
};
function applyLanguage(lang){
 const code=I18N[lang]?lang:'en';
 settings.language=code;
 document.documentElement.lang=code;
 const dict=I18N[code];
 document.querySelectorAll('[data-i18n]').forEach(el=>{
  const k=el.dataset.i18n;
  if(dict[k])el.textContent=dict[k];
 });
 const titleEl=document.getElementById('settingsTitle');
 if(titleEl)titleEl.textContent=dict.title;
 document.querySelectorAll('.mc-switch input[type="checkbox"]').forEach(cb=>{
  const stateEl=document.getElementById(cb.id+'Val');
  if(stateEl)stateEl.textContent=cb.checked?dict.on:dict.off;
 });
}
const settingsTabs=[...document.querySelectorAll('[data-settings-tab]')];
const settingsPanels=[...document.querySelectorAll('[data-tab-panel]')];
const settingsContentEl=document.getElementById('settingsContent');
function selectSettingsTab(tabId){
 activeSettingsTab=tabId;
 stopListeningBind();
 if(typeof customDropdowns!=='undefined')customDropdowns.close();
 settingsTabs.forEach(tab=>{
  const active=tab.dataset.settingsTab===tabId;
  tab.classList.toggle('active',active);
  tab.setAttribute('aria-selected',String(active));
 });
 settingsPanels.forEach(p=>p.classList.toggle('active',p.dataset.tabPanel===tabId));
 if(settingsContentEl)settingsContentEl.scrollTop=0;
 if(tabId==='controller'||tabId==='control')requestAnimationFrame(()=>{if(typeof drawCursorCurveGraph==='function')drawCursorCurveGraph()});
 if(tabId==='performance'||tabId==='video'){
  if(typeof syncRenderBackendUi==='function')syncRenderBackendUi();
  if(tabId==='performance'&&typeof syncPerfPanelStats==='function')syncPerfPanelStats();
 }
 if((tabId==='world'||tabId==='game'||tabId==='gameplay'||tabId==='about')&&typeof syncWorldTabUi==='function')syncWorldTabUi();
 if(tabId==='about'&&typeof syncSettingsGameInfo==='function')syncSettingsGameInfo();
 if(tabId==='developer')requestAnimationFrame(()=>{if(typeof refreshTerrainGraphs==='function')refreshTerrainGraphs()});
}
settingsTabs.forEach(tab=>tab.addEventListener('click',()=>{audio.playUiClick();if(typeof clearSettingsSearch==='function')clearSettingsSearch();selectSettingsTab(tab.dataset.settingsTab)}));
(function initSettingsTouchScroll(){
 if(typeof document==='undefined')return;
 const SCROLL_SEL='#settings .settings-sidebar, #settings .settings-content, .mc-dd-menu';
 let touchId=null;
 let scrollEl=null;
 let rangeEl=null;
 let mode=null;
 let startVX=0,startVY=0,prevVY=0,prevT=0;
 let movedPx=0,velY=0,momentumRaf=0;
 let suppressClickUntil=0;
 const stopMomentum=()=>{
  if(momentumRaf){cancelAnimationFrame(momentumRaf);momentumRaf=0;}
  velY=0;
 };
 const findScrollable=target=>{
  const node=target&&target.nodeType===1?target:target?.parentElement;
  if(!node||node.closest('canvas'))return null;
  let cur=node.closest(SCROLL_SEL);
  while(cur){
   if(cur.scrollHeight>cur.clientHeight+1)return cur;
   cur=cur.parentElement?cur.parentElement.closest(SCROLL_SEL):null;
  }
  return null;
 };
 const startMomentum=()=>{
  stopMomentum();
  if(!scrollEl||Math.abs(velY)<0.04)return;
  let lastT=performance.now();
  const target=scrollEl;
  const step=now=>{
   if(!settingsOpen){momentumRaf=0;return;}
   const dt=Math.min(34,Math.max(1,now-lastT));
   lastT=now;
   const maxTop=Math.max(0,target.scrollHeight-target.clientHeight);
   const next=Math.max(0,Math.min(maxTop,target.scrollTop+velY*dt));
   target.scrollTop=next;
   velY*=Math.pow(0.94,dt/16.667);
   if(Math.abs(velY)<0.025||next<=0||next>=maxTop){
    momentumRaf=0;
    velY=0;
    return;
   }
   momentumRaf=requestAnimationFrame(step);
  };
  momentumRaf=requestAnimationFrame(step);
 };
 document.addEventListener('touchstart',e=>{
  if(!settingsOpen||!isForceLandscape())return;
  if(!e.touches||e.touches.length!==1)return;
  const t=e.touches[0];
  const node=t.target&&t.target.nodeType===1?t.target:t.target?.parentElement;
  const targetScroll=findScrollable(node);
  if(!targetScroll)return;
  stopMomentum();
  touchId=t.identifier;
  scrollEl=targetScroll;
  rangeEl=node?node.closest('input[type="range"]'):null;
  mode=null;
  const [vx,vy]=toViewCoords(t.clientX,t.clientY);
  startVX=vx;startVY=vy;prevVY=vy;prevT=performance.now();
  movedPx=0;velY=0;
 },{passive:true,capture:true});
 document.addEventListener('touchmove',e=>{
  if(touchId===null||!scrollEl||!settingsOpen||!isForceLandscape())return;
  let t=null;
  for(let i=0;i<e.touches.length;i++){
   if(e.touches[i].identifier===touchId){t=e.touches[i];break;}
  }
  if(!t)return;
  const [vx,vy]=toViewCoords(t.clientX,t.clientY);
  const dx=vx-startVX;
  const dy=vy-startVY;
  movedPx=Math.max(movedPx,Math.hypot(dx,dy));
  if(!mode){
   if(movedPx<6)return;
   if(rangeEl&&Math.abs(dx)>=Math.abs(dy)*1.15){
    mode='range';
   }else{
    mode='scroll';
   }
  }
  if(mode!=='scroll')return;
  e.preventDefault();
  const deltaY=vy-prevVY;
  const now=performance.now();
  const dt=Math.max(1,now-prevT);
  const maxTop=Math.max(0,scrollEl.scrollHeight-scrollEl.clientHeight);
  scrollEl.scrollTop=Math.max(0,Math.min(maxTop,scrollEl.scrollTop-deltaY));
  const instVel=-deltaY/dt;
  velY=velY*0.65+instVel*0.35;
  prevVY=vy;
  prevT=now;
 },{passive:false,capture:true});
 const finishTouch=e=>{
  if(touchId===null)return;
  let ended=false;
  if(e.changedTouches){
   for(let i=0;i<e.changedTouches.length;i++){
    if(e.changedTouches[i].identifier===touchId){ended=true;break;}
   }
  }else{
   ended=true;
  }
  if(!ended)return;
  if(mode==='scroll'&&movedPx>8){
   suppressClickUntil=performance.now()+280;
   if(performance.now()-prevT<90)startMomentum();
  }
  touchId=null;scrollEl=null;rangeEl=null;mode=null;
 };
 document.addEventListener('touchend',finishTouch,{passive:true,capture:true});
 document.addEventListener('touchcancel',finishTouch,{passive:true,capture:true});
 document.addEventListener('click',e=>{
  if(settingsOpen&&performance.now()<suppressClickUntil){
   e.preventDefault();
   e.stopPropagation();
  }
 },true);
})();
const settingsSearchInputEl=document.getElementById('settingsSearchInput');
const settingsSearchClearEl=document.getElementById('settingsSearchClear');
const settingsSearchEmptyEl=document.getElementById('settingsSearchEmpty');
const settingsSearchResetBtnEl=document.getElementById('settingsSearchResetBtn');
function applySettingsSearch(rawQuery){
 if(!settingsContentEl)return;
 const q=String(rawQuery||'').trim().toLowerCase();
 if(settingsSearchClearEl)settingsSearchClearEl.hidden=!q;
 if(!q){
  settingsContentEl.classList.remove('is-searching');
  if(settingsSearchEmptyEl)settingsSearchEmptyEl.hidden=true;
  settingsPanels.forEach(p=>{delete p.dataset.searchEmpty});
  settingsContentEl.querySelectorAll('[data-search-match],[data-search-empty]').forEach(el=>{
   delete el.dataset.searchMatch;
   delete el.dataset.searchEmpty;
  });
  return;
 }
 settingsContentEl.classList.add('is-searching');
 let totalMatches=0;
 settingsPanels.forEach(panel=>{
  let panelMatches=0;
  const cards=[...panel.querySelectorAll('.settings-card')];
  cards.forEach(card=>{
   const headEl=card.querySelector('.settings-card-head');
   const headText=(headEl?.textContent||'').toLowerCase();
   const rows=[...card.querySelectorAll('.setting-row')];
   let cardMatches=0;
   if(rows.length>0){
    rows.forEach(row=>{
     const match=row.textContent.toLowerCase().includes(q)||headText.includes(q);
     row.dataset.searchMatch=match?'true':'false';
     if(match)cardMatches++;
    });
    const extraCards=[...card.querySelectorAll('.render-status-card,.curve-editor-card')];
    extraCards.forEach(sub=>{
     const match=sub.textContent.toLowerCase().includes(q)||headText.includes(q);
     sub.dataset.searchEmpty=match?'false':'true';
     if(match)cardMatches++;
    });
   }else{
    const textMatch=card.textContent.toLowerCase().includes(q);
    if(textMatch)cardMatches++;
   }
   card.dataset.searchEmpty=cardMatches>0?'false':'true';
   panelMatches+=cardMatches;
  });
  panel.querySelectorAll('.settings-grid-2').forEach(g=>{
   const anyVisible=[...g.querySelectorAll('.settings-card')].some(c=>c.dataset.searchEmpty!=='true');
   g.dataset.searchEmpty=anyVisible?'false':'true';
  });
  panel.dataset.searchEmpty=panelMatches>0?'false':'true';
  totalMatches+=panelMatches;
 });
 if(settingsSearchEmptyEl)settingsSearchEmptyEl.hidden=totalMatches>0;
}
function clearSettingsSearch(){
 if(settingsSearchInputEl)settingsSearchInputEl.value='';
 applySettingsSearch('');
}
if(settingsSearchInputEl){
 settingsSearchInputEl.addEventListener('input',()=>applySettingsSearch(settingsSearchInputEl.value));
 settingsSearchInputEl.addEventListener('pointerdown',()=>{
  syncNativeKeyboardMode();
  if(shouldShowVirtualKeyboard()&&virtualKeyboard){
   virtualKeyboard.open(settingsSearchInputEl,{
    mode:'text',
    title:'Search Settings',
    onSubmit:()=>{settingsSearchInputEl.blur()},
    onCancel:()=>{settingsSearchInputEl.blur()}
   });
  }
 });
 settingsSearchInputEl.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&settingsSearchInputEl.value){
   e.preventDefault();
   e.stopPropagation();
   clearSettingsSearch();
  }
 });
}
if(settingsSearchClearEl)settingsSearchClearEl.addEventListener('click',()=>{audio.playUiClick();clearSettingsSearch();settingsSearchInputEl?.focus()});
if(settingsSearchResetBtnEl)settingsSearchResetBtnEl.addEventListener('click',()=>{audio.playUiClick();clearSettingsSearch();settingsSearchInputEl?.focus()});
const closeSettingsTopBtn=document.getElementById('closeSettingsTop');
if(closeSettingsTopBtn)closeSettingsTopBtn.onclick=()=>{audio.playUiClick();closeSettings()};

function setSwitchState(id,checked){
 const el=document.getElementById(id),valEl=document.getElementById(id+'Val');
 if(el)el.checked=Boolean(checked);
 const dict=I18N[settings.language]||I18N.en;
 if(valEl)valEl.textContent=checked?dict.on:dict.off;
}
function bindSwitch(id,onApply){
 const el=document.getElementById(id);
 if(!el)return;
 el.addEventListener('change',()=>{
  audio.playUiClick();
  setSwitchState(id,el.checked);
  onApply(el.checked);
  saveSettings();
 });
}
function formatSettingValue(key,val,suffix=''){
 if(key==='cameraFov'||key==='brightness'||key==='masterVolume'||key==='sfxVolume'||key==='footstepVolume'||key==='ambientVolume'||key==='fontSize'||key==='uiSize'||key==='hudSize'||key==='hudOpacity'||key==='hotbarSlotAlpha'||key==='invBgDim'||key==='invScale'||key==='invOpacity'||key==='shadowDistance')return Math.round(val)+suffix;
 if(key==='hotbarRadius'||key==='invCornerRadius')return Math.round(val)<=0?'0 px (Sharp)':Math.round(val)+' px';
 if(key==='invBgBlur')return Math.round(val)<=0?'0 px (Off)':Math.round(val)+' px';
 if(key==='invSlotBorder')return val.toFixed(1)+suffix;
 if(key==='arrowTurn'||key==='cursorSensitivity'||key==='controllerCamSpeed')return val.toFixed(2)+suffix;
 if(key==='touchCamSensitivity')return val.toFixed(1)+suffix;
 if(key==='selectionWidth')return val.toFixed(3)+suffix;
 if(key==='outlineWidth')return val.toFixed(2)+suffix;
 if(key==='speed')return (val%1?val.toFixed(1):val.toFixed(0))+suffix;
 if(key==='transparencyRadius')return val.toFixed(1)+suffix;
 if(key==='outlineDrawDistance')return val<=0?'Unlimited':Math.round(val)+' Chunks';
 if(key==='terrainFrequency')return val.toFixed(3)+suffix;
 if(key==='terrainScale'||key==='terrainLacunarity'||key==='terrainPersistence'||key==='terrainCliffSharpness')return val.toFixed(2)+suffix;
 if(key==='terrainAmplitude')return (val%1?val.toFixed(1):val.toFixed(0))+suffix;
 if(key==='fogCutoffScale')return Math.round(val)+'%';
 if(key==='transparencyMaxDist')return Math.round(val)+' blocks';
 if(key==='chunkUploadBudgetMs')return val.toFixed(1)+' ms';
 if(key==='chunkUploadPerFrame')return Math.round(val)+'/f';
 if(key==='reusableChunkMeshes')return String(Math.round(val));
 if(key==='hotbarHoldDelay'||key==='hotbarCycleInterval')return Math.round(val)+suffix;
 return Math.round(val)+suffix;
}
if(settingsContentEl){
 settingsContentEl.addEventListener('input',e=>{
  if(e.target&&e.target.type==='range')syncRangeFill(e.target);
 });
}
function bindRange(id,key,out,suffix='',onExtra){
 const el=document.getElementById(id),o=document.getElementById(out);
 if(!el)return;
 const apply=()=>{
  const raw=Number(el.value);
  settings[key]=raw;
  syncRangeFill(el);
  if(key==='cameraFov'){settings.cameraFov=Math.max(5,Math.min(115,raw));applyFov();updateChunks(performance.now(),true)}
  if(key==='resolution'){applyResolution();if(o)o.value=resolutionPercent+'%';return}
  if(o)o.value=key==='miningRange'?(Math.round(raw)+(Math.round(raw)===1?' block':' blocks')):formatSettingValue(key,settings[key],suffix);
  if(onExtra)onExtra(settings[key]);
  saveSettings();
 };
 el.value=String(settings[key]);
 syncRangeFill(el);
 if(o)o.value=key==='resolution'?resolutionPercent+'%':key==='miningRange'?(Math.round(settings[key])+(Math.round(settings[key])===1?' block':' blocks')):formatSettingValue(key,settings[key],suffix);
 el.addEventListener('input',apply);
 el.addEventListener('change',saveSettings);
}
function applyStartupCameraSettings(){
 settings.cameraFov=Math.max(5,Math.min(115,Number(settings.cameraFov)||55));
 applyFov();
 isoCamera.zoom=1;isoCamera.updateProjectionMatrix();
 cameraDistance=24*CAMERA_DISTANCE_SCALE;
 updateCamera();
}
applyStartupCameraSettings();
let outlineRebuildQueue=[],outlineRebuildPending=false,outlineRebuildActiveSeq=0;
function rebuildLoadedChunks(){
 for(const m of reusableChunkMeshes.values())disposeChunkMesh(m);
 reusableChunkMeshes.clear();
 ampe.clearCacheTracking();
 terrainJobSeq++;outlineRebuildActiveSeq=terrainJobSeq;
 outlineRebuildQueue=[...loaded.keys()];
 outlineRebuildPending=outlineRebuildQueue.length>0;
}
function processOutlineRebuildQueue(){
 if(!outlineRebuildPending)return;
 const budget=terrainWorkers.length?Math.max(4,terrainWorkers.length*2):1;
 let dispatched=0;
 while(outlineRebuildQueue.length&&dispatched<budget){
  const id=outlineRebuildQueue.shift();
  const oldMesh=loaded.get(id);
  if(oldMesh){
   const ch=oldMesh.userData.chunk;
   const cx=ch?ch[0]:decodeChunkX(id);
   const cz=ch?ch[1]:decodeChunkZ(id);
   if(terrainWorkers.length){
    if(hasNearbyChunkEdits(cx,cz)){
     dispatchEditedChunkToWorker(id,cx,cz,true);
    }else{
     const wi=ampe.pickLeastBusyWorker(terrainWorkers,workerInFlight);
     if(wi>=0){
      workerInFlight[wi]=(workerInFlight[wi]||0)+1;
      terrainWorkers[wi].postMessage({id,cx,cz,outlineWidth:settings.outlinesEnabled===false?0:settings.outlineWidth,simpleCliffs:Boolean(settings.simpleCliffs),disableAO:settings.ambientOcclusion===false,skipEdgeIndices:settings.sharedOutlineIndices!==false,jobSeq:outlineRebuildActiveSeq,isOutline:true});
     }
    }
   }else{
    const fresh=build(cx,cz);
    showChunkMesh(id,fresh);disposeChunkMesh(oldMesh);
   }
  }
  dispatched++;
 }
 if(!outlineRebuildQueue.length)outlineRebuildPending=false;
}
const crossEl=document.getElementById('cross');

function applyGraphicsQuality(quality){
 const q=(quality==='low'||quality==='medium'||quality==='ultra')?quality:'high';
 settings.graphicsQuality=q;
 miningUniforms.uQualityLevel.value=q==='low'?0:q==='medium'?1:q==='ultra'?3:2;
 settings.reusableChunkMeshes=q==='low'?4:q==='medium'?8:q==='ultra'?14:12;
 applyOptimizationUniforms();
 applyResolution();
}
function applyGraphicsQualityPreset(quality){
 const q=(quality==='low'||quality==='medium'||quality==='ultra')?quality:'high';
 settings.graphicsQuality=q;
 if(q==='high'){
  settings.enhancedShaders=true;
  settings.shaderQuality='high';
  settings.shaderSpecular=68;
  settings.shaderRimLight=58;
  settings.shaderMicroDetail=72;
  settings.shaderAerialScattering=75;
  settings.shaderVibrancy=114;
  settings.shaderSunBloom=55;
 }else if(q==='ultra'){
  settings.enhancedShaders=true;
  settings.shaderQuality='ultra';
  settings.shaderSpecular=85;
  settings.shaderRimLight=75;
  settings.shaderMicroDetail=80;
  settings.shaderAerialScattering=90;
  settings.shaderVibrancy=116;
  settings.shaderSunBloom=75;
 }else{
  settings.enhancedShaders=false;
  settings.shaderQuality='standard';
 }
 applyGraphicsQuality(q);
}
const graphicsQualityEl=document.getElementById('graphicsQuality');
if(graphicsQualityEl){
 graphicsQualityEl.addEventListener('change',()=>{audio.playUiClick();applyGraphicsQualityPreset(graphicsQualityEl.value);syncAllSettingsToUi();saveSettings()});
}

function applyShadowSettings(){
 const q=settings.shadowQuality||'high';
 const targetSize=q==='low'?512:q==='ultra'?2048:1024;
 if(SHADOW_MAP_SIZE!==targetSize){
  SHADOW_MAP_SIZE=targetSize;
  shadowRT.setSize(targetSize,targetSize);
  if(USE_DEPTH_TEX_SHADOW&&shadowDepthTex){
   shadowDepthTex.image.width=targetSize;
   shadowDepthTex.image.height=targetSize;
   shadowDepthTex.needsUpdate=true;
  }
  miningUniforms.uShadowTexelSize.value=1/targetSize;
  miningUniforms.uShadowTexelWorld.value=(SHADOW_HALF*2)/targetSize;
 }
 miningUniforms.uShadowQuality.value=(q==='low'||q==='medium')?0:(q==='ultra'?2:1);
 const dist=Math.max(20,Math.min(64,Math.round(Number(settings.shadowDistance)||40)));
 settings.shadowDistance=dist;
 if(SHADOW_HALF!==dist){
  SHADOW_HALF=dist;
  shadowCam.left=-SHADOW_HALF;shadowCam.right=SHADOW_HALF;
  shadowCam.top=SHADOW_HALF;shadowCam.bottom=-SHADOW_HALF;
  shadowCam.updateProjectionMatrix();
  miningUniforms.uShadowRange.value=SHADOW_HALF;
  miningUniforms.uShadowTexelWorld.value=(SHADOW_HALF*2)/SHADOW_MAP_SIZE;
  miningUniforms.uShadowFadeStart.value=SHADOW_HALF*0.78;
  miningUniforms.uShadowFadeEnd.value=SHADOW_HALF*0.98;
 }
}
const shadowQualitySelectEl=document.getElementById('shadowQualitySelect');
if(shadowQualitySelectEl){
 shadowQualitySelectEl.addEventListener('change',()=>{audio.playUiClick();settings.shadowQuality=shadowQualitySelectEl.value;applyShadowSettings();saveSettings()});
}

function applyUiDisplaySettings(){
 const fs=Math.max(11,Math.min(20,Math.round(Number(settings.fontSize)||14)));
 const us=Math.max(75,Math.min(130,Math.round(Number(settings.uiSize)||100)));
 const hs=Math.max(60,Math.min(160,Math.round(Number(settings.hudSize)||100)));
 const hoRaw=Number(settings.hudOpacity);
 const ho=Number.isFinite(hoRaw)?Math.max(25,Math.min(100,Math.round(hoRaw))):75;
 const hrRaw=Number(settings.hotbarRadius);
 const hr=Number.isFinite(hrRaw)?Math.max(0,Math.min(12,Math.round(hrRaw))):4;
 const haRaw=Number(settings.hotbarSlotAlpha);
 const ha=Number.isFinite(haRaw)?Math.max(15,Math.min(95,Math.round(haRaw))):74;
 const ht=(settings.hudTheme==='dark-grey'||settings.hudTheme==='grey')?settings.hudTheme:'dark';
 const invBlurRaw=Number(settings.invBgBlur);
 const invBlur=Number.isFinite(invBlurRaw)?Math.max(0,Math.min(20,Math.round(invBlurRaw))):6;
 const invDimRaw=Number(settings.invBgDim);
 const invDim=Number.isFinite(invDimRaw)?Math.max(0,Math.min(85,Math.round(invDimRaw))):40;
 const invScaleRaw=Number(settings.invScale);
 const invScale=Number.isFinite(invScaleRaw)?Math.max(65,Math.min(130,Math.round(invScaleRaw))):90;
 const invOpRaw=Number(settings.invOpacity);
 const invOp=Number.isFinite(invOpRaw)?Math.max(50,Math.min(100,Math.round(invOpRaw))):96;
 const invBorderRaw=Number(settings.invSlotBorder);
 const invBorder=Number.isFinite(invBorderRaw)?Math.max(1,Math.min(3,Math.round(invBorderRaw*2)/2)):1;
 const invRadRaw=Number(settings.invCornerRadius);
 const invRad=Number.isFinite(invRadRaw)?Math.max(0,Math.min(10,Math.round(invRadRaw))):4;
 settings.fontSize=fs;settings.uiSize=us;settings.hudSize=hs;settings.hudOpacity=ho;settings.hotbarRadius=hr;settings.hotbarSlotAlpha=ha;settings.hudTheme=ht;
 settings.invBgBlur=invBlur;settings.invBgDim=invDim;settings.invScale=invScale;settings.invOpacity=invOp;settings.invSlotBorder=invBorder;settings.invCornerRadius=invRad;
 const slotAlpha=ha/100;
 document.documentElement.style.setProperty('--ui-font-size',fs+'px');
 document.documentElement.style.setProperty('--ui-scale',String(us/100));
 document.documentElement.style.setProperty('--hud-scale',String(hs/100));
 document.documentElement.style.setProperty('--hud-opacity',String(ho/100));
 document.documentElement.style.setProperty('--hotbar-radius',hr+'px');
 document.documentElement.style.setProperty('--hotbar-slot-alpha',slotAlpha.toFixed(2));
 document.documentElement.style.setProperty('--hotbar-slot-alpha-hover',Math.max(0.10,slotAlpha-0.08).toFixed(2));
 document.documentElement.style.setProperty('--hotbar-slot-alpha-sel',Math.min(0.95,slotAlpha+0.02).toFixed(2));
 document.documentElement.style.setProperty('--inv-bg-blur',invBlur+'px');
 document.documentElement.style.setProperty('--inv-bg-dim',(invDim/100).toFixed(2));
 document.documentElement.style.setProperty('--inv-scale',(invScale/100).toFixed(2));
 document.documentElement.style.setProperty('--inv-opacity',(invOp/100).toFixed(2));
 document.documentElement.style.setProperty('--inv-slot-border',invBorder+'px');
 document.documentElement.style.setProperty('--inv-radius',invRad+'px');
 if(typeof inventoryOpen!=='undefined'&&inventoryOpen&&typeof resizeInvPreview==='function'){
  requestAnimationFrame(()=>{if(inventoryOpen)resizeInvPreview()});
 }
 document.body.classList.toggle('hud-theme-dark',ht==='dark');
 document.body.classList.toggle('hud-theme-dark-grey',ht==='dark-grey');
 document.body.classList.toggle('hud-theme-grey',ht==='grey');
 document.body.classList.remove('hud-theme-light');
}

const maxFpsSelectEl=document.getElementById('maxFpsSelect');
const maxFpsSliderEl=document.getElementById('maxFpsSlider');
const maxFpsSliderValEl=document.getElementById('maxFpsSliderVal');
const maxFpsSuffixEl=document.getElementById('maxFpsSuffix');
function applyMaxFps(value){
 const raw=Number(value);
 const clamped=Number.isFinite(raw)?Math.max(0,Math.min(240,Math.round(raw/10)*10)):60;
 settings.maxFps=clamped;
 if(maxFpsSliderEl){maxFpsSliderEl.value=String(clamped);syncRangeFill(maxFpsSliderEl)}
 if(maxFpsSliderValEl)maxFpsSliderValEl.value=String(clamped);
 if(maxFpsSuffixEl)maxFpsSuffixEl.hidden=clamped>0;
 if(maxFpsSelectEl){
  const hasOption=[...maxFpsSelectEl.options].some(opt=>Number(opt.value)===clamped);
  if(hasOption)maxFpsSelectEl.value=String(clamped);
 }
}
if(maxFpsSelectEl){
 maxFpsSelectEl.addEventListener('change',()=>{audio.playUiClick();applyMaxFps(maxFpsSelectEl.value);if(typeof customDropdowns!=='undefined')customDropdowns.syncAll();saveSettings();nextFrameDeadline=0;scheduleNextFrame()});
}
if(maxFpsSliderEl){
 maxFpsSliderEl.addEventListener('input',()=>{applyMaxFps(maxFpsSliderEl.value);nextFrameDeadline=0;scheduleNextFrame()});
 maxFpsSliderEl.addEventListener('change',()=>{if(typeof customDropdowns!=='undefined')customDropdowns.syncAll();saveSettings()});
}

// ===== Auto Save + World Import / Export =====
const WORLD_SAVE_KEY='iso_adventure_world_v1';
let worldStatusTimer=0;
let lastSavedWorldEditVersion=-1;
function showWorldDataStatus(message,isError=false){
 const el=document.getElementById('worldDataMgmtStatus');
 if(!el)return;
 el.textContent=message;
 el.classList.toggle('is-error',Boolean(isError));
 el.hidden=false;
 if(worldStatusTimer)clearTimeout(worldStatusTimer);
 worldStatusTimer=setTimeout(()=>{el.hidden=true;worldStatusTimer=0},4500);
}
function serializeWorldEdits(){
 const list=[];
 for(const [k,v] of edits.entries()){
  list.push([decodeVoxelX(k),decodeVoxelY(k),decodeVoxelZ(k),v===null?null:String(v)]);
 }
 return list;
}
function buildWorldPayload(includeSettings=true){
 const payload={
  version:1,
  seed:WORLD_SEED,
  savedAt:new Date().toISOString(),
  timeOfDay:((worldTimeOfDay%1)+1)%1,
  gameMode:settings.gameMode||'creative',
  player:{
   x:Number(player.x.toFixed(3)),
   y:Number(player.y.toFixed(3)),
   z:Number(player.z.toFixed(3)),
   yaw:Number(cameraTargetYaw.toFixed(4)),
   pitch:Number(cameraTargetPitch.toFixed(4))
  },
  hotbarSlot:selectedHotbarSlot,
  inventorySlots:inventorySlots.map(s=>s?{id:s.id,count:s.count}:null),
  edits:serializeWorldEdits(),
  waterCells:waterSystem?waterSystem.serialize():[],
  waterVoids:staticWaterVoids.size?Array.from(staticWaterVoids,vk=>[decodeVoxelX(vk),decodeVoxelY(vk),decodeVoxelZ(vk)]):[]
 };
 if(includeSettings)payload.settings={...settings};
 return payload;
}
function saveWorldToStorage(force=false){
 if(!force&&settings.autoSave===false)return false;
 try{
  const payload=buildWorldPayload(false);
  localStorage.setItem(WORLD_SAVE_KEY,JSON.stringify(payload));
  lastSavedWorldEditVersion=worldEditVersion;
  return true;
 }catch{
  return false;
 }
}
function applyWorldPayload(data){
 if(!data||typeof data!=='object')throw new Error('Invalid world file format.');
 const editList=Array.isArray(data.edits)?data.edits:[];
 edits.clear();
 editsByChunk.clear();
 editsByColumn.clear();
 columnEditTops.clear();
 const touchedCols=new Set();
 const legacyWaterSources=[];
 let applied=0;
 for(const entry of editList){
  if(!Array.isArray(entry)||entry.length<4)continue;
  const ex=Math.round(Number(entry[0]));
  const ey=Math.round(Number(entry[1]));
  const ez=Math.round(Number(entry[2]));
  if(!Number.isFinite(ex)||!Number.isFinite(ey)||!Number.isFinite(ez))continue;
  const val=entry[3]===null?null:String(entry[3]);
  if(val==='water'){
   legacyWaterSources.push([ex,ey,ez]);
   applied++;
   continue;
  }
  setBlockEdit(ex,ey,ez,val);
  touchedCols.add(colKey(ex,ez));
  applied++;
 }
 for(const ck of touchedCols){
  const z=((ck)%COORD_SPAN)-COORD_BIAS;
  const x=Math.floor(ck/COORD_SPAN)-COORD_BIAS;
  refreshEditedColumnTop(x,z);
 }
 staticWaterVoids.clear();
 voidsByChunk.clear();
 if(Array.isArray(data.waterVoids)){
  for(const vc of data.waterVoids){
   if(Array.isArray(vc)&&vc.length>=3)addStaticWaterVoid(vc[0]|0,vc[1]|0,vc[2]|0);
  }
 }
 if(waterSystem){
  waterSystem.loadSerialized(data.waterCells,legacyWaterSources);
  waterMeshDirty=true;
 }
 groundProbeDirty=true;
 if(Number.isFinite(Number(data.timeOfDay))){
  worldTimeOfDay=((Number(data.timeOfDay)%1)+1)%1;
  settings.timeOfDay=worldTimeOfDay;
  lastBgTime=-1;lastDayNightPushMs=-1;
  evaluateDayNight(worldTimeOfDay);
  syncTimeUi(true);
 }
 if(Array.isArray(data.inventorySlots)&&data.inventorySlots.length===TOTAL_INV_SLOTS){
  inventorySlots=data.inventorySlots.map(s=>s&&s.id?{id:String(s.id),count:Math.max(1,Math.min(64,Number(s.count)||1))}:null);
  persistInventorySlots();
 }
 if(Number.isFinite(Number(data.hotbarSlot))){
  selectedHotbarSlot=Math.max(0,Math.min(8,Math.round(Number(data.hotbarSlot))));
  settings.hotbarSlot=selectedHotbarSlot;
 }
 if(data.gameMode==='survival'||data.gameMode==='creative'){
  settings.gameMode=data.gameMode;
  if(typeof syncGameModeUi==='function')syncGameModeUi();
 }
 let movedPlayer=false;
 if(data.player&&typeof data.player==='object'){
  const px=Number(data.player.x),py=Number(data.player.y),pz=Number(data.player.z);
  if(Number.isFinite(px)&&Number.isFinite(py)&&Number.isFinite(pz)){
   player.x=px;player.y=py;player.z=pz;
   prevPlayerX=px;prevPlayerY=py;prevPlayerZ=pz;
   movedPlayer=true;
  }
  const pyaw=Number(data.player.yaw),ppitch=Number(data.player.pitch);
  if(Number.isFinite(pyaw)){cameraTargetYaw=pyaw;cameraYaw=pyaw}
  if(Number.isFinite(ppitch)){cameraTargetPitch=clampCameraPitch(ppitch);cameraPitch=cameraTargetPitch}
 }
 renderHotbar();
 if(inventoryOpen)renderInventorySlots();
 if(typeof syncWorldTabUi==='function')syncWorldTabUi();
 if(typeof syncSettingsGameInfo==='function')syncSettingsGameInfo();
 lastSavedWorldEditVersion=worldEditVersion;
 return {applied,movedPlayer};
}
function loadWorldFromStorage(){
 if(settings.autoSave===false)return false;
 try{
  const raw=localStorage.getItem(WORLD_SAVE_KEY);
  if(!raw)return false;
  const parsed=JSON.parse(raw);
  if(parsed&&parsed.seed!==undefined&&parsed.seed!==WORLD_SEED)return false;
  const res=applyWorldPayload(parsed);
  return res.movedPlayer;
 }catch{
  return false;
 }
}
bindSwitch('autoSaveToggle',enabled=>{
 settings.autoSave=Boolean(enabled);
 if(enabled){
  const ok=saveWorldToStorage(true);
  showWorldDataStatus(ok?'Auto Save enabled — world saved.':'Auto Save enabled.');
 }
});
bindSwitch('fallDamageToggle',enabled=>{
 settings.fallDamage=Boolean(enabled);
});
bindSwitch('hungerEnabledToggle',enabled=>{
 settings.hungerEnabled=Boolean(enabled);
 if(!settings.hungerEnabled){
  survivalHunger=SURVIVAL_MAX_HUNGER;
  survivalSat=5;
  renderSurvivalBars(true);
 }
});
const exportWorldBtnEl=document.getElementById('exportWorldBtn');
if(exportWorldBtnEl){
 exportWorldBtnEl.addEventListener('click',()=>{
  audio.playUiClick();
  try{
   const payload=buildWorldPayload(true);
   const blob=new Blob([JSON.stringify(payload,null,2)],{type:'application/json'});
   const url=URL.createObjectURL(blob);
   const a=document.createElement('a');
   a.href=url;
   a.download=`voxel-wilds-world-${WORLD_SEED}.json`;
   document.body.appendChild(a);
   a.click();
   a.remove();
   setTimeout(()=>URL.revokeObjectURL(url),1500);
   showWorldDataStatus(`Exported world (${payload.edits.length.toLocaleString()} block edits).`);
  }catch{
   showWorldDataStatus('Failed to export world data.',true);
  }
 });
}
setInterval(()=>{
 if(settings.autoSave===false||!gameReady||!gameStarted)return;
 if(worldEditVersion!==lastSavedWorldEditVersion){
  saveWorldToStorage(false);
 }else{
  saveWorldToStorage(false);
 }
},8000);

const renderBackendSelectEl=document.getElementById('renderBackendSelect');
const renderActiveApiValEl=document.getElementById('renderActiveApiVal');
const renderRecommendedValEl=document.getElementById('renderRecommendedVal');
const renderDriverGpuValEl=document.getElementById('renderDriverGpuVal');
const renderFeaturesValEl=document.getElementById('renderFeaturesVal');
const renderRestartBarEl=document.getElementById('renderRestartBar');
const restartRendererBtnEl=document.getElementById('restartRendererBtn');
function syncRenderBackendUi(){
 const sel=RENDER_BACKENDS.some(b=>b.id===settings.renderBackend)?settings.renderBackend:'auto';
 settings.renderBackend=sel;
 if(renderBackendSelectEl){
  const avail=new Set(activeRenderInfo.probe.availableIds||[]);
  for(const opt of renderBackendSelectEl.options){
   if(opt.value!=='auto')opt.disabled=!avail.has(opt.value);
  }
  renderBackendSelectEl.value=sel;
 }
 const recMeta=getBackendMeta(activeRenderInfo.probe.recommendedId);
 if(renderActiveApiValEl){
  renderActiveApiValEl.textContent=`${activeRenderInfo.shortApi} (${activeRenderInfo.modeTag})`;
 }
 if(renderRecommendedValEl){
  renderRecommendedValEl.textContent=`${recMeta.shortLabel}${activeRenderInfo.isSoftware?' (Safe)':' (Optimal)'}`;
 }
 if(renderDriverGpuValEl){
  renderDriverGpuValEl.textContent=`${activeRenderInfo.hostBackend} · ${activeRenderInfo.gpuName}`;
 }
 if(renderFeaturesValEl){
  const feats=[
   USE_DEPTH_TEX_SHADOW?'HW Depth Shadow':'RGBA Depth Shadow',
   activeRenderInfo.antialias?'MSAA On':'No AA',
   `${activeRenderInfo.maxTextureSize}px`
  ];
  if(activeRenderInfo.hasWebGPU)feats.push('WebGPU Ready');
  renderFeaturesValEl.textContent=feats.join(' · ');
 }
 if(renderRestartBarEl){
  renderRestartBarEl.hidden=(sel===bootRenderBackend);
 }
}
if(renderBackendSelectEl){
 renderBackendSelectEl.addEventListener('change',()=>{
  audio.playUiClick();
  const next=renderBackendSelectEl.value||'auto';
  settings.renderBackend=RENDER_BACKENDS.some(b=>b.id===next)?next:'auto';
  syncRenderBackendUi();
  saveSettings();
 });
}
if(restartRendererBtnEl){
 restartRendererBtnEl.addEventListener('click',()=>{
  audio.playUiClick();
  setSettingsDraftMode(false);
  saveSettings(true);
  window.location.reload();
 });
}

const optPresetSelectEl=document.getElementById('optPresetSelect');
const maxPixelRatioSelectEl=document.getElementById('maxPixelRatioSelect');
const shadowUpdateRateSelectEl=document.getElementById('shadowUpdateRateSelect');
const shadowFilterModeSelectEl=document.getElementById('shadowFilterModeSelect');
const blockParticlesSelectEl=document.getElementById('blockParticlesSelect');
if(optPresetSelectEl){
 optPresetSelectEl.addEventListener('change',()=>{
  const key=optPresetSelectEl.value;
  const preset=OPT_PRESETS[key];
  if(!preset)return;
  audio.playUiClick();
  const prevOutlines=settings.outlinesEnabled!==false;
  Object.assign(settings,preset);
  settings.optPreset=key;
  adaptiveResScale=1;
  syncAllSettingsToUi();
  if(prevOutlines!==(settings.outlinesEnabled!==false))rebuildLoadedChunks();
  updateChunks(performance.now(),true);
  saveSettings();
 });
}
bindSwitch('adaptiveResolutionToggle',enabled=>{
 settings.adaptiveResolution=Boolean(enabled);
 if(!settings.adaptiveResolution)adaptiveResScale=1;
 applyResolution();
});
bindSwitch('idleHalfRateToggle',enabled=>{settings.idleHalfRate=Boolean(enabled);scheduleNextFrame()});
if(maxPixelRatioSelectEl){
 maxPixelRatioSelectEl.addEventListener('change',()=>{
  audio.playUiClick();
  settings.maxPixelRatio=Math.max(1,Math.min(2,Number(maxPixelRatioSelectEl.value)||2));
  applyResolution();
  saveSettings();
 });
}
if(shadowUpdateRateSelectEl){
 shadowUpdateRateSelectEl.addEventListener('change',()=>{
  audio.playUiClick();
  settings.shadowUpdateRate=Math.max(1,Math.min(4,Math.round(Number(shadowUpdateRateSelectEl.value)||1)));
  shadowFrameCounter=0;
  saveSettings();
 });
}
if(shadowFilterModeSelectEl){
 shadowFilterModeSelectEl.addEventListener('change',()=>{
  audio.playUiClick();
  const v=shadowFilterModeSelectEl.value;
  settings.shadowFilterMode=(v==='hard'||v==='pcf4')?v:'pcf9';
  applyOptimizationUniforms();
  saveSettings();
 });
}
bindSwitch('outlinesEnabledToggle',enabled=>{
 const next=Boolean(enabled);
 const changed=next!==(settings.outlinesEnabled!==false);
 settings.outlinesEnabled=next;
 updateAllChunkOutlineVisibility();
 if(changed&&next)rebuildLoadedChunks();
});
bindRange('outlineDrawDistance','outlineDrawDistance','outlineDrawDistanceVal','',()=>{updateAllChunkOutlineVisibility()});
bindSwitch('ambientOcclusionToggle',enabled=>{settings.ambientOcclusion=Boolean(enabled);applyOptimizationUniforms();rebuildLoadedChunks()});
bindSwitch('simpleLightingToggle',enabled=>{settings.simpleLighting=Boolean(enabled);applyOptimizationUniforms()});
bindSwitch('blobShadowOnlyToggle',enabled=>{settings.blobShadowOnly=Boolean(enabled);shadowFrameCounter=0;applyShadowSettings()});
bindSwitch('simpleFogToggle',enabled=>{settings.simpleFog=Boolean(enabled);applyOptimizationUniforms()});
bindSwitch('toneMappingCurveToggle',enabled=>{settings.toneMappingCurve=Boolean(enabled);applyOptimizationUniforms()});
bindSwitch('simpleTorchToggle',enabled=>{settings.simpleTorch=Boolean(enabled);applyOptimizationUniforms()});
bindSwitch('simpleCliffsToggle',enabled=>{
 const next=Boolean(enabled);
 const changed=next!==Boolean(settings.simpleCliffs);
 settings.simpleCliffs=next;
 if(changed)rebuildLoadedChunks();
});
bindSwitch('cameraOcclusionCheckToggle',enabled=>{settings.cameraOcclusionCheck=Boolean(enabled);cachedTransMeshKey=''});
bindRange('transparencyMaxDist','transparencyMaxDist','transparencyMaxDistVal',' blocks',()=>{cachedTransMeshKey=''});
bindRange('fogCutoffScale','fogCutoffScale','fogCutoffScaleVal','%',()=>{updateFogRange();cullDirty=true});
bindSwitch('tightFarClipToggle',enabled=>{settings.tightFarClip=Boolean(enabled);applyFov()});
if(blockParticlesSelectEl){
 blockParticlesSelectEl.addEventListener('change',()=>{
  audio.playUiClick();
  const v=blockParticlesSelectEl.value;
  settings.blockParticles=(v==='off'||v==='reduced')?v:'full';
  if(settings.blockParticles==='off'){clearInstParticles();clearLegacyParticles()}
  saveSettings();
 });
}

function applyShadowsEnabled(enabled){
 settings.shadowsEnabled=Boolean(enabled);
 setSwitchState('shadowsToggle',settings.shadowsEnabled);
 miningUniforms.uShadowEnabled.value=settings.shadowsEnabled&&!miningMode&&settings.shadowOpacity>0?1:0;
}
bindSwitch('shadowsToggle',applyShadowsEnabled);
bindSwitch('fogToggle',enabled=>{settings.fogEnabled=Boolean(enabled);miningUniforms.uFogEnabled.value=settings.fogEnabled?1:0;applyFov()});
bindSwitch('vsyncToggle',enabled=>{settings.vsync=Boolean(enabled);scheduleNextFrame()});
bindSwitch('showCoordsToggle',enabled=>{settings.showCoordinates=Boolean(enabled);lastStatsUpdate=0;lastStatsText='';lastHudShown=null});
bindSwitch('showFpsToggle',enabled=>{settings.showFps=Boolean(enabled);lastStatsUpdate=0;lastStatsText='';lastHudShown=null});
bindSwitch('invertCameraYToggle',enabled=>{settings.invertCameraY=Boolean(enabled)});
function setRealWorldTimeEnabled(enabled,quiet=false){
 settings.realWorldTime=Boolean(enabled);
 setSwitchState('realWorldTimeToggle',settings.realWorldTime);
 if(settings.realWorldTime){
  worldTimeOfDay=getRealWorldTimeNorm();
  settings.timeOfDay=worldTimeOfDay;
  lastBgTime=-1;lastDayNightPushMs=-1;
  evaluateDayNight(worldTimeOfDay);
 }
 syncTimeUi(true);
 syncWorldTabUi();
 if(!quiet)saveSettings();
}
bindSwitch('realWorldTimeToggle',enabled=>setRealWorldTimeEnabled(enabled,true));
bindSwitch('dayNightToggle',enabled=>{settings.dayNightCycle=Boolean(enabled)});
if(timeOfDayEl){
 timeOfDayEl.addEventListener('input',()=>{
  if(settings.realWorldTime)setRealWorldTimeEnabled(false,true);
  const mins=Math.max(0,Math.min(1440,Number(timeOfDayEl.value)||0));
  worldTimeOfDay=(mins/1440)%1;
  settings.timeOfDay=worldTimeOfDay;
  lastBgTime=-1;
  evaluateDayNight(worldTimeOfDay);
  syncTimeUi(true);
 });
 timeOfDayEl.addEventListener('change',()=>{settings.timeOfDay=worldTimeOfDay;saveSettings()});
}
document.querySelectorAll('[data-world-time]').forEach(btn=>{
 btn.addEventListener('click',()=>{
  audio.playUiClick();
  const t=Number(btn.dataset.worldTime);
  if(Number.isFinite(t))applyWorldTimeImmediate(t);
 });
});
const copyWorldSeedBtn=document.getElementById('copyWorldSeedBtn');
if(copyWorldSeedBtn){
 copyWorldSeedBtn.addEventListener('click',async()=>{
  audio.playUiClick();
  const labelEl=copyWorldSeedBtn.querySelector('span')||copyWorldSeedBtn;
  const orig=labelEl.textContent||'Copy Seed';
  try{
   if(navigator.clipboard&&navigator.clipboard.writeText)await navigator.clipboard.writeText(String(WORLD_SEED));
   labelEl.textContent='Copied!';
  }catch{
   labelEl.textContent=String(WORLD_SEED);
  }
  setTimeout(()=>{labelEl.textContent='Copy Seed'},1400);
 });
}

const fullscreenEl=document.getElementById('fullscreenToggle');
function syncFullscreenSwitch(){
 setSwitchState('fullscreenToggle',Boolean(document.fullscreenElement));
}
if(fullscreenEl){
 fullscreenEl.addEventListener('change',async()=>{
  audio.playUiClick();
  try{
   if(fullscreenEl.checked&&!document.fullscreenElement&&document.documentElement.requestFullscreen){
    await document.documentElement.requestFullscreen();
   }else if(!fullscreenEl.checked&&document.fullscreenElement&&document.exitFullscreen){
    await document.exitFullscreen();
   }
  }catch{}
  syncFullscreenSwitch();
 });
 document.addEventListener('fullscreenchange',()=>{invalidateCanvasRect();syncFullscreenSwitch()});
}

bindSwitch('viewBobbingToggle',enabled=>{settings.viewBobbing=Boolean(enabled)});

function applySmoothLighting(enabled){
 settings.smoothLighting=Boolean(enabled);
 setSwitchState('smoothLightingToggle',settings.smoothLighting);
 miningUniforms.uSmoothLighting.value=settings.smoothLighting?1:0;
}
bindSwitch('smoothLightingToggle',applySmoothLighting);

const selectionModeSelectEl=document.getElementById('selectionModeSelect');
if(selectionModeSelectEl){
 selectionModeSelectEl.addEventListener('change',()=>{audio.playUiClick();settings.selectionMode=selectionModeSelectEl.value;applySelectionStyle();saveSettings()});
}
const highlightColorSelectEl=document.getElementById('highlightColorSelect');
if(highlightColorSelectEl){
 highlightColorSelectEl.addEventListener('change',()=>{audio.playUiClick();settings.highlightColor=highlightColorSelectEl.value;applySelectionStyle();saveSettings()});
}
const outlineColorSelectEl=document.getElementById('outlineColorSelect');
if(outlineColorSelectEl){
 outlineColorSelectEl.addEventListener('change',()=>{audio.playUiClick();settings.outlineColor=outlineColorSelectEl.value==='white'?'#ffffff':'#000000';applySelectionStyle();saveSettings()});
}

function applyAutoTransparency(enabled){
 settings.autoBlockTransparency=Boolean(enabled);
 setSwitchState('autoTransparencyToggle',settings.autoBlockTransparency);
 cachedOccludeKey='';
 updateCameraOcclusion();
}
bindSwitch('autoTransparencyToggle',applyAutoTransparency);

bindSwitch('vibrationToggle',enabled=>{settings.controllerVibration=Boolean(enabled)});
bindSwitch('hotbarHoldCycleToggle',enabled=>{settings.hotbarHoldCycle=Boolean(enabled);if(!settings.hotbarHoldCycle){gpHotbarHoldDir=0;gpHotbarNextAt=0}});
bindRange('hotbarHoldDelay','hotbarHoldDelay','hotbarHoldDelayVal',' ms');
bindRange('hotbarCycleInterval','hotbarCycleInterval','hotbarCycleIntervalVal',' ms');
bindSwitch('deviceDefaultKeyboardToggle',enabled=>{
 settings.deviceDefaultKeyboard=Boolean(enabled);
 settings.blockNativeKeyboard=!settings.deviceDefaultKeyboard;
 if(settings.deviceDefaultKeyboard&&virtualKeyboard&&virtualKeyboard.isOpen())virtualKeyboard.close();
 syncNativeKeyboardMode();
});
bindSwitch('virtualKeyboardToggle',enabled=>{
 settings.virtualKeyboard=Boolean(enabled);
 if(!settings.virtualKeyboard&&virtualKeyboard&&virtualKeyboard.isOpen())virtualKeyboard.close();
});
bindSwitch('vkHideWithKeyboardToggle',enabled=>{
 settings.vkHideWithKeyboard=Boolean(enabled);
 if(settings.vkHideWithKeyboard&&physicalKeyboardDetected&&virtualKeyboard&&virtualKeyboard.isOpen())virtualKeyboard.close();
});
bindSwitch('vkShowHintsToggle',enabled=>{settings.vkShowHints=Boolean(enabled);if(virtualKeyboard)virtualKeyboard.applySettings()});
bindSwitch('vkSoundsToggle',enabled=>{settings.vkSounds=Boolean(enabled)});
bindSwitch('vkVibrationToggle',enabled=>{settings.vkVibration=Boolean(enabled)});

const vkScaleEl=document.getElementById('vkScale'),vkScaleValEl=document.getElementById('vkScaleVal');
if(vkScaleEl){
 vkScaleEl.addEventListener('input',()=>{
  const v=Math.max(65,Math.min(125,Number(vkScaleEl.value)||90));
  settings.vkScale=v;
  if(vkScaleValEl)vkScaleValEl.value=v+'%';
  if(virtualKeyboard)virtualKeyboard.applySettings();
 });
 vkScaleEl.addEventListener('change',saveSettings);
}
const vkOpacityEl=document.getElementById('vkOpacity'),vkOpacityValEl=document.getElementById('vkOpacityVal');
if(vkOpacityEl){
 vkOpacityEl.addEventListener('input',()=>{
  const v=Math.max(40,Math.min(100,Number(vkOpacityEl.value)||92));
  settings.vkOpacity=v;
  if(vkOpacityValEl)vkOpacityValEl.value=v+'%';
  if(virtualKeyboard)virtualKeyboard.applySettings();
 });
 vkOpacityEl.addEventListener('change',saveSettings);
}
const vkPositionSelectEl=document.getElementById('vkPositionSelect');
if(vkPositionSelectEl){
 vkPositionSelectEl.addEventListener('change',()=>{
  audio.playUiClick();
  settings.vkPosition=vkPositionSelectEl.value||'bottom-right';
  if(virtualKeyboard)virtualKeyboard.resetPosition();
  saveSettings();
 });
}
const vkLayoutSelectEl=document.getElementById('vkLayoutSelect');
if(vkLayoutSelectEl){
 vkLayoutSelectEl.addEventListener('change',()=>{
  audio.playUiClick();
  settings.vkLayout=vkLayoutSelectEl.value==='abc'?'abc':'qwerty';
  if(virtualKeyboard)virtualKeyboard.applySettings();
  saveSettings();
 });
}
const vkRepeatSpeedSelectEl=document.getElementById('vkRepeatSpeedSelect');
if(vkRepeatSpeedSelectEl){
 vkRepeatSpeedSelectEl.addEventListener('change',()=>{
  audio.playUiClick();
  settings.vkRepeatSpeed=vkRepeatSpeedSelectEl.value||'normal';
  saveSettings();
 });
}
bindSwitch('soundEnabledToggle',enabled=>{settings.soundEnabled=Boolean(enabled);audio.updateAmbient(smoothPlayerSky)});
bindSwitch('uiSoundsToggle',enabled=>{settings.uiSounds=Boolean(enabled)});

const languageSelectEl=document.getElementById('languageSelect');
if(languageSelectEl){
 languageSelectEl.addEventListener('change',()=>{audio.playUiClick();applyLanguage(languageSelectEl.value);saveSettings()});
}
playerNameInputEl=document.getElementById('playerNameInput');
if(playerNameInputEl){
 playerNameInputEl.addEventListener('input',()=>{settings.playerName=(playerNameInputEl.value||'Explorer').trim()||'Explorer'});
 playerNameInputEl.addEventListener('change',saveSettings);
 playerNameInputEl.addEventListener('pointerdown',()=>{
  syncNativeKeyboardMode();
  if(shouldShowVirtualKeyboard()&&virtualKeyboard){
   virtualKeyboard.open(playerNameInputEl,{
    mode:'text',
    title:'Player Name',
    onSubmit:()=>{saveSettings();playerNameInputEl.blur()},
    onCancel:()=>{playerNameInputEl.blur()}
   });
  }
 });
 playerNameInputEl.addEventListener('focus',()=>{syncNativeKeyboardMode()});
}
const cursorOutlineEl=document.getElementById('cursorOutline'),cursorOutlineVal=document.getElementById('cursorOutlineVal');
function applyCursorOutlineValue(rawVal){
 const w=Math.max(0,Math.min(10,Math.round((Number(rawVal)||0)*10)/10));
 settings.cursorOutline=w;
 document.documentElement.style.setProperty('--cursor-outline',w+'px');
 if(crossEl){crossEl.style.setProperty('--cursor-outline',w+'px');crossEl.classList.toggle('no-outline',w<=0)}
 if(cursorOutlineEl)cursorOutlineEl.value=String(w);
 if(cursorOutlineVal)cursorOutlineVal.value=(w<=0?'0':w.toFixed(1))+' px';
}
if(cursorOutlineEl){cursorOutlineEl.addEventListener('input',()=>{applyCursorOutlineValue(cursorOutlineEl.value)});cursorOutlineEl.addEventListener('change',saveSettings)}

const cursorSizeEl=document.getElementById('cursorSize'),cursorSizeVal=document.getElementById('cursorSizeVal');
if(cursorSizeEl){
 const applyCursorSize=(autoOutline=false)=>{const size=Math.max(6,Math.min(32,Number(cursorSizeEl.value)||12));settings.cursorSize=size;document.documentElement.style.setProperty('--cursor-size',size+'px');if(crossEl)crossEl.style.setProperty('--cursor-size',size+'px');if(cursorSizeVal)cursorSizeVal.value=size+' px';if(autoOutline)applyCursorOutlineValue(size/12)};
 cursorSizeEl.addEventListener('input',()=>applyCursorSize(true));
 cursorSizeEl.addEventListener('change',saveSettings);
}

bindSwitch('invertCursor',enabled=>{
 settings.invertCursor=Boolean(enabled);
 if(crossEl)crossEl.classList.toggle('inverted',settings.invertCursor);
});

const outlineWidthEl=document.getElementById('outlineWidth'),outlineWidthVal=document.getElementById('outlineWidthVal');
if(outlineWidthEl){
 outlineWidthEl.addEventListener('input',()=>{settings.outlineWidth=Number(outlineWidthEl.value);miningUniforms.uOutlineWidth.value=settings.outlineWidth;if(outlineWidthVal)outlineWidthVal.value=settings.outlineWidth.toFixed(2)});
 outlineWidthEl.addEventListener('change',()=>{rebuildLoadedChunks();saveSettings()});
}

document.querySelectorAll('[data-kb-bind]').forEach(btn=>{
 btn.addEventListener('click',()=>{
  audio.playUiClick();
  const same=listeningBind&&listeningBind.type==='kb'&&listeningBind.action===btn.dataset.kbBind;
  stopListeningBind();
  if(!same){listeningBind={type:'kb',action:btn.dataset.kbBind,btn};refreshKeybindLabels()}
 });
});
document.querySelectorAll('[data-gp-bind]').forEach(btn=>{
 btn.addEventListener('click',()=>{
  audio.playUiClick();
  const same=listeningBind&&listeningBind.type==='gp'&&listeningBind.action===btn.dataset.gpBind;
  stopListeningBind();
  if(!same){listeningBind={type:'gp',action:btn.dataset.gpBind,btn};gpListenWaitRelease=true;refreshKeybindLabels()}
 });
});
const resetKbBindsBtn=document.getElementById('resetKbBindsBtn');
if(resetKbBindsBtn)resetKbBindsBtn.addEventListener('click',()=>{
 audio.playUiClick();stopListeningBind();
 settings.keybinds={...DEFAULT_KEYBINDS};
 refreshKeybindLabels();saveSettings();
});
const resetGpBindsBtn=document.getElementById('resetGpBindsBtn');
if(resetGpBindsBtn)resetGpBindsBtn.addEventListener('click',()=>{
 audio.playUiClick();stopListeningBind();
 settings.controllerBinds={...DEFAULT_CONTROLLER_BINDS};
 refreshKeybindLabels();saveSettings();
});

bindRange('cameraFov','cameraFov','cameraFovVal','°');
bindRange('brightness','brightness','brightnessVal','%',v=>{miningUniforms.uBrightness.value=Math.max(.5,Math.min(1.5,v/100))});
bindRange('arrowTurn','arrowTurn','arrowTurnVal','×');
bindRange('speed','speed','speedVal','');
bindRange('chunkSpeed','chunkSpeed','chunkSpeedVal','/f');
const simulationDistanceSelectEl=document.getElementById('simulationDistanceSelect');
if(simulationDistanceSelectEl){
 simulationDistanceSelectEl.addEventListener('change',()=>{
  audio.playUiClick();
  const v=Math.max(4,Math.min(24,Math.round(Number(simulationDistanceSelectEl.value)||16)));
  settings.simulationDistance=v;
  saveSettings();
 });
}
const shaderQualitySelectEl=document.getElementById('shaderQualitySelect');
if(shaderQualitySelectEl){
 shaderQualitySelectEl.addEventListener('change',()=>{
  audio.playUiClick();
  const v=shaderQualitySelectEl.value;
  settings.shaderQuality=(v==='high'||v==='ultra')?v:'standard';
  if(settings.shaderQuality!=='standard')settings.enhancedShaders=true;
  applyOptimizationUniforms();
  setSwitchState('enhancedShadersToggle',Boolean(settings.enhancedShaders));
  saveSettings();
 });
}
bindSwitch('enhancedShadersToggle',enabled=>{
 settings.enhancedShaders=Boolean(enabled);
 if(settings.enhancedShaders&&settings.shaderQuality==='standard')settings.shaderQuality='high';
 if(shaderQualitySelectEl)shaderQualitySelectEl.value=settings.shaderQuality||'standard';
 if(typeof customDropdowns!=='undefined')customDropdowns.syncAll();
 applyOptimizationUniforms();
});
bindRange('shaderSpecular','shaderSpecular','shaderSpecularVal','%',()=>applyOptimizationUniforms());
bindRange('shaderRimLight','shaderRimLight','shaderRimLightVal','%',()=>applyOptimizationUniforms());
bindRange('shaderMicroDetail','shaderMicroDetail','shaderMicroDetailVal','%',()=>applyOptimizationUniforms());
bindRange('shaderAerialScattering','shaderAerialScattering','shaderAerialScatteringVal','%',()=>applyOptimizationUniforms());
bindRange('shaderVibrancy','shaderVibrancy','shaderVibrancyVal','%',()=>applyOptimizationUniforms());
bindRange('shaderSunBloom','shaderSunBloom','shaderSunBloomVal','%',()=>applyOptimizationUniforms());
bindRange('resolution','resolution','resolutionVal','%');
bindRange('cursorSensitivity','cursorSensitivity','cursorSensitivityVal','×');
bindRange('shadowOpacity','shadowOpacity','shadowOpacityVal','%',pct=>{miningUniforms.uShadowOpacity.value=Math.max(0,Math.min(1,pct/100));miningUniforms.uShadowEnabled.value=settings.shadowsEnabled&&!miningMode&&pct>0?1:0});
bindRange('shadowDistance','shadowDistance','shadowDistanceVal',' blocks',()=>{applyShadowSettings()});
bindRange('fontSize','fontSize','fontSizeVal',' px',()=>{applyUiDisplaySettings()});
bindRange('uiSize','uiSize','uiSizeVal','%',()=>{applyUiDisplaySettings()});
bindRange('hudSize','hudSize','hudSizeVal','%',()=>{applyUiDisplaySettings()});
bindRange('hudOpacity','hudOpacity','hudOpacityVal','%',()=>{applyUiDisplaySettings()});
bindRange('hotbarRadius','hotbarRadius','hotbarRadiusVal',' px',()=>{applyUiDisplaySettings()});
bindRange('hotbarSlotAlpha','hotbarSlotAlpha','hotbarSlotAlphaVal','%',()=>{applyUiDisplaySettings()});
bindRange('invBgBlur','invBgBlur','invBgBlurVal',' px',()=>{applyUiDisplaySettings()});
bindRange('invBgDim','invBgDim','invBgDimVal','%',()=>{applyUiDisplaySettings()});
bindRange('invScale','invScale','invScaleVal','%',()=>{applyUiDisplaySettings()});
bindRange('invOpacity','invOpacity','invOpacityVal','%',()=>{applyUiDisplaySettings()});
bindRange('invSlotBorder','invSlotBorder','invSlotBorderVal',' px',()=>{applyUiDisplaySettings()});
bindRange('invCornerRadius','invCornerRadius','invCornerRadiusVal',' px',()=>{applyUiDisplaySettings()});
const hudThemeSelectEl=document.getElementById('hudThemeSelect');
if(hudThemeSelectEl){
 hudThemeSelectEl.addEventListener('change',()=>{
  audio.playUiClick();
  const v=hudThemeSelectEl.value;
  settings.hudTheme=(v==='dark-grey'||v==='grey')?v:'dark';
  applyUiDisplaySettings();
  saveSettings();
 });
}
const gameModeSelectEl=document.getElementById('gameModeSelect');
if(gameModeSelectEl){
 gameModeSelectEl.addEventListener('change',()=>{
  audio.playUiClick();
  setGameMode(gameModeSelectEl.value);
 });
}
bindRange('miningRange','miningRange','miningRangeVal',' blocks');
bindRange('blockBreakDelay','blockBreakDelay','blockBreakDelayVal',' ms');
bindRange('highlightOpacity','highlightOpacity','highlightOpacityVal','',v=>{const hv=document.getElementById('highlightOpacityVal');if(hv)hv.value=Math.round(v*100)+'%';applySelectionStyle()});
bindRange('selectionWidth','selectionWidth','selectionWidthVal','',()=>{updateSelectionThickness()});
bindRange('controllerDeadzone','controllerDeadzone','controllerDeadzoneVal','',v=>{const dv=document.getElementById('controllerDeadzoneVal');if(dv)dv.value=Math.round(v*100)+'%'});
const cursorCurveSelectEl=document.getElementById('cursorCurveSelect');
if(cursorCurveSelectEl){
 cursorCurveSelectEl.addEventListener('change',()=>{
  audio.playUiClick();
  settings.cursorCurve=cursorCurveSelectEl.value||'smooth';
  drawCursorCurveGraph();
  saveSettings();
 });
}
cursorCurveCanvasEl=document.getElementById('cursorCurveCanvas');
curvePointsReadoutEl=document.getElementById('curvePointsReadout');
const resetCurveBtnEl=document.getElementById('resetCurveBtn');
if(resetCurveBtnEl){
 resetCurveBtnEl.addEventListener('click',()=>{
  audio.playUiClick();
  settings.cursorCurvePoints=DEFAULT_CURVE_POINTS.map(p=>({...p}));
  settings.cursorCurve='custom';
  if(cursorCurveSelectEl)cursorCurveSelectEl.value='custom';
  if(typeof customDropdowns!=='undefined')customDropdowns.syncAll();
  drawCursorCurveGraph();
  saveSettings();
 });
}
if(cursorCurveCanvasEl){
 const getNormCoords=(e)=>{
  const r=toViewRect(cursorCurveCanvasEl.getBoundingClientRect());
  const [px,py]=toViewCoords(e.clientX,e.clientY);
  const padL=22,padR=14,padT=12,padB=18;
  const gw=Math.max(1,r.width-padL-padR),gh=Math.max(1,r.height-padT-padB);
  const u=Math.max(0,Math.min(1,(px-r.left-padL)/gw));
  const v=Math.max(0,Math.min(1,1-(py-r.top-padT)/gh));
  return [u,v,r.width,r.height];
 };
 cursorCurveCanvasEl.addEventListener('pointerdown',e=>{
  e.preventDefault();
  const [u,v,cw,ch]=getNormCoords(e);
  const pts=getCustomCurvePoints();
  if(!Array.isArray(settings.cursorCurvePoints)||settings.cursorCurvePoints.length!==3){
   settings.cursorCurvePoints=pts;
  }
  let bestIdx=-1,bestD=1e9;
  for(let i=0;i<pts.length;i++){
   const dx=(pts[i].x-u)*cw,dy=(pts[i].y-v)*ch;
   const d=Math.hypot(dx,dy);
   if(d<bestD){bestD=d;bestIdx=i}
  }
  if(bestIdx<0||bestD>46){
   // Snap nearest X-segment handle
   bestIdx=u<0.38?0:(u>0.62?2:1);
  }
  curveDragIdx=bestIdx;
  try{cursorCurveCanvasEl.setPointerCapture(e.pointerId)}catch{}
  settings.cursorCurve='custom';
  if(cursorCurveSelectEl)cursorCurveSelectEl.value='custom';
  if(typeof customDropdowns!=='undefined')customDropdowns.syncAll();
  const minX=curveDragIdx===0?0.06:settings.cursorCurvePoints[curveDragIdx-1].x+0.06;
  const maxX=curveDragIdx===2?0.94:settings.cursorCurvePoints[curveDragIdx+1].x-0.06;
  settings.cursorCurvePoints[curveDragIdx].x=Math.max(minX,Math.min(maxX,Number(u.toFixed(2))));
  settings.cursorCurvePoints[curveDragIdx].y=Math.max(0,Math.min(1,Number(v.toFixed(2))));
  drawCursorCurveGraph();
 });
 cursorCurveCanvasEl.addEventListener('pointermove',e=>{
  if(curveDragIdx<0)return;
  const [u,v]=getNormCoords(e);
  const pts=settings.cursorCurvePoints;
  const minX=curveDragIdx===0?0.06:pts[curveDragIdx-1].x+0.06;
  const maxX=curveDragIdx===2?0.94:pts[curveDragIdx+1].x-0.06;
  pts[curveDragIdx].x=Math.max(minX,Math.min(maxX,Number(u.toFixed(2))));
  pts[curveDragIdx].y=Math.max(0,Math.min(1,Number(v.toFixed(2))));
  drawCursorCurveGraph();
 });
 const finishCurveDrag=()=>{
  if(curveDragIdx<0)return;
  curveDragIdx=-1;
  drawCursorCurveGraph();
  saveSettings();
 };
 cursorCurveCanvasEl.addEventListener('pointerup',finishCurveDrag);
 cursorCurveCanvasEl.addEventListener('pointercancel',finishCurveDrag);
}
bindRange('controllerCamSpeed','controllerCamSpeed','controllerCamSpeedVal','×');
bindRange('masterVolume','masterVolume','masterVolumeVal','%',()=>audio.updateAmbient(smoothPlayerSky));
bindRange('sfxVolume','sfxVolume','sfxVolumeVal','%');
bindRange('footstepVolume','footstepVolume','footstepVolumeVal','%');
bindRange('ambientVolume','ambientVolume','ambientVolumeVal','%',()=>audio.updateAmbient(smoothPlayerSky));
bindRange('miningRadius','miningRadius','miningRadiusVal',' blocks',r=>{miningUniforms.uCaveRadius.value=r});
bindRange('miningHeight','miningHeight','miningHeightVal',' blocks',h=>{miningUniforms.uCaveHeight.value=h});
bindRange('transparencyOpacity','transparencyOpacity','transparencyOpacityVal','%',pct=>{miningUniforms.uTransparencyOpacity.value=Math.max(0,Math.min(1,pct/100));cachedTransMeshKey=''});
bindRange('transparencyRadius','transparencyRadius','transparencyRadiusVal',' blocks',r=>{miningUniforms.uTransparencyRadius.value=r;cachedTransMeshKey=''});

function applyOptimizationUniforms(){
 miningUniforms.uAmbientOcclusion.value=settings.ambientOcclusion===false?0:1;
 miningUniforms.uSimpleLighting.value=settings.simpleLighting?1:0;
 miningUniforms.uToneMapping.value=settings.toneMappingCurve===false?0:1;
 miningUniforms.uSimpleTorch.value=settings.simpleTorch?1:0;
 miningUniforms.uSimpleFog.value=settings.simpleFog?1:0;
 miningUniforms.uFogDensity.value=Math.max(0.1,Math.min(2.0,(Number(settings.fogDensity)??100)/100));
 miningUniforms.uFogHeightFalloff.value=Math.max(0,Math.min(1,(Number(settings.fogHeightFalloff)??0)/100));
 miningUniforms.uShadowFilterMode.value=settings.shadowFilterMode==='hard'?0:settings.shadowFilterMode==='pcf4'?1:2;
 miningUniforms.uShadowSoftness.value=Math.max(0,Math.min(1,(Number(settings.shadowSoftness)??50)/100));
 miningUniforms.uShadowBias.value=Math.max(0,Math.min(1,(Number(settings.shadowBias)??50)/100));
 const sTint=settings.shadowColorTint||'cool';
 if(sTint==='neutral')miningUniforms.uShadowTint.value.setRGB(0.86,0.88,0.92);
 else if(sTint==='warm')miningUniforms.uShadowTint.value.setRGB(1.06,0.86,0.72);
 else miningUniforms.uShadowTint.value.setRGB(0.58,0.78,1.18);
 miningUniforms.uDiscardUnlitVoid.value=settings.discardUnlitVoid?1:0;
 const enh=Boolean(settings.enhancedShaders);
 miningUniforms.uEnhancedShaders.value=enh?1:0;
 if(typeof regionBatcher!=='undefined'&&regionBatcher.setEnhancedShaders)regionBatcher.setEnhancedShaders(enh);
 if(typeof transMesh!=='undefined'&&typeof transMatEnh!=='undefined'&&typeof transMatStd!=='undefined'){
  const wantTrans=enh?transMatEnh:transMatStd;
  if(transMesh.material!==wantTrans)transMesh.material=wantTrans;
 }
 miningUniforms.uShaderQuality.value=settings.shaderQuality==='ultra'?2:settings.shaderQuality==='high'?1:0;
 miningUniforms.uShaderSpecular.value=Math.max(0,Math.min(1,(Number(settings.shaderSpecular)??55)/100));
 miningUniforms.uShaderRimLight.value=Math.max(0,Math.min(1,(Number(settings.shaderRimLight)??45)/100));
 miningUniforms.uShaderMicroDetail.value=Math.max(0,Math.min(1,(Number(settings.shaderMicroDetail)??50)/100));
 miningUniforms.uShaderAerialScattering.value=Math.max(0,Math.min(1,(Number(settings.shaderAerialScattering)??60)/100));
 miningUniforms.uShaderVibrancy.value=Math.max(.75,Math.min(1.35,(Number(settings.shaderVibrancy)??105)/100));
 miningUniforms.uShaderSunBloom.value=Math.max(0,Math.min(1,(Number(settings.shaderSunBloom)??40)/100));
}
// Bind Developer Max Render Distance, Distance Fog, and Shadow tuning controls
bindRange('maxRenderDistance','maxRenderDistance','maxRenderDistanceVal',' ch',()=>{
 settings.maxRenderDistance=getDevMaxRenderDistance();
 applyFov();
 updateFogRange();
 updateChunks(performance.now(),true);
 cullDirty=true;
});
bindRange('fogStartPercent','fogStartPercent','fogStartPercentVal','%',()=>{updateFogRange();cullDirty=true});
bindRange('fogDensity','fogDensity','fogDensityVal','%',()=>{applyOptimizationUniforms();cullDirty=true});
bindRange('fogHeightFalloff','fogHeightFalloff','fogHeightFalloffVal','%',()=>{applyOptimizationUniforms()});
const fogColorModeSelectEl=document.getElementById('fogColorModeSelect');
if(fogColorModeSelectEl){
 fogColorModeSelectEl.addEventListener('change',()=>{
  audio.playUiClick();
  const v=fogColorModeSelectEl.value;
  settings.fogColorMode=['auto','warm','cool','crisp'].includes(v)?v:'auto';
  lastBgBlend=-1;lastDayNightPushMs=-1;
  saveSettings();
 });
}
bindRange('shadowSoftness','shadowSoftness','shadowSoftnessVal','%',()=>{applyOptimizationUniforms()});
bindRange('shadowBias','shadowBias','shadowBiasVal','%',()=>{applyOptimizationUniforms()});
bindRange('shadowSunAngle','shadowSunAngle','shadowSunAngleVal','°',()=>{
 evaluateDayNight(worldTimeOfDay);
 lastDayNightPushMs=-1;lastPushDNTime=-1;lastShadowSunX=NaN;
});
const shadowColorTintSelectEl=document.getElementById('shadowColorTintSelect');
if(shadowColorTintSelectEl){
 shadowColorTintSelectEl.addEventListener('change',()=>{
  audio.playUiClick();
  const v=shadowColorTintSelectEl.value;
  settings.shadowColorTint=['cool','neutral','warm'].includes(v)?v:'cool';
  applyOptimizationUniforms();
  saveSettings();
 });
}
let terrainRebuildTimer=null;
function regenerateTerrainForConfig(repositionPlayer=false){
 const nextCfg=setTerrainConfig(buildTerrainConfigFromSettings());
 miningUniforms.uSeaLevel.value=nextCfg.seaLevel??0;
 broadcastTerrainConfigToWorkers(nextCfg);
 terrainJobSeq++;outlineRebuildActiveSeq=terrainJobSeq;
 outlineRebuildQueue.length=0;outlineRebuildPending=false;
 pendingWorkerChunks.length=0;pendingWorkerHead=0;
 workerQueued.clear();workerJobs.clear();workerJobOwners.clear();workerJobStartedAt.clear();
 chunkQueue.length=0;queued.clear();wantedChunks.clear();
 for(const m of [...reusableChunkMeshes.values()])disposeChunkMesh(m);
 reusableChunkMeshes.clear();
 for(const m of [...loaded.values()])disposeChunkMesh(m);
 loaded.clear();
 for(const id of [...staticWaterMeshes.keys()])disposeStaticChunkWater(id);
 ampe.clearCacheTracking();
 groundProbeDirty=true;lastShadowDirtyVer=-1;cullDirty=true;loadedVersion++;
 const gTop=groundTopAt(player.x,player.z);
 if(repositionPlayer||player.y<gTop+PLAYER_BOTTOM-0.5||player.y>gTop+10){
  player.y=Math.max(gTop,getSeaLevel())+PLAYER_BOTTOM;
  prevPlayerY=player.y;
  vy=0;grounded=true;
 }
 updateCamera();
 updateChunks(performance.now(),true);
}
function scheduleTerrainRebuild(repositionPlayer=false,delayMs=140){
 if(terrainRebuildTimer){clearTimeout(terrainRebuildTimer);terrainRebuildTimer=null;}
 terrainRebuildTimer=setTimeout(()=>{
  terrainRebuildTimer=null;
  regenerateTerrainForConfig(repositionPlayer);
 },delayMs);
}
const terrainNoiseGraphEl=document.getElementById('terrainNoiseGraph');
const terrainBiomeMapEl=document.getElementById('terrainBiomeMap');
const terrainBiomeStatsEl=document.getElementById('terrainBiomeStats');
const terrainGraphStatsEl=document.getElementById('terrainGraphStats');
const terrainGraphs=(terrainNoiseGraphEl||terrainBiomeMapEl)
 ?createTerrainGraphs({
  noiseCanvas:terrainNoiseGraphEl,
  biomeMapCanvas:terrainBiomeMapEl,
  biomeStatsEl:terrainBiomeStatsEl,
  statsEl:terrainGraphStatsEl,
  getConfig:()=>buildTerrainConfigFromSettings(),
  getSliceCenter:()=>({x:player.x,z:player.z})
 })
 :null;
function refreshTerrainGraphs(){
 if(!terrainGraphs)return;
 const prevVer=getTerrainConfigVersion();
 const nextCfg=setTerrainConfig(buildTerrainConfigFromSettings());
 if(getTerrainConfigVersion()!==prevVer)broadcastTerrainConfigToWorkers(nextCfg);
 terrainGraphs.render();
}
function onTerrainParamInput(repositionPlayer=false,delayMs=140){
 refreshTerrainGraphs();
 scheduleTerrainRebuild(repositionPlayer,delayMs);
}
const terrainBiomeZoomSelectEl=document.getElementById('terrainBiomeZoomSelect');
if(terrainBiomeZoomSelectEl){
 terrainBiomeZoomSelectEl.addEventListener('change',()=>{
  audio.playUiClick();
  const v=Number(terrainBiomeZoomSelectEl.value);
  settings.terrainBiomeMapSpan=[1600,3400,5600].includes(v)?v:3400;
  saveSettings();
  refreshTerrainGraphs();
 });
}
const terrainSeedInputEl=document.getElementById('terrainSeedInput');
if(terrainSeedInputEl){
 const applySeed=()=>{
  const raw=Math.round(Number(terrainSeedInputEl.value));
  const nextSeed=Number.isFinite(raw)?(raw|0):DEFAULT_TERRAIN_CONFIG.seed;
  terrainSeedInputEl.value=String(nextSeed);
  if(nextSeed!==settings.terrainSeed){
   settings.terrainSeed=nextSeed;
   saveSettings();
   onTerrainParamInput(true,180);
  }
 };
 terrainSeedInputEl.addEventListener('change',applySeed);
}
const terrainSeedRandBtnEl=document.getElementById('terrainSeedRandBtn');
if(terrainSeedRandBtnEl){
 terrainSeedRandBtnEl.addEventListener('click',()=>{
  audio.playUiClick();
  const nextSeed=((Math.floor(Math.random()*0x7fffffff))|0)||191943758;
  settings.terrainSeed=nextSeed;
  if(terrainSeedInputEl)terrainSeedInputEl.value=String(nextSeed);
  saveSettings();
  regenerateTerrainForConfig(true);
  refreshTerrainGraphs();
 });
}
bindSwitch('terrainCavesToggle',v=>{
 settings.terrainCavesEnabled=Boolean(v);
 saveSettings();
 regenerateTerrainForConfig(false);
 refreshTerrainGraphs();
});
bindSwitch('terrainErosionToggle',v=>{
 settings.terrainErosionEnabled=Boolean(v);
 saveSettings();
 regenerateTerrainForConfig(false);
 refreshTerrainGraphs();
});
bindSwitch('terrainRiversToggle',v=>{
 settings.terrainRiversEnabled=Boolean(v);
 saveSettings();
 regenerateTerrainForConfig(false);
 refreshTerrainGraphs();
});
const terrainCliffStyleSelectEl=document.getElementById('terrainCliffStyleSelect');
if(terrainCliffStyleSelectEl){
 terrainCliffStyleSelectEl.addEventListener('change',()=>{
  audio.playUiClick();
  settings.terrainCliffStyle=terrainCliffStyleSelectEl.value==='stone'?'stone':'dirt';
  saveSettings();
  regenerateTerrainForConfig(false);
  refreshTerrainGraphs();
 });
}
bindSwitch('tileGridEnabledToggle',v=>{
 settings.tileGridEnabled=Boolean(v);
 miningUniforms.uTileGridEnabled.value=settings.tileGridEnabled?1:0;
 saveSettings();
});
bindRange('tileGridOpacity','tileGridOpacity','tileGridOpacityVal','%',v=>{
 miningUniforms.uTileGridOpacity.value=Math.max(0,Math.min(0.4,v/100));
});
bindRange('terrainOctaves','terrainOctaves','terrainOctavesVal','',()=>onTerrainParamInput(false));
bindRange('terrainFrequency','terrainFrequency','terrainFrequencyVal','',()=>onTerrainParamInput(false));
bindRange('terrainLacunarity','terrainLacunarity','terrainLacunarityVal','',()=>onTerrainParamInput(false));
bindRange('terrainPersistence','terrainPersistence','terrainPersistenceVal','',()=>onTerrainParamInput(false));
bindRange('terrainAmplitude','terrainAmplitude','terrainAmplitudeVal','',()=>onTerrainParamInput(false));
bindRange('terrainScale','terrainScale','terrainScaleVal','×',()=>onTerrainParamInput(false));
bindRange('terrainWarpStrength','terrainWarpStrength','terrainWarpStrengthVal','',()=>onTerrainParamInput(false));
bindRange('terrainMinHeight','terrainMinHeight','terrainMinHeightVal','',()=>{
 if(settings.terrainMaxHeight<settings.terrainMinHeight+24){
  settings.terrainMaxHeight=Math.min(128,Math.max(32,settings.terrainMinHeight+24));
  const maxEl=document.getElementById('terrainMaxHeight'),maxOut=document.getElementById('terrainMaxHeightVal');
  if(maxEl){maxEl.value=String(settings.terrainMaxHeight);syncRangeFill(maxEl);}
  if(maxOut)maxOut.value=String(settings.terrainMaxHeight);
 }
 onTerrainParamInput(false);
});
bindRange('terrainMaxHeight','terrainMaxHeight','terrainMaxHeightVal','',()=>{
 if(settings.terrainMaxHeight<settings.terrainMinHeight+24){
  settings.terrainMaxHeight=Math.min(128,Math.max(32,settings.terrainMinHeight+24));
  const maxEl=document.getElementById('terrainMaxHeight'),maxOut=document.getElementById('terrainMaxHeightVal');
  if(maxEl){maxEl.value=String(settings.terrainMaxHeight);syncRangeFill(maxEl);}
  if(maxOut)maxOut.value=String(settings.terrainMaxHeight);
 }
 onTerrainParamInput(false);
});
const customDropdowns=initCustomDropdowns(document.getElementById('settings'),()=>audio.playUiClick());

function syncAllSettingsToUi(){
 applyGraphicsQuality(settings.graphicsQuality);
 if(graphicsQualityEl)graphicsQualityEl.value=settings.graphicsQuality;
 if(shadowQualitySelectEl)shadowQualitySelectEl.value=settings.shadowQuality||'high';
 applyShadowSettings();
 applyMaxFps(settings.maxFps);
 applyShadowsEnabled(settings.shadowsEnabled);
 setSwitchState('fogToggle',settings.fogEnabled!==false);
 miningUniforms.uFogEnabled.value=settings.fogEnabled===false?0:1;
 setSwitchState('vsyncToggle',Boolean(settings.vsync));
 setSwitchState('autoSaveToggle',settings.autoSave!==false);
 setSwitchState('fallDamageToggle',settings.fallDamage!==false);
 setSwitchState('hungerEnabledToggle',settings.hungerEnabled!==false);
 setSwitchState('showCoordsToggle',settings.showCoordinates!==false);
 setSwitchState('showFpsToggle',settings.showFps!==false);
 setSwitchState('invertCameraYToggle',Boolean(settings.invertCameraY));
 setSwitchState('realWorldTimeToggle',Boolean(settings.realWorldTime));
 setSwitchState('dayNightToggle',settings.dayNightCycle!==false);
 worldTimeOfDay=settings.realWorldTime?getRealWorldTimeNorm():(((Number(settings.timeOfDay)%1)+1)%1);
 if(!Number.isFinite(worldTimeOfDay))worldTimeOfDay=0.16;
 lastBgTime=-1;lastDayNightPushMs=-1;
 evaluateDayNight(worldTimeOfDay);
 syncTimeUi(true);
 syncWorldTabUi();
 applyUiDisplaySettings();
 syncFullscreenSwitch();
 setSwitchState('viewBobbingToggle',settings.viewBobbing);
 applySmoothLighting(settings.smoothLighting);
 setSwitchState('autoTransparencyToggle',settings.autoBlockTransparency);
 applyAutoTransparency(settings.autoBlockTransparency);
 setSwitchState('vibrationToggle',settings.controllerVibration);
 setSwitchState('soundEnabledToggle',settings.soundEnabled);
 setSwitchState('uiSoundsToggle',settings.uiSounds);
 setSwitchState('invertCursor',settings.invertCursor);
 if(crossEl)crossEl.classList.toggle('inverted',Boolean(settings.invertCursor));
 if(selectionModeSelectEl)selectionModeSelectEl.value=settings.selectionMode||'outline';
 if(highlightColorSelectEl)highlightColorSelectEl.value=settings.highlightColor||'black';
 if(outlineColorSelectEl)outlineColorSelectEl.value=(settings.outlineColor||'#000000').toLowerCase()==='#ffffff'?'white':'black';
 if(hudThemeSelectEl)hudThemeSelectEl.value=(settings.hudTheme==='dark-grey'||settings.hudTheme==='grey')?settings.hudTheme:'dark';
 if(languageSelectEl)languageSelectEl.value=settings.language||'en';
 if(shaderQualitySelectEl)shaderQualitySelectEl.value=(settings.shaderQuality==='high'||settings.shaderQuality==='ultra')?settings.shaderQuality:'standard';
 setSwitchState('enhancedShadersToggle',Boolean(settings.enhancedShaders));
 if(simulationDistanceSelectEl){
  const sdOptions=[4,6,8,10,12,16,20,24];
  const rawSd=Number(settings.simulationDistance)||16;
  const bestSd=sdOptions.reduce((a,b)=>Math.abs(b-rawSd)<Math.abs(a-rawSd)?b:a,16);
  simulationDistanceSelectEl.value=String(bestSd);
 }
 applyLanguage(settings.language||'en');
 if(playerNameInputEl)playerNameInputEl.value=settings.playerName||'Explorer';
 applySelectionStyle();
 updateSelectionThickness();
 applyCursorOutlineValue(settings.cursorOutline??1);
 if(cursorSizeEl){
  cursorSizeEl.value=String(settings.cursorSize??12);
  document.documentElement.style.setProperty('--cursor-size',(settings.cursorSize??12)+'px');
  if(crossEl)crossEl.style.setProperty('--cursor-size',(settings.cursorSize??12)+'px');
  if(cursorSizeVal)cursorSizeVal.value=(settings.cursorSize??12)+' px';
 }
 if(outlineWidthEl){outlineWidthEl.value=String(settings.outlineWidth);if(outlineWidthVal)outlineWidthVal.value=Number(settings.outlineWidth).toFixed(2);miningUniforms.uOutlineWidth.value=settings.outlineWidth}
 const pairs=[
  ['cameraFov','cameraFov','cameraFovVal','°'],['brightness','brightness','brightnessVal','%'],
  ['arrowTurn','arrowTurn','arrowTurnVal','×'],['speed','speed','speedVal',''],
  ['chunkSpeed','chunkSpeed','chunkSpeedVal','/f'],
  ['resolution','resolution','resolutionVal','%'],['cursorSensitivity','cursorSensitivity','cursorSensitivityVal','×'],
  ['shadowOpacity','shadowOpacity','shadowOpacityVal','%'],['shadowDistance','shadowDistance','shadowDistanceVal',' blocks'],
  ['fontSize','fontSize','fontSizeVal',' px'],['uiSize','uiSize','uiSizeVal','%'],['hudSize','hudSize','hudSizeVal','%'],['hudOpacity','hudOpacity','hudOpacityVal','%'],
  ['hotbarRadius','hotbarRadius','hotbarRadiusVal',' px'],['hotbarSlotAlpha','hotbarSlotAlpha','hotbarSlotAlphaVal','%'],
  ['invBgBlur','invBgBlur','invBgBlurVal',' px'],['invBgDim','invBgDim','invBgDimVal','%'],
  ['invScale','invScale','invScaleVal','%'],['invOpacity','invOpacity','invOpacityVal','%'],
  ['invSlotBorder','invSlotBorder','invSlotBorderVal',' px'],['invCornerRadius','invCornerRadius','invCornerRadiusVal',' px'],
  ['miningRange','miningRange','miningRangeVal',' blocks'],
  ['blockBreakDelay','blockBreakDelay','blockBreakDelayVal',' ms'],['selectionWidth','selectionWidth','selectionWidthVal',''],
  ['controllerCamSpeed','controllerCamSpeed','controllerCamSpeedVal','×'],
  ['hotbarHoldDelay','hotbarHoldDelay','hotbarHoldDelayVal',' ms'],
  ['hotbarCycleInterval','hotbarCycleInterval','hotbarCycleIntervalVal',' ms'],
  ['outlineDrawDistance','outlineDrawDistance','outlineDrawDistanceVal',''],
  ['maxRenderDistance','maxRenderDistance','maxRenderDistanceVal',' ch'],
  ['terrainOctaves','terrainOctaves','terrainOctavesVal',''],
  ['terrainFrequency','terrainFrequency','terrainFrequencyVal',''],
  ['terrainLacunarity','terrainLacunarity','terrainLacunarityVal',''],
  ['terrainPersistence','terrainPersistence','terrainPersistenceVal',''],
  ['terrainAmplitude','terrainAmplitude','terrainAmplitudeVal',''],
  ['terrainScale','terrainScale','terrainScaleVal','×'],
  ['terrainWarpStrength','terrainWarpStrength','terrainWarpStrengthVal',''],
  ['terrainMinHeight','terrainMinHeight','terrainMinHeightVal',''],
  ['terrainMaxHeight','terrainMaxHeight','terrainMaxHeightVal',''],
  ['tileGridOpacity','tileGridOpacity','tileGridOpacityVal','%'],
  ['fogStartPercent','fogStartPercent','fogStartPercentVal','%'],
  ['fogDensity','fogDensity','fogDensityVal','%'],
  ['fogHeightFalloff','fogHeightFalloff','fogHeightFalloffVal','%'],
  ['fogCutoffScale','fogCutoffScale','fogCutoffScaleVal','%'],
  ['shadowSoftness','shadowSoftness','shadowSoftnessVal','%'],
  ['shadowBias','shadowBias','shadowBiasVal','%'],
  ['shadowSunAngle','shadowSunAngle','shadowSunAngleVal','°'],
  ['masterVolume','masterVolume','masterVolumeVal','%'],
  ['sfxVolume','sfxVolume','sfxVolumeVal','%'],['footstepVolume','footstepVolume','footstepVolumeVal','%'],
  ['ambientVolume','ambientVolume','ambientVolumeVal','%'],['miningRadius','miningRadius','miningRadiusVal',' blocks'],
  ['miningHeight','miningHeight','miningHeightVal',' blocks'],['transparencyOpacity','transparencyOpacity','transparencyOpacityVal','%'],
  ['transparencyRadius','transparencyRadius','transparencyRadiusVal',' blocks'],['transparencyMaxDist','transparencyMaxDist','transparencyMaxDistVal',' blocks'],
  ['shaderSpecular','shaderSpecular','shaderSpecularVal','%'],['shaderRimLight','shaderRimLight','shaderRimLightVal','%'],
  ['shaderMicroDetail','shaderMicroDetail','shaderMicroDetailVal','%'],['shaderAerialScattering','shaderAerialScattering','shaderAerialScatteringVal','%'],
  ['shaderVibrancy','shaderVibrancy','shaderVibrancyVal','%'],['shaderSunBloom','shaderSunBloom','shaderSunBloomVal','%']
 ];
 for(const [id,k,out,suf] of pairs){
  const el=document.getElementById(id),o=document.getElementById(out);
  if(el)el.value=String(settings[k]);
  if(o)o.value=k==='miningRange'?(Math.round(settings[k])+(Math.round(settings[k])===1?' block':' blocks')):formatSettingValue(k,Number(settings[k]),suf);
 }
 if(terrainCliffStyleSelectEl)terrainCliffStyleSelectEl.value=settings.terrainCliffStyle==='stone'?'stone':'dirt';
 if(terrainBiomeZoomSelectEl)terrainBiomeZoomSelectEl.value=String([1600,3400,5600].includes(Number(settings.terrainBiomeMapSpan))?Number(settings.terrainBiomeMapSpan):3400);
 setSwitchState('terrainCavesToggle',settings.terrainCavesEnabled!==false);
 setSwitchState('terrainErosionToggle',settings.terrainErosionEnabled!==false);
 setSwitchState('terrainRiversToggle',settings.terrainRiversEnabled!==false);
 setSwitchState('tileGridEnabledToggle',settings.tileGridEnabled!==false);
 miningUniforms.uTileGridEnabled.value=settings.tileGridEnabled===false?0:1;
 miningUniforms.uTileGridOpacity.value=Math.max(0,Math.min(0.4,(Number.isFinite(Number(settings.tileGridOpacity))?Number(settings.tileGridOpacity):14)/100));
 miningUniforms.uSeaLevel.value=0;
 if(terrainSeedInputEl)terrainSeedInputEl.value=String(settings.terrainSeed??DEFAULT_TERRAIN_CONFIG.seed);
 if(terrainGraphs&&activeSettingsTab==='developer')terrainGraphs.render();
 if(fogColorModeSelectEl)fogColorModeSelectEl.value=['auto','warm','cool','crisp'].includes(settings.fogColorMode)?settings.fogColorMode:'auto';
 if(shadowColorTintSelectEl)shadowColorTintSelectEl.value=['cool','neutral','warm'].includes(settings.shadowColorTint)?settings.shadowColorTint:'cool';
 if(optPresetSelectEl)optPresetSelectEl.value=OPT_PRESETS[settings.optPreset]?settings.optPreset:'max';
 setSwitchState('adaptiveResolutionToggle',Boolean(settings.adaptiveResolution));
 setSwitchState('idleHalfRateToggle',Boolean(settings.idleHalfRate));
 if(maxPixelRatioSelectEl)maxPixelRatioSelectEl.value=String(settings.maxPixelRatio===1||settings.maxPixelRatio===1.5?settings.maxPixelRatio:2);
 if(shadowUpdateRateSelectEl)shadowUpdateRateSelectEl.value=String([1,2,4].includes(Number(settings.shadowUpdateRate))?Number(settings.shadowUpdateRate):1);
 if(shadowFilterModeSelectEl)shadowFilterModeSelectEl.value=(settings.shadowFilterMode==='hard'||settings.shadowFilterMode==='pcf4')?settings.shadowFilterMode:'pcf9';
 setSwitchState('outlinesEnabledToggle',settings.outlinesEnabled!==false);
 setSwitchState('ambientOcclusionToggle',settings.ambientOcclusion!==false);
 setSwitchState('simpleLightingToggle',Boolean(settings.simpleLighting));
 setSwitchState('blobShadowOnlyToggle',Boolean(settings.blobShadowOnly));
 setSwitchState('simpleFogToggle',Boolean(settings.simpleFog));
 setSwitchState('toneMappingCurveToggle',settings.toneMappingCurve!==false);
 setSwitchState('simpleTorchToggle',Boolean(settings.simpleTorch));
 setSwitchState('simpleCliffsToggle',Boolean(settings.simpleCliffs));
 setSwitchState('cameraOcclusionCheckToggle',settings.cameraOcclusionCheck!==false);
 setSwitchState('tightFarClipToggle',Boolean(settings.tightFarClip));
 if(blockParticlesSelectEl)blockParticlesSelectEl.value=(settings.blockParticles==='off'||settings.blockParticles==='reduced')?settings.blockParticles:'full';
 setSwitchState('hotbarHoldCycleToggle',settings.hotbarHoldCycle!==false);
 syncRenderBackendUi();
 if(typeof customDropdowns!=='undefined')customDropdowns.syncAll();
 applyOptimizationUniforms();
 applyShadowCircleDetail();
 updateAllChunkOutlineVisibility();
 const ho=document.getElementById('highlightOpacity'),hoVal=document.getElementById('highlightOpacityVal');
 if(ho)ho.value=String(settings.highlightOpacity);
 if(hoVal)hoVal.value=Math.round(settings.highlightOpacity*100)+'%';
 const dz=document.getElementById('controllerDeadzone'),dzVal=document.getElementById('controllerDeadzoneVal');
 if(dz)dz.value=String(settings.controllerDeadzone);
 if(dzVal)dzVal.value=Math.round(settings.controllerDeadzone*100)+'%';
 if(cursorCurveSelectEl)cursorCurveSelectEl.value=settings.cursorCurve||'smooth';
 drawCursorCurveGraph();
 setSwitchState('deviceDefaultKeyboardToggle',settings.deviceDefaultKeyboard===true);
 setSwitchState('virtualKeyboardToggle',settings.virtualKeyboard!==false);
 setSwitchState('vkHideWithKeyboardToggle',settings.vkHideWithKeyboard!==false);
 setSwitchState('vkShowHintsToggle',settings.vkShowHints!==false);
 setSwitchState('vkSoundsToggle',settings.vkSounds!==false);
 setSwitchState('vkVibrationToggle',settings.vkVibration!==false);
 const vks=document.getElementById('vkScale'),vksVal=document.getElementById('vkScaleVal');
 const vkScaleVal=Math.max(65,Math.min(125,Number(settings.vkScale)||90));
 if(vks)vks.value=String(vkScaleVal);
 if(vksVal)vksVal.value=vkScaleVal+'%';
 const vko=document.getElementById('vkOpacity'),vkoVal=document.getElementById('vkOpacityVal');
 const vkOpVal=Math.max(40,Math.min(100,Number(settings.vkOpacity)||92));
 if(vko)vko.value=String(vkOpVal);
 if(vkoVal)vkoVal.value=vkOpVal+'%';
 const vkPosEl=document.getElementById('vkPositionSelect');
 if(vkPosEl)vkPosEl.value=settings.vkPosition||'bottom-center';
 const vkLayEl=document.getElementById('vkLayoutSelect');
 if(vkLayEl)vkLayEl.value=settings.vkLayout==='abc'?'abc':'qwerty';
 const vkRepEl=document.getElementById('vkRepeatSpeedSelect');
 if(vkRepEl)vkRepEl.value=settings.vkRepeatSpeed||'normal';
 if(virtualKeyboard)virtualKeyboard.applySettings();
 const tcmEl=document.getElementById('touchControlsModeSelect');
 if(tcmEl)tcmEl.value=(settings.touchControlsMode==='on'||settings.touchControlsMode==='off')?settings.touchControlsMode:'auto';
 const tmsEl=document.getElementById('touchMoveStyleSelect');
 if(tmsEl)tmsEl.value=settings.touchMoveStyle==='dpad'?'dpad':'joystick';
 const tScEl=document.getElementById('touchScale'),tScVal=document.getElementById('touchScaleVal');
 const tScN=Math.max(60,Math.min(140,Math.round(Number(settings.touchScale)||100)));
 if(tScEl)tScEl.value=String(tScN);
 if(tScVal)tScVal.value=tScN+'%';
 const tOpEl=document.getElementById('touchOpacity'),tOpVal=document.getElementById('touchOpacityVal');
 const tOpN=Math.max(25,Math.min(100,Math.round(Number(settings.touchOpacity)||80)));
 if(tOpEl)tOpEl.value=String(tOpN);
 if(tOpVal)tOpVal.value=tOpN+'%';
 const tCsEl=document.getElementById('touchCamSensitivity'),tCsVal=document.getElementById('touchCamSensitivityVal');
 const tCsN=Math.max(0.3,Math.min(2.5,Number(settings.touchCamSensitivity)||1.0));
 if(tCsEl)tCsEl.value=String(tCsN);
 if(tCsVal)tCsVal.value=tCsN.toFixed(1)+'×';
 const tPdEl=document.getElementById('touchPlaceDelay'),tPdVal=document.getElementById('touchPlaceDelayVal');
 const tPdN=Math.max(250,Math.min(700,Math.round(Number(settings.touchPlaceDelay)||420)));
 if(tPdEl)tPdEl.value=String(tPdN);
 if(tPdVal)tPdVal.value=tPdN+' ms';
 setSwitchState('touchAutoSprintToggle',settings.touchAutoSprint!==false);
 setSwitchState('touchInvertYToggle',Boolean(settings.touchInvertY));
 setSwitchState('touchHapticsToggle',settings.touchHaptics!==false);
 setSwitchState('touchSwapLayoutToggle',Boolean(settings.touchSwapLayout));
 setSwitchState('touchHideOnControllerToggle',settings.touchHideOnController!==false);
 setSwitchState('touchHideOnKeyboardToggle',settings.touchHideOnKeyboard!==false);
 if(touchControls)touchControls.applySettings();
 syncNativeKeyboardMode();
 syncGameModeUi();
 document.querySelectorAll('#settings input[type="range"]').forEach(syncRangeFill);
 syncSettingsGameInfo();
 if(typeof customDropdowns!=='undefined')customDropdowns.syncAll();
 miningUniforms.uBrightness.value=Math.max(.5,Math.min(1.5,(Number(settings.brightness)??100)/100));
 miningUniforms.uShadowOpacity.value=Math.max(0,Math.min(1,(Number(settings.shadowOpacity)??55)/100));
 miningUniforms.uCaveRadius.value=settings.miningRadius??20;
 miningUniforms.uCaveHeight.value=settings.miningHeight??8;
 miningUniforms.uTransparencyOpacity.value=(settings.transparencyOpacity??70)/100;
 miningUniforms.uTransparencyRadius.value=settings.transparencyRadius??20;
 refreshKeybindLabels();
 selectedHotbarSlot=Math.max(0,Math.min(8,Math.round(Number(settings.hotbarSlot)||0)));
 renderHotbar();
 if(inventoryOpen)renderInventorySlots();
 applyFogOrFovSync();
 audio.updateAmbient(smoothPlayerSky);
}
function applyFogOrFovSync(){updateFogRange();applyFov()}
const touchControlsModeSelectEl=document.getElementById('touchControlsModeSelect');
if(touchControlsModeSelectEl){
 touchControlsModeSelectEl.addEventListener('change',()=>{
  audio.playUiClick();
  const v=touchControlsModeSelectEl.value;
  settings.touchControlsMode=(v==='on'||v==='off')?v:'auto';
  if(touchControls)touchControls.applySettings();
  saveSettings();
 });
}
const touchMoveStyleSelectEl=document.getElementById('touchMoveStyleSelect');
if(touchMoveStyleSelectEl){
 touchMoveStyleSelectEl.addEventListener('change',()=>{
  audio.playUiClick();
  settings.touchMoveStyle=touchMoveStyleSelectEl.value==='dpad'?'dpad':'joystick';
  if(touchControls)touchControls.applySettings();
  saveSettings();
 });
}
bindRange('touchScale','touchScale','touchScaleVal','%',()=>{if(touchControls)touchControls.applySettings()});
bindRange('touchOpacity','touchOpacity','touchOpacityVal','%',()=>{if(touchControls)touchControls.applySettings()});
bindRange('touchCamSensitivity','touchCamSensitivity','touchCamSensitivityVal','×');
bindRange('touchPlaceDelay','touchPlaceDelay','touchPlaceDelayVal',' ms');
bindSwitch('touchAutoSprintToggle',checked=>{settings.touchAutoSprint=checked});
bindSwitch('touchInvertYToggle',checked=>{settings.touchInvertY=checked});
bindSwitch('touchHapticsToggle',checked=>{settings.touchHaptics=checked});
bindSwitch('touchSwapLayoutToggle',checked=>{settings.touchSwapLayout=checked;if(touchControls)touchControls.applySettings()});
bindSwitch('touchHideOnControllerToggle',checked=>{settings.touchHideOnController=checked;if(touchControls)touchControls.applySettings()});
bindSwitch('touchHideOnKeyboardToggle',checked=>{settings.touchHideOnKeyboard=checked;if(touchControls)touchControls.applySettings()});
const customizeTouchBtnEl=document.getElementById('customizeTouchBtn');
if(customizeTouchBtnEl){
 customizeTouchBtnEl.addEventListener('click',()=>{
  audio.playUiClick();
  if(!touchControls)return;
  setSettingsOverlayVisible(false);
  touchControls.openLayoutEditor();
 });
}
syncAllSettingsToUi();

const performResetAllSettings=()=>{
 audio.playUiClick();
 stopListeningBind();
 resetGpHotbarHold();
 const prevTerrainVer=getTerrainConfigVersion();
 resetSettings();
 inventorySlots=createStarterInventorySlots();
 adaptiveResScale=1;
 lastDayNightPushMs=-1;lastBgTime=-1;lastBgBlend=-1;
 lastShadowPX=NaN;lastShadowDirtyVer=-1;lastShadowSunX=NaN;shadowFrameCounter=0;
 cachedCanvasRect=null;cachedOccludeKey='';cachedTransMeshKey='';
 lastStatsUpdate=0;lastStatsText='';lastHudShown=null;
 if(terrainRebuildTimer){clearTimeout(terrainRebuildTimer);terrainRebuildTimer=null;}
 const nextTerrainCfg=setTerrainConfig(buildTerrainConfigFromSettings());
 miningUniforms.uSeaLevel.value=nextTerrainCfg.seaLevel??0;
 broadcastTerrainConfigToWorkers(nextTerrainCfg);
 const terrainChanged=getTerrainConfigVersion()!==prevTerrainVer;
 syncAllSettingsToUi();
 if(terrainGraphs)terrainGraphs.render();
 applyFov();
 updateFogRange();
 if(terrainChanged){
  regenerateTerrainForConfig(true);
 }else{
  updateChunks(performance.now(),true);
  if(!settingsOpen){
   rebuildLoadedChunks();
  }
 }
};
const resetSettingsBtns=new Set(document.querySelectorAll('.js-reset-all-settings'));
const resetSettingsBtn=document.getElementById('resetSettingsBtn');
if(resetSettingsBtn)resetSettingsBtns.add(resetSettingsBtn);
for(const btn of resetSettingsBtns){
 btn.addEventListener('click',performResetAllSettings);
}
document.addEventListener('keyup',e=>{
 keys[e.code]=false;
 const kb=settings.keybinds||DEFAULT_KEYBINDS;
 if(e.code===kb.mineBlock)isMiningHeld=false;
 if(e.code===kb.moveForward)kbDoubleSprint=false;
});
renderer.domElement.addEventListener('wheel',e=>{
 if(!gameStarted||settingsOpen||inventoryOpen||(chatSystem&&chatSystem.isOpen()))return;
 e.preventDefault();
 if(e.shiftKey||e.altKey){
  const turnScale=Math.max(.25,Number(settings.arrowTurn)||1);
  const yInvert=settings.invertCameraY?-1:1;
  if(e.deltaX)cameraTargetYaw+=Math.max(-120,Math.min(120,e.deltaX))*.0022*turnScale;
  if(e.deltaY)cameraTargetPitch=clampCameraPitch(cameraTargetPitch-Math.max(-120,Math.min(120,e.deltaY))*.0016*turnScale*yInvert);
  return;
 }
 if(e.deltaY){
  if((wheelHotbarAccum>0&&e.deltaY<0)||(wheelHotbarAccum<0&&e.deltaY>0))wheelHotbarAccum=0;
  wheelHotbarAccum+=e.deltaY;
  if(Math.abs(wheelHotbarAccum)>=24){
   stepHotbar(wheelHotbarAccum>0?1:-1);
   wheelHotbarAccum=0;
  }
 }
},{passive:false});
let cursorX=getViewWidth()/2,cursorY=getViewHeight()/2,prevPtrX=null,prevPtrY=null;
function syncCursorFromScreenPos(x,y){
 const vw=Math.max(1,getViewWidth()),vh=Math.max(1,getViewHeight());
 cursorX=Math.max(0,Math.min(vw,x));
 cursorY=Math.max(0,Math.min(vh,y));
 mouseNDC.set((cursorX/vw)*2-1,-(cursorY/vh)*2+1);
 if(crossEl){crossEl.style.left=cursorX+'px';crossEl.style.top=cursorY+'px'}
}
function moveCursorByPointer(e,resetPrev=false){
 const [px,py]=toViewCoords(e.clientX,e.clientY);
 const sens=Math.max(.2,Math.min(10,Number(settings.cursorSensitivity)||1));
 if(Math.abs(sens-1)<.001){
  prevPtrX=px;prevPtrY=py;
  syncCursorFromScreenPos(px,py);
  return;
 }
 if(resetPrev||prevPtrX===null||prevPtrY===null){
  prevPtrX=px;prevPtrY=py;
  syncCursorFromScreenPos(cursorX,cursorY);
  return;
 }
 const dx=(px-prevPtrX)*sens;
 const dy=(py-prevPtrY)*sens;
 prevPtrX=px;prevPtrY=py;
 syncCursorFromScreenPos(cursorX+dx,cursorY+dy);
}
renderer.domElement.addEventListener('pointerdown',e=>{
 audio.unlock();
 if(settingsOpen||inventoryOpen||pauseMenuOpen||playerDead||!gameStarted||(chatSystem&&chatSystem.isOpen()))return;
 if(e.pointerType==="mouse"){
  if(settings.touchControlsMode!=='on'){
   document.body.classList.remove('touch-mode','touch-cursor-active');
  }
  moveCursorByPointer(e,false);
  e.preventDefault();
  if(e.button===1){pickBlockFromWorld();return}
  const kb=settings.keybinds||DEFAULT_KEYBINDS;
  const mCode='Mouse'+e.button;
  if(mCode===kb.mineBlock){isMiningHeld=true;edit(false);nextHoldMineAt=performance.now()+Math.max(50,Number(settings.blockBreakDelay)||260)}
  else if(mCode===kb.placeBlock){edit(true)}
  else if(e.button===0&&!kb.mineBlock.startsWith('Mouse')){isMiningHeld=true;edit(false);nextHoldMineAt=performance.now()+Math.max(50,Number(settings.blockBreakDelay)||260)}
  else if(e.button===2&&!kb.placeBlock.startsWith('Mouse')){edit(true)}
  return;
 }
 if(touchControls&&touchControls.isEnabled()){
  document.body.classList.add('touch-mode');
 }
 if(touchControls&&touchControls.handleCanvasPointerDown(e))return;
 moveCursorByPointer(e,true);
 const [px,py]=toViewCoords(e.clientX,e.clientY);
 dragging=true;dragMoved=false;lastPointerX=px;lastPointerY=py;
 try{renderer.domElement.setPointerCapture(e.pointerId)}catch{}
});
renderer.domElement.addEventListener('pointermove',e=>{
 if(e.pointerType==="mouse"){
  if(settings.touchControlsMode!=='on'){
   document.body.classList.remove('touch-mode','touch-cursor-active');
  }
  moveCursorByPointer(e,false);
  return;
 }
 if(touchControls&&touchControls.handleCanvasPointerMove(e))return;
 moveCursorByPointer(e,false);
});
renderer.domElement.addEventListener('pointerup',e=>{
 if(e.pointerType!=="mouse"&&touchControls&&touchControls.handleCanvasPointerUp(e))return;
 moveCursorByPointer(e,false);
 const kb=settings.keybinds||DEFAULT_KEYBINDS;
 if(e.button===0||('Mouse'+e.button)===kb.mineBlock)isMiningHeld=false;
 if(!dragging)return;dragging=false;
 if(!dragMoved&&!settingsOpen&&!inventoryOpen&&!playerDead&&e.pointerType!=="mouse")edit(true);
});
renderer.domElement.addEventListener('pointercancel',e=>{
 if(touchControls)touchControls.handleCanvasPointerCancel(e);
 dragging=false;isMiningHeld=false;isTouchMiningHeld=false;
});
addEventListener('blur',()=>{isMiningHeld=false;isTouchMiningHeld=false;if(touchControls)touchControls.cancelAll()});
renderer.domElement.addEventListener('contextmenu',e=>e.preventDefault());
// Shared voxel-world collision and support queries. Terrain and edits use the same block() data.
function playerCollidesAt(px,py,pz){
 const eps=1e-5,minX=Math.floor(px-PLAYER_RADIUS),maxX=Math.floor(px+PLAYER_RADIUS-eps);
 const minY=Math.floor(py-PLAYER_BOTTOM+eps),maxY=Math.floor(py+PLAYER_TOP-eps);
 const minZ=Math.floor(pz-PLAYER_RADIUS),maxZ=Math.floor(pz+PLAYER_RADIUS-eps);
 for(let x=minX;x<=maxX;x++)for(let y=minY;y<=maxY;y++)for(let z=minZ;z<=maxZ;z++){
  if(isSolidBlockType(block(x,y,z)))return true;
 }
 return false;
}
function groundTopAt(px,pz,maxSupportY){
 let top=MIN_Y;
 const r=PLAYER_RADIUS*.82;
 const capped=typeof maxSupportY==='number'&&Number.isFinite(maxSupportY);
 const maxBlockY=capped?Math.floor(maxSupportY-1e-4):MAX;
 for(let i=0;i<5;i++){
  const ox=i===0?0:(i<3?-1:1),oz=i===0?0:((i===1||i===3)?-1:1);
  const x=Math.floor(px+ox*r),z=Math.floor(pz+oz*r);
  let y=Math.min(MAX,Math.max(height(x,z),columnEditTops.get(colKey(x,z))??MIN_Y-1));
  if(capped)y=Math.min(y,maxBlockY);
  while(y>=MIN_Y&&!isSolidBlockType(block(x,y,z)))y--;
  if(y>=MIN_Y)top=Math.max(top,y+1);
 }
 return top;
}
function cachedGroundTopAt(px,pz,maxSupportY){
 const r=PLAYER_RADIUS*.82;
 const cap=typeof maxSupportY==='number'&&Number.isFinite(maxSupportY)?Math.floor(maxSupportY-1e-4):1e9;
 const fx=Math.floor(px),fz=Math.floor(pz);
 const minX=Math.floor(px-r),maxX=Math.floor(px+r),minZ=Math.floor(pz-r),maxZ=Math.floor(pz+r);
 if(groundProbeDirty||cap!==gpCap||fx!==gpFloorX||fz!==gpFloorZ||minX!==gpMinX||maxX!==gpMaxX||minZ!==gpMinZ||maxZ!==gpMaxZ){
  cachedGroundTop=groundTopAt(px,pz,maxSupportY);
  gpCap=cap;gpFloorX=fx;gpFloorZ=fz;gpMinX=minX;gpMaxX=maxX;gpMinZ=minZ;gpMaxZ=maxZ;
  groundProbeDirty=false;
 }
 return cachedGroundTop;
}
const gpPrevButtons=new Map(),gpStickL=[0,0],gpStickR=[0,0];
let gpMoveX=0,gpMoveY=0,gpJumpHeld=false,gpDownHeld=false,gpMineHeld=false,gpPlaceHeld=false,nextGpPlaceAt=0;
let preferredGpIndex=-1,activeGamepadRef=null,gpSuppressA=false,gpSuppressB=false;
let gpDpadMode='buttons',gpDpadSprint=false;

function applyWorldTimeImmediate(t,keepRealTime=false){
 if(!keepRealTime&&settings.realWorldTime){
  settings.realWorldTime=false;
  setSwitchState('realWorldTimeToggle',false);
 }
 worldTimeOfDay=((t%1)+1)%1;
 settings.timeOfDay=worldTimeOfDay;
 lastBgTime=-1;lastDayNightPushMs=-1;
 evaluateDayNight(worldTimeOfDay);
 syncTimeUi(true);
 saveSettings();
}
function teleportPlayer(x,y,z){
 player.x=x;player.y=y;player.z=z;prevPlayerX=x;prevPlayerY=y;prevPlayerZ=z;vy=0;grounded=false;groundProbeDirty=true;physicsTickAccum=0;
 updateCamera(0.016);
 updateChunks(performance.now(),true);
 processChunkQueue();
}
virtualKeyboard=createVirtualKeyboard({
 getSettings:()=>settings,
 onSound:()=>audio.playUiClick(),
 onRumble:(d,w,s)=>triggerGpRumble(d,w,s),
 onOpenSettings:()=>{
  if(chatSystem&&chatSystem.isOpen())chatSystem.close();
  openSettingsSession();
  if(typeof selectSettingsTab==='function')selectSettingsTab('keyboard');
 },
 onLayoutChange:next=>{
  settings.vkLayout=next==='abc'?'abc':'qwerty';
  const el=document.getElementById('vkLayoutSelect');
  if(el)el.value=settings.vkLayout;
  if(typeof customDropdowns!=='undefined')customDropdowns.syncAll();
  saveSettings();
 }
});
chatSystem=createChatSystem(()=>({
 getPlayerName:()=>settings.playerName||'Explorer',
 getSeed:()=>WORLD_SEED,
 getPos:()=>({x:player.x,y:player.y,z:player.z,yawDeg:((cameraYaw*180/Math.PI)%360+360)%360}),
 teleport:teleportPlayer,
 respawn:()=>{const sy=groundTopAt(0,0)+PLAYER_BOTTOM;teleportPlayer(0,sy,0);return {x:0,y:sy,z:0}},
 getTimeLabel:()=>formatWorldTimeLabel(worldTimeOfDay),
 setTime:applyWorldTimeImmediate,
 setRealTime:v=>{setRealWorldTimeEnabled(v!==false)},
 getTickInfo,
 setTickSpeed,
 toggleDebugInfo,
 setFly:v=>{if(v===null)toggleFly();else if(v)enableFly();else disableFly();return fly},
 getSpeed:()=>settings.speed,
 setSpeed:v=>{settings.speed=v;const el=document.getElementById('speed');if(el)el.value=String(v);const ov=document.getElementById('speedVal');if(ov)ov.value=String(v);saveSettings()},
 getFov:()=>settings.cameraFov,
 setFov:v=>{settings.cameraFov=Math.max(5,Math.min(115,v));applyFov();updateChunks(performance.now(),true);const el=document.getElementById('cameraFov');if(el)el.value=String(Math.round(settings.cameraFov));const ov=document.getElementById('cameraFovVal');if(ov)ov.value=Math.round(settings.cameraFov)+'°';saveSettings()},
 getRenderDistance:()=>autoRenderDist,
 setRenderDistance:()=>{updateFogRange();updateChunks(performance.now(),true)},
 getFpsInfo:()=>({fps,maxFps:settings.maxFps}),
 setMaxFps:v=>{applyMaxFps(v);if(typeof customDropdowns!=='undefined')customDropdowns.syncAll();nextFrameDeadline=0;scheduleNextFrame();saveSettings()},
 setFog:v=>{const next=v===null?!settings.fogEnabled:v;settings.fogEnabled=next;setSwitchState('fogToggle',next);miningUniforms.uFogEnabled.value=next?1:0;applyFov();saveSettings();return next},
 setShadows:v=>{const next=v===null?!settings.shadowsEnabled:v;applyShadowsEnabled(next);saveSettings();return next},
 setDayNight:v=>{const next=v===null?!settings.dayNightCycle:v;settings.dayNightCycle=next;setSwitchState('dayNightToggle',next);saveSettings();return next},
 setMining:v=>{const next=v===null?!miningMode:v;setMiningMode(next);updateCameraOcclusion();refreshTarget();return miningMode},
 getGameMode:()=>settings.gameMode||'creative',
 setGameMode:m=>setGameMode(m),
 giveItem:(rawQuery,count=64)=>{
  const q=String(rawQuery||'').trim().toLowerCase().replace(/[\s-]+/g,'_');
  const clean=q.replace(/_/g,'');
  const match=ITEMS.find(it=>it.id===q)||ITEMS.find(it=>it.name.toLowerCase().replace(/\s+/g,'_')===q)||ITEMS.find(it=>it.id.replace(/_/g,'').includes(clean)||it.name.toLowerCase().replace(/\s+/g,'').includes(clean));
  if(!match)return {ok:false,error:`Unknown item "${rawQuery}".`};
  const cnt=Math.max(1,Math.min(match.maxStack||64,Math.round(Number(count)||match.maxStack||64)));
  giveItemToInventory(match.id,cnt);
  return {ok:true,id:match.id,name:match.name,count:cnt};
 },
 getAmpeSnapshot:()=>ampe.snapshot(),
 playSound:()=>audio.playUiClick()
}),{
 onOpenChange:(isOpen,inputEl)=>{
  document.body.classList.toggle('chat-open',Boolean(isOpen));
  if(isOpen){isTouchMiningHeld=false;if(touchControls)touchControls.cancelAll()}
  syncNativeKeyboardMode();
  if(isOpen&&shouldShowVirtualKeyboard()){
   virtualKeyboard.open(inputEl,{
    mode:'chat',
    title:'Keyboard',
    onSubmit:()=>{gpSuppressA=true;gpSuppressB=true;chatSystem.submit()},
    onCancel:()=>{gpSuppressA=true;gpSuppressB=true;chatSystem.close()},
    onInput:()=>chatSystem.syncInput(),
    onAutocomplete:()=>chatSystem.autocompleteTop(),
    hasSuggestions:()=>chatSystem.hasSuggestions()
   });
  }else if(!isOpen&&virtualKeyboard.getActiveInput()===inputEl){
   virtualKeyboard.close();
  }
 },
 onRequestKeyboard:(inputEl,openOnly=false)=>{
  if(!virtualKeyboard)return;
  if(!openOnly&&virtualKeyboard.isOpen()&&virtualKeyboard.getActiveInput()===inputEl){
   virtualKeyboard.close();
  }else{
   virtualKeyboard.open(inputEl,{
    mode:'chat',
    title:'Keyboard',
    onSubmit:()=>{gpSuppressA=true;gpSuppressB=true;chatSystem.submit()},
    onCancel:()=>{gpSuppressA=true;gpSuppressB=true;chatSystem.close()},
    onInput:()=>chatSystem.syncInput(),
    onAutocomplete:()=>chatSystem.autocompleteTop(),
    hasSuggestions:()=>chatSystem.hasSuggestions()
   });
  }
 },
 isDeviceKeyboardEnabled:()=>settings.deviceDefaultKeyboard===true,
 onToggleDeviceKeyboard:()=>{
  settings.deviceDefaultKeyboard=settings.deviceDefaultKeyboard!==true;
  settings.blockNativeKeyboard=!settings.deviceDefaultKeyboard;
  setSwitchState('deviceDefaultKeyboardToggle',settings.deviceDefaultKeyboard);
  if(settings.deviceDefaultKeyboard&&virtualKeyboard&&virtualKeyboard.isOpen())virtualKeyboard.close();
  syncNativeKeyboardMode();
  saveSettings();
  showHotbarToast(settings.deviceDefaultKeyboard?'Device Keyboard: ON':'In-Game Keyboard: ON');
 },
 onOpenKeyboardSettings:()=>{
  openSettingsSession();
  if(typeof selectSettingsTab==='function')selectSettingsTab('keyboard');
 },
 onHardwareKey:recordHardwareKey
});
touchControls=createTouchControls({
 settings,
 canvas:renderer.domElement,
 toViewCoords,
 toViewRect,
 getViewWidth,
 getViewHeight,
 onToggleFly:()=>{audio.playUiClick();toggleFly();showHotbarToast(fly?'Flight: ON':'Flight: OFF')},
 onToggleMining:()=>{audio.playUiClick();toggleMiningMode();showHotbarToast(miningMode?'Mining View: ON':'Mining View: OFF')},
 onResetCamera:()=>{audio.playUiClick();camInertiaYaw=0;camInertiaPitch=0;cameraTargetYaw=ISO_YAW;cameraTargetPitch=.82;showHotbarToast('Camera Reset')},
 onOpenChat:()=>{audio.playUiClick();if(chatSystem)chatSystem.open('')},
 onOpenSettings:()=>{audio.playUiClick();togglePauseMenu()},
 onRotateCamera:(dYaw,dPitch)=>{
  cameraTargetYaw+=dYaw;
  cameraTargetPitch=clampCameraPitch(cameraTargetPitch+dPitch);
 },
 onCameraInertia:(vYaw,vPitch)=>{
  camInertiaYaw=vYaw;
  camInertiaPitch=vPitch;
 },
 onZoomFov:(deltaFov)=>{
  const next=Math.max(5,Math.min(100,Number(settings.cameraFov||55)+deltaFov));
  settings.cameraFov=next;
  applyFov();
  const fovEl=document.getElementById('cameraFov'),fovOut=document.getElementById('cameraFovVal');
  if(fovEl){fovEl.value=String(Math.round(next));syncRangeFill(fovEl)}
  if(fovOut)fovOut.value=Math.round(next)+'°';
 },
 onMoveCursor:(e,resetPrev)=>moveCursorByPointer(e,resetPrev),
 onTapWorld:()=>{if(!settingsOpen&&!inventoryOpen&&!pauseMenuOpen&&gameStarted&&!(chatSystem&&chatSystem.isOpen()))edit(true)},
 onHoldMineStart:()=>{
  if(!settingsOpen&&!inventoryOpen&&!pauseMenuOpen&&gameStarted&&!(chatSystem&&chatSystem.isOpen())){
   isTouchMiningHeld=true;
   edit(false);
   nextHoldMineAt=performance.now()+Math.max(50,Number(settings.blockBreakDelay)||260);
  }
 },
 onHoldMineEnd:()=>{isTouchMiningHeld=false},
 onTouchCursorActive:active=>{document.body.classList.toggle('touch-cursor-active',Boolean(active))},
 onSaveSettings:()=>{saveSettings();showHotbarToast('Touch layout saved')},
 onEditorClose:()=>{
  setSettingsOverlayVisible(true);
  if(typeof selectSettingsTab==='function')selectSettingsTab('touch');
 },
 isBlocked:()=>!gameStarted||playerDead||settingsOpen||inventoryOpen||pauseMenuOpen||Boolean(chatSystem&&chatSystem.isOpen())||Boolean(touchControls&&touchControls.isEditingLayout()),
 isFlying:()=>fly,
 isMiningOn:()=>miningMode,
 isControllerConnected:()=>hasAnyConnectedGamepad(),
 isKeyboardConnected:()=>physicalKeyboardDetected
});
function hasAnyConnectedGamepad(){
 if(gpCursorConnected)return true;
 if(typeof navigator!=='undefined'&&typeof navigator.getGamepads==='function'){
  try{
   const pads=navigator.getGamepads();
   if(pads){for(let i=0;i<pads.length;i++){if(pads[i]&&pads[i].connected)return true}}
  }catch{}
 }
 return false;
}
syncNativeKeyboardMode();
function gpPressed(gp,idx,threshold=.35){
 const b=gp.buttons&&gp.buttons[idx];
 if(!b)return false;
 return b.pressed||(typeof b.value==='number'&&b.value>threshold);
}
function gpJustPressed(gp,key,idx,threshold=.35){
 const now=gpPressed(gp,idx,threshold);
 const prev=gpPrevButtons.get(key)||false;
 gpPrevButtons.set(key,now);
 return now&&!prev;
}
function gpTriggerPressed(gp,btnIdx,axisIdx){
 if(gp.buttons&&gp.buttons[btnIdx])return gpPressed(gp,btnIdx,.35);
 if(gp.mapping!=='standard'&&gp.axes&&gp.axes.length>axisIdx){
  const v=gp.axes[axisIdx];
  return typeof v==='number'&&v>.35;
 }
 return false;
}
function gpDpadPressed(gp,dir){
 const btnIdx=dir==='up'?12:dir==='down'?13:dir==='left'?14:15;
 if(gpPressed(gp,btnIdx,.45))return true;
 if(gp.mapping!=='standard'||!gp.buttons||gp.buttons.length<=15){
  const axes=gp.axes||[];
  if(axes.length>=10&&typeof axes[9]==='number'&&Math.abs(axes[9])<=1.1){
   const h=axes[9];
   if(dir==='up')return (h>=-1.05&&h<=-.55)||(h>=.85&&h<=1.05);
   if(dir==='right')return h>=-.85&&h<=-.05;
   if(dir==='down')return h>=-.25&&h<=.55;
   if(dir==='left')return h>=.30&&h<=1.05;
  }
  if(axes.length>=8&&(!gp.buttons||gp.buttons.length<16)){
   if(dir==='left')return axes[6]<-.5;
   if(dir==='right')return axes[6]>.5;
   if(dir==='up')return axes[7]<-.5;
   if(dir==='down')return axes[7]>.5;
  }
 }
 return false;
}
function triggerGpRumble(duration=28,weak=.18,strong=.08){
 if(!settings.controllerVibration||!activeGamepadRef)return;
 const act=activeGamepadRef.vibrationActuator;
 if(!act||typeof act.playEffect!=='function')return;
 try{
  act.playEffect(act.type||'dual-rumble',{startDelay:0,duration,weakMagnitude:weak,strongMagnitude:strong}).catch(()=>{});
 }catch{}
}
function selectActiveGamepad(pads){
 if(!pads)return null;
 let fallback=null,fallbackScore=-1;
 for(let i=0;i<pads.length;i++){
  const p=pads[i];
  if(!p||!p.connected)continue;
  const btns=p.buttons||[],axes=p.axes||[];
  if(!btns.length&&!axes.length)continue;
  let hasInput=false;
  for(let b=0;b<btns.length;b++){if(btns[b]&&(btns[b].pressed||btns[b].value>.35)){hasInput=true;break}}
  if(!hasInput){for(let a=0;a<Math.min(axes.length,4);a++){if(Math.abs(axes[a]||0)>.3){hasInput=true;break}}}
  if(hasInput){preferredGpIndex=p.index;return p}
  const score=(p.index===preferredGpIndex?100:0)+(p.mapping==='standard'?20:0)+Math.min(18,btns.length);
  if(score>fallbackScore){fallbackScore=score;fallback=p}
 }
 return fallback;
}
const gpCursorEl=document.getElementById('gpCursor');
const settingsSidebarEl=document.querySelector('.settings-sidebar');
let gpCursorX=getViewWidth()/2,gpCursorY=getViewHeight()/2,gpCursorVisible=false;
let gpHoverEl=null,gpGrabbedRange=null,gpGrabbedCurveCanvas=null,gpNavRepeatAt=0,gpAdjustRepeatAt=0;
function positionGpCursor(){
 if(!gpCursorEl)return;
 const grabbing=Boolean(gpGrabbedRange||gpGrabbedCurveCanvas);
 const ox=grabbing?11:3,oy=grabbing?11:2;
 gpCursorEl.style.display='block';
 gpCursorEl.style.transform=`translate(${Math.round(gpCursorX-ox)}px,${Math.round(gpCursorY-oy)}px)`;
}
function setGpHover(el){
 if(gpHoverEl===el)return;
 if(gpHoverEl)gpHoverEl.classList.remove('gp-hover');
 gpHoverEl=el;
 if(gpHoverEl)gpHoverEl.classList.add('gp-hover');
}
function releaseGpGrab(){
 if(gpGrabbedRange){
  gpGrabbedRange.classList.remove('gp-grabbed');
  gpGrabbedRange.dispatchEvent(new Event('change',{bubbles:true}));
  gpGrabbedRange=null;
 }
 if(gpGrabbedCurveCanvas){
  gpGrabbedCurveCanvas.classList.remove('gp-grabbed');
  gpGrabbedCurveCanvas=null;
  if(curveDragIdx>=0){
   curveDragIdx=-1;
   drawCursorCurveGraph();
   saveSettings();
  }
 }
 if(gpCursorEl)gpCursorEl.classList.remove('gp-grabbing');
 if(gpCursorVisible)positionGpCursor();
}
function hideGpCursor(){
 releaseGpGrab();
 setGpHover(null);
 gpCursorVisible=false;
 if(gpCursorEl)gpCursorEl.style.display='none';
}
function getActiveGpPanel(){
 if(settingsOpen)return settingsPanelEl||panel;
 if(inventoryOpen)return invShellEl||invPanelEl;
 return null;
}
function showGpCursorAtPanelCenter(){
 const ap=getActiveGpPanel();
 if(!ap)return;
 const r=toViewRect(ap.getBoundingClientRect());
 if(!r.width||!r.height)return;
 gpCursorX=r.left+r.width*.5;
 gpCursorY=r.top+Math.min(r.height*.32,120);
 if(inventoryOpen){gpCursorX=r.left+r.width*.5;gpCursorY=r.top+r.height*.62}
 gpCursorVisible=true;
 positionGpCursor();
 updateGpSettingsHover();
}
function getGpSettingsControls(){
 if(settingsOpen&&typeof customDropdowns!=='undefined'&&customDropdowns.isOpen()){
  const dm=customDropdowns.getMenu();
  if(dm)return [...dm.querySelectorAll('button.mc-dd-option:not(:disabled)')];
 }
 const ap=getActiveGpPanel();
 if(!ap)return [];
 return [...ap.querySelectorAll('button:not(:disabled), select:not(.mc-select-native-hidden), input[type=range], input[type=checkbox], input[type=text], input[type=search], canvas#cursorCurveCanvas')].filter(el=>{
  const r=el.getBoundingClientRect();
  return el.offsetParent!==null&&r.width>0&&r.height>0;
 });
}
function resolveGpControlAt(x,y){
 const [sx,sy]=fromViewCoords(x,y);
 let el=document.elementFromPoint(sx,sy);
 if(!el)return null;
 if(settingsOpen&&typeof customDropdowns!=='undefined'&&customDropdowns.isOpen()){
  const dm=customDropdowns.getMenu();
  if(dm&&dm.contains(el)){
   const opt=el.closest('button.mc-dd-option:not(:disabled)');
   if(opt)return opt;
  }
 }
 const ap=getActiveGpPanel();
 if(!ap||!ap.contains(el))return null;
 const direct=el.closest('button, select:not(.mc-select-native-hidden), input[type=range], input[type=checkbox], input[type=text], input[type=search], canvas#cursorCurveCanvas');
 if(direct&&ap.contains(direct))return direct;
 const lbl=el.closest('label');
 if(lbl&&ap.contains(lbl)){
  const inner=lbl.querySelector('button.mc-dd-trigger, select:not(.mc-select-native-hidden), input[type=range], input[type=checkbox], input[type=text], input[type=search], button');
  if(inner)return inner;
 }
 return null;
}
function updateGpSettingsHover(){
 if((!settingsOpen&&!inventoryOpen)||!gpCursorVisible){setGpHover(null);return}
 setGpHover(resolveGpControlAt(gpCursorX,gpCursorY));
}
function moveGpCursorToControl(el){
 const ap=getActiveGpPanel();
 if(!el||!ap)return;
 el.scrollIntoView({block:'nearest'});
 const r=toViewRect(el.getBoundingClientRect());
 const pr=toViewRect(ap.getBoundingClientRect());
 gpCursorX=Math.max(pr.left+8,Math.min(pr.right-8,r.left+r.width*.5));
 gpCursorY=Math.max(pr.top+8,Math.min(pr.bottom-8,r.top+r.height*.5));
 gpCursorVisible=true;
 positionGpCursor();
 setGpHover(el);
}
function applyGpRangeValue(el,nextVal){
 const min=Number(el.min)||0,max=Number(el.max)||100;
 const step=Number(el.step)||1;
 const clamped=Math.max(min,Math.min(max,nextVal));
 const snapped=Math.round((clamped-min)/step)*step+min;
 const decimals=(String(step).split('.')[1]||'').length;
 const finalVal=Number(Math.max(min,Math.min(max,snapped)).toFixed(decimals));
 if(Number(el.value)!==finalVal){
  el.value=String(finalVal);
  el.dispatchEvent(new Event('input',{bubbles:true}));
 }
}
function setGpRangeFromCursorX(el){
 const r=toViewRect(el.getBoundingClientRect());
 if(r.width<=0)return;
 const frac=Math.max(0,Math.min(1,(gpCursorX-r.left)/r.width));
 const min=Number(el.min)||0,max=Number(el.max)||100;
 applyGpRangeValue(el,min+(max-min)*frac);
}
function updateGpCurveFromCursor(canvas,isGrabStart){
 if(!canvas)return;
 const r=toViewRect(canvas.getBoundingClientRect());
 const padL=22,padR=14,padT=12,padB=18;
 const gw=Math.max(1,r.width-padL-padR),gh=Math.max(1,r.height-padT-padB);
 const u=Math.max(0,Math.min(1,(gpCursorX-r.left-padL)/gw));
 const v=Math.max(0,Math.min(1,1-(gpCursorY-r.top-padT)/gh));
 const pts=getCustomCurvePoints();
 if(!Array.isArray(settings.cursorCurvePoints)||settings.cursorCurvePoints.length!==3){
  settings.cursorCurvePoints=pts;
 }
 if(isGrabStart){
  let bestIdx=-1,bestD=1e9;
  for(let i=0;i<pts.length;i++){
   const dx=(pts[i].x-u)*r.width,dy=(pts[i].y-v)*r.height;
   const d=Math.hypot(dx,dy);
   if(d<bestD){bestD=d;bestIdx=i}
  }
  if(bestIdx<0||bestD>48)bestIdx=u<0.38?0:(u>0.62?2:1);
  curveDragIdx=bestIdx;
  settings.cursorCurve='custom';
  if(cursorCurveSelectEl)cursorCurveSelectEl.value='custom';
  if(typeof customDropdowns!=='undefined')customDropdowns.syncAll();
 }
 if(curveDragIdx<0)return;
 const activePts=settings.cursorCurvePoints;
 const minX=curveDragIdx===0?0.06:activePts[curveDragIdx-1].x+0.06;
 const maxX=curveDragIdx===2?0.94:activePts[curveDragIdx+1].x-0.06;
 activePts[curveDragIdx].x=Math.max(minX,Math.min(maxX,Number(u.toFixed(2))));
 activePts[curveDragIdx].y=Math.max(0,Math.min(1,Number(v.toFixed(2))));
 drawCursorCurveGraph();
 saveSettings();
}
function nudgeGpCurveHandle(canvas,dx,dy){
 if(!canvas||curveDragIdx<0||!Array.isArray(settings.cursorCurvePoints))return;
 const pts=settings.cursorCurvePoints;
 const minX=curveDragIdx===0?0.06:pts[curveDragIdx-1].x+0.06;
 const maxX=curveDragIdx===2?0.94:pts[curveDragIdx+1].x-0.06;
 pts[curveDragIdx].x=Math.max(minX,Math.min(maxX,Number((pts[curveDragIdx].x+dx).toFixed(2))));
 pts[curveDragIdx].y=Math.max(0,Math.min(1,Number((pts[curveDragIdx].y+dy).toFixed(2))));
 const r=toViewRect(canvas.getBoundingClientRect());
 const padL=22,padR=14,padT=12,padB=18;
 const gw=Math.max(1,r.width-padL-padR),gh=Math.max(1,r.height-padT-padB);
 gpCursorX=r.left+padL+pts[curveDragIdx].x*gw;
 gpCursorY=r.top+padT+(1-pts[curveDragIdx].y)*gh;
 positionGpCursor();
 drawCursorCurveGraph();
 saveSettings();
}
function findHorizontalNeighborControl(target,dir){
 if(!target)return null;
 const controls=getGpSettingsControls().filter(el=>!el.classList.contains('settings-tab'));
 const tr=toViewRect(target.getBoundingClientRect());
 const tcx=tr.left+tr.width*.5,tcy=tr.top+tr.height*.5;
 let best=null,bestDist=1e9;
 for(const el of controls){
  if(el===target)continue;
  const r=toViewRect(el.getBoundingClientRect());
  const cy=r.top+r.height*.5;
  if(Math.abs(cy-tcy)>Math.max(22,Math.min(tr.height,r.height)*0.9))continue;
  const cx=r.left+r.width*.5;
  const dx=cx-tcx;
  if(dir>0&&dx<=12)continue;
  if(dir<0&&dx>=-12)continue;
  const dist=Math.abs(dx)+Math.abs(cy-tcy)*2;
  if(dist<bestDist){bestDist=dist;best=el}
 }
 return best;
}
function activateGpHovered(){
 if(!gpHoverEl)return;
 if(gpHoverEl.tagName==='BUTTON'){
  const closing=gpHoverEl.id==='closeSettingsTop';
  gpHoverEl.click();
  if(closing)gpSuppressA=true;
  else updateGpSettingsHover();
 }else if(gpHoverEl.tagName==='SELECT'){
  gpHoverEl.selectedIndex=(gpHoverEl.selectedIndex+1)%gpHoverEl.options.length;
  gpHoverEl.dispatchEvent(new Event('change',{bubbles:true}));
 }else if(gpHoverEl.type==='checkbox'){
  gpHoverEl.checked=!gpHoverEl.checked;
  gpHoverEl.dispatchEvent(new Event('change',{bubbles:true}));
 }else if(gpHoverEl.type==='text'||gpHoverEl.type==='search'){
  const targetInput=gpHoverEl;
  const isSearch=targetInput.type==='search';
  syncNativeKeyboardMode();
  if(shouldShowVirtualKeyboard()&&virtualKeyboard){
   virtualKeyboard.open(targetInput,{
    mode:'text',
    title:isSearch?'Search Settings':(targetInput.id==='playerNameInput'?'Player Name':'Edit Text'),
    onSubmit:()=>{gpSuppressA=true;gpSuppressB=true;if(!isSearch)saveSettings();if(document.activeElement===targetInput)targetInput.blur()},
    onCancel:()=>{gpSuppressA=true;gpSuppressB=true;if(document.activeElement===targetInput)targetInput.blur()}
   });
  }else{
   targetInput.focus();
  }
 }else if(gpHoverEl.type==='range'){
  if(gpGrabbedRange===gpHoverEl){
   releaseGpGrab();
  }else{
   releaseGpGrab();
   gpGrabbedRange=gpHoverEl;
   gpGrabbedRange.classList.add('gp-grabbed');
   if(gpCursorEl)gpCursorEl.classList.add('gp-grabbing');
   positionGpCursor();
   setGpRangeFromCursorX(gpGrabbedRange);
  }
 }else if(gpHoverEl.id==='cursorCurveCanvas'){
  if(gpGrabbedCurveCanvas===gpHoverEl){
   releaseGpGrab();
  }else{
   releaseGpGrab();
   gpGrabbedCurveCanvas=gpHoverEl;
   gpGrabbedCurveCanvas.classList.add('gp-grabbed');
   if(gpCursorEl)gpCursorEl.classList.add('gp-grabbing');
   updateGpCurveFromCursor(gpGrabbedCurveCanvas,true);
   positionGpCursor();
  }
 }
}
let gpHotbarHoldDir=0,gpHotbarNextAt=0;
function resetGpHotbarHold(){
 gpHotbarHoldDir=0;
 gpHotbarNextAt=0;
}
function handleGpHotbarInput(gp,id,gb,now){
 const prevBtn=typeof gb.hotbarPrev==='number'?gb.hotbarPrev:4;
 const nextBtn=typeof gb.hotbarNext==='number'?gb.hotbarNext:5;
 const prevJust=gpBindJustPressed(gp,id,prevBtn);
 const nextJust=gpBindJustPressed(gp,id,nextBtn);
 const prevHeld=gpBindPressed(gp,prevBtn);
 const nextHeld=gpBindPressed(gp,nextBtn);
 const holdDelay=Math.max(120,Math.min(600,Number(settings.hotbarHoldDelay)||250));
 const cycleInterval=Math.max(40,Math.min(250,Number(settings.hotbarCycleInterval)||95));
 if(prevJust){
  stepHotbar(-1);
  gpHotbarHoldDir=-1;
  gpHotbarNextAt=now+holdDelay;
  return;
 }
 if(nextJust){
  stepHotbar(1);
  gpHotbarHoldDir=1;
  gpHotbarNextAt=now+holdDelay;
  return;
 }
 const dir=(prevHeld&&!nextHeld)?-1:(nextHeld&&!prevHeld)?1:0;
 if(dir===0||settings.hotbarHoldCycle===false){
  resetGpHotbarHold();
  return;
 }
 if(dir!==gpHotbarHoldDir){
  gpHotbarHoldDir=dir;
  gpHotbarNextAt=now+holdDelay;
  return;
 }
 if(gpHotbarNextAt>0&&now>=gpHotbarNextAt){
  stepHotbar(dir);
  gpHotbarNextAt=now+cycleInterval;
 }
}
function clearGamepadState(){
 gpMoveX=0;gpMoveY=0;gpJumpHeld=false;gpDownHeld=false;gpMineHeld=false;gpPlaceHeld=false;
 gpCursorConnected=false;activeGamepadRef=null;gpSuppressA=false;gpSuppressB=false;
 resetGpHotbarHold();
 gpPrevButtons.clear();
 syncNativeKeyboardMode();
 hideGpCursor();
}
addEventListener('gamepadconnected',e=>{if(e.gamepad)preferredGpIndex=e.gamepad.index;gpCursorConnected=true;syncNativeKeyboardMode();if(touchControls)touchControls.applySettings()});
addEventListener('gamepaddisconnected',()=>{if(virtualKeyboard&&virtualKeyboard.isOpen())virtualKeyboard.close();clearGamepadState();if(touchControls)touchControls.applySettings()});
addEventListener('blur',clearGamepadState);
if(panel){
 panel.addEventListener('pointermove',e=>{
  if(e.pointerType==='mouse'&&gpCursorVisible&&!gpGrabbedRange)hideGpCursor();
 });
}
function gpBindPressed(gp,btnIdx){
 if(btnIdx<0)return false;
 if(btnIdx===6)return gpTriggerPressed(gp,6,4);
 if(btnIdx===7)return gpTriggerPressed(gp,7,5);
 if(btnIdx===9&&gp.mapping!=='standard'&&(!gp.buttons||!gp.buttons[9])&&gp.buttons&&gp.buttons[11])return gpPressed(gp,11,.35);
 return gpPressed(gp,btnIdx,.35);
}
function gpBindJustPressed(gp,id,btnIdx){
 if(btnIdx<0)return false;
 const now=gpBindPressed(gp,btnIdx);
 const key=id+':bind:'+btnIdx;
 const prev=gpPrevButtons.get(key)||false;
 gpPrevButtons.set(key,now);
 return now&&!prev;
}
function updateGamepad(dt,now){
 if(typeof navigator==='undefined'||typeof navigator.getGamepads!=='function')return;
 let pads;
 try{pads=navigator.getGamepads()}catch{return}
 const gp=selectActiveGamepad(pads);
 if(!gp){gpMoveX=0;gpMoveY=0;gpRightStickLiveMag=0;gpJumpHeld=false;gpDownHeld=false;gpMineHeld=false;gpPlaceHeld=false;if(gpCursorConnected){gpCursorConnected=false;syncNativeKeyboardMode()}activeGamepadRef=null;return}
 activeGamepadRef=gp;
 if(!gpCursorConnected){gpCursorConnected=true;syncNativeKeyboardMode()}
 const safeDt=Math.min(Math.max(dt,0),.05);
 const id=gp.index??0;
 const gb=settings.controllerBinds||DEFAULT_CONTROLLER_BINDS;
 const aDown=gpPressed(gp,0);
 const bDown=gpPressed(gp,1);
 if(!aDown)gpSuppressA=false;
 if(!bDown)gpSuppressB=false;
 // Start screen & UI navigation always keep standard A/B/X/Y/L/R/Select/Start ergonomics.
 const btnAJust=gpJustPressed(gp,id+':0',0);
 const btnBJust=gpJustPressed(gp,id+':1',1);
 const btnXJust=gpJustPressed(gp,id+':2',2);
 const btnYJust=gpJustPressed(gp,id+':3',3);
 const btnL1Just=gpJustPressed(gp,id+':4',4);
 const btnR1Just=gpJustPressed(gp,id+':5',5);
 const btnL2Just=gpBindJustPressed(gp,id+':vk',6);
 const btnR2Just=gpBindJustPressed(gp,id+':vk',7);
 const btnSelectJust=gpJustPressed(gp,id+':8',8);
 const btnStartJust=gpBindJustPressed(gp,id+':start9',9);
 const btnR3Just=gpJustPressed(gp,id+':11',11);
 const openSettingsBtn=typeof gb.openSettings==='number'?gb.openSettings:8;
 const openChatBtn=typeof gb.openChat==='number'?gb.openChat:14;
 const openInvBtn=typeof gb.openInventory==='number'?gb.openInventory:2;
 const toggleSettingsJust=gpBindJustPressed(gp,id,openSettingsBtn);
 const toggleInvJust=openInvBtn>=0?gpBindJustPressed(gp,id,openInvBtn):false;
 const customOpenChatJust=(openChatBtn>=0&&openChatBtn!==9&&openChatBtn!==14)?gpBindJustPressed(gp,id,openChatBtn):false;
 const dz=Math.max(0,Math.min(.35,Number(settings.controllerDeadzone??.14)||0));
 applyRadialDeadzone(gp.axes[0]||0,gp.axes[1]||0,dz,gpStickL);
 applyRadialDeadzone(gp.axes[2]||0,gp.axes[3]||0,dz,gpStickR);
 const lx=gpStickL[0],ly=gpStickL[1],rx=gpStickR[0],ry=gpStickR[1];
 gpRightStickLiveMag=Math.min(1,Math.hypot(rx,ry));
 const dUp=gpDpadPressed(gp,'up'),dDown=gpDpadPressed(gp,'down'),dLeft=gpDpadPressed(gp,'left'),dRight=gpDpadPressed(gp,'right');
 const dUpJust=dUp&&!(gpPrevButtons.get(id+':dpadUp')||false);gpPrevButtons.set(id+':dpadUp',dUp);
 const dDownJust=dDown&&!(gpPrevButtons.get(id+':dpadDown')||false);gpPrevButtons.set(id+':dpadDown',dDown);
 const dLeftJust=dLeft&&!(gpPrevButtons.get(id+':dpadLeft')||false);gpPrevButtons.set(id+':dpadLeft',dLeft);
 const dRightJust=dRight&&!(gpPrevButtons.get(id+':dpadRight')||false);gpPrevButtons.set(id+':dpadRight',dRight);
  // Route all controller input to the in-game virtual keyboard while it is open.
 if(virtualKeyboard.isOpen()){
  resetGpHotbarHold();
  gpMoveX=0;gpMoveY=0;gpJumpHeld=false;gpDownHeld=false;gpMineHeld=false;gpPlaceHeld=false;gpDoubleSprint=false;gpUpState=0;
  virtualKeyboard.handleGamepad({
   lx,ly,dUp,dDown,dLeft,dRight,
   btnAJust,btnBJust,btnBHeld:bDown,btnXJust,btnYJust,
   btnL1Just,btnR1Just,btnL2Just,btnR2Just,
   btnStartJust,btnToggleChatJust:customOpenChatJust||btnStartJust,btnSelectJust
  },now);
  return;
 }
 // Controller keybind capture inside Settings UI.
 if(settingsOpen&&listeningBind&&listeningBind.type==='gp'){
  resetGpHotbarHold();
  let anyPressed=false;
  for(let bi=0;bi<=15;bi++){
   const pressed=bi===6?gpTriggerPressed(gp,6,4):bi===7?gpTriggerPressed(gp,7,5):gpPressed(gp,bi,.45);
   if(pressed)anyPressed=true;
   const lKey=id+':cap:'+bi;
   const prev=gpPrevButtons.get(lKey)||false;
   gpPrevButtons.set(lKey,pressed);
   if(!gpListenWaitRelease&&pressed&&!prev){
    assignControllerBind(listeningBind.action,bi);
    audio.playUiClick();
    if(bi===0)gpSuppressA=true;
    if(bi===1)gpSuppressB=true;
    stopListeningBind();
    break;
   }
  }
  if(gpListenWaitRelease&&!anyPressed)gpListenWaitRelease=false;
  return;
 }
 if(!gameStarted){
  resetGpHotbarHold();
  gpMoveX=0;gpMoveY=0;gpJumpHeld=false;gpDownHeld=false;gpMineHeld=false;gpPlaceHeld=false;
  if(gameReady&&(btnAJust||btnStartJust)){if(btnAJust)gpSuppressA=true;playButton.onclick()}
  return;
 }
 // Start shifts D-Pad mode (Buttons <-> Camera) in gameplay, or closes chat if chat is open.
 if(chatSystem.isOpen()){
  resetGpHotbarHold();
  gpMoveX=0;gpMoveY=0;gpJumpHeld=false;gpDownHeld=false;gpMineHeld=false;gpPlaceHeld=false;
  if(btnBJust){gpSuppressB=true;chatSystem.close()}
  else if(btnStartJust||customOpenChatJust){chatSystem.close()}
  return;
 }
 if(customOpenChatJust){
  resetGpHotbarHold();
  if(settingsOpen)closeSettings();
  if(inventoryOpen)setInventoryOpen(false);
  chatSystem.open('');
  gpMoveX=0;gpMoveY=0;gpJumpHeld=false;gpDownHeld=false;gpMineHeld=false;gpPlaceHeld=false;
  return;
 }
 if(btnStartJust&&!settingsOpen&&!inventoryOpen){
  gpDpadMode=gpDpadMode==='buttons'?'camera':'buttons';
  audio.playUiClick();
  triggerGpRumble(28,.16,.08);
  if(chatSystem)chatSystem.addMessage(gpDpadMode==='camera'?'D-Pad: Camera':'D-Pad: Buttons','info');
  return;
 }
 if(toggleSettingsJust){
  resetGpHotbarHold();
  stopListeningBind();
  toggleSettings();
  gpMoveX=0;gpMoveY=0;gpJumpHeld=false;gpDownHeld=false;gpMineHeld=false;gpPlaceHeld=false;
  return;
 }
 if(!settingsOpen&&toggleInvJust){
  resetGpHotbarHold();
  audio.playUiClick();
  toggleInventory();
  gpMoveX=0;gpMoveY=0;gpJumpHeld=false;gpDownHeld=false;gpMineHeld=false;gpPlaceHeld=false;
  return;
 }
 if(inventoryOpen&&btnBJust){
  resetGpHotbarHold();
  gpSuppressB=true;
  audio.playUiClick();
  setInventoryOpen(false);
  gpMoveX=0;gpMoveY=0;gpJumpHeld=false;gpDownHeld=false;gpMineHeld=false;gpPlaceHeld=false;
  return;
 }
 if(inventoryOpen){
  gpMoveX=0;gpMoveY=0;gpJumpHeld=false;gpDownHeld=false;gpMineHeld=false;gpPlaceHeld=false;gpDoubleSprint=false;gpUpState=0;
  const moveX=Math.abs(lx)>=Math.abs(rx)?lx:rx;
  const moveY=Math.abs(ly)>=Math.abs(ry)?ly:ry;
  const moveMag=Math.hypot(moveX,moveY);
  if(!gpCursorVisible&&(moveMag>.05||dUp||dDown||dLeft||dRight||btnAJust)){
   showGpCursorAtPanelCenter();
  }
  const activeInvBox=invShellEl||invPanelEl;
  if(activeInvBox&&moveMag>.01){
   const curved=applySensitivityCurve(moveMag);
   const cx=moveX/moveMag*curved,cy=moveY/moveMag*curved;
   const pr=toViewRect(activeInvBox.getBoundingClientRect());
   const speed=420*safeDt;
   gpCursorX=Math.max(pr.left+8,Math.min(pr.right-8,gpCursorX+cx*speed));
   gpCursorY=Math.max(pr.top+8,Math.min(pr.bottom-8,gpCursorY+cy*speed));
   if(gpCursorEl){
    gpCursorEl.style.display='block';
    gpCursorEl.style.transform=`translate(${Math.round(gpCursorX-3)}px,${Math.round(gpCursorY-2)}px)`;
   }
   updateGpSettingsHover();
  }
  if(heldCursor)updateInvCursorVisual(gpCursorX,gpCursorY);
  // Make the 3D player preview look toward the controller cursor inside Inventory.
  if(gpCursorVisible&&invPlayerBoxEl){
   const r=toViewRect(invPlayerBoxEl.getBoundingClientRect());
   if(r.width&&r.height){
    const pcx=r.left+r.width*.5,pcy=r.top+r.height*.32;
    invLookTargetYaw=Math.max(-1,Math.min(1,(gpCursorX-pcx)/Math.max(160,r.width*1.4)))*0.62;
    invLookTargetPitch=Math.max(-1,Math.min(1,(gpCursorY-pcy)/Math.max(160,r.height*1.1)))*0.36;
   }
  }
  // L1 / R1 tap or hold swaps hotbar slots smoothly while Inventory is open.
  handleGpHotbarInput(gp,id,gb,now);
  // D-Pad moves across Inventory slots, creative items, and tabs spatially in visual landscape coordinates.
  if((dUp||dDown||dLeft||dRight)&&now>=gpNavRepeatAt){
   const controls=getGpSettingsControls();
   if(controls.length){
    if(!gpHoverEl){
     moveGpCursorToControl(invHotbarSlots[selectedHotbarSlot]||controls[0]);
    }else{
     const hr=toViewRect(gpHoverEl.getBoundingClientRect());
     const hx=hr.left+hr.width*.5,hy=hr.top+hr.height*.5;
     let best=null,bestScore=Infinity;
     const dirX=dRight?1:(dLeft?-1:0),dirY=dDown?1:(dUp?-1:0);
     const dirLen=Math.hypot(dirX,dirY);
     if(dirLen>0){
      const ux=dirX/dirLen,uy=dirY/dirLen;
      for(const c of controls){
       if(c===gpHoverEl)continue;
       const cr=toViewRect(c.getBoundingClientRect());
       const dx=(cr.left+cr.width*.5)-hx,dy=(cr.top+cr.height*.5)-hy;
       const along=dx*ux+dy*uy;
       if(along<=4)continue;
       const perp=Math.abs(dx*uy-dy*ux);
       const score=along+perp*1.85;
       if(score<bestScore){bestScore=score;best=c}
      }
      if(best)moveGpCursorToControl(best);
     }
    }
   }
   gpNavRepeatAt=now+(gpNavRepeatAt===0?220:105);
  }else if(!dUp&&!dDown&&!dLeft&&!dRight){
   gpNavRepeatAt=0;
  }
  if(btnAJust&&gpHoverEl){
   if(gpHoverEl.tagName==='INPUT'&&gpHoverEl.type==='text')activateGpHovered();
   else gpHoverEl.click();
  }
  if(btnYJust&&gpHoverEl){
   // Y quick-stamps / quick-moves hovered slot or creative item into hotbar
   const [sx,sy]=fromViewCoords(gpCursorX,gpCursorY);
   gpHoverEl.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,shiftKey:true,clientX:sx,clientY:sy}));
  }
  return;
 }
 if(settingsOpen&&btnBJust){
  if(typeof customDropdowns!=='undefined'&&customDropdowns.isOpen()){gpSuppressB=true;customDropdowns.close();return}
  if(listeningBind){stopListeningBind();gpSuppressB=true;return}
  if(gpGrabbedRange||gpGrabbedCurveCanvas){releaseGpGrab();gpSuppressB=true;return}
  gpSuppressB=true;
  toggleSettings();
  gpMoveX=0;gpMoveY=0;gpJumpHeld=false;gpDownHeld=false;gpMineHeld=false;gpPlaceHeld=false;
  return;
 }
 if(settingsOpen){
  resetGpHotbarHold();
  if(cursorCurveCanvasEl&&cursorCurveCanvasEl.offsetParent!==null&&gpRightStickLiveMag>0.01)drawCursorCurveGraph();
  gpMoveX=0;gpMoveY=0;gpJumpHeld=false;gpDownHeld=false;gpMineHeld=false;gpPlaceHeld=false;gpDoubleSprint=false;gpUpState=0;
  // L1 / R1 cycles Settings left-sidebar tabs cleanly.
  if(!(typeof customDropdowns!=='undefined'&&customDropdowns.isOpen())&&!gpGrabbedRange&&!gpGrabbedCurveCanvas&&(btnL1Just||btnR1Just)&&settingsTabs.length){
   const curIdx=Math.max(0,settingsTabs.findIndex(t=>t.classList.contains('active')));
   const nextIdx=(curIdx+(btnR1Just?1:-1)+settingsTabs.length)%settingsTabs.length;
   const nextTab=settingsTabs[nextIdx];
   if(nextTab){
    audio.playUiClick();
    selectSettingsTab(nextTab.dataset.settingsTab);
    if(gpHoverEl&&gpHoverEl.classList&&gpHoverEl.classList.contains('settings-tab')){
     moveGpCursorToControl(nextTab);
    }else{
     const firstCtrl=getGpSettingsControls().find(el=>settingsContentEl&&settingsContentEl.contains(el));
     if(firstCtrl)moveGpCursorToControl(firstCtrl);
     else updateGpSettingsHover();
    }
   }
  }
  const moveX=Math.abs(lx)>=Math.abs(rx)?lx:rx;
  const moveY=Math.abs(ly)>=Math.abs(ry)?ly:ry;
  const moveMag=Math.hypot(moveX,moveY);
  if(!gpCursorVisible&&(moveMag>.05||dUp||dDown||dLeft||dRight||btnAJust)){
   showGpCursorAtPanelCenter();
  }
  if(panel&&moveMag>.01){
   const curved=applySensitivityCurve(moveMag);
   const cx=moveX/moveMag*curved,cy=moveY/moveMag*curved;
   const pr=toViewRect((settingsPanelEl||panel).getBoundingClientRect());
   const speed=(gpGrabbedCurveCanvas?260:460)*safeDt;
   gpCursorX=Math.max(6,Math.min(getViewWidth()-6,gpCursorX+cx*speed));
   gpCursorY=Math.max(6,Math.min(getViewHeight()-6,gpCursorY+cy*speed));
   if(!(typeof customDropdowns!=='undefined'&&customDropdowns.isOpen())){
    gpCursorX=Math.max(pr.left+6,Math.min(pr.right-6,gpCursorX));
    gpCursorY=Math.max(pr.top+6,Math.min(pr.bottom-6,gpCursorY));
    if(!gpGrabbedCurveCanvas){
     let scrollTarget=settingsContentEl||panel;
     if(settingsSidebarEl){
      const sbr=toViewRect(settingsSidebarEl.getBoundingClientRect());
      if(sbr.width>0&&gpCursorX>=sbr.left&&gpCursorX<=sbr.right&&gpCursorY>=sbr.top&&gpCursorY<=sbr.bottom){
       scrollTarget=settingsSidebarEl;
      }
     }
     const sr=toViewRect(scrollTarget.getBoundingClientRect());
     const edge=44;
     if(gpCursorY<sr.top+edge&&cy<0)scrollTarget.scrollTop+=cy*380*safeDt;
     else if(gpCursorY>sr.bottom-edge&&cy>0)scrollTarget.scrollTop+=cy*380*safeDt;
    }
   }
   if(gpGrabbedCurveCanvas){
    const cr=toViewRect(gpGrabbedCurveCanvas.getBoundingClientRect());
    gpCursorX=Math.max(cr.left+4,Math.min(cr.right-4,gpCursorX));
    gpCursorY=Math.max(cr.top+4,Math.min(cr.bottom-4,gpCursorY));
   }
   positionGpCursor();
   if(gpGrabbedRange){
    setGpRangeFromCursorX(gpGrabbedRange);
   }else if(gpGrabbedCurveCanvas){
    updateGpCurveFromCursor(gpGrabbedCurveCanvas,false);
   }else{
    updateGpSettingsHover();
   }
  }
  // If a curve handle is grabbed, D-Pad nudges it with fine precision.
  if(gpGrabbedCurveCanvas){
   if((dUp||dDown||dLeft||dRight)&&now>=gpAdjustRepeatAt){
    const ndx=(dRight?0.03:0)-(dLeft?0.03:0);
    const ndy=(dUp?0.03:0)-(dDown?0.03:0);
    nudgeGpCurveHandle(gpGrabbedCurveCanvas,ndx,ndy);
    gpAdjustRepeatAt=now+(gpAdjustRepeatAt===0?180:65);
   }else if(!dUp&&!dDown&&!dLeft&&!dRight){
    gpAdjustRepeatAt=0;
   }
   if(btnAJust)activateGpHovered();
   return;
  }
  // D-Pad Up / Down jumps between interactive controls cleanly.
  if((dUp||dDown)&&now>=gpNavRepeatAt){
   const controls=getGpSettingsControls();
   if(controls.length){
    releaseGpGrab();
    let idx=gpHoverEl?controls.indexOf(gpHoverEl):-1;
    if(idx<0)idx=dDown?0:controls.length-1;
    else idx=(idx+(dDown?1:-1)+controls.length)%controls.length;
    moveGpCursorToControl(controls[idx]);
   }
   gpNavRepeatAt=now+(gpNavRepeatAt===0?240:130);
  }else if(!dUp&&!dDown){
   gpNavRepeatAt=0;
  }
  // D-Pad Left / Right adjusts hovered slider, cycles custom dropdown / <select>, steps horizontal rows, or jumps between sidebar & content.
  if((dLeft||dRight)&&now>=gpAdjustRepeatAt){
   const dir=dRight?1:-1;
   const target=gpGrabbedRange||gpHoverEl;
   if(target&&target.classList&&target.classList.contains('settings-tab')){
    if(dRight&&settingsContentEl){
     const firstCtrl=getGpSettingsControls().find(el=>settingsContentEl.contains(el));
     if(firstCtrl)moveGpCursorToControl(firstCtrl);
    }
    gpAdjustRepeatAt=now+220;
   }else if(target&&target.type==='range'){
    const step=Number(target.step)||1;
    applyGpRangeValue(target,Number(target.value)+dir*step);
    gpAdjustRepeatAt=now+(gpAdjustRepeatAt===0?220:70);
   }else if(target&&target.classList&&target.classList.contains('mc-dd-trigger')&&target.dataset.forSelect&&typeof customDropdowns!=='undefined'){
    customDropdowns.cycleSelect(target.dataset.forSelect,dir);
    gpAdjustRepeatAt=now+220;
   }else if(target&&target.tagName==='SELECT'){
    target.selectedIndex=(target.selectedIndex+dir+target.options.length)%target.options.length;
    target.dispatchEvent(new Event('change',{bubbles:true}));
    gpAdjustRepeatAt=now+220;
   }else if(target){
    const neighbor=findHorizontalNeighborControl(target,dir);
    if(neighbor){
     moveGpCursorToControl(neighbor);
    }else if(dLeft&&settingsContentEl&&settingsContentEl.contains(target)){
     const activeTabBtn=settingsTabs.find(t=>t.classList.contains('active'));
     if(activeTabBtn)moveGpCursorToControl(activeTabBtn);
    }
    gpAdjustRepeatAt=now+220;
   }
  }else if(!dLeft&&!dRight){
   gpAdjustRepeatAt=0;
  }
  if(btnAJust)activateGpHovered();
  return;
 }
 // Left joystick -> player movement (camera-relative) + double-flick UP to sprint.
 gpMoveX=lx;
 gpMoveY=ly;
 if(ly<-0.62){
  if(gpUpState===0){
   if(lastGpUpTapAt&&now-lastGpUpTapAt<=420){gpDoubleSprint=true;lastGpUpTapAt=0}
   else lastGpUpTapAt=now;
   gpUpState=1;
  }
 }else if(ly>-0.25){
  gpUpState=0;
  gpDoubleSprint=false;
 }
 // Right joystick -> cursor movement (shaped by Cursor Sensitivity Curve + scaled by Cursor sensitivity).
 const rMag=Math.hypot(rx,ry);
 if(rMag>0){
  const sens=Math.max(.2,Math.min(10,Number(settings.cursorSensitivity)||1));
  const curvedR=applySensitivityCurve(rMag);
  const cursorSpeed=540*sens*safeDt;
  syncCursorFromScreenPos(cursorX+(rx/rMag)*curvedR*cursorSpeed,cursorY+(ry/rMag)*curvedR*cursorSpeed);
 }
 // Center cursor, reset camera, camera D-pad (respecting invertCameraY), hotbar tap/hold L1/R1, and bound gameplay buttons.
 const centerBtn=typeof gb.centerCursor==='number'?gb.centerCursor:11;
 const resetCamBtn=typeof gb.resetCamera==='number'?gb.resetCamera:10;
 if(gpBindJustPressed(gp,id,centerBtn)||btnR3Just)syncCursorFromScreenPos(getViewWidth()/2,getViewHeight()/2);
 if(gpBindJustPressed(gp,id,resetCamBtn)){cameraTargetYaw=ISO_YAW;cameraTargetPitch=.82}
 handleGpHotbarInput(gp,id,gb,now);
 // D-Pad: normally Buttons mode (D-Left=Chat, D-Right=Game Info, D-Up=Sprint, D-Down=Torch); Start shifts to Camera mode.
 if(gpDpadMode==='camera'){
  const yInvert=settings.invertCameraY?-1:1;
  const turnScale=Math.max(.25,Number(settings.arrowTurn)||1)*Math.max(.25,Number(settings.controllerCamSpeed)||1);
  if(dLeft)cameraTargetYaw-=1.65*turnScale*safeDt;
  if(dRight)cameraTargetYaw+=1.65*turnScale*safeDt;
  if(dUp)cameraTargetPitch=clampCameraPitch(cameraTargetPitch+1.05*turnScale*safeDt*yInvert);
  if(dDown)cameraTargetPitch=clampCameraPitch(cameraTargetPitch-1.35*turnScale*safeDt*yInvert);
 }else{
  if(dLeftJust){
   gpMoveX=0;gpMoveY=0;gpJumpHeld=false;gpDownHeld=false;gpMineHeld=false;gpPlaceHeld=false;
   chatSystem.open('');
   return;
  }
  if(dRightJust){
   audio.playUiClick();
   triggerGpRumble(18,.1,.04);
   toggleDebugInfo();
  }
  if(dUpJust){
   gpDpadSprint=!gpDpadSprint;
   audio.playUiClick();
   triggerGpRumble(22,.12,.05);
   if(chatSystem)chatSystem.addMessage(gpDpadSprint?'Sprint: ON':'Sprint: OFF','info');
  }
 }

 const downBtn=typeof gb.flyDown==='number'?gb.flyDown:0;
 const jumpBtn=typeof gb.jumpFlyUp==='number'?gb.jumpFlyUp:1;
 const flyBtn=typeof gb.toggleFly==='number'?gb.toggleFly:-1;
 const miningBtn=typeof gb.toggleMining==='number'?gb.toggleMining:3;
 const mineBtn=typeof gb.mineBlock==='number'?gb.mineBlock:6;
 const placeBtn=typeof gb.placeBlock==='number'?gb.placeBlock:7;

 const isSuppressed=b=>(b===0&&gpSuppressA)||(b===1&&gpSuppressB);
 const jumpNow=gpBindPressed(gp,jumpBtn),jumpJust=gpBindJustPressed(gp,id,jumpBtn);
 const downNow=gpBindPressed(gp,downBtn);
 if(jumpJust&&!isSuppressed(jumpBtn))handleJumpTap(now);
 gpJumpHeld=!isSuppressed(jumpBtn)&&jumpNow;
 gpDownHeld=!isSuppressed(downBtn)&&downNow;
 if(flyBtn>=0&&gpBindJustPressed(gp,id,flyBtn))toggleFly();
 if(gpBindJustPressed(gp,id,miningBtn)){toggleMiningMode();updateCameraOcclusion();refreshTarget()}

 const mineNow=gpBindPressed(gp,mineBtn),minePrev=gpPrevButtons.get(id+':mineAct')||false;gpPrevButtons.set(id+':mineAct',mineNow);
 gpMineHeld=mineNow;
 if(mineNow&&!minePrev){edit(false);nextHoldMineAt=now+Math.max(50,Number(settings.blockBreakDelay)||260)}
 const placeNow=gpBindPressed(gp,placeBtn),placePrev=gpPrevButtons.get(id+':placeAct')||false;gpPrevButtons.set(id+':placeAct',placeNow);
 gpPlaceHeld=placeNow;
 if(placeNow&&!placePrev){edit(true);nextGpPlaceAt=now+Math.max(50,Number(settings.blockBreakDelay)||260)}
}
const forwardVec=new THREE.Vector3(),rightVec=new THREE.Vector3(),moveVec=new THREE.Vector3();
function updatePlayer(dt){
 const kb=settings.keybinds||DEFAULT_KEYBINDS;
 const ts=touchControls?touchControls.state:null;
 const jumpKeyDown=Boolean(keys[kb.jumpFlyUp]||gpJumpHeld||(ts&&ts.jumpHeld));
 const downKeyDown=Boolean(keys[kb.flyDown]||keys.ShiftRight||gpDownHeld||(ts&&ts.downHeld));
 sneakActive=!fly&&downKeyDown;
 const forward=forwardVec.set(-Math.sin(yaw),0,-Math.cos(yaw));
 const right=rightVec.set(Math.cos(yaw),0,-Math.sin(yaw));
 const move=moveVec.set(0,0,0);
 if(keys[kb.moveForward])move.add(forward);
 if(keys[kb.moveBackward])move.sub(forward);
 if(keys[kb.moveRight])move.add(right);
 if(keys[kb.moveLeft])move.sub(right);
 if(gpMoveX!==0||gpMoveY!==0){
  move.addScaledVector(right,gpMoveX);
  move.addScaledVector(forward,-gpMoveY);
 }
 if(ts&&(ts.moveX!==0||ts.moveY!==0)){
  move.addScaledVector(right,ts.moveX);
  move.addScaledVector(forward,-ts.moveY);
 }
 const moveLen=move.length();
 const pxF=Math.floor(player.x),pzF=Math.floor(player.z);
 const feetYNow=player.y-PLAYER_BOTTOM;
 const headWY=Math.floor(player.y+0.05);
 const headWater=unifiedWaterAt(pxF,headWY,pzF);
 const subInfo=computeWaterSubmersion(feetYNow,PLAYER_BOTTOM+PLAYER_TOP,pxF,pzF,unifiedWaterAt);
 const inWaterNow=subInfo.submersion>0.01;
 playerInWater=inWaterNow;
 if(playerInWater&&!waterWasInWater)audio.playStep('water');
 waterWasInWater=playerInWater;
 const sprintKeyDown=Boolean(keys[kb.sprint||'ControlLeft']||kbDoubleSprint||gpDoubleSprint||gpDpadSprint||(ts&&(ts.sprintLocked||ts.autoSprintActive)));
 if((fly||sneakActive)&&gpDpadSprint)gpDpadSprint=false;
 if((fly||sneakActive)&&ts&&ts.sprintLocked){ts.sprintLocked=false;touchControls.syncActionVisuals()}
 sprintActive=!fly&&!sneakActive&&moveLen>1e-4&&sprintKeyDown;
 let desiredVx=0,desiredVz=0;
 if(moveLen>1e-4){
  playerTargetFacingYaw=Math.atan2(move.x,move.z);
  const strength=Math.min(1,moveLen);
  const waterMult=playerInWater&&!fly?(0.92-subInfo.submersion*0.30):1;
  const speedMult=(fly?2:(sneakActive?0.45:(sprintActive?1.45:1)))*waterMult;
  const targetSpd=settings.speed*speedMult*strength;
  desiredVx=(move.x/moveLen)*targetSpd;
  desiredVz=(move.z/moveLen)*targetSpd;
 }
 if(playerInWater&&!fly){
  let fVec={x:0,z:0,mag:0};
  if(subInfo.cell){
   if(subInfo.cell.static){
    const fm=Math.hypot(subInfo.cell.flowX||0,subInfo.cell.flowZ||0);
    if(fm>0.01)fVec={x:subInfo.cell.flowX/fm,z:subInfo.cell.flowZ/fm,mag:Math.min(1,fm*0.72)};
   }else if(waterSystem){
    fVec=waterSystem.computeFlowVector(pxF,subInfo.cellY,pzF);
   }
  }
  const step=stepWaterBuoyancyAndDrag({
   vx:waterVelX,
   vy,
   vz:waterVelZ,
   desiredVx,
   desiredVz,
   flowX:fVec.x,
   flowZ:fVec.z,
   flowMag:fVec.mag,
   submersion:subInfo.submersion,
   inFalling:subInfo.inFalling,
   jumpDown:jumpKeyDown,
   diveDown:downKeyDown,
   headSubmerged:Boolean(headWater),
   movingHorizontally:moveLen>1e-4,
   dt
  });
  waterVelX=step.vx;
  waterVelZ=step.vz;
  move.x=waterVelX*dt;
  move.z=waterVelZ*dt;
  if(jumpKeyDown)grounded=false;
  vy=step.vy;
  survivalWasAirborne=false;
  survivalFallStartY=NaN;
 }else{
  // Smooth exit inertia decays cleanly back into crisp ground control
  const decay=Math.exp(-12*Math.min(dt,0.05));
  waterVelX=desiredVx+(waterVelX-desiredVx)*decay;
  waterVelZ=desiredVz+(waterVelZ-desiredVz)*decay;
  move.x=desiredVx*dt;
  move.z=desiredVz*dt;
 }
 const nx=player.x+move.x,nz=player.z+move.z;
 const prevX=player.x,prevZ=player.z;
 // Resolve horizontal movement independently against the exact edited voxel world (with ledge protection when sneaking).
 const canStepTo=(tx,tz)=>{
  if(playerCollidesAt(tx,player.y,tz))return false;
  if(sneakActive&&grounded){
   const feetY=player.y-PLAYER_BOTTOM;
   const support=groundTopAt(tx,tz,feetY+.08);
   if(feetY-support>0.85)return false;
  }
  return true;
 };
 if(move.x!==0&&canStepTo(nx,player.z))player.x=nx;else if(move.x!==0)waterVelX=0;
 if(move.z!==0&&canStepTo(player.x,nz))player.z=nz;else if(move.z!==0)waterVelZ=0;
 playerMoveSpeed=dt>0?Math.hypot(player.x-prevX,player.z-prevZ)/dt:0;
 const facingDelta=Math.atan2(Math.sin(playerTargetFacingYaw-playerFacingYaw),Math.cos(playerTargetFacingYaw-playerFacingYaw));
 playerFacingYaw+=facingDelta*(1-Math.exp(-14*Math.min(dt,.05)));
 if(fly){
  survivalWasAirborne=false;
  survivalFallStartY=NaN;
  let vertical=(jumpKeyDown?1:0)-(downKeyDown?1:0);
  if(vertical!==0){
   const ny=player.y+vertical*settings.speed*2*dt;
   if(!playerCollidesAt(player.x,ny,player.z))player.y=ny;
  }
  vy=0;grounded=false;
  return;
 }
 if(!playerInWater){
  if(jumpKeyDown&&grounded){vy=8;grounded=false;survivalJumpedThisStep=true;audio.playJump()}
  vy-=22*dt;
 }
 const prevFeet=player.y-PLAYER_BOTTOM;
 const ny=player.y+vy*dt,ground=cachedGroundTopAt(player.x,player.z,prevFeet+.08)+PLAYER_BOTTOM;
 if(vy<=0&&ny<=ground){
  player.y=ground;vy=0;grounded=true;
  if(survivalWasAirborne){
   survivalWasAirborne=false;
   if(!playerInWater&&(settings.gameMode||'creative')==='survival'&&settings.fallDamage!==false&&!playerDead){
    const dmg=calcFallDamage(survivalFallStartY-ground);
    if(dmg>0){
     survivalHp=Math.max(0,survivalHp-dmg);
     renderSurvivalBars(true);
     audio.playBreak('stone');
     if(survivalHp<=0)triggerPlayerDeath('Fell from a high place');
    }
   }
   survivalFallStartY=NaN;
  }
 }
 else{
  if(vy>0&&!playerCollidesAt(player.x,ny,player.z)){player.y=ny;grounded=false}
  else if(vy>0){vy=0;grounded=false}
  else {player.y=ny;grounded=false}
  if(!playerInWater&&(settings.gameMode||'creative')==='survival'&&!playerDead){
   if(!survivalWasAirborne){survivalWasAirborne=true;survivalFallStartY=player.y}
   else if(player.y>survivalFallStartY){survivalFallStartY=player.y}
  }else{
   survivalWasAirborne=false;survivalFallStartY=NaN;
  }
 }
 if(grounded&&playerMoveSpeed>.35&&!fly){
  footstepPhase+=dt*Math.max(1.5,playerMoveSpeed*.42);
  if(footstepPhase>=1){
   footstepPhase%=1;
   const under=playerInWater?'water':block(Math.floor(player.x),Math.floor(player.y-PLAYER_BOTTOM-.2),Math.floor(player.z));
   audio.playStep(under||'grass');
  }
 }else{
  footstepPhase=.7;
 }
}
let pendingRafId=0,pendingFrameTimer=0,nextFrameDeadline=0;
let lastActivityMs=performance.now(),lastActX=NaN,lastActY=NaN,lastActZ=NaN,lastActYaw=NaN,lastActPitch=NaN;
const markActivity=()=>{lastActivityMs=performance.now()};
window.addEventListener('pointerdown',markActivity,{passive:true});
window.addEventListener('keydown',markActivity,{passive:true});
window.addEventListener('wheel',markActivity,{passive:true});
function isIdleThrottled(now){
 return Boolean(settings.idleHalfRate)&&(settingsOpen||(now-lastActivityMs>3000));
}
const autoStartParam=typeof location!=='undefined'&&/(?:[?&])autostart=1(?:&|$)/.test(location.search);
let softwareSyncObj=null;
function afterDrawSoftware(cb){
 const gl=renderer.getContext();
 if(!activeRenderInfo.isSoftware||!gl||typeof gl.fenceSync!=='function'){
  pendingRafId=requestAnimationFrame(t=>{pendingRafId=0;cb(t)});
  return;
 }
 if(softwareSyncObj){try{gl.deleteSync(softwareSyncObj)}catch{}}
 const sync=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);
 softwareSyncObj=sync;
 gl.flush();
 const poll=()=>{
  if(softwareSyncObj!==sync)return;
  let status=gl.SIGNALED;
  try{status=gl.clientWaitSync(sync,0,0)}catch{status=gl.SIGNALED}
  if(status===gl.TIMEOUT_EXPIRED){
   pendingFrameTimer=setTimeout(poll,16);
  }else{
   try{gl.deleteSync(sync)}catch{}
   softwareSyncObj=null;
   pendingRafId=requestAnimationFrame(t=>{pendingRafId=0;cb(t)});
  }
 };
 pendingFrameTimer=setTimeout(poll,16);
}
function scheduleNextFrame(){
 if(pendingRafId){cancelAnimationFrame(pendingRafId);pendingRafId=0}
 if(pendingFrameTimer){clearTimeout(pendingFrameTimer);pendingFrameTimer=0}
 if(document.hidden&&settings.pauseHiddenTab!==false)return;
 if(activeRenderInfo.isSoftware&&gameReady){afterDrawSoftware(frame);return}
 // Use jitter-free requestAnimationFrame for V-Sync, loading, hidden tab, AND capped FPS (60/30)
 // so 60 FPS locks solidly at 59-60 FPS without Chromium setTimeout 1-4ms overshoot jitter.
 const useRaf=Boolean(settings.vsync)||settings.maxFps>0||isIdleThrottled(performance.now())||!gameReady||!gameStarted||document.hidden;
 if(useRaf){
  pendingRafId=requestAnimationFrame(t=>{pendingRafId=0;frame(t)});
 }else{
  nextFrameDeadline=0;
  pendingFrameTimer=setTimeout(()=>{pendingFrameTimer=0;frame(performance.now())},0);
 }
}
function applyCameraVisibilityCulling(){
 syncActiveTerrainShaderVariants();
 const secVer=regionBatcher.getVersion();
 const fogOn=settings.fogEnabled!==false&&smoothSkyBlend>.99?1:0;
 const fogEnd=miningUniforms.uFogEnd.value;
 const enabled=settings.ampeOcclusionCulling!==false?1:0;
 const miningOn=miningMode?1:0;
 const caveR=Math.max(4,Number(settings.miningRadius)||20);
 const allowDirCull=!miningMode&&smoothCaveOcclude<0.5;
 if(!cullDirty&&enabled===lastCullEnabled&&secVer===lastCullSecVer&&fogOn===lastCullFogOn&&miningOn===lastCullMining&&Math.abs(caveR-lastCullCaveR)<.01&&Math.abs(fogEnd-lastCullFogEnd)<.01&&camera.fov===lastCullFov&&Math.abs(camera.aspect-lastCullAspect)<.002&&Math.abs(camera.position.x-lastCullCamX)<.01&&Math.abs(camera.position.y-lastCullCamY)<.01&&Math.abs(camera.position.z-lastCullCamZ)<.01&&Math.abs(cameraYaw-lastCullYaw)<.001&&Math.abs(cameraPitch-lastCullPitch)<.001){
  return;
 }
 cullDirty=false;
 lastCullEnabled=enabled;lastCullSecVer=secVer;lastCullFogOn=fogOn;lastCullFogEnd=fogEnd;
 lastCullMining=miningOn;lastCullCaveR=caveR;lastCullFov=camera.fov;lastCullAspect=camera.aspect;
 lastCullCamX=camera.position.x;lastCullCamY=camera.position.y;lastCullCamZ=camera.position.z;
 lastCullYaw=cameraYaw;lastCullPitch=cameraPitch;
 const list=regionBatcher.getSectorList();
 regionBatcher.stats.dirCulledBuckets=0;
 const camX=camera.position.x,camY=camera.position.y,camZ=camera.position.z;
 if(!enabled){
  for(let i=0;i<list.length;i++){
   const sec=list[i];
   sec.hasVisible=true;
   regionBatcher.updateSectorDirMask(sec,camX,camY,camZ,allowDirCull);
   regionBatcher.applySectorMeshVisibility(sec);
  }
  ampe.stats.frustumCulled=0;ampe.stats.occlusionCulled=0;
  return;
 }
 camera.updateMatrixWorld();
 camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
 chunkViewProjection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
 chunkFrustum.setFromProjectionMatrix(chunkViewProjection);
 const fogLimit=fogEnd+CH*0.75;
 const fogLimitSq=fogLimit*fogLimit;
 const px=player.x,pz=player.z;
 let fCulled=0,visCount=0;
 for(let i=0;i<list.length;i++){
  const sec=list[i];
  const wb=sec.worldBox;
  if(!sec.arenaBuilt||!chunkFrustum.intersectsBox(wb)){
   fCulled++;
   sec.hasVisible=false;
   regionBatcher.applySectorMeshVisibility(sec);
   continue;
  }
  let entry=cullSectorItems[visCount];
  if(!entry){
   entry={sec:null,distSq:0,minX:0,minY:0,minZ:0,maxX:0,maxY:0,maxZ:0,occluderTopY:NaN,isCompleteSolid:false,chunkOccluders:null,occluded:false};
   cullSectorItems[visCount]=entry;
  }
  const dx=sec.midX-camX,dy=((wb.min.y+wb.max.y)*0.5)-camY,dz=sec.midZ-camZ;
  entry.sec=sec;
  entry.distSq=dx*dx+dy*dy+dz*dz;
  entry.minX=wb.min.x;entry.minY=wb.min.y;entry.minZ=wb.min.z;
  entry.maxX=wb.max.x;entry.maxY=wb.max.y;entry.maxZ=wb.max.z;
  entry.occluderTopY=sec.occluderTopY;
  entry.isCompleteSolid=sec.isCompleteSolid;
  entry.chunkOccluders=sec.chunkOccluders;
  entry.occluded=false;
  visCount++;
 }
 const oCulled=horizonCuller.cullVisibleSectors({
  camX,camY,camZ,
  playerX:px,playerZ:pz,
  fogOn:Boolean(fogOn),
  fogLimitSq,
  miningActive:Boolean(miningMode),
  caveRadius:caveR,
  items:cullSectorItems,
  count:visCount
 });
 for(let i=0;i<visCount;i++){
  const item=cullSectorItems[i];
  const sec=item.sec;
  const vis=!item.occluded;
  sec.hasVisible=vis;
  if(vis)regionBatcher.updateSectorDirMask(sec,camX,camY,camZ,allowDirCull);
  regionBatcher.applySectorMeshVisibility(sec);
  item.sec=null;
  item.chunkOccluders=null;
 }
 ampe.stats.frustumCulled=fCulled;
 ampe.stats.occlusionCulled=oCulled;
}
let shadersWarmed=false;
function warmUpShaders(){
 if(shadersWarmed)return;
 shadersWarmed=true;
 if(activeRenderInfo.isSoftware)return;
 const t0=performance.now();
 try{
  const prevVis=selection.visible;
  const prevInst=instParticleMesh.count;
  selection.visible=true;
  instParticleMesh.count=1;
  const dummyG=new THREE.BufferGeometry();
  dummyG.setAttribute('position',new THREE.Float32BufferAttribute([0,-9999,0,1,-9999,0,0,-9999,1],3));
  dummyG.setAttribute('normal',new THREE.BufferAttribute(new Int8Array([0,127,0,0,127,0,0,127,0]),3,true));
  dummyG.setAttribute('color',new THREE.BufferAttribute(new Uint8Array([255,255,255,255,255,255,255,255,255]),3,true));
  dummyG.setAttribute('aAO',new THREE.BufferAttribute(new Uint8Array([255,255,255]),1,true));
  dummyG.setAttribute('aSkyLight',new THREE.BufferAttribute(new Uint8Array([255,255,255]),1,true));
  const flags=computeActiveShaderFlags();
  const mats=[
   mat,matEarlyZ,matStd,matStdEarlyZ,
   getTerrainVariant(true,false,flags),
   getTerrainVariant(true,true,flags),
   getTerrainVariant(false,false,flags),
   getTerrainVariant(false,true,flags),
   getTerrainVariant(true,true,flags|4),
   getTerrainVariant(false,true,flags|4)
  ];
  const added=[];
  for(let i=0;i<mats.length;i++){
   const dm=new THREE.Mesh(dummyG,mats[i]);
   dm.frustumCulled=false;
   worldRoot.add(dm);
   added.push(dm);
  }
  const om1=new THREE.Mesh(dummyG,getOutlineVariant(false,flags));
  const om2=new THREE.Mesh(dummyG,getOutlineVariant(true,flags));
  om1.frustumCulled=om2.frustumCulled=false;
  om1.layers.set(1);om2.layers.set(1);
  worldRoot.add(om1,om2);
  added.push(om1,om2);
  renderer.compile(scene,camera);
  for(let i=0;i<added.length;i++)worldRoot.remove(added[i]);
  dummyG.dispose();
  selection.visible=prevVis;
  instParticleMesh.count=prevInst;
 }catch{}
 ampe.stats.shaderWarmMs=performance.now()-t0;
}
let last=performance.now(),lastRenderedFrame=0,fpsStart=last,fpsFrames=0,lastStatsUpdate=0,lastStatsText='',lastHudShown=true;function frame(now){const frameT0=performance.now();const idleThrottled=isIdleThrottled(now);let frameInterval=settings.maxFps>0?1000/settings.maxFps:0;if(idleThrottled)frameInterval=Math.max(frameInterval,1000/30);const rAFMode=Boolean(settings.vsync)||frameInterval>0||!gameReady||!gameStarted||document.hidden;if(rAFMode&&frameInterval&&gameReady&&gameStarted&&!document.hidden){if(nextFrameDeadline&&now+2.2<nextFrameDeadline){scheduleNextFrame();return}if(!nextFrameDeadline||now-nextFrameDeadline>frameInterval*2)nextFrameDeadline=now+frameInterval;else nextFrameDeadline+=frameInterval}else{nextFrameDeadline=0}let frameElapsedMs=now-last;let dt=Math.min(frameElapsedMs/1000,.05);last=now;lastRenderedFrame=now;if(gameReady&&gameStarted&&!idleThrottled&&settings.ampeAdaptiveScheduler!==false)ampe.scheduler.update(frameElapsedMs,settings.maxFps||60);updateGamepad(dt,now);const simPaused=settingsOpen||inventoryOpen||pauseMenuOpen||playerDead;const simDt=dt*tickSpeed,physStep=1/PHYSICS_BASE_TPS,blockStep=1/BLOCK_UPDATE_BASE_TPS;const simT0=performance.now();if(gameStarted&&!simPaused){if(tickSpeed>0){const maxPSteps=Math.min(8,Math.max(2,Math.ceil(tickSpeed*0.8)));physicsTickAccum=Math.min(physicsTickAccum+simDt,physStep*maxPSteps);let pSteps=0;while(physicsTickAccum>=physStep&&pSteps<maxPSteps){prevPlayerX=player.x;prevPlayerY=player.y;prevPlayerZ=player.z;physicsTickAccum-=physStep;updatePlayer(physStep);if((settings.gameMode||'creative')==='survival'&&!fly&&!playerDead){const needs=stepSurvivalNeeds({hp:survivalHp,hunger:survivalHunger,saturation:survivalSat,exhaustion:survivalExhaustion,regenTimer:survivalRegenTimer,starveTimer:survivalStarveTimer},{dt:physStep,moving:playerMoveSpeed>0.35,sprinting:sprintActive,jumped:survivalJumpedThisStep,hungerEnabled:settings.hungerEnabled!==false});survivalJumpedThisStep=false;const vitalChanged=needs.hp!==survivalHp||needs.hunger!==survivalHunger;survivalHp=needs.hp;survivalHunger=needs.hunger;survivalSat=needs.saturation;survivalExhaustion=needs.exhaustion;survivalRegenTimer=needs.regenTimer;survivalStarveTimer=needs.starveTimer;if(vitalChanged)renderSurvivalBars(true)}else{survivalJumpedThisStep=false}updateBreakParticles(physStep);if(playerModel)playerModel.update(physStep,playerMoveSpeed,grounded,fly,sneakActive,sprintActive);pSteps++;tickMeasurePhys++}const maxBSteps=Math.min(16,Math.max(2,Math.ceil((BLOCK_UPDATE_BASE_TPS*tickSpeed)/40)));blockTickAccum=Math.min(blockTickAccum+simDt,blockStep*maxBSteps);let bSteps=0;while(blockTickAccum>=blockStep&&bSteps<maxBSteps){blockTickAccum-=blockStep;worldBlockTicks++;tickMeasureBlocks++;bSteps++}if(waterSystem&&waterSystem.hasPending()){waterTickAccum=Math.min(waterTickAccum+simDt,(WATER_TICK_MS/1000)*4);const wStep=WATER_TICK_MS/1000;let wSteps=0;while(waterTickAccum>=wStep&&wSteps<3){waterTickAccum-=wStep;waterSystem.stepTick();wSteps++}}else{waterTickAccum=0}const baseHold=Math.max(50,Math.round((Number(settings.blockBreakDelay)||260)*.65));if((isMiningHeld||gpMineHeld||isTouchMiningHeld)&&now>=nextHoldMineAt){const heldStack=getSelectedHotbarStack();let targetB='';if(selected&&isHitVisibleInWorld(selected)){const tp=selected.point,tn=selected.face.normal;targetB=block(Math.floor(tp.x-tn.x*.001),Math.floor(tp.y-tn.y*.001),Math.floor(tp.z-tn.z*.001))||''}const holdRepeat=Math.max(40,Math.round(baseHold/getMiningSpeedMultiplier(heldStack?.id,targetB)));edit(false);nextHoldMineAt=now+holdRepeat/Math.max(0.25,tickSpeed)}if(gpPlaceHeld&&now>=nextGpPlaceAt){edit(true);nextGpPlaceAt=now+Math.max(70,baseHold)/Math.max(0.25,tickSpeed)}lastMsptMs=lastMsptMs*0.85+(performance.now()-simT0)*0.15}else{playerMoveSpeed=0;lastMsptMs=0}}else{playerMoveSpeed=0;if(tickSpeed>0)updateBreakParticles(simDt)}if(waterUniforms)waterUniforms.uTime.value=now/1000;if(waterMeshDirty)rebuildWaterMesh();updateWaterfallSplashParticles(dt);const tickElap=now-tickMeasureStart;if(tickElap>=500){measuredBlockTps=Math.round(tickMeasureBlocks*1000/tickElap);measuredPhysTps=Math.round(tickMeasurePhys*1000/tickElap);tickMeasureBlocks=0;tickMeasurePhys=0;tickMeasureStart=now}if(isMiningHeld||gpMineHeld||gpPlaceHeld||isTouchMiningHeld||(touchControls&&touchControls.isActiveGesture())||Math.abs(player.x-lastActX)>1e-3||Math.abs(player.y-lastActY)>1e-3||Math.abs(player.z-lastActZ)>1e-3||Math.abs(cameraYaw-lastActYaw)>1e-3||Math.abs(cameraPitch-lastActPitch)>1e-3){lastActX=player.x;lastActY=player.y;lastActZ=player.z;lastActYaw=cameraYaw;lastActPitch=cameraPitch;lastActivityMs=now}const renderAlpha=(gameStarted&&!simPaused&&tickSpeed>0)?Math.max(0,Math.min(1,physicsTickAccum/physStep)):1;const camPX=prevPlayerX+(player.x-prevPlayerX)*renderAlpha,camPY=prevPlayerY+(player.y-prevPlayerY)*renderAlpha,camPZ=prevPlayerZ+(player.z-prevPlayerZ)*renderAlpha;smoothArrowCamera(dt);updateCamera(dt,camPX,camPY,camPZ);updateCameraOcclusion(dt);updateLightingSystem(dt,now/1000);audio.updateAmbient(smoothPlayerSky);updateChunks(now,!wantedChunks.size);processChunkQueue();const uploadMs=processPendingWorkerChunks();if(!gameReady){
 // Ensure the 5x5 core and all initial visible in-frame chunks are ready before opening the world.
 const coreTotal=25;
 let coreReady=0;
 const cx=Math.floor(player.x/CH),cz=Math.floor(player.z/CH);
 for(let dx=-2;dx<=2;dx++)for(let dz=-2;dz<=2;dz++)if(loaded.has(chunkKey(cx+dx,cz+dz)))coreReady++;
 let frameReady=0;
 const frameTarget=Math.min(frameChunks.size,90);
 if(frameTarget>0){for(const fid of frameChunks)if(loaded.has(fid))frameReady++}
 const total=coreTotal+frameTarget;
 const ready=coreReady+Math.min(frameTarget,frameReady);
 const pct=Math.floor(ready/Math.max(1,total)*100);
 loadStatus.textContent='Loading world… '+pct+'% ('+ready+'/'+total+' chunks)';
 if(coreReady>=coreTotal&&frameReady>=frameTarget){gameReady=true;regionBatcher.flush(64,0,player.x,player.z,true);regionBatcher.updateSectorRenderOrders(player.x,player.z);warmUpShaders();loadStatus.textContent='World ready';playButton.disabled=false;playButton.textContent='PLAY GAME (A)';if(autoStartParam&&!gameStarted)setTimeout(()=>{if(!gameStarted&&playButton&&!playButton.disabled)playButton.click()},50)}
}processOutlineRebuildQueue();if(gameStarted&&!simPaused)updateSelection(now);fpsFrames++;const fpsElapsed=now-fpsStart;if((fps===0&&fpsElapsed>=350)||fpsElapsed>=900){fps=Math.round(fpsFrames*1000/fpsElapsed);fpsFrames=0;fpsStart=now;if(settings.adaptiveResolution&&gameReady&&gameStarted&&!simPaused&&!idleThrottled){const targetFps=(settings.maxFps>0?settings.maxFps:60)*0.92;if(fps<targetFps-5&&adaptiveResScale>0.6){adaptiveResScale=Math.max(0.6,adaptiveResScale-0.08);applyResolution()}else if(fps>=targetFps+2&&adaptiveResScale<1){adaptiveResScale=Math.min(1,adaptiveResScale+0.04);applyResolution()}}}if(now-lastStatsUpdate>=100){lastStatsUpdate=now;const showCoords=settings.showCoordinates!==false;const showFps=settings.showFps!==false;let nextText='';if(showCoords)nextText+='XYZ: '+player.x.toFixed(1)+' / '+player.y.toFixed(1)+' / '+player.z.toFixed(1);if(showFps)nextText+=(nextText?'  ':'')+'FPS: '+fps;const nextShown=nextText.length>0;if(hudEl&&nextShown!==lastHudShown){hudEl.style.display=nextShown?'block':'none';lastHudShown=nextShown}if(nextText!==lastStatsText){stats.textContent=nextText;lastStatsText=nextText}if(settingsOpen)syncSettingsGameInfo()}let shadowMs=0,renderMs=0;if(gameReady){if(regionBatcher.stats.dirtyCount>0){const forceSecFlush=(regionBatcher.stats.dirtyCount<=4&&!workerQueued.size&&!chunkQueue.length)||(ampe.stats.missingInFrame||0)>0;if(regionBatcher.flush(16,6.5,player.x,player.z,forceSecFlush)>0){regionBatcher.updateSectorRenderOrders(player.x,player.z);cullDirty=true}}const st0=performance.now();renderShadowPass();shadowMs=performance.now()-st0;applyCameraVisibilityCulling();const rt0=performance.now();renderer.render(scene,camera);renderMs=performance.now()-rt0;const info=renderer.info;ampe.stats.drawCalls=info.render.calls;ampe.stats.triangles=info.render.triangles;ampe.stats.geometries=info.memory.geometries;ampe.stats.textures=info.memory.textures;ampe.stats.loadedChunks=loaded.size;ampe.stats.cachedChunks=reusableChunkMeshes.size;ampe.stats.sectorCount=regionBatcher.stats.sectorCount;ampe.stats.batchRebuilds=regionBatcher.stats.rebuilds;ampe.stats.batchMs=regionBatcher.stats.lastRebuildMs;ampe.stats.earlyZActive=regionBatcher.stats.earlyZActive;let wActive=0;for(let i=0;i<workerInFlight.length;i++)wActive+=workerInFlight[i]||0;ampe.stats.workerActive=wActive;ampe.recordFrame(performance.now()-frameT0,renderMs,shadowMs,uploadMs);updateDebugInfo(now)}if(inventoryOpen)renderInvPreview(dt);if(pauseMenuOpen)renderPausePreview(dt);scheduleNextFrame()}if(!loadWorldFromStorage()){player.y=groundTopAt(0,0)+PLAYER_BOTTOM;prevPlayerX=player.x;prevPlayerY=player.y;prevPlayerZ=player.z}else{const g0=groundTopAt(player.x,player.z);if(player.y<g0+PLAYER_BOTTOM-0.5||player.y>g0+10){player.y=Math.max(g0,getSeaLevel())+PLAYER_BOTTOM;prevPlayerX=player.x;prevPlayerY=player.y;prevPlayerZ=player.z;vy=0;grounded=true}}updateCamera();updateChunks(performance.now(),true);scheduleNextFrame();
document.addEventListener('visibilitychange',()=>{if(document.hidden){settings.timeOfDay=worldTimeOfDay;saveSettings();if(settings.autoSave!==false&&gameReady)saveWorldToStorage(false);if(settings.pauseHiddenTab!==false){if(pendingRafId){cancelAnimationFrame(pendingRafId);pendingRafId=0}if(pendingFrameTimer){clearTimeout(pendingFrameTimer);pendingFrameTimer=0}}}else{last=performance.now();nextFrameDeadline=0;scheduleNextFrame()}});
addEventListener('beforeunload',()=>{settings.timeOfDay=worldTimeOfDay;saveSettings();if(settings.autoSave!==false&&gameReady)saveWorldToStorage(false)});
addEventListener('resize',()=>{syncOrientationState();invalidateCanvasRect();applyFov();applyResolution();updateChunks(performance.now(),true);if(inventoryOpen)resizeInvPreview();if(pauseMenuOpen)resizePausePreview()});
if(typeof window!=='undefined'){
 window.__voxelDebug={
  getState:()=>{
   const missingFrame=[];
   for(const id of frameChunks){if(!loaded.has(id))missingFrame.push([decodeChunkX(id),decodeChunkZ(id)])}
   const sectors=regionBatcher.getSectorList().map(s=>({sx:s.sx,sz:s.sz,chunks:s.chunks.size,vis:s.hasVisible,hasMesh:Boolean(s.terrainMesh),min:[s.worldBox.min.x,s.worldBox.min.y,s.worldBox.min.z],max:[s.worldBox.max.x,s.worldBox.max.y,s.worldBox.max.z],occTop:s.occluderTopY}));
   return{
    player:[player.x,player.y,player.z],
    cam:[camera.position.x,camera.position.y,camera.position.z],
    camFov:camera.fov,uiFov:settings.cameraFov,aspect:camera.aspect,far:camera.far,
    yawDeg:cameraYaw*180/Math.PI,pitchDeg:cameraPitch*180/Math.PI,
    autoDist:autoRenderDist,fogEnd:miningUniforms.uFogEnd.value,
    loaded:loaded.size,want:wantedChunks.size,frameCount:frameChunks.size,
    queue:chunkQueue.length,pending:pendingWorkerChunks.length,workerQ:workerQueued.size,
    missingInFrame:missingFrame.length,missingFrameSample:missingFrame.slice(0,20),
    hiddenSectors:sectors.filter(s=>!s.vis),
    noMeshSectors:sectors.filter(s=>!s.hasMesh),
    hp:survivalHp,
    hunger:survivalHunger,
    dead:playerDead,
    fly,
    inWater:playerInWater,
    underwaterCam:underwaterCamActive,
    waterStats:waterSystem?waterSystem.getStats():{total:0,sources:0,pending:0},
    waterMeshVisible:waterMesh.visible,
    selectedIsWaterSource:Boolean(selected&&selected.isWaterSource),
    fogStart:miningUniforms.uFogStart.value,
    touchMode:document.body.classList.contains('touch-mode'),
    touchCursorActive:document.body.classList.contains('touch-cursor-active')
   };
  },
  placeWaterSource:(x,y,z)=>{if(!waterSystem)return false;const ok=waterSystem.placeSource(x|0,y|0,z|0);waterMeshDirty=true;return ok},
  removeWater:(x,y,z)=>{if(!waterSystem)return false;const ok=waterSystem.removeWater(x|0,y|0,z|0);waterMeshDirty=true;return ok},
  settleWater:(n=30)=>{if(!waterSystem)return 0;const c=waterSystem.settle(n);rebuildWaterMesh();return c},
  setCameraView:(px,py,pz,cyawDeg,cpitchDeg,dist)=>{
   if(Number.isFinite(px)&&Number.isFinite(py)&&Number.isFinite(pz)){player.x=px;player.y=py;player.z=pz;prevPlayerX=px;prevPlayerY=py;prevPlayerZ=pz}
   if(Number.isFinite(cyawDeg)){cameraTargetYaw=cameraYaw=cyawDeg*Math.PI/180}
   if(Number.isFinite(cpitchDeg)){cameraTargetPitch=cameraPitch=clampCameraPitch(cpitchDeg*Math.PI/180)}
   if(Number.isFinite(dist)){cameraDistance=dist}
   updateCamera();
  },
  getGroundY:(x,z)=>groundTopAt(x,z)
 };
}
