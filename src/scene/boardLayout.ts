import * as THREE from 'three';
import { BOARD_DIMENSIONS } from '../data/palette';

export interface TileTransform {
  index: number;
  side: 0 | 1 | 2 | 3; // 0: bottom (+Z), 1: left (-X), 2: top (-Z), 3: right (+X)
  isCorner: boolean;
  center: THREE.Vector3;
  outwardNormal: THREE.Vector3;
  forwardTangent: THREE.Vector3;
  outerStripRotationY: number;
}

export interface CornerPropPlacement {
  modelId: string;
  position: [number, number, number];
  rotationY: number;
  scale?: number;
}

const TILE_SIZE = BOARD_DIMENSIONS.tileSize; // 2.0
const HALF_RING = (BOARD_DIMENSIONS.tilesPerSide * TILE_SIZE) / 2; // 10.0

/**
 * Generates exact 3D coordinates for all 40 tiles arranged in a continuous square track:
 * 10 positions per side counting each corner once.
 */
export function buildBoardLayout(): TileTransform[] {
  const tiles: TileTransform[] = [];

  for (let i = 0; i < 40; i++) {
    const side = Math.floor(i / 10) as 0 | 1 | 2 | 3;
    const step = i % 10;
    const isCorner = step === 0;

    let x = 0;
    let z = 0;
    const outward = new THREE.Vector3();
    const forward = new THREE.Vector3();
    let stripRotY = 0;

    if (side === 0) {
      // Bottom side: tile 0 (+10, +10) -> tile 9 (-8, +10), moving -X
      x = HALF_RING - step * TILE_SIZE;
      z = HALF_RING;
      outward.set(0, 0, 1);
      forward.set(-1, 0, 0);
      stripRotY = Math.PI; // Faces inward (-Z)
    } else if (side === 1) {
      // Left side: tile 10 (-10, +10) -> tile 19 (-10, -8), moving -Z
      x = -HALF_RING;
      z = HALF_RING - step * TILE_SIZE;
      outward.set(-1, 0, 0);
      forward.set(0, 0, -1);
      stripRotY = Math.PI / 2; // Faces inward (+X)
    } else if (side === 2) {
      // Top side: tile 20 (-10, -10) -> tile 29 (+8, -10), moving +X
      x = -HALF_RING + step * TILE_SIZE;
      z = -HALF_RING;
      outward.set(0, 0, -1);
      forward.set(1, 0, 0);
      stripRotY = 0; // Faces inward (+Z)
    } else {
      // Right side: tile 30 (+10, -10) -> tile 39 (+10, +8), moving +Z
      x = HALF_RING;
      z = -HALF_RING + step * TILE_SIZE;
      outward.set(1, 0, 0);
      forward.set(0, 0, 1);
      stripRotY = -Math.PI / 2; // Faces inward (-X)
    }

    tiles.push({
      index: i,
      side,
      isCorner,
      center: new THREE.Vector3(x, 0, z),
      outwardNormal: outward,
      forwardTangent: forward,
      outerStripRotationY: stripRotY,
    });
  }

  return tiles;
}

/**
 * Returns local world positions for houses (1..4) or hotel (level 5) aligned strictly
 * along the outer strip of a property tile, keeping the center, entry/exit path, and street name clear.
 */
export function getBuildingSlotTransform(
  tile: TileTransform,
  level: number,
  slotIndex: number, // 0..3 for houses, 0 for hotel
): { position: THREE.Vector3; rotationY: number } {
  const outwardDist = level === 5 ? 0.72 : 0.74;
  const alongOffsets = [-0.62, -0.21, 0.21, 0.62];
  const alongDist = level === 5 ? 0 : alongOffsets[slotIndex % 4];

  const pos = tile.center
    .clone()
    .addScaledVector(tile.outwardNormal, outwardDist)
    .addScaledVector(tile.forwardTangent, alongDist);
  pos.y = 0.09;

  return {
    position: pos,
    rotationY: tile.outerStripRotationY,
  };
}

/**
 * Computes tidy resting offset on a tile: exact center for 1 occupant,
 * clean distributed formation for 2, 3, or 4 occupants.
 */
export function getOccupantOffset(
  tile: TileTransform,
  occupantSlot: number,
  occupantCount: number,
): THREE.Vector3 {
  if (occupantCount <= 1) {
    return new THREE.Vector3(0, 0, 0);
  }
  const patterns: Record<number, Array<[number, number]>> = {
    2: [
      [-0.34, 0.04],
      [0.34, -0.04],
    ],
    3: [
      [-0.36, -0.18],
      [0.36, -0.18],
      [0, 0.30],
    ],
    4: [
      [-0.33, -0.26],
      [0.33, -0.26],
      [-0.33, 0.26],
      [0.33, 0.26],
    ],
  };
  const pat = patterns[Math.min(4, Math.max(2, occupantCount))];
  const [along, inward] = pat[occupantSlot % pat.length];

  return new THREE.Vector3()
    .addScaledVector(tile.forwardTangent, along)
    .addScaledVector(tile.outwardNormal, -inward);
}

/**
 * Generates decorative props placed in the four inner park corners around the circular central plaza.
 * Keeps the central circle (radius 4.8) completely unobstructed for dice throws.
 */
export function buildInnerCornerDecorations(): CornerPropPlacement[] {
  const placements: CornerPropPlacement[] = [];
  const corners: Array<{ sx: number; sz: number; yawBase: number }> = [
    { sx: -1, sz: -1, yawBase: Math.PI * 0.25 },
    { sx: 1, sz: -1, yawBase: -Math.PI * 0.25 },
    { sx: 1, sz: 1, yawBase: -Math.PI * 0.75 },
    { sx: -1, sz: 1, yawBase: Math.PI * 0.75 },
  ];

  corners.forEach((c, idx) => {
    const { sx, sz, yawBase } = c;
    placements.push(
      { modelId: 'prop_tree_large', position: [sx * 7.2, 0, sz * 7.1], rotationY: yawBase },
      { modelId: 'prop_tree_small', position: [sx * 5.6, 0, sz * 7.5], rotationY: yawBase + 0.5 },
      { modelId: 'prop_bush_round', position: [sx * 7.7, 0, sz * 5.6], rotationY: yawBase + 0.2 },
      { modelId: 'prop_bush_tall', position: [sx * 6.5, 0, sz * 5.7], rotationY: yawBase - 0.3 },
      { modelId: 'prop_bench', position: [sx * 4.9, 0, sz * 5.1], rotationY: yawBase + Math.PI },
      { modelId: 'prop_mailbox', position: [sx * 7.7, 0, sz * 4.5], rotationY: yawBase },
      { modelId: 'prop_cobble', position: [sx * 5.9, 0, sz * 6.4], rotationY: yawBase },
      { modelId: 'prop_lamppost', position: [sx * 4.2, 0, sz * 4.2], rotationY: yawBase },
    );
    if (idx === 0 || idx === 2) {
      placements.push({
        modelId: 'prop_fountain_mini',
        position: [sx * 6.3, 0, sz * 6.9],
        rotationY: yawBase,
      });
    }
  });

  return placements;
}
