import * as THREE from 'three';
import { getCityData } from '../data';
import { PALETTE, type AtmosphereId, type MovementStyleId } from '../data/palette';
import type { NormalizedCityData, TileDefinition } from '../data/types';
import type { GameState } from '../engine';
import {
  createToyDieMesh,
  resourceManager,
  toyMaterial,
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
}

interface ActiveMoveAnimation {
  playerId: string;
  waypoints: THREE.Vector3[];
  tileIndices: number[];
  style: MovementStyleId;
  elapsed: number;
  duration: number;
  totalDist: number;
  directToJail: boolean;
  onComplete?: () => void;
}

interface ActiveDiceAnimation {
  trajectory: DiceRollTrajectory;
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
  private buildFocusTimer = 0;
  private buildFocusPos = new THREE.Vector3();
  private overviewMode = false;

  // Camera state (40 deg FOV per spec)
  private camPos = new THREE.Vector3(0, 17, 22);
  private camLook = new THREE.Vector3(0, 0.5, 2);
  private camShake = new THREE.Vector3();
  private camShakeVel = new THREE.Vector3();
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
        entry.currentTile = p.position;
        entry.container.position.copy(entry.targetPos);
        const desiredYaw = Math.atan2(tf.forwardTangent.x, tf.forwardTangent.z);
        entry.currentYaw = desiredYaw;
        entry.container.rotation.y = desiredYaw;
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
      elapsed: 0,
      holdElapsed: 0,
      settledCalled: false,
      triggeredImpacts: new Set(),
      onSettled: req.onSettled,
    };
    this.diceGroup.visible = true;
    this.updateDiceMeshes(0);
  }

  playCharacterMove(req: MoveAnimationRequest): void {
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

    // Build smooth corner-curved path waypoints
    const rawPoints: THREE.Vector3[] = tileIndices.map((idx, i) => {
      if (i === tileIndices.length - 1) return entry.targetPos.clone();
      const tf = this.layout[idx];
      return new THREE.Vector3(tf.center.x, 0.09, tf.center.z);
    });

    const waypoints: THREE.Vector3[] = [];
    for (let i = 0; i < rawPoints.length; i++) {
      if (i > 0 && i < rawPoints.length - 1 && tileIndices[i] % 10 === 0 && !req.directToJail) {
        // Round the corner softly with 3 smooth curve samples
        const prev = rawPoints[i - 1];
        const corner = rawPoints[i];
        const next = rawPoints[i + 1];
        const pIn = corner.clone().lerp(prev, 0.34);
        const pOut = corner.clone().lerp(next, 0.34);
        const pMid = pIn.clone().lerp(pOut, 0.5).lerp(corner, 0.52);
        waypoints.push(pIn, pMid, pOut);
      } else {
        waypoints.push(rawPoints[i]);
      }
    }

    let totalDist = 0;
    for (let i = 1; i < waypoints.length; i++) {
      totalDist += waypoints[i].distanceTo(waypoints[i - 1]);
    }

    const stepsCount = tileIndices.length - 1;
    const duration = req.directToJail
      ? 0.72
      : req.style === 'jump'
        ? Math.max(0.42, stepsCount * 0.36)
        : Math.max(0.36, stepsCount * 0.29);

    this.activeMove = {
      playerId: req.playerId,
      waypoints,
      tileIndices,
      style: req.style,
      elapsed: 0,
      duration,
      totalDist,
      directToJail: req.directToJail,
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

  private samplePathAtFraction(
    waypoints: THREE.Vector3[],
    fraction: number,
  ): { pos: THREE.Vector3; dir: THREE.Vector3; curvature: number } {
    const clamped = THREE.MathUtils.clamp(fraction, 0, 1);
    const segLengths: number[] = [];
    let total = 0;
    for (let i = 1; i < waypoints.length; i++) {
      const len = waypoints[i].distanceTo(waypoints[i - 1]);
      segLengths.push(len);
      total += len;
    }
    const targetDist = clamped * total;
    let acc = 0;
    for (let i = 0; i < segLengths.length; i++) {
      const nextAcc = acc + segLengths[i];
      if (targetDist <= nextAcc || i === segLengths.length - 1) {
        const localT = segLengths[i] > 0.0001 ? (targetDist - acc) / segLengths[i] : 1;
        const pos = waypoints[i].clone().lerp(waypoints[i + 1], localT);
        const dir = waypoints[i + 1].clone().sub(waypoints[i]).normalize();
        let curvature = 0;
        if (i + 2 < waypoints.length) {
          const nextDir = waypoints[i + 2].clone().sub(waypoints[i + 1]).normalize();
          curvature = dir.x * nextDir.z - dir.z * nextDir.x;
        }
        return { pos, dir, curvature };
      }
      acc = nextAcc;
    }
    return {
      pos: waypoints[waypoints.length - 1].clone(),
      dir: new THREE.Vector3(1, 0, 0),
      curvature: 0,
    };
  }

  private updateMove(dt: number): {
    pos: THREE.Vector3;
    dir: THREE.Vector3;
    progress: number;
    curvature: number;
  } | null {
    const mv = this.activeMove;
    if (!mv) return null;
    const entry = this.characters.get(mv.playerId);
    if (!entry) {
      this.activeMove = null;
      return null;
    }

    mv.elapsed += dt;
    const progress = Math.min(1, mv.elapsed / mv.duration);
    // Smooth entry/exit easing without abrupt stops
    const eased =
      progress < 0.12
        ? (progress / 0.12) * (progress / 0.12) * 0.12
        : progress > 0.88
          ? 1 - ((1 - progress) / 0.12) * ((1 - progress) / 0.12) * 0.12
          : progress;

    const { pos, dir, curvature } = this.samplePathAtFraction(mv.waypoints, eased);

    // Compute jump arc vs walk stride
    let hopY = 0;
    if (mv.directToJail) {
      hopY = Math.sin(progress * Math.PI) * 2.8;
      entry.instance.setAnimationState('jump');
    } else if (mv.style === 'jump') {
      const totalSteps = Math.max(1, mv.tileIndices.length - 1);
      const stepFloat = eased * totalSteps;
      const stepIdx = Math.min(totalSteps - 1, Math.floor(stepFloat));
      const inStep = stepFloat - stepIdx;
      const isFinalSegment = stepIdx === totalSteps - 1;

      // Short low hop across the tile boundary (0..0.46), then brisk run across tile ground (0.46..1.0)
      if (inStep < 0.46 && !(isFinalSegment && progress > 0.82)) {
        const flightT = inStep / 0.46;
        hopY = Math.sin(flightT * Math.PI) * 0.54;
        entry.instance.setAnimationState('jump');
      } else {
        hopY = 0;
        entry.instance.setAnimationState('run');
      }
    } else {
      entry.instance.setAnimationState('walk');
    }

    entry.container.position.set(pos.x, 0.09 + hopY, pos.z);

    // Progressive shortest-angle yaw rotation (no sudden snapping)
    const targetYaw = Math.atan2(dir.x, dir.z);
    let diff = targetYaw - entry.currentYaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    entry.currentYaw += diff * Math.min(1, dt * 12);
    entry.container.rotation.y = entry.currentYaw;

    if (progress >= 1) {
      entry.currentTile = mv.tileIndices[mv.tileIndices.length - 1];
      entry.container.position.copy(entry.targetPos);
      entry.instance.setAnimationState('idle');
      const cb = mv.onComplete;
      this.activeMove = null;
      cb?.();
      return null;
    }

    return { pos, dir, progress, curvature };
  }

  private updateCamera(
    dt: number,
    moveInfo: { pos: THREE.Vector3; dir: THREE.Vector3; progress: number; curvature: number } | null,
  ): void {
    const desiredPos = new THREE.Vector3();
    const desiredLook = new THREE.Vector3();
    let desiredRoll = 0;
    let lerpSpeed = 4.2;

    if (this.overviewMode) {
      desiredPos.set(0, 29.5, 21.5);
      desiredLook.set(0, 0, 1.0);
      lerpSpeed = 4.5;
    } else if (this.activeDice) {
      const p1 = this.die1Mesh.position;
      const p2 = this.die2Mesh.position;
      const mid = p1.clone().add(p2).multiplyScalar(0.5);
      const spread = p1.distanceTo(p2);
      const t = this.activeDice.elapsed;
      // Slightly wider framing on launch, smooth gentle close-in after initial bounces
      const zoomFactor = THREE.MathUtils.smoothstep(t, 0.25, 1.1);
      const baseDist = THREE.MathUtils.lerp(11.6, 8.6, zoomFactor) + Math.min(2.6, spread * 0.45);
      const height = THREE.MathUtils.lerp(11.0, 8.4, zoomFactor) + Math.min(1.6, spread * 0.25);

      desiredLook.set(mid.x * 0.72, 0.45, mid.z * 0.72);
      desiredPos.set(mid.x * 0.42, height, mid.z * 0.42 + baseDist);
      lerpSpeed = 5.4;
    } else if (moveInfo) {
      // Dynamic close follow (~23% closer than moderate resting follow), low/oblique toy perspective
      const travelPos = moveInfo.pos;
      const travelDir = moveInfo.dir;
      // Fade look-ahead smoothly to 0 as character arrives so NO residual look-ahead pops back on stop
      const arrivalFade = 1 - THREE.MathUtils.smoothstep(moveInfo.progress, 0.75, 1.0);
      const lookAhead = 1.65 * arrivalFade;

      const radial = travelPos.clone();
      radial.y = 0;
      if (radial.lengthSq() < 0.01) radial.set(0, 0, 1);
      radial.normalize();

      const camBack = radial.clone().multiplyScalar(5.8).addScaledVector(travelDir, -2.9);
      const verticalBob = Math.sin(this.elapsedSec * 7.5) * 0.08 * arrivalFade;
      desiredPos.set(
        travelPos.x + camBack.x,
        6.15 + verticalBob,
        travelPos.z + camBack.z,
      );
      desiredLook.set(
        travelPos.x + travelDir.x * lookAhead,
        0.85,
        travelPos.z + travelDir.z * lookAhead,
      );
      desiredRoll = THREE.MathUtils.clamp(moveInfo.curvature * 0.045 * arrivalFade, -0.04, 0.04);
      lerpSpeed = 6.2;
    } else if (this.buildFocusTimer > 0) {
      this.buildFocusTimer = Math.max(0, this.buildFocusTimer - dt);
      const radial = this.buildFocusPos.clone();
      radial.y = 0;
      radial.normalize();
      desiredLook.copy(this.buildFocusPos).setY(0.55);
      desiredPos.copy(this.buildFocusPos).addScaledVector(radial, 6.4).setY(6.0);
      lerpSpeed = 4.6;
    } else {
      // Resting oblique perspective focused softly on active player's tile (no look-ahead, subtle float)
      const activeChar = this.activePlayerId ? this.characters.get(this.activePlayerId) : null;
      const focusPos = activeChar ? activeChar.targetPos : new THREE.Vector3(10, 0, 10);
      const radial = new THREE.Vector3(focusPos.x, 0, focusPos.z);
      if (radial.lengthSq() < 0.01) radial.set(0, 0, 1);
      radial.normalize();

      const idleFloatY = Math.sin(this.elapsedSec * 1.1) * 0.08;
      desiredLook.set(focusPos.x * 0.82, 0.55, focusPos.z * 0.82);
      desiredPos.set(
        focusPos.x + radial.x * 7.8 + 1.8,
        8.6 + idleFloatY,
        focusPos.z + radial.z * 7.8 + 2.4,
      );
      lerpSpeed = 2.6; // Gentle progressive zoom-out after stopping
    }

    const alpha = 1 - Math.exp(-lerpSpeed * dt);
    this.camPos.lerp(desiredPos, alpha);
    this.camLook.lerp(desiredLook, alpha);

    // Damped spring camera micro-shake for dice impacts
    this.camShakeVel.addScaledVector(this.camShake, -140 * dt);
    this.camShakeVel.multiplyScalar(Math.exp(-16 * dt));
    this.camShake.addScaledVector(this.camShakeVel, dt);

    this.camera.position.copy(this.camPos).add(this.camShake);
    this.camera.lookAt(this.camLook);
    this.camera.rotateZ(desiredRoll);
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

      // Fire impact rings & micro camera impulse
      this.activeDice.trajectory.impacts.forEach((imp, idx) => {
        if (!this.activeDice!.triggeredImpacts.has(idx) && t >= imp.t) {
          this.activeDice!.triggeredImpacts.add(idx);
          if (imp.strength > 0.25) {
            this.spawnImpactRing(imp.position, imp.strength);
            this.camShakeVel.y -= imp.strength * 2.1;
            this.camShakeVel.x += (idx % 2 === 0 ? 1 : -1) * imp.strength * 0.8;
          }
        }
      });

      if (t >= this.activeDice.trajectory.duration) {
        this.activeDice.holdElapsed += dt;
        if (!this.activeDice.settledCalled) {
          this.activeDice.settledCalled = true;
          this.activeDice.onSettled?.();
        }
        if (this.activeDice.holdElapsed >= 0.72) {
          this.activeDice = null;
          this.diceGroup.visible = false;
        }
      }
    }

    // Update character movement & idle/walk/run/jump rigs
    const moveInfo = this.updateMove(dt);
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
