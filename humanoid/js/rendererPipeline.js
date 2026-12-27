import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

/**
 * Generates seamless tileable procedural skin normal & roughness DataTextures
 * (multi-octave micro-pores + fine dermal Langer lines) for Realistic PBR mode.
 */
function createProceduralSkinMaps(size = 256) {
  const height = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = (y / size) * Math.PI * 2;
    for (let x = 0; x < size; x++) {
      const u = (x / size) * Math.PI * 2;

      const langer1 = Math.sin(u * 6 + v * 3 + Math.sin(v * 2) * 0.6) * 0.35;
      const langer2 = Math.cos(u * 4 - v * 7 + Math.cos(u * 3) * 0.5) * 0.30;

      const poreA = Math.sin(u * 14) * Math.sin(v * 14);
      const poreB = Math.cos((u + v) * 11) * Math.sin((u - v) * 11);
      const poreC = Math.sin(u * 23 + 1.1) * Math.cos(v * 23 + 0.7) * 0.55;

      const rawPore = (poreA + poreB * 0.8 + poreC) / 2.35;
      const porePit =
        rawPore < 0 ? -Math.pow(-rawPore, 1.35) * 1.15 : Math.pow(rawPore, 0.9) * 0.65;

      height[y * size + x] = langer1 * 0.28 + langer2 * 0.22 + porePit * 0.75;
    }
  }

  const normalData = new Uint8Array(size * size * 4);
  const roughData = new Uint8Array(size * size * 4);
  const strength = 1.65;

  for (let y = 0; y < size; y++) {
    const yPrev = (y - 1 + size) % size;
    const yNext = (y + 1) % size;

    for (let x = 0; x < size; x++) {
      const xPrev = (x - 1 + size) % size;
      const xNext = (x + 1) % size;

      const hL = height[y * size + xPrev];
      const hR = height[y * size + xNext];
      const hD = height[yPrev * size + x];
      const hU = height[yNext * size + x];

      const dx = (hL - hR) * strength;
      const dy = (hD - hU) * strength;
      const dz = 1.0;
      const invLen = 1.0 / Math.hypot(dx, dy, dz);

      const idx = (y * size + x) * 4;
      normalData[idx] = Math.round((dx * invLen * 0.5 + 0.5) * 255);
      normalData[idx + 1] = Math.round((dy * invLen * 0.5 + 0.5) * 255);
      normalData[idx + 2] = Math.round((dz * invLen * 0.5 + 0.5) * 255);
      normalData[idx + 3] = 255;

      const hVal = THREE.MathUtils.clamp(height[y * size + x] * 0.5 + 0.5, 0, 1);
      const roughByte = Math.round(THREE.MathUtils.lerp(168, 122, hVal));
      roughData[idx] = roughByte;
      roughData[idx + 1] = roughByte;
      roughData[idx + 2] = roughByte;
      roughData[idx + 3] = 255;
    }
  }

  const normalMap = new THREE.DataTexture(normalData, size, size, THREE.RGBAFormat);
  normalMap.wrapS = THREE.RepeatWrapping;
  normalMap.wrapT = THREE.RepeatWrapping;
  normalMap.repeat.set(14, 14);
  normalMap.colorSpace = THREE.NoColorSpace;
  normalMap.magFilter = THREE.LinearFilter;
  normalMap.minFilter = THREE.LinearMipmapLinearFilter;
  normalMap.generateMipmaps = true;
  normalMap.needsUpdate = true;

  const roughnessMap = new THREE.DataTexture(roughData, size, size, THREE.RGBAFormat);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(14, 14);
  roughnessMap.colorSpace = THREE.NoColorSpace;
  roughnessMap.magFilter = THREE.LinearFilter;
  roughnessMap.minFilter = THREE.LinearMipmapLinearFilter;
  roughnessMap.generateMipmaps = true;
  roughnessMap.needsUpdate = true;

  return { normalMap, roughnessMap };
}

export class RendererPipeline {
  constructor(container) {
    this.container = container;
    this.mode = "cartoon-outline";

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x131722);

    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;

    this.camera = new THREE.PerspectiveCamera(40, w / h, 0.05, 60);
    this.camera.position.set(0, 1.15, 3.1);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: "high-performance"
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(w, h);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;

    this.renderer.domElement.style.width = "100%";
    this.renderer.domElement.style.height = "100%";
    this.renderer.domElement.style.display = "block";
    container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.target.set(0, 0.92, 0);
    this.controls.minDistance = 0.4;
    this.controls.maxDistance = 12;
    this.controls.update();

    // 4-step cel-shading gradient map
    const gradData = new Uint8Array([
      78, 78, 78, 255,
      148, 148, 148, 255,
      212, 212, 212, 255,
      255, 255, 255, 255
    ]);
    this.gradientMap = new THREE.DataTexture(gradData, 4, 1, THREE.RGBAFormat);
    this.gradientMap.minFilter = THREE.NearestFilter;
    this.gradientMap.magFilter = THREE.NearestFilter;
    this.gradientMap.needsUpdate = true;

    // Inverted-hull black ink outline material
    this.outlineMaterial = new THREE.MeshBasicMaterial({
      color: 0x0b0d13,
      side: THREE.BackSide
    });
    this.outlineMaterial.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader.replace(
        "#include <begin_vertex>",
        `
        #include <begin_vertex>
        transformed += normalize(objectNormal) * 0.0032;
        `
      );
    };

    // Procedural dermal micro-bump & roughness maps for Realistic PBR
    this.skinMaps = createProceduralSkinMaps(256);

    this._setupStudioFloor();

    window.addEventListener("resize", () => this.resize());
  }

  _setupStudioFloor() {
    const floorGeo = new THREE.CircleGeometry(4.5, 64);
    floorGeo.rotateX(-Math.PI / 2);
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0x1b2030,
      roughness: 0.88,
      metalness: 0.05
    });
    this.floor = new THREE.Mesh(floorGeo, floorMat);
    this.floor.receiveShadow = true;
    this.scene.add(this.floor);

    const grid = new THREE.GridHelper(6, 24, 0x333c56, 0x22283a);
    grid.position.y = 0.001;
    this.scene.add(grid);
  }

  setMode(mode) {
    this.mode = mode;
  }

  hasOutlines() {
    return this.mode === "cartoon-outline";
  }

  createToonMaterial(colorHexOrHsl) {
    return new THREE.MeshToonMaterial({
      color: new THREE.Color(colorHexOrHsl),
      gradientMap: this.gradientMap
    });
  }

  createPBRMaterial(colorHexOrHsl, surfaceType = "default") {
    const baseColor = new THREE.Color(colorHexOrHsl);

    if (surfaceType === "skin") {
      const sheenColor = baseColor.clone().offsetHSL(-0.025, 0.14, 0.06);
      return new THREE.MeshPhysicalMaterial({
        color: baseColor,
        roughness: 0.92,
        roughnessMap: this.skinMaps.roughnessMap,
        normalMap: this.skinMaps.normalMap,
        normalScale: new THREE.Vector2(0.28, 0.28),
        metalness: 0.0,
        sheen: 0.36,
        sheenRoughness: 0.65,
        sheenColor,
        clearcoat: 0.06,
        clearcoatRoughness: 0.55
      });
    }

    if (surfaceType === "lip") {
      return new THREE.MeshPhysicalMaterial({
        color: baseColor,
        roughness: 0.42,
        normalMap: this.skinMaps.normalMap,
        normalScale: new THREE.Vector2(0.14, 0.14),
        metalness: 0.0,
        clearcoat: 0.18,
        clearcoatRoughness: 0.38
      });
    }

    if (surfaceType === "fabric") {
      return new THREE.MeshStandardMaterial({
        color: baseColor,
        roughness: 0.84,
        metalness: 0.02
      });
    }

    if (surfaceType === "eye") {
      return new THREE.MeshPhysicalMaterial({
        color: baseColor,
        roughness: 0.12,
        metalness: 0.0,
        clearcoat: 0.85,
        clearcoatRoughness: 0.08
      });
    }

    if (surfaceType === "hair") {
      return new THREE.MeshStandardMaterial({
        color: baseColor,
        roughness: 0.68,
        metalness: 0.04
      });
    }

    return new THREE.MeshStandardMaterial({
      color: baseColor,
      roughness: 0.55,
      metalness: 0.05
    });
  }

  createSurfaceMaterial(colorHexOrHsl, surfaceType = "default") {
    if (this.mode === "wireframe") {
      return new THREE.MeshBasicMaterial({
        color: new THREE.Color(colorHexOrHsl),
        wireframe: true
      });
    }

    if (this.mode === "cartoon-outline") {
      return this.createToonMaterial(colorHexOrHsl);
    }

    return this.createPBRMaterial(colorHexOrHsl, surfaceType);
  }

  resize() {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    if (!w || !h) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  render() {
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }
}
