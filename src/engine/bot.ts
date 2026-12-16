import { getCityData } from '../data';
import type { NormalizedCityData, PropertyGroupId, TileDefinition } from '../data/types';
import {
  calculateMaxLiquidableCash,
  canBuildOnTile,
  canMortgageTile,
  canSellBuildingOnTile,
  canUnmortgageTile,
  getGroupTiles,
  getPlayerProperties,
  ownsFullGroup,
} from './economy';
import { getExpectedActorIds } from './engine';
import type { GameCommand, GameState } from './types';

function countOwnedInGroup(
  state: GameState,
  city: NormalizedCityData,
  playerId: string,
  group: PropertyGroupId,
): { mine: number; others: number; total: number; maxOther: number } {
  const tiles = getGroupTiles(city, group);
  let mine = 0;
  let others = 0;
  const byOther = new Map<string, number>();
  for (const t of tiles) {
    const owner = state.properties[t.index]?.ownerId;
    if (!owner) continue;
    if (owner === playerId) {
      mine += 1;
    } else {
      others += 1;
      byOther.set(owner, (byOther.get(owner) ?? 0) + 1);
    }
  }
  let maxOther = 0;
  for (const count of byOther.values()) {
    if (count > maxOther) maxOther = count;
  }
  return { mine, others, total: tiles.length, maxOther };
}

function estimateTileValue(
  state: GameState,
  city: NormalizedCityData,
  botId: string,
  tile: TileDefinition,
): number {
  const base = tile.price ?? 100;
  if (!tile.group) return base;
  const stats = countOwnedInGroup(state, city, botId, tile.group);
  // High priority if acquiring completes bot's full group
  if (stats.mine === stats.total - 1 && stats.others === 0) {
    return Math.round(base * 1.45);
  }
  // Strong priority to block an opponent who is 1 away from a monopoly
  if (stats.maxOther === stats.total - 1 && stats.mine === 0) {
    return Math.round(base * 1.25);
  }
  if (tile.group === 'rail') {
    return Math.round(base * (1 + stats.mine * 0.15));
  }
  if (stats.mine > 0 && stats.others === 0) {
    return Math.round(base * 1.15);
  }
  return Math.round(base * 0.95);
}

function findBestBuildableTile(
  state: GameState,
  city: NormalizedCityData,
  botId: string,
  cashReserve: number,
): number | null {
  const player = state.players.find((p) => p.id === botId);
  if (!player) return null;
  const owned = getPlayerProperties(state, botId);

  let bestTile: number | null = null;
  let bestScore = -1;

  for (const prop of owned) {
    const check = canBuildOnTile(state, city, botId, prop.tileIndex);
    if (!check.ok) continue;
    if (player.cash - check.cost < cashReserve) continue;
    const tile = city.tiles[prop.tileIndex];
    // Prefer bringing groups up to level 3 (highest ROI sweet spot) and higher-value streets
    const levelBonus = prop.level < 3 ? 60 : prop.level === 3 ? 35 : 15;
    const score = levelBonus + (tile.price ?? 0) * 0.15 - prop.level * 8;
    if (score > bestScore) {
      bestScore = score;
      bestTile = prop.tileIndex;
    }
  }
  return bestTile;
}

function findBestUnmortgageTile(
  state: GameState,
  city: NormalizedCityData,
  botId: string,
  cashReserve: number,
): number | null {
  const player = state.players.find((p) => p.id === botId);
  if (!player) return null;
  const owned = getPlayerProperties(state, botId).filter((p) => p.mortgaged);
  let bestTile: number | null = null;
  let bestScore = -1;

  for (const prop of owned) {
    const check = canUnmortgageTile(state, city, botId, prop.tileIndex);
    if (!check.ok) continue;
    if (player.cash - check.cost < cashReserve) continue;
    const tile = city.tiles[prop.tileIndex];
    const monopolyBoost = tile.group && ownsFullGroup(state, city, botId, tile.group) ? 200 : 0;
    const score = monopolyBoost + (tile.price ?? 0);
    if (score > bestScore) {
      bestScore = score;
      bestTile = prop.tileIndex;
    }
  }
  return bestTile;
}

/**
 * Pure, deterministic AI decision engine for a bot player.
 * Never mutates state or consumes rules RNG; returns the next valid GameCommand for botPlayerId.
 */
export function decideBotCommand(
  state: GameState,
  botPlayerId: string,
  cityInput?: NormalizedCityData,
): GameCommand | null {
  if (state.phase === 'game_over') return null;

  const expected = getExpectedActorIds(state);
  if (!expected.includes(botPlayerId)) return null;

  const bot = state.players.find((p) => p.id === botPlayerId);
  if (!bot || bot.bankrupt) return null;

  const city = cityInput ?? getCityData(state.cityId);

  switch (state.phase) {
    case 'order_roll':
      return { type: 'roll_order', actorId: botPlayerId };

    case 'awaiting_roll': {
      if (bot.inJail) {
        if (bot.jailCards.length > 0) {
          return { type: 'jail_use_card', actorId: botPlayerId };
        }
        // Early/mid game with comfortable cash, pay 50 € to keep buying streets
        const unownedCount = Object.values(state.properties).filter((p) => !p.ownerId).length;
        if (bot.cash >= 260 && unownedCount >= 10) {
          return { type: 'jail_pay', actorId: botPlayerId };
        }
      }
      return { type: 'roll_dice', actorId: botPlayerId };
    }

    case 'buy_decision': {
      if (state.pendingBuyTile === null) return null;
      const tile = city.tiles[state.pendingBuyTile];
      const price = tile.price ?? 0;
      if (bot.cash < price) {
        return { type: 'start_auction', actorId: botPlayerId };
      }
      const value = estimateTileValue(state, city, botPlayerId, tile);
      const remaining = bot.cash - price;
      // Buy if it leaves a tiny safety buffer OR if it's a high-strategic monopoly/block tile
      if (remaining >= 80 || value >= price * 1.15 || state.turnNumber <= 12) {
        return { type: 'buy_property', actorId: botPlayerId };
      }
      return { type: 'start_auction', actorId: botPlayerId };
    }

    case 'auction': {
      const auction = state.auction;
      if (!auction) return null;
      const tile = city.tiles[auction.tileIndex];
      const maxWilling = Math.min(
        Math.max(0, bot.cash - 50),
        estimateTileValue(state, city, botPlayerId, tile),
      );
      const step = auction.currentBid < 100 ? 10 : 20;
      const nextBid = auction.currentBid === 0 ? Math.min(maxWilling, Math.max(20, Math.floor((tile.price ?? 60) * 0.5))) : auction.currentBid + step;
      if (nextBid > auction.currentBid && nextBid <= maxWilling && nextBid <= bot.cash) {
        return { type: 'auction_bid', actorId: botPlayerId, amount: nextBid };
      }
      return { type: 'auction_pass', actorId: botPlayerId };
    }

    case 'tax_choice': {
      const tile = state.pendingTaxTile !== null ? city.tiles[state.pendingTaxTile] : null;
      const tiers: Array<'gold' | 'silver' | 'full'> = ['silver', 'gold', 'silver', 'full'];
      const tier = tiers[Math.abs(state.rngState + state.turnNumber) % tiers.length];
      if (!tile?.tax_choice) {
        return {
          type: 'choose_tax',
          actorId: botPlayerId,
          mode: 'minigame',
          tier,
        };
      }
      return {
        type: 'choose_tax',
        actorId: botPlayerId,
        mode: 'minigame',
        tier,
      };
    }

    case 'bonus_chest': {
      const chestIndex = (Math.abs(state.turnNumber + state.seq) % 3) as 0 | 1 | 2;
      return {
        type: 'pick_chest',
        actorId: botPlayerId,
        chestIndex,
      };
    }

    case 'card_roulette':
      return { type: 'card_roulette_done', actorId: botPlayerId };

    case 'card_reveal': {
      const card = state.pendingCard?.card;
      if (card?.action === 'choice_chance') {
        return {
          type: 'resolve_card',
          actorId: botPlayerId,
          choice: bot.cash >= 60 ? 'pay_fine' : 'draw_luck',
        };
      }
      return { type: 'resolve_card', actorId: botPlayerId };
    }

    case 'mortgage_transfer': {
      const item = state.mortgageTransfers[0];
      if (!item) return null;
      const unmortgageNow = bot.cash - item.unmortgageCost >= 220;
      return {
        type: 'resolve_mortgage_transfer',
        actorId: botPlayerId,
        tileIndex: item.tileIndex,
        unmortgageNow,
      };
    }

    case 'debt': {
      const debt = state.debt;
      if (!debt || debt.debtorId !== botPlayerId) return null;

      if (bot.cash >= debt.amount) {
        return { type: 'pay_debt', actorId: botPlayerId };
      }

      const maxPossible = calculateMaxLiquidableCash(state, botPlayerId, city);
      if (maxPossible < debt.amount) {
        return { type: 'declare_bankruptcy', actorId: botPlayerId };
      }

      const owned = getPlayerProperties(state, botPlayerId);

      // 1. Prefer mortgaging standalone ungrouped properties first
      const nonGroupMortgage = owned.find((p) => {
        const tile = city.tiles[p.tileIndex];
        const isFull = tile.group ? ownsFullGroup(state, city, botPlayerId, tile.group) : false;
        return !isFull && canMortgageTile(state, city, botPlayerId, p.tileIndex).ok;
      });
      if (nonGroupMortgage) {
        return { type: 'mortgage_property', actorId: botPlayerId, tileIndex: nonGroupMortgage.tileIndex };
      }

      // 2. Sell buildings evenly if needed
      const sellable = owned
        .filter((p) => canSellBuildingOnTile(state, city, botPlayerId, p.tileIndex).ok)
        .sort((a, b) => b.level - a.level);
      if (sellable.length > 0) {
        return { type: 'sell_building', actorId: botPlayerId, tileIndex: sellable[0].tileIndex };
      }

      // 3. Mortgage any remaining mortgageable property
      const anyMortgage = owned.find((p) => canMortgageTile(state, city, botPlayerId, p.tileIndex).ok);
      if (anyMortgage) {
        return { type: 'mortgage_property', actorId: botPlayerId, tileIndex: anyMortgage.tileIndex };
      }

      return { type: 'declare_bankruptcy', actorId: botPlayerId };
    }

    case 'trade_offer': {
      const offer = state.tradeOffer;
      if (!offer || offer.toPlayerId !== botPlayerId) return null;

      // Evaluate offered value vs requested value from the bot's perspective
      let incomingValue = offer.offerCash + offer.offerJailCards * 50;
      let outgoingValue = offer.requestCash + offer.requestJailCards * 50;

      for (const idx of offer.offerTiles) {
        const tile = city.tiles[idx];
        const prop = state.properties[idx];
        const raw = estimateTileValue(state, city, botPlayerId, tile);
        incomingValue += prop?.mortgaged ? Math.round(raw * 0.65) : raw;
      }

      for (const idx of offer.requestTiles) {
        const tile = city.tiles[idx];
        const prop = state.properties[idx];
        let raw = estimateTileValue(state, city, botPlayerId, tile);
        // Reluctant to give away a property that completes the sender's monopoly!
        if (tile.group) {
          const senderStats = countOwnedInGroup(state, city, offer.fromPlayerId, tile.group);
          if (senderStats.mine >= senderStats.total - 1) {
            raw = Math.round(raw * 1.45);
          }
        }
        outgoingValue += prop?.mortgaged ? Math.round(raw * 0.65) : raw;
      }

      const accept = incomingValue >= outgoingValue * 1.05 && bot.cash - offer.requestCash + offer.offerCash >= 60;
      return { type: 'respond_trade', actorId: botPlayerId, accept };
    }

    case 'turn_end': {
      // Unmortgage valuable properties when rich
      const unmortgageIdx = findBestUnmortgageTile(state, city, botPlayerId, 380);
      if (unmortgageIdx !== null) {
        return { type: 'unmortgage_property', actorId: botPlayerId, tileIndex: unmortgageIdx };
      }

      // Build houses/hotels evenly while maintaining a safe reserve
      const buildIdx = findBestBuildableTile(state, city, botPlayerId, 200);
      if (buildIdx !== null) {
        return { type: 'build_property', actorId: botPlayerId, tileIndex: buildIdx };
      }

      return { type: 'end_turn', actorId: botPlayerId };
    }

    default:
      return null;
  }
}
