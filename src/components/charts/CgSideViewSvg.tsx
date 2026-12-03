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
    <div className="wb-sheet overflow-hidden">
      <div className="wb-sheet-header flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-bold text-[var(--wb-text)]">車両側面図・重心位置 (CG)</h3>
        <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-xs tabular-nums">
          <span className="font-semibold text-[var(--wb-accent)]">
            F {g.frontPct.toFixed(1)}%
            {frontLoadKg ? ` (${frontLoadKg} kg)` : ''}
          </span>
          <span className="font-semibold text-[var(--wb-text-secondary)]">
            R {g.rearPct.toFixed(1)}%
            {rearLoadKg ? ` (${rearLoadKg} kg)` : ''}
          </span>
        </div>
      </div>

      <div className="p-4">
        <svg
          viewBox={`0 0 ${g.viewWidth} ${g.viewHeight}`}
          className="wb-chart-canvas h-auto w-full"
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
            stroke="#8c959f"
            strokeWidth={1.25}
          />

          {/* Technical FSAE chassis outline (facing left: front=left, rear=right) */}
          <path
            d={`M ${g.frontAxleX - 42} ${g.groundY - 12}
                L ${g.frontAxleX + 18} ${g.groundY - 34}
                L ${g.cgX - 18} ${g.groundY - 56}
                L ${g.cgX + 24} ${g.groundY - 72}
                L ${g.rearAxleX + 28} ${g.groundY - 46}
                L ${g.rearAxleX + 36} ${g.groundY - 14}
                L ${g.frontAxleX - 38} ${g.groundY - 12} Z`}
            fill="#eef4fa"
            stroke="#0f4c81"
            strokeWidth={1.6}
          />

          {/* Front Wheel */}
          <g>
            <circle
              cx={g.frontAxleX}
              cy={g.groundY - g.wheelRadiusPx}
              r={g.wheelRadiusPx}
              fill="#24292f"
            />
            <circle
              cx={g.frontAxleX}
              cy={g.groundY - g.wheelRadiusPx}
              r={g.wheelRadiusPx * 0.52}
              fill="#d8dee4"
            />
            <circle
              cx={g.frontAxleX}
              cy={g.groundY - g.wheelRadiusPx}
              r={2.5}
              fill="#24292f"
            />
            <text
              x={g.frontAxleX}
              y={g.groundY + 15}
              textAnchor="middle"
              fontSize="11"
              fill="#434a54"
              fontWeight="600"
            >
              FRONT (前)
            </text>
          </g>

          {/* Rear Wheel */}
          <g>
            <circle
              cx={g.rearAxleX}
              cy={g.groundY - g.wheelRadiusPx}
              r={g.wheelRadiusPx}
              fill="#24292f"
            />
            <circle
              cx={g.rearAxleX}
              cy={g.groundY - g.wheelRadiusPx}
              r={g.wheelRadiusPx * 0.52}
              fill="#d8dee4"
            />
            <circle
              cx={g.rearAxleX}
              cy={g.groundY - g.wheelRadiusPx}
              r={2.5}
              fill="#24292f"
            />
            <text
              x={g.rearAxleX}
              y={g.groundY + 15}
              textAnchor="middle"
              fontSize="11"
              fill="#434a54"
              fontWeight="600"
            >
              REAR (後)
            </text>
          </g>

          {/* Engineering Wheelbase Dimension Line with End Ticks */}
          <line
            x1={g.frontAxleX}
            y1={g.groundY + 23}
            x2={g.frontAxleX}
            y2={g.groundY + 33}
            stroke="#596068"
            strokeWidth={1.2}
          />
          <line
            x1={g.rearAxleX}
            y1={g.groundY + 23}
            x2={g.rearAxleX}
            y2={g.groundY + 33}
            stroke="#596068"
            strokeWidth={1.2}
          />
          <line
            x1={g.frontAxleX}
            y1={g.groundY + 28}
            x2={g.rearAxleX}
            y2={g.groundY + 28}
            stroke="#596068"
            strokeWidth={1.2}
          />
          <text
            x={(g.frontAxleX + g.rearAxleX) / 2}
            y={g.groundY + 41}
            textAnchor="middle"
            fontSize="11"
            fill="#1f2328"
            fontWeight="600"
            data-testid="cg-wheelbase-label"
          >
            WB: {g.wheelbaseMm.toFixed(0)} mm（前軸から {g.distFromFrontMm.toFixed(0)} mm）
          </text>

          {/* CG vertical drop line & standard automotive checkerboard CG target */}
          <line
            x1={g.cgX}
            y1={28}
            x2={g.cgX}
            y2={g.groundY}
            stroke="#b42318"
            strokeDasharray="4 3"
            strokeWidth={1.4}
          />
          <circle
            cx={g.cgX}
            cy={g.cgY}
            r={10}
            fill="#ffffff"
            stroke="#b42318"
            strokeWidth={1.8}
            data-testid="cg-marker"
          />
          <path
            d={`M ${g.cgX} ${g.cgY} L ${g.cgX + 10} ${g.cgY} A 10 10 0 0 1 ${g.cgX} ${g.cgY + 10} Z`}
            fill="#b42318"
          />
          <path
            d={`M ${g.cgX} ${g.cgY} L ${g.cgX - 10} ${g.cgY} A 10 10 0 0 1 ${g.cgX} ${g.cgY - 10} Z`}
            fill="#b42318"
          />
          <text
            x={g.cgX}
            y={20}
            textAnchor="middle"
            fontSize="11"
            fontWeight="700"
            fill="#b42318"
          >
            CG ({g.frontPct.toFixed(1)}% / {g.rearPct.toFixed(1)}%)
          </text>
        </svg>
      </div>
    </div>
  );
}
