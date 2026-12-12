import * as THREE from 'three';

export interface DieKeyframe {
  t: number;
  pos: [number, number, number];
  quat: [number, number, number, number];
}

export interface DiceImpactEvent {
  t: number;
  position: [number, number, number];
  strength: number; // 0..1
  kind: 'ground' | 'collision';
}

export interface DiceRollTrajectory {
  variantId: number;
  duration: number;
  die1: DieKeyframe[];
  die2: DieKeyframe[];
  impacts: DiceImpactEvent[];
  stats: {
    die1TravelDist: number;
    die2TravelDist: number;
    die1TotalSpinRad: number;
    die2TotalSpinRad: number;
  };
}

interface RigidDieSim {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  quat: THREE.Quaternion;
  angVel: THREE.Vector3;
  travelDist: number;
  totalSpinRad: number;
}

const DIE_SIZE = 1.05;
const HALF = DIE_SIZE / 2;
const GRAVITY = -32.0;
const PLAZA_LIMIT = 4.15;

// Face normals in local die space matching createToyDieMesh (opposite faces sum to 7):
// 1: +Y, 6: -Y, 2: +X, 5: -X, 3: +Z, 4: -Z
const FACE_NORMALS: Record<number, THREE.Vector3> = {
  1: new THREE.Vector3(0, 1, 0),
  6: new THREE.Vector3(0, -1, 0),
  2: new THREE.Vector3(1, 0, 0),
  5: new THREE.Vector3(-1, 0, 0),
  3: new THREE.Vector3(0, 0, 1),
  4: new THREE.Vector3(0, 0, -1),
};

const CUBE_CORNERS: THREE.Vector3[] = [];
for (const x of [-HALF, HALF]) {
  for (const y of [-HALF, HALF]) {
    for (const z of [-HALF, HALF]) {
      CUBE_CORNERS.push(new THREE.Vector3(x, y, z));
    }
  }
}

/**
 * Computes the nearest exact axis-aligned upright cube rotation for a resting quaternion,
 * and returns which local face (1..6) is pointing upward (+Y).
 */
export function detectTopFace(quat: THREE.Quaternion): { face: number; worldNormal: THREE.Vector3 } {
  const up = new THREE.Vector3(0, 1, 0);
  let bestFace = 1;
  let bestDot = -Infinity;
  let bestNormal = new THREE.Vector3(0, 1, 0);

  for (let face = 1; face <= 6; face++) {
    const wn = FACE_NORMALS[face].clone().applyQuaternion(quat);
    const d = wn.dot(up);
    if (d > bestDot) {
      bestDot = d;
      bestFace = face;
      bestNormal = wn;
    }
  }
  return { face: bestFace, worldNormal: bestNormal };
}

/**
 * Generates an exact cube symmetry quaternion R_remap so that when a die mesh is pre-rotated
 * by R_remap before starting the trajectory, `desiredFace` occupies the exact face that
 * naturally lands face-up (`simulatedTopFace`) at the end of the physics roll!
 * Zero end-of-roll snapping or pip swapping.
 */
export function computeFaceRemapQuaternion(
  simulatedTopFace: number,
  desiredFace: number,
): THREE.Quaternion {
  const fromNormal = FACE_NORMALS[desiredFace];
  const toNormal = FACE_NORMALS[simulatedTopFace];
  const dot = fromNormal.dot(toNormal);

  if (dot > 0.999) {
    return new THREE.Quaternion();
  }
  if (dot < -0.999) {
    // 180-degree rotation around an orthogonal cube axis
    const axis =
      Math.abs(fromNormal.y) > 0.5 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    return new THREE.Quaternion().setFromAxisAngle(axis, Math.PI);
  }
  return new THREE.Quaternion().setFromUnitVectors(fromNormal, toNormal);
}

interface VariantPreset {
  p1: [number, number, number];
  v1: [number, number, number];
  w1: [number, number, number];
  p2: [number, number, number];
  v2: [number, number, number];
  w2: [number, number, number];
}

// 10 rich crossed-impulse variants guaranteeing >2 full rotations and >2.2 units travel
const VARIANT_PRESETS: VariantPreset[] = [
  { p1: [-3.4, 4.4, 2.5], v1: [4.2, -1.8, -2.9], w1: [11.5, 6.2, -13.0], p2: [3.3, 4.7, -2.4], v2: [-4.1, -2.1, 2.8], w2: [-12.2, -5.8, 11.4] },
  { p1: [-2.8, 4.8, -3.1], v1: [3.6, -2.2, 3.8], w1: [13.2, -7.0, 10.6], p2: [3.1, 4.3, 2.9], v2: [-3.9, -1.6, -3.5], w2: [-10.8, 8.1, -12.4] },
  { p1: [0.4, 4.9, 3.6], v1: [-1.4, -2.0, -4.6], w1: [-14.0, 5.4, 10.8], p2: [-0.8, 4.5, -3.5], v2: [1.8, -1.7, 4.4], w2: [12.6, -6.8, -11.5] },
  { p1: [-3.7, 4.6, -0.4], v1: [4.9, -1.9, 1.3], w1: [10.4, 8.5, -13.6], p2: [3.6, 4.9, 0.9], v2: [-4.7, -2.2, -1.5], w2: [-13.4, -7.2, 10.2] },
  { p1: [-3.1, 4.5, 3.0], v1: [4.0, -1.5, -3.8], w1: [14.5, -6.5, -11.0], p2: [2.7, 4.8, 2.8], v2: [-3.4, -2.4, -3.4], w2: [-11.5, 7.6, 13.0] },
  { p1: [3.2, 4.7, -2.8], v1: [-4.1, -2.0, 3.4], w1: [-12.0, 9.0, 11.8], p2: [-2.9, 4.4, -2.7], v2: [3.7, -1.6, 3.2], w2: [13.6, -8.2, -10.5] },
  { p1: [-2.4, 5.0, 3.3], v1: [3.5, -2.5, -4.2], w1: [12.8, 7.4, -12.6], p2: [3.5, 4.3, -1.6], v2: [-4.6, -1.4, 2.1], w2: [-14.2, -5.6, 11.2] },
  { p1: [3.5, 4.6, 2.1], v1: [-4.5, -1.8, -2.7], w1: [-11.8, -8.4, -12.9], p2: [-3.2, 4.9, -2.2], v2: [4.1, -2.2, 2.9], w2: [12.4, 7.9, 13.1] },
  { p1: [-1.8, 4.8, -3.4], v1: [2.6, -2.1, 4.5], w1: [15.0, -6.2, 11.2], p2: [2.2, 4.6, 3.4], v2: [-3.1, -1.9, -4.4], w2: [-13.1, 6.9, -12.2] },
  { p1: [-3.5, 4.7, 1.5], v1: [4.7, -2.0, -2.0], w1: [11.9, 9.2, -13.2], p2: [2.5, 4.9, -3.0], v2: [-3.3, -2.3, 3.9], w2: [-12.6, -7.8, 12.6] },
];

function simulateBaseVariant(variantId: number): {
  duration: number;
  die1: DieKeyframe[];
  die2: DieKeyframe[];
  die1TopFace: number;
  die2TopFace: number;
  impacts: DiceImpactEvent[];
  stats: DiceRollTrajectory['stats'];
} {
  const preset = VARIANT_PRESETS[variantId % VARIANT_PRESETS.length];
  const d1: RigidDieSim = {
    pos: new THREE.Vector3(...preset.p1),
    vel: new THREE.Vector3(...preset.v1),
    quat: new THREE.Quaternion().setFromEuler(new THREE.Euler(0.4 + variantId * 0.2, 0.7, 0.3)),
    angVel: new THREE.Vector3(...preset.w1),
    travelDist: 0,
    totalSpinRad: 0,
  };
  const d2: RigidDieSim = {
    pos: new THREE.Vector3(...preset.p2),
    vel: new THREE.Vector3(...preset.v2),
    quat: new THREE.Quaternion().setFromEuler(new THREE.Euler(0.9, 0.3 + variantId * 0.17, 0.6)),
    angVel: new THREE.Vector3(...preset.w2),
    travelDist: 0,
    totalSpinRad: 0,
  };

  const dt = 1 / 120;
  const maxTime = 2.15;
  const keyframeInterval = 1 / 60;
  let nextSample = 0;

  const die1Frames: DieKeyframe[] = [];
  const die2Frames: DieKeyframe[] = [];
  const impacts: DiceImpactEvent[] = [];
  let lastGroundImpact1 = -1;
  let lastGroundImpact2 = -1;
  let lastCollisionImpact = -1;

  const tmpCorner = new THREE.Vector3();
  const tmpRel = new THREE.Vector3();
  const tmpTorque = new THREE.Vector3();
  const tmpDq = new THREE.Quaternion();

  const stepDie = (d: RigidDieSim, t: number, isFirst: boolean) => {
    const prevX = d.pos.x;
    const prevZ = d.pos.z;

    d.vel.y += GRAVITY * dt;
    d.pos.addScaledVector(d.vel, dt);

    const spinMag = d.angVel.length();
    if (spinMag > 1e-4) {
      d.totalSpinRad += spinMag * dt;
      tmpDq.setFromAxisAngle(d.angVel.clone().divideScalar(spinMag), spinMag * dt);
      d.quat.premultiply(tmpDq).normalize();
    }

    // Ground corner contact physics
    let deepestY = 0;
    const deepestCorner = new THREE.Vector3();
    let contactCount = 0;

    for (const c of CUBE_CORNERS) {
      tmpCorner.copy(c).applyQuaternion(d.quat).add(d.pos);
      if (tmpCorner.y < 0) {
        contactCount++;
        if (tmpCorner.y < deepestY) {
          deepestY = tmpCorner.y;
          deepestCorner.copy(tmpCorner);
        }
      }
    }

    if (contactCount > 0) {
      d.pos.y -= deepestY;
      tmpRel.copy(deepestCorner).sub(d.pos);
      const impactSpeed = -d.vel.y;

      if (impactSpeed > 0.6) {
        const restitution = impactSpeed > 3.0 ? 0.44 : 0.24;
        d.vel.y = impactSpeed * restitution;
        // Ground friction and rolling torque
        d.vel.x *= 0.84;
        d.vel.z *= 0.84;
        tmpTorque.set(tmpRel.z, 0, -tmpRel.x).multiplyScalar(impactSpeed * 0.95);
        d.angVel.add(tmpTorque);
        d.angVel.multiplyScalar(0.80);

        const lastT = isFirst ? lastGroundImpact1 : lastGroundImpact2;
        if (t - lastT > 0.09) {
          impacts.push({
            t,
            position: [d.pos.x, 0.02, d.pos.z],
            strength: Math.min(1, impactSpeed / 12),
            kind: 'ground',
          });
          if (isFirst) lastGroundImpact1 = t;
          else lastGroundImpact2 = t;
        }
      } else {
        d.vel.y = Math.max(0, d.vel.y);
        d.vel.x *= 0.945;
        d.vel.z *= 0.945;
        d.angVel.multiplyScalar(0.91);

        // Gravity restoring torque to settle flat onto nearest face
        const { worldNormal } = detectTopFace(d.quat);
        const alignAxis = new THREE.Vector3().crossVectors(worldNormal, new THREE.Vector3(0, 1, 0));
        const sinAngle = alignAxis.length();
        if (sinAngle > 0.001) {
          d.angVel.addScaledVector(alignAxis.normalize(), sinAngle * 24.0 * dt);
        }
      }
    }

    // Soft containment inside central circular plaza
    const radial = Math.hypot(d.pos.x, d.pos.z);
    if (radial > PLAZA_LIMIT) {
      const nx = d.pos.x / radial;
      const nz = d.pos.z / radial;
      d.pos.x = nx * PLAZA_LIMIT;
      d.pos.z = nz * PLAZA_LIMIT;
      const vn = d.vel.x * nx + d.vel.z * nz;
      if (vn > 0) {
        d.vel.x -= 1.55 * vn * nx;
        d.vel.z -= 1.55 * vn * nz;
      }
    }

    d.travelDist += Math.hypot(d.pos.x - prevX, d.pos.z - prevZ);
  };

  let settledTimer = 0;
  let finalTime = maxTime;

  for (let t = 0; t <= maxTime; t += dt) {
    stepDie(d1, t, true);
    stepDie(d2, t, false);

    // Die-to-die elastic collision (bounding sphere radius ~0.62 * DIE_SIZE)
    const delta = new THREE.Vector3().subVectors(d2.pos, d1.pos);
    const dist = delta.length();
    const minDist = DIE_SIZE * 1.18;
    if (dist > 0.0001 && dist < minDist) {
      const normal = delta.divideScalar(dist);
      const overlap = (minDist - dist) * 0.5;
      d1.pos.addScaledVector(normal, -overlap);
      d2.pos.addScaledVector(normal, overlap);

      const relVel = new THREE.Vector3().subVectors(d2.vel, d1.vel);
      const velAlongNormal = relVel.dot(normal);
      if (velAlongNormal < 0) {
        const j = -1.55 * velAlongNormal * 0.5;
        d1.vel.addScaledVector(normal, -j);
        d2.vel.addScaledVector(normal, j);
        d1.angVel.y += j * 1.6;
        d2.angVel.y -= j * 1.6;

        if (t - lastCollisionImpact > 0.12 && Math.abs(velAlongNormal) > 0.9) {
          const mid = d1.pos.clone().add(d2.pos).multiplyScalar(0.5);
          impacts.push({
            t,
            position: [mid.x, Math.max(0.05, mid.y), mid.z],
            strength: Math.min(1, Math.abs(velAlongNormal) / 9),
            kind: 'collision',
          });
          lastCollisionImpact = t;
        }
      }
    }

    if (t >= nextSample) {
      die1Frames.push({
        t,
        pos: [d1.pos.x, d1.pos.y, d1.pos.z],
        quat: [d1.quat.x, d1.quat.y, d1.quat.z, d1.quat.w],
      });
      die2Frames.push({
        t,
        pos: [d2.pos.x, d2.pos.y, d2.pos.z],
        quat: [d2.quat.x, d2.quat.y, d2.quat.z, d2.quat.w],
      });
      nextSample += keyframeInterval;
    }

    const energy =
      d1.vel.lengthSq() + d2.vel.lengthSq() + d1.angVel.lengthSq() * 0.12 + d2.angVel.lengthSq() * 0.12;
    if (t > 0.85 && energy < 0.025 && d1.pos.y <= HALF + 0.04 && d2.pos.y <= HALF + 0.04) {
      settledTimer += dt;
      if (settledTimer > 0.14) {
        finalTime = t;
        break;
      }
    } else {
      settledTimer = 0;
    }
  }

  // Smoothly settle final 10 frames onto exact upright face orientation (zero visible jump)
  const settleFinal = (frames: DieKeyframe[]): number => {
    const last = frames[frames.length - 1];
    const qEnd = new THREE.Quaternion(...last.quat);
    const { face, worldNormal } = detectTopFace(qEnd);
    const correction = new THREE.Quaternion().setFromUnitVectors(
      worldNormal.clone().normalize(),
      new THREE.Vector3(0, 1, 0),
    );
    const qFlat = correction.multiply(qEnd).normalize();

    const blendCount = Math.min(12, frames.length);
    for (let i = 0; i < blendCount; i++) {
      const idx = frames.length - blendCount + i;
      const alpha = (i + 1) / blendCount;
      const qCur = new THREE.Quaternion(...frames[idx].quat);
      qCur.slerp(qFlat, alpha * alpha);
      frames[idx].quat = [qCur.x, qCur.y, qCur.z, qCur.w];
      frames[idx].pos[1] = THREE.MathUtils.lerp(frames[idx].pos[1], HALF, alpha);
    }
    return face;
  };

  const die1TopFace = settleFinal(die1Frames);
  const die2TopFace = settleFinal(die2Frames);

  return {
    duration: finalTime,
    die1: die1Frames,
    die2: die2Frames,
    die1TopFace,
    die2TopFace,
    impacts,
    stats: {
      die1TravelDist: d1.travelDist,
      die2TravelDist: d2.travelDist,
      die1TotalSpinRad: d1.totalSpinRad,
      die2TotalSpinRad: d2.totalSpinRad,
    },
  };
}

type BaseTrajectoryCache = ReturnType<typeof simulateBaseVariant>;
const BASE_CACHE = new Map<number, BaseTrajectoryCache>();

export function getDiceVariantCount(): number {
  return VARIANT_PRESETS.length;
}

/**
 * Returns a deterministic precomputed physics trajectory whose orientation is pre-mapped
 * BEFORE frame 0 so the dice land naturally on `(targetD1, targetD2)` with zero end snapping.
 */
export function buildDiceTrajectory(
  targetD1: number,
  targetD2: number,
  variantIndex: number,
): DiceRollTrajectory {
  const safeVariant = ((variantIndex % VARIANT_PRESETS.length) + VARIANT_PRESETS.length) % VARIANT_PRESETS.length;
  let base = BASE_CACHE.get(safeVariant);
  if (!base) {
    base = simulateBaseVariant(safeVariant);
    BASE_CACHE.set(safeVariant, base);
  }

  const remap1 = computeFaceRemapQuaternion(base.die1TopFace, targetD1);
  const remap2 = computeFaceRemapQuaternion(base.die2TopFace, targetD2);

  const applyRemap = (frames: DieKeyframe[], remap: THREE.Quaternion): DieKeyframe[] =>
    frames.map((f) => {
      const q = new THREE.Quaternion(...f.quat).multiply(remap).normalize();
      return { t: f.t, pos: [...f.pos], quat: [q.x, q.y, q.z, q.w] };
    });

  return {
    variantId: safeVariant,
    duration: base.duration,
    die1: applyRemap(base.die1, remap1),
    die2: applyRemap(base.die2, remap2),
    impacts: base.impacts,
    stats: base.stats,
  };
}

export function sampleDiceKeyframe(
  frames: DieKeyframe[],
  t: number,
  outPos: THREE.Vector3,
  outQuat: THREE.Quaternion,
): void {
  if (frames.length === 0) return;
  if (t <= frames[0].t) {
    outPos.set(...frames[0].pos);
    outQuat.set(...frames[0].quat);
    return;
  }
  const last = frames[frames.length - 1];
  if (t >= last.t) {
    outPos.set(...last.pos);
    outQuat.set(...last.quat);
    return;
  }

  // Binary search frame pair
  let lo = 0;
  let hi = frames.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (frames[mid].t <= t) lo = mid;
    else hi = mid;
  }
  const a = frames[lo];
  const b = frames[hi];
  const alpha = (t - a.t) / Math.max(0.0001, b.t - a.t);
  outPos.set(
    THREE.MathUtils.lerp(a.pos[0], b.pos[0], alpha),
    THREE.MathUtils.lerp(a.pos[1], b.pos[1], alpha),
    THREE.MathUtils.lerp(a.pos[2], b.pos[2], alpha),
  );
  const qa = new THREE.Quaternion(...a.quat);
  const qb = new THREE.Quaternion(...b.quat);
  outQuat.copy(qa).slerp(qb, alpha);
}
