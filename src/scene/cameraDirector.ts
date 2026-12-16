import * as THREE from 'three';

export interface CameraTravelInput {
  position: THREE.Vector3;
  direction: THREE.Vector3;
  progress: number;
  traveledDistance: number;
  curvature: number;
  backward: boolean;
}

export interface CameraDiceInput {
  die1Pos: THREE.Vector3;
  die2Pos: THREE.Vector3;
  elapsed: number;
}

export interface CameraRestInput {
  characterPos: THREE.Vector3;
  tileForward: THREE.Vector3;
}

export interface CameraDirectorFrame {
  position: THREE.Vector3;
  lookAt: THREE.Vector3;
  roll: number;
}

const OVERVIEW_PAN_LIMIT = 12.2;
const OVERVIEW_MIN_ZOOM = 0.36;
const OVERVIEW_MAX_ZOOM = 1.12;

/**
 * Computes the exact board outward normal from a forward tangent on our clockwise square track:
 * Bottom (-X) -> +Z | Left (-Z) -> -X | Top (+X) -> -Z | Right (+Z) -> +X
 */
export function forwardToBoardOutward(forward: THREE.Vector3): THREE.Vector3 {
  const out = new THREE.Vector3(forward.z, 0, -forward.x);
  if (out.lengthSq() < 1e-6) return new THREE.Vector3(0, 0, 1);
  return out.normalize();
}

/**
 * Computes the camera distance required to fit the entire 40-tile board (23.2u outer span)
 * cleanly inside any viewport aspect ratio (including narrow 20:9 / 21:9 portrait phones).
 */
export function computeOverviewFitDistance(aspect: number, fovDeg = 40): number {
  const safeAspect = Math.max(0.35, aspect);
  const vHalfTan = Math.tan(THREE.MathUtils.degToRad(fovDeg * 0.5));
  const hHalfTan = vHalfTan * safeAspect;
  // 12.8 half-width = 11.6 board half-span + 1.2 breathing margin on both edges
  const distForWidth = 12.8 / hHalfTan;
  // Reserve headroom for top HUD and bottom action dock
  const distForHeight = 14.2 / (vHalfTan * 0.72);
  return Math.max(distForWidth, distForHeight);
}

function directionToAngle(dir: THREE.Vector3): number {
  return Math.atan2(dir.x, dir.z);
}

function angleToForward(angle: number): THREE.Vector3 {
  return new THREE.Vector3(Math.sin(angle), 0, Math.cos(angle));
}

function shortestAngleDelta(from: number, to: number): number {
  let diff = to - from;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

/**
 * Cinematic mobile-portrait (FOV 40°) camera director for Tratópolis.
 *
 * Uses a continuous scalar heading angle (`smoothTrackAngle`) with shortest-angle interpolation
 * instead of Vector3 lerp-normalize, guaranteeing ZERO 180° antipodal locks when switching players
 * across opposite sides of the board, while keeping the hero dead-centered inside narrow 20:9/21:9
 * portrait viewports on all 40 tiles, all 4 corners, and dice-to-travel handoffs.
 *
 * In overview mode, dynamically fits the full 40-tile board on portrait screens and supports
 * 1-finger touch panning with inertia, 2-finger pinch zoom, and double-tap zoom toggle.
 */
export class CameraDirector {
  private camPos = new THREE.Vector3(15.5, 9.2, 16.0);
  private camLook = new THREE.Vector3(10.0, 0.65, 10.0);
  private smoothTrackAngle = Math.atan2(-1, 0);
  private smoothRoll = 0;
  private lastMode: 'overview' | 'dice' | 'travel' | 'build' | 'rest' = 'rest';

  // Interactive overview pan & zoom state
  private overviewPan = new THREE.Vector2(0, 0);
  private overviewPanVel = new THREE.Vector2(0, 0);
  private overviewDragging = false;
  private overviewZoom = 1.0; // 1.0 = full 40-tile board fit; < 1.0 = closer street inspection
  private lastAspect = 0.5;

  private shake = new THREE.Vector3();
  private shakeVel = new THREE.Vector3();
  private initialized = false;

  snapToRest(rest: CameraRestInput): void {
    const fwd = rest.tileForward.clone().setY(0);
    if (fwd.lengthSq() > 1e-5) {
      this.smoothTrackAngle = directionToAngle(fwd.normalize());
    }
    const smoothFwd = angleToForward(this.smoothTrackAngle);
    const outward = forwardToBoardOutward(smoothFwd);

    this.camLook.set(rest.characterPos.x, 0.65, rest.characterPos.z);
    this.camPos
      .copy(rest.characterPos)
      .addScaledVector(outward, 4.2)
      .addScaledVector(smoothFwd, -6.4)
      .setY(6.7);
    this.smoothRoll = 0;
    this.lastMode = 'rest';
    this.initialized = true;
  }

  addImpactImpulse(strength: number, dirSign = 1): void {
    this.shakeVel.y -= strength * 2.1;
    this.shakeVel.x += dirSign * strength * 0.75;
  }

  resetOverview(): void {
    this.overviewPan.set(0, 0);
    this.overviewPanVel.set(0, 0);
    this.overviewDragging = false;
    this.overviewZoom = 1.0;
  }

  beginOverviewDrag(): void {
    this.overviewDragging = true;
    this.overviewPanVel.set(0, 0);
  }

  panOverviewByPixels(dxPx: number, dyPx: number, viewportHeightPx: number): void {
    const safeH = Math.max(200, viewportHeightPx);
    const fitDist = computeOverviewFitDistance(this.lastAspect, 40) * this.overviewZoom;
    // World height visible across screen height at current overview distance -> 1:1 finger tracking!
    const visibleWorldH = 2 * fitDist * Math.tan(THREE.MathUtils.degToRad(20));
    const unitsPerPx = visibleWorldH / safeH;

    const deltaX = -dxPx * unitsPerPx;
    const deltaZ = -dyPx * unitsPerPx * 1.15;

    this.overviewPan.x = THREE.MathUtils.clamp(
      this.overviewPan.x + deltaX,
      -OVERVIEW_PAN_LIMIT,
      OVERVIEW_PAN_LIMIT,
    );
    this.overviewPan.y = THREE.MathUtils.clamp(
      this.overviewPan.y + deltaZ,
      -OVERVIEW_PAN_LIMIT,
      OVERVIEW_PAN_LIMIT,
    );
    this.overviewPanVel.set(
      THREE.MathUtils.clamp(deltaX * 38, -28, 28),
      THREE.MathUtils.clamp(deltaZ * 38, -28, 28),
    );
  }

  endOverviewDrag(): void {
    this.overviewDragging = false;
  }

  scaleOverviewZoom(pinchRatio: number): void {
    if (!Number.isFinite(pinchRatio) || pinchRatio <= 0) return;
    // Pinching fingers apart (pinchRatio > 1) zooms IN (smaller overviewZoom)
    this.overviewZoom = THREE.MathUtils.clamp(
      this.overviewZoom / pinchRatio,
      OVERVIEW_MIN_ZOOM,
      OVERVIEW_MAX_ZOOM,
    );
  }

  toggleOverviewZoomPreset(): void {
    if (this.overviewZoom > 0.72) {
      this.overviewZoom = 0.48;
    } else {
      this.overviewZoom = 1.0;
      this.overviewPan.set(0, 0);
      this.overviewPanVel.set(0, 0);
    }
  }

  getOverviewState(): { panX: number; panZ: number; zoom: number } {
    return {
      panX: this.overviewPan.x,
      panZ: this.overviewPan.y,
      zoom: this.overviewZoom,
    };
  }

  update(params: {
    dt: number;
    elapsedSec: number;
    aspect?: number;
    overviewMode: boolean;
    dice: CameraDiceInput | null;
    travel: CameraTravelInput | null;
    buildFocus: { position: THREE.Vector3; outward: THREE.Vector3 } | null;
    rest: CameraRestInput;
  }): CameraDirectorFrame {
    const { dt, elapsedSec, aspect, overviewMode, dice, travel, buildFocus, rest } = params;
    if (aspect && aspect > 0) {
      this.lastAspect = aspect;
    }

    if (!this.initialized) {
      this.snapToRest(rest);
    }

    const desiredPos = new THREE.Vector3();
    const desiredLook = new THREE.Vector3();
    let targetRoll = 0;
    let posRate = 4.5;
    let lookRate = 6.0;

    if (overviewMode) {
      if (!this.overviewDragging && this.overviewPanVel.lengthSq() > 0.001) {
        this.overviewPan.x = THREE.MathUtils.clamp(
          this.overviewPan.x + this.overviewPanVel.x * dt,
          -OVERVIEW_PAN_LIMIT,
          OVERVIEW_PAN_LIMIT,
        );
        this.overviewPan.y = THREE.MathUtils.clamp(
          this.overviewPan.y + this.overviewPanVel.y * dt,
          -OVERVIEW_PAN_LIMIT,
          OVERVIEW_PAN_LIMIT,
        );
        this.overviewPanVel.multiplyScalar(Math.exp(-8.0 * dt));
      }

      const baseDist = computeOverviewFitDistance(this.lastAspect, 40);
      const effectiveDist = baseDist * this.overviewZoom;
      const height = effectiveDist * 0.87;
      const zOffset = effectiveDist * 0.46;

      desiredLook.set(this.overviewPan.x, 0, this.overviewPan.y);
      desiredPos.set(this.overviewPan.x, height, this.overviewPan.y + zOffset);
      posRate = this.overviewDragging ? 18.0 : 6.2;
      lookRate = this.overviewDragging ? 18.0 : 6.8;
      this.lastMode = 'overview';
    } else if (dice) {
      const mid = dice.die1Pos.clone().add(dice.die2Pos).multiplyScalar(0.5);
      const spread = dice.die1Pos.distanceTo(dice.die2Pos);
      // Slightly wider framing on launch, smooth cinematic push-in after initial bounces
      const zoomT = THREE.MathUtils.smoothstep(dice.elapsed, 0.22, 1.05);
      const dist = THREE.MathUtils.lerp(11.4, 8.2, zoomT) + Math.min(2.6, spread * 0.48);
      const height = THREE.MathUtils.lerp(10.6, 7.8, zoomT) + Math.min(1.5, spread * 0.25);

      desiredLook.set(mid.x * 0.75, 0.42, mid.z * 0.75);
      desiredPos.set(mid.x * 0.45, height, mid.z * 0.45 + dist);
      posRate = 5.6;
      lookRate = 6.8;
      this.lastMode = 'dice';
    } else if (travel) {
      const trackForward = travel.direction.clone().setY(0);
      if (travel.backward) trackForward.negate();
      if (trackForward.lengthSq() > 1e-5) {
        trackForward.normalize();
        const targetAngle = directionToAngle(trackForward);
        // When entering travel from dice plaza or overview, snap heading immediately to the hero's side
        // so the camera NEVER swings from the opposite side of the board!
        if (this.lastMode === 'dice' || this.lastMode === 'overview') {
          this.smoothTrackAngle = targetAngle;
        } else {
          const turnAlpha = 1 - Math.exp(-5.4 * dt);
          this.smoothTrackAngle += shortestAngleDelta(this.smoothTrackAngle, targetAngle) * turnAlpha;
        }
      }
      const smoothFwd = angleToForward(this.smoothTrackAngle);
      const smoothOutward = forwardToBoardOutward(smoothFwd);

      // Gentle ramp-in at departure, clean fade-out to 0 on final 28% so arrival never snaps or re-anticipates
      const departureRamp = THREE.MathUtils.smoothstep(travel.progress, 0.0, 0.14);
      const arrivalFade = 1 - THREE.MathUtils.smoothstep(travel.progress, 0.72, 1.0);
      const dynamicWeight = departureRamp * arrivalFade;

      // Subtle distance-linked arc + tiny vertical stride oscillation
      const swayArc = Math.sin(travel.traveledDistance * 0.48) * 0.20 * dynamicWeight;
      const verticalOsc = Math.sin(travel.traveledDistance * 1.9) * 0.05 * dynamicWeight;

      // Portrait-optimized heroic 3/4 oblique chase (~25% closer than resting moderate view)
      // Narrower lateral angle keeps forward travel centered vertically in 20:9 / 21:9 screens!
      const sideDist = 3.25 + swayArc;
      const trailDist = 5.1;
      const camHeight = 4.65 + verticalOsc;

      desiredPos
        .copy(travel.position)
        .addScaledVector(smoothOutward, sideDist)
        .addScaledVector(smoothFwd, -trailDist);
      desiredPos.y = camHeight;

      // Suppress look-ahead while camera is still closing distance from dice plaza so hero stays dead-center
      const posGap = this.camPos.distanceTo(desiredPos);
      const lockWeight = 1 - THREE.MathUtils.clamp((posGap - 1.2) / 3.5, 0, 1);
      const lookAhead = 0.36 * dynamicWeight * lockWeight;
      const lookForward = travel.backward ? -lookAhead : lookAhead;
      desiredLook
        .copy(travel.position)
        .addScaledVector(smoothFwd, lookForward);
      desiredLook.y = 0.72;

      targetRoll = THREE.MathUtils.clamp(travel.curvature * 0.032 * dynamicWeight, -0.032, 0.032);
      // Ultra-tight gaze lock keeps hero near screen center even across corners & dice-to-travel handoffs
      posRate = posGap > 2.5 ? 11.5 : 9.4;
      lookRate = posGap > 2.5 ? 24.0 : 18.5;
      this.lastMode = 'travel';
    } else if (buildFocus) {
      desiredLook.copy(buildFocus.position).setY(0.55);
      desiredPos
        .copy(buildFocus.position)
        .addScaledVector(buildFocus.outward, 5.6)
        .setY(5.2);
      posRate = 4.8;
      lookRate = 6.2;
      this.lastMode = 'build';
    } else {
      // Resting heroic oblique perspective on the exact same track-aligned sightline
      const tileFwd = rest.tileForward.clone().setY(0);
      if (tileFwd.lengthSq() > 1e-5) {
        tileFwd.normalize();
        const targetAngle = directionToAngle(tileFwd);
        const angleGap = Math.abs(shortestAngleDelta(this.smoothTrackAngle, targetAngle));
        // Rotate decisively via shortest-angle (never stalls at 180° when switching across board!)
        const restTurnRate = angleGap > Math.PI * 0.4 ? 7.0 : 3.8;
        const restTurnAlpha = 1 - Math.exp(-restTurnRate * dt);
        this.smoothTrackAngle += shortestAngleDelta(this.smoothTrackAngle, targetAngle) * restTurnAlpha;
      }
      const smoothFwd = angleToForward(this.smoothTrackAngle);
      const outward = forwardToBoardOutward(smoothFwd);
      const idleFloatY = Math.sin(elapsedSec * 1.05) * 0.055;

      desiredPos
        .copy(rest.characterPos)
        .addScaledVector(outward, 4.2)
        .addScaledVector(smoothFwd, -6.4);
      desiredPos.y = 6.7 + idleFloatY;

      // Zero look-ahead at rest: cleanly centered on the character with no residual turn
      desiredLook.set(rest.characterPos.x, 0.65, rest.characterPos.z);
      targetRoll = 0;

      // Glide briskly when switching to another player across the board, then ease softly when settled
      const lookGap = this.camLook.distanceTo(desiredLook);
      posRate = lookGap > 2.5 ? 5.6 : 3.0;
      lookRate = lookGap > 2.5 ? 10.5 : 4.8;
      this.lastMode = 'rest';
    }

    const posAlpha = 1 - Math.exp(-posRate * dt);
    const lookAlpha = 1 - Math.exp(-lookRate * dt);
    const rollAlpha = 1 - Math.exp(-5.0 * dt);

    this.camPos.lerp(desiredPos, posAlpha);
    this.camLook.lerp(desiredLook, lookAlpha);
    this.smoothRoll = THREE.MathUtils.lerp(this.smoothRoll, targetRoll, rollAlpha);

    // Damped spring camera micro-shake for dice ground hits
    this.shakeVel.addScaledVector(this.shake, -140 * dt);
    this.shakeVel.multiplyScalar(Math.exp(-16 * dt));
    this.shake.addScaledVector(this.shakeVel, dt);

    return {
      position: this.camPos.clone().add(this.shake),
      lookAt: this.camLook.clone(),
      roll: this.smoothRoll,
    };
  }
}
