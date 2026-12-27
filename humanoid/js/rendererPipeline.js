import * as THREE from "three";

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

      // Fine dermal Langer tension lines
      const langer1 = Math.sin(u * 6 + v * 3 + Math.sin(v * 2) * 0.6) * 0.35;
      const langer2 = Math.cos(u * 4 - v * 7 + Math.cos(u * 3) * 0.5) * 0.30;

      // Multi-scale cellular skin pores (strictly periodic on [0, 2π])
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

      // Pores are slightly rougher (~0.64), dermal ridges slightly smoother (~0.48)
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
  constructor(containerOrCanvas) {
    const isCanvas =
      typeof HTMLCanvasElement !== "undefined" &&
      containerOrCanvas instanceof HTMLCanvasElement;

    this.container = isCanvas ? containerOrCanvas.parentElement : containerOrCanvas;
    this.mode = "cartoon-outline";

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x131722);

    this.renderer = new THREE.WebGLRenderer({
      ...(isCanvas ? { canvas: containerOrCanvas } : {}),
      antialias: true,
      powerPreference: "high-performance"
    });
    this.domElement = this.renderer.domElement;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

    const w = (containerOrCanvas && containerOrCanvas.clientWidth) || window.innerWidth;
    const h = (containerOrCanvas && containerOrCanvas.clientHeight) || window.innerHeight;
    this.renderer.setSize(w, h, false);

    if (!isCanvas && containerOrCanvas && typeof containerOrCanvas.appendChild === "function") {
      this.renderer.domElement.style.width = "100%";
      this.renderer.domElement.style.height = "100%";
      this.renderer.domElement.style.display = "block";
      containerOrCanvas.appendChild(this.renderer.domElement);
    }

    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;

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

    this._setupLights();
    this._setupStudioFloor();
  }

  _setupLights() {
    const hemi = new THREE.HemisphereLight(0xe6eeff, 0x262b3d, 0.72);
    this.scene.add(hemi);

    this.keyLight = new THREE.DirectionalLight(0xfff6ea, 1.85);
    this.keyLight.position.set(2.4, 3.8, 3.2);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(2048, 2048);
    this.keyLight.shadow.camera.near = 0.5;
    this.keyLight.shadow.camera.far = 14;
    const d = 2.2;
    this.keyLight.shadow.camera.left = -d;
    this.keyLight.shadow.camera.right = d;
    this.keyLight.shadow.camera.top = d * 1.4;
    this.keyLight.shadow.camera.bottom = -0.4;
    this.keyLight.shadow.bias = -0.0004;
    this.keyLight.shadow.normalBias = 0.015;
    this.scene.add(this.keyLight);

    const fillLight = new THREE.DirectionalLight(0xbfd6ff, 0.65);
    fillLight.position.set(-2.6, 2.2, 2.0);
    this.scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0xdce8ff, 0.78);
    rimLight.position.set(0.0, 2.8, -3.0);
    this.scene.add(rimLight);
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

  setRenderMode(mode) {
    this.setMode(mode);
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

  resize(width, height) {
    const w = width || (this.container && this.container.clientWidth) || window.innerWidth;
    const h = height || (this.container && this.container.clientHeight) || window.innerHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
  }

  render(cameraOrScene, maybeCamera) {
    if (maybeCamera) {
      this.renderer.render(cameraOrScene, maybeCamera);
    } else if (cameraOrScene) {
      this.renderer.render(this.scene, cameraOrScene);
    }
  }
}

export { RendererPipeline as RenderPipeline };
