import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DriveTelemetry, PowerUpActions, SkyTrackViewport, CameraMode } from './scene/SkyTrackViewport';
import { LightingMood } from './scene/skyAndLighting';
import { getTrackMetadata } from './scene/trackMath';
import { DriveInput } from './scene/drivePhysics';
import { ControlDock } from './components/ControlDock';
import { DriveHud } from './components/DriveHud';
import { LandscapeGuard } from './components/LandscapeGuard';

function readInitialCamera(): CameraMode {
  if (typeof window === 'undefined') return 'drive';
  const param = new URLSearchParams(window.location.search).get('camera');
  if (
    param === 'drive' ||
    param === 'overview' ||
    param === 'flythrough' ||
    param === 'overpass' ||
    param === 'arch' ||
    param === 'waterfall'
  ) {
    return param;
  }
  return 'drive';
}

function readInitialMood(): LightingMood {
  if (typeof window === 'undefined') return 'twilight';
  const param = new URLSearchParams(window.location.search).get('mood');
  if (param === 'twilight' || param === 'daybreak' || param === 'starlight') {
    return param;
  }
  return 'twilight';
}

function readInitialDriver(): string {
  if (typeof window === 'undefined') return 'fox';
  const param = new URLSearchParams(window.location.search).get('driver');
  return param || 'fox';
}

const TOUR_ORDER: CameraMode[] = ['overview', 'overpass', 'arch', 'waterfall', 'flythrough'];

const INITIAL_TELEMETRY: DriveTelemetry = {
  speedKmh: 0,
  lap: 1,
  totalLaps: 3,
  raceFinished: false,
  totalRaceTimeMs: 0,
  driftCharge: 0,
  boosting: false,
  drifting: false,
  t: 0.015,
  distanceMeters: 0,
  lapTimeMs: 0,
  bestLapTimeMs: null,
  lastLapTimeMs: null,
  lapDeltaMs: null,
  position: 6,
  totalRacers: 6,
  hp: 5,
  maxHp: 5,
  shieldActive: false,
  inventory: [],
  selectedSlot: 0,
  eventToast: null,
  countdownStep: null,
  screenFlash: null,
  flashId: 0,
  drafting: false,
  draftCharge: 0,
  shuntLocked: false,
  rivals: [],
  standings: [],
};

export default function App() {
  const trackMeta = useMemo(() => getTrackMetadata(), []);
  const [cameraMode, setCameraMode] = useState<CameraMode>(readInitialCamera);
  const [lightingMood, setLightingMood] = useState<LightingMood>(readInitialMood);
  const [driverId, setDriverId] = useState<string>(readInitialDriver);
  const [isPlaying, setIsPlaying] = useState(true);
  const [autoTour, setAutoTour] = useState(false);
  const [progressT, setProgressT] = useState(0.015);
  const [distanceMeters, setDistanceMeters] = useState(0.015 * trackMeta.totalLengthMeters);
  const [scrubTarget, setScrubTarget] = useState<number | null>(null);
  const [dockCollapsed, setDockCollapsed] = useState<boolean>(
    () => typeof window !== 'undefined' && window.innerHeight < 520
  );
  const [resetCounter, setResetCounter] = useState(0);
  const [muted, setMuted] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      return window.localStorage.getItem('aether_circuit_muted') === '1';
    } catch {
      return false;
    }
  });
  const [telemetry, setTelemetry] = useState<DriveTelemetry>(INITIAL_TELEMETRY);

  const handleToggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('aether_circuit_muted', next ? '1' : '0');
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }, []);

  // Keep short mobile landscape viewports clear by auto-collapsing the dock on resize
  useEffect(() => {
    const onResize = () => {
      if (window.innerHeight < 520) {
        setDockCollapsed(true);
      }
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const touchInputRef = useRef<DriveInput>({
    throttle: 0,
    brake: 0,
    steer: 0,
    drift: false,
  });
  const powerUpActionRef = useRef<PowerUpActions | null>(null);

  // Sync key state attributes to body for accessible/automated state checks
  useEffect(() => {
    document.body.dataset.cameraMode = cameraMode;
    document.body.dataset.lighting = lightingMood;
    document.body.dataset.driver = driverId;
    document.body.dataset.trackLength = String(Math.round(trackMeta.totalLengthMeters));
  }, [cameraMode, lightingMood, driverId, trackMeta.totalLengthMeters]);

  const handleReset = useCallback(() => {
    setResetCounter((c) => c + 1);
  }, []);

  // Keyboard shortcuts: 'H' hide HUD, 'R' reset kart in Drive mode, 'Space' pause in flythrough
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const key = e.key.toLowerCase();
      if (key === 'h') {
        setDockCollapsed((prev) => !prev);
      } else if (key === 'r' && cameraMode === 'drive') {
        handleReset();
      } else if (key === ' ' && cameraMode === 'flythrough') {
        e.preventDefault();
        setIsPlaying((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [cameraMode, handleReset]);

  // Auto Tour scenic cycling (~7.5s per vista, 11s for flythrough)
  useEffect(() => {
    if (!autoTour) return;
    const delayMs = cameraMode === 'flythrough' ? 11000 : 7500;
    const timer = window.setTimeout(() => {
      setCameraMode((current) => {
        const idx = TOUR_ORDER.indexOf(current);
        const next = TOUR_ORDER[(idx + 1) % TOUR_ORDER.length];
        if (next === 'flythrough') {
          setIsPlaying(true);
        }
        return next;
      });
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [autoTour, cameraMode]);

  const handleUserOrbit = useCallback(() => {
    setAutoTour(false);
    setCameraMode('orbit');
  }, []);

  const handleProgress = useCallback((t: number, meters: number) => {
    setProgressT(t);
    setDistanceMeters(meters);
  }, []);

  const handleScrub = useCallback(
    (t: number) => {
      setProgressT(t);
      setDistanceMeters(t * trackMeta.totalLengthMeters);
      setScrubTarget(t);
    },
    [trackMeta.totalLengthMeters]
  );

  const handleScrubConsumed = useCallback(() => {
    setScrubTarget(null);
  }, []);

  const handleCameraModeChange = useCallback((mode: CameraMode) => {
    setAutoTour(false);
    setCameraMode(mode);
    if (mode === 'flythrough') {
      setIsPlaying(true);
    }
  }, []);

  const handleToggleAutoTour = useCallback(() => {
    setAutoTour((prev) => {
      const next = !prev;
      if (next) {
        setIsPlaying(true);
      }
      return next;
    });
  }, []);

  const handleTogglePlay = useCallback(() => setIsPlaying((p) => !p), []);
  const handleToggleCollapsed = useCallback(() => setDockCollapsed((c) => !c), []);

  const kmLabel = (trackMeta.totalLengthMeters / 1000).toFixed(2);
  const elevLabel = Math.round(trackMeta.elevationSpanMeters);

  return (
    <main className="relative h-screen w-screen overflow-hidden bg-[#090d1e]">
      {/* Isolated Full-Viewport 3D WebGL Canvas */}
      <SkyTrackViewport
        cameraMode={cameraMode}
        lightingMood={lightingMood}
        driverId={driverId}
        isPlaying={isPlaying}
        scrubTarget={scrubTarget}
        touchInputRef={touchInputRef}
        powerUpActionRef={powerUpActionRef}
        resetCounter={resetCounter}
        muted={muted}
        onUserOrbit={handleUserOrbit}
        onProgress={handleProgress}
        onDriveTelemetry={setTelemetry}
        onScrubConsumed={handleScrubConsumed}
      />

      {/* Minimal Top-Left Display Title & Unboxed Track Specs */}
      <header className="pointer-events-none fixed left-4 top-4 z-10 max-w-sm pl-[env(safe-area-inset-left,0px)] sm:left-6 sm:top-5">
        <h1 className="hud-text-shadow font-display text-xl font-bold tracking-wide text-white sm:text-3xl">
          Aether Circuit
        </h1>
        <p className="hud-text-shadow mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] font-medium text-slate-100/95 sm:gap-2 sm:text-xs">
          <span className="font-mono-tabular">{kmLabel} km</span>
          <span aria-hidden="true">·</span>
          <span>Voxel Sky Track</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono-tabular">{elevLabel}m elevation</span>
        </p>
      </header>

      {/* Subtle top-right orbit hint when in scenic views */}
      {cameraMode !== 'drive' && (
        <p className="hud-text-shadow pointer-events-none fixed right-6 top-6 z-10 hidden text-[11px] font-medium text-slate-100/85 sm:block">
          Drag to orbit · Scroll to zoom · H to hide HUD
        </p>
      )}

      {/* Driving HUD (Speedometer, Driver Picker, Touch Controls, Reset) */}
      {cameraMode === 'drive' && (
        <DriveHud
          telemetry={telemetry}
          driverId={driverId}
          muted={muted}
          touchInputRef={touchInputRef}
          powerUpActionRef={powerUpActionRef}
          onSelectDriver={setDriverId}
          onToggleMute={handleToggleMute}
          onReset={handleReset}
        />
      )}

      {/* Unified Collapsible Bottom Control Dock */}
      <ControlDock
        cameraMode={cameraMode}
        lightingMood={lightingMood}
        isPlaying={isPlaying}
        autoTour={autoTour}
        progressT={progressT}
        distanceMeters={distanceMeters}
        totalLengthMeters={trackMeta.totalLengthMeters}
        collapsed={dockCollapsed}
        onCameraModeChange={handleCameraModeChange}
        onLightingMoodChange={setLightingMood}
        onTogglePlay={handleTogglePlay}
        onToggleAutoTour={handleToggleAutoTour}
        onScrub={handleScrub}
        onToggleCollapsed={handleToggleCollapsed}
      />

      {/* Landscape orientation auto-lock + rotate-phone fallback */}
      <LandscapeGuard />
    </main>
  );
}
