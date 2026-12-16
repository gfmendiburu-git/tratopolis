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
 * Keeps the central circle (radius 5.15), the 4 glowing lampposts (±4.35, ±4.35),
 * and the Aparcamiento coin pile (-6.0, -6.0) cleanly unobstructed.
 */
export function buildInnerCornerDecorations(): CornerPropPlacement[] {
  const placements: CornerPropPlacement[] = [];
  const corners: Array<{ sx: number; sz: number; yawBase: number; fenceYaw: number }> = [
    { sx: -1, sz: -1, yawBase: Math.PI * 0.25, fenceYaw: 0 },
    { sx: 1, sz: -1, yawBase: -Math.PI * 0.25, fenceYaw: -Math.PI / 2 },
    { sx: 1, sz: 1, yawBase: -Math.PI * 0.75, fenceYaw: Math.PI },
    { sx: -1, sz: 1, yawBase: Math.PI * 0.75, fenceYaw: Math.PI / 2 },
  ];

  const largeTrees = ['prop_tree_large', 'prop_park_tree_large', 'prop_play_tree_large', 'prop_park_tree_large'];
  const smallTrees = ['prop_park_tree_small', 'prop_tree_small', 'prop_play_tree_small', 'prop_tree_small'];

  corners.forEach((c, idx) => {
    const { sx, sz, yawBase, fenceYaw } = c;
    const benchX = sx * 5.05;
    const benchZ = sz * 3.05;
    const benchFacePlazaYaw = Math.atan2(-benchX, -benchZ);

    // Shared organic framing across all 4 corners
    placements.push(
      {
        modelId: largeTrees[idx],
        position: [sx * 7.45, 0.0, sz * 7.45],
        rotationY: yawBase,
      },
      {
        modelId: smallTrees[idx],
        position: [sx * 5.35, 0.0, sz * 7.75],
        rotationY: yawBase + 0.65,
      },
      {
        modelId: idx % 2 === 0 ? 'prop_bush_round' : 'prop_park_bush',
        position: [sx * 7.85, 0.0, sz * 5.95],
        rotationY: yawBase + 0.2,
      },
      {
        modelId: idx % 2 === 0 ? 'prop_bench' : 'prop_bench_b',
        position: [benchX, 0.0, benchZ],
        rotationY: benchFacePlazaYaw,
      },
      {
        modelId: 'prop_trashcan',
        position: [sx * 5.85, 0.0, sz * 2.25],
        rotationY: benchFacePlazaYaw,
      },
      {
        modelId: 'prop_mailbox',
        position: [sx * 7.85, 0.0, sz * 4.55],
        rotationY: Math.atan2(-sx, 0),
      },
      {
        modelId: idx % 2 === 0 ? 'prop_fence_corner' : 'prop_hedge_corner',
        position: [sx * 8.15, 0.0, sz * 8.15],
        rotationY: fenceYaw,
      },
      { modelId: 'prop_flower_a', position: [sx * 4.25, 0.0, sz * 7.65], rotationY: yawBase + 0.4 },
      { modelId: 'prop_flower_b', position: [sx * 7.35, 0.0, sz * 3.55], rotationY: yawBase - 0.5 },
      { modelId: 'prop_grass_a', position: [sx * 8.15, 0.0, sz * 6.75], rotationY: yawBase + 1.1 },
      { modelId: 'prop_grass_b', position: [sx * 3.45, 0.0, sz * 7.75], rotationY: yawBase - 0.8 },
    );

    // Signature themed attractions per corner (keeping (-6,-6) unobstructed for the Aparcamiento coin pot)
    if (idx === 0) {
      // Corner 0 (-1,-1, Aparcamiento): Cozy Picnic & Cart Garden
      placements.push(
        { modelId: 'prop_picnic_table', position: [-7.25, 0.0, -2.55], rotationY: 0.35 },
        { modelId: 'prop_cart', position: [-3.85, 0.0, -6.45], rotationY: yawBase + 0.5 },
        { modelId: 'prop_cobble', position: [-6.45, 0.0, -4.35], rotationY: yawBase },
        { modelId: 'prop_bird', position: [-4.45, 0.0, -5.65], rotationY: yawBase + 0.9 },
      );
    } else if (idx === 1) {
      // Corner 1 (+1,-1): Plaza Fountain & Picnic Promenade
      placements.push(
        { modelId: 'prop_fountain_mini', position: [6.05, 0.0, -6.05], rotationY: yawBase },
        { modelId: 'prop_picnic_table', position: [3.65, 0.0, -6.45], rotationY: -0.4 },
        { modelId: 'prop_cobble_large', position: [6.45, 0.0, -4.35], rotationY: yawBase },
        { modelId: 'prop_bird', position: [7.05, 0.0, -5.35], rotationY: yawBase - 0.8 },
      );
    } else if (idx === 2) {
      // Corner 2 (+1,+1, near Salida): Fun Toy Playground with spinning merry-go-round!
      placements.push(
        { modelId: 'prop_merry_go_round', position: [6.05, 0.0, 6.05], rotationY: yawBase },
        { modelId: 'prop_slide_a', position: [3.65, 0.0, 6.35], rotationY: Math.PI * 0.75 },
        { modelId: 'prop_spring_horse_a', position: [6.55, 0.0, 4.15], rotationY: -Math.PI * 0.65 },
        { modelId: 'prop_stepping_stumps', position: [2.95, 0.0, 5.25], rotationY: 0.6 },
        { modelId: 'prop_tire_pink', position: [6.95, 0.0, 2.75], rotationY: 0.4 },
      );
    } else {
      // Corner 3 (-1,+1, near Cárcel): Riverside Fountain, Sandbox, Seesaw & Swings
      placements.push(
        { modelId: 'prop_fountain_mini', position: [-6.05, 0.0, 6.05], rotationY: yawBase },
        { modelId: 'prop_sandbox_round', position: [-3.65, 0.0, 6.35], rotationY: yawBase },
        { modelId: 'prop_seesaw_small', position: [-6.55, 0.0, 4.15], rotationY: Math.PI * 0.25 },
        { modelId: 'prop_swing_small', position: [-7.25, 0.0, 2.25], rotationY: Math.PI * 0.35 },
        { modelId: 'prop_spring_horse_b', position: [-5.25, 0.0, 5.05], rotationY: Math.PI * 0.7 },
      );
    }
  });

  return placements;
}
