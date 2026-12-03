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
    <div className="space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h4 className="text-xs font-bold text-[var(--wb-text)]">
          {title}（2D フロントビュー X-Y 投影）
        </h4>
        <div className="flex gap-3 font-mono text-xs tabular-nums text-[var(--wb-text-secondary)]">
          <span>アッパー角: {g.upperArmAngleDeg.toFixed(1)}°</span>
          <span>ロア角: {g.lowerArmAngleDeg.toFixed(1)}°</span>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${g.viewWidth} ${g.viewHeight}`}
        className="wb-chart-canvas h-auto w-full"
        role="img"
        aria-label={`${title} ダブルウィッシュボーン 2D 投影図`}
        data-testid="wishbone-front-view-svg"
      >
        {/* Horizontal datum axis */}
        <line
          x1={16}
          y1={g.viewHeight / 2}
          x2={g.viewWidth - 16}
          y2={g.viewHeight / 2}
          stroke="#d0d7de"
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
              stroke="#8c959f"
              strokeDasharray="4 3"
              strokeWidth={1}
            />
            <line
              x1={g.tyreBottom.x}
              y1={g.tyreBottom.y}
              x2={g.instantCenter.x}
              y2={g.instantCenter.y}
              stroke="#8c959f"
              strokeDasharray="4 3"
              strokeWidth={1}
            />
            <circle cx={g.instantCenter.x} cy={g.instantCenter.y} r={3.5} fill="#b45309" />
          </>
        )}

        {/* Upright link */}
        <line
          x1={g.tyreTop.x}
          y1={g.tyreTop.y}
          x2={g.tyreBottom.x}
          y2={g.tyreBottom.y}
          stroke="#1f2328"
          strokeWidth={3.5}
        />

        {/* Upper Wishbone */}
        <line
          x1={g.carTopAvg.x}
          y1={g.carTopAvg.y}
          x2={g.tyreTop.x}
          y2={g.tyreTop.y}
          stroke="#0f4c81"
          strokeWidth={2.4}
        />

        {/* Lower Wishbone */}
        <line
          x1={g.carBottomAvg.x}
          y1={g.carBottomAvg.y}
          x2={g.tyreBottom.x}
          y2={g.tyreBottom.y}
          stroke="#0f766e"
          strokeWidth={2.4}
        />

        {/* Steer / Tie Rod */}
        {g.carSteer && g.tyreSteer && (
          <line
            x1={g.carSteer.x}
            y1={g.carSteer.y}
            x2={g.tyreSteer.x}
            y2={g.tyreSteer.y}
            stroke="#b45309"
            strokeDasharray="5 2"
            strokeWidth={2}
          />
        )}

        {/* Pivot Joints */}
        <circle cx={g.carTopAvg.x} cy={g.carTopAvg.y} r={4} fill="#0f4c81" />
        <circle cx={g.tyreTop.x} cy={g.tyreTop.y} r={4} fill="#0f4c81" />
        <circle cx={g.carBottomAvg.x} cy={g.carBottomAvg.y} r={4} fill="#0f766e" />
        <circle cx={g.tyreBottom.x} cy={g.tyreBottom.y} r={4} fill="#0f766e" />

        {/* Legend with distinct line styles + labels (CUD safe) */}
        <text x={14} y={16} fontSize="10" fill="#0f4c81" fontWeight="600">
          ━ アッパーアーム
        </text>
        <text x={112} y={16} fontSize="10" fill="#0f766e" fontWeight="600">
          ━ ロアアーム
        </text>
        <text x={194} y={16} fontSize="10" fill="#b45309" fontWeight="600">
          ┅ タイロッド
        </text>
      </svg>
    </div>
  );
}
