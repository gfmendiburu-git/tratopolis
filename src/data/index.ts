import tudelaRaw from './cities/tudela.json';
import decksRaw from './decks/default-decks.json';
import catalogRaw from './assets-catalog.json';
import type {
  AssetsCatalogData,
  CardDeckId,
  CityDefinition,
  DeckCardDefinition,
  NormalizedCityData,
  RawDeckFile,
} from './types';

export const RULES_VERSION = '1.0.0';
export const APP_VERSION = '0.1.16';

function normalizeCity(raw: CityDefinition): NormalizedCityData {
  return {
    ...raw,
    currency_symbol: raw.currency_symbol ?? '€',
    tiles: raw.tiles.map((tile, index) => ({
      ...tile,
      index,
      buildable: tile.kind === 'property' ? tile.buildable !== false : false,
    })),
  };
}

const CITY_REGISTRY: Record<string, NormalizedCityData> = {
  tudela: normalizeCity(tudelaRaw as CityDefinition),
};

export function registerCity(city: CityDefinition): void {
  CITY_REGISTRY[city.id] = normalizeCity(city);
}

export function getCityData(cityId = 'tudela'): NormalizedCityData {
  const city = CITY_REGISTRY[cityId];
  if (!city) {
    throw new Error(`Ciudad no encontrada en catálogo: ${cityId}`);
  }
  return city;
}

export function listCities(): NormalizedCityData[] {
  return Object.values(CITY_REGISTRY);
}

export function getDefaultDecks(): Record<CardDeckId, DeckCardDefinition[]> {
  const raw = decksRaw as RawDeckFile;
  return {
    luck: raw.luck.map((card) => ({ ...card, deck: 'luck' })),
    community: raw.community.map((card) => ({ ...card, deck: 'community' })),
  };
}

export function getAssetsCatalog(): AssetsCatalogData {
  return catalogRaw as AssetsCatalogData;
}

/**
 * Deterministic 64-bit FNV-1a fingerprint computed from rules version, city data,
 * decks, and catalog metadata. Embedded directly in the JS bundle so exported APKs
 * always verify LAN room compatibility without needing raw source files.
 */
function fnv1aHex(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch ^ ((i & 0xff) + 1);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
}

export function computeCompatibilityFingerprint(cityId = 'tudela'): string {
  const payload = JSON.stringify({
    rules: RULES_VERSION,
    city: getCityData(cityId),
    decks: getDefaultDecks(),
    catalogVersion: getAssetsCatalog().catalog_version,
    characterIds: getAssetsCatalog().characters.map((c) => c.id),
  });
  return `${RULES_VERSION}-${fnv1aHex(payload)}`;
}

export const DEFAULT_COMPATIBILITY_FINGERPRINT = computeCompatibilityFingerprint('tudela');
