import * as THREE from 'three';
import { COLOR_GRADING_3D } from '../data/palette';

const VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

export const COLOR_GRADING_FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D tDiffuse;
  uniform float uExposure;
  uniform float uSaturation;
  uniform float uContrast;
  varying vec2 vUv;

  vec3 acesFilmic(vec3 x) {
    const float a = 2.51;
    const float b = 0.03;
    const float c = 2.43;
    const float d = 0.59;
    const float e = 0.14;
    return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
  }

  vec3 linearToSRGB(vec3 lin) {
    vec3 low = lin * 12.92;
    vec3 high = 1.055 * pow(max(lin, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055;
    return mix(high, low, step(lin, vec3(0.0031308)));
  }

  void main() {
    vec4 tex = texture2D(tDiffuse, vUv);
    if (tex.a < 0.001) {
      gl_FragColor = vec4(0.0);
      return;
    }

    // Un-premultiply if alpha canvas (character preview) to avoid dark fringes
    vec3 lin = tex.a < 0.999 ? tex.rgb / max(tex.a, 0.001) : tex.rgb;

    // 1. Exposure + soft ACES highlight roll-off in linear space
    vec3 mapped = acesFilmic(lin * uExposure);

    // 2. Proper linear -> sRGB encoding (WebGLRenderTarget stores raw linear values!)
    vec3 col = linearToSRGB(mapped);

    // 3. Moderate saturation (1.4) with highlight protection for whites & skin tones
    float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
    float satWeight = mix(uSaturation, 1.08, smoothstep(0.76, 0.98, luma));
    col = mix(vec3(luma), col, satWeight);

    // 4. Moderate contrast (1.06) around mid-grey
    col = clamp((col - 0.5) * uContrast + 0.5, 0.0, 1.0);

    gl_FragColor = vec4(col, tex.a);
  }
`;

/**
 * Shared multisampled 3D color-grading pipeline (exposure + ACES + linear->sRGB + saturation 1.4 + contrast 1.06)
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
    // Tone mapping & linear->sRGB are performed cleanly in the unified post pass
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const isWebGL2 = this.renderer.capabilities.isWebGL2;
    this.target = new THREE.WebGLRenderTarget(1, 1, {
      samples: isWebGL2 ? 4 : 0,
      type: THREE.UnsignedByteType,
      colorSpace: THREE.LinearSRGBColorSpace,
    });

    this.postScene = new THREE.Scene();
    this.postCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.postMaterial = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: this.target.texture },
        uExposure: { value: COLOR_GRADING_3D.exposure },
        uSaturation: { value: COLOR_GRADING_3D.saturation },
        uContrast: { value: COLOR_GRADING_3D.contrast },
      },
      vertexShader: VERTEX_SHADER,
      fragmentShader: COLOR_GRADING_FRAGMENT_SHADER,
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
