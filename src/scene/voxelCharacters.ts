import * as THREE from 'three';

export interface AnimalDef {
  id: string;
  name: string;
  defaultExpr: ExprId;
  pal: Record<string, number>;
  primaryColor: number;
  accentColor: number;
  face?: { ey?: number; my?: number; ez?: number; mz?: number };
  make: (api: VoxelApi, pal: Record<string, number>) => void;
}

export type ExprId = 'neutral' | 'happy' | 'surprised' | 'angry' | 'sad' | 'sleepy' | 'wink';

interface VoxelApi {
  F: (p: string, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, c: number) => void;
  S: (p: string, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, c: number) => void;
  E: (p: string, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) => void;
  base: (o: { fur: number; legs: number; feet: number; hands: number }) => void;
}

const DARK = 0x1e1720;
const WHITE = 0xffffff;
const TEAR = 0x5ec8ff;
const TONGUE = 0xff6f91;
const BLUSH = 0xff8fa3;

const PIVOT: Record<string, [number, number, number]> = {
  legL: [-2, 4, 0],
  legR: [2, 4, 0],
  body: [0, 4, 0.5],
  armL: [-4, 9.5, 0],
  armR: [4, 9.5, 0],
  head: [0, 10, 0.5],
};

const PARENT: Record<string, string | null> = {
  legL: null,
  legR: null,
  body: null,
  armL: 'body',
  armR: 'body',
  head: 'body',
};

function hashVoxel(x: number, y: number, z: number): number {
  let h = (x * 374761393 + y * 668265263 + z * 2147483647) | 0;
  h = (h ^ (h >>> 13)) * 1274126177;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

export const VOXEL_ANIMALS: AnimalDef[] = [
  {
    id: 'fox',
    name: 'Fox',
    defaultExpr: 'happy',
    pal: { orange: 0xff6b1a, white: 0xfff4e6, boot: 0x3a2a2e },
    primaryColor: 0xff6b1a,
    accentColor: 0xfff4e6,
    face: { mz: 5 },
    make: ({ F, S, base }, p) => {
      base({ fur: p.orange, legs: p.orange, feet: p.boot, hands: p.boot });
      S('leg', -3, -2, 0, 1, -1, 2, p.boot);
      F('body', -2, 1, 4, 8, 2, 2, p.white);
      F('body', -2, 1, 4, 7, -6, -3, p.orange);
      F('body', -2, 1, 4, 7, -8, -7, p.white);
      S('head', -4, -3, 10, 11, 3, 3, p.white);
      F('head', -2, 1, 10, 12, 4, 5, p.white);
      F('head', -1, 0, 12, 12, 6, 6, DARK);
      S('head', -4, -2, 18, 20, -1, 0, p.orange);
      S('head', -4, -2, 20, 20, -1, 0, p.boot);
      S('head', -3, -3, 18, 19, 0, 0, p.white);
    },
  },
  {
    id: 'penguin',
    name: 'Penguin',
    defaultExpr: 'surprised',
    pal: { navy: 0x1f2f6b, belly: 0xf5f7ff, beak: 0xff9f1c },
    primaryColor: 0x1f2f6b,
    accentColor: 0xf5f7ff,
    make: ({ F, base }, p) => {
      base({ fur: p.navy, legs: p.navy, feet: p.beak, hands: p.navy });
      F('body', -2, 1, 4, 9, 2, 2, p.belly);
      F('head', -3, 2, 10, 16, 3, 3, p.belly);
      F('head', -1, 0, 17, 17, 3, 3, p.navy);
      F('head', -1, 0, 12, 12, 4, 5, p.beak);
      F('body', -1, 0, 4, 5, -3, -3, p.navy);
    },
  },
  {
    id: 'duck',
    name: 'Duck',
    defaultExpr: 'wink',
    pal: { yellow: 0xffd23f, wing: 0xf2b705, beak: 0xff7a1a },
    primaryColor: 0xffd23f,
    accentColor: 0xff7a1a,
    face: { mz: 6 },
    make: ({ F, S, base }, p) => {
      base({ fur: p.yellow, legs: p.beak, feet: p.beak, hands: p.wing });
      S('arm', -5, -4, 6, 9, -1, 0, p.wing);
      F('head', -2, 1, 10, 12, 4, 6, p.beak);
      F('head', -1, 0, 18, 19, -1, 0, p.yellow);
      F('body', -2, 1, 4, 6, -4, -3, p.yellow);
      F('body', -1, 0, 6, 7, -4, -4, p.yellow);
    },
  },
  {
    id: 'elephant',
    name: 'Elephant',
    defaultExpr: 'neutral',
    pal: { violet: 0x8c7cf0, ear: 0xff8fc7, tusk: 0xfff8e8 },
    primaryColor: 0x8c7cf0,
    accentColor: 0xff8fc7,
    make: ({ F, S, base }, p) => {
      base({ fur: p.violet, legs: p.violet, feet: 0x6e5fd6, hands: p.violet });
      S('head', -7, -5, 10, 16, -1, 0, p.violet);
      S('head', -6, -5, 11, 15, 0, 0, p.ear);
      F('head', -1, 0, 12, 13, 4, 6, p.violet);
      F('head', -1, 0, 12, 13, 7, 7, 0x6e5fd6);
      S('head', -3, -3, 11, 11, 4, 5, p.tusk);
      F('body', -1, 0, 5, 7, -3, -3, p.violet);
    },
  },
  {
    id: 'frog',
    name: 'Frog',
    defaultExpr: 'happy',
    pal: { green: 0x4cc94c, belly: 0xc8f27a, dark: 0x1e6b2e },
    primaryColor: 0x4cc94c,
    accentColor: 0xc8f27a,
    face: { ey: 16, ez: 1, my: 11 },
    make: ({ F, S, E, base }, p) => {
      base({ fur: p.green, legs: p.green, feet: p.belly, hands: p.belly });
      S('leg', -4, -1, 0, 0, -1, 3, p.belly);
      F('body', -2, 1, 4, 8, 2, 2, p.belly);
      E('head', -4, 3, 16, 17, 2, 3);
      S('head', -4, -2, 16, 19, -1, 1, p.green);
      S('head', -4, -2, 16, 19, 1, 1, WHITE);
      S('head', -4, -4, 11, 11, 3, 3, 0xff8fa3);
    },
  },
  {
    id: 'pig',
    name: 'Pig',
    defaultExpr: 'happy',
    pal: { pink: 0xff8db4, dark: 0xe5578a, hoof: 0x8e3b5a },
    primaryColor: 0xff8db4,
    accentColor: 0xe5578a,
    make: ({ F, S, base }, p) => {
      base({ fur: p.pink, legs: p.pink, feet: p.hoof, hands: p.dark });
      F('head', -3, 2, 12, 13, 4, 4, p.dark);
      S('head', -2, -2, 12, 13, 4, 4, p.hoof);
      S('head', -4, -3, 18, 19, -1, 0, p.dark);
      S('head', -4, -3, 18, 18, 1, 1, p.dark);
      F('body', -1, 0, 6, 7, -3, -3, p.dark);
    },
  },
  {
    id: 'turtle',
    name: 'Turtle',
    defaultExpr: 'happy',
    pal: { shell: 0x14b8a6, dark: 0x0b7a70, skin: 0xa3d94a },
    primaryColor: 0x14b8a6,
    accentColor: 0xa3d94a,
    make: ({ F, S, base }, p) => {
      base({ fur: p.skin, legs: p.skin, feet: 0x7db834, hands: 0x7db834 });
      F('body', -2, 1, 4, 8, 2, 2, 0xf3e39a);
      F('body', -4, 3, 4, 10, -4, -3, p.shell);
      F('body', -4, 3, 10, 10, -4, -3, 0x9fe8d8);
      F('body', -4, 3, 4, 4, -4, -3, 0x9fe8d8);
      S('body', -3, -2, 8, 9, -4, -4, p.dark);
      S('body', -3, -2, 5, 6, -4, -4, p.dark);
      F('body', -1, 0, 6, 8, -5, -5, p.dark);
    },
  },
  {
    id: 'lion',
    name: 'Lion',
    defaultExpr: 'angry',
    pal: { gold: 0xf2a93b, mane: 0xc2410c, cream: 0xffe7b8 },
    primaryColor: 0xf2a93b,
    accentColor: 0xc2410c,
    face: { mz: 4 },
    make: ({ F, base }, p) => {
      base({ fur: p.gold, legs: p.gold, feet: p.cream, hands: p.cream });
      F('head', -6, 5, 10, 19, -2, 1, p.mane);
      F('head', -2, 1, 10, 12, 4, 4, p.cream);
      F('head', -1, 0, 12, 12, 5, 5, DARK);
      F('body', -1, 0, 5, 5, -6, -3, p.gold);
      F('body', -1, 0, 4, 6, -8, -7, p.mane);
    },
  },
  {
    id: 'rabbit',
    name: 'Rabbit',
    defaultExpr: 'surprised',
    pal: { fur: 0xf8f4ec, pink: 0xff9ec0, paw: 0xe8dfd0 },
    primaryColor: 0xf8f4ec,
    accentColor: 0xff9ec0,
    make: ({ F, S, base }, p) => {
      base({ fur: p.fur, legs: p.fur, feet: p.paw, hands: p.paw });
      S('head', -3, -2, 18, 25, -1, 0, p.fur);
      S('head', -2, -2, 19, 24, 0, 0, p.pink);
      F('head', -1, 0, 12, 12, 4, 4, p.pink);
      S('head', -4, -4, 11, 12, 3, 3, p.pink);
      F('body', -2, 1, 4, 6, -4, -3, WHITE);
    },
  },
  {
    id: 'bear',
    name: 'Bear',
    defaultExpr: 'happy',
    pal: { brown: 0x7a4a2e, tan: 0xd9a066, nose: 0x22191f },
    primaryColor: 0x7a4a2e,
    accentColor: 0xd9a066,
    face: { mz: 4 },
    make: ({ F, S, base }, p) => {
      base({ fur: p.brown, legs: p.brown, feet: p.tan, hands: p.tan });
      F('body', -2, 1, 4, 8, 2, 2, p.tan);
      F('head', -2, 1, 10, 12, 4, 4, p.tan);
      F('head', -1, 0, 12, 12, 5, 5, p.nose);
      S('head', -4, -3, 18, 19, -2, -1, p.brown);
      S('head', -3, -3, 18, 18, -1, -1, p.tan);
    },
  },
];

export const KART_SCALE = 0.145; // ~2.5 m wide × ~3.3 m long (~7-8 karts fit across the 22 m road)

type FacePx = [number, number, number];
const mirrorX = (x: number) => -1 - x;
const mirror = (px: FacePx[]): FacePx[] => px.concat(px.map(([x, y, c]) => [mirrorX(x), y, c]));
const eyeOpen = (ey: number): FacePx[] => [
  [-3, ey + 1, WHITE],
  [-2, ey + 1, DARK],
  [-3, ey, DARK],
  [-2, ey, DARK],
];

function eyesFor(e: ExprId | 'blink', ey: number): FacePx[] {
  switch (e) {
    case 'happy':
      return mirror([
        [-4, ey, DARK],
        [-3, ey + 1, DARK],
        [-2, ey, DARK],
      ]);
    case 'surprised':
      return mirror(
        eyeOpen(ey).concat([
          [-3, ey + 3, DARK],
          [-2, ey + 3, DARK],
        ])
      );
    case 'angry':
      return mirror([
        [-3, ey, DARK],
        [-2, ey, DARK],
        [-4, ey + 3, DARK],
        [-3, ey + 3, DARK],
        [-3, ey + 2, DARK],
        [-2, ey + 2, DARK],
      ]);
    case 'sad':
      return mirror(
        eyeOpen(ey).concat([
          [-4, ey + 2, DARK],
          [-3, ey + 2, DARK],
          [-2, ey + 3, DARK],
        ])
      );
    case 'sleepy':
      return mirror([
        [-4, ey, DARK],
        [-3, ey, DARK],
        [-2, ey, DARK],
      ]);
    case 'wink':
      return eyeOpen(ey).concat([
        [1, ey, DARK],
        [2, ey + 1, DARK],
        [3, ey, DARK],
      ]);
    case 'blink':
      return mirror([
        [-3, ey, DARK],
        [-2, ey, DARK],
      ]);
    default:
      return mirror(eyeOpen(ey));
  }
}

function mouthFor(e: ExprId, my: number): FacePx[] {
  switch (e) {
    case 'happy':
      return [
        [-2, my + 1, DARK],
        [-1, my + 1, DARK],
        [0, my + 1, DARK],
        [1, my + 1, DARK],
        [-1, my, TONGUE],
        [0, my, TONGUE],
      ];
    case 'surprised':
      return [
        [-1, my, DARK],
        [0, my, DARK],
        [-1, my + 1, DARK],
        [0, my + 1, DARK],
      ];
    case 'angry':
      return [
        [-2, my + 1, DARK],
        [-1, my + 1, WHITE],
        [0, my + 1, WHITE],
        [1, my + 1, DARK],
        [-2, my, DARK],
        [-1, my, DARK],
        [0, my, DARK],
        [1, my, DARK],
      ];
    case 'sad':
      return [
        [-2, my, DARK],
        [1, my, DARK],
        [-1, my + 1, DARK],
        [0, my + 1, DARK],
      ];
    case 'wink':
      return [
        [-2, my, DARK],
        [-1, my, DARK],
        [0, my, DARK],
        [1, my + 1, DARK],
      ];
    case 'sleepy':
      return [[0, my, DARK]];
    default:
      return [
        [-2, my, DARK],
        [-1, my, DARK],
        [0, my, DARK],
        [1, my, DARK],
      ];
  }
}

function fxFor(e: ExprId, ey: number, my: number): FacePx[] {
  if (e === 'happy' || e === 'wink') {
    return mirror([
      [-4, my + 2, BLUSH],
      [-3, my + 2, BLUSH],
    ]);
  }
  if (e === 'sad') {
    return mirror([
      [-4, ey - 1, TEAR],
      [-4, ey - 2, TEAR],
    ]);
  }
  return [];
}

const HEAD_POSE: Record<ExprId, [number, number]> = {
  neutral: [0, 0],
  happy: [-0.04, -0.06],
  surprised: [-0.1, 0],
  angry: [0.1, 0],
  sad: [0.18, 0],
  sleepy: [0.12, 0.22],
  wink: [0, 0.1],
};

function buildAnimalCells(def: AnimalDef): Record<string, Map<string, number>> {
  const parts: Record<string, Map<string, number>> = {};
  const put = (p: string, x: number, y: number, z: number, c: number) => {
    if (!parts[p]) parts[p] = new Map();
    parts[p].set(`${x},${y},${z}`, c);
  };
  const F: VoxelApi['F'] = (p, x0, x1, y0, y1, z0, z1, c) => {
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        for (let z = z0; z <= z1; z++) put(p, x, y, z, c);
      }
    }
  };
  const E: VoxelApi['E'] = (p, x0, x1, y0, y1, z0, z1) => {
    const map = parts[p];
    if (!map) return;
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        for (let z = z0; z <= z1; z++) map.delete(`${x},${y},${z}`);
      }
    }
  };
  const S: VoxelApi['S'] = (p, x0, x1, y0, y1, z0, z1, c) => {
    const lr = p === 'leg' || p === 'arm';
    F(lr ? `${p}L` : p, x0, x1, y0, y1, z0, z1, c);
    F(lr ? `${p}R` : p, -1 - x1, -1 - x0, y0, y1, z0, z1, c);
  };
  const base: VoxelApi['base'] = (o) => {
    S('leg', -3, -2, 0, 3, -1, 1, o.legs);
    S('leg', -3, -2, 0, 0, -1, 2, o.feet);
    F('body', -3, 2, 4, 9, -2, 2, o.fur);
    S('arm', -5, -4, 5, 9, -1, 0, o.fur);
    S('arm', -5, -4, 5, 5, -1, 0, o.hands);
    F('head', -4, 3, 10, 17, -3, 3, o.fur);
  };
  def.make({ F, S, E, base }, def.pal);
  return parts;
}

export interface KartAnimState {
  wheelSpin: number;
  steerAngle: number; // radians, + right
  speedRatio: number; // 0..1.4
  drifting: boolean;
  boosting: boolean;
  braking: boolean;
  wallHit: boolean;
  time: number;
  dt: number;
}

export interface VoxelKartRig {
  group: THREE.Group;
  animalId: string;
  update: (state: KartAnimState) => void;
  setExpression: (expr: ExprId) => void;
  dispose: () => void;
}

interface SparkParticle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  color: THREE.Color;
}

const ALL_EXPRS: ExprId[] = ['neutral', 'happy', 'surprised', 'angry', 'sad', 'sleepy', 'wink'];

export function createVoxelKartRig(animalId = 'fox'): VoxelKartRig {
  const def = VOXEL_ANIMALS.find((a) => a.id === animalId) ?? VOXEL_ANIMALS[0];
  const seed = VOXEL_ANIMALS.indexOf(def) * 97;

  const group = new THREE.Group();
  group.name = `VoxelKart_${def.id}`;

  const inner = new THREE.Group();
  inner.scale.setScalar(KART_SCALE);
  group.add(inner);

  // Track geometries & materials for clean disposal
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };

  const cubeGeo = trackGeo(new THREE.BoxGeometry(1, 1, 1));
  const plateGeo = trackGeo(new THREE.BoxGeometry(1, 1, 0.28));
  const voxelMat = trackMat(new THREE.MeshLambertMaterial({ color: 0xffffff }));
  const m4 = new THREE.Matrix4();
  const col = new THREE.Color();

  // Crisp fake contact shadow decal sitting flush beneath the kart (sharper & way faster than PCF shadows)
  const shadowCanvas = document.createElement('canvas');
  shadowCanvas.width = 64;
  shadowCanvas.height = 64;
  const sctx = shadowCanvas.getContext('2d');
  if (sctx) {
    const grad = sctx.createRadialGradient(32, 32, 6, 32, 32, 31);
    grad.addColorStop(0, 'rgba(6, 10, 24, 0.62)');
    grad.addColorStop(0.58, 'rgba(6, 10, 24, 0.34)');
    grad.addColorStop(1, 'rgba(6, 10, 24, 0.0)');
    sctx.fillStyle = grad;
    sctx.fillRect(0, 0, 64, 64);
  }
  const shadowTex = new THREE.CanvasTexture(shadowCanvas);
  const shadowGeo = trackGeo(new THREE.PlaneGeometry(28, 34));
  const shadowMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -2,
    })
  );
  const blobShadow = new THREE.Mesh(shadowGeo, shadowMat);
  blobShadow.rotation.x = -Math.PI / 2;
  blobShadow.position.set(0, 0.08, 0.3);
  blobShadow.name = 'KartContactShadow';
  inner.add(blobShadow);

  // Build seated driver rig
  const driverRoot = new THREE.Group();
  // Seat cushion sits at y=2..3; driver legs bent forward in cockpit
  driverRoot.position.set(0, 0.2, 0.4);
  inner.add(driverRoot);

  const cells = buildAnimalCells(def);
  const parts: Record<string, THREE.Group> = {};
  const partBaseY: Record<string, number> = {};

  (['body', 'legL', 'legR', 'armL', 'armR', 'head'] as const).forEach((name) => {
    const pg = new THREE.Group();
    const map = cells[name];
    if (map) {
      const pv = PIVOT[name];
      const list: Array<[number, number, number, number]> = [];
      map.forEach((c, k) => {
        const [x, y, z] = k.split(',').map(Number);
        const hidden =
          map.has(`${x + 1},${y},${z}`) &&
          map.has(`${x - 1},${y},${z}`) &&
          map.has(`${x},${y + 1},${z}`) &&
          map.has(`${x},${y - 1},${z}`) &&
          map.has(`${x},${y},${z + 1}`) &&
          map.has(`${x},${y},${z - 1}`);
        if (!hidden) list.push([x, y, z, c]);
      });
      const mesh = new THREE.InstancedMesh(cubeGeo, voxelMat, list.length);
      list.forEach(([x, y, z, c], j) => {
        m4.makeTranslation(x + 0.5 - pv[0], y + 0.5 - pv[1], z + 0.5 - pv[2]);
        mesh.setMatrixAt(j, m4);
        col.setHex(c).multiplyScalar(0.93 + hashVoxel(x + seed, y, z) * 0.1);
        mesh.setColorAt(j, col);
      });
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      pg.add(mesh);
    }
    parts[name] = pg;
  });

  Object.keys(parts).forEach((name) => {
    const par = PARENT[name];
    const pv = PIVOT[name];
    if (par) {
      const pp = PIVOT[par];
      parts[name].position.set(pv[0] - pp[0], pv[1] - pp[1], pv[2] - pp[2]);
      parts[par].add(parts[name]);
    } else {
      parts[name].position.set(pv[0], pv[1], pv[2]);
      driverRoot.add(parts[name]);
    }
    partBaseY[name] = parts[name].position.y;
  });

  // Fixed seated driving pose base
  parts.legL.rotation.x = -1.45;
  parts.legR.rotation.x = -1.45;
  parts.armL.rotation.x = -1.15;
  parts.armR.rotation.x = -1.15;
  parts.armL.rotation.z = -0.06;
  parts.armR.rotation.z = 0.06;

  // Face plates
  const f = { ey: 14, my: 10, ez: 3, mz: 3, ...(def.face ?? {}) };
  const eyes: Record<string, THREE.InstancedMesh> = {};
  const mouths: Record<string, THREE.InstancedMesh> = {};
  const fx: Record<string, THREE.InstancedMesh> = {};

  const makePlate = (px: FacePx[], zLayer: number): THREE.InstancedMesh => {
    const pv = PIVOT.head;
    const mesh = new THREE.InstancedMesh(plateGeo, voxelMat, px.length);
    px.forEach(([x, y, c], j) => {
      m4.makeTranslation(x + 0.5 - pv[0], y + 0.5 - pv[1], zLayer + 1 + 0.14 - pv[2]);
      mesh.setMatrixAt(j, m4);
      col.setHex(c);
      mesh.setColorAt(j, col);
    });
    mesh.visible = false;
    return mesh;
  };

  ALL_EXPRS.forEach((e) => {
    eyes[e] = makePlate(eyesFor(e, f.ey), f.ez);
    parts.head.add(eyes[e]);
    mouths[e] = makePlate(mouthFor(e, f.my), f.mz);
    parts.head.add(mouths[e]);
    const extra = fxFor(e, f.ey, f.my);
    if (extra.length > 0) {
      fx[e] = makePlate(extra, 3);
      parts.head.add(fx[e]);
    }
  });
  eyes.blink = makePlate(eyesFor('blink', f.ey), f.ez);
  parts.head.add(eyes.blink);

  let currentExpr: ExprId = def.defaultExpr;
  let blinking = 0;
  let blinkIn = 2.0;

  const setExpression = (e: ExprId) => {
    if (currentExpr === e && blinking <= 0) return;
    eyes[currentExpr].visible = false;
    mouths[currentExpr].visible = false;
    if (fx[currentExpr]) fx[currentExpr].visible = false;
    eyes.blink.visible = false;
    blinking = 0;
    currentExpr = e;
    eyes[e].visible = true;
    mouths[e].visible = true;
    if (fx[e]) fx[e].visible = true;
  };
  eyes[currentExpr].visible = true;
  mouths[currentExpr].visible = true;
  if (fx[currentExpr]) fx[currentExpr].visible = true;

  // Build Voxel Kart body matching driver palette (exact Voxel Zoo proportions)
  const car = new THREE.Group();
  inner.add(car);

  const c1 = def.primaryColor;
  const c2 = def.accentColor;

  const makeBoxMat = (color: number, emissive = 0, emissiveIntensity = 0) =>
    trackMat(
      new THREE.MeshLambertMaterial(
        emissive
          ? { color, emissive, emissiveIntensity }
          : { color }
      )
    );

  const addBox = (
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.Material,
    parent: THREE.Object3D = car
  ) => {
    const geo = trackGeo(new THREE.BoxGeometry(w, h, d));
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
  };

  const chassisMat = makeBoxMat(0x2a2f3d);
  const bodyMat = makeBoxMat(c1);
  const stripeMat = makeBoxMat(c2);
  const bumperMat = makeBoxMat(0xdde2ea);
  const headlightMat = makeBoxMat(0xfff6b8, 0xffe066, 1.4);
  const taillightMat = makeBoxMat(0xff4242, 0xff2222, 0.7);
  const wheelMat = makeBoxMat(0x1b1f2a);
  const hubMat = makeBoxMat(0xe6eaf2);
  const exhaustMat = makeBoxMat(0x4b5563);
  const glowTipMat = makeBoxMat(0x38e8ff, 0x38e8ff, 0.25);

  addBox(17, 1, 22, 0, 1.5, 1, chassisMat);
  addBox(1, 2.5, 22, -8, 3.25, 1, bodyMat);
  addBox(1, 2.5, 22, 8, 3.25, 1, bodyMat);
  addBox(17, 3.5, 7.5, 0, 3.75, 8.25, bodyMat);
  addBox(5, 0.35, 7.5, 0, 5.65, 8.25, stripeMat);
  addBox(17, 2.5, 2, 0, 3.25, -9, bodyMat);
  addBox(9, 2, 7, 0, 2, -1, stripeMat);
  addBox(17, 1, 1.5, 0, 1.5, 12.5, bumperMat);

  // Twin rear voxel exhaust pipes with boost glow rings
  [-3.8, 3.8].forEach((ex) => {
    addBox(2.2, 2.2, 2.8, ex, 3.6, -10.8, exhaustMat);
    addBox(1.6, 1.6, 0.6, ex, 3.6, -12.3, glowTipMat, car);
  });

  // Headlights & Taillights
  [-5.5, 5.5].forEach((lx) => {
    addBox(2.2, 1.5, 0.6, lx, 4, 12.1, headlightMat, car);
    addBox(2.4, 1.1, 0.6, lx, 3.5, -10.1, taillightMat, car);
  });

  // Wheels (local +Z is forward, +X is left, -X is right)
  const spinGroups: THREE.Group[] = [];
  const steerGroups: THREE.Group[] = [];
  const tireGeo = trackGeo(new THREE.CylinderGeometry(2.5, 2.5, 2.1, 8));

  (
    [
      [-9, -5],
      [9, -5],
      [-9, 9],
      [9, 9],
    ] as const
  ).forEach(([x, z]) => {
    const steerG = new THREE.Group();
    steerG.position.set(x, 2.5, z);
    const spinG = new THREE.Group();
    steerG.add(spinG);

    const tire = new THREE.Mesh(tireGeo, wheelMat);
    tire.rotation.z = Math.PI / 2;
    spinG.add(tire);
    addBox(2.3, 0.9, 4, 0, 0, 0, hubMat, spinG);

    car.add(steerG);
    spinGroups.push(spinG);
    if (z > 0) steerGroups.push(steerG);
  });

  // Steering wheel
  const steeringMount = new THREE.Group();
  steeringMount.position.set(0, 7.6, 4.6);
  steeringMount.rotation.x = -0.6;
  car.add(steeringMount);
  const steeringWheel = new THREE.Group();
  steeringMount.add(steeringWheel);
  addBox(8, 0.7, 0.7, 0, 3, 0, chassisMat, steeringWheel);
  addBox(8, 0.7, 0.7, 0, -3, 0, chassisMat, steeringWheel);
  addBox(0.7, 6.7, 0.7, -4, 0, 0, chassisMat, steeringWheel);
  addBox(0.7, 6.7, 0.7, 4, 0, 0, chassisMat, steeringWheel);

  // Subtle voxel boost / drift spark trail attached inside car local space (cheap InstancedMesh)
  const SPARK_COUNT = 24;
  const sparkGeo = trackGeo(new THREE.BoxGeometry(0.9, 0.9, 0.9));
  const sparkMat = trackMat(new THREE.MeshBasicMaterial({ color: 0xffffff }));
  const sparkMesh = new THREE.InstancedMesh(sparkGeo, sparkMat, SPARK_COUNT);
  sparkMesh.frustumCulled = false;
  inner.add(sparkMesh);

  const sparks: SparkParticle[] = Array.from({ length: SPARK_COUNT }, () => ({
    x: 0,
    y: -100,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    life: 0,
    maxLife: 0.4,
    color: new THREE.Color(0x38e8ff),
  }));
  let sparkCursor = 0;
  let sparkSpawnAccum = 0;

  // Hide sparks initially
  m4.makeScale(0, 0, 0);
  for (let i = 0; i < SPARK_COUNT; i++) {
    sparkMesh.setMatrixAt(i, m4);
    sparkMesh.setColorAt(i, sparks[i].color);
  }
  sparkMesh.instanceMatrix.needsUpdate = true;

  const update = (s: KartAnimState) => {
    const absSpeed = Math.min(1.4, Math.abs(s.speedRatio));
    // Note: in local kart space (+Z forward, +X left, -X right), turning RIGHT (+steerAngle) rotates wheels negative Y
    const wheelSteer = -s.steerAngle;

    for (let i = 0; i < spinGroups.length; i++) {
      spinGroups[i].rotation.x = s.wheelSpin;
    }
    for (let i = 0; i < steerGroups.length; i++) {
      steerGroups[i].rotation.y = wheelSteer;
    }
    steeringWheel.rotation.z = -wheelSteer * 3.0;

    // Driver body bounce & corner lean
    const vib = absSpeed > 0.04 ? Math.sin(s.wheelSpin * 0.55) * 0.14 * absSpeed : Math.sin(s.time * 2.2) * 0.08;
    parts.body.position.y = partBaseY.body + vib;
    parts.body.rotation.z = THREE.MathUtils.lerp(parts.body.rotation.z, -s.steerAngle * 0.35, 0.18);
    parts.body.rotation.x = THREE.MathUtils.lerp(parts.body.rotation.x, s.boosting ? 0.14 : s.braking ? -0.09 : 0, 0.14);

    // Exhaust & taillight glow feedback
    glowTipMat.emissiveIntensity = s.boosting ? 3.2 : s.drifting ? 1.8 : 0.25 + absSpeed * 0.6;
    glowTipMat.emissive.setHex(s.boosting ? 0x38e8ff : s.drifting ? 0xffb703 : 0x38e8ff);
    taillightMat.emissiveIntensity = s.braking ? 3.0 : 0.65;

    // Dynamic expression reacting to driving state
    let targetExpr: ExprId = def.defaultExpr;
    if (s.wallHit) targetExpr = 'surprised';
    else if (s.boosting) targetExpr = 'surprised';
    else if (s.drifting) targetExpr = 'angry';
    else if (absSpeed > 0.8) targetExpr = 'happy';

    if (targetExpr !== currentExpr && blinking <= 0) {
      setExpression(targetExpr);
    }

    const hp = HEAD_POSE[currentExpr];
    parts.head.rotation.x = THREE.MathUtils.lerp(parts.head.rotation.x, hp[0], 0.12);
    parts.head.rotation.z = THREE.MathUtils.lerp(parts.head.rotation.z, hp[1] - s.steerAngle * 0.22, 0.14);

    // Occasional blinking when cruising calmly
    if (currentExpr === 'neutral' || currentExpr === 'happy' || currentExpr === 'surprised') {
      if (blinking > 0) {
        blinking -= s.dt;
        if (blinking <= 0) {
          eyes.blink.visible = false;
          eyes[currentExpr].visible = true;
        }
      } else {
        blinkIn -= s.dt;
        if (blinkIn <= 0) {
          blinkIn = 2.4 + Math.random() * 3.2;
          blinking = 0.12;
          eyes.blink.visible = true;
          eyes[currentExpr].visible = false;
        }
      }
    }

    // Spawn drift sparks & turbo exhaust cubes
    if (s.drifting || s.boosting) {
      sparkSpawnAccum += s.dt * (s.boosting ? 50 : 32);
      while (sparkSpawnAccum >= 1) {
        sparkSpawnAccum -= 1;
        const p = sparks[sparkCursor];
        sparkCursor = (sparkCursor + 1) % SPARK_COUNT;
        const side = sparkCursor % 2 === 0 ? -1 : 1;
        if (s.boosting) {
          p.x = side * 3.8 + (Math.random() - 0.5) * 1.4;
          p.y = 3.6 + (Math.random() - 0.5) * 1.2;
          p.z = -12.6;
          p.vx = (Math.random() - 0.5) * 6;
          p.vy = 2 + Math.random() * 4;
          p.vz = -28 - Math.random() * 14;
          p.maxLife = 0.32;
          p.color.setHex(sparkCursor % 3 === 0 ? 0xffffff : 0x38e8ff);
        } else {
          p.x = side * 9.0 + (Math.random() - 0.5) * 1.5;
          p.y = 0.6;
          p.z = -5.5;
          p.vx = side * (6 + Math.random() * 6);
          p.vy = 4 + Math.random() * 7;
          p.vz = -14 - Math.random() * 10;
          p.maxLife = 0.35;
          p.color.setHex(sparkCursor % 2 === 0 ? 0xffbe0b : 0xff6b35);
        }
        p.life = p.maxLife;
      }
    }

    for (let i = 0; i < SPARK_COUNT; i++) {
      const p = sparks[i];
      if (p.life > 0) {
        p.life -= s.dt;
        p.x += p.vx * s.dt;
        p.y += p.vy * s.dt;
        p.z += p.vz * s.dt;
        p.vy -= 18 * s.dt;
        const sc = Math.max(0.01, (p.life / p.maxLife) * (s.boosting ? 1.55 : 1.15));
        m4.compose(
          new THREE.Vector3(p.x, Math.max(0.3, p.y), p.z),
          new THREE.Quaternion(),
          new THREE.Vector3(sc, sc, sc)
        );
        sparkMesh.setMatrixAt(i, m4);
        sparkMesh.setColorAt(i, p.color);
      } else {
        m4.makeScale(0, 0, 0);
        sparkMesh.setMatrixAt(i, m4);
      }
    }
    sparkMesh.instanceMatrix.needsUpdate = true;
    if (sparkMesh.instanceColor) sparkMesh.instanceColor.needsUpdate = true;
  };

  const dispose = () => {
    shadowTex.dispose();
    geometries.forEach((g) => g.dispose());
    materials.forEach((m) => m.dispose());
  };

  return {
    group,
    animalId: def.id,
    update,
    setExpression,
    dispose,
  };
}
