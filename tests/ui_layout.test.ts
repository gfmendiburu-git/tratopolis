import { describe, expect, it } from 'vitest';
import { getCityData } from '../src/data';
import { REFERENCE_CANVAS } from '../src/data/palette';
import {
  computeHudLayoutReport,
  computeManagementLayoutReport,
  rectInsideViewport,
  rectsOverlap,
} from '../src/ui/layoutMetrics';

const VIEWPORT_PROFILES = [
  { name: '16:9 standard Android', width: 360, height: 640, insets: { top: 0, right: 0, bottom: 0, left: 0 } },
  { name: '20:9 modern Android + notch', width: 393, height: 873, insets: { top: 44, right: 0, bottom: 24, left: 0 } },
  { name: '21:9 tall Sony/Motorola + cutout', width: 384, height: 896, insets: { top: 52, right: 0, bottom: 28, left: 0 } },
];

describe('Numeric Responsive UI Layout, Safe Areas, Long Names, and Scrollable Management', () => {
  it('keeps HUD header, overview button, balances, and bottom dock overlap-free across 16:9, 20:9, and 21:9 with notches', () => {
    for (const vp of VIEWPORT_PROFILES) {
      for (const playerCount of [2, 3, 4]) {
        const hud = computeHudLayoutReport(vp.width, vp.height, vp.insets, playerCount);

        // Safe-area clearance respected
        expect(hud.headerRect.y).toBeGreaterThanOrEqual(vp.insets.top);
        expect(hud.bottomDockRect.y + hud.bottomDockRect.height).toBeLessThanOrEqual(
          vp.height - vp.insets.bottom,
        );

        // Zero overlaps between HUD sub-regions
        expect(rectsOverlap(hud.cityTitleRect, hud.overviewButtonRect)).toBe(false);
        expect(rectsOverlap(hud.cityTitleRect, hud.balancesRect)).toBe(false);
        expect(rectsOverlap(hud.headerRect, hud.bottomDockRect)).toBe(false);
        expect(rectsOverlap(hud.rollButtonRect, hud.manageButtonRect)).toBe(false);

        // Strictly inside viewport
        expect(rectInsideViewport(hud.headerRect, vp.width, vp.height)).toBe(true);
        expect(rectInsideViewport(hud.bottomDockRect, vp.width, vp.height)).toBe(true);

        // Generous touch target dimensions preserved (96u controls, 144u icon cards)
        expect(hud.controlHeightLogical).toBeCloseTo(REFERENCE_CANVAS.controlHeight, 2);
        expect(hud.iconCardHeightLogical).toBe(REFERENCE_CANVAS.iconCardHeight);
      }
    }
  });

  it('keeps Property Management panel bounded inside viewport while long street lists scroll cleanly with debt banners', () => {
    const tudelaProps = getCityData('tudela')
      .tiles.filter((t) => t.kind === 'property')
      .map((t) => t.name);

    // Confirm long names exist (e.g. Calle Yanguas y Miranda, Estación de la Ribera)
    expect(tudelaProps.some((n) => n.length >= 22)).toBe(true);

    for (const vp of VIEWPORT_PROFILES) {
      for (const hasDebt of [false, true]) {
        const mgmt = computeManagementLayoutReport(vp.width, vp.height, vp.insets, tudelaProps, hasDebt);

        // Panel stays strictly inside safe viewport and never grows offscreen
        expect(rectInsideViewport(mgmt.panelRect, vp.width, vp.height)).toBe(true);
        expect(mgmt.panelRect.y).toBeGreaterThanOrEqual(vp.insets.top);
        expect(mgmt.panelRect.y + mgmt.panelRect.height).toBeLessThanOrEqual(
          vp.height - vp.insets.bottom,
        );

        // Header, summary, and scroll viewport never overlap
        expect(rectsOverlap(mgmt.headerRect, mgmt.summaryRect)).toBe(false);
        expect(rectsOverlap(mgmt.summaryRect, mgmt.scrollViewportRect)).toBe(false);

        // Long property list overflows inside scroll container (not pushing panel bounds!)
        expect(mgmt.needsScroll).toBe(true);
        expect(mgmt.contentTotalHeight).toBeGreaterThan(mgmt.scrollViewportRect.height);

        // Adjacent property cards and two-column action buttons never overlap
        expect(mgmt.buttonPairsOverlap).toBe(false);
        for (let i = 1; i < mgmt.cardRects.length; i++) {
          expect(rectsOverlap(mgmt.cardRects[i - 1], mgmt.cardRects[i])).toBe(false);
        }
      }
    }
  });
});
