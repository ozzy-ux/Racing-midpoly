import { useEffect, useState } from 'react';
import type { MutableRefObject } from 'react';
import {
  Bomb,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  Flame,
  Radio,
  RotateCcw,
  Shield,
  Trophy,
  Users,
  Volume2,
  VolumeX,
  Waves,
  Wrench,
  Zap,
} from 'lucide-react';
import { DriveTelemetry, PowerUpActions } from '../scene/SkyTrackViewport';
import { DriveInput } from '../scene/drivePhysics';
import { VOXEL_ANIMALS } from '../scene/voxelCharacters';
import {
  getPlayerPositionOrdinal,
  MAX_INVENTORY_SLOTS,
  POWER_UPS,
  PowerUpType,
} from '../scene/raceSystem';
import { TrackMinimap } from './TrackMinimap';

interface DriveHudProps {
  telemetry: DriveTelemetry;
  driverId: string;
  muted: boolean;
  touchInputRef: MutableRefObject<DriveInput>;
  powerUpActionRef: MutableRefObject<PowerUpActions | null>;
  onSelectDriver: (id: string) => void;
  onToggleMute: () => void;
  onReset: () => void;
}

function PowerUpIcon({ type, className }: { type: PowerUpType; className?: string }) {
  switch (type) {
    case 'nitro':
      return <Flame className={className} aria-hidden="true" />;
    case 'shunt':
      return <Crosshair className={className} aria-hidden="true" />;
    case 'bolt':
      return <Zap className={className} aria-hidden="true" />;
    case 'barge':
      return <Waves className={className} aria-hidden="true" />;
    case 'mine':
      return <Bomb className={className} aria-hidden="true" />;
    case 'shield':
      return <Shield className={className} aria-hidden="true" />;
    case 'repair':
      return <Wrench className={className} aria-hidden="true" />;
    case 'shock':
      return <Radio className={className} aria-hidden="true" />;
  }
}

function formatLapTime(ms: number): string {
  const totalSec = Math.max(0, ms) / 1000;
  const mins = Math.floor(totalSec / 60);
  const secs = Math.floor(totalSec % 60);
  const hundredths = Math.floor((totalSec - Math.floor(totalSec)) * 100);
  return `${mins}:${secs.toString().padStart(2, '0')}.${hundredths.toString().padStart(2, '0')}`;
}

const hexColor = (n: number) => `#${n.toString(16).padStart(6, '0')}`;

export function DriveHud({
  telemetry,
  driverId,
  muted,
  touchInputRef,
  powerUpActionRef,
  onSelectDriver,
  onToggleMute,
  onReset,
}: DriveHudProps) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [isTouchDevice, setIsTouchDevice] = useState(false);
  const [held, setHeld] = useState({ left: false, right: false, gas: false, brakeDrift: false });

  useEffect(() => {
    const mq = window.matchMedia?.('(pointer: coarse)');
    const check = () => setIsTouchDevice(Boolean(mq?.matches) || navigator.maxTouchPoints > 0);
    check();
    mq?.addEventListener?.('change', check);
    return () => mq?.removeEventListener?.('change', check);
  }, []);

  const currentDriver = VOXEL_ANIMALS.find((a) => a.id === driverId) ?? VOXEL_ANIMALS[0];

  const syncTouch = (next: typeof held) => {
    setHeld(next);
    touchInputRef.current.steer = (next.right ? 1 : 0) - (next.left ? 1 : 0);
    touchInputRef.current.throttle = next.gas ? 1 : 0;
    touchInputRef.current.brake = 0;
    touchInputRef.current.drift = false;
    touchInputRef.current.brakeOrDrift = next.brakeDrift;
  };

  const makePadHandlers = (key: keyof typeof held) => ({
    onPointerDown: (e: React.PointerEvent) => {
      e.preventDefault();
      e.currentTarget.setPointerCapture?.(e.pointerId);
      syncTouch({ ...held, [key]: true });
    },
    onPointerUp: (e: React.PointerEvent) => {
      e.preventDefault();
      syncTouch({ ...held, [key]: false });
    },
    onPointerCancel: () => {
      syncTouch({ ...held, [key]: false });
    },
    onLostPointerCapture: () => {
      syncTouch({ ...held, [key]: false });
    },
  });

  // Clear touch input if component unmounts
  useEffect(() => {
    const ref = touchInputRef;
    return () => {
      ref.current.throttle = 0;
      ref.current.brake = 0;
      ref.current.steer = 0;
      ref.current.drift = false;
      ref.current.brakeOrDrift = false;
    };
  }, [touchInputRef]);

  const chargePct = Math.round(telemetry.driftCharge * 100);
  const chargeReady = telemetry.driftCharge >= 0.45;
  const speedStreakOpacity = telemetry.boosting
    ? 0.55
    : telemetry.speedKmh > 175
    ? Math.min(0.32, ((telemetry.speedKmh - 175) / 65) * 0.32)
    : 0;

  const flashGradient =
    telemetry.screenFlash === 'damage'
      ? 'radial-gradient(circle at 50% 50%, transparent 48%, rgba(244, 63, 94, 0.58) 100%)'
      : telemetry.screenFlash === 'shield'
        ? 'radial-gradient(circle at 50% 50%, transparent 48%, rgba(103, 232, 249, 0.55) 100%)'
        : telemetry.screenFlash === 'draft'
          ? 'radial-gradient(circle at 50% 50%, transparent 48%, rgba(56, 189, 248, 0.52) 100%)'
          : telemetry.screenFlash === 'overtake'
            ? 'radial-gradient(circle at 50% 50%, transparent 48%, rgba(251, 191, 36, 0.45) 100%)'
            : telemetry.screenFlash === 'boost'
              ? 'radial-gradient(circle at 50% 50%, transparent 50%, rgba(251, 191, 36, 0.42) 100%)'
              : null;

  return (
    <>
      {/* Directional Screen-Edge Vignette Flash (hit, shield block, boost, draft, overtake) */}
      {flashGradient && (
        <div
          key={telemetry.flashId}
          aria-hidden="true"
          className="edge-flash-overlay pointer-events-none fixed inset-0 z-[15]"
          style={{ background: flashGradient }}
        />
      )}

      {/* 3-Lap Race Complete Results & Standings Overlay */}
      {telemetry.raceFinished && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Race results"
          className="pointer-events-auto fixed inset-0 z-40 flex items-center justify-center bg-[#060b18]/65 p-4"
        >
          <div className="flex w-full max-w-sm flex-col gap-3 rounded-2xl border border-white/18 bg-[#0b1224]/95 p-5 shadow-2xl shadow-black/70">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <Trophy
                  className={`h-7 w-7 ${
                    telemetry.position === 1 ? 'text-amber-300' : 'text-cyan-300'
                  }`}
                  aria-hidden="true"
                />
                <div>
                  <h2 className="font-display text-2xl font-bold leading-none text-white">
                    {getPlayerPositionOrdinal(telemetry.position)} Place
                  </h2>
                  <p className="mt-0.5 font-mono-tabular text-[11px] font-medium text-slate-300">
                    Total {formatLapTime(telemetry.totalRaceTimeMs)}
                    {telemetry.bestLapTimeMs !== null
                      ? ` · Best ${formatLapTime(telemetry.bestLapTimeMs)}`
                      : ''}
                  </p>
                </div>
              </div>
              <span className="font-mono-tabular text-[10px] font-bold tracking-widest text-cyan-300 uppercase">
                {telemetry.totalLaps} Laps
              </span>
            </div>

            <div className="flex flex-col gap-1">
              {telemetry.standings.map((row) => (
                <div
                  key={row.id}
                  className={`flex items-center justify-between rounded-lg border px-3 py-1.5 text-xs ${
                    row.isPlayer
                      ? 'border-cyan-300/65 bg-cyan-400/15 font-semibold text-white'
                      : 'border-white/8 bg-white/[0.03] text-slate-200'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <span className="w-7 font-display font-bold text-amber-300">
                      {getPlayerPositionOrdinal(row.position)}
                    </span>
                    <span
                      className="h-2.5 w-2.5 rounded-sm border border-white/25"
                      style={{ backgroundColor: hexColor(row.primaryColor) }}
                      aria-hidden="true"
                    />
                    <span>
                      {row.name}
                      {row.isPlayer ? ' (You)' : ''}
                    </span>
                  </div>
                  <span className="font-mono-tabular text-[10px] text-slate-400">
                    L{row.lap}/{telemetry.totalLaps}
                  </span>
                </div>
              ))}
            </div>

            <button
              type="button"
              onClick={onReset}
              className="mt-1 flex w-full items-center justify-center gap-2 rounded-xl bg-cyan-400 py-2.5 font-display text-sm font-bold uppercase tracking-wider text-[#071022] transition-colors hover:bg-cyan-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              <span>Race Again</span>
            </button>
          </div>
        </div>
      )}

      {/* Race Start 3-2-1-GO! Countdown Overlay */}
      {telemetry.countdownStep !== null && (
        <div
          aria-live="assertive"
          className="pointer-events-none fixed inset-0 z-30 flex items-center justify-center pb-16"
        >
          <div
            key={telemetry.countdownStep}
            className="animate-countdown-pop flex flex-col items-center"
          >
            <span
              className={`hud-text-shadow font-display text-7xl font-black tracking-wider sm:text-8xl ${
                telemetry.countdownStep === 0
                  ? 'text-emerald-300'
                  : telemetry.countdownStep === 1
                    ? 'text-cyan-300'
                    : telemetry.countdownStep === 2
                      ? 'text-amber-300'
                      : 'text-rose-400'
              }`}
            >
              {telemetry.countdownStep === 0 ? 'GO!' : telemetry.countdownStep}
            </span>
          </div>
        </div>
      )}

      {/* Radial wind streaks at high speed / turbo boost */}
      {speedStreakOpacity > 0.01 && (
        <div
          aria-hidden="true"
          className="speed-lines-overlay pointer-events-none fixed inset-0 z-[5] transition-opacity duration-150"
          style={{ opacity: speedStreakOpacity }}
        />
      )}

      {/* Live Lap Timer & Best Record (clean readout tucked under title) */}
      <div
        className={`pointer-events-none fixed left-4 z-10 flex flex-col gap-0.5 pl-[env(safe-area-inset-left,0px)] sm:left-6 ${
          isTouchDevice ? 'top-[158px]' : 'top-[76px] sm:top-[84px]'
        }`}
      >
        <div className="flex items-baseline gap-2">
          <span className="hud-text-shadow font-mono-tabular text-lg font-semibold tracking-tight text-white sm:text-xl">
            {formatLapTime(telemetry.lapTimeMs)}
          </span>
          {telemetry.lapDeltaMs !== null && telemetry.lapTimeMs < 3500 && (
            <span
              className={`hud-text-shadow font-mono-tabular text-[11px] font-semibold ${
                telemetry.lapDeltaMs <= 0 ? 'text-emerald-300' : 'text-amber-300'
              }`}
            >
              {telemetry.lapDeltaMs <= 0 ? '' : '+'}
              {(telemetry.lapDeltaMs / 1000).toFixed(2)}s
            </span>
          )}
        </div>
        {telemetry.bestLapTimeMs !== null && (
          <p className="hud-text-shadow font-mono-tabular text-[10px] font-medium tracking-wider text-cyan-200/90 uppercase">
            Best {formatLapTime(telemetry.bestLapTimeMs)}
          </p>
        )}
      </div>

      {/* Compact Figure-8 Track Mini-Map with AI Rivals */}
      <TrackMinimap
        progressT={telemetry.t}
        boosting={telemetry.boosting}
        isTouchDevice={isTouchDevice}
        rivals={telemetry.rivals}
      />

      {/* Top-Right Compact Driver Switcher + Mute + Reset */}
      <div className="pointer-events-auto fixed right-4 top-4 z-20 flex items-center gap-2 sm:right-6 sm:top-5">
        <div className="relative">
          <button
            type="button"
            onClick={() => setPickerOpen((p) => !p)}
            aria-expanded={pickerOpen}
            aria-label="Choose driver character"
            className="flex items-center gap-2 rounded-lg border border-white/14 bg-[#0b1224]/90 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#13203d] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400"
          >
            <span
              className="h-3 w-3 rounded-sm border border-white/25"
              style={{ backgroundColor: hexColor(currentDriver.primaryColor) }}
              aria-hidden="true"
            />
            <span>{currentDriver.name}</span>
            <Users className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
          </button>

          {pickerOpen && (
            <div
              role="listbox"
              aria-label="Voxel Zoo drivers"
              className="absolute right-0 top-full mt-2 grid w-[240px] grid-cols-2 gap-1 rounded-xl border border-white/14 bg-[#0b1224]/95 p-2 shadow-2xl shadow-black/60"
            >
              {VOXEL_ANIMALS.map((animal) => {
                const active = animal.id === driverId;
                return (
                  <button
                    key={animal.id}
                    type="button"
                    role="option"
                    aria-selected={active}
                    onClick={() => {
                      onSelectDriver(animal.id);
                      setPickerOpen(false);
                    }}
                    className={`flex items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs font-medium transition-colors ${
                      active
                        ? 'bg-cyan-400 text-[#071022]'
                        : 'text-slate-200 hover:bg-white/10'
                    }`}
                  >
                    <span
                      className="h-3 w-3 shrink-0 rounded-sm border border-black/25"
                      style={{ backgroundColor: hexColor(animal.primaryColor) }}
                      aria-hidden="true"
                    />
                    <span className="truncate">{animal.name}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={onToggleMute}
          title={muted ? 'Unmute audio' : 'Mute audio'}
          aria-label={muted ? 'Unmute race audio' : 'Mute race audio'}
          className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/14 bg-[#0b1224]/90 text-slate-200 transition-colors hover:bg-[#13203d] hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400"
        >
          {muted ? (
            <VolumeX className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
          ) : (
            <Volume2 className="h-3.5 w-3.5 text-cyan-300" aria-hidden="true" />
          )}
        </button>

        <button
          type="button"
          onClick={onReset}
          title="Reset to start line (R)"
          aria-label="Reset kart to start line"
          className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/14 bg-[#0b1224]/90 text-slate-200 transition-colors hover:bg-[#13203d] hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400"
        >
          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>

      {/* Compact Speedometer, Race Position, Integrity Bar & Boost Meter */}
      <div
        className={`pointer-events-none fixed z-10 flex flex-col items-end ${
          isTouchDevice ? 'bottom-32 right-5' : 'bottom-20 right-5 sm:bottom-20 sm:right-6'
        }`}
      >
        <div
          className={`flex flex-col items-end rounded-xl border bg-[#0b1224]/90 px-3.5 py-2 shadow-xl transition-colors duration-150 ${
            telemetry.shieldActive
              ? 'border-cyan-300/85 shadow-cyan-400/30'
              : telemetry.boosting
                ? 'border-cyan-300/75 shadow-cyan-400/25'
                : 'border-white/14 shadow-black/40'
          }`}
        >
          <div className="mb-0.5 flex w-full items-center justify-between gap-3">
            <div className="flex items-baseline gap-1">
              <span className="font-display text-base font-bold leading-none text-amber-300">
                {getPlayerPositionOrdinal(telemetry.position)}
              </span>
              <span className="font-mono-tabular text-[10px] font-medium text-slate-400">
                /{telemetry.totalRacers}
              </span>
            </div>
            <span className="font-mono-tabular text-[10px] font-semibold tracking-wider text-cyan-300/90">
              LAP {Math.min(telemetry.lap, telemetry.totalLaps)}/{telemetry.totalLaps}
            </span>
          </div>

          <div className="flex items-baseline gap-1.5">
            <span
              className={`font-mono-tabular text-3xl font-semibold leading-none tracking-tight sm:text-4xl ${
                telemetry.boosting ? 'text-cyan-300' : 'text-white'
              }`}
            >
              {telemetry.speedKmh}
            </span>
            <span className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
              km/h
            </span>
          </div>

          {/* 5-segment hull integrity bar (glows cyan when Shield is active) */}
          <div
            className="mt-1.5 flex w-full items-center justify-end gap-1"
            aria-label={`Hull integrity ${telemetry.hp} of ${telemetry.maxHp}`}
          >
            {Array.from({ length: telemetry.maxHp }).map((_, idx) => {
              const filled = idx < telemetry.hp;
              const colorClass = telemetry.shieldActive
                ? 'bg-cyan-300'
                : telemetry.hp <= 1
                  ? 'bg-rose-500'
                  : telemetry.hp === 2
                    ? 'bg-amber-400'
                    : 'bg-emerald-400';
              return (
                <span
                  key={idx}
                  className={`h-1.5 w-3.5 rounded-sm transition-colors ${
                    filled ? colorClass : 'bg-white/14'
                  }`}
                />
              );
            })}
          </div>

          {(telemetry.drifting || telemetry.boosting || chargePct > 0) && (
            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-white/15">
              <div
                className={`h-full transition-[width] duration-75 ${
                  telemetry.boosting
                    ? 'bg-cyan-300'
                    : chargeReady
                      ? 'bg-amber-400'
                      : 'bg-orange-400'
                }`}
                style={{ width: `${telemetry.boosting ? 100 : chargePct}%` }}
              />
            </div>
          )}
        </div>
      </div>

      {/* Blur-Style 3-Slot Power-Up Tray, Slipstream Gauge & Subtle Event Toast */}
      <div
        className={`pointer-events-none fixed left-1/2 z-20 flex -translate-x-1/2 flex-col items-center gap-2 ${
          isTouchDevice ? 'top-3' : 'bottom-[106px]'
        }`}
      >
        {(telemetry.drafting || telemetry.draftCharge > 0.05) && (
          <div className="flex items-center gap-2 rounded-full border border-sky-300/45 bg-[#0b1224]/90 px-3 py-1 shadow-lg shadow-sky-400/20">
            <span className="font-display text-[10px] font-bold tracking-widest text-sky-300 uppercase">
              Slipstream
            </span>
            <div className="h-1.5 w-20 overflow-hidden rounded-full bg-white/15">
              <div
                className="h-full bg-gradient-to-r from-cyan-400 to-sky-200 transition-[width] duration-75"
                style={{ width: `${Math.round(Math.min(1, telemetry.draftCharge) * 100)}%` }}
              />
            </div>
          </div>
        )}

        {telemetry.eventToast && (
          <div className="hud-text-shadow rounded-full border border-white/18 bg-[#0b1224]/88 px-3 py-0.5 font-display text-[11px] font-bold tracking-widest text-white uppercase shadow-lg">
            {telemetry.eventToast}
          </div>
        )}

        <div
          role="group"
          aria-label="Power-up inventory"
          className="pointer-events-auto flex items-center gap-1.5 rounded-xl border border-white/14 bg-[#0b1224]/88 p-1.5 shadow-xl shadow-black/45"
        >
          {Array.from({ length: MAX_INVENTORY_SLOTS }).map((_, idx) => {
            const itemType = telemetry.inventory[idx] ?? null;
            const meta = itemType ? POWER_UPS[itemType] : null;
            const selected = itemType !== null && idx === telemetry.selectedSlot;
            return (
              <button
                key={idx}
                type="button"
                disabled={!itemType}
                title={
                  meta
                    ? selected
                      ? `Fire ${meta.label} (E)`
                      : `Cycle to ${meta.label} (Q)`
                    : 'Empty pickup slot'
                }
                aria-label={meta ? `${meta.label} power-up${selected ? ', active' : ''}` : 'Empty slot'}
                onClick={() => {
                  if (!itemType) return;
                  if (selected) {
                    powerUpActionRef.current?.fire();
                  } else {
                    const diff = idx - telemetry.selectedSlot;
                    powerUpActionRef.current?.cycle(diff >= 0 ? 1 : -1);
                  }
                }}
                className={`relative flex items-center justify-center rounded-lg border transition-all ${
                  isTouchDevice ? 'h-9 w-9' : 'h-11 w-11'
                } ${
                  selected && meta
                    ? 'scale-105 bg-white/15 shadow-lg'
                    : meta
                      ? 'border-white/20 bg-white/5 hover:bg-white/12'
                      : 'border-white/8 bg-white/[0.02]'
                }`}
                style={
                  meta
                    ? {
                        borderColor: selected ? meta.hex : `${meta.hex}55`,
                        color: meta.hex,
                        boxShadow: selected ? `0 0 14px ${meta.hex}44` : undefined,
                      }
                    : undefined
                }
              >
                {meta ? (
                  <PowerUpIcon type={meta.type} className="h-5 w-5" />
                ) : (
                  <span className="h-1.5 w-1.5 rounded-full bg-white/15" aria-hidden="true" />
                )}
                {selected && itemType === 'shunt' && telemetry.shuntLocked && (
                  <span className="absolute -top-2 rounded bg-rose-500 px-1 font-display text-[8px] font-black leading-tight tracking-wider text-white uppercase shadow-sm">
                    Lock
                  </span>
                )}
                {selected && !isTouchDevice && (
                  <span className="absolute -bottom-1.5 rounded bg-[#071022] px-1 font-mono-tabular text-[9px] font-bold leading-tight text-white ring-1 ring-white/25">
                    E
                  </span>
                )}
              </button>
            );
          })}

          {!isTouchDevice && telemetry.inventory.length > 1 && (
            <button
              type="button"
              onClick={() => powerUpActionRef.current?.cycle(1)}
              aria-label="Cycle active power-up (Q)"
              className="ml-0.5 flex h-8 w-7 items-center justify-center rounded-md border border-white/12 bg-white/5 font-mono-tabular text-[10px] font-bold text-slate-300 transition-colors hover:bg-white/12 hover:text-white"
            >
              Q
            </button>
          )}
        </div>
      </div>

      {/* Subtle desktop key hint */}
      {!isTouchDevice && (
        <p className="hud-text-shadow pointer-events-none fixed bottom-24 left-6 z-10 hidden text-[11px] font-medium text-slate-100/90 md:block">
          WASD / Arrows · Space drift · E fire · Q cycle · R reset
        </p>
      )}

      {/* Touch Driving Controls (auto-shown on coarse/touch screens during race) */}
      {isTouchDevice && !telemetry.raceFinished && (() => {
        const activeType = telemetry.inventory[telemetry.selectedSlot] ?? telemetry.inventory[0] ?? null;
        const activeMeta = activeType ? POWER_UPS[activeType] : null;
        return (
          <>
            {/* Dedicated single-tap Use Item button right above steering arrows */}
            <div className="pointer-events-auto fixed bottom-[98px] left-4 z-20 pl-[env(safe-area-inset-left,0px)]">
              <button
                type="button"
                disabled={!activeMeta}
                aria-label={activeMeta ? `Use ${activeMeta.label}` : 'No power-up available'}
                onPointerDown={(e) => {
                  e.preventDefault();
                  if (activeMeta) powerUpActionRef.current?.fire();
                }}
                className={`relative flex h-16 min-w-[138px] touch-none select-none items-center justify-center gap-2 rounded-2xl border px-3.5 font-display text-xs font-bold uppercase tracking-wider transition-all active:scale-95 ${
                  activeMeta
                    ? 'bg-[#0b1224]/92 shadow-xl'
                    : 'border-white/12 bg-[#0b1224]/55 text-slate-400/70'
                }`}
                style={
                  activeMeta
                    ? {
                        borderColor: activeMeta.hex,
                        color: activeMeta.hex,
                        boxShadow: `0 0 18px ${activeMeta.hex}44`,
                      }
                    : undefined
                }
              >
                {activeMeta ? (
                  <>
                    <PowerUpIcon type={activeMeta.type} className="h-5 w-5 shrink-0" />
                    <span>{activeMeta.label}</span>
                    {telemetry.inventory.length > 1 && (
                      <span className="ml-0.5 rounded bg-white/14 px-1.5 py-0.5 font-mono-tabular text-[10px] text-white">
                        ×{telemetry.inventory.length}
                      </span>
                    )}
                  </>
                ) : (
                  <span>No Item</span>
                )}
              </button>
            </div>

            <div className="pointer-events-auto fixed bottom-5 left-4 z-20 flex items-center gap-2.5 pl-[env(safe-area-inset-left,0px)]">
              <button
                type="button"
                aria-label="Steer left"
                {...makePadHandlers('left')}
                className={`flex h-16 w-16 touch-none select-none items-center justify-center rounded-2xl border border-white/20 transition-colors ${
                  held.left ? 'bg-cyan-400/90 text-[#071022]' : 'bg-[#0b1224]/82 text-white'
                }`}
              >
                <ChevronLeft className="h-8 w-8" aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label="Steer right"
                {...makePadHandlers('right')}
                className={`flex h-16 w-16 touch-none select-none items-center justify-center rounded-2xl border border-white/20 transition-colors ${
                  held.right ? 'bg-cyan-400/90 text-[#071022]' : 'bg-[#0b1224]/82 text-white'
                }`}
              >
                <ChevronRight className="h-8 w-8" aria-hidden="true" />
              </button>
            </div>

          <div className="pointer-events-auto fixed bottom-5 right-4 z-20 flex items-end gap-3 pr-[env(safe-area-inset-right,0px)]">
            <button
              type="button"
              aria-label="Brake or drift"
              {...makePadHandlers('brakeDrift')}
              className={`flex h-20 w-24 touch-none select-none flex-col items-center justify-center rounded-2xl border transition-colors ${
                held.brakeDrift
                  ? telemetry.drifting
                    ? 'border-amber-300 bg-amber-400 text-[#071022]'
                    : 'border-rose-400 bg-rose-500 text-white'
                  : 'border-amber-300/35 bg-[#0b1224]/86 text-amber-200'
              }`}
            >
              <Flame className="mb-0.5 h-5 w-5" aria-hidden="true" />
              <span className="text-[11px] font-bold uppercase tracking-wide leading-tight">
                Brake / Drift
              </span>
            </button>
            <button
              type="button"
              aria-label="Accelerate"
              {...makePadHandlers('gas')}
              className={`flex h-24 w-24 touch-none select-none flex-col items-center justify-center rounded-2xl border transition-colors ${
                held.gas
                  ? 'border-cyan-200 bg-cyan-400 text-[#071022]'
                  : 'border-cyan-300/40 bg-[#0b1224]/88 text-cyan-300'
              }`}
            >
              <span className="text-base font-bold uppercase tracking-wider">Gas</span>
            </button>
          </div>
          </>
        );
      })()}
    </>
  );
}
