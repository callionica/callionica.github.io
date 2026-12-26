import * as THREE from "three";

/**
 * Generates a closed, outward-facing lofted BufferGeometry from cross-section rings.
 */
function createLoftedGeometry(rings, radialSegments = 24) {
  const positions = [];
  const uvs = [];
  const indices = [];

  const ringCount = rings.length;
  const cols = radialSegments + 1;

  for (let i = 0; i < ringCount; i++) {
    const r = rings[i];
    const v = i / (ringCount - 1);
    const ox = r.offsetX || 0;
    const oz = r.offsetZ || 0;
    const frontBulge = r.frontBulge || 0;
    const backBulge = r.backBulge || 0;

    for (let j = 0; j <= radialSegments; j++) {
      const u = j / radialSegments;
      const theta = u * Math.PI * 2;
      const cosT = Math.cos(theta); // X axis (left/right)
      const sinT = Math.sin(theta); // Z axis (+Z front, -Z back)

      let x = cosT * r.rx + ox;
      let z = sinT * r.rz + oz;

      if (sinT > 0 && frontBulge !== 0) {
        z += Math.pow(sinT, 1.6) * frontBulge;
      } else if (sinT < 0 && backBulge !== 0) {
        z -= Math.pow(-sinT, 1.6) * backBulge;
      }

      positions.push(x, r.y, z);
      uvs.push(u, v);
    }
  }

  // Outward-facing counter-clockwise winding
  for (let i = 0; i < ringCount - 1; i++) {
    for (let j = 0; j < radialSegments; j++) {
      const a = i * cols + j;
      const b = (i + 1) * cols + j;
      const c = (i + 1) * cols + (j + 1);
      const d = i * cols + (j + 1);

      indices.push(a, b, d);
      indices.push(b, c, d);
    }
  }

  // Bottom cap (facing -Y)
  const bottomCenterIdx = positions.length / 3;
  const r0 = rings[0];
  positions.push(r0.offsetX || 0, r0.y, r0.offsetZ || 0);
  uvs.push(0.5, 0);
  for (let j = 0; j < radialSegments; j++) {
    indices.push(bottomCenterIdx, j, j + 1);
  }

  // Top cap (facing +Y)
  const topCenterIdx = positions.length / 3;
  const rTop = rings[ringCount - 1];
  const topStart = (ringCount - 1) * cols;
  positions.push(rTop.offsetX || 0, rTop.y, rTop.offsetZ || 0);
  uvs.push(0.5, 1);
  for (let j = 0; j < radialSegments; j++) {
    indices.push(topCenterIdx, topStart + j + 1, topStart + j);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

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

    if (this.pipeline.hasOutlines()) {
      const outline = new THREE.Mesh(geometry, this.pipeline.outlineMaterial);
      outline.name = name + "_Outline";
      group.add(outline);
    }

    return group;
  }

  build(params, pose) {
    this.currentParams = { ...params };
    this.currentPose = pose;

    this.humanoidGroup.clear();
    this.joints = {};

    const {
      shoulderHeight, scale, headRatio, neckRatio, neckWidthRatio, legRatio, armRatio,
      sex, muscularity, shoulderWidth, hipWidth,
      eyeYRatio, eyeSeparationRatio, eyeWidthRatio, earYRatio, mouthYRatio,
      skinColor
    } = params;

    const shortsColor = `hsl(${215 - sex * 18}, 30%, 30%)`;
    const skinMat = this.pipeline.createSurfaceMaterial(skinColor || "#d99b78", "skin");
    const outfitMat = this.pipeline.createSurfaceMaterial(shortsColor, "fabric");

    // Height to Shoulder (S) independently drives Head, Neck, Legs, Torso, and Arms
    const S = (shoulderHeight ?? 1.48) * scale;
    const headH = S * headRatio;
    const neckH = S * (neckRatio ?? 0.055);
    const legH = S * legRatio;
    const armTotalLen = S * armRatio;
    const torsoH = Math.max(S * 0.08, S - legH);

    const bulk = 0.74 + muscularity * 0.46;
    const masc = sex;
    const fem = 1 - masc;

    // --- 1. HIPS / PELVIS ---
    const hips = new THREE.Group();
    hips.name = "Hips";
    hips.position.y = legH;
    this.humanoidGroup.add(hips);
    this.joints.Hips = hips;

    const pelvisH = torsoH * 0.28;
    const hipRx = S * 0.107 * hipWidth * (1.06 - masc * 0.10) * (0.92 + bulk * 0.12);
    const hipRz = S * 0.075 * (0.92 + bulk * 0.14);

    const pelvisGeo = createLoftedGeometry([
      { y: -pelvisH * 0.42, rx: hipRx * 0.62, rz: hipRz * 0.72, backBulge: hipRz * 0.15 },
      { y: -pelvisH * 0.15, rx: hipRx * 0.96, rz: hipRz * 0.96, backBulge: hipRz * (0.34 + fem * 0.12) },
      { y: pelvisH * 0.15,  rx: hipRx * 1.02, rz: hipRz * 1.00, backBulge: hipRz * (0.28 + fem * 0.10) },
      { y: pelvisH * 0.48,  rx: hipRx * 0.88, rz: hipRz * 0.90, frontBulge: hipRz * 0.06 }
    ], 28);
    hips.add(this._makeOutlinedMesh(pelvisGeo, outfitMat, "PelvisMesh"));

    // --- 2. SPINE / ABDOMEN ---
    const spine = new THREE.Group();
    spine.name = "Spine";
    spine.position.y = pelvisH * 0.42;
    hips.add(spine);
    this.joints.Spine = spine;

    const abdomenH = torsoH * 0.36;
    const waistRx = hipRx * (0.76 + masc * 0.13) * (0.90 + bulk * 0.14);
    const waistRz = hipRz * (0.82 + masc * 0.10) * (0.90 + bulk * 0.14);

    const abdomenGeo = createLoftedGeometry([
      { y: -0.01,            rx: hipRx * 0.89, rz: hipRz * 0.91 },
      { y: abdomenH * 0.45,  rx: waistRx,      rz: waistRz, frontBulge: waistRz * (0.08 + muscularity * 0.08), backBulge: -waistRz * 0.08 },
      { y: abdomenH * 0.85,  rx: waistRx * 1.08, rz: waistRz * 1.05, frontBulge: waistRz * 0.10 },
      { y: abdomenH * 1.05,  rx: waistRx * 1.14, rz: waistRz * 1.08 }
    ], 28);
    spine.add(this._makeOutlinedMesh(abdomenGeo, skinMat, "AbdomenMesh"));

    // --- 3. CHEST / RIBCAGE / SHOULDERS ---
    const chest = new THREE.Group();
    chest.name = "Chest";
    chest.position.y = abdomenH;
    spine.add(chest);
    this.joints.Chest = chest;

    const chestH = torsoH * 0.52;
    const chestRx = S * 0.119 * shoulderWidth * (0.90 + masc * 0.18) * (0.88 + bulk * 0.18);
    const chestRz = S * 0.083 * (0.90 + bulk * 0.18);
    const bustBulge = fem * S * 0.029 * (0.85 + bulk * 0.2) + masc * S * 0.015 * muscularity;

    // Neck width as a direct ratio of shoulder width (total shoulder width = 2 * chestRx, so neckR = chestRx * neckWidthRatio)
    const neckR = chestRx * (neckWidthRatio ?? 0.28);

    const chestGeo = createLoftedGeometry([
      { y: -0.01,          rx: waistRx * 1.12, rz: waistRz * 1.06 },
      { y: chestH * 0.32,  rx: chestRx * 0.94, rz: chestRz * 1.02, frontBulge: bustBulge * 0.75, backBulge: chestRz * 0.12 },
      { y: chestH * 0.62,  rx: chestRx * 1.04, rz: chestRz * 1.05, frontBulge: bustBulge, backBulge: chestRz * 0.16 },
      { y: chestH * 0.86,  rx: chestRx * 0.96, rz: chestRz * 0.86, frontBulge: chestRz * 0.10 },
      { y: chestH * 1.02,  rx: Math.max(chestRx * 0.44, neckR * 1.25), rz: Math.max(chestRz * 0.54, neckR * 1.18), offsetZ: -chestRz * 0.05 }
    ], 28);
    chest.add(this._makeOutlinedMesh(chestGeo, skinMat, "ChestMesh"));

    // --- 4. NECK (HEIGHT TO SHOULDER & SHOULDER WIDTH RATIOS) ---
    const neck = new THREE.Group();
    neck.name = "Neck";
    neck.position.set(0, chestH * 0.96, -chestRz * 0.04);
    chest.add(neck);
    this.joints.Neck = neck;

    const neckGeo = createLoftedGeometry([
      { y: -neckH * 0.15, rx: neckR * 1.24, rz: neckR * 1.18 },
      { y: neckH * 0.45,  rx: neckR * 0.98, rz: neckR * 1.00 },
      { y: neckH * 1.05,  rx: neckR * 0.94, rz: neckR * 1.02, offsetZ: neckR * 0.08 }
    ], 20);
    neck.add(this._makeOutlinedMesh(neckGeo, skinMat, "NeckMesh"));

    // --- 5. HEAD (SCULPTED CRANIUM, JAW, EYES, NOSE, MOUTH & EARS) ---
    const head = new THREE.Group();
    head.name = "Head";
    head.position.set(0, neckH * 0.95, neckR * 0.08);
    neck.add(head);
    this.joints.Head = head;

    const headRx = headH * 0.36;
    const headRz = headH * 0.43;
    const headW = headRx * 2;
    const jawTaper = 0.72 + masc * 0.14;

    const headRings = [
      { y: 0.0,           rx: headRx * 0.34 * jawTaper, rz: headRz * 0.36, offsetZ: headRz * 0.24, frontBulge: headRz * 0.14 },
      { y: headH * 0.14,  rx: headRx * 0.66 * jawTaper, rz: headRz * 0.70, offsetZ: headRz * 0.14, frontBulge: headRz * 0.12 },
      { y: headH * 0.32,  rx: headRx * 0.86,            rz: headRz * 0.90, offsetZ: headRz * 0.04, frontBulge: headRz * 0.10 },
      { y: headH * 0.54,  rx: headRx * 0.98,            rz: headRz * 1.00, offsetZ: -headRz * 0.02, frontBulge: headRz * 0.08 },
      { y: headH * 0.78,  rx: headRx * 0.95,            rz: headRz * 0.98, offsetZ: -headRz * 0.04 },
      { y: headH * 0.95,  rx: headRx * 0.64,            rz: headRz * 0.68, offsetZ: -headRz * 0.04 },
      { y: headH * 1.00,  rx: headRx * 0.15,            rz: headRz * 0.15, offsetZ: -headRz * 0.04 }
    ];

    const headGeo = createLoftedGeometry(headRings, 28);
    head.add(this._makeOutlinedMesh(headGeo, skinMat, "HeadMesh"));

    // Helper to sample approximate head contour at any vertical ratio t in [0..1]
    const sampleHeadAt = (t) => {
      const targetY = Math.max(0, Math.min(headH, t * headH));
      let rLow = headRings[0];
      let rHigh = headRings[headRings.length - 1];
      for (let i = 0; i < headRings.length - 1; i++) {
        if (targetY >= headRings[i].y && targetY <= headRings[i + 1].y) {
          rLow = headRings[i];
          rHigh = headRings[i + 1];
          break;
        }
      }
      const span = Math.max(1e-5, rHigh.y - rLow.y);
      const alpha = (targetY - rLow.y) / span;
      return {
        y: targetY,
        rx: THREE.MathUtils.lerp(rLow.rx, rHigh.rx, alpha),
        rz: THREE.MathUtils.lerp(rLow.rz, rHigh.rz, alpha),
        offsetZ: THREE.MathUtils.lerp(rLow.offsetZ || 0, rHigh.offsetZ || 0, alpha),
        frontBulge: THREE.MathUtils.lerp(rLow.frontBulge || 0, rHigh.frontBulge || 0, alpha)
      };
    };

    // Eyes (sclera + dark iris + brow)
    const eyeYPos = headH * eyeYRatio;
    const eyeHalfSep = (headW * eyeSeparationRatio) * 0.5;
    const eyeWidth = headW * eyeWidthRatio;
    const eyeHeight = eyeWidth * (0.58 + (1 - masc) * 0.08);
    const eyeSample = sampleHeadAt(eyeYRatio);

    const scleraMat = this.pipeline.createSurfaceMaterial("#f5f7fa", "eye");
    const irisMat = this.pipeline.createSurfaceMaterial("#1b222c", "eye");
    const browMat = this.pipeline.createSurfaceMaterial("#241c18", "hair");

    for (const side of ["Left", "Right"]) {
      const sign = side === "Left" ? 1 : -1;
      const ex = sign * eyeHalfSep;
      const normX = Math.min(0.92, Math.abs(ex) / Math.max(1e-4, eyeSample.rx));
      const sinT = Math.sqrt(Math.max(0.05, 1 - normX * normX));
      const ez = eyeSample.offsetZ + sinT * eyeSample.rz + Math.pow(sinT, 1.6) * eyeSample.frontBulge;
      const yawAngle = Math.atan2(ex, Math.max(1e-4, eyeSample.rz));

      const eyeGroup = new THREE.Group();
      eyeGroup.name = `${side}Eye`;
      eyeGroup.position.set(ex, eyeYPos, ez * 0.96);
      eyeGroup.rotation.y = yawAngle * 0.65;
      head.add(eyeGroup);

      const scleraGeo = new THREE.SphereGeometry(eyeWidth * 0.5, 16, 14);
      scleraGeo.scale(1.0, eyeHeight / Math.max(1e-4, eyeWidth), 0.45);
      eyeGroup.add(this._makeOutlinedMesh(scleraGeo, scleraMat, `${side}ScleraMesh`));

      const irisGeo = new THREE.SphereGeometry(eyeHeight * 0.46, 14, 12);
      irisGeo.scale(0.95, 1.0, 0.35);
      irisGeo.translate(0, 0, eyeWidth * 0.17);
      const irisMesh = new THREE.Mesh(irisGeo, irisMat);
      irisMesh.name = `${side}IrisMesh`;
      eyeGroup.add(irisMesh);

      const browGeo = new THREE.CapsuleGeometry(eyeHeight * 0.14, eyeWidth * 0.85, 4, 8);
      browGeo.rotateZ(Math.PI / 2 - sign * 0.08);
      browGeo.scale(1.0, 1.0, 0.55);
      browGeo.translate(0, eyeHeight * 0.72, eyeWidth * 0.12);
      eyeGroup.add(this._makeOutlinedMesh(browGeo, browMat, `${side}BrowMesh`));
    }

    // Nose bridge & tip
    const noseTopY = Math.max(mouthYRatio + 0.08, eyeYRatio);
    const noseBotY = mouthYRatio + (noseTopY - mouthYRatio) * 0.35;
    const noseSample = sampleHeadAt(noseBotY);
    const noseBaseZ = noseSample.offsetZ + noseSample.rz + noseSample.frontBulge;

    const noseGeo = createLoftedGeometry([
      { y: headH * noseBotY,                       rx: headRx * 0.11, rz: headRz * 0.12, frontBulge: headRz * 0.14 },
      { y: headH * (noseBotY + 0.06),              rx: headRx * 0.13, rz: headRz * 0.15, frontBulge: headRz * 0.21 },
      { y: headH * Math.min(0.85, noseTopY + 0.02), rx: headRx * 0.08, rz: headRz * 0.09, frontBulge: headRz * 0.06 }
    ], 12);
    noseGeo.translate(0, 0, noseBaseZ * 0.92);
    head.add(this._makeOutlinedMesh(noseGeo, skinMat, "NoseMesh"));

    // Mouth (upper & lower lips positioned by mouthYRatio)
    const mouthSample = sampleHeadAt(mouthYRatio);
    const mouthZ = mouthSample.offsetZ + mouthSample.rz + mouthSample.frontBulge;
    const mouthW = headW * (0.24 + (1 - masc) * 0.03);
    const lipH = headH * 0.022;
    const lipColor = new THREE.Color(skinColor || "#d99b78").offsetHSL(-0.02, 0.08, -0.14);
    const lipMat = this.pipeline.createSurfaceMaterial(lipColor, "lip");

    const mouthGroup = new THREE.Group();
    mouthGroup.name = "Mouth";
    mouthGroup.position.set(0, headH * mouthYRatio, mouthZ * 0.96);
    head.add(mouthGroup);

    const upperLipGeo = new THREE.CapsuleGeometry(lipH * 0.55, mouthW * 0.72, 6, 12);
    upperLipGeo.rotateZ(Math.PI / 2);
    upperLipGeo.scale(1.0, 0.75, 0.65);
    upperLipGeo.translate(0, lipH * 0.35, 0);
    mouthGroup.add(this._makeOutlinedMesh(upperLipGeo, lipMat, "UpperLipMesh"));

    const lowerLipGeo = new THREE.CapsuleGeometry(lipH * 0.62, mouthW * 0.62, 6, 12);
    lowerLipGeo.rotateZ(Math.PI / 2);
    lowerLipGeo.scale(1.0, 0.85, 0.72);
    lowerLipGeo.translate(0, -lipH * 0.38, -lipH * 0.12);
    mouthGroup.add(this._makeOutlinedMesh(lowerLipGeo, lipMat, "LowerLipMesh"));

    // Ears positioned vertically via earYRatio and snapped to lateral head contour
    const earRatioClamped = earYRatio ?? 0.44;
    const earSample = sampleHeadAt(earRatioClamped);
    for (const side of ["Left", "Right"]) {
      const sign = side === "Left" ? 1 : -1;
      const earGeo = new THREE.SphereGeometry(headH * 0.11, 12, 12);
      earGeo.scale(0.32, 1.0, 0.58);
      earGeo.translate(
        sign * earSample.rx * 0.96,
        headH * earRatioClamped,
        earSample.offsetZ - headRz * 0.02
      );
      head.add(this._makeOutlinedMesh(earGeo, skinMat, `${side}EarMesh`));
    }

    // --- 6. ARMS (DELTOID, BICEPS, FOREARM, HAND) ---
    const buildArm = (side) => {
      const sign = side === "Left" ? 1 : -1;
      const upperLen = armTotalLen * 0.46;
      const foreLen = armTotalLen * 0.38;
      const handLen = armTotalLen * 0.16;

      const deltR = S * 0.044 * bulk;
      const elbowR = S * 0.030 * (0.85 + bulk * 0.25);
      const wristR = S * 0.021 * (0.88 + bulk * 0.18);

      const upperArm = new THREE.Group();
      upperArm.name = `${side}UpperArm`;
      upperArm.position.set(sign * (chestRx * 0.98 + deltR * 0.35), chestH * 0.84, -chestRz * 0.04);
      chest.add(upperArm);
      this.joints[`${side}UpperArm`] = upperArm;

      const upperGeo = createLoftedGeometry([
        { y: -upperLen,        rx: elbowR * 0.96, rz: elbowR * 0.96 },
        { y: -upperLen * 0.52, rx: deltR * 0.88,  rz: deltR * 0.96, frontBulge: deltR * 0.16 * muscularity },
        { y: -upperLen * 0.18, rx: deltR * 1.06,  rz: deltR * 1.06, offsetX: sign * deltR * 0.12 },
        { y: deltR * 0.45,     rx: deltR * 0.82,  rz: deltR * 0.85, offsetX: -sign * deltR * 0.10 }
      ], 20);
      upperArm.add(this._makeOutlinedMesh(upperGeo, skinMat, `${side}UpperArmMesh`));

      const forearm = new THREE.Group();
      forearm.name = `${side}Forearm`;
      forearm.position.y = -upperLen;
      upperArm.add(forearm);
      this.joints[`${side}Forearm`] = forearm;

      const foreGeo = createLoftedGeometry([
        { y: -foreLen,        rx: wristR * 0.85, rz: wristR * 1.08 },
        { y: -foreLen * 0.45, rx: elbowR * 0.86, rz: elbowR * 0.92 },
        { y: -foreLen * 0.16, rx: elbowR * 1.02, rz: elbowR * 1.04 },
        { y: elbowR * 0.35,   rx: elbowR * 0.88, rz: elbowR * 0.88 }
      ], 20);
      forearm.add(this._makeOutlinedMesh(foreGeo, skinMat, `${side}ForearmMesh`));

      // Sculpted Hand + Thumb
      const handGeo = createLoftedGeometry([
        { y: -foreLen - handLen,        rx: wristR * 0.38, rz: wristR * 0.95, offsetZ: wristR * 0.15 },
        { y: -foreLen - handLen * 0.55, rx: wristR * 0.55, rz: wristR * 1.38, offsetZ: wristR * 0.12 },
        { y: -foreLen - handLen * 0.22, rx: wristR * 0.68, rz: wristR * 1.32 },
        { y: -foreLen + wristR * 0.15,  rx: wristR * 0.78, rz: wristR * 1.02 }
      ], 16);
      forearm.add(this._makeOutlinedMesh(handGeo, skinMat, `${side}HandMesh`));

      const thumbGeo = new THREE.CapsuleGeometry(wristR * 0.28, handLen * 0.34, 6, 10);
      thumbGeo.rotateX(0.45);
      thumbGeo.rotateZ(-sign * 0.25);
      thumbGeo.translate(-sign * wristR * 0.35, -foreLen - handLen * 0.36, wristR * 1.15);
      forearm.add(this._makeOutlinedMesh(thumbGeo, skinMat, `${side}ThumbMesh`));
    };

    buildArm("Left");
    buildArm("Right");

    // --- 7. LEGS (THIGH, KNEE, CALF, ANKLE, FOOT) ---
    const buildLeg = (side) => {
      const sign = side === "Left" ? 1 : -1;
      const thighLen = legH * 0.51;
      const calfLen = legH * 0.44;
      const footH = legH * 0.05;

      const thighTopR = S * 0.068 * bulk * (1.03 - masc * 0.05);
      const kneeR = S * 0.041 * (0.88 + bulk * 0.20);
      const calfMaxR = S * 0.050 * bulk;
      const ankleR = S * 0.028 * (0.90 + bulk * 0.14);

      const thigh = new THREE.Group();
      thigh.name = `${side}Thigh`;
      thigh.position.set(sign * (hipRx * 0.54), -pelvisH * 0.18, 0);
      hips.add(thigh);
      this.joints[`${side}Thigh`] = thigh;

      const thighGeo = createLoftedGeometry([
        { y: -thighLen,        rx: kneeR * 0.94,      rz: kneeR * 0.98 },
        { y: -thighLen * 0.78, rx: kneeR * 1.06,      rz: kneeR * 1.08, frontBulge: kneeR * 0.12 },
        { y: -thighLen * 0.42, rx: thighTopR * 0.88,  rz: thighTopR * 0.96, frontBulge: thighTopR * 0.14 * muscularity },
        { y: -thighLen * 0.12, rx: thighTopR * 1.02,  rz: thighTopR * 1.06, backBulge: thighTopR * 0.14 },
        { y: thighTopR * 0.35, rx: thighTopR * 0.86,  rz: thighTopR * 0.88 }
      ], 22);
      thigh.add(this._makeOutlinedMesh(thighGeo, skinMat, `${side}ThighMesh`));

      const calf = new THREE.Group();
      calf.name = `${side}Calf`;
      calf.position.y = -thighLen;
      thigh.add(calf);
      this.joints[`${side}Calf`] = calf;

      const calfGeo = createLoftedGeometry([
        { y: -calfLen,        rx: ankleR * 0.92, rz: ankleR * 1.02 },
        { y: -calfLen * 0.65, rx: ankleR * 1.08, rz: ankleR * 1.15, backBulge: ankleR * 0.15 },
        { y: -calfLen * 0.30, rx: calfMaxR * 0.96, rz: calfMaxR * 1.04, backBulge: calfMaxR * 0.28 },
        { y: -calfLen * 0.12, rx: kneeR * 0.96,  rz: kneeR * 1.00 },
        { y: kneeR * 0.32,    rx: kneeR * 0.88,  rz: kneeR * 0.92 }
      ], 22);
      calf.add(this._makeOutlinedMesh(calfGeo, skinMat, `${side}CalfMesh`));

      // Anatomically tapered foot
      const footLen = S * 0.173;
      const footW = ankleR * 1.65;
      const footGeo = createLoftedGeometry([
        { y: -footLen * 0.26, rx: footW * 0.68, rz: footH * 0.82, offsetZ: -footH * 0.12 },
        { y: footLen * 0.15,  rx: footW * 0.64, rz: footH * 0.65, offsetZ: -footH * 0.22 },
        { y: footLen * 0.48,  rx: footW * 0.88, rz: footH * 0.56, offsetZ: -footH * 0.34 },
        { y: footLen * 0.74,  rx: footW * 0.72, rz: footH * 0.38, offsetZ: -footH * 0.52 }
      ], 18);
      footGeo.rotateX(Math.PI / 2);
      footGeo.translate(0, -calfLen - footH * 0.25, 0);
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

    const proxyMat = this.pipeline.createSurfaceMaterial(0x7aa2f7, "default");
    const mesh = this._makeOutlinedMesh(geo, proxyMat, `Proxy_${mode}`);
    mesh.position.copy(center);
    this.proxyGroup.add(mesh);
  }
}
