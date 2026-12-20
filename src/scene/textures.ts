import * as THREE from 'three';
import { createSeededRandom } from './seededRandom';

export interface ProceduralTextureSet {
  roadAlbedo: THREE.CanvasTexture;
  roadRoughness: THREE.CanvasTexture;
  roadBump: THREE.CanvasTexture;
  roadNormal: THREE.CanvasTexture;
  roadEmissive: THREE.CanvasTexture;
  deckSideAlbedo: THREE.CanvasTexture;
  deckSideRoughness: THREE.CanvasTexture;
  deckSideEmissive: THREE.CanvasTexture;
  finishBanner: THREE.CanvasTexture;
  chevronSign: THREE.CanvasTexture;
  startGridDecal: THREE.CanvasTexture;
  dispose: () => void;
}

function configureTexture(
  tex: THREE.CanvasTexture,
  isColor: boolean,
  maxAnisotropy: number,
  wrapS: THREE.Wrapping = THREE.RepeatWrapping,
  wrapT: THREE.Wrapping = THREE.RepeatWrapping
): THREE.CanvasTexture {
  tex.wrapS = wrapS;
  tex.wrapT = wrapT;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = Math.min(16, maxAnisotropy);
  if (isColor) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  tex.needsUpdate = true;
  return tex;
}

function clampByte(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Tileable 2D value noise using a periodic hash grid for organic smooth asphalt grain.
 */
function createTileableNoiseGrid(gridSize: number, seed: number): Float32Array {
  const rng = createSeededRandom(seed);
  const grid = new Float32Array(gridSize * gridSize);
  for (let i = 0; i < grid.length; i++) grid[i] = rng();
  return grid;
}

function sampleTileableNoise(grid: Float32Array, gridSize: number, u: number, v: number): number {
  const fx = ((u % 1) + 1) % 1 * gridSize;
  const fy = ((v % 1) + 1) % 1 * gridSize;
  const x0 = Math.floor(fx) % gridSize;
  const y0 = Math.floor(fy) % gridSize;
  const x1 = (x0 + 1) % gridSize;
  const y1 = (y0 + 1) % gridSize;
  const tx = fx - Math.floor(fx);
  const ty = fy - Math.floor(fy);
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);

  const a = grid[y0 * gridSize + x0];
  const b = grid[y0 * gridSize + x1];
  const c = grid[y1 * gridSize + x0];
  const d = grid[y1 * gridSize + x1];

  return (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy;
}

/**
 * Converts a scalar height buffer (0..1) into a tileable tangent-space normal map CanvasTexture.
 */
function heightBufferToNormalCanvas(
  height: Float32Array,
  width: number,
  heightPx: number,
  strength: number
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = heightPx;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(width, heightPx);
  const data = img.data;

  const at = (x: number, y: number) => {
    const wx = ((x % width) + width) % width;
    const wy = ((y % heightPx) + heightPx) % heightPx;
    return height[wy * width + wx];
  };

  for (let y = 0; y < heightPx; y++) {
    for (let x = 0; x < width; x++) {
      // Tileable Sobel gradient
      const tl = at(x - 1, y - 1);
      const t = at(x, y - 1);
      const tr = at(x + 1, y - 1);
      const l = at(x - 1, y);
      const r = at(x + 1, y);
      const bl = at(x - 1, y + 1);
      const b = at(x, y + 1);
      const br = at(x + 1, y + 1);

      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      const dz = 1.0;
      const invLen = 1 / Math.sqrt(dx * dx + dy * dy + dz * dz);

      const idx = (y * width + x) * 4;
      data[idx] = clampByte((-dx * invLen * 0.5 + 0.5) * 255);
      data[idx + 1] = clampByte((-dy * invLen * 0.5 + 0.5) * 255);
      data[idx + 2] = clampByte((dz * invLen * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

/**
 * Generates high-resolution smooth stylized mid-poly PBR textures for the racing road deck,
 * sculpted viaduct fascia panels, start/finish banner, start grid decal, and chevron signs.
 */
export function createProceduralTextures(renderer: THREE.WebGLRenderer): ProceduralTextureSet {
  const maxAniso = renderer.capabilities.getMaxAnisotropy();

  // Tileable noise octaves for smooth organic asphalt (zero blocky tile seams)
  const noiseCoarse = createTileableNoiseGrid(16, 4109);
  const noiseMid = createTileableNoiseGrid(48, 8217);
  const noiseFine = createTileableNoiseGrid(128, 12341);

  // 1. Mid-Poly Stylized PBR Asphalt Road (512x512)
  // Renders immediately with procedural fallback, then composites the lightweight
  // generated asphalt image (/src/assets/images/asphalt_road_tile_512.jpg, 23 KB)
  // seamlessly into albedo, roughness, bump, and normal maps once loaded.
  const rw = 512;
  const rh = 512;

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = rw;
  albedoCanvas.height = rh;
  const aCtx = albedoCanvas.getContext('2d')!;
  const aImg = aCtx.createImageData(rw, rh);

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = rw;
  roughCanvas.height = rh;
  const rCtx = roughCanvas.getContext('2d')!;
  const rImg = rCtx.createImageData(rw, rh);

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = rw;
  bumpCanvas.height = rh;
  const bCtx = bumpCanvas.getContext('2d')!;
  const bImg = bCtx.createImageData(rw, rh);

  const emissiveCanvas = document.createElement('canvas');
  emissiveCanvas.width = rw;
  emissiveCanvas.height = rh;
  const eCtx = emissiveCanvas.getContext('2d')!;
  const eImg = eCtx.createImageData(rw, rh);

  const normalCanvas = document.createElement('canvas');
  normalCanvas.width = rw;
  normalCanvas.height = rh;
  const nCtx = normalCanvas.getContext('2d')!;

  const roadHeight = new Float32Array(rw * rh);

  const paintRoadMaps = (basePixels?: Uint8ClampedArray) => {
    for (let y = 0; y < rh; y++) {
      const v = y / rh; // 0..1 along track length (tiles every 26m)
      const vDouble = (v * 2) % 1;
      const vQuad = (v * 4) % 1;

      for (let x = 0; x < rw; x++) {
        const u = x / rw; // 0..1 across 22m road width
        const distEdge = Math.min(u, 1 - u); // 0 outer edge .. 0.5 centerline
        const distCenter = Math.abs(u - 0.5);
        const idx = (y * rw + x) * 4;

        // Subtle worn rubber racing tracks in both lanes (adds depth and realism!)
        const leftLaneWear = Math.exp(-Math.pow((u - 0.275) / 0.11, 2));
        const rightLaneWear = Math.exp(-Math.pow((u - 0.725) / 0.11, 2));
        const tireStripLeft = Math.exp(-Math.pow((Math.abs(u - 0.275) - 0.042) / 0.022, 2));
        const tireStripRight = Math.exp(-Math.pow((Math.abs(u - 0.725) - 0.042) / 0.022, 2));
        const rubberWear = Math.min(1, (leftLaneWear + rightLaneWear) * 0.42 + (tireStripLeft + tireStripRight) * 0.55);

        // Subtle bright composite deck tone toward edges
        const shoulderLight = smoothstep(0.11, 0.06, distEdge) * 0.14;

        let r: number;
        let g: number;
        let b: number;
        let rough: number;
        let h: number;

        if (basePixels) {
          // Real generated asphalt image tile graded slightly deeper so lane markings & curbs pop
          const br = basePixels[idx];
          const bg = basePixels[idx + 1];
          const bb = basePixels[idx + 2];
          const luma = (br * 0.299 + bg * 0.587 + bb * 0.114) / 255;
          const microRelief = luma - 0.4; // subtle mineral grain around mean luminance

          r = br * 0.8 - rubberWear * 15 + shoulderLight * 34;
          g = bg * 0.8 - rubberWear * 16 + shoulderLight * 40;
          b = bb * 0.82 - rubberWear * 15 + shoulderLight * 48;

          // Roughness & height driven straight from real asphalt aggregate speckles
          rough = 0.76 - microRelief * 0.45 - rubberWear * 0.24;
          h = 0.5 + microRelief * 1.1 - rubberWear * 0.03;
        } else {
          // Instant procedural fallback before image decode finishes
          const n0 = sampleTileableNoise(noiseCoarse, 16, u * 1.5, v * 2.0);
          const n1 = sampleTileableNoise(noiseMid, 48, u * 2.0, v * 2.0);
          const n2 = sampleTileableNoise(noiseFine, 128, u * 2.0, v * 3.0);
          const fbm = n0 * 0.45 + n1 * 0.35 + n2 * 0.2;
          const grain = (n2 - 0.5) * 0.65 + (n1 - 0.5) * 0.35;

          r = 64 + (fbm - 0.5) * 18 + grain * 10 - rubberWear * 14 + shoulderLight * 36;
          g = 76 + (fbm - 0.5) * 20 + grain * 10 - rubberWear * 15 + shoulderLight * 42;
          b = 104 + (fbm - 0.5) * 24 + grain * 12 - rubberWear * 14 + shoulderLight * 52;

          rough = 0.78 + (n1 - 0.5) * 0.12 + (n2 - 0.5) * 0.08 - rubberWear * 0.24;
          h = 0.48 + (n1 - 0.5) * 0.09 + (n2 - 0.5) * 0.11 - rubberWear * 0.03;
        }

        let er = 0;
        let eg = 0;
        let eb = 0;

        // Subtle precast sky-viaduct expansion joints every 13m
        const jointDist = Math.min(vDouble, 1 - vDouble);
        const jointMask = 1 - smoothstep(0.002, 0.008, jointDist);
        if (jointMask > 0 && distEdge > 0.08) {
          r -= jointMask * 16;
          g -= jointMask * 16;
          b -= jointMask * 18;
          rough += jointMask * 0.12;
          h -= jointMask * 0.16;
        }

        // Smooth forward-pointing glowing lane chevron arrows (anti-aliased SDF)
        for (const laneU of [0.275, 0.725]) {
          const dx = Math.abs(u - laneU);
          const chevronLocalV = vDouble - 0.42;
          for (const offset of [0, 0.105]) {
            const tipDist = Math.abs(chevronLocalV - offset + dx * 1.15);
            const inWidth = 1 - smoothstep(0.068, 0.084, dx);
            const band = (1 - smoothstep(0.011, 0.021, tipDist)) * inWidth;
            if (band > 0.001) {
              const innerCore = (1 - smoothstep(0.004, 0.009, tipDist)) * inWidth;
              r = r * (1 - band) + (offset === 0 ? 115 : 88) * band;
              g = g * (1 - band) + (offset === 0 ? 232 : 210) * band;
              b = b * (1 - band) + (offset === 0 ? 255 : 248) * band;
              rough = rough * (1 - band) + 0.24 * band;
              h = h + band * 0.04;
              er += (offset === 0 ? 64 : 38) * band + innerCore * 38;
              eg += (offset === 0 ? 218 : 185) * band + innerCore * 30;
              eb += (offset === 0 ? 255 : 238) * band;
            }
          }
        }

        // Sleek dashed glowing cyan centerline
        const centerMask =
          (1 - smoothstep(0.009, 0.013, distCenter)) *
          smoothstep(0.0, 0.04, vQuad) *
          (1 - smoothstep(0.54, 0.58, vQuad));
        if (centerMask > 0.001) {
          const core = 1 - smoothstep(0.004, 0.008, distCenter);
          r = r * (1 - centerMask) + 172 * centerMask;
          g = g * (1 - centerMask) + 242 * centerMask;
          b = b * (1 - centerMask) + 255 * centerMask;
          rough = rough * (1 - centerMask) + 0.2 * centerMask;
          h += centerMask * 0.05;
          er += (96 + core * 68) * centerMask;
          eg += (220 + core * 30) * centerMask;
          eb += 255 * centerMask;
        }

        // Faint brushed lane shoulder framing ticks
        const sideGuideDist = Math.abs(distCenter - 0.165);
        const tickMask =
          (1 - smoothstep(0.0025, 0.0045, sideGuideDist)) *
          smoothstep(0.18, 0.21, vQuad) *
          (1 - smoothstep(0.36, 0.39, vQuad));
        if (tickMask > 0.001) {
          r = r * (1 - tickMask * 0.65) + 210 * tickMask * 0.65;
          g = g * (1 - tickMask * 0.65) + 225 * tickMask * 0.65;
          b = b * (1 - tickMask * 0.65) + 244 * tickMask * 0.65;
          rough = rough * (1 - tickMask) + 0.42 * tickMask;
        }

        // Inner recessed electric cyan energy groove just inside white edge line
        const glowGrooveDist = Math.abs(distEdge - 0.092);
        const glowGroove = 1 - smoothstep(0.0055, 0.011, glowGrooveDist);
        const glowCore = 1 - smoothstep(0.0025, 0.0055, glowGrooveDist);
        if (glowGroove > 0.001) {
          r = r * (1 - glowGroove) + 84 * glowGroove;
          g = g * (1 - glowGroove) + 226 * glowGroove;
          b = b * (1 - glowGroove) + 255 * glowGroove;
          rough = rough * (1 - glowGroove) + 0.16 * glowGroove;
          h -= glowGroove * 0.06;
          er += (68 + glowCore * 82) * glowGroove;
          eg += (210 + glowCore * 40) * glowGroove;
          eb += 255 * glowGroove;
        }

        // Crisp satin alabaster racing boundary stripe
        const whiteLineDist = Math.abs(distEdge - 0.072);
        const whiteLine = 1 - smoothstep(0.009, 0.013, whiteLineDist);
        if (whiteLine > 0.001) {
          r = r * (1 - whiteLine) + 236 * whiteLine;
          g = g * (1 - whiteLine) + 242 * whiteLine;
          b = b * (1 - whiteLine) + 250 * whiteLine;
          rough = rough * (1 - whiteLine) + 0.36 * whiteLine;
          h += whiteLine * 0.06;
        }

        // Smooth sculpted coral-red & alabaster rumble strips along outer 5.8% apron
        const curbMask = 1 - smoothstep(0.055, 0.061, distEdge);
        if (curbMask > 0.001) {
          const stripePhase = Math.sin(v * Math.PI * 16);
          const isCoral = smoothstep(-0.18, 0.18, stripePhase);
          const cr = 244 * isCoral + 236 * (1 - isCoral);
          const cg = 92 * isCoral + 242 * (1 - isCoral);
          const cb = 82 * isCoral + 250 * (1 - isCoral);
          const rib = 0.5 + 0.5 * Math.cos(v * Math.PI * 32);
          const innerLip = smoothstep(0.061, 0.044, distEdge);
          const aoLip = 0.86 + 0.14 * innerLip;
          r = r * (1 - curbMask) + cr * aoLip * curbMask;
          g = g * (1 - curbMask) + cg * aoLip * curbMask;
          b = b * (1 - curbMask) + cb * aoLip * curbMask;
          rough = rough * (1 - curbMask) + 0.4 * curbMask;
          h = h * (1 - curbMask) + (0.64 + rib * 0.24 * innerLip) * curbMask;
        }

        aImg.data[idx] = clampByte(r);
        aImg.data[idx + 1] = clampByte(g);
        aImg.data[idx + 2] = clampByte(b);
        aImg.data[idx + 3] = 255;

        const rv = clampByte(Math.max(0.08, Math.min(0.98, rough)) * 255);
        rImg.data[idx] = rv;
        rImg.data[idx + 1] = rv;
        rImg.data[idx + 2] = rv;
        rImg.data[idx + 3] = 255;

        const bv = clampByte(Math.max(0, Math.min(1, h)) * 255);
        bImg.data[idx] = bv;
        bImg.data[idx + 1] = bv;
        bImg.data[idx + 2] = bv;
        bImg.data[idx + 3] = 255;

        eImg.data[idx] = clampByte(er);
        eImg.data[idx + 1] = clampByte(eg);
        eImg.data[idx + 2] = clampByte(eb);
        eImg.data[idx + 3] = 255;

        roadHeight[y * rw + x] = Math.max(0, Math.min(1, h));
      }
    }

    aCtx.putImageData(aImg, 0, 0);
    rCtx.putImageData(rImg, 0, 0);
    bCtx.putImageData(bImg, 0, 0);
    eCtx.putImageData(eImg, 0, 0);
    const updatedNormal = heightBufferToNormalCanvas(roadHeight, rw, rh, 2.2);
    nCtx.drawImage(updatedNormal, 0, 0);
  };

  paintRoadMaps();

  const roadAlbedo = configureTexture(new THREE.CanvasTexture(albedoCanvas), true, maxAniso);
  const roadRoughness = configureTexture(new THREE.CanvasTexture(roughCanvas), false, maxAniso);
  const roadBump = configureTexture(new THREE.CanvasTexture(bumpCanvas), false, maxAniso);
  const roadNormal = configureTexture(new THREE.CanvasTexture(normalCanvas), false, maxAniso);
  const roadEmissive = configureTexture(new THREE.CanvasTexture(emissiveCanvas), true, maxAniso);

  // Asynchronously swap in the lightweight 23 KB generated asphalt image tile
  let disposed = false;
  const asphaltImg = new Image();
  asphaltImg.onload = () => {
    if (disposed) return;
    const rawCanvas = document.createElement('canvas');
    rawCanvas.width = rw;
    rawCanvas.height = rh;
    const rawCtx = rawCanvas.getContext('2d')!;
    rawCtx.drawImage(asphaltImg, 0, 0, rw, rh);
    const src = rawCtx.getImageData(0, 0, rw, rh).data;

    // Seamless crossfade wrap so edges tile cleanly in U and V with zero visible seam
    const wrapped = new Uint8ClampedArray(src.length);
    const half = rw >> 1;
    const blendSpan = 48;
    for (let y = 0; y < rh; y++) {
      const sy = (y + half) % rh;
      const distY = Math.min(y, rh - 1 - y);
      const wy = distY < blendSpan ? smoothstep(0, blendSpan, distY) : 1;
      for (let x = 0; x < rw; x++) {
        const sx = (x + half) % rw;
        const distX = Math.min(x, rw - 1 - x);
        const wx = distX < blendSpan ? smoothstep(0, blendSpan, distX) : 1;
        const w = wx * wy;
        const dstI = (y * rw + x) * 4;
        const offI = (sy * rw + sx) * 4;
        wrapped[dstI] = clampByte(src[dstI] * w + src[offI] * (1 - w));
        wrapped[dstI + 1] = clampByte(src[dstI + 1] * w + src[offI + 1] * (1 - w));
        wrapped[dstI + 2] = clampByte(src[dstI + 2] * w + src[offI + 2] * (1 - w));
        wrapped[dstI + 3] = 255;
      }
    }

    paintRoadMaps(wrapped);
    roadAlbedo.needsUpdate = true;
    roadRoughness.needsUpdate = true;
    roadBump.needsUpdate = true;
    roadNormal.needsUpdate = true;
    roadEmissive.needsUpdate = true;
  };
  asphaltImg.src = '/src/assets/images/asphalt_road_tile_512.jpg';

  // 2. Sculpted Mid-Poly Architectural Viaduct Deck Side / Underside (512x256)
  const sw = 512;
  const sh = 256;
  const sCanvas = document.createElement('canvas');
  sCanvas.width = sw;
  sCanvas.height = sh;
  const sCtx = sCanvas.getContext('2d')!;
  const srCanvas = document.createElement('canvas');
  srCanvas.width = sw;
  srCanvas.height = sh;
  const srCtx = srCanvas.getContext('2d')!;
  const seCanvas = document.createElement('canvas');
  seCanvas.width = sw;
  seCanvas.height = sh;
  const seCtx = seCanvas.getContext('2d')!;

  // Smooth anodized brushed metallic-slate base gradient
  const sGrad = sCtx.createLinearGradient(0, 0, sw, 0);
  sGrad.addColorStop(0.0, '#7e8fa8');
  sGrad.addColorStop(0.18, '#556582');
  sGrad.addColorStop(0.45, '#3b4966');
  sGrad.addColorStop(0.75, '#2b3650');
  sGrad.addColorStop(1.0, '#1f283e');
  sCtx.fillStyle = sGrad;
  sCtx.fillRect(0, 0, sw, sh);

  // Base roughness: satin composite panels
  srCtx.fillStyle = 'rgb(112,112,112)';
  srCtx.fillRect(0, 0, sw, sh);

  // Clear emissive
  seCtx.fillStyle = '#000000';
  seCtx.fillRect(0, 0, sw, sh);

  // Subtle horizontal brushed sheen streaks
  const sRng = createSeededRandom(9081);
  for (let i = 0; i < 420; i++) {
    const sy = sRng() * sh;
    const alpha = 0.02 + sRng() * 0.035;
    sCtx.fillStyle = sRng() > 0.5 ? `rgba(220,235,255,${alpha})` : `rgba(10,16,32,${alpha})`;
    sCtx.fillRect(0, sy, sw, 1 + Math.floor(sRng() * 2));
  }

  // Sleek modular aerospace viaduct panel seams (every 64px along length V)
  for (let py = 0; py < sh; py += 64) {
    // Dark recessed panel joint
    sCtx.fillStyle = 'rgba(12,18,34,0.65)';
    sCtx.fillRect(0, py, sw, 3);
    // Crisp top chamfer highlight
    sCtx.fillStyle = 'rgba(195,216,245,0.22)';
    sCtx.fillRect(0, py + 3, sw, 2);
    // Matte dirt/AO in seam
    srCtx.fillStyle = 'rgb(205,205,205)';
    srCtx.fillRect(0, py, sw, 5);
  }

  // Horizontal structural flange ribs (along U = cross section)
  for (const fx of [42, 168, 340]) {
    sCtx.fillStyle = 'rgba(14,20,38,0.5)';
    sCtx.fillRect(fx, 0, 6, sh);
    sCtx.fillStyle = 'rgba(205,224,250,0.22)';
    sCtx.fillRect(fx + 6, 0, 4, sh);
    srCtx.fillStyle = 'rgb(76,76,76)';
    srCtx.fillRect(fx + 6, 0, 8, sh);
  }

  // Recessed glowing cyan guide channel along outer viaduct fascia
  const lightBandX = 110;
  sCtx.fillStyle = '#5eead4';
  sCtx.fillRect(lightBandX, 0, 10, sh);
  seCtx.fillStyle = '#26d9f5';
  seCtx.fillRect(lightBandX, 0, 10, sh);
  seCtx.fillStyle = '#a5f3fc';
  seCtx.fillRect(lightBandX + 3, 0, 4, sh);
  srCtx.fillStyle = 'rgb(42,42,42)';
  srCtx.fillRect(lightBandX, 0, 10, sh);

  // Subtle recessed dark louver dashes along panel centers
  for (let py = 18; py < sh; py += 64) {
    sCtx.fillStyle = 'rgba(16,24,44,0.48)';
    sCtx.fillRect(216, py, 78, 28);
    sCtx.fillStyle = 'rgba(170,196,232,0.16)';
    sCtx.fillRect(216, py + 28, 78, 2);
  }

  const deckSideAlbedo = configureTexture(new THREE.CanvasTexture(sCanvas), true, maxAniso);
  const deckSideRoughness = configureTexture(new THREE.CanvasTexture(srCanvas), false, maxAniso);
  const deckSideEmissive = configureTexture(new THREE.CanvasTexture(seCanvas), true, maxAniso);

  // 3. Start/Finish Checkered Banner (512x128 smooth anti-aliased)
  const bnCanvas = document.createElement('canvas');
  bnCanvas.width = 512;
  bnCanvas.height = 128;
  const bnCtx = bnCanvas.getContext('2d')!;
  const bnGrad = bnCtx.createLinearGradient(0, 0, 0, 128);
  bnGrad.addColorStop(0, '#0f172a');
  bnGrad.addColorStop(1, '#1e293b');
  bnCtx.fillStyle = bnGrad;
  bnCtx.fillRect(0, 0, 512, 128);
  const topTrim = bnCtx.createLinearGradient(0, 0, 512, 0);
  topTrim.addColorStop(0, '#22d3ee');
  topTrim.addColorStop(0.5, '#67e8f9');
  topTrim.addColorStop(1, '#22d3ee');
  bnCtx.fillStyle = topTrim;
  bnCtx.fillRect(0, 0, 512, 12);
  bnCtx.fillRect(0, 116, 512, 12);
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 16; col++) {
      if ((row + col) % 2 === 0) {
        bnCtx.fillStyle = '#f8fafc';
        bnCtx.fillRect(col * 32, 16 + row * 32, 32, 32);
      }
    }
  }
  const finishBanner = configureTexture(
    new THREE.CanvasTexture(bnCanvas),
    true,
    maxAniso,
    THREE.ClampToEdgeWrapping,
    THREE.ClampToEdgeWrapping
  );

  // 4. Corner Chevron Sign (256x128 smooth anti-aliased racing board)
  const cCanvas = document.createElement('canvas');
  cCanvas.width = 256;
  cCanvas.height = 128;
  const cCtx = cCanvas.getContext('2d')!;
  const cGrad = cCtx.createLinearGradient(0, 0, 0, 128);
  cGrad.addColorStop(0, '#10182b');
  cGrad.addColorStop(0.5, '#192440');
  cGrad.addColorStop(1, '#0e1526');
  cCtx.fillStyle = cGrad;
  cCtx.fillRect(0, 0, 256, 128);
  cCtx.fillStyle = '#f59e0b';
  cCtx.fillRect(0, 0, 256, 9);
  cCtx.fillRect(0, 119, 256, 9);
  // Crisp twin glowing chevrons
  const drawChevron = (xOff: number, color: string, inner: string) => {
    cCtx.beginPath();
    cCtx.moveTo(xOff, 18);
    cCtx.lineTo(xOff + 48, 18);
    cCtx.lineTo(xOff + 92, 64);
    cCtx.lineTo(xOff + 48, 110);
    cCtx.lineTo(xOff, 110);
    cCtx.lineTo(xOff + 44, 64);
    cCtx.closePath();
    cCtx.fillStyle = color;
    cCtx.fill();

    cCtx.beginPath();
    cCtx.moveTo(xOff + 28, 18);
    cCtx.lineTo(xOff + 48, 18);
    cCtx.lineTo(xOff + 92, 64);
    cCtx.lineTo(xOff + 48, 110);
    cCtx.lineTo(xOff + 28, 110);
    cCtx.lineTo(xOff + 72, 64);
    cCtx.closePath();
    cCtx.fillStyle = inner;
    cCtx.fill();
  };
  drawChevron(32, '#f59e0b', '#fef3c7');
  drawChevron(122, '#fbbf24', '#ffffff');
  const chevronSign = configureTexture(
    new THREE.CanvasTexture(cCanvas),
    true,
    maxAniso,
    THREE.ClampToEdgeWrapping,
    THREE.ClampToEdgeWrapping
  );

  // 5. Start/Finish Line Grid Decal (512x512 crisp painted motorsport grid)
  const gCanvas = document.createElement('canvas');
  gCanvas.width = 512;
  gCanvas.height = 512;
  const gCtx = gCanvas.getContext('2d')!;
  gCtx.clearRect(0, 0, 512, 512);

  // Dark backing strip under checkerboard for crisp pop
  gCtx.fillStyle = 'rgba(12,18,34,0.88)';
  gCtx.fillRect(42, 0, 428, 116);
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 15; col++) {
      const check = (row + col) % 2 === 0;
      gCtx.fillStyle = check ? 'rgba(248,250,252,0.97)' : 'rgba(15,23,42,0.95)';
      gCtx.fillRect(46 + col * 28, 4 + row * 27, 28, 27);
    }
  }
  // Glowing cyan launch line
  const launchGrad = gCtx.createLinearGradient(0, 118, 0, 138);
  launchGrad.addColorStop(0, 'rgba(34,211,238,0.95)');
  launchGrad.addColorStop(1, 'rgba(34,211,238,0.0)');
  gCtx.fillStyle = '#22d3ee';
  gCtx.fillRect(42, 116, 428, 10);
  gCtx.fillStyle = launchGrad;
  gCtx.fillRect(42, 126, 428, 16);

  // Crisp motorsport starting grid boxes
  gCtx.strokeStyle = 'rgba(241,245,249,0.86)';
  gCtx.lineWidth = 7;
  gCtx.lineJoin = 'round';
  const drawSlot = (sx: number, sy: number) => {
    gCtx.beginPath();
    gCtx.moveTo(sx, sy + 44);
    gCtx.lineTo(sx, sy);
    gCtx.lineTo(sx + 68, sy);
    gCtx.lineTo(sx + 68, sy + 44);
    gCtx.stroke();
    // Subtle cyan inner launch tick
    gCtx.fillStyle = 'rgba(56,232,255,0.65)';
    gCtx.fillRect(sx + 10, sy + 8, 48, 5);
  };
  for (let row = 0; row < 3; row++) {
    drawSlot(112, 184 + row * 98);
    drawSlot(332, 224 + row * 98);
  }
  const startGridDecal = configureTexture(
    new THREE.CanvasTexture(gCanvas),
    true,
    maxAniso,
    THREE.ClampToEdgeWrapping,
    THREE.ClampToEdgeWrapping
  );

  return {
    roadAlbedo,
    roadRoughness,
    roadBump,
    roadNormal,
    roadEmissive,
    deckSideAlbedo,
    deckSideRoughness,
    deckSideEmissive,
    finishBanner,
    chevronSign,
    startGridDecal,
    dispose: () => {
      disposed = true;
      asphaltImg.onload = null;
      roadAlbedo.dispose();
      roadRoughness.dispose();
      roadBump.dispose();
      roadNormal.dispose();
      roadEmissive.dispose();
      deckSideAlbedo.dispose();
      deckSideRoughness.dispose();
      deckSideEmissive.dispose();
      finishBanner.dispose();
      chevronSign.dispose();
      startGridDecal.dispose();
    },
  };
}
