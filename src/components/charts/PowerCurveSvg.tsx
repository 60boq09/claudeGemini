import { computePowerCurveGeometry } from '../../core/chartGeometry';
import type { PowerCurveSummary } from '../../core/physics';

export interface PowerCurveSvgProps {
  effectiveRows: Array<{ rpm: number; torqueNm: number }>;
  crankRows?: Array<{ rpm: number; torqueNm: number }> | null;
  limiterRpm?: number | null;
  summary: PowerCurveSummary;
  drivetrainLossPct: number | null;
}

export function PowerCurveSvg({
  effectiveRows,
  crankRows,
  limiterRpm,
  summary,
  drivetrainLossPct,
}: PowerCurveSvgProps) {
  const g = computePowerCurveGeometry({
    effectiveRows,
    crankRows,
    limiterRpm,
  });
  const { width, height, padLeft, padRight, padTop, padBottom } = g.bounds;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  return (
    <div className="win-card p-4">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-bold text-[var(--win-text)]">トルク・出力カーブ</h3>
        <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs tabular-nums">
          <span className="font-bold text-[#0067c0]" data-testid="peak-torque-badge">
            最大トルク:{' '}
            {summary.peakTorqueNm !== null
              ? `${summary.peakTorqueNm.toFixed(1)} Nm @ ${summary.peakTorqueRpm} rpm`
              : '—'}
          </span>
          <span className="font-bold text-[#c42b1c]" data-testid="peak-power-badge">
            最高出力:{' '}
            {summary.peakPowerPs !== null && summary.peakPowerKw !== null
              ? `${summary.peakPowerPs.toFixed(1)} PS (${summary.peakPowerKw.toFixed(1)} kW) @ ${summary.peakPowerRpm} rpm`
              : '—'}
          </span>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-auto w-full"
        role="img"
        aria-label="エンジン トルクと出力カーブのグラフ"
        data-testid="power-curve-svg"
      >
        {g.torqueTicks.map((t) => {
          const y = padTop + plotH - (t / g.maxTorque) * plotH;
          return (
            <g key={`tq-${t}`}>
              <line x1={padLeft} y1={y} x2={width - padRight} y2={y} stroke="#ebebeb" strokeWidth={1} />
              <text x={padLeft - 6} y={y + 3} textAnchor="end" fontSize="10" fill="#0067c0">
                {t}
              </text>
            </g>
          );
        })}

        {g.powerTicks.map((p) => {
          const y = padTop + plotH - (p / g.maxPowerPs) * plotH;
          return (
            <text
              key={`ps-${p}`}
              x={width - padRight + 6}
              y={y + 3}
              textAnchor="start"
              fontSize="10"
              fill="#c42b1c"
            >
              {p}
            </text>
          );
        })}

        {g.rpmTicks.map((r) => {
          const x = padLeft + (r / g.maxRpm) * plotW;
          return (
            <g key={`rpm-${r}`}>
              <line x1={x} y1={padTop} x2={x} y2={height - padBottom} stroke="#f0f0f0" strokeWidth={1} />
              <text x={x} y={height - padBottom + 14} textAnchor="middle" fontSize="10" fill="#404040">
                {r}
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

        {g.limiterX !== null && (
          <g>
            <line
              x1={g.limiterX}
              y1={padTop}
              x2={g.limiterX}
              y2={height - padBottom}
              stroke="#8a5000"
              strokeDasharray="4 3"
              strokeWidth={1.4}
            />
            <text
              x={g.limiterX - 3}
              y={padTop + 11}
              textAnchor="end"
              fontSize="10"
              fontWeight="700"
              fill="#8a5000"
            >
              レブリミット
            </text>
          </g>
        )}

        {g.crankTorquePath && (
          <path
            d={g.crankTorquePath}
            fill="none"
            stroke="#8a8a8a"
            strokeDasharray="5 3"
            strokeWidth={1.7}
          />
        )}

        {g.effectiveTorquePath && (
          <path
            d={g.effectiveTorquePath}
            fill="none"
            stroke="#0067c0"
            strokeWidth={2.3}
            data-testid="power-curve-torque-path"
          />
        )}

        {g.effectivePowerPath && (
          <path
            d={g.effectivePowerPath}
            fill="none"
            stroke="#c42b1c"
            strokeWidth={2.3}
            data-testid="power-curve-power-path"
          />
        )}

        {g.effectiveTorquePoints.map((pt, idx) => (
          <circle key={idx} cx={pt.x} cy={pt.y} r={2.6} fill="#0067c0" />
        ))}

        <text x={padLeft} y={12} fontSize="10" fontWeight="700" fill="#0067c0">
          ● トルク [Nm]
        </text>
        <text x={width - padRight} y={12} textAnchor="end" fontSize="10" fontWeight="700" fill="#c42b1c">
          ━ 出力 [PS]
        </text>
        <text x={width / 2} y={height - 6} textAnchor="middle" fontSize="10" fontWeight="600" fill="#404040">
          エンジン回転数 [rpm]
        </text>
      </svg>

      {drivetrainLossPct !== null && (
        <p className="mt-2 text-xs text-[var(--win-text-secondary)]">
          実線: 書出（ホイール実効値、−{drivetrainLossPct}% 控除後） ／ 破線: 入力（クランク値）
        </p>
      )}
    </div>
  );
}
