export type TileKind = 'start' | 'property' | 'chance' | 'tax' | 'rest' | 'go_to_jail';

export type PropertyGroupId =
  | 'coral'
  | 'mint'
  | 'pink'
  | 'orange'
  | 'red'
  | 'gold'
  | 'green'
  | 'blue'
  | 'rail'
  | 'utility';

export type CardDeckId = 'luck' | 'community';

export type CardActionType =
  | 'cash'
  | 'repairs'
  | 'advance'
  | 'advance_nearest_rail'
  | 'advance_nearest_utility'
  | 'jail'
  | 'jail_card'
  | 'back'
  | 'back_to'
  | 'collect_each'
  | 'choice_chance';

export type RouletteCategoryId =
  | 'money'
  | 'repairs'
  | 'advance'
  | 'back'
  | 'jail'
  | 'jail_pass'
  | 'players'
  | 'choice';

export interface TileDefinition {
  index: number;
  name: string;
  kind: TileKind;
  group?: PropertyGroupId;
  price?: number;
  rent?: number;
  mortgage?: number;
  rents?: [number, number, number, number, number, number];
  build_cost?: number;
  buildable?: boolean;
  amount?: number;
  description?: string;
  card_type?: string;
  tax_choice?: boolean;
  contributes_to_pot?: boolean;
}

export interface CityBankConfig {
  automatic: boolean;
  unlimited_money: boolean;
  unlimited_houses: boolean;
  unlimited_hotels: boolean;
}

export interface CityDefinition {
  id: string;
  name: string;
  country?: string;
  currency_symbol?: string;
  starting_money: number;
  start_bonus: number;
  bank: CityBankConfig;
  group_colors: Record<PropertyGroupId, string>;
  asset_overrides?: Record<string, string>;
  tiles: Omit<TileDefinition, 'index'>[];
}

export interface NormalizedCityData extends Omit<CityDefinition, 'tiles'> {
  currency_symbol: string;
  tiles: TileDefinition[];
}

export interface DeckCardDefinition {
  id: string;
  deck: CardDeckId;
  text: string;
  action: CardActionType;
  amount?: number;
  house?: number;
  hotel?: number;
  target?: number;
  steps?: number;
  contributes_to_pot?: boolean;
}

export interface RawDeckFile {
  luck: Omit<DeckCardDefinition, 'deck'>[];
  community: Omit<DeckCardDefinition, 'deck'>[];
}

export interface CharacterCatalogEntry {
  id: string;
  display_name: string;
  accent_color: string;
  secondary_color: string;
  skin_color: string;
  hat_style: 'cap' | 'beret' | 'explorer' | 'crown' | 'beanie';
  model_path: string | null;
  texture_path: string | null;
  target_height: number;
  scale_multiplier: number;
  rotation_y_deg: number;
  animation_files: string[];
  animation_clips: Partial<Record<'idle' | 'walk' | 'run' | 'jump', string[]>>;
}

export interface ModelCatalogEntry {
  id: string;
  model_path: string | null;
  max_width: number;
  max_depth: number;
  max_height: number;
  rotation_y_deg: number;
  placeholder: string;
}

export interface AssetsCatalogData {
  catalog_version: string;
  asset_base_url: string;
  shared_animation_bundles: string[];
  default_animation_clips: Record<'idle' | 'walk' | 'run' | 'jump', string[]>;
  characters: CharacterCatalogEntry[];
  models: Record<string, ModelCatalogEntry>;
  ui_textures: Record<string, string>;
}

export interface RouletteSectorDefinition {
  id: RouletteCategoryId;
  label: string;
  color: string;
  icon: string;
}

export const ROULETTE_SECTORS: RouletteSectorDefinition[] = [
  { id: 'money', label: 'Dinero', color: '#FFD34E', icon: '€' },
  { id: 'repairs', label: 'Obras', color: '#FF9838', icon: '🔧' },
  { id: 'advance', label: 'Avanzar', color: '#24CAFA', icon: '➤' },
  { id: 'back', label: 'Retroceder', color: '#2AD8A8', icon: '↩' },
  { id: 'jail', label: 'Prisión', color: '#FF4B78', icon: '⛓' },
  { id: 'jail_pass', label: 'Pase libre', color: '#8B2DF5', icon: '★' },
  { id: 'players', label: 'Jugadores', color: '#F062C8', icon: '⇄' },
  { id: 'choice', label: 'Sorpresa', color: '#3C7DF7', icon: '?' },
];

export function getCardRouletteCategory(card: DeckCardDefinition): RouletteCategoryId {
  switch (card.action) {
    case 'cash':
      return 'money';
    case 'repairs':
      return 'repairs';
    case 'advance':
    case 'advance_nearest_rail':
    case 'advance_nearest_utility':
      return 'advance';
    case 'back':
    case 'back_to':
      return 'back';
    case 'jail':
      return 'jail';
    case 'jail_card':
      return 'jail_pass';
    case 'collect_each':
      return 'players';
    case 'choice_chance':
      return 'choice';
  }
}
