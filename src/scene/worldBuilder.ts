import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { VoxelGrid, meshVoxelGrid } from './voxelMesher';
import { createSeededRandom, fbm2D, pick, range } from './seededRandom';
import { sampleTrackArray, sampleTrackAt, minClearanceFromTrack, TrackFrame, WORLD_SCALE } from './trackMath';
import { LIGHTING_MOODS, LightingMood } from './skyAndLighting';

export interface ScenicAnchors {
  sanctumPos: THREE.Vector3;
  waterfallCamPos: THREE.Vector3;
  waterfallTarget: THREE.Vector3;
  overpassCamPos: THREE.Vector3;
  overpassTarget: THREE.Vector3;
  archCamPos: THREE.Vector3;
  archTarget: THREE.Vector3;
}

export interface WorldBuildResult {
  group: THREE.Group;
  anchors: ScenicAnchors;
  applyMood: (mood: LightingMood) => void;
  update: (time: number) => void;
  dispose: () => void;
}

const CRYSTAL_PALETTES = [
  { name: 'cyan', base: 0x0891b2, mid: 0x22d3ee, tip: 0xa5f3fc },
  { name: 'amethyst', base: 0x6b21a8, mid: 0xa855f7, tip: 0xe9d5ff },
  { name: 'coral', base: 0xbe123c, mid: 0xf43f5e, tip: 0xfda4af },
  { name: 'amber', base: 0xb45309, mid: 0xf59e0b, tip: 0xfde68a },
  { name: 'emerald', base: 0x047857, mid: 0x10b981, tip: 0x6ee7b7 },
] as const;

const GRASS_COLORS = [0x2ea06c, 0x35b378, 0x268961, 0x45c486, 0x2d9b76] as const;
const DIRT_COLORS = [0x7d5846, 0x6d4a3a, 0x8b624d] as const;
const ROCK_COLORS = [0x4b5470, 0x3c445e, 0x58627e, 0x313850] as const;
const RUIN_COLORS = [0x7a859e, 0x646f8a, 0x8d98b0] as const;
const PINE_COLORS = [0x1c6b58, 0x228268, 0x175a4b, 0x2e997a] as const;
const BLOSSOM_COLORS = [0xf472b6, 0xfb7185, 0xf9a8d4, 0xfda4af] as const;
const WATER_POOL_COLORS = [0x22d3ee, 0x38bdf8, 0x67e8f9] as const;

interface IslandSpec {
  x: number;
  y: number; // top plateau surface height (world meters)
  z: number;
  radius: number; // in voxels
  depth: number; // underside depth in voxels
  voxelSize: number;
  seed: number;
  hasWaterfall?: boolean;
  waterfallAngle?: number; // direction waterfall pours off (radians)
  waterfallDrop?: number; // meters to fall
  waterfallWidth?: number; // meters wide
  hasRuins?: boolean;
  hasGiantCrystal?: boolean;
  crystalPaletteIdx?: number;
  treeCount?: number;
  tier: 'hero' | 'mid' | 'horizon';
}

const WATERFALL_VERT = `
  varying vec2 vUv;
  varying float vYNorm;
  void main() {
    vUv = uv;
    vYNorm = uv.y;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const WATERFALL_FRAG = `
  uniform float uTime;
  uniform float uGlow;
  uniform vec3 uDeepColor;
  uniform vec3 uBrightColor;
  uniform vec3 uFoamColor;
  varying vec2 vUv;
  varying float vYNorm;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  void main() {
    // Crisp quantized voxel cells scrolling downward!
    vec2 grid = vec2(10.0, 28.0);
    vec2 scrollUv = vec2(vUv.x, vUv.y + uTime * 0.42);
    vec2 cell = floor(scrollUv * grid);
    float colSeed = hash21(vec2(cell.x, 0.0));
    float cellSpeed = 0.6 + colSeed * 0.85;
    vec2 streamCell = floor(vec2(vUv.x, vUv.y + uTime * 0.46 * cellSpeed) * grid);
    float n = hash21(streamCell);
    float streak = smoothstep(0.28, 0.88, hash21(vec2(cell.x, floor((vUv.y + uTime * 0.52 * cellSpeed) * 14.0))));

    // Inner bright core + soft side edge fade
    float edgeFade = smoothstep(0.0, 0.14, vUv.x) * smoothstep(1.0, 0.86, vUv.x);
    // Top white foaming lip & tapered dissolving bottom fade
    float topFoam = smoothstep(0.84, 0.99, vYNorm);
    float bottomFade = smoothstep(0.0, 0.28, vYNorm);

    // Subtle bioluminescent pulse traveling down
    float pulse = 0.82 + 0.18 * sin(vYNorm * 10.0 + uTime * 2.6 + colSeed * 6.28);

    vec3 col = mix(uDeepColor, uBrightColor, streak * 0.72 + n * 0.28);
    col = mix(col, uFoamColor, topFoam * 0.85 + smoothstep(0.86, 0.99, n) * 0.45);
    col *= pulse * uGlow;

    float alpha = (0.76 + streak * 0.22) * edgeFade * bottomFade;
    gl_FragColor = vec4(col, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

function voxelDataToGeometry(grid: VoxelGrid, voxelSize: number, unshaded = false): THREE.BufferGeometry {
  const data = meshVoxelGrid(grid, {
    voxelSize,
    enableAO: !unshaded,
    colorJitter: unshaded ? 0 : 0.05,
    unshaded,
  });
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
  geom.setAttribute('normal', new THREE.BufferAttribute(data.normals, 3));
  geom.setAttribute('color', new THREE.BufferAttribute(data.colors, 3));
  geom.setIndex(new THREE.BufferAttribute(data.indices, 1));
  geom.computeBoundingSphere();
  return geom;
}

/**
 * Stamps a stepped voxel crystal cluster into a glowing VoxelGrid at (cx, cy, cz).
 */
function stampCrystalCluster(
  rockGrid: VoxelGrid,
  crysGrid: VoxelGrid,
  cx: number,
  cy: number,
  cz: number,
  paletteIdx: number,
  scaleHeight: number,
  spireCount: number,
  rng: () => number,
  inverted = false
): void {
  const pal = CRYSTAL_PALETTES[paletteIdx % CRYSTAL_PALETTES.length];
  const dirY = inverted ? -1 : 1;

  // Stepped dark basalt root collar anchoring the gem formation flush into rock
  const collarR = scaleHeight >= 9 ? 2 : 1;
  for (let dx = -collarR; dx <= collarR; dx++) {
    for (let dz = -collarR; dz <= collarR; dz++) {
      if (Math.abs(dx) + Math.abs(dz) <= collarR + (collarR >= 2 ? 1 : 0)) {
        rockGrid.set(cx + dx, cy, cz + dz, pick(rng, ROCK_COLORS));
        if (collarR >= 2 && Math.abs(dx) <= 1 && Math.abs(dz) <= 1) {
          rockGrid.set(cx + dx, cy + dirY, cz + dz, 0x2a3147);
        }
      }
    }
  }

  for (let s = 0; s < spireCount; s++) {
    const isMain = s === 0;
    const h = Math.max(4, Math.round(scaleHeight * (isMain ? 1.0 : range(rng, 0.45, 0.82))));
    const angle = (s / spireCount) * Math.PI * 2 + range(rng, -0.35, 0.35);
    const leanX = isMain ? range(rng, -0.06, 0.06) : Math.cos(angle) * range(rng, 0.25, 0.54);
    const leanZ = isMain ? range(rng, -0.06, 0.06) : Math.sin(angle) * range(rng, 0.25, 0.54);
    const offX = isMain ? 0 : Math.cos(angle) * range(rng, 1.0, 2.2);
    const offZ = isMain ? 0 : Math.sin(angle) * range(rng, 1.0, 2.2);

    for (let step = 0; step < h; step++) {
      const f = step / h;
      const sx = Math.round(cx + offX + leanX * step);
      const sy = Math.round(cy + dirY * (step + 1));
      const sz = Math.round(cz + offZ + leanZ * step);
      const hex = f < 0.28 ? pal.base : f < 0.72 ? pal.mid : pal.tip;

      // Chunky diamond-faceted crystal body tapering cleanly toward a luminous sharp tip
      if (isMain && scaleHeight >= 8 && f < 0.55) {
        const rad = f < 0.32 ? 1 : 1;
        for (let ox = -rad; ox <= rad; ox++) {
          for (let oz = -rad; oz <= rad; oz++) {
            if (Math.abs(ox) + Math.abs(oz) <= (f < 0.26 ? 2 : 1)) {
              const facetCol = ox === 0 && oz === 0 ? pal.tip : f < 0.24 ? pal.base : pal.mid;
              crysGrid.set(sx + ox, sy, sz + oz, facetCol);
            }
          }
        }
      } else if ((isMain && f < 0.74) || (!isMain && scaleHeight >= 6 && f < 0.45)) {
        crysGrid.set(sx, sy, sz, hex);
        crysGrid.set(sx + 1, sy, sz, f < 0.35 ? pal.base : pal.mid);
        crysGrid.set(sx, sy, sz + 1, pal.mid);
      } else {
        crysGrid.set(sx, sy, sz, f > 0.78 ? pal.tip : hex);
      }
    }
  }
}

/**
 * Stamps a voxel pine or blossom tree anchored flush at (tx, baseY, tz).
 */
function stampTree(
  solidGrid: VoxelGrid,
  tx: number,
  baseY: number,
  tz: number,
  isBlossom: boolean,
  rng: () => number
): void {
  const trunkH = isBlossom ? Math.round(range(rng, 3, 5)) : Math.round(range(rng, 3, 6));
  const barkCol = isBlossom ? 0x5c3d3b : 0x5a4132;
  for (let y = 1; y <= trunkH; y++) {
    solidGrid.set(tx, baseY + y, tz, barkCol);
  }

  if (isBlossom) {
    // Rounded stepped blossom voxel canopy
    const r = Math.round(range(rng, 2, 3));
    const cy = baseY + trunkH + 1;
    for (let dy = -1; dy <= 2; dy++) {
      const rr = dy === -1 || dy === 2 ? Math.max(1, r - 1) : r;
      for (let dx = -rr; dx <= rr; dx++) {
        for (let dz = -rr; dz <= rr; dz++) {
          if (dx * dx + dz * dz <= rr * rr + 0.5) {
            if (rng() > 0.14) {
              solidGrid.set(tx + dx, cy + dy, tz + dz, pick(rng, BLOSSOM_COLORS));
            }
          }
        }
      }
    }
  } else {
    // Tiered alpine voxel pine
    const tiers = 3;
    for (let t = 0; t < tiers; t++) {
      const y = baseY + trunkH - 1 + t * 2;
      const r = tiers - t;
      for (let dy = 0; dy <= 1; dy++) {
        const rr = dy === 0 ? r : Math.max(0, r - 1);
        for (let dx = -rr; dx <= rr; dx++) {
          for (let dz = -rr; dz <= rr; dz++) {
            if (Math.abs(dx) + Math.abs(dz) <= rr + (dy === 0 ? 1 : 0)) {
              solidGrid.set(tx + dx, y + dy, tz + dz, pick(rng, PINE_COLORS));
            }
          }
        }
      }
    }
    solidGrid.set(tx, baseY + trunkH + tiers * 2 - 1, tz, pick(rng, PINE_COLORS));
  }
}

/**
 * Stamps ancient stepped voxel stone ruins (arch / obelisk) flush on island top.
 */
function stampRuins(solidGrid: VoxelGrid, crysGrid: VoxelGrid, cx: number, topY: number, cz: number, rng: () => number): void {
  const halfSpan = 3;
  const h = 7;
  // Twin weathered pillars
  for (const s of [-1, 1]) {
    for (let y = 1; y <= h; y++) {
      solidGrid.set(cx + s * halfSpan, topY + y, cz, pick(rng, RUIN_COLORS));
      if (y <= 2) {
        solidGrid.set(cx + s * halfSpan, topY + y, cz + 1, pick(rng, RUIN_COLORS));
        solidGrid.set(cx + s * halfSpan, topY + y, cz - 1, pick(rng, RUIN_COLORS));
      }
    }
  }
  // Lintel beam (slightly broken on one corner for ancient storytelling)
  for (let x = -halfSpan - 1; x <= halfSpan + 1; x++) {
    if (x === halfSpan + 1 && rng() > 0.35) continue;
    solidGrid.set(cx + x, topY + h + 1, cz, pick(rng, RUIN_COLORS));
    if (Math.abs(x) <= halfSpan - 1) {
      solidGrid.set(cx + x, topY + h + 2, cz, pick(rng, RUIN_COLORS));
    }
  }
  // Floating glowing beacon crystal inside the ruin arch
  crysGrid.set(cx, topY + 4, cz, 0x38e8ff);
  crysGrid.set(cx, topY + 5, cz, 0xa5f3fc);
}

/**
 * Builds one voxel floating island mesh group + optional glowing waterfall attachment metadata.
 */
function buildFloatingIsland(
  spec: IslandSpec,
  solidMat: THREE.Material,
  crystalMat: THREE.Material,
  waterPoolMat: THREE.Material,
  waterfallShaderMat: THREE.ShaderMaterial,
  glowVeilMat: THREE.Material,
  disposables: { geoms: THREE.BufferGeometry[] }
): { group: THREE.Group; waterfallLipWorld?: THREE.Vector3; waterfallWidth?: number; waterfallDrop?: number } {
  const rng = createSeededRandom(spec.seed);
  const islandGroup = new THREE.Group();
  islandGroup.position.set(spec.x, spec.y, spec.z);

  const solidGrid = new VoxelGrid();
  const crysGrid = new VoxelGrid();
  const waterGrid = new VoxelGrid();

  const r = spec.radius;
  const maxDepth = spec.depth;

  const wfDirX = Math.cos(spec.waterfallAngle ?? 0);
  const wfDirZ = Math.sin(spec.waterfallAngle ?? 0);

  // Track top surface heightmap for grounding trees, ruins, and crystals
  const surfaceMap = new Map<string, number>();

  for (let ix = -r; ix <= r; ix++) {
    for (let iz = -r; iz <= r; iz++) {
      const distNorm = Math.hypot(ix, iz) / r;
      const edgeNoise = fbm2D((ix + spec.seed) * 0.14, (iz + spec.seed) * 0.14, 3, spec.seed) * 0.38;
      if (distNorm > 0.88 + edgeNoise * 0.35) continue;

      // Top plateau gentle voxel terracing (keep flatter around center for pools & ruins)
      const hNoise = fbm2D(ix * 0.12, iz * 0.12, 2, spec.seed + 71);
      const topY = Math.round((hNoise - 0.35) * (spec.tier === 'hero' ? 3.2 : 2.0));

      // Tapered rocky underside cone with jagged hanging stalactites
      const coreFactor = Math.max(0, 1 - Math.pow(distNorm / (0.98 + edgeNoise * 0.25), 1.45));
      const stalactite = fbm2D(ix * 0.26, iz * 0.26, 3, spec.seed + 313);
      const botY = -Math.max(
        2,
        Math.round(maxDepth * coreFactor * (0.55 + stalactite * 0.85))
      );

      // Check if cell falls in the glowing spring river channel feeding the waterfall
      let isWater = false;
      if (spec.hasWaterfall) {
        const along = ix * wfDirX + iz * wfDirZ;
        const perp = Math.abs(-ix * wfDirZ + iz * wfDirX);
        if (along > -r * 0.35 && perp <= (spec.tier === 'hero' ? 2.1 : 1.5)) {
          isWater = true;
        }
      }

      if (isWater) {
        const wY = Math.min(topY, 0);
        waterGrid.set(ix, wY, iz, pick(rng, WATER_POOL_COLORS));
        for (let y = wY - 1; y >= botY; y--) {
          solidGrid.set(ix, y, iz, pick(rng, ROCK_COLORS));
        }
        surfaceMap.set(`${ix},${iz}`, -999); // keep trees out of river channel
      } else {
        for (let y = topY; y >= botY; y--) {
          let col: number;
          if (y === topY) {
            col = pick(rng, GRASS_COLORS);
          } else if (y >= topY - 2) {
            col = pick(rng, DIRT_COLORS);
          } else {
            col = pick(rng, ROCK_COLORS);
          }
          solidGrid.set(ix, y, iz, col);
        }
        surfaceMap.set(`${ix},${iz}`, topY);

        // Hanging emerald moss vines from outer cliff overhang
        if (distNorm > 0.62 && rng() < (spec.tier === 'hero' ? 0.14 : 0.08)) {
          const vineLen = Math.round(range(rng, 2, 5));
          for (let v = 1; v <= vineLen; v++) {
            solidGrid.set(ix, botY - v, iz, 0x1e7a56);
          }
        }
      }
    }
  }

  // Stamp ruins on hero islands
  if (spec.hasRuins) {
    const centerY = surfaceMap.get('0,0') ?? 0;
    if (centerY > -50) {
      stampRuins(solidGrid, crysGrid, -2, centerY, -1, rng);
    }
  }

  // Stamp giant heroic crystal formation on island plateau (and glowing underside spike!)
  if (spec.hasGiantCrystal) {
    const palIdx = spec.crystalPaletteIdx ?? 0;
    const cx = Math.round(-wfDirX * r * 0.25);
    const cz = Math.round(-wfDirZ * r * 0.25);
    const cy = surfaceMap.get(`${cx},${cz}`) ?? 0;
    if (cy > -50) {
      stampCrystalCluster(solidGrid, crysGrid, cx, cy, cz, palIdx, spec.tier === 'hero' ? 12 : 7, 5, rng, false);
    }
    // Hanging underside crystal spire bursting from bottom tip of the floating island!
    stampCrystalCluster(solidGrid, crysGrid, 0, -Math.round(maxDepth * 0.85), 0, (palIdx + 1) % CRYSTAL_PALETTES.length, spec.tier === 'hero' ? 7 : 4, 3, rng, true);
  }

  // Scatter smaller secondary crystal clusters across grass plateaus & cliff edges
  const smallClusterCount = spec.tier === 'hero' ? 5 : spec.tier === 'mid' ? 2 : 1;
  for (let c = 0; c < smallClusterCount; c++) {
    const a = rng() * Math.PI * 2;
    const rad = range(rng, r * 0.25, r * 0.72);
    const cx = Math.round(Math.cos(a) * rad);
    const cz = Math.round(Math.sin(a) * rad);
    const cy = surfaceMap.get(`${cx},${cz}`);
    if (cy === undefined || cy < -50) continue;
    const palIdx = Math.floor(rng() * CRYSTAL_PALETTES.length);
    stampCrystalCluster(solidGrid, crysGrid, cx, cy, cz, palIdx, range(rng, 3, 6), 3, rng, false);
  }

  // Scatter voxel pine & blossom trees flush on the grass surface
  const treeCount = spec.treeCount ?? 0;
  for (let t = 0; t < treeCount; t++) {
    const a = rng() * Math.PI * 2;
    const rad = range(rng, r * 0.22, r * 0.72);
    const tx = Math.round(Math.cos(a) * rad);
    const tz = Math.round(Math.sin(a) * rad);
    const ty = surfaceMap.get(`${tx},${tz}`);
    if (ty === undefined || ty < -50) continue;
    const isBlossom = rng() < 0.36;
    stampTree(solidGrid, tx, ty, tz, isBlossom, rng);
  }

  // Build crisp face-culled AO meshes
  const solidGeom = voxelDataToGeometry(solidGrid, spec.voxelSize, false);
  disposables.geoms.push(solidGeom);
  const solidMesh = new THREE.Mesh(solidGeom, solidMat);
  solidMesh.castShadow = spec.tier !== 'horizon';
  solidMesh.receiveShadow = spec.tier !== 'horizon';
  islandGroup.add(solidMesh);

  if (crysGrid.size > 0) {
    const crysGeom = voxelDataToGeometry(crysGrid, spec.voxelSize, true);
    disposables.geoms.push(crysGeom);
    const crysMesh = new THREE.Mesh(crysGeom, crystalMat);
    islandGroup.add(crysMesh);
  }

  if (waterGrid.size > 0) {
    const wGeom = voxelDataToGeometry(waterGrid, spec.voxelSize, true);
    disposables.geoms.push(wGeom);
    const wMesh = new THREE.Mesh(wGeom, waterPoolMat);
    islandGroup.add(wMesh);
  }

  let waterfallLipWorld: THREE.Vector3 | undefined;

  if (spec.hasWaterfall) {
    const drop = spec.waterfallDrop ?? 115;
    const width = spec.waterfallWidth ?? (spec.tier === 'hero' ? 14 : 9);
    // Find furthest water edge voxel in waterfall direction
    let lipDist = r * 0.76 * spec.voxelSize;
    const lx = wfDirX * lipDist;
    const lz = wfDirZ * lipDist;
    const ly = 0.6 * spec.voxelSize;

    // Crossed ribbon curtain for strong volumetric readability from any camera angle
    const wfGeom = new THREE.PlaneGeometry(width, drop, 1, 1);
    disposables.geoms.push(wfGeom);
    const wfMeshA = new THREE.Mesh(wfGeom, waterfallShaderMat);
    wfMeshA.position.set(lx, ly - drop * 0.5, lz);
    wfMeshA.rotation.y = Math.atan2(wfDirX, wfDirZ);
    wfMeshA.renderOrder = 3;

    // Subtle secondary perpendicular volumetric ribbon
    const wfMeshB = new THREE.Mesh(wfGeom, waterfallShaderMat);
    wfMeshB.position.set(lx, ly - drop * 0.5, lz);
    wfMeshB.rotation.y = Math.atan2(wfDirX, wfDirZ) + Math.PI * 0.14;
    wfMeshB.scale.set(0.75, 1.0, 1.0);
    wfMeshB.renderOrder = 3;

    // Soft additive glow aura veil behind the falling water
    const veilGeom = new THREE.PlaneGeometry(width * 1.45, drop * 0.96, 1, 1);
    disposables.geoms.push(veilGeom);
    const veilMesh = new THREE.Mesh(veilGeom, glowVeilMat);
    veilMesh.position.set(lx - wfDirX * 0.6, ly - drop * 0.48, lz - wfDirZ * 0.6);
    veilMesh.rotation.y = Math.atan2(wfDirX, wfDirZ);
    veilMesh.renderOrder = 2;

    islandGroup.add(veilMesh, wfMeshA, wfMeshB);
    waterfallLipWorld = new THREE.Vector3(spec.x + lx, spec.y + ly, spec.z + lz);
  }

  return {
    group: islandGroup,
    waterfallLipWorld,
    waterfallWidth: spec.waterfallWidth ?? (spec.tier === 'hero' ? 14 : 9),
    waterfallDrop: spec.waterfallDrop ?? 115,
  };
}

/**
 * Generates a free-floating faceted voxel crystal cluster spire (no island attached).
 */
function buildFloatingCrystalSpire(
  paletteIdx: number,
  height: number,
  voxelSize: number,
  seed: number,
  solidMat: THREE.Material,
  crystalMat: THREE.Material,
  disposables: { geoms: THREE.BufferGeometry[] }
): THREE.Group {
  const rng = createSeededRandom(seed);
  const g = new THREE.Group();
  const rockGrid = new VoxelGrid();
  const crysGrid = new VoxelGrid();

  // Small hovering basalt asteroid root cradling the crystal
  for (let x = -2; x <= 2; x++) {
    for (let z = -2; z <= 2; z++) {
      for (let y = -2; y <= 0; y++) {
        if (Math.abs(x) + Math.abs(z) + Math.abs(y) <= 3) {
          rockGrid.set(x, y, z, pick(rng, ROCK_COLORS));
        }
      }
    }
  }
  stampCrystalCluster(rockGrid, crysGrid, 0, 0, 0, paletteIdx, height, 4, rng, false);
  stampCrystalCluster(rockGrid, crysGrid, 0, -2, 0, (paletteIdx + 2) % CRYSTAL_PALETTES.length, Math.round(height * 0.55), 2, rng, true);

  const rGeom = voxelDataToGeometry(rockGrid, voxelSize, false);
  const cGeom = voxelDataToGeometry(crysGrid, voxelSize, true);
  disposables.geoms.push(rGeom, cGeom);

  const rm = new THREE.Mesh(rGeom, solidMat);
  const cm = new THREE.Mesh(cGeom, crystalMat);
  g.add(rm, cm);
  return g;
}

/**
 * Builds puffy flat-bottomed voxel cloud clusters using our culled voxel mesher.
 */
function buildVoxelCloud(
  width: number,
  depth: number,
  height: number,
  voxelSize: number,
  seed: number,
  cloudMat: THREE.Material,
  disposables: { geoms: THREE.BufferGeometry[] }
): THREE.Mesh {
  const rng = createSeededRandom(seed);
  const grid = new VoxelGrid();
  for (let x = -width; x <= width; x++) {
    for (let z = -depth; z <= depth; z++) {
      const dist = Math.hypot(x / width, z / depth);
      const n = fbm2D((x + seed) * 0.25, (z + seed) * 0.25, 2, seed);
      if (dist > 0.78 + n * 0.35) continue;
      const top = Math.max(0, Math.round((1 - dist * 0.75) * height * (0.65 + n * 0.6)));
      for (let y = 0; y <= top; y++) {
        const col = y === top ? 0xffffff : y === 0 ? 0xcbd5e8 : 0xe8eff8;
        grid.set(x, y, z, col);
      }
    }
  }
  const data = meshVoxelGrid(grid, {
    voxelSize,
    enableAO: false,
    colorJitter: 0,
    unshaded: false,
    greedy: true,
  });
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
  geom.setAttribute('normal', new THREE.BufferAttribute(data.normals, 3));
  geom.setAttribute('color', new THREE.BufferAttribute(data.colors, 3));
  geom.setIndex(new THREE.BufferAttribute(data.indices, 1));
  geom.computeBoundingSphere();
  disposables.geoms.push(geom);
  return new THREE.Mesh(geom, cloudMat);
}

/**
 * Builds the complete floating voxel archipelago around the 3.5 km sky race track.
 */
export function buildWorldEnvironment(options?: { isMobile?: boolean }): WorldBuildResult {
  const isMobile = Boolean(options?.isMobile);
  const S = WORLD_SCALE;
  const VS = 1.42; // Slightly larger voxel scale so islands feel monumental beside the 3.5 km deck
  const group = new THREE.Group();
  group.name = 'VoxelWorld';
  const rng = createSeededRandom(2026);
  const disposables = { geoms: [] as THREE.BufferGeometry[] };
  const materials: THREE.Material[] = [];

  const trackSamples: TrackFrame[] = sampleTrackArray(320);

  // Shared lightweight Lambert voxel materials (baked vertex AO delivers crisp depth without PBR cost!)
  const solidMat = new THREE.MeshLambertMaterial({
    vertexColors: true,
  });

  const crystalMat = new THREE.MeshLambertMaterial({
    vertexColors: true,
  });
  const crystalGlowUniform = { value: 0.85 };
  crystalMat.onBeforeCompile = (shader) => {
    shader.uniforms.uGlowIntensity = crystalGlowUniform;
    shader.fragmentShader =
      'uniform float uGlowIntensity;\n' +
      shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        totalEmissiveRadiance += diffuseColor.rgb * uGlowIntensity;`
      );
  };

  const waterPoolMat = new THREE.MeshLambertMaterial({
    vertexColors: true,
  });
  const waterGlowUniform = { value: 0.72 };
  waterPoolMat.onBeforeCompile = (shader) => {
    shader.uniforms.uPoolGlow = waterGlowUniform;
    shader.fragmentShader =
      'uniform float uPoolGlow;\n' +
      shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        totalEmissiveRadiance += diffuseColor.rgb * uPoolGlow;`
      );
  };

  const cloudMat = new THREE.MeshLambertMaterial({
    vertexColors: true,
    color: 0xeed4e0,
  });

  const waterfallShaderMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uGlow: { value: 1.05 },
      uDeepColor: { value: new THREE.Color(0x0284c7) },
      uBrightColor: { value: new THREE.Color(0x38e8ff) },
      uFoamColor: { value: new THREE.Color(0xe6fbff) },
    },
    vertexShader: WATERFALL_VERT,
    fragmentShader: WATERFALL_FRAG,
    transparent: true,
    side: THREE.DoubleSide,
    depthWrite: false,
  });

  // Feathered soft aura veil behind waterfalls (eliminates hard rectangular plane edges!)
  const glowVeilMat = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(0x38e8ff) },
      uOpacity: { value: 0.24 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec2 vUv;
      void main() {
        float xFade = pow(sin(vUv.x * 3.14159265), 2.2);
        float yTop = smoothstep(1.0, 0.85, vUv.y);
        float yBot = smoothstep(0.0, 0.34, vUv.y);
        float a = xFade * yTop * yBot * uOpacity;
        gl_FragColor = vec4(uColor, a);
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    depthWrite: false,
  });

  materials.push(solidMat, crystalMat, waterPoolMat, cloudMat, waterfallShaderMat, glowVeilMat);

  // --- 1. Hero Floating Islands (carefully framed vistas around the 3.5 km circuit!) ---
  const heroSpecs: IslandSpec[] = [
    // Central towering Crystal Sanctum Island (dramatic centerpiece framed inside the circuit loop!)
    {
      x: -55 * S,
      y: 78 * S,
      z: -62 * S,
      radius: 13,
      depth: 18,
      voxelSize: 2.6 * VS,
      seed: 101,
      hasWaterfall: true,
      waterfallAngle: Math.PI * 0.25,
      waterfallDrop: 175 * S,
      waterfallWidth: 16 * VS,
      hasRuins: true,
      hasGiantCrystal: true,
      crystalPaletteIdx: 1, // amethyst spire
      treeCount: 10,
      tier: 'hero',
    },
    // East Twin Waterfall Island (dramatic cascade cleanly clear of Turn 1 sweep!)
    {
      x: 188 * S,
      y: 68 * S,
      z: -18 * S,
      radius: 12,
      depth: 15,
      voxelSize: 2.5 * VS,
      seed: 202,
      hasWaterfall: true,
      waterfallAngle: Math.PI * 1.05,
      waterfallDrop: 175 * S,
      waterfallWidth: 15 * VS,
      hasGiantCrystal: true,
      crystalPaletteIdx: 0, // electric cyan
      treeCount: 9,
      tier: 'hero',
    },
    // Southeast Foreground Cascade Island (dramatic vista beside start straight!)
    {
      x: 165 * S,
      y: 62 * S,
      z: 196 * S,
      radius: 11,
      depth: 14,
      voxelSize: 2.4 * VS,
      seed: 303,
      hasWaterfall: true,
      waterfallAngle: -Math.PI * 0.65,
      waterfallDrop: 160 * S,
      waterfallWidth: 13 * VS,
      hasRuins: true,
      hasGiantCrystal: true,
      crystalPaletteIdx: 2, // coral rose
      treeCount: 8,
      tier: 'hero',
    },
    // North Ridge Crystal Cliff Island (towering next to the Crystal Tunnel!)
    {
      x: -115 * S,
      y: 96 * S,
      z: -305 * S,
      radius: 14,
      depth: 20,
      voxelSize: 2.7 * VS,
      seed: 404,
      hasWaterfall: true,
      waterfallAngle: Math.PI * 0.45,
      waterfallDrop: 195 * S,
      waterfallWidth: 17 * VS,
      hasGiantCrystal: true,
      crystalPaletteIdx: 4, // jade emerald
      treeCount: 11,
      tier: 'hero',
    },
    // West Sunset Island (framing the banked final slingshot!)
    {
      x: -332 * S,
      y: 66 * S,
      z: 68 * S,
      radius: 12,
      depth: 16,
      voxelSize: 2.5 * VS,
      seed: 505,
      hasWaterfall: true,
      waterfallAngle: -Math.PI * 0.15,
      waterfallDrop: 165 * S,
      waterfallWidth: 14 * VS,
      hasRuins: true,
      hasGiantCrystal: true,
      crystalPaletteIdx: 3, // solar amber
      treeCount: 10,
      tier: 'hero',
    },
    // South Lower Basin Catch Island (below start straight waterfall!)
    {
      x: 92 * S,
      y: -52 * S,
      z: 158 * S,
      radius: 12,
      depth: 13,
      voxelSize: 2.5 * VS,
      seed: 606,
      hasWaterfall: true,
      waterfallAngle: Math.PI * 0.52,
      waterfallDrop: 95 * S,
      waterfallWidth: 13 * VS,
      hasGiantCrystal: true,
      crystalPaletteIdx: 0,
      treeCount: 7,
      tier: 'hero',
    },
  ];

  // Track waterfall splash particle anchors
  const waterfallLips: Array<{ pos: THREE.Vector3; width: number; drop: number }> = [];

  for (const spec of heroSpecs) {
    const built = buildFloatingIsland(
      spec,
      solidMat,
      crystalMat,
      waterPoolMat,
      waterfallShaderMat,
      glowVeilMat,
      disposables
    );
    group.add(built.group);
    if (built.waterfallLipWorld) {
      waterfallLips.push({
        pos: built.waterfallLipWorld,
        width: built.waterfallWidth ?? 12,
        drop: built.waterfallDrop ?? 130,
      });
    }
  }

  // --- 2. Mid-Ground Trackside Floating Islands (procedural with track clearance check!) ---
  const midTargetCount = 20;
  let midPlaced = 0;
  let attempts = 0;
  while (midPlaced < midTargetCount && attempts < 280) {
    attempts++;
    const angle = rng() * Math.PI * 2;
    const rad = range(rng, 100 * S, 345 * S);
    const ix = Math.cos(angle) * rad;
    const iz = Math.sin(angle) * rad - 25 * S;
    const iy = range(rng, -55 * S, 88 * S);
    const voxelSize = range(rng, 1.9, 2.5) * VS;
    const iRadius = Math.round(range(rng, 6, 9));
    const worldRadius = iRadius * voxelSize;

    // Guarantee generous clearance from every meter of track deck
    const clearance = minClearanceFromTrack(ix, iy, iz, trackSamples);
    if (clearance < worldRadius + 30) continue;

    // Avoid crowding existing hero or mid islands
    const tooCloseHero = heroSpecs.some(
      (h) => Math.hypot(h.x - ix, h.z - iz) < h.radius * h.voxelSize + worldRadius + 24 * S && Math.abs(h.y - iy) < 55 * S
    );
    if (tooCloseHero) continue;

    const wfAngle = Math.atan2(-iz, -ix) + range(rng, -0.5, 0.5);
    const lipX = ix + Math.cos(wfAngle) * iRadius * 0.76 * voxelSize;
    const lipZ = iz + Math.sin(wfAngle) * iRadius * 0.76 * voxelSize;
    let wfClear = true;
    for (let k = 0; k < trackSamples.length; k++) {
      const tp = trackSamples[k].position;
      if (tp.y < iy + 6 && Math.hypot(lipX - tp.x, lipZ - tp.z) < 30) {
        wfClear = false;
        break;
      }
    }
    const hasWf = midPlaced < 7 && wfClear; // extra glowing falls with guaranteed deck clearance
    const built = buildFloatingIsland(
      {
        x: ix,
        y: iy,
        z: iz,
        radius: iRadius,
        depth: Math.round(range(rng, 8, 13)),
        voxelSize,
        seed: 700 + midPlaced * 37,
        hasWaterfall: hasWf,
        waterfallAngle: wfAngle,
        waterfallDrop: range(rng, 90, 140) * S,
        waterfallWidth: range(rng, 7, 10) * VS,
        hasGiantCrystal: midPlaced % 2 === 0,
        crystalPaletteIdx: midPlaced % CRYSTAL_PALETTES.length,
        treeCount: Math.round(range(rng, 2, 6)),
        tier: 'mid',
      },
      solidMat,
      crystalMat,
      waterPoolMat,
      waterfallShaderMat,
      glowVeilMat,
      disposables
    );
    group.add(built.group);
    if (built.waterfallLipWorld) {
      waterfallLips.push({
        pos: built.waterfallLipWorld,
        width: built.waterfallWidth ?? 8,
        drop: built.waterfallDrop ?? 110,
      });
    }
    midPlaced++;
  }

  // --- 3. Distant Horizon Archipelago (epic depth & atmospheric scale!) ---
  const horizonCount = 20;
  for (let i = 0; i < horizonCount; i++) {
    const angle = (i / horizonCount) * Math.PI * 2 + range(rng, -0.14, 0.14);
    const dist = range(rng, 440 * S, 740 * S);
    const ix = Math.cos(angle) * dist;
    const iz = Math.sin(angle) * dist - 25 * S;
    const iy = range(rng, -70 * S, 115 * S);
    const built = buildFloatingIsland(
      {
        x: ix,
        y: iy,
        z: iz,
        radius: Math.round(range(rng, 8, 13)),
        depth: Math.round(range(rng, 10, 16)),
        voxelSize: range(rng, 3.6, 5.2) * VS,
        seed: 1500 + i * 53,
        hasWaterfall: i % 4 === 0,
        waterfallAngle: angle + Math.PI,
        waterfallDrop: range(rng, 130, 210) * S,
        waterfallWidth: 16 * VS,
        hasGiantCrystal: i % 3 === 0,
        crystalPaletteIdx: i % CRYSTAL_PALETTES.length,
        treeCount: 3,
        tier: 'horizon',
      },
      solidMat,
      crystalMat,
      waterPoolMat,
      waterfallShaderMat,
      glowVeilMat,
      disposables
    );
    group.add(built.group);
  }

  // --- 4. Free-Floating Vibrant Crystal Spires Scattered Through the Sky ---
  const animatedSpires: Array<{ obj: THREE.Object3D; baseY: number; phase: number; speed: number; spin: number }> = [];
  let spireCount = 0;
  let spireAttempts = 0;
  while (spireCount < 38 && spireAttempts < 420) {
    spireAttempts++;
    const angle = rng() * Math.PI * 2;
    const rad = range(rng, 55 * S, 390 * S);
    const sx = Math.cos(angle) * rad;
    const sz = Math.sin(angle) * rad - 25 * S;
    const sy = range(rng, -38 * S, 112 * S);

    const clearance = minClearanceFromTrack(sx, sy, sz, trackSamples);
    if (clearance < 34) continue; // crisp visibility right alongside road, zero clipping!

    const palIdx = spireCount % CRYSTAL_PALETTES.length;
    const h = Math.round(range(rng, 6, 12));
    const vs = range(rng, 1.5, 2.3) * VS;
    const spire = buildFloatingCrystalSpire(palIdx, h, vs, 3000 + spireCount * 19, solidMat, crystalMat, disposables);
    spire.position.set(sx, sy, sz);
    spire.rotation.y = rng() * Math.PI * 2;
    group.add(spire);
    animatedSpires.push({
      obj: spire,
      baseY: sy,
      phase: rng() * Math.PI * 2,
      speed: range(rng, 0.5, 1.1),
      spin: range(rng, -0.18, 0.18),
    });
    spireCount++;
  }

  // --- 4b. Iconic Central Crystal Sanctum Citadel & Rotating Double Halo Rings ---
  const sanctumGroup = new THREE.Group();
  sanctumGroup.position.set(-55 * S, 78 * S + 6, -62 * S);
  sanctumGroup.scale.setScalar(VS);
  const sanctumStone = new VoxelGrid();
  const sanctumGlow = new VoxelGrid();
  // Tapered obsidian/slate pedestal crowning the Central Sanctum Island
  for (let y = -1; y <= 14; y++) {
    const rad = y < 3 ? 4 : y < 8 ? 3 : y < 12 ? 2 : 1;
    for (let dx = -rad; dx <= rad; dx++) {
      for (let dz = -rad; dz <= rad; dz++) {
        if (Math.abs(dx) === rad && Math.abs(dz) === rad && y % 2 === 0) continue;
        if (Math.abs(dx) + Math.abs(dz) <= rad + 1) {
          sanctumStone.set(dx, y, dz, y % 4 === 0 ? 0x627396 : 0x354261);
        }
      }
    }
    if (y >= 2 && y <= 12 && y % 2 === 0) {
      sanctumGlow.set(rad, y, 0, 0x38e8ff);
      sanctumGlow.set(-rad, y, 0, 0xc084fc);
      sanctumGlow.set(0, y, rad, 0x38e8ff);
      sanctumGlow.set(0, y, -rad, 0xc084fc);
    }
  }
  // Soaring multifaceted floating amethyst-cyan obelisk hovering above the pedestal
  for (let y = 17; y <= 34; y++) {
    const f = (y - 17) / 17;
    const rad = f < 0.18 ? 1 : f < 0.48 ? 2 : f < 0.78 ? 1 : 0;
    const col = f < 0.25 ? 0x7e22ce : f < 0.65 ? 0x38e8ff : 0xe9d5ff;
    for (let dx = -rad; dx <= rad; dx++) {
      for (let dz = -rad; dz <= rad; dz++) {
        if (Math.abs(dx) + Math.abs(dz) <= rad) {
          sanctumGlow.set(dx, y, dz, dx === 0 && dz === 0 ? 0xe0faff : col);
        }
      }
    }
  }
  const sanStoneGeom = voxelDataToGeometry(sanctumStone, 2.2, false);
  const sanGlowGeom = voxelDataToGeometry(sanctumGlow, 2.2, true);
  disposables.geoms.push(sanStoneGeom, sanGlowGeom);
  sanctumGroup.add(new THREE.Mesh(sanStoneGeom, solidMat), new THREE.Mesh(sanGlowGeom, crystalMat));

  // Counter-rotating voxel halo rings encircling the floating obelisk
  const ringAGrid = new VoxelGrid();
  const ringBGrid = new VoxelGrid();
  for (let i = 0; i < 36; i++) {
    const a = (i / 36) * Math.PI * 2;
    const xA = Math.round(Math.cos(a) * 11);
    const zA = Math.round(Math.sin(a) * 11);
    ringAGrid.set(xA, 0, zA, i % 3 === 0 ? 0x38e8ff : 0x526385);
    const xB = Math.round(Math.cos(a) * 15);
    const zB = Math.round(Math.sin(a) * 15);
    ringBGrid.set(xB, 0, zB, i % 4 === 0 ? 0xc084fc : 0xfbbf24);
  }
  const ringAGeom = voxelDataToGeometry(ringAGrid, 1.85, true);
  const ringBGeom = voxelDataToGeometry(ringBGrid, 1.55, true);
  disposables.geoms.push(ringAGeom, ringBGeom);
  const haloRingA = new THREE.Mesh(ringAGeom, crystalMat);
  haloRingA.position.y = 54;
  haloRingA.rotation.x = 0.28;
  const haloRingB = new THREE.Mesh(ringBGeom, crystalMat);
  haloRingB.position.y = 54;
  haloRingB.rotation.z = -0.34;
  sanctumGroup.add(haloRingA, haloRingB);
  group.add(sanctumGroup);

  // --- 4c. Ancient Ruined Floating Stone Aqueduct Bridges ---
  const aqueductPairs: Array<[THREE.Vector3, THREE.Vector3]> = [
    [new THREE.Vector3(-115 * S, 92 * S, -305 * S), new THREE.Vector3(-255 * S, 86 * S, -240 * S)],
    [new THREE.Vector3(165 * S, 58 * S, 196 * S), new THREE.Vector3(92 * S, 48 * S, 178 * S)],
  ];
  for (const [pA, pB] of aqueductPairs) {
    const aqGrid = new VoxelGrid();
    const dir = pB.clone().sub(pA);
    const dist = dir.length();
    const steps = Math.floor(dist / (2.8 * S));
    for (let i = 0; i < steps; i++) {
      const f = i / steps;
      // Intentional ancient broken gap in the middle
      if (f > 0.44 && f < 0.56) continue;
      const archY = Math.round(Math.sin(f * Math.PI) * 3.5);
      aqGrid.set(i, archY, 0, i % 3 === 0 ? 0x6f7c99 : 0x56627d);
      aqGrid.set(i, archY, 1, 0x56627d);
      aqGrid.set(i, archY - 1, 0, 0x3b455e);
      if (i % 7 === 0) {
        for (let py = archY - 1; py >= archY - 6; py--) {
          aqGrid.set(i, py, 0, 0x363f57);
        }
      }
    }
    const aqGeom = voxelDataToGeometry(aqGrid, 2.4 * S, false);
    disposables.geoms.push(aqGeom);
    const aqMesh = new THREE.Mesh(aqGeom, solidMat);
    aqMesh.position.copy(pA);
    aqMesh.rotation.y = Math.atan2(-dir.z, dir.x);
    group.add(aqMesh);
  }

  // --- 4d. Localized Colored Point Lights (desktop only; skipped on mobile for fast per-pixel shading!) ---
  const ptDefs: Array<{ x: number; y: number; z: number; color: number; intensity: number; dist: number }> = [
    { x: -55 * S, y: 122 * S, z: -62 * S, color: 0xa855f7, intensity: 1600 * S * S, dist: 230 * S }, // Central Sanctum amethyst
    { x: 165 * S, y: 48 * S, z: -22 * S, color: 0x22d3ee, intensity: 1250 * S * S, dist: 195 * S },  // East Waterfall cyan
    { x: -102 * S, y: 68 * S, z: -210 * S, color: 0xf43f5e, intensity: 1050 * S * S, dist: 180 * S }, // Crystal Tunnel coral-magenta
  ];
  const pointLights: THREE.PointLight[] = [];
  if (!isMobile) {
    for (const pd of ptDefs) {
      const pl = new THREE.PointLight(pd.color, pd.intensity, pd.dist, 2);
      pl.position.set(pd.x, pd.y, pd.z);
      group.add(pl);
      pointLights.push(pl);
    }
  }

  // --- 5. Seamless Layered Voxel Cloud Sea Horizon + Upper Horizon Puffs ---
  const cloudEntries: Array<{ mesh: THREE.Mesh; baseX: number; speed: number }> = [];
  // Lightweight Lambert cloud sea floor (zero PMREM/specular cost) with greedy meshing (jitter=0)
  const seaMat = new THREE.MeshLambertMaterial({
    vertexColors: true,
    color: 0xe6d2e0,
  });
  materials.push(seaMat);

  const seaGrid = new VoxelGrid();
  const seaSpan = 40;
  for (let gx = -seaSpan; gx <= seaSpan; gx++) {
    for (let gz = -seaSpan; gz <= seaSpan; gz++) {
      if (Math.hypot(gx, gz) > seaSpan + 1) continue;
      const n = fbm2D(gx * 0.14, gz * 0.14, 3, 9101);
      // Soft rolling cloud billows with subtle trough-to-crest shading
      const h = Math.round(n * 2.8);
      seaGrid.set(gx, h, gz, h >= 2 ? 0xf7f9ff : h === 1 ? 0xdde4f4 : 0xbac7e0);
    }
  }
  const seaData = meshVoxelGrid(seaGrid, { voxelSize: 40 * S, enableAO: false, colorJitter: 0, greedy: true });
  const seaGeom = new THREE.BufferGeometry();
  seaGeom.setAttribute('position', new THREE.BufferAttribute(seaData.positions, 3));
  seaGeom.setAttribute('normal', new THREE.BufferAttribute(seaData.normals, 3));
  seaGeom.setAttribute('color', new THREE.BufferAttribute(seaData.colors, 3));
  seaGeom.setIndex(new THREE.BufferAttribute(seaData.indices, 1));
  seaGeom.computeBoundingSphere();
  disposables.geoms.push(seaGeom);
  const seaMesh = new THREE.Mesh(seaGeom, seaMat);
  seaMesh.position.set(0, -156 * S, -20 * S);
  seaMesh.name = 'CloudSeaFloor';
  group.add(seaMesh);

  for (let i = 0; i < 42; i++) {
    const isLowerSea = i < 24;
    const angle = rng() * Math.PI * 2;
    const dist = isLowerSea ? range(rng, 25 * S, 680 * S) : range(rng, 320 * S, 760 * S);
    const cx = Math.cos(angle) * dist;
    const cz = Math.sin(angle) * dist - 20 * S;
    const cy = isLowerSea ? range(rng, -118 * S, -76 * S) : range(rng, 60 * S, 160 * S);
    const cw = Math.round(range(rng, isLowerSea ? 8 : 6, isLowerSea ? 13 : 10));
    const cd = Math.round(range(rng, isLowerSea ? 6 : 4, isLowerSea ? 9 : 7));
    const ch = Math.round(range(rng, 2, 4));
    const vs = (isLowerSea ? range(rng, 6.2, 9.4) : range(rng, 3.8, 5.8)) * VS;

    const cloud = buildVoxelCloud(cw, cd, ch, vs, 5000 + i * 29, cloudMat, disposables);
    cloud.position.set(cx, cy, cz);
    cloud.rotation.y = rng() * Math.PI * 2;
    group.add(cloud);
    cloudEntries.push({ mesh: cloud, baseX: cx, speed: range(rng, 1.0, 2.8) });
  }

  // --- 5b. Subtle Feathered Volumetric Diagonal Sunbeams near Hero Sanctum & Falls ---
  const beamMat = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(0xffe1c4) },
      uOpacity: { value: 0.085 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec2 vUv;
      void main() {
        float xFade = pow(sin(vUv.x * 3.14159265), 2.0);
        float yFade = smoothstep(0.0, 0.35, vUv.y) * smoothstep(1.0, 0.72, vUv.y);
        gl_FragColor = vec4(uColor, xFade * yFade * uOpacity);
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  materials.push(beamMat);
  const beamDefs = [
    { x: -30 * S, y: 115 * S, z: -85 * S, w: 68 * S, h: 320 * S },
    { x: 145 * S, y: 95 * S, z: -45 * S, w: 56 * S, h: 290 * S },
    { x: 40 * S, y: 125 * S, z: 95 * S, w: 52 * S, h: 280 * S },
  ];
  for (const bd of beamDefs) {
    const bg = new THREE.PlaneGeometry(bd.w, bd.h);
    disposables.geoms.push(bg);
    const bm = new THREE.Mesh(bg, beamMat);
    bm.position.set(bd.x, bd.y, bd.z);
    bm.rotation.set(0.18, 0.55, -0.42);
    bm.renderOrder = 1;
    group.add(bm);
  }

  // --- 6. Animated Waterfall Splash Droplets + Billowy Base Mist Cushions ---
  const splashPerFall = 16;
  const splashCount = waterfallLips.length * splashPerFall;
  const splashGeom = new THREE.BoxGeometry(1.75, 1.75, 1.75);
  disposables.geoms.push(splashGeom);
  const splashMat = new THREE.MeshBasicMaterial({
    color: 0xe6fcff,
    transparent: true,
    opacity: 0.8,
  });
  materials.push(splashMat);
  const splashMesh = new THREE.InstancedMesh(splashGeom, splashMat, Math.max(1, splashCount));
  splashMesh.frustumCulled = false;

  const mistPerFall = 6;
  const mistCount = waterfallLips.length * mistPerFall;
  const mistGeom = new THREE.BoxGeometry(6.8, 4.6, 6.8);
  disposables.geoms.push(mistGeom);
  const mistMat = new THREE.MeshBasicMaterial({
    color: 0xdff9ff,
    transparent: true,
    opacity: 0.48,
    depthWrite: false,
  });
  materials.push(mistMat);
  const mistMesh = new THREE.InstancedMesh(mistGeom, mistMat, Math.max(1, mistCount));
  mistMesh.frustumCulled = false;

  interface SplashParticle {
    lip: THREE.Vector3;
    width: number;
    drop: number;
    lateral: number;
    phase: number;
    speed: number;
    outward: number;
    scale: number;
  }
  const splashParticles: SplashParticle[] = [];
  const mistData: Array<{ base: THREE.Vector3; ox: number; oz: number; phase: number; scale: number }> = [];
  for (const wf of waterfallLips) {
    for (let k = 0; k < splashPerFall; k++) {
      splashParticles.push({
        lip: wf.pos,
        width: wf.width,
        drop: wf.drop,
        lateral: range(rng, -0.46, 0.46) * wf.width,
        phase: rng(),
        speed: range(rng, 0.24, 0.46),
        outward: range(rng, -2.5, 2.5),
        scale: range(rng, 0.65, 1.5),
      });
    }
    const baseY = Math.max(-135 * S, wf.pos.y - wf.drop + 4);
    for (let m = 0; m < mistPerFall; m++) {
      const a = (m / mistPerFall) * Math.PI * 2;
      mistData.push({
        base: new THREE.Vector3(wf.pos.x, baseY, wf.pos.z),
        ox: Math.cos(a) * wf.width * 0.45,
        oz: Math.sin(a) * wf.width * 0.45,
        phase: rng() * Math.PI * 2,
        scale: range(rng, 0.85, 1.55),
      });
    }
  }
  if (splashCount > 0) {
    group.add(splashMesh, mistMesh);
  }

  // --- 6b. Flocks of Crisp Animated Voxel Sky-Birds ---
  const birdCount = 24;
  const birdWingGeom = new THREE.BoxGeometry(2.6, 0.38, 1.1);
  disposables.geoms.push(birdWingGeom);
  const birdMat = new THREE.MeshBasicMaterial({ color: 0xf8fafc });
  materials.push(birdMat);
  const birdMesh = new THREE.InstancedMesh(birdWingGeom, birdMat, birdCount * 2);
  birdMesh.frustumCulled = false;
  const birds = Array.from({ length: birdCount }, (_, i) => ({
    cx: (i < 12 ? -55 : 165) * S,
    cy: (i < 12 ? range(rng, 118, 168) : range(rng, 72, 128)) * S,
    cz: (i < 12 ? -62 : -22) * S,
    radius: range(rng, 42, 92) * S,
    speed: range(rng, 0.22, 0.38) * (i % 2 === 0 ? 1 : -1),
    phase: rng() * Math.PI * 2,
    flapSpeed: range(rng, 5.5, 8.2),
  }));
  group.add(birdMesh);

  // --- 7. Ambient Glowing Crystal Firefly Motes + Warm Drifting Sky Lanterns ---
  const moteCount = 220;
  const moteGeom = new THREE.BoxGeometry(0.95, 0.95, 0.95);
  disposables.geoms.push(moteGeom);
  const moteMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  materials.push(moteMat);
  const moteMesh = new THREE.InstancedMesh(moteGeom, moteMat, moteCount);
  moteMesh.frustumCulled = false;

  const lanternCount = 44;
  const lanternGeom = new THREE.BoxGeometry(1.15, 1.5, 1.15);
  disposables.geoms.push(lanternGeom);
  const lanternMat = new THREE.MeshBasicMaterial({ color: 0xffdca0 });
  materials.push(lanternMat);
  const lanternMesh = new THREE.InstancedMesh(lanternGeom, lanternMat, lanternCount);
  lanternMesh.frustumCulled = false;
  const camAvoid = [
    new THREE.Vector3(148 * S, 52 * S, 54 * S), // overpassCamPos
    new THREE.Vector3(78 * S, 38 * S, 62 * S),  // waterfallCamPos
  ];
  const lanterns: Array<{ x: number; baseY: number; z: number; speed: number; phase: number }> = [];
  for (let tries = 0; tries < 240 && lanterns.length < lanternCount; tries++) {
    const a = rng() * Math.PI * 2;
    const r = range(rng, 55 * S, 290 * S);
    const lx = Math.cos(a) * r;
    const lz = Math.sin(a) * r - 15 * S;
    const ly = range(rng, 32 * S, 140 * S);
    let tooClose = false;
    for (const cp of camAvoid) {
      if (Math.hypot(lx - cp.x, ly - cp.y, lz - cp.z) < 58 * S) {
        tooClose = true;
        break;
      }
    }
    if (tooClose) continue;
    lanterns.push({
      x: lx,
      baseY: ly,
      z: lz,
      speed: range(rng, 0.4, 0.85),
      phase: rng() * Math.PI * 2,
    });
  }
  lanternMesh.count = lanterns.length;
  group.add(lanternMesh);

  interface MoteData {
    cx: number;
    cy: number;
    cz: number;
    radius: number;
    speed: number;
    phase: number;
    scale: number;
  }
  const motes: MoteData[] = [];
  const moteColor = new THREE.Color();
  for (let i = 0; i < moteCount; i++) {
    const pal = CRYSTAL_PALETTES[i % CRYSTAL_PALETTES.length];
    moteColor.setHex(pal.mid);
    moteMesh.setColorAt(i, moteColor);
    const a = rng() * Math.PI * 2;
    const r = range(rng, 25 * S, 340 * S);
    motes.push({
      cx: Math.cos(a) * r,
      cy: range(rng, -35 * S, 115 * S),
      cz: Math.sin(a) * r - 25 * S,
      radius: range(rng, 4, 14) * S,
      speed: range(rng, 0.35, 0.95),
      phase: rng() * Math.PI * 2,
      scale: range(rng, 0.55, 1.45),
    });
  }
  if (moteMesh.instanceColor) moteMesh.instanceColor.needsUpdate = true;
  group.add(moteMesh);

  // Pre-allocated scratch helpers (zero GC in render loop!)
  const _mat4 = new THREE.Matrix4();
  const _pos = new THREE.Vector3();
  const _quat = new THREE.Quaternion();
  const _scale = new THREE.Vector3();
  const _euler = new THREE.Euler();

  const update = (time: number) => {
    waterfallShaderMat.uniforms.uTime.value = time;

    // Rotate Central Crystal Sanctum double halo rings gracefully
    haloRingA.rotation.y = time * 0.24;
    haloRingB.rotation.y = -time * 0.18;
    haloRingB.rotation.x = Math.sin(time * 0.2) * 0.18;

    // Gentle levitation bob & slow rotation for floating crystal spires
    for (let i = 0; i < animatedSpires.length; i++) {
      const s = animatedSpires[i];
      s.obj.position.y = s.baseY + Math.sin(time * s.speed + s.phase) * 2.2;
      s.obj.rotation.y += s.spin * 0.008;
    }

    // Subtle slow cloud band sway along X axis (no teleport wrap on batched bands)
    for (let i = 0; i < cloudEntries.length; i++) {
      const c = cloudEntries[i];
      c.mesh.position.x = Math.sin(time * 0.045 * c.speed + i * 2.1) * 28;
    }

    // Falling voxel splash droplets & billowing base mist cushions
    if (splashParticles.length > 0) {
      for (let i = 0; i < splashParticles.length; i++) {
        const p = splashParticles[i];
        const t = (p.phase + time * p.speed) % 1;
        _pos.set(
          p.lip.x + p.lateral + Math.sin(time * 2 + i) * 0.7,
          p.lip.y - t * p.drop,
          p.lip.z + p.outward + t * 2.5
        );
        const s = p.scale * (1 - t * 0.5);
        _scale.set(s, s, s);
        _quat.identity();
        _mat4.compose(_pos, _quat, _scale);
        splashMesh.setMatrixAt(i, _mat4);
      }
      splashMesh.instanceMatrix.needsUpdate = true;

      for (let i = 0; i < mistData.length; i++) {
        const md = mistData[i];
        const bob = Math.sin(time * 1.1 + md.phase);
        _pos.set(md.base.x + md.ox, md.base.y + bob * 2.8, md.base.z + md.oz);
        const s = md.scale * (0.9 + 0.16 * bob);
        _scale.set(s, s * 0.8, s);
        _quat.identity();
        _mat4.compose(_pos, _quat, _scale);
        mistMesh.setMatrixAt(i, _mat4);
      }
      mistMesh.instanceMatrix.needsUpdate = true;
    }

    // Flapping voxel sky-birds gliding in lazy loops
    for (let i = 0; i < birds.length; i++) {
      const b = birds[i];
      const angle = b.phase + time * b.speed;
      const bx = b.cx + Math.cos(angle) * b.radius;
      const bz = b.cz + Math.sin(angle) * b.radius;
      const by = b.cy + Math.sin(time * 1.2 + b.phase) * 4;
      const heading = angle + (b.speed > 0 ? Math.PI * 0.5 : -Math.PI * 0.5);
      const flap = Math.sin(time * b.flapSpeed + b.phase) * 0.58;

      for (let w = 0; w < 2; w++) {
        const side = w === 0 ? -1 : 1;
        _euler.set(0, -heading, side * flap, 'YXZ');
        _quat.setFromEuler(_euler);
        _pos.set(bx + Math.cos(heading) * side * 1.15, by, bz + Math.sin(heading) * side * 1.15);
        _scale.set(1, 1, 1);
        _mat4.compose(_pos, _quat, _scale);
        birdMesh.setMatrixAt(i * 2 + w, _mat4);
      }
    }
    birdMesh.instanceMatrix.needsUpdate = true;

    // Warm drifting sky lanterns rising gently
    _quat.identity();
    for (let i = 0; i < lanterns.length; i++) {
      const ln = lanterns[i];
      const swayX = Math.sin(time * 0.6 + ln.phase) * 3.0;
      const swayY = Math.sin(time * ln.speed + ln.phase) * 5.0;
      _pos.set(ln.x + swayX, ln.baseY + swayY, ln.z);
      _scale.set(1, 1, 1);
      _mat4.compose(_pos, _quat, _scale);
      lanternMesh.setMatrixAt(i, _mat4);
    }
    lanternMesh.instanceMatrix.needsUpdate = true;

    // Ambient swirling glowing motes
    for (let i = 0; i < motes.length; i++) {
      const m = motes[i];
      _pos.set(
        m.cx + Math.cos(time * m.speed + m.phase) * m.radius,
        m.cy + Math.sin(time * m.speed * 1.4 + m.phase) * 4.5,
        m.cz + Math.sin(time * m.speed + m.phase) * m.radius
      );
      const pulse = 0.7 + 0.35 * Math.sin(time * 2.5 + m.phase);
      const s = m.scale * pulse;
      _scale.set(s, s, s);
      _mat4.compose(_pos, _quat, _scale);
      moteMesh.setMatrixAt(i, _mat4);
    }
    moteMesh.instanceMatrix.needsUpdate = true;
  };

  const applyMood = (mood: LightingMood) => {
    const cfg = LIGHTING_MOODS[mood];
    cloudMat.color.setHex(cfg.cloudTint);
    seaMat.color.setHex(cfg.cloudTint).multiplyScalar(mood === 'daybreak' ? 0.94 : 0.86);
    crystalGlowUniform.value = cfg.crystalEmissive;
    waterfallShaderMat.uniforms.uGlow.value = cfg.waterfallGlow;
    glowVeilMat.uniforms.uOpacity.value = mood === 'daybreak' ? 0.14 : mood === 'starlight' ? 0.36 : 0.24;
    waterGlowUniform.value = cfg.waterfallGlow * 0.68;
    beamMat.uniforms.uColor.value.setHex(mood === 'daybreak' ? 0xfff0d0 : mood === 'starlight' ? 0x4cc9ff : 0xffccb0);
    beamMat.uniforms.uOpacity.value = mood === 'daybreak' ? 0.065 : mood === 'starlight' ? 0.075 : 0.095;
    lanternMat.visible = true;
    lanternMat.color.setHex(mood === 'daybreak' ? 0xffe0a8 : 0xffca68);
    birdMat.color.setHex(mood === 'starlight' ? 0xc2e6ff : 0xffffff);
    const ptMul = mood === 'daybreak' ? 0.45 : mood === 'starlight' ? 1.35 : 1.0;
    for (let i = 0; i < pointLights.length; i++) {
      pointLights[i].intensity = ptDefs[i].intensity * ptMul;
    }
  };

  // --- 8. Merge Static Voxel Meshes by Material + Batch Clouds/Spires/Waterfalls (~162 -> ~20 draw calls!) ---
  const skipSet = new Set<THREE.Object3D>([haloRingA, haloRingB, seaMesh]);
  for (const s of animatedSpires) {
    s.obj.traverse((child) => skipSet.add(child));
  }
  for (const c of cloudEntries) {
    skipSet.add(c.mesh);
  }
  group.updateMatrixWorld(true);

  const _centerTmp = new THREE.Vector3();
  const _boxTmp = new THREE.Box3();

  // Merge static meshes by material into 4 spatial quadrants (NW/NE/SW/SE) so Three.js
  // frustum-culls ~60-70% of unseen island triangles behind the camera during Drive mode!
  const batchStaticByMat = (
    name: string,
    mat: THREE.Material,
    quadrantSplit: boolean
  ) => {
    const buckets: Array<{ geoms: THREE.BufferGeometry[]; meshes: THREE.Mesh[] }> = quadrantSplit
      ? [
          { geoms: [], meshes: [] },
          { geoms: [], meshes: [] },
          { geoms: [], meshes: [] },
          { geoms: [], meshes: [] },
        ]
      : [{ geoms: [], meshes: [] }];

    group.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh) || obj instanceof THREE.InstancedMesh) return;
      if (skipSet.has(obj) || obj.material !== mat) return;
      const g = obj.geometry.clone();
      g.applyMatrix4(obj.matrixWorld);
      let bIdx = 0;
      if (quadrantSplit) {
        g.computeBoundingBox();
        if (g.boundingBox) {
          _boxTmp.copy(g.boundingBox);
          _boxTmp.getCenter(_centerTmp);
          bIdx = (_centerTmp.x >= 0 ? 1 : 0) + (_centerTmp.z >= 0 ? 2 : 0);
        }
      }
      buckets[bIdx].geoms.push(g);
      buckets[bIdx].meshes.push(obj);
    });

    for (let q = 0; q < buckets.length; q++) {
      const bucket = buckets[q];
      if (bucket.geoms.length === 0) continue;
      if (bucket.geoms.length === 1) {
        bucket.geoms[0].dispose();
        continue;
      }
      const merged = mergeGeometries(bucket.geoms, false);
      bucket.geoms.forEach((g) => g.dispose());
      if (!merged) continue;
      merged.computeBoundingSphere();
      disposables.geoms.push(merged);
      for (const m of bucket.meshes) {
        m.parent?.remove(m);
      }
      const batchMesh = new THREE.Mesh(merged, mat);
      batchMesh.name = quadrantSplit ? `${name}_Q${q}` : name;
      group.add(batchMesh);
    }
  };

  batchStaticByMat('WorldSolidBatch', solidMat, true);
  batchStaticByMat('WorldCrystalsBatch', crystalMat, true);
  batchStaticByMat('WorldWaterPoolsBatch', waterPoolMat, true);
  batchStaticByMat('WorldWaterfallsBatch', waterfallShaderMat, false);
  batchStaticByMat('WorldWaterfallVeilsBatch', glowVeilMat, false);

  // Batch 42 clouds into 3 gentle drift bands (42 -> 3 draw calls!)
  const cloudBands: Array<{ geoms: THREE.BufferGeometry[]; meshes: THREE.Mesh[]; speed: number }> = [
    { geoms: [], meshes: [], speed: 1.15 },
    { geoms: [], meshes: [], speed: 1.8 },
    { geoms: [], meshes: [], speed: 2.55 },
  ];
  cloudEntries.forEach((entry, idx) => {
    const band = cloudBands[idx % 3];
    const g = entry.mesh.geometry.clone();
    g.applyMatrix4(entry.mesh.matrixWorld);
    band.geoms.push(g);
    band.meshes.push(entry.mesh);
  });
  cloudEntries.length = 0;
  for (let b = 0; b < cloudBands.length; b++) {
    const band = cloudBands[b];
    if (band.geoms.length === 0) continue;
    const merged = mergeGeometries(band.geoms, false);
    band.geoms.forEach((g) => g.dispose());
    if (!merged) continue;
    merged.computeBoundingSphere();
    disposables.geoms.push(merged);
    for (const m of band.meshes) m.parent?.remove(m);
    const mesh = new THREE.Mesh(merged, cloudMat);
    mesh.name = `CloudBand_${b}`;
    group.add(mesh);
    cloudEntries.push({ mesh, baseX: 0, speed: band.speed });
  }

  // Batch 30 floating crystal spires into 3 gentle levitation groups (60 -> 6 draw calls!)
  const spireBands: Array<{
    rockGeoms: THREE.BufferGeometry[];
    crysGeoms: THREE.BufferGeometry[];
    objs: THREE.Object3D[];
    phase: number;
    speed: number;
  }> = [
    { rockGeoms: [], crysGeoms: [], objs: [], phase: 0.0, speed: 0.65 },
    { rockGeoms: [], crysGeoms: [], objs: [], phase: 2.1, speed: 0.85 },
    { rockGeoms: [], crysGeoms: [], objs: [], phase: 4.2, speed: 1.05 },
  ];
  animatedSpires.forEach((s, idx) => {
    const band = spireBands[idx % 3];
    band.objs.push(s.obj);
    s.obj.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      const g = child.geometry.clone();
      g.applyMatrix4(child.matrixWorld);
      if (child.material === crystalMat) band.crysGeoms.push(g);
      else band.rockGeoms.push(g);
    });
  });
  animatedSpires.length = 0;
  for (let b = 0; b < spireBands.length; b++) {
    const band = spireBands[b];
    for (const o of band.objs) o.parent?.remove(o);
    const bGroup = new THREE.Group();
    bGroup.name = `FloatingSpiresBand_${b}`;
    if (band.rockGeoms.length > 0) {
      const m = mergeGeometries(band.rockGeoms, false);
      band.rockGeoms.forEach((g) => g.dispose());
      if (m) {
        m.computeBoundingSphere();
        disposables.geoms.push(m);
        bGroup.add(new THREE.Mesh(m, solidMat));
      }
    }
    if (band.crysGeoms.length > 0) {
      const m = mergeGeometries(band.crysGeoms, false);
      band.crysGeoms.forEach((g) => g.dispose());
      if (m) {
        m.computeBoundingSphere();
        disposables.geoms.push(m);
        bGroup.add(new THREE.Mesh(m, crystalMat));
      }
    }
    group.add(bGroup);
    animatedSpires.push({ obj: bGroup, baseY: 0, phase: band.phase, speed: band.speed, spin: 0 });
  }

  // Run one initial tick so instanced matrices are placed before first render
  update(0);

  // Sample exact track spline frames for clean symmetrical Crystal Arch vista
  const archEntry = sampleTrackAt(0.546);
  const archMid = sampleTrackAt(0.584);

  // Hand-picked scenic camera anchor points derived from actual hero islands & track frames
  const anchors: ScenicAnchors = {
    sanctumPos: new THREE.Vector3(-55 * S, 78 * S, -62 * S),
    waterfallCamPos: new THREE.Vector3(78 * S, 38 * S, 62 * S),
    waterfallTarget: new THREE.Vector3(176 * S, 22 * S, -20 * S),
    overpassCamPos: new THREE.Vector3(148 * S, 52 * S, 54 * S),
    overpassTarget: new THREE.Vector3(22 * S, 20 * S, -18 * S),
    archCamPos: new THREE.Vector3(
      archEntry.position.x + archEntry.normal.x * 7.8,
      archEntry.position.y + archEntry.normal.y * 7.8,
      archEntry.position.z + archEntry.normal.z * 7.8
    ),
    archTarget: new THREE.Vector3(
      archMid.position.x + archMid.normal.x * 6.8,
      archMid.position.y + archMid.normal.y * 6.8,
      archMid.position.z + archMid.normal.z * 6.8
    ),
  };

  return {
    group,
    anchors,
    applyMood,
    update,
    dispose: () => {
      disposables.geoms.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
    },
  };
}
