import {
  computeWishboneFrontViewGeometry,
  type WishboneCoordInput,
} from '../../core/chartGeometry';

export interface WishboneFrontViewSvgProps {
  title: string;
  coords: WishboneCoordInput;
}

export function WishboneFrontViewSvg({ title, coords }: WishboneFrontViewSvgProps) {
  const g = computeWishboneFrontViewGeometry(coords);

  return (
    <div className="rounded-lg border border-slate-200 bg-white p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-xs font-bold text-slate-900">{title}（2D フロントビュー X-Y 投影）</h4>
        <div className="flex gap-2 text-[11px] text-slate-600">
          <span>アッパー角: {g.upperArmAngleDeg.toFixed(1)}°</span>
          <span>ロア角: {g.lowerArmAngleDeg.toFixed(1)}°</span>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${g.viewWidth} ${g.viewHeight}`}
        className="mt-2 h-auto w-full rounded bg-slate-50"
        role="img"
        aria-label={`${title} ダブルウィッシュボーン 2D 投影図`}
        data-testid="wishbone-front-view-svg"
      >
        {/* Reference axis guides */}
        <line
          x1={16}
          y1={g.viewHeight / 2}
          x2={g.viewWidth - 16}
          y2={g.viewHeight / 2}
          stroke="#cbd5e1"
          strokeDasharray="3 3"
          strokeWidth={1}
        />

        {/* Instant center extension lines */}
        {g.instantCenter && (
          <>
            <line
              x1={g.tyreTop.x}
              y1={g.tyreTop.y}
              x2={g.instantCenter.x}
              y2={g.instantCenter.y}
              stroke="#94a3b8"
              strokeDasharray="4 3"
              strokeWidth={1}
            />
            <line
              x1={g.tyreBottom.x}
              y1={g.tyreBottom.y}
              x2={g.instantCenter.x}
              y2={g.instantCenter.y}
              stroke="#94a3b8"
              strokeDasharray="4 3"
              strokeWidth={1}
            />
            <circle cx={g.instantCenter.x} cy={g.instantCenter.y} r={3.5} fill="#f59e0b" />
          </>
        )}

        {/* Upright link */}
        <line
          x1={g.tyreTop.x}
          y1={g.tyreTop.y}
          x2={g.tyreBottom.x}
          y2={g.tyreBottom.y}
          stroke="#0f172a"
          strokeWidth={3.5}
        />

        {/* Upper Wishbone */}
        <line
          x1={g.carTopAvg.x}
          y1={g.carTopAvg.y}
          x2={g.tyreTop.x}
          y2={g.tyreTop.y}
          stroke="#4f46e5"
          strokeWidth={2.5}
        />

        {/* Lower Wishbone */}
        <line
          x1={g.carBottomAvg.x}
          y1={g.carBottomAvg.y}
          x2={g.tyreBottom.x}
          y2={g.tyreBottom.y}
          stroke="#0284c7"
          strokeWidth={2.5}
        />

        {/* Steer / Tie Rod */}
        {g.carSteer && g.tyreSteer && (
          <line
            x1={g.carSteer.x}
            y1={g.carSteer.y}
            x2={g.tyreSteer.x}
            y2={g.tyreSteer.y}
            stroke="#10b981"
            strokeDasharray="5 2"
            strokeWidth={2}
          />
        )}

        {/* Pivot Dots */}
        <circle cx={g.carTopAvg.x} cy={g.carTopAvg.y} r={4.5} fill="#4f46e5" />
        <circle cx={g.tyreTop.x} cy={g.tyreTop.y} r={4.5} fill="#4f46e5" />
        <circle cx={g.carBottomAvg.x} cy={g.carBottomAvg.y} r={4.5} fill="#0284c7" />
        <circle cx={g.tyreBottom.x} cy={g.tyreBottom.y} r={4.5} fill="#0284c7" />

        {/* Legend labels */}
        <text x={14} y={16} fontSize="10" fill="#4f46e5" fontWeight="600">
          ■ アッパーアーム
        </text>
        <text x={108} y={16} fontSize="10" fill="#0284c7" fontWeight="600">
          ■ ロアアーム
        </text>
        <text x={186} y={16} fontSize="10" fill="#059669" fontWeight="600">
          -- タイロッド
        </text>
      </svg>
    </div>
  );
}
