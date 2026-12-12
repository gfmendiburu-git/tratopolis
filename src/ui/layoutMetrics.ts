import { REFERENCE_CANVAS } from '../data/palette';
import { computeViewportMetrics, type SafeAreaInsets } from '../platform/display';

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function rectsOverlap(a: Rect, b: Rect, tolerance = 0.5): boolean {
  return !(
    a.x + a.width <= b.x + tolerance ||
    b.x + b.width <= a.x + tolerance ||
    a.y + a.height <= b.y + tolerance ||
    b.y + b.height <= a.y + tolerance
  );
}

export function rectInsideViewport(r: Rect, width: number, height: number): boolean {
  return r.x >= -0.5 && r.y >= -0.5 && r.x + r.width <= width + 0.5 && r.y + r.height <= height + 0.5;
}

export interface HudLayoutReport {
  viewport: { width: number; height: number; aspectRatio: number };
  headerRect: Rect;
  cityTitleRect: Rect;
  overviewButtonRect: Rect;
  balancesRect: Rect;
  bottomDockRect: Rect;
  rollButtonRect: Rect;
  manageButtonRect: Rect;
  controlHeightLogical: number;
  iconCardHeightLogical: number;
}

/**
 * Deterministic numeric geometry calculator mirroring the CSS flex/grid layout rules
 * so automated tests can verify zero overlaps, safe-area clearances, and touch heights
 * across 16:9, 20:9, 21:9, and simulated Android notches.
 */
export function computeHudLayoutReport(
  widthPx: number,
  heightPx: number,
  safeInsets: SafeAreaInsets,
  playerCount: number,
): HudLayoutReport {
  const m = computeViewportMetrics(widthPx, heightPx, safeInsets);
  const u = m.unitPx;
  const padX = 24 * u;
  const topY = m.safeInsetsPx.top + 14 * u;
  const innerW = widthPx - padX * 2 - m.safeInsetsPx.left - m.safeInsetsPx.right;

  const topRowH = 74 * u;
  const overviewSize = 72 * u;
  const balancesRows = Math.ceil(playerCount / 2);
  const balancesH = balancesRows * 52 * u + Math.max(0, balancesRows - 1) * 10 * u;
  const headerGap = 12 * u;
  const headerH = topRowH + headerGap + balancesH + 24 * u;

  const headerRect: Rect = {
    x: padX + m.safeInsetsPx.left,
    y: topY,
    width: innerW,
    height: headerH,
  };

  const overviewButtonRect: Rect = {
    x: headerRect.x + headerRect.width - 14 * u - overviewSize,
    y: topY + 12 * u,
    width: overviewSize,
    height: overviewSize,
  };

  const cityTitleRect: Rect = {
    x: headerRect.x + 14 * u,
    y: topY + 12 * u,
    width: overviewButtonRect.x - (headerRect.x + 14 * u) - 12 * u,
    height: topRowH,
  };

  const balancesRect: Rect = {
    x: headerRect.x + 14 * u,
    y: cityTitleRect.y + cityTitleRect.height + headerGap,
    width: headerRect.width - 28 * u,
    height: balancesH,
  };

  const dockH = REFERENCE_CANVAS.controlHeight * u;
  const bottomY = heightPx - m.safeInsetsPx.bottom - 24 * u - dockH;
  const bottomDockRect: Rect = {
    x: padX + m.safeInsetsPx.left,
    y: bottomY,
    width: innerW,
    height: dockH,
  };

  const gap = 16 * u;
  const manageW = Math.min(220 * u, innerW * 0.34);
  const rollW = innerW - manageW - gap;

  const rollButtonRect: Rect = {
    x: bottomDockRect.x,
    y: bottomY,
    width: rollW,
    height: dockH,
  };

  const manageButtonRect: Rect = {
    x: rollButtonRect.x + rollW + gap,
    y: bottomY,
    width: manageW,
    height: dockH,
  };

  return {
    viewport: { width: widthPx, height: heightPx, aspectRatio: m.aspectRatio },
    headerRect,
    cityTitleRect,
    overviewButtonRect,
    balancesRect,
    bottomDockRect,
    rollButtonRect,
    manageButtonRect,
    controlHeightLogical: dockH / u,
    iconCardHeightLogical: REFERENCE_CANVAS.iconCardHeight,
  };
}

export interface ManagementLayoutReport {
  panelRect: Rect;
  headerRect: Rect;
  summaryRect: Rect;
  scrollViewportRect: Rect;
  contentTotalHeight: number;
  needsScroll: boolean;
  cardRects: Rect[];
  buttonPairsOverlap: boolean;
}

export function computeManagementLayoutReport(
  widthPx: number,
  heightPx: number,
  safeInsets: SafeAreaInsets,
  propertyNames: string[],
  hasDebt: boolean,
): ManagementLayoutReport {
  const m = computeViewportMetrics(widthPx, heightPx, safeInsets);
  const u = m.unitPx;

  const marginX = 20 * u;
  const panelTop = m.safeInsetsPx.top + 18 * u;
  const panelBottom = m.safeInsetsPx.bottom + 18 * u;
  const panelRect: Rect = {
    x: marginX + m.safeInsetsPx.left,
    y: panelTop,
    width: widthPx - marginX * 2 - m.safeInsetsPx.left - m.safeInsetsPx.right,
    height: heightPx - panelTop - panelBottom,
  };

  const headerH = 92 * u;
  const headerRect: Rect = {
    x: panelRect.x,
    y: panelRect.y,
    width: panelRect.width,
    height: headerH,
  };

  const summaryH = (hasDebt ? 148 : 88) * u;
  const summaryRect: Rect = {
    x: panelRect.x + 20 * u,
    y: headerRect.y + headerRect.height + 12 * u,
    width: panelRect.width - 40 * u,
    height: summaryH,
  };

  const scrollY = summaryRect.y + summaryRect.height + 14 * u;
  const scrollViewportRect: Rect = {
    x: panelRect.x + 20 * u,
    y: scrollY,
    width: panelRect.width - 40 * u,
    height: Math.max(120 * u, panelRect.y + panelRect.height - scrollY - 20 * u),
  };

  const cardRects: Rect[] = [];
  let cursorY = 0;
  let buttonPairsOverlap = false;
  const innerCardPad = 18 * u;
  const cardW = scrollViewportRect.width;

  for (const name of propertyNames) {
    const titleLines = name.length > 20 ? 2 : 1;
    const cardH = (16 + 34 * titleLines + 44 + 86 + 24) * u;
    cardRects.push({
      x: scrollViewportRect.x,
      y: cursorY,
      width: cardW,
      height: cardH,
    });

    // Check 2-column action buttons inside card
    const btnGap = 12 * u;
    const btnW = (cardW - innerCardPad * 2 - btnGap) / 2;
    const leftBtn: Rect = { x: innerCardPad, y: cardH - 96 * u, width: btnW, height: 82 * u };
    const rightBtn: Rect = {
      x: innerCardPad + btnW + btnGap,
      y: cardH - 96 * u,
      width: btnW,
      height: 82 * u,
    };
    if (rectsOverlap(leftBtn, rightBtn)) {
      buttonPairsOverlap = true;
    }

    cursorY += cardH + 16 * u;
  }

  return {
    panelRect,
    headerRect,
    summaryRect,
    scrollViewportRect,
    contentTotalHeight: cursorY,
    needsScroll: cursorY > scrollViewportRect.height,
    cardRects,
    buttonPairsOverlap,
  };
}
