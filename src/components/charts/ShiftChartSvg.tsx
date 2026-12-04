import { computeShiftChartGeometry } from '../../core/chartGeometry';

export interface ShiftChartSvgProps {
  gearRatios: Array<{ gearNumber: number; ratio: number }>;
  finalRatio: number;
  rearTyreRadiusM: number;
  limiterRpm: number;
  minRpm?: number;
}

const GEAR_COLORS = [
  '#0067c0',
  '#0f7b0f',
  '#8a5000',
  '#c42b1c',
  '#404040',
  '#005a9e',
  '#7c2d12',
  '#595959',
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
    <div className="win-card p-4">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-bold text-[var(--win-text)]">車速と回転数（シフト線図）</h3>
        <span className="text-xs tabular-nums text-[var(--win-text-secondary)]">
          リア半径 {(rearTyreRadiusM * 1000).toFixed(1)} mm ／ ファイナル {finalRatio.toFixed(3)}
        </span>
      </div>

      {g.gearLines.length === 0 ? (
        <p className="text-xs text-[var(--win-text-secondary)]">
          有効なギア比・ファイナル比・リアタイヤ半径が揃うとシフト線図が表示されます。
        </p>
      ) : (
        <>
          <svg
            viewBox={`0 0 ${width} ${height}`}
            className="h-auto w-full"
            role="img"
            aria-label="各ギアの車速対回転数シフト線図"
            data-testid="shift-chart-svg"
          >
            {g.rpmTicks.map((r) => {
              const y = padTop + plotH - (r / g.maxRpm) * plotH;
              return (
                <g key={`srpm-${r}`}>
                  <line x1={padLeft} y1={y} x2={width - padRight} y2={y} stroke="#ebebeb" />
                  <text x={padLeft - 6} y={y + 3} textAnchor="end" fontSize="10" fill="#404040">
                    {r}
                  </text>
                </g>
              );
            })}

            {g.speedTicks.map((s) => {
              const x = padLeft + (s / g.maxSpeedKmh) * plotW;
              return (
                <g key={`spd-${s}`}>
                  <line x1={x} y1={padTop} x2={x} y2={height - padBottom} stroke="#f0f0f0" />
                  <text x={x} y={height - padBottom + 14} textAnchor="middle" fontSize="10" fill="#404040">
                    {s}
                  </text>
                </g>
              );
            })}

            <rect
              x={padLeft}
              y={padTop}
              width={plotW}
              height={plotH}
              fill="none"
              stroke="#8a8a8a"
              strokeWidth={1}
            />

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
                      stroke="#8a8a8a"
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

            <text x={padLeft} y={12} fontSize="10" fontWeight="700" fill="#404040">
              回転数 [rpm]
            </text>
            <text x={width / 2} y={height - 6} textAnchor="middle" fontSize="10" fontWeight="600" fill="#404040">
              車速 [km/h]
            </text>
          </svg>

          <div className="mt-3 grid grid-cols-2 gap-2 border-t border-[var(--win-divider)] pt-3 text-xs tabular-nums sm:grid-cols-3">
            {g.gearLines.map((line) => (
              <div
                key={line.gearNumber}
                className="text-[var(--win-text)]"
                data-testid={`shift-maxspeed-${line.gearNumber}`}
              >
                <strong>{line.gearNumber}速:</strong> {line.maxSpeedKmh.toFixed(1)} km/h
                {line.upshiftDropLine && (
                  <span className="block text-[var(--win-text-secondary)]">
                    次段 {Math.round(line.upshiftDropLine.landingRpm)} rpm
                  </span>
                )}
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
