import * as THREE from 'three';
import { resourceManager } from '../assets';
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

  // Toy sun disc + halo (visible in day & sunset)
  const sunGroup = new THREE.Group();
  const sunCoreMat = new THREE.MeshBasicMaterial({ color: '#FFF7C8' });
  const sunCore = new THREE.Mesh(new THREE.SphereGeometry(4.2, 20, 16), sunCoreMat);
  const sunHaloMat = new THREE.MeshBasicMaterial({
    color: '#FFE084',
    transparent: true,
    opacity: 0.26,
    depthWrite: false,
  });
  const sunHalo = new THREE.Mesh(new THREE.SphereGeometry(7.2, 20, 16), sunHaloMat);
  sunGroup.add(sunCore, sunHalo);
  sunGroup.position.set(42, 42, 44);
  group.add(sunGroup);

  // Toy moon sphere + soft luminous halo
  const moon = new THREE.Mesh(
    new THREE.SphereGeometry(3.4, 20, 16),
    new THREE.MeshBasicMaterial({ color: '#FFF3C4' }),
  );
  const moonHalo = new THREE.Mesh(
    new THREE.SphereGeometry(5.6, 20, 16),
    new THREE.MeshBasicMaterial({
      color: '#D5E5FF',
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
    }),
  );
  moon.add(moonHalo);
  moon.position.set(-28, 36, -48);
  moon.visible = false;
  group.add(moon);

  // Distant pastel toy horizon hills & floating miniature islands (gives depth to oblique camera!)
  const horizonGroup = new THREE.Group();
  const hillPrimaryMat = new THREE.MeshStandardMaterial({
    color: '#7FE6BE',
    roughness: 0.82,
    metalness: 0,
  });
  const hillSecondaryMat = new THREE.MeshStandardMaterial({
    color: '#A9DDFD',
    roughness: 0.85,
    metalness: 0,
  });
  const hillBaseMat = new THREE.MeshStandardMaterial({
    color: '#B695F5',
    roughness: 0.78,
    metalness: 0,
  });
  const horizonTreeMat = new THREE.MeshStandardMaterial({
    color: '#46C987',
    roughness: 0.75,
    metalness: 0,
  });

  for (let i = 0; i < 14; i++) {
    const angle = (i / 14) * Math.PI * 2 + 0.18;
    const radius = 44 + (i % 3) * 9;
    const scale = 0.85 + (i % 4) * 0.28;
    const island = new THREE.Group();

    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(5.6 * scale, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.55),
      i % 2 === 0 ? hillPrimaryMat : hillSecondaryMat,
    );
    dome.scale.set(1.35, 0.58, 1.1);
    island.add(dome);

    const underside = new THREE.Mesh(
      new THREE.ConeGeometry(6.8 * scale, 5.2 * scale, 12),
      hillBaseMat,
    );
    underside.rotation.x = Math.PI;
    underside.position.y = -2.5 * scale;
    island.add(underside);

    // 2 tiny decorative toy trees perched on alternating distant islands
    if (i % 2 === 0) {
      for (let t = 0; t < 2; t++) {
        const crown = new THREE.Mesh(new THREE.SphereGeometry(1.15 * scale, 10, 8), horizonTreeMat);
        crown.position.set((t === 0 ? -1.8 : 1.9) * scale, 3.3 * scale, (t === 0 ? 0.8 : -0.6) * scale);
        island.add(crown);
      }
    }

    island.position.set(
      Math.cos(angle) * radius,
      -5.8 - (i % 3) * 1.4,
      Math.sin(angle) * radius,
    );
    island.userData = { baseY: island.position.y, phase: i * 0.7 };
    horizonGroup.add(island);
  }
  group.add(horizonGroup);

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

  // 4 physical miniature toy lampposts with glowing orbs & soft halos on inner park corners
  const lampLights: THREE.PointLight[] = [];
  const lampOrbMats: THREE.MeshStandardMaterial[] = [];
  const lampHaloMats: THREE.MeshBasicMaterial[] = [];
  const lampCoords: Array<[number, number]> = [
    [-4.35, -4.35],
    [4.35, -4.35],
    [4.35, 4.35],
    [-4.35, 4.35],
  ];
  const poleMat = new THREE.MeshStandardMaterial({ color: '#3E2E68', roughness: 0.45, metalness: 0.15 });
  const capMat = new THREE.MeshStandardMaterial({ color: '#FFD34E', roughness: 0.38, metalness: 0.15 });
  const poleGeo = new THREE.CylinderGeometry(0.055, 0.085, 1.55, 10);
  const baseGeo = new THREE.CylinderGeometry(0.16, 0.2, 0.12, 10);
  const orbGeo = new THREE.SphereGeometry(0.16, 12, 10);
  const haloGeo = new THREE.SphereGeometry(0.46, 12, 10);
  const capGeo = new THREE.ConeGeometry(0.22, 0.16, 10);

  for (const [lx, lz] of lampCoords) {
    const lamp = new THREE.Group();
    lamp.position.set(lx, 0.01, lz);

    // Placeholder structure hidden automatically once park/street_lantern.gltf loads
    const fallbackGroup = new THREE.Group();
    const base = new THREE.Mesh(baseGeo, poleMat);
    base.position.y = 0.06;
    base.castShadow = true;
    fallbackGroup.add(base);

    const pole = new THREE.Mesh(poleGeo, poleMat);
    pole.position.y = 0.84;
    pole.castShadow = true;
    fallbackGroup.add(pole);

    const cap = new THREE.Mesh(capGeo, capMat);
    cap.position.y = 1.84;
    fallbackGroup.add(cap);
    lamp.add(fallbackGroup);

    const orbMat = new THREE.MeshStandardMaterial({
      color: '#FFF7DF',
      emissive: '#FFC954',
      emissiveIntensity: 0.2,
      roughness: 0.25,
    });
    const orb = new THREE.Mesh(orbGeo, orbMat);
    orb.position.y = 1.66;
    lamp.add(orb);
    lampOrbMats.push(orbMat);

    const haloMat = new THREE.MeshBasicMaterial({
      color: '#FFD76B',
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const halo = new THREE.Mesh(haloGeo, haloMat);
    halo.position.y = 1.66;
    lamp.add(halo);
    lampHaloMats.push(haloMat);

    scene.add(lamp);

    void resourceManager.createModelInstance('prop_lamppost').then((lanternObj) => {
      if (!lamp.parent) return;
      lanternObj.rotation.y = Math.atan2(-lx, -lz);
      fallbackGroup.visible = false;
      // Tuck glowing core gently inside the real lantern glass
      orb.scale.setScalar(0.62);
      orb.position.y = 1.68;
      halo.position.y = 1.68;
      lamp.add(lanternObj);
    });

    const pt = new THREE.PointLight('#FFD372', 0, 16, 1.4);
    pt.position.set(lx, 2.2, lz);
    scene.add(pt);
    lampLights.push(pt);
  }

  let currentAtmosphere: AtmosphereId = 'day';

  const applyAtmosphere = (id: AtmosphereId) => {
    currentAtmosphere = id;
    if (id === 'day') {
      skyUniforms.uTopColor.value.set('#38AFFF');
      skyUniforms.uMidColor.value.set('#96EBFF');
      skyUniforms.uHorizonColor.value.set('#FFF4DC');
      scene.fog = new THREE.Fog('#D9F3FF', 98, 200);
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
      hillPrimaryMat.color.set('#7EE8BF');
      hillSecondaryMat.color.set('#A5E4FF');
      hillBaseMat.color.set('#B491F5');
      horizonTreeMat.color.set('#3ECF82');
      sunGroup.visible = true;
      sunGroup.position.set(42, 46, 44);
      sunCoreMat.color.set('#FFF9CF');
      sunHaloMat.color.set('#FFE38A');
      sunHaloMat.opacity = 0.24;
      starMat.opacity = 0;
      moon.visible = false;
      lampLights.forEach((l) => (l.intensity = 0));
      lampOrbMats.forEach((m) => (m.emissiveIntensity = 0.18));
      lampHaloMats.forEach((m) => (m.opacity = 0));
    } else if (id === 'sunset') {
      skyUniforms.uTopColor.value.set('#6A47BA');
      skyUniforms.uMidColor.value.set('#FF87A5');
      skyUniforms.uHorizonColor.value.set('#FFD891');
      scene.fog = new THREE.Fog('#F7B5AD', 95, 195);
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
      hillPrimaryMat.color.set('#D98BB8');
      hillSecondaryMat.color.set('#F5A990');
      hillBaseMat.color.set('#7A4DA8');
      horizonTreeMat.color.set('#9A5FB8');
      sunGroup.visible = true;
      sunGroup.position.set(-54, 18, 36);
      sunCoreMat.color.set('#FFE494');
      sunHaloMat.color.set('#FF8B6B');
      sunHaloMat.opacity = 0.34;
      starMat.opacity = 0.35;
      moon.visible = false;
      lampLights.forEach((l) => (l.intensity = 3.6));
      lampOrbMats.forEach((m) => (m.emissiveIntensity = 0.85));
      lampHaloMats.forEach((m) => (m.opacity = 0.22));
    } else {
      // Night: deep blue/violet starry sky & moon, while characters & tiles stay bright and crisp
      skyUniforms.uTopColor.value.set('#18133A');
      skyUniforms.uMidColor.value.set('#31226A');
      skyUniforms.uHorizonColor.value.set('#5A3D9E');
      scene.fog = new THREE.Fog('#302262', 95, 195);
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
      hillPrimaryMat.color.set('#3E2E7A');
      hillSecondaryMat.color.set('#4E3A94');
      hillBaseMat.color.set('#22174D');
      horizonTreeMat.color.set('#33588A');
      sunGroup.visible = false;
      starMat.opacity = 0.92;
      moon.visible = true;
      lampLights.forEach((l) => (l.intensity = 8.2));
      lampOrbMats.forEach((m) => (m.emissiveIntensity = 1.35));
      lampHaloMats.forEach((m) => (m.opacity = 0.34));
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
      if (currentAtmosphere === 'night') {
        starMat.opacity = 0.8 + Math.sin(elapsedSec * 2.1) * 0.14;
      }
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
      for (const child of horizonGroup.children) {
        const d = child.userData as { baseY: number; phase: number };
        child.position.y = d.baseY + Math.sin(elapsedSec * 0.42 + d.phase) * 0.28;
      }
    },
  };
}
