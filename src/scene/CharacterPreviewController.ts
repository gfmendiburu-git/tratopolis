import * as THREE from 'three';
import { resourceManager, type LoadedCharacterInstance } from '../assets';
import { ColorGradedRenderer } from './colorGrading';

function createSoftContactShadowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const half = size / 2;
  const grad = ctx.createRadialGradient(half, half, 4, half, half, half);
  grad.addColorStop(0.0, 'rgba(48, 36, 82, 0.28)');
  grad.addColorStop(0.48, 'rgba(48, 36, 82, 0.14)');
  grad.addColorStop(1.0, 'rgba(48, 36, 82, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Persistent 3D character preview controller for Lobby & Offline character selection.
 * Preserves render surface, model, idle animation, and user-inspected angle across lobby updates;
 * ONLY swaps the model when `characterId` actually changes.
 * Supports smooth 360-degree touch/pointer drag rotation with gentle inertia and NO auto-spin.
 */
export class CharacterPreviewController {
  private graded: ColorGradedRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private modelHolder = new THREE.Group();
  private currentCharacterId: string | null = null;
  private currentInstance: LoadedCharacterInstance | null = null;
  private loadGeneration = 0;

  // Interactive manual rotation (zero automatic oscillation)
  private userYaw = 0;
  private dragVelocity = 0;
  private isDragging = false;

  private rafId: number | null = null;
  private lastFrameMs = 0;
  private elapsedSec = 0;
  private disposed = false;

  constructor(canvas: HTMLCanvasElement) {
    this.graded = new ColorGradedRenderer(canvas, { alpha: true });
    this.scene = new THREE.Scene();

    // Fixed flattering front camera
    this.camera = new THREE.PerspectiveCamera(34, 1, 0.1, 30);
    this.camera.position.set(0, 0.86, 2.52);
    this.camera.lookAt(0, 0.54, 0);

    // Bright soft studio lighting: ambient bounce + warm front key + balanced left/right fills
    const ambient = new THREE.AmbientLight('#FFFBF4', 0.65);
    this.scene.add(ambient);

    const hemi = new THREE.HemisphereLight('#FFFFFF', '#E6D8FF', 1.15);
    this.scene.add(hemi);

    const keyLight = new THREE.DirectionalLight('#FFFBF2', 1.55);
    keyLight.position.set(1.8, 3.6, 4.2);
    keyLight.castShadow = false;
    this.scene.add(keyLight);

    const leftFill = new THREE.DirectionalLight('#E0F5FF', 0.85);
    leftFill.position.set(-3.2, 2.0, 2.6);
    this.scene.add(leftFill);

    const rightFill = new THREE.DirectionalLight('#FFF0F5', 0.78);
    rightFill.position.set(3.2, 1.8, 1.6);
    this.scene.add(rightFill);

    // Subtle soft ground contact shadow directly under the character's feet (no ring/pedestal)
    const shadowPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(1.15, 1.15),
      new THREE.MeshBasicMaterial({
        map: createSoftContactShadowTexture(),
        transparent: true,
        depthWrite: false,
      }),
    );
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.y = 0.002;
    this.scene.add(shadowPlane);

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

  beginDrag(): void {
    this.isDragging = true;
    this.dragVelocity = 0;
  }

  rotateByDrag(deltaXPx: number): void {
    const deltaRad = deltaXPx * 0.0115;
    this.userYaw += deltaRad;
    this.modelHolder.rotation.y = this.userYaw;
    // Track recent swipe speed for smooth damped release inertia
    this.dragVelocity = THREE.MathUtils.clamp(deltaRad * 42, -11, 11);
  }

  endDrag(): void {
    this.isDragging = false;
  }

  private mountInstance(instance: LoadedCharacterInstance): void {
    while (this.modelHolder.children.length > 0) {
      this.modelHolder.remove(this.modelHolder.children[0]);
    }
    this.currentInstance = instance;
    this.currentInstance.setAnimationState('idle');
    // Greet player front-on when switching to a newly selected character
    this.userYaw = 0;
    this.dragVelocity = 0;
    this.modelHolder.rotation.y = 0;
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

    if (!this.isDragging && Math.abs(this.dragVelocity) > 0.01) {
      this.userYaw += this.dragVelocity * dt;
      this.dragVelocity *= Math.exp(-8.5 * dt);
      if (Math.abs(this.dragVelocity) <= 0.01) {
        this.dragVelocity = 0;
      }
      this.modelHolder.rotation.y = this.userYaw;
    }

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
