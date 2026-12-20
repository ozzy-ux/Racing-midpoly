import { memo, useEffect, useRef, useState } from 'react';
import type { MutableRefObject } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { createProceduralTextures } from './textures';
import { buildRaceTrack } from './trackBuilder';
import { buildWorldEnvironment } from './worldBuilder';
import { createSkyAndLighting, LIGHTING_MOODS, LightingMood } from './skyAndLighting';
import { getTrackMetadata, sampleTrackAt, WORLD_SCALE } from './trackMath';
import { createInitialDriveState, DriveInput, stepDrivePhysics } from './drivePhysics';
import { createVoxelKartRig, VOXEL_ANIMALS, VoxelKartRig } from './voxelCharacters';
import { createKartEffects } from './kartEffects';
import { createRaceAudio } from './raceAudio';
import {
  ActiveProjectile,
  addPickupToInventory,
  AiRacerState,
  BargeWave,
  consumeSelectedPowerUp,
  createAiRacers,
  createInitialPickups,
  cycleInventorySlot,
  getPlayerPositionOrdinal,
  MAX_RACER_HP,
  PICKUP_RESPAWN_SECONDS,
  POWER_UPS,
  PowerUpInventory,
  PowerUpType,
  RaceRacerSnapshot,
  sortRaceStandings,
  stepAiRacer,
  TOTAL_LAPS,
  trackSpaceDistance,
  wrappedDeltaT,
} from './raceSystem';
import {
  createBargeWaveMesh,
  createLockOnReticle,
  createPickupVisualSet,
  createProjectileVisual,
  createShieldDome,
} from './pickupVisuals';

export type CameraMode = 'drive' | 'overview' | 'flythrough' | 'overpass' | 'arch' | 'waterfall' | 'orbit';

export interface RivalMinimapPoint {
  id: string;
  t: number;
  primaryColor: number;
  name: string;
}

export interface PowerUpActions {
  fire: () => void;
  cycle: (dir?: 1 | -1) => void;
}

export interface RaceStandingRow {
  id: string;
  name: string;
  primaryColor: number;
  isPlayer: boolean;
  position: number;
  lap: number;
}

export interface DriveTelemetry {
  speedKmh: number;
  lap: number;
  totalLaps: number;
  raceFinished: boolean;
  totalRaceTimeMs: number;
  driftCharge: number;
  boosting: boolean;
  drifting: boolean;
  t: number;
  distanceMeters: number;
  lapTimeMs: number;
  bestLapTimeMs: number | null;
  lastLapTimeMs: number | null;
  lapDeltaMs: number | null;
  position: number;
  totalRacers: number;
  hp: number;
  maxHp: number;
  shieldActive: boolean;
  inventory: PowerUpType[];
  selectedSlot: number;
  eventToast: string | null;
  countdownStep: 3 | 2 | 1 | 0 | null;
  screenFlash: 'damage' | 'shield' | 'boost' | 'draft' | 'overtake' | null;
  flashId: number;
  drafting: boolean;
  draftCharge: number;
  shuntLocked: boolean;
  rivals: RivalMinimapPoint[];
  standings: RaceStandingRow[];
}

export interface SkyTrackViewportProps {
  cameraMode: CameraMode;
  lightingMood: LightingMood;
  driverId: string;
  isPlaying: boolean;
  scrubTarget: number | null;
  touchInputRef: MutableRefObject<DriveInput>;
  powerUpActionRef?: MutableRefObject<PowerUpActions | null>;
  resetCounter: number;
  muted?: boolean;
  onUserOrbit: () => void;
  onProgress: (t: number, distanceMeters: number) => void;
  onDriveTelemetry: (telemetry: DriveTelemetry) => void;
  onScrubConsumed: () => void;
}

function detectSoftwareGl(): boolean {
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2') || probe.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function detectMobileGpu(): boolean {
  if (typeof window === 'undefined') return false;
  const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  const touch = (navigator.maxTouchPoints ?? 0) > 0;
  return coarse || touch || Math.min(window.innerWidth, window.innerHeight) < 600;
}

function triggerHaptic(pattern: number | number[]): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(pattern);
    }
  } catch {
    // Ignore unsupported vibration errors
  }
}

export const SkyTrackViewport = memo(function SkyTrackViewport({
  cameraMode,
  lightingMood,
  driverId,
  isPlaying,
  scrubTarget,
  touchInputRef,
  powerUpActionRef,
  resetCounter,
  muted = false,
  onUserOrbit,
  onProgress,
  onDriveTelemetry,
  onScrubConsumed,
}: SkyTrackViewportProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [contextLost, setContextLost] = useState(false);

  // Store reactive props & callbacks in refs so the WebGL scene mounts once and never tears down
  const stateRef = useRef({
    cameraMode,
    lightingMood,
    driverId,
    isPlaying,
    scrubTarget,
    resetCounter,
    muted,
    onUserOrbit,
    onProgress,
    onDriveTelemetry,
    onScrubConsumed,
  });

  stateRef.current.cameraMode = cameraMode;
  stateRef.current.lightingMood = lightingMood;
  stateRef.current.driverId = driverId;
  stateRef.current.isPlaying = isPlaying;
  stateRef.current.scrubTarget = scrubTarget;
  stateRef.current.resetCounter = resetCounter;
  stateRef.current.muted = muted;
  stateRef.current.onUserOrbit = onUserOrbit;
  stateRef.current.onProgress = onProgress;
  stateRef.current.onDriveTelemetry = onDriveTelemetry;
  stateRef.current.onScrubConsumed = onScrubConsumed;

  // Trigger camera transition when cameraMode or lightingMood changes
  const appliedRef = useRef({
    cameraMode,
    lightingMood,
    driverId,
    resetCounter,
    needsPresetMove: true,
    transitionActive: false,
    applyMoodFn: null as null | ((m: LightingMood) => void),
    swapDriverFn: null as null | ((id: string) => void),
    resetDriveFn: null as null | (() => void),
  });

  useEffect(() => {
    appliedRef.current.cameraMode = cameraMode;
    if (cameraMode !== 'orbit') {
      appliedRef.current.needsPresetMove = true;
      appliedRef.current.transitionActive = cameraMode !== 'flythrough' && cameraMode !== 'drive';
    }
  }, [cameraMode]);

  useEffect(() => {
    appliedRef.current.lightingMood = lightingMood;
    appliedRef.current.applyMoodFn?.(lightingMood);
  }, [lightingMood]);

  useEffect(() => {
    if (appliedRef.current.driverId !== driverId) {
      appliedRef.current.driverId = driverId;
      appliedRef.current.swapDriverFn?.(driverId);
    }
  }, [driverId]);

  useEffect(() => {
    if (appliedRef.current.resetCounter !== resetCounter) {
      appliedRef.current.resetCounter = resetCounter;
      appliedRef.current.resetDriveFn?.();
    }
  }, [resetCounter]);

  const setMutedFnRef = useRef<null | ((m: boolean) => void)>(null);
  useEffect(() => {
    setMutedFnRef.current?.(muted);
  }, [muted]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareGl();
    const isMobile = detectMobileGpu();
    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;
    const targetDpr = isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2);

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = LIGHTING_MOODS[stateRef.current.lightingMood].exposure;
    renderer.setPixelRatio(targetDpr);
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = false;
    renderer.domElement.setAttribute('data-testid', 'sky-track-canvas');
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';

    container.appendChild(renderer.domElement);

    const onLost = (e: Event) => {
      e.preventDefault();
      setContextLost(true);
    };
    const onRestored = () => {
      setContextLost(false);
    };
    renderer.domElement.addEventListener('webglcontextlost', onLost);
    renderer.domElement.addEventListener('webglcontextrestored', onRestored);

    const scene = new THREE.Scene();
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envRT = pmremGenerator.fromScene(roomEnv, 0.04);
    scene.environment = envRT.texture;
    scene.environmentIntensity = 0.58;
    roomEnv.dispose();
    pmremGenerator.dispose();
    const camera = new THREE.PerspectiveCamera(50, width / height, 0.8, 4200);
    // Establishing hero shot framing full figure-8 circuit, Start Gate, central Crystal Sanctum, and glowing waterfalls
    const overviewCamPos = new THREE.Vector3(245 * WORLD_SCALE, 228 * WORLD_SCALE, 388 * WORLD_SCALE);
    const overviewTarget = new THREE.Vector3(-12 * WORLD_SCALE, 18 * WORLD_SCALE, -22 * WORLD_SCALE);
    camera.position.copy(overviewCamPos);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.minDistance = 22;
    controls.maxDistance = 1550;
    controls.maxPolarAngle = Math.PI * 0.68;
    controls.target.copy(overviewTarget);
    controls.update();

    const onControlStart = () => {
      appliedRef.current.transitionActive = false;
      appliedRef.current.needsPresetMove = false;
      if (stateRef.current.cameraMode !== 'orbit') {
        stateRef.current.onUserOrbit();
      }
    };
    controls.addEventListener('start', onControlStart);

    // Build sky, lighting, procedural textures, 3.5 km voxel track, and archipelago world
    const skyRig = createSkyAndLighting(scene, renderer, isSoftwareGl, stateRef.current.lightingMood);
    const textures = createProceduralTextures(renderer);
    const track = buildRaceTrack(textures);
    const world = buildWorldEnvironment({ isMobile });

    scene.add(track.group);
    scene.add(world.group);

    const trackMeta = getTrackMetadata();
    const totalLen = trackMeta.totalLengthMeters;

    const disposeObject3D = (obj: THREE.Object3D) => {
      obj.traverse((child) => {
        if ((child as THREE.Mesh).isMesh) {
          const m = child as THREE.Mesh;
          m.geometry?.dispose();
          if (Array.isArray(m.material)) {
            m.material.forEach((mt) => mt.dispose());
          } else {
            m.material?.dispose();
          }
        }
      });
    };

    // Mount active Voxel Zoo kart driver, shield dome, VFX rig, and procedural audio engine
    let kartRig: VoxelKartRig = createVoxelKartRig(stateRef.current.driverId);
    let playerShieldDome = createShieldDome();
    kartRig.group.add(playerShieldDome);
    const kartEffects = createKartEffects();
    const audio = createRaceAudio(stateRef.current.muted);
    setMutedFnRef.current = (m: boolean) => audio.setMuted(m);
    const lockOnReticle = createLockOnReticle();
    scene.add(kartRig.group);
    scene.add(kartEffects.group);
    scene.add(lockOnReticle);

    // Mount all 8 Blur-style sculptural pickups across 14 strategic 3-lane rows (42 nodes)
    const pickups = createInitialPickups();
    const pickupSpawns = pickups.map((pk) => {
      const f = sampleTrackAt(pk.t);
      return {
        id: pk.id,
        type: pk.type,
        position: new THREE.Vector3(
          f.position.x + f.binormal.x * pk.lateral,
          f.position.y + f.binormal.y * pk.lateral,
          f.position.z + f.binormal.z * pk.lateral
        ),
        normal: new THREE.Vector3(f.normal.x, f.normal.y, f.normal.z).normalize(),
      };
    });
    const pickupVisuals = createPickupVisualSet(pickupSpawns);
    scene.add(pickupVisuals.group);

    // Mount 5 AI rival karts (never duplicating player driver)
    const aiRoster = VOXEL_ANIMALS.map((a) => ({
      driverId: a.id,
      name: a.name,
      primaryColor: a.primaryColor,
    }));
    interface AiEntity {
      state: AiRacerState;
      rig: VoxelKartRig;
      shieldDome: THREE.Mesh;
      spinTimer: number;
      spinDuration: number;
      spinDir: number;
      rebootSpin: boolean;
    }
    let aiEntities: AiEntity[] = [];

    const clearAiEntities = () => {
      for (const ent of aiEntities) {
        scene.remove(ent.rig.group);
        disposeObject3D(ent.shieldDome);
        ent.rig.dispose();
      }
      aiEntities = [];
    };

    const buildAiEntities = (playerDriverId: string) => {
      clearAiEntities();
      const states = createAiRacers(aiRoster, playerDriverId);
      aiEntities = states.map((st) => {
        const rig = createVoxelKartRig(st.driverId);
        const shieldDome = createShieldDome();
        rig.group.add(shieldDome);
        scene.add(rig.group);
        return {
          state: st,
          rig,
          shieldDome,
          spinTimer: 0,
          spinDuration: 0.78,
          spinDir: 1,
          rebootSpin: false,
        };
      });
    };

    buildAiEntities(stateRef.current.driverId);

    // Live combat projectiles & barge shockwaves
    let nextCombatId = 1;
    interface LiveProjectile {
      data: ActiveProjectile;
      mesh: THREE.Group;
      nearMissed?: boolean;
    }
    interface LiveBargeWave {
      data: BargeWave;
      mesh: THREE.Mesh;
      hitIds: Set<string>;
    }
    let liveProjectiles: LiveProjectile[] = [];
    let liveWaves: LiveBargeWave[] = [];
    const _activeMines: ActiveProjectile[] = [];
    const combatGroup = new THREE.Group();
    combatGroup.name = 'CombatFX';
    scene.add(combatGroup);

    const clearCombat = () => {
      for (const lp of liveProjectiles) {
        combatGroup.remove(lp.mesh);
        disposeObject3D(lp.mesh);
      }
      liveProjectiles = [];
      for (const lw of liveWaves) {
        combatGroup.remove(lw.mesh);
        disposeObject3D(lw.mesh);
      }
      liveWaves = [];
    };

    // Player state
    let driveState = createInitialDriveState(0.015);
    let playerHp = MAX_RACER_HP;
    let playerShieldTimer = 0;
    let playerStunTimer = 0;
    let playerBlinkTimer = 0;
    let playerSpinTimer = 0;
    let playerSpinDuration = 0.78;
    let playerSpinDir = 1;
    let playerRebootSpin = false;
    let hitstopTimer = 0;
    let hitShakeTimer = 0;
    let camPunchDip = 0;
    let camDriftSway = 0;
    let draftCharge = 0;
    let draftCooldown = 0;
    let drafting = false;
    let prevPlayerPos = 6;
    let screenFlash: DriveTelemetry['screenFlash'] = null;
    let flashTimer = 0;
    let flashId = 0;
    let lastLockedId: string | null = null;
    let shuntLocked = false;
    let victoryAngle = 0.5;
    let confettiTimer = 0;
    let confettiWavesLeft = 0;
    let playerInventory: PowerUpInventory = { slots: [], selectedIndex: 0 };
    let eventToast: string | null = null;
    let eventToastTimer = 0;
    let toastVersion = 0;
    let countdownTimer = stateRef.current.cameraMode === 'drive' ? 3.0 : 0;
    let goFlashTimer = 0;
    let lastAnnouncedStep: 3 | 2 | 1 | 0 | null = null;
    let prevMode: CameraMode = stateRef.current.cameraMode;
    const startCountdown = () => {
      countdownTimer = 3.0;
      goFlashTimer = 0;
      lastAnnouncedStep = null;
    };
    const triggerFlash = (kind: NonNullable<DriveTelemetry['screenFlash']>, duration = 0.5) => {
      screenFlash = kind;
      flashTimer = duration;
      flashId += 1;
    };
    let lastPadHitCounter = 0;
    let prevBoosting = false;
    let lastLap = driveState.lap;
    let lapTimerActive = false;
    let lapTimeMs = 0;
    let totalRaceTimeMs = 0;
    let raceFinished = false;
    let finalStandings: RaceStandingRow[] = [];
    let lastLapTimeMs: number | null = null;
    let lapDeltaMs: number | null = null;
    let bestLapTimeMs: number | null = null;
    try {
      const saved = window.localStorage.getItem('aether_circuit_best_lap_ms');
      if (saved) {
        const parsed = Number(saved);
        if (Number.isFinite(parsed) && parsed > 1000) bestLapTimeMs = parsed;
      }
    } catch {
      // Ignore storage errors
    }

    const pushToast = (msg: string, duration = 2.0) => {
      eventToast = msg;
      eventToastTimer = duration;
      toastVersion += 1;
    };

    const getSnapshots = (): RaceRacerSnapshot[] => {
      const playerMeta = VOXEL_ANIMALS.find((a) => a.id === stateRef.current.driverId) ?? VOXEL_ANIMALS[0];
      const snaps: RaceRacerSnapshot[] = [
        {
          id: 'player',
          isPlayer: true,
          t: driveState.t,
          lateral: driveState.lateral,
          lapProgress: driveState.lapProgress,
          speed: driveState.speed,
          hp: playerHp,
          shieldTimer: playerShieldTimer,
          primaryColor: playerMeta.primaryColor,
          name: playerMeta.name,
        },
      ];
      for (const ent of aiEntities) {
        snaps.push({
          id: ent.state.id,
          isPlayer: false,
          t: ent.state.t,
          lateral: ent.state.lateral,
          lapProgress: ent.state.lapProgress,
          speed: ent.state.speed,
          hp: ent.state.hp,
          shieldTimer: ent.state.shieldTimer,
          primaryColor: ent.state.primaryColor,
          name: ent.state.name,
        });
      }
      return snaps;
    };

    const spawnProjectile = (data: Omit<ActiveProjectile, 'id'>) => {
      const full: ActiveProjectile = { ...data, id: nextCombatId++ };
      const mesh = createProjectileVisual(data.kind);
      combatGroup.add(mesh);
      liveProjectiles.push({ data: full, mesh });
    };

    const _burstPos = new THREE.Vector3();

    const applyHitToPlayer = (label: string, dmg: number, knockLat = 0) => {
      if (playerShieldTimer > 0) {
        playerShieldTimer = 0;
        kartEffects.burstAt(_kartPos, 0x67e8f9, 22, 10);
        triggerFlash('shield', 0.45);
        triggerHaptic(25);
        audio.playHit(true);
        pushToast('SHIELD BLOCK', 1.7);
        return;
      }
      playerHp = Math.max(0, playerHp - dmg);
      playerStunTimer = 0.85;
      hitstopTimer = 0.045;
      hitShakeTimer = 0.58;
      const dir = knockLat !== 0 ? (knockLat > 0 ? 1 : -1) : Math.random() > 0.5 ? 1 : -1;
      const kick = knockLat !== 0 ? knockLat : dir * (2.4 + Math.random() * 1.4);
      playerSpinDir = dir;
      driveState = {
        ...driveState,
        speed: driveState.speed * 0.52,
        lateral: Math.max(-9.2, Math.min(9.2, driveState.lateral + kick)),
        wallHitTimer: 0.42,
      };
      triggerFlash('damage', 0.55);
      triggerHaptic([35, 25, 65]);
      audio.playSpinOut();
      if (playerHp <= 0) {
        playerSpinDuration = 1.05;
        playerSpinTimer = 1.05;
        playerRebootSpin = true;
        playerStunTimer = 1.15;
        playerHp = MAX_RACER_HP;
        playerShieldTimer = 1.15;
        playerBlinkTimer = 1.15;
        kartEffects.burstAt(_kartPos, 0xf97316, 42, 16);
        pushToast('HULL REBOOTED', 2.2);
      } else {
        playerSpinDuration = 0.78;
        playerSpinTimer = 0.78;
        playerRebootSpin = false;
        kartEffects.burstAt(_kartPos, 0xff4d6d, 30, 13);
        pushToast(label, 1.8);
      }
    };

    const applyHitToAi = (ent: AiEntity, dmg: number, pushLat = 0): 'hit' | 'shield' | 'reboot' => {
      const ai = ent.state;
      const af = sampleTrackAt(ai.t);
      _burstPos.set(
        af.position.x + af.binormal.x * ai.lateral + af.normal.x * 0.5,
        af.position.y + af.binormal.y * ai.lateral + af.normal.y * 0.5,
        af.position.z + af.binormal.z * ai.lateral + af.normal.z * 0.5
      );
      if (ai.shieldTimer > 0) {
        ai.shieldTimer = 0;
        kartEffects.burstAt(_burstPos, 0x67e8f9, 18, 10);
        return 'shield';
      }
      ai.hp = Math.max(0, ai.hp - dmg);
      ai.stunTimer = 0.78;
      ai.speed *= 0.58;
      ai.wallHitTimer = 0.36;
      const kick = pushLat !== 0 ? pushLat : (Math.random() > 0.5 ? 1 : -1) * 2.4;
      ai.lateral = Math.max(-9.0, Math.min(9.0, ai.lateral + kick));
      ent.spinDir = kick >= 0 ? 1 : -1;
      if (ai.hp <= 0) {
        ai.hp = MAX_RACER_HP;
        ai.stunTimer = 1.05;
        ent.spinDuration = 1.05;
        ent.spinTimer = 1.05;
        ent.rebootSpin = true;
        kartEffects.burstAt(_burstPos, 0xf97316, 36, 15);
        return 'reboot';
      }
      ent.spinDuration = 0.78;
      ent.spinTimer = 0.78;
      ent.rebootSpin = false;
      kartEffects.burstAt(_burstPos, 0xff4d6d, 24, 12);
      return 'hit';
    };

    const activatePowerUp = (
      ownerId: string,
      kind: PowerUpType,
      originT: number,
      originLat: number,
      originSpeed: number
    ) => {
      const isPlayer = ownerId === 'player';
      const ownerEnt = isPlayer ? null : aiEntities.find((e) => e.state.id === ownerId) ?? null;

      if (isPlayer) {
        audio.playFire(kind);
        pushToast(POWER_UPS[kind].label.toUpperCase(), 1.4);
      } else if (ownerEnt && Math.abs(wrappedDeltaT(driveState.t, originT)) * totalLen < 120) {
        audio.playFire(kind);
      }

      switch (kind) {
        case 'nitro':
          if (isPlayer) {
            driveState = {
              ...driveState,
              boostTimer: Math.max(driveState.boostTimer, 1.85),
              speed: Math.max(driveState.speed, 62),
            };
          } else if (ownerEnt) {
            ownerEnt.state.boostTimer = Math.max(ownerEnt.state.boostTimer, 1.7);
            ownerEnt.state.speed = Math.max(ownerEnt.state.speed, 58);
          }
          break;
        case 'shield':
          if (isPlayer) {
            playerShieldTimer = 6.0;
          } else if (ownerEnt) {
            ownerEnt.state.shieldTimer = 5.5;
          }
          break;
        case 'repair':
          if (isPlayer) {
            playerHp = Math.min(MAX_RACER_HP, playerHp + 2);
            driveState = {
              ...driveState,
              boostTimer: Math.max(driveState.boostTimer, 0.65),
            };
            pushToast('REPAIRED +2', 1.6);
          } else if (ownerEnt) {
            ownerEnt.state.hp = Math.min(MAX_RACER_HP, ownerEnt.state.hp + 2);
            ownerEnt.state.boostTimer = Math.max(ownerEnt.state.boostTimer, 0.55);
          }
          break;
        case 'shunt': {
          // Lock onto nearest rival ahead within 240 m
          const snaps = getSnapshots();
          let bestTarget: string | null = null;
          let bestAhead = 240;
          for (const s of snaps) {
            if (s.id === ownerId) continue;
            const dAhead = wrappedDeltaT(originT, s.t) * totalLen;
            if (dAhead > 2 && dAhead < bestAhead) {
              bestAhead = dAhead;
              bestTarget = s.id;
            }
          }
          spawnProjectile({
            kind: 'shunt',
            ownerId,
            t: ((originT + 3.4 / totalLen) % 1 + 1) % 1,
            lateral: originLat,
            speed: Math.max(90, originSpeed + 36),
            latSpeed: 0,
            targetId: bestTarget,
            life: 4.5,
            maxLife: 4.5,
            radiusMeters: 2.8,
          });
          break;
        }
        case 'bolt': {
          for (let i = 0; i < 3; i++) {
            spawnProjectile({
              kind: 'bolt',
              ownerId,
              t: ((originT + (3.2 + i * 4.2) / totalLen) % 1 + 1) % 1,
              lateral: originLat + (i - 1) * 0.55,
              speed: Math.max(106, originSpeed + 50),
              latSpeed: 0,
              targetId: null,
              life: 2.4,
              maxLife: 2.4,
              radiusMeters: 2.2,
            });
          }
          break;
        }
        case 'mine': {
          spawnProjectile({
            kind: 'mine',
            ownerId,
            t: ((originT - 3.8 / totalLen) % 1 + 1) % 1,
            lateral: originLat,
            speed: 0,
            latSpeed: 0,
            targetId: null,
            life: 22.0,
            maxLife: 22.0,
            radiusMeters: 2.6,
          });
          break;
        }
        case 'barge': {
          const waveMesh = createBargeWaveMesh();
          combatGroup.add(waveMesh);
          liveWaves.push({
            data: {
              id: nextCombatId++,
              ownerId,
              t: originT,
              lateral: originLat,
              life: 0.65,
              maxLife: 0.65,
              radiusMeters: 16,
            },
            mesh: waveMesh,
            hitIds: new Set<string>(),
          });
          break;
        }
        case 'shock': {
          const sorted = sortRaceStandings(getSnapshots());
          const leader = sorted[0];
          const leaderT = leader ? leader.t : originT;
          const baseLat = leader ? leader.lateral : 0;
          const laneChoices = [baseLat, baseLat >= 0 ? -4.5 : 4.5, 0];
          for (let i = 0; i < 3; i++) {
            spawnProjectile({
              kind: 'shock',
              ownerId,
              t: ((leaderT + (24 + i * 22) / totalLen) % 1 + 1) % 1,
              lateral: laneChoices[i],
              speed: 0,
              latSpeed: 0,
              targetId: null,
              life: 9.0,
              maxLife: 9.0,
              radiusMeters: 3.6,
            });
          }
          if (!isPlayer && leader?.isPlayer) {
            pushToast('SHOCK INCOMING', 2.0);
          }
          break;
        }
      }
    };

    const firePlayerPowerUp = () => {
      if (stateRef.current.cameraMode !== 'drive') return;
      const used = consumeSelectedPowerUp(playerInventory);
      if (!used) return;
      activatePowerUp('player', used, driveState.t, driveState.lateral, driveState.speed);
    };

    const cyclePlayerPowerUp = (dir: 1 | -1 = 1) => {
      cycleInventorySlot(playerInventory, dir);
    };

    if (powerUpActionRef) {
      powerUpActionRef.current = {
        fire: firePlayerPowerUp,
        cycle: cyclePlayerPowerUp,
      };
    }

    const swapDriver = (nextId: string) => {
      scene.remove(kartRig.group);
      disposeObject3D(playerShieldDome);
      kartRig.dispose();
      kartRig = createVoxelKartRig(nextId);
      playerShieldDome = createShieldDome();
      kartRig.group.add(playerShieldDome);
      scene.add(kartRig.group);
      // Avoid duplicating player's chosen animal among AI rivals
      if (aiEntities.some((e) => e.state.driverId === nextId)) {
        buildAiEntities(nextId);
      }
    };
    appliedRef.current.swapDriverFn = swapDriver;

    const resetDrive = () => {
      driveState = createInitialDriveState(0.015);
      playerHp = MAX_RACER_HP;
      playerShieldTimer = 0;
      playerStunTimer = 0;
      playerBlinkTimer = 0;
      playerSpinTimer = 0;
      playerSpinDuration = 0.78;
      playerSpinDir = 1;
      playerRebootSpin = false;
      hitstopTimer = 0;
      hitShakeTimer = 0;
      camPunchDip = 0;
      camDriftSway = 0;
      draftCharge = 0;
      draftCooldown = 0;
      drafting = false;
      prevPlayerPos = 6;
      screenFlash = null;
      flashTimer = 0;
      lastLockedId = null;
      shuntLocked = false;
      lockOnReticle.visible = false;
      victoryAngle = 0.5;
      confettiTimer = 0;
      confettiWavesLeft = 0;
      kartRig.group.visible = true;
      playerInventory = { slots: [], selectedIndex: 0 };
      eventToast = null;
      eventToastTimer = 0;
      lastPadHitCounter = 0;
      prevBoosting = false;
      lastLap = driveState.lap;
      lapTimerActive = false;
      lapTimeMs = 0;
      totalRaceTimeMs = 0;
      raceFinished = false;
      finalStandings = [];
      lastLapTimeMs = null;
      lapDeltaMs = null;
      for (const pk of pickups) pk.respawnTimer = 0;
      clearCombat();
      buildAiEntities(stateRef.current.driverId);
      kartEffects.reset();
      startCountdown();
      appliedRef.current.needsPresetMove = true;
    };
    appliedRef.current.resetDriveFn = resetDrive;

    const applyMoodAll = (m: LightingMood) => {
      skyRig.applyMood(m, renderer);
      world.applyMood(m);
      const glow = LIGHTING_MOODS[m].crystalEmissive;
      scene.environmentIntensity = m === 'daybreak' ? 0.68 : m === 'starlight' ? 0.48 : 0.58;
      for (const mat of track.emissiveMaterials) {
        if (mat.userData?.glowIntensity) {
          mat.userData.glowIntensity.value = glow;
        } else if (mat.userData?.isRoadEmissive) {
          mat.emissiveIntensity = m === 'daybreak' ? 0.65 : m === 'starlight' ? 1.15 : 0.92;
        } else if (mat.color.getHex() === 0xffffff) {
          mat.emissiveIntensity = mat.map ? 0.35 : glow;
        } else {
          mat.emissiveIntensity = Math.min(1.5, glow * 1.4);
        }
      }
    };
    appliedRef.current.applyMoodFn = applyMoodAll;
    applyMoodAll(stateRef.current.lightingMood);

    // Pre-compile shaders once on GPU (skip on software WebGL to avoid stall)
    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    // Camera preset targets derived from actual scene landmarks
    const presets: Record<Exclude<CameraMode, 'drive' | 'flythrough' | 'orbit'>, { pos: THREE.Vector3; target: THREE.Vector3 }> = {
      overview: { pos: overviewCamPos, target: overviewTarget },
      overpass: { pos: world.anchors.overpassCamPos, target: world.anchors.overpassTarget },
      arch: {
        pos: world.anchors.archCamPos,
        target: world.anchors.archTarget,
      },
      waterfall: { pos: world.anchors.waterfallCamPos, target: world.anchors.waterfallTarget },
    };

    // Place camera immediately on the initial preset (drive handles its own snap on first tick)
    if (
      stateRef.current.cameraMode !== 'drive' &&
      stateRef.current.cameraMode !== 'flythrough' &&
      stateRef.current.cameraMode !== 'orbit'
    ) {
      const initPreset = presets[stateRef.current.cameraMode];
      camera.position.copy(initPreset.pos);
      controls.target.copy(initPreset.target);
      controls.update();
    }

    // Track flythrough progress
    let trackT = 0.015; // Start right approaching the Grand Start/Finish Citadel Gate!
    let lastReportTime = 0;
    let lastDriveReportTime = 0;
    let lastTelemetrySig = '';

    // Pre-allocated scratch vectors & matrix (zero GC in loop)
    const _desiredPos = new THREE.Vector3();
    const _desiredTarget = new THREE.Vector3();
    const _upVec = new THREE.Vector3(0, 1, 0);
    const _kartPos = new THREE.Vector3();
    const _kartFwd = new THREE.Vector3();
    const _kartRight = new THREE.Vector3();
    const _kartLeft = new THREE.Vector3();
    const _kartUp = new THREE.Vector3();
    const _basisMat = new THREE.Matrix4();

    const handleResize = () => {
      if (!container) return;
      const w = container.clientWidth || window.innerWidth;
      const h = container.clientHeight || window.innerHeight;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      renderer.setPixelRatio(
        isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2)
      );
    };
    window.addEventListener('resize', handleResize);

    // Subtle WASD/Arrow free-camera glide support when orbiting
    const keys = new Set<string>();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const key = e.key.toLowerCase();
      if (stateRef.current.cameraMode === 'drive') {
        if (key === ' ' || key.startsWith('arrow')) {
          e.preventDefault();
        }
        if (!e.repeat && (key === 'e' || key === 'f')) {
          firePlayerPowerUp();
        } else if (!e.repeat && key === 'q') {
          cyclePlayerPowerUp(1);
        }
      }
      keys.add(key);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      keys.delete(e.key.toLowerCase());
    };
    const onUnlockAudio = () => audio.unlock();
    window.addEventListener('pointerdown', onUnlockAudio, { passive: true });
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keydown', onUnlockAudio, { passive: true });
    window.addEventListener('keyup', onKeyUp);

    let disposed = false;
    let frameId = 0;
    let lastPerf = performance.now();
    let simTime = 0;

    const afterDraw = (cb: () => void) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (typeof gl.fenceSync === 'function') {
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          if (disposed) {
            if (sync) gl.deleteSync(sync);
            return;
          }
          const status = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
          if (status === gl.UNSIGNALED) {
            frameId = window.setTimeout(poll, 5);
          } else {
            if (sync) gl.deleteSync(sync);
            frameId = window.setTimeout(cb, 80);
          }
        };
        frameId = window.setTimeout(poll, 5);
      } else {
        frameId = window.setTimeout(cb, 90);
      }
    };

    const _fwd = new THREE.Vector3();
    const _right = new THREE.Vector3();

    const tick = () => {
      if (disposed) return;

      const now = performance.now();
      const dt = Math.min(0.08, Math.max(0.001, (now - lastPerf) / 1000));
      lastPerf = now;
      simTime += dt;

      const mode = stateRef.current.cameraMode;
      const playing = stateRef.current.isPlaying;

      // Consume scrub slider jumps immediately
      if (stateRef.current.scrubTarget !== null) {
        trackT = ((stateRef.current.scrubTarget % 1) + 1) % 1;
        stateRef.current.onScrubConsumed();
        stateRef.current.onProgress(trackT, trackT * totalLen);
        appliedRef.current.needsPresetMove = true;
      }

      // Advance animated sky, waterfalls, floating spires, cloud drift, boost pads, rails, chevrons & pickups
      skyRig.update(simTime);
      world.update(simTime);
      track.update(simTime);

      // Update pickup respawn timers and animations across ALL camera views
      for (let i = 0; i < pickups.length; i++) {
        if (pickups[i].respawnTimer > 0) {
          pickups[i].respawnTimer = Math.max(0, pickups[i].respawnTimer - dt);
        }
      }
      pickupVisuals.update(simTime, pickups);

      // Update player combat & juice timers
      if (playerShieldTimer > 0) playerShieldTimer = Math.max(0, playerShieldTimer - dt);
      if (playerStunTimer > 0) playerStunTimer = Math.max(0, playerStunTimer - dt);
      if (playerBlinkTimer > 0) playerBlinkTimer = Math.max(0, playerBlinkTimer - dt);
      if (playerSpinTimer > 0) playerSpinTimer = Math.max(0, playerSpinTimer - dt);
      if (hitShakeTimer > 0) hitShakeTimer = Math.max(0, hitShakeTimer - dt);
      if (camPunchDip > 0) camPunchDip = Math.max(0, camPunchDip - dt * 2.4);
      if (draftCooldown > 0) draftCooldown = Math.max(0, draftCooldown - dt);
      if (flashTimer > 0) {
        flashTimer = Math.max(0, flashTimer - dt);
        if (flashTimer === 0) screenFlash = null;
      }
      if (eventToastTimer > 0) {
        eventToastTimer = Math.max(0, eventToastTimer - dt);
        if (eventToastTimer === 0) {
          eventToast = null;
          toastVersion += 1;
        }
      }

      // Trigger countdown cleanly whenever entering Drive mode from another view
      if (mode === 'drive' && prevMode !== 'drive') {
        startCountdown();
      } else if (mode !== 'drive') {
        goFlashTimer = 0;
      }
      prevMode = mode;

      // Compute combined keyboard + touch driving input when in drive mode
      const kThrottle = keys.has('w') || keys.has('arrowup') ? 1 : 0;
      const kBrake = keys.has('s') || keys.has('arrowdown') ? 1 : 0;
      const kLeft = keys.has('a') || keys.has('arrowleft') ? 1 : 0;
      const kRight = keys.has('d') || keys.has('arrowright') ? 1 : 0;
      const kDrift = keys.has(' ') || keys.has('shift');
      const touch = touchInputRef.current;

      const rawThrottle = Math.max(kThrottle, touch.throttle);
      let countdownStep: 3 | 2 | 1 | 0 | null = null;
      if (mode === 'drive') {
        if (countdownTimer > 0) {
          const stepNow = Math.min(3, Math.ceil(countdownTimer)) as 3 | 2 | 1;
          countdownStep = stepNow;
          if (stepNow !== lastAnnouncedStep) {
            lastAnnouncedStep = stepNow;
            audio.playCountdownTick(stepNow);
            triggerHaptic(15);
          }
          countdownTimer = Math.max(0, countdownTimer - dt);
          if (countdownTimer === 0) {
            goFlashTimer = 0.72;
            lastAnnouncedStep = 0;
            countdownStep = 0;
            audio.playCountdownTick(0);
            triggerHaptic([30, 20, 55]);
            if (rawThrottle > 0.2) {
              driveState = {
                ...driveState,
                boostTimer: Math.max(driveState.boostTimer, 0.7),
                speed: Math.max(driveState.speed, 22),
              };
              triggerFlash('boost', 0.42);
              pushToast('BOOST START!', 1.25);
            }
          }
        } else if (goFlashTimer > 0) {
          goFlashTimer = Math.max(0, goFlashTimer - dt);
          countdownStep = goFlashTimer > 0 ? 0 : null;
        }
      }
      const countdownHold = mode === 'drive' && countdownTimer > 0;

      const driveInput: DriveInput =
        mode === 'drive' && !countdownHold && !raceFinished
          ? {
              throttle: rawThrottle,
              brake: Math.max(kBrake, touch.brake),
              steer: Math.max(-1, Math.min(1, kRight - kLeft + touch.steer)),
              drift: kDrift || touch.drift,
              brakeOrDrift: touch.brakeOrDrift,
            }
          : { throttle: 0, brake: 0, steer: 0, drift: false, brakeOrDrift: false };

      // Brief micro hitstop freeze on heavy impact for extra crunch
      const frozenByHitstop = hitstopTimer > 0;
      if (frozenByHitstop) {
        hitstopTimer = Math.max(0, hitstopTimer - dt);
      }

      if (mode === 'drive' && !countdownHold && !frozenByHitstop) {
        driveState = stepDrivePhysics(driveState, driveInput, dt, totalLen);
        // Apply brief EMP/hit stun speed cap cleanly without altering core physics tests
        if (playerStunTimer > 0 && driveState.speed > 31) {
          driveState = {
            ...driveState,
            speed: driveState.speed + (28 - driveState.speed) * Math.min(1, dt * 6),
          };
        }
      }

      // Step AI rival racers & combat simulation (held cleanly on grid during 3-2-1 countdown)
      const racingActive = mode === 'drive' && !countdownHold && !raceFinished && !frozenByHitstop;
      _activeMines.length = 0;
      for (let i = 0; i < liveProjectiles.length; i++) {
        if (liveProjectiles[i].data.kind === 'mine') {
          _activeMines.push(liveProjectiles[i].data);
        }
      }

      for (let i = 0; i < aiEntities.length; i++) {
        const ent = aiEntities[i];
        if (!frozenByHitstop && ent.spinTimer > 0) {
          ent.spinTimer = Math.max(0, ent.spinTimer - dt);
        }
        stepAiRacer(ent.state, driveState.lapProgress, _activeMines, pickups, dt, totalLen, racingActive);

        // Smarter AI power-up selection & faster firing cadence
        if (racingActive && ent.state.fireCooldown <= 0 && ent.state.inventory.slots.length > 0) {
          const slots = ent.state.inventory.slots;
          const aiAheadOfPlayer = ent.state.lapProgress > driveState.lapProgress;
          let pickIdx = 0;
          if (ent.state.hp <= 2 && slots.includes('repair')) {
            pickIdx = slots.indexOf('repair');
          } else if (aiAheadOfPlayer && slots.includes('mine')) {
            pickIdx = slots.indexOf('mine');
          } else if (aiAheadOfPlayer && slots.includes('shield')) {
            pickIdx = slots.indexOf('shield');
          } else if (!aiAheadOfPlayer && slots.includes('nitro')) {
            pickIdx = slots.indexOf('nitro');
          } else if (!aiAheadOfPlayer && slots.includes('shunt')) {
            pickIdx = slots.indexOf('shunt');
          }
          ent.state.inventory.selectedIndex = pickIdx;
          const used = consumeSelectedPowerUp(ent.state.inventory);
          if (used) {
            activatePowerUp(ent.state.id, used, ent.state.t, ent.state.lateral, ent.state.speed);
            ent.state.fireCooldown = 1.7 + Math.random() * 1.6;
          }
        }
      }

      // Pickup collection checks (player + AIs)
      if (racingActive) {
        for (let i = 0; i < pickups.length; i++) {
          const pk = pickups[i];
          if (pk.respawnTimer > 0) continue;

          const pDistS = Math.abs(wrappedDeltaT(driveState.t, pk.t)) * totalLen;
          if (pDistS <= 5.2 && Math.abs(driveState.lateral - pk.lateral) <= 2.65) {
            const added = addPickupToInventory(playerInventory, pk.type);
            if (added) {
              audio.playPickup(pk.type);
              pushToast(`+${POWER_UPS[pk.type].label.toUpperCase()}`, 1.4);
              pk.respawnTimer = PICKUP_RESPAWN_SECONDS;
            } else {
              pushToast('SLOTS FULL', 1.1);
            }
            continue;
          }

          for (let j = 0; j < aiEntities.length; j++) {
            const ai = aiEntities[j].state;
            const aDistS = Math.abs(wrappedDeltaT(ai.t, pk.t)) * totalLen;
            if (aDistS <= 5.0 && Math.abs(ai.lateral - pk.lateral) <= 2.6) {
              addPickupToInventory(ai.inventory, pk.type);
              pk.respawnTimer = PICKUP_RESPAWN_SECONDS;
              break;
            }
          }
        }

        // Gentle elastic kart-to-kart bumping (player vs AIs, AI vs AI)
        for (let i = 0; i < aiEntities.length; i++) {
          const ai = aiEntities[i].state;
          const ds = wrappedDeltaT(driveState.t, ai.t) * totalLen;
          const dl = ai.lateral - driveState.lateral;
          const dist = Math.hypot(ds, dl);
          if (dist < 2.9 && dist > 0.01) {
            const overlap = (2.9 - dist) * 0.5;
            const nLat = dl / dist;
            driveState = {
              ...driveState,
              lateral: Math.max(-9.2, Math.min(9.2, driveState.lateral - nLat * overlap)),
            };
            ai.lateral = Math.max(-9.0, Math.min(9.0, ai.lateral + nLat * overlap));
          }

          for (let j = i + 1; j < aiEntities.length; j++) {
            const b = aiEntities[j].state;
            const ds2 = wrappedDeltaT(ai.t, b.t) * totalLen;
            const dl2 = b.lateral - ai.lateral;
            const d2 = Math.hypot(ds2, dl2);
            if (d2 < 2.8 && d2 > 0.01) {
              const ov2 = (2.8 - d2) * 0.45;
              const nLat2 = dl2 / d2;
              ai.lateral = Math.max(-9.0, Math.min(9.0, ai.lateral - nLat2 * ov2));
              b.lateral = Math.max(-9.0, Math.min(9.0, b.lateral + nLat2 * ov2));
            }
          }
        }

        // Step active projectiles & hazards
        for (let i = liveProjectiles.length - 1; i >= 0; i--) {
          const lp = liveProjectiles[i];
          const p = lp.data;
          p.life -= dt;

          if (p.kind === 'shunt' && p.targetId) {
            let tgtT: number | null = null;
            let tgtLat = 0;
            if (p.targetId === 'player') {
              tgtT = driveState.t;
              tgtLat = driveState.lateral;
            } else {
              const targetEnt = aiEntities.find((e) => e.state.id === p.targetId);
              if (targetEnt) {
                tgtT = targetEnt.state.t;
                tgtLat = targetEnt.state.lateral;
              }
            }
            if (tgtT !== null) {
              const latDiff = tgtLat - p.lateral;
              p.latSpeed = Math.max(-22, Math.min(22, latDiff * 6.0));
            }
          }

          p.t = ((p.t + (p.speed * dt) / totalLen) % 1 + 1) % 1;
          p.lateral = Math.max(-9.2, Math.min(9.2, p.lateral + p.latSpeed * dt));

          // Check armed collisions (mines arm after 0.65s so owner never self-hits)
          let hit = false;
          const armed = p.kind !== 'mine' || p.maxLife - p.life > 0.65;
          if (armed) {
            if (p.ownerId !== 'player') {
              const dPlayer = trackSpaceDistance(p.t, p.lateral, driveState.t, driveState.lateral, totalLen);
              if (dPlayer <= p.radiusMeters) {
                const label =
                  p.kind === 'shunt'
                    ? 'SHUNT HIT'
                    : p.kind === 'bolt'
                      ? 'BOLT HIT'
                      : p.kind === 'mine'
                        ? 'MINE HIT'
                        : 'SHOCK HIT';
                const knockDir = driveState.lateral >= p.lateral ? 1 : -1;
                applyHitToPlayer(label, p.kind === 'bolt' ? 1 : 2, knockDir * 3.1);
                hit = true;
              } else if (
                !lp.nearMissed &&
                driveState.speed > 25 &&
                (p.kind === 'shunt' || p.kind === 'bolt' || p.kind === 'mine') &&
                dPlayer > p.radiusMeters &&
                dPlayer <= 6.5
              ) {
                lp.nearMissed = true;
                driveState = {
                  ...driveState,
                  boostTimer: Math.max(driveState.boostTimer, 0.25),
                };
                kartEffects.burstAt(_kartPos, 0xfef08a, 10, 6);
                audio.playNearMiss();
                triggerHaptic(12);
                pushToast('NEAR MISS!', 1.0);
              }
            }
            if (!hit) {
              for (let j = 0; j < aiEntities.length; j++) {
                const ent = aiEntities[j];
                if (ent.state.id === p.ownerId) continue;
                const dAi = trackSpaceDistance(p.t, p.lateral, ent.state.t, ent.state.lateral, totalLen);
                if (dAi <= p.radiusMeters) {
                  const outcome = applyHitToAi(ent, p.kind === 'bolt' ? 1 : 2);
                  if (p.ownerId === 'player') {
                    audio.playHit(outcome === 'shield');
                    pushToast(
                      outcome === 'shield'
                        ? `${ent.state.name.toUpperCase()} SHIELDED`
                        : outcome === 'reboot'
                          ? `${ent.state.name.toUpperCase()} WRECKED!`
                          : `HIT ${ent.state.name.toUpperCase()}`,
                      1.4
                    );
                  }
                  hit = true;
                  break;
                }
              }
            }
          }

          if (hit || p.life <= 0) {
            combatGroup.remove(lp.mesh);
            disposeObject3D(lp.mesh);
            liveProjectiles.splice(i, 1);
            continue;
          }

          // Place projectile mesh on spline surface
          const pf = sampleTrackAt(p.t);
          lp.mesh.position.set(
            pf.position.x + pf.binormal.x * p.lateral + pf.normal.x * (p.kind === 'mine' || p.kind === 'shock' ? 0.08 : 1.15),
            pf.position.y + pf.binormal.y * p.lateral + pf.normal.y * (p.kind === 'mine' || p.kind === 'shock' ? 0.08 : 1.15),
            pf.position.z + pf.binormal.z * p.lateral + pf.normal.z * (p.kind === 'mine' || p.kind === 'shock' ? 0.08 : 1.15)
          );
          _kartUp.set(pf.normal.x, pf.normal.y, pf.normal.z).normalize();
          _kartFwd.set(pf.tangent.x, pf.tangent.y, pf.tangent.z).normalize();
          _kartLeft.crossVectors(_kartUp, _kartFwd).normalize();
          _basisMat.makeBasis(_kartLeft, _kartUp, _kartFwd);
          lp.mesh.quaternion.setFromRotationMatrix(_basisMat);
          if (p.kind === 'shunt') {
            lp.mesh.rotateZ(simTime * 5.2);
          } else if (p.kind === 'mine') {
            const pulse = 1 + Math.sin(simTime * 9.0) * 0.14;
            lp.mesh.children[1]?.scale.setScalar(pulse);
            lp.mesh.children[2]?.scale.setScalar(pulse);
          } else if (p.kind === 'shock') {
            const s = 0.94 + Math.sin(simTime * 7.5 + p.id) * 0.08;
            lp.mesh.scale.set(s, 1, s);
          }
        }

        // Step expanding Barge shockwaves
        for (let i = liveWaves.length - 1; i >= 0; i--) {
          const lw = liveWaves[i];
          const w = lw.data;
          const prevFrac = 1 - w.life / w.maxLife;
          w.life -= dt;
          const frac = Math.min(1, 1 - w.life / w.maxLife);
          const curRadius = Math.max(1.2, frac * w.radiusMeters);
          const prevRadius = Math.max(0.5, prevFrac * w.radiusMeters);

          // Push & damage rivals caught by wave front (at most once per target)
          if (w.ownerId !== 'player' && !lw.hitIds.has('player')) {
            const dP = trackSpaceDistance(w.t, w.lateral, driveState.t, driveState.lateral, totalLen);
            if (dP >= prevRadius - 1.8 && dP <= curRadius + 1.8) {
              lw.hitIds.add('player');
              const knockSign = driveState.lateral >= w.lateral ? 1 : -1;
              applyHitToPlayer('BARGE HIT', 1, knockSign * 3.8);
            }
          }
          for (let j = 0; j < aiEntities.length; j++) {
            const ent = aiEntities[j];
            if (ent.state.id === w.ownerId || lw.hitIds.has(ent.state.id)) continue;
            const dA = trackSpaceDistance(w.t, w.lateral, ent.state.t, ent.state.lateral, totalLen);
            if (dA >= prevRadius - 1.8 && dA <= curRadius + 1.8) {
              lw.hitIds.add(ent.state.id);
              const pushSign = ent.state.lateral >= w.lateral ? 1 : -1;
              const outcome = applyHitToAi(ent, 1, pushSign * 3.8);
              if (w.ownerId === 'player') {
                audio.playHit(outcome === 'shield');
                pushToast(
                  outcome === 'shield'
                    ? `${ent.state.name.toUpperCase()} SHIELDED`
                    : `BARGED ${ent.state.name.toUpperCase()}`,
                  1.4
                );
              }
            }
          }

          // Clear enemy projectiles intercepted by the Barge wave
          for (let j = liveProjectiles.length - 1; j >= 0; j--) {
            const lp = liveProjectiles[j];
            if (lp.data.ownerId === w.ownerId) continue;
            const dPr = trackSpaceDistance(w.t, w.lateral, lp.data.t, lp.data.lateral, totalLen);
            if (dPr <= curRadius + 1.5) {
              combatGroup.remove(lp.mesh);
              disposeObject3D(lp.mesh);
              liveProjectiles.splice(j, 1);
            }
          }

          if (w.life <= 0) {
            combatGroup.remove(lw.mesh);
            disposeObject3D(lw.mesh);
            liveWaves.splice(i, 1);
            continue;
          }

          const wf = sampleTrackAt(w.t);
          lw.mesh.position.set(
            wf.position.x + wf.binormal.x * w.lateral + wf.normal.x * 1.15,
            wf.position.y + wf.binormal.y * w.lateral + wf.normal.y * 1.15,
            wf.position.z + wf.binormal.z * w.lateral + wf.normal.z * 1.15
          );
          _kartUp.set(wf.normal.x, wf.normal.y, wf.normal.z).normalize();
          _kartFwd.set(wf.tangent.x, wf.tangent.y, wf.tangent.z).normalize();
          _kartLeft.crossVectors(_kartUp, _kartFwd).normalize();
          _basisMat.makeBasis(_kartLeft, _kartUp, _kartFwd);
          lw.mesh.quaternion.setFromRotationMatrix(_basisMat);
          lw.mesh.scale.set(curRadius, 1, curRadius);
          const waveMat = lw.mesh.material as THREE.MeshBasicMaterial;
          waveMat.opacity = Math.max(0, (1 - frac) * 0.9);
        }
      }

      // Position & animate all 5 AI rival karts + their Fresnel shield domes
      for (let i = 0; i < aiEntities.length; i++) {
        const ent = aiEntities[i];
        const ai = ent.state;
        const af = sampleTrackAt(ai.t);
        const aiSlip = ai.driftDir !== 0 ? ai.driftDir * 0.2 : 0;
        const aiSpinFrac = ent.spinTimer > 0 ? ent.spinTimer / Math.max(0.01, ent.spinDuration) : 0;
        const aiSpinAngle =
          aiSpinFrac > 0
            ? (1 - aiSpinFrac) * Math.PI * (ent.rebootSpin ? 4 : 2) * ent.spinDir
            : 0;
        const aiHopY = aiSpinFrac > 0 ? Math.sin(aiSpinFrac * Math.PI) * 2.0 : 0;
        const aiYaw = ai.headingOffset + aiSlip + aiSpinAngle;
        const cA = Math.cos(aiYaw);
        const sA = Math.sin(aiYaw);

        ent.rig.group.position.set(
          af.position.x + af.binormal.x * ai.lateral + af.normal.x * (0.04 + aiHopY),
          af.position.y + af.binormal.y * ai.lateral + af.normal.y * (0.04 + aiHopY),
          af.position.z + af.binormal.z * ai.lateral + af.normal.z * (0.04 + aiHopY)
        );
        _kartFwd
          .set(
            af.tangent.x * cA + af.binormal.x * sA,
            af.tangent.y * cA + af.binormal.y * sA,
            af.tangent.z * cA + af.binormal.z * sA
          )
          .normalize();
        _kartRight
          .set(
            af.binormal.x * cA - af.tangent.x * sA,
            af.binormal.y * cA - af.tangent.y * sA,
            af.binormal.z * cA - af.tangent.z * sA
          )
          .normalize();
        _kartUp.set(af.normal.x, af.normal.y, af.normal.z).normalize();
        _kartLeft.copy(_kartRight).negate();
        _basisMat.makeBasis(_kartLeft, _kartUp, _kartFwd);
        ent.rig.group.quaternion.setFromRotationMatrix(_basisMat);

        ent.rig.update({
          wheelSpin: ai.wheelSpin,
          steerAngle: ai.steerAngle,
          speedRatio: ai.speed / 62,
          drifting: ai.driftDir !== 0,
          boosting: ai.boostTimer > 0,
          braking: false,
          wallHit: ai.wallHitTimer > 0,
          time: simTime + i * 0.7,
          dt,
        });

        ent.shieldDome.visible = ai.shieldTimer > 0;
        if (ent.shieldDome.visible) {
          (ent.shieldDome.material as THREE.ShaderMaterial).uniforms.uTime.value = simTime;
        }
      }

      // Place and orient the Voxel Kart strictly on the spline surface (visible in ALL views!)
      const kartFrame = sampleTrackAt(driveState.t);
      const visualSlip = driveState.driftDir !== 0 ? driveState.driftDir * 0.24 : 0;
      const pSpinFrac = playerSpinTimer > 0 ? playerSpinTimer / Math.max(0.01, playerSpinDuration) : 0;
      const pSpinAngle =
        pSpinFrac > 0
          ? (1 - pSpinFrac) * Math.PI * (playerRebootSpin ? 4 : 2) * playerSpinDir
          : 0;
      const pHopY = pSpinFrac > 0 ? Math.sin(pSpinFrac * Math.PI) * 2.15 : 0;
      const driveYaw = driveState.headingOffset + visualSlip;
      const cosY = Math.cos(driveYaw);
      const sinY = Math.sin(driveYaw);

      // Keep _kartPos / _kartFwd / _kartRight on the steady travel heading so the chase camera never swings during spin-out
      _kartPos.set(
        kartFrame.position.x + kartFrame.binormal.x * driveState.lateral + kartFrame.normal.x * 0.04,
        kartFrame.position.y + kartFrame.binormal.y * driveState.lateral + kartFrame.normal.y * 0.04,
        kartFrame.position.z + kartFrame.binormal.z * driveState.lateral + kartFrame.normal.z * 0.04
      );
      _kartFwd
        .set(
          kartFrame.tangent.x * cosY + kartFrame.binormal.x * sinY,
          kartFrame.tangent.y * cosY + kartFrame.binormal.y * sinY,
          kartFrame.tangent.z * cosY + kartFrame.binormal.z * sinY
        )
        .normalize();
      _kartRight
        .set(
          kartFrame.binormal.x * cosY - kartFrame.tangent.x * sinY,
          kartFrame.binormal.y * cosY - kartFrame.tangent.y * sinY,
          kartFrame.binormal.z * cosY - kartFrame.tangent.z * sinY
        )
        .normalize();
      _kartUp.set(kartFrame.normal.x, kartFrame.normal.y, kartFrame.normal.z).normalize();
      // Local kart coords: +X = left (-right), +Y = up, +Z = forward
      _kartLeft.copy(_kartRight).negate();
      _basisMat.makeBasis(_kartLeft, _kartUp, _kartFwd);
      kartRig.group.position.copy(_kartPos).addScaledVector(_kartUp, pHopY);
      kartRig.group.quaternion.setFromRotationMatrix(_basisMat);
      if (pSpinAngle !== 0) {
        kartRig.group.rotateY(pSpinAngle);
      }
      kartRig.group.visible =
        playerBlinkTimer > 0 ? Math.floor(simTime * 18) % 2 === 0 : true;
      playerShieldDome.visible = playerShieldTimer > 0;
      if (playerShieldDome.visible) {
        (playerShieldDome.material as THREE.ShaderMaterial).uniforms.uTime.value = simTime;
      }

      // Slipstream Drafting & Slingshot Surge
      if (racingActive && driveState.speed > 30 && draftCooldown <= 0) {
        let inSlipstream = false;
        for (let i = 0; i < aiEntities.length; i++) {
          const ai = aiEntities[i].state;
          const dAhead = wrappedDeltaT(driveState.t, ai.t) * totalLen;
          if (dAhead >= 5 && dAhead <= 38 && Math.abs(ai.lateral - driveState.lateral) < 3.1) {
            inSlipstream = true;
            break;
          }
        }
        drafting = inSlipstream;
        if (inSlipstream) {
          draftCharge = Math.min(1, draftCharge + dt * 0.95);
          if (draftCharge >= 1) {
            draftCharge = 0;
            drafting = false;
            draftCooldown = 2.0;
            driveState = {
              ...driveState,
              boostTimer: Math.max(driveState.boostTimer, 1.15),
              speed: Math.max(driveState.speed, 66),
            };
            triggerFlash('draft', 0.48);
            audio.playSlingshot();
            triggerHaptic([20, 20, 40]);
            pushToast('SLINGSHOT!', 1.35);
          }
        } else {
          draftCharge = Math.max(0, draftCharge - dt * 0.65);
        }
      } else {
        drafting = false;
        if (draftCooldown > 0 || !racingActive) {
          draftCharge = Math.max(0, draftCharge - dt * 1.4);
        }
      }

      // Shunt Lock-On Reticle targeting nearest rival ahead within 240 m
      const activeItem = playerInventory.slots[playerInventory.selectedIndex] ?? null;
      if (mode === 'drive' && !raceFinished && activeItem === 'shunt') {
        let bestTarget: AiEntity | null = null;
        let bestAhead = 240;
        for (let i = 0; i < aiEntities.length; i++) {
          const ent = aiEntities[i];
          const dAhead = wrappedDeltaT(driveState.t, ent.state.t) * totalLen;
          if (dAhead > 2 && dAhead < bestAhead) {
            bestAhead = dAhead;
            bestTarget = ent;
          }
        }
        if (bestTarget) {
          const tf = sampleTrackAt(bestTarget.state.t);
          lockOnReticle.position.set(
            tf.position.x + tf.binormal.x * bestTarget.state.lateral + tf.normal.x * 2.55,
            tf.position.y + tf.binormal.y * bestTarget.state.lateral + tf.normal.y * 2.55,
            tf.position.z + tf.binormal.z * bestTarget.state.lateral + tf.normal.z * 2.55
          );
          const pulse = 5.0 + Math.sin(simTime * 11) * 0.45;
          lockOnReticle.scale.set(pulse, pulse, 1);
          (lockOnReticle.material as THREE.SpriteMaterial).rotation = Math.sin(simTime * 4) * 0.18;
          lockOnReticle.visible = true;
          shuntLocked = true;
          if (bestTarget.state.id !== lastLockedId) {
            lastLockedId = bestTarget.state.id;
            audio.playLockOn();
          }
        } else {
          lockOnReticle.visible = false;
          shuntLocked = false;
          lastLockedId = null;
        }
      } else {
        lockOnReticle.visible = false;
        shuntLocked = false;
        lastLockedId = null;
      }

      const padHits = driveState.padHitCounter ?? 0;
      const padTriggered = padHits > lastPadHitCounter;
      lastPadHitCounter = padHits;
      const isBoostingNow = driveState.boostTimer > 0;
      const isDriftingNow = driveState.driftDir !== 0;

      if (mode === 'drive') {
        if (!raceFinished && !lapTimerActive && Math.abs(driveState.speed) > 1.5) {
          lapTimerActive = true;
        }
        if (lapTimerActive && !raceFinished) {
          lapTimeMs += dt * 1000;
          totalRaceTimeMs += dt * 1000;
        }
        if (!raceFinished && driveState.lap > lastLap) {
          lastLap = driveState.lap;
          if (lapTimeMs > 8000) {
            const prevBest = bestLapTimeMs;
            const isNewBest = prevBest === null || lapTimeMs < prevBest;
            lastLapTimeMs = lapTimeMs;
            lapDeltaMs = prevBest !== null ? lapTimeMs - prevBest : null;
            if (isNewBest) {
              bestLapTimeMs = lapTimeMs;
              try {
                window.localStorage.setItem('aether_circuit_best_lap_ms', String(Math.round(lapTimeMs)));
              } catch {
                // Ignore storage errors
              }
            }
            if (driveState.lap > TOTAL_LAPS) {
              raceFinished = true;
              const sortedFinal = sortRaceStandings(getSnapshots());
              finalStandings = sortedFinal.map((s, idx) => {
                const aiMatch = aiEntities.find((e) => e.state.id === s.id);
                return {
                  id: s.id,
                  name: s.name,
                  primaryColor: s.primaryColor,
                  isPlayer: s.isPlayer,
                  position: idx + 1,
                  lap: Math.min(TOTAL_LAPS, s.isPlayer ? TOTAL_LAPS : (aiMatch?.state.lap ?? 1)),
                };
              });
              const playerRank = Math.max(1, sortedFinal.findIndex((s) => s.isPlayer) + 1);
              kartEffects.celebrateAt(_kartPos, _kartUp);
              confettiWavesLeft = 3;
              confettiTimer = 1.1;
              victoryAngle = 0.5;
              triggerHaptic([40, 30, 80]);
              audio.playLapComplete(playerRank === 1 || isNewBest);
              pushToast(playerRank === 1 ? 'VICTORY!' : 'FINISH!', 2.5);
            } else {
              audio.playLapComplete(isNewBest);
              pushToast(driveState.lap === TOTAL_LAPS ? 'FINAL LAP!' : `LAP ${driveState.lap} / ${TOTAL_LAPS}`, 2.0);
            }
          }
          lapTimeMs = 0;
        }

        // Multi-wave finish-line confetti fireworks while Race Results overlay is up
        if (raceFinished && confettiWavesLeft > 0) {
          confettiTimer -= dt;
          if (confettiTimer <= 0) {
            kartEffects.celebrateAt(_kartPos, _kartUp);
            confettiWavesLeft -= 1;
            confettiTimer = 1.1;
          }
        }

        // Overtake callout when improving rank during active race
        if (racingActive) {
          const liveOrder = sortRaceStandings(getSnapshots());
          const curRank = Math.max(1, liveOrder.findIndex((s) => s.isPlayer) + 1);
          if (curRank < prevPlayerPos) {
            audio.playOvertake();
            triggerFlash('overtake', 0.42);
            triggerHaptic(18);
            pushToast(`${getPlayerPositionOrdinal(curRank)}! ↑`, 1.3);
          }
          prevPlayerPos = curRank;
        }

        if (padTriggered) {
          audio.playBoostPad();
          triggerFlash('boost', 0.4);
          triggerHaptic(22);
          camPunchDip = 0.72;
        } else if (isBoostingNow && !prevBoosting) {
          audio.playMiniTurbo();
          camPunchDip = 0.45;
        }
        if (driveState.wallHitTimer > 0.2) {
          audio.playWallScrape();
        }
      }
      prevBoosting = isBoostingNow;

      audio.update({
        active: mode === 'drive',
        speedRatio: countdownHold ? rawThrottle * 0.42 : driveState.speed / 62,
        drifting: isDriftingNow,
        driftCharge: driveState.driftCharge,
        boosting: isBoostingNow,
      });

      kartRig.update({
        wheelSpin: driveState.wheelSpin,
        steerAngle: driveState.steerAngle,
        speedRatio: driveState.speed / 62,
        drifting: isDriftingNow,
        boosting: isBoostingNow,
        braking: driveInput.brake > 0.1 && driveState.speed > 1.5,
        wallHit: driveState.wallHitTimer > 0,
        time: simTime,
        dt,
      });

      kartEffects.update({
        pos: _kartPos,
        fwd: _kartFwd,
        right: _kartRight,
        up: _kartUp,
        speed: driveState.speed,
        drifting: isDriftingNow,
        driftDir: driveState.driftDir,
        driftCharge: driveState.driftCharge,
        boosting: isBoostingNow,
        wallHit: driveState.wallHitTimer > 0,
        padTriggered,
        dt,
      });

      controls.enabled = mode !== 'drive';
      if (mode === 'drive') {
        if (raceFinished) {
          // Soaring 360-degree victory orbit around the player's kart
          victoryAngle += dt * 0.55;
          const orbitRadius = 13.5;
          _desiredPos.set(
            _kartPos.x + Math.cos(victoryAngle) * orbitRadius,
            _kartPos.y + 5.5,
            _kartPos.z + Math.sin(victoryAngle) * orbitRadius
          );
          _desiredTarget.set(_kartPos.x, _kartPos.y + 1.5, _kartPos.z);
          const posK = 1 - Math.exp(-3.2 * dt);
          const tgtK = 1 - Math.exp(-4.0 * dt);
          camera.position.lerp(_desiredPos, posK);
          controls.target.lerp(_desiredTarget, tgtK);
          camera.up.lerp(_upVec.set(0, 1, 0), 1 - Math.exp(-4.0 * dt)).normalize();
          if (Math.abs(camera.fov - 52) > 0.05) {
            camera.fov = THREE.MathUtils.lerp(camera.fov, 52, 1 - Math.exp(-3.0 * dt));
            camera.updateProjectionMatrix();
          }
          camera.lookAt(controls.target);
        } else {
          // Dynamic arcade chase camera positioned behind & slightly above the kart
          const shakeAmt =
            (driveState.boostTimer > 0 ? 0.18 : 0) +
            (driveState.wallHitTimer > 0 ? 0.36 : 0) +
            hitShakeTimer * 1.45;
          const shakeX = shakeAmt > 0 ? (Math.random() - 0.5) * shakeAmt : 0;
          const shakeY = shakeAmt > 0 ? (Math.random() - 0.5) * shakeAmt : 0;

          const targetSway = driveState.driftDir * 0.95;
          camDriftSway = THREE.MathUtils.lerp(camDriftSway, targetSway, 1 - Math.exp(-6.5 * dt));

          const chaseBack =
            10.2 +
            (driveState.boostTimer > 0 ? 1.55 : 0) +
            Math.max(0, driveState.speed) * 0.025 +
            camPunchDip * 0.65;
          const chaseUp = 4.6 - camPunchDip * 0.85;
          const lookAhead = 15.0;

          _desiredPos.set(
            _kartPos.x - _kartFwd.x * chaseBack + _kartUp.x * chaseUp + _kartRight.x * (shakeX + camDriftSway),
            _kartPos.y - _kartFwd.y * chaseBack + _kartUp.y * chaseUp + _kartUp.y * shakeY,
            _kartPos.z - _kartFwd.z * chaseBack + _kartUp.z * chaseUp + _kartRight.z * (shakeX + camDriftSway)
          );
          _desiredTarget.set(
            _kartPos.x + _kartFwd.x * lookAhead + _kartUp.x * 1.9,
            _kartPos.y + _kartFwd.y * lookAhead + _kartUp.y * 1.9,
            _kartPos.z + _kartFwd.z * lookAhead + _kartUp.z * 1.9
          );

          if (appliedRef.current.needsPresetMove) {
            camera.position.copy(_desiredPos);
            controls.target.copy(_desiredTarget);
            appliedRef.current.needsPresetMove = false;
          } else {
            const posK = 1 - Math.exp(-8.5 * dt);
            const tgtK = 1 - Math.exp(-12.0 * dt);
            camera.position.lerp(_desiredPos, posK);
            controls.target.lerp(_desiredTarget, tgtK);
          }

          // Smooth horizon roll following track banking (~38%) for exhilaration without nausea
          _upVec
            .set(
              THREE.MathUtils.lerp(0, _kartUp.x, 0.38),
              THREE.MathUtils.lerp(1, _kartUp.y, 0.38),
              THREE.MathUtils.lerp(0, _kartUp.z, 0.38)
            )
            .normalize();
          camera.up.lerp(_upVec, 1 - Math.exp(-6.0 * dt)).normalize();

          // Speed-reactive FOV kick
          const baseFov = 54;
          const speedBonus = Math.min(8, Math.max(0, driveState.speed / 62) * 8);
          const boostBonus = driveState.boostTimer > 0 ? 6.5 : 0;
          const targetFov = baseFov + speedBonus + boostBonus + camPunchDip * 3.5;
          if (Math.abs(camera.fov - targetFov) > 0.05) {
            camera.fov = THREE.MathUtils.lerp(camera.fov, targetFov, 1 - Math.exp(-5.0 * dt));
            camera.updateProjectionMatrix();
          }
          // Keep OrbitControls silent while chasing (do not fire onUserOrbit)
          camera.lookAt(controls.target);
        }

        if (now - lastDriveReportTime > 85) {
          lastDriveReportTime = now;
          const speedKmh = Math.round(Math.abs(driveState.speed) * 3.6);
          const boosting = driveState.boostTimer > 0;
          const drifting = driveState.driftDir !== 0;
          const chargeStep = Math.round(driveState.driftCharge * 20);
          const timeStep = Math.floor(lapTimeMs / 50);
          const tStep = Math.round(driveState.t * 400);
          const liveStandings = sortRaceStandings(getSnapshots());
          const standingsRows: RaceStandingRow[] = raceFinished
            ? finalStandings
            : liveStandings.map((s, idx) => {
                const aiMatch = aiEntities.find((e) => e.state.id === s.id);
                return {
                  id: s.id,
                  name: s.name,
                  primaryColor: s.primaryColor,
                  isPlayer: s.isPlayer,
                  position: idx + 1,
                  lap: Math.min(TOTAL_LAPS, s.isPlayer ? driveState.lap : (aiMatch?.state.lap ?? 1)),
                };
              });
          const position = raceFinished
            ? Math.max(1, finalStandings.find((r) => r.isPlayer)?.position ?? 1)
            : Math.max(1, liveStandings.findIndex((s) => s.isPlayer) + 1);
          const invSig = `${playerInventory.slots.join(',')}:${playerInventory.selectedIndex}`;
          const rivalSig = aiEntities.map((e) => Math.round(e.state.t * 250)).join(',');
          const shieldActive = playerShieldTimer > 0;
          const draftStep = Math.round(draftCharge * 20);
          const sig = `${speedKmh}|${driveState.lap}|${raceFinished ? 1 : 0}|${boosting ? 1 : 0}|${drifting ? 1 : 0}|${chargeStep}|${timeStep}|${tStep}|${position}|${playerHp}|${shieldActive ? 1 : 0}|${invSig}|${toastVersion}|${rivalSig}|${countdownStep ?? 'n'}|${screenFlash ?? 'n'}|${flashId}|${drafting ? 1 : 0}|${draftStep}|${shuntLocked ? 1 : 0}`;
          if (sig !== lastTelemetrySig) {
            lastTelemetrySig = sig;
            stateRef.current.onDriveTelemetry({
              speedKmh,
              lap: Math.min(TOTAL_LAPS, driveState.lap),
              totalLaps: TOTAL_LAPS,
              raceFinished,
              totalRaceTimeMs,
              driftCharge: driveState.driftCharge,
              boosting,
              drifting,
              t: driveState.t,
              distanceMeters: driveState.distanceDriven,
              lapTimeMs,
              bestLapTimeMs,
              lastLapTimeMs,
              lapDeltaMs,
              position,
              totalRacers: standingsRows.length,
              hp: playerHp,
              maxHp: MAX_RACER_HP,
              shieldActive,
              inventory: [...playerInventory.slots],
              selectedSlot: playerInventory.selectedIndex,
              eventToast,
              countdownStep,
              screenFlash,
              flashId,
              drafting,
              draftCharge,
              shuntLocked,
              rivals: aiEntities.map((e) => ({
                id: e.state.id,
                t: e.state.t,
                primaryColor: e.state.primaryColor,
                name: e.state.name,
              })),
              standings: standingsRows,
            });
          }
        }
      } else if (mode === 'flythrough') {
        if (playing) {
          // Comfortable scenic glide (~58 m/s -> full 3.5 km circuit in ~60 seconds)
          const speedMetersPerSec = 58;
          trackT = (trackT + (speedMetersPerSec * dt) / totalLen) % 1;
        }
        const fCam = sampleTrackAt(trackT);
        const fLook = sampleTrackAt((trackT + 0.011) % 1);

        _desiredPos.set(
          fCam.position.x + fCam.normal.x * 8.2,
          fCam.position.y + fCam.normal.y * 8.2,
          fCam.position.z + fCam.normal.z * 8.2
        );
        _desiredTarget.set(
          fLook.position.x + fLook.normal.x * 3.8,
          fLook.position.y + fLook.normal.y * 3.8,
          fLook.position.z + fLook.normal.z * 3.8
        );

        if (appliedRef.current.needsPresetMove) {
          // Snap straight into flythrough pose when mode button or scrub jumps
          camera.position.copy(_desiredPos);
          controls.target.copy(_desiredTarget);
          appliedRef.current.needsPresetMove = false;
        } else {
          const k = 1 - Math.exp(-5.5 * dt);
          camera.position.lerp(_desiredPos, k);
          controls.target.lerp(_desiredTarget, k);
        }

        // Gentle tilted horizon matching banking (subtle, comfortable, cinematic)
        _upVec.set(
          THREE.MathUtils.lerp(0, fCam.normal.x, 0.35),
          THREE.MathUtils.lerp(1, fCam.normal.y, 0.35),
          THREE.MathUtils.lerp(0, fCam.normal.z, 0.35)
        ).normalize();
        camera.up.lerp(_upVec, 1 - Math.exp(-5.0 * dt)).normalize();
        const targetFov = playing ? 54 : 50;
        if (Math.abs(camera.fov - targetFov) > 0.05) {
          camera.fov = THREE.MathUtils.lerp(camera.fov, targetFov, 1 - Math.exp(-3.2 * dt));
          camera.updateProjectionMatrix();
        }
        controls.update();

        // Throttled HUD progress callback (~6Hz)
        if (now - lastReportTime > 160) {
          lastReportTime = now;
          stateRef.current.onProgress(trackT, trackT * totalLen);
        }
      } else {
        // Restore level world up vector and base FOV smoothly outside flythrough
        camera.up.lerp(_upVec.set(0, 1, 0), 1 - Math.exp(-6.0 * dt)).normalize();
        if (Math.abs(camera.fov - 50) > 0.05) {
          camera.fov = THREE.MathUtils.lerp(camera.fov, 50, 1 - Math.exp(-4.0 * dt));
          camera.updateProjectionMatrix();
        }

        if (mode !== 'orbit' && appliedRef.current.transitionActive) {
          const targetPreset = presets[mode];
          const k = isSoftwareGl && appliedRef.current.needsPresetMove ? 1 : 1 - Math.exp(-4.2 * dt);
          camera.position.lerp(targetPreset.pos, k);
          controls.target.lerp(targetPreset.target, k);
          appliedRef.current.needsPresetMove = false;
          if (
            camera.position.distanceTo(targetPreset.pos) < 0.8 &&
            controls.target.distanceTo(targetPreset.target) < 0.8
          ) {
            appliedRef.current.transitionActive = false;
          }
        }

        // Subtle keyboard pan in orbit/preset views
        if (keys.size > 0) {
          const panSpeed = 120 * dt;
          camera.getWorldDirection(_fwd);
          _fwd.y = 0;
          if (_fwd.lengthSq() > 0.001) _fwd.normalize();
          _right.crossVectors(_fwd, THREE.Object3D.DEFAULT_UP).normalize();
          let moved = false;
          if (keys.has('w') || keys.has('arrowup')) {
            camera.position.addScaledVector(_fwd, panSpeed);
            controls.target.addScaledVector(_fwd, panSpeed);
            moved = true;
          }
          if (keys.has('s') || keys.has('arrowdown')) {
            camera.position.addScaledVector(_fwd, -panSpeed);
            controls.target.addScaledVector(_fwd, -panSpeed);
            moved = true;
          }
          if (keys.has('d') || keys.has('arrowright')) {
            camera.position.addScaledVector(_right, panSpeed);
            controls.target.addScaledVector(_right, panSpeed);
            moved = true;
          }
          if (keys.has('a') || keys.has('arrowleft')) {
            camera.position.addScaledVector(_right, -panSpeed);
            controls.target.addScaledVector(_right, -panSpeed);
            moved = true;
          }
          if (moved) {
            appliedRef.current.transitionActive = false;
            if (mode !== 'orbit') stateRef.current.onUserOrbit();
          }
        }

        controls.update();
      }

      renderer.render(scene, camera);

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    };

    // Kick off first frame cleanly
    tick();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('pointerdown', onUnlockAudio);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keydown', onUnlockAudio);
      window.removeEventListener('keyup', onKeyUp);
      controls.removeEventListener('start', onControlStart);
      controls.dispose();
      renderer.domElement.removeEventListener('webglcontextlost', onLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onRestored);
      setMutedFnRef.current = null;
      if (powerUpActionRef) powerUpActionRef.current = null;
      clearCombat();
      clearAiEntities();
      pickupVisuals.dispose();
      const reticleMat = lockOnReticle.material as THREE.SpriteMaterial;
      reticleMat.map?.dispose();
      reticleMat.dispose();
      disposeObject3D(playerShieldDome);
      audio.dispose();
      track.dispose();
      world.dispose();
      kartRig.dispose();
      kartEffects.dispose();
      skyRig.dispose();
      textures.dispose();
      envRT.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  if (contextLost) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-[#090d1e] text-slate-200">
        <div className="text-center">
          <p className="font-display text-xl font-semibold">Graphics context paused</p>
          <p className="mt-1 text-sm text-slate-400">Reload the page to restore the 3D scene.</p>
        </div>
      </div>
    );
  }

  return <div ref={mountRef} className="h-full w-full cursor-grab active:cursor-grabbing" />;
});
