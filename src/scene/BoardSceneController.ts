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
import { triggerHaptic } from '../audio/haptics';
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
  jailCage: THREE.Group;
  currentTile: number;
  currentYaw: number;
  targetPos: THREE.Vector3;
  restPos: THREE.Vector3;
  sidestepOffset: THREE.Vector3;
}

interface OwnerMarkerVisual {
  group: THREE.Group;
  barMat: THREE.MeshStandardMaterial;
  flagMat: THREE.MeshStandardMaterial;
  mortgageBand: THREE.Mesh;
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
  targetY: number;
  age: number;
  duration: number;
}

interface LandingBeamVisual {
  mesh: THREE.Mesh;
  age: number;
  maxAge: number;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawTileIcon(ctx: CanvasRenderingContext2D, tile: TileDefinition, cx: number, cy: number): void {
  ctx.save();
  ctx.translate(cx, cy);

  if (tile.kind === 'start') {
    // Bold forward mint arrow
    ctx.fillStyle = '#1FB88D';
    ctx.beginPath();
    ctx.moveTo(52, -16);
    ctx.lineTo(-8, -16);
    ctx.lineTo(-8, -34);
    ctx.lineTo(-56, 0);
    ctx.lineTo(-8, 34);
    ctx.lineTo(-8, 16);
    ctx.lineTo(52, 16);
    ctx.closePath();
    ctx.fill();
    ctx.lineWidth = 5;
    ctx.strokeStyle = '#FFFFFF';
    ctx.stroke();
  } else if (tile.kind === 'go_to_jail') {
    // Warning coral badge + miniature jail bars
    ctx.fillStyle = '#FF4B78';
    ctx.beginPath();
    ctx.arc(0, 0, 42, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 6;
    for (let x = -18; x <= 18; x += 12) {
      ctx.beginPath();
      ctx.moveTo(x, -22);
      ctx.lineTo(x, 22);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(-24, -18);
    ctx.lineTo(24, -18);
    ctx.moveTo(-24, 18);
    ctx.lineTo(24, 18);
    ctx.stroke();
  } else if (tile.kind === 'rest' && tile.index === 10) {
    // Jail bars emblem for Cárcel · Solo visitas
    drawRoundedRect(ctx, -38, -32, 76, 64, 14);
    ctx.fillStyle = '#53457A';
    ctx.fill();
    ctx.strokeStyle = '#FFD34E';
    ctx.lineWidth = 6;
    for (let x = -22; x <= 22; x += 14.5) {
      ctx.beginPath();
      ctx.moveTo(x, -22);
      ctx.lineTo(x, 22);
      ctx.stroke();
    }
  } else if (tile.card_type === 'parking') {
    // Friendly parking shield with gold coin accent
    drawRoundedRect(ctx, -36, -34, 72, 68, 18);
    ctx.fillStyle = '#2AD8A8';
    ctx.fill();
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 5;
    ctx.stroke();
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '700 44px "Luckiest Guy", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('P', 0, 4);
  } else if (tile.card_type === 'luck') {
    // Radiant golden 4-point star
    ctx.fillStyle = '#FFB800';
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const r = i % 2 === 0 ? 44 : 18;
      const a = (i * Math.PI) / 4 - Math.PI / 2;
      if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
      else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#FFF4DC';
    ctx.lineWidth = 5;
    ctx.stroke();
  } else if (tile.card_type === 'community') {
    // Purple/cyan treasure medallion
    drawRoundedRect(ctx, -38, -28, 76, 56, 14);
    ctx.fillStyle = '#8B2DF5';
    ctx.fill();
    ctx.strokeStyle = '#24CAFA';
    ctx.lineWidth = 6;
    ctx.stroke();
    ctx.fillStyle = '#FFD34E';
    ctx.beginPath();
    ctx.arc(0, 0, 14, 0, Math.PI * 2);
    ctx.fill();
  } else if (tile.group === 'rail') {
    // Toy train front silhouette
    drawRoundedRect(ctx, -32, -32, 64, 54, 14);
    ctx.fillStyle = '#4A3D70';
    ctx.fill();
    drawRoundedRect(ctx, -22, -22, 44, 22, 6);
    ctx.fillStyle = '#24CAFA';
    ctx.fill();
    ctx.fillStyle = '#FFD34E';
    ctx.beginPath();
    ctx.arc(-15, 10, 6, 0, Math.PI * 2);
    ctx.arc(15, 10, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#4A3D70';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(-24, 28);
    ctx.lineTo(-34, 38);
    ctx.moveTo(24, 28);
    ctx.lineTo(34, 38);
    ctx.stroke();
  } else if (tile.card_type === 'electricity') {
    // Golden lightning bolt
    ctx.fillStyle = '#FFB800';
    ctx.beginPath();
    ctx.moveTo(8, -42);
    ctx.lineTo(-26, 4);
    ctx.lineTo(-2, 4);
    ctx.lineTo(-12, 42);
    ctx.lineTo(28, -6);
    ctx.lineTo(4, -6);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#302452';
    ctx.lineWidth = 4;
    ctx.stroke();
  } else if (tile.card_type === 'water') {
    // Bright cyan water droplet
    ctx.fillStyle = '#24CAFA';
    ctx.beginPath();
    ctx.moveTo(0, -40);
    ctx.bezierCurveTo(32, -4, 34, 34, 0, 38);
    ctx.bezierCurveTo(-34, 34, -32, -4, 0, -40);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.beginPath();
    ctx.ellipse(-9, 6, 6, 12, -0.35, 0, Math.PI * 2);
    ctx.fill();
  } else if (tile.kind === 'tax') {
    // Stacked golden coins icon
    for (let i = 0; i < 3; i++) {
      const y = 16 - i * 14;
      ctx.fillStyle = i === 2 ? '#FFD34E' : '#F3B626';
      ctx.beginPath();
      ctx.ellipse(0, y, 30, 12, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#8B2DF5';
      ctx.lineWidth = 4;
      ctx.stroke();
    }
  }

  ctx.restore();
}

function createTileTexture(tile: TileDefinition, city: NormalizedCityData): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  // Warm cream toy base
  ctx.fillStyle = PALETTE.cream;
  ctx.fillRect(0, 0, 512, 512);

  // Subtle rounded inner border frame
  drawRoundedRect(ctx, 12, 12, 488, 488, 34);
  ctx.strokeStyle = '#DFD0F2';
  ctx.lineWidth = 14;
  ctx.stroke();

  const isCorner = tile.index % 10 === 0;
  const isStreet =
    tile.kind === 'property' && Boolean(tile.group) && tile.group !== 'rail' && tile.group !== 'utility';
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

  if (isStreet) {
    // Outer band sits on the +Z edge (mapped toward outwardNormal, reserved for houses/hotel)
    drawRoundedRect(ctx, 20, 20, 472, 112, 24);
    ctx.fillStyle = groupColor;
    ctx.fill();
    drawRoundedRect(ctx, 34, 32, 444, 28, 12);
    ctx.fillStyle = 'rgba(255,255,255,0.26)';
    ctx.fill();
  } else {
    // Corner or special tile banner
    drawRoundedRect(ctx, 20, 20, 472, isCorner ? 116 : 86, 22);
    ctx.fillStyle = groupColor;
    ctx.fill();
    drawRoundedRect(ctx, 34, 30, 444, 22, 10);
    ctx.fillStyle = 'rgba(255,255,255,0.24)';
    ctx.fill();
  }

  // Draw crisp vector emblem on non-street tiles
  const hasSpecialIcon = !isStreet;
  if (hasSpecialIcon) {
    drawTileIcon(ctx, tile, 256, isCorner ? 210 : 186);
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

  const fontSize = hasSpecialIcon
    ? lines.length > 2
      ? 36
      : 42
    : lines.length > 2
      ? 44
      : 50;
  ctx.font = `700 ${fontSize}px "Luckiest Guy", "Fredoka", system-ui, sans-serif`;
  const centerY = hasSpecialIcon ? (tile.price || tile.amount ? 326 : 360) : 272;
  const startY = centerY - ((lines.length - 1) * (fontSize + 8)) / 2;
  lines.slice(0, 3).forEach((line, idx) => {
    ctx.fillText(line, 256, startY + idx * (fontSize + 8), 432);
  });

  if (tile.price) {
    drawRoundedRect(ctx, 146, 404, 220, 62, 22);
    ctx.fillStyle = 'rgba(139, 45, 245, 0.11)';
    ctx.fill();
    ctx.fillStyle = '#4B3778';
    ctx.font = `700 46px "Luckiest Guy", system-ui, sans-serif`;
    ctx.fillText(`${tile.price} €`, 256, 439);
  } else if (tile.amount) {
    drawRoundedRect(ctx, 146, 404, 220, 62, 22);
    ctx.fillStyle = 'rgba(255, 75, 120, 0.14)';
    ctx.fill();
    ctx.fillStyle = '#D6285A';
    ctx.font = `700 46px "Luckiest Guy", system-ui, sans-serif`;
    ctx.fillText(`${tile.amount} €`, 256, 439);
  } else if (tile.kind === 'start') {
    ctx.fillStyle = '#139673';
    ctx.font = `700 44px "Luckiest Guy", system-ui, sans-serif`;
    ctx.fillText('+200 €', 256, 438);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function createPlazaMedallionTexture(cityName: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = PALETTE.cream;
  ctx.fillRect(0, 0, 512, 512);

  // Soft concentric decorative rings
  ctx.strokeStyle = 'rgba(139, 45, 245, 0.14)';
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.arc(256, 256, 228, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(255, 211, 78, 0.45)';
  ctx.lineWidth = 14;
  ctx.beginPath();
  ctx.arc(256, 256, 198, 0, Math.PI * 2);
  ctx.stroke();

  // Subtle compass tick marks
  ctx.strokeStyle = 'rgba(139, 45, 245, 0.16)';
  ctx.lineWidth = 6;
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI * 2) / 12;
    ctx.beginPath();
    ctx.moveTo(256 + Math.cos(a) * 165, 256 + Math.sin(a) * 165);
    ctx.lineTo(256 + Math.cos(a) * 185, 256 + Math.sin(a) * 185);
    ctx.stroke();
  }

  // City emblem text subtly inlaid on plaza floor
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(139, 45, 245, 0.28)';
  ctx.font = '700 44px "Luckiest Guy", system-ui, sans-serif';
  ctx.fillText('TRATÓPOLIS', 256, 232);

  ctx.fillStyle = 'rgba(255, 75, 120, 0.32)';
  ctx.font = '700 32px "Luckiest Guy", system-ui, sans-serif';
  ctx.fillText(cityName.toUpperCase(), 256, 286);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function createJailCageVisual(): THREE.Group {
  const cage = new THREE.Group();
  const barMat = toyMaterial('#4E456E', { roughness: 0.35, metalness: 0.25 });
  const accentMat = toyMaterial('#FF4B78', { roughness: 0.4 });
  const radius = 0.56;
  const barHeight = 1.24;
  const barGeo = new THREE.CylinderGeometry(0.028, 0.028, barHeight, 8);

  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI * 2) / 8;
    const bar = new THREE.Mesh(barGeo, barMat);
    bar.position.set(Math.cos(a) * radius, barHeight / 2, Math.sin(a) * radius);
    bar.castShadow = true;
    cage.add(bar);
  }

  const ringGeo = new THREE.TorusGeometry(radius, 0.036, 8, 28);
  const topRing = new THREE.Mesh(ringGeo, accentMat);
  topRing.rotation.x = Math.PI / 2;
  topRing.position.y = barHeight;
  cage.add(topRing);

  const baseRing = new THREE.Mesh(ringGeo, barMat);
  baseRing.rotation.x = Math.PI / 2;
  baseRing.position.y = 0.05;
  cage.add(baseRing);

  cage.visible = false;
  return cage;
}

interface DustPuffVisual {
  mesh: THREE.Mesh;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  maxAge: number;
}

interface CelebrationParticleVisual {
  mesh: THREE.Mesh;
  vx: number;
  vy: number;
  vz: number;
  spinX: number;
  spinY: number;
  spinZ: number;
  gravity: number;
  age: number;
  maxAge: number;
}

function createRoundedBoardGeometry(
  size: number,
  cornerRadius: number,
  depth: number,
  bevelSize: number,
  bevelThickness: number,
): THREE.ExtrudeGeometry {
  const half = size / 2;
  const r = Math.min(cornerRadius, half * 0.45);
  const shape = new THREE.Shape();
  shape.moveTo(-half + r, -half);
  shape.lineTo(half - r, -half);
  shape.quadraticCurveTo(half, -half, half, -half + r);
  shape.lineTo(half, half - r);
  shape.quadraticCurveTo(half, half, half - r, half);
  shape.lineTo(-half + r, half);
  shape.quadraticCurveTo(-half, half, -half, half - r);
  shape.lineTo(-half, -half + r);
  shape.quadraticCurveTo(-half, -half, -half + r, -half);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelSegments: 3,
    steps: 1,
    bevelSize,
    bevelThickness,
    curveSegments: 10,
  });
  geo.rotateX(-Math.PI / 2);
  return geo;
}

function getWindowGlowForAtmosphere(atmosphere: AtmosphereId): number {
  if (atmosphere === 'night') return 1.15;
  if (atmosphere === 'sunset') return 0.62;
  return 0.16;
}

function applyWindowGlowToObject(obj: THREE.Object3D, intensity: number): void {
  obj.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (mesh.isMesh && mesh.userData?.isWarmWindow) {
      const mat = mesh.material as THREE.MeshStandardMaterial;
      if (mat && 'emissiveIntensity' in mat) {
        mat.emissiveIntensity = intensity;
      }
    }
  });
}

export class BoardSceneController {
  private canvas: HTMLCanvasElement;
  private graded: ColorGradedRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private raycaster = new THREE.Raycaster();
  private atmosphere: AtmosphereRig;
  private currentAtmosphere: AtmosphereId = 'day';
  private layout: TileTransform[];
  private city: NormalizedCityData;

  private tileMeshes = new Map<number, THREE.Mesh>();
  private tileTopMaterials = new Map<number, THREE.MeshStandardMaterial>();
  private tileBounceTimers = new Map<number, number>();
  private ownerMarkers = new Map<number, OwnerMarkerVisual>();
  private buildingGroups = new Map<number, THREE.Group>();
  private buildingLevels = new Map<number, number>();
  private buildingPops: BuildingPopVisual[] = [];
  private potCoins: THREE.Mesh[] = [];

  private characters = new Map<string, CharacterVisualEntry>();
  private diceGroup = new THREE.Group();
  private die1Mesh: THREE.Group;
  private die2Mesh: THREE.Group;
  private die1Shadow: THREE.Mesh;
  private die2Shadow: THREE.Mesh;
  private impactRings: ImpactRingVisual[] = [];
  private landingBeams: LandingBeamVisual[] = [];
  private dustPuffs: DustPuffVisual[] = [];
  private celebrationParticles: CelebrationParticleVisual[] = [];
  private spinningProps: THREE.Object3D[] = [];

  private activeDice: ActiveDiceAnimation | null = null;
  private activeMove: ActiveMoveAnimation | null = null;
  private deferredMovePlayerId: string | null = null;
  private buildFocusTimer = 0;
  private buildFocusPos = new THREE.Vector3();
  private buildFocusOutward = new THREE.Vector3(0, 0, 1);
  private overviewMode = false;
  private moveSpeedMultiplier = 1;

  // Cinematic track-aligned camera director (40 deg FOV per spec)
  private cameraDirector = new CameraDirector();
  private activePlayerId: string | null = null;
  private visualVariantCounter = 0;

  private rafId: number | null = null;
  private lastFrameMs = 0;
  private elapsedSec = 0;
  private disposed = false;

  constructor(canvas: HTMLCanvasElement, cityId = 'tudela', atmosphereId: AtmosphereId = 'day') {
    this.canvas = canvas;
    this.city = getCityData(cityId);
    this.layout = buildBoardLayout();
    this.currentAtmosphere = atmosphereId;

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
    // Rounded chunky purple toy pedestal beneath the sculpted 3D grass island
    const basePlinth = new THREE.Mesh(
      createRoundedBoardGeometry(24.6, 1.85, 0.96, 0.22, 0.20),
      toyMaterial('#8B2DF5', { roughness: 0.52 }),
    );
    basePlinth.position.y = -1.72;
    basePlinth.receiveShadow = true;
    this.scene.add(basePlinth);

    const creamCollar = new THREE.Mesh(
      createRoundedBoardGeometry(22.35, 1.15, 0.14, 0.12, 0.08),
      toyMaterial('#FFF4DC', { roughness: 0.58 }),
    );
    creamCollar.position.y = -0.22;
    creamCollar.receiveShadow = true;
    this.scene.add(creamCollar);

    // Fallback grass / mint courtyard (replaced seamlessly once the 9-slice sculpted grass glTF tiles load)
    const innerPark = new THREE.Mesh(
      new THREE.BoxGeometry(22.0, 0.14, 22.0),
      toyMaterial('#7FE5B8', { roughness: 0.72 }),
    );
    innerPark.position.y = -0.06;
    innerPark.receiveShadow = true;
    this.scene.add(innerPark);

    // Modular 9-slice sculpted 3D grass ground island (13x13 grid = 26x26 units in 9 draw calls)
    this.buildSlicedGrassGround(innerPark, creamCollar);

    // 4 pastel stone park pathways radiating from central plaza to the 4 inner gardens
    const pathMat = toyMaterial('#F5E9D3', { roughness: 0.76 });
    const pathGeo = new THREE.BoxGeometry(1.18, 0.04, 4.9);
    for (let i = 0; i < 4; i++) {
      const a = Math.PI / 4 + (i * Math.PI) / 2;
      const path = new THREE.Mesh(pathGeo, pathMat);
      path.position.set(Math.sin(a) * 6.45, 0.015, Math.cos(a) * 6.45);
      path.rotation.y = a;
      path.receiveShadow = true;
      this.scene.add(path);
    }

    // Central circular plaza (clear for dice throws) with inlaid Tratópolis · City medallion
    const plazaRim = new THREE.Mesh(
      new THREE.CylinderGeometry(4.95, 5.15, 0.14, 48),
      toyMaterial('#FFD34E', { roughness: 0.46 }),
    );
    plazaRim.position.y = -0.02;
    plazaRim.receiveShadow = true;
    this.scene.add(plazaRim);

    const plazaTex = createPlazaMedallionTexture(this.city.name);
    const plazaSideMat = toyMaterial('#FFF4DC', { roughness: 0.62 });
    const plazaTopMat = new THREE.MeshStandardMaterial({
      map: plazaTex,
      roughness: 0.64,
      metalness: 0.02,
    });
    const plazaFloor = new THREE.Mesh(
      new THREE.CylinderGeometry(4.62, 4.62, 0.16, 48),
      [plazaSideMat, plazaTopMat, plazaSideMat],
    );
    plazaFloor.position.y = -0.01;
    plazaFloor.receiveShadow = true;
    this.scene.add(plazaFloor);

    // Visual gold coin stack next to Aparcamiento inner rim (grows when parkingPot > 0, never blocks dice!)
    const coinGeo = new THREE.CylinderGeometry(0.32, 0.34, 0.11, 18);
    const coinMat = toyMaterial('#FFD34E', { roughness: 0.28, metalness: 0.15 });
    const potOffsets: Array<[number, number, number]> = [
      [-6.0, 0.08, -6.0],
      [-5.55, 0.08, -6.32],
      [-6.32, 0.08, -5.52],
      [-6.0, 0.19, -6.0],
      [-5.55, 0.19, -6.32],
      [-6.0, 0.30, -6.0],
    ];
    for (const [cx, cy, cz] of potOffsets) {
      const coin = new THREE.Mesh(coinGeo, coinMat);
      coin.position.set(cx, cy, cz);
      coin.castShadow = true;
      coin.receiveShadow = true;
      coin.visible = false;
      this.scene.add(coin);
      this.potCoins.push(coin);
    }

    // 40 tiles
    const tileGeo = new THREE.BoxGeometry(1.92, 0.18, 1.92);
    const sideMat = toyMaterial('#E7DCF7', { roughness: 0.6 });
    const barGeo = new THREE.BoxGeometry(1.36, 0.09, 0.17);
    const flagPostGeo = new THREE.CylinderGeometry(0.032, 0.038, 0.34, 8);
    const flagGemGeo = new THREE.SphereGeometry(0.11, 12, 10);
    const mortgageBandGeo = new THREE.BoxGeometry(1.42, 0.11, 0.21);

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
      mesh.userData.tileIndex = tf.index;
      this.scene.add(mesh);
      this.tileMeshes.set(tf.index, mesh);
      this.tileTopMaterials.set(tf.index, topMat);

      if (def.kind === 'property') {
        // Elevated beveled ownership edge bar + corner pennant post along inner edge
        const group = new THREE.Group();
        const innerPos = tf.center.clone().addScaledVector(tf.outwardNormal, -0.84);
        group.position.set(innerPos.x, 0.10, innerPos.z);
        group.rotation.y = tf.outerStripRotationY;

        const barMat = toyMaterial('#FFFFFF', { roughness: 0.36 });
        const flagMat = toyMaterial('#FFFFFF', { roughness: 0.3 });
        const bar = new THREE.Mesh(barGeo, barMat);
        bar.castShadow = true;
        group.add(bar);

        const post = new THREE.Mesh(flagPostGeo, toyMaterial('#FFF4DC', { roughness: 0.5 }));
        post.position.set(-0.62, 0.17, 0);
        post.castShadow = true;
        group.add(post);

        const gem = new THREE.Mesh(flagGemGeo, flagMat);
        gem.position.set(-0.62, 0.36, 0);
        gem.castShadow = true;
        group.add(gem);

        const mortgageBand = new THREE.Mesh(
          mortgageBandGeo,
          toyMaterial('#5A4D7A', { roughness: 0.65 }),
        );
        mortgageBand.position.set(0, 0.01, 0);
        mortgageBand.visible = false;
        group.add(mortgageBand);

        group.visible = false;
        this.scene.add(group);
        this.ownerMarkers.set(tf.index, { group, barMat, flagMat, mortgageBand });

        const bGroup = new THREE.Group();
        this.scene.add(bGroup);
        this.buildingGroups.set(tf.index, bGroup);
        this.buildingLevels.set(tf.index, 0);
      }
    }
  }

  private buildSlicedGrassGround(fallbackPark: THREE.Mesh, fallbackCollar: THREE.Mesh): void {
    const pieceIds = [
      'floor_grass_a',
      'floor_grass_b',
      'floor_grass_c',
      'floor_grass_d',
      'floor_grass_e',
      'floor_grass_f',
      'floor_grass_g',
      'floor_grass_h',
      'floor_grass_i',
    ] as const;

    void Promise.all(pieceIds.map((id) => resourceManager.loadModelMeshData(id))).then((loaded) => {
      if (this.disposed) return;
      if (loaded.some((entry) => !entry)) return;
      const [a, b, c, d, e, f, g, h, iPiece] = loaded as Array<{
        geometry: THREE.BufferGeometry;
        material: THREE.Material | THREE.Material[];
      }>;

      const groundGroup = new THREE.Group();
      // Native tile is 2x0.5x2 with top at y=0 and bottom at y=-0.5.
      // Scale Y by 1.6 -> chunky 0.80-tall sculpted grass island sitting flush at y=-0.01 beneath the tiles.
      groundGroup.scale.set(1, 1.6, 1);
      groundGroup.position.set(0, -0.01, 0);

      // 4 sculpted rounded outer corners at (±12, ±12)
      const corners: Array<[typeof a, number, number]> = [
        [a, -12, -12],
        [c, 12, -12],
        [g, -12, 12],
        [iPiece, 12, 12],
      ];
      for (const [piece, cx, cz] of corners) {
        const mesh = new THREE.Mesh(piece.geometry, piece.material);
        mesh.position.set(cx, 0, cz);
        mesh.receiveShadow = true;
        groundGroup.add(mesh);
      }

      // Helper to pack 1D/2D grids into single-draw-call InstancedMeshes
      const makeInstanced = (
        piece: typeof a,
        coords: Array<[number, number]>,
      ): THREE.InstancedMesh => {
        const inst = new THREE.InstancedMesh(piece.geometry, piece.material, coords.length);
        const mtx = new THREE.Matrix4();
        coords.forEach(([x, z], idx) => {
          mtx.makeTranslation(x, 0, z);
          inst.setMatrixAt(idx, mtx);
        });
        inst.instanceMatrix.needsUpdate = true;
        inst.receiveShadow = true;
        return inst;
      };

      const innerCoords = [-10, -8, -6, -4, -2, 0, 2, 4, 6, 8, 10];
      const topEdge: Array<[number, number]> = innerCoords.map((x) => [x, -12]);
      const bottomEdge: Array<[number, number]> = innerCoords.map((x) => [x, 12]);
      const leftEdge: Array<[number, number]> = innerCoords.map((z) => [-12, z]);
      const rightEdge: Array<[number, number]> = innerCoords.map((z) => [12, z]);
      const centerGrid: Array<[number, number]> = [];
      for (const z of innerCoords) {
        for (const x of innerCoords) {
          centerGrid.push([x, z]);
        }
      }

      groundGroup.add(
        makeInstanced(b, topEdge),
        makeInstanced(h, bottomEdge),
        makeInstanced(d, leftEdge),
        makeInstanced(f, rightEdge),
        makeInstanced(e, centerGrid),
      );

      this.scene.add(groundGroup);
      fallbackPark.visible = false;
      fallbackCollar.visible = false;
    });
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
        if (p.modelId === 'prop_merry_go_round') {
          this.spinningProps.push(obj);
        }
      });
    }
  }

  setAtmosphere(atmosphere: AtmosphereId): void {
    this.currentAtmosphere = atmosphere;
    this.atmosphere.applyAtmosphere(atmosphere);
    const glow = getWindowGlowForAtmosphere(atmosphere);
    for (const grp of this.buildingGroups.values()) {
      applyWindowGlowToObject(grp, glow);
    }
  }

  setMoveSpeedMultiplier(multiplier: number): void {
    this.moveSpeedMultiplier = Math.max(0.75, Math.min(2.2, multiplier));
  }

  triggerTileBounce(tileIndex: number): void {
    if (this.tileMeshes.has(tileIndex)) {
      this.tileBounceTimers.set(tileIndex, 0);
    }
  }

  triggerCoinBurst(playerId: string, count = 8): void {
    const entry = this.characters.get(playerId);
    if (!entry) return;
    const origin = entry.container.position;
    this.spawnCoinFountain(origin.x, origin.y + 0.85, origin.z, count, false);
  }

  triggerTileCelebration(tileIndex: number, accentHex = '#FFD34E', withConfetti = true): void {
    const tf = this.layout[tileIndex];
    if (!tf) return;
    this.triggerTileBounce(tileIndex);
    this.spawnImpactRing([tf.center.x, 0.1, tf.center.z], 0.85, accentHex);
    this.spawnCoinFountain(tf.center.x, 0.45, tf.center.z, withConfetti ? 12 : 6, withConfetti);
  }

  private spawnDustPuff(pos: THREE.Vector3): void {
    const geo = new THREE.SphereGeometry(0.11, 8, 6);
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.random() * 0.6;
      const mat = new THREE.MeshBasicMaterial({
        color: '#FFF6E3',
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(geo.clone(), mat);
      mesh.position.set(pos.x + Math.cos(a) * 0.12, 0.16, pos.z + Math.sin(a) * 0.12);
      this.scene.add(mesh);
      this.dustPuffs.push({
        mesh,
        vx: Math.cos(a) * (0.65 + Math.random() * 0.35),
        vy: 0.45 + Math.random() * 0.25,
        vz: Math.sin(a) * (0.65 + Math.random() * 0.35),
        age: 0,
        maxAge: 0.38,
      });
    }
    geo.dispose();
  }

  private spawnCoinFountain(x: number, y: number, z: number, count: number, includeConfetti: boolean): void {
    const confettiPalette = ['#FF4B78', '#24CAFA', '#FFD34E', '#8B2DF5', '#2AD8A8'];
    for (let i = 0; i < count; i++) {
      const isConfetti = includeConfetti && i % 2 === 1;
      const geo = isConfetti
        ? new THREE.BoxGeometry(0.16, 0.03, 0.09)
        : new THREE.CylinderGeometry(0.13, 0.13, 0.045, 12);
      const mat = isConfetti
        ? toyMaterial(confettiPalette[i % confettiPalette.length], { roughness: 0.38 })
        : toyMaterial('#FFD34E', { roughness: 0.24, metalness: 0.2, emissive: '#FFBC24', emissiveIntensity: 0.22 });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(x, y, z);
      mesh.castShadow = false;
      this.scene.add(mesh);

      const angle = (i / count) * Math.PI * 2 + Math.random() * 0.5;
      const speed = (isConfetti ? 1.55 : 1.15) + Math.random() * 0.85;
      this.celebrationParticles.push({
        mesh,
        vx: Math.cos(angle) * speed,
        vy: (isConfetti ? 3.9 : 3.4) + Math.random() * 1.4,
        vz: Math.sin(angle) * speed,
        spinX: (Math.random() - 0.5) * 12,
        spinY: 8 + Math.random() * 8,
        spinZ: (Math.random() - 0.5) * 10,
        gravity: isConfetti ? 5.6 : 9.8,
        age: 0,
        maxAge: isConfetti ? 1.35 : 0.95,
      });
    }
  }

  pickTileAtClientPoint(clientX: number, clientY: number): number | null {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.camera);
    const meshes = Array.from(this.tileMeshes.values());
    const hits = this.raycaster.intersectObjects(meshes, false);
    if (hits.length === 0) return null;
    const idx = hits[0].object.userData?.tileIndex;
    return typeof idx === 'number' ? idx : null;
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
    if (this.currentAtmosphere !== state.settings.atmosphere) {
      this.setAtmosphere(state.settings.atmosphere);
    } else {
      this.atmosphere.applyAtmosphere(state.settings.atmosphere);
    }
    const activePlayer = state.players[state.currentPlayerIndex];
    this.activePlayerId = activePlayer?.id ?? null;
    this.deferredMovePlayerId = skipMovedPlayerId ?? null;

    // 0. Sync parking pot visual coin pile
    const potCoinCount =
      state.settings.parkingPotEnabled && state.parkingPot > 0
        ? Math.min(this.potCoins.length, Math.max(1, Math.ceil(state.parkingPot / 75)))
        : 0;
    this.potCoins.forEach((coin, idx) => {
      coin.visible = idx < potCoinCount;
    });

    // 1. Sync characters & jail cage markers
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
        const jailCage = createJailCageVisual();
        container.add(jailCage);
        const tf = this.layout[p.position];
        container.position.set(tf.center.x, 0.09, tf.center.z);
        this.scene.add(container);

        entry = {
          playerId: p.id,
          characterId: p.characterId,
          instance,
          container,
          jailCage,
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
      if (p.bankrupt) {
        entry.jailCage.visible = false;
        continue;
      }

      const isMovingThisPlayer = skipMovedPlayerId === p.id || this.activeMove?.playerId === p.id;
      entry.jailCage.visible = p.inJail && !isMovingThisPlayer;

      const occupants = occupantsByTile.get(p.position) ?? [p.id];
      const slot = Math.max(0, occupants.indexOf(p.id));
      const tf = this.layout[p.position];
      const offset = getOccupantOffset(tf, slot, occupants.length);
      entry.targetPos.set(tf.center.x + offset.x, 0.09, tf.center.z + offset.z);

      if (!isMovingThisPlayer) {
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

    // 2. Sync property ownership markers, mortgage tint & 3D buildings (houses 1..4 / hotel 5)
    const playerColors = new Map<string, string>();
    for (const p of state.players) {
      const charDef = resourceManager.getCharacterById(p.characterId);
      playerColors.set(p.id, charDef.accent_color);
    }

    for (const prop of Object.values(state.properties)) {
      const marker = this.ownerMarkers.get(prop.tileIndex);
      const topMat = this.tileTopMaterials.get(prop.tileIndex);
      if (topMat) {
        topMat.color.set(prop.mortgaged ? '#B9ACCF' : '#FFFFFF');
      }
      if (marker) {
        if (prop.ownerId) {
          marker.group.visible = true;
          const colorHex = playerColors.get(prop.ownerId) ?? '#24CAFA';
          marker.barMat.color.set(prop.mortgaged ? '#6E628E' : colorHex);
          marker.flagMat.color.set(prop.mortgaged ? '#9A8FB8' : colorHex);
          marker.mortgageBand.visible = prop.mortgaged;
        } else {
          marker.group.visible = false;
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
    const windowGlow = getWindowGlowForAtmosphere(this.currentAtmosphere);

    if (builtUp) {
      this.buildFocusPos.copy(tf.center);
      this.buildFocusOutward.copy(tf.outwardNormal);
      this.buildFocusTimer = 1.15;
      this.triggerTileCelebration(tileIndex, groupColor, level >= 5);
    }

    if (level === 5) {
      const slot = getBuildingSlotTransform(tf, 5, 0);
      void resourceManager.createModelInstance('building_hotel', groupColor).then((mesh) => {
        if (this.disposed || this.buildingLevels.get(tileIndex) !== 5) return;
        mesh.position.copy(slot.position);
        mesh.rotation.y = slot.rotationY;
        applyWindowGlowToObject(mesh, windowGlow);
        if (builtUp) {
          mesh.position.y = slot.position.y + 1.55;
          mesh.scale.set(0.65, 1.35, 0.65);
          this.buildingPops.push({ object: mesh, targetY: slot.position.y, age: 0, duration: 0.56 });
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
          applyWindowGlowToObject(mesh, windowGlow);
          if (isNewest) {
            mesh.position.y = slot.position.y + 1.35;
            mesh.scale.set(0.7, 1.32, 0.7);
            this.buildingPops.push({ object: mesh, targetY: slot.position.y, age: 0, duration: 0.50 });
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
      leadInRemaining: cameFromDice ? 0.36 : 0,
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

  private spawnImpactRing(
    pos: [number, number, number],
    strength: number,
    colorHex = '#FFD34E',
  ): void {
    const geo = new THREE.RingGeometry(0.18, 0.34, 24);
    const mat = new THREE.MeshBasicMaterial({
      color: colorHex,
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

  private spawnLandingBeam(pos: [number, number, number], colorHex = '#FFD34E'): void {
    const beamH = 2.6;
    const geo = new THREE.CylinderGeometry(0.42, 0.88, beamH, 20, 1, true);
    const mat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.44,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const beam = new THREE.Mesh(geo, mat);
    beam.position.set(pos[0], pos[1] + beamH * 0.5, pos[2]);
    this.scene.add(beam);
    this.landingBeams.push({ mesh: beam, age: 0, maxAge: 0.72 });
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

    const moveDt = dt * this.moveSpeedMultiplier;
    mv.elapsed += moveDt;
    const sample = sampleMovementPlan(mv.plan, mv.elapsed);
    mv.traveledDistance += sample.position.distanceTo(mv.lastSamplePos);
    mv.lastSamplePos.copy(sample.position);

    entry.instance.setAnimationState(sample.animState);
    entry.container.position.set(sample.position.x, 0.09 + sample.hopY, sample.position.z);
    entry.container.scale.set(sample.scaleXZ, sample.scaleY, sample.scaleXZ);

    // Synced procedural footsteps, jump takeoffs, jump landings & landing dust puffs
    if (sample.animState === 'jump' && mv.lastAnimState !== 'jump') {
      playJumpTakeoffSfx();
      mv.stepAccumulator = 0;
    } else if (mv.lastAnimState === 'jump' && sample.animState !== 'jump') {
      playJumpLandSfx();
      this.spawnDustPuff(sample.position);
      mv.stepAccumulator = 0;
    } else if (sample.animState === 'walk' || sample.animState === 'run') {
      mv.stepAccumulator += moveDt;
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
        const reachedTile = mv.plan.tileIndices[mv.lastTileStepIdx];
        this.triggerTileBounce(reachedTile);
        mv.onTileReached?.(reachedTile);
      }
    }

    if (mv.elapsed >= mv.plan.totalDuration) {
      if (mv.lastAnimState === 'jump') {
        playJumpLandSfx();
        this.spawnDustPuff(mv.endPos);
      }
      while (mv.lastTileStepIdx < totalSteps) {
        mv.lastTileStepIdx += 1;
        const reachedTile = mv.plan.tileIndices[mv.lastTileStepIdx];
        this.triggerTileBounce(reachedTile);
        mv.onTileReached?.(reachedTile);
      }
      const destTile = mv.plan.tileIndices[mv.plan.tileIndices.length - 1];
      entry.currentTile = destTile;
      entry.restPos.copy(mv.endPos);
      entry.sidestepOffset.set(0, 0, 0);
      entry.container.position.copy(mv.endPos);
      entry.container.scale.set(1, 1, 1);
      entry.instance.setAnimationState('idle');
      const destTf = this.layout[destTile];
      if (destTf) {
        const destDef = this.city.tiles[destTile];
        const beamColor =
          destDef?.group && this.city.group_colors[destDef.group]
            ? this.city.group_colors[destDef.group]
            : '#FFD34E';
        this.spawnImpactRing([destTf.center.x, 0.09, destTf.center.z], 0.68, beamColor);
        this.spawnLandingBeam([destTf.center.x, 0.1, destTf.center.z], beamColor);
      }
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
            if (imp.strength > 0.42) {
              triggerHaptic('impact');
            }
          }
        }
      });

      if (t >= this.activeDice.trajectory.duration) {
        this.activeDice.holdElapsed += dt;
        if (!this.activeDice.settledCalled) {
          this.activeDice.settledCalled = true;
          playDiceSettledSfx(this.activeDice.isDouble);
          if (this.activeDice.isDouble) {
            triggerHaptic('success');
          }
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

    // Update bouncy toy-key tile dips
    for (const [tileIndex, age] of Array.from(this.tileBounceTimers.entries())) {
      const nextAge = age + dt;
      const mesh = this.tileMeshes.get(tileIndex);
      if (!mesh) {
        this.tileBounceTimers.delete(tileIndex);
        continue;
      }
      const dur = 0.34;
      if (nextAge >= dur) {
        mesh.position.y = 0;
        this.tileBounceTimers.delete(tileIndex);
      } else {
        this.tileBounceTimers.set(tileIndex, nextAge);
        const p = nextAge / dur;
        // Quick elastic press down then gentle upward spring back
        const yOff = -Math.sin(p * Math.PI) * 0.058 * Math.exp(-p * 2.2);
        mesh.position.y = yOff;
      }
    }

    // Update jump landing dust puffs
    for (let i = this.dustPuffs.length - 1; i >= 0; i--) {
      const d = this.dustPuffs[i];
      d.age += dt;
      const p = Math.min(1, d.age / d.maxAge);
      d.mesh.position.x += d.vx * dt;
      d.mesh.position.y += d.vy * dt;
      d.mesh.position.z += d.vz * dt;
      d.vx *= 0.92;
      d.vz *= 0.92;
      d.mesh.scale.setScalar(1 + p * 1.45);
      (d.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - p) * 0.65;
      if (p >= 1) {
        this.scene.remove(d.mesh);
        d.mesh.geometry.dispose();
        (d.mesh.material as THREE.Material).dispose();
        this.dustPuffs.splice(i, 1);
      }
    }

    // Update 3D coin & celebration confetti particles
    for (let i = this.celebrationParticles.length - 1; i >= 0; i--) {
      const c = this.celebrationParticles[i];
      c.age += dt;
      const p = Math.min(1, c.age / c.maxAge);
      c.vy -= c.gravity * dt;
      c.mesh.position.x += c.vx * dt;
      c.mesh.position.y += c.vy * dt;
      c.mesh.position.z += c.vz * dt;
      if (c.mesh.position.y < 0.14) {
        c.mesh.position.y = 0.14;
        c.vy = Math.abs(c.vy) * 0.38;
        c.vx *= 0.72;
        c.vz *= 0.72;
      }
      c.mesh.rotation.x += c.spinX * dt;
      c.mesh.rotation.y += c.spinY * dt;
      c.mesh.rotation.z += c.spinZ * dt;
      if (p > 0.72) {
        c.mesh.scale.setScalar(Math.max(0.01, (1 - p) / 0.28));
      }
      if (p >= 1) {
        this.scene.remove(c.mesh);
        c.mesh.geometry.dispose();
        (c.mesh.material as THREE.Material).dispose();
        this.celebrationParticles.splice(i, 1);
      }
    }

    // Gentle ambient spin for playground merry-go-round
    for (const sp of this.spinningProps) {
      sp.rotation.y += dt * 0.55;
    }

    // Update building sky-drop & elastic toy squash-and-stretch animations
    for (let i = this.buildingPops.length - 1; i >= 0; i--) {
      const pop = this.buildingPops[i];
      pop.age += dt;
      const p = Math.min(1, pop.age / pop.duration);
      if (p < 0.52) {
        // Gravity fall from above with vertical stretch
        const fallT = p / 0.52;
        const dropOffset = (1 - fallT * fallT) * 1.45;
        pop.object.position.y = pop.targetY + dropOffset;
        const sx = 0.72 + fallT * 0.28;
        const sy = 1.32 - fallT * 0.28;
        pop.object.scale.set(sx, sy, sx);
      } else {
        // Bouncy squash on touch then spring back upright
        const bounceT = (p - 0.52) / 0.48;
        const damp = Math.exp(-bounceT * 4.2) * Math.sin(bounceT * Math.PI * 2.2);
        pop.object.position.y = pop.targetY + Math.max(0, Math.sin(bounceT * Math.PI) * 0.14 * (1 - bounceT));
        const sx = 1 + damp * 0.28;
        const sy = 1 - damp * 0.26;
        pop.object.scale.set(Math.max(0.65, sx), Math.max(0.68, sy), Math.max(0.65, sx));
      }
      if (p >= 1) {
        pop.object.position.y = pop.targetY;
        pop.object.scale.set(1, 1, 1);
        this.buildingPops.splice(i, 1);
      }
    }

    // Update 3D vertical landing light beams
    for (let i = this.landingBeams.length - 1; i >= 0; i--) {
      const b = this.landingBeams[i];
      b.age += dt;
      const p = Math.min(1, b.age / b.maxAge);
      const scaleXZ = 0.72 + p * 0.78;
      const scaleY = 1.0 + p * 0.35;
      b.mesh.scale.set(scaleXZ, scaleY, scaleXZ);
      (b.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - p) * (1 - p) * 0.44;
      if (p >= 1) {
        this.scene.remove(b.mesh);
        b.mesh.geometry.dispose();
        (b.mesh.material as THREE.Material).dispose();
        this.landingBeams.splice(i, 1);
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
