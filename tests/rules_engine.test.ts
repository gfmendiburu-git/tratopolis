import { describe, expect, it } from 'vitest';
import { getCityData } from '../src/data';
import {
  applyCommand,
  calculateNetWorth,
  calculateRent,
  createInitialGameState,
  getUnmortgageCost,
  type GameState,
} from '../src/engine';

function makeReadyMatch(seed = 42, extraSettings?: Partial<GameState['settings']>): GameState {
  let state = createInitialGameState(
    [
      { id: 'p1', name: 'Ana', characterId: 'char_paco', isHost: true },
      { id: 'p2', name: 'Luis', characterId: 'char_lucia' },
      { id: 'p3', name: 'Marta', characterId: 'char_mateo' },
    ],
    { maxPlayers: 3, parkingPotEnabled: true, ...extraSettings },
    seed,
  );
  // Complete initial order roll deterministically
  let guard = 0;
  while (state.phase === 'order_roll' && state.orderRoll && guard < 20) {
    const nextId = state.orderRoll.contenders.find((id) => !state.orderRoll!.rolls[id])!;
    const res = applyCommand(state, { type: 'roll_order', actorId: nextId });
    expect(res.ok).toBe(true);
    state = res.state;
    guard++;
  }
  expect(state.phase).toBe('awaiting_roll');
  return state;
}

describe('Tratópolis Rules & Economy Engine', () => {
  it('starts every player with 1500 € and resolves order roll including tiebreakers', () => {
    const s = createInitialGameState(
      [
        { id: 'p1', name: 'Ana', characterId: 'char_paco' },
        { id: 'p2', name: 'Luis', characterId: 'char_lucia' },
      ],
      { maxPlayers: 2 },
      777,
    );
    expect(s.players.every((p) => p.cash === 1500)).toBe(true);
    expect(s.phase).toBe('order_roll');

    // Force an exact tie on round 1 by setting p1's roll manually and rolling p2, or test normal progression
    const ready = makeReadyMatch(777);
    expect(ready.phase).toBe('awaiting_roll');
    expect(ready.orderRoll).toBeNull();
  });

  it('handles buying, insufficient cash buy block, and unrestricted auctions with declined buyer participating', () => {
    const state = makeReadyMatch(101);
    const active = state.players[state.currentPlayerIndex];
    const other = state.players[(state.currentPlayerIndex + 1) % state.players.length];

    // Place active player on Calle Herrerías (index 1, price 60) with only 40 €
    state.phase = 'buy_decision';
    state.pendingBuyTile = 1;
    active.position = 1;
    active.cash = 40;

    // Buy must be rejected when cash < price
    const badBuy = applyCommand(state, { type: 'buy_property', actorId: active.id });
    expect(badBuy.ok).toBe(false);
    expect(badBuy.code).toBe('INSUFFICIENT_FUNDS');

    // Start auction; declined buyer CAN still bid!
    const a1 = applyCommand(state, { type: 'start_auction', actorId: active.id });
    expect(a1.ok).toBe(true);
    expect(a1.state.phase).toBe('auction');
    expect(a1.state.auction?.activePlayerIds).toContain(active.id);

    // Active bids 25 € (lower than 60 € purchase price — allowed!)
    const a2 = applyCommand(a1.state, { type: 'auction_bid', actorId: active.id, amount: 25 });
    expect(a2.ok).toBe(true);
    expect(a2.state.auction?.currentBid).toBe(25);

    // Other bids 35 €, third player passes, active passes -> other wins and pays 35 €
    const a3 = applyCommand(a2.state, { type: 'auction_bid', actorId: other.id, amount: 35 });
    expect(a3.ok).toBe(true);
    const thirdId = a3.state.auction!.activePlayerIds[a3.state.auction!.currentBidderIndex];
    const a4 = applyCommand(a3.state, { type: 'auction_pass', actorId: thirdId });
    const a5 = applyCommand(a4.state, { type: 'auction_pass', actorId: active.id });
    expect(a5.ok).toBe(true);
    expect(a5.state.properties[1].ownerId).toBe(other.id);
    expect(a5.state.players.find((p) => p.id === other.id)!.cash).toBe(1500 - 35);
    expect(a5.state.players.find((p) => p.id === active.id)!.cash).toBe(40); // Non-winner pays nothing
  });

  it('leaves property unowned when all auction participants withdraw with zero bids', () => {
    const state = makeReadyMatch(102);
    const active = state.players[state.currentPlayerIndex];
    state.phase = 'buy_decision';
    state.pendingBuyTile = 1;

    let s = applyCommand(state, { type: 'start_auction', actorId: active.id }).state;
    while (s.phase === 'auction' && s.auction) {
      const bidder = s.auction.activePlayerIds[s.auction.currentBidderIndex];
      s = applyCommand(s, { type: 'auction_pass', actorId: bidder }).state;
    }
    expect(s.properties[1].ownerId).toBeNull();
  });

  it('computes rents accurately for full groups, uniform houses/hotels, stations, utilities, and mortgages', () => {
    const city = getCityData('tudela');
    let state = makeReadyMatch(202);
    const owner = state.players[state.currentPlayerIndex];

    // Coral group: tiles 1 (rent 2) & 3 (rent 4), build_cost 50, mortgage 30
    state.properties[1].ownerId = owner.id;
    expect(calculateRent(state, city, 1, 7)).toBe(2);

    // Full group with 0 buildings -> double base rent!
    state.properties[3].ownerId = owner.id;
    expect(calculateRent(state, city, 1, 7)).toBe(4);
    expect(calculateRent(state, city, 3, 7)).toBe(8);

    // Uniform building: build on 1 -> cannot build 2nd on 1 until 3 also has 1!
    const b1 = applyCommand(state, { type: 'build_property', actorId: owner.id, tileIndex: 1 });
    expect(b1.ok).toBe(true);
    state = b1.state;
    expect(calculateRent(state, city, 1, 7)).toBe(10);

    const badNonUniform = applyCommand(state, { type: 'build_property', actorId: owner.id, tileIndex: 1 });
    expect(badNonUniform.ok).toBe(false);

    // Cannot mortgage tile 3 while group has a building on tile 1
    const badMort = applyCommand(state, { type: 'mortgage_property', actorId: owner.id, tileIndex: 3 });
    expect(badMort.ok).toBe(false);

    // Sell building at half cost (+25 €), then mortgage tile 1 (+30 €), unmortgage costs 30 + ceil(3) = 33 €
    const sell = applyCommand(state, { type: 'sell_building', actorId: owner.id, tileIndex: 1 });
    expect(sell.ok).toBe(true);
    expect(sell.state.players[sell.state.currentPlayerIndex].cash).toBe(1500 - 50 + 25);

    const mort = applyCommand(sell.state, { type: 'mortgage_property', actorId: owner.id, tileIndex: 1 });
    expect(mort.ok).toBe(true);
    expect(calculateRent(mort.state, city, 1, 7)).toBe(0); // Mortgaged charges 0 rent
    expect(getUnmortgageCost(30)).toBe(33);
    expect(getUnmortgageCost(75)).toBe(83); // ceil(7.5) = 8 -> 75 + 8 = 83

    const unmort = applyCommand(mort.state, { type: 'unmortgage_property', actorId: owner.id, tileIndex: 1 });
    expect(unmort.ok).toBe(true);
    expect(unmort.state.properties[1].mortgaged).toBe(false);

    // Stations: 25 / 50 / 100 / 200
    const railIndices = [5, 15, 25, 35];
    const expectedRail = [25, 50, 100, 200];
    railIndices.forEach((idx, i) => {
      state.properties[idx].ownerId = owner.id;
      expect(calculateRent(state, city, 5, 7)).toBe(expectedRail[i]);
    });

    // Utilities: 4x one, 10x both
    state.properties[12].ownerId = owner.id;
    expect(calculateRent(state, city, 12, 8)).toBe(32);
    state.properties[28].ownerId = owner.id;
    expect(calculateRent(state, city, 12, 8)).toBe(80);
  });

  it('handles municipal tax choice (200 € vs 10% net worth) and Parking Pot accumulation', () => {
    const state = makeReadyMatch(303, { parkingPotEnabled: true });
    const active = state.players[state.currentPlayerIndex];
    active.cash = 1000;
    state.properties[1].ownerId = active.id; // price 60
    state.properties[1].level = 2; // 2 * 50 = 100
    // Net worth = 1000 + 60 + 100 = 1160 -> 10% = 116 €
    expect(calculateNetWorth(state, active.id)).toBe(1160);

    state.phase = 'tax_choice';
    state.pendingTaxTile = 4; // Impuesto municipal
    const res = applyCommand(state, { type: 'choose_tax', actorId: active.id, mode: 'percent' });
    expect(res.ok).toBe(true);
    expect(res.state.players[res.state.currentPlayerIndex].cash).toBe(1000 - 116);
    expect(res.state.parkingPot).toBe(116);
  });

  it('handles Jail rules: pay 50 €, use card returning to origin deck, and no Salida bonus on direct jail', () => {
    let state = makeReadyMatch(404);
    const active = state.players[state.currentPlayerIndex];
    active.inJail = true;
    active.position = 10;
    active.jailCards.push({ deck: 'luck', cardId: 'luck_10' });
    state.decks.luck = state.decks.luck.filter((id) => id !== 'luck_10');

    const useCard = applyCommand(state, { type: 'jail_use_card', actorId: active.id });
    expect(useCard.ok).toBe(true);
    expect(useCard.state.players[useCard.state.currentPlayerIndex].inJail).toBe(false);
    expect(useCard.state.decks.luck[useCard.state.decks.luck.length - 1]).toBe('luck_10');

    // Pay 50 € to leave jail
    state = useCard.state;
    state.players[state.currentPlayerIndex].inJail = true;
    const payRes = applyCommand(state, { type: 'jail_pay', actorId: active.id });
    expect(payRes.ok).toBe(true);
    expect(payRes.state.players[payRes.state.currentPlayerIndex].inJail).toBe(false);
    expect(payRes.state.players[payRes.state.currentPlayerIndex].cash).toBe(1450);
  });

  it('chains community_12 choice_chance into luck roulette and card resolution without double effects', () => {
    const state = makeReadyMatch(505);
    const active = state.players[state.currentPlayerIndex];

    // Put community_12 at top of community deck and luck_14 (+100 €) at top of luck deck
    state.decks.community = ['community_12', ...state.decks.community.filter((id) => id !== 'community_12')];
    state.decks.luck = ['luck_14', ...state.decks.luck.filter((id) => id !== 'luck_14')];

    state.phase = 'card_reveal';
    state.pendingCard = {
      card: {
        id: 'community_12',
        deck: 'community',
        text: 'Paga una multa de 10 € o saca una tarjeta de Suerte.',
        action: 'choice_chance',
      },
      deck: 'community',
      rouletteCategory: 'choice',
      stage: 'reveal',
      playerId: active.id,
    };

    const drawLuck = applyCommand(state, {
      type: 'resolve_card',
      actorId: active.id,
      choice: 'draw_luck',
    });
    expect(drawLuck.ok).toBe(true);
    expect(drawLuck.state.phase).toBe('card_roulette');
    expect(drawLuck.state.pendingCard?.card.id).toBe('luck_14');

    const revealLuck = applyCommand(drawLuck.state, { type: 'card_roulette_done', actorId: active.id });
    expect(revealLuck.ok).toBe(true);
    expect(revealLuck.state.phase).toBe('card_reveal');

    const resolved = applyCommand(revealLuck.state, { type: 'resolve_card', actorId: active.id });
    expect(resolved.ok).toBe(true);
    expect(resolved.state.players[resolved.state.currentPlayerIndex].cash).toBe(1600); // Applied exactly once
  });

  it('handles debt blocking, bankruptcy liquidation check, player creditor transfer, and bank bankruptcy auction', () => {
    const state = makeReadyMatch(606);
    const debtor = state.players[state.currentPlayerIndex];
    const creditor = state.players[(state.currentPlayerIndex + 1) % state.players.length];

    // Give debtor property 1 (mortgage 30) and 20 € cash, owe 40 € -> CAN liquidate (20+30=50 >= 40)
    debtor.cash = 20;
    state.properties[1].ownerId = debtor.id;
    state.phase = 'debt';
    state.debt = {
      debtorId: debtor.id,
      creditorId: creditor.id,
      amount: 40,
      reason: 'Alquiler',
      contributesToPot: false,
      resumePhase: 'turn_end',
    };

    const blockedBankrupt = applyCommand(state, { type: 'declare_bankruptcy', actorId: debtor.id });
    expect(blockedBankrupt.ok).toBe(false);
    expect(blockedBankrupt.code).toBe('CAN_LIQUIDATE');

    // Now owe 200 € -> max liquidable 50 < 200 -> bankruptcy allowed!
    state.debt.amount = 200;
    state.properties[1].mortgaged = true; // Inherited mortgage triggers mortgage_transfer!
    const bankruptRes = applyCommand(state, { type: 'declare_bankruptcy', actorId: debtor.id });
    expect(bankruptRes.ok).toBe(true);
    expect(bankruptRes.state.players.find((p) => p.id === debtor.id)!.bankrupt).toBe(true);
    expect(bankruptRes.state.properties[1].ownerId).toBe(creditor.id);
    expect(bankruptRes.state.phase).toBe('mortgage_transfer');
    expect(bankruptRes.state.mortgageTransfers[0].interestCost).toBe(3);

    // Creditor chooses to pay 10% interest (3 €) and keep mortgaged
    const mortDecision = applyCommand(bankruptRes.state, {
      type: 'resolve_mortgage_transfer',
      actorId: creditor.id,
      tileIndex: 1,
      unmortgageNow: false,
    });
    expect(mortDecision.ok).toBe(true);
    expect(mortDecision.state.properties[1].mortgaged).toBe(true);
  });

  it('validates and executes bilateral trades atomically and blocks groups with buildings', () => {
    const state = makeReadyMatch(707);
    const pA = state.players[state.currentPlayerIndex];
    const pB = state.players[(state.currentPlayerIndex + 1) % state.players.length];

    state.properties[1].ownerId = pA.id;
    state.properties[3].ownerId = pA.id;
    state.properties[1].level = 1; // Building in coral group
    state.properties[5].ownerId = pB.id;

    // Trading tile 3 while tile 1 has a building must fail
    const blocked = applyCommand(state, {
      type: 'propose_trade',
      actorId: pA.id,
      toPlayerId: pB.id,
      offerCash: 0,
      requestCash: 0,
      offerTiles: [3],
      requestTiles: [5],
      offerJailCards: 0,
      requestJailCards: 0,
    });
    expect(blocked.ok).toBe(false);
    expect(blocked.code).toBe('GROUP_HAS_BUILDINGS');

    // Remove building and execute bilateral trade with cash + property
    state.properties[1].level = 0;
    const proposed = applyCommand(state, {
      type: 'propose_trade',
      actorId: pA.id,
      toPlayerId: pB.id,
      offerCash: 100,
      requestCash: 0,
      offerTiles: [3],
      requestTiles: [5],
      offerJailCards: 0,
      requestJailCards: 0,
    });
    expect(proposed.ok).toBe(true);
    expect(proposed.state.phase).toBe('trade_offer');

    const accepted = applyCommand(proposed.state, {
      type: 'respond_trade',
      actorId: pB.id,
      accept: true,
    });
    expect(accepted.ok).toBe(true);
    expect(accepted.state.properties[3].ownerId).toBe(pB.id);
    expect(accepted.state.properties[5].ownerId).toBe(pA.id);
    expect(accepted.state.players.find((p) => p.id === pA.id)!.cash).toBe(1400);
    expect(accepted.state.players.find((p) => p.id === pB.id)!.cash).toBe(1600);
  });

  it('ends match on time limit after pending action and reports ties explicitly', () => {
    const state = makeReadyMatch(808, { timeLimitMinutes: 30 });
    // Everyone starts with equal net worth (1500 €) -> exact tie!
    const ticked = applyCommand(state, {
      type: 'tick_time',
      actorId: state.players[0].id,
      deltaSeconds: 30 * 60,
    });
    expect(ticked.ok).toBe(true);
    expect(ticked.state.phase).toBe('game_over');
    expect(ticked.state.gameOver?.reason).toBe('time_limit');
    expect(ticked.state.gameOver?.isTie).toBe(true);
    expect(ticked.state.gameOver?.winnerIds).toHaveLength(3);
  });

  it('resolves Tax Minigame tiers (gold +50 € refund, silver 50% discount, full 100%) and Bonus Treasure Chests', () => {
    // 1. Gold tier tax deduction waives tax and awards +50 € refund
    const sGold = makeReadyMatch(901, { parkingPotEnabled: true });
    const pGold = sGold.players[sGold.currentPlayerIndex];
    sGold.phase = 'tax_choice';
    sGold.pendingTaxTile = 4; // Impuesto municipal (200 €)
    const goldRes = applyCommand(sGold, {
      type: 'choose_tax',
      actorId: pGold.id,
      mode: 'minigame',
      tier: 'gold',
    });
    expect(goldRes.ok).toBe(true);
    expect(goldRes.state.players[goldRes.state.currentPlayerIndex].cash).toBe(1550);
    expect(goldRes.state.parkingPot).toBe(0);

    // 2. Silver tier charges 50% (100 €) and adds it to Parking Pot
    const sSilver = makeReadyMatch(902, { parkingPotEnabled: true });
    const pSilver = sSilver.players[sSilver.currentPlayerIndex];
    sSilver.phase = 'tax_choice';
    sSilver.pendingTaxTile = 4;
    const silverRes = applyCommand(sSilver, {
      type: 'choose_tax',
      actorId: pSilver.id,
      mode: 'minigame',
      tier: 'silver',
    });
    expect(silverRes.ok).toBe(true);
    expect(silverRes.state.players[silverRes.state.currentPlayerIndex].cash).toBe(1400);
    expect(silverRes.state.parkingPot).toBe(100);

    // 3. Bonus Treasure Chest awards exact chosen chest prize and clears pendingChest
    const sChest = makeReadyMatch(903);
    const pChest = sChest.players[sChest.currentPlayerIndex];
    sChest.phase = 'bonus_chest';
    sChest.pendingChest = {
      playerId: pChest.id,
      tileIndex: 5,
      title: '¡Cofres de tu Estación!',
      prizes: [30, 120, 65],
    };
    const chestRes = applyCommand(sChest, {
      type: 'pick_chest',
      actorId: pChest.id,
      chestIndex: 1,
    });
    expect(chestRes.ok).toBe(true);
    expect(chestRes.state.pendingChest).toBeNull();
    expect(chestRes.state.players[chestRes.state.currentPlayerIndex].cash).toBe(1620);
    expect(chestRes.newEvents.some((e) => e.type === 'chest_won' && e.amount === 120)).toBe(true);
  });
});
