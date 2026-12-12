import { getCityData } from '../data';
import type { NormalizedCityData, PropertyGroupId, TileDefinition } from '../data/types';
import type { GameState, PlayerState, PropertyState } from './types';

export function getMortgageInterest(mortgageValue: number): number {
  return Math.ceil(mortgageValue * 0.1);
}

export function getUnmortgageCost(mortgageValue: number): number {
  return mortgageValue + getMortgageInterest(mortgageValue);
}

export function getBuildingSellRefund(buildCost: number): number {
  return Math.floor(buildCost / 2);
}

export function getGroupTiles(city: NormalizedCityData, group: PropertyGroupId): TileDefinition[] {
  return city.tiles.filter((t) => t.kind === 'property' && t.group === group);
}

export function ownsFullGroup(
  state: GameState,
  city: NormalizedCityData,
  playerId: string,
  group: PropertyGroupId,
): boolean {
  const tiles = getGroupTiles(city, group);
  if (tiles.length === 0) return false;
  return tiles.every((t) => state.properties[t.index]?.ownerId === playerId);
}

export function groupHasMortgage(
  state: GameState,
  city: NormalizedCityData,
  group: PropertyGroupId,
): boolean {
  return getGroupTiles(city, group).some((t) => state.properties[t.index]?.mortgaged);
}

export function groupHasBuildings(
  state: GameState,
  city: NormalizedCityData,
  group: PropertyGroupId,
): boolean {
  return getGroupTiles(city, group).some((t) => (state.properties[t.index]?.level ?? 0) > 0);
}

export function canBuildOnTile(
  state: GameState,
  city: NormalizedCityData,
  playerId: string,
  tileIndex: number,
): { ok: boolean; reason?: string; cost: number } {
  const tile = city.tiles[tileIndex];
  const prop = state.properties[tileIndex];
  const player = state.players.find((p) => p.id === playerId);
  if (!tile || !prop || !player || player.bankrupt) {
    return { ok: false, reason: 'Propiedad no válida', cost: 0 };
  }
  if (tile.kind !== 'property' || !tile.buildable || !tile.group || !tile.build_cost) {
    return { ok: false, reason: 'No se puede construir aquí', cost: 0 };
  }
  if (prop.ownerId !== playerId) {
    return { ok: false, reason: 'No eres propietario', cost: tile.build_cost };
  }
  if (!ownsFullGroup(state, city, playerId, tile.group)) {
    return { ok: false, reason: 'Necesitas el grupo completo', cost: tile.build_cost };
  }
  if (groupHasMortgage(state, city, tile.group)) {
    return { ok: false, reason: 'Hay una hipoteca en el grupo', cost: tile.build_cost };
  }
  if (prop.level >= 5) {
    return { ok: false, reason: 'Ya tiene hotel', cost: tile.build_cost };
  }
  const groupLevels = getGroupTiles(city, tile.group).map((t) => state.properties[t.index].level);
  const minLevel = Math.min(...groupLevels);
  if (prop.level > minLevel) {
    return { ok: false, reason: 'Construcción uniforme obligatoria', cost: tile.build_cost };
  }
  if (player.cash < tile.build_cost) {
    return { ok: false, reason: 'Saldo insuficiente', cost: tile.build_cost };
  }
  return { ok: true, cost: tile.build_cost };
}

export function canSellBuildingOnTile(
  state: GameState,
  city: NormalizedCityData,
  playerId: string,
  tileIndex: number,
): { ok: boolean; reason?: string; refund: number } {
  const tile = city.tiles[tileIndex];
  const prop = state.properties[tileIndex];
  if (!tile || !prop || tile.kind !== 'property' || !tile.buildable || !tile.group || !tile.build_cost) {
    return { ok: false, reason: 'Sin edificios vendibles', refund: 0 };
  }
  const refund = getBuildingSellRefund(tile.build_cost);
  if (prop.ownerId !== playerId) {
    return { ok: false, reason: 'No eres propietario', refund };
  }
  if (prop.level <= 0) {
    return { ok: false, reason: 'No hay edificios', refund };
  }
  const groupLevels = getGroupTiles(city, tile.group).map((t) => state.properties[t.index].level);
  const maxLevel = Math.max(...groupLevels);
  if (prop.level < maxLevel) {
    return { ok: false, reason: 'Venta uniforme obligatoria', refund };
  }
  return { ok: true, refund };
}

export function canMortgageTile(
  state: GameState,
  city: NormalizedCityData,
  playerId: string,
  tileIndex: number,
): { ok: boolean; reason?: string; value: number } {
  const tile = city.tiles[tileIndex];
  const prop = state.properties[tileIndex];
  if (!tile || !prop || tile.kind !== 'property' || !tile.mortgage) {
    return { ok: false, reason: 'Propiedad no hipotecable', value: 0 };
  }
  if (prop.ownerId !== playerId) {
    return { ok: false, reason: 'No eres propietario', value: tile.mortgage };
  }
  if (prop.mortgaged) {
    return { ok: false, reason: 'Ya hipotecada', value: tile.mortgage };
  }
  if (tile.group && groupHasBuildings(state, city, tile.group)) {
    return { ok: false, reason: 'Vende primero los edificios del grupo', value: tile.mortgage };
  }
  return { ok: true, value: tile.mortgage };
}

export function canUnmortgageTile(
  state: GameState,
  city: NormalizedCityData,
  playerId: string,
  tileIndex: number,
): { ok: boolean; reason?: string; cost: number } {
  const tile = city.tiles[tileIndex];
  const prop = state.properties[tileIndex];
  const player = state.players.find((p) => p.id === playerId);
  if (!tile || !prop || !player || tile.kind !== 'property' || !tile.mortgage) {
    return { ok: false, reason: 'Propiedad no válida', cost: 0 };
  }
  const cost = getUnmortgageCost(tile.mortgage);
  if (prop.ownerId !== playerId) {
    return { ok: false, reason: 'No eres propietario', cost };
  }
  if (!prop.mortgaged) {
    return { ok: false, reason: 'No está hipotecada', cost };
  }
  if (player.cash < cost) {
    return { ok: false, reason: 'Saldo insuficiente', cost };
  }
  return { ok: true, cost };
}

export function calculateRent(
  state: GameState,
  city: NormalizedCityData,
  tileIndex: number,
  diceSum: number,
  override?: { railMultiplier?: number; utilityMultiplier?: number },
): number {
  const tile = city.tiles[tileIndex];
  const prop = state.properties[tileIndex];
  if (!tile || !prop || !prop.ownerId || prop.mortgaged) {
    return 0;
  }

  if (tile.group === 'rail') {
    const ownedCount = getGroupTiles(city, 'rail').filter(
      (t) => state.properties[t.index]?.ownerId === prop.ownerId,
    ).length;
    const table = [0, 25, 50, 100, 200];
    const base = table[Math.min(4, Math.max(0, ownedCount))];
    return base * (override?.railMultiplier ?? 1);
  }

  if (tile.group === 'utility') {
    const ownedCount = getGroupTiles(city, 'utility').filter(
      (t) => state.properties[t.index]?.ownerId === prop.ownerId,
    ).length;
    const mult = override?.utilityMultiplier ?? (ownedCount >= 2 ? 10 : 4);
    return mult * diceSum;
  }

  if (!tile.rents || !tile.group) {
    return tile.rent ?? 0;
  }

  if (prop.level === 0) {
    const fullGroup = ownsFullGroup(state, city, prop.ownerId, tile.group);
    const hasAnyBuildingInGroup = groupHasBuildings(state, city, tile.group);
    return fullGroup && !hasAnyBuildingInGroup ? tile.rents[0] * 2 : tile.rents[0];
  }

  return tile.rents[Math.min(5, prop.level)];
}

/**
 * Exact formula required by spec:
 * patrimonio = efectivo + precios de compra de propiedades + coste de sus niveles de construcción
 */
export function calculateNetWorth(
  state: GameState,
  playerId: string,
  city: NormalizedCityData = getCityData(state.cityId),
): number {
  const player = state.players.find((p) => p.id === playerId);
  if (!player) return 0;

  let total = player.cash;
  for (const prop of Object.values(state.properties)) {
    if (prop.ownerId !== playerId) continue;
    const tile = city.tiles[prop.tileIndex];
    if (!tile) continue;
    total += tile.price ?? 0;
    if (prop.level > 0 && tile.build_cost) {
      total += prop.level * tile.build_cost;
    }
  }
  return total;
}

export function calculateMaxLiquidableCash(
  state: GameState,
  playerId: string,
  city: NormalizedCityData = getCityData(state.cityId),
): number {
  const player = state.players.find((p) => p.id === playerId);
  if (!player) return 0;

  let total = player.cash;
  for (const prop of Object.values(state.properties)) {
    if (prop.ownerId !== playerId) continue;
    const tile = city.tiles[prop.tileIndex];
    if (!tile) continue;
    if (prop.level > 0 && tile.build_cost) {
      total += prop.level * getBuildingSellRefund(tile.build_cost);
    }
    if (!prop.mortgaged && tile.mortgage) {
      total += tile.mortgage;
    }
  }
  return total;
}

export function getPlayerProperties(state: GameState, playerId: string): PropertyState[] {
  return Object.values(state.properties)
    .filter((p) => p.ownerId === playerId)
    .sort((a, b) => a.tileIndex - b.tileIndex);
}

export function countPlayerBuildings(state: GameState, playerId: string): { houses: number; hotels: number } {
  let houses = 0;
  let hotels = 0;
  for (const prop of Object.values(state.properties)) {
    if (prop.ownerId !== playerId) continue;
    if (prop.level === 5) {
      hotels += 1;
    } else if (prop.level > 0) {
      houses += prop.level;
    }
  }
  return { houses, hotels };
}

export function findNearestTileOfGroup(
  city: NormalizedCityData,
  fromPosition: number,
  group: 'rail' | 'utility',
): { targetIndex: number; passedStart: boolean } {
  const total = city.tiles.length;
  for (let offset = 1; offset <= total; offset++) {
    const idx = (fromPosition + offset) % total;
    if (city.tiles[idx]?.group === group) {
      return {
        targetIndex: idx,
        passedStart: fromPosition + offset >= total,
      };
    }
  }
  return { targetIndex: fromPosition, passedStart: false };
}

export function getActivePlayers(state: GameState): PlayerState[] {
  return state.players.filter((p) => !p.bankrupt);
}
