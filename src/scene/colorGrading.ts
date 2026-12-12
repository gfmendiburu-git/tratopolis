import * as THREE from 'three';
import { COLOR_GRADING_3D } from '../data/palette';

const VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D tDiffuse;
  uniform float uSaturation;
  uniform float uContrast;
  varying vec2 vUv;

  void main() {
    vec4 tex = texture2D(tDiffuse, vUv);
    vec3 col = tex.rgb;

    // Gentle highlight-preserving saturation (1.4)
    float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
    // Protect bright whites & soft highlights from clipping
    float satWeight = mix(uSaturation, 1.05, smoothstep(0.75, 0.98, luma));
    col = mix(vec3(luma), col, satWeight);

    // Moderate contrast (1.06) around mid-grey with smooth highlight roll-off
    col = (col - 0.5) * uContrast + 0.5;
    col = clamp(col, 0.0, 1.0);

    gl_FragColor = vec4(col, tex.a);
  }
`;

/**
 * Shared multisampled 3D color-grading pipeline (saturation 1.4, contrast 1.06)
 * used identically by both the match board renderer and the character preview renderer,
 * leaving HTML/CSS UI colors completely untouched.
 */
export class ColorGradedRenderer {
  readonly renderer: THREE.WebGLRenderer;
  private target: THREE.WebGLRenderTarget;
  private postScene: THREE.Scene;
  private postCamera: THREE.OrthographicCamera;
  private postMaterial: THREE.ShaderMaterial;
  private width = 1;
  private height = 1;
  private dpr = 1;

  constructor(canvas: HTMLCanvasElement, options?: { alpha?: boolean }) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: options?.alpha ?? false,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = COLOR_GRADING_3D.exposure;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const isWebGL2 = this.renderer.capabilities.isWebGL2;
    this.target = new THREE.WebGLRenderTarget(1, 1, {
      samples: isWebGL2 ? 4 : 0,
      type: THREE.UnsignedByteType,
      colorSpace: THREE.SRGBColorSpace,
    });

    this.postScene = new THREE.Scene();
    this.postCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.postMaterial = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: this.target.texture },
        uSaturation: { value: COLOR_GRADING_3D.saturation },
        uContrast: { value: COLOR_GRADING_3D.contrast },
      },
      vertexShader: VERTEX_SHADER,
      fragmentShader: FRAGMENT_SHADER,
      depthTest: false,
      depthWrite: false,
      transparent: options?.alpha ?? false,
    });

    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.postMaterial);
    this.postScene.add(quad);
  }

  setSize(width: number, height: number, maxDpr = 2): void {
    const safeW = Math.max(1, Math.floor(width));
    const safeH = Math.max(1, Math.floor(height));
    const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
    if (safeW === this.width && safeH === this.height && dpr === this.dpr) return;
    this.width = safeW;
    this.height = safeH;
    this.dpr = dpr;
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(safeW, safeH, false);
    this.target.setSize(Math.max(1, Math.floor(safeW * dpr)), Math.max(1, Math.floor(safeH * dpr)));
  }

  render(scene: THREE.Scene, camera: THREE.Camera): void {
    this.renderer.setRenderTarget(this.target);
    this.renderer.clear();
    this.renderer.render(scene, camera);

    this.renderer.setRenderTarget(null);
    this.renderer.clear();
    this.renderer.render(this.postScene, this.postCamera);
  }

  dispose(): void {
    this.target.dispose();
    this.postMaterial.dispose();
    this.renderer.dispose();
  }
}
