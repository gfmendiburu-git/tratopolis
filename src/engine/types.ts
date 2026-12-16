import type { AtmosphereId, MovementStyleId } from '../data/palette';
import type { CardDeckId, DeckCardDefinition, RouletteCategoryId } from '../data/types';

export type GamePhase =
  | 'order_roll'
  | 'awaiting_roll'
  | 'buy_decision'
  | 'auction'
  | 'tax_choice'
  | 'bonus_chest'
  | 'card_roulette'
  | 'card_reveal'
  | 'debt'
  | 'mortgage_transfer'
  | 'trade_offer'
  | 'turn_end'
  | 'game_over';

export interface MatchSettings {
  roomName: string;
  cityId: string;
  maxPlayers: 2 | 3 | 4;
  timeLimitMinutes: number; // 0..240, 0 = unlimited
  movementStyle: MovementStyleId;
  atmosphere: AtmosphereId;
  parkingPotEnabled: boolean;
  isPrivate: boolean;
}

export interface PlayerSetup {
  id: string;
  name: string;
  characterId: string;
  isHost?: boolean;
  isBot?: boolean;
}

export interface RetainedJailCard {
  deck: CardDeckId;
  cardId: string;
}

export interface PlayerState {
  id: string;
  name: string;
  characterId: string;
  cash: number;
  position: number;
  inJail: boolean;
  jailTurns: number;
  jailCards: RetainedJailCard[];
  bankrupt: boolean;
  doublesCount: number;
  isBot?: boolean;
}

export interface PropertyState {
  tileIndex: number;
  ownerId: string | null;
  level: number; // 0..4 houses, 5 = hotel
  mortgaged: boolean;
}

export interface OrderRollState {
  contenders: string[];
  rolls: Record<string, [number, number]>;
  round: number;
}

export interface AuctionState {
  tileIndex: number;
  currentBid: number;
  highestBidderId: string | null;
  activePlayerIds: string[];
  currentBidderIndex: number;
  reason: 'declined_buy' | 'bankruptcy';
  resumePhaseAfterAuction: 'turn_end' | 'awaiting_roll' | 'bankruptcy_queue';
}

export interface PendingCardState {
  card: DeckCardDefinition;
  deck: CardDeckId;
  rouletteCategory: RouletteCategoryId;
  stage: 'roulette' | 'reveal';
  playerId: string;
}

export interface DebtState {
  debtorId: string;
  creditorId: string | 'bank';
  amount: number;
  reason: string;
  contributesToPot: boolean;
  resumePhase: 'turn_end' | 'awaiting_roll' | 'post_jail_move' | 'collect_each_continue';
  pendingJailMoveSteps?: number;
  pendingCollectRemainingIds?: string[];
  pendingCollectAmount?: number;
  pendingCollectBeneficiaryId?: string;
}

export interface PendingMortgageTransfer {
  tileIndex: number;
  recipientId: string;
  interestCost: number;
  unmortgageCost: number;
}

export interface TradeOfferState {
  id: string;
  fromPlayerId: string;
  toPlayerId: string;
  offerCash: number;
  requestCash: number;
  offerTiles: number[];
  requestTiles: number[];
  offerJailCards: number;
  requestJailCards: number;
  returnPhase: 'awaiting_roll' | 'turn_end' | 'debt';
}

export interface DiceRollResult {
  d1: number;
  d2: number;
  sum: number;
  isDouble: boolean;
  rollId: number;
  rollerId: string;
  purpose: 'order' | 'move' | 'jail_escape';
}

export interface GameEvent {
  id: number;
  type:
    | 'order_rolled'
    | 'order_decided'
    | 'dice_rolled'
    | 'player_moved'
    | 'passed_start'
    | 'property_bought'
    | 'auction_started'
    | 'auction_bid'
    | 'auction_passed'
    | 'auction_won'
    | 'auction_unsold'
    | 'rent_paid'
    | 'tax_paid'
    | 'parking_pot_won'
    | 'chest_won'
    | 'card_drawn'
    | 'card_resolved'
    | 'built'
    | 'sold_building'
    | 'mortgaged'
    | 'unmortgaged'
    | 'sent_to_jail'
    | 'left_jail'
    | 'debt_created'
    | 'debt_paid'
    | 'bankruptcy'
    | 'trade_proposed'
    | 'trade_accepted'
    | 'trade_rejected'
    | 'turn_started'
    | 'time_expired'
    | 'game_over'
    | 'cash_delta';
  actorId?: string;
  targetId?: string;
  tileIndex?: number;
  amount?: number;
  fromTile?: number;
  toTile?: number;
  backward?: boolean;
  directToJail?: boolean;
  message: string;
}

export interface PendingChestState {
  playerId: string;
  tileIndex: number;
  title: string;
  prizes: [number, number, number];
}

export interface GameOverSummary {
  reason: 'last_survivor' | 'time_limit';
  winnerIds: string[];
  isTie: boolean;
  standings: Array<{
    playerId: string;
    name: string;
    bankrupt: boolean;
    netWorth: number;
    cash: number;
    propertyCount: number;
  }>;
}

export interface GameState {
  seed: number;
  rngState: number;
  seq: number;
  eventCounter: number;
  cityId: string;
  settings: MatchSettings;
  phase: GamePhase;
  turnNumber: number;
  currentPlayerIndex: number;
  players: PlayerState[];
  properties: Record<number, PropertyState>;
  decks: Record<CardDeckId, string[]>; // Card IDs remaining in each deck
  parkingPot: number;
  lastDice: DiceRollResult | null;
  pendingExtraRoll: boolean;
  orderRoll: OrderRollState | null;
  auction: AuctionState | null;
  bankruptcyAuctionQueue: number[];
  pendingBuyTile: number | null;
  pendingTaxTile: number | null;
  pendingChest: PendingChestState | null;
  pendingCard: PendingCardState | null;
  debt: DebtState | null;
  mortgageTransfers: PendingMortgageTransfer[];
  mortgageTransferReturnPhase: GamePhase | null;
  tradeOffer: TradeOfferState | null;
  specialRentOverride: {
    tileIndex: number;
    railMultiplier?: number;
    utilityMultiplier?: number;
  } | null;
  elapsedSeconds: number;
  timeExpired: boolean;
  gameOver: GameOverSummary | null;
  events: GameEvent[];
}

export type GameCommand =
  | { type: 'roll_order'; actorId: string }
  | { type: 'roll_dice'; actorId: string }
  | { type: 'jail_pay'; actorId: string }
  | { type: 'jail_use_card'; actorId: string }
  | { type: 'buy_property'; actorId: string }
  | { type: 'start_auction'; actorId: string }
  | { type: 'auction_bid'; actorId: string; amount: number }
  | { type: 'auction_pass'; actorId: string }
  | {
      type: 'choose_tax';
      actorId: string;
      mode: 'fixed' | 'percent' | 'minigame';
      tier?: 'gold' | 'silver' | 'full';
    }
  | { type: 'pick_chest'; actorId: string; chestIndex: 0 | 1 | 2 }
  | { type: 'card_roulette_done'; actorId: string }
  | { type: 'resolve_card'; actorId: string; choice?: 'pay_fine' | 'draw_luck' }
  | { type: 'build_property'; actorId: string; tileIndex: number }
  | { type: 'sell_building'; actorId: string; tileIndex: number }
  | { type: 'mortgage_property'; actorId: string; tileIndex: number }
  | { type: 'unmortgage_property'; actorId: string; tileIndex: number }
  | { type: 'pay_debt'; actorId: string }
  | { type: 'declare_bankruptcy'; actorId: string }
  | { type: 'resolve_mortgage_transfer'; actorId: string; tileIndex: number; unmortgageNow: boolean }
  | {
      type: 'propose_trade';
      actorId: string;
      toPlayerId: string;
      offerCash: number;
      requestCash: number;
      offerTiles: number[];
      requestTiles: number[];
      offerJailCards: number;
      requestJailCards: number;
    }
  | { type: 'respond_trade'; actorId: string; accept: boolean }
  | { type: 'end_turn'; actorId: string }
  | { type: 'tick_time'; actorId: string; deltaSeconds: number };

export interface CommandResult {
  ok: boolean;
  error?: string;
  code?: string;
  state: GameState;
  newEvents: GameEvent[];
}
