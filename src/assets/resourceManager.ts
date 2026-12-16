import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { getAssetsCatalog } from '../data';
import type { AssetsCatalogData, CharacterCatalogEntry, ModelCatalogEntry } from '../data/types';
import {
  attachDiePips,
  createPlaceholderCharacter,
  createPlaceholderHotel,
  createPlaceholderHouse,
  createPlaceholderProp,
  createToyDieMesh,
  toyMaterial,
  type AnimationClipState,
  type ProceduralCharacterRig,
} from './placeholders';

export interface CustomManifestFile {
  characters?: Array<Partial<CharacterCatalogEntry> & { file?: string; id?: string }>;
  models?: Record<string, Partial<ModelCatalogEntry>>;
  shared_animation_bundles?: string[];
  ui_textures?: Record<string, string>;
}

export interface LoadedCharacterInstance {
  characterId: string;
  object: THREE.Group;
  isCustomModel: boolean;
  proceduralRig: ProceduralCharacterRig | null;
  mixer: THREE.AnimationMixer | null;
  clips: Partial<Record<AnimationClipState, THREE.AnimationClip>>;
  activeAction: THREE.AnimationAction | null;
  activeClipState: AnimationClipState;
  setAnimationState: (state: AnimationClipState) => void;
  update: (deltaSec: number, elapsedSec: number) => void;
}

export function deriveReadableCharacterName(fileNameOrId: string): string {
  const base = fileNameOrId
    .replace(/^.*\//, '')
    .replace(/\.(glb|gltf)$/i, '')
    .replace(/^(char|kaykit)[_-]/i, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\bv\d+\b/gi, '')
    .trim();
  if (!base) return 'Personaje';
  return base
    .split(/\s+/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

/**
 * Normalizes any loaded GLB/glTF 3D model so its bounding box base sits centered at (0, 0, 0)
 * and fits uniformly within target dimensions regardless of source authoring units.
 */
export function normalizeModelToBounds(
  object: THREE.Object3D,
  bounds: { maxWidth?: number; maxDepth?: number; maxHeight: number; rotationYDeg?: number; scaleMultiplier?: number },
): THREE.Group {
  const wrapper = new THREE.Group();
  wrapper.add(object);

  if (bounds.rotationYDeg) {
    object.rotation.y += THREE.MathUtils.degToRad(bounds.rotationYDeg);
  }
  wrapper.updateMatrixWorld(true);

  const box = new THREE.Box3().setFromObject(object);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  const safeX = Math.max(size.x, 0.0001);
  const safeY = Math.max(size.y, 0.0001);
  const safeZ = Math.max(size.z, 0.0001);

  let scale = bounds.maxHeight / safeY;
  if (bounds.maxWidth) scale = Math.min(scale, bounds.maxWidth / safeX);
  if (bounds.maxDepth) scale = Math.min(scale, bounds.maxDepth / safeZ);
  scale *= bounds.scaleMultiplier ?? 1.0;

  object.scale.multiplyScalar(scale);
  wrapper.updateMatrixWorld(true);

  const normBox = new THREE.Box3().setFromObject(object);
  const normCenter = new THREE.Vector3();
  normBox.getCenter(normCenter);

  object.position.x -= normCenter.x;
  object.position.z -= normCenter.z;
  object.position.y -= normBox.min.y;
  wrapper.updateMatrixWorld(true);

  return wrapper;
}

/**
 * Keeps character & prop materials in a painted satin toy finish rather than reflective chrome metal.
 */
function sanitizeToyMaterials(object: THREE.Object3D, overrideTexture?: THREE.Texture | null): void {
  object.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    // Prevent skinned characters from frustum-culling prematurely during hops or close follow
    if ((mesh as THREE.SkinnedMesh).isSkinnedMesh) {
      mesh.frustumCulled = false;
    }

    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of mats) {
      if (!mat) continue;
      if ((mat as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
        const std = mat as THREE.MeshStandardMaterial;
        std.metalness = Math.min(std.metalness ?? 0, 0.12);
        std.roughness = Math.max(std.roughness ?? 0.6, 0.45);
        std.envMapIntensity = 0.35;
        if (overrideTexture) {
          std.map = overrideTexture;
          std.needsUpdate = true;
        }
      }
    }
  });
}

function resolveRelativeUrl(baseUrl: string, path: string): string {
  if (/^https?:\/\//i.test(path) || path.startsWith('/') || path.startsWith('./')) {
    return path;
  }
  const cleanBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  return `${cleanBase}${path}`;
}

const CLIP_TIME_SCALES: Record<AnimationClipState, number> = {
  idle: 1.0,
  walk: 1.25,
  run: 0.96,
  jump: 1.38,
};

class AssetResourceManager {
  private catalog: AssetsCatalogData;
  private textureLoader = new THREE.TextureLoader();
  private gltfCache = new Map<string, Promise<{ scene: THREE.Group; animations: THREE.AnimationClip[] } | null>>();
  private sharedClipsPromise: Promise<THREE.AnimationClip[]> | null = null;
  private manifestLoaded = false;

  constructor() {
    this.catalog = JSON.parse(JSON.stringify(getAssetsCatalog())) as AssetsCatalogData;
  }

  getCatalog(): AssetsCatalogData {
    return this.catalog;
  }

  getCharacters(): CharacterCatalogEntry[] {
    return this.catalog.characters;
  }

  getCharacterById(id: string): CharacterCatalogEntry {
    return (
      this.catalog.characters.find((c) => c.id === id) ??
      this.catalog.characters[0]
    );
  }

  preloadSharedAnimations(): void {
    void this.loadSharedAnimationClips();
  }

  /**
   * Optional manifest auto-discovery (`public/assets/custom/manifest.json`) so dropping new
   * GLB/glTF characters and overrides into the custom assets folder registers them automatically.
   */
  async loadOptionalCustomManifest(): Promise<void> {
    if (this.manifestLoaded || typeof fetch === 'undefined') return;
    this.manifestLoaded = true;
    try {
      const url = resolveRelativeUrl(this.catalog.asset_base_url, 'manifest.json');
      const res = await fetch(url);
      if (!res.ok) return;
      const custom = (await res.json()) as CustomManifestFile;
      this.mergeCustomManifest(custom);
    } catch {
      // No custom manifest yet — keep built-in catalog & placeholders silently
    }
  }

  mergeCustomManifest(custom: CustomManifestFile): void {
    if (custom.shared_animation_bundles?.length) {
      this.catalog.shared_animation_bundles = Array.from(
        new Set([...this.catalog.shared_animation_bundles, ...custom.shared_animation_bundles]),
      );
      this.sharedClipsPromise = null;
    }
    if (custom.models) {
      for (const [id, override] of Object.entries(custom.models)) {
        if (this.catalog.models[id]) {
          this.catalog.models[id] = { ...this.catalog.models[id], ...override };
        }
      }
    }
    if (custom.ui_textures) {
      this.catalog.ui_textures = { ...this.catalog.ui_textures, ...custom.ui_textures };
    }
    if (custom.characters) {
      for (const entry of custom.characters) {
        const modelPath = entry.model_path ?? entry.file ?? null;
        const id =
          entry.id ??
          (modelPath ? `char_${modelPath.replace(/^.*\//, '').replace(/\.(glb|gltf)$/i, '')}` : '');
        if (!id) continue;
        const existingIdx = this.catalog.characters.findIndex((c) => c.id === id);
        if (existingIdx >= 0) {
          this.catalog.characters[existingIdx] = {
            ...this.catalog.characters[existingIdx],
            ...entry,
            model_path: modelPath ?? this.catalog.characters[existingIdx].model_path,
          };
        } else {
          this.catalog.characters.push({
            id,
            display_name: entry.display_name ?? deriveReadableCharacterName(modelPath ?? id),
            accent_color: entry.accent_color ?? '#24CAFA',
            secondary_color: entry.secondary_color ?? '#FFD34E',
            skin_color: entry.skin_color ?? '#FFD8BE',
            hat_style: entry.hat_style ?? 'cap',
            model_path: modelPath,
            texture_path: entry.texture_path ?? null,
            target_height: entry.target_height ?? 1.1,
            scale_multiplier: entry.scale_multiplier ?? 1.0,
            rotation_y_deg: entry.rotation_y_deg ?? 0,
            animation_files: entry.animation_files ?? [],
            animation_clips: entry.animation_clips ?? {},
          });
        }
      }
    }
  }

  private async loadGltfSafe(
    relativePath: string | null,
  ): Promise<{ scene: THREE.Group; animations: THREE.AnimationClip[] } | null> {
    if (!relativePath || typeof fetch === 'undefined') return null;
    const url = resolveRelativeUrl(this.catalog.asset_base_url, relativePath);
    if (this.gltfCache.has(url)) {
      return this.gltfCache.get(url)!;
    }

    const promise = (async () => {
      try {
        const dirUrl = url.slice(0, url.lastIndexOf('/') + 1);
        const loader = new GLTFLoader();
        loader.setResourcePath(dirUrl);
        const gltf = await loader.loadAsync(url);
        return { scene: gltf.scene, animations: gltf.animations ?? [] };
      } catch {
        return null;
      }
    })();

    this.gltfCache.set(url, promise);
    return promise;
  }

  private async loadSharedAnimationClips(): Promise<THREE.AnimationClip[]> {
    if (!this.sharedClipsPromise) {
      this.sharedClipsPromise = (async () => {
        const clips: THREE.AnimationClip[] = [];
        for (const bundlePath of this.catalog.shared_animation_bundles) {
          const loaded = await this.loadGltfSafe(bundlePath);
          if (loaded?.animations?.length) {
            clips.push(...loaded.animations);
          }
        }
        return clips;
      })();
    }
    return this.sharedClipsPromise;
  }

  private matchClip(
    pool: THREE.AnimationClip[],
    state: AnimationClipState,
    entry: CharacterCatalogEntry,
  ): THREE.AnimationClip | undefined {
    const aliases = [
      ...(entry.animation_clips[state] ?? []),
      ...(this.catalog.default_animation_clips[state] ?? []),
    ].map((n) => n.toLowerCase());

    for (const alias of aliases) {
      const exact = pool.find((c) => c.name.toLowerCase() === alias);
      if (exact) return exact;
    }
    for (const alias of aliases) {
      const partial = pool.find((c) => c.name.toLowerCase().includes(alias));
      if (partial) return partial;
    }
    return undefined;
  }

  async createCharacterInstance(characterId: string): Promise<LoadedCharacterInstance> {
    const entry = this.getCharacterById(characterId);
    const [loaded, sharedClips] = await Promise.all([
      this.loadGltfSafe(entry.model_path),
      this.loadSharedAnimationClips(),
    ]);

    if (loaded) {
      const cloned = cloneSkinned(loaded.scene);
      let overrideTex: THREE.Texture | null = null;
      if (entry.texture_path) {
        try {
          overrideTex = await this.textureLoader.loadAsync(
            resolveRelativeUrl(this.catalog.asset_base_url, entry.texture_path),
          );
          overrideTex.colorSpace = THREE.SRGBColorSpace;
          overrideTex.flipY = false;
        } catch {
          overrideTex = null;
        }
      }
      sanitizeToyMaterials(cloned, overrideTex);

      const clipPool: THREE.AnimationClip[] = [...loaded.animations, ...sharedClips];
      for (const extraAnimPath of entry.animation_files) {
        const animGltf = await this.loadGltfSafe(extraAnimPath);
        if (animGltf?.animations?.length) {
          clipPool.push(...animGltf.animations);
        }
      }

      const mixer = new THREE.AnimationMixer(cloned);
      const clips: Partial<Record<AnimationClipState, THREE.AnimationClip>> = {
        idle: this.matchClip(clipPool, 'idle', entry),
        walk: this.matchClip(clipPool, 'walk', entry),
        run: this.matchClip(clipPool, 'run', entry),
        jump: this.matchClip(clipPool, 'jump', entry),
      };

      // Evaluate resting idle pose before computing Box3 so skinned feet land exactly on y = 0
      let initialAction: THREE.AnimationAction | null = null;
      if (clips.idle) {
        initialAction = mixer.clipAction(clips.idle);
        initialAction.play();
        mixer.update(0.01);
        cloned.updateMatrixWorld(true);
      }

      const normalized = normalizeModelToBounds(cloned, {
        maxHeight: entry.target_height || 1.1,
        rotationYDeg: entry.rotation_y_deg,
        scaleMultiplier: entry.scale_multiplier,
      });

      const instance: LoadedCharacterInstance = {
        characterId: entry.id,
        object: normalized,
        isCustomModel: true,
        proceduralRig: null,
        mixer,
        clips,
        activeAction: initialAction,
        activeClipState: 'idle',
        setAnimationState(nextState: AnimationClipState) {
          if (this.activeClipState === nextState && this.activeAction) return;
          this.activeClipState = nextState;
          const targetClip =
            this.clips[nextState] ??
            (nextState === 'run' ? this.clips.walk : undefined) ??
            this.clips.idle;
          if (!targetClip || !this.mixer) return;
          const nextAction = this.mixer.clipAction(targetClip);
          nextAction.reset();

          if (nextState === 'jump') {
            nextAction.setLoop(THREE.LoopOnce, 1);
            nextAction.clampWhenFinished = true;
            // Start Jump_Full_Short right at push-off (0.22s) so takeoff -> apex -> landing syncs with the 0.36s hop
            if (targetClip.name.toLowerCase().includes('jump_full_short')) {
              nextAction.time = 0.22;
              nextAction.setEffectiveTimeScale(0.50 / 0.36);
            } else {
              nextAction.setEffectiveTimeScale(CLIP_TIME_SCALES.jump);
            }
          } else {
            nextAction.setLoop(THREE.LoopRepeat, Infinity);
            nextAction.clampWhenFinished = false;
            nextAction.setEffectiveTimeScale(CLIP_TIME_SCALES[nextState]);
          }

          const fadeSec = nextState === 'jump' ? 0.06 : nextState === 'idle' ? 0.16 : 0.09;
          if (this.activeAction && this.activeAction !== nextAction) {
            nextAction.crossFadeFrom(this.activeAction, fadeSec, true);
          }
          nextAction.play();
          this.activeAction = nextAction;
        },
        update(deltaSec: number) {
          this.mixer?.update(deltaSec);
        },
      };

      return instance;
    }

    // Quality placeholder fallback
    const { object, rig } = createPlaceholderCharacter(entry);
    let currentState: AnimationClipState = 'idle';

    const fallback: LoadedCharacterInstance = {
      characterId: entry.id,
      object,
      isCustomModel: false,
      proceduralRig: rig,
      mixer: null,
      clips: {},
      activeAction: null,
      activeClipState: 'idle',
      setAnimationState(nextState: AnimationClipState) {
        currentState = nextState;
        this.activeClipState = nextState;
      },
      update(_deltaSec: number, elapsedSec: number) {
        updateRigSync(rig, currentState, elapsedSec);
      },
    };
    return fallback;
  }

  /**
   * Synchronous placeholder character factory for immediate zero-flash mounting,
   * while custom GLB can swap in if present.
   */
  createPlaceholderCharacterSync(characterId: string): LoadedCharacterInstance {
    const entry = this.getCharacterById(characterId);
    const { object, rig } = createPlaceholderCharacter(entry);
    let currentState: AnimationClipState = 'idle';

    return {
      characterId: entry.id,
      object,
      isCustomModel: false,
      proceduralRig: rig,
      mixer: null,
      clips: {},
      activeAction: null,
      activeClipState: 'idle',
      setAnimationState(nextState: AnimationClipState) {
        currentState = nextState;
        this.activeClipState = nextState;
      },
      update(_deltaSec: number, elapsedSec: number) {
        updateRigSync(rig, currentState, elapsedSec);
      },
    };
  }

  async createModelInstance(modelId: string, accentColor?: string): Promise<THREE.Group> {
    const entry = this.catalog.models[modelId];
    if (entry?.model_path) {
      const loaded = await this.loadGltfSafe(entry.model_path);
      if (loaded) {
        const cloned = loaded.scene.clone(true);
        sanitizeToyMaterials(cloned);
        return normalizeModelToBounds(cloned, {
          maxWidth: entry.max_width,
          maxDepth: entry.max_depth,
          maxHeight: entry.max_height,
          rotationYDeg: entry.rotation_y_deg,
        });
      }
    }

    if (modelId === 'building_house') return createPlaceholderHouse(accentColor);
    if (modelId === 'building_hotel') return createPlaceholderHotel();
    return createPlaceholderProp(entry?.placeholder ?? modelId);
  }

  /**
   * Loads a catalog model's first mesh geometry + sanitized toy material for high-efficiency InstancedMesh rendering
   * (used for the modular 9-slice grass island floor beneath the board).
   */
  async loadModelMeshData(
    modelId: string,
  ): Promise<{ geometry: THREE.BufferGeometry; material: THREE.Material | THREE.Material[] } | null> {
    const entry = this.catalog.models[modelId];
    if (!entry?.model_path) return null;
    const loaded = await this.loadGltfSafe(entry.model_path);
    if (!loaded) return null;
    const cloned = loaded.scene.clone(true);
    sanitizeToyMaterials(cloned);
    let found: { geometry: THREE.BufferGeometry; material: THREE.Material | THREE.Material[] } | null = null;
    cloned.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (!found && mesh.isMesh && mesh.geometry) {
        found = { geometry: mesh.geometry, material: mesh.material };
      }
    });
    return found;
  }

  /**
   * Loads the configured beveled die glTF/GLB (`dice_gold` / `dice_ivory`), centers its geometry
   * strictly around (0, 0, 0) for rigid-body rotation, scales to exact `size`, preserves KayKit's
   * golden palette texture on the gold die and satin ivory on the ivory die, and mounts opposite-7 pips.
   */
  async createDieInstance(variant: 'gold' | 'ivory', size = 1.05): Promise<THREE.Group> {
    const modelId = variant === 'gold' ? 'dice_gold' : 'dice_ivory';
    const entry = this.catalog.models[modelId];
    if (entry?.model_path) {
      const loaded = await this.loadGltfSafe(entry.model_path);
      if (loaded) {
        const cloned = loaded.scene.clone(true);
        sanitizeToyMaterials(cloned);

        if (variant === 'ivory') {
          const ivoryMat = toyMaterial('#FFF7E6', { roughness: 0.44, metalness: 0.04 });
          cloned.traverse((child) => {
            const mesh = child as THREE.Mesh;
            if (mesh.isMesh) {
              mesh.material = ivoryMat;
            }
          });
        }

        // Center cube strictly at (0, 0, 0) and scale uniformly to exact `size`
        cloned.updateMatrixWorld(true);
        const rawBox = new THREE.Box3().setFromObject(cloned);
        const rawSize = new THREE.Vector3();
        rawBox.getSize(rawSize);
        const maxDim = Math.max(rawSize.x, rawSize.y, rawSize.z, 0.0001);
        const scale = size / maxDim;
        cloned.scale.multiplyScalar(scale);
        cloned.updateMatrixWorld(true);

        const scaledBox = new THREE.Box3().setFromObject(cloned);
        const center = new THREE.Vector3();
        scaledBox.getCenter(center);
        cloned.position.sub(center);

        const wrapper = new THREE.Group();
        wrapper.name = `die_${variant}_gltf`;
        wrapper.add(cloned);
        attachDiePips(wrapper, variant, size);
        return wrapper;
      }
    }

    return createToyDieMesh(variant, size);
  }
}

import { updateProceduralCharacterRig as updateRigSync } from './placeholders';

export const resourceManager = new AssetResourceManager();
