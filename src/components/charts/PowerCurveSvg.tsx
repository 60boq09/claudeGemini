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
    <div className="wb-sheet overflow-hidden">
      <div className="wb-sheet-header flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-bold text-[var(--wb-text)]">トルク＆出力カーブ</h3>
        <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-xs tabular-nums">
          <span className="font-semibold text-[#0f4c81]" data-testid="peak-torque-badge">
            最大トルク:{' '}
            {summary.peakTorqueNm !== null
              ? `${summary.peakTorqueNm.toFixed(1)} Nm @ ${summary.peakTorqueRpm} rpm`
              : '—'}
          </span>
          <span className="font-semibold text-[#c23b22]" data-testid="peak-power-badge">
            最高出力:{' '}
            {summary.peakPowerPs !== null && summary.peakPowerKw !== null
              ? `${summary.peakPowerPs.toFixed(1)} PS (${summary.peakPowerKw.toFixed(1)} kW) @ ${summary.peakPowerRpm} rpm`
              : '—'}
          </span>
        </div>
      </div>

      <div className="p-4">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="wb-chart-canvas h-auto w-full"
          role="img"
          aria-label="エンジン トルクと出力カーブのグラフ"
          data-testid="power-curve-svg"
        >
          {/* Horizontal grid lines */}
          {g.torqueTicks.map((t) => {
            const y = padTop + plotH - (t / g.maxTorque) * plotH;
            return (
              <g key={`tq-${t}`}>
                <line x1={padLeft} y1={y} x2={width - padRight} y2={y} stroke="#e5e9ef" strokeWidth={1} />
                <text x={padLeft - 6} y={y + 3} textAnchor="end" fontSize="10" fill="#0f4c81">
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
                fill="#c23b22"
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
                <line x1={x} y1={padTop} x2={x} y2={height - padBottom} stroke="#eef1f5" strokeWidth={1} />
                <text x={x} y={height - padBottom + 14} textAnchor="middle" fontSize="10" fill="#434a54">
                  {r}
                </text>
              </g>
            );
          })}

          {/* Axis lines */}
          <line x1={padLeft} y1={padTop} x2={padLeft} y2={height - padBottom} stroke="#6e7781" />
          <line
            x1={width - padRight}
            y1={padTop}
            x2={width - padRight}
            y2={height - padBottom}
            stroke="#6e7781"
          />
          <line
            x1={padLeft}
            y1={height - padBottom}
            x2={width - padRight}
            y2={height - padBottom}
            stroke="#6e7781"
          />

          {/* Rev Limiter line */}
          {g.limiterX !== null && (
            <g>
              <line
                x1={g.limiterX}
                y1={padTop}
                x2={g.limiterX}
                y2={height - padBottom}
                stroke="#b45309"
                strokeDasharray="4 3"
                strokeWidth={1.4}
              />
              <text
                x={g.limiterX - 3}
                y={padTop + 11}
                textAnchor="end"
                fontSize="10"
                fontWeight="700"
                fill="#8a4b00"
              >
                LIMITER
              </text>
            </g>
          )}

          {/* Dashed crank-input torque line when drivetrainLossPct is active */}
          {g.crankTorquePath && (
            <path
              d={g.crankTorquePath}
              fill="none"
              stroke="#8c959f"
              strokeDasharray="5 3"
              strokeWidth={1.7}
            />
          )}

          {/* Effective Torque curve */}
          {g.effectiveTorquePath && (
            <path
              d={g.effectiveTorquePath}
              fill="none"
              stroke="#0f4c81"
              strokeWidth={2.4}
              data-testid="power-curve-torque-path"
            />
          )}

          {/* Effective Power curve (PS) */}
          {g.effectivePowerPath && (
            <path
              d={g.effectivePowerPath}
              fill="none"
              stroke="#c23b22"
              strokeWidth={2.4}
              data-testid="power-curve-power-path"
            />
          )}

          {/* Data dots */}
          {g.effectiveTorquePoints.map((pt, idx) => (
            <circle key={idx} cx={pt.x} cy={pt.y} r={2.8} fill="#0f4c81" />
          ))}

          {/* Axis labels */}
          <text x={padLeft} y={12} fontSize="10" fontWeight="700" fill="#0f4c81">
            ● トルク [Nm]
          </text>
          <text x={width - padRight} y={12} textAnchor="end" fontSize="10" fontWeight="700" fill="#c23b22">
            ━ 出力 [PS]
          </text>
          <text x={width / 2} y={height - 6} textAnchor="middle" fontSize="10" fontWeight="600" fill="#434a54">
            エンジン回転数 [rpm]
          </text>
        </svg>

        {drivetrainLossPct !== null && (
          <p className="mt-2 text-xs text-[var(--wb-text-secondary)]">
            実線: 書出（ホイール実効値、−{drivetrainLossPct}% 控除後） ／ 破線: 入力（クランク値）
          </p>
        )}
      </div>
    </div>
  );
}
