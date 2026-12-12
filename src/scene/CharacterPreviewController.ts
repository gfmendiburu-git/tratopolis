import * as THREE from 'three';
import { resourceManager, toyMaterial, type LoadedCharacterInstance } from '../assets';
import { ColorGradedRenderer } from './colorGrading';

/**
 * Persistent 3D character preview controller for Lobby & Offline character selection.
 * Preserves render surface, model, and idle animation across all lobby state updates;
 * ONLY swaps the model when `characterId` actually changes.
 * Fixed camera, soft front key + balanced left/right fill, natural idle (NO turntable spin).
 */
export class CharacterPreviewController {
  private graded: ColorGradedRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private modelHolder = new THREE.Group();
  private currentCharacterId: string | null = null;
  private currentInstance: LoadedCharacterInstance | null = null;
  private loadGeneration = 0;

  private rafId: number | null = null;
  private lastFrameMs = 0;
  private elapsedSec = 0;
  private disposed = false;

  constructor(canvas: HTMLCanvasElement) {
    this.graded = new ColorGradedRenderer(canvas, { alpha: true });
    this.scene = new THREE.Scene();

    // Fixed flattering front-three-quarter camera
    this.camera = new THREE.PerspectiveCamera(34, 1, 0.1, 30);
    this.camera.position.set(0, 0.92, 2.75);
    this.camera.lookAt(0, 0.58, 0);

    // Bright soft studio lighting: ambient bounce + warm front key + balanced left/right fills
    const ambient = new THREE.AmbientLight('#FFFBF4', 0.65);
    this.scene.add(ambient);

    const hemi = new THREE.HemisphereLight('#FFFFFF', '#E6D8FF', 1.15);
    this.scene.add(hemi);

    const keyLight = new THREE.DirectionalLight('#FFFBF2', 1.55);
    keyLight.position.set(1.8, 3.6, 4.2);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(512, 512);
    this.scene.add(keyLight);

    const leftFill = new THREE.DirectionalLight('#E0F5FF', 0.85);
    leftFill.position.set(-3.2, 2.0, 2.6);
    this.scene.add(leftFill);

    const rightFill = new THREE.DirectionalLight('#FFF0F5', 0.78);
    rightFill.position.set(3.2, 1.8, 1.6);
    this.scene.add(rightFill);

    // Cute toy pedestal disc
    const pedestal = new THREE.Mesh(
      new THREE.CylinderGeometry(0.62, 0.72, 0.14, 32),
      toyMaterial('#FFF4DC', { roughness: 0.52 }),
    );
    pedestal.position.y = -0.07;
    pedestal.receiveShadow = true;
    this.scene.add(pedestal);

    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.64, 0.035, 10, 32),
      toyMaterial('#FFD34E', { roughness: 0.4 }),
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.y = -0.01;
    this.scene.add(ring);

    this.scene.add(this.modelHolder);
    resourceManager.preloadSharedAnimations();

    this.resize(canvas.clientWidth || 320, canvas.clientHeight || 360);
    this.lastFrameMs = performance.now();
    this.loop(this.lastFrameMs);
  }

  /**
   * Idempotent: if `characterId` matches the already-mounted character, does NOTHING
   * (zero flash, zero animation reset, zero rotation jump).
   */
  setCharacter(characterId: string): void {
    if (this.currentCharacterId === characterId) {
      return;
    }
    this.currentCharacterId = characterId;
    this.loadGeneration += 1;
    const myGen = this.loadGeneration;

    // Load real GLB directly without flashing a placeholder; fall back only if unavailable
    void resourceManager.createCharacterInstance(characterId).then((loaded) => {
      if (this.disposed || myGen !== this.loadGeneration) return;
      this.mountInstance(loaded);
    });
  }

  private mountInstance(instance: LoadedCharacterInstance): void {
    while (this.modelHolder.children.length > 0) {
      this.modelHolder.remove(this.modelHolder.children[0]);
    }
    this.currentInstance = instance;
    this.currentInstance.setAnimationState('idle');
    this.modelHolder.add(instance.object);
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

    this.currentInstance?.update(dt, this.elapsedSec);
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
