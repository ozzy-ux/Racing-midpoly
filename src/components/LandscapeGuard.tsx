import { memo, useCallback, useEffect, useState } from 'react';
import { Maximize2, Smartphone } from 'lucide-react';

async function tryLockLandscape(): Promise<boolean> {
  try {
    const orientation = screen.orientation as ScreenOrientation & {
      lock?: (orientation: 'landscape' | 'landscape-primary' | 'portrait') => Promise<void>;
    };
    if (orientation && typeof orientation.lock === 'function') {
      await orientation.lock('landscape');
      return true;
    }
  } catch {
    // Expected on browsers that block orientation.lock outside fullscreen / installed PWA
  }
  return false;
}

function checkNeedsRotate(): boolean {
  if (typeof window === 'undefined') return false;
  const portrait = window.innerHeight > window.innerWidth;
  if (!portrait) return false;
  const isCoarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  return isCoarse || window.innerWidth < 768;
}

export const LandscapeGuard = memo(function LandscapeGuard() {
  const [needsRotate, setNeedsRotate] = useState<boolean>(checkNeedsRotate);
  const [dismissed, setDismissed] = useState(false);

  const handleLockClick = useCallback(async () => {
    try {
      const el = document.documentElement;
      if (!document.fullscreenElement && typeof el.requestFullscreen === 'function') {
        await el.requestFullscreen();
      }
    } catch {
      // Fullscreen may be unavailable (e.g. iOS Safari or iframe sandbox)
    }
    const locked = await tryLockLandscape();
    if (locked) {
      setNeedsRotate(false);
    }
  }, []);

  useEffect(() => {
    // Attempt automatic landscape lock silently on mount
    void tryLockLandscape();

    // Retry once on the first user gesture in case the browser requires interaction
    const onFirstGesture = () => {
      void tryLockLandscape();
    };
    window.addEventListener('pointerdown', onFirstGesture, { once: true });

    const update = () => {
      const required = checkNeedsRotate();
      setNeedsRotate(required);
      if (!required) {
        setDismissed(false);
      }
    };

    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    return () => {
      window.removeEventListener('pointerdown', onFirstGesture);
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
    };
  }, []);

  if (!needsRotate || dismissed) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Rotate device to landscape"
      data-testid="landscape-guard"
      className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#090d1e]/96 px-6 text-center text-slate-100"
    >
      <div className="mb-6 flex h-24 w-24 items-center justify-center rounded-2xl border border-cyan-400/25 bg-[#0e1733] shadow-2xl shadow-cyan-950/40">
        <Smartphone className="h-12 w-12 animate-rotate-landscape text-cyan-400" aria-hidden="true" />
      </div>

      <h2 className="font-display text-2xl font-bold tracking-wide text-white">
        Rotate to Landscape
      </h2>
      <p className="mt-2 max-w-xs text-sm text-slate-300">
        Turn your phone sideways for the best wide-screen view and driving controls on Aether Circuit.
      </p>

      <div className="mt-7 flex flex-col items-center gap-3">
        <button
          type="button"
          onClick={() => void handleLockClick()}
          className="flex items-center gap-2 rounded-lg bg-cyan-400 px-5 py-2.5 text-sm font-semibold text-[#071022] transition-colors hover:bg-cyan-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400"
        >
          <Maximize2 className="h-4 w-4" aria-hidden="true" />
          <span>Switch to Landscape</span>
        </button>

        <button
          type="button"
          onClick={() => setDismissed(true)}
          className="px-3 py-1.5 text-xs font-medium text-slate-400 transition-colors hover:text-slate-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400"
        >
          Continue in portrait anyway
        </button>
      </div>
    </div>
  );
});
