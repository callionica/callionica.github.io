import * as THREE from "three";

export class HumanoidBuilder {
  constructor(pipeline) {
    this.pipeline = pipeline;
    this.root = new THREE.Group();
    this.root.name = "HumanoidRoot";
    this.pipeline.scene.add(this.root);

    this.humanoidGroup = new THREE.Group();
    this.humanoidGroup.name = "HumanoidCharacter";
    this.root.add(this.humanoidGroup);

    this.proxyGroup = new THREE.Group();
    this.proxyGroup.name = "ProxySubstitute";
    this.proxyGroup.visible = false;
    this.root.add(this.proxyGroup);

    this.joints = {};
    this.proxyMode = "humanoid";
    this.currentParams = null;
    this.currentPose = null;
  }

  _makeOutlinedMesh(geometry, material, name) {
    const group = new THREE.Group();
    group.name = name;

    const main = new THREE.Mesh(geometry, material);
    main.castShadow = true;
    main.receiveShadow = true;
    group.add(main);

    const outline = new THREE.Mesh(geometry, this.pipeline.outlineMaterial);
    outline.name = name + "_Outline";
    group.add(outline);

    return group;
  }

  build(params, pose) {
    this.currentParams = { ...params };
    this.currentPose = pose;

    this.humanoidGroup.clear();
    this.joints = {};

    const {
      height, scale, sex, muscularity, headScale,
      shoulderWidth, hipWidth, armLength, legLength,
      skinHue, skinLightness
    } = params;

    const skinColor = `hsl(${skinHue}, ${38 + sex * 8}%, ${skinLightness}%)`;
    const shortsColor = `hsl(${215 - sex * 15}, 32%, 34%)`;
    const skinMat = this.pipeline.createToonMaterial(skinColor);
    const outfitMat = this.pipeline.createToonMaterial(shortsColor);

    // Base proportions normalized to height * scale
    const H = height * scale;
    const bulk = 0.72 + muscularity * 0.48;
    const masc = sex; // 0 = feminine, 1 = masculine

    const legH = H * 0.48 * legLength;
    const torsoH = H * 0.31;
    const neckH = H * 0.055;
    const headH = H * 0.13 * headScale;

    // Root Hips pivot
    const hips = new THREE.Group();
    hips.name = "Hips";
    hips.position.y = legH;
    this.humanoidGroup.add(hips);
    this.joints.Hips = hips;

    const pelvisW = H * 0.115 * hipWidth * (1.06 - masc * 0.12);
    const pelvisGeo = new THREE.CapsuleGeometry(pelvisW * 0.55, pelvisW * 0.45, 8, 16);
    pelvisGeo.rotateZ(Math.PI / 2);
    hips.add(this._makeOutlinedMesh(pelvisGeo, outfitMat, "PelvisMesh"));

    // Spine
    const spine = new THREE.Group();
    spine.name = "Spine";
    spine.position.y = torsoH * 0.18;
    hips.add(spine);
    this.joints.Spine = spine;

    const waistR = H * 0.072 * bulk * (0.9 + masc * 0.14);
    const abdomenGeo = new THREE.CylinderGeometry(waistR * 1.06, waistR * 0.94, torsoH * 0.46, 16);
    abdomenGeo.translate(0, torsoH * 0.2, 0);
    spine.add(this._makeOutlinedMesh(abdomenGeo, skinMat, "AbdomenMesh"));

    // Chest
    const chest = new THREE.Group();
    chest.name = "Chest";
    chest.position.y = torsoH * 0.42;
    spine.add(chest);
    this.joints.Chest = chest;

    const chestW = H * 0.12 * shoulderWidth * bulk * (0.92 + masc * 0.18);
    const chestH = torsoH * 0.52;
    const chestGeo = new THREE.CylinderGeometry(chestW, waistR * 1.05, chestH, 16);
    chestGeo.scale(1.0, 1.0, 0.65);
    chestGeo.translate(0, chestH * 0.5, 0);
    chest.add(this._makeOutlinedMesh(chestGeo, skinMat, "ChestMesh"));

    // Neck & Head
    const neck = new THREE.Group();
    neck.name = "Neck";
    neck.position.y = chestH;
    chest.add(neck);
    this.joints.Neck = neck;

    const neckR = H * 0.032 * (0.88 + bulk * 0.25);
    const neckGeo = new THREE.CylinderGeometry(neckR * 0.92, neckR, neckH, 12);
    neckGeo.translate(0, neckH * 0.5, 0);
    neck.add(this._makeOutlinedMesh(neckGeo, skinMat, "NeckMesh"));

    const head = new THREE.Group();
    head.name = "Head";
    head.position.y = neckH;
    neck.add(head);
    this.joints.Head = head;

    const headGeo = new THREE.SphereGeometry(headH * 0.52, 20, 20);
    headGeo.scale(0.84, 1.08, 0.92);
    headGeo.translate(0, headH * 0.52, 0);
    head.add(this._makeOutlinedMesh(headGeo, skinMat, "HeadMesh"));

    // Helper for mirrored arms
    const buildArm = (side) => {
      const sign = side === "Left" ? 1 : -1;
      const upperLen = H * 0.175 * armLength;
      const foreLen = H * 0.155 * armLength;
      const upperR = H * 0.034 * bulk;
      const foreR = H * 0.027 * bulk;

      const upperArm = new THREE.Group();
      upperArm.name = `${side}UpperArm`;
      upperArm.position.set(sign * (chestW + upperR * 0.4), chestH * 0.88, 0);
      chest.add(upperArm);
      this.joints[`${side}UpperArm`] = upperArm;

      const upperGeo = new THREE.CapsuleGeometry(upperR, upperLen - upperR * 1.5, 8, 14);
      upperGeo.translate(0, -upperLen * 0.5, 0);
      upperArm.add(this._makeOutlinedMesh(upperGeo, skinMat, `${side}UpperArmMesh`));

      const forearm = new THREE.Group();
      forearm.name = `${side}Forearm`;
      forearm.position.y = -upperLen;
      upperArm.add(forearm);
      this.joints[`${side}Forearm`] = forearm;

      const foreGeo = new THREE.CapsuleGeometry(foreR, foreLen - foreR * 1.5, 8, 14);
      foreGeo.translate(0, -foreLen * 0.5, 0);
      forearm.add(this._makeOutlinedMesh(foreGeo, skinMat, `${side}ForearmMesh`));

      const handGeo = new THREE.SphereGeometry(foreR * 1.15, 12, 12);
      handGeo.scale(0.7, 1.35, 1.0);
      handGeo.translate(0, -foreLen - foreR * 0.9, 0);
      forearm.add(this._makeOutlinedMesh(handGeo, skinMat, `${side}HandMesh`));
    };

    buildArm("Left");
    buildArm("Right");

    // Helper for mirrored legs
    const buildLeg = (side) => {
      const sign = side === "Left" ? 1 : -1;
      const thighLen = legH * 0.52;
      const calfLen = legH * 0.48;
      const thighR = H * 0.052 * bulk;
      const calfR = H * 0.037 * bulk;

      const thigh = new THREE.Group();
      thigh.name = `${side}Thigh`;
      thigh.position.set(sign * (pelvisW * 0.52), -H * 0.02, 0);
      hips.add(thigh);
      this.joints[`${side}Thigh`] = thigh;

      const thighGeo = new THREE.CapsuleGeometry(thighR, thighLen - thighR * 1.4, 8, 14);
      thighGeo.translate(0, -thighLen * 0.5, 0);
      thigh.add(this._makeOutlinedMesh(thighGeo, skinMat, `${side}ThighMesh`));

      const calf = new THREE.Group();
      calf.name = `${side}Calf`;
      calf.position.y = -thighLen;
      thigh.add(calf);
      this.joints[`${side}Calf`] = calf;

      const calfGeo = new THREE.CapsuleGeometry(calfR, calfLen - calfR * 1.4, 8, 14);
      calfGeo.translate(0, -calfLen * 0.5, 0);
      calf.add(this._makeOutlinedMesh(calfGeo, skinMat, `${side}CalfMesh`));

      const footGeo = new THREE.BoxGeometry(calfR * 1.8, calfR * 0.95, H * 0.13);
      footGeo.translate(0, -calfLen + calfR * 0.35, H * 0.035);
      calf.add(this._makeOutlinedMesh(footGeo, skinMat, `${side}FootMesh`));
    };

    buildLeg("Left");
    buildLeg("Right");

    if (pose) this.applyPose(pose);
    if (this.proxyMode !== "humanoid") this.setProxyMode(this.proxyMode);
  }

  applyPose(poseMap) {
    this.currentPose = poseMap;
    const degToRad = Math.PI / 180;

    for (const [boneName, angles] of Object.entries(poseMap)) {
      const joint = this.joints[boneName];
      if (!joint || !Array.isArray(angles)) continue;
      joint.rotation.set(
        angles[0] * degToRad,
        angles[1] * degToRad,
        angles[2] * degToRad
      );
    }

    // Ground the lowest point of the posed humanoid onto y = 0
    this.humanoidGroup.position.y = 0;
    this.humanoidGroup.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(this.humanoidGroup);
    if (isFinite(box.min.y)) {
      this.humanoidGroup.position.y -= box.min.y;
    }

    if (this.proxyMode !== "humanoid") {
      this.setProxyMode(this.proxyMode);
    }
  }

  setProxyMode(mode) {
    this.proxyMode = mode;
    this.proxyGroup.clear();

    if (mode === "humanoid") {
      this.humanoidGroup.visible = true;
      this.proxyGroup.visible = false;
      return;
    }

    // Measure exact bounding box of current humanoid
    this.humanoidGroup.visible = true;
    this.humanoidGroup.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(this.humanoidGroup);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);

    this.humanoidGroup.visible = false;
    this.proxyGroup.visible = true;

    let geo;
    const radius = Math.max(size.x, size.z) * 0.5;
    if (mode === "cube") {
      geo = new THREE.BoxGeometry(size.x, size.y, size.z);
    } else if (mode === "sphere") {
      geo = new THREE.SphereGeometry(0.5, 24, 24);
      geo.scale(size.x, size.y, size.z);
    } else if (mode === "cylinder") {
      geo = new THREE.CylinderGeometry(radius, radius, size.y, 24);
    }

    const proxyMat = this.pipeline.createToonMaterial(0x7aa2f7);
    const mesh = this._makeOutlinedMesh(geo, proxyMat, `Proxy_${mode}`);
    mesh.position.copy(center);
    this.proxyGroup.add(mesh);
  }
}
