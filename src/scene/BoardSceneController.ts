import * as THREE from 'three';
import { getCityData } from '../data';
import { PALETTE, type AtmosphereId, type MovementStyleId } from '../data/palette';
import type { NormalizedCityData, TileDefinition } from '../data/types';
import type { GameState } from '../engine';
import {
  playDiceImpactSfx,
  playDiceSettledSfx,
  playDiceThrowSfx,
  playFootstepSfx,
  playJumpLandSfx,
  playJumpTakeoffSfx,
} from '../audio/sfx';
import {
  createToyDieMesh,
  resourceManager,
  toyMaterial,
  type AnimationClipState,
  type LoadedCharacterInstance,
} from '../assets';
import { createAtmosphereRig, type AtmosphereRig } from './atmosphere';
import {
  buildBoardLayout,
  buildInnerCornerDecorations,
  getBuildingSlotTransform,
  getOccupantOffset,
  type TileTransform,
} from './boardLayout';
import { CameraDirector, type CameraTravelInput } from './cameraDirector';
import {
  buildCharacterMovementPlan,
  computeBystanderSidestep,
  sampleMovementPlan,
  type CharacterMovementPlan,
} from './characterMotion';
import { ColorGradedRenderer } from './colorGrading';
import {
  buildDiceTrajectory,
  getDiceVariantCount,
  sampleDiceKeyframe,
  type DiceRollTrajectory,
} from './dicePhysics';

export interface DiceRollAnimationRequest {
  d1: number;
  d2: number;
  isDouble: boolean;
  onSettled?: () => void;
}

export interface MoveAnimationRequest {
  playerId: string;
  fromTile: number;
  toTile: number;
  backward: boolean;
  directToJail: boolean;
  style: MovementStyleId;
  useFinalOffset?: boolean;
  onTileReached?: (tileIndex: number) => void;
  onComplete?: () => void;
}

interface CharacterVisualEntry {
  playerId: string;
  characterId: string;
  instance: LoadedCharacterInstance;
  container: THREE.Group;
  currentTile: number;
  currentYaw: number;
  targetPos: THREE.Vector3;
  restPos: THREE.Vector3;
  sidestepOffset: THREE.Vector3;
}

interface ActiveMoveAnimation {
  playerId: string;
  plan: CharacterMovementPlan;
  endPos: THREE.Vector3;
  leadInRemaining: number;
  elapsed: number;
  traveledDistance: number;
  lastSamplePos: THREE.Vector3;
  lastTileStepIdx: number;
  lastAnimState: AnimationClipState;
  stepAccumulator: number;
  stepCounter: number;
  backward: boolean;
  onTileReached?: (tileIndex: number) => void;
  onComplete?: () => void;
}

interface ActiveDiceAnimation {
  trajectory: DiceRollTrajectory;
  isDouble: boolean;
  elapsed: number;
  holdElapsed: number;
  settledCalled: boolean;
  triggeredImpacts: Set<number>;
  onSettled?: () => void;
}

interface ImpactRingVisual {
  mesh: THREE.Mesh;
  age: number;
  maxAge: number;
}

interface BuildingPopVisual {
  object: THREE.Object3D;
  age: number;
  duration: number;
}

function createTileTexture(tile: TileDefinition, city: NormalizedCityData): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  // Warm cream toy base
  ctx.fillStyle = PALETTE.cream;
  ctx.fillRect(0, 0, 256, 256);

  // Subtle rounded inner border
  ctx.strokeStyle = '#DFD0F2';
  ctx.lineWidth = 10;
  ctx.strokeRect(5, 5, 246, 246);

  const isCorner = tile.index % 10 === 0;
  const groupColor =
    tile.group && city.group_colors[tile.group]
      ? city.group_colors[tile.group]
      : tile.kind === 'start'
        ? '#2AD8A8'
        : tile.kind === 'go_to_jail'
          ? '#FF4B78'
          : tile.card_type === 'luck'
            ? '#FFD34E'
            : tile.card_type === 'community'
              ? '#24CAFA'
              : tile.kind === 'tax'
                ? '#8B2DF5'
                : '#B5A4D6';

  if (tile.kind === 'property' && tile.group && tile.group !== 'rail' && tile.group !== 'utility') {
    // Outer band sits on the +Z edge (mapped toward outwardNormal)
    ctx.fillStyle = groupColor;
    ctx.fillRect(10, 10, 236, 56);
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    ctx.fillRect(16, 16, 224, 14);
  } else {
    // Corner or special badge banner
    ctx.fillStyle = groupColor;
    ctx.fillRect(10, 10, 236, isCorner ? 70 : 48);
  }

  // Tile label centered cleanly away from outer building strip
  ctx.fillStyle = PALETTE.plumInk;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const words = tile.name.split(' ');
  const lines: string[] = [];
  let current = '';
  for (const w of words) {
    const test = current ? `${current} ${w}` : w;
    if (test.length > 13 && current) {
      lines.push(current);
      current = w;
    } else {
      current = test;
    }
  }
  if (current) lines.push(current);

  const fontSize = lines.length > 2 ? 22 : isCorner ? 27 : 25;
  ctx.font = `700 ${fontSize}px "Luckiest Guy", "Fredoka", system-ui, sans-serif`;
  const startY = 132 - ((lines.length - 1) * (fontSize + 4)) / 2;
  lines.slice(0, 3).forEach((line, idx) => {
    ctx.fillText(line, 128, startY + idx * (fontSize + 4), 220);
  });

  if (tile.price) {
    ctx.fillStyle = '#5A4882';
    ctx.font = `700 26px "Luckiest Guy", system-ui, sans-serif`;
    ctx.fillText(`${tile.price} €`, 128, 218);
  } else if (tile.amount) {
    ctx.fillStyle = '#FF4B78';
    ctx.font = `700 26px "Luckiest Guy", system-ui, sans-serif`;
    ctx.fillText(`${tile.amount} €`, 128, 218);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export class BoardSceneController {
  private graded: ColorGradedRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private atmosphere: AtmosphereRig;
  private layout: TileTransform[];
  private city: NormalizedCityData;

  private tileMeshes = new Map<number, THREE.Mesh>();
  private ownerStrips = new Map<number, THREE.Mesh>();
  private buildingGroups = new Map<number, THREE.Group>();
  private buildingLevels = new Map<number, number>();
  private buildingPops: BuildingPopVisual[] = [];

  private characters = new Map<string, CharacterVisualEntry>();
  private diceGroup = new THREE.Group();
  private die1Mesh: THREE.Group;
  private die2Mesh: THREE.Group;
  private die1Shadow: THREE.Mesh;
  private die2Shadow: THREE.Mesh;
  private impactRings: ImpactRingVisual[] = [];

  private activeDice: ActiveDiceAnimation | null = null;
  private activeMove: ActiveMoveAnimation | null = null;
  private deferredMovePlayerId: string | null = null;
  private buildFocusTimer = 0;
  private buildFocusPos = new THREE.Vector3();
  private buildFocusOutward = new THREE.Vector3(0, 0, 1);
  private overviewMode = false;

  // Cinematic track-aligned camera director (40 deg FOV per spec)
  private cameraDirector = new CameraDirector();
  private activePlayerId: string | null = null;
  private visualVariantCounter = 0;

  private rafId: number | null = null;
  private lastFrameMs = 0;
  private elapsedSec = 0;
  private disposed = false;

  constructor(canvas: HTMLCanvasElement, cityId = 'tudela', atmosphereId: AtmosphereId = 'day') {
    this.city = getCityData(cityId);
    this.layout = buildBoardLayout();

    this.graded = new ColorGradedRenderer(canvas);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(40, 1, 0.5, 220);

    this.atmosphere = createAtmosphereRig(this.scene);
    this.atmosphere.applyAtmosphere(atmosphereId);

    this.buildBoardMeshes();
    this.buildInnerParkDecorations();

    // Dice setup in central plaza
    this.die1Mesh = createToyDieMesh('gold', 1.05);
    this.die2Mesh = createToyDieMesh('ivory', 1.05);
    const shadowMat = new THREE.MeshBasicMaterial({
      color: '#221540',
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    });
    const shadowGeo = new THREE.CircleGeometry(0.68, 20);
    this.die1Shadow = new THREE.Mesh(shadowGeo, shadowMat);
    this.die1Shadow.rotation.x = -Math.PI / 2;
    this.die1Shadow.position.y = 0.04;
    this.die2Shadow = new THREE.Mesh(shadowGeo, shadowMat.clone());
    this.die2Shadow.rotation.x = -Math.PI / 2;
    this.die2Shadow.position.y = 0.04;

    this.diceGroup.add(this.die1Mesh, this.die2Mesh, this.die1Shadow, this.die2Shadow);
    this.diceGroup.visible = false;
    this.scene.add(this.diceGroup);

    // Upgrade both dice to the real KayKit beveled cube_yellow.gltf model
    void Promise.all([
      resourceManager.createDieInstance('gold', 1.05),
      resourceManager.createDieInstance('ivory', 1.05),
    ]).then(([goldDie, ivoryDie]) => {
      if (this.disposed) return;
      goldDie.position.copy(this.die1Mesh.position);
      goldDie.quaternion.copy(this.die1Mesh.quaternion);
      ivoryDie.position.copy(this.die2Mesh.position);
      ivoryDie.quaternion.copy(this.die2Mesh.quaternion);
      this.diceGroup.remove(this.die1Mesh, this.die2Mesh);
      this.die1Mesh = goldDie;
      this.die2Mesh = ivoryDie;
      this.diceGroup.add(this.die1Mesh, this.die2Mesh);
    });

    this.resize(canvas.clientWidth || window.innerWidth, canvas.clientHeight || window.innerHeight);
    this.lastFrameMs = performance.now();
    this.loop(this.lastFrameMs);
  }

  private buildBoardMeshes(): void {
    // Outer chunky toy plinth base
    const basePlinth = new THREE.Mesh(
      new THREE.BoxGeometry(23.2, 1.2, 23.2),
      toyMaterial('#8B2DF5', { roughness: 0.55 }),
    );
    basePlinth.position.y = -0.62;
    basePlinth.receiveShadow = true;
    this.scene.add(basePlinth);

    // Grass / mint inner park courtyard
    const innerPark = new THREE.Mesh(
      new THREE.BoxGeometry(18.0, 0.14, 18.0),
      toyMaterial('#7FE5B8', { roughness: 0.72 }),
    );
    innerPark.position.y = -0.06;
    innerPark.receiveShadow = true;
    this.scene.add(innerPark);

    // Central circular plaza (clear for dice throws)
    const plazaRim = new THREE.Mesh(
      new THREE.CylinderGeometry(4.95, 5.15, 0.14, 48),
      toyMaterial('#FFD34E', { roughness: 0.48 }),
    );
    plazaRim.position.y = -0.02;
    plazaRim.receiveShadow = true;
    this.scene.add(plazaRim);

    const plazaFloor = new THREE.Mesh(
      new THREE.CylinderGeometry(4.62, 4.62, 0.16, 48),
      toyMaterial('#FFF4DC', { roughness: 0.62 }),
    );
    plazaFloor.position.y = -0.01;
    plazaFloor.receiveShadow = true;
    this.scene.add(plazaFloor);

    const plazaRing = new THREE.Mesh(
      new THREE.RingGeometry(2.6, 2.95, 40),
      new THREE.MeshBasicMaterial({ color: '#E8D8FF', side: THREE.DoubleSide }),
    );
    plazaRing.rotation.x = -Math.PI / 2;
    plazaRing.position.y = 0.075;
    this.scene.add(plazaRing);

    // 40 tiles
    const tileGeo = new THREE.BoxGeometry(1.92, 0.18, 1.92);
    const sideMat = toyMaterial('#E7DCF7', { roughness: 0.6 });

    for (const tf of this.layout) {
      const def = this.city.tiles[tf.index];
      const topTex = createTileTexture(def, this.city);
      const topMat = new THREE.MeshStandardMaterial({
        map: topTex,
        roughness: 0.56,
        metalness: 0.02,
      });

      const mesh = new THREE.Mesh(tileGeo, [sideMat, sideMat, topMat, sideMat, sideMat, sideMat]);
      mesh.position.set(tf.center.x, 0, tf.center.z);
      // Rotate tile so canvas top bar aligns with the outward edge of the board!
      mesh.rotation.y = tf.outerStripRotationY;
      mesh.receiveShadow = true;
      mesh.castShadow = false;
      this.scene.add(mesh);
      this.tileMeshes.set(tf.index, mesh);

      if (def.kind === 'property') {
        // Subtle ownership gem marker along inner edge
        const gem = new THREE.Mesh(
          new THREE.BoxGeometry(1.1, 0.06, 0.14),
          toyMaterial('#FFFFFF', { roughness: 0.4 }),
        );
        const innerPos = tf.center.clone().addScaledVector(tf.outwardNormal, -0.84);
        gem.position.set(innerPos.x, 0.10, innerPos.z);
        gem.rotation.y = tf.outerStripRotationY;
        gem.visible = false;
        this.scene.add(gem);
        this.ownerStrips.set(tf.index, gem);

        const bGroup = new THREE.Group();
        this.scene.add(bGroup);
        this.buildingGroups.set(tf.index, bGroup);
        this.buildingLevels.set(tf.index, 0);
      }
    }
  }

  private buildInnerParkDecorations(): void {
    const placements = buildInnerCornerDecorations();
    for (const p of placements) {
      void resourceManager.createModelInstance(p.modelId).then((obj) => {
        if (this.disposed) return;
        obj.position.set(p.position[0], p.position[1], p.position[2]);
        obj.rotation.y = p.rotationY;
        if (p.scale) obj.scale.multiplyScalar(p.scale);
        this.scene.add(obj);
      });
    }
  }

  setAtmosphere(atmosphere: AtmosphereId): void {
    this.atmosphere.applyAtmosphere(atmosphere);
  }

  setOverviewMode(enabled: boolean): void {
    this.overviewMode = enabled;
    this.cameraDirector.resetOverview();
  }

  beginOverviewDrag(): void {
    if (!this.overviewMode) return;
    this.cameraDirector.beginOverviewDrag();
  }

  panOverviewBy(dxPx: number, dyPx: number, viewportHeightPx: number): void {
    if (!this.overviewMode) return;
    this.cameraDirector.panOverviewByPixels(dxPx, dyPx, viewportHeightPx);
  }

  endOverviewDrag(): void {
    this.cameraDirector.endOverviewDrag();
  }

  scaleOverviewZoom(pinchRatio: number): void {
    if (!this.overviewMode) return;
    this.cameraDirector.scaleOverviewZoom(pinchRatio);
  }

  toggleOverviewZoom(): void {
    if (!this.overviewMode) return;
    this.cameraDirector.toggleOverviewZoomPreset();
  }

  resize(width: number, height: number): void {
    const w = Math.max(1, width);
    const h = Math.max(1, height);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.graded.setSize(w, h, 2);
  }

  syncGameState(state: GameState, skipMovedPlayerId?: string): void {
    this.atmosphere.applyAtmosphere(state.settings.atmosphere);
    const activePlayer = state.players[state.currentPlayerIndex];
    this.activePlayerId = activePlayer?.id ?? null;
    this.deferredMovePlayerId = skipMovedPlayerId ?? null;

    // 1. Sync characters
    const occupantsByTile = new Map<number, string[]>();
    for (const p of state.players) {
      if (p.bankrupt) continue;
      const list = occupantsByTile.get(p.position) ?? [];
      list.push(p.id);
      occupantsByTile.set(p.position, list);
    }

    for (const p of state.players) {
      let entry = this.characters.get(p.id);
      if (!entry) {
        const instance = resourceManager.createPlaceholderCharacterSync(p.characterId);
        const container = new THREE.Group();
        container.add(instance.object);
        const tf = this.layout[p.position];
        container.position.set(tf.center.x, 0.09, tf.center.z);
        this.scene.add(container);

        entry = {
          playerId: p.id,
          characterId: p.characterId,
          instance,
          container,
          currentTile: p.position,
          currentYaw: Math.atan2(tf.forwardTangent.x, tf.forwardTangent.z),
          targetPos: container.position.clone(),
          restPos: container.position.clone(),
          sidestepOffset: new THREE.Vector3(0, 0, 0),
        };
        this.characters.set(p.id, entry);

        // Asynchronously upgrade to real KayKit GLB model preserving active animation state
        const capturedEntry = entry;
        void resourceManager.createCharacterInstance(p.characterId).then((loaded) => {
          if (this.disposed || !loaded.isCustomModel) return;
          const prevAnimState = capturedEntry.instance.activeClipState;
          capturedEntry.container.remove(capturedEntry.instance.object);
          capturedEntry.instance = loaded;
          capturedEntry.instance.setAnimationState(prevAnimState);
          capturedEntry.container.add(loaded.object);
        });
      }

      entry.container.visible = !p.bankrupt;
      if (p.bankrupt) continue;

      const occupants = occupantsByTile.get(p.position) ?? [p.id];
      const slot = Math.max(0, occupants.indexOf(p.id));
      const tf = this.layout[p.position];
      const offset = getOccupantOffset(tf, slot, occupants.length);
      entry.targetPos.set(tf.center.x + offset.x, 0.09, tf.center.z + offset.z);

      if (skipMovedPlayerId !== p.id && this.activeMove?.playerId !== p.id) {
        const tileChanged = entry.currentTile !== p.position;
        entry.currentTile = p.position;
        if (tileChanged) {
          entry.restPos.copy(entry.targetPos);
          entry.sidestepOffset.set(0, 0, 0);
          entry.container.position.copy(entry.targetPos);
          const desiredYaw = Math.atan2(tf.forwardTangent.x, tf.forwardTangent.z);
          entry.currentYaw = desiredYaw;
          entry.container.rotation.y = desiredYaw;
        }
      }
    }

    // 2. Sync property ownership markers & 3D buildings (houses 1..4 / hotel 5)
    const playerColors = new Map<string, string>();
    for (const p of state.players) {
      const charDef = resourceManager.getCharacterById(p.characterId);
      playerColors.set(p.id, charDef.accent_color);
    }

    for (const prop of Object.values(state.properties)) {
      const strip = this.ownerStrips.get(prop.tileIndex);
      if (strip) {
        if (prop.ownerId) {
          strip.visible = true;
          const mat = strip.material as THREE.MeshStandardMaterial;
          mat.color.set(prop.mortgaged ? '#7B6F99' : playerColors.get(prop.ownerId) ?? '#24CAFA');
        } else {
          strip.visible = false;
        }
      }

      const prevLevel = this.buildingLevels.get(prop.tileIndex) ?? 0;
      if (prevLevel !== prop.level) {
        this.buildingLevels.set(prop.tileIndex, prop.level);
        this.rebuildPropertyBuildings(prop.tileIndex, prop.level, prop.level > prevLevel);
      }
    }
  }

  private rebuildPropertyBuildings(tileIndex: number, level: number, builtUp: boolean): void {
    const group = this.buildingGroups.get(tileIndex);
    if (!group) return;
    while (group.children.length > 0) {
      group.remove(group.children[0]);
    }
    if (level <= 0) return;

    const tf = this.layout[tileIndex];
    const tileDef = this.city.tiles[tileIndex];
    const groupColor = tileDef.group ? this.city.group_colors[tileDef.group] : '#2AD8A8';

    if (builtUp) {
      this.buildFocusPos.copy(tf.center);
      this.buildFocusOutward.copy(tf.outwardNormal);
      this.buildFocusTimer = 1.15;
    }

    if (level === 5) {
      const slot = getBuildingSlotTransform(tf, 5, 0);
      void resourceManager.createModelInstance('building_hotel', groupColor).then((mesh) => {
        if (this.disposed || this.buildingLevels.get(tileIndex) !== 5) return;
        mesh.position.copy(slot.position);
        mesh.rotation.y = slot.rotationY;
        if (builtUp) {
          mesh.scale.setScalar(0.01);
          this.buildingPops.push({ object: mesh, age: 0, duration: 0.42 });
        }
        group.add(mesh);
      });
    } else {
      for (let i = 0; i < level; i++) {
        const slot = getBuildingSlotTransform(tf, level, i);
        const isNewest = builtUp && i === level - 1;
        void resourceManager.createModelInstance('building_house', groupColor).then((mesh) => {
          if (this.disposed || this.buildingLevels.get(tileIndex) !== level) return;
          mesh.position.copy(slot.position);
          mesh.rotation.y = slot.rotationY;
          if (isNewest) {
            mesh.scale.setScalar(0.01);
            this.buildingPops.push({ object: mesh, age: 0, duration: 0.36 });
          }
          group.add(mesh);
        });
      }
    }
  }

  playDiceRoll(req: DiceRollAnimationRequest): void {
    // Visual variant counter NEVER consumes rules RNG
    const variant = this.visualVariantCounter % getDiceVariantCount();
    this.visualVariantCounter += 1;

    const trajectory = buildDiceTrajectory(req.d1, req.d2, variant);
    this.activeDice = {
      trajectory,
      isDouble: req.isDouble,
      elapsed: 0,
      holdElapsed: 0,
      settledCalled: false,
      triggeredImpacts: new Set(),
      onSettled: req.onSettled,
    };
    this.diceGroup.visible = true;
    this.updateDiceMeshes(0);
    playDiceThrowSfx();
  }

  playCharacterMove(req: MoveAnimationRequest): void {
    if (this.deferredMovePlayerId === req.playerId) {
      this.deferredMovePlayerId = null;
    }
    const entry = this.characters.get(req.playerId);
    if (!entry) {
      req.onComplete?.();
      return;
    }

    const tileIndices: number[] = [req.fromTile];
    if (req.directToJail) {
      tileIndices.push(req.toTile);
    } else if (req.backward) {
      let cur = req.fromTile;
      let guard = 0;
      while (cur !== req.toTile && guard < 40) {
        cur = (cur - 1 + 40) % 40;
        tileIndices.push(cur);
        guard++;
      }
    } else {
      let cur = req.fromTile;
      let guard = 0;
      while (cur !== req.toTile && guard < 40) {
        cur = (cur + 1) % 40;
        tileIndices.push(cur);
        guard++;
      }
    }

    if (tileIndices.length <= 1) {
      req.onComplete?.();
      return;
    }

    // Dismiss dice cleanly at the exact moment character move sequence starts (zero stray camera gap!)
    const cameFromDice = this.activeDice !== null;
    this.activeDice = null;
    this.diceGroup.visible = false;

    const fromCenter = this.layout[req.fromTile].center.clone().setY(0.09);
    const curPos = entry.container.position.clone().setY(0.09);
    // Guard: ensure move ALWAYS starts from fromTile (never drifting from a future tile!)
    const startPos = curPos.distanceTo(fromCenter) <= 1.15 ? curPos : fromCenter;
    entry.container.position.copy(startPos);
    entry.restPos.copy(startPos);
    entry.sidestepOffset.set(0, 0, 0);

    const destTileCenter = this.layout[req.toTile].center.clone().setY(0.09);
    const endPos =
      req.useFinalOffset === false
        ? destTileCenter
        : entry.targetPos.clone().setY(0.09);

    const plan = buildCharacterMovementPlan({
      tileIndices,
      layout: this.layout,
      startPos,
      endPos,
      style: req.style,
      directToJail: req.directToJail,
    });

    this.activeMove = {
      playerId: req.playerId,
      plan,
      endPos,
      leadInRemaining: cameFromDice ? 0.22 : 0,
      elapsed: 0,
      traveledDistance: 0,
      lastSamplePos: startPos.clone(),
      lastTileStepIdx: 0,
      lastAnimState: 'idle',
      stepAccumulator: 0.14,
      stepCounter: 0,
      backward: req.backward,
      onTileReached: req.onTileReached,
      onComplete: req.onComplete,
    };
  }

  private spawnImpactRing(pos: [number, number, number], strength: number): void {
    const geo = new THREE.RingGeometry(0.18, 0.34, 24);
    const mat = new THREE.MeshBasicMaterial({
      color: '#FFD34E',
      transparent: true,
      opacity: 0.75 * strength,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(geo, mat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(pos[0], 0.085, pos[2]);
    this.scene.add(ring);
    this.impactRings.push({ mesh: ring, age: 0, maxAge: 0.36 });
  }

  private updateDiceMeshes(t: number): void {
    if (!this.activeDice) return;
    const p1 = new THREE.Vector3();
    const q1 = new THREE.Quaternion();
    const p2 = new THREE.Vector3();
    const q2 = new THREE.Quaternion();

    sampleDiceKeyframe(this.activeDice.trajectory.die1, t, p1, q1);
    sampleDiceKeyframe(this.activeDice.trajectory.die2, t, p2, q2);

    this.die1Mesh.position.copy(p1).add(new THREE.Vector3(0, 0.07, 0));
    this.die1Mesh.quaternion.copy(q1);
    this.die2Mesh.position.copy(p2).add(new THREE.Vector3(0, 0.07, 0));
    this.die2Mesh.quaternion.copy(q2);

    // Contact shadow softens & shrinks gently with height
    const updateShadow = (shadow: THREE.Mesh, pos: THREE.Vector3) => {
      shadow.position.set(pos.x, 0.08, pos.z);
      const h = Math.max(0, pos.y - 0.52);
      const scale = Math.max(0.45, 1.0 - h * 0.12);
      shadow.scale.setScalar(scale);
      (shadow.material as THREE.MeshBasicMaterial).opacity = Math.max(0.08, 0.32 - h * 0.055);
    };
    updateShadow(this.die1Shadow, p1);
    updateShadow(this.die2Shadow, p2);
  }

  private updateMove(dt: number): CameraTravelInput | null {
    const mv = this.activeMove;
    if (!mv) return null;
    const entry = this.characters.get(mv.playerId);
    if (!entry) {
      this.activeMove = null;
      return null;
    }

    if (mv.leadInRemaining > 0) {
      mv.leadInRemaining = Math.max(0, mv.leadInRemaining - dt);
      const startSample = sampleMovementPlan(mv.plan, 0);
      const targetYaw = Math.atan2(startSample.direction.x, startSample.direction.z);
      let diff = targetYaw - entry.currentYaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      entry.currentYaw += diff * Math.min(1, dt * 12);
      entry.container.rotation.y = entry.currentYaw;
      return {
        position: startSample.position,
        direction: startSample.direction,
        progress: 0,
        traveledDistance: 0,
        curvature: 0,
        backward: mv.backward,
      };
    }

    mv.elapsed += dt;
    const sample = sampleMovementPlan(mv.plan, mv.elapsed);
    mv.traveledDistance += sample.position.distanceTo(mv.lastSamplePos);
    mv.lastSamplePos.copy(sample.position);

    entry.instance.setAnimationState(sample.animState);
    entry.container.position.set(sample.position.x, 0.09 + sample.hopY, sample.position.z);
    entry.container.scale.set(sample.scaleXZ, sample.scaleY, sample.scaleXZ);

    // Synced procedural footsteps, jump takeoffs, and jump landings
    if (sample.animState === 'jump' && mv.lastAnimState !== 'jump') {
      playJumpTakeoffSfx();
      mv.stepAccumulator = 0;
    } else if (mv.lastAnimState === 'jump' && sample.animState !== 'jump') {
      playJumpLandSfx();
      mv.stepAccumulator = 0;
    } else if (sample.animState === 'walk' || sample.animState === 'run') {
      mv.stepAccumulator += dt;
      const strideSec = sample.animState === 'run' ? 0.21 : 0.31;
      if (mv.stepAccumulator >= strideSec) {
        mv.stepAccumulator -= strideSec;
        mv.stepCounter += 1;
        playFootstepSfx(sample.animState === 'run', mv.stepCounter);
      }
    }
    mv.lastAnimState = sample.animState;

    // Progressive shortest-angle yaw rotation (smooth corner turning, no sudden snapping)
    const targetYaw = Math.atan2(sample.direction.x, sample.direction.z);
    let diff = targetYaw - entry.currentYaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    entry.currentYaw += diff * Math.min(1, dt * 11);
    entry.container.rotation.y = entry.currentYaw;

    // Notify tile crossings smoothly as the character reaches each tile along the path
    const totalSteps = mv.plan.tileIndices.length - 1;
    if (totalSteps > 0) {
      const reachedIdx = Math.min(
        totalSteps,
        Math.floor(sample.progress * totalSteps + 0.15),
      );
      while (mv.lastTileStepIdx < reachedIdx) {
        mv.lastTileStepIdx += 1;
        mv.onTileReached?.(mv.plan.tileIndices[mv.lastTileStepIdx]);
      }
    }

    if (mv.elapsed >= mv.plan.totalDuration) {
      if (mv.lastAnimState === 'jump') {
        playJumpLandSfx();
      }
      while (mv.lastTileStepIdx < totalSteps) {
        mv.lastTileStepIdx += 1;
        mv.onTileReached?.(mv.plan.tileIndices[mv.lastTileStepIdx]);
      }
      entry.currentTile = mv.plan.tileIndices[mv.plan.tileIndices.length - 1];
      entry.restPos.copy(mv.endPos);
      entry.sidestepOffset.set(0, 0, 0);
      entry.container.position.copy(mv.endPos);
      entry.container.scale.set(1, 1, 1);
      entry.instance.setAnimationState('idle');
      const cb = mv.onComplete;
      this.activeMove = null;
      cb?.();
      return null;
    }

    return {
      position: sample.position,
      direction: sample.direction,
      progress: sample.progress,
      traveledDistance: mv.traveledDistance,
      curvature: sample.curvature,
      backward: mv.backward,
    };
  }

  private updateBystanders(
    dt: number,
    moverPos: THREE.Vector3 | null,
    moverId: string | null,
  ): void {
    const restAlpha = 1 - Math.exp(-9.0 * dt);
    const stepAlpha = 1 - Math.exp(-13.5 * dt);
    const yawAlpha = 1 - Math.exp(-10.0 * dt);

    for (const entry of this.characters.values()) {
      if (
        !entry.container.visible ||
        entry.playerId === moverId ||
        entry.playerId === this.deferredMovePlayerId
      ) {
        continue;
      }

      const tile = this.layout[entry.currentTile];
      if (!tile) continue;

      // Only shift home restPos toward targetPos once no move is queued behind dice
      if (this.deferredMovePlayerId === null) {
        entry.restPos.lerp(entry.targetPos, restAlpha);
      }

      // Compute lateral yield offset when an active mover passes nearby
      const yieldInfo = moverPos
        ? computeBystanderSidestep(entry.restPos, tile, moverPos)
        : { offset: new THREE.Vector3(0, 0, 0), weight: 0 };

      entry.sidestepOffset.lerp(yieldInfo.offset, stepAlpha);

      const prevX = entry.container.position.x;
      const prevZ = entry.container.position.z;
      const nextX = entry.restPos.x + entry.sidestepOffset.x;
      const nextZ = entry.restPos.z + entry.sidestepOffset.z;
      entry.container.position.set(nextX, 0.09, nextZ);

      const movedSpeed = Math.hypot(nextX - prevX, nextZ - prevZ) / Math.max(0.001, dt);
      entry.instance.setAnimationState(movedSpeed > 0.14 ? 'walk' : 'idle');

      // Face toward the passing runner while stepping aside, then smoothly back along track
      let desiredYaw = Math.atan2(tile.forwardTangent.x, tile.forwardTangent.z);
      if (moverPos && yieldInfo.weight > 0.08) {
        const lookDx = moverPos.x - nextX;
        const lookDz = moverPos.z - nextZ;
        if (lookDx * lookDx + lookDz * lookDz > 1e-4) {
          desiredYaw = Math.atan2(lookDx, lookDz);
        }
      }
      let diff = desiredYaw - entry.currentYaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      entry.currentYaw += diff * yawAlpha;
      entry.container.rotation.y = entry.currentYaw;
    }
  }

  private updateCamera(dt: number, travel: CameraTravelInput | null): void {
    const activeChar = this.activePlayerId ? this.characters.get(this.activePlayerId) : null;
    // IMPORTANT: track the character's ACTUAL rendered position (never future targetPos!)
    const restPos = activeChar
      ? activeChar.container.position.clone().setY(0.09)
      : new THREE.Vector3(10, 0.09, 10);
    const restTile = activeChar ? this.layout[activeChar.currentTile] : this.layout[0];

    let buildFocus: { position: THREE.Vector3; outward: THREE.Vector3 } | null = null;
    if (this.buildFocusTimer > 0) {
      this.buildFocusTimer = Math.max(0, this.buildFocusTimer - dt);
      buildFocus = { position: this.buildFocusPos, outward: this.buildFocusOutward };
    }

    const frame = this.cameraDirector.update({
      dt,
      elapsedSec: this.elapsedSec,
      aspect: this.camera.aspect,
      overviewMode: this.overviewMode,
      dice: this.activeDice
        ? {
            die1Pos: this.die1Mesh.position,
            die2Pos: this.die2Mesh.position,
            elapsed: this.activeDice.elapsed,
          }
        : null,
      travel,
      buildFocus,
      rest: {
        characterPos: restPos,
        tileForward: restTile.forwardTangent,
      },
    });

    this.camera.position.copy(frame.position);
    this.camera.lookAt(frame.lookAt);
    this.camera.rotateZ(frame.roll);
  }

  private loop = (nowMs: number): void => {
    if (this.disposed) return;
    const dt = Math.min(0.05, Math.max(0.001, (nowMs - this.lastFrameMs) / 1000));
    this.lastFrameMs = nowMs;
    this.elapsedSec += dt;

    // Update dice animation
    if (this.activeDice) {
      this.activeDice.elapsed += dt;
      const t = this.activeDice.elapsed;
      this.updateDiceMeshes(t);

      // Fire impact SFX, contact rings, & micro camera impulse
      this.activeDice.trajectory.impacts.forEach((imp, idx) => {
        if (!this.activeDice!.triggeredImpacts.has(idx) && t >= imp.t) {
          this.activeDice!.triggeredImpacts.add(idx);
          if (imp.strength > 0.08) {
            playDiceImpactSfx(imp.strength, idx);
          }
          if (imp.strength > 0.25) {
            this.spawnImpactRing(imp.position, imp.strength);
            this.cameraDirector.addImpactImpulse(imp.strength, idx % 2 === 0 ? 1 : -1);
          }
        }
      });

      if (t >= this.activeDice.trajectory.duration) {
        this.activeDice.holdElapsed += dt;
        if (!this.activeDice.settledCalled) {
          this.activeDice.settledCalled = true;
          playDiceSettledSfx(this.activeDice.isDouble);
          this.activeDice.onSettled?.();
        }
        // Hold dice slightly past MatchScreen's 760ms toast so handoff into playCharacterMove has zero gap
        if (this.activeDice.holdElapsed >= 1.15) {
          this.activeDice = null;
          this.diceGroup.visible = false;
        }
      }
    }

    // Update character movement, dynamic bystander sidestepping, & animation rigs
    const moverId = this.activeMove?.playerId ?? null;
    const moveInfo = this.updateMove(dt);
    this.updateBystanders(dt, moveInfo ? moveInfo.position : null, moverId);
    for (const entry of this.characters.values()) {
      entry.instance.update(dt, this.elapsedSec);
    }

    // Update building pop-in animations
    for (let i = this.buildingPops.length - 1; i >= 0; i--) {
      const pop = this.buildingPops[i];
      pop.age += dt;
      const p = Math.min(1, pop.age / pop.duration);
      // Elastic toy pop overshoot
      const s = p < 0.7 ? (p / 0.7) * 1.15 : 1.15 - ((p - 0.7) / 0.3) * 0.15;
      pop.object.scale.setScalar(Math.max(0.01, s));
      if (p >= 1) {
        pop.object.scale.setScalar(1);
        this.buildingPops.splice(i, 1);
      }
    }

    // Update impact rings
    for (let i = this.impactRings.length - 1; i >= 0; i--) {
      const r = this.impactRings[i];
      r.age += dt;
      const p = Math.min(1, r.age / r.maxAge);
      r.mesh.scale.setScalar(1 + p * 3.4);
      (r.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - p) * 0.65;
      if (p >= 1) {
        this.scene.remove(r.mesh);
        r.mesh.geometry.dispose();
        (r.mesh.material as THREE.Material).dispose();
        this.impactRings.splice(i, 1);
      }
    }

    this.updateCamera(dt, moveInfo);
    this.atmosphere.update(this.elapsedSec, this.camera.position);
    this.graded.render(this.scene, this.camera);

    this.rafId = requestAnimationFrame(this.loop);
  };

  dispose(): void {
    this.disposed = true;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
    }
    this.graded.dispose();
  }
}
