import * as THREE from 'three';
import { POWER_UPS, PowerUpType, POWER_UP_ORDER } from './raceSystem';

/**
 * Draws a crystal-clear, high-contrast 256x256 Blur-style power-up medallion texture.
 * Always rendered on a billboard Sprite facing the driver so every item is 100% legible at 250+ km/h.
 */
function createPickupBadgeTexture(type: PowerUpType): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const meta = POWER_UPS[type];
  const cx = size / 2;
  const cy = 104;
  const r = 74;

  ctx.clearRect(0, 0, size, size);

  // Soft outer colored glow halo
  const halo = ctx.createRadialGradient(cx, cy, r * 0.72, cx, cy, r * 1.45);
  halo.addColorStop(0, `${meta.hex}88`);
  halo.addColorStop(0.55, `${meta.hex}2e`);
  halo.addColorStop(1, `${meta.hex}00`);
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(cx, cy, r * 1.45, 0, Math.PI * 2);
  ctx.fill();

  // Solid dark slate circular medallion for unmistakable contrast against sky, crystals, or road
  const bg = ctx.createRadialGradient(cx, cy - 22, 10, cx, cy, r);
  bg.addColorStop(0, '#1e293b');
  bg.addColorStop(1, '#070e1f');
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();

  // Crisp glowing outer color ring
  ctx.lineWidth = 10;
  ctx.strokeStyle = meta.hex;
  ctx.beginPath();
  ctx.arc(cx, cy, r - 3, 0, Math.PI * 2);
  ctx.stroke();

  // Subtle inner bright rim highlight
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = `${meta.accentHex}cc`;
  ctx.beginPath();
  ctx.arc(cx, cy, r - 11, 0, Math.PI * 2);
  ctx.stroke();

  // Ultra-clear bold vector icon matching DriveHud Lucide icons 1:1
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = meta.hex;
  ctx.strokeStyle = meta.hex;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  switch (type) {
    case 'nitro': {
      // Bold stacked forward boost flame / double chevron
      ctx.beginPath();
      ctx.moveTo(0, -40);
      ctx.lineTo(34, 2);
      ctx.lineTo(18, 2);
      ctx.lineTo(0, -20);
      ctx.lineTo(-18, 2);
      ctx.lineTo(-34, 2);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = meta.accentHex;
      ctx.beginPath();
      ctx.moveTo(0, -8);
      ctx.lineTo(30, 32);
      ctx.lineTo(14, 32);
      ctx.lineTo(0, 12);
      ctx.lineTo(-14, 32);
      ctx.lineTo(-30, 32);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'shunt': {
      // Unmistakable crimson targeting crosshair
      ctx.lineWidth = 9;
      ctx.beginPath();
      ctx.arc(0, 0, 28, 0, Math.PI * 2);
      ctx.stroke();
      for (const a of [0, Math.PI * 0.5, Math.PI, Math.PI * 1.5]) {
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * 20, Math.sin(a) * 20);
        ctx.lineTo(Math.cos(a) * 44, Math.sin(a) * 44);
        ctx.stroke();
      }
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(0, 0, 9, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'bolt': {
      // Bold iconic golden-amber lightning bolt
      ctx.beginPath();
      ctx.moveTo(10, -44);
      ctx.lineTo(-26, 6);
      ctx.lineTo(-2, 6);
      ctx.lineTo(-12, 44);
      ctx.lineTo(28, -8);
      ctx.lineTo(4, -8);
      ctx.closePath();
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = meta.accentHex;
      ctx.stroke();
      break;
    }
    case 'barge': {
      // Outward shockwave repulsion pulse
      ctx.fillStyle = meta.accentHex;
      ctx.beginPath();
      ctx.arc(0, 0, 13, 0, Math.PI * 2);
      ctx.fill();
      ctx.lineWidth = 8;
      ctx.beginPath();
      ctx.arc(0, 0, 28, -0.8, 0.8);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, 28, Math.PI - 0.8, Math.PI + 0.8);
      ctx.stroke();
      ctx.lineWidth = 6.5;
      ctx.beginPath();
      ctx.arc(0, 0, 42, -0.95, 0.95);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, 42, Math.PI - 0.95, Math.PI + 0.95);
      ctx.stroke();
      break;
    }
    case 'mine': {
      // Bold naval spiked bomb
      ctx.beginPath();
      ctx.arc(0, 2, 24, 0, Math.PI * 2);
      ctx.fill();
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * 18, 2 + Math.sin(a) * 18);
        ctx.lineTo(Math.cos(a) * 40, 2 + Math.sin(a) * 40);
        ctx.lineWidth = 9;
        ctx.stroke();
      }
      ctx.fillStyle = '#0f172a';
      ctx.beginPath();
      ctx.arc(0, 2, 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#fef08a';
      ctx.beginPath();
      ctx.arc(0, 2, 5.5, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'shield': {
      // Solid faceted ice-cyan kite shield
      ctx.beginPath();
      ctx.moveTo(0, -40);
      ctx.lineTo(34, -24);
      ctx.lineTo(30, 8);
      ctx.quadraticCurveTo(22, 30, 0, 42);
      ctx.quadraticCurveTo(-22, 30, -30, 8);
      ctx.lineTo(-34, -24);
      ctx.closePath();
      ctx.fill();
      // Left glossy highlight half
      ctx.fillStyle = meta.accentHex;
      ctx.beginPath();
      ctx.moveTo(0, -32);
      ctx.lineTo(-26, -19);
      ctx.lineTo(-22, 6);
      ctx.quadraticCurveTo(-16, 22, 0, 32);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'repair': {
      // Crisp emerald medical cross
      ctx.fillRect(-13, -38, 26, 76);
      ctx.fillRect(-38, -13, 76, 26);
      ctx.fillStyle = meta.accentHex;
      ctx.fillRect(-7, -30, 14, 60);
      ctx.fillRect(-30, -7, 60, 14);
      break;
    }
    case 'shock': {
      // Electric blue EMP tower + broadcast rings
      ctx.lineWidth = 7.5;
      for (const rad of [20, 34]) {
        ctx.beginPath();
        ctx.arc(0, -6, rad, -0.75, 0.75);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(0, -6, rad, Math.PI - 0.75, Math.PI + 0.75);
        ctx.stroke();
      }
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(0, -6, 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(-14, 38);
      ctx.lineTo(0, 6);
      ctx.lineTo(14, 38);
      ctx.closePath();
      ctx.fillStyle = meta.hex;
      ctx.fill();
      break;
    }
  }
  ctx.restore();

  // High-contrast uppercase label pill right below medallion (e.g. "NITRO", "SHIELD")
  const label = meta.label.toUpperCase();
  ctx.font = '800 32px "Oxanium", "Plus Jakarta Sans", system-ui, sans-serif';
  const textW = ctx.measureText(label).width;
  const pillW = Math.min(232, Math.max(122, textW + 40));
  const pillH = 46;
  const pillX = (size - pillW) / 2;
  const pillY = 194;
  const pillR = 23;

  ctx.fillStyle = '#070e1f';
  ctx.beginPath();
  ctx.roundRect(pillX, pillY, pillW, pillH, pillR);
  ctx.fill();

  ctx.lineWidth = 4;
  ctx.strokeStyle = meta.hex;
  ctx.beginPath();
  ctx.roundRect(pillX, pillY, pillW, pillH, pillR);
  ctx.stroke();

  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, cx, pillY + pillH / 2 + 1);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

export interface PickupVisualEntry {
  id: string;
  root: THREE.Group;
  badge: THREE.Sprite;
  pillar: THREE.Mesh;
  baseGlow: THREE.Mesh;
}

export interface PickupVisualSet {
  group: THREE.Group;
  entries: Map<string, PickupVisualEntry>;
  update: (
    time: number,
    activeStates: ReadonlyArray<{ id: string; respawnTimer: number }>
  ) => void;
  dispose: () => void;
}

export function createPickupVisualSet(
  spawns: ReadonlyArray<{
    id: string;
    type: PowerUpType;
    position: THREE.Vector3;
    normal: THREE.Vector3;
  }>
): PickupVisualSet {
  const group = new THREE.Group();
  group.name = 'TrackPickups';

  const disposables: Array<{ dispose: () => void }> = [];
  const spriteMats = new Map<PowerUpType, THREE.SpriteMaterial>();
  const baseMats = new Map<PowerUpType, THREE.MeshBasicMaterial>();
  const pillarMats = new Map<PowerUpType, THREE.MeshBasicMaterial>();

  const baseRingGeom = new THREE.RingGeometry(1.1, 1.72, 28);
  baseRingGeom.rotateX(-Math.PI * 0.5);
  const pillarGeom = new THREE.CylinderGeometry(0.18, 1.25, 2.5, 16, 1, true);
  disposables.push(baseRingGeom, pillarGeom);

  for (const type of POWER_UP_ORDER) {
    const tex = createPickupBadgeTexture(type);
    const sm = new THREE.SpriteMaterial({
      map: tex,
      transparent: true,
      depthWrite: false,
    });
    const bm = new THREE.MeshBasicMaterial({
      color: POWER_UPS[type].color,
      transparent: true,
      opacity: 0.78,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const pm = new THREE.MeshBasicMaterial({
      color: POWER_UPS[type].color,
      transparent: true,
      opacity: 0.16,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    spriteMats.set(type, sm);
    baseMats.set(type, bm);
    pillarMats.set(type, pm);
    disposables.push(tex, sm, bm, pm);
  }

  const entries = new Map<string, PickupVisualEntry>();
  const upDefault = new THREE.Vector3(0, 1, 0);

  for (const sp of spawns) {
    const root = new THREE.Group();
    root.position.copy(sp.position);
    root.quaternion.setFromUnitVectors(upDefault, sp.normal);

    const baseGlow = new THREE.Mesh(baseRingGeom, baseMats.get(sp.type)!);
    baseGlow.position.y = 0.15;
    baseGlow.renderOrder = 3;

    const pillar = new THREE.Mesh(pillarGeom, pillarMats.get(sp.type)!);
    pillar.position.y = 1.3;
    pillar.renderOrder = 3;

    const badge = new THREE.Sprite(spriteMats.get(sp.type)!);
    badge.position.y = 2.85;
    badge.scale.set(4.1, 4.1, 1);
    badge.renderOrder = 5;

    root.add(baseGlow, pillar, badge);
    group.add(root);

    entries.set(sp.id, { id: sp.id, root, badge, pillar, baseGlow });
  }

  const update = (
    time: number,
    activeStates: ReadonlyArray<{ id: string; respawnTimer: number }>
  ) => {
    for (let i = 0; i < activeStates.length; i++) {
      const st = activeStates[i];
      const entry = entries.get(st.id);
      if (!entry) continue;
      if (st.respawnTimer > 0) {
        entry.badge.visible = false;
        entry.pillar.visible = false;
        const frac = 1 - Math.min(1, st.respawnTimer / 6.0);
        entry.baseGlow.scale.setScalar(0.3 + frac * 0.7);
      } else {
        entry.badge.visible = true;
        entry.pillar.visible = true;
        const bob = Math.sin(time * 2.4 + i * 0.7) * 0.32;
        entry.badge.position.y = 2.85 + bob;
        const pulse = 1 + Math.sin(time * 3.6 + i) * 0.05;
        entry.badge.scale.set(4.1 * pulse, 4.1 * pulse, 1);
        entry.baseGlow.scale.setScalar(0.95 + Math.sin(time * 3.4 + i) * 0.08);
      }
    }
  };

  return {
    group,
    entries,
    update,
    dispose: () => {
      disposables.forEach((d) => d.dispose());
    },
  };
}

/**
 * Translucent glowing Fresnel-style crystalline shield dome mounted on any shielded kart.
 */
export function createShieldDome(): THREE.Mesh {
  const geom = new THREE.IcosahedronGeometry(2.65, 1);
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(0x67e8f9) },
      uTime: { value: 0 },
    },
    vertexShader: `
      varying vec3 vNormal;
      varying vec3 vViewDir;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vNormal = normalize(normalMatrix * normal);
        vViewDir = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uTime;
      varying vec3 vNormal;
      varying vec3 vViewDir;
      void main() {
        float fresnel = pow(1.0 - max(0.0, dot(vNormal, vViewDir)), 2.2);
        float pulse = 0.78 + 0.22 * sin(uTime * 8.0);
        float alpha = (0.14 + fresnel * 0.72) * pulse;
        gl_FragColor = vec4(uColor * (0.9 + fresnel * 0.6), alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geom, mat);
  mesh.visible = false;
  mesh.renderOrder = 6;
  return mesh;
}

/**
 * Builds crisp 3D combat projectile/hazard meshes for live Shunt, Bolt, Mine, and Shock zones.
 */
export function createProjectileVisual(kind: 'shunt' | 'bolt' | 'mine' | 'shock'): THREE.Group {
  const g = new THREE.Group();
  const color = POWER_UPS[kind].color;

  if (kind === 'shunt') {
    const core = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.92, 0),
      new THREE.MeshBasicMaterial({ color: 0xffffff })
    );
    const halo = new THREE.Mesh(
      new THREE.OctahedronGeometry(1.38, 0),
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.75,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    g.add(core, halo);
  } else if (kind === 'bolt') {
    const spear = new THREE.Mesh(
      new THREE.BoxGeometry(0.45, 0.38, 2.8),
      new THREE.MeshBasicMaterial({ color: 0xfef3c7 })
    );
    const aura = new THREE.Mesh(
      new THREE.BoxGeometry(0.75, 0.65, 3.4),
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.68,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    g.add(spear, aura);
  } else if (kind === 'mine') {
    const body = new THREE.Mesh(
      new THREE.DodecahedronGeometry(1.05, 0),
      new THREE.MeshLambertMaterial({ color: 0x1e293b })
    );
    const beacon = new THREE.Mesh(
      new THREE.BoxGeometry(0.72, 0.72, 0.72),
      new THREE.MeshBasicMaterial({ color })
    );
    beacon.position.y = 1.05;
    const dangerRing = new THREE.Mesh(
      new THREE.RingGeometry(1.8, 2.35, 20).rotateX(-Math.PI * 0.5),
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.7,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    dangerRing.position.y = 0.16;
    g.add(body, beacon, dangerRing);
  } else {
    // Shock EMP sky ring
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(3.4, 0.28, 8, 24).rotateX(Math.PI * 0.5),
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    const disc = new THREE.Mesh(
      new THREE.CircleGeometry(3.3, 20).rotateX(-Math.PI * 0.5),
      new THREE.MeshBasicMaterial({
        color: 0x93c5fd,
        transparent: true,
        opacity: 0.26,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    );
    ring.position.y = 0.65;
    disc.position.y = 0.22;
    g.add(ring, disc);
  }
  return g;
}

export function createBargeWaveMesh(): THREE.Mesh {
  const geom = new THREE.TorusGeometry(1, 0.055, 8, 36).rotateX(Math.PI * 0.5);
  const mat = new THREE.MeshBasicMaterial({
    color: 0xc084fc,
    transparent: true,
    opacity: 0.9,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(geom, mat);
  mesh.renderOrder = 6;
  return mesh;
}

/**
 * High-contrast crimson lock-on target diamond hovering over the nearest rival ahead
 * whenever the player holds a Shunt power-up.
 */
export function createLockOnReticle(): THREE.Sprite {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const c = size / 2;

  // Outer rotating diamond frame
  ctx.save();
  ctx.translate(c, c);
  ctx.rotate(Math.PI / 4);
  ctx.lineWidth = 10;
  ctx.strokeStyle = '#ff4d6d';
  ctx.strokeRect(-68, -68, 136, 136);
  ctx.lineWidth = 4;
  ctx.strokeStyle = '#fecdd3';
  ctx.strokeRect(-52, -52, 104, 104);
  ctx.restore();

  // Four crisp crosshair ticks
  ctx.strokeStyle = '#ff4d6d';
  ctx.lineWidth = 10;
  ctx.lineCap = 'round';
  for (const a of [0, Math.PI * 0.5, Math.PI, Math.PI * 1.5]) {
    ctx.beginPath();
    ctx.moveTo(c + Math.cos(a) * 58, c + Math.sin(a) * 58);
    ctx.lineTo(c + Math.cos(a) * 114, c + Math.sin(a) * 114);
    ctx.stroke();
  }

  // "LOCK" crisp tag
  ctx.fillStyle = '#070e1f';
  ctx.beginPath();
  ctx.roundRect(c - 44, c + 78, 88, 30, 15);
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#ff4d6d';
  ctx.stroke();
  ctx.fillStyle = '#fff';
  ctx.font = '800 18px "Oxanium", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('LOCK', c, c + 94);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  const mat = new THREE.SpriteMaterial({
    map: tex,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(5.4, 5.4, 1);
  sprite.visible = false;
  sprite.renderOrder = 12;
  return sprite;
}
