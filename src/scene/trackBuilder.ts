import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  BOOST_PADS,
  sampleTrackArray,
  sampleTrackAt,
  TRACK_DECK_THICKNESS,
  TRACK_WIDTH,
  TrackFrame,
  WORLD_SCALE,
  getTrackMetadata,
} from './trackMath';
import { ProceduralTextureSet } from './textures';

export interface TrackBuildResult {
  group: THREE.Group;
  emissiveMaterials: (THREE.MeshLambertMaterial | THREE.MeshStandardMaterial)[];
  animatedCrystals: THREE.Object3D[];
  update: (time: number) => void;
  dispose: () => void;
}

/**
 * Creates a solid faceted hexagonal crystal shard geometry with optional vertical color gradient
 * (bottom tip darker/saturated -> bright luminous core/tip).
 */
function createCrystalShardGeometry(
  radius: number,
  height: number,
  baseHex: number,
  tipHex: number,
  inverted = false
): THREE.BufferGeometry {
  // Double-ended tapered hexagonal crystal (wider shoulder near base, sharp faceted tip)
  const raw = new THREE.CylinderGeometry(0.02, radius, height, 6, 1, false);
  if (inverted) {
    raw.rotateX(Math.PI);
  }
  const g = raw.toNonIndexed();
  raw.dispose();
  g.computeVertexNormals();

  const pos = g.getAttribute('position');
  const col = new Float32Array(pos.count * 3);
  const cBase = new THREE.Color(baseHex);
  const cTip = new THREE.Color(tipHex);
  const cTmp = new THREE.Color();
  const halfH = height * 0.5;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const t = inverted
      ? Math.max(0, Math.min(1, (halfH - y) / height))
      : Math.max(0, Math.min(1, (y + halfH) / height));
    cTmp.copy(cBase).lerp(cTip, Math.pow(t, 0.75));
    col[i * 3] = cTmp.r;
    col[i * 3 + 1] = cTmp.g;
    col[i * 3 + 2] = cTmp.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

/**
 * Assigns a uniform vertex color attribute to any BufferGeometry so varied faceted crystal
 * shards can share one glowing PBR material cleanly.
 */
function tintCrystalGeometry(geom: THREE.BufferGeometry, baseHex: number, tipHex: number): THREE.BufferGeometry {
  const g = geom.index ? geom.toNonIndexed() : geom.clone();
  g.computeBoundingBox();
  const bb = g.boundingBox!;
  const span = Math.max(0.001, bb.max.y - bb.min.y);
  const pos = g.getAttribute('position');
  const col = new Float32Array(pos.count * 3);
  const cBase = new THREE.Color(baseHex);
  const cTip = new THREE.Color(tipHex);
  const cTmp = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const t = Math.max(0, Math.min(1, (pos.getY(i) - bb.min.y) / span));
    cTmp.copy(cBase).lerp(cTip, t);
    col[i * 3] = cTmp.r;
    col[i * 3 + 1] = cTmp.g;
    col[i * 3 + 2] = cTmp.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

function frameToMatrix(frame: TrackFrame, out = new THREE.Matrix4()): THREE.Matrix4 {
  const right = new THREE.Vector3(frame.binormal.x, frame.binormal.y, frame.binormal.z);
  const up = new THREE.Vector3(frame.normal.x, frame.normal.y, frame.normal.z);
  // In right-handed coords, right x up = -tangent (since right = tangent x worldUp)
  const back = new THREE.Vector3(-frame.tangent.x, -frame.tangent.y, -frame.tangent.z);
  out.makeBasis(right, up, back);
  out.setPosition(frame.position.x, frame.position.y, frame.position.z);
  return out;
}

const BOOST_PAD_VERT = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const BOOST_PAD_FRAG = `
  uniform float uTime;
  uniform float uGlow;
  varying vec2 vUv;

  void main() {
    float distCenter = abs(vUv.x - 0.5) * 2.0; // 0 center .. 1 edges

    // Smooth anti-aliased forward-scrolling Mario Kart / Trackmania chevrons
    float scroll = fract(vUv.y * 3.8 - uTime * 3.0 + distCenter * 0.68);
    float chev = smoothstep(0.08, 0.17, scroll) * (1.0 - smoothstep(0.54, 0.64, scroll));
    float chevCore = smoothstep(0.22, 0.31, scroll) * (1.0 - smoothstep(0.42, 0.51, scroll));

    // Sleek glowing side border runners
    float border = smoothstep(0.81, 0.87, distCenter) * (1.0 - smoothstep(0.95, 1.0, distCenter));
    float innerMask = 1.0 - smoothstep(0.92, 1.0, distCenter);

    // Soft feathered entry/exit caps
    float endFade = smoothstep(0.0, 0.13, vUv.y) * smoothstep(1.0, 0.87, vUv.y);

    // Electric cyan -> solar gold -> hot white core palette
    vec3 baseCol = vec3(0.04, 0.24, 0.48);
    vec3 cyanCol = vec3(0.18, 0.94, 1.0);
    vec3 goldCol = vec3(1.0, 0.82, 0.26);
    float pulse = 0.88 + 0.12 * sin(uTime * 6.5 - vUv.y * 10.0);

    vec3 col = mix(baseCol, cyanCol, chev * 0.96);
    col = mix(col, goldCol, chevCore * 0.86);
    col = mix(col, vec3(0.97, 0.99, 1.0), border * 0.92 + chevCore * 0.38);
    col *= pulse * uGlow;

    float alpha = (0.38 * innerMask + chev * 0.62 * innerMask + border * 0.88) * endFade;
    if (alpha < 0.025) discard;
    gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.98));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/**
 * Creates a sleek faceted glowing crystal PBR material whose emissive radiance multiplies
 * by per-vertex color while still catching studio environment specular highlights.
 */
function createGlowingCrystalMaterial(initialIntensity: number): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.14,
    metalness: 0.14,
  });
  mat.userData.glowIntensity = { value: initialIntensity };
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uGlowIntensity = mat.userData.glowIntensity;
    shader.fragmentShader =
      'uniform float uGlowIntensity;\n' +
      shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        totalEmissiveRadiance += diffuseColor.rgb * uGlowIntensity;`
      );
  };
  return mat;
}

/**
 * Builds the 3.5 km floating voxel race track: road surface, structural girder underside,
 * raised stepped curbs & glowing guardrails, anchor pylons, start/finish citadel arch,
 * crystal tunnel section, trackside lanterns, and corner chevron billboards.
 */
export function buildRaceTrack(textures: ProceduralTextureSet): TrackBuildResult {
  const group = new THREE.Group();
  group.name = 'RaceTrack';

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const emissiveMaterials: (THREE.MeshLambertMaterial | THREE.MeshStandardMaterial)[] = [];
  const animatedCrystals: THREE.Object3D[] = [];

  const meta = getTrackMetadata();
  const SEGMENTS = 1080;
  const CROSS_SEGS = 14;
  const frames = sampleTrackArray(SEGMENTS);
  const halfW = TRACK_WIDTH * 0.5;
  const uvTileLength = 26; // meters per texture tile
  const totalV = meta.totalLengthMeters / uvTileLength;

  // Subtle parabolic road crown (+0.075m at center) for sleek grazing specular highlights
  const CROWN_HEIGHT = 0.075;
  const roadCrownAtOffset = (offset: number): number => {
    const norm = Math.max(-1, Math.min(1, offset / halfW));
    return CROWN_HEIGHT * (1 - norm * norm);
  };

  // --- 1. Mid-Poly Crowned PBR Road Surface Ribbon ---
  const roadPos: number[] = [];
  const roadNorm: number[] = [];
  const roadUV: number[] = [];
  const roadIdx: number[] = [];
  const cols = CROSS_SEGS + 1;

  for (let i = 0; i <= SEGMENTS; i++) {
    const f = frames[i % SEGMENTS];
    const v = (i / SEGMENTS) * totalV;

    for (let c = 0; c <= CROSS_SEGS; c++) {
      const u = c / CROSS_SEGS;
      const offset = (u - 0.5) * TRACK_WIDTH;
      const crownY = roadCrownAtOffset(offset);
      roadPos.push(
        f.position.x + f.binormal.x * offset + f.normal.x * crownY,
        f.position.y + f.binormal.y * offset + f.normal.y * crownY,
        f.position.z + f.binormal.z * offset + f.normal.z * crownY
      );
      // Slight lateral tilt matching the crown derivative d(crownY)/d(offset) = -2*H*offset/halfW^2
      const slope = (-2 * CROWN_HEIGHT * offset) / (halfW * halfW);
      const nx = f.normal.x - f.binormal.x * slope;
      const ny = f.normal.y - f.binormal.y * slope;
      const nz = f.normal.z - f.binormal.z * slope;
      const invL = 1 / Math.hypot(nx, ny, nz);
      roadNorm.push(nx * invL, ny * invL, nz * invL);
      roadUV.push(u, v);
    }

    if (i < SEGMENTS) {
      const rowA = i * cols;
      const rowB = (i + 1) * cols;
      for (let c = 0; c < CROSS_SEGS; c++) {
        const a = rowA + c;
        const b = rowA + c + 1;
        const d0 = rowB + c;
        const d1 = rowB + c + 1;
        // Right-handed outward (+normal): (b - a) x (d0 - a) = binormal x tangent = +normal!
        roadIdx.push(a, b, d0);
        roadIdx.push(b, d1, d0);
      }
    }
  }

  const roadGeom = new THREE.BufferGeometry();
  roadGeom.setAttribute('position', new THREE.Float32BufferAttribute(roadPos, 3));
  roadGeom.setAttribute('normal', new THREE.Float32BufferAttribute(roadNorm, 3));
  roadGeom.setAttribute('uv', new THREE.Float32BufferAttribute(roadUV, 2));
  roadGeom.setIndex(roadIdx);
  roadGeom.computeTangents();
  geometries.push(roadGeom);

  const roadMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    map: textures.roadAlbedo,
    roughnessMap: textures.roadRoughness,
    roughness: 1.0,
    metalness: 0.08,
    normalMap: textures.roadNormal,
    normalScale: new THREE.Vector2(0.75, 0.75),
    clearcoat: 0.16,
    clearcoatRoughness: 0.48,
    emissive: 0xffffff,
    emissiveMap: textures.roadEmissive,
    emissiveIntensity: 0.92,
  });
  roadMat.userData.isRoadEmissive = true;
  materials.push(roadMat);
  emissiveMaterials.push(roadMat);

  const roadMesh = new THREE.Mesh(roadGeom, roadMat);
  roadMesh.name = 'TrackRoadSurface';
  roadMesh.receiveShadow = true;
  group.add(roadMesh);

  // --- 2. Sculpted Multi-Facet Mid-Poly Viaduct Deck Underside & Coping Shoulders ---
  const underWTop = halfW + 1.55;
  const sidePos: number[] = [];
  const sideUV: number[] = [];
  const sideIdx: number[] = [];

  // Outward-facing strip helper (unshared verts between bevel segments for crisp sculpted mid-poly creases)
  const addQuadStrip = (
    samplePair: (f: TrackFrame) => [THREE.Vector3, THREE.Vector3],
    u0: number,
    u1: number,
    flipWinding: boolean
  ) => {
    const startVert = sidePos.length / 3;
    for (let i = 0; i <= SEGMENTS; i++) {
      const f = frames[i % SEGMENTS];
      const [a, b] = samplePair(f);
      sidePos.push(a.x, a.y, a.z, b.x, b.y, b.z);
      const v = (i / SEGMENTS) * (meta.totalLengthMeters / 22);
      sideUV.push(u0, v, u1, v);
      if (i < SEGMENTS) {
        const i0 = startVert + i * 2;
        const i1 = i0 + 1;
        const i2 = i0 + 2;
        const i3 = i0 + 3;
        if (flipWinding) {
          sideIdx.push(i0, i2, i1, i1, i2, i3);
        } else {
          sideIdx.push(i0, i1, i2, i1, i3, i2);
        }
      }
    }
  };

  const makePt = (f: TrackFrame, right: number, up: number) =>
    new THREE.Vector3(
      f.position.x + f.binormal.x * right + f.normal.x * up,
      f.position.y + f.binormal.y * right + f.normal.y * up,
      f.position.z + f.binormal.z * right + f.normal.z * up
    );

  // Mathematically verified outward winding for every chamfered profile segment
  // Left side (coping -> outer lip -> recessed fascia -> aero fairing -> keel spine)
  addQuadStrip((f) => [makePt(f, -halfW, -0.02), makePt(f, -halfW - 0.42, 0.56)], 0.02, 0.08, true);
  addQuadStrip((f) => [makePt(f, -underWTop, 0.48), makePt(f, -halfW - 0.42, 0.56)], 0.14, 0.04, false);
  addQuadStrip((f) => [makePt(f, -underWTop - 0.18, 0.18), makePt(f, -underWTop, 0.48)], 0.18, 0.12, false);
  addQuadStrip((f) => [makePt(f, -halfW - 1.05, -1.55), makePt(f, -underWTop - 0.18, 0.18)], 0.36, 0.16, false);
  addQuadStrip((f) => [makePt(f, -(halfW - 2.4), -3.85), makePt(f, -halfW - 1.05, -1.55)], 0.72, 0.36, false);
  addQuadStrip((f) => [makePt(f, -2.8, -4.72), makePt(f, -(halfW - 2.4), -3.85)], 0.92, 0.72, false);

  // Flat central structural keel belly
  addQuadStrip((f) => [makePt(f, -2.8, -4.72), makePt(f, 2.8, -4.72)], 0.88, 0.98, true);

  // Right side (mirror symmetric with exact outward winding)
  addQuadStrip((f) => [makePt(f, 2.8, -4.72), makePt(f, halfW - 2.4, -3.85)], 0.92, 0.72, true);
  addQuadStrip((f) => [makePt(f, halfW - 2.4, -3.85), makePt(f, halfW + 1.05, -1.55)], 0.72, 0.36, true);
  addQuadStrip((f) => [makePt(f, halfW + 1.05, -1.55), makePt(f, underWTop + 0.18, 0.18)], 0.36, 0.16, true);
  addQuadStrip((f) => [makePt(f, underWTop + 0.18, 0.18), makePt(f, underWTop, 0.48)], 0.18, 0.12, true);
  addQuadStrip((f) => [makePt(f, halfW + 0.42, 0.56), makePt(f, underWTop, 0.48)], 0.04, 0.14, false);
  addQuadStrip((f) => [makePt(f, halfW, -0.02), makePt(f, halfW + 0.42, 0.56)], 0.02, 0.08, false);

  const deckGeom = new THREE.BufferGeometry();
  deckGeom.setAttribute('position', new THREE.Float32BufferAttribute(sidePos, 3));
  deckGeom.setAttribute('uv', new THREE.Float32BufferAttribute(sideUV, 2));
  deckGeom.setIndex(sideIdx);
  deckGeom.computeVertexNormals();
  geometries.push(deckGeom);

  const deckMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.deckSideAlbedo,
    roughnessMap: textures.deckSideRoughness,
    roughness: 1.0,
    metalness: 0.36,
    emissive: 0xffffff,
    emissiveMap: textures.deckSideEmissive,
    emissiveIntensity: 0.78,
  });
  deckMat.userData.isRoadEmissive = true;
  materials.push(deckMat);
  emissiveMaterials.push(deckMat);

  const deckMesh = new THREE.Mesh(deckGeom, deckMat);
  deckMesh.name = 'TrackDeckBody';
  deckMesh.receiveShadow = true;
  group.add(deckMesh);

  // --- 3. Smooth Extruded Tubular Glowing Energy Guardrails + Brushed Metallic Bumper Beam ---
  const railTimeUniform = { value: 0 };
  const cyanRailMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.22,
    metalness: 0.15,
  });
  cyanRailMat.userData.glowIntensity = { value: 0.9 };
  cyanRailMat.onBeforeCompile = (shader) => {
    shader.uniforms.uGlowIntensity = cyanRailMat.userData.glowIntensity;
    shader.uniforms.uTime = railTimeUniform;
    shader.vertexShader =
      'varying float vRailDist;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vRailDist = uv.y;`
      );
    shader.fragmentShader =
      'uniform float uGlowIntensity;\nuniform float uTime;\nvarying float vRailDist;\n' +
      shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        float railWave = pow(0.5 + 0.5 * sin(vRailDist * 0.42 - uTime * 6.5), 4.0);
        float railPulse = 0.62 + 0.95 * railWave;
        totalEmissiveRadiance += diffuseColor.rgb * uGlowIntensity * railPulse;`
      );
  };
  materials.push(cyanRailMat);
  emissiveMaterials.push(cyanRailMat);

  const metalTrimMat = new THREE.MeshStandardMaterial({
    color: 0xb9c7dc,
    metalness: 0.72,
    roughness: 0.28,
  });
  materials.push(metalTrimMat);

  const darkAeroMat = new THREE.MeshStandardMaterial({
    color: 0x2c364d,
    metalness: 0.62,
    roughness: 0.36,
  });
  materials.push(darkAeroMat);

  const amberRailMat = new THREE.MeshStandardMaterial({
    color: 0xfbbf24,
    emissive: 0xf59e0b,
    emissiveIntensity: 1.2,
    roughness: 0.22,
    metalness: 0.1,
  });
  materials.push(amberRailMat);
  emissiveMaterials.push(amberRailMat);

  // Build smooth continuous closed tubular rail ribbons along spline
  const buildSmoothTubeStrip = (
    cx: number,
    cy: number,
    radiusX: number,
    radiusY: number,
    radialSegs: number,
    colorFn?: (f: TrackFrame) => THREE.Color
  ): THREE.BufferGeometry => {
    const pos: number[] = [];
    const norm: number[] = [];
    const uv: number[] = [];
    const col: number[] = [];
    const idx: number[] = [];
    const ringCols = radialSegs + 1;

    for (let i = 0; i <= SEGMENTS; i++) {
      const f = frames[i % SEGMENTS];
      const dist = (i / SEGMENTS) * meta.totalLengthMeters;
      const c = colorFn ? colorFn(f) : null;

      for (let r = 0; r <= radialSegs; r++) {
        const theta = (r / radialSegs) * Math.PI * 2;
        const ct = Math.cos(theta);
        const st = Math.sin(theta);
        const ox = cx + ct * radiusX;
        const oy = cy + st * radiusY;
        pos.push(
          f.position.x + f.binormal.x * ox + f.normal.x * oy,
          f.position.y + f.binormal.y * ox + f.normal.y * oy,
          f.position.z + f.binormal.z * ox + f.normal.z * oy
        );
        // Smooth radial normal for sleek specular highlights along curves
        const nx = f.binormal.x * (ct / radiusX) + f.normal.x * (st / radiusY);
        const ny = f.binormal.y * (ct / radiusX) + f.normal.y * (st / radiusY);
        const nz = f.binormal.z * (ct / radiusX) + f.normal.z * (st / radiusY);
        const invL = 1 / Math.hypot(nx, ny, nz);
        norm.push(nx * invL, ny * invL, nz * invL);
        uv.push(r / radialSegs, dist);
        if (c) col.push(c.r, c.g, c.b);
      }

      if (i < SEGMENTS) {
        const rowA = i * ringCols;
        const rowB = (i + 1) * ringCols;
        for (let r = 0; r < radialSegs; r++) {
          const i0 = rowA + r;
          const i1 = i0 + 1;
          const i2 = rowB + r;
          const i3 = i2 + 1;
          // Outward winding around tube: (i1 - i0) follows CCW theta -> flip for outward normal
          idx.push(i0, i2, i1, i1, i2, i3);
        }
      }
    }

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    if (colorFn) g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx);
    return g;
  };

  const railColCyan = new THREE.Color(0x38e8ff);
  const railColCoral = new THREE.Color(0xff7b54);
  const railColorFn = (f: TrackFrame) =>
    Math.abs(f.curvature) > 0.014 / WORLD_SCALE ? railColCoral : railColCyan;

  const energyRailGeoms: THREE.BufferGeometry[] = [];
  const bumperRailGeoms: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    // Upper glowing rounded energy tube
    energyRailGeoms.push(
      buildSmoothTubeStrip(side * (halfW + 1.05), 1.24, 0.22, 0.22, 8, railColorFn)
    );
    // Lower brushed anodized metallic safety bumper rail
    bumperRailGeoms.push(
      buildSmoothTubeStrip(side * (halfW + 0.92), 0.78, 0.26, 0.14, 6)
    );
  }
  // Central sleek under-deck glowing spine keel strip (visible from below & overview)
  energyRailGeoms.push(
    buildSmoothTubeStrip(0, -4.76, 0.42, 0.16, 6, () => railColCyan)
  );

  const mergedEnergyRails = mergeGeometries(energyRailGeoms, false);
  energyRailGeoms.forEach((g) => g.dispose());
  if (mergedEnergyRails) {
    mergedEnergyRails.computeBoundingSphere();
    geometries.push(mergedEnergyRails);
    const railsMesh = new THREE.Mesh(mergedEnergyRails, cyanRailMat);
    railsMesh.name = 'TrackGuardrailEnergy';
    group.add(railsMesh);
  }

  const mergedBumperRails = mergeGeometries(bumperRailGeoms, false);
  bumperRailGeoms.forEach((g) => g.dispose());
  if (mergedBumperRails) {
    mergedBumperRails.computeBoundingSphere();
    geometries.push(mergedBumperRails);
    const bumperMesh = new THREE.Mesh(mergedBumperRails, metalTrimMat);
    bumperMesh.name = 'TrackGuardrailMetal';
    group.add(bumperMesh);
  }

  // Helper used by corner curbs below
  const addColoredQuadStrip = (
    posOut: number[],
    colOut: number[],
    idxOut: number[],
    samplePair: (f: TrackFrame) => [THREE.Vector3, THREE.Vector3],
    colorAt: (f: TrackFrame, i: number) => THREE.Color,
    flipWinding: boolean,
    predicate?: (f: TrackFrame) => boolean
  ) => {
    const startVert = posOut.length / 3;
    for (let i = 0; i <= SEGMENTS; i++) {
      const f = frames[i % SEGMENTS];
      const [a, b] = samplePair(f);
      posOut.push(a.x, a.y, a.z, b.x, b.y, b.z);
      const col = colorAt(f, i);
      colOut.push(col.r, col.g, col.b, col.r, col.g, col.b);
      if (i < SEGMENTS && (!predicate || predicate(f))) {
        const i0 = startVert + i * 2;
        const i1 = i0 + 1;
        const i2 = i0 + 2;
        const i3 = i0 + 3;
        if (flipWinding) {
          idxOut.push(i0, i2, i1, i1, i2, i3);
        } else {
          idxOut.push(i0, i1, i2, i1, i3, i2);
        }
      }
    }
  };

  // --- 4. Sculpted Mid-Poly Barrier Stanchions, Tapered Viaduct Cradle Ribs & Curved Lamp Masts ---
  // Swept-back beveled aero barrier fin
  const stanchionShape = new THREE.Shape();
  stanchionShape.moveTo(-0.34, 0.0);
  stanchionShape.lineTo(0.34, 0.0);
  stanchionShape.lineTo(0.24, 1.05);
  stanchionShape.lineTo(0.14, 1.54);
  stanchionShape.lineTo(-0.24, 1.54);
  stanchionShape.lineTo(-0.38, 0.65);
  stanchionShape.closePath();
  const postGeom = new THREE.ExtrudeGeometry(stanchionShape, {
    depth: 0.42,
    bevelEnabled: true,
    bevelThickness: 0.06,
    bevelSize: 0.05,
    bevelSegments: 2,
  });
  postGeom.translate(0, 0, -0.21);
  postGeom.rotateY(Math.PI * 0.5);
  geometries.push(postGeom);

  // Sculpted underside curved viaduct structural rib visibly cradling the outer deck hull
  const ribShape = new THREE.Shape();
  ribShape.moveTo(-halfW - 1.65, -0.35);
  ribShape.lineTo(-halfW - 1.32, -1.62);
  ribShape.lineTo(-halfW + 2.1, -4.18);
  ribShape.lineTo(-2.95, -5.08);
  ribShape.lineTo(2.95, -5.08);
  ribShape.lineTo(halfW - 2.1, -4.18);
  ribShape.lineTo(halfW + 1.32, -1.62);
  ribShape.lineTo(halfW + 1.65, -0.35);
  ribShape.lineTo(halfW + 0.65, -0.15);
  ribShape.lineTo(halfW - 2.3, -3.45);
  ribShape.lineTo(-halfW + 2.3, -3.45);
  ribShape.lineTo(-halfW - 0.65, -0.15);
  ribShape.closePath();
  const ribGeom = new THREE.ExtrudeGeometry(ribShape, {
    depth: 1.05,
    bevelEnabled: true,
    bevelThickness: 0.14,
    bevelSize: 0.1,
    bevelSegments: 2,
  });
  ribGeom.translate(0, 0, -0.525);
  geometries.push(ribGeom);

  // Sleek curved overhanging lamp mast (curving inward toward track edge)
  const mastCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0.18, 2.8, 0),
    new THREE.Vector3(0.05, 5.1, 0),
    new THREE.Vector3(-0.75, 6.25, 0),
    new THREE.Vector3(-1.75, 6.65, 0),
  ]);
  const lampMastGeom = new THREE.TubeGeometry(mastCurve, 14, 0.24, 8, false);
  const lampHoodGeom = new THREE.CapsuleGeometry(0.42, 1.35, 6, 10);
  lampHoodGeom.rotateZ(Math.PI * 0.5);
  lampHoodGeom.scale(1, 0.52, 0.9);
  const lanternTopGeom = new THREE.CapsuleGeometry(0.32, 1.15, 6, 10);
  lanternTopGeom.rotateZ(Math.PI * 0.5);
  lanternTopGeom.scale(1, 0.36, 0.72);
  geometries.push(lampMastGeom, lampHoodGeom, lanternTopGeom);

  const postStride = 6;
  const postCount = Math.ceil(SEGMENTS / postStride) * 2;
  const postsMesh = new THREE.InstancedMesh(postGeom, darkAeroMat, postCount);

  const ribStride = 12;
  const ribCount = Math.ceil(SEGMENTS / ribStride);
  const ribsMesh = new THREE.InstancedMesh(ribGeom, darkAeroMat, ribCount);

  const lampStride = 26;
  const lampCount = Math.ceil(SEGMENTS / lampStride) * 2;
  const lampPostsMesh = new THREE.InstancedMesh(lampMastGeom, metalTrimMat, lampCount);
  const lampHoodsMesh = new THREE.InstancedMesh(lampHoodGeom, darkAeroMat, lampCount);
  const lampHeadsMesh = new THREE.InstancedMesh(lanternTopGeom, amberRailMat, lampCount);

  const railMat4 = new THREE.Matrix4();
  const railScale = new THREE.Vector3();
  const railQuat = new THREE.Quaternion();
  const flipYQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
  const leftLampQuat = new THREE.Quaternion();
  const railPos = new THREE.Vector3();
  const rightV = new THREE.Vector3();
  const upV = new THREE.Vector3();
  const fwdV = new THREE.Vector3();
  const basisM = new THREE.Matrix4();
  const sideTint = new THREE.Color();

  let pi = 0;
  let ri = 0;
  let li = 0;
  for (let i = 0; i < SEGMENTS; i++) {
    const f = frames[i];
    rightV.set(f.binormal.x, f.binormal.y, f.binormal.z);
    upV.set(f.normal.x, f.normal.y, f.normal.z);
    fwdV.set(-f.tangent.x, -f.tangent.y, -f.tangent.z);
    basisM.makeBasis(rightV, upV, fwdV);
    railQuat.setFromRotationMatrix(basisM);

    if (i % postStride === 0 && pi + 1 < postCount) {
      for (const side of [-1, 1]) {
        railPos.set(
          f.position.x + f.binormal.x * side * (halfW + 1.05) + f.normal.x * 0.46,
          f.position.y + f.binormal.y * side * (halfW + 1.05) + f.normal.y * 0.46,
          f.position.z + f.binormal.z * side * (halfW + 1.05) + f.normal.z * 0.46
        );
        railScale.set(1, 1, 1);
        railMat4.compose(railPos, railQuat, railScale);
        postsMesh.setMatrixAt(pi++, railMat4);
      }
    }

    if (i % ribStride === 0 && ri < ribCount) {
      railPos.set(f.position.x, f.position.y, f.position.z);
      railScale.set(1, 1, 1);
      railMat4.compose(railPos, railQuat, railScale);
      ribsMesh.setMatrixAt(ri++, railMat4);
    }

    // Keep trackside lamp masts clear of the Crystal Tunnel Arches (0.555..0.685)
    if (i % lampStride === 0 && li + 1 < lampCount && !(f.t > 0.555 && f.t < 0.685)) {
      sideTint.setHex(i % (lampStride * 2) === 0 ? 0x38e8ff : 0xfbbf24);
      for (const side of [-1, 1]) {
        const ox = side * (underWTop - 0.1);
        railPos.set(
          f.position.x + f.binormal.x * ox + f.normal.x * 0.42,
          f.position.y + f.binormal.y * ox + f.normal.y * 0.42,
          f.position.z + f.binormal.z * ox + f.normal.z * 0.42
        );
        railScale.set(1, 1, 1);
        if (side < 0) {
          leftLampQuat.copy(railQuat).multiply(flipYQuat);
          railMat4.compose(railPos, leftLampQuat, railScale);
        } else {
          railMat4.compose(railPos, railQuat, railScale);
        }
        lampPostsMesh.setMatrixAt(li, railMat4);

        const podX = side * (underWTop - 1.95);
        railPos.set(
          f.position.x + f.binormal.x * podX + f.normal.x * 7.18,
          f.position.y + f.binormal.y * podX + f.normal.y * 7.18,
          f.position.z + f.binormal.z * podX + f.normal.z * 7.18
        );
        railMat4.compose(railPos, railQuat, railScale);
        lampHoodsMesh.setMatrixAt(li, railMat4);

        railPos.set(
          f.position.x + f.binormal.x * podX + f.normal.x * 7.0,
          f.position.y + f.binormal.y * podX + f.normal.y * 7.0,
          f.position.z + f.binormal.z * podX + f.normal.z * 7.0
        );
        railMat4.compose(railPos, railQuat, railScale);
        lampHeadsMesh.setMatrixAt(li, railMat4);
        lampHeadsMesh.setColorAt(li, sideTint);
        li++;
      }
    }
  }
  postsMesh.count = pi;
  ribsMesh.count = ri;
  lampPostsMesh.count = li;
  lampHoodsMesh.count = li;
  lampHeadsMesh.count = li;
  postsMesh.instanceMatrix.needsUpdate = true;
  ribsMesh.instanceMatrix.needsUpdate = true;
  lampPostsMesh.instanceMatrix.needsUpdate = true;
  lampHoodsMesh.instanceMatrix.needsUpdate = true;
  lampHeadsMesh.instanceMatrix.needsUpdate = true;
  if (lampHeadsMesh.instanceColor) lampHeadsMesh.instanceColor.needsUpdate = true;
  postsMesh.computeBoundingSphere();
  ribsMesh.computeBoundingSphere();
  lampPostsMesh.computeBoundingSphere();
  lampHoodsMesh.computeBoundingSphere();
  lampHeadsMesh.computeBoundingSphere();
  group.add(postsMesh, ribsMesh, lampPostsMesh, lampHoodsMesh, lampHeadsMesh);

  // --- 5. Start / Finish Line Road Decal (curved flush onto the spline to eliminate clipping/Z-fighting) ---
  const startFrame = sampleTrackAt(0.04);
  const startMat = new THREE.MeshBasicMaterial({
    map: textures.startGridDecal,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  materials.push(startMat);
  const dSegL = 12;
  const dSegW = CROSS_SEGS;
  const decalPos: number[] = [];
  const decalUV: number[] = [];
  const decalIdx: number[] = [];
  const decalSpanT = 26 / meta.totalLengthMeters;
  for (let i = 0; i <= dSegL; i++) {
    const v = i / dSegL;
    const f = sampleTrackAt(0.04 + (v - 0.5) * decalSpanT);
    for (let c = 0; c <= dSegW; c++) {
      const u = c / dSegW;
      const ox = (u - 0.5) * TRACK_WIDTH;
      const oy = roadCrownAtOffset(ox) + 0.08;
      decalPos.push(
        f.position.x + f.binormal.x * ox + f.normal.x * oy,
        f.position.y + f.binormal.y * ox + f.normal.y * oy,
        f.position.z + f.binormal.z * ox + f.normal.z * oy
      );
      decalUV.push(u, v);
    }
    if (i < dSegL) {
      const rowA = i * (dSegW + 1);
      const rowB = (i + 1) * (dSegW + 1);
      for (let c = 0; c < dSegW; c++) {
        decalIdx.push(rowA + c, rowA + c + 1, rowB + c, rowA + c + 1, rowB + c + 1, rowB + c);
      }
    }
  }
  const decalGeom = new THREE.BufferGeometry();
  decalGeom.setAttribute('position', new THREE.Float32BufferAttribute(decalPos, 3));
  decalGeom.setAttribute('uv', new THREE.Float32BufferAttribute(decalUV, 2));
  decalGeom.setIndex(decalIdx);
  geometries.push(decalGeom);
  const decalMesh = new THREE.Mesh(decalGeom, startMat);
  decalMesh.renderOrder = 2;
  group.add(decalMesh);

  // Shared mid-poly architectural landmark PBR materials
  const landmarkStoneMat = new THREE.MeshStandardMaterial({
    color: 0x3b4968,
    roughness: 0.52,
    metalness: 0.22,
  });
  const landmarkSeatMat = new THREE.MeshStandardMaterial({
    color: 0x5c7096,
    roughness: 0.44,
    metalness: 0.1,
  });
  const crystalGlowMat = createGlowingCrystalMaterial(0.88);
  materials.push(landmarkStoneMat, landmarkSeatMat, crystalGlowMat);
  emissiveMaterials.push(crystalGlowMat);

  const solidCyanMat = new THREE.MeshStandardMaterial({
    color: 0x38e8ff,
    emissive: 0x22d3ee,
    emissiveIntensity: 1.05,
    roughness: 0.2,
    metalness: 0.12,
  });
  const solidRoseMat = new THREE.MeshStandardMaterial({
    color: 0xfb7185,
    emissive: 0xf43f5e,
    emissiveIntensity: 1.05,
    roughness: 0.2,
    metalness: 0.12,
  });
  materials.push(solidCyanMat, solidRoseMat);
  emissiveMaterials.push(solidCyanMat, solidRoseMat);

  // --- 6. Sculpted Mid-Poly Start / Finish Citadel Gate ---
  const archGroup = new THREE.Group();

  // Reusable tower pedestal, upper wing pylon, buttress fin, and collar band geometries
  const gateBaseGeom = new THREE.CylinderGeometry(2.65, 3.65, 8.6, 6);
  const gateKeelGeom = new THREE.CylinderGeometry(3.45, 0.72, 7.6, 6);
  const towerShape = new THREE.Shape();
  towerShape.moveTo(-2.35, 0);
  towerShape.lineTo(2.35, 0);
  towerShape.lineTo(1.72, 22.8);
  towerShape.lineTo(0.85, 25.0);
  towerShape.lineTo(-1.15, 25.0);
  towerShape.lineTo(-1.95, 21.8);
  towerShape.closePath();
  const towerGeom = new THREE.ExtrudeGeometry(towerShape, {
    depth: 3.4,
    bevelEnabled: true,
    bevelThickness: 0.35,
    bevelSize: 0.28,
    bevelSegments: 2,
  });
  towerGeom.translate(0, 0, -1.7);

  const wingFinShape = new THREE.Shape();
  wingFinShape.moveTo(0, 0.6);
  wingFinShape.lineTo(5.8, 3.8);
  wingFinShape.lineTo(6.4, 5.2);
  wingFinShape.lineTo(3.2, 13.8);
  wingFinShape.lineTo(0, 17.6);
  wingFinShape.closePath();
  const wingFinGeom = new THREE.ExtrudeGeometry(wingFinShape, {
    depth: 1.0,
    bevelEnabled: true,
    bevelThickness: 0.16,
    bevelSize: 0.14,
    bevelSegments: 2,
  });
  wingFinGeom.translate(0, 0, -0.5);

  const collarGeom = new THREE.CylinderGeometry(2.75, 2.75, 0.85, 6);
  const collarTallGeom = new THREE.CylinderGeometry(2.1, 2.1, 0.75, 6);
  const veinGeom = new THREE.CapsuleGeometry(0.24, 15.6, 5, 8);
  const towerAnchorCrysGeom = createCrystalShardGeometry(1.55, 6.4, 0x0891b2, 0xa5f3fc, true);
  geometries.push(
    gateBaseGeom,
    gateKeelGeom,
    towerGeom,
    wingFinGeom,
    collarGeom,
    collarTallGeom,
    veinGeom,
    towerAnchorCrysGeom
  );

  for (const side of [-1, 1]) {
    const pGroup = new THREE.Group();
    const accentMat = side < 0 ? solidCyanMat : solidRoseMat;
    const baseHex = side < 0 ? 0x0891b2 : 0xbe123c;
    const tipHex = side < 0 ? 0x67e8f9 : 0xfda4af;

    const base = new THREE.Mesh(gateBaseGeom, landmarkStoneMat);
    base.position.set(0, -1.8, 0);
    const keel = new THREE.Mesh(gateKeelGeom, darkAeroMat);
    keel.position.set(0, -9.8, 0);
    const anchorCrys = new THREE.Mesh(towerAnchorCrysGeom, crystalGlowMat);
    anchorCrys.position.set(0, -16.6, 0);

    const tower = new THREE.Mesh(towerGeom, landmarkStoneMat);
    tower.position.set(0, 2.2, 0);
    tower.castShadow = true;

    const fin = new THREE.Mesh(wingFinGeom, darkAeroMat);
    fin.position.set(1.6, 2.0, 0);

    const cLow = new THREE.Mesh(collarGeom, metalTrimMat);
    cLow.position.set(0, 2.4, 0);
    const cMid = new THREE.Mesh(collarTallGeom, metalTrimMat);
    cMid.position.set(0, 15.8, 0);
    const cTop = new THREE.Mesh(collarTallGeom, metalTrimMat);
    cTop.position.set(0, 25.0, 0);
    cTop.scale.set(0.84, 1, 0.84);

    // Glowing vertical energy veins facing track center and front/back
    const vIn = new THREE.Mesh(veinGeom, accentMat);
    vIn.position.set(-1.95, 13.0, 0);
    const vFront = new THREE.Mesh(veinGeom, accentMat);
    vFront.position.set(0, 13.0, 2.08);
    vFront.scale.set(0.75, 0.9, 0.75);
    const vBack = new THREE.Mesh(veinGeom, accentMat);
    vBack.position.set(0, 13.0, -2.08);
    vBack.scale.set(0.75, 0.9, 0.75);

    // Faceted crown crystal finial cluster atop each tower
    const cMainG = createCrystalShardGeometry(1.15, 6.2, baseHex, tipHex, false);
    const cSideG = createCrystalShardGeometry(0.68, 3.8, baseHex, 0xfef3c7, false);
    geometries.push(cMainG, cSideG);
    const cMain = new THREE.Mesh(cMainG, crystalGlowMat);
    cMain.position.set(0, 28.6, 0);
    const cL = new THREE.Mesh(cSideG, crystalGlowMat);
    cL.position.set(-1.05, 27.1, 0.35);
    cL.rotation.z = 0.28;
    const cR = new THREE.Mesh(cSideG, crystalGlowMat);
    cR.position.set(1.05, 27.1, -0.35);
    cR.rotation.z = -0.28;

    pGroup.add(base, keel, anchorCrys, tower, fin, cLow, cMid, cTop, vIn, vFront, vBack, cMain, cL, cR);
    pGroup.position.set(side * 15.2, 0, 0);
    if (side < 0) {
      pGroup.rotation.y = Math.PI; // positive-determinant mirror toward track center
    }
    archGroup.add(pGroup);
  }

  // Swept curved overhead arch gantry spanning between the twin towers
  const gantryOuterR = 16.2;
  const gantryInnerR = 13.6;
  const gantryBaseY = 16.0;
  const gantryShape = new THREE.Shape();
  const gSteps = 28;
  for (let i = 0; i <= gSteps; i++) {
    const a = (i / gSteps) * Math.PI;
    const x = Math.cos(a) * gantryOuterR;
    const y = gantryBaseY + Math.sin(a) * 3.8;
    if (i === 0) gantryShape.moveTo(x, y);
    else gantryShape.lineTo(x, y);
  }
  for (let i = gSteps; i >= 0; i--) {
    const a = (i / gSteps) * Math.PI;
    const x = Math.cos(a) * gantryInnerR;
    const y = gantryBaseY - 1.2 + Math.sin(a) * 3.0;
    gantryShape.lineTo(x, y);
  }
  gantryShape.closePath();
  const gantryGeom = new THREE.ExtrudeGeometry(gantryShape, {
    depth: 4.4,
    bevelEnabled: true,
    bevelThickness: 0.28,
    bevelSize: 0.22,
    bevelSegments: 2,
  });
  gantryGeom.translate(0, 0, -2.2);
  geometries.push(gantryGeom);
  const gantryMesh = new THREE.Mesh(gantryGeom, landmarkStoneMat);
  gantryMesh.castShadow = true;
  archGroup.add(gantryMesh);

  // Horizontal brushed titanium trim rails framing the illuminated start gantry
  const railBeamGeom = new THREE.BoxGeometry(28.4, 0.52, 5.15);
  geometries.push(railBeamGeom);
  const botTrim = new THREE.Mesh(railBeamGeom, metalTrimMat);
  botTrim.position.set(0, 15.02, 0);
  const topTrim = new THREE.Mesh(railBeamGeom, metalTrimMat);
  topTrim.position.set(0, 20.1, 0);
  topTrim.scale.set(0.82, 1, 0.96);
  archGroup.add(botTrim, topTrim);

  // Glowing soffit light pods lining the underside of the overhead span
  const soffitPodGeom = new THREE.CapsuleGeometry(0.45, 1.35, 5, 8);
  soffitPodGeom.rotateZ(Math.PI * 0.5);
  soffitPodGeom.scale(1, 0.45, 0.72);
  geometries.push(soffitPodGeom);
  for (let k = -3; k <= 3; k++) {
    const pod = new THREE.Mesh(soffitPodGeom, k % 2 === 0 ? solidCyanMat : amberRailMat);
    pod.position.set(k * 3.5, 14.72, 0);
    archGroup.add(pod);
  }

  // Central spire crest cradling a glowing diamond octahedron beacon
  const crestMastGeom = new THREE.CylinderGeometry(0.45, 2.25, 6.2, 6);
  const beaconRaw = new THREE.OctahedronGeometry(2.15, 0);
  const beaconGeom = tintCrystalGeometry(beaconRaw, 0xf59e0b, 0xfef08a);
  beaconRaw.dispose();
  const beaconRingGeom = new THREE.TorusGeometry(2.9, 0.22, 8, 24);
  geometries.push(crestMastGeom, beaconGeom, beaconRingGeom);
  const crestMast = new THREE.Mesh(crestMastGeom, darkAeroMat);
  crestMast.position.set(0, 22.4, 0);
  const beaconMesh = new THREE.Mesh(beaconGeom, crystalGlowMat);
  beaconMesh.position.set(0, 28.0, 0);
  beaconMesh.scale.set(0.88, 1.35, 0.88);
  const beaconRing = new THREE.Mesh(beaconRingGeom, metalTrimMat);
  beaconRing.position.set(0, 28.0, 0);
  beaconRing.rotation.x = Math.PI * 0.5;
  archGroup.add(crestMast, beaconMesh, beaconRing);

  // Crisp Checkered Racing Banner mounted front & back with titanium frames
  const bannerGeom = new THREE.PlaneGeometry(TRACK_WIDTH + 3.2, 4.4);
  const bannerBackGeom = new THREE.BoxGeometry(TRACK_WIDTH + 3.8, 4.95, 0.35);
  geometries.push(bannerGeom, bannerBackGeom);
  const bannerMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.finishBanner,
    emissive: 0xffffff,
    emissiveMap: textures.finishBanner,
    emissiveIntensity: 0.34,
    roughness: 0.32,
    metalness: 0.14,
    side: THREE.DoubleSide,
  });
  materials.push(bannerMat);
  for (const zSign of [1, -1]) {
    const bFrame = new THREE.Mesh(bannerBackGeom, darkAeroMat);
    bFrame.position.set(0, 17.55, zSign * 2.58);
    const bFace = new THREE.Mesh(bannerGeom, bannerMat);
    bFace.position.set(0, 17.55, zSign * 2.8);
    archGroup.add(bFrame, bFace);
  }

  archGroup.applyMatrix4(frameToMatrix(startFrame));
  archGroup.name = 'StartFinishGate';
  group.add(archGroup);

  // --- 6b. Sculpted Mid-Poly Spectator / Pit Grandstand Pavilions ---
  const standLen = 30.0;
  const deckSlabShape = new THREE.Shape();
  deckSlabShape.moveTo(-0.5, -1.35);
  deckSlabShape.lineTo(10.8, -1.15);
  deckSlabShape.lineTo(11.4, -0.35);
  deckSlabShape.lineTo(11.0, 0.35);
  deckSlabShape.lineTo(-0.4, 0.35);
  deckSlabShape.closePath();
  const deckSlabGeom = new THREE.ExtrudeGeometry(deckSlabShape, {
    depth: standLen,
    bevelEnabled: true,
    bevelThickness: 0.25,
    bevelSize: 0.18,
    bevelSegments: 2,
  });
  deckSlabGeom.translate(0, 0, -standLen * 0.5);

  const standKeelGeom = new THREE.CylinderGeometry(4.6, 0.9, 8.2, 6);
  const standAnchorGeom = createCrystalShardGeometry(1.1, 4.8, 0x0891b2, 0xa5f3fc, true);
  const tierGeom = new THREE.BoxGeometry(2.1, 1.15, standLen - 2.6);
  const tierRailGeom = new THREE.CylinderGeometry(0.11, 0.11, standLen - 2.2, 6);
  tierRailGeom.rotateX(Math.PI * 0.5);
  const canopyShape = new THREE.Shape();
  canopyShape.moveTo(0.8, 10.6);
  canopyShape.lineTo(11.6, 9.2);
  canopyShape.lineTo(12.2, 9.65);
  canopyShape.lineTo(11.2, 10.15);
  canopyShape.lineTo(0.4, 11.45);
  canopyShape.lineTo(-0.2, 11.0);
  canopyShape.closePath();
  const canopyGeom = new THREE.ExtrudeGeometry(canopyShape, {
    depth: standLen + 1.0,
    bevelEnabled: true,
    bevelThickness: 0.22,
    bevelSize: 0.14,
    bevelSegments: 2,
  });
  canopyGeom.translate(0, 0, -(standLen + 1.0) * 0.5);
  const standPillarGeom = new THREE.CylinderGeometry(0.32, 0.44, 10.2, 8);
  const edgeStripGeom = new THREE.CapsuleGeometry(0.16, standLen - 1.2, 4, 8);
  edgeStripGeom.rotateX(Math.PI * 0.5);

  geometries.push(
    deckSlabGeom,
    standKeelGeom,
    standAnchorGeom,
    tierGeom,
    tierRailGeom,
    canopyGeom,
    standPillarGeom,
    edgeStripGeom
  );

  for (const side of [-1, 1]) {
    const sf = sampleTrackAt(side < 0 ? 0.024 : 0.056);
    const sGroup = new THREE.Group();

    const slab = new THREE.Mesh(deckSlabGeom, landmarkStoneMat);
    slab.receiveShadow = true;
    const keel = new THREE.Mesh(standKeelGeom, darkAeroMat);
    keel.position.set(5.4, -5.2, 0);
    keel.scale.set(0.92, 1, 2.2);
    const anchor = new THREE.Mesh(standAnchorGeom, crystalGlowMat);
    anchor.position.set(5.4, -11.4, 0);
    sGroup.add(slab, keel, anchor);

    // 4 smooth tiered spectator seating decks with metallic handrails
    for (let tier = 0; tier < 4; tier++) {
      const seat = new THREE.Mesh(tierGeom, tier % 2 === 0 ? landmarkSeatMat : landmarkStoneMat);
      seat.position.set(2.3 + tier * 2.05, 0.85 + tier * 1.12, 0);
      const rail = new THREE.Mesh(tierRailGeom, metalTrimMat);
      rail.position.set(1.32 + tier * 2.05, 1.55 + tier * 1.12, 0);
      sGroup.add(seat, rail);
    }

    // Trackside glowing light rail strip along front coping edge & roof leading edge
    const frontStrip = new THREE.Mesh(edgeStripGeom, solidCyanMat);
    frontStrip.position.set(0.15, 0.72, 0);
    const roofStrip = new THREE.Mesh(edgeStripGeom, side < 0 ? solidCyanMat : amberRailMat);
    roofStrip.position.set(0.15, 10.9, 0);
    sGroup.add(frontStrip, roofStrip);

    // Swept aerodynamic canopy + angled brushed titanium columns
    const canopy = new THREE.Mesh(canopyGeom, landmarkStoneMat);
    canopy.castShadow = true;
    sGroup.add(canopy);
    for (const pz of [-11.5, -3.8, 3.8, 11.5]) {
      const col = new THREE.Mesh(standPillarGeom, metalTrimMat);
      col.position.set(9.6, 4.95, pz);
      col.rotation.z = -0.14;
      sGroup.add(col);
    }

    if (side < 0) {
      sGroup.rotation.y = Math.PI; // positive-determinant mirror toward left side of deck
    }
    sGroup.applyMatrix4(frameToMatrix(sf));
    sGroup.position.addScaledVector(
      new THREE.Vector3(sf.binormal.x, sf.binormal.y, sf.binormal.z),
      side * (halfW + 1.45)
    );
    group.add(sGroup);
  }

  // --- 6c. Sculpted Mid-Poly Bullnose Raised Corner Curbs ---
  const curbPosArr: number[] = [];
  const curbColArr: number[] = [];
  const curbIdxArr: number[] = [];
  const curbColWhite = new THREE.Color(0xf1f5f9);
  const curbColCoral = new THREE.Color(0xf45d52);
  const curbColorFn = (_f: TrackFrame, i: number) => (Math.floor(i / 2) % 2 === 0 ? curbColWhite : curbColCoral);
  const curbPred = (f: TrackFrame) => Math.abs(f.curvature) > 0.011 / WORLD_SCALE;

  for (const side of [-1, 1]) {
    const innerX = side * (halfW - 1.15);
    const crestInX = side * (halfW - 0.72);
    const crestOutX = side * (halfW - 0.12);
    const outerX = side * (halfW + 0.06);
    const yBase = roadCrownAtOffset(innerX);
    if (side < 0) {
      // Left curb going left -> right (outward +normal uses flipWinding = false)
      addColoredQuadStrip(curbPosArr, curbColArr, curbIdxArr, (f) => [makePt(f, outerX, 0.02), makePt(f, crestOutX, 0.28)], curbColorFn, false, curbPred);
      addColoredQuadStrip(curbPosArr, curbColArr, curbIdxArr, (f) => [makePt(f, crestOutX, 0.28), makePt(f, crestInX, 0.24)], curbColorFn, false, curbPred);
      addColoredQuadStrip(curbPosArr, curbColArr, curbIdxArr, (f) => [makePt(f, crestInX, 0.24), makePt(f, innerX, yBase + 0.01)], curbColorFn, false, curbPred);
    } else {
      // Right curb going left -> right (outward +normal uses flipWinding = false)
      addColoredQuadStrip(curbPosArr, curbColArr, curbIdxArr, (f) => [makePt(f, innerX, yBase + 0.01), makePt(f, crestInX, 0.24)], curbColorFn, false, curbPred);
      addColoredQuadStrip(curbPosArr, curbColArr, curbIdxArr, (f) => [makePt(f, crestInX, 0.24), makePt(f, crestOutX, 0.28)], curbColorFn, false, curbPred);
      addColoredQuadStrip(curbPosArr, curbColArr, curbIdxArr, (f) => [makePt(f, crestOutX, 0.28), makePt(f, outerX, 0.02)], curbColorFn, false, curbPred);
    }
  }
  const curbRibbonGeom = new THREE.BufferGeometry();
  curbRibbonGeom.setAttribute('position', new THREE.Float32BufferAttribute(curbPosArr, 3));
  curbRibbonGeom.setAttribute('color', new THREE.Float32BufferAttribute(curbColArr, 3));
  curbRibbonGeom.setIndex(curbIdxArr);
  curbRibbonGeom.computeVertexNormals();
  geometries.push(curbRibbonGeom);
  const curbMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.36,
    metalness: 0.06,
  });
  materials.push(curbMat);
  if (curbIdxArr.length > 0) {
    const curbsMesh = new THREE.Mesh(curbRibbonGeom, curbMat);
    curbsMesh.name = 'TrackCornerCurbs';
    curbsMesh.receiveShadow = true;
    group.add(curbsMesh);
  }

  // --- 6d. Glowing Energy Suspension Tethers Linking Skybridge Overpass to Central Sanctum ---
  const tetherMat = new THREE.MeshBasicMaterial({
    color: 0x38e8ff,
    transparent: true,
    opacity: 0.72,
  });
  materials.push(tetherMat);
  const tetherAnchors: Array<{ t: number; side: number; target: THREE.Vector3 }> = [
    { t: 0.725, side: -1, target: new THREE.Vector3(-48 * WORLD_SCALE, 86 * WORLD_SCALE, -54 * WORLD_SCALE) },
    { t: 0.745, side: -1, target: new THREE.Vector3(-44 * WORLD_SCALE, 78 * WORLD_SCALE, -48 * WORLD_SCALE) },
    { t: 0.768, side: -1, target: new THREE.Vector3(-42 * WORLD_SCALE, 70 * WORLD_SCALE, -45 * WORLD_SCALE) },
  ];
  for (const ta of tetherAnchors) {
    const f = sampleTrackAt(ta.t);
    const startPt = new THREE.Vector3(
      f.position.x + f.binormal.x * ta.side * (halfW + 1.0),
      f.position.y + f.binormal.y * ta.side * (halfW + 1.0) + 1.2,
      f.position.z + f.binormal.z * ta.side * (halfW + 1.0)
    );
    const midPt = startPt.clone().lerp(ta.target, 0.5);
    midPt.y -= 7; // gentle catenary sag
    const curve = new THREE.QuadraticBezierCurve3(startPt, midPt, ta.target);
    const tubeGeom = new THREE.TubeGeometry(curve, 16, 0.42, 6, false);
    geometries.push(tubeGeom);
    const cable = new THREE.Mesh(tubeGeom, tetherMat);
    group.add(cable);
  }

  // --- 7. Sculpted Mid-Poly Crystal Tunnel Arches along High Scenic Ridge (t = 0.562 .. 0.678) ---
  const crystalColors = [
    { base: 0x0891b2, tip: 0x67e8f9 },
    { base: 0x7e22ce, tip: 0xd8b4fe },
    { base: 0xbe123c, tip: 0xfda4af },
    { base: 0x059669, tip: 0x6ee7b7 },
    { base: 0xd97706, tip: 0xfef08a },
  ];

  // Smooth gothic-elliptical vaulted arch rib with beveled metallic fascia
  const archOuterX = 14.35;
  const archInnerX = 12.6;
  const archOuterY = 18.8;
  const archInnerY = 16.5;
  const archShape = new THREE.Shape();
  const aSteps = 32;
  for (let i = 0; i <= aSteps; i++) {
    const a = (i / aSteps) * Math.PI;
    const peak = Math.pow(Math.sin(a), 0.92);
    const x = Math.cos(a) * archOuterX;
    const y = 1.6 + peak * archOuterY;
    if (i === 0) archShape.moveTo(x, y);
    else archShape.lineTo(x, y);
  }
  for (let i = aSteps; i >= 0; i--) {
    const a = (i / aSteps) * Math.PI;
    const peak = Math.pow(Math.sin(a), 0.92);
    const x = Math.cos(a) * archInnerX;
    const y = 1.6 + peak * archInnerY;
    archShape.lineTo(x, y);
  }
  archShape.closePath();
  const ribStoneGeom = new THREE.ExtrudeGeometry(archShape, {
    depth: 1.9,
    bevelEnabled: true,
    bevelThickness: 0.24,
    bevelSize: 0.16,
    bevelSegments: 2,
  });
  ribStoneGeom.translate(0, 0, -0.95);

  // Inner metallic accent arch flange
  const flangeShape = new THREE.Shape();
  for (let i = 0; i <= aSteps; i++) {
    const a = (i / aSteps) * Math.PI;
    const peak = Math.pow(Math.sin(a), 0.92);
    const x = Math.cos(a) * (archInnerX + 0.15);
    const y = 1.6 + peak * (archInnerY + 0.15);
    if (i === 0) flangeShape.moveTo(x, y);
    else flangeShape.lineTo(x, y);
  }
  for (let i = aSteps; i >= 0; i--) {
    const a = (i / aSteps) * Math.PI;
    const peak = Math.pow(Math.sin(a), 0.92);
    const x = Math.cos(a) * (archInnerX - 0.35);
    const y = 1.6 + peak * (archInnerY - 0.35);
    flangeShape.lineTo(x, y);
  }
  flangeShape.closePath();
  const ribFlangeGeom = new THREE.ExtrudeGeometry(flangeShape, {
    depth: 2.3,
    bevelEnabled: true,
    bevelThickness: 0.1,
    bevelSize: 0.08,
    bevelSegments: 1,
  });
  ribFlangeGeom.translate(0, 0, -1.15);

  // Chamfered anchor pedestals seated flush on deck shoulders
  const pedGeom = new THREE.CylinderGeometry(1.75, 2.25, 4.6, 6);
  geometries.push(ribStoneGeom, ribFlangeGeom, pedGeom);

  // Pre-build reusable faceted crystal cluster geometry along inner arch curve
  const ribCrysParts: THREE.BufferGeometry[] = [];
  const crysDummy = new THREE.Object3D();
  const clusterAngles = [0.22, 0.36, 0.5, 0.64, 0.78];
  for (let ci = 0; ci < clusterAngles.length; ci++) {
    const a = clusterAngles[ci] * Math.PI;
    const palette = crystalColors[ci % crystalColors.length];
    const cx = Math.cos(a) * (archInnerX - 0.18);
    const cy = 1.6 + Math.pow(Math.sin(a), 0.92) * (archInnerY - 0.18);
    const inwardAngle = a + Math.PI * 0.5; // points toward track center

    const mainShard = createCrystalShardGeometry(0.68, 3.6, palette.base, palette.tip, false);
    crysDummy.position.set(cx, cy, 0);
    crysDummy.rotation.set(0, 0, inwardAngle);
    crysDummy.scale.set(1, 1, 1);
    crysDummy.updateMatrix();
    mainShard.applyMatrix4(crysDummy.matrix);
    ribCrysParts.push(mainShard);

    const sideShard = createCrystalShardGeometry(0.42, 2.25, palette.base, 0xffffff, false);
    crysDummy.position.set(cx, cy, 0.72);
    crysDummy.rotation.set(0.28, 0, inwardAngle + 0.35);
    crysDummy.updateMatrix();
    sideShard.applyMatrix4(crysDummy.matrix);
    ribCrysParts.push(sideShard);
  }
  const ribCrysGeom = mergeGeometries(ribCrysParts, false);
  ribCrysParts.forEach((g) => g.dispose());
  if (ribCrysGeom) geometries.push(ribCrysGeom);

  const tunnelStart = 0.562;
  const tunnelEnd = 0.678;
  const ribCountTunnel = 14;
  const spinePts: THREE.Vector3[] = [];
  for (let i = 0; i < ribCountTunnel; i++) {
    const t = tunnelStart + (i / (ribCountTunnel - 1)) * (tunnelEnd - tunnelStart);
    const f = sampleTrackAt(t);
    const rGroup = new THREE.Group();
    const sm = new THREE.Mesh(ribStoneGeom, landmarkStoneMat);
    sm.castShadow = true;
    sm.receiveShadow = true;
    const fm = new THREE.Mesh(ribFlangeGeom, metalTrimMat);
    rGroup.add(sm, fm);

    for (const s of [-1, 1]) {
      const ped = new THREE.Mesh(pedGeom, darkAeroMat);
      ped.position.set(s * 13.4, 0.1, 0);
      rGroup.add(ped);
    }
    if (ribCrysGeom) {
      const cm = new THREE.Mesh(ribCrysGeom, crystalGlowMat);
      rGroup.add(cm);
    }
    rGroup.applyMatrix4(frameToMatrix(f));
    group.add(rGroup);

    spinePts.push(
      new THREE.Vector3(
        f.position.x + f.normal.x * (archOuterY + 1.45),
        f.position.y + f.normal.y * (archOuterY + 1.45),
        f.position.z + f.normal.z * (archOuterY + 1.45)
      )
    );
  }

  // Sleek continuous glowing crown spine connecting the crystal cathedral arches
  if (spinePts.length > 2) {
    const spineCurve = new THREE.CatmullRomCurve3(spinePts);
    const spineGeom = new THREE.TubeGeometry(spineCurve, 48, 0.32, 8, false);
    geometries.push(spineGeom);
    const spineMesh = new THREE.Mesh(spineGeom, solidCyanMat);
    spineMesh.name = 'CrystalTunnelSpine';
    group.add(spineMesh);
  }

  // --- 8. Sculpted Mid-Poly Under-Deck Stabilizer Pylons with Inverted Crystal Thruster Clusters ---
  const pylonProfile = [
    new THREE.Vector2(0.45, -18.5),
    new THREE.Vector2(1.45, -15.5),
    new THREE.Vector2(2.65, -9.0),
    new THREE.Vector2(3.65, -4.0),
    new THREE.Vector2(4.45, -1.2),
    new THREE.Vector2(4.85, 0.4),
    new THREE.Vector2(0.0, 0.4),
  ];
  const pylonHullGeom = new THREE.LatheGeometry(pylonProfile, 8);
  const pylonRingGeom = new THREE.CylinderGeometry(4.2, 4.2, 0.85, 8);
  const pylonLowerRingGeom = new THREE.CylinderGeometry(2.95, 2.95, 0.72, 8);
  const pylonFinGeom = new THREE.BoxGeometry(0.55, 8.8, 2.2);
  geometries.push(pylonHullGeom, pylonRingGeom, pylonLowerRingGeom, pylonFinGeom);

  // Faceted inverted crystal thruster cluster (1 tall center core + 4 angled outer shards)
  const pylonCrysParts: THREE.BufferGeometry[] = [];
  const pMain = createCrystalShardGeometry(1.85, 9.2, 0x0891b2, 0xe0f2fe, true);
  crysDummy.position.set(0, -23.0, 0);
  crysDummy.rotation.set(0, 0, 0);
  crysDummy.scale.set(1, 1, 1);
  crysDummy.updateMatrix();
  pMain.applyMatrix4(crysDummy.matrix);
  pylonCrysParts.push(pMain);
  for (let s = 0; s < 4; s++) {
    const ang = (s / 4) * Math.PI * 2;
    const shard = createCrystalShardGeometry(0.95, 5.4, 0x06b6d4, 0x67e8f9, true);
    crysDummy.position.set(Math.cos(ang) * 1.65, -19.8, Math.sin(ang) * 1.65);
    crysDummy.rotation.set(Math.sin(ang) * 0.25, ang, -Math.cos(ang) * 0.25);
    crysDummy.updateMatrix();
    shard.applyMatrix4(crysDummy.matrix);
    pylonCrysParts.push(shard);
  }
  const pylonGlowGeom = mergeGeometries(pylonCrysParts, false);
  pylonCrysParts.forEach((g) => g.dispose());
  if (pylonGlowGeom) geometries.push(pylonGlowGeom);

  const pylonTValues = [0.08, 0.16, 0.24, 0.32, 0.42, 0.5, 0.71, 0.78, 0.85, 0.92];
  for (const t of pylonTValues) {
    const f = sampleTrackAt(t);
    const pGroup = new THREE.Group();
    const hull = new THREE.Mesh(pylonHullGeom, landmarkStoneMat);
    const rTop = new THREE.Mesh(pylonRingGeom, metalTrimMat);
    rTop.position.y = -2.2;
    const rLow = new THREE.Mesh(pylonLowerRingGeom, metalTrimMat);
    rLow.position.y = -9.6;
    pGroup.add(hull, rTop, rLow);
    for (let k = 0; k < 4; k++) {
      const fin = new THREE.Mesh(pylonFinGeom, darkAeroMat);
      const ang = (k / 4) * Math.PI * 2 + Math.PI * 0.25;
      fin.position.set(Math.cos(ang) * 2.9, -7.2, Math.sin(ang) * 2.9);
      fin.rotation.y = -ang + Math.PI * 0.5;
      pGroup.add(fin);
    }
    if (pylonGlowGeom) {
      const gm = new THREE.Mesh(pylonGlowGeom, crystalGlowMat);
      pGroup.add(gm);
      animatedCrystals.push(gm);
    }
    pGroup.position.set(
      f.position.x - f.normal.x * (TRACK_DECK_THICKNESS + 0.3),
      f.position.y - f.normal.y * (TRACK_DECK_THICKNESS + 0.3),
      f.position.z - f.normal.z * (TRACK_DECK_THICKNESS + 0.3)
    );
    group.add(pGroup);
  }

  // --- 9. Curved Hairpin Chevron Billboards (with sequential chasing pulse shader!) ---
  const chevGeom = new THREE.BoxGeometry(5.6, 2.75, 0.55);
  geometries.push(chevGeom);
  const chevPostGeom = new THREE.CylinderGeometry(0.16, 0.2, 3.2, 8);
  geometries.push(chevPostGeom);
  const chevTimeUniform = { value: 0 };
  const chevMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.chevronSign,
    emissive: 0xffffff,
    emissiveMap: textures.chevronSign,
    emissiveIntensity: 0.45,
    roughness: 0.32,
    metalness: 0.2,
  });
  chevMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = chevTimeUniform;
    shader.vertexShader =
      'attribute float aPhase;\nvarying float vChevPhase;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vChevPhase = aPhase;`
      );
    shader.fragmentShader =
      'uniform float uTime;\nvarying float vChevPhase;\n' +
      shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        float chase = pow(0.5 + 0.5 * sin(uTime * 7.2 - vChevPhase * 0.9), 3.0);
        totalEmissiveRadiance *= (0.45 + 1.55 * chase);`
      );
  };
  materials.push(chevMat);
  emissiveMaterials.push(chevMat);

  const chevGeoms: THREE.BufferGeometry[] = [];
  const chevPostGeoms: THREE.BufferGeometry[] = [];
  const chevPos = new THREE.Vector3();
  const chevDummy = new THREE.Object3D();
  const postDummy = new THREE.Object3D();
  let chevSeq = 0;
  for (let i = 0; i < SEGMENTS; i += 8) {
    const f = frames[i];
    if (Math.abs(f.curvature) < 0.015 / WORLD_SCALE) continue;
    const outsideSign = f.curvature > 0 ? -1 : 1;
    chevPos.set(
      f.position.x + f.binormal.x * outsideSign * (underWTop + 2.0) + f.normal.x * 3.1,
      f.position.y + f.binormal.y * outsideSign * (underWTop + 2.0) + f.normal.y * 3.1,
      f.position.z + f.binormal.z * outsideSign * (underWTop + 2.0) + f.normal.z * 3.1
    );
    chevDummy.position.copy(chevPos);
    chevDummy.scale.set(outsideSign === -1 ? 1 : -1, 1, 1);
    chevDummy.up.set(f.normal.x, f.normal.y, f.normal.z);
    const lookTarget = chevPos.clone().sub(new THREE.Vector3(f.tangent.x, f.tangent.y, f.tangent.z).multiplyScalar(10));
    chevDummy.lookAt(lookTarget);
    chevDummy.updateMatrix();

    const g = chevGeom.clone();
    g.applyMatrix4(chevDummy.matrix);
    // Keep winding outward if mirrored on left/right corners
    if (outsideSign !== -1 && g.index) {
      const idx = g.index.array as Uint16Array | Uint32Array;
      for (let k = 0; k < idx.length; k += 3) {
        const tmp = idx[k + 1];
        idx[k + 1] = idx[k + 2];
        idx[k + 2] = tmp;
      }
      g.computeVertexNormals();
    }
    const vCount = g.getAttribute('position').count;
    const phases = new Float32Array(vCount);
    phases.fill(chevSeq++);
    g.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    chevGeoms.push(g);

    // Twin sleek cylindrical support struts anchoring sign board into coping shoulder
    for (const sOff of [-1.7, 1.7]) {
      const pGeom = chevPostGeom.clone();
      postDummy.position.set(sOff, -1.75, -0.15);
      postDummy.rotation.set(0, 0, 0);
      postDummy.scale.set(1, 1, 1);
      postDummy.updateMatrix();
      pGeom.applyMatrix4(postDummy.matrix);
      pGeom.applyMatrix4(chevDummy.matrix);
      if (outsideSign !== -1 && pGeom.index) {
        const idx = pGeom.index.array as Uint16Array | Uint32Array;
        for (let k = 0; k < idx.length; k += 3) {
          const tmp = idx[k + 1];
          idx[k + 1] = idx[k + 2];
          idx[k + 2] = tmp;
        }
        pGeom.computeVertexNormals();
      }
      chevPostGeoms.push(pGeom);
    }
  }
  if (chevGeoms.length > 0) {
    const mergedChev = mergeGeometries(chevGeoms, false);
    chevGeoms.forEach((g) => g.dispose());
    if (mergedChev) {
      mergedChev.computeBoundingSphere();
      geometries.push(mergedChev);
      const chevBatch = new THREE.Mesh(mergedChev, chevMat);
      chevBatch.name = 'TrackChevronsBatch';
      group.add(chevBatch);
    }
  }
  if (chevPostGeoms.length > 0) {
    const mergedChevPosts = mergeGeometries(chevPostGeoms, false);
    chevPostGeoms.forEach((g) => g.dispose());
    if (mergedChevPosts) {
      mergedChevPosts.computeBoundingSphere();
      geometries.push(mergedChevPosts);
      const chevPostBatch = new THREE.Mesh(mergedChevPosts, metalTrimMat);
      chevPostBatch.name = 'TrackChevronPostsBatch';
      group.add(chevPostBatch);
    }
  }

  // --- 10. Animated Scrolling Boost Pad Chevron Ribbons (shared with drivePhysics BOOST_PADS) ---
  const boostPadMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uGlow: { value: 1.35 },
    },
    vertexShader: BOOST_PAD_VERT,
    fragmentShader: BOOST_PAD_FRAG,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
  materials.push(boostPadMat);

  const padPos: number[] = [];
  const padUV: number[] = [];
  const padIdx: number[] = [];
  const pSegL = 10;
  const pSegW = 2;
  for (const pad of BOOST_PADS) {
    const spanT = pad.lengthMeters / meta.totalLengthMeters;
    const baseVert = padPos.length / 3;
    for (let i = 0; i <= pSegL; i++) {
      const v = i / pSegL;
      const f = sampleTrackAt(pad.t + (v - 0.5) * spanT);
      for (let c = 0; c <= pSegW; c++) {
        const u = c / pSegW;
        const ox = pad.lateralCenter + (u - 0.5) * pad.widthMeters;
        const oy = roadCrownAtOffset(ox) + 0.11;
        padPos.push(
          f.position.x + f.binormal.x * ox + f.normal.x * oy,
          f.position.y + f.binormal.y * ox + f.normal.y * oy,
          f.position.z + f.binormal.z * ox + f.normal.z * oy
        );
        padUV.push(u, v);
      }
      if (i < pSegL) {
        const rowA = baseVert + i * (pSegW + 1);
        const rowB = baseVert + (i + 1) * (pSegW + 1);
        for (let c = 0; c < pSegW; c++) {
          padIdx.push(rowA + c, rowA + c + 1, rowB + c, rowA + c + 1, rowB + c + 1, rowB + c);
        }
      }
    }
  }
  const boostPadsGeom = new THREE.BufferGeometry();
  boostPadsGeom.setAttribute('position', new THREE.Float32BufferAttribute(padPos, 3));
  boostPadsGeom.setAttribute('uv', new THREE.Float32BufferAttribute(padUV, 2));
  boostPadsGeom.setIndex(padIdx);
  boostPadsGeom.computeBoundingSphere();
  geometries.push(boostPadsGeom);
  const boostPadsMesh = new THREE.Mesh(boostPadsGeom, boostPadMat);
  boostPadsMesh.name = 'TrackBoostPads';
  boostPadsMesh.renderOrder = 3;
  group.add(boostPadsMesh);

  // Safely merge homogeneous static prop batches (normalizing indexed/UV differences cleanly)
  const trackSkip = new Set<THREE.Object3D>(animatedCrystals);
  group.updateMatrixWorld(true);
  const mergeTrackBatch = (name: string, mat: THREE.Material, castShadow: boolean, receiveShadow: boolean) => {
    const geoms: THREE.BufferGeometry[] = [];
    const toRemove: THREE.Mesh[] = [];
    let refSig: string | null = null;
    group.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh) || obj instanceof THREE.InstancedMesh) return;
      if (trackSkip.has(obj) || obj.material !== mat) return;
      if (obj.matrixWorld.determinant() < 0) return;
      const g = obj.geometry.index ? obj.geometry.toNonIndexed() : obj.geometry.clone();
      const sig = Object.keys(g.attributes).sort().join(',');
      if (refSig === null) {
        refSig = sig;
      } else if (sig !== refSig) {
        g.dispose();
        return;
      }
      g.applyMatrix4(obj.matrixWorld);
      geoms.push(g);
      toRemove.push(obj);
    });
    if (geoms.length < 2) {
      geoms.forEach((g) => g.dispose());
      return;
    }
    const merged = mergeGeometries(geoms, false);
    geoms.forEach((g) => g.dispose());
    if (!merged) return;
    merged.computeBoundingSphere();
    geometries.push(merged);
    for (const m of toRemove) m.parent?.remove(m);
    const mesh = new THREE.Mesh(merged, mat);
    mesh.name = name;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    group.add(mesh);
  };
  mergeTrackBatch('TrackPropsGlowBatch', crystalGlowMat, false, false);
  mergeTrackBatch('TrackTethersBatch', tetherMat, false, false);

  const update = (time: number) => {
    railTimeUniform.value = time;
    chevTimeUniform.value = time;
    boostPadMat.uniforms.uTime.value = time;
    for (let i = 0; i < animatedCrystals.length; i++) {
      animatedCrystals[i].position.y = Math.sin(time * 1.4 + i * 0.9) * 0.45;
    }
  };

  return {
    group,
    emissiveMaterials,
    animatedCrystals,
    update,
    dispose: () => {
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
    },
  };
}
