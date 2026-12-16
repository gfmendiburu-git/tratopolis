import * as THREE from 'three';
import type { CharacterCatalogEntry } from '../data/types';

export type AnimationClipState = 'idle' | 'walk' | 'run' | 'jump';

export interface ProceduralCharacterRig {
  root: THREE.Group;
  bodyPivot: THREE.Group;
  headPivot: THREE.Group;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
}

export function toyMaterial(
  color: string | number,
  options?: { roughness?: number; metalness?: number; emissive?: string | number; emissiveIntensity?: number },
): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color,
    roughness: options?.roughness ?? 0.58,
    metalness: options?.metalness ?? 0.05,
    emissive: options?.emissive ?? 0x000000,
    emissiveIntensity: options?.emissiveIntensity ?? 0,
  });
}

function enableShadows(obj: THREE.Object3D): void {
  obj.traverse((child) => {
    if ((child as THREE.Mesh).isMesh) {
      child.castShadow = true;
      child.receiveShadow = true;
    }
  });
}

/**
 * Creates a rounded toy-like character built from primitives with articulated limbs.
 * Total height normalized to ~1.1 world units with feet resting at y = 0.
 */
export function createPlaceholderCharacter(entry: CharacterCatalogEntry): {
  object: THREE.Group;
  rig: ProceduralCharacterRig;
} {
  const root = new THREE.Group();
  root.name = `placeholder_${entry.id}`;

  const bodyPivot = new THREE.Group();
  bodyPivot.position.y = 0.34;
  root.add(bodyPivot);

  const primaryMat = toyMaterial(entry.accent_color, { roughness: 0.54 });
  const secondaryMat = toyMaterial(entry.secondary_color, { roughness: 0.52 });
  const skinMat = toyMaterial(entry.skin_color, { roughness: 0.62 });
  const shoeMat = toyMaterial('#302452', { roughness: 0.5 });
  const eyeMat = toyMaterial('#211738', { roughness: 0.22 });
  const cheekMat = toyMaterial('#FF7D9D', { roughness: 0.68 });
  const whiteMat = toyMaterial('#FFF7E8', { roughness: 0.5 });

  // Torso (chunky rounded capsule)
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.18, 0.16, 8, 16), primaryMat);
  torso.position.y = 0.18;
  bodyPivot.add(torso);

  // Cute collar / belt accent
  const belt = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.036, 8, 20), secondaryMat);
  belt.rotation.x = Math.PI / 2;
  belt.position.y = 0.08;
  bodyPivot.add(belt);

  // Backpack / scarf button
  const button = new THREE.Mesh(new THREE.SphereGeometry(0.04, 10, 10), whiteMat);
  button.position.set(0, 0.19, 0.17);
  bodyPivot.add(button);

  // Head pivot
  const headPivot = new THREE.Group();
  headPivot.position.y = 0.42;
  bodyPivot.add(headPivot);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.205, 18, 16), skinMat);
  head.position.y = 0.16;
  head.scale.set(1.04, 0.96, 1.0);
  headPivot.add(head);

  // Eyes (facing +Z)
  for (const side of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.032, 10, 10), eyeMat);
    eye.position.set(side * 0.075, 0.18, 0.175);
    headPivot.add(eye);

    const shine = new THREE.Mesh(new THREE.SphereGeometry(0.011, 8, 8), whiteMat);
    shine.position.set(side * 0.075 + 0.01, 0.193, 0.198);
    headPivot.add(shine);

    const cheek = new THREE.Mesh(new THREE.SphereGeometry(0.028, 8, 8), cheekMat);
    cheek.scale.set(1.2, 0.7, 0.4);
    cheek.position.set(side * 0.125, 0.13, 0.165);
    headPivot.add(cheek);
  }

  // Distinct headgear per character
  if (entry.hat_style === 'cap') {
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(0.215, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.55),
      secondaryMat,
    );
    dome.position.y = 0.18;
    headPivot.add(dome);
    const visor = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.2, 0.035, 14), secondaryMat);
    visor.position.set(0, 0.24, 0.14);
    visor.scale.set(0.95, 1, 0.7);
    headPivot.add(visor);
  } else if (entry.hat_style === 'beret') {
    const beret = new THREE.Mesh(new THREE.SphereGeometry(0.21, 16, 12), secondaryMat);
    beret.scale.set(1.18, 0.45, 1.15);
    beret.position.set(0.03, 0.34, -0.01);
    beret.rotation.z = -0.22;
    headPivot.add(beret);
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.06, 8), primaryMat);
    stem.position.set(0.05, 0.41, -0.01);
    headPivot.add(stem);
  } else if (entry.hat_style === 'explorer') {
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.29, 0.31, 0.035, 18), secondaryMat);
    brim.position.y = 0.29;
    headPivot.add(brim);
    const top = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.18, 0.14, 16), primaryMat);
    top.position.y = 0.36;
    headPivot.add(top);
  } else if (entry.hat_style === 'crown') {
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.13, 0.1, 12), secondaryMat);
    band.position.y = 0.36;
    headPivot.add(band);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      const tip = new THREE.Mesh(new THREE.SphereGeometry(0.036, 8, 8), toyMaterial('#FFD34E'));
      tip.position.set(Math.cos(a) * 0.115, 0.425, Math.sin(a) * 0.115);
      headPivot.add(tip);
    }
  } else {
    const beanie = new THREE.Mesh(
      new THREE.SphereGeometry(0.215, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.58),
      secondaryMat,
    );
    beanie.position.y = 0.19;
    headPivot.add(beanie);
    const pom = new THREE.Mesh(new THREE.SphereGeometry(0.065, 12, 10), whiteMat);
    pom.position.y = 0.42;
    headPivot.add(pom);
  }

  // Arms
  const makeArm = (side: -1 | 1): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.23, 0.28, 0);
    const sleeve = new THREE.Mesh(new THREE.CapsuleGeometry(0.06, 0.12, 6, 10), primaryMat);
    sleeve.position.y = -0.09;
    pivot.add(sleeve);
    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.062, 10, 10), skinMat);
    hand.position.y = -0.2;
    pivot.add(hand);
    return pivot;
  };
  const leftArm = makeArm(-1);
  const rightArm = makeArm(1);
  bodyPivot.add(leftArm, rightArm);

  // Legs
  const makeLeg = (side: -1 | 1): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.095, 0.34, 0);
    const leg = new THREE.Mesh(new THREE.CapsuleGeometry(0.068, 0.12, 6, 10), primaryMat);
    leg.position.y = -0.14;
    pivot.add(leg);
    const shoe = new THREE.Mesh(new THREE.SphereGeometry(0.088, 12, 10), shoeMat);
    shoe.scale.set(0.92, 0.65, 1.32);
    shoe.position.set(0, -0.275, 0.03);
    pivot.add(shoe);
    return pivot;
  };
  const leftLeg = makeLeg(-1);
  const rightLeg = makeLeg(1);
  root.add(leftLeg, rightLeg);

  enableShadows(root);

  // Normalize exact height to target_height (~1.1) and base at y = 0
  const box = new THREE.Box3().setFromObject(root);
  const size = new THREE.Vector3();
  box.getSize(size);
  const scale = ((entry.target_height || 1.1) * (entry.scale_multiplier || 1.0)) / Math.max(size.y, 0.01);
  root.scale.setScalar(scale);
  root.updateMatrixWorld(true);
  const scaledBox = new THREE.Box3().setFromObject(root);
  root.position.y -= scaledBox.min.y;

  return {
    object: root,
    rig: { root, bodyPivot, headPivot, leftArm, rightArm, leftLeg, rightLeg },
  };
}

/**
 * Animates a procedural toy character rig smoothly for idle, walk, run, and jump.
 */
export function updateProceduralCharacterRig(
  rig: ProceduralCharacterRig,
  state: AnimationClipState,
  timeSec: number,
): void {
  if (state === 'idle') {
    const breath = Math.sin(timeSec * 2.6);
    rig.bodyPivot.position.y = 0.34 + breath * 0.012;
    rig.bodyPivot.rotation.set(0, 0, Math.sin(timeSec * 1.3) * 0.02);
    rig.headPivot.rotation.set(Math.sin(timeSec * 1.7) * 0.03, 0, 0);
    rig.leftArm.rotation.set(0.08, 0, 0.14 + breath * 0.03);
    rig.rightArm.rotation.set(0.08, 0, -0.14 - breath * 0.03);
    rig.leftLeg.rotation.set(0, 0, 0);
    rig.rightLeg.rotation.set(0, 0, 0);
  } else if (state === 'walk') {
    const cycle = timeSec * 10.5;
    const swing = Math.sin(cycle);
    const bounce = Math.abs(Math.cos(cycle)) * 0.04;
    rig.bodyPivot.position.y = 0.34 + bounce;
    rig.bodyPivot.rotation.set(0.07, 0, swing * 0.06);
    rig.headPivot.rotation.set(-0.04, 0, -swing * 0.04);
    rig.leftLeg.rotation.set(swing * 0.72, 0, 0);
    rig.rightLeg.rotation.set(-swing * 0.72, 0, 0);
    rig.leftArm.rotation.set(-swing * 0.65, 0, 0.12);
    rig.rightArm.rotation.set(swing * 0.65, 0, -0.12);
  } else if (state === 'run') {
    const cycle = timeSec * 15.5;
    const swing = Math.sin(cycle);
    const bounce = Math.abs(Math.cos(cycle)) * 0.065;
    rig.bodyPivot.position.y = 0.34 + bounce;
    rig.bodyPivot.rotation.set(0.18, 0, swing * 0.09);
    rig.headPivot.rotation.set(-0.1, 0, -swing * 0.05);
    rig.leftLeg.rotation.set(swing * 0.98, 0, 0);
    rig.rightLeg.rotation.set(-swing * 0.98, 0, 0);
    rig.leftArm.rotation.set(-swing * 0.92, 0, 0.18);
    rig.rightArm.rotation.set(swing * 0.92, 0, -0.18);
  } else if (state === 'jump') {
    rig.bodyPivot.position.y = 0.37;
    rig.bodyPivot.rotation.set(0.12, 0, 0);
    rig.headPivot.rotation.set(-0.08, 0, 0);
    rig.leftArm.rotation.set(-0.85, 0, 0.45);
    rig.rightArm.rotation.set(-0.85, 0, -0.45);
    rig.leftLeg.rotation.set(0.42, 0, 0.08);
    rig.rightLeg.rotation.set(-0.36, 0, -0.08);
  }
}

/**
 * Toy placeholder building: House (max 0.38 x 0.38 x 0.40) or Hotel (distinct taller grand building).
 * Window meshes carry userData.isWarmWindow = true so evening/night atmospheres light them up warmly!
 */
export function createPlaceholderHouse(accentColor = '#2AD8A8'): THREE.Group {
  const g = new THREE.Group();
  const wall = new THREE.Mesh(
    new THREE.BoxGeometry(0.31, 0.20, 0.29),
    toyMaterial('#FFF6E3', { roughness: 0.52 }),
  );
  wall.position.y = 0.10;
  g.add(wall);

  // Subtle cream plinth step
  const plinth = new THREE.Mesh(
    new THREE.BoxGeometry(0.34, 0.032, 0.32),
    toyMaterial('#E6DAFA', { roughness: 0.6 }),
  );
  plinth.position.y = 0.016;
  g.add(plinth);

  // Chunky pitched roof with overhang
  const roof = new THREE.Mesh(
    new THREE.ConeGeometry(0.268, 0.185, 4),
    toyMaterial(accentColor, { roughness: 0.46 }),
  );
  roof.rotation.y = Math.PI / 4;
  roof.position.y = 0.292;
  g.add(roof);

  // Purple arched door + golden knob
  const door = new THREE.Mesh(
    new THREE.BoxGeometry(0.074, 0.105, 0.022),
    toyMaterial('#8B2DF5', { roughness: 0.5 }),
  );
  door.position.set(0, 0.062, 0.146);
  g.add(door);

  // Warm glowing windows on front and both sides
  const windowMat = toyMaterial('#FFF7D6', {
    roughness: 0.28,
    emissive: '#FFCC55',
    emissiveIntensity: 0.22,
  });
  const frontWinGeo = new THREE.BoxGeometry(0.056, 0.056, 0.018);
  for (const x of [-0.092, 0.092]) {
    const win = new THREE.Mesh(frontWinGeo, windowMat);
    win.position.set(x, 0.125, 0.146);
    win.userData.isWarmWindow = true;
    g.add(win);
  }
  const sideWinGeo = new THREE.BoxGeometry(0.018, 0.062, 0.084);
  for (const side of [-1, 1]) {
    const swin = new THREE.Mesh(sideWinGeo, windowMat);
    swin.position.set(side * 0.155, 0.118, 0);
    swin.userData.isWarmWindow = true;
    g.add(swin);
  }

  const chimney = new THREE.Mesh(
    new THREE.BoxGeometry(0.054, 0.115, 0.054),
    toyMaterial('#FF4B78', { roughness: 0.5 }),
  );
  chimney.position.set(0.082, 0.305, -0.045);
  g.add(chimney);

  const chimneyCap = new THREE.Mesh(
    new THREE.BoxGeometry(0.068, 0.02, 0.068),
    toyMaterial('#FFF4DC', { roughness: 0.5 }),
  );
  chimneyCap.position.set(0.082, 0.365, -0.045);
  g.add(chimneyCap);

  enableShadows(g);
  return g;
}

export function createPlaceholderHotel(): THREE.Group {
  const g = new THREE.Group();
  const plinth = new THREE.Mesh(
    new THREE.BoxGeometry(0.68, 0.045, 0.40),
    toyMaterial('#FFF4DC', { roughness: 0.55 }),
  );
  plinth.position.y = 0.022;
  g.add(plinth);

  const body = new THREE.Mesh(
    new THREE.BoxGeometry(0.64, 0.46, 0.36),
    toyMaterial('#FF4B78', { roughness: 0.44 }),
  );
  body.position.y = 0.26;
  g.add(body);

  const trim = new THREE.Mesh(
    new THREE.BoxGeometry(0.70, 0.064, 0.42),
    toyMaterial('#FFD34E', { roughness: 0.38 }),
  );
  trim.position.y = 0.51;
  g.add(trim);

  const crown = new THREE.Mesh(
    new THREE.BoxGeometry(0.36, 0.12, 0.24),
    toyMaterial('#8B2DF5', { roughness: 0.44 }),
  );
  crown.position.y = 0.60;
  g.add(crown);

  // Golden rooftop finial orb
  const finial = new THREE.Mesh(
    new THREE.SphereGeometry(0.062, 12, 10),
    toyMaterial('#FFD34E', { roughness: 0.28, metalness: 0.18, emissive: '#FFBC32', emissiveIntensity: 0.25 }),
  );
  finial.position.y = 0.70;
  finial.userData.isWarmWindow = true;
  g.add(finial);

  const awning = new THREE.Mesh(
    new THREE.BoxGeometry(0.26, 0.055, 0.12),
    toyMaterial('#24CAFA', { roughness: 0.42 }),
  );
  awning.position.set(0, 0.16, 0.21);
  g.add(awning);

  const door = new THREE.Mesh(
    new THREE.BoxGeometry(0.14, 0.12, 0.024),
    toyMaterial('#FFD34E', { roughness: 0.35, emissive: '#FFBC32', emissiveIntensity: 0.22 }),
  );
  door.position.set(0, 0.095, 0.182);
  door.userData.isWarmWindow = true;
  g.add(door);

  const windowMat = toyMaterial('#FFF7D6', {
    roughness: 0.28,
    emissive: '#FFCC55',
    emissiveIntensity: 0.28,
  });
  for (const x of [-0.20, 0, 0.20]) {
    for (const y of [0.26, 0.40]) {
      const win = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.082, 0.02), windowMat);
      win.position.set(x, y, 0.182);
      win.userData.isWarmWindow = true;
      g.add(win);

      const backWin = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.082, 0.02), windowMat);
      backWin.position.set(x, y, -0.182);
      backWin.userData.isWarmWindow = true;
      g.add(backWin);
    }
  }

  enableShadows(g);
  return g;
}

export function createPlaceholderProp(kind: string): THREE.Group {
  const g = new THREE.Group();

  switch (kind) {
    case 'tree_large':
    case 'tree_small': {
      const s = kind === 'tree_large' ? 1.0 : 0.68;
      const trunk = new THREE.Mesh(
        new THREE.CylinderGeometry(0.11 * s, 0.16 * s, 0.72 * s, 10),
        toyMaterial('#9B6444', { roughness: 0.7 }),
      );
      trunk.position.y = 0.36 * s;
      g.add(trunk);

      const leafMat = toyMaterial(kind === 'tree_large' ? '#39B864' : '#2AD8A8', { roughness: 0.62 });
      const puffs: Array<[number, number, number, number]> = [
        [0, 1.02 * s, 0, 0.52 * s],
        [0.28 * s, 0.88 * s, 0.18 * s, 0.34 * s],
        [-0.28 * s, 0.90 * s, -0.14 * s, 0.35 * s],
        [0, 1.38 * s, 0, 0.34 * s],
      ];
      for (const [x, y, z, r] of puffs) {
        const puff = new THREE.Mesh(new THREE.SphereGeometry(r, 14, 12), leafMat);
        puff.position.set(x, y, z);
        g.add(puff);
      }
      break;
    }

    case 'bench': {
      const wood = toyMaterial('#E89F5C', { roughness: 0.62 });
      const legMat = toyMaterial('#302452', { roughness: 0.54 });
      const seat = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.08, 0.34), wood);
      seat.position.y = 0.24;
      g.add(seat);
      const back = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.24, 0.07), wood);
      back.position.set(0, 0.40, -0.14);
      back.rotation.x = -0.16;
      g.add(back);
      for (const x of [-0.33, 0.33]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.24, 0.32), legMat);
        leg.position.set(x, 0.12, 0);
        g.add(leg);
      }
      break;
    }

    case 'bush_round': {
      const mat = toyMaterial('#4AD66D', { roughness: 0.65 });
      const main = new THREE.Mesh(new THREE.SphereGeometry(0.28, 12, 10), mat);
      main.scale.set(1.15, 0.85, 1.05);
      main.position.y = 0.22;
      g.add(main);
      const berryMat = toyMaterial('#FF4B78');
      for (const [x, y, z] of [
        [0.18, 0.30, 0.18],
        [-0.16, 0.26, 0.20],
        [0.05, 0.38, -0.14],
      ]) {
        const b = new THREE.Mesh(new THREE.SphereGeometry(0.045, 8, 8), berryMat);
        b.position.set(x, y, z);
        g.add(b);
      }
      break;
    }

    case 'bush_tall': {
      const mat = toyMaterial('#24B87E', { roughness: 0.64 });
      const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.20, 0.34, 8, 12), mat);
      body.position.y = 0.36;
      g.add(body);
      break;
    }

    case 'mailbox': {
      const post = new THREE.Mesh(
        new THREE.CylinderGeometry(0.045, 0.055, 0.46, 10),
        toyMaterial('#302452'),
      );
      post.position.y = 0.23;
      g.add(post);
      const box = new THREE.Mesh(
        new THREE.CylinderGeometry(0.11, 0.11, 0.28, 12),
        toyMaterial('#FFD34E', { roughness: 0.44 }),
      );
      box.position.y = 0.56;
      g.add(box);
      const cap = new THREE.Mesh(
        new THREE.SphereGeometry(0.12, 12, 10),
        toyMaterial('#FF4B78', { roughness: 0.46 }),
      );
      cap.scale.set(1, 0.55, 1);
      cap.position.y = 0.70;
      g.add(cap);
      break;
    }

    case 'cobble': {
      const stoneColors = ['#EAE2F5', '#D9CEE8', '#F6EBDC'];
      const coords: Array<[number, number, number]> = [
        [0, 0, 0.24],
        [0.34, 0.12, 0.18],
        [-0.30, 0.18, 0.19],
        [0.14, -0.30, 0.17],
        [-0.22, -0.26, 0.15],
      ];
      coords.forEach(([x, z, r], i) => {
        const stone = new THREE.Mesh(
          new THREE.CylinderGeometry(r * 0.9, r, 0.06, 8),
          toyMaterial(stoneColors[i % stoneColors.length], { roughness: 0.78 }),
        );
        stone.position.set(x, 0.03, z);
        g.add(stone);
      });
      break;
    }

    case 'fountain_mini': {
      const base = new THREE.Mesh(
        new THREE.CylinderGeometry(0.38, 0.44, 0.18, 16),
        toyMaterial('#FFF4DC', { roughness: 0.55 }),
      );
      base.position.y = 0.09;
      g.add(base);
      const water = new THREE.Mesh(
        new THREE.CylinderGeometry(0.32, 0.32, 0.06, 16),
        toyMaterial('#24CAFA', { roughness: 0.25 }),
      );
      water.position.y = 0.17;
      g.add(water);
      const pillar = new THREE.Mesh(
        new THREE.CylinderGeometry(0.10, 0.14, 0.46, 12),
        toyMaterial('#8B2DF5', { roughness: 0.5 }),
      );
      pillar.position.y = 0.38;
      g.add(pillar);
      const top = new THREE.Mesh(
        new THREE.SphereGeometry(0.12, 12, 10),
        toyMaterial('#FFD34E', { roughness: 0.38 }),
      );
      top.position.y = 0.68;
      g.add(top);
      break;
    }

    case 'lamppost': {
      const pole = new THREE.Mesh(
        new THREE.CylinderGeometry(0.04, 0.065, 1.55, 10),
        toyMaterial('#302452', { roughness: 0.48 }),
      );
      pole.position.y = 0.775;
      g.add(pole);
      const lamp = new THREE.Mesh(
        new THREE.SphereGeometry(0.16, 14, 12),
        toyMaterial('#FFF4C2', {
          roughness: 0.25,
          emissive: '#FFD34E',
          emissiveIntensity: 0.65,
        }),
      );
      lamp.name = 'lamp_bulb';
      lamp.position.y = 1.62;
      g.add(lamp);
      const cap = new THREE.Mesh(
        new THREE.ConeGeometry(0.19, 0.12, 12),
        toyMaterial('#302452', { roughness: 0.48 }),
      );
      cap.position.y = 1.77;
      g.add(cap);
      break;
    }

    default: {
      const fallback = new THREE.Mesh(
        new THREE.SphereGeometry(0.25, 12, 10),
        toyMaterial('#24CAFA'),
      );
      fallback.position.y = 0.25;
      g.add(fallback);
    }
  }

  enableShadows(g);
  return g;
}

/**
 * Attaches crisp 3D pips on all 6 faces of a centered cube of given `size` where
 * opposite faces ALWAYS sum to 7:
 * +Y = 1, -Y = 6 | +X = 2, -X = 5 | +Z = 3, -Z = 4
 */
export function attachDiePips(
  group: THREE.Group,
  variant: 'gold' | 'ivory',
  size = 1.05,
): void {
  const half = size / 2;
  const pipMat = toyMaterial('#302452', { roughness: 0.32 });
  const redPipMat = toyMaterial('#FF4B78', { roughness: 0.35 });

  const pipOffset = size * 0.23;
  const pipRadius = size * 0.092;
  const pipGeo = new THREE.CylinderGeometry(pipRadius, pipRadius, 0.026, 14);

  const patterns: Record<number, Array<[number, number]>> = {
    1: [[0, 0]],
    2: [
      [-1, -1],
      [1, 1],
    ],
    3: [
      [-1, -1],
      [0, 0],
      [1, 1],
    ],
    4: [
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ],
    5: [
      [-1, -1],
      [1, -1],
      [0, 0],
      [-1, 1],
      [1, 1],
    ],
    6: [
      [-1, -1],
      [1, -1],
      [-1, 0],
      [1, 0],
      [-1, 1],
      [1, 1],
    ],
  };

  const placeFacePips = (
    faceValue: number,
    normal: THREE.Vector3,
    uAxis: THREE.Vector3,
    vAxis: THREE.Vector3,
  ) => {
    const coords = patterns[faceValue];
    const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), normal);
    for (const [u, v] of coords) {
      const mat = faceValue === 1 && variant === 'ivory' ? redPipMat : pipMat;
      const pip = new THREE.Mesh(pipGeo, mat);
      pip.quaternion.copy(quat);
      const pos = normal
        .clone()
        .multiplyScalar(half + 0.005)
        .addScaledVector(uAxis, u * pipOffset)
        .addScaledVector(vAxis, v * pipOffset);
      pip.position.copy(pos);
      group.add(pip);
    }
  };

  placeFacePips(1, new THREE.Vector3(0, 1, 0), new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, 1));
  placeFacePips(6, new THREE.Vector3(0, -1, 0), new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, 1));
  placeFacePips(2, new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1));
  placeFacePips(5, new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1));
  placeFacePips(3, new THREE.Vector3(0, 0, 1), new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0));
  placeFacePips(4, new THREE.Vector3(0, 0, -1), new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0));

  enableShadows(group);
}

/**
 * Beveled toy 3D die where opposite faces ALWAYS sum to 7:
 * +Y = 1, -Y = 6 | +X = 2, -X = 5 | +Z = 3, -Z = 4
 */
export function createToyDieMesh(variant: 'gold' | 'ivory', size = 1.05): THREE.Group {
  const group = new THREE.Group();
  const half = size / 2;
  const bevel = size * 0.16;
  const inner = half - bevel;

  const bodyMat =
    variant === 'gold'
      ? toyMaterial('#FFD34E', { roughness: 0.38, metalness: 0.12 })
      : toyMaterial('#FFF7E6', { roughness: 0.42, metalness: 0.04 });

  // Rounded cube constructed cleanly from 3 orthogonal slabs + 12 edge cylinders + 8 corner spheres
  const slabA = new THREE.Mesh(new THREE.BoxGeometry(size, inner * 2, inner * 2), bodyMat);
  const slabB = new THREE.Mesh(new THREE.BoxGeometry(inner * 2, size, inner * 2), bodyMat);
  const slabC = new THREE.Mesh(new THREE.BoxGeometry(inner * 2, inner * 2, size), bodyMat);
  group.add(slabA, slabB, slabC);

  const cornerGeo = new THREE.SphereGeometry(bevel, 10, 8);
  const edgeGeo = new THREE.CylinderGeometry(bevel, bevel, inner * 2, 10);

  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const c = new THREE.Mesh(cornerGeo, bodyMat);
        c.position.set(sx * inner, sy * inner, sz * inner);
        group.add(c);
      }
      const ez = new THREE.Mesh(edgeGeo, bodyMat);
      ez.rotation.x = Math.PI / 2;
      ez.position.set(sx * inner, sy * inner, 0);
      group.add(ez);

      const ey = new THREE.Mesh(edgeGeo, bodyMat);
      ey.position.set(sx * inner, 0, sy * inner);
      group.add(ey);

      const ex = new THREE.Mesh(edgeGeo, bodyMat);
      ex.rotation.z = Math.PI / 2;
      ex.position.set(0, sx * inner, sy * inner);
      group.add(ex);
    }
  }

  attachDiePips(group, variant, size);
  return group;
}
