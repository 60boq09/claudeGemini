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
    <div className="win-card p-4">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-bold text-[var(--win-text)]">車両側面・重心位置 (CG)</h3>
        <div className="flex flex-wrap gap-x-4 gap-y-0.5 text-xs tabular-nums">
          <span className="font-bold text-[var(--win-accent)]">
            フロント配分 {g.frontPct.toFixed(1)}%
            {frontLoadKg ? ` (${frontLoadKg} kg)` : ''}
          </span>
          <span className="text-[var(--win-text-secondary)]">
            リア配分 {g.rearPct.toFixed(1)}%
            {rearLoadKg ? ` (${rearLoadKg} kg)` : ''}
          </span>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${g.viewWidth} ${g.viewHeight}`}
        className="mx-auto block h-auto w-full max-w-[920px] max-h-[340px]"
        role="img"
        aria-label={`ホイールベース ${g.wheelbaseMm.toFixed(0)}mm、フロント重量配分 ${g.frontPct.toFixed(1)}% の車両側面図`}
        data-testid="cg-side-view-svg"
      >
        {/* Ground datum line */}
        <line
          x1={24}
          y1={g.groundY}
          x2={g.viewWidth - 24}
          y2={g.groundY}
          stroke="#9e9e9e"
          strokeWidth={1.25}
        />

        {/* Chassis side outline (front=left, rear=right) */}
        <path
          d={`M ${g.frontAxleX - 46} ${g.groundY - 12}
              L ${g.frontAxleX + 20} ${g.groundY - 36}
              L ${g.cgX - 20} ${g.groundY - 60}
              L ${g.cgX + 26} ${g.groundY - 78}
              L ${g.rearAxleX + 30} ${g.groundY - 50}
              L ${g.rearAxleX + 40} ${g.groundY - 14}
              L ${g.frontAxleX - 42} ${g.groundY - 12} Z`}
          fill="#f2f6fa"
          stroke="#0067c0"
          strokeWidth={1.6}
        />

        {/* Front Wheel */}
        <g>
          <circle
            cx={g.frontAxleX}
            cy={g.groundY - g.wheelRadiusPx}
            r={g.wheelRadiusPx}
            fill="#2b2b2b"
          />
          <circle
            cx={g.frontAxleX}
            cy={g.groundY - g.wheelRadiusPx}
            r={g.wheelRadiusPx * 0.52}
            fill="#dcdcdc"
          />
          <circle
            cx={g.frontAxleX}
            cy={g.groundY - g.wheelRadiusPx}
            r={2.8}
            fill="#2b2b2b"
          />
          <text
            x={g.frontAxleX}
            y={g.groundY + 17}
            textAnchor="middle"
            fontSize="11.5"
            fill="#404040"
            fontWeight="600"
          >
            前輪
          </text>
        </g>

        {/* Rear Wheel */}
        <g>
          <circle
            cx={g.rearAxleX}
            cy={g.groundY - g.wheelRadiusPx}
            r={g.wheelRadiusPx}
            fill="#2b2b2b"
          />
          <circle
            cx={g.rearAxleX}
            cy={g.groundY - g.wheelRadiusPx}
            r={g.wheelRadiusPx * 0.52}
            fill="#dcdcdc"
          />
          <circle
            cx={g.rearAxleX}
            cy={g.groundY - g.wheelRadiusPx}
            r={2.8}
            fill="#2b2b2b"
          />
          <text
            x={g.rearAxleX}
            y={g.groundY + 17}
            textAnchor="middle"
            fontSize="11.5"
            fill="#404040"
            fontWeight="600"
          >
            後輪
          </text>
        </g>

        {/* Wheelbase Dimension Line */}
        <line
          x1={g.frontAxleX}
          y1={g.groundY + 26}
          x2={g.frontAxleX}
          y2={g.groundY + 36}
          stroke="#595959"
          strokeWidth={1.2}
        />
        <line
          x1={g.rearAxleX}
          y1={g.groundY + 26}
          x2={g.rearAxleX}
          y2={g.groundY + 36}
          stroke="#595959"
          strokeWidth={1.2}
        />
        <line
          x1={g.frontAxleX}
          y1={g.groundY + 31}
          x2={g.rearAxleX}
          y2={g.groundY + 31}
          stroke="#595959"
          strokeWidth={1.2}
        />
        <text
          x={(g.frontAxleX + g.rearAxleX) / 2}
          y={g.groundY + 47}
          textAnchor="middle"
          fontSize="12"
          fill="#1a1a1a"
          fontWeight="600"
          data-testid="cg-wheelbase-label"
        >
          ホイールベース {g.wheelbaseMm.toFixed(0)} mm（前軸から {g.distFromFrontMm.toFixed(0)} mm ／ 後軸から {g.distFromRearMm.toFixed(0)} mm）
        </text>

        {/* CG vertical line & quadrant target */}
        <line
          x1={g.cgX}
          y1={30}
          x2={g.cgX}
          y2={g.groundY}
          stroke="#c42b1c"
          strokeDasharray="4 3"
          strokeWidth={1.4}
        />
        <circle
          cx={g.cgX}
          cy={g.cgY}
          r={11}
          fill="#ffffff"
          stroke="#c42b1c"
          strokeWidth={1.8}
          data-testid="cg-marker"
        />
        <path
          d={`M ${g.cgX} ${g.cgY} L ${g.cgX + 11} ${g.cgY} A 11 11 0 0 1 ${g.cgX} ${g.cgY + 11} Z`}
          fill="#c42b1c"
        />
        <path
          d={`M ${g.cgX} ${g.cgY} L ${g.cgX - 11} ${g.cgY} A 11 11 0 0 1 ${g.cgX} ${g.cgY - 11} Z`}
          fill="#c42b1c"
        />
        <text
          x={g.cgX}
          y={22}
          textAnchor="middle"
          fontSize="12"
          fontWeight="700"
          fill="#c42b1c"
        >
          重心（前 {g.frontPct.toFixed(1)}% / 後 {g.rearPct.toFixed(1)}%）
        </text>
      </svg>
    </div>
  );
}
