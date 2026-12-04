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
        <h4 className="text-xs font-bold text-[var(--win-text)]">
          {title}（2D X-Y 投影）
        </h4>
        <div className="flex gap-3 text-xs tabular-nums text-[var(--win-text-secondary)]">
          <span>アッパー角: {g.upperArmAngleDeg.toFixed(1)}°</span>
          <span>ロア角: {g.lowerArmAngleDeg.toFixed(1)}°</span>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${g.viewWidth} ${g.viewHeight}`}
        className="h-auto w-full rounded border border-[var(--win-border)] bg-[var(--win-surface)]"
        role="img"
        aria-label={`${title} ダブルウィッシュボーン 2D 投影図`}
        data-testid="wishbone-front-view-svg"
      >
        <line
          x1={16}
          y1={g.viewHeight / 2}
          x2={g.viewWidth - 16}
          y2={g.viewHeight / 2}
          stroke="#d9d9d9"
          strokeDasharray="3 3"
          strokeWidth={1}
        />

        {g.instantCenter && (
          <>
            <line
              x1={g.tyreTop.x}
              y1={g.tyreTop.y}
              x2={g.instantCenter.x}
              y2={g.instantCenter.y}
              stroke="#8a8a8a"
              strokeDasharray="4 3"
              strokeWidth={1}
            />
            <line
              x1={g.tyreBottom.x}
              y1={g.tyreBottom.y}
              x2={g.instantCenter.x}
              y2={g.instantCenter.y}
              stroke="#8a8a8a"
              strokeDasharray="4 3"
              strokeWidth={1}
            />
            <circle cx={g.instantCenter.x} cy={g.instantCenter.y} r={3.5} fill="#8a5000" />
          </>
        )}

        <line
          x1={g.tyreTop.x}
          y1={g.tyreTop.y}
          x2={g.tyreBottom.x}
          y2={g.tyreBottom.y}
          stroke="#1a1a1a"
          strokeWidth={3.5}
        />

        <line
          x1={g.carTopAvg.x}
          y1={g.carTopAvg.y}
          x2={g.tyreTop.x}
          y2={g.tyreTop.y}
          stroke="#0067c0"
          strokeWidth={2.4}
        />

        <line
          x1={g.carBottomAvg.x}
          y1={g.carBottomAvg.y}
          x2={g.tyreBottom.x}
          y2={g.tyreBottom.y}
          stroke="#0f7b0f"
          strokeWidth={2.4}
        />

        {g.carSteer && g.tyreSteer && (
          <line
            x1={g.carSteer.x}
            y1={g.carSteer.y}
            x2={g.tyreSteer.x}
            y2={g.tyreSteer.y}
            stroke="#8a5000"
            strokeDasharray="5 2"
            strokeWidth={2}
          />
        )}

        <circle cx={g.carTopAvg.x} cy={g.carTopAvg.y} r={4} fill="#0067c0" />
        <circle cx={g.tyreTop.x} cy={g.tyreTop.y} r={4} fill="#0067c0" />
        <circle cx={g.carBottomAvg.x} cy={g.carBottomAvg.y} r={4} fill="#0f7b0f" />
        <circle cx={g.tyreBottom.x} cy={g.tyreBottom.y} r={4} fill="#0f7b0f" />

        <text x={14} y={16} fontSize="10" fill="#0067c0" fontWeight="700">
          ━ アッパーアーム
        </text>
        <text x={112} y={16} fontSize="10" fill="#0f7b0f" fontWeight="700">
          ━ ロアアーム
        </text>
        <text x={194} y={16} fontSize="10" fill="#8a5000" fontWeight="700">
          ┅ タイロッド
        </text>
      </svg>
    </div>
  );
}
