import * as THREE from 'three';
import type { AnimationClipState } from '../assets';
import type { MovementStyleId } from '../data/palette';
import type { TileTransform } from './boardLayout';

export interface MotionSegment {
  kind: 'walk' | 'run' | 'jump';
  animState: AnimationClipState;
  start: THREE.Vector3;
  control: THREE.Vector3; // Quadratic Bezier control point (midpoint for straight, corner center for turns)
  end: THREE.Vector3;
  startTime: number;
  duration: number;
  hopHeight: number;
  curvatureSign: number;
  easeMode: 'linear' | 'in' | 'out' | 'in_out';
  followsJump: boolean;
}

export interface CharacterMovementPlan {
  segments: MotionSegment[];
  totalDuration: number;
  tileIndices: number[];
}

export interface MotionSample {
  position: THREE.Vector3;
  direction: THREE.Vector3;
  animState: AnimationClipState;
  hopY: number;
  scaleY: number;
  scaleXZ: number;
  progress: number;
  curvature: number;
}

const GROUND_Y = 0.09;
// Border sits at 0.50 between tile centers (2.0u apart):
// Takeoff at 0.30 (0.40u before seam), landing at 0.70 (0.40u past seam) -> 0.80u hop distance
const TAKEOFF_T = 0.30;
const LANDING_T = 0.70;

const WALK_SPEED_UPS = 2.30; // ~0.87s per 2.0u tile matched to Walking_A (timeScale 1.25)
const RUN_SPEED_UPS = 2.55;  // ~0.47s per 1.20u run across tile matched to Running_A (timeScale 0.96)
const HOP_DURATION_SEC = 0.36; // 0.80u / 0.36s = 2.22 u/s -> preserves horizontal momentum cleanly!
const HOP_ARC_HEIGHT = 0.36;   // Snappy toy gravity (~22 u/s^2) parabolic hop
const LANDING_SQUASH_SEC = 0.11;

function evalQuadBezier(a: THREE.Vector3, c: THREE.Vector3, b: THREE.Vector3, t: number): THREE.Vector3 {
  const mt = 1 - t;
  return new THREE.Vector3(
    mt * mt * a.x + 2 * mt * t * c.x + t * t * b.x,
    mt * mt * a.y + 2 * mt * t * c.y + t * t * b.y,
    mt * mt * a.z + 2 * mt * t * c.z + t * t * b.z,
  );
}

function evalQuadBezierTangent(a: THREE.Vector3, c: THREE.Vector3, b: THREE.Vector3, t: number): THREE.Vector3 {
  const dx = 2 * (1 - t) * (c.x - a.x) + 2 * t * (b.x - c.x);
  const dz = 2 * (1 - t) * (c.z - a.z) + 2 * t * (b.z - c.z);
  const v = new THREE.Vector3(dx, 0, dz);
  if (v.lengthSq() < 1e-6) {
    v.set(b.x - a.x, 0, b.z - a.z);
  }
  return v.lengthSq() > 1e-6 ? v.normalize() : new THREE.Vector3(0, 0, 1);
}

function estimateCurveLength(a: THREE.Vector3, c: THREE.Vector3, b: THREE.Vector3): number {
  let len = 0;
  let prev = a;
  for (let i = 1; i <= 8; i++) {
    const p = evalQuadBezier(a, c, b, i / 8);
    len += p.distanceTo(prev);
    prev = p;
  }
  return len;
}

function computeCurvatureSign(a: THREE.Vector3, c: THREE.Vector3, b: THREE.Vector3): number {
  const d1 = new THREE.Vector3(c.x - a.x, 0, c.z - a.z);
  const d2 = new THREE.Vector3(b.x - c.x, 0, b.z - c.z);
  if (d1.lengthSq() < 1e-5 || d2.lengthSq() < 1e-5) return 0;
  d1.normalize();
  d2.normalize();
  return d1.x * d2.z - d1.z * d2.x;
}

function applyEase(t: number, mode: MotionSegment['easeMode']): number {
  if (mode === 'in') {
    // Smooth acceleration from rest into full running/walking pace
    return 0.45 * t + 0.55 * t * t;
  }
  if (mode === 'out') {
    // Smooth weighted deceleration to exact stop
    const inv = 1 - t;
    return 1 - (0.45 * inv + 0.55 * inv * inv);
  }
  if (mode === 'in_out') {
    return t * t * (3 - 2 * t);
  }
  return t;
}

export function buildCharacterMovementPlan(params: {
  tileIndices: number[];
  layout: TileTransform[];
  startPos: THREE.Vector3;
  endPos: THREE.Vector3;
  style: MovementStyleId;
  directToJail: boolean;
}): CharacterMovementPlan {
  const { tileIndices, layout, startPos, endPos, style, directToJail } = params;
  const segments: MotionSegment[] = [];
  let cursorTime = 0;

  const pushSeg = (
    kind: MotionSegment['kind'],
    animState: AnimationClipState,
    start: THREE.Vector3,
    control: THREE.Vector3,
    end: THREE.Vector3,
    duration: number,
    hopHeight: number,
    easeMode: MotionSegment['easeMode'] = 'linear',
    followsJump = false,
  ) => {
    const safeDur = Math.max(0.08, duration);
    segments.push({
      kind,
      animState,
      start: start.clone(),
      control: control.clone(),
      end: end.clone(),
      startTime: cursorTime,
      duration: safeDur,
      hopHeight,
      curvatureSign: computeCurvatureSign(start, control, end),
      easeMode,
      followsJump,
    });
    cursorTime += safeDur;
  };

  if (tileIndices.length <= 1) {
    return { segments, totalDuration: 0, tileIndices };
  }

  // Direct transfer to Jail: single high parabolic leap directly to tile 10
  if (directToJail) {
    const mid = startPos.clone().lerp(endPos, 0.5);
    pushSeg('jump', 'jump', startPos, mid, endPos, 0.85, 2.5, 'in_out', false);
    return { segments, totalDuration: cursorTime, tileIndices };
  }

  const centers = tileIndices.map((idx) => {
    const c = layout[idx].center;
    return new THREE.Vector3(c.x, GROUND_Y, c.z);
  });
  const steps = tileIndices.length - 1;

  if (style === 'jump') {
    // 1. Accelerate smoothly from startPos to slightly before exit edge of tile 0
    const firstTakeoff = centers[0].clone().lerp(centers[1], TAKEOFF_T);
    const startRunDist = startPos.distanceTo(firstTakeoff);
    if (startRunDist > 0.04) {
      pushSeg(
        'run',
        'run',
        startPos,
        startPos.clone().lerp(firstTakeoff, 0.5),
        firstTakeoff,
        Math.max(0.28, (startRunDist / RUN_SPEED_UPS) * 1.18),
        0,
        'in',
        false,
      );
    }

    for (let k = 0; k < steps; k++) {
      const takeoff = centers[k].clone().lerp(centers[k + 1], TAKEOFF_T);
      const landing = centers[k].clone().lerp(centers[k + 1], LANDING_T);

      // 2. Small parabolic hop across the tile seam conserving forward momentum
      pushSeg(
        'jump',
        'jump',
        takeoff,
        takeoff.clone().lerp(landing, 0.5),
        landing,
        HOP_DURATION_SEC,
        HOP_ARC_HEIGHT,
        'linear',
        false,
      );

      if (k < steps - 1) {
        // 3. Run smoothly across intermediate tile (with rounded Bezier curve at corners)
        const nextTakeoff = centers[k + 1].clone().lerp(centers[k + 2], TAKEOFF_T);
        const cornerControl = centers[k + 1];
        const runLen = estimateCurveLength(landing, cornerControl, nextTakeoff);
        pushSeg(
          'run',
          'run',
          landing,
          cornerControl,
          nextTakeoff,
          Math.max(0.42, runLen / RUN_SPEED_UPS),
          0,
          'linear',
          true,
        );
      } else {
        // 4. Final tile: decelerate smoothly from landing point into final resting position
        const finalDist = landing.distanceTo(endPos);
        pushSeg(
          'run',
          'run',
          landing,
          landing.clone().lerp(endPos, 0.5),
          endPos,
          Math.max(0.30, (finalDist / RUN_SPEED_UPS) * 1.22),
          0,
          'out',
          true,
        );
      }
    }

    return { segments, totalDuration: cursorTime, tileIndices };
  }

  // Walk mode: continuous natural walk with rounded Bezier corners and smooth start/stop easing
  const points = centers.map((c, i) => (i === 0 ? startPos.clone() : i === steps ? endPos.clone() : c));
  let prevAnchor = points[0];

  for (let i = 1; i < points.length; i++) {
    const isIntermediateCorner = i < points.length - 1 && tileIndices[i] % 10 === 0;
    if (isIntermediateCorner) {
      const cornerCenter = points[i];
      const nextPt = points[i + 1];
      const turnIn = cornerCenter.clone().lerp(points[i - 1], 0.36);
      const turnOut = cornerCenter.clone().lerp(nextPt, 0.36);

      const straightDist = prevAnchor.distanceTo(turnIn);
      if (straightDist > 0.02) {
        pushSeg(
          'walk',
          'walk',
          prevAnchor,
          prevAnchor.clone().lerp(turnIn, 0.5),
          turnIn,
          straightDist / WALK_SPEED_UPS,
          0,
          'linear',
          false,
        );
      }

      const curveDist = estimateCurveLength(turnIn, cornerCenter, turnOut);
      pushSeg(
        'walk',
        'walk',
        turnIn,
        cornerCenter,
        turnOut,
        curveDist / WALK_SPEED_UPS,
        0,
        'linear',
        false,
      );
      prevAnchor = turnOut;
    } else {
      const target = points[i];
      const dist = prevAnchor.distanceTo(target);
      if (dist > 0.02) {
        pushSeg(
          'walk',
          'walk',
          prevAnchor,
          prevAnchor.clone().lerp(target, 0.5),
          target,
          dist / WALK_SPEED_UPS,
          0,
          'linear',
          false,
        );
      }
      prevAnchor = target;
    }
  }

  // Apply gentle ease-in on first walk segment and ease-out on last walk segment
  if (segments.length === 1) {
    segments[0].easeMode = 'in_out';
  } else if (segments.length > 1) {
    segments[0].easeMode = 'in';
    segments[segments.length - 1].easeMode = 'out';
  }

  return { segments, totalDuration: cursorTime, tileIndices };
}

export function sampleMovementPlan(plan: CharacterMovementPlan, elapsedSec: number): MotionSample {
  if (plan.segments.length === 0) {
    return {
      position: new THREE.Vector3(0, GROUND_Y, 0),
      direction: new THREE.Vector3(0, 0, 1),
      animState: 'idle',
      hopY: 0,
      scaleY: 1,
      scaleXZ: 1,
      progress: 1,
      curvature: 0,
    };
  }

  const clampedT = Math.max(0, Math.min(plan.totalDuration, elapsedSec));
  let seg = plan.segments[plan.segments.length - 1];
  for (let i = 0; i < plan.segments.length; i++) {
    const s = plan.segments[i];
    if (clampedT <= s.startTime + s.duration || i === plan.segments.length - 1) {
      seg = s;
      break;
    }
  }

  const timeInSeg = Math.max(0, clampedT - seg.startTime);
  const rawT = Math.max(0, Math.min(1, timeInSeg / seg.duration));
  const easedT = applyEase(rawT, seg.easeMode);

  const pos = evalQuadBezier(seg.start, seg.control, seg.end, easedT);
  const dir = evalQuadBezierTangent(seg.start, seg.control, seg.end, easedT);

  // True parabolic gravity arc: 4 * h * u * (1 - u)
  const hopY = seg.hopHeight > 0 ? 4 * seg.hopHeight * rawT * (1 - rawT) : 0;

  // Subtle landing compression cushion right after touching down from a hop
  let scaleY = 1;
  let scaleXZ = 1;
  if (seg.followsJump && timeInSeg < LANDING_SQUASH_SEC) {
    const squash = Math.sin((timeInSeg / LANDING_SQUASH_SEC) * Math.PI) * 0.08;
    scaleY = 1 - squash;
    scaleXZ = 1 + squash * 0.45;
  } else if (seg.kind === 'jump' && rawT < 0.18) {
    // Subtle vertical stretch at push-off
    const stretch = Math.sin((rawT / 0.18) * Math.PI) * 0.05;
    scaleY = 1 + stretch;
    scaleXZ = 1 - stretch * 0.4;
  }

  return {
    position: pos,
    direction: dir,
    animState: seg.animState,
    hopY,
    scaleY,
    scaleXZ,
    progress: plan.totalDuration > 0 ? clampedT / plan.totalDuration : 1,
    curvature: seg.curvatureSign,
  };
}

export interface BystanderSidestepResult {
  offset: THREE.Vector3;
  weight: number;
}

const SIDESTEP_ACTIVATE_DIST = 2.15;
const SIDESTEP_FULL_DIST = 0.72;
const SIDESTEP_DIST = 0.72;

/**
 * Computes a smooth lateral yield offset for a stationary character when another character
 * runs/hops past their tile, guaranteeing clear physical separation without clipping houses
 * or flipping sides mid-pass.
 * - Straight tiles: step INWARD (toward open inner park, away from outer-strip houses).
 * - Corner tiles: step OUTWARD (corners have no houses, and Bezier corner turns cut inward).
 */
export function computeBystanderSidestep(
  bystanderRestPos: THREE.Vector3,
  bystanderTile: TileTransform,
  moverPos: THREE.Vector3,
): BystanderSidestepResult {
  const dx = moverPos.x - bystanderRestPos.x;
  const dz = moverPos.z - bystanderRestPos.z;
  const dist = Math.hypot(dx, dz);

  if (dist >= SIDESTEP_ACTIVATE_DIST) {
    return { offset: new THREE.Vector3(0, 0, 0), weight: 0 };
  }

  const u = Math.max(
    0,
    Math.min(1, (SIDESTEP_ACTIVATE_DIST - dist) / (SIDESTEP_ACTIVATE_DIST - SIDESTEP_FULL_DIST)),
  );
  const weight = u * u * (3 - 2 * u);

  const outwardDir = bystanderTile.outwardNormal.clone().setY(0).normalize();
  const yieldDir = bystanderTile.isCorner ? outwardDir : outwardDir.negate();

  return {
    offset: yieldDir.multiplyScalar(SIDESTEP_DIST * weight),
    weight,
  };
}

