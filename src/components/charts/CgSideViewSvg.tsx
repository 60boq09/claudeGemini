import { computeCgSideViewGeometry } from '../../core/chartGeometry';

export interface CgSideViewSvgProps {
  wheelbaseM: number;
  cgLocation: number;
  totalMassKg: number | null;
  frontWheelRadiusM?: number;
  rearWheelRadiusM?: number;
}

export function CgSideViewSvg({
  wheelbaseM,
  cgLocation,
  totalMassKg,
  frontWheelRadiusM,
  rearWheelRadiusM,
}: CgSideViewSvgProps) {
  const g = computeCgSideViewGeometry({
    wheelbaseM,
    cgLocation,
    frontWheelRadiusM,
    rearWheelRadiusM,
  });

  const frontLoadKg =
    totalMassKg !== null ? (totalMassKg * (g.frontPct / 100)).toFixed(1) : null;
  const rearLoadKg =
    totalMassKg !== null ? (totalMassKg * (g.rearPct / 100)).toFixed(1) : null;

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-slate-900">車両側面図・重心位置 (CG) プレビュー</h3>
        <div className="flex flex-wrap gap-2 text-xs">
          <span className="rounded bg-indigo-50 px-2 py-0.5 font-semibold text-indigo-800">
            フロント {g.frontPct.toFixed(1)}%
            {frontLoadKg ? ` (${frontLoadKg} kg)` : ''}
          </span>
          <span className="rounded bg-sky-50 px-2 py-0.5 font-semibold text-sky-800">
            リア {g.rearPct.toFixed(1)}%
            {rearLoadKg ? ` (${rearLoadKg} kg)` : ''}
          </span>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${g.viewWidth} ${g.viewHeight}`}
        className="mt-2 h-auto w-full"
        role="img"
        aria-label={`ホイールベース ${g.wheelbaseMm.toFixed(0)}mm、フロント重量配分 ${g.frontPct.toFixed(1)}% の車両側面図`}
        data-testid="cg-side-view-svg"
      >
        {/* Ground line */}
        <line
          x1={24}
          y1={g.groundY}
          x2={g.viewWidth - 24}
          y2={g.groundY}
          stroke="#94a3b8"
          strokeWidth={1.5}
        />

        {/* Stylized FSAE chassis silhouette (facing left: front=left, rear=right) */}
        <path
          d={`M ${g.frontAxleX - 42} ${g.groundY - 12}
              L ${g.frontAxleX + 18} ${g.groundY - 34}
              L ${g.cgX - 18} ${g.groundY - 56}
              L ${g.cgX + 24} ${g.groundY - 72}
              L ${g.rearAxleX + 28} ${g.groundY - 46}
              L ${g.rearAxleX + 36} ${g.groundY - 14}
              L ${g.frontAxleX - 38} ${g.groundY - 12} Z`}
          fill="#e0e7ff"
          stroke="#4f46e5"
          strokeWidth={1.8}
        />

        {/* Front & Rear Wheels */}
        <g>
          <circle
            cx={g.frontAxleX}
            cy={g.groundY - g.wheelRadiusPx}
            r={g.wheelRadiusPx}
            fill="#1e293b"
          />
          <circle
            cx={g.frontAxleX}
            cy={g.groundY - g.wheelRadiusPx}
            r={g.wheelRadiusPx * 0.52}
            fill="#e2e8f0"
          />
          <text
            x={g.frontAxleX}
            y={g.groundY + 15}
            textAnchor="middle"
            fontSize="11"
            fill="#334155"
            fontWeight="600"
          >
            FRONT (前)
          </text>
        </g>

        <g>
          <circle
            cx={g.rearAxleX}
            cy={g.groundY - g.wheelRadiusPx}
            r={g.wheelRadiusPx}
            fill="#1e293b"
          />
          <circle
            cx={g.rearAxleX}
            cy={g.groundY - g.wheelRadiusPx}
            r={g.wheelRadiusPx * 0.52}
            fill="#e2e8f0"
          />
          <text
            x={g.rearAxleX}
            y={g.groundY + 15}
            textAnchor="middle"
            fontSize="11"
            fill="#334155"
            fontWeight="600"
          >
            REAR (後)
          </text>
        </g>

        {/* Wheelbase dimension line */}
        <line
          x1={g.frontAxleX}
          y1={g.groundY + 28}
          x2={g.rearAxleX}
          y2={g.groundY + 28}
          stroke="#475569"
          strokeWidth={1.2}
        />
        <text
          x={(g.frontAxleX + g.rearAxleX) / 2}
          y={g.groundY + 40}
          textAnchor="middle"
          fontSize="11"
          fill="#0f172a"
          fontWeight="600"
          data-testid="cg-wheelbase-label"
        >
          WB: {g.wheelbaseMm.toFixed(0)} mm（前軸から {g.distFromFrontMm.toFixed(0)} mm）
        </text>

        {/* CG vertical drop line & classic checkerboard CG marker */}
        <line
          x1={g.cgX}
          y1={28}
          x2={g.cgX}
          y2={g.groundY}
          stroke="#e11d48"
          strokeDasharray="4 3"
          strokeWidth={1.5}
        />
        <circle
          cx={g.cgX}
          cy={g.cgY}
          r={10}
          fill="#ffffff"
          stroke="#e11d48"
          strokeWidth={2}
          data-testid="cg-marker"
        />
        <path
          d={`M ${g.cgX} ${g.cgY} L ${g.cgX + 10} ${g.cgY} A 10 10 0 0 1 ${g.cgX} ${g.cgY + 10} Z`}
          fill="#e11d48"
        />
        <path
          d={`M ${g.cgX} ${g.cgY} L ${g.cgX - 10} ${g.cgY} A 10 10 0 0 1 ${g.cgX} ${g.cgY - 10} Z`}
          fill="#e11d48"
        />
        <text
          x={g.cgX}
          y={20}
          textAnchor="middle"
          fontSize="11"
          fontWeight="700"
          fill="#be123c"
        >
          CG ({g.frontPct.toFixed(1)}% / {g.rearPct.toFixed(1)}%)
        </text>
      </svg>
    </div>
  );
}
