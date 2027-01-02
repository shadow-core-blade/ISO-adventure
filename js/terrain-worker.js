import {
 height,biome,hydrologyAt,isSubmergedSandAt,terrainBlockCodeAt,
 isCaveAt,hasExposedCaveInColumn,collectChunkBiomeProps,BIOME_ID,
 WATER_KIND,NO_WATER_TOP,setTerrainConfig,getTerrainConfig,getTerrainConfigVersion
} from './terrain.js';
import {BLOCK_TYPE_CODE,BLOCK_LIN_R,BLOCK_LIN_G,BLOCK_LIN_B} from './items.js';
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
} from './voxel-mesher-core.js';

const CH=16;
const MIN_Y=-64;
const MAX_Y=128;
const H_STRIDE=CH+2;
const greedyWS=createHeightmapGreedyWorkspace(CH);
const editedMerger=createEditedSliceMerger(CH);
const editedOutlineMerger=createOutlineSpanMerger(CH);
let lastGreedyQuads=0,lastNaiveFaces=0,lastMinSurfaceH=-64;

const TYPE_R=BLOCK_LIN_R;
const TYPE_G=BLOCK_LIN_G;
const TYPE_B=BLOCK_LIN_B;
const TORCH_CODE=BLOCK_TYPE_CODE.torch;
const WATER_CODE=BLOCK_TYPE_CODE.water;
const GLOWSTONE_CODE=BLOCK_TYPE_CODE.glowstone;
const LANTERN_CODE=BLOCK_TYPE_CODE.sea_lantern;
const LOG_CODE=BLOCK_TYPE_CODE.log;
const BIRCH_LOG_CODE=BLOCK_TYPE_CODE.birch_log;
const GRASS_CODE=BLOCK_TYPE_CODE.grass;
const FOREST_GRASS_CODE=BLOCK_TYPE_CODE.forest_grass;
const MEADOW_GRASS_CODE=BLOCK_TYPE_CODE.meadow_grass;
const ISLAND_GRASS_CODE=BLOCK_TYPE_CODE.island_grass;
const SNOW_CODE=BLOCK_TYPE_CODE.snow;
const SAND_CODE=BLOCK_TYPE_CODE.sand;
const SANDSTONE_CODE=BLOCK_TYPE_CODE.sandstone;
const ALPINE_STONE_CODE=BLOCK_TYPE_CODE.alpine_stone;
const STONE_CODE=BLOCK_TYPE_CODE.stone;
const DIRT_CODE=BLOCK_TYPE_CODE.dirt;
const FLOWER_RED_CODE=BLOCK_TYPE_CODE.flower_red;
const FLOWER_YELLOW_CODE=BLOCK_TYPE_CODE.flower_yellow;
const FLOWER_BLUE_CODE=BLOCK_TYPE_CODE.flower_blue;
const FLOWER_WHITE_CODE=BLOCK_TYPE_CODE.flower_white;
const GR=TYPE_R[GRASS_CODE],GG=TYPE_G[GRASS_CODE],GB=TYPE_B[GRASS_CODE];
const DR=TYPE_R[DIRT_CODE],DG=TYPE_G[DIRT_CODE],DB=TYPE_B[DIRT_CODE];
const SR=TYPE_R[STONE_CODE],SG=TYPE_G[STONE_CODE],SB=TYPE_B[STONE_CODE];
const SDR=TYPE_R[SAND_CODE],SDG=TYPE_G[SAND_CODE],SDB=TYPE_B[SAND_CODE];
const SSR=TYPE_R[SANDSTONE_CODE],SSG=TYPE_G[SANDSTONE_CODE],SSB=TYPE_B[SANDSTONE_CODE];
const ASR=TYPE_R[ALPINE_STONE_CODE],ASG=TYPE_G[ALPINE_STONE_CODE],ASB=TYPE_B[ALPINE_STONE_CODE];
const isFlowerCode=c=>c===FLOWER_RED_CODE||c===FLOWER_YELLOW_CODE||c===FLOWER_BLUE_CODE||c===FLOWER_WHITE_CODE;
const isNonSolidCode=c=>c===TORCH_CODE||c===WATER_CODE||isFlowerCode(c);
const isSplitTopCode=c=>c===GRASS_CODE||c===FOREST_GRASS_CODE||c===MEADOW_GRASS_CODE||c===ISLAND_GRASS_CODE||c===SNOW_CODE;
const AO_CURVE=new Float32Array([0.42,0.64,0.84,1.0]);
const SKY_FALLOFF=new Float32Array([1,0.72,0.48,0.28,0.14,0.06,0.02,0]);
const EMIT_FALLOFF=new Float32Array([1,0.96,0.78,0.54,0.32,0.16]);
const MAX_SKY_DEPTH=6;
const isEmissiveCode=c=>c===TORCH_CODE||c===GLOWSTONE_CODE||c===LANTERN_CODE;
const emissiveSources=[];

// Safe IEEE-754 integer coordinate keys (cover x,z in ±1,048,576, y in [-64..191])
const COORD_BIAS=1048576;
const COORD_SPAN=2097152;
function colKey(x,z){return (x+COORD_BIAS)*COORD_SPAN+(z+COORD_BIAS)}
function voxelKey(x,y,z){return ((x+COORD_BIAS)*COORD_SPAN+(z+COORD_BIAS))*256+(y+64)}

function packU8(v){
 const n=Math.round(v*255);
 return n<0?0:n>255?255:n;
}

// Module-level reusable scratch buffers eliminate per-chunk array/GC churn inside workers.
const heights=new Int16Array(H_STRIDE*H_STRIDE);
const biomes=new Uint8Array(H_STRIDE*H_STRIDE);
const biomeIdGrid=new Uint8Array(H_STRIDE*H_STRIDE);
const surfGrid=new Uint8Array(H_STRIDE*H_STRIDE);
const mtnMaskGrid=new Float32Array(H_STRIDE*H_STRIDE);
const sandGrid=new Uint8Array(H_STRIDE*H_STRIDE);
const wTopGrid=new Int16Array(H_STRIDE*H_STRIDE);
const wBaseGrid=new Int16Array(H_STRIDE*H_STRIDE);
const wKindGrid=new Uint8Array(H_STRIDE*H_STRIDE);
const wFxGrid=new Float32Array(H_STRIDE*H_STRIDE);
const wFzGrid=new Float32Array(H_STRIDE*H_STRIDE);
const wDropGrid=new Uint8Array(H_STRIDE*H_STRIDE);
const wMerged=new Uint8Array(CH*CH);
const voidSet=new Set();
const ySeen=new Uint8Array(256);
const yList=new Int16Array(256);
const localColTop=new Int16Array(CH*CH);
let blocksBuf=new Int32Array(2048*4);
let blocksLen=0;
function pushBlockTuple(x,y,z,t){
 if(blocksLen+4>blocksBuf.length){
  const next=new Int32Array(blocksBuf.length*2);
  next.set(blocksBuf);
  blocksBuf=next;
 }
 blocksBuf[blocksLen++]=x;
 blocksBuf[blocksLen++]=y;
 blocksBuf[blocksLen++]=z;
 blocksBuf[blocksLen++]=t;
}
// Reusable Maps/Sets for edited/voxel chunk builds (zero per-job container allocation)
const editMap=new Map();
const propMap=new Map();
const propHaloSet=new Set();
let propBuf=new Int32Array(512*4);
let propLen=0;
function pushPropTuple(x,y,z,t){
 if(propLen+4>propBuf.length){
  const next=new Int32Array(propBuf.length*2);
  next.set(propBuf);
  propBuf=next;
 }
 propBuf[propLen++]=x;
 propBuf[propLen++]=y;
 propBuf[propLen++]=z;
 propBuf[propLen++]=t;
}
const colEditTops=new Map();
const colHasEdits=new Set();
const editTopsLocal=new Map();
const editedCandidateYs=new Map();
const airSkyCache=new Map();
const bfsVisited=new Set();
const bfsQ=new Int32Array(160*4);
const candSetPool=[];

let vertCap=4096;
let edgeCap=2048;
let posBuf=new Float32Array(vertCap*3);
let nrmBuf=new Int8Array(vertCap*3);
let colBuf=new Uint8Array(vertCap*3);
let aoBuf=new Uint8Array(vertCap);
let skyBuf=new Uint8Array(vertCap);
let edgeBuf=new Float32Array(edgeCap*3);
let edgeSkyBuf=new Uint8Array(edgeCap);

// 6 cardinal normal buckets: 0:+X, 1:-X, 2:+Y, 3:-Y, 4:+Z, 5:-Z
const dirIdxCap=new Uint32Array([1536,1536,1536,256,1536,1536]);
const dirIdxBuf=[
 new Uint32Array(dirIdxCap[0]),
 new Uint32Array(dirIdxCap[1]),
 new Uint32Array(dirIdxCap[2]),
 new Uint32Array(dirIdxCap[3]),
 new Uint32Array(dirIdxCap[4]),
 new Uint32Array(dirIdxCap[5])
];
const dirICount=new Uint32Array(6);

function ensureVertCap(needed){
 if(needed<=vertCap)return;
 let next=vertCap;
 while(next<needed)next*=2;
 const np=new Float32Array(next*3);np.set(posBuf);posBuf=np;
 const nn=new Int8Array(next*3);nn.set(nrmBuf);nrmBuf=nn;
 const nc=new Uint8Array(next*3);nc.set(colBuf);colBuf=nc;
 const na=new Uint8Array(next);na.set(aoBuf);aoBuf=na;
 const ns=new Uint8Array(next);ns.set(skyBuf);skyBuf=ns;
 vertCap=next;
}
function ensureDirIdxCap(dir,needed){
 if(needed<=dirIdxCap[dir])return;
 let next=dirIdxCap[dir]||256;
 while(next<needed)next*=2;
 const ni=new Uint32Array(next);ni.set(dirIdxBuf[dir]);dirIdxBuf[dir]=ni;
 dirIdxCap[dir]=next;
}
function ensureEdgeCap(needed){
 if(needed<=edgeCap)return;
 let next=edgeCap;
 while(next<needed)next*=2;
 const ne=new Float32Array(next*3);ne.set(edgeBuf);edgeBuf=ne;
 const ns=new Uint8Array(next);ns.set(edgeSkyBuf);edgeSkyBuf=ns;
 edgeCap=next;
}
function normalToDir(nx,ny,nz){
 if(nx>0)return 0;
 if(nx<0)return 1;
 if(ny>0)return 2;
 if(ny<0)return 3;
 if(nz>0)return 4;
 return 5;
}

let vCount=0,iCount=0,eCount=0,chunkMinY=1e9,chunkMaxY=-1e9;
function emitQuadPacked(
 x0p,y0p,z0p,x1p,y1p,z1p,x2p,y2p,z2p,x3p,y3p,z3p,
 nx,ny,nz,cr,cg,cb,a0,a1,a2,a3,sl
){
 if(vCount+4>vertCap)ensureVertCap(vCount+4);
 const dir=normalToDir(nx,ny,nz);
 const dc=dirICount[dir];
 if(dc+6>dirIdxCap[dir])ensureDirIdxCap(dir,dc+6);
 if(y0p<chunkMinY)chunkMinY=y0p;if(y0p>chunkMaxY)chunkMaxY=y0p;
 if(y1p<chunkMinY)chunkMinY=y1p;if(y1p>chunkMaxY)chunkMaxY=y1p;
 if(y2p<chunkMinY)chunkMinY=y2p;if(y2p>chunkMaxY)chunkMaxY=y2p;
 if(y3p<chunkMinY)chunkMinY=y3p;if(y3p>chunkMaxY)chunkMaxY=y3p;
 const o3=vCount*3;
 posBuf[o3]=x0p;posBuf[o3+1]=y0p;posBuf[o3+2]=z0p;
 posBuf[o3+3]=x1p;posBuf[o3+4]=y1p;posBuf[o3+5]=z1p;
 posBuf[o3+6]=x2p;posBuf[o3+7]=y2p;posBuf[o3+8]=z2p;
 posBuf[o3+9]=x3p;posBuf[o3+10]=y3p;posBuf[o3+11]=z3p;
 const inx=nx*127,iny=ny*127,inz=nz*127;
 nrmBuf[o3]=inx;nrmBuf[o3+1]=iny;nrmBuf[o3+2]=inz;
 nrmBuf[o3+3]=inx;nrmBuf[o3+4]=iny;nrmBuf[o3+5]=inz;
 nrmBuf[o3+6]=inx;nrmBuf[o3+7]=iny;nrmBuf[o3+8]=inz;
 nrmBuf[o3+9]=inx;nrmBuf[o3+10]=iny;nrmBuf[o3+11]=inz;
 const ucr=packU8(cr),ucg=packU8(cg),ucb=packU8(cb);
 colBuf[o3]=ucr;colBuf[o3+1]=ucg;colBuf[o3+2]=ucb;
 colBuf[o3+3]=ucr;colBuf[o3+4]=ucg;colBuf[o3+5]=ucb;
 colBuf[o3+6]=ucr;colBuf[o3+7]=ucg;colBuf[o3+8]=ucb;
 colBuf[o3+9]=ucr;colBuf[o3+10]=ucg;colBuf[o3+11]=ucb;
 aoBuf[vCount]=packU8(a0);aoBuf[vCount+1]=packU8(a1);aoBuf[vCount+2]=packU8(a2);aoBuf[vCount+3]=packU8(a3);
 const usl=packU8(sl);
 skyBuf[vCount]=usl;skyBuf[vCount+1]=usl;skyBuf[vCount+2]=usl;skyBuf[vCount+3]=usl;
 const ib=dirIdxBuf[dir];
 if(a0+a2>a1+a3){
  ib[dc]=vCount;ib[dc+1]=vCount+1;ib[dc+2]=vCount+2;
  ib[dc+3]=vCount;ib[dc+4]=vCount+2;ib[dc+5]=vCount+3;
 }else{
  ib[dc]=vCount+1;ib[dc+1]=vCount+2;ib[dc+2]=vCount+3;
  ib[dc+3]=vCount+1;ib[dc+4]=vCount+3;ib[dc+5]=vCount;
 }
 dirICount[dir]=dc+6;
 vCount+=4;iCount+=6;
}

function emitEdgeXSpan(x,z0p,z1p,y,halfOW,slByte){
 if(eCount+4>edgeCap)ensureEdgeCap(eCount+4);
 const o3=eCount*3;
 edgeBuf[o3]=x-halfOW;edgeBuf[o3+1]=y;edgeBuf[o3+2]=z0p;
 edgeBuf[o3+3]=x-halfOW;edgeBuf[o3+4]=y;edgeBuf[o3+5]=z1p;
 edgeBuf[o3+6]=x+halfOW;edgeBuf[o3+7]=y;edgeBuf[o3+8]=z1p;
 edgeBuf[o3+9]=x+halfOW;edgeBuf[o3+10]=y;edgeBuf[o3+11]=z0p;
 edgeSkyBuf[eCount]=slByte;edgeSkyBuf[eCount+1]=slByte;edgeSkyBuf[eCount+2]=slByte;edgeSkyBuf[eCount+3]=slByte;
 eCount+=4;
}
function emitEdgeZSpan(x0p,x1p,z,y,halfOW,slByte){
 if(eCount+4>edgeCap)ensureEdgeCap(eCount+4);
 const o3=eCount*3;
 edgeBuf[o3]=x0p;edgeBuf[o3+1]=y;edgeBuf[o3+2]=z+halfOW;
 edgeBuf[o3+3]=x1p;edgeBuf[o3+4]=y;edgeBuf[o3+5]=z+halfOW;
 edgeBuf[o3+6]=x1p;edgeBuf[o3+7]=y;edgeBuf[o3+8]=z-halfOW;
 edgeBuf[o3+9]=x0p;edgeBuf[o3+10]=y;edgeBuf[o3+11]=z-halfOW;
 edgeSkyBuf[eCount]=slByte;edgeSkyBuf[eCount+1]=slByte;edgeSkyBuf[eCount+2]=slByte;edgeSkyBuf[eCount+3]=slByte;
 eCount+=4;
}

let swPos=[],swNrm=[],swUv=[],swFlow=[],swSky=[],swIdx=[],wfBases=[],swVCount=0;
function resetStaticWaterBuf(){
 swPos.length=0;swNrm.length=0;swUv.length=0;swFlow.length=0;swSky.length=0;swIdx.length=0;wfBases.length=0;swVCount=0;
}
function emitWaterQuad(x0p,y0p,z0p,x1p,y1p,z1p,x2p,y2p,z2p,x3p,y3p,z3p,nx,ny,nz,u0,v0,u1,v1,fx,fz,light){
 swPos.push(x0p,y0p,z0p,x1p,y1p,z1p,x2p,y2p,z2p,x3p,y3p,z3p);
 for(let i=0;i<4;i++){
  swNrm.push(nx,ny,nz);
  swFlow.push(fx,fz);
  swSky.push(light);
 }
 swUv.push(u0,v0,u1,v0,u1,v1,u0,v1);
 swIdx.push(swVCount,swVCount+1,swVCount+2,swVCount,swVCount+2,swVCount+3);
 swVCount+=4;
}

const WATER_SURF_OFF=8/9; // Exact match to getWaterSurfaceHeight(0, false, false)
function buildStaticWaterGeometry(cx,cz,wsH,hasSolidEdits,isSolidAt){
 resetStaticWaterBuf();
 const x0=cx*CH,z0=cz*CH;
 let anyWater=false;
 for(let x=-1;x<=CH;x++){
  const row=(x+1)*H_STRIDE;
  for(let z=-1;z<=CH;z++){
   const i=row+z+1;
   if(wTopGrid[i]!==NO_WATER_TOP){
    if(x>=0&&x<CH&&z>=0&&z<CH)anyWater=true;
   }
  }
 }
 if(!anyWater)return;

 wMerged.fill(0);
 const isCellOpenWater=(lx,lz)=>{
  const i=(lx+1)*H_STRIDE+lz+1;
  const wt=wTopGrid[i];
  if(wt===NO_WATER_TOP)return false;
  const wx=x0+lx,wz=z0+lz;
  if(voidSet.size>0&&voidSet.has(voxelKey(wx,wt,wz)))return false;
  if(hasSolidEdits&&isSolidAt(wx,wt,wz))return false;
  return true;
 };
 const quantFlow=(v)=>Math.round(v*4);

 // 1. Greedy-merged flat horizontal top quads (collapses 16x16 ocean/lake chunk to 1 quad / 2 triangles!)
 for(let x=0;x<CH;x++){
  for(let z=0;z<CH;z++){
   const ci=x*CH+z;
   if(wMerged[ci])continue;
   if(!isCellOpenWater(x,z)){wMerged[ci]=1;continue;}
   const gi=(x+1)*H_STRIDE+z+1;
   const wt=wTopGrid[gi];
   const qfx=quantFlow(wFxGrid[gi]);
   const qfz=quantFlow(wFzGrid[gi]);
   const fx=wFxGrid[gi];
   const fz=wFzGrid[gi];
   const wk=wKindGrid[gi];
   // Extend width along Z (merge all flat cells at identical water level for zero seams & 1 quad per chunk!)
   let d=1;
   while(z+d<CH){
    const nci=x*CH+(z+d);
    if(wMerged[nci]||!isCellOpenWater(x,z+d))break;
    const ngi=(x+1)*H_STRIDE+(z+d+1);
    if(wTopGrid[ngi]!==wt)break;
    d++;
   }
   // Extend width along X
   let w=1;
   outer:while(x+w<CH){
    for(let k=0;k<d;k++){
     const nci=(x+w)*CH+(z+k);
     if(wMerged[nci]||!isCellOpenWater(x+w,z+k))break outer;
     const ngi=(x+w+1)*H_STRIDE+(z+k+1);
     if(wTopGrid[ngi]!==wt)break outer;
    }
    w++;
   }
   for(let dx=0;dx<w;dx++)for(let dz=0;dz<d;dz++)wMerged[(x+dx)*CH+(z+dz)]=1;
   const wx=x0+x,wz=z0+z;
   const yTop=wt+WATER_SURF_OFF;
   const fMag=Math.hypot(fx,fz);
   const uFx=fMag>0.01?fx*1.1:0,uFz=fMag>0.01?fz*1.1:0;
   emitWaterQuad(
    wx,yTop,wz+d,
    wx+w,yTop,wz+d,
    wx+w,yTop,wz,
    wx,yTop,wz,
    0,1,0,
    0,0,w,d,
    uFx,uFz,
    1.0
   );
  }
 }

 // 2. Side wall / waterfall curtain quads (culled against adjacent solid blocks and equal-height water)
 const DIRS=[[1,0,0.88],[-1,0,0.88],[0,1,0.92],[0,-1,0.92]];
 for(let d=0;d<4;d++){
  const dx=DIRS[d][0],dz=DIRS[d][1],light=DIRS[d][2];
  for(let x=0;x<CH;x++){
   for(let z=0;z<CH;z++){
    if(!isCellOpenWater(x,z))continue;
    const gi=(x+1)*H_STRIDE+z+1;
    const wt=wTopGrid[gi];
    const wb=wBaseGrid[gi];
    const wk=wKindGrid[gi];
    const wdrop=wDropGrid[gi];
    const ngi=(x+dx+1)*H_STRIDE+(z+dz+1);
    const nh=wsH[ngi];
    const nwt=wTopGrid[ngi];
    const nVoided=nwt!==NO_WATER_TOP&&voidSet.size>0&&voidSet.has(voxelKey(x0+x+dx,nwt,z0+z+dz));
    const effNwt=nVoided?NO_WATER_TOP:nwt;
    const topY=wt+WATER_SURF_OFF;
    // Determine bottom of exposed water wall facing neighbor
    let solidTop=nh+1;
    if(hasSolidEdits&&solidTop<wt+1){
     // If player built solid wall against this water side, cull top-to-bottom where covered
     const wxN=x0+x+dx,wzN=z0+z+dz;
     if(isSolidAt(wxN,wt,wzN)&&solidTop<=wt){
      let allSolid=true;
      for(let cy=Math.max(wb,nh+1);cy<=wt;cy++){if(!isSolidAt(wxN,cy,wzN)){allSolid=false;break;}}
      if(allSolid)continue;
     }
    }
    const nWaterTop=(effNwt!==NO_WATER_TOP)?(effNwt+WATER_SURF_OFF):-1e9;
    const loBlock=Math.max(wb,solidTop);
    const loY=Math.max(loBlock,nWaterTop);
    if(topY-loY<=0.02)continue;
    const drop=topY-loY;
    const wx=x0+x,wz=z0+z;
    const isFalling=wk===WATER_KIND.WATERFALL&&drop>=2.0;
    const fy=isFalling?-1.45:0;
    if(d===0){
     emitWaterQuad(wx+1,loY,wz+1,wx+1,loY,wz,wx+1,topY,wz,wx+1,topY,wz+1,1,0,0,0,0,1,drop,0,fy,light);
    }else if(d===1){
     emitWaterQuad(wx,loY,wz,wx,loY,wz+1,wx,topY,wz+1,wx,topY,wz,-1,0,0,0,0,1,drop,0,fy,light);
    }else if(d===2){
     emitWaterQuad(wx,loY,wz+1,wx+1,loY,wz+1,wx+1,topY,wz+1,wx,topY,wz+1,0,0,1,0,0,1,drop,0,fy,light);
    }else{
     emitWaterQuad(wx+1,loY,wz,wx,loY,wz,wx,topY,wz,wx+1,topY,wz,0,0,-1,0,0,1,drop,0,fy,light);
    }
    // Emit subtle waterfall splash base point metadata when a tall curtain impacts lower water/ground
    if((isFalling||drop>=4.0)&&wdrop>=3){
     const bx=wx+0.5+dx*0.58;
     const bz=wz+0.5+dz*0.58;
     const by=loY+0.08;
     wfBases.push(bx,by,bz,drop);
    }
   }
  }
 }
}

function fillChunkHydrology(x0,z0,wsHeights){
 for(let x=-1;x<=CH;x++){
  const wx=x0+x,row=(x+1)*H_STRIDE;
  for(let z=-1;z<=CH;z++){
   const wz=z0+z,i=row+z+1;
   const info=hydrologyAt(wx,wz);
   wsHeights[i]=info.h;
   wTopGrid[i]=info.waterTop;
   wBaseGrid[i]=info.waterBase;
   wKindGrid[i]=info.kind;
   wFxGrid[i]=info.flowX;
   wFzGrid[i]=info.flowZ;
   wDropGrid[i]=info.wfDrop;
   sandGrid[i]=info.isSand?1:0;
   biomeIdGrid[i]=info.biomeId??BIOME_ID.PLAIN;
   surfGrid[i]=info.surfaceCode??(info.isSand?SAND_CODE:GRASS_CODE);
   mtnMaskGrid[i]=info.mtnMask||0;
  }
 }
}

function emitBoxScaled(bx0,by0,bz0,bx1,by1,bz1,cr,cg,cb,sl){
 for(let fi=0;fi<6;fi++){
  const n=FACE_DIRS[fi],fv=FACE_VERTS[fi];
  const nx=n[0],ny=n[1],nz=n[2];
  const shade=ny===1?1.0:ny===-1?0.65:nx!==0?0.78:0.90;
  emitQuadPacked(
   fv[0][0]?bx1:bx0,fv[0][1]?by1:by0,fv[0][2]?bz1:bz0,
   fv[1][0]?bx1:bx0,fv[1][1]?by1:by0,fv[1][2]?bz1:bz0,
   fv[2][0]?bx1:bx0,fv[2][1]?by1:by0,fv[2][2]?bz1:bz0,
   fv[3][0]?bx1:bx0,fv[3][1]?by1:by0,fv[3][2]?bz1:bz0,
   nx,ny,nz,cr*shade,cg*shade,cb*shade,1,1,1,1,sl
  );
 }
}

function emitChunkBiomePropsFast(cx,cz,x0,z0,halfOW,disableAO){
 if(propLen===0)return{quads:0,naive:0};
 const wsHeights=greedyWS.heights;
 const isPropGroundOpaque=(wx,wy,wz)=>{
  const lx=wx-x0,lz=wz-z0;
  if(lx>=-1&&lx<=CH&&lz>=-1&&lz<=CH){
   if(wy<=wsHeights[(lx+1)*H_STRIDE+(lz+1)])return true;
  }
  const vk=voxelKey(wx,wy,wz);
  const pv=propMap.get(vk);
  if(pv!==undefined)return !isNonSolidCode(pv);
  return propHaloSet.has(vk);
 };
 const propAOLvl=(bx,by,bz,ax,ay,az,bx2,by2,bz2)=>{
  if(disableAO)return 3;
  const s1=isPropGroundOpaque(bx+ax,by+ay,bz+az)?1:0;
  const s2=isPropGroundOpaque(bx+bx2,by+by2,bz+bz2)?1:0;
  const cr=isPropGroundOpaque(bx+ax+bx2,by+ay+by2,bz+az+bz2)?1:0;
  return calcAOLevel(s1,s2,cr);
 };

 let pQuads=0,pNaive=0;
 if(halfOW>0)localColTop.fill(-32768);
 const fvTop=FACE_VERTS[2];
 for(let i=0;i<propLen;i+=4){
  const x=propBuf[i],y=propBuf[i+1],z=propBuf[i+2],t=propBuf[i+3];
  if(isFlowerCode(t)){
   emitBoxScaled(x+0.44,y,z+0.44,x+0.56,y+0.34,z+0.56,0.06,0.26,0.04,0.96);
   emitBoxScaled(x+0.30,y+0.30,z+0.30,x+0.70,y+0.54,z+0.70,TYPE_R[t],TYPE_G[t],TYPE_B[t],1.0);
   pQuads+=12;pNaive+=12;
   continue;
  }
  if(halfOW>0){
   const ci=(x-x0)*CH+(z-z0);
   if(y>localColTop[ci])localColTop[ci]=y;
  }
  if(isPropGroundOpaque(x,y+1,z))continue;
  pNaive++;
  const ny=y+1;
  const k0=propAOLvl(x,ny,z,-1,0,0,0,0,1);
  const k1=propAOLvl(x,ny,z,1,0,0,0,0,1);
  const k2=propAOLvl(x,ny,z,1,0,0,0,0,-1);
  const k3=propAOLvl(x,ny,z,-1,0,0,0,0,-1);
  if(k0===k1&&k1===k2&&k2===k3){
   const bKey=(((((y-MIN_Y)&255)<<6)|(t&63))<<2|(k0&3))*256+255;
   addHorizGreedyCell(editedMerger,bKey,x-x0,z-z0);
  }else{
   const topR=(t===LOG_CODE||t===BIRCH_LOG_CODE)?0.46:TYPE_R[t];
   const topG=(t===LOG_CODE||t===BIRCH_LOG_CODE)?0.24:TYPE_G[t];
   const topB=(t===LOG_CODE||t===BIRCH_LOG_CODE)?0.08:TYPE_B[t];
   emitQuadPacked(
    x+fvTop[0][0],y+fvTop[0][1],z+fvTop[0][2],
    x+fvTop[1][0],y+fvTop[1][1],z+fvTop[1][2],
    x+fvTop[2][0],y+fvTop[2][1],z+fvTop[2][2],
    x+fvTop[3][0],y+fvTop[3][1],z+fvTop[3][2],
    0,1,0,topR,topG,topB,
    aoLevelToFloat(k0),aoLevelToFloat(k1),aoLevelToFloat(k2),aoLevelToFloat(k3),1
   );
   pQuads++;
  }
 }
 pQuads+=flushHorizGreedyBuckets(editedMerger,(bKey,lx,lz,w,d)=>{
  const high=Math.floor(bKey/256);
  const aoF=aoLevelToFloat(high&3);
  const t=(high>>>2)&63;
  const y=((high>>>8)&255)+MIN_Y;
  const topR=(t===LOG_CODE||t===BIRCH_LOG_CODE)?0.46:TYPE_R[t];
  const topG=(t===LOG_CODE||t===BIRCH_LOG_CODE)?0.24:TYPE_G[t];
  const topB=(t===LOG_CODE||t===BIRCH_LOG_CODE)?0.08:TYPE_B[t];
  const wx0=x0+lx,wx1=wx0+w,wz0=z0+lz,wz1=wz0+d,wy=y+1;
  emitQuadPacked(wx0,wy,wz1,wx1,wy,wz1,wx1,wy,wz0,wx0,wy,wz0,0,1,0,topR,topG,topB,aoF,aoF,aoF,aoF,1);
 });

 for(let fi=0;fi<6;fi++){
  if(fi===2)continue;
  const n=FACE_DIRS[fi],fv=FACE_VERTS[fi];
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
  const shade=ny===1?1.0:ny===-1?0.65:nx!==0?0.78:0.90;

  for(let i=0;i<propLen;i+=4){
   const x=propBuf[i],y=propBuf[i+1],z=propBuf[i+2],t=propBuf[i+3];
   if(isNonSolidCode(t))continue;
   const ax=x+nx,ay=y+ny,az=z+nz;
   if(isPropGroundOpaque(ax,ay,az))continue;
   pNaive++;
   const k0=propAOLvl(ax,ay,az,du0x,du0y,du0z,dv0x,dv0y,dv0z);
   const k1=propAOLvl(ax,ay,az,du1x,du1y,du1z,dv0x,dv0y,dv0z);
   const k2=propAOLvl(ax,ay,az,du1x,du1y,du1z,dv1x,dv1y,dv1z);
   const k3=propAOLvl(ax,ay,az,du0x,du0y,du0z,dv1x,dv1y,dv1z);
   if(k0===k1&&k1===k2&&k2===k3){
    if(fi===3){
     const bKey=(((((y-MIN_Y)&255)<<6)|(t&63))<<2|(k0&3))*256+255;
     addHorizGreedyCell(editedMerger,bKey,x-x0,z-z0);
    }else{
     const plane=(fi===0||fi===1)?(x-x0):(z-z0);
     const horizBit=(fi===0||fi===1)?(z-z0):(x-x0);
     const sigKey=((((((plane&15)<<6)|(t&63))<<2)|(k0&3))<<8)|255;
     addVertGreedyCell(editedMerger,sigKey,y,horizBit);
    }
    continue;
   }
   emitQuadPacked(
    x+fv[0][0],y+fv[0][1],z+fv[0][2],
    x+fv[1][0],y+fv[1][1],z+fv[1][2],
    x+fv[2][0],y+fv[2][1],z+fv[2][2],
    x+fv[3][0],y+fv[3][1],z+fv[3][2],
    nx,ny,nz,TYPE_R[t]*shade,TYPE_G[t]*shade,TYPE_B[t]*shade,
    aoLevelToFloat(k0),aoLevelToFloat(k1),aoLevelToFloat(k2),aoLevelToFloat(k3),1
   );
   pQuads++;
  }

  if(fi===3){
   pQuads+=flushHorizGreedyBuckets(editedMerger,(bKey,lx,lz,w,d)=>{
    const high=Math.floor(bKey/256);
    const aoF=aoLevelToFloat(high&3);
    const t=(high>>>2)&63;
    const y=((high>>>8)&255)+MIN_Y;
    const wx0=x0+lx,wx1=wx0+w,wz0=z0+lz,wz1=wz0+d;
    emitQuadPacked(wx0,y,wz0,wx1,y,wz0,wx1,y,wz1,wx0,y,wz1,0,-1,0,TYPE_R[t]*0.65,TYPE_G[t]*0.65,TYPE_B[t]*0.65,aoF,aoF,aoF,aoF,1);
   });
  }else{
   pQuads+=flushVertGreedyBuckets(editedMerger,(sigKey,hStart,startY,hLen,hY)=>{
    const aoF=aoLevelToFloat((sigKey>>>8)&3);
    const t=(sigKey>>>10)&63;
    const plane=(sigKey>>>16)&15;
    const cr=TYPE_R[t]*shade,cg=TYPE_G[t]*shade,cb=TYPE_B[t]*shade;
    const y0=startY,y1=startY+hY;
    if(fi===0){
     const wx=x0+plane+1,wz0=z0+hStart,wz1=wz0+hLen;
     emitQuadPacked(wx,y0,wz0,wx,y1,wz0,wx,y1,wz1,wx,y0,wz1,1,0,0,cr,cg,cb,aoF,aoF,aoF,aoF,1);
    }else if(fi===1){
     const wx=x0+plane,wz0=z0+hStart,wz1=wz0+hLen;
     emitQuadPacked(wx,y0,wz1,wx,y1,wz1,wx,y1,wz0,wx,y0,wz0,-1,0,0,cr,cg,cb,aoF,aoF,aoF,aoF,1);
    }else if(fi===4){
     const wz=z0+plane+1,wx0=x0+hStart,wx1=wx0+hLen;
     emitQuadPacked(wx1,y0,wz,wx1,y1,wz,wx0,y1,wz,wx0,y0,wz,0,0,1,cr,cg,cb,aoF,aoF,aoF,aoF,1);
    }else{
     const wz=z0+plane,wx0=x0+hStart,wx1=wx0+hLen;
     emitQuadPacked(wx0,y0,wz,wx0,y1,wz,wx1,y1,wz,wx1,y0,wz,0,0,-1,cr,cg,cb,aoF,aoF,aoF,aoF,1);
    }
   });
  }
 }

 if(halfOW>0){
  const propTopLookup=(wx,wz)=>{
   const lx=wx-x0,lz=wz-z0;
   if(lx>=0&&lx<CH&&lz>=0&&lz<CH){
    const pt=localColTop[lx*CH+lz];
    if(pt!==-32768)return pt;
   }
   const gh=(lx>=-1&&lx<=CH&&lz>=-1&&lz<=CH)?wsHeights[(lx+1)*H_STRIDE+(lz+1)]:MIN_Y;
   return gh;
  };
  for(let i=0;i<propLen;i+=4){
   if(isNonSolidCode(propBuf[i+3]))continue;
   const wx=propBuf[i],wy=propBuf[i+1],wz=propBuf[i+2];
   const lx=wx-x0,lz=wz-z0;
   if(localColTop[lx*CH+lz]!==wy)continue;
   if(wy>propTopLookup(wx+1,wz)&&!isPropGroundOpaque(wx+1,wy,wz))addOutlineEdgeCell(editedOutlineMerger,0,wy,255,lx,lz);
   if(wy>propTopLookup(wx-1,wz)&&!isPropGroundOpaque(wx-1,wy,wz))addOutlineEdgeCell(editedOutlineMerger,1,wy,255,lx,lz);
   if(wy>propTopLookup(wx,wz+1)&&!isPropGroundOpaque(wx,wy,wz+1))addOutlineEdgeCell(editedOutlineMerger,2,wy,255,lz,lx);
   if(wy>propTopLookup(wx,wz-1)&&!isPropGroundOpaque(wx,wy,wz-1))addOutlineEdgeCell(editedOutlineMerger,3,wy,255,lz,lx);
  }
  flushOutlineEdgeSpans(editedOutlineMerger,(dir,a,b,len,wy,slByte)=>{
   const y=wy+1.004;
   if(dir===0)emitEdgeXSpan(x0+a+1,z0+b,z0+b+len,y,halfOW,slByte);
   else if(dir===1)emitEdgeXSpan(x0+a,z0+b,z0+b+len,y,halfOW,slByte);
   else if(dir===2)emitEdgeZSpan(x0+b,x0+b+len,z0+a+1,y,halfOW,slByte);
   else emitEdgeZSpan(x0+b,x0+b+len,z0+a,y,halfOW,slByte);
  });
 }
 return{quads:pQuads,naive:pNaive};
}

function buildFastProcedural(cx,cz,halfOW,simpleCliffs,disableAO,skipHydrologyFill=false){
 const x0=cx*CH,z0=cz*CH;
 const wsHeights=greedyWS.heights;
 // Single hydrology pass populates heights, biome surfaces, underwater sand mask, and static water grid.
 if(!skipHydrologyFill)fillChunkHydrology(x0,z0,wsHeights);
 vCount=0;iCount=0;eCount=0;chunkMinY=1e9;chunkMaxY=-1e9;
 dirICount.fill(0);

 const cfg=getTerrainConfig();
 const useDirtCliff=cfg.cliffStyle!=='stone';
 const emitSideSpan=(dir,x,z,len,shade,lower,top,aoBL,aoBR,aoTL,aoTR)=>{
  const wx=x0+x,wz=z0+z;
  const rawSpan=(top+1)-lower;
  const invSpan=1/(rawSpan>0.001?rawSpan:0.001);
  const dTL=aoTL-aoBL,dTR=aoTR-aoBR;
  const band=(lo,hi,r,g,b)=>{
   if(hi<=lo)return;
   let t0=(lo-lower)*invSpan;if(t0<0)t0=0;else if(t0>1)t0=1;
   let t1=(hi-lower)*invSpan;if(t1<0)t1=0;else if(t1>1)t1=1;
   const bL=aoBL+dTL*t0,bR=aoBR+dTR*t0,tL=aoBL+dTL*t1,tR=aoBR+dTR*t1;
   const cr=r*shade,cg=g*shade,cb=b*shade;
   if(dir===0)emitQuadPacked(wx+1,lo,wz,wx+1,hi,wz,wx+1,hi,wz+len,wx+1,lo,wz+len,1,0,0,cr,cg,cb,bR,tR,tL,bL,1);
   else if(dir===1)emitQuadPacked(wx,lo,wz+len,wx,hi,wz+len,wx,hi,wz,wx,lo,wz,-1,0,0,cr,cg,cb,bR,tR,tL,bL,1);
   else if(dir===2)emitQuadPacked(wx+len,lo,wz+1,wx+len,hi,wz+1,wx,hi,wz+1,wx,lo,wz+1,0,0,1,cr,cg,cb,bR,tR,tL,bL,1);
   else emitQuadPacked(wx,lo,wz,wx,hi,wz,wx+len,hi,wz,wx+len,lo,wz,0,0,-1,cr,cg,cb,bR,tR,tL,bL,1);
  };
  const gi=(x+1)*H_STRIDE+z+1;
  const sc=surfGrid[gi];
  const bid=biomeIdGrid[gi];
  const isSubSand=sandGrid[gi]===1;
  if(sc===ALPINE_STONE_CODE||sc===STONE_CODE){
   band(lower,top+1,TYPE_R[sc],TYPE_G[sc],TYPE_B[sc]);
   return;
  }
  if(isSubSand){
   const wt=wTopGrid[gi];
   const isUnderWater=wt!==NO_WATER_TOP&&wt>top;
   if(isUnderWater){
    const depth=wt-top;
    const stoneTop=depth>=9?top:top-1;
    if(lower<stoneTop)band(lower,stoneTop,SR,SG,SB);
    const sandLo=lower>stoneTop?lower:stoneTop;
    if(sandLo<top+1)band(sandLo,top+1,SDR,SDG,SDB);
    return;
   }
   const sandCapLo=top+0.64;
   if(bid===BIOME_ID.SAND){
    const ssTop=top-3;
    if(lower<ssTop)band(lower,ssTop,SR,SG,SB);
    const ssLo=lower>ssTop?lower:ssTop;
    if(ssLo<sandCapLo)band(ssLo,sandCapLo,SSR,SSG,SSB);
    band(Math.max(lower,sandCapLo),top+1,SDR,SDG,SDB);
    return;
   }
   if(simpleCliffs||useDirtCliff){
    if(lower<sandCapLo)band(lower,sandCapLo,DR,DG,DB);
    band(Math.max(lower,sandCapLo),top+1,SDR,SDG,SDB);
    return;
   }
   const stoneTop=top-3;
   if(lower<stoneTop)band(lower,stoneTop,SR,SG,SB);
   const dirtStart=lower>stoneTop?lower:stoneTop;
   if(dirtStart<sandCapLo)band(dirtStart,sandCapLo,DR,DG,DB);
   band(Math.max(lower,sandCapLo),top+1,SDR,SDG,SDB);
   return;
  }
  if(simpleCliffs){
   band(lower,top+1,isSplitTopCode(sc)?DR:TYPE_R[sc],isSplitTopCode(sc)?DG:TYPE_G[sc],isSplitTopCode(sc)?DB:TYPE_B[sc]);
   return;
  }
  if(isSplitTopCode(sc)){
   const lipLo=top+0.72;
   const underR=(sc===SNOW_CODE&&bid===BIOME_ID.MOUNTAIN)?ASR:DR;
   const underG=(sc===SNOW_CODE&&bid===BIOME_ID.MOUNTAIN)?ASG:DG;
   const underB=(sc===SNOW_CODE&&bid===BIOME_ID.MOUNTAIN)?ASB:DB;
   if(useDirtCliff&&bid!==BIOME_ID.MOUNTAIN){
    if(lower<lipLo)band(lower,lipLo,underR,underG,underB);
    band(Math.max(lower,lipLo),top+1,TYPE_R[sc],TYPE_G[sc],TYPE_B[sc]);
    return;
   }
   const stoneTop=top-3;
   const deepR=bid===BIOME_ID.MOUNTAIN?ASR:SR;
   const deepG=bid===BIOME_ID.MOUNTAIN?ASG:SG;
   const deepB=bid===BIOME_ID.MOUNTAIN?ASB:SB;
   if(lower<stoneTop)band(lower,stoneTop,deepR,deepG,deepB);
   const dirtStart=lower>stoneTop?lower:stoneTop;
   if(dirtStart<lipLo)band(dirtStart,lipLo,underR,underG,underB);
   band(Math.max(lower,lipLo),top+1,TYPE_R[sc],TYPE_G[sc],TYPE_B[sc]);
   return;
  }
  band(lower,top+1,TYPE_R[sc],TYPE_G[sc],TYPE_B[sc]);
 };

 const TOP_SEAM_EPS=0.0015;
 const res=meshHeightmapBinaryGreedy4(greedyWS,{
  disableAO,
  halfOW,
  surfaceCodes:surfGrid,
  onTopQuad:(x,z,width,depth,h,a0,a1,a2,a3,scArg)=>{
   const wx=x0+x,wz=z0+z,top=h+1;
   const sc=scArg||surfGrid[(x+1)*H_STRIDE+z+1];
   emitQuadPacked(wx-TOP_SEAM_EPS,top,wz+depth+TOP_SEAM_EPS,wx+width+TOP_SEAM_EPS,top,wz+depth+TOP_SEAM_EPS,wx+width+TOP_SEAM_EPS,top,wz-TOP_SEAM_EPS,wx-TOP_SEAM_EPS,top,wz-TOP_SEAM_EPS,0,1,0,TYPE_R[sc],TYPE_G[sc],TYPE_B[sc],a0,a1,a2,a3,1);
  },
  onCliffSpan:(dir,x,z,len,lo,h,bL,bR,tL,tR)=>{
   const shade=dir<2?0.78:0.90;
   emitSideSpan(dir,x,z,len,shade,lo,h,bL,bR,tL,tR);
  },
  onOutlineSpan:(dir,x,z,len,h)=>{
   const y=h+1.004;
   if(dir===0)emitEdgeXSpan(x0+x+1,z0+z,z0+z+len,y,halfOW,255);
   else if(dir===1)emitEdgeXSpan(x0+x,z0+z,z0+z+len,y,halfOW,255);
   else if(dir===2)emitEdgeZSpan(x0+x,x0+x+len,z0+z+1,y,halfOW,255);
   else emitEdgeZSpan(x0+x,x0+x+len,z0+z,y,halfOW,255);
  }
 });
 let totalGreedyQuads=res.topQuads+res.cliffQuads;
 let totalNaiveFaces=res.naiveTopFaces+res.naiveCliffFaces;
 if(propLen>0){
  const propStats=emitChunkBiomePropsFast(cx,cz,x0,z0,halfOW,disableAO);
  totalGreedyQuads+=propStats.quads;
  totalNaiveFaces+=propStats.naive;
 }
 lastGreedyQuads=totalGreedyQuads;
 lastNaiveFaces=totalNaiveFaces;
 lastMinSurfaceH=Number.isFinite(res.minSurfaceH)?res.minSurfaceH:MIN_Y;
 buildStaticWaterGeometry(cx,cz,wsHeights,false,null);
}

const FACE_DIRS=[
 [1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]
];
const FACE_VERTS=[
 [[1,0,0],[1,1,0],[1,1,1],[1,0,1]],
 [[0,0,1],[0,1,1],[0,1,0],[0,0,0]],
 [[0,1,1],[1,1,1],[1,1,0],[0,1,0]],
 [[0,0,0],[1,0,0],[1,0,1],[0,0,1]],
 [[1,0,1],[1,1,1],[0,1,1],[0,0,1]],
 [[0,0,0],[0,1,0],[1,1,0],[1,0,0]]
];

function buildEditedVoxelChunk(cx,cz,halfOW,editPacket,neighborMask,preCollectedProps=false,skipHydrologyFill=false){
 const x0=cx*CH,z0=cz*CH;
 vCount=0;iCount=0;eCount=0;chunkMinY=1e9;chunkMaxY=-1e9;blocksLen=0;
 dirICount.fill(0);
 if(skipHydrologyFill){
  heights.set(greedyWS.heights);
 }else{
  fillChunkHydrology(x0,z0,heights);
 }
 for(let i=0;i<biomes.length;i++)biomes[i]=sandGrid[i];
 const cfg=getTerrainConfig();
 const cavesOn=cfg.cavesEnabled!==false;
 const hasEditPacket=Boolean(editPacket&&editPacket.length>0);
 editMap.clear();
 if(!preCollectedProps){propMap.clear();propHaloSet.clear();propLen=0;}
 colEditTops.clear();
 colHasEdits.clear();
 editTopsLocal.clear();
 emissiveSources.length=0;
 for(const s of editedCandidateYs.values()){s.clear();candSetPool.push(s)}
 editedCandidateYs.clear();
 airSkyCache.clear();

 const addCandidateY=(wx,wy,wz)=>{
  if(wx<x0||wx>=x0+CH||wz<z0||wz>=z0+CH)return;
  const wck=colKey(wx,wz);
  let ys=editedCandidateYs.get(wck);
  if(!ys){ys=candSetPool.pop()||new Set();editedCandidateYs.set(wck,ys)}
  ys.add(wy);
 };

 // Register biome flora/trees/cacti/flowers into propMap (overridable by player edits)
 const registerProp=(px,py,pz,pc)=>{
  propMap.set(voxelKey(px,py,pz),pc);
  addCandidateY(px,py,pz);
  if(!isNonSolidCode(pc)){
   const ck=colKey(px,pz);
   const prev=colEditTops.get(ck);
   if(prev===undefined||py>prev)colEditTops.set(ck,py);
   const prevL=editTopsLocal.get(ck);
   if(prevL===undefined||py>prevL)editTopsLocal.set(ck,py);
  }
 };
 if(preCollectedProps){
  for(let i=0;i<propLen;i+=4){
   const px=propBuf[i],py=propBuf[i+1],pz=propBuf[i+2],pc=propBuf[i+3];
   addCandidateY(px,py,pz);
   if(!isNonSolidCode(pc)){
    const ck=colKey(px,pz);
    const prev=colEditTops.get(ck);
    if(prev===undefined||py>prev)colEditTops.set(ck,py);
    const prevL=editTopsLocal.get(ck);
    if(prevL===undefined||py>prevL)editTopsLocal.set(ck,py);
   }
  }
 }else{
  collectChunkBiomeProps(cx,cz,CH,registerProp,(hx,hy,hz)=>{propHaloSet.add(voxelKey(hx,hy,hz));});
 }

 if(editPacket&&editPacket.length>0){
  for(let i=0;i<editPacket.length;i+=4){
   const ex=editPacket[i],ey=editPacket[i+1],ez=editPacket[i+2],et=editPacket[i+3];
   const vk=voxelKey(ex,ey,ez);
   const ck=colKey(ex,ez);
   editMap.set(vk,et);
   colHasEdits.add(ck);
   if(et>0){
    if(isEmissiveCode(et))emissiveSources.push(ex,ey,ez);
    if(!isNonSolidCode(et)){
     const prev=colEditTops.get(ck);
     if(prev===undefined||ey>prev)colEditTops.set(ck,ey);
     if(ex>=x0&&ex<x0+CH&&ez>=z0&&ez<z0+CH){
      const prevL=editTopsLocal.get(ck);
      if(prevL===undefined||ey>prevL)editTopsLocal.set(ck,ey);
     }
    }
   }
   for(let d=0;d<7;d++){
    const dx=d===1?-1:d===2?1:0;
    const dz=d===3?-1:d===4?1:0;
    const dy=d===5?-1:d===6?1:0;
    addCandidateY(ex+dx,ey+dy,ez+dz);
   }
  }
 }

 const typeAt=(x,y,z)=>{
  const vk=voxelKey(x,y,z);
  const ev=editMap.get(vk);
  if(ev!==undefined)return ev;
  if(y<MIN_Y)return 0;
  const lx=x-x0,lz=z-z0;
  if(lx>=-1&&lx<=CH&&lz>=-1&&lz<=CH){
   const i=(lx+1)*H_STRIDE+(lz+1);
   const h=heights[i];
   if(y>h){
    if(propMap.size>0){
     const pv=propMap.get(vk);
     if(pv!==undefined)return pv;
    }
    return 0;
   }
   if(cavesOn&&isCaveAt(x,y,z,h,mtnMaskGrid[i]))return 0;
   const sc=surfGrid[i];
   if(y===h)return sc;
   const bid=biomeIdGrid[i];
   if(bid===BIOME_ID.SAND)return y>h-4?SAND_CODE:y>h-10?SANDSTONE_CODE:STONE_CODE;
   if(bid===BIOME_ID.MOUNTAIN&&(h>=cfg.seaLevel+14||sc===ALPINE_STONE_CODE))return ALPINE_STONE_CODE;
   const wt=wTopGrid[i];
   if(wt!==NO_WATER_TOP&&wt>h)return y>=h-1?SAND_CODE:STONE_CODE;
   if(y>h-4)return DIRT_CODE;
   return STONE_CODE;
  }
  return terrainBlockCodeAt(x,y,z);
 };
 const isOpaqueAt=(x,y,z)=>{
  const t=typeAt(x,y,z);
  return t!==0&&!isNonSolidCode(t);
 };
 const isNeighborLoaded=(ncx,ncz)=>{
  if(ncx===cx-1&&ncz===cz)return (neighborMask&1)!==0;
  if(ncx===cx+1&&ncz===cz)return (neighborMask&2)!==0;
  if(ncx===cx&&ncz===cz-1)return (neighborMask&4)!==0;
  if(ncx===cx&&ncz===cz+1)return (neighborMask&8)!==0;
  return true;
 };
 const hasExposedNeighbor=(x,y,z)=>{
  if(!isOpaqueAt(x,y,z))return true;
  const ncx=Math.floor(x/CH),ncz=Math.floor(z/CH);
  return (ncx!==cx||ncz!==cz)&&!isNeighborLoaded(ncx,ncz);
 };

 for(let x=0;x<CH;x++){
  for(let z=0;z<CH;z++){
   const wx=x0+x,wz=z0+z,ck=colKey(wx,wz);
   const baseH=heights[(x+1)*H_STRIDE+z+1];
   const eTop=editTopsLocal.get(ck);
   const h=Math.max(baseH,eTop!==undefined?eTop:-1);
   let yLen=0;
   const pushY=(yy)=>{
    if(yy<MIN_Y||yy>MAX_Y)return;
    const yi=yy-MIN_Y;
    if(ySeen[yi])return;
    ySeen[yi]=1;
    yList[yLen++]=yy;
   };
   pushY(MIN_Y);
   pushY(baseH);
   pushY(h);
   const nh0=heights[(x+2)*H_STRIDE+z+1];
   const nh1=heights[x*H_STRIDE+z+1];
   const nh2=heights[(x+1)*H_STRIDE+z+2];
   const nh3=heights[(x+1)*H_STRIDE+z];
   const minNb=Math.min(nh0,nh1,nh2,nh3);
   for(let y=Math.max(MIN_Y,minNb+1);y<=h;y++)pushY(y);
   if(cavesOn&&hasExposedCaveInColumn(wx,wz,baseH,mtnMaskGrid[(x+1)*H_STRIDE+z+1])){
    for(let y=Math.max(MIN_Y,baseH-9);y<=baseH;y++)pushY(y);
   }
   if((x===0&&(neighborMask&1)===0)||(x===CH-1&&(neighborMask&2)===0)||(z===0&&(neighborMask&4)===0)||(z===CH-1&&(neighborMask&8)===0)){
    if(hasEditPacket){
     for(let y=MIN_Y;y<=h;y++)pushY(y);
    }else{
     const skirtFloor=Math.max(MIN_Y,Math.min(minNb+1,baseH-14));
     for(let y=skirtFloor;y<=h;y++)pushY(y);
    }
   }
   const eYs=editedCandidateYs.get(ck);
   if(eYs)for(const y of eYs)pushY(y);
   for(let yi=0;yi<yLen;yi++){
    const y=yList[yi];
    ySeen[y-MIN_Y]=0;
    const t=typeAt(wx,y,wz);
    if(!t||t===WATER_CODE)continue;
    if(isNonSolidCode(t)||(y>MIN_Y&&!isOpaqueAt(wx,y-1,wz))||!isOpaqueAt(wx,y+1,wz)||
       hasExposedNeighbor(wx+1,y,wz)||hasExposedNeighbor(wx-1,y,wz)||
       hasExposedNeighbor(wx,y,wz+1)||hasExposedNeighbor(wx,y,wz-1)){
     pushBlockTuple(wx,y,wz,t);
    }
   }
  }
 }

 const isSkyOpenAt=(x,y,z)=>{
  const ck=colKey(x,z);
  const et=colEditTops.get(ck);
  const lx=x-x0,lz=z-z0;
  const ch=(lx>=-1&&lx<=CH&&lz>=-1&&lz<=CH)?heights[(lx+1)*H_STRIDE+(lz+1)]:height(x,z);
  const top=Math.max(ch,et!==undefined?et:(MIN_Y-1));
  if(y>top)return true;
  if(!colHasEdits.has(ck)&&propMap.size===0&&!cavesOn)return false;
  for(let cy=y;cy<=top;cy++)if(isOpaqueAt(x,cy,z))return false;
  return true;
 };
 const getAirSkyLight=(ax,ay,az)=>{
  const vk=voxelKey(ax,ay,az);
  const cached=airSkyCache.get(vk);
  if(cached!==undefined)return cached;
  if(isOpaqueAt(ax,ay,az)){airSkyCache.set(vk,0);return 0}
  let best=0;
  if(isSkyOpenAt(ax,ay,az)){
   best=1;
  }else{
   bfsVisited.clear();
   bfsVisited.add(vk);
   let qHead=0,qTail=0;
   bfsQ[qTail++]=ax;bfsQ[qTail++]=ay;bfsQ[qTail++]=az;bfsQ[qTail++]=0;
   while(qHead<qTail&&qHead<140*4){
    const qx=bfsQ[qHead++],qy=bfsQ[qHead++],qz=bfsQ[qHead++],d=bfsQ[qHead++];
    if(d>=MAX_SKY_DEPTH)continue;
    const nd=d+1;
    for(let f=0;f<6;f++){
     const dir=FACE_DIRS[f];
     const nx=qx+dir[0],ny=qy+dir[1],nz=qz+dir[2];
     if(ny<MIN_Y||ny>MAX_Y+1)continue;
     const nk=voxelKey(nx,ny,nz);
     if(bfsVisited.has(nk)||isOpaqueAt(nx,ny,nz))continue;
     bfsVisited.add(nk);
     if(isSkyOpenAt(nx,ny,nz)){
      const val=SKY_FALLOFF[nd];
      if(val>best)best=val;
      qHead=qTail;
      break;
     }
     if(qTail<bfsQ.length){bfsQ[qTail++]=nx;bfsQ[qTail++]=ny;bfsQ[qTail++]=nz;bfsQ[qTail++]=nd}
    }
   }
  }
  if(best<1&&emissiveSources.length>0){
   for(let ei=0;ei<emissiveSources.length;ei+=3){
    const md=Math.abs(ax-emissiveSources[ei])+Math.abs(ay-emissiveSources[ei+1])+Math.abs(az-emissiveSources[ei+2]);
    if(md<=5){
     const ev=EMIT_FALLOFF[md];
     if(ev>best)best=ev;
    }
   }
  }
  airSkyCache.set(vk,best);
  return best;
 };

 const vertexAOLvl=(bx,by,bz,ax,ay,az,bx2,by2,bz2)=>{
  const s1=isOpaqueAt(bx+ax,by+ay,bz+az)?1:0;
  const s2=isOpaqueAt(bx+bx2,by+by2,bz+bz2)?1:0;
  const cr=isOpaqueAt(bx+ax+bx2,by+ay+by2,bz+az+bz2)?1:0;
  return calcAOLevel(s1,s2,cr);
 };

 let editedGreedyQuads=0;
 let editedNaiveFaces=0;

 // Binary Greedy 4.0: Top faces (fi=2) coalesced across 2D horizontal XZ bitmasks + custom 3D torch pillars & flowers
 const fvTop=FACE_VERTS[2];
 for(let i=0;i<blocksLen;i+=4){
  const x=blocksBuf[i],y=blocksBuf[i+1],z=blocksBuf[i+2],t=blocksBuf[i+3];
  if(t===WATER_CODE)continue;
  if(t===TORCH_CODE){
   emitBoxScaled(x+0.42,y,z+0.42,x+0.58,y+0.60,z+0.58,0.26,0.10,0.03,0.92);
   emitBoxScaled(x+0.40,y+0.60,z+0.40,x+0.60,y+0.82,z+0.60,1.0,0.78,0.18,1.0);
   editedGreedyQuads+=12;editedNaiveFaces+=12;
   continue;
  }
  if(isFlowerCode(t)){
   emitBoxScaled(x+0.44,y,z+0.44,x+0.56,y+0.34,z+0.56,0.06,0.26,0.04,0.96);
   emitBoxScaled(x+0.30,y+0.30,z+0.30,x+0.70,y+0.54,z+0.70,TYPE_R[t],TYPE_G[t],TYPE_B[t],1.0);
   editedGreedyQuads+=12;editedNaiveFaces+=12;
   continue;
  }
  if(isOpaqueAt(x,y+1,z))continue;
  editedNaiveFaces++;
  const sl=isEmissiveCode(t)?1:getAirSkyLight(x,y+1,z);
  const ny=y+1;
  const k0=vertexAOLvl(x,ny,z,-1,0,0,0,0,1);
  const k1=vertexAOLvl(x,ny,z,1,0,0,0,0,1);
  const k2=vertexAOLvl(x,ny,z,1,0,0,0,0,-1);
  const k3=vertexAOLvl(x,ny,z,-1,0,0,0,0,-1);
  if(k0===k1&&k1===k2&&k2===k3){
   const slByte=packU8(sl);
   const bKey=(((((y-MIN_Y)&255)<<6)|(t&63))<<2|(k0&3))*256+slByte;
   addHorizGreedyCell(editedMerger,bKey,x-x0,z-z0);
  }else{
   const topR=(t===LOG_CODE||t===BIRCH_LOG_CODE)?0.46:TYPE_R[t];
   const topG=(t===LOG_CODE||t===BIRCH_LOG_CODE)?0.24:TYPE_G[t];
   const topB=(t===LOG_CODE||t===BIRCH_LOG_CODE)?0.08:TYPE_B[t];
   emitQuadPacked(
    x+fvTop[0][0],y+fvTop[0][1],z+fvTop[0][2],
    x+fvTop[1][0],y+fvTop[1][1],z+fvTop[1][2],
    x+fvTop[2][0],y+fvTop[2][1],z+fvTop[2][2],
    x+fvTop[3][0],y+fvTop[3][1],z+fvTop[3][2],
    0,1,0,topR,topG,topB,
    aoLevelToFloat(k0),aoLevelToFloat(k1),aoLevelToFloat(k2),aoLevelToFloat(k3),sl
   );
   editedGreedyQuads++;
  }
 }
 editedGreedyQuads+=flushHorizGreedyBuckets(editedMerger,(bKey,lx,lz,w,d)=>{
  const slByte=bKey&255;
  const high=Math.floor(bKey/256);
  const aoF=aoLevelToFloat(high&3);
  const t=(high>>>2)&63;
  const y=((high>>>8)&255)+MIN_Y;
  const sl=slByte/255;
  const topR=(t===LOG_CODE||t===BIRCH_LOG_CODE)?0.46:TYPE_R[t];
  const topG=(t===LOG_CODE||t===BIRCH_LOG_CODE)?0.24:TYPE_G[t];
  const topB=(t===LOG_CODE||t===BIRCH_LOG_CODE)?0.08:TYPE_B[t];
  const wx0=x0+lx,wx1=wx0+w,wz0=z0+lz,wz1=wz0+d,wy=y+1;
  emitQuadPacked(wx0,wy,wz1,wx1,wy,wz1,wx1,wy,wz0,wx0,wy,wz0,0,1,0,topR,topG,topB,aoF,aoF,aoF,aoF,sl);
 });

 // Binary Greedy 4.0: Bottom (-Y) & 4 Vertical faces (+X,-X,+Z,-Z) with full 2D slice merging
 for(let fi=0;fi<6;fi++){
  if(fi===2)continue;
  const n=FACE_DIRS[fi],fv=FACE_VERTS[fi];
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
  const shade=ny===1?1.0:ny===-1?0.65:nx!==0?0.78:0.90;
  const verticalOnU=Math.abs(uy)>Math.abs(vy);

  for(let i=0;i<blocksLen;i+=4){
   const x=blocksBuf[i],y=blocksBuf[i+1],z=blocksBuf[i+2],t=blocksBuf[i+3];
   if(isNonSolidCode(t))continue;
   if(fi===3&&y<=MIN_Y)continue;
   const ax=x+nx,ay=y+ny,az=z+nz;
   const neighborExists=isOpaqueAt(ax,ay,az);
   const ncx=Math.floor(ax/CH),ncz=Math.floor(az/CH);
   const crossesChunk=ncx!==cx||ncz!==cz;
   if(neighborExists&&(!crossesChunk||isNeighborLoaded(ncx,ncz)))continue;

   editedNaiveFaces++;
   const k0=vertexAOLvl(ax,ay,az,du0x,du0y,du0z,dv0x,dv0y,dv0z);
   const k1=vertexAOLvl(ax,ay,az,du1x,du1y,du1z,dv0x,dv0y,dv0z);
   const k2=vertexAOLvl(ax,ay,az,du1x,du1y,du1z,dv1x,dv1y,dv1z);
   const k3=vertexAOLvl(ax,ay,az,du0x,du0y,du0z,dv1x,dv1y,dv1z);
   const sl=isEmissiveCode(t)?1:getAirSkyLight(ax,ay,az);
   const uniformAO=(k0===k1&&k1===k2&&k2===k3);
   const splitLip=isSplitTopCode(t)&&ny===0;

   if(fi===3&&uniformAO){
    const slByte=packU8(sl);
    const bKey=(((((y-MIN_Y)&255)<<6)|(t&63))<<2|(k0&3))*256+slByte;
    addHorizGreedyCell(editedMerger,bKey,x-x0,z-z0);
    continue;
   }
   if(fi!==3&&!splitLip&&uniformAO){
    const plane=(fi===0||fi===1)?(x-x0):(z-z0);
    const horizBit=(fi===0||fi===1)?(z-z0):(x-x0);
    const slByte=packU8(sl);
    const sigKey=((((((plane&15)<<6)|(t&63))<<2)|(k0&3))<<8)|slByte;
    addVertGreedyCell(editedMerger,sigKey,y,horizBit);
    continue;
   }

   const a0=aoLevelToFloat(k0),a1=aoLevelToFloat(k1),a2=aoLevelToFloat(k2),a3=aoLevelToFloat(k3);
   const p0x=x+fv[0][0],p0y=y+fv[0][1],p0z=z+fv[0][2];
   const p1x=x+fv[1][0],p1y=y+fv[1][1],p1z=z+fv[1][2];
   const p2x=x+fv[2][0],p2y=y+fv[2][1],p2z=z+fv[2][2];
   const p3x=x+fv[3][0],p3y=y+fv[3][1],p3z=z+fv[3][2];

   if(splitLip){
    const topY=Math.max(p0y,p1y,p2y,p3y),cutY=topY-0.28;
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
    const tr=TYPE_R[t],tg=TYPE_G[t],tb=TYPE_B[t];
    const colIdx=(x-x0+1)*H_STRIDE+(z-z0+1);
    const useAlpine=t===SNOW_CODE&&colIdx>=0&&colIdx<biomeIdGrid.length&&biomeIdGrid[colIdx]===BIOME_ID.MOUNTAIN;
    const ur=useAlpine?ASR:DR,ug=useAlpine?ASG:DG,ub=useAlpine?ASB:DB;
    if(verticalOnU){
     emitQuadPacked(p0x,p0y,p0z,midAx,midAy,midAz,midBx,midBy,midBz,p3x,p3y,p3z,nx,ny,nz,ur*shade,ug*shade,ub*shade,aoLowA,aoMidA,aoMidB,aoLowB,sl);
     emitQuadPacked(midAx,midAy,midAz,p1x,p1y,p1z,p2x,p2y,p2z,midBx,midBy,midBz,nx,ny,nz,tr*shade,tg*shade,tb*shade,aoMidA,aoHighA,aoHighB,aoMidB,sl);
    }else{
     emitQuadPacked(p0x,p0y,p0z,p1x,p1y,p1z,midBx,midBy,midBz,midAx,midAy,midAz,nx,ny,nz,ur*shade,ug*shade,ub*shade,aoLowA,aoLowB,aoMidB,aoMidA,sl);
     emitQuadPacked(midAx,midAy,midAz,midBx,midBy,midBz,p2x,p2y,p2z,p3x,p3y,p3z,nx,ny,nz,tr*shade,tg*shade,tb*shade,aoMidA,aoMidB,aoHighB,aoHighA,sl);
    }
    editedGreedyQuads+=2;
   }else{
    emitQuadPacked(p0x,p0y,p0z,p1x,p1y,p1z,p2x,p2y,p2z,p3x,p3y,p3z,nx,ny,nz,TYPE_R[t]*shade,TYPE_G[t]*shade,TYPE_B[t]*shade,a0,a1,a2,a3,sl);
    editedGreedyQuads++;
   }
  }

  if(fi===3){
   editedGreedyQuads+=flushHorizGreedyBuckets(editedMerger,(bKey,lx,lz,w,d)=>{
    const slByte=bKey&255;
    const high=Math.floor(bKey/256);
    const aoF=aoLevelToFloat(high&3);
    const t=(high>>>2)&63;
    const y=((high>>>8)&255)+MIN_Y;
    const sl=slByte/255;
    const wx0=x0+lx,wx1=wx0+w,wz0=z0+lz,wz1=wz0+d;
    emitQuadPacked(wx0,y,wz0,wx1,y,wz0,wx1,y,wz1,wx0,y,wz1,0,-1,0,TYPE_R[t]*0.65,TYPE_G[t]*0.65,TYPE_B[t]*0.65,aoF,aoF,aoF,aoF,sl);
   });
  }else{
   editedGreedyQuads+=flushVertGreedyBuckets(editedMerger,(sigKey,hStart,startY,hLen,hY)=>{
    const slByte=sigKey&255;
    const aoF=aoLevelToFloat((sigKey>>>8)&3);
    const t=(sigKey>>>10)&63;
    const plane=(sigKey>>>16)&15;
    const sl=slByte/255;
    const cr=TYPE_R[t]*shade,cg=TYPE_G[t]*shade,cb=TYPE_B[t]*shade;
    const y0=startY,y1=startY+hY;
    if(fi===0){
     const wx=x0+plane+1,wz0=z0+hStart,wz1=wz0+hLen;
     emitQuadPacked(wx,y0,wz0,wx,y1,wz0,wx,y1,wz1,wx,y0,wz1,1,0,0,cr,cg,cb,aoF,aoF,aoF,aoF,sl);
    }else if(fi===1){
     const wx=x0+plane,wz0=z0+hStart,wz1=wz0+hLen;
     emitQuadPacked(wx,y0,wz1,wx,y1,wz1,wx,y1,wz0,wx,y0,wz0,-1,0,0,cr,cg,cb,aoF,aoF,aoF,aoF,sl);
    }else if(fi===4){
     const wz=z0+plane+1,wx0=x0+hStart,wx1=wx0+hLen;
     emitQuadPacked(wx1,y0,wz,wx1,y1,wz,wx0,y1,wz,wx0,y0,wz,0,0,1,cr,cg,cb,aoF,aoF,aoF,aoF,sl);
    }else{
     const wz=z0+plane,wx0=x0+hStart,wx1=wx0+hLen;
     emitQuadPacked(wx0,y0,wz,wx0,y1,wz,wx1,y1,wz,wx1,y0,wz,0,0,-1,cr,cg,cb,aoF,aoF,aoF,aoF,sl);
    }
   });
  }
 }
 lastGreedyQuads=editedGreedyQuads;
 lastNaiveFaces=editedNaiveFaces;

 // Height-change top outlines
 if(halfOW>0){
  localColTop.fill(-32768);
  for(let i=0;i<blocksLen;i+=4){
   if(isNonSolidCode(blocksBuf[i+3]))continue;
   const lx=blocksBuf[i]-x0,wy=blocksBuf[i+1],lz=blocksBuf[i+2]-z0;
   const ci=lx*CH+lz;
   if(wy>localColTop[ci])localColTop[ci]=wy;
  }
  const actualColumnTop=(wx,wz)=>{
   const ck=colKey(wx,wz);
   const et=colEditTops.get(ck);
   let top=Math.max(height(wx,wz),et!==undefined?et:-1);
   while(top>=0&&!isOpaqueAt(wx,top,wz))top--;
   return top;
  };
  const topLookup=(wx,wz)=>{
   const lx=wx-x0,lz=wz-z0;
   if(lx>=0&&lx<CH&&lz>=0&&lz<CH){
    const v=localColTop[lx*CH+lz];
    if(v!==-32768)return v;
   }
   return actualColumnTop(wx,wz);
  };
  for(let i=0;i<blocksLen;i+=4){
   if(isNonSolidCode(blocksBuf[i+3]))continue;
   const wx=blocksBuf[i],wy=blocksBuf[i+1],wz=blocksBuf[i+2];
   const lx=wx-x0,lz=wz-z0;
   if(localColTop[lx*CH+lz]!==wy)continue;
   const slByte=packU8(getAirSkyLight(wx,wy+1,wz));
   if(wy>topLookup(wx+1,wz))addOutlineEdgeCell(editedOutlineMerger,0,wy,slByte,lx,lz);
   if(wy>topLookup(wx-1,wz))addOutlineEdgeCell(editedOutlineMerger,1,wy,slByte,lx,lz);
   if(wy>topLookup(wx,wz+1))addOutlineEdgeCell(editedOutlineMerger,2,wy,slByte,lz,lx);
   if(wy>topLookup(wx,wz-1))addOutlineEdgeCell(editedOutlineMerger,3,wy,slByte,lz,lx);
  }
  flushOutlineEdgeSpans(editedOutlineMerger,(dir,a,b,len,wy,slByte)=>{
   const y=wy+1.004;
   if(dir===0)emitEdgeXSpan(x0+a+1,z0+b,z0+b+len,y,halfOW,slByte);
   else if(dir===1)emitEdgeXSpan(x0+a,z0+b,z0+b+len,y,halfOW,slByte);
   else if(dir===2)emitEdgeZSpan(x0+b,x0+b+len,z0+a+1,y,halfOW,slByte);
   else emitEdgeZSpan(x0+b,x0+b+len,z0+a,y,halfOW,slByte);
  });
 }
 buildStaticWaterGeometry(cx,cz,heights,true,isOpaqueAt);
}

self.onmessage=({data})=>{
 if(data&&data.type==='setTerrainConfig'){
  setTerrainConfig(data.config,data.version);
  return;
 }
 const {id,cx,cz,outlineWidth,jobSeq,isOutline,isEditRebuild,editSeq,editPacket,voidPacket,neighborMask,simpleCliffs,disableAO,skipEdgeIndices,recycle}=data;
 const activeTerrainVersion=getTerrainConfigVersion();
 voidSet.clear();
 if(voidPacket&&voidPacket.length>0){
  for(let i=0;i<voidPacket.length;i+=3){
   voidSet.add(voxelKey(voidPacket[i],voidPacket[i+1],voidPacket[i+2]));
  }
 }
 const hasEditPacket=Boolean((editPacket&&editPacket.length>0)||(voidPacket&&voidPacket.length>0));
 try{
  const halfOW=Math.max(0,Number(outlineWidth)||0)*0.5;
  if(editPacket&&editPacket.length>0){
   buildEditedVoxelChunk(cx,cz,halfOW,editPacket,neighborMask|0,false,false);
  }else{
   const cfg=getTerrainConfig();
   const x0=cx*CH,z0=cz*CH;
   const wsHeights=greedyWS.heights;
   fillChunkHydrology(x0,z0,wsHeights);
   let hasExposedCave=false;
   if(cfg.cavesEnabled!==false){
    outerCave:for(let lx=0;lx<CH;lx+=2){
     const row=(lx+1)*H_STRIDE;
     for(let lz=0;lz<CH;lz+=2){
      const gi=row+lz+1;
      if(hasExposedCaveInColumn(x0+lx,z0+lz,wsHeights[gi],mtnMaskGrid[gi])){hasExposedCave=true;break outerCave;}
     }
    }
   }
   propMap.clear();propHaloSet.clear();propLen=0;
   collectChunkBiomeProps(cx,cz,CH,(px,py,pz,pc)=>{
    propMap.set(voxelKey(px,py,pz),pc);
    pushPropTuple(px,py,pz,pc);
   },(hx,hy,hz)=>{
    propHaloSet.add(voxelKey(hx,hy,hz));
   });
   if(hasExposedCave){
    buildEditedVoxelChunk(cx,cz,halfOW,null,neighborMask|0,true,true);
   }else{
    buildFastProcedural(cx,cz,halfOW,Boolean(simpleCliffs),Boolean(disableAO),true);
   }
  }
  const v3=vCount*3;
  const e3=eCount*3;
  const posArr=(recycle&&recycle.pos&&recycle.pos.length===v3)?recycle.pos:new Float32Array(v3);
  posArr.set(posBuf.subarray(0,v3));
  const nrmArr=(recycle&&recycle.nrm&&recycle.nrm.length===v3)?recycle.nrm:new Int8Array(v3);
  nrmArr.set(nrmBuf.subarray(0,v3));
  const colArr=(recycle&&recycle.col&&recycle.col.length===v3)?recycle.col:new Uint8Array(v3);
  colArr.set(colBuf.subarray(0,v3));
  const aoArr=(recycle&&recycle.ao&&recycle.ao.length===vCount)?recycle.ao:new Uint8Array(vCount);
  aoArr.set(aoBuf.subarray(0,vCount));
  const skyArr=(recycle&&recycle.sky&&recycle.sky.length===vCount)?recycle.sky:new Uint8Array(vCount);
  skyArr.set(skyBuf.subarray(0,vCount));
  const useU16=vCount<=65535;
  let idxArr;
  if(useU16){
   idxArr=(recycle&&recycle.idx instanceof Uint16Array&&recycle.idx.length===iCount)?recycle.idx:new Uint16Array(iCount);
   let off=0;
   for(let d=0;d<6;d++){
    const dc=dirICount[d];
    if(dc>0){idxArr.set(dirIdxBuf[d].subarray(0,dc),off);off+=dc;}
   }
  }else{
   idxArr=(recycle&&recycle.idx instanceof Uint32Array&&recycle.idx.length===iCount)?recycle.idx:new Uint32Array(iCount);
   let off=0;
   for(let d=0;d<6;d++){
    const dc=dirICount[d];
    if(dc>0){idxArr.set(dirIdxBuf[d].subarray(0,dc),off);off+=dc;}
   }
  }
  const dirCounts=new Uint32Array(6);
  dirCounts.set(dirICount);
  const edgeArr=(recycle&&recycle.edgePos&&recycle.edgePos.length===e3)?recycle.edgePos:new Float32Array(e3);
  if(e3>0)edgeArr.set(edgeBuf.subarray(0,e3));
  const edgeSkyArr=(recycle&&recycle.edgeSky&&recycle.edgeSky.length===eCount)?recycle.edgeSky:new Uint8Array(eCount);
  if(eCount>0)edgeSkyArr.set(edgeSkyBuf.subarray(0,eCount));
  const result={
   id,cx,cz,jobSeq,
   terrainVersion:activeTerrainVersion,
   isOutline:Boolean(isOutline),
   isEditRebuild:Boolean(isEditRebuild),
   hasEditPacket,
   useFloatPos:true,
   editSeq:editSeq||0,
   positions:posArr,
   normals:nrmArr,
   colors:colArr,
   aoLights:aoArr,
   skyLights:skyArr,
   indices:idxArr,
   dirCounts,
   edgePositions:edgeArr,
   edgeSkyLights:edgeSkyArr,
   greedyQuads:lastGreedyQuads,
   naiveFaces:lastNaiveFaces,
   minSurfaceH:hasEditPacket?-Infinity:lastMinSurfaceH,
   minY:chunkMinY<=chunkMaxY?chunkMinY:MIN_Y,
   maxY:chunkMinY<=chunkMaxY?chunkMaxY:MAX_Y
  };
  const transfer=[posArr.buffer,nrmArr.buffer,colArr.buffer,aoArr.buffer,skyArr.buffer,idxArr.buffer,dirCounts.buffer,edgeArr.buffer,edgeSkyArr.buffer];
  if(!skipEdgeIndices&&eCount>0){
   const edgeQuadCount=eCount>>2;
   const edgeIndexArr=eCount<=65535?new Uint16Array(edgeQuadCount*6):new Uint32Array(edgeQuadCount*6);
   for(let q=0;q<edgeQuadCount;q++){
    const b=q*4,o=q*6;
    edgeIndexArr[o]=b;edgeIndexArr[o+1]=b+1;edgeIndexArr[o+2]=b+2;
    edgeIndexArr[o+3]=b;edgeIndexArr[o+4]=b+2;edgeIndexArr[o+5]=b+3;
   }
   result.edgeIndices=edgeIndexArr;
   transfer.push(edgeIndexArr.buffer);
  }
  if(swVCount>0){
   const wp=new Float32Array(swPos);
   const wn=new Float32Array(swNrm);
   const wu=new Float32Array(swUv);
   const wf=new Float32Array(swFlow);
   const ws=new Float32Array(swSky);
   const wi=swVCount<=65535?new Uint16Array(swIdx):new Uint32Array(swIdx);
   result.waterPositions=wp;
   result.waterNormals=wn;
   result.waterUvs=wu;
   result.waterFlows=wf;
   result.waterSkyLights=ws;
   result.waterIndices=wi;
   transfer.push(wp.buffer,wn.buffer,wu.buffer,wf.buffer,ws.buffer,wi.buffer);
  }
  if(wfBases.length>0){
   const wfb=new Float32Array(wfBases);
   result.waterfallBases=wfb;
   transfer.push(wfb.buffer);
  }
  self.postMessage(result,transfer);
 }catch(error){
  self.postMessage({
   id,cx,cz,jobSeq,
   terrainVersion:activeTerrainVersion,
   isOutline:Boolean(isOutline),
   isEditRebuild:Boolean(isEditRebuild),
   hasEditPacket,
   editSeq:editSeq||0,
   error:String(error&&error.message||error)
  });
 }
};