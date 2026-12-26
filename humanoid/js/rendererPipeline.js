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

    this._buildStage();
    window.addEventListener("resize", () => this._onResize());
  }

  _createToonGradient() {
    // 4-band crisp yet smooth toon shading ramp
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
