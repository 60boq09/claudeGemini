import { computeShiftChartGeometry } from '../../core/chartGeometry';

export interface ShiftChartSvgProps {
  gearRatios: Array<{ gearNumber: number; ratio: number }>;
  finalRatio: number;
  rearTyreRadiusM: number;
  limiterRpm: number;
  minRpm?: number;
}

const GEAR_COLORS = [
  '#4f46e5',
  '#0284c7',
  '#0d9488',
  '#16a34a',
  '#ca8a04',
  '#ea580c',
  '#dc2626',
  '#9333ea',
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
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-slate-900">車速 vs 回転数 シフト線図</h3>
        <span className="text-xs text-slate-600">
          既定リアタイヤ半径: {(rearTyreRadiusM * 1000).toFixed(1)} mm / ファイナル: {finalRatio.toFixed(3)}
        </span>
      </div>

      {g.gearLines.length === 0 ? (
        <p className="mt-3 text-xs text-slate-500">
          有効なギア比・ファイナル比・リアタイヤ半径が揃うとシフト線図が表示されます。
        </p>
      ) : (
        <>
          <svg
            viewBox={`0 0 ${width} ${height}`}
            className="mt-2 h-auto w-full"
            role="img"
            aria-label="各ギアの車速対回転数シフト線図"
            data-testid="shift-chart-svg"
          >
            {/* Horizontal RPM grid */}
            {g.rpmTicks.map((r) => {
              const y = padTop + plotH - (r / g.maxRpm) * plotH;
              return (
                <g key={`srpm-${r}`}>
                  <line x1={padLeft} y1={y} x2={width - padRight} y2={y} stroke="#e2e8f0" />
                  <text x={padLeft - 6} y={y + 3} textAnchor="end" fontSize="10" fill="#475569">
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
                  <line x1={x} y1={padTop} x2={x} y2={height - padBottom} stroke="#f1f5f9" />
                  <text x={x} y={height - padBottom + 14} textAnchor="middle" fontSize="10" fill="#475569">
                    {s}
                  </text>
                </g>
              );
            })}

            {/* Axes */}
            <line x1={padLeft} y1={padTop} x2={padLeft} y2={height - padBottom} stroke="#64748b" />
            <line
              x1={padLeft}
              y1={height - padBottom}
              x2={width - padRight}
              y2={height - padBottom}
              stroke="#64748b"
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
                    strokeWidth={2.4}
                    data-testid={`shift-gear-line-${line.gearNumber}`}
                  />
                  {line.upshiftDropLine && (
                    <line
                      x1={line.upshiftDropLine.x1}
                      y1={line.upshiftDropLine.y1}
                      x2={line.upshiftDropLine.x2}
                      y2={line.upshiftDropLine.y2}
                      stroke="#94a3b8"
                      strokeDasharray="3 3"
                      strokeWidth={1.2}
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

            <text x={padLeft} y={12} fontSize="10" fontWeight="700" fill="#334155">
              回転数 [rpm]
            </text>
            <text x={width / 2} y={height - 6} textAnchor="middle" fontSize="10" fontWeight="600" fill="#334155">
              車速 [km/h]
            </text>
          </svg>

          {/* Compact gear max-speed summary table */}
          <div className="mt-2 flex flex-wrap gap-2 text-[11px]">
            {g.gearLines.map((line) => (
              <span
                key={line.gearNumber}
                className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-slate-700"
                data-testid={`shift-maxspeed-${line.gearNumber}`}
              >
                <strong>{line.gearNumber}速</strong>: {line.maxSpeedKmh.toFixed(1)} km/h
                {line.upshiftDropLine
                  ? ` (次段 ${Math.round(line.upshiftDropLine.landingRpm)} rpm)`
                  : ''}
              </span>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
