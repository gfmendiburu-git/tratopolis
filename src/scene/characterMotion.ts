import * as THREE from 'three';
import type { AnimationClipState } from '../assets';
import type { MovementStyleId } from '../data/palette';
import type { TileTransform } from './boardLayout';

export interface MotionSegment {
  kind: 'walk' | 'run' | 'jump';
  animState: AnimationClipState;
  start: THREE.Vector3;
  control: THREE.Vector3; // Quadratic Bezier control point (midpoint for straight segments, corner center for turns)
  end: THREE.Vector3;
  startTime: number;
  duration: number;
  hopHeight: number;
  curvatureSign: number;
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
  progress: number;
  curvature: number;
}

const GROUND_Y = 0.09;
// Edge margin on each tile: border sits at 0.50 between centers; takeoff at 0.34, land at 0.66 (0.32u inside each tile)
const TAKEOFF_T = 0.34;
const LANDING_T = 0.66;

const WALK_SPEED_UPS = 2.85; // ~0.70s per 2.0u tile — unhurried, clear Walking_A strides
const RUN_SPEED_UPS = 2.75;  // ~0.52s per 1.44u run across tile — clear Running_A strides
const HOP_DURATION_SEC = 0.36; // Crisp readable small hop in Jump_Idle pose
const HOP_ARC_HEIGHT = 0.44;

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
    });
    cursorTime += safeDur;
  };

  if (tileIndices.length <= 1) {
    return { segments, totalDuration: 0, tileIndices };
  }

  // Direct transfer to Jail: single high leap directly to tile 10
  if (directToJail) {
    const mid = startPos.clone().lerp(endPos, 0.5);
    pushSeg('jump', 'jump', startPos, mid, endPos, 0.85, 2.6);
    return { segments, totalDuration: cursorTime, tileIndices };
  }

  const centers = tileIndices.map((idx) => {
    const c = layout[idx].center;
    return new THREE.Vector3(c.x, GROUND_Y, c.z);
  });
  const steps = tileIndices.length - 1;

  if (style === 'jump') {
    // Exact cadence:
    // 1. Run from startPos to slightly before exit edge of tile 0
    // 2. Small crisp hop across edge onto slightly past entry edge of tile 1
    // 3. Run across intermediate tile (with smooth corner curve if corner) to before its exit edge, repeat
    // 4. On final tile, run from landing spot to final resting position and stop!
    const firstTakeoff = centers[0].clone().lerp(centers[1], TAKEOFF_T);
    const startRunDist = startPos.distanceTo(firstTakeoff);
    if (startRunDist > 0.04) {
      pushSeg(
        'run',
        'run',
        startPos,
        startPos.clone().lerp(firstTakeoff, 0.5),
        firstTakeoff,
        Math.max(0.24, startRunDist / RUN_SPEED_UPS),
        0,
      );
    }

    for (let k = 0; k < steps; k++) {
      const takeoff = centers[k].clone().lerp(centers[k + 1], TAKEOFF_T);
      const landing = centers[k].clone().lerp(centers[k + 1], LANDING_T);

      // Small hop across tile seam
      pushSeg(
        'jump',
        'jump',
        takeoff,
        takeoff.clone().lerp(landing, 0.5),
        landing,
        HOP_DURATION_SEC,
        HOP_ARC_HEIGHT,
      );

      if (k < steps - 1) {
        // Run across intermediate tile (k + 1) toward its exit takeoff point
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
        );
      } else {
        // Final tile: run from landing spot to final resting position
        const finalDist = landing.distanceTo(endPos);
        pushSeg(
          'run',
          'run',
          landing,
          landing.clone().lerp(endPos, 0.5),
          endPos,
          Math.max(0.28, finalDist / RUN_SPEED_UPS),
          0,
        );
      }
    }

    return { segments, totalDuration: cursorTime, tileIndices };
  }

  // Walk mode: smooth continuous walking pace (~0.70s per tile) with rounded corner Bezier turns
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
        );
      }
      prevAnchor = target;
    }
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

  const localT = Math.max(0, Math.min(1, (clampedT - seg.startTime) / seg.duration));
  const pos = evalQuadBezier(seg.start, seg.control, seg.end, localT);
  const dir = evalQuadBezierTangent(seg.start, seg.control, seg.end, localT);
  const hopY = seg.hopHeight > 0 ? Math.sin(localT * Math.PI) * seg.hopHeight : 0;

  return {
    position: pos,
    direction: dir,
    animState: seg.animState,
    hopY,
    progress: plan.totalDuration > 0 ? clampedT / plan.totalDuration : 1,
    curvature: seg.curvatureSign,
  };
}
