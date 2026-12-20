import { memo } from 'react';
import { ChevronDown, ChevronUp, Compass, Pause, Play } from 'lucide-react';
import { CameraMode } from '../scene/SkyTrackViewport';
import { LIGHTING_MOODS, LightingMood } from '../scene/skyAndLighting';

interface ControlDockProps {
  cameraMode: CameraMode;
  lightingMood: LightingMood;
  isPlaying: boolean;
  autoTour: boolean;
  progressT: number;
  distanceMeters: number;
  totalLengthMeters: number;
  collapsed: boolean;
  onCameraModeChange: (mode: CameraMode) => void;
  onLightingMoodChange: (mood: LightingMood) => void;
  onTogglePlay: () => void;
  onToggleAutoTour: () => void;
  onScrub: (t: number) => void;
  onToggleCollapsed: () => void;
}

const CAMERA_ITEMS: Array<{ id: CameraMode; label: string }> = [
  { id: 'drive', label: 'Drive' },
  { id: 'overview', label: 'Overview' },
  { id: 'flythrough', label: 'Flythrough' },
  { id: 'overpass', label: 'Overpass' },
  { id: 'arch', label: 'Crystal Arch' },
  { id: 'waterfall', label: 'Waterfall' },
];

const MOOD_ITEMS: LightingMood[] = ['twilight', 'daybreak', 'starlight'];

export const ControlDock = memo(function ControlDock({
  cameraMode,
  lightingMood,
  isPlaying,
  autoTour,
  progressT,
  distanceMeters,
  totalLengthMeters,
  collapsed,
  onCameraModeChange,
  onLightingMoodChange,
  onTogglePlay,
  onToggleAutoTour,
  onScrub,
  onToggleCollapsed,
}: ControlDockProps) {
  const showScrubber = cameraMode === 'flythrough';

  return (
    <div
      className={`pointer-events-none fixed left-1/2 z-20 flex w-full max-w-[min(980px,95vw)] -translate-x-1/2 flex-col items-center transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] ${
        collapsed ? 'bottom-0 translate-y-[calc(100%-30px)]' : 'bottom-4 translate-y-0'
      }`}
    >
      {/* Attached Cinema / Hide Controls Toggle */}
      <button
        type="button"
        onClick={onToggleCollapsed}
        aria-expanded={!collapsed}
        aria-label={collapsed ? 'Show controls' : 'Hide controls'}
        className="pointer-events-auto flex items-center gap-1.5 rounded-t-lg border border-b-0 border-white/14 bg-[#0b1224]/90 px-3.5 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:bg-[#13203d] hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400 whitespace-nowrap shrink-0"
      >
        {collapsed ? (
          <>
            <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Show Controls</span>
          </>
        ) : (
          <>
            <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Hide Controls</span>
          </>
        )}
      </button>

      {/* Main Unified Control Dock (solid/rgba surface — no backdrop-blur over WebGL) */}
      <div
        role="toolbar"
        aria-label="Scene camera and lighting controls"
        className="pointer-events-auto flex w-full flex-col gap-2.5 rounded-xl border border-white/14 bg-[#0b1224]/90 px-3.5 py-2.5 shadow-2xl shadow-black/50"
      >
        <div className="flex flex-nowrap items-center justify-between gap-x-3 overflow-x-auto">
          {/* Camera View Switcher */}
          <div
            role="group"
            aria-label="Camera views"
            className="flex shrink-0 items-center gap-1"
          >
            {CAMERA_ITEMS.map((item) => {
              const active = cameraMode === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onCameraModeChange(item.id)}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400 ${
                    active
                      ? 'bg-cyan-400 text-[#071022]'
                      : 'text-slate-300 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>

          {/* Hairline vertical divider on wider viewports */}
          <div className="hidden h-5 w-px bg-white/14 md:block" aria-hidden="true" />

          {/* Lighting Mood Switcher + Auto Tour */}
          <div className="flex items-center gap-2">
            <div
              role="group"
              aria-label="Lighting mood"
              className="flex items-center gap-1"
            >
              {MOOD_ITEMS.map((m) => {
                const active = lightingMood === m;
                return (
                  <button
                    key={m}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onLightingMoodChange(m)}
                    className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400 ${
                      active
                        ? 'bg-white/18 text-white'
                        : 'text-slate-400 hover:bg-white/8 hover:text-slate-100'
                    }`}
                  >
                    {LIGHTING_MOODS[m].label}
                  </button>
                );
              })}
            </div>

            <div className="hidden h-4 w-px bg-white/14 sm:block" aria-hidden="true" />

            <button
              type="button"
              aria-pressed={autoTour}
              onClick={onToggleAutoTour}
              title="Cycle scenic camera views automatically"
              className={`flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400 ${
                autoTour
                  ? 'bg-amber-400 text-[#071022]'
                  : 'text-slate-300 hover:bg-white/10 hover:text-white'
              }`}
            >
              <Compass className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Tour</span>
            </button>
          </div>
        </div>

        {/* Track Flythrough Scrubber Bar (appears cleanly when riding the circuit) */}
        {showScrubber && (
          <div className="flex items-center gap-3 border-t border-white/10 pt-2">
            <button
              type="button"
              onClick={onTogglePlay}
              aria-label={isPlaying ? 'Pause flythrough' : 'Play flythrough'}
              aria-pressed={isPlaying}
              className="flex h-7 w-7 items-center justify-center rounded-md bg-white/10 text-slate-100 transition-colors hover:bg-white/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400 shrink-0"
            >
              {isPlaying ? (
                <Pause className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>

            <input
              type="range"
              aria-label="Track position"
              min={0}
              max={1}
              step={0.001}
              value={progressT}
              onChange={(e) => onScrub(parseFloat(e.target.value))}
              className="track-scrubber flex-1"
            />

            <span className="font-mono-tabular text-[11px] text-slate-300 whitespace-nowrap shrink-0">
              {Math.round(distanceMeters).toLocaleString()} m / {Math.round(totalLengthMeters).toLocaleString()} m
            </span>
          </div>
        )}
      </div>
    </div>
  );
});
