import { memo, useMemo } from 'react';
import { BOOST_PADS, sampleTrackArray, sampleTrackAt } from '../scene/trackMath';
import type { RivalMinimapPoint } from '../scene/SkyTrackViewport';

interface TrackMinimapProps {
  progressT: number;
  boosting: boolean;
  isTouchDevice: boolean;
  rivals?: RivalMinimapPoint[];
}

const VIEW_W = 136;
const VIEW_H = 104;
const PAD = 12;

export const TrackMinimap = memo(function TrackMinimap({
  progressT,
  boosting,
  isTouchDevice,
  rivals = [],
}: TrackMinimapProps) {
  const { pathD, startPt, padPts, project } = useMemo(() => {
    const frames = sampleTrackArray(160);
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const f of frames) {
      if (f.position.x < minX) minX = f.position.x;
      if (f.position.x > maxX) maxX = f.position.x;
      if (f.position.z < minZ) minZ = f.position.z;
      if (f.position.z > maxZ) maxZ = f.position.z;
    }
    const spanX = Math.max(1, maxX - minX);
    const spanZ = Math.max(1, maxZ - minZ);
    const scale = Math.min((VIEW_W - PAD * 2) / spanX, (VIEW_H - PAD * 2) / spanZ);
    const offsetX = (VIEW_W - spanX * scale) * 0.5;
    const offsetY = (VIEW_H - spanZ * scale) * 0.5;

    const proj = (x: number, z: number) => ({
      x: offsetX + (x - minX) * scale,
      y: offsetY + (z - minZ) * scale,
    });

    const d = frames
      .map((f, idx) => {
        const p = proj(f.position.x, f.position.z);
        return `${idx === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`;
      })
      .join(' ') + ' Z';

    const sFrame = sampleTrackAt(0.04);
    const start = proj(sFrame.position.x, sFrame.position.z);

    const pads = BOOST_PADS.map((pad) => {
      const pf = sampleTrackAt(pad.t);
      return {
        id: pad.id,
        ...proj(
          pf.position.x + pf.binormal.x * pad.lateralCenter,
          pf.position.z + pf.binormal.z * pad.lateralCenter
        ),
      };
    });

    return { pathD: d, startPt: start, padPts: pads, project: proj };
  }, []);

  const kartFrame = sampleTrackAt(progressT);
  const kartPt = project(kartFrame.position.x, kartFrame.position.z);

  return (
    <div
      aria-label="Track mini-map"
      className={`pointer-events-none fixed z-10 rounded-xl border border-white/14 bg-[#0b1224]/82 p-1.5 shadow-xl shadow-black/40 ${
        isTouchDevice
          ? 'left-4 top-[78px] w-[100px] pl-[env(safe-area-inset-left,0px)]'
          : 'bottom-32 left-6 hidden w-[138px] md:block'
      }`}
    >
      <svg
        viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
        className="h-auto w-full overflow-visible"
        role="img"
        aria-hidden="true"
      >
        {/* Outer track casing */}
        <path
          d={pathD}
          fill="none"
          stroke="rgba(15, 23, 42, 0.9)"
          strokeWidth="6.5"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        {/* Glowing circuit ribbon */}
        <path
          d={pathD}
          fill="none"
          stroke="rgba(148, 163, 184, 0.58)"
          strokeWidth="2.8"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        {/* Boost pad markers */}
        {padPts.map((pt) => (
          <circle key={pt.id} cx={pt.x} cy={pt.y} r="1.9" fill="#fbbf24" opacity="0.85" />
        ))}
        {/* Start / Finish gate marker */}
        <circle
          cx={startPt.x}
          cy={startPt.y}
          r="3.2"
          fill="#f8fafc"
          stroke="#0f172a"
          strokeWidth="1.2"
        />
        {/* Live AI rival kart dots */}
        {rivals.map((rival) => {
          const rf = sampleTrackAt(rival.t);
          const rp = project(rf.position.x, rf.position.z);
          const fill = `#${rival.primaryColor.toString(16).padStart(6, '0')}`;
          return (
            <circle
              key={rival.id}
              cx={rp.x}
              cy={rp.y}
              r="2.6"
              fill={fill}
              stroke="#071022"
              strokeWidth="0.9"
            />
          );
        })}
        {/* Live player kart dot */}
        <circle
          cx={kartPt.x}
          cy={kartPt.y}
          r={boosting ? 5.6 : 4.2}
          fill={boosting ? '#fbbf24' : '#38e8ff'}
          opacity={boosting ? 0.35 : 0.25}
        />
        <circle
          cx={kartPt.x}
          cy={kartPt.y}
          r="3.5"
          fill={boosting ? '#fef08a' : '#38e8ff'}
          stroke="#071022"
          strokeWidth="1.2"
        />
      </svg>
    </div>
  );
});
