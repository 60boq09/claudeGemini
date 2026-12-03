import { computeShiftChartGeometry } from '../../core/chartGeometry';

export interface ShiftChartSvgProps {
  gearRatios: Array<{ gearNumber: number; ratio: number }>;
  finalRatio: number;
  rearTyreRadiusM: number;
  limiterRpm: number;
  minRpm?: number;
}

// High-contrast engineering palette avoiding AI-slop violet/emerald pairs
const GEAR_COLORS = [
  '#0f4c81',
  '#0f766e',
  '#b45309',
  '#c23b22',
  '#374151',
  '#1d4ed8',
  '#7c2d12',
  '#475569',
];

export function ShiftChartSvg({
  gearRatios,
  finalRatio,
  rearTyreRadiusM,
  limiterRpm,
  minRpm,
}: ShiftChartSvgProps) {
  const g = computeShiftChartGeometry({
    gearRatios,
    finalRatio,
    rearTyreRadiusM,
    limiterRpm,
    minRpm,
  });
  const { width, height, padLeft, padRight, padTop, padBottom } = g.bounds;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  return (
    <div className="wb-sheet overflow-hidden">
      <div className="wb-sheet-header flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-bold text-[var(--wb-text)]">車速 vs 回転数 シフト線図</h3>
        <span className="font-mono text-xs tabular-nums text-[var(--wb-text-muted)]">
          リア半径 {(rearTyreRadiusM * 1000).toFixed(1)} mm / ファイナル {finalRatio.toFixed(3)}
        </span>
      </div>

      <div className="p-4">
        {g.gearLines.length === 0 ? (
          <p className="text-xs text-[var(--wb-text-muted)]">
            有効なギア比・ファイナル比・リアタイヤ半径が揃うとシフト線図が表示されます。
          </p>
        ) : (
          <>
            <svg
              viewBox={`0 0 ${width} ${height}`}
              className="wb-chart-canvas h-auto w-full"
              role="img"
              aria-label="各ギアの車速対回転数シフト線図"
              data-testid="shift-chart-svg"
            >
              {/* Horizontal RPM grid */}
              {g.rpmTicks.map((r) => {
                const y = padTop + plotH - (r / g.maxRpm) * plotH;
                return (
                  <g key={`srpm-${r}`}>
                    <line x1={padLeft} y1={y} x2={width - padRight} y2={y} stroke="#e5e9ef" />
                    <text x={padLeft - 6} y={y + 3} textAnchor="end" fontSize="10" fill="#434a54">
                      {r}
                    </text>
                  </g>
                );
              })}

              {/* Vertical Speed grid */}
              {g.speedTicks.map((s) => {
                const x = padLeft + (s / g.maxSpeedKmh) * plotW;
                return (
                  <g key={`spd-${s}`}>
                    <line x1={x} y1={padTop} x2={x} y2={height - padBottom} stroke="#eef1f5" />
                    <text x={x} y={height - padBottom + 14} textAnchor="middle" fontSize="10" fill="#434a54">
                      {s}
                    </text>
                  </g>
                );
              })}

              {/* Axes */}
              <line x1={padLeft} y1={padTop} x2={padLeft} y2={height - padBottom} stroke="#6e7781" />
              <line
                x1={padLeft}
                y1={height - padBottom}
                x2={width - padRight}
                y2={height - padBottom}
                stroke="#6e7781"
              />

              {/* Gear lines and upshift drop verticals */}
              {g.gearLines.map((line, idx) => {
                const color = GEAR_COLORS[idx % GEAR_COLORS.length];
                return (
                  <g key={line.gearNumber}>
                    <line
                      x1={line.x1}
                      y1={line.y1}
                      x2={line.x2}
                      y2={line.y2}
                      stroke={color}
                      strokeWidth={2.2}
                      data-testid={`shift-gear-line-${line.gearNumber}`}
                    />
                    {line.upshiftDropLine && (
                      <line
                        x1={line.upshiftDropLine.x1}
                        y1={line.upshiftDropLine.y1}
                        x2={line.upshiftDropLine.x2}
                        y2={line.upshiftDropLine.y2}
                        stroke="#8c959f"
                        strokeDasharray="3 3"
                        strokeWidth={1.1}
                      />
                    )}
                    <text
                      x={line.x2}
                      y={line.y2 - 5}
                      textAnchor="middle"
                      fontSize="10"
                      fontWeight="700"
                      fill={color}
                    >
                      {line.gearNumber}速
                    </text>
                  </g>
                );
              })}

              <text x={padLeft} y={12} fontSize="10" fontWeight="700" fill="#434a54">
                回転数 [rpm]
              </text>
              <text x={width / 2} y={height - 6} textAnchor="middle" fontSize="10" fontWeight="600" fill="#434a54">
                車速 [km/h]
              </text>
            </svg>

            {/* Tabular gear max-speed strip */}
            <div className="mt-2.5 grid grid-cols-2 gap-px overflow-hidden rounded-[4px] border border-[var(--wb-border)] bg-[var(--wb-border)] font-mono text-xs tabular-nums sm:grid-cols-3">
              {g.gearLines.map((line) => (
                <div
                  key={line.gearNumber}
                  className="bg-[var(--wb-surface-subtle)] px-2.5 py-1.5 text-[var(--wb-text)]"
                  data-testid={`shift-maxspeed-${line.gearNumber}`}
                >
                  <strong>{line.gearNumber}速:</strong> {line.maxSpeedKmh.toFixed(1)} km/h
                  {line.upshiftDropLine && (
                    <span className="block text-[var(--wb-text-muted)]">
                      次段 {Math.round(line.upshiftDropLine.landingRpm)} rpm
                    </span>
                  )}
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
