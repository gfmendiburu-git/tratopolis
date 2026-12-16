import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { getAssetsCatalog, getCityData, getDefaultDecks } from '../src/data';
import {
  deriveReadableCharacterName,
  normalizeModelToBounds,
  resourceManager,
} from '../src/assets';
import {
  buildBoardLayout,
  buildInnerCornerDecorations,
  getBuildingSlotTransform,
  getOccupantOffset,
} from '../src/scene/boardLayout';
import { CameraDirector, computeOverviewFitDistance } from '../src/scene/cameraDirector';
import {
  buildCharacterMovementPlan,
  computeBystanderSidestep,
  sampleMovementPlan,
} from '../src/scene/characterMotion';
import { COLOR_GRADING_FRAGMENT_SHADER } from '../src/scene/colorGrading';
import {
  buildDiceTrajectory,
  detectTopFace,
  getDiceVariantCount,
} from '../src/scene/dicePhysics';

describe('Tudela board data, 3D layout, asset normalization, and dice physics', () => {
  it('contains exactly 40 tiles with 8 street groups, 4 stations, and 2 utilities', () => {
    const city = getCityData('tudela');
    expect(city.tiles).toHaveLength(40);
    expect(city.tiles[0].name).toBe('Salida');
    expect(city.tiles[10].name).toContain('Cárcel');
    expect(city.tiles[20].name).toContain('Aparcamiento');
    expect(city.tiles[30].name).toBe('Ve a la cárcel');
    expect(city.tiles[39].name).toBe('Plaza de los Fueros');

    const streetGroups = new Set(
      city.tiles
        .filter((t) => t.kind === 'property' && t.group !== 'rail' && t.group !== 'utility')
        .map((t) => t.group),
    );
    expect(streetGroups.size).toBe(8);
    expect(city.tiles.filter((t) => t.group === 'rail')).toHaveLength(4);
    expect(city.tiles.filter((t) => t.group === 'utility')).toHaveLength(2);
  });

  it('preserves 16 luck and 16 community cards including repeated luck_4 and luck_5', () => {
    const decks = getDefaultDecks();
    expect(decks.luck).toHaveLength(16);
    expect(decks.community).toHaveLength(16);
    const l4 = decks.luck.find((c) => c.id === 'luck_4');
    const l5 = decks.luck.find((c) => c.id === 'luck_5');
    expect(l4?.text).toBe('Paga 150 € de gastos escolares.');
    expect(l5?.text).toBe('Paga 150 € de gastos escolares.');
  });

  it('arranges 40 tiles in a continuous 10-per-side square with unobstructed central plaza and outer building strips', () => {
    const layout = buildBoardLayout();
    expect(layout).toHaveLength(40);
    expect(layout.filter((t) => t.isCorner).map((t) => t.index)).toEqual([0, 10, 20, 30]);

    // Consecutive tiles are exactly 2.0 units apart
    for (let i = 0; i < 40; i++) {
      const a = layout[i].center;
      const b = layout[(i + 1) % 40].center;
      expect(a.distanceTo(b)).toBeCloseTo(2.0, 4);
    }

    // Houses sit strictly on outer strip away from tile center
    for (const sampleIdx of [1, 11, 21, 31]) {
      const tf = layout[sampleIdx];
      for (let slot = 0; slot < 4; slot++) {
        const b = getBuildingSlotTransform(tf, 4, slot);
        const offsetFromCenter = b.position.clone().sub(tf.center);
        expect(offsetFromCenter.dot(tf.outwardNormal)).toBeGreaterThan(0.65);
      }
    }

    // 1 occupant rests at exact tile center; 2..4 occupants separate cleanly
    const t1 = layout[1];
    expect(getOccupantOffset(t1, 0, 1).length()).toBe(0);
    expect(getOccupantOffset(t1, 0, 2).distanceTo(getOccupantOffset(t1, 1, 2))).toBeGreaterThan(0.5);
    expect(getOccupantOffset(t1, 0, 4).distanceTo(getOccupantOffset(t1, 3, 4))).toBeGreaterThan(0.5);

    // Inner park decorations stay clear of the central dice circle (radius 4.6)
    const props = buildInnerCornerDecorations();
    expect(props.length).toBeGreaterThanOrEqual(32);
    for (const p of props) {
      const r = Math.hypot(p.position[0], p.position[2]);
      expect(r).toBeGreaterThan(5.0);
    }
  });

  it('normalizes arbitrary 3D model sizes to exact bounds centered at y = 0 and derives readable names', () => {
    const giantHouse = new THREE.Mesh(new THREE.BoxGeometry(12, 18, 9));
    giantHouse.position.set(5, -7, 3);
    const normalizedHouse = normalizeModelToBounds(giantHouse, {
      maxWidth: 0.38,
      maxDepth: 0.38,
      maxHeight: 0.40,
    });
    const box = new THREE.Box3().setFromObject(normalizedHouse);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);

    expect(box.min.y).toBeCloseTo(0, 3);
    expect(center.x).toBeCloseTo(0, 3);
    expect(center.z).toBeCloseTo(0, 3);
    expect(size.x).toBeLessThanOrEqual(0.381);
    expect(size.z).toBeLessThanOrEqual(0.381);
    expect(size.y).toBeLessThanOrEqual(0.401);

    expect(deriveReadableCharacterName('characters/don_quijote_v2.glb')).toBe('Don Quijote');
    expect(getAssetsCatalog().characters.length).toBeGreaterThanOrEqual(4);
    expect(resourceManager.getCharacters().length).toBeGreaterThanOrEqual(4);
  });

  it('provides >= 8 dynamic physics dice variants that spin > 2 turns, travel > 1 tile, and land on exact target faces', () => {
    const count = getDiceVariantCount();
    expect(count).toBeGreaterThanOrEqual(8);

    for (let v = 0; v < count; v++) {
      const target1 = (v % 6) + 1;
      const target2 = ((v * 2 + 1) % 6) + 1;
      const traj = buildDiceTrajectory(target1, target2, v);

      // More than 2 full revolutions (4 * PI rad) and > 1 tile (2.0 units) travel
      expect(traj.stats.die1TotalSpinRad).toBeGreaterThan(Math.PI * 4);
      expect(traj.stats.die2TotalSpinRad).toBeGreaterThan(Math.PI * 4);
      expect(traj.stats.die1TravelDist).toBeGreaterThan(2.0);
      expect(traj.stats.die2TravelDist).toBeGreaterThan(2.0);
      expect(traj.impacts.length).toBeGreaterThan(0);

      // Final face matches rules target with zero post-roll correction
      const endQ1 = new THREE.Quaternion(...traj.die1[traj.die1.length - 1].quat);
      const endQ2 = new THREE.Quaternion(...traj.die2[traj.die2.length - 1].quat);
      expect(detectTopFace(endQ1).face).toBe(target1);
      expect(detectTopFace(endQ2).face).toBe(target2);
    }
  });

  it('loads and validates all 51 KayKit character GLBs and shared Rig_Medium animations', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
    const { clone: cloneSkinned } = await import('three/examples/jsm/utils/SkeletonUtils.js');

    const catalog = getAssetsCatalog();
    expect(catalog.characters).toHaveLength(51);

    const customDir = path.resolve(process.cwd(), 'public/assets/custom');
    for (const bundle of catalog.shared_animation_bundles) {
      expect(fs.existsSync(path.join(customDir, bundle))).toBe(true);
    }
    for (const ch of catalog.characters) {
      expect(ch.model_path).toBeTruthy();
      expect(fs.existsSync(path.join(customDir, ch.model_path!))).toBe(true);
    }

    // Parse shared animations & sample characters using real Three.js GLTFLoader
    (globalThis as unknown as Record<string, unknown>).self = globalThis;
    (globalThis as unknown as Record<string, unknown>).createImageBitmap = async () => ({
      width: 1,
      height: 1,
      close() {},
    });

    const parseGlb = (filePath: string) => {
      const buf = fs.readFileSync(filePath);
      const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
      return new Promise<{ scene: THREE.Group; animations: THREE.AnimationClip[] }>(
        (resolve, reject) => new GLTFLoader().parse(ab, '', resolve, reject),
      );
    };

    const sharedClips: THREE.AnimationClip[] = [];
    for (const bundle of catalog.shared_animation_bundles) {
      const parsed = await parseGlb(path.join(customDir, bundle));
      sharedClips.push(...parsed.animations);
    }

    // Verify all 4 mapped locomotion clip categories resolve cleanly
    for (const state of ['idle', 'walk', 'run', 'jump'] as const) {
      const aliases = catalog.default_animation_clips[state].map((s) => s.toLowerCase());
      const found = sharedClips.find((c) => aliases.includes(c.name.toLowerCase()));
      expect(found, `Missing clip for ${state}`).toBeDefined();
    }

    const idleClip = sharedClips.find((c) => c.name === 'Idle_A')!;
    for (const sampleId of [
      'kaykit_knight',
      'kaykit_combat_mech',
      'kaykit_action_figure',
      'kaykit_paladin',
      'kaykit_witch',
      'kaykit_toy_soldier',
      'kaykit_space_ranger',
    ]) {
      const entry = catalog.characters.find((c) => c.id === sampleId)!;
      const gltf = await parseGlb(path.join(customDir, entry.model_path!));
      const cloned = cloneSkinned(gltf.scene);

      // Every animation track must bind to a real bone on the cloned skeleton
      for (const track of idleClip.tracks) {
        const parsedTrack = THREE.PropertyBinding.parseTrackName(track.name);
        expect(THREE.PropertyBinding.findNode(cloned, parsedTrack.nodeName)).not.toBeNull();
      }

      const mixer = new THREE.AnimationMixer(cloned);
      mixer.clipAction(idleClip).play();
      mixer.update(0.01);
      cloned.updateMatrixWorld(true);

      const normalized = normalizeModelToBounds(cloned, { maxHeight: entry.target_height });
      const box = new THREE.Box3().setFromObject(normalized);
      const size = new THREE.Vector3();
      box.getSize(size);
      expect(box.min.y).toBeCloseTo(0, 2);
      expect(size.y).toBeCloseTo(1.1, 2);
    }
  });

  it('includes cube_yellow.gltf dice model with valid relative bin and texture files', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const catalog = getAssetsCatalog();
    expect(catalog.models.dice_gold?.model_path).toBe('dice/cube_yellow.gltf');
    expect(catalog.models.dice_ivory?.model_path).toBe('dice/cube_yellow.gltf');

    const diceDir = path.resolve(process.cwd(), 'public/assets/custom/dice');
    const gltfJson = JSON.parse(fs.readFileSync(path.join(diceDir, 'cube_yellow.gltf'), 'utf8'));
    for (const buf of gltfJson.buffers ?? []) {
      expect(fs.existsSync(path.join(diceDir, buf.uri))).toBe(true);
    }
    for (const img of gltfJson.images ?? []) {
      expect(fs.existsSync(path.join(diceDir, img.uri))).toBe(true);
    }
    expect(fs.existsSync(path.join(diceDir, 'dice_yellow.png'))).toBe(true);
  });

  it('builds exact run -> small border hop -> land past edge -> run cadence in jump mode and readable walk pace', () => {
    const layout = buildBoardLayout();
    const tileIndices = [9, 10, 11, 12]; // Includes corner tile 10
    const startPos = layout[9].center.clone().setY(0.09);
    const endPos = layout[12].center.clone().setY(0.09);

    const jumpPlan = buildCharacterMovementPlan({
      tileIndices,
      layout,
      startPos,
      endPos,
      style: 'jump',
      directToJail: false,
    });

    // Exact alternating pattern: run -> jump -> run -> jump -> run -> jump -> run
    expect(jumpPlan.segments.map((s) => s.kind)).toEqual([
      'run',
      'jump',
      'run',
      'jump',
      'run',
      'jump',
      'run',
    ]);
    // Readable pacing (>= 0.75s per tile) so animations are clearly visible
    expect(jumpPlan.totalDuration / 3).toBeGreaterThanOrEqual(0.75);

    // First hop takes off before seam (0.60u from center) and lands past entry edge (0.60u from next center)
    const firstHop = jumpPlan.segments[1];
    const midRun = jumpPlan.segments[2];
    expect(firstHop.hopHeight).toBeGreaterThan(0.3);
    expect(firstHop.hopHeight).toBeLessThan(0.5);
    expect(firstHop.start.distanceTo(layout[9].center.clone().setY(0.09))).toBeCloseTo(0.60, 2);
    expect(firstHop.end.distanceTo(layout[10].center.clone().setY(0.09))).toBeCloseTo(0.60, 2);

    // Conserved forward momentum: no abrupt mid-air braking between run and hop
    const hopHorizSpeed = firstHop.start.distanceTo(firstHop.end) / firstHop.duration;
    const runHorizSpeed = midRun.start.distanceTo(midRun.end) / midRun.duration;
    expect(hopHorizSpeed / runHorizSpeed).toBeGreaterThanOrEqual(0.8);

    // True parabolic gravity curve: at 25% of hop, height is exactly 0.75 * h; at 50%, 1.0 * h
    const quarterHop = sampleMovementPlan(jumpPlan, firstHop.startTime + firstHop.duration * 0.25);
    expect(quarterHop.animState).toBe('jump');
    expect(quarterHop.hopY).toBeCloseTo(firstHop.hopHeight * 0.75, 2);

    const midHopSample = sampleMovementPlan(jumpPlan, firstHop.startTime + firstHop.duration * 0.5);
    expect(midHopSample.hopY).toBeCloseTo(firstHop.hopHeight, 2);

    // Subtle landing squash right after touching down on next tile
    const postLanding = sampleMovementPlan(jumpPlan, midRun.startTime + 0.04);
    expect(postLanding.animState).toBe('run');
    expect(postLanding.scaleY).toBeLessThan(1.0);

    const finalSample = sampleMovementPlan(jumpPlan, jumpPlan.totalDuration);
    expect(finalSample.position.distanceTo(endPos)).toBeLessThan(0.001);

    // Jump catalog prioritizes Jump_Full_Short (push-off -> apex -> landing)
    expect(getAssetsCatalog().default_animation_clips.jump[0]).toBe('Jump_Full_Short');

    // Walk mode pacing is unhurried and clearly legible (>= 0.80s per tile)
    const walkPlan = buildCharacterMovementPlan({
      tileIndices,
      layout,
      startPos,
      endPos,
      style: 'walk',
      directToJail: false,
    });
    expect(walkPlan.segments.every((s) => s.animState === 'walk')).toBe(true);
    expect(walkPlan.totalDuration / 3).toBeGreaterThanOrEqual(0.80);

    // Color grading fragment shader encodes linear FBO output back to sRGB after ACES tone mapping
    expect(COLOR_GRADING_FRAGMENT_SHADER).toContain('acesFilmic');
    expect(COLOR_GRADING_FRAGMENT_SHADER).toContain('linearToSRGB');
  });

  it('keeps follow camera strictly behind hero and centered in 20:9 portrait viewport across full straight and corner travel', () => {
    const layout = buildBoardLayout();
    const director = new CameraDirector();
    // Travel across entire second half of bottom side + around corner 10 onto left side (tiles 2..12)
    const tileIndices = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
    const startPos = layout[2].center.clone().setY(0.09);
    const endPos = layout[12].center.clone().setY(0.09);

    director.snapToRest({
      characterPos: startPos,
      tileForward: layout[2].forwardTangent,
    });

    const plan = buildCharacterMovementPlan({
      tileIndices,
      layout,
      startPos,
      endPos,
      style: 'jump',
      directToJail: false,
    });

    const cam = new THREE.PerspectiveCamera(40, 393 / 873, 0.5, 220);
    const dt = 1 / 60;
    let traveled = 0;
    let prevPos = startPos.clone();
    let maxAbsNdcX = 0;
    let maxAbsNdcY = 0;
    let maxForwardDot = -Infinity;

    for (let t = 0; t <= plan.totalDuration; t += dt) {
      const sample = sampleMovementPlan(plan, t);
      traveled += sample.position.distanceTo(prevPos);
      prevPos.copy(sample.position);

      const frame = director.update({
        dt,
        elapsedSec: t,
        overviewMode: false,
        dice: null,
        travel: {
          position: sample.position,
          direction: sample.direction,
          progress: sample.progress,
          traveledDistance: traveled,
          curvature: sample.curvature,
          backward: false,
        },
        buildFocus: null,
        rest: { characterPos: sample.position, tileForward: sample.direction },
      });

      cam.position.copy(frame.position);
      cam.lookAt(frame.lookAt);
      cam.rotateZ(frame.roll);
      cam.updateMatrixWorld(true);

      // Camera must stay strictly behind the character along forward travel direction
      const rel = frame.position.clone().sub(sample.position).setY(0);
      const forwardDot = rel.dot(sample.direction);
      if (sample.curvature === 0) {
        maxForwardDot = Math.max(maxForwardDot, forwardDot);
      }

      // Project hero torso to 20:9 portrait screen NDC
      const torso = new THREE.Vector3(sample.position.x, 0.72 + sample.hopY, sample.position.z);
      torso.project(cam);
      maxAbsNdcX = Math.max(maxAbsNdcX, Math.abs(torso.x));
      maxAbsNdcY = Math.max(maxAbsNdcY, Math.abs(torso.y));
    }

    // Strictly behind character on every straight-side frame (NEVER overtakes!)
    expect(maxForwardDot).toBeLessThan(-2.5);
    // Hero stays cleanly framed near portrait center on every frame (zero edge clipping)
    expect(maxAbsNdcX).toBeLessThan(0.36);
    expect(maxAbsNdcY).toBeLessThan(0.36);

    // Arrival into rest smoothly pulls back and centers directly on destination hero
    let restFrame = director.update({
      dt,
      elapsedSec: plan.totalDuration + dt,
      overviewMode: false,
      dice: null,
      travel: null,
      buildFocus: null,
      rest: { characterPos: endPos, tileForward: layout[12].forwardTangent },
    });
    const distAtArrival = restFrame.position.distanceTo(endPos);
    for (let i = 0; i < 120; i++) {
      restFrame = director.update({
        dt,
        elapsedSec: plan.totalDuration + (i + 2) * dt,
        overviewMode: false,
        dice: null,
        travel: null,
        buildFocus: null,
        rest: { characterPos: endPos, tileForward: layout[12].forwardTangent },
      });
    }
    const distAtRest = restFrame.position.distanceTo(endPos);
    expect(distAtRest).toBeGreaterThan(distAtArrival + 1.2);
    expect(restFrame.lookAt.distanceTo(new THREE.Vector3(endPos.x, 0.65, endPos.z))).toBeLessThan(0.05);
  });

  it('fits all 40 board tiles inside 20:9 and 21:9 portrait viewports in overview mode and clamps pan/zoom', () => {
    const outerCorners = [
      new THREE.Vector3(-11.0, 0, -11.0),
      new THREE.Vector3(11.0, 0, -11.0),
      new THREE.Vector3(-11.0, 0, 11.0),
      new THREE.Vector3(11.0, 0, 11.0),
    ];

    for (const aspect of [393 / 873, 360 / 840]) {
      const director = new CameraDirector();
      const fitDist = computeOverviewFitDistance(aspect, 40);
      expect(fitDist).toBeGreaterThan(60);

      let frame = director.update({
        dt: 1 / 60,
        elapsedSec: 0,
        aspect,
        overviewMode: true,
        dice: null,
        travel: null,
        buildFocus: null,
        rest: {
          characterPos: new THREE.Vector3(10, 0.09, 10),
          tileForward: new THREE.Vector3(-1, 0, 0),
        },
      });
      for (let i = 1; i <= 180; i++) {
        frame = director.update({
          dt: 1 / 60,
          elapsedSec: i / 60,
          aspect,
          overviewMode: true,
          dice: null,
          travel: null,
          buildFocus: null,
          rest: {
            characterPos: new THREE.Vector3(10, 0.09, 10),
            tileForward: new THREE.Vector3(-1, 0, 0),
          },
        });
      }

      const cam = new THREE.PerspectiveCamera(40, aspect, 0.5, 220);
      cam.position.copy(frame.position);
      cam.lookAt(frame.lookAt);
      cam.updateMatrixWorld(true);

      // Every outer corner of the 40-tile board must fit inside portrait screen without clipping
      for (const corner of outerCorners) {
        const ndc = corner.clone().project(cam);
        expect(Math.abs(ndc.x)).toBeLessThanOrEqual(1.0);
        expect(Math.abs(ndc.y)).toBeLessThanOrEqual(0.85);
      }
    }

    // Pan, inertia, pinch zoom, double-tap toggle, and reset behavior
    const director = new CameraDirector();
    director.update({
      dt: 1 / 60,
      elapsedSec: 0,
      aspect: 393 / 873,
      overviewMode: true,
      dice: null,
      travel: null,
      buildFocus: null,
      rest: {
        characterPos: new THREE.Vector3(10, 0.09, 10),
        tileForward: new THREE.Vector3(-1, 0, 0),
      },
    });

    director.beginOverviewDrag();
    director.panOverviewByPixels(-120, -80, 873);
    const afterDrag = director.getOverviewState();
    expect(afterDrag.panX).toBeGreaterThan(0);
    expect(afterDrag.panZ).toBeGreaterThan(0);

    // Extreme swipe clamps strictly to [-12.2, 12.2]
    director.panOverviewByPixels(-5000, 5000, 873);
    const clampedPan = director.getOverviewState();
    expect(clampedPan.panX).toBeCloseTo(12.2, 3);
    expect(clampedPan.panZ).toBeCloseTo(-12.2, 3);
    director.endOverviewDrag();

    // Pinch zoom clamps strictly to [0.36, 1.12]
    director.scaleOverviewZoom(10);
    expect(director.getOverviewState().zoom).toBeCloseTo(0.36, 3);
    director.scaleOverviewZoom(0.1);
    expect(director.getOverviewState().zoom).toBeCloseTo(1.12, 3);

    // Double-tap preset toggles between zoomed inspection (0.48) and full-board reset (1.0, centered)
    director.toggleOverviewZoomPreset();
    expect(director.getOverviewState().zoom).toBeCloseTo(0.48, 3);
    director.toggleOverviewZoomPreset();
    expect(director.getOverviewState().zoom).toBeCloseTo(1.0, 3);
    expect(director.getOverviewState().panX).toBe(0);
    expect(director.getOverviewState().panZ).toBe(0);

    director.panOverviewByPixels(100, 100, 873);
    director.resetOverview();
    expect(director.getOverviewState()).toEqual({ panX: 0, panZ: 0, zoom: 1.0 });
  });

  it('steps stationary bystanders smoothly aside so passing characters never clip through them', () => {
    const layout = buildBoardLayout();

    // Case 1: Mover travels straight tiles 1 -> 5 past a bystander standing on tile 3
    const bystanderTile3 = layout[3];
    const restPos3 = bystanderTile3.center.clone().setY(0.09);
    const straightPlan = buildCharacterMovementPlan({
      tileIndices: [1, 2, 3, 4, 5],
      layout,
      startPos: layout[1].center.clone().setY(0.09),
      endPos: layout[5].center.clone().setY(0.09),
      style: 'jump',
      directToJail: false,
    });

    let minClearanceStraight = Infinity;
    let maxStepMagStraight = 0;
    const sidestepCurrent = new THREE.Vector3();
    const dt = 1 / 60;
    const alpha = 1 - Math.exp(-13.5 * dt);

    for (let t = 0; t <= straightPlan.totalDuration; t += dt) {
      const sample = sampleMovementPlan(straightPlan, t);
      const res = computeBystanderSidestep(restPos3, bystanderTile3, sample.position);
      sidestepCurrent.lerp(res.offset, alpha);

      const bystanderPos = restPos3.clone().add(sidestepCurrent);
      const sep = Math.hypot(
        sample.position.x - bystanderPos.x,
        sample.position.z - bystanderPos.z,
      );
      minClearanceStraight = Math.min(minClearanceStraight, sep);
      maxStepMagStraight = Math.max(maxStepMagStraight, sidestepCurrent.length());

      // On straight tile, sidestep moves INWARD (away from outer building strip)
      if (res.weight > 0.5) {
        expect(res.offset.dot(bystanderTile3.outwardNormal)).toBeLessThan(-0.3);
      }
    }

    // Characters NEVER intersect (minimum separation >= 0.60u across entire pass!)
    expect(minClearanceStraight).toBeGreaterThanOrEqual(0.6);
    expect(maxStepMagStraight).toBeGreaterThan(0.6);

    // Once mover is settled at tile 5 (4u away), bystander returns cleanly to tile center
    const afterPass = computeBystanderSidestep(restPos3, bystanderTile3, layout[5].center);
    expect(afterPass.weight).toBe(0);
    expect(afterPass.offset.length()).toBe(0);

    // Case 2: Mover rounds corner tile 10 (tiles 8 -> 12) past a bystander standing at corner 10
    const cornerTile = layout[10];
    const cornerRest = cornerTile.center.clone().setY(0.09);
    const cornerPlan = buildCharacterMovementPlan({
      tileIndices: [8, 9, 10, 11, 12],
      layout,
      startPos: layout[8].center.clone().setY(0.09),
      endPos: layout[12].center.clone().setY(0.09),
      style: 'walk',
      directToJail: false,
    });

    let minClearanceCorner = Infinity;
    const cornerStep = new THREE.Vector3();
    for (let t = 0; t <= cornerPlan.totalDuration; t += dt) {
      const sample = sampleMovementPlan(cornerPlan, t);
      const res = computeBystanderSidestep(cornerRest, cornerTile, sample.position);
      cornerStep.lerp(res.offset, alpha);
      const bystanderPos = cornerRest.clone().add(cornerStep);
      const sep = Math.hypot(
        sample.position.x - bystanderPos.x,
        sample.position.z - bystanderPos.z,
      );
      minClearanceCorner = Math.min(minClearanceCorner, sep);
    }
    expect(minClearanceCorner).toBeGreaterThanOrEqual(0.54);
  });

  it('keeps hero centered across all 40 tiles, 180-degree player switches, and dice-to-travel handoffs on every board side', () => {
    const layout = buildBoardLayout();
    const dt = 1 / 60;

    // 1. Full 40-tile lap across all 4 sides and all 4 corners on narrow 21:9 portrait phone
    const lapIndices = [...Array.from({ length: 40 }, (_, i) => i), 0];
    const lapPlan = buildCharacterMovementPlan({
      tileIndices: lapIndices,
      layout,
      startPos: layout[0].center.clone().setY(0.09),
      endPos: layout[0].center.clone().setY(0.09),
      style: 'jump',
      directToJail: false,
    });

    const lapDir = new CameraDirector();
    lapDir.snapToRest({ characterPos: layout[0].center.clone().setY(0.09), tileForward: layout[0].forwardTangent });
    const cam21x9 = new THREE.PerspectiveCamera(40, 360 / 840, 0.5, 220);

    let lapMaxNdcX = 0;
    let lapMaxNdcY = 0;
    let traveled = 0;
    let prev = layout[0].center.clone().setY(0.09);

    for (let t = 0; t <= lapPlan.totalDuration; t += dt) {
      const s = sampleMovementPlan(lapPlan, t);
      traveled += s.position.distanceTo(prev);
      prev.copy(s.position);

      const frame = lapDir.update({
        dt,
        elapsedSec: t,
        aspect: 360 / 840,
        overviewMode: false,
        dice: null,
        travel: {
          position: s.position,
          direction: s.direction,
          progress: s.progress,
          traveledDistance: traveled,
          curvature: s.curvature,
          backward: false,
        },
        buildFocus: null,
        rest: { characterPos: s.position, tileForward: s.direction },
      });

      cam21x9.position.copy(frame.position);
      cam21x9.lookAt(frame.lookAt);
      cam21x9.rotateZ(frame.roll);
      cam21x9.updateMatrixWorld(true);

      const torso = new THREE.Vector3(s.position.x, 0.72 + s.hopY, s.position.z).project(cam21x9);
      lapMaxNdcX = Math.max(lapMaxNdcX, Math.abs(torso.x));
      lapMaxNdcY = Math.max(lapMaxNdcY, Math.abs(torso.y));
    }
    expect(lapMaxNdcX).toBeLessThan(0.28);
    expect(lapMaxNdcY).toBeLessThan(0.3);

    // 2. 180-degree opposite-side player switch (Bottom tile 4 -> Top tile 24, and Left 14 -> Right 34)
    for (const [fromIdx, toIdx] of [
      [4, 24],
      [14, 34],
    ] as const) {
      const dir = new CameraDirector();
      dir.snapToRest({
        characterPos: layout[fromIdx].center.clone().setY(0.09),
        tileForward: layout[fromIdx].forwardTangent,
      });

      const targetPos = layout[toIdx].center.clone().setY(0.09);
      let frame!: ReturnType<CameraDirector['update']>;
      for (let i = 0; i < 150; i++) {
        frame = dir.update({
          dt,
          elapsedSec: i * dt,
          aspect: 393 / 873,
          overviewMode: false,
          dice: null,
          travel: null,
          buildFocus: null,
          rest: { characterPos: targetPos, tileForward: layout[toIdx].forwardTangent },
        });
      }

      // Camera MUST have turned 180° to sit strictly BEHIND the opposite-side player (ZERO antipodal lock!)
      const rel = frame.position.clone().sub(targetPos).setY(0);
      expect(rel.dot(layout[toIdx].forwardTangent)).toBeLessThan(-4.5);
      expect(rel.dot(layout[toIdx].outwardNormal)).toBeGreaterThan(3.0);

      const cam = new THREE.PerspectiveCamera(40, 393 / 873, 0.5, 220);
      cam.position.copy(frame.position);
      cam.lookAt(frame.lookAt);
      cam.updateMatrixWorld(true);
      const ndc = new THREE.Vector3(targetPos.x, 0.65, targetPos.z).project(cam);
      expect(Math.abs(ndc.x)).toBeLessThan(0.05);
      expect(Math.abs(ndc.y)).toBeLessThan(0.1);
    }

    // 3. Dice plaza -> travel handoff on EVERY single side of the board (Bottom, Left, Top, Right)
    for (const startIdx of [4, 14, 24, 34]) {
      const dir = new CameraDirector();
      dir.snapToRest({
        characterPos: layout[(startIdx + 20) % 40].center.clone().setY(0.09),
        tileForward: layout[(startIdx + 20) % 40].forwardTangent,
      });

      // Simulate dice rolling in the central plaza for 1.5s
      for (let i = 0; i < 90; i++) {
        dir.update({
          dt,
          elapsedSec: i * dt,
          aspect: 393 / 873,
          overviewMode: false,
          dice: {
            die1Pos: new THREE.Vector3(-0.7, 0.5, 0.3),
            die2Pos: new THREE.Vector3(0.8, 0.5, -0.2),
            elapsed: i * dt,
          },
          travel: null,
          buildFocus: null,
          rest: {
            characterPos: layout[startIdx].center.clone().setY(0.09),
            tileForward: layout[startIdx].forwardTangent,
          },
        });
      }

      // 0.36s lead-in + 8-tile move wrapping around a corner
      const tileIndices = Array.from({ length: 9 }, (_, k) => (startIdx + k) % 40);
      const startPos = layout[startIdx].center.clone().setY(0.09);
      const endPos = layout[tileIndices[tileIndices.length - 1]].center.clone().setY(0.09);
      const plan = buildCharacterMovementPlan({
        tileIndices,
        layout,
        startPos,
        endPos,
        style: 'jump',
        directToJail: false,
      });

      const cam = new THREE.PerspectiveCamera(40, 393 / 873, 0.5, 220);
      // Lead-in frames (0.36s)
      const s0 = sampleMovementPlan(plan, 0);
      for (let i = 0; i < 22; i++) {
        dir.update({
          dt,
          elapsedSec: 1.5 + i * dt,
          aspect: 393 / 873,
          overviewMode: false,
          dice: null,
          travel: {
            position: s0.position,
            direction: s0.direction,
            progress: 0,
            traveledDistance: 0,
            curvature: 0,
            backward: false,
          },
          buildFocus: null,
          rest: { characterPos: s0.position, tileForward: s0.direction },
        });
      }

      // Travel frames: verify hero stays centered on EVERY frame on all 4 sides!
      let maxSideNdcX = 0;
      let maxSideNdcY = 0;
      let distAcc = 0;
      let lastP = startPos.clone();
      for (let t = 0; t <= plan.totalDuration; t += dt) {
        const s = sampleMovementPlan(plan, t);
        distAcc += s.position.distanceTo(lastP);
        lastP.copy(s.position);

        const frame = dir.update({
          dt,
          elapsedSec: 1.86 + t,
          aspect: 393 / 873,
          overviewMode: false,
          dice: null,
          travel: {
            position: s.position,
            direction: s.direction,
            progress: s.progress,
            traveledDistance: distAcc,
            curvature: s.curvature,
            backward: false,
          },
          buildFocus: null,
          rest: { characterPos: s.position, tileForward: s.direction },
        });

        cam.position.copy(frame.position);
        cam.lookAt(frame.lookAt);
        cam.rotateZ(frame.roll);
        cam.updateMatrixWorld(true);
        const torso = new THREE.Vector3(s.position.x, 0.72 + s.hopY, s.position.z).project(cam);
        maxSideNdcX = Math.max(maxSideNdcX, Math.abs(torso.x));
        maxSideNdcY = Math.max(maxSideNdcY, Math.abs(torso.y));
      }

      expect(maxSideNdcX).toBeLessThan(0.32);
      expect(maxSideNdcY).toBeLessThan(0.32);
    }
  });

  it('validates all Tiny Treats glTF decoration & 9-slice grass floor models, shared textures, and corner clearances', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');

    const catalog = getAssetsCatalog();
    const customDir = path.resolve(process.cwd(), 'public/assets/custom');
    const wiredIds = [
      // Assets1 (Tiny Treats Cozy House)
      'building_house',
      'prop_tree_large',
      'prop_tree_small',
      'prop_bench',
      'prop_bench_b',
      'prop_bush_round',
      'prop_bush_tall',
      'prop_mailbox',
      'prop_cobble',
      'prop_fence_corner',
      'prop_fence_straight',
      'prop_gate_single',
      // Assets2 (Tiny Treats Pretty Park)
      'prop_fountain_mini',
      'prop_lamppost',
      'prop_park_tree_large',
      'prop_park_tree_small',
      'prop_park_bush',
      'prop_park_bush_large',
      'prop_flower_a',
      'prop_flower_b',
      'prop_grass_a',
      'prop_grass_b',
      'prop_hedge_corner',
      'prop_hedge_straight',
      'prop_trashcan',
      'prop_bird',
      'prop_cobble_large',
      'floor_grass_a',
      'floor_grass_b',
      'floor_grass_c',
      'floor_grass_d',
      'floor_grass_e',
      'floor_grass_f',
      'floor_grass_g',
      'floor_grass_h',
      'floor_grass_i',
      // Assets3 (Tiny Treats Fun Playground)
      'prop_merry_go_round',
      'prop_slide_a',
      'prop_swing_small',
      'prop_seesaw_small',
      'prop_picnic_table',
      'prop_sandbox_round',
      'prop_sandbox_square',
      'prop_spring_horse_a',
      'prop_spring_horse_b',
      'prop_monkeybar_a',
      'prop_cart',
      'prop_stepping_stumps',
      'prop_tire_pink',
      'prop_tire_blue',
      'prop_play_tree_large',
      'prop_play_tree_small',
    ];

    for (const id of wiredIds) {
      const entry = catalog.models[id];
      expect(entry, `Missing catalog entry ${id}`).toBeDefined();
      expect(entry.model_path).toMatch(/^(props|park|playground)\/.*\.gltf$/);
      const gltfAbs = path.join(customDir, entry.model_path!);
      expect(fs.existsSync(gltfAbs), `Missing glTF file ${gltfAbs}`).toBe(true);

      const gltfJson = JSON.parse(fs.readFileSync(gltfAbs, 'utf8')) as {
        buffers?: Array<{ uri?: string }>;
        images?: Array<{ uri?: string }>;
      };
      const dir = path.dirname(gltfAbs);
      for (const b of gltfJson.buffers ?? []) {
        if (b.uri) {
          expect(fs.existsSync(path.join(dir, b.uri)), `Missing bin ${b.uri}`).toBe(true);
        }
      }
      for (const img of gltfJson.images ?? []) {
        if (img.uri) {
          expect(fs.existsSync(path.join(dir, img.uri)), `Missing texture ${img.uri}`).toBe(true);
        }
      }
    }

    // Verify 9-slice grass floor tiles are exact 2x0.5x2 native pieces with top at y=0
    for (const letter of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'] as const) {
      const entry = catalog.models[`floor_grass_${letter}`];
      const gltfJson = JSON.parse(
        fs.readFileSync(path.join(customDir, entry.model_path!), 'utf8'),
      ) as { accessors: Array<{ min?: number[]; max?: number[] }> };
      const posAcc = gltfJson.accessors[0];
      expect(posAcc.min).toEqual([-1, -0.5, -1]);
      expect(posAcc.max).toEqual([1, 0, 1]);
    }

    // Verify house bounds strictly respect spec (<= 0.38 x 0.38 x 0.40)
    expect(catalog.models.building_house.max_width).toBeLessThanOrEqual(0.38);
    expect(catalog.models.building_house.max_depth).toBeLessThanOrEqual(0.38);
    expect(catalog.models.building_house.max_height).toBeLessThanOrEqual(0.40);

    // Verify corner decorations stay clear of dice plaza, lampposts (±4.35), parking pot (-6, -6), and inner tile edges
    const placements = buildInnerCornerDecorations();
    expect(placements.length).toBeGreaterThanOrEqual(52);
    const lampposts: Array<[number, number]> = [
      [-4.35, -4.35],
      [4.35, -4.35],
      [4.35, 4.35],
      [-4.35, 4.35],
    ];
    for (const p of placements) {
      const [px, , pz] = p.position;
      expect(catalog.models[p.modelId], `Unknown modelId ${p.modelId}`).toBeDefined();
      expect(Math.abs(px)).toBeLessThanOrEqual(8.2);
      expect(Math.abs(pz)).toBeLessThanOrEqual(8.2);
      expect(Math.hypot(px, pz)).toBeGreaterThan(5.4);
      for (const [lx, lz] of lampposts) {
        expect(Math.hypot(px - lx, pz - lz)).toBeGreaterThan(0.95);
      }
      // Parking pot coins sit around (-6, -6)
      expect(Math.hypot(px - -6.0, pz - -6.0)).toBeGreaterThan(0.95);
    }
  });
});




