/**
 * Pure face-culled voxel mesher with 4-level baked corner Ambient Occlusion (AO).
 * Produces crisp MagicaVoxel-style crease shadows with ~85% fewer triangles than raw boxes.
 * Zero Three.js or DOM dependencies so it is fast and unit-testable.
 */

export interface VoxelColorRGB {
  r: number; // 0..1 linear-ish sRGB channel
  g: number;
  b: number;
}

export interface VoxelMeshData {
  positions: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
  indices: Uint32Array;
  faceCount: number;
  voxelCount: number;
}

export class VoxelGrid {
  private readonly voxels = new Map<string, number>();
  private readonly palette: VoxelColorRGB[] = [{ r: 1, g: 1, b: 1 }]; // index 0 unused (empty)
  private readonly colorToIndex = new Map<string, number>();

  private key(x: number, y: number, z: number): string {
    return `${x},${y},${z}`;
  }

  private getOrAddColorIndex(hex: number): number {
    const k = String(hex);
    const existing = this.colorToIndex.get(k);
    if (existing !== undefined) return existing;
    const r = ((hex >> 16) & 255) / 255;
    const g = ((hex >> 8) & 255) / 255;
    const b = (hex & 255) / 255;
    // Convert sRGB byte -> approximate linear for Three.js vertex colors
    const toLin = (c: number) => Math.pow(c, 2.2);
    const idx = this.palette.length;
    this.palette.push({ r: toLin(r), g: toLin(g), b: toLin(b) });
    this.colorToIndex.set(k, idx);
    return idx;
  }

  set(x: number, y: number, z: number, hexColor: number): void {
    const ix = Math.round(x);
    const iy = Math.round(y);
    const iz = Math.round(z);
    this.voxels.set(this.key(ix, iy, iz), this.getOrAddColorIndex(hexColor));
  }

  delete(x: number, y: number, z: number): void {
    this.voxels.delete(this.key(Math.round(x), Math.round(y), Math.round(z)));
  }

  has(x: number, y: number, z: number): boolean {
    return this.voxels.has(this.key(x, y, z));
  }

  getColor(idx: number): VoxelColorRGB {
    return this.palette[idx] ?? this.palette[0];
  }

  get size(): number {
    return this.voxels.size;
  }

  entries(): IterableIterator<[string, number]> {
    return this.voxels.entries();
  }
}

interface FaceDef {
  dir: [number, number, number];
  /**
   * 4 corners in CCW order when looking AT the face from outside (right-handed outward normal).
   */
  corners: [
    [number, number, number],
    [number, number, number],
    [number, number, number],
    [number, number, number]
  ];
  /**
   * Subtle directional face shade to reinforce voxel silhouette legibility.
   */
  faceShade: number;
  /**
   * Side axes used to sample the 3 neighbor voxels for baked corner AO.
   */
  aoOffsets: Array<[[number, number, number], [number, number, number], [number, number, number]]>;
}

const FACES: readonly FaceDef[] = [
  // +Y (top)
  {
    dir: [0, 1, 0],
    corners: [
      [0, 1, 1],
      [1, 1, 1],
      [1, 1, 0],
      [0, 1, 0],
    ],
    faceShade: 1.0,
    aoOffsets: [
      [[-1, 1, 0], [0, 1, 1], [-1, 1, 1]],
      [[1, 1, 0], [0, 1, 1], [1, 1, 1]],
      [[1, 1, 0], [0, 1, -1], [1, 1, -1]],
      [[-1, 1, 0], [0, 1, -1], [-1, 1, -1]],
    ],
  },
  // -Y (bottom)
  {
    dir: [0, -1, 0],
    corners: [
      [0, 0, 0],
      [1, 0, 0],
      [1, 0, 1],
      [0, 0, 1],
    ],
    faceShade: 0.62,
    aoOffsets: [
      [[-1, -1, 0], [0, -1, -1], [-1, -1, -1]],
      [[1, -1, 0], [0, -1, -1], [1, -1, -1]],
      [[1, -1, 0], [0, -1, 1], [1, -1, 1]],
      [[-1, -1, 0], [0, -1, 1], [-1, -1, 1]],
    ],
  },
  // +X (right)
  {
    dir: [1, 0, 0],
    corners: [
      [1, 0, 1],
      [1, 0, 0],
      [1, 1, 0],
      [1, 1, 1],
    ],
    faceShade: 0.88,
    aoOffsets: [
      [[1, -1, 0], [1, 0, 1], [1, -1, 1]],
      [[1, -1, 0], [1, 0, -1], [1, -1, -1]],
      [[1, 1, 0], [1, 0, -1], [1, 1, -1]],
      [[1, 1, 0], [1, 0, 1], [1, 1, 1]],
    ],
  },
  // -X (left)
  {
    dir: [-1, 0, 0],
    corners: [
      [0, 0, 0],
      [0, 0, 1],
      [0, 1, 1],
      [0, 1, 0],
    ],
    faceShade: 0.78,
    aoOffsets: [
      [[-1, -1, 0], [-1, 0, -1], [-1, -1, -1]],
      [[-1, -1, 0], [-1, 0, 1], [-1, -1, 1]],
      [[-1, 1, 0], [-1, 0, 1], [-1, 1, 1]],
      [[-1, 1, 0], [-1, 0, -1], [-1, 1, -1]],
    ],
  },
  // +Z (front)
  {
    dir: [0, 0, 1],
    corners: [
      [0, 0, 1],
      [1, 0, 1],
      [1, 1, 1],
      [0, 1, 1],
    ],
    faceShade: 0.92,
    aoOffsets: [
      [[-1, 0, 1], [0, -1, 1], [-1, -1, 1]],
      [[1, 0, 1], [0, -1, 1], [1, -1, 1]],
      [[1, 0, 1], [0, 1, 1], [1, 1, 1]],
      [[-1, 0, 1], [0, 1, 1], [-1, 1, 1]],
    ],
  },
  // -Z (back)
  {
    dir: [0, 0, -1],
    corners: [
      [1, 0, 0],
      [0, 0, 0],
      [0, 1, 0],
      [1, 1, 0],
    ],
    faceShade: 0.74,
    aoOffsets: [
      [[1, 0, -1], [0, -1, -1], [1, -1, -1]],
      [[-1, 0, -1], [0, -1, -1], [-1, -1, -1]],
      [[-1, 0, -1], [0, 1, -1], [-1, 1, -1]],
      [[1, 0, -1], [0, 1, -1], [1, 1, -1]],
    ],
  },
];

// Soft voxel ambient occlusion curve: level 0 = deep corner, 3 = fully exposed
const AO_CURVE = [0.46, 0.68, 0.85, 1.0] as const;

function computeVertexAO(side1: boolean, side2: boolean, corner: boolean): number {
  if (side1 && side2) return AO_CURVE[0];
  const occluders = (side1 ? 1 : 0) + (side2 ? 1 : 0) + (corner ? 1 : 0);
  return AO_CURVE[3 - occluders];
}

export interface MeshOptions {
  voxelSize?: number;
  enableAO?: boolean;
  /** Subtle deterministic brightness jitter per voxel for tactile handcrafted richness */
  colorJitter?: number;
  /** Emissive/unshaded flag (skips faceShade/AO for glowing crystal cores) */
  unshaded?: boolean;
  /** Merge coplanar adjacent faces sharing identical color, AO, and jitter bucket (default true) */
  greedy?: boolean;
}

function voxelHash(x: number, y: number, z: number): number {
  let n = Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791);
  n = (n ^ (n >>> 13)) >>> 0;
  return ((Math.imul(n, 1274126177) >>> 0) % 1000) / 1000;
}

interface GreedyAxisDef {
  dir: [number, number, number];
  nAxis: 0 | 1 | 2;
  nOffset: 0 | 1;
  uAxis: 0 | 1 | 2;
  vAxis: 0 | 1 | 2;
  // Ensures uDir x vDir === dir (right-handed outward CCW winding)
  faceShade: number;
  aoOffsets: Array<[[number, number, number], [number, number, number], [number, number, number]]>;
}

const GREEDY_FACES: readonly GreedyAxisDef[] = [
  // +Y: u=+Z, v=+X (Z x X = +Y)
  {
    dir: [0, 1, 0],
    nAxis: 1,
    nOffset: 1,
    uAxis: 2,
    vAxis: 0,
    faceShade: 1.0,
    aoOffsets: [
      [[0, 1, -1], [-1, 1, 0], [-1, 1, -1]],
      [[0, 1, 1], [-1, 1, 0], [-1, 1, 1]],
      [[0, 1, 1], [1, 1, 0], [1, 1, 1]],
      [[0, 1, -1], [1, 1, 0], [1, 1, -1]],
    ],
  },
  // -Y: u=+X, v=+Z (X x Z = -Y)
  {
    dir: [0, -1, 0],
    nAxis: 1,
    nOffset: 0,
    uAxis: 0,
    vAxis: 2,
    faceShade: 0.62,
    aoOffsets: [
      [[-1, -1, 0], [0, -1, -1], [-1, -1, -1]],
      [[1, -1, 0], [0, -1, -1], [1, -1, -1]],
      [[1, -1, 0], [0, -1, 1], [1, -1, 1]],
      [[-1, -1, 0], [0, -1, 1], [-1, -1, 1]],
    ],
  },
  // +X: u=+Y, v=+Z (Y x Z = +X)
  {
    dir: [1, 0, 0],
    nAxis: 0,
    nOffset: 1,
    uAxis: 1,
    vAxis: 2,
    faceShade: 0.88,
    aoOffsets: [
      [[1, -1, 0], [1, 0, -1], [1, -1, -1]],
      [[1, 1, 0], [1, 0, -1], [1, 1, -1]],
      [[1, 1, 0], [1, 0, 1], [1, 1, 1]],
      [[1, -1, 0], [1, 0, 1], [1, -1, 1]],
    ],
  },
  // -X: u=+Z, v=+Y (Z x Y = -X)
  {
    dir: [-1, 0, 0],
    nAxis: 0,
    nOffset: 0,
    uAxis: 2,
    vAxis: 1,
    faceShade: 0.78,
    aoOffsets: [
      [[-1, 0, -1], [-1, -1, 0], [-1, -1, -1]],
      [[-1, 0, 1], [-1, -1, 0], [-1, -1, 1]],
      [[-1, 0, 1], [-1, 1, 0], [-1, 1, 1]],
      [[-1, 0, -1], [-1, 1, 0], [-1, 1, -1]],
    ],
  },
  // +Z: u=+X, v=+Y (X x Y = +Z)
  {
    dir: [0, 0, 1],
    nAxis: 2,
    nOffset: 1,
    uAxis: 0,
    vAxis: 1,
    faceShade: 0.92,
    aoOffsets: [
      [[-1, 0, 1], [0, -1, 1], [-1, -1, 1]],
      [[1, 0, 1], [0, -1, 1], [1, -1, 1]],
      [[1, 0, 1], [0, 1, 1], [1, 1, 1]],
      [[-1, 0, 1], [0, 1, 1], [-1, 1, 1]],
    ],
  },
  // -Z: u=+Y, v=+X (Y x X = -Z)
  {
    dir: [0, 0, -1],
    nAxis: 2,
    nOffset: 0,
    uAxis: 1,
    vAxis: 0,
    faceShade: 0.74,
    aoOffsets: [
      [[0, -1, -1], [-1, 0, -1], [-1, -1, -1]],
      [[0, 1, -1], [-1, 0, -1], [-1, 1, -1]],
      [[0, 1, -1], [1, 0, -1], [1, 1, -1]],
      [[0, -1, -1], [1, 0, -1], [1, -1, -1]],
    ],
  },
];

export function meshVoxelGrid(grid: VoxelGrid, options: MeshOptions = {}): VoxelMeshData {
  const voxelSize = options.voxelSize ?? 1;
  const enableAO = options.enableAO ?? true;
  const colorJitter = options.colorJitter ?? 0.04;
  const unshaded = options.unshaded ?? false;
  const greedy = options.greedy ?? true;

  if (grid.size === 0) {
    return {
      positions: new Float32Array(0),
      normals: new Float32Array(0),
      colors: new Float32Array(0),
      indices: new Uint32Array(0),
      faceCount: 0,
      voxelCount: 0,
    };
  }

  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  let faceCount = 0;

  if (!greedy) {
    for (const [k, colorIdx] of grid.entries()) {
      const firstComma = k.indexOf(',');
      const secondComma = k.indexOf(',', firstComma + 1);
      const x = parseInt(k.slice(0, firstComma), 10);
      const y = parseInt(k.slice(firstComma + 1, secondComma), 10);
      const z = parseInt(k.slice(secondComma + 1), 10);

      const baseColor = grid.getColor(colorIdx);
      const jitter = unshaded ? 1 : 1 + (voxelHash(x, y, z) - 0.5) * 2 * colorJitter;

      for (let f = 0; f < 6; f++) {
        const face = FACES[f];
        if (grid.has(x + face.dir[0], y + face.dir[1], z + face.dir[2])) continue;

        const baseVertex = positions.length / 3;
        const shade = unshaded ? 1 : face.faceShade;
        const aos: [number, number, number, number] = [1, 1, 1, 1];

        for (let c = 0; c < 4; c++) {
          const corner = face.corners[c];
          positions.push(
            (x + corner[0]) * voxelSize,
            (y + corner[1]) * voxelSize,
            (z + corner[2]) * voxelSize
          );
          normals.push(face.dir[0], face.dir[1], face.dir[2]);

          let ao = 1.0;
          if (enableAO && !unshaded) {
            const [s1, s2, cr] = face.aoOffsets[c];
            ao = computeVertexAO(
              grid.has(x + s1[0], y + s1[1], z + s1[2]),
              grid.has(x + s2[0], y + s2[1], z + s2[2]),
              grid.has(x + cr[0], y + cr[1], z + cr[2])
            );
          }
          aos[c] = ao;

          const mul = shade * ao * jitter;
          colors.push(
            Math.min(1, baseColor.r * mul),
            Math.min(1, baseColor.g * mul),
            Math.min(1, baseColor.b * mul)
          );
        }

        if (aos[0] + aos[2] < aos[1] + aos[3]) {
          indices.push(baseVertex + 1, baseVertex + 2, baseVertex + 3);
          indices.push(baseVertex + 1, baseVertex + 3, baseVertex + 0);
        } else {
          indices.push(baseVertex + 0, baseVertex + 1, baseVertex + 2);
          indices.push(baseVertex + 0, baseVertex + 2, baseVertex + 3);
        }
        faceCount++;
      }
    }
  } else {
    // Parse entries once for fast slice-based greedy meshing
    const parsed: Array<[number, number, number, number]> = [];
    for (const [k, colorIdx] of grid.entries()) {
      const c1 = k.indexOf(',');
      const c2 = k.indexOf(',', c1 + 1);
      parsed.push([
        parseInt(k.slice(0, c1), 10),
        parseInt(k.slice(c1 + 1, c2), 10),
        parseInt(k.slice(c2 + 1), 10),
        colorIdx,
      ]);
    }

    const emitQuad = (
      gf: GreedyAxisDef,
      d: number,
      u0: number,
      v0: number,
      w: number,
      h: number,
      colorIdx: number,
      jitter: number,
      aos: [number, number, number, number]
    ) => {
      const baseVertex = positions.length / 3;
      const baseColor = grid.getColor(colorIdx);
      const shade = unshaded ? 1 : gf.faceShade;
      const nCoord = (d + gf.nOffset) * voxelSize;
      const coordsU = [u0 * voxelSize, (u0 + w) * voxelSize, (u0 + w) * voxelSize, u0 * voxelSize];
      const coordsV = [v0 * voxelSize, v0 * voxelSize, (v0 + h) * voxelSize, (v0 + h) * voxelSize];
      const pt: [number, number, number] = [0, 0, 0];

      for (let c = 0; c < 4; c++) {
        pt[gf.nAxis] = nCoord;
        pt[gf.uAxis] = coordsU[c];
        pt[gf.vAxis] = coordsV[c];
        positions.push(pt[0], pt[1], pt[2]);
        normals.push(gf.dir[0], gf.dir[1], gf.dir[2]);
        const mul = shade * aos[c] * jitter;
        colors.push(
          Math.min(1, baseColor.r * mul),
          Math.min(1, baseColor.g * mul),
          Math.min(1, baseColor.b * mul)
        );
      }
      if (aos[0] + aos[2] < aos[1] + aos[3]) {
        indices.push(baseVertex + 1, baseVertex + 2, baseVertex + 3);
        indices.push(baseVertex + 1, baseVertex + 3, baseVertex + 0);
      } else {
        indices.push(baseVertex + 0, baseVertex + 1, baseVertex + 2);
        indices.push(baseVertex + 0, baseVertex + 2, baseVertex + 3);
      }
      faceCount++;
    };

    for (let f = 0; f < 6; f++) {
      const gf = GREEDY_FACES[f];
      // Group visible faces into slices by normal coordinate d
      const slices = new Map<number, Map<string, { colorIdx: number; jitter: number; mergeKey: string; aos: [number, number, number, number]; u: number; v: number }>>();

      for (let i = 0; i < parsed.length; i++) {
        const vx = parsed[i][0];
        const vy = parsed[i][1];
        const vz = parsed[i][2];
        const colorIdx = parsed[i][3];

        if (grid.has(vx + gf.dir[0], vy + gf.dir[1], vz + gf.dir[2])) continue;

        const d = gf.nAxis === 0 ? vx : gf.nAxis === 1 ? vy : vz;
        const u = gf.uAxis === 0 ? vx : gf.uAxis === 1 ? vy : vz;
        const v = gf.vAxis === 0 ? vx : gf.vAxis === 1 ? vy : vz;

        const aos: [number, number, number, number] = [1, 1, 1, 1];
        if (enableAO && !unshaded) {
          for (let c = 0; c < 4; c++) {
            const [s1, s2, cr] = gf.aoOffsets[c];
            aos[c] = computeVertexAO(
              grid.has(vx + s1[0], vy + s1[1], vz + s1[2]),
              grid.has(vx + s2[0], vy + s2[1], vz + s2[2]),
              grid.has(vx + cr[0], vy + cr[1], vz + cr[2])
            );
          }
        }

        // Quantize jitter into 2 subtle tonal buckets so greedy meshing merges large flat spans
        // while keeping gentle voxel texture variation.
        const jitterBucket = unshaded || colorJitter <= 0 ? 0 : voxelHash(vx, vy, vz) > 0.5 ? 1 : -1;
        const jitter = unshaded || colorJitter <= 0 ? 1 : 1 + jitterBucket * (colorJitter * 0.45);
        const uniformAO = aos[0] === aos[1] && aos[1] === aos[2] && aos[2] === aos[3];

        if (!uniformAO) {
          // Non-uniform AO face emits directly so crease shading stays razor-sharp
          emitQuad(gf, d, u, v, 1, 1, colorIdx, jitter, aos);
          continue;
        }

        const mergeKey = `${colorIdx}|${jitterBucket}|${aos[0].toFixed(2)}`;
        let slice = slices.get(d);
        if (!slice) {
          slice = new Map();
          slices.set(d, slice);
        }
        slice.set(`${u},${v}`, { colorIdx, jitter, mergeKey, aos, u, v });
      }

      // Greedy rectangle sweep per slice
      for (const [d, slice] of slices.entries()) {
        const items = Array.from(slice.values()).sort((a, b) => (a.v !== b.v ? a.v - b.v : a.u - b.u));
        for (let i = 0; i < items.length; i++) {
          const cell = items[i];
          const startKey = `${cell.u},${cell.v}`;
          if (!slice.has(startKey)) continue;

          // Expand width along +u
          let w = 1;
          while (true) {
            const nextCell = slice.get(`${cell.u + w},${cell.v}`);
            if (!nextCell || nextCell.mergeKey !== cell.mergeKey) break;
            w++;
          }

          // Expand height along +v while full row matches mergeKey
          let h = 1;
          outer: while (true) {
            for (let du = 0; du < w; du++) {
              const rowCell = slice.get(`${cell.u + du},${cell.v + h}`);
              if (!rowCell || rowCell.mergeKey !== cell.mergeKey) break outer;
            }
            h++;
          }

          // Remove consumed cells from slice map
          for (let dv = 0; dv < h; dv++) {
            for (let du = 0; du < w; du++) {
              slice.delete(`${cell.u + du},${cell.v + dv}`);
            }
          }

          emitQuad(gf, d, cell.u, cell.v, w, h, cell.colorIdx, cell.jitter, cell.aos);
        }
      }
    }
  }

  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    colors: new Float32Array(colors),
    indices: new Uint32Array(indices),
    faceCount,
    voxelCount: grid.size,
  };
}
