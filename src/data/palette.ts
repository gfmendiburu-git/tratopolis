export const PALETTE = {
  purple: '#8B2DF5',
  cyan: '#24CAFA',
  coral: '#FF4B78',
  gold: '#FFD34E',
  cream: '#FFF4DC',
  plumInk: '#302452',
  mint: '#2AD8A8',
  lavender: '#D8C4FF',
  white: '#FFFFFF',
  ivory: '#FFF7E6',
} as const;

export const COLOR_GRADING_3D = {
  saturation: 1.4,
  contrast: 1.06,
  exposure: 1.04,
} as const;

export const REFERENCE_CANVAS = {
  width: 720,
  height: 1350,
  controlHeight: 96,
  iconCardHeight: 144,
} as const;

export const BOARD_DIMENSIONS = {
  tileSize: 2.0,
  tilesPerSide: 10,
  totalTiles: 40,
  boardOuterSpan: 22.0, // 11 tiles across corner-to-corner (indices 0..10)
  characterHeight: 1.1,
  houseMaxWidth: 0.38,
  houseMaxDepth: 0.38,
  houseMaxHeight: 0.40,
} as const;

export type AtmosphereId = 'day' | 'sunset' | 'night';
export type MovementStyleId = 'walk' | 'jump';
