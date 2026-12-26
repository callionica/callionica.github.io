import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

export class RendererPipeline {
  constructor(container) {
    this.container = container;
    this.mode = "cartoon-outline";

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x1b1e26);

    this.camera = new THREE.PerspectiveCamera(
      42,
      container.clientWidth / container.clientHeight,
      0.05,
      100
    );
    this.camera.position.set(0, 1.35, 3.8);

    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.set(0, 0.95, 0);
    this.controls.enableDamping = true;
    this.controls.update();

    this.gradientMap = this._createToonGradient();
    this.outlineMaterial = this._createOutlineMaterial(0.011);
    this.studioEnvMap = this._createStudioEnvMap();

    this._buildStage();
    window.addEventListener("resize", () => this._onResize());
  }

  _createStudioEnvMap() {
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color(0x202530);

    // Soft studio softboxes for natural PBR skin and eye highlights
    const addPanel = (color, intensity, pos, scale) => {
      const geo = new THREE.PlaneGeometry(1, 1);
      const mat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(color).multiplyScalar(intensity),
        side: THREE.DoubleSide
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(...pos);
      mesh.scale.set(...scale);
      mesh.lookAt(0, 0, 0);
      envScene.add(mesh);
    };

    addPanel(0xfff4e6, 2.2, [4, 4, 4], [5, 5, 1]);
    addPanel(0xc8dcff, 1.4, [-5, 2, 3], [6, 4, 1]);
    addPanel(0xdde8ff, 1.6, [0, 5, -4], [7, 3, 1]);
    addPanel(0x3a3532, 0.8, [0, -4, 0], [10, 10, 1]);

    const rt = pmrem.fromScene(envScene, 0.04);
    pmrem.dispose();
    return rt.texture;
  }

  setMode(mode) {
    this.mode = mode;
    if (mode === "realistic-pbr") {
      this.scene.environment = this.studioEnvMap;
      this.scene.environmentIntensity = 0.65;
      this.scene.background = new THREE.Color(0x14171d);
      this.renderer.toneMappingExposure = 1.0;
    } else {
      this.scene.environment = null;
      this.scene.background = new THREE.Color(0x1b1e26);
      this.renderer.toneMappingExposure = 1.05;
    }
  }

  hasOutlines() {
    return this.mode === "cartoon-outline";
  }

  _createToonGradient() {
    const colors = new Uint8Array([
      65, 65, 75, 255,
      135, 135, 145, 255,
      210, 210, 215, 255,
      255, 255, 255, 255
    ]);
    const tex = new THREE.DataTexture(colors, 4, 1, THREE.RGBAFormat);
    tex.minFilter = THREE.NearestFilter;
    tex.magFilter = THREE.NearestFilter;
    tex.needsUpdate = true;
    return tex;
  }

  _createOutlineMaterial(thickness = 0.011) {
    const mat = new THREE.MeshBasicMaterial({
      color: 0x0d0f14,
      side: THREE.BackSide
    });
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uThickness = { value: thickness };
      shader.vertexShader =
        `uniform float uThickness;\n` +
        shader.vertexShader.replace(
          "#include <begin_vertex>",
          `#include <begin_vertex>
           transformed += normalize(normal) * uThickness;`
        );
    };
    return mat;
  }

  createToonMaterial(colorHexOrHsl) {
    return new THREE.MeshToonMaterial({
      color: new THREE.Color(colorHexOrHsl),
      gradientMap: this.gradientMap
    });
  }

  /**
   * Creates either a Cartoon Toon material or a Realistic PBR material
   * depending on the active renderer mode and surface type.
   */
  createSurfaceMaterial(colorHexOrHsl, surfaceType = "default") {
    if (this.mode === "cartoon-outline") {
      return this.createToonMaterial(colorHexOrHsl);
    }

    const baseColor = new THREE.Color(colorHexOrHsl);

    if (surfaceType === "skin") {
      const sheenTint = baseColor.clone().offsetHSL(-0.02, 0.15, 0.08);
      return new THREE.MeshPhysicalMaterial({
        color: baseColor,
        roughness: 0.56,
        metalness: 0.0,
        sheen: 0.45,
        sheenRoughness: 0.65,
        sheenColor: sheenTint,
        clearcoat: 0.08,
        clearcoatRoughness: 0.55
      });
    }

    if (surfaceType === "lip") {
      return new THREE.MeshPhysicalMaterial({
        color: baseColor,
        roughness: 0.36,
        metalness: 0.0,
        clearcoat: 0.25,
        clearcoatRoughness: 0.35
      });
    }

    if (surfaceType === "eye") {
      return new THREE.MeshPhysicalMaterial({
        color: baseColor,
        roughness: 0.08,
        metalness: 0.0,
        clearcoat: 1.0,
        clearcoatRoughness: 0.05
      });
    }

    if (surfaceType === "fabric") {
      return new THREE.MeshPhysicalMaterial({
        color: baseColor,
        roughness: 0.88,
        metalness: 0.0,
        sheen: 0.6,
        sheenRoughness: 0.85,
        sheenColor: baseColor.clone().offsetHSL(0, 0, 0.15)
      });
    }

    if (surfaceType === "hair") {
      return new THREE.MeshPhysicalMaterial({
        color: baseColor,
        roughness: 0.68,
        metalness: 0.04
      });
    }

    return new THREE.MeshStandardMaterial({
      color: baseColor,
      roughness: 0.48,
      metalness: 0.05
    });
  }

  _buildStage() {
    const floorGeo = new THREE.CircleGeometry(6, 48);
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0x252934,
      roughness: 0.85,
      metalness: 0.05
    });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    floor.name = "StageFloor";
    this.scene.add(floor);

    const grid = new THREE.GridHelper(10, 20, 0x3b4252, 0x2a2f3b);
    grid.position.y = 0.002;
    this.scene.add(grid);
  }

  _onResize() {
    if (!this.container) return;
    this.camera.aspect = this.container.clientWidth / this.container.clientHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(this.container.clientWidth, this.container.clientHeight);
  }

  render() {
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }
}
