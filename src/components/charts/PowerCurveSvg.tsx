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
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-slate-900">トルク＆出力カーブ（リアルタイム描画）</h3>
        <div className="flex flex-wrap gap-2 text-xs">
          <span
            className="rounded bg-indigo-50 px-2 py-0.5 font-semibold text-indigo-800"
            data-testid="peak-torque-badge"
          >
            最大トルク:{' '}
            {summary.peakTorqueNm !== null
              ? `${summary.peakTorqueNm.toFixed(1)} Nm @ ${summary.peakTorqueRpm} rpm`
              : '—'}
          </span>
          <span
            className="rounded bg-rose-50 px-2 py-0.5 font-semibold text-rose-800"
            data-testid="peak-power-badge"
          >
            最高出力:{' '}
            {summary.peakPowerPs !== null && summary.peakPowerKw !== null
              ? `${summary.peakPowerPs.toFixed(1)} PS (${summary.peakPowerKw.toFixed(1)} kW) @ ${summary.peakPowerRpm} rpm`
              : '—'}
          </span>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="mt-2 h-auto w-full"
        role="img"
        aria-label="エンジン トルクと出力カーブのグラフ"
        data-testid="power-curve-svg"
      >
        {/* Horizontal grid lines */}
        {g.torqueTicks.map((t) => {
          const y = padTop + plotH - (t / g.maxTorque) * plotH;
          return (
            <g key={`tq-${t}`}>
              <line x1={padLeft} y1={y} x2={width - padRight} y2={y} stroke="#e2e8f0" strokeWidth={1} />
              <text x={padLeft - 6} y={y + 3} textAnchor="end" fontSize="10" fill="#4f46e5">
                {t}
              </text>
            </g>
          );
        })}

        {/* Right axis Power PS ticks */}
        {g.powerTicks.map((p) => {
          const y = padTop + plotH - (p / g.maxPowerPs) * plotH;
          return (
            <text
              key={`ps-${p}`}
              x={width - padRight + 6}
              y={y + 3}
              textAnchor="start"
              fontSize="10"
              fill="#e11d48"
            >
              {p}
            </text>
          );
        })}

        {/* X axis RPM ticks */}
        {g.rpmTicks.map((r) => {
          const x = padLeft + (r / g.maxRpm) * plotW;
          return (
            <g key={`rpm-${r}`}>
              <line x1={x} y1={padTop} x2={x} y2={height - padBottom} stroke="#f1f5f9" strokeWidth={1} />
              <text x={x} y={height - padBottom + 14} textAnchor="middle" fontSize="10" fill="#475569">
                {r}
              </text>
            </g>
          );
        })}

        {/* Axis lines */}
        <line x1={padLeft} y1={padTop} x2={padLeft} y2={height - padBottom} stroke="#64748b" />
        <line
          x1={width - padRight}
          y1={padTop}
          x2={width - padRight}
          y2={height - padBottom}
          stroke="#64748b"
        />
        <line
          x1={padLeft}
          y1={height - padBottom}
          x2={width - padRight}
          y2={height - padBottom}
          stroke="#64748b"
        />

        {/* Rev Limiter line */}
        {g.limiterX !== null && (
          <g>
            <line
              x1={g.limiterX}
              y1={padTop}
              x2={g.limiterX}
              y2={height - padBottom}
              stroke="#d97706"
              strokeDasharray="4 3"
              strokeWidth={1.5}
            />
            <text
              x={g.limiterX - 3}
              y={padTop + 11}
              textAnchor="end"
              fontSize="10"
              fontWeight="600"
              fill="#b45309"
            >
              LIMITER
            </text>
          </g>
        )}

        {/* Dashed crank-input torque line when drivetrainLossPct is active (§4.3) */}
        {g.crankTorquePath && (
          <path
            d={g.crankTorquePath}
            fill="none"
            stroke="#94a3b8"
            strokeDasharray="5 3"
            strokeWidth={1.8}
          />
        )}

        {/* Effective Torque curve */}
        {g.effectiveTorquePath && (
          <path
            d={g.effectiveTorquePath}
            fill="none"
            stroke="#4f46e5"
            strokeWidth={2.5}
            data-testid="power-curve-torque-path"
          />
        )}

        {/* Effective Power curve (PS) */}
        {g.effectivePowerPath && (
          <path
            d={g.effectivePowerPath}
            fill="none"
            stroke="#e11d48"
            strokeWidth={2.5}
            data-testid="power-curve-power-path"
          />
        )}

        {/* Data dots */}
        {g.effectiveTorquePoints.map((pt, idx) => (
          <circle key={idx} cx={pt.x} cy={pt.y} r={3} fill="#4f46e5" />
        ))}

        {/* Axis labels */}
        <text x={padLeft} y={12} fontSize="10" fontWeight="700" fill="#4f46e5">
          トルク [Nm]
        </text>
        <text x={width - padRight} y={12} textAnchor="end" fontSize="10" fontWeight="700" fill="#e11d48">
          出力 [PS]
        </text>
        <text x={width / 2} y={height - 6} textAnchor="middle" fontSize="10" fontWeight="600" fill="#334155">
          エンジン回転数 [rpm]
        </text>
      </svg>

      {drivetrainLossPct !== null && (
        <p className="mt-1 text-[11px] text-slate-600">
          実線: 書出（ホイール実効値、−{drivetrainLossPct}% 控除後） ／ 破線: 入力（クランク値）
        </p>
      )}
    </div>
  );
}
