import * as THREE from 'three';
import {
  createToyDieMesh,
  resourceManager,
  toyMaterial,
  type LoadedCharacterInstance,
} from '../assets';
import { ColorGradedRenderer } from './colorGrading';

/**
 * Interactive 3D floating toy island diorama for the Home screen.
 * Shares the exact same ColorGradedRenderer and real KayKit characters/dice as the match.
 */
export class HomeDioramaController {
  private graded: ColorGradedRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private islandRoot = new THREE.Group();
  private charHolderLeft = new THREE.Group();
  private charHolderRight = new THREE.Group();
  private loadedChars: LoadedCharacterInstance[] = [];

  private dieGold: THREE.Group;
  private dieIvory: THREE.Group;
  private coinMesh: THREE.Mesh;
  private clouds: THREE.Group[] = [];

  private userYaw = 0;
  private isDragging = false;
  private rafId: number | null = null;
  private lastFrameMs = 0;
  private elapsedSec = 0;
  private disposed = false;

  constructor(canvas: HTMLCanvasElement) {
    this.graded = new ColorGradedRenderer(canvas, { alpha: true });
    this.scene = new THREE.Scene();

    this.camera = new THREE.PerspectiveCamera(34, 1.35, 0.1, 40);
    this.camera.position.set(0, 2.35, 6.2);
    this.camera.lookAt(0, 0.52, 0);

    // Cheerful bright toy studio lighting
    this.scene.add(new THREE.AmbientLight('#FFFBF4', 0.68));
    this.scene.add(new THREE.HemisphereLight('#FFFFFF', '#E3D5FF', 1.18));

    const key = new THREE.DirectionalLight('#FFFBF0', 1.55);
    key.position.set(3.2, 5.4, 4.8);
    this.scene.add(key);

    const fill = new THREE.DirectionalLight('#D9F4FF', 0.85);
    fill.position.set(-4.2, 2.6, 2.8);
    this.scene.add(fill);

    const rim = new THREE.DirectionalLight('#FFE4F0', 0.68);
    rim.position.set(2.5, 2.4, -3.5);
    this.scene.add(rim);

    this.scene.add(this.islandRoot);
    this.buildIslandProps();

    // Real KayKit beveled dice (start with placeholder, upgrade immediately)
    this.dieGold = createToyDieMesh('gold', 0.62);
    this.dieGold.position.set(1.52, 0.72, 0.92);
    this.dieIvory = createToyDieMesh('ivory', 0.58);
    this.dieIvory.position.set(-1.52, 0.68, 0.88);
    this.islandRoot.add(this.dieGold, this.dieIvory);

    void Promise.all([
      resourceManager.createDieInstance('gold', 0.62),
      resourceManager.createDieInstance('ivory', 0.58),
    ]).then(([gold, ivory]) => {
      if (this.disposed) return;
      gold.position.copy(this.dieGold.position);
      ivory.position.copy(this.dieIvory.position);
      this.islandRoot.remove(this.dieGold, this.dieIvory);
      this.dieGold = gold;
      this.dieIvory = ivory;
      this.islandRoot.add(this.dieGold, this.dieIvory);
    });

    // Shiny spinning gold coin front-center
    this.coinMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.28, 0.28, 0.08, 22),
      toyMaterial('#FFD34E', { roughness: 0.24, metalness: 0.22, emissive: '#FFB822', emissiveIntensity: 0.16 }),
    );
    this.coinMesh.rotation.z = Math.PI / 2;
    this.coinMesh.position.set(0, 0.42, 1.48);
    this.islandRoot.add(this.coinMesh);

    // Mount two real KayKit characters greeting the player
    this.charHolderLeft.position.set(-0.98, 0.14, 0.48);
    this.charHolderLeft.rotation.y = 0.35;
    this.charHolderRight.position.set(0.98, 0.14, 0.48);
    this.charHolderRight.rotation.y = -0.35;
    this.islandRoot.add(this.charHolderLeft, this.charHolderRight);

    resourceManager.preloadSharedAnimations();
    const roster = resourceManager.getCharacters();
    const leftId = roster[0]?.id ?? 'kaykit_knight';
    const rightId = roster[Math.min(2, roster.length - 1)]?.id ?? 'kaykit_mage';
    this.loadHeroCharacter(leftId, this.charHolderLeft);
    this.loadHeroCharacter(rightId, this.charHolderRight);

    this.resize(canvas.clientWidth || 360, canvas.clientHeight || 260);
    this.lastFrameMs = performance.now();
    this.loop(this.lastFrameMs);
  }

  private loadHeroCharacter(charId: string, holder: THREE.Group): void {
    void resourceManager.createCharacterInstance(charId).then((loaded) => {
      if (this.disposed) return;
      loaded.object.scale.multiplyScalar(0.92);
      loaded.setAnimationState('idle');
      holder.add(loaded.object);
      this.loadedChars.push(loaded);
    });
  }

  private buildIslandProps(): void {
    // Chunky purple rounded island plinth
    const purpleBase = new THREE.Mesh(
      new THREE.CylinderGeometry(2.18, 1.82, 0.46, 36),
      toyMaterial('#8B2DF5', { roughness: 0.46 }),
    );
    purpleBase.position.y = -0.18;
    this.islandRoot.add(purpleBase);

    // Warm cream bevel trim
    const creamRing = new THREE.Mesh(
      new THREE.CylinderGeometry(2.24, 2.24, 0.12, 36),
      toyMaterial('#FFF4DC', { roughness: 0.56 }),
    );
    creamRing.position.y = 0.05;
    this.islandRoot.add(creamRing);

    // Fresh mint grass top
    const grass = new THREE.Mesh(
      new THREE.CylinderGeometry(2.08, 2.12, 0.12, 36),
      toyMaterial('#7AE5B6', { roughness: 0.68 }),
    );
    grass.position.y = 0.09;
    this.islandRoot.add(grass);

    // Hero Cyan Cottage with Coral Roof (matching the Tratópolis icon!)
    const cottage = new THREE.Group();
    cottage.position.set(0, 0.14, -0.36);

    const walls = new THREE.Mesh(
      new THREE.BoxGeometry(1.16, 0.84, 1.0),
      toyMaterial('#24CAFA', { roughness: 0.42 }),
    );
    walls.position.y = 0.42;
    cottage.add(walls);

    const baseStep = new THREE.Mesh(
      new THREE.BoxGeometry(1.26, 0.1, 1.1),
      toyMaterial('#FFF4DC', { roughness: 0.54 }),
    );
    baseStep.position.y = 0.05;
    cottage.add(baseStep);

    const roof = new THREE.Mesh(
      new THREE.ConeGeometry(0.98, 0.68, 4),
      toyMaterial('#FF4B78', { roughness: 0.42 }),
    );
    roof.rotation.y = Math.PI / 4;
    roof.position.y = 1.14;
    cottage.add(roof);

    const chimney = new THREE.Mesh(
      new THREE.BoxGeometry(0.22, 0.42, 0.22),
      toyMaterial('#FFD34E', { roughness: 0.4 }),
    );
    chimney.position.set(0.32, 1.16, -0.18);
    cottage.add(chimney);

    const door = new THREE.Mesh(
      new THREE.BoxGeometry(0.32, 0.44, 0.06),
      toyMaterial('#8B2DF5', { roughness: 0.45 }),
    );
    door.position.set(0, 0.26, 0.5);
    cottage.add(door);

    const knob = new THREE.Mesh(
      new THREE.SphereGeometry(0.036, 10, 8),
      toyMaterial('#FFD34E', { roughness: 0.28 }),
    );
    knob.position.set(0.09, 0.25, 0.54);
    cottage.add(knob);

    const winMat = toyMaterial('#FFF7D6', {
      roughness: 0.26,
      emissive: '#FFD060',
      emissiveIntensity: 0.32,
    });
    for (const x of [-0.36, 0.36]) {
      const win = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.22, 0.05), winMat);
      win.position.set(x, 0.5, 0.5);
      cottage.add(win);
    }
    this.islandRoot.add(cottage);

    // Upgrade centerpiece cottage to the real Tiny Treats house.gltf (keeping primitive cottage as instant fallback)
    void resourceManager.createModelInstance('building_house').then((realHouse) => {
      if (this.disposed) return;
      realHouse.scale.multiplyScalar(3.55);
      realHouse.position.set(0, 0.14, -0.34);
      realHouse.rotation.y = 0;
      cottage.visible = false;
      this.islandRoot.add(realHouse);
    });

    // Upgrade miniature park props around the hero cottage to real Tiny Treats glTFs
    const mountHomeProp = (
      modelId: string,
      pos: [number, number, number],
      scale: number,
      rotY = 0,
    ) => {
      void resourceManager.createModelInstance(modelId).then((obj) => {
        if (this.disposed) return;
        obj.scale.multiplyScalar(scale);
        obj.position.set(pos[0], pos[1], pos[2]);
        obj.rotation.y = rotY;
        this.islandRoot.add(obj);
      });
    };

    mountHomeProp('prop_tree_large', [-1.42, 0.14, -0.58], 0.56, 0.3);
    mountHomeProp('prop_park_tree_small', [1.44, 0.14, -0.54], 0.66, -0.4);
    mountHomeProp('prop_park_bush', [-1.52, 0.14, 0.18], 0.68, 0.5);
    mountHomeProp('prop_mailbox', [1.18, 0.14, 0.08], 0.68, -0.45);
    mountHomeProp('prop_flower_a', [-0.62, 0.14, 1.18], 0.85, 0.2);
    mountHomeProp('prop_flower_b', [0.68, 0.14, 1.12], 0.9, -0.4);
    mountHomeProp('prop_grass_a', [-1.18, 0.14, -1.16], 0.72, 0.8);
    mountHomeProp('prop_bird', [0.58, 0.14, 0.28], 0.82, -0.55);

    // 2 tiny puffy white clouds drifting behind the island
    const cloudMat = toyMaterial('#FFFFFF', { roughness: 0.85, emissive: '#FFF8EB', emissiveIntensity: 0.18 });
    const cloudSpecs: Array<[number, number, number, number]> = [
      [-1.85, 1.72, -1.1, 0.55],
      [1.82, 1.88, -1.25, 0.48],
    ];
    for (const [cx, cy, cz, s] of cloudSpecs) {
      const cl = new THREE.Group();
      const puffs: Array<[number, number, number, number]> = [
        [0, 0, 0, 0.42],
        [0.34, -0.05, 0.05, 0.3],
        [-0.32, -0.06, -0.04, 0.3],
      ];
      for (const [px, py, pz, r] of puffs) {
        const m = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 10), cloudMat);
        m.position.set(px, py, pz);
        cl.add(m);
      }
      cl.scale.setScalar(s);
      cl.position.set(cx, cy, cz);
      cl.userData = { baseX: cx, baseY: cy, phase: cx };
      this.scene.add(cl);
      this.clouds.push(cl);
    }
  }

  beginDrag(): void {
    this.isDragging = true;
  }

  dragBy(dxPx: number): void {
    this.userYaw = Math.max(-1.1, Math.min(1.1, this.userYaw + dxPx * 0.0085));
  }

  endDrag(): void {
    this.isDragging = false;
  }

  resize(width: number, height: number): void {
    const w = Math.max(1, width);
    const h = Math.max(1, height);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.graded.setSize(w, h, 2);
  }

  private loop = (nowMs: number): void => {
    if (this.disposed) return;
    const dt = Math.min(0.05, Math.max(0.001, (nowMs - this.lastFrameMs) / 1000));
    this.lastFrameMs = nowMs;
    this.elapsedSec += dt;

    if (!this.isDragging) {
      // Gently ease back to a subtle living breathing sway
      const idleYaw = Math.sin(this.elapsedSec * 0.55) * 0.12;
      this.userYaw += (idleYaw - this.userYaw) * Math.min(1, dt * 3.5);
    }

    this.islandRoot.rotation.y = this.userYaw;
    this.islandRoot.position.y = Math.sin(this.elapsedSec * 1.45) * 0.06;

    // Gentle lively bob & spin on hero dice & gold coin
    this.dieGold.position.y = 0.72 + Math.sin(this.elapsedSec * 2.1 + 0.6) * 0.07;
    this.dieGold.rotation.set(
      0.32 + Math.sin(this.elapsedSec * 1.2) * 0.16,
      this.elapsedSec * 0.65,
      0.24,
    );
    this.dieIvory.position.y = 0.68 + Math.sin(this.elapsedSec * 2.1 + 2.4) * 0.07;
    this.dieIvory.rotation.set(
      -0.25,
      -this.elapsedSec * 0.58,
      0.34 + Math.cos(this.elapsedSec * 1.3) * 0.14,
    );

    this.coinMesh.rotation.y = this.elapsedSec * 2.2;
    this.coinMesh.position.y = 0.42 + Math.sin(this.elapsedSec * 2.8) * 0.045;

    for (const cl of this.clouds) {
      const d = cl.userData as { baseX: number; baseY: number; phase: number };
      cl.position.x = d.baseX + Math.sin(this.elapsedSec * 0.6 + d.phase) * 0.16;
      cl.position.y = d.baseY + Math.cos(this.elapsedSec * 0.9 + d.phase) * 0.06;
    }

    for (const ch of this.loadedChars) {
      ch.update(dt, this.elapsedSec);
    }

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
