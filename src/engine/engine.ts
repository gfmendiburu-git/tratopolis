import { getCityData, getDefaultDecks } from '../data';
import { getCardRouletteCategory } from '../data/types';
import type { CardDeckId, DeckCardDefinition, NormalizedCityData } from '../data/types';
import {
  calculateMaxLiquidableCash,
  calculateNetWorth,
  calculateRent,
  canBuildOnTile,
  canMortgageTile,
  canSellBuildingOnTile,
  canUnmortgageTile,
  countPlayerBuildings,
  findNearestTileOfGroup,
  getActivePlayers,
  getBuildingSellRefund,
  getMortgageInterest,
  getUnmortgageCost,
  groupHasBuildings,
} from './economy';
import { rollDie, shuffleDeterministic } from './rng';
import type {
  CommandResult,
  GameCommand,
  GameEvent,
  GameOverSummary,
  GamePhase,
  GameState,
  MatchSettings,
  PendingMortgageTransfer,
  PlayerSetup,
  PlayerState,
  PropertyState,
} from './types';

const JAIL_TILE_INDEX = 10;
const JAIL_FINE = 50;

export const DEFAULT_MATCH_SETTINGS: MatchSettings = {
  roomName: 'Partida en Tudela',
  cityId: 'tudela',
  maxPlayers: 2,
  timeLimitMinutes: 0,
  movementStyle: 'walk',
  atmosphere: 'day',
  parkingPotEnabled: true,
  isPrivate: false,
};

function cloneState(state: GameState): GameState {
  return JSON.parse(JSON.stringify(state)) as GameState;
}

function pushEvent(
  state: GameState,
  newEvents: GameEvent[],
  event: Omit<GameEvent, 'id'>,
): void {
  state.eventCounter += 1;
  const fullEvent: GameEvent = { id: state.eventCounter, ...event };
  state.events.push(fullEvent);
  if (state.events.length > 120) {
    state.events.splice(0, state.events.length - 120);
  }
  newEvents.push(fullEvent);
}

function getCardCatalogMap(): Record<string, DeckCardDefinition> {
  const decks = getDefaultDecks();
  const map: Record<string, DeckCardDefinition> = {};
  for (const card of [...decks.luck, ...decks.community]) {
    map[card.id] = card;
  }
  return map;
}

export function createInitialGameState(
  playersSetup: PlayerSetup[],
  settingsInput?: Partial<MatchSettings>,
  seed = 20260401,
): GameState {
  if (playersSetup.length < 2 || playersSetup.length > 4) {
    throw new Error('Tratópolis requiere entre 2 y 4 jugadores.');
  }
  const settings: MatchSettings = {
    ...DEFAULT_MATCH_SETTINGS,
    ...settingsInput,
    maxPlayers: Math.min(4, Math.max(2, settingsInput?.maxPlayers ?? playersSetup.length)) as
      | 2
      | 3
      | 4,
    timeLimitMinutes: Math.min(240, Math.max(0, Math.round(settingsInput?.timeLimitMinutes ?? 0))),
  };
  const city = getCityData(settings.cityId);
  const defaultDecks = getDefaultDecks();

  let rngState = seed | 0 || 1337;
  const shuffledLuck = shuffleDeterministic(
    defaultDecks.luck.map((c) => c.id),
    rngState,
  );
  rngState = shuffledLuck.nextState;
  const shuffledCommunity = shuffleDeterministic(
    defaultDecks.community.map((c) => c.id),
    rngState,
  );
  rngState = shuffledCommunity.nextState;

  const properties: Record<number, PropertyState> = {};
  for (const tile of city.tiles) {
    if (tile.kind === 'property') {
      properties[tile.index] = {
        tileIndex: tile.index,
        ownerId: null,
        level: 0,
        mortgaged: false,
      };
    }
  }

  const players: PlayerState[] = playersSetup.map((p) => ({
    id: p.id,
    name: p.name.trim() || 'Jugador',
    characterId: p.characterId,
    cash: city.starting_money,
    position: 0,
    inJail: false,
    jailTurns: 0,
    jailCards: [],
    bankrupt: false,
    doublesCount: 0,
    ...(p.isBot ? { isBot: true } : {}),
  }));

  return {
    seed,
    rngState,
    seq: 0,
    eventCounter: 0,
    cityId: city.id,
    settings,
    phase: 'order_roll',
    turnNumber: 1,
    currentPlayerIndex: 0,
    players,
    properties,
    decks: {
      luck: shuffledLuck.shuffled,
      community: shuffledCommunity.shuffled,
    },
    parkingPot: 0,
    lastDice: null,
    pendingExtraRoll: false,
    orderRoll: {
      contenders: players.map((p) => p.id),
      rolls: {},
      round: 1,
    },
    auction: null,
    bankruptcyAuctionQueue: [],
    pendingBuyTile: null,
    pendingTaxTile: null,
    pendingChest: null,
    pendingCard: null,
    debt: null,
    mortgageTransfers: [],
    mortgageTransferReturnPhase: null,
    tradeOffer: null,
    specialRentOverride: null,
    elapsedSeconds: 0,
    timeExpired: false,
    gameOver: null,
    events: [],
  };
}

function getCurrentPlayer(state: GameState): PlayerState {
  return state.players[state.currentPlayerIndex];
}

function findPlayer(state: GameState, id: string): PlayerState | undefined {
  return state.players.find((p) => p.id === id);
}

function fail(state: GameState, code: string, error: string): CommandResult {
  return { ok: false, code, error, state, newEvents: [] };
}

function finishGameOver(
  state: GameState,
  city: NormalizedCityData,
  reason: 'last_survivor' | 'time_limit',
  newEvents: GameEvent[],
): void {
  const standings = state.players
    .map((p) => ({
      playerId: p.id,
      name: p.name,
      bankrupt: p.bankrupt,
      netWorth: p.bankrupt ? 0 : calculateNetWorth(state, p.id, city),
      cash: p.cash,
      propertyCount: Object.values(state.properties).filter((prop) => prop.ownerId === p.id).length,
    }))
    .sort((a, b) => {
      if (a.bankrupt !== b.bankrupt) return a.bankrupt ? 1 : -1;
      return b.netWorth - a.netWorth;
    });

  const active = standings.filter((s) => !s.bankrupt);
  let winnerIds: string[] = [];
  if (active.length === 1) {
    winnerIds = [active[0].playerId];
  } else if (active.length > 1) {
    const topWorth = active[0].netWorth;
    winnerIds = active.filter((s) => s.netWorth === topWorth).map((s) => s.playerId);
  }

  const summary: GameOverSummary = {
    reason,
    winnerIds,
    isTie: winnerIds.length > 1,
    standings,
  };

  state.phase = 'game_over';
  state.gameOver = summary;
  state.auction = null;
  state.pendingBuyTile = null;
  state.pendingTaxTile = null;
  state.pendingChest = null;
  state.pendingCard = null;
  state.debt = null;
  state.tradeOffer = null;

  const winnerNames = winnerIds
    .map((id) => findPlayer(state, id)?.name ?? id)
    .join(' y ');
  pushEvent(state, newEvents, {
    type: 'game_over',
    message: summary.isTie
      ? `¡Empate por tiempo entre ${winnerNames}!`
      : `¡${winnerNames} gana la partida!`,
  });
}

function checkLastSurvivor(
  state: GameState,
  city: NormalizedCityData,
  newEvents: GameEvent[],
): boolean {
  const active = getActivePlayers(state);
  if (active.length <= 1) {
    finishGameOver(state, city, 'last_survivor', newEvents);
    return true;
  }
  return false;
}

function advancePhaseAfterResolution(state: GameState, city: NormalizedCityData, newEvents: GameEvent[]): void {
  if (checkLastSurvivor(state, city, newEvents)) return;

  if (state.mortgageTransfers.length > 0) {
    state.mortgageTransferReturnPhase = state.pendingExtraRoll ? 'awaiting_roll' : 'turn_end';
    state.phase = 'mortgage_transfer';
    return;
  }

  const current = getCurrentPlayer(state);
  if (current.bankrupt) {
    advanceToNextPlayerTurn(state, city, newEvents);
    return;
  }

  if (state.timeExpired) {
    finishGameOver(state, city, 'time_limit', newEvents);
    return;
  }

  if (state.pendingExtraRoll && !current.inJail) {
    state.pendingExtraRoll = false;
    state.phase = 'awaiting_roll';
  } else {
    state.phase = 'turn_end';
  }
}

function advanceToNextPlayerTurn(
  state: GameState,
  city: NormalizedCityData,
  newEvents: GameEvent[],
): void {
  if (checkLastSurvivor(state, city, newEvents)) return;
  if (state.timeExpired) {
    finishGameOver(state, city, 'time_limit', newEvents);
    return;
  }

  const total = state.players.length;
  let nextIdx = (state.currentPlayerIndex + 1) % total;
  let guard = 0;
  while (state.players[nextIdx].bankrupt && guard < total) {
    nextIdx = (nextIdx + 1) % total;
    guard += 1;
  }

  state.currentPlayerIndex = nextIdx;
  state.turnNumber += 1;
  state.pendingExtraRoll = false;
  state.specialRentOverride = null;
  state.players[nextIdx].doublesCount = 0;
  state.phase = 'awaiting_roll';

  pushEvent(state, newEvents, {
    type: 'turn_started',
    actorId: state.players[nextIdx].id,
    message: `Turno de ${state.players[nextIdx].name}`,
  });
}

function sendPlayerToJail(
  state: GameState,
  player: PlayerState,
  reason: string,
  newEvents: GameEvent[],
): void {
  const fromTile = player.position;
  player.position = JAIL_TILE_INDEX;
  player.inJail = true;
  player.jailTurns = 0;
  player.doublesCount = 0;
  state.pendingExtraRoll = false;

  pushEvent(state, newEvents, {
    type: 'sent_to_jail',
    actorId: player.id,
    fromTile,
    toTile: JAIL_TILE_INDEX,
    directToJail: true,
    message: `${player.name} va a prisión (${reason}).`,
  });
}

function chargeOrCreateDebt(
  state: GameState,
  city: NormalizedCityData,
  debtor: PlayerState,
  creditorId: string | 'bank',
  amount: number,
  reason: string,
  contributesToPot: boolean,
  resumePhase: NonNullable<GameState['debt']>['resumePhase'],
  newEvents: GameEvent[],
  extraDebtFields?: Partial<NonNullable<GameState['debt']>>,
): boolean {
  if (amount <= 0) return true;

  if (debtor.cash >= amount) {
    debtor.cash -= amount;
    pushEvent(state, newEvents, {
      type: 'cash_delta',
      actorId: debtor.id,
      amount: -amount,
      message: `${debtor.name} paga ${amount} € (${reason}).`,
    });

    if (creditorId === 'bank') {
      if (contributesToPot && state.settings.parkingPotEnabled) {
        state.parkingPot += amount;
      }
    } else {
      const creditor = findPlayer(state, creditorId);
      if (creditor && !creditor.bankrupt) {
        creditor.cash += amount;
        pushEvent(state, newEvents, {
          type: 'cash_delta',
          actorId: creditor.id,
          amount,
          message: `${creditor.name} cobra ${amount} € (${reason}).`,
        });
      }
    }
    return true;
  }

  state.debt = {
    debtorId: debtor.id,
    creditorId,
    amount,
    reason,
    contributesToPot,
    resumePhase,
    ...extraDebtFields,
  };
  state.phase = 'debt';
  pushEvent(state, newEvents, {
    type: 'debt_created',
    actorId: debtor.id,
    targetId: creditorId === 'bank' ? undefined : creditorId,
    amount,
    message: `${debtor.name} tiene una deuda pendiente de ${amount} € (${reason}).`,
  });
  return false;
}

function startAuctionForTile(
  state: GameState,
  tileIndex: number,
  reason: 'declined_buy' | 'bankruptcy',
  resumePhaseAfterAuction: 'turn_end' | 'awaiting_roll' | 'bankruptcy_queue',
  newEvents: GameEvent[],
): void {
  const active = getActivePlayers(state);
  const startOrder = active.map((p) => p.id);
  const currentId = getCurrentPlayer(state).id;
  const idx = startOrder.indexOf(currentId);
  const ordered =
    idx >= 0 ? [...startOrder.slice(idx), ...startOrder.slice(0, idx)] : startOrder;

  state.auction = {
    tileIndex,
    currentBid: 0,
    highestBidderId: null,
    activePlayerIds: ordered,
    currentBidderIndex: 0,
    reason,
    resumePhaseAfterAuction,
  };
  state.pendingBuyTile = null;
  state.phase = 'auction';

  const tile = getCityData(state.cityId).tiles[tileIndex];
  pushEvent(state, newEvents, {
    type: 'auction_started',
    tileIndex,
    message: `Subasta abierta por ${tile.name}.`,
  });
}

function drawCardFromDeck(
  state: GameState,
  deck: CardDeckId,
  playerId: string,
  newEvents: GameEvent[],
): void {
  const catalog = getCardCatalogMap();
  if (state.decks[deck].length === 0) {
    // Safety reshuffle if all cards somehow depleted
    const defaultDeck = getDefaultDecks()[deck].map((c) => c.id);
    const heldIds = new Set(
      state.players.flatMap((p) => p.jailCards.filter((c) => c.deck === deck).map((c) => c.cardId)),
    );
    const available = defaultDeck.filter((id) => !heldIds.has(id));
    const shuffled = shuffleDeterministic(available, state.rngState);
    state.rngState = shuffled.nextState;
    state.decks[deck] = shuffled.shuffled;
  }

  const cardId = state.decks[deck].shift()!;
  const card = catalog[cardId];
  if (card.action !== 'jail_card') {
    state.decks[deck].push(cardId);
  }

  const rouletteCategory = getCardRouletteCategory(card);
  state.pendingCard = {
    card,
    deck,
    rouletteCategory,
    stage: 'roulette',
    playerId,
  };
  state.phase = 'card_roulette';

  pushEvent(state, newEvents, {
    type: 'card_drawn',
    actorId: playerId,
    message:
      deck === 'luck'
        ? `Tarjeta de Suerte extraída.`
        : `Tarjeta de Caja de comunidad extraída.`,
  });
}

function movePlayerForward(
  state: GameState,
  city: NormalizedCityData,
  player: PlayerState,
  steps: number,
  newEvents: GameEvent[],
): void {
  const total = city.tiles.length;
  const fromTile = player.position;
  const rawNext = fromTile + steps;
  const passedStart = rawNext >= total;
  const toTile = rawNext % total;
  player.position = toTile;

  pushEvent(state, newEvents, {
    type: 'player_moved',
    actorId: player.id,
    fromTile,
    toTile,
    backward: false,
    message: `${player.name} avanza hasta ${city.tiles[toTile].name}.`,
  });

  if (passedStart) {
    player.cash += city.start_bonus;
    pushEvent(state, newEvents, {
      type: 'passed_start',
      actorId: player.id,
      amount: city.start_bonus,
      message: `${player.name} pasa por Salida y cobra ${city.start_bonus} €.`,
    });
    pushEvent(state, newEvents, {
      type: 'cash_delta',
      actorId: player.id,
      amount: city.start_bonus,
      message: `+${city.start_bonus} € por Salida.`,
    });
  }
}

function movePlayerAdvanceTo(
  state: GameState,
  city: NormalizedCityData,
  player: PlayerState,
  targetTile: number,
  newEvents: GameEvent[],
): void {
  const total = city.tiles.length;
  const fromTile = player.position;
  const steps =
    targetTile > fromTile ? targetTile - fromTile : total - fromTile + targetTile;
  movePlayerForward(state, city, player, steps, newEvents);
}

function movePlayerBackward(
  state: GameState,
  city: NormalizedCityData,
  player: PlayerState,
  targetTile: number,
  newEvents: GameEvent[],
): void {
  const fromTile = player.position;
  player.position = targetTile;
  pushEvent(state, newEvents, {
    type: 'player_moved',
    actorId: player.id,
    fromTile,
    toTile: targetTile,
    backward: true,
    message: `${player.name} retrocede hasta ${city.tiles[targetTile].name}.`,
  });
}

function openBonusChest(
  state: GameState,
  player: PlayerState,
  tileIndex: number,
  title: string,
  basePrizes: [number, number, number],
): void {
  const { shuffled, nextState } = shuffleDeterministic(basePrizes, state.rngState);
  state.rngState = nextState;
  state.pendingChest = {
    playerId: player.id,
    tileIndex,
    title,
    prizes: [shuffled[0], shuffled[1], shuffled[2]],
  };
  state.phase = 'bonus_chest';
}

function resolveLandingTile(
  state: GameState,
  city: NormalizedCityData,
  player: PlayerState,
  newEvents: GameEvent[],
): void {
  const tile = city.tiles[player.position];

  switch (tile.kind) {
    case 'start': {
      // Exact landing on Salida awards a thrilling 3-chest treasure pick on top of passing bonus!
      openBonusChest(state, player, tile.index, '¡Cofres de Salida!', [40, 85, 150]);
      return;
    }

    case 'rest': {
      if (tile.card_type === 'parking' && state.settings.parkingPotEnabled && state.parkingPot > 0) {
        const pot = state.parkingPot;
        state.parkingPot = 0;
        player.cash += pot;
        pushEvent(state, newEvents, {
          type: 'parking_pot_won',
          actorId: player.id,
          tileIndex: tile.index,
          amount: pot,
          message: `${player.name} recoge el bote de Aparcamiento: ${pot} €.`,
        });
        pushEvent(state, newEvents, {
          type: 'cash_delta',
          actorId: player.id,
          amount: pot,
          message: `+${pot} € del bote de Aparcamiento.`,
        });
      }
      advancePhaseAfterResolution(state, city, newEvents);
      return;
    }

    case 'go_to_jail': {
      sendPlayerToJail(state, player, 'casilla Ve a la cárcel', newEvents);
      advancePhaseAfterResolution(state, city, newEvents);
      return;
    }

    case 'tax': {
      // Every tax tile launches the interactive Tax Minigame (keeping fixed / 10% modes supported)
      state.pendingTaxTile = tile.index;
      state.phase = 'tax_choice';
      return;
    }

    case 'chance': {
      const deck: CardDeckId = tile.card_type === 'community' ? 'community' : 'luck';
      drawCardFromDeck(state, deck, player.id, newEvents);
      return;
    }

    case 'property': {
      const prop = state.properties[tile.index];
      if (!prop.ownerId) {
        state.pendingBuyTile = tile.index;
        state.phase = 'buy_decision';
        return;
      }
      if (prop.ownerId === player.id) {
        if (!prop.mortgaged && (tile.group === 'rail' || tile.group === 'utility')) {
          openBonusChest(
            state,
            player,
            tile.index,
            tile.group === 'rail' ? '¡Cofres de tu Estación!' : '¡Cofres de tu Compañía!',
            [30, 65, 120],
          );
          return;
        }
        advancePhaseAfterResolution(state, city, newEvents);
        return;
      }
      if (prop.mortgaged) {
        advancePhaseAfterResolution(state, city, newEvents);
        return;
      }
      const owner = findPlayer(state, prop.ownerId);
      if (!owner || owner.bankrupt) {
        advancePhaseAfterResolution(state, city, newEvents);
        return;
      }

      const diceSum = state.lastDice?.sum ?? 7;
      const override =
        state.specialRentOverride?.tileIndex === tile.index
          ? state.specialRentOverride
          : undefined;
      state.specialRentOverride = null;

      const rent = calculateRent(state, city, tile.index, diceSum, override);
      if (rent <= 0) {
        advancePhaseAfterResolution(state, city, newEvents);
        return;
      }

      const paid = chargeOrCreateDebt(
        state,
        city,
        player,
        owner.id,
        rent,
        `Alquiler en ${tile.name}`,
        false,
        state.pendingExtraRoll ? 'awaiting_roll' : 'turn_end',
        newEvents,
      );
      if (paid) {
        pushEvent(state, newEvents, {
          type: 'rent_paid',
          actorId: player.id,
          targetId: owner.id,
          tileIndex: tile.index,
          amount: rent,
          message: `${player.name} paga ${rent} € de alquiler a ${owner.name} en ${tile.name}.`,
        });
        advancePhaseAfterResolution(state, city, newEvents);
      }
      return;
    }
  }
}

function continueCollectEach(
  state: GameState,
  city: NormalizedCityData,
  beneficiaryId: string,
  remainingPayerIds: string[],
  amount: number,
  newEvents: GameEvent[],
): void {
  const beneficiary = findPlayer(state, beneficiaryId);
  if (!beneficiary || beneficiary.bankrupt) {
    advancePhaseAfterResolution(state, city, newEvents);
    return;
  }

  for (let i = 0; i < remainingPayerIds.length; i++) {
    const payerId = remainingPayerIds[i];
    const payer = findPlayer(state, payerId);
    if (!payer || payer.bankrupt) continue;

    const rest = remainingPayerIds.slice(i + 1);
    const paid = chargeOrCreateDebt(
      state,
      city,
      payer,
      beneficiary.id,
      amount,
      `Cumpleaños de ${beneficiary.name}`,
      false,
      'collect_each_continue',
      newEvents,
      {
        pendingCollectRemainingIds: rest,
        pendingCollectAmount: amount,
        pendingCollectBeneficiaryId: beneficiary.id,
      },
    );
    if (!paid) {
      return;
    }
  }

  advancePhaseAfterResolution(state, city, newEvents);
}

function processBankruptcyAuctionQueue(
  state: GameState,
  city: NormalizedCityData,
  newEvents: GameEvent[],
): void {
  if (checkLastSurvivor(state, city, newEvents)) return;

  if (state.bankruptcyAuctionQueue.length > 0) {
    const nextTile = state.bankruptcyAuctionQueue.shift()!;
    startAuctionForTile(state, nextTile, 'bankruptcy', 'bankruptcy_queue', newEvents);
    return;
  }

  advancePhaseAfterResolution(state, city, newEvents);
}

function finalizeAuction(
  state: GameState,
  city: NormalizedCityData,
  newEvents: GameEvent[],
): void {
  const auction = state.auction;
  if (!auction) return;

  const tile = city.tiles[auction.tileIndex];
  const prop = state.properties[auction.tileIndex];

  if (auction.highestBidderId && auction.currentBid > 0) {
    const winner = findPlayer(state, auction.highestBidderId);
    if (winner && !winner.bankrupt && winner.cash >= auction.currentBid) {
      winner.cash -= auction.currentBid;
      prop.ownerId = winner.id;
      prop.mortgaged = false;
      prop.level = 0;
      pushEvent(state, newEvents, {
        type: 'auction_won',
        actorId: winner.id,
        tileIndex: auction.tileIndex,
        amount: auction.currentBid,
        message: `${winner.name} gana la subasta de ${tile.name} por ${auction.currentBid} €.`,
      });
      pushEvent(state, newEvents, {
        type: 'cash_delta',
        actorId: winner.id,
        amount: -auction.currentBid,
        message: `-${auction.currentBid} € por subasta de ${tile.name}.`,
      });
    }
  } else {
    pushEvent(state, newEvents, {
      type: 'auction_unsold',
      tileIndex: auction.tileIndex,
      message: `Subasta sin pujas: ${tile.name} queda disponible.`,
    });
  }

  const resume = auction.resumePhaseAfterAuction;
  state.auction = null;

  if (resume === 'bankruptcy_queue') {
    processBankruptcyAuctionQueue(state, city, newEvents);
  } else {
    advancePhaseAfterResolution(state, city, newEvents);
  }
}

export function getExpectedActorIds(state: GameState): string[] {
  if (state.phase === 'game_over') return [];
  if (state.phase === 'order_roll' && state.orderRoll) {
    return state.orderRoll.contenders.filter((id) => !state.orderRoll!.rolls[id]);
  }
  if (state.phase === 'auction' && state.auction) {
    const current = state.auction.activePlayerIds[state.auction.currentBidderIndex];
    return current ? [current] : [];
  }
  if (state.phase === 'debt' && state.debt) {
    return [state.debt.debtorId];
  }
  if (state.phase === 'mortgage_transfer' && state.mortgageTransfers.length > 0) {
    return [state.mortgageTransfers[0].recipientId];
  }
  if (state.phase === 'trade_offer' && state.tradeOffer) {
    return [state.tradeOffer.toPlayerId];
  }
  if (state.phase === 'bonus_chest' && state.pendingChest) {
    return [state.pendingChest.playerId];
  }
  return [getCurrentPlayer(state).id];
}

export function canPlayerManageProperties(state: GameState, playerId: string): boolean {
  const player = findPlayer(state, playerId);
  if (!player || player.bankrupt) return false;
  if (state.phase === 'game_over' || state.phase === 'order_roll') return false;
  if (state.phase === 'debt' && state.debt?.debtorId === playerId) return true;
  if (
    (state.phase === 'awaiting_roll' || state.phase === 'turn_end') &&
    getCurrentPlayer(state).id === playerId
  ) {
    return true;
  }
  return false;
}

export function applyCommand(prevState: GameState, command: GameCommand): CommandResult {
  if (prevState.phase === 'game_over') {
    return fail(prevState, 'GAME_OVER', 'La partida ya ha terminado.');
  }

  const state = cloneState(prevState);
  const city = getCityData(state.cityId);
  const newEvents: GameEvent[] = [];

  if (command.type === 'tick_time') {
    if (command.deltaSeconds <= 0 || state.settings.timeLimitMinutes <= 0) {
      return { ok: true, state, newEvents };
    }
    state.elapsedSeconds += command.deltaSeconds;
    const limitSeconds = state.settings.timeLimitMinutes * 60;
    if (!state.timeExpired && state.elapsedSeconds >= limitSeconds) {
      state.timeExpired = true;
      pushEvent(state, newEvents, {
        type: 'time_expired',
        message: 'Tiempo agotado. Se concluirá la acción en curso y ganará el mayor patrimonio.',
      });
      if (state.phase === 'awaiting_roll' || state.phase === 'turn_end') {
        finishGameOver(state, city, 'time_limit', newEvents);
      }
    }
    state.seq += 1;
    return { ok: true, state, newEvents };
  }

  const actor = findPlayer(state, command.actorId);
  if (!actor || actor.bankrupt) {
    return fail(prevState, 'INVALID_ACTOR', 'Jugador no válido o en quiebra.');
  }

  switch (command.type) {
    case 'roll_order': {
      if (state.phase !== 'order_roll' || !state.orderRoll) {
        return fail(prevState, 'WRONG_PHASE', 'No es momento de sortear el orden.');
      }
      if (!state.orderRoll.contenders.includes(actor.id)) {
        return fail(prevState, 'NOT_CONTENDER', 'Este jugador no participa en este desempate.');
      }
      if (state.orderRoll.rolls[actor.id]) {
        return fail(prevState, 'ALREADY_ROLLED', 'Este jugador ya tiró en el sorteo.');
      }

      const r1 = rollDie(state.rngState);
      const r2 = rollDie(r1.nextState);
      state.rngState = r2.nextState;
      const sum = r1.die + r2.die;

      state.orderRoll.rolls[actor.id] = [r1.die, r2.die];
      state.lastDice = {
        d1: r1.die,
        d2: r2.die,
        sum,
        isDouble: r1.die === r2.die,
        rollId: state.seq + 1,
        rollerId: actor.id,
        purpose: 'order',
      };

      pushEvent(state, newEvents, {
        type: 'order_rolled',
        actorId: actor.id,
        amount: sum,
        message: `${actor.name} saca ${r1.die} + ${r2.die} (${sum}) en el sorteo inicial.`,
      });

      const allRolled = state.orderRoll.contenders.every((id) => Boolean(state.orderRoll!.rolls[id]));
      if (allRolled) {
        let bestSum = -1;
        for (const id of state.orderRoll.contenders) {
          const [a, b] = state.orderRoll.rolls[id];
          if (a + b > bestSum) bestSum = a + b;
        }
        const winners = state.orderRoll.contenders.filter((id) => {
          const [a, b] = state.orderRoll!.rolls[id];
          return a + b === bestSum;
        });

        if (winners.length === 1) {
          const starterId = winners[0];
          const starterIdx = state.players.findIndex((p) => p.id === starterId);
          state.players = [
            ...state.players.slice(starterIdx),
            ...state.players.slice(0, starterIdx),
          ];
          state.currentPlayerIndex = 0;
          state.orderRoll = null;
          state.phase = 'awaiting_roll';

          pushEvent(state, newEvents, {
            type: 'order_decided',
            actorId: starterId,
            message: `${state.players[0].name} empieza la partida.`,
          });
        } else {
          state.orderRoll = {
            contenders: winners,
            rolls: {},
            round: state.orderRoll.round + 1,
          };
          pushEvent(state, newEvents, {
            type: 'order_decided',
            message: `Empate en ${bestSum}. Desempate entre ${winners
              .map((id) => findPlayer(state, id)?.name)
              .join(', ')}.`,
          });
        }
      }

      state.seq += 1;
      return { ok: true, state, newEvents };
    }

    case 'jail_pay': {
      if (state.phase !== 'awaiting_roll' || getCurrentPlayer(state).id !== actor.id) {
        return fail(prevState, 'WRONG_TURN', 'No es tu turno para pagar la fianza.');
      }
      if (!actor.inJail) {
        return fail(prevState, 'NOT_IN_JAIL', 'No estás en prisión.');
      }
      if (actor.cash < JAIL_FINE) {
        return fail(prevState, 'INSUFFICIENT_FUNDS', 'No tienes 50 € para pagar la fianza.');
      }
      actor.cash -= JAIL_FINE;
      actor.inJail = false;
      actor.jailTurns = 0;
      pushEvent(state, newEvents, {
        type: 'left_jail',
        actorId: actor.id,
        amount: JAIL_FINE,
        message: `${actor.name} paga ${JAIL_FINE} € y sale de prisión.`,
      });
      pushEvent(state, newEvents, {
        type: 'cash_delta',
        actorId: actor.id,
        amount: -JAIL_FINE,
        message: `-${JAIL_FINE} € de fianza de prisión.`,
      });
      state.seq += 1;
      return { ok: true, state, newEvents };
    }

    case 'jail_use_card': {
      if (state.phase !== 'awaiting_roll' || getCurrentPlayer(state).id !== actor.id) {
        return fail(prevState, 'WRONG_TURN', 'No es tu turno para usar tarjeta.');
      }
      if (!actor.inJail) {
        return fail(prevState, 'NOT_IN_JAIL', 'No estás en prisión.');
      }
      if (actor.jailCards.length === 0) {
        return fail(prevState, 'NO_JAIL_CARD', 'No dispones de tarjeta de salida de prisión.');
      }
      const used = actor.jailCards.shift()!;
      state.decks[used.deck].push(used.cardId);
      actor.inJail = false;
      actor.jailTurns = 0;
      pushEvent(state, newEvents, {
        type: 'left_jail',
        actorId: actor.id,
        message: `${actor.name} usa su pase de salida y abandona prisión.`,
      });
      state.seq += 1;
      return { ok: true, state, newEvents };
    }

    case 'roll_dice': {
      if (state.phase !== 'awaiting_roll' || getCurrentPlayer(state).id !== actor.id) {
        return fail(prevState, 'WRONG_TURN', 'No puedes tirar los dados ahora.');
      }

      const r1 = rollDie(state.rngState);
      const r2 = rollDie(r1.nextState);
      state.rngState = r2.nextState;
      const d1 = r1.die;
      const d2 = r2.die;
      const sum = d1 + d2;
      const isDouble = d1 === d2;

      state.lastDice = {
        d1,
        d2,
        sum,
        isDouble,
        rollId: state.seq + 1,
        rollerId: actor.id,
        purpose: actor.inJail ? 'jail_escape' : 'move',
      };

      pushEvent(state, newEvents, {
        type: 'dice_rolled',
        actorId: actor.id,
        amount: sum,
        message: isDouble
          ? `${actor.name} tira ${d1} y ${d2} (${sum}) — ¡Dobles!`
          : `${actor.name} tira ${d1} y ${d2} (${sum}).`,
      });

      if (actor.inJail) {
        if (isDouble) {
          actor.inJail = false;
          actor.jailTurns = 0;
          actor.doublesCount = 0;
          state.pendingExtraRoll = false; // Doubles out of jail do NOT grant extra roll
          pushEvent(state, newEvents, {
            type: 'left_jail',
            actorId: actor.id,
            message: `${actor.name} saca dobles y sale de prisión.`,
          });
          movePlayerForward(state, city, actor, sum, newEvents);
          resolveLandingTile(state, city, actor, newEvents);
        } else {
          actor.jailTurns += 1;
          if (actor.jailTurns < 3) {
            state.phase = 'turn_end';
          } else {
            // Third failed attempt: pay 50€ and advance by that roll
            const paid = chargeOrCreateDebt(
              state,
              city,
              actor,
              'bank',
              JAIL_FINE,
              'Fianza obligatoria tras 3 intentos en prisión',
              false,
              'post_jail_move',
              newEvents,
              { pendingJailMoveSteps: sum },
            );
            if (paid) {
              actor.inJail = false;
              actor.jailTurns = 0;
              pushEvent(state, newEvents, {
                type: 'left_jail',
                actorId: actor.id,
                amount: JAIL_FINE,
                message: `${actor.name} paga ${JAIL_FINE} € tras el tercer intento y avanza ${sum}.`,
              });
              movePlayerForward(state, city, actor, sum, newEvents);
              resolveLandingTile(state, city, actor, newEvents);
            }
          }
        }
        state.seq += 1;
        return { ok: true, state, newEvents };
      }

      if (isDouble) {
        actor.doublesCount += 1;
        if (actor.doublesCount >= 3) {
          sendPlayerToJail(state, actor, 'tres dobles consecutivos', newEvents);
          advancePhaseAfterResolution(state, city, newEvents);
          state.seq += 1;
          return { ok: true, state, newEvents };
        }
        state.pendingExtraRoll = true;
      } else {
        actor.doublesCount = 0;
        state.pendingExtraRoll = false;
      }

      movePlayerForward(state, city, actor, sum, newEvents);
      resolveLandingTile(state, city, actor, newEvents);

      state.seq += 1;
      return { ok: true, state, newEvents };
    }

    case 'buy_property': {
      if (
        state.phase !== 'buy_decision' ||
        state.pendingBuyTile === null ||
        getCurrentPlayer(state).id !== actor.id
      ) {
        return fail(prevState, 'WRONG_PHASE', 'No hay una propiedad pendiente de compra.');
      }
      const tile = city.tiles[state.pendingBuyTile];
      const prop = state.properties[state.pendingBuyTile];
      const price = tile.price ?? 0;
      if (prop.ownerId !== null) {
        return fail(prevState, 'ALREADY_OWNED', 'La propiedad ya tiene propietario.');
      }
      if (actor.cash < price) {
        return fail(prevState, 'INSUFFICIENT_FUNDS', 'No tienes suficiente dinero para comprar.');
      }

      actor.cash -= price;
      prop.ownerId = actor.id;
      prop.mortgaged = false;
      prop.level = 0;
      state.pendingBuyTile = null;

      pushEvent(state, newEvents, {
        type: 'property_bought',
        actorId: actor.id,
        tileIndex: tile.index,
        amount: price,
        message: `${actor.name} compra ${tile.name} por ${price} €.`,
      });
      pushEvent(state, newEvents, {
        type: 'cash_delta',
        actorId: actor.id,
        amount: -price,
        message: `-${price} € por ${tile.name}.`,
      });

      advancePhaseAfterResolution(state, city, newEvents);
      state.seq += 1;
      return { ok: true, state, newEvents };
    }

    case 'start_auction': {
      if (
        state.phase !== 'buy_decision' ||
        state.pendingBuyTile === null ||
        getCurrentPlayer(state).id !== actor.id
      ) {
        return fail(prevState, 'WRONG_PHASE', 'No hay propiedad para subastar.');
      }
      const tileIndex = state.pendingBuyTile;
      startAuctionForTile(
        state,
        tileIndex,
        'declined_buy',
        state.pendingExtraRoll ? 'awaiting_roll' : 'turn_end',
        newEvents,
      );
      state.seq += 1;
      return { ok: true, state, newEvents };
    }

    case 'auction_bid': {
      if (state.phase !== 'auction' || !state.auction) {
        return fail(prevState, 'WRONG_PHASE', 'No hay ninguna subasta activa.');
      }
      const expectedBidder = state.auction.activePlayerIds[state.auction.currentBidderIndex];
      if (expectedBidder !== actor.id) {
        return fail(prevState, 'NOT_YOUR_BID_TURN', 'No es tu turno en la subasta.');
      }
      const amount = Math.floor(command.amount);
      if (!Number.isFinite(amount) || amount <= state.auction.currentBid || amount < 1) {
        return fail(prevState, 'BID_TOO_LOW', 'La puja debe superar la actual.');
      }
      if (actor.cash < amount) {
        return fail(prevState, 'INSUFFICIENT_FUNDS', 'No tienes saldo suficiente para esa puja.');
      }

      state.auction.currentBid = amount;
      state.auction.highestBidderId = actor.id;

      pushEvent(state, newEvents, {
        type: 'auction_bid',
        actorId: actor.id,
        tileIndex: state.auction.tileIndex,
        amount,
        message: `${actor.name} puja ${amount} €.`,
      });

      if (state.auction.activePlayerIds.length <= 1) {
        finalizeAuction(state, city, newEvents);
      } else {
        state.auction.currentBidderIndex =
          (state.auction.currentBidderIndex + 1) % state.auction.activePlayerIds.length;
      }

      state.seq += 1;
      return { ok: true, state, newEvents };
    }

    case 'auction_pass': {
      if (state.phase !== 'auction' || !state.auction) {
        return fail(prevState, 'WRONG_PHASE', 'No hay ninguna subasta activa.');
      }
      const expectedBidder = state.auction.activePlayerIds[state.auction.currentBidderIndex];
      if (expectedBidder !== actor.id) {
        return fail(prevState, 'NOT_YOUR_BID_TURN', 'No es tu turno en la subasta.');
      }

      pushEvent(state, newEvents, {
        type: 'auction_passed',
        actorId: actor.id,
        tileIndex: state.auction.tileIndex,
        message: `${actor.name} se retira de la subasta.`,
      });

      state.auction.activePlayerIds.splice(state.auction.currentBidderIndex, 1);

      if (state.auction.activePlayerIds.length === 0) {
        finalizeAuction(state, city, newEvents);
      } else if (
        state.auction.activePlayerIds.length === 1 &&
        state.auction.highestBidderId === state.auction.activePlayerIds[0]
      ) {
        finalizeAuction(state, city, newEvents);
      } else {
        state.auction.currentBidderIndex =
          state.auction.currentBidderIndex % state.auction.activePlayerIds.length;
      }

      state.seq += 1;
      return { ok: true, state, newEvents };
    }

    case 'choose_tax': {
      if (
        state.phase !== 'tax_choice' ||
        state.pendingTaxTile === null ||
        getCurrentPlayer(state).id !== actor.id
      ) {
        return fail(prevState, 'WRONG_PHASE', 'No hay elección de impuesto pendiente.');
      }
      const tile = city.tiles[state.pendingTaxTile];
      const fixedAmount = tile.amount ?? 200;
      const percentAmount = Math.floor(calculateNetWorth(state, actor.id, city) * 0.1);
      state.pendingTaxTile = null;

      if (command.mode === 'minigame') {
        const tier = command.tier ?? 'full';
        if (tier === 'gold') {
          const refund = 50;
          actor.cash += refund;
          pushEvent(state, newEvents, {
            type: 'tax_paid',
            actorId: actor.id,
            tileIndex: tile.index,
            amount: 0,
            message: `¡Deducción dorada! ${actor.name} esquiva ${tile.name} y recibe +${refund} €.`,
          });
          pushEvent(state, newEvents, {
            type: 'cash_delta',
            actorId: actor.id,
            amount: refund,
            message: `+${refund} € de devolución fiscal.`,
          });
          advancePhaseAfterResolution(state, city, newEvents);
          state.seq += 1;
          return { ok: true, state, newEvents };
        }

        const amount = tier === 'silver' ? Math.round(fixedAmount * 0.5) : fixedAmount;
        const paid = chargeOrCreateDebt(
          state,
          city,
          actor,
          'bank',
          amount,
          `${tile.name} (${tier === 'silver' ? '50 % descuento' : `${fixedAmount} €`})`,
          tile.contributes_to_pot === true,
          state.pendingExtraRoll ? 'awaiting_roll' : 'turn_end',
          newEvents,
        );
        if (paid) {
          pushEvent(state, newEvents, {
            type: 'tax_paid',
            actorId: actor.id,
            tileIndex: tile.index,
            amount,
            message:
              tier === 'silver'
                ? `¡Descuento 50 %! ${actor.name} paga solo ${amount} € por ${tile.name}.`
                : `${actor.name} paga ${amount} € por ${tile.name}.`,
          });
          advancePhaseAfterResolution(state, city, newEvents);
        }
        state.seq += 1;
        return { ok: true, state, newEvents };
      }

      const amount = command.mode === 'percent' ? percentAmount : fixedAmount;
      const paid = chargeOrCreateDebt(
        state,
        city,
        actor,
        'bank',
        amount,
        `${tile.name} (${command.mode === 'percent' ? '10 % patrimonio' : `${fixedAmount} €`})`,
        tile.contributes_to_pot === true,
        state.pendingExtraRoll ? 'awaiting_roll' : 'turn_end',
        newEvents,
      );
      if (paid) {
        pushEvent(state, newEvents, {
          type: 'tax_paid',
          actorId: actor.id,
          tileIndex: tile.index,
          amount,
          message: `${actor.name} paga ${amount} € por ${tile.name}.`,
        });
        advancePhaseAfterResolution(state, city, newEvents);
      }

      state.seq += 1;
      return { ok: true, state, newEvents };
    }

    case 'pick_chest': {
      if (state.phase !== 'bonus_chest' || !state.pendingChest) {
        return fail(prevState, 'WRONG_PHASE', 'No hay cofres de premio pendientes.');
      }
      if (state.pendingChest.playerId !== actor.id) {
        return fail(prevState, 'NOT_YOUR_TURN', 'Estos cofres pertenecen a otro jugador.');
      }
      const idx = command.chestIndex;
      if (idx !== 0 && idx !== 1 && idx !== 2) {
        return fail(prevState, 'INVALID_CHEST', 'Cofre no válido.');
      }
      const chest = state.pendingChest;
      const prize = chest.prizes[idx];
      state.pendingChest = null;
      actor.cash += prize;

      pushEvent(state, newEvents, {
        type: 'chest_won',
        actorId: actor.id,
        tileIndex: chest.tileIndex,
        amount: prize,
        message: `¡${actor.name} abre un cofre y gana +${prize} €!`,
      });
      pushEvent(state, newEvents, {
        type: 'cash_delta',
        actorId: actor.id,
        amount: prize,
        message: `+${prize} € del cofre del tesoro.`,
      });
      advancePhaseAfterResolution(state, city, newEvents);

      state.seq += 1;
      return { ok: true, state, newEvents };
    }

    case 'card_roulette_done': {
      if (state.phase !== 'card_roulette' || !state.pendingCard) {
        return fail(prevState, 'WRONG_PHASE', 'No hay ruleta activa.');
      }
      if (state.pendingCard.playerId !== actor.id) {
        return fail(prevState, 'WRONG_ACTOR', 'Solo el jugador activo puede continuar.');
      }
      state.pendingCard.stage = 'reveal';
      state.phase = 'card_reveal';
      state.seq += 1;
      return { ok: true, state, newEvents };
    }

    case 'resolve_card': {
      if (state.phase !== 'card_reveal' || !state.pendingCard) {
        return fail(prevState, 'WRONG_PHASE', 'No hay tarjeta pendiente de resolver.');
      }
      if (state.pendingCard.playerId !== actor.id) {
        return fail(prevState, 'WRONG_ACTOR', 'Solo el jugador activo puede resolver la tarjeta.');
      }

      const { card, deck } = state.pendingCard;
      state.pendingCard = null;

      pushEvent(state, newEvents, {
        type: 'card_resolved',
        actorId: actor.id,
        message: card.text,
      });

      switch (card.action) {
        case 'cash': {
          const amt = card.amount ?? 0;
          if (amt >= 0) {
            actor.cash += amt;
            pushEvent(state, newEvents, {
              type: 'cash_delta',
              actorId: actor.id,
              amount: amt,
              message: `${actor.name} recibe ${amt} €.`,
            });
            advancePhaseAfterResolution(state, city, newEvents);
          } else {
            const paid = chargeOrCreateDebt(
              state,
              city,
              actor,
              'bank',
              -amt,
              card.text,
              card.contributes_to_pot === true,
              state.pendingExtraRoll ? 'awaiting_roll' : 'turn_end',
              newEvents,
            );
            if (paid) {
              advancePhaseAfterResolution(state, city, newEvents);
            }
          }
          break;
        }

        case 'repairs': {
          const { houses, hotels } = countPlayerBuildings(state, actor.id);
          const cost = houses * (card.house ?? 0) + hotels * (card.hotel ?? 0);
          if (cost <= 0) {
            advancePhaseAfterResolution(state, city, newEvents);
          } else {
            const paid = chargeOrCreateDebt(
              state,
              city,
              actor,
              'bank',
              cost,
              `Reparaciones (${houses} casas, ${hotels} hoteles)`,
              false,
              state.pendingExtraRoll ? 'awaiting_roll' : 'turn_end',
              newEvents,
            );
            if (paid) {
              advancePhaseAfterResolution(state, city, newEvents);
            }
          }
          break;
        }

        case 'advance': {
          const target = card.target ?? 0;
          movePlayerAdvanceTo(state, city, actor, target, newEvents);
          resolveLandingTile(state, city, actor, newEvents);
          break;
        }

        case 'advance_nearest_rail': {
          const { targetIndex, passedStart } = findNearestTileOfGroup(city, actor.position, 'rail');
          const fromTile = actor.position;
          actor.position = targetIndex;
          pushEvent(state, newEvents, {
            type: 'player_moved',
            actorId: actor.id,
            fromTile,
            toTile: targetIndex,
            backward: false,
            message: `${actor.name} avanza a ${city.tiles[targetIndex].name}.`,
          });
          if (passedStart) {
            actor.cash += city.start_bonus;
            pushEvent(state, newEvents, {
              type: 'passed_start',
              actorId: actor.id,
              amount: city.start_bonus,
              message: `${actor.name} pasa por Salida y cobra ${city.start_bonus} €.`,
            });
          }
          state.specialRentOverride = { tileIndex: targetIndex, railMultiplier: 2 };
          resolveLandingTile(state, city, actor, newEvents);
          break;
        }

        case 'advance_nearest_utility': {
          const { targetIndex, passedStart } = findNearestTileOfGroup(
            city,
            actor.position,
            'utility',
          );
          const fromTile = actor.position;
          actor.position = targetIndex;
          pushEvent(state, newEvents, {
            type: 'player_moved',
            actorId: actor.id,
            fromTile,
            toTile: targetIndex,
            backward: false,
            message: `${actor.name} avanza a ${city.tiles[targetIndex].name}.`,
          });
          if (passedStart) {
            actor.cash += city.start_bonus;
            pushEvent(state, newEvents, {
              type: 'passed_start',
              actorId: actor.id,
              amount: city.start_bonus,
              message: `${actor.name} pasa por Salida y cobra ${city.start_bonus} €.`,
            });
          }
          state.specialRentOverride = { tileIndex: targetIndex, utilityMultiplier: 10 };
          resolveLandingTile(state, city, actor, newEvents);
          break;
        }

        case 'jail': {
          sendPlayerToJail(state, actor, 'tarjeta', newEvents);
          advancePhaseAfterResolution(state, city, newEvents);
          break;
        }

        case 'jail_card': {
          actor.jailCards.push({ deck, cardId: card.id });
          advancePhaseAfterResolution(state, city, newEvents);
          break;
        }

        case 'back': {
          const steps = card.steps ?? 3;
          const total = city.tiles.length;
          const target = (actor.position - steps + total) % total;
          movePlayerBackward(state, city, actor, target, newEvents);
          resolveLandingTile(state, city, actor, newEvents);
          break;
        }

        case 'back_to': {
          const target = card.target ?? 1;
          movePlayerBackward(state, city, actor, target, newEvents);
          resolveLandingTile(state, city, actor, newEvents);
          break;
        }

        case 'collect_each': {
          const amt = card.amount ?? 10;
          const others = getActivePlayers(state)
            .filter((p) => p.id !== actor.id)
            .map((p) => p.id);
          continueCollectEach(state, city, actor.id, others, amt, newEvents);
          break;
        }

        case 'choice_chance': {
          if (command.choice === 'draw_luck') {
            drawCardFromDeck(state, 'luck', actor.id, newEvents);
          } else {
            const paid = chargeOrCreateDebt(
              state,
              city,
              actor,
              'bank',
              10,
              'Multa de Caja de comunidad',
              true,
              state.pendingExtraRoll ? 'awaiting_roll' : 'turn_end',
              newEvents,
            );
            if (paid) {
              advancePhaseAfterResolution(state, city, newEvents);
            }
          }
          break;
        }
      }

      state.seq += 1;
      return { ok: true, state, newEvents };
    }

    case 'build_property': {
      if (!canPlayerManageProperties(state, actor.id)) {
        return fail(prevState, 'CANNOT_MANAGE', 'No puedes construir en este momento.');
      }
      if (state.phase === 'debt') {
        return fail(prevState, 'IN_DEBT', 'Salda tu deuda antes de construir.');
      }
      const check = canBuildOnTile(state, city, actor.id, command.tileIndex);
      if (!check.ok) {
        return fail(prevState, 'CANNOT_BUILD', check.reason ?? 'No se puede construir.');
      }
      const prop = state.properties[command.tileIndex];
      const tile = city.tiles[command.tileIndex];
      actor.cash -= check.cost;
      prop.level += 1;

      pushEvent(state, newEvents, {
        type: 'built',
        actorId: actor.id,
        tileIndex: command.tileIndex,
        amount: check.cost,
        message:
          prop.level === 5
            ? `${actor.name} construye un hotel en ${tile.name}.`
            : `${actor.name} construye casa ${prop.level} en ${tile.name}.`,
      });
      pushEvent(state, newEvents, {
        type: 'cash_delta',
        actorId: actor.id,
        amount: -check.cost,
        message: `-${check.cost} € en construcción.`,
      });

      state.seq += 1;
      return { ok: true, state, newEvents };
    }

    case 'sell_building': {
      if (!canPlayerManageProperties(state, actor.id)) {
        return fail(prevState, 'CANNOT_MANAGE', 'No puedes vender edificios ahora.');
      }
      const check = canSellBuildingOnTile(state, city, actor.id, command.tileIndex);
      if (!check.ok) {
        return fail(prevState, 'CANNOT_SELL', check.reason ?? 'No se puede vender.');
      }
      const prop = state.properties[command.tileIndex];
      const tile = city.tiles[command.tileIndex];
      prop.level -= 1;
      actor.cash += check.refund;

      pushEvent(state, newEvents, {
        type: 'sold_building',
        actorId: actor.id,
        tileIndex: command.tileIndex,
        amount: check.refund,
        message: `${actor.name} vende un nivel en ${tile.name} por ${check.refund} €.`,
      });
      pushEvent(state, newEvents, {
        type: 'cash_delta',
        actorId: actor.id,
        amount: check.refund,
        message: `+${check.refund} € por venta de edificio.`,
      });

      state.seq += 1;
      return { ok: true, state, newEvents };
    }

    case 'mortgage_property': {
      if (!canPlayerManageProperties(state, actor.id)) {
        return fail(prevState, 'CANNOT_MANAGE', 'No puedes hipotecar ahora.');
      }
      const check = canMortgageTile(state, city, actor.id, command.tileIndex);
      if (!check.ok) {
        return fail(prevState, 'CANNOT_MORTGAGE', check.reason ?? 'No se puede hipotecar.');
      }
      const prop = state.properties[command.tileIndex];
      const tile = city.tiles[command.tileIndex];
      prop.mortgaged = true;
      actor.cash += check.value;

      pushEvent(state, newEvents, {
        type: 'mortgaged',
        actorId: actor.id,
        tileIndex: command.tileIndex,
        amount: check.value,
        message: `${actor.name} hipoteca ${tile.name} por ${check.value} €.`,
      });
      pushEvent(state, newEvents, {
        type: 'cash_delta',
        actorId: actor.id,
        amount: check.value,
        message: `+${check.value} € de hipoteca.`,
      });

      state.seq += 1;
      return { ok: true, state, newEvents };
    }

    case 'unmortgage_property': {
      if (!canPlayerManageProperties(state, actor.id)) {
        return fail(prevState, 'CANNOT_MANAGE', 'No puedes levantar hipoteca ahora.');
      }
      if (state.phase === 'debt') {
        return fail(prevState, 'IN_DEBT', 'Salda primero tu deuda pendiente.');
      }
      const check = canUnmortgageTile(state, city, actor.id, command.tileIndex);
      if (!check.ok) {
        return fail(prevState, 'CANNOT_UNMORTGAGE', check.reason ?? 'No se puede levantar.');
      }
      const prop = state.properties[command.tileIndex];
      const tile = city.tiles[command.tileIndex];
      actor.cash -= check.cost;
      prop.mortgaged = false;

      pushEvent(state, newEvents, {
        type: 'unmortgaged',
        actorId: actor.id,
        tileIndex: command.tileIndex,
        amount: check.cost,
        message: `${actor.name} levanta la hipoteca de ${tile.name} por ${check.cost} €.`,
      });
      pushEvent(state, newEvents, {
        type: 'cash_delta',
        actorId: actor.id,
        amount: -check.cost,
        message: `-${check.cost} € al levantar hipoteca.`,
      });

      state.seq += 1;
      return { ok: true, state, newEvents };
    }

    case 'pay_debt': {
      if (state.phase !== 'debt' || !state.debt || state.debt.debtorId !== actor.id) {
        return fail(prevState, 'NO_DEBT', 'No tienes ninguna deuda pendiente.');
      }
      const debt = state.debt;
      if (actor.cash < debt.amount) {
        return fail(prevState, 'INSUFFICIENT_FUNDS', 'Aún no tienes saldo suficiente para pagar.');
      }

      actor.cash -= debt.amount;
      pushEvent(state, newEvents, {
        type: 'debt_paid',
        actorId: actor.id,
        targetId: debt.creditorId === 'bank' ? undefined : debt.creditorId,
        amount: debt.amount,
        message: `${actor.name} salda la deuda de ${debt.amount} €.`,
      });
      pushEvent(state, newEvents, {
        type: 'cash_delta',
        actorId: actor.id,
        amount: -debt.amount,
        message: `-${debt.amount} € de deuda saldada.`,
      });

      if (debt.creditorId === 'bank') {
        if (debt.contributesToPot && state.settings.parkingPotEnabled) {
          state.parkingPot += debt.amount;
        }
      } else {
        const creditor = findPlayer(state, debt.creditorId);
        if (creditor && !creditor.bankrupt) {
          creditor.cash += debt.amount;
          pushEvent(state, newEvents, {
            type: 'cash_delta',
            actorId: creditor.id,
            amount: debt.amount,
            message: `+${debt.amount} € cobrados de deuda.`,
          });
        }
      }

      state.debt = null;

      if (debt.resumePhase === 'post_jail_move') {
        actor.inJail = false;
        actor.jailTurns = 0;
        const steps = debt.pendingJailMoveSteps ?? 0;
        movePlayerForward(state, city, actor, steps, newEvents);
        resolveLandingTile(state, city, actor, newEvents);
      } else if (debt.resumePhase === 'collect_each_continue') {
        continueCollectEach(
          state,
          city,
          debt.pendingCollectBeneficiaryId ?? getCurrentPlayer(state).id,
          debt.pendingCollectRemainingIds ?? [],
          debt.pendingCollectAmount ?? 10,
          newEvents,
        );
      } else {
        advancePhaseAfterResolution(state, city, newEvents);
      }

      state.seq += 1;
      return { ok: true, state, newEvents };
    }

    case 'declare_bankruptcy': {
      if (state.phase !== 'debt' || !state.debt || state.debt.debtorId !== actor.id) {
        return fail(prevState, 'NO_DEBT', 'Solo puedes declararte en quiebra con una deuda impagable.');
      }
      const debt = state.debt;
      const maxLiquidable = calculateMaxLiquidableCash(state, actor.id, city);
      if (maxLiquidable >= debt.amount) {
        return fail(
          prevState,
          'CAN_LIQUIDATE',
          'Aún puedes vender edificios o hipotecar propiedades para pagar la deuda.',
        );
      }

      // Auto-liquidate any remaining buildings first so properties transfer cleanly
      let extraLiquidationCash = 0;
      for (const prop of Object.values(state.properties)) {
        if (prop.ownerId === actor.id && prop.level > 0) {
          const tile = city.tiles[prop.tileIndex];
          extraLiquidationCash += prop.level * getBuildingSellRefund(tile.build_cost ?? 0);
          prop.level = 0;
        }
      }

      const totalRemainingCash = actor.cash + extraLiquidationCash;
      actor.cash = 0;
      actor.bankrupt = true;
      state.debt = null;

      pushEvent(state, newEvents, {
        type: 'bankruptcy',
        actorId: actor.id,
        targetId: debt.creditorId === 'bank' ? undefined : debt.creditorId,
        message: `${actor.name} se declara en quiebra.`,
      });

      if (debt.creditorId === 'bank') {
        // Return jail cards to bottom of their original decks
        while (actor.jailCards.length > 0) {
          const card = actor.jailCards.shift()!;
          state.decks[card.deck].push(card.cardId);
        }
        // Release properties and queue for auction
        const auctionTiles: number[] = [];
        for (const prop of Object.values(state.properties)) {
          if (prop.ownerId === actor.id) {
            prop.ownerId = null;
            prop.mortgaged = false;
            prop.level = 0;
            auctionTiles.push(prop.tileIndex);
          }
        }
        auctionTiles.sort((a, b) => a - b);
        state.bankruptcyAuctionQueue.push(...auctionTiles);

        if (!checkLastSurvivor(state, city, newEvents)) {
          processBankruptcyAuctionQueue(state, city, newEvents);
        }
      } else {
        const creditor = findPlayer(state, debt.creditorId);
        if (creditor && !creditor.bankrupt) {
          if (totalRemainingCash > 0) {
            creditor.cash += totalRemainingCash;
            pushEvent(state, newEvents, {
              type: 'cash_delta',
              actorId: creditor.id,
              amount: totalRemainingCash,
              message: `${creditor.name} recibe ${totalRemainingCash} € de la quiebra.`,
            });
          }
          while (actor.jailCards.length > 0) {
            creditor.jailCards.push(actor.jailCards.shift()!);
          }
          const inheritedMortgages: PendingMortgageTransfer[] = [];
          for (const prop of Object.values(state.properties)) {
            if (prop.ownerId === actor.id) {
              prop.ownerId = creditor.id;
              if (prop.mortgaged) {
                const tile = city.tiles[prop.tileIndex];
                const mVal = tile.mortgage ?? 0;
                inheritedMortgages.push({
                  tileIndex: prop.tileIndex,
                  recipientId: creditor.id,
                  interestCost: getMortgageInterest(mVal),
                  unmortgageCost: getUnmortgageCost(mVal),
                });
              }
            }
          }
          state.mortgageTransfers.push(...inheritedMortgages);
        }

        if (!checkLastSurvivor(state, city, newEvents)) {
          if (debt.resumePhase === 'collect_each_continue') {
            continueCollectEach(
              state,
              city,
              debt.pendingCollectBeneficiaryId ?? getCurrentPlayer(state).id,
              debt.pendingCollectRemainingIds ?? [],
              debt.pendingCollectAmount ?? 10,
              newEvents,
            );
          } else {
            advancePhaseAfterResolution(state, city, newEvents);
          }
        }
      }

      state.seq += 1;
      return { ok: true, state, newEvents };
    }

    case 'resolve_mortgage_transfer': {
      if (state.phase !== 'mortgage_transfer' || state.mortgageTransfers.length === 0) {
        return fail(prevState, 'WRONG_PHASE', 'No hay hipotecas heredadas por resolver.');
      }
      const currentTransfer = state.mortgageTransfers[0];
      if (currentTransfer.recipientId !== actor.id || currentTransfer.tileIndex !== command.tileIndex) {
        return fail(prevState, 'INVALID_TRANSFER', 'Hipoteca o destinatario incorrectos.');
      }

      const prop = state.properties[currentTransfer.tileIndex];
      const tile = city.tiles[currentTransfer.tileIndex];

      if (command.unmortgageNow) {
        if (actor.cash < currentTransfer.unmortgageCost) {
          return fail(
            prevState,
            'INSUFFICIENT_FUNDS',
            'No tienes saldo suficiente para levantar la hipoteca ahora.',
          );
        }
        actor.cash -= currentTransfer.unmortgageCost;
        prop.mortgaged = false;
        state.mortgageTransfers.shift();
        pushEvent(state, newEvents, {
          type: 'unmortgaged',
          actorId: actor.id,
          tileIndex: tile.index,
          amount: currentTransfer.unmortgageCost,
          message: `${actor.name} levanta la hipoteca recibida en ${tile.name} por ${currentTransfer.unmortgageCost} €.`,
        });
      } else {
        state.mortgageTransfers.shift();
        const paid = chargeOrCreateDebt(
          state,
          city,
          actor,
          'bank',
          currentTransfer.interestCost,
          `Interés 10 % por hipoteca recibida en ${tile.name}`,
          false,
          state.mortgageTransferReturnPhase === 'awaiting_roll' ? 'awaiting_roll' : 'turn_end',
          newEvents,
        );
        if (!paid) {
          state.seq += 1;
          return { ok: true, state, newEvents };
        }
      }

      if (state.mortgageTransfers.length === 0) {
        const ret = state.mortgageTransferReturnPhase ?? 'turn_end';
        state.mortgageTransferReturnPhase = null;
        if (ret === 'awaiting_roll' || ret === 'turn_end') {
          state.phase = ret;
        } else {
          advancePhaseAfterResolution(state, city, newEvents);
        }
      }

      state.seq += 1;
      return { ok: true, state, newEvents };
    }

    case 'propose_trade': {
      if (
        state.phase !== 'awaiting_roll' &&
        state.phase !== 'turn_end' &&
        state.phase !== 'debt'
      ) {
        return fail(prevState, 'WRONG_PHASE', 'No se puede negociar en esta fase.');
      }
      const allowedProposer =
        state.phase === 'debt' ? state.debt?.debtorId : getCurrentPlayer(state).id;
      if (allowedProposer !== actor.id) {
        return fail(prevState, 'WRONG_TURN', 'Solo el jugador activo puede proponer un trato.');
      }
      const target = findPlayer(state, command.toPlayerId);
      if (!target || target.bankrupt || target.id === actor.id) {
        return fail(prevState, 'INVALID_TARGET', 'Destinatario de negociación no válido.');
      }
      const offerCash = Math.max(0, Math.floor(command.offerCash));
      const requestCash = Math.max(0, Math.floor(command.requestCash));
      const offerTiles = Array.from(new Set(command.offerTiles));
      const requestTiles = Array.from(new Set(command.requestTiles));
      const offerJailCards = Math.max(0, Math.floor(command.offerJailCards));
      const requestJailCards = Math.max(0, Math.floor(command.requestJailCards));

      if (
        offerCash === 0 &&
        requestCash === 0 &&
        offerTiles.length === 0 &&
        requestTiles.length === 0 &&
        offerJailCards === 0 &&
        requestJailCards === 0
      ) {
        return fail(prevState, 'EMPTY_TRADE', 'El trato no puede estar vacío.');
      }

      if (actor.cash < offerCash || target.cash < requestCash) {
        return fail(prevState, 'INSUFFICIENT_FUNDS', 'Saldo insuficiente para el trato.');
      }
      if (actor.jailCards.length < offerJailCards || target.jailCards.length < requestJailCards) {
        return fail(prevState, 'INSUFFICIENT_JAIL_CARDS', 'Tarjetas de prisión insuficientes.');
      }

      for (const idx of offerTiles) {
        const prop = state.properties[idx];
        const tile = city.tiles[idx];
        if (!prop || prop.ownerId !== actor.id) {
          return fail(prevState, 'NOT_OWNER', 'No posees alguna propiedad ofrecida.');
        }
        if (tile?.group && groupHasBuildings(state, city, tile.group)) {
          return fail(
            prevState,
            'GROUP_HAS_BUILDINGS',
            `Vende antes los edificios del grupo de ${tile.name}.`,
          );
        }
      }
      for (const idx of requestTiles) {
        const prop = state.properties[idx];
        const tile = city.tiles[idx];
        if (!prop || prop.ownerId !== target.id) {
          return fail(prevState, 'NOT_OWNER', 'El otro jugador no posee alguna propiedad solicitada.');
        }
        if (tile?.group && groupHasBuildings(state, city, tile.group)) {
          return fail(
            prevState,
            'GROUP_HAS_BUILDINGS',
            `El grupo de ${tile.name} tiene edificios construidos.`,
          );
        }
      }

      state.tradeOffer = {
        id: `trade_${state.seq + 1}`,
        fromPlayerId: actor.id,
        toPlayerId: target.id,
        offerCash,
        requestCash,
        offerTiles,
        requestTiles,
        offerJailCards,
        requestJailCards,
        returnPhase: state.phase,
      };
      state.phase = 'trade_offer';

      pushEvent(state, newEvents, {
        type: 'trade_proposed',
        actorId: actor.id,
        targetId: target.id,
        message: `${actor.name} propone un trato a ${target.name}.`,
      });

      state.seq += 1;
      return { ok: true, state, newEvents };
    }

    case 'respond_trade': {
      if (state.phase !== 'trade_offer' || !state.tradeOffer) {
        return fail(prevState, 'NO_TRADE', 'No hay trato pendiente.');
      }
      const offer = state.tradeOffer;
      if (offer.toPlayerId !== actor.id) {
        return fail(prevState, 'NOT_RECIPIENT', 'Solo el receptor puede responder al trato.');
      }

      const proposer = findPlayer(state, offer.fromPlayerId);
      const returnPhase = offer.returnPhase;
      state.tradeOffer = null;

      if (!command.accept || !proposer || proposer.bankrupt) {
        state.phase = returnPhase;
        pushEvent(state, newEvents, {
          type: 'trade_rejected',
          actorId: actor.id,
          targetId: offer.fromPlayerId,
          message: `${actor.name} rechaza el trato.`,
        });
        state.seq += 1;
        return { ok: true, state, newEvents };
      }

      // Re-validate atomically before applying
      if (proposer.cash < offer.offerCash || actor.cash < offer.requestCash) {
        return fail(prevState, 'INSUFFICIENT_FUNDS', 'Saldo insuficiente para completar el trato.');
      }
      if (
        proposer.jailCards.length < offer.offerJailCards ||
        actor.jailCards.length < offer.requestJailCards
      ) {
        return fail(prevState, 'INSUFFICIENT_JAIL_CARDS', 'Tarjetas insuficientes.');
      }
      for (const idx of offer.offerTiles) {
        const prop = state.properties[idx];
        const tile = city.tiles[idx];
        if (!prop || prop.ownerId !== proposer.id) {
          return fail(prevState, 'NOT_OWNER', 'Propiedad ofrecida ya no pertenece al oferente.');
        }
        if (tile?.group && groupHasBuildings(state, city, tile.group)) {
          return fail(prevState, 'GROUP_HAS_BUILDINGS', 'No se pueden transferir grupos con edificios.');
        }
      }
      for (const idx of offer.requestTiles) {
        const prop = state.properties[idx];
        const tile = city.tiles[idx];
        if (!prop || prop.ownerId !== actor.id) {
          return fail(prevState, 'NOT_OWNER', 'Propiedad solicitada ya no te pertenece.');
        }
        if (tile?.group && groupHasBuildings(state, city, tile.group)) {
          return fail(prevState, 'GROUP_HAS_BUILDINGS', 'No se pueden transferir grupos con edificios.');
        }
      }

      // Atomic transfer
      proposer.cash = proposer.cash - offer.offerCash + offer.requestCash;
      actor.cash = actor.cash - offer.requestCash + offer.offerCash;

      for (let i = 0; i < offer.offerJailCards; i++) {
        actor.jailCards.push(proposer.jailCards.shift()!);
      }
      for (let i = 0; i < offer.requestJailCards; i++) {
        proposer.jailCards.push(actor.jailCards.shift()!);
      }

      const transfers: PendingMortgageTransfer[] = [];
      for (const idx of offer.offerTiles) {
        const prop = state.properties[idx];
        prop.ownerId = actor.id;
        if (prop.mortgaged) {
          const mVal = city.tiles[idx].mortgage ?? 0;
          transfers.push({
            tileIndex: idx,
            recipientId: actor.id,
            interestCost: getMortgageInterest(mVal),
            unmortgageCost: getUnmortgageCost(mVal),
          });
        }
      }
      for (const idx of offer.requestTiles) {
        const prop = state.properties[idx];
        prop.ownerId = proposer.id;
        if (prop.mortgaged) {
          const mVal = city.tiles[idx].mortgage ?? 0;
          transfers.push({
            tileIndex: idx,
            recipientId: proposer.id,
            interestCost: getMortgageInterest(mVal),
            unmortgageCost: getUnmortgageCost(mVal),
          });
        }
      }

      pushEvent(state, newEvents, {
        type: 'trade_accepted',
        actorId: actor.id,
        targetId: proposer.id,
        message: `${actor.name} acepta el trato con ${proposer.name}.`,
      });

      if (transfers.length > 0) {
        state.mortgageTransfers.push(...transfers);
        state.mortgageTransferReturnPhase = returnPhase;
        state.phase = 'mortgage_transfer';
      } else {
        state.phase = returnPhase;
      }

      state.seq += 1;
      return { ok: true, state, newEvents };
    }

    case 'end_turn': {
      if (state.phase !== 'turn_end' || getCurrentPlayer(state).id !== actor.id) {
        return fail(prevState, 'WRONG_PHASE', 'No puedes finalizar el turno ahora.');
      }
      advanceToNextPlayerTurn(state, city, newEvents);
      state.seq += 1;
      return { ok: true, state, newEvents };
    }
  }
}
