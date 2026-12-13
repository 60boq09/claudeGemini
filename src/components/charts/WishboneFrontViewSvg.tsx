import {
  computeWishboneFrontViewGeometry,
  type WishboneCoordInput,
} from '../../core/chartGeometry';

export interface WishboneFrontViewSvgProps {
  title: string;
  coords: WishboneCoordInput;
}

function buildTyrePath(t: {
  leftX: number;
  rightX: number;
  topY: number;
  bottomY: number;
}): string {
  const width = t.rightX - t.leftX;
  const r = Math.max(6, Math.min(10, width * 0.18));
  const bulge = Math.max(2, Math.min(4, width * 0.065));
  const midY = (t.topY + t.bottomY) / 2;
  return [
    `M ${(t.leftX + r).toFixed(1)} ${t.topY.toFixed(1)}`,
    `L ${(t.rightX - r).toFixed(1)} ${t.topY.toFixed(1)}`,
    `Q ${t.rightX.toFixed(1)} ${t.topY.toFixed(1)} ${t.rightX.toFixed(1)} ${(t.topY + r).toFixed(1)}`,
    `Q ${(t.rightX + bulge).toFixed(1)} ${midY.toFixed(1)} ${t.rightX.toFixed(1)} ${(t.bottomY - r).toFixed(1)}`,
    `Q ${t.rightX.toFixed(1)} ${t.bottomY.toFixed(1)} ${(t.rightX - r).toFixed(1)} ${t.bottomY.toFixed(1)}`,
    `L ${(t.leftX + r).toFixed(1)} ${t.bottomY.toFixed(1)}`,
    `Q ${t.leftX.toFixed(1)} ${t.bottomY.toFixed(1)} ${t.leftX.toFixed(1)} ${(t.bottomY - r).toFixed(1)}`,
    `Q ${(t.leftX - bulge).toFixed(1)} ${midY.toFixed(1)} ${t.leftX.toFixed(1)} ${(t.topY + r).toFixed(1)}`,
    `Q ${t.leftX.toFixed(1)} ${t.topY.toFixed(1)} ${(t.leftX + r).toFixed(1)} ${t.topY.toFixed(1)}`,
    'Z',
  ].join(' ');
}

function formatRollCenterLabel(rcMm: number | null, isEstimated: boolean): string {
  if (rcMm === null || !Number.isFinite(rcMm)) return '算出不可';
  const rounded = Math.round(rcMm);
  const suffix = isEstimated ? '（推定）' : '';
  if (rounded < 0) {
    return `地面下 ${Math.abs(rounded)} mm${suffix}`;
  }
  return `地上 ${rounded} mm${suffix}`;
}

export function WishboneFrontViewSvg({ title, coords }: WishboneFrontViewSvgProps) {
  const g = computeWishboneFrontViewGeometry(coords);
  const { tyre } = g;
  const tyrePath = buildTyrePath(tyre);

  const rcLabelValue = formatRollCenterLabel(g.rollCenterHeightMm, g.isEstimatedScale);
  const rcOutOfViewSuffix =
    g.rollCenterOutOfView === 'bottom'
      ? '（図の下）'
      : g.rollCenterOutOfView === 'top'
        ? '（図の上）'
        : '';
  const rcDiagramValue = `${rcLabelValue}${rcOutOfViewSuffix}`;

  // Dynamically lift centerline top if RC is high above chassis, keeping space for label
  const rcTopNeed =
    g.rollCenterClampedY !== null && g.rollCenterOutOfView === null
      ? g.rollCenterClampedY - 12
      : 54;
  const centerlineTopY = Math.max(40, Math.min(54, g.chassisTopY - 18, rcTopNeed));
  const centerlineBottomY =
    g.rollCenterClampedY !== null && g.rollCenterClampedY > g.groundY
      ? Math.min(g.viewHeight - 10, g.rollCenterClampedY + 8)
      : g.groundY + 4;

  // Tread groove length stays cleanly within sidewall rubber above/below the wheel rim
  const topGrooveLen = Math.max(4, Math.min(16, tyre.wheelTopY - tyre.topY - 3));
  const botGrooveLen = Math.max(4, Math.min(16, tyre.bottomY - tyre.wheelBottomY - 3));

  // Off-screen IC banner strictly pinned to dedicated top band (y = 17) so it NEVER collides with tyre/chassis
  const offscreen = g.instantCenterOffscreen;
  const offscreenArrow =
    offscreen?.side === 'left'
      ? '←'
      : offscreen?.side === 'right'
        ? '→'
        : offscreen?.side === 'top'
          ? '↑'
          : '↓';
  const offscreenText = offscreen ? `${offscreenArrow} 瞬間中心（画面外）` : null;

  // Place RC label on bottom-right when rounded RC display is below ground so placement always
  // matches the displayed label (e.g. -0.4 mm rounds to "地上 0 mm" -> bottom-left).
  const roundedRcMm =
    g.rollCenterHeightMm !== null && Number.isFinite(g.rollCenterHeightMm)
      ? Math.round(g.rollCenterHeightMm)
      : null;
  const isRcBelowGround = roundedRcMm !== null && roundedRcMm < 0;
  const rcLabelX = isRcBelowGround ? g.viewWidth - 14 : 14;
  const rcLabelAnchor: 'start' | 'end' = isRcBelowGround ? 'end' : 'start';
  const rcTitleY = isRcBelowGround ? 227 : 224;
  const rcValueY = isRcBelowGround ? 244 : 242;

  // Leader line from "ロールセンター" label to RC marker (never crosses centerline)
  const rcTargetY = g.rollCenterClampedY ?? g.groundY;
  const rcLeaderX1 = isRcBelowGround ? rcLabelX - 102 : 114;
  const rcLeaderY1 = rcTitleY - 5;
  const rcLeaderX2 = isRcBelowGround ? g.centerlineX + 8 : g.centerlineX - 7;
  const rcLeaderY2 = isRcBelowGround ? rcTargetY + 2 : rcTargetY + 6;

  // Keep edge arrow clear of the RC label (and contact-patch label) for long bottom labels
  const rcEstimatedWidthPx = Math.max(108, rcDiagramValue.length * 10.5);
  const rcLabelLeft = isRcBelowGround ? rcLabelX - rcEstimatedWidthPx - 6 : rcLabelX - 4;
  const rcLabelRight = isRcBelowGround ? rcLabelX + 4 : rcLabelX + rcEstimatedWidthPx + 6;
  const rcLabelTop = rcTitleY - 16;

  let offscreenArrowX = offscreen ? Math.max(12, Math.min(g.viewWidth - 12, offscreen.x)) : 0;
  let offscreenArrowY = offscreen ? Math.max(36, Math.min(g.viewHeight - 12, offscreen.y + 4)) : 0;
  if (
    offscreen &&
    offscreenArrowX >= rcLabelLeft &&
    offscreenArrowX <= rcLabelRight &&
    offscreenArrowY >= rcLabelTop
  ) {
    const contactLabelLeft = tyre.centerX - 28;
    const contactLabelRight = tyre.centerX + 28;
    offscreenArrowY = rcLabelTop - 4;
    if (offscreenArrowX >= contactLabelLeft && offscreenArrowX <= contactLabelRight) {
      offscreenArrowX = Math.max(12, contactLabelLeft - 8);
    }
  }

  const icAriaStatus = g.isParallelArms
    ? '上下アーム平行・瞬間中心無限遠'
    : g.instantCenterInView
      ? '瞬間中心は図内'
      : offscreen
        ? `瞬間中心は図の${
            offscreen.side === 'left'
              ? '左外'
              : offscreen.side === 'right'
                ? '右外'
                : offscreen.side === 'top'
                  ? '上外'
                  : '下外'
          }`
        : '瞬間中心算出不可';

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h4 className="text-xs font-bold text-[var(--win-text)]">
          {title}（片輪正面図・ロールセンター作図）
        </h4>
        <div className="flex flex-wrap gap-3 text-xs tabular-nums text-[var(--win-text-secondary)]">
          <span>アッパー角: {g.upperArmAngleDeg.toFixed(1)}°</span>
          <span>ロア角: {g.lowerArmAngleDeg.toFixed(1)}°</span>
          {g.rollCenterHeightMm !== null && (
            <span className="font-bold text-[#B42318]" data-testid="wishbone-rc-height">
              RC: {rcLabelValue}
            </span>
          )}
        </div>
      </div>

      <svg
        viewBox={`0 0 ${g.viewWidth} ${g.viewHeight}`}
        className="h-auto w-full rounded border border-[var(--win-border)] bg-white"
        role="img"
        aria-label={`${title} ダブルウィッシュボーン片輪正面図（${icAriaStatus}、ロールセンター ${rcDiagramValue}）`}
        data-testid="wishbone-front-view-svg"
      >
        {/* 1. 車体（角丸台形） */}
        <polygon
          points={g.chassisPolygonPoints}
          fill="#EFEFEF"
          stroke="#B3B3B3"
          strokeWidth={7}
          strokeLinejoin="round"
        />
        <polygon
          points={g.chassisPolygonPoints}
          fill="#EFEFEF"
          stroke="#EFEFEF"
          strokeWidth={5.4}
          strokeLinejoin="round"
        />
        <text
          x={g.chassisLabelX}
          y={g.chassisLabelY}
          fontSize="14"
          fontWeight="700"
          fill="#222222"
          paintOrder="stroke"
          stroke="#FFFFFF"
          strokeWidth={3.5}
          strokeLinejoin="round"
        >
          車体
        </text>

        {/* 2. 地面 */}
        <line x1={14} y1={g.groundY} x2={366} y2={g.groundY} stroke="#878787" strokeWidth={1.1} />

        {/* 3. 中心線 */}
        <line
          x1={g.centerlineX}
          y1={centerlineTopY}
          x2={g.centerlineX}
          y2={centerlineBottomY}
          stroke="#878787"
          strokeWidth={0.9}
          strokeDasharray="6 4"
        />
        <text
          x={g.centerlineX}
          y={centerlineTopY - 7}
          fontSize="13"
          fill="#555555"
          textAnchor="middle"
          paintOrder="stroke"
          stroke="#FFFFFF"
          strokeWidth={3.5}
          strokeLinejoin="round"
        >
          中心線
        </text>

        {/* 4. タイヤ（ゴム＋上下各3本の縦溝） */}
        <path d={tyrePath} fill="#444444" />
        <g stroke="#878787" strokeWidth={1.1}>
          {tyre.grooveXs.map((gx, i) => (
            <g key={i}>
              <line x1={gx} y1={tyre.topY + 2} x2={gx} y2={tyre.topY + 2 + topGrooveLen} />
              <line x1={gx} y1={tyre.bottomY - 2 - botGrooveLen} x2={gx} y2={tyre.bottomY - 2} />
            </g>
          ))}
        </g>

        {/* 5. ホイール（内側明灰色＋左右リム帯） */}
        <rect
          x={tyre.wheelLeftX}
          y={tyre.wheelTopY}
          width={tyre.wheelRightX - tyre.wheelLeftX}
          height={tyre.wheelBottomY - tyre.wheelTopY}
          rx={2}
          fill="#D1D1D1"
        />
        <rect
          x={tyre.wheelLeftX}
          y={tyre.wheelTopY}
          width={tyre.rimWidth}
          height={tyre.wheelBottomY - tyre.wheelTopY}
          fill="#878787"
        />
        <rect
          x={tyre.wheelRightX - tyre.rimWidth}
          y={tyre.wheelTopY}
          width={tyre.rimWidth}
          height={tyre.wheelBottomY - tyre.wheelTopY}
          fill="#878787"
        />

        {/* 6. アップライト（ボールジョイント実座標を結ぶキングピン角付き台形） */}
        <polygon points={g.uprightPolygonPoints} fill="#5E5E5E" />

        {/* 7. 上下アーム */}
        <line
          x1={g.tyreTop.x}
          y1={g.tyreTop.y}
          x2={g.carTopAvg.x}
          y2={g.carTopAvg.y}
          stroke="#5E5E5E"
          strokeWidth={2.6}
          strokeLinecap="round"
        />
        <line
          x1={g.tyreBottom.x}
          y1={g.tyreBottom.y}
          x2={g.carBottomAvg.x}
          y2={g.carBottomAvg.y}
          stroke="#5E5E5E"
          strokeWidth={2.6}
          strokeLinecap="round"
        />

        {/* 8. 取り付け点（4点・視認性確保の細い白フチ付き） */}
        <g fill="#2C2C2C" stroke="#FFFFFF" strokeWidth={0.8}>
          <circle cx={g.tyreTop.x} cy={g.tyreTop.y} r={3.3} />
          <circle cx={g.tyreBottom.x} cy={g.tyreBottom.y} r={3.3} />
          <circle cx={g.carTopAvg.x} cy={g.carTopAvg.y} r={3.3} />
          <circle cx={g.carBottomAvg.x} cy={g.carBottomAvg.y} r={3.3} />
        </g>

        {/* 9. 作図線（アンバー点線：アーム延長、コーラル実線：IC↔接地点↔RC） */}
        {g.upperExtensionLine && (
          <line
            x1={g.upperExtensionLine.x1}
            y1={g.upperExtensionLine.y1}
            x2={g.upperExtensionLine.x2}
            y2={g.upperExtensionLine.y2}
            stroke="#BA7517"
            strokeWidth={1.1}
            strokeDasharray="4 3"
          />
        )}
        {g.lowerExtensionLine && (
          <line
            x1={g.lowerExtensionLine.x1}
            y1={g.lowerExtensionLine.y1}
            x2={g.lowerExtensionLine.x2}
            y2={g.lowerExtensionLine.y2}
            stroke="#BA7517"
            strokeWidth={1.1}
            strokeDasharray="4 3"
          />
        )}
        {g.contactToIcLine && (
          <line
            x1={g.contactToIcLine.x1}
            y1={g.contactToIcLine.y1}
            x2={g.contactToIcLine.x2}
            y2={g.contactToIcLine.y2}
            stroke="#D85A30"
            strokeWidth={1.4}
          />
        )}

        {/* 瞬間中心の点（画面内にあるとき） */}
        {g.instantCenter && g.instantCenterInView && (
          <circle
            cx={g.instantCenter.x}
            cy={g.instantCenter.y}
            r={3.8}
            fill="#FAEEDA"
            stroke="#854F0B"
            strokeWidth={0.9}
          />
        )}

        {/* 接地点の点 */}
        <circle
          cx={g.contactPatch.x}
          cy={g.contactPatch.y}
          r={3.2}
          fill="#EFEFEF"
          stroke="#5E5E5E"
          strokeWidth={0.9}
        />

        {/* 10. ロールセンター（画面内は赤い二重丸。画面外時はラベル側の「（図の上）／（図の下）」で示す） */}
        {g.rollCenter && g.rollCenterClampedY !== null && g.rollCenterOutOfView === null && (
          <g>
            <circle
              cx={g.centerlineX}
              cy={g.rollCenterClampedY}
              r={7}
              fill="none"
              stroke="#E24B4A"
              strokeWidth={2}
            />
            <circle cx={g.centerlineX} cy={g.rollCenterClampedY} r={2.5} fill="#E24B4A" />
          </g>
        )}

        {/* 11. ラベル（最小 13px・白地コントラスト 4.5:1 以上・白縁取り付き・衝突回避） */}
        {g.instantCenter && g.instantCenterInView && g.instantCenterLabel && (
          <g>
            <text
              x={g.instantCenterLabel.x}
              y={g.instantCenterLabel.y}
              fontSize="13"
              fill="#555555"
              textAnchor={g.instantCenterLabel.anchor}
              paintOrder="stroke"
              stroke="#FFFFFF"
              strokeWidth={3.5}
              strokeLinejoin="round"
            >
              瞬間中心
            </text>
            <line
              x1={g.instantCenterLabel.leaderX1}
              y1={g.instantCenterLabel.leaderY1}
              x2={g.instantCenterLabel.leaderX2}
              y2={g.instantCenterLabel.leaderY2}
              stroke="#878787"
              strokeWidth={0.75}
            />
          </g>
        )}

        {/* 画面外 IC / 平行アーム表示は必ず上端余白帯（y=17）に配置し、タイヤ・車体と重ねない */}
        {!g.isParallelArms && !g.instantCenterInView && offscreen && offscreenText && (
          <g>
            <text
              x={offscreen.side === 'right' ? g.viewWidth - 12 : 12}
              y={17}
              fontSize="13"
              fontWeight="600"
              fill="#8A5000"
              textAnchor={offscreen.side === 'right' ? 'end' : 'start'}
              paintOrder="stroke"
              stroke="#FFFFFF"
              strokeWidth={3.5}
              strokeLinejoin="round"
              data-testid="wishbone-ic-offscreen-label"
            >
              {offscreenText}
            </text>
            <text
              x={offscreenArrowX}
              y={offscreenArrowY}
              fontSize="13"
              fontWeight="700"
              fill="#8A5000"
              textAnchor={
                offscreen.side === 'left'
                  ? 'start'
                  : offscreen.side === 'right'
                    ? 'end'
                    : 'middle'
              }
              paintOrder="stroke"
              stroke="#FFFFFF"
              strokeWidth={3.5}
              strokeLinejoin="round"
              data-testid="wishbone-ic-offscreen-arrow"
            >
              {offscreenArrow}
            </text>
          </g>
        )}

        {g.isParallelArms && (
          <text
            x={12}
            y={17}
            fontSize="13"
            fontWeight="600"
            fill="#8A5000"
            paintOrder="stroke"
            stroke="#FFFFFF"
            strokeWidth={3.5}
            strokeLinejoin="round"
            data-testid="wishbone-parallel-label"
          >
            上下アーム平行（瞬間中心 ∞）
          </text>
        )}

        {/* ロールセンターラベル（地上は左下、地面下は右下へ配置し作図線との重なりを回避） */}
        <g
          data-testid="wishbone-rc-label-group"
          data-rc-placement={isRcBelowGround ? 'bottom-right' : 'bottom-left'}
        >
          <text
            x={rcLabelX}
            y={rcTitleY}
            fontSize="14"
            fontWeight="700"
            fill="#222222"
            textAnchor={rcLabelAnchor}
            paintOrder="stroke"
            stroke="#FFFFFF"
            strokeWidth={3.5}
            strokeLinejoin="round"
          >
            ロールセンター
          </text>
          <text
            x={rcLabelX}
            y={rcValueY}
            fontSize="13"
            fontWeight="700"
            fill="#B42318"
            textAnchor={rcLabelAnchor}
            paintOrder="stroke"
            stroke="#FFFFFF"
            strokeWidth={3.5}
            strokeLinejoin="round"
            data-testid="wishbone-rc-diagram-value"
          >
            {rcDiagramValue}
          </text>
          {g.rollCenter && g.rollCenterClampedY !== null && g.rollCenterOutOfView === null && (
            <line
              x1={rcLeaderX1}
              y1={rcLeaderY1}
              x2={rcLeaderX2}
              y2={rcLeaderY2}
              stroke="#E24B4A"
              strokeWidth={1}
            />
          )}
        </g>

        {/* タイヤ・接地点ラベル */}
        <text
          x={tyre.centerX}
          y={Math.max(34, tyre.topY - 8)}
          fontSize="13"
          fill="#555555"
          textAnchor="middle"
          paintOrder="stroke"
          stroke="#FFFFFF"
          strokeWidth={3.5}
          strokeLinejoin="round"
        >
          タイヤ
        </text>
        <text
          x={tyre.centerX}
          y={g.groundY + 20}
          fontSize="13"
          fill="#555555"
          textAnchor="middle"
          paintOrder="stroke"
          stroke="#FFFFFF"
          strokeWidth={3.5}
          strokeLinejoin="round"
        >
          接地点
        </text>
      </svg>
    </div>
  );
}
