import * as THREE from 'three';
import type { AtmosphereId } from '../data/palette';

export interface AtmosphereRig {
  group: THREE.Group;
  sunLight: THREE.DirectionalLight;
  hemiLight: THREE.HemisphereLight;
  fillLight: THREE.DirectionalLight;
  lampLights: THREE.PointLight[];
  clouds: THREE.Group[];
  stars: THREE.Points;
  moon: THREE.Mesh;
  skyMesh: THREE.Mesh;
  applyAtmosphere: (id: AtmosphereId) => void;
  update: (elapsedSec: number, cameraPos: THREE.Vector3) => void;
}

const SKY_VERT = /* glsl */ `
  varying vec3 vWorldDir;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldDir = normalize(position);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const SKY_FRAG = /* glsl */ `
  uniform vec3 uTopColor;
  uniform vec3 uMidColor;
  uniform vec3 uHorizonColor;
  varying vec3 vWorldDir;
  void main() {
    float h = clamp(vWorldDir.y, -0.35, 1.0);
    vec3 col = mix(uHorizonColor, uMidColor, smoothstep(-0.1, 0.28, h));
    col = mix(col, uTopColor, smoothstep(0.22, 0.85, h));
    gl_FragColor = vec4(col, 1.0);
  }
`;

export function createAtmosphereRig(scene: THREE.Scene): AtmosphereRig {
  const group = new THREE.Group();
  scene.add(group);

  // True 3D spherical sky dome that follows camera world position so horizon/sky react naturally
  const skyUniforms = {
    uTopColor: { value: new THREE.Color('#42B6FF') },
    uMidColor: { value: new THREE.Color('#9FE9FF') },
    uHorizonColor: { value: new THREE.Color('#FFF4DC') },
  };
  const skyMesh = new THREE.Mesh(
    new THREE.SphereGeometry(110, 28, 18),
    new THREE.ShaderMaterial({
      uniforms: skyUniforms,
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      side: THREE.BackSide,
      depthWrite: false,
    }),
  );
  group.add(skyMesh);

  // Puffy 3D toy clouds orbiting softly in the world
  const clouds: THREE.Group[] = [];
  const cloudMat = new THREE.MeshStandardMaterial({
    color: '#FFFFFF',
    roughness: 0.9,
    metalness: 0,
    emissive: '#FFF4DC',
    emissiveIntensity: 0.14,
  });

  for (let i = 0; i < 10; i++) {
    const cloud = new THREE.Group();
    const puffs: Array<[number, number, number, number]> = [
      [0, 0, 0, 2.2],
      [1.8, -0.2, 0.3, 1.5],
      [-1.7, -0.25, -0.2, 1.6],
      [0.6, 0.85, -0.1, 1.35],
    ];
    for (const [px, py, pz, r] of puffs) {
      const m = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 10), cloudMat);
      m.position.set(px, py, pz);
      cloud.add(m);
    }
    const angle = (i / 10) * Math.PI * 2;
    const radius = 38 + (i % 3) * 10;
    const height = 14 + (i % 4) * 3.5;
    cloud.userData = { angle, radius, height, speed: 0.012 + (i % 3) * 0.005 };
    cloud.position.set(Math.cos(angle) * radius, height, Math.sin(angle) * radius);
    group.add(cloud);
    clouds.push(cloud);
  }

  // Stars dome (visible at night and softly at sunset)
  const starCount = 260;
  const starPositions = new Float32Array(starCount * 3);
  for (let i = 0; i < starCount; i++) {
    const theta = ((i * 73.13) % 360) * (Math.PI / 180);
    const phi = Math.acos(0.15 + ((i * 19.37) % 85) / 100);
    const r = 82;
    starPositions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
    starPositions[i * 3 + 1] = r * Math.cos(phi);
    starPositions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
  const starMat = new THREE.PointsMaterial({
    color: '#FFF4DC',
    size: 1.15,
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });
  const stars = new THREE.Points(starGeo, starMat);
  group.add(stars);

  // Toy moon sphere
  const moon = new THREE.Mesh(
    new THREE.SphereGeometry(3.4, 20, 16),
    new THREE.MeshBasicMaterial({ color: '#FFF3C4' }),
  );
  moon.position.set(-28, 36, -48);
  moon.visible = false;
  group.add(moon);

  // Lights (bright, cheerful, balanced fill across all three atmospheres)
  const ambientLight = new THREE.AmbientLight('#FFF9F0', 0.55);
  scene.add(ambientLight);

  const hemiLight = new THREE.HemisphereLight('#F2FAFF', '#E2D4FF', 1.15);
  scene.add(hemiLight);

  const sunLight = new THREE.DirectionalLight('#FFFBF0', 1.55);
  sunLight.position.set(16, 26, 18);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(1024, 1024);
  sunLight.shadow.camera.near = 4;
  sunLight.shadow.camera.far = 70;
  const shadowSpan = 16;
  sunLight.shadow.camera.left = -shadowSpan;
  sunLight.shadow.camera.right = shadowSpan;
  sunLight.shadow.camera.top = shadowSpan;
  sunLight.shadow.camera.bottom = -shadowSpan;
  sunLight.shadow.bias = -0.0008;
  scene.add(sunLight);

  const fillLight = new THREE.DirectionalLight('#DDF0FF', 0.68);
  fillLight.position.set(-14, 14, -14);
  scene.add(fillLight);

  // 4 warm corner lamppost lights (boosted at sunset & night)
  const lampLights: THREE.PointLight[] = [];
  const lampCoords: Array<[number, number]> = [
    [-4.2, -4.2],
    [4.2, -4.2],
    [4.2, 4.2],
    [-4.2, 4.2],
  ];
  for (const [lx, lz] of lampCoords) {
    const pt = new THREE.PointLight('#FFD372', 0, 16, 1.4);
    pt.position.set(lx, 2.2, lz);
    scene.add(pt);
    lampLights.push(pt);
  }

  const applyAtmosphere = (id: AtmosphereId) => {
    if (id === 'day') {
      skyUniforms.uTopColor.value.set('#38AFFF');
      skyUniforms.uMidColor.value.set('#96EBFF');
      skyUniforms.uHorizonColor.value.set('#FFF4DC');
      scene.fog = new THREE.Fog('#D9F3FF', 48, 118);
      ambientLight.color.set('#FFFDF8');
      ambientLight.intensity = 0.56;
      hemiLight.color.set('#F2FAFF');
      hemiLight.groundColor.set('#E2D4FF');
      hemiLight.intensity = 1.15;
      sunLight.color.set('#FFFBF0');
      sunLight.intensity = 1.55;
      sunLight.position.set(16, 28, 18);
      fillLight.color.set('#DDF0FF');
      fillLight.intensity = 0.68;
      cloudMat.color.set('#FFFFFF');
      cloudMat.emissive.set('#FFF4DC');
      cloudMat.emissiveIntensity = 0.16;
      starMat.opacity = 0;
      moon.visible = false;
      lampLights.forEach((l) => (l.intensity = 0));
    } else if (id === 'sunset') {
      skyUniforms.uTopColor.value.set('#6A47BA');
      skyUniforms.uMidColor.value.set('#FF87A5');
      skyUniforms.uHorizonColor.value.set('#FFD891');
      scene.fog = new THREE.Fog('#F7B5AD', 44, 112);
      ambientLight.color.set('#FFE8DB');
      ambientLight.intensity = 0.52;
      hemiLight.color.set('#FFE3D0');
      hemiLight.groundColor.set('#9E78C9');
      hemiLight.intensity = 1.05;
      sunLight.color.set('#FFCA96');
      sunLight.intensity = 1.45;
      sunLight.position.set(-22, 18, 16);
      fillLight.color.set('#D3B8FF');
      fillLight.intensity = 0.68;
      cloudMat.color.set('#FFDCC9');
      cloudMat.emissive.set('#FF8B9C');
      cloudMat.emissiveIntensity = 0.22;
      starMat.opacity = 0.35;
      moon.visible = false;
      lampLights.forEach((l) => (l.intensity = 3.2));
    } else {
      // Night: deep blue/violet starry sky & moon, while characters & tiles stay bright and crisp
      skyUniforms.uTopColor.value.set('#18133A');
      skyUniforms.uMidColor.value.set('#31226A');
      skyUniforms.uHorizonColor.value.set('#5A3D9E');
      scene.fog = new THREE.Fog('#302262', 46, 116);
      ambientLight.color.set('#A8BDFF');
      ambientLight.intensity = 0.54;
      hemiLight.color.set('#C4D6FF');
      hemiLight.groundColor.set('#735CB0');
      hemiLight.intensity = 1.05;
      sunLight.color.set('#E0ECFF');
      sunLight.intensity = 1.12;
      sunLight.position.set(-16, 24, -14);
      fillLight.color.set('#FFE7BA');
      fillLight.intensity = 0.65;
      cloudMat.color.set('#6D5CB0');
      cloudMat.emissive.set('#34246E');
      cloudMat.emissiveIntensity = 0.22;
      starMat.opacity = 0.92;
      moon.visible = true;
      lampLights.forEach((l) => (l.intensity = 7.5));
    }
  };

  applyAtmosphere('day');

  return {
    group,
    sunLight,
    hemiLight,
    fillLight,
    lampLights,
    clouds,
    stars,
    moon,
    skyMesh,
    applyAtmosphere,
    update(elapsedSec: number, cameraPos: THREE.Vector3) {
      skyMesh.position.set(cameraPos.x, 0, cameraPos.z);
      stars.position.set(cameraPos.x * 0.2, 0, cameraPos.z * 0.2);
      stars.rotation.y = elapsedSec * 0.004;
      for (const cloud of clouds) {
        const d = cloud.userData as { angle: number; radius: number; height: number; speed: number };
        const a = d.angle + elapsedSec * d.speed;
        cloud.position.set(
          Math.cos(a) * d.radius,
          d.height + Math.sin(elapsedSec * 0.45 + d.angle) * 0.35,
          Math.sin(a) * d.radius,
        );
        cloud.lookAt(0, cloud.position.y, 0);
      }
    },
  };
}
