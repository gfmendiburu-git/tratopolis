import { describe, expect, it } from 'vitest';
import { getCityData } from '../src/data';
import { REFERENCE_CANVAS } from '../src/data/palette';
import {
  computeHudLayoutReport,
  computeManagementLayoutReport,
  rectInsideViewport,
  rectsOverlap,
} from '../src/ui/layoutMetrics';

import {
  applyCashEntriesToSnapshot,
  buildPresentationPlan,
} from '../src/ui/presentationSequence';
import {
  applyCommand,
  createInitialGameState,
  rollDie,
  type GameState,
} from '../src/engine';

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

  it('stages roll cash deltas, Salida pass bonus, arrival notices, and Go-to-Jail moves without early spoilers', () => {
    const makeActiveState = (seed = 77): GameState => {
      const s = createInitialGameState(
        [
          { id: 'p1', name: 'Ana', characterId: 'kaykit_knight', isHost: true },
          { id: 'p2', name: 'Luis', characterId: 'kaykit_mage' },
        ],
        { maxPlayers: 2, parkingPotEnabled: true },
        seed,
      );
      return { ...s, phase: 'awaiting_roll', orderRoll: null, currentPlayerIndex: 0 };
    };

    const peekNextSum = (s: GameState): number => {
      const r1 = rollDie(s.rngState);
      const r2 = rollDie(r1.nextState);
      return r1.die + r2.die;
    };

    // 1. Passing Salida (+200 €) AND landing on opponent property (-2 € rent)
    //    must separate +200 € (triggered mid-walk at tile 0) from rent (-2 € / +2 €, deferred to arrival)
    const beforePass = makeActiveState(77);
    const sumPass = peekNextSum(beforePass);
    beforePass.players[0].position = (1 - sumPass + 40) % 40; // Wraps past tile 0 -> lands on tile 1
    beforePass.properties[1].ownerId = 'p2';
    const resPass = applyCommand(beforePass, { type: 'roll_dice', actorId: 'p1' });
    expect(resPass.ok).toBe(true);
    const passPlan = buildPresentationPlan(resPass.state, resPass.newEvents, true);
    expect(passPlan.moves).toHaveLength(1);
    expect(passPlan.moves[0]).toMatchObject({
      fromTile: beforePass.players[0].position,
      toTile: 1,
      backward: false,
      directToJail: false,
    });
    expect(passPlan.passStartCash).toHaveLength(1);
    expect(passPlan.passStartCash[0].amount).toBe(200);
    // Rent (-2 € for p1, +2 € for p2) stays strictly in arrivalCash!
    expect(passPlan.arrivalCash.map((c) => c.amount)).toEqual([-2, 2]);
    expect(passPlan.arrivalNotice?.tone).toBe('loss');
    expect(passPlan.arrivalNotice?.title).toContain('Alquiler');

    // Mid-walk snapshot after crossing Salida updates ONLY p1 by +200 €, NOT p2's +2 € rent!
    const midWalkSnap = applyCashEntriesToSnapshot(beforePass, passPlan.passStartCash);
    expect(midWalkSnap.players[0].cash).toBe(1700);
    expect(midWalkSnap.players[1].cash).toBe(1500);

    // 2. Landing on tile 30 (Ve a la cárcel) produces two sequential moves: walk to 30, then jump 30 -> 10
    const beforeJail = makeActiveState(77);
    const sumJail = peekNextSum(beforeJail);
    beforeJail.players[0].position = 30 - sumJail;
    const resJail = applyCommand(beforeJail, { type: 'roll_dice', actorId: 'p1' });
    expect(resJail.ok).toBe(true);
    const jailPlan = buildPresentationPlan(resJail.state, resJail.newEvents, true);
    expect(jailPlan.moves).toHaveLength(2);
    expect(jailPlan.moves[0]).toMatchObject({
      fromTile: beforeJail.players[0].position,
      toTile: 30,
      directToJail: false,
    });
    expect(jailPlan.moves[1]).toMatchObject({ fromTile: 30, toTile: 10, directToJail: true });
    expect(jailPlan.arrivalNotice?.tone).toBe('jail');

    // 3. Landing on Wealth Tax (tile 38) opens the interactive Tax Minigame without premature deduction
    const beforeTax = makeActiveState(77);
    const sumTax = peekNextSum(beforeTax);
    beforeTax.players[0].position = 38 - sumTax;
    const resTax = applyCommand(beforeTax, { type: 'roll_dice', actorId: 'p1' });
    expect(resTax.ok).toBe(true);
    expect(resTax.state.phase).toBe('tax_choice');
    expect(resTax.state.pendingTaxTile).toBe(38);
    const taxLandingPlan = buildPresentationPlan(resTax.state, resTax.newEvents, true);
    expect(taxLandingPlan.passStartCash).toHaveLength(0);
    expect(taxLandingPlan.arrivalCash).toHaveLength(0);

    // Resolving the Tax Minigame (full tier -> -100 €) emits the exact -100 € cash delta and loss notice
    const resTaxResolved = applyCommand(resTax.state, {
      type: 'choose_tax',
      actorId: 'p1',
      mode: 'minigame',
      tier: 'full',
    });
    expect(resTaxResolved.ok).toBe(true);
    const taxResolvedPlan = buildPresentationPlan(resTaxResolved.state, resTaxResolved.newEvents, false);
    expect(taxResolvedPlan.arrivalCash.map((c) => c.amount)).toEqual([-100]);
    expect(resTaxResolved.newEvents.some((e) => e.type === 'tax_paid' && e.amount === 100)).toBe(true);
  });
});


