import * as THREE from "three";

/**
 * Smoothly subdivides anatomical key-rings along a 3D centerline curve using Catmull-Rom
 * splines, supporting both vertical Y-lofts and curved 3D limb/shoulder sweeps.
 */
function subdivideRings(keyRings, totalSteps, enforceMonotonicY = true) {
  if (keyRings.length <= 2 || totalSteps <= keyRings.length) return keyRings;

  const safeRings = keyRings.map((r) => ({ ...r }));
  if (enforceMonotonicY) {
    for (let i = 1; i < safeRings.length; i++) {
      if (safeRings[i].y <= safeRings[i - 1].y + 1e-4) {
        safeRings[i].y = safeRings[i - 1].y + 1e-4;
      }
    }
  }

  const keys = [
    "x", "y", "z", "rx", "rz", "offsetX", "offsetZ",
    "frontBulge", "backBulge", "jawSquare", "grooveFront", "grooveBack",
    "clavicleRidge", "trapBulge", "glenoidIndent",
    "socketDepth", "socketX", "socketRx", "socketRy",
    "weights"
  ];

  const curves = {};
  for (const k of keys) {
    if (k === "weights") continue;
    curves[k] = safeRings.map((r) => r[k] ?? 0);
  }

  const sampleChannel = (vals, u) => {
    const scaled = u * (vals.length - 1);
    const i1 = Math.min(vals.length - 2, Math.floor(scaled));
    const f = scaled - i1;
    const i0 = Math.max(0, i1 - 1);
    const i2 = Math.min(vals.length - 1, i1 + 1);
    const i3 = Math.min(vals.length - 1, i1 + 2);

    const p0 = vals[i0];
    const p1 = vals[i1];
    const p2 = vals[i2];
    const p3 = vals[i3];

    const t = 0.30;
    const m1 = t * (p2 - p0);
    const m2 = t * (p3 - p1);
    const f2 = f * f;
    const f3 = f2 * f;

    return (
      (2 * f3 - 3 * f2 + 1) * p1 +
      (f3 - 2 * f2 + f) * m1 +
      (-2 * f3 + 3 * f2) * p2 +
      (f3 - f2) * m2
    );
  };

  const sampleWeights = (u) => {
    const scaled = u * (safeRings.length - 1);
    const i1 = Math.min(safeRings.length - 2, Math.floor(scaled));
    const f = scaled - i1;
    const wA = safeRings[i1].weights || [[0, 1]];
    const wB = safeRings[i1 + 1].weights || wA;

    const merged = new Map();
    for (const [bIdx, w] of wA) {
      merged.set(bIdx, (merged.get(bIdx) || 0) + w * (1 - f));
    }
    for (const [bIdx, w] of wB) {
      merged.set(bIdx, (merged.get(bIdx) || 0) + w * f);
    }

    const sorted = [...merged.entries()]
      .filter(([, w]) => w > 1e-4)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4);

    const sum = sorted.reduce((acc, [, w]) => acc + w, 0) || 1;
    return sorted.map(([bIdx, w]) => [bIdx, w / sum]);
  };

  const out = [];
  for (let s = 0; s <= totalSteps; s++) {
    const u = s / totalSteps;
    const ring = {};
    for (const k of keys) {
      if (k === "weights") {
        ring.weights = sampleWeights(u);
      } else {
        ring[k] = sampleChannel(curves[k], u);
      }
    }
    if (s === 0) {
      ring.x = safeRings[0].x ?? 0;
      ring.y = safeRings[0].y;
      ring.z = safeRings[0].z ?? 0;
    }
    if (s === totalSteps) {
      const last = safeRings[safeRings.length - 1];
      ring.x = last.x ?? 0;
      ring.y = last.y;
      ring.z = last.z ?? 0;
    }
    if (enforceMonotonicY && s > 0 && ring.y <= out[s - 1].y + 1e-5) {
      ring.y = out[s - 1].y + 1e-5;
    }
    out.push(ring);
  }
  return out;
}

/**
 * Generates a high-resolution, outward-facing lofted BufferGeometry using torsion-free
 * Parallel-Transport frames along 3D limb curves and anatomical muscle relief.
 */
function createLoftedGeometry(rings, radialSegments = 48, skinned = false, sweepAlongCurve = false) {
  const positions = [];
  const uvs = [];
  const indices = [];
  const skinIndices = [];
  const skinWeights = [];

  const ringCount = rings.length;
  const cols = radialSegments + 1;

  const pushWeights = (wList) => {
    const idx = [0, 0, 0, 0];
    const wts = [0, 0, 0, 0];
    const list = wList && wList.length ? wList : [[0, 1]];
    for (let k = 0; k < Math.min(4, list.length); k++) {
      idx[k] = list[k][0];
      wts[k] = list[k][1];
    }
    skinIndices.push(...idx);
    skinWeights.push(...wts);
  };

  const centers = rings.map(
    (r) => new THREE.Vector3((r.x ?? 0) + (r.offsetX || 0), r.y, (r.z ?? 0) + (r.offsetZ || 0))
  );
  const tangents = [];
  const normals = [];
  const binormals = [];

  for (let i = 0; i < ringCount; i++) {
    if (!sweepAlongCurve) {
      tangents.push(new THREE.Vector3(0, 1, 0));
      normals.push(new THREE.Vector3(1, 0, 0));
      binormals.push(new THREE.Vector3(0, 0, 1));
      continue;
    }

    const prev = centers[Math.max(0, i - 1)];
    const next = centers[Math.min(ringCount - 1, i + 1)];
    const T = new THREE.Vector3().subVectors(next, prev);
    if (T.lengthSq() < 1e-10) T.set(0, 1, 0);
    else T.normalize();
    tangents.push(T);

    if (i === 0) {
      const refZ = new THREE.Vector3(0, 0, 1);
      const N = new THREE.Vector3().crossVectors(T, refZ);
      if (N.lengthSq() < 1e-8) N.set(1, 0, 0);
      else N.normalize();
      const B = new THREE.Vector3().crossVectors(N, T).normalize();
      normals.push(N);
      binormals.push(B);
    } else {
      const prevT = tangents[i - 1];
      const prevN = normals[i - 1];
      const axis = new THREE.Vector3().crossVectors(prevT, T);
      let N = prevN.clone();
      if (axis.lengthSq() > 1e-10) {
        axis.normalize();
        const angle = Math.acos(THREE.MathUtils.clamp(prevT.dot(T), -1, 1));
        N.applyAxisAngle(axis, angle);
      }
      N.sub(T.clone().multiplyScalar(N.dot(T))).normalize();
      const B = new THREE.Vector3().crossVectors(N, T).normalize();
      normals.push(N);
      binormals.push(B);
    }
  }

  for (let i = 0; i < ringCount; i++) {
    const r = rings[i];
    const v = i / (ringCount - 1);
    const C = centers[i];
    const N = normals[i];
    const B = binormals[i];

    const frontBulge = r.frontBulge || 0;
    const backBulge = r.backBulge || 0;
    const jawSquare = r.jawSquare || 0;
    const grooveFront = r.grooveFront || 0;
    const grooveBack = r.grooveBack || 0;
    const clavicleRidge = r.clavicleRidge || 0;
    const trapBulge = r.trapBulge || 0;
    const glenoidIndent = r.glenoidIndent || 0;
    const socketDepth = r.socketDepth || 0;

    for (let j = 0; j <= radialSegments; j++) {
      const u = j / radialSegments;
      const theta = u * Math.PI * 2;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);

      let lx = cosT * r.rx;
      let ly = 0;
      let lz = sinT * r.rz;

      // Soft lateral glenoid/axillary seat on upper chest so deltoid meets chest tangentially
      if (glenoidIndent !== 0) {
        const latSeat = Math.pow(Math.abs(cosT), 2.4) * Math.exp(-(sinT * sinT) / 0.45);
        lx -= Math.sign(cosT) * latSeat * glenoidIndent;
      }

      if (sinT > 0 && frontBulge !== 0) {
        lz += Math.pow(sinT, 1.55) * frontBulge;
      } else if (sinT < 0 && backBulge !== 0) {
        lz -= Math.pow(-sinT, 1.55) * backBulge;
      }

      if (sinT > 0.1 && jawSquare !== 0) {
        const cornerMask = Math.pow(Math.abs(cosT), 1.4) * Math.pow(sinT, 1.2);
        lx += Math.sign(cosT) * cornerMask * r.rx * jawSquare;
        lz += cornerMask * r.rz * jawSquare * 0.45;
      }

      if (sinT > 0.25 && grooveFront !== 0) {
        const centerFactor = Math.exp(-(cosT * cosT) / 0.048) * Math.pow(sinT, 1.8);
        lz -= centerFactor * grooveFront;
      }

      if (sinT < -0.25 && grooveBack !== 0) {
        const centerFactor = Math.exp(-(cosT * cosT) / 0.05) * Math.pow(-sinT, 1.8);
        lz += centerFactor * grooveBack;
      }

      if (sinT > 0.35 && clavicleRidge !== 0) {
        const latMask = Math.sin(Math.min(1, Math.abs(cosT) * 1.15) * Math.PI);
        lz += latMask * Math.pow(sinT, 1.6) * clavicleRidge;
      }

      // Paired posterior-lateral trapezius hills rising on either side of the nuchal furrow
      if (trapBulge !== 0) {
        const pairWave = Math.sin(Math.min(1, Math.abs(cosT) * 1.18) * Math.PI);
        const postBias = sinT < 0 ? 1.35 : 0.45;
        ly += Math.pow(pairWave, 1.2) * postBias * trapBulge;
        if (sinT < 0) {
          lz -= Math.pow(pairWave, 1.3) * Math.pow(-sinT, 1.4) * trapBulge * 0.55;
        }
      }

      let px = C.x + N.x * lx + B.x * lz;
      let py = C.y + N.y * lx + B.y * lz + ly;
      let pz = C.z + N.z * lx + B.z * lz;

      if (sinT > 0.25 && socketDepth > 0 && r.socketX > 0 && r.socketRx > 0) {
        const dxL = (px - r.socketX) / r.socketRx;
        const dxR = (px + r.socketX) / r.socketRx;
        const dy = r.socketRy || 0;
        const d2L = dxL * dxL + dy * dy;
        const d2R = dxR * dxR + dy * dy;
        const recess = Math.exp(-d2L * 2.2) + Math.exp(-d2R * 2.2);
        pz -= recess * socketDepth;
      }

      positions.push(px, py, pz);
      uvs.push(u, v);
      if (skinned) pushWeights(r.weights);
    }
  }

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

  const bottomCenterIdx = positions.length / 3;
  const c0 = centers[0];
  positions.push(c0.x, c0.y, c0.z);
  uvs.push(0.5, 0);
  if (skinned) pushWeights(rings[0].weights);
  for (let j = 0; j < radialSegments; j++) {
    indices.push(bottomCenterIdx, j, j + 1);
  }

  const topCenterIdx = positions.length / 3;
  const cTop = centers[ringCount - 1];
  const topStart = (ringCount - 1) * cols;
  positions.push(cTop.x, cTop.y, cTop.z);
  uvs.push(0.5, 1);
  if (skinned) pushWeights(rings[ringCount - 1].weights);
  for (let j = 0; j < radialSegments; j++) {
    indices.push(topCenterIdx, topStart + j + 1, topStart + j);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  if (skinned) {
    geo.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(skinIndices, 4));
    geo.setAttribute("skinWeight", new THREE.Float32BufferAttribute(skinWeights, 4));
  }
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
    this.skinnedMeshes = [];
    this.pendingBinds = [];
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

  _makeOutlinedSkinnedMesh(geometry, material, bones, name) {
    const group = new THREE.Group();
    group.name = name;

    const main = new THREE.SkinnedMesh(geometry, material);
    main.castShadow = true;
    main.receiveShadow = true;
    main.frustumCulled = false;
    group.add(main);
    this.skinnedMeshes.push(main);
    this.pendingBinds.push({ mesh: main, bones });

    if (this.pipeline.hasOutlines()) {
      const outline = new THREE.SkinnedMesh(geometry, this.pipeline.outlineMaterial);
      outline.name = name + "_Outline";
      outline.frustumCulled = false;
      group.add(outline);
      this.pendingBinds.push({ mesh: outline, bones });
    }

    return group;
  }

  _finalizeSkeletonBinds() {
    this.humanoidGroup.updateMatrixWorld(true);
    for (const { mesh, bones } of this.pendingBinds) {
      const skeleton = new THREE.Skeleton(bones);
      mesh.bind(skeleton, mesh.matrixWorld);
    }
    this.pendingBinds = [];
  }
  build(params, pose) {
    this.currentParams = { ...params };
    this.currentPose = pose;

    this.humanoidGroup.clear();
    this.humanoidGroup.position.set(0, 0, 0);
    this.joints = {};
    this.skinnedMeshes = [];
    this.pendingBinds = [];

    const {
      shoulderHeight, scale, headRatio, neckRatio, neckWidthRatio, legRatio, armRatio,
      sex, muscularity, shoulderWidth, hipWidth,
      jawWidth, chinWidth,
      eyeYRatio, eyeSeparationRatio, eyeWidthRatio, earYRatio, mouthYRatio,
      skinColor
    } = params;

    const shortsColor = `hsl(${215 - sex * 18}, 30%, 30%)`;
    const skinMat = this.pipeline.createSurfaceMaterial(skinColor || "#d99b78", "skin");
    const outfitMat = this.pipeline.createSurfaceMaterial(shortsColor, "fabric");

    const S = (shoulderHeight ?? 1.48) * scale;
    const headH = S * headRatio;
    const neckH = S * (neckRatio ?? 0.055);
    const legH = S * legRatio;
    const armTotalLen = S * armRatio;
    const torsoH = Math.max(S * 0.08, S - legH);

    const bulk = 0.74 + muscularity * 0.46;
    const masc = sex;
    const fem = 1 - masc;

    const jawScale = jawWidth ?? (0.86 + masc * 0.16);
    const chinScale = chinWidth ?? (0.84 + masc * 0.20);

    // --- 1. SKELETON BONE HIERARCHY ---
    const pelvisH = torsoH * 0.28;
    const abdomenH = torsoH * 0.36;
    const chestH = torsoH * 0.50;

    const hipRx = S * 0.107 * hipWidth * (1.06 - masc * 0.10) * (0.92 + bulk * 0.12);
    const hipRz = S * 0.075 * (0.92 + bulk * 0.14);
    const waistRx = hipRx * (0.76 + masc * 0.13) * (0.90 + bulk * 0.14);
    const waistRz = hipRz * (0.82 + masc * 0.10) * (0.90 + bulk * 0.14);
    const chestRx = S * 0.119 * shoulderWidth * (0.90 + masc * 0.18) * (0.88 + bulk * 0.18);
    const chestRz = S * 0.083 * (0.90 + bulk * 0.18);
    const neckR = chestRx * (neckWidthRatio ?? 0.28);

    const neckBaseZ = -chestRz * 0.08;
    const neckTopZ = neckBaseZ + neckH * 0.22;

    const hipsBone = new THREE.Bone();
    hipsBone.name = "Hips";
    hipsBone.position.set(0, legH, 0);
    this.humanoidGroup.add(hipsBone);
    this.joints.Hips = hipsBone;

    const spineBone = new THREE.Bone();
    spineBone.name = "Spine";
    spineBone.position.set(0, pelvisH * 0.42, 0);
    hipsBone.add(spineBone);
    this.joints.Spine = spineBone;

    const chestBone = new THREE.Bone();
    chestBone.name = "Chest";
    chestBone.position.set(0, abdomenH, 0);
    spineBone.add(chestBone);
    this.joints.Chest = chestBone;

    const neckBone = new THREE.Bone();
    neckBone.name = "Neck";
    neckBone.position.set(0, chestH * 0.88, neckBaseZ);
    chestBone.add(neckBone);
    this.joints.Neck = neckBone;

    const headBone = new THREE.Bone();
    headBone.name = "Head";
    headBone.position.set(0, neckH * 0.86, neckTopZ - neckBaseZ);
    neckBone.add(headBone);
    this.joints.Head = headBone;

    const bodyBones = [hipsBone, spineBone, chestBone, neckBone, headBone];

    const yPelvisTop = pelvisH * 0.42;
    const yChestBase = yPelvisTop + abdomenH;
    const yAxilla = yChestBase + chestH * 0.54;
    const yClavicle = yChestBase + chestH * 0.82;
    const yHeadBase = yClavicle + neckH * 0.86;

    // Muscularity-driven pectoral, latissimus, and trapezius volume
    const pecBulge = fem * S * 0.029 * (0.85 + bulk * 0.2) + masc * S * 0.022 * muscularity;
    const latBulge = chestRz * (0.12 + muscularity * 0.14);
    const trapMuscleScale = Math.max(0.1, muscularity);
    const trapHeight = chestH * (0.04 + trapMuscleScale * 0.16);
    const clavProminence = chestRz * (0.075 - Math.min(0.045, trapMuscleScale * 0.03));

    const headRx = headH * 0.36;
    const headRz = headH * 0.43;
    const headW = headRx * 2;

    // --- 2. TORSO + MUSCULAR TRAPEZIUS YOKE + CERVICAL NECK COLUMN ---
    const ySkullEntry = yHeadBase + headH * 0.24;

    const torsoNeckKeyRings = [
      {
        y: -pelvisH * 0.45,
        rx: hipRx * 0.58,
        rz: hipRz * 0.68,
        backBulge: hipRz * 0.14,
        grooveBack: hipRz * 0.08,
        weights: [[0, 1.0]]
      },
      {
        y: -pelvisH * 0.16,
        rx: hipRx * 0.96,
        rz: hipRz * 0.96,
        backBulge: hipRz * (0.34 + fem * 0.12),
        grooveBack: hipRz * 0.12,
        weights: [[0, 1.0]]
      },
      {
        y: pelvisH * 0.15,
        rx: hipRx * 1.02,
        rz: hipRz * 1.00,
        backBulge: hipRz * (0.28 + fem * 0.10),
        grooveBack: hipRz * 0.10,
        weights: [[0, 0.9], [1, 0.1]]
      },
      {
        y: yPelvisTop,
        rx: hipRx * 0.88,
        rz: hipRz * 0.90,
        frontBulge: hipRz * 0.06,
        grooveFront: waistRz * 0.05,
        grooveBack: waistRz * 0.08,
        weights: [[0, 0.5], [1, 0.5]]
      },
      {
        y: yPelvisTop + abdomenH * 0.45,
        rx: waistRx,
        rz: waistRz,
        frontBulge: waistRz * (0.08 + muscularity * 0.10),
        backBulge: -waistRz * 0.07,
        grooveFront: waistRz * (0.05 + muscularity * 0.07),
        grooveBack: waistRz * (0.11 + muscularity * 0.05),
        weights: [[1, 0.88], [2, 0.12]]
      },
      {
        y: yPelvisTop + abdomenH * 0.85,
        rx: waistRx * 1.10,
        rz: waistRz * 1.05,
        frontBulge: waistRz * (0.10 + muscularity * 0.06),
        grooveFront: waistRz * (0.06 + muscularity * 0.06),
        grooveBack: waistRz * (0.11 + muscularity * 0.05),
        weights: [[1, 0.45], [2, 0.55]]
      },
      // Lower ribcage & V-taper latissimus dorsi
      {
        y: yChestBase + chestH * 0.24,
        rx: chestRx * (0.86 + trapMuscleScale * 0.04),
        rz: chestRz * 0.96,
        frontBulge: pecBulge * 0.52,
        backBulge: latBulge * 0.72,
        grooveFront: chestRz * (0.06 + muscularity * 0.06),
        grooveBack: chestRz * (0.12 + muscularity * 0.05),
        glenoidIndent: chestRx * 0.04,
        weights: [[1, 0.12], [2, 0.88]]
      },
      // Mid-chest / pectoralis major & soft glenoid seat for tangent arm attachment
      {
        y: yAxilla,
        rx: chestRx * 0.94,
        rz: chestRz * 1.00,
        frontBulge: pecBulge,
        backBulge: latBulge,
        grooveFront: chestRz * (0.09 + muscularity * 0.07),
        grooveBack: chestRz * (0.12 + muscularity * 0.05),
        glenoidIndent: chestRx * 0.11,
        weights: [[2, 1.0]]
      },
      // Clavicle & Trapezius base (tapers inward cleanly while paired trap hills rise laterally/posteriorly)
      {
        y: yClavicle,
        rx: Math.max(neckR * 1.45, chestRx * (0.64 + trapMuscleScale * 0.06)),
        rz: chestRz * (0.72 + trapMuscleScale * 0.06),
        offsetZ: neckBaseZ * 0.65,
        frontBulge: chestRz * 0.05,
        backBulge: chestRz * (0.10 + trapMuscleScale * 0.14),
        grooveFront: chestRz * 0.16,
        grooveBack: chestRz * (0.10 + trapMuscleScale * 0.05),
        clavicleRidge: clavProminence,
        trapBulge: trapHeight * 0.46,
        glenoidIndent: chestRx * 0.06,
        weights: [[2, 0.84], [3, 0.16]]
      },
      // Upper trapezius web sweeping from neck down to shoulders (scales prominently with muscularity)
      {
        y: yClavicle + neckH * 0.28,
        rx: neckR * (1.16 + trapMuscleScale * 0.34),
        rz: neckR * (1.10 + trapMuscleScale * 0.22),
        offsetZ: THREE.MathUtils.lerp(neckBaseZ, neckTopZ, 0.26),
        backBulge: neckR * trapMuscleScale * 0.28,
        grooveFront: neckR * 0.09,
        grooveBack: neckR * (0.11 + trapMuscleScale * 0.05),
        trapBulge: trapHeight * 0.32,
        weights: [[2, 0.36], [3, 0.64]]
      },
      // Mid-neck column (trapezius insertion tapers smoothly into cervical spine)
      {
        y: yClavicle + neckH * 0.60,
        rx: neckR * (1.00 + trapMuscleScale * 0.10),
        rz: neckR * (1.02 + trapMuscleScale * 0.08),
        offsetZ: THREE.MathUtils.lerp(neckBaseZ, neckTopZ, 0.62),
        grooveBack: neckR * 0.09,
        weights: [[2, 0.08], [3, 0.88], [4, 0.04]]
      },
      // Upper neck at hyoid / under-chin level
      {
        y: yHeadBase,
        rx: neckR * 0.96,
        rz: neckR * 1.00,
        offsetZ: neckTopZ,
        grooveBack: neckR * 0.06,
        weights: [[3, 0.72], [4, 0.28]]
      },
      // Neck column terminates inside posterior cranium base
      {
        y: ySkullEntry,
        rx: Math.min(neckR * 0.92, headRx * 0.68),
        rz: Math.min(neckR * 0.96, headRz * 0.62),
        offsetZ: neckTopZ - headRz * 0.06,
        weights: [[3, 0.25], [4, 0.75]]
      }
    ];

    const torsoNeckGeo = createLoftedGeometry(subdivideRings(torsoNeckKeyRings, 108), 56, true);
    hipsBone.add(
      this._makeOutlinedSkinnedMesh(torsoNeckGeo, skinMat, bodyBones, "TorsoNeckSkinnedMesh")
    );

    const shortsKeyRings = [
      { y: -pelvisH * 0.46, rx: hipRx * 0.61, rz: hipRz * 0.71, backBulge: hipRz * 0.14, grooveBack: hipRz * 0.07, weights: [[0, 1.0]] },
      { y: -pelvisH * 0.16, rx: hipRx * 0.985, rz: hipRz * 0.985, backBulge: hipRz * (0.35 + fem * 0.12), grooveBack: hipRz * 0.10, weights: [[0, 1.0]] },
      { y: pelvisH * 0.15,  rx: hipRx * 1.045, rz: hipRz * 1.025, backBulge: hipRz * (0.29 + fem * 0.10), grooveBack: hipRz * 0.09, weights: [[0, 0.9], [1, 0.1]] },
      { y: yPelvisTop + abdomenH * 0.04, rx: hipRx * 0.905, rz: hipRz * 0.925, frontBulge: hipRz * 0.06, weights: [[0, 0.5], [1, 0.5]] }
    ];
    const shortsGeo = createLoftedGeometry(subdivideRings(shortsKeyRings, 28), 48, true);
    hipsBone.add(
      this._makeOutlinedSkinnedMesh(shortsGeo, outfitMat, bodyBones, "PelvisShortsMesh")
    );

    // --- 3. CANTILEVERED HEAD & MANDIBLE SKINNED MESH ---
    const eyeYRatioClamped = eyeYRatio ?? 0.50;
    const eyeYPos = yHeadBase + headH * eyeYRatioClamped;
    const eyeHalfSep = (headW * eyeSeparationRatio) * 0.5;
    const eyeWidth = headW * eyeWidthRatio;
    const eyeHeight = eyeWidth * (0.56 + (1 - masc) * 0.08);
    const socketDepth = headRz * 0.075;

    const craniumCenterZ = neckTopZ + headRz * 0.12;
    const chinTipZ = neckTopZ + neckR + headRz * 0.42;

    const submentalCenterZ = (neckTopZ - neckR * 0.85 + chinTipZ) * 0.5;
    const submentalHalfZ = (chinTipZ - (neckTopZ - neckR * 0.85)) * 0.5;

    const headKeyRings = [
      {
        y: yHeadBase,
        rx: headRx * 0.40 * chinScale,
        rz: submentalHalfZ * 0.86,
        offsetZ: submentalCenterZ + submentalHalfZ * 0.10,
        frontBulge: headRz * 0.11,
        jawSquare: 0.18 * chinScale,
        weights: [[3, 0.25], [4, 0.75]]
      },
      {
        y: yHeadBase + headH * 0.08,
        rx: headRx * 0.64 * jawScale,
        rz: submentalHalfZ * 0.96,
        offsetZ: submentalCenterZ + submentalHalfZ * 0.04,
        frontBulge: headRz * 0.12,
        jawSquare: 0.22 * jawScale,
        weights: [[3, 0.12], [4, 0.88]]
      },
      {
        y: yHeadBase + headH * 0.20,
        rx: headRx * 0.82 * jawScale,
        rz: headRz * 0.92,
        offsetZ: THREE.MathUtils.lerp(submentalCenterZ, craniumCenterZ, 0.55),
        frontBulge: headRz * 0.10,
        backBulge: headRz * 0.08,
        jawSquare: 0.16 * jawScale,
        weights: [[3, 0.04], [4, 0.96]]
      },
      {
        y: yHeadBase + headH * 0.35,
        rx: headRx * 0.92,
        rz: headRz * 0.96,
        offsetZ: THREE.MathUtils.lerp(submentalCenterZ, craniumCenterZ, 0.85),
        frontBulge: headRz * 0.09,
        backBulge: headRz * 0.06,
        weights: [[4, 1.0]]
      },
      {
        y: yHeadBase + headH * 0.55,
        rx: headRx * 0.98,
        rz: headRz * 1.00,
        offsetZ: craniumCenterZ,
        frontBulge: headRz * 0.08,
        weights: [[4, 1.0]]
      },
      {
        y: yHeadBase + headH * 0.76,
        rx: headRx * 0.95,
        rz: headRz * 0.98,
        offsetZ: craniumCenterZ - headRz * 0.02,
        weights: [[4, 1.0]]
      },
      {
        y: yHeadBase + headH * 0.92,
        rx: headRx * 0.68,
        rz: headRz * 0.72,
        offsetZ: craniumCenterZ - headRz * 0.02,
        weights: [[4, 1.0]]
      },
      {
        y: yHeadBase + headH * 1.00,
        rx: headRx * 0.14,
        rz: headRz * 0.14,
        offsetZ: craniumCenterZ - headRz * 0.02,
        weights: [[4, 1.0]]
      }
    ];

    const headRings = subdivideRings(headKeyRings, 56).map((r) => {
      const dyNorm = (r.y - eyeYPos) / Math.max(1e-4, eyeHeight * 0.95);
      return {
        ...r,
        socketDepth,
        socketX: eyeHalfSep,
        socketRx: eyeWidth * 0.62,
        socketRy: dyNorm
      };
    });

    const headGeo = createLoftedGeometry(headRings, 64, true);
    hipsBone.add(
      this._makeOutlinedSkinnedMesh(headGeo, skinMat, bodyBones, "HeadSkinnedMesh")
    );

    // --- 4. FACIAL FEATURES ATTACHED TO HEAD BONE ---
    const sampleHeadLocalAt = (t) => {
      const worldY = yHeadBase + Math.max(0, Math.min(headH, t * headH));
      let rLow = headRings[0];
      let rHigh = headRings[headRings.length - 1];
      for (let i = 0; i < headRings.length - 1; i++) {
        if (worldY >= headRings[i].y && worldY <= headRings[i + 1].y) {
          rLow = headRings[i];
          rHigh = headRings[i + 1];
          break;
        }
      }
      const span = Math.max(1e-5, rHigh.y - rLow.y);
      const alpha = (worldY - rLow.y) / span;
      return {
        y: worldY - yHeadBase,
        rx: THREE.MathUtils.lerp(rLow.rx, rHigh.rx, alpha),
        rz: THREE.MathUtils.lerp(rLow.rz, rHigh.rz, alpha),
        offsetZ: THREE.MathUtils.lerp(rLow.offsetZ || 0, rHigh.offsetZ || 0, alpha) - neckTopZ,
        frontBulge: THREE.MathUtils.lerp(rLow.frontBulge || 0, rHigh.frontBulge || 0, alpha)
      };
    };

    const eyeLocalY = headH * eyeYRatioClamped;
    const eyeSample = sampleHeadLocalAt(eyeYRatioClamped);
    const scleraMat = this.pipeline.createSurfaceMaterial("#f5f7fa", "eye");
    const irisMat = this.pipeline.createSurfaceMaterial("#1b222c", "eye");
    const browMat = this.pipeline.createSurfaceMaterial("#241c18", "hair");

    for (const side of ["Left", "Right"]) {
      const sign = side === "Left" ? 1 : -1;
      const ex = sign * eyeHalfSep;
      const normX = Math.min(0.92, Math.abs(ex) / Math.max(1e-4, eyeSample.rx));
      const sinT = Math.sqrt(Math.max(0.05, 1 - normX * normX));
      const ez =
        eyeSample.offsetZ +
        sinT * eyeSample.rz +
        Math.pow(sinT, 1.55) * eyeSample.frontBulge -
        socketDepth * 0.52;
      const yawAngle = Math.atan2(ex, Math.max(1e-4, eyeSample.rz));

      const eyeGroup = new THREE.Group();
      eyeGroup.name = `${side}Eye`;
      eyeGroup.position.set(ex, eyeLocalY, ez);
      eyeGroup.rotation.y = yawAngle * 0.65;
      headBone.add(eyeGroup);

      const scleraGeo = new THREE.SphereGeometry(eyeWidth * 0.48, 22, 18);
      scleraGeo.scale(1.0, eyeHeight / Math.max(1e-4, eyeWidth), 0.52);
      eyeGroup.add(this._makeOutlinedMesh(scleraGeo, scleraMat, `${side}ScleraMesh`));

      const irisGeo = new THREE.SphereGeometry(eyeHeight * 0.44, 18, 16);
      irisGeo.scale(0.95, 1.0, 0.35);
      irisGeo.translate(0, 0, eyeWidth * 0.20);
      const irisMesh = new THREE.Mesh(irisGeo, irisMat);
      irisMesh.name = `${side}IrisMesh`;
      eyeGroup.add(irisMesh);

      const upperLidGeo = new THREE.TorusGeometry(eyeWidth * 0.47, eyeHeight * 0.095, 10, 22, Math.PI);
      upperLidGeo.scale(1.0, eyeHeight / Math.max(1e-4, eyeWidth), 0.65);
      upperLidGeo.translate(0, eyeHeight * 0.05, eyeWidth * 0.21);
      eyeGroup.add(this._makeOutlinedMesh(upperLidGeo, skinMat, `${side}UpperLidMesh`));

      const browGeo = new THREE.CapsuleGeometry(eyeHeight * 0.13, eyeWidth * 0.88, 6, 12);
      browGeo.rotateZ(Math.PI / 2 - sign * 0.07);
      browGeo.scale(1.0, 0.85, 0.55);
      browGeo.translate(0, eyeHeight * 0.78, eyeWidth * 0.26);
      eyeGroup.add(this._makeOutlinedMesh(browGeo, browMat, `${side}BrowMesh`));
    }

    const noseTopY = Math.max(mouthYRatio + 0.08, eyeYRatioClamped);
    const noseBotY = mouthYRatio + (noseTopY - mouthYRatio) * 0.34;
    const noseSample = sampleHeadLocalAt(noseBotY);
    const noseBaseZ = noseSample.offsetZ + noseSample.rz + noseSample.frontBulge;

    const noseKeyRings = [
      { y: headH * (noseBotY - 0.015), rx: headRx * 0.10, rz: headRz * 0.09, frontBulge: headRz * 0.08 },
      { y: headH * noseBotY,           rx: headRx * 0.15, rz: headRz * 0.14, frontBulge: headRz * 0.18 },
      { y: headH * (noseBotY + 0.05),  rx: headRx * 0.12, rz: headRz * 0.14, frontBulge: headRz * 0.22 },
      { y: headH * ((noseBotY + noseTopY) * 0.55), rx: headRx * 0.085, rz: headRz * 0.10, frontBulge: headRz * 0.12 },
      { y: headH * Math.min(0.85, noseTopY + 0.02), rx: headRx * 0.075, rz: headRz * 0.08, frontBulge: headRz * 0.05 }
    ];
    const noseGeo = createLoftedGeometry(subdivideRings(noseKeyRings, 18), 24, false);
    noseGeo.translate(0, 0, noseBaseZ * 0.93);
    headBone.add(this._makeOutlinedMesh(noseGeo, skinMat, "NoseMesh"));

    const mouthSample = sampleHeadLocalAt(mouthYRatio);
    const mouthZ = mouthSample.offsetZ + mouthSample.rz + mouthSample.frontBulge;
    const mouthW = headW * (0.24 + (1 - masc) * 0.03);
    const lipH = headH * 0.021;
    const lipColor = new THREE.Color(skinColor || "#d99b78").offsetHSL(-0.02, 0.08, -0.14);
    const lipMat = this.pipeline.createSurfaceMaterial(lipColor, "lip");

    const mouthGroup = new THREE.Group();
    mouthGroup.name = "Mouth";
    mouthGroup.position.set(0, headH * mouthYRatio, mouthZ * 0.97);
    headBone.add(mouthGroup);

    const upperLipGeo = new THREE.CapsuleGeometry(lipH * 0.54, mouthW * 0.72, 8, 16);
    upperLipGeo.rotateZ(Math.PI / 2);
    upperLipGeo.scale(1.0, 0.75, 0.65);
    upperLipGeo.translate(0, lipH * 0.34, 0);
    mouthGroup.add(this._makeOutlinedMesh(upperLipGeo, lipMat, "UpperLipMesh"));

    const lowerLipGeo = new THREE.CapsuleGeometry(lipH * 0.60, mouthW * 0.62, 8, 16);
    lowerLipGeo.rotateZ(Math.PI / 2);
    lowerLipGeo.scale(1.0, 0.85, 0.72);
    lowerLipGeo.translate(0, -lipH * 0.36, -lipH * 0.12);
    mouthGroup.add(this._makeOutlinedMesh(lowerLipGeo, lipMat, "LowerLipMesh"));

    const earRatioClamped = earYRatio ?? 0.44;
    const earSample = sampleHeadLocalAt(earRatioClamped);
    for (const side of ["Left", "Right"]) {
      const sign = side === "Left" ? 1 : -1;
      const earGeo = new THREE.SphereGeometry(headH * 0.11, 18, 18);
      earGeo.scale(0.30, 1.0, 0.58);
      earGeo.rotateY(-sign * 0.18);
      earGeo.translate(
        sign * earSample.rx * 0.95,
        headH * earRatioClamped,
        earSample.offsetZ - headRz * 0.02
      );
      headBone.add(this._makeOutlinedMesh(earGeo, skinMat, `${side}EarMesh`));
    }

    // --- 5. TANGENT-BLENDED ARM, DELTOID & MUSCULAR TRAPEZIUS SWEEP ---
    const buildArm = (side) => {
      const sign = side === "Left" ? 1 : -1;
      const upperLen = armTotalLen * 0.46;
      const foreLen = armTotalLen * 0.38;
      const handLen = armTotalLen * 0.16;

      const deltR = S * 0.043 * (0.80 + muscularity * 0.34);
      const bicepsRx = S * 0.032 * (0.82 + muscularity * 0.30);
      const bicepsRz = S * 0.036 * (0.82 + muscularity * 0.34);
      const elbowR = S * 0.027 * (0.86 + muscularity * 0.18);
      const forearmR = S * 0.031 * (0.84 + muscularity * 0.26);
      const wristRx = S * 0.017 * (0.88 + muscularity * 0.14);
      const wristRz = S * 0.023 * (0.88 + muscularity * 0.14);

      // Glenoid pivot seated cleanly inside the chest's glenoid socket so arm meets chest tangentially
      const glenoidX = sign * (chestRx * 0.72 + deltR * 0.22);
      const glenoidY = chestH * 0.73;
      const glenoidZ = neckBaseZ * 0.55;

      const upperArmBone = new THREE.Bone();
      upperArmBone.name = `${side}UpperArm`;
      upperArmBone.position.set(glenoidX, glenoidY, glenoidZ);
      chestBone.add(upperArmBone);
      this.joints[`${side}UpperArm`] = upperArmBone;

      const forearmBone = new THREE.Bone();
      forearmBone.name = `${side}Forearm`;
      forearmBone.position.set(0, -upperLen, 0);
      upperArmBone.add(forearmBone);
      this.joints[`${side}Forearm`] = forearmBone;

      const armBones = [chestBone, upperArmBone, forearmBone];

      // Trapezius peak height & medial neck anchor scale prominently with muscularity
      const trapPeakRise = deltR * (0.14 + trapMuscleScale * 0.52);
      const neckAnchorX = sign * neckR * 0.34 - glenoidX;
      const neckAnchorY = (chestH * 0.84 + neckH * (0.30 + trapMuscleScale * 0.34)) - glenoidY;
      const neckAnchorZ = (neckBaseZ * 0.90) - glenoidZ;

      const acromionX = -sign * deltR * 0.24;
      const acromionY = deltR * 0.22 + trapPeakRise * 0.35;
      const midTrapX = THREE.MathUtils.lerp(acromionX, neckAnchorX, 0.50);
      const midTrapY = THREE.MathUtils.lerp(acromionY, neckAnchorY, 0.48) + trapPeakRise * 0.42;

      const armKeyRings = [
        // 0: Styloid wrist
        { x: 0, y: -upperLen - foreLen,        z: 0, rx: wristRx, rz: wristRz, weights: [[2, 1.0]] },
        // 1: Distal forearm taper
        { x: 0, y: -upperLen - foreLen * 0.65, z: 0, rx: forearmR * 0.76, rz: forearmR * 0.84, weights: [[2, 1.0]] },
        // 2: Proximal forearm muscle belly (brachioradialis & flexors)
        { x: 0, y: -upperLen - foreLen * 0.25, z: 0, rx: forearmR * 0.98, rz: forearmR * 1.04, frontBulge: forearmR * 0.12 * muscularity, weights: [[2, 0.96], [1, 0.04]] },
        // 3..4: Elbow joint
        { x: 0, y: -upperLen - foreLen * 0.07, z: 0, rx: elbowR * 0.96, rz: elbowR * 0.98, backBulge: elbowR * 0.10, weights: [[1, 0.35], [2, 0.65]] },
        { x: 0, y: -upperLen + upperLen * 0.07, z: 0, rx: elbowR * 0.98, rz: elbowR * 1.00, backBulge: elbowR * 0.08, weights: [[1, 0.68], [2, 0.32]] },
        // 5: Mid-upper arm (biceps peak & triceps horseshoe)
        { x: 0, y: -upperLen * 0.54,           z: 0, rx: bicepsRx, rz: bicepsRz, frontBulge: bicepsRz * (0.14 + muscularity * 0.24), backBulge: bicepsRz * (0.10 + muscularity * 0.18), weights: [[1, 1.0]] },
        // 6: Deltoid tuberosity / axillary fold (flattens medially to merge tangentially with ribcage)
        { x: sign * deltR * 0.04, y: -upperLen * 0.24, z: 0, rx: deltR * 0.96, rz: deltR * 1.04, frontBulge: deltR * 0.10 * muscularity, backBulge: deltR * 0.10 * muscularity, weights: [[0, 0.20], [1, 0.80]] },
        // 7: Lateral deltoid head (smoothly curved shoulder cap)
        { x: -sign * deltR * 0.02, y: -deltR * 0.02, z: 0, rx: deltR * 1.06, rz: deltR * 1.14, backBulge: deltR * 0.08 * muscularity, weights: [[0, 0.40], [1, 0.60]] },
        // 8: Acromion & outer clavicle transition
        { x: acromionX, y: acromionY, z: neckAnchorZ * 0.35, rx: deltR * 0.92, rz: Math.max(deltR * 1.04, chestRz * 0.64), backBulge: deltR * 0.16 * muscularity, weights: [[0, 0.70], [1, 0.30]] },
        // 9: Upper trapezius muscle belly (grows prominently upward & backward with muscularity)
        { x: midTrapX, y: midTrapY, z: neckAnchorZ * 0.72, rx: deltR * (0.64 + trapMuscleScale * 0.36), rz: Math.max(deltR * 0.92, chestRz * (0.52 + trapMuscleScale * 0.16)), backBulge: deltR * (0.10 + trapMuscleScale * 0.26), weights: [[0, 0.92], [1, 0.08]] },
        // 10: Medial trapezius / mastoid-neck anchor enclosed inside the side of the neck column
        { x: neckAnchorX, y: neckAnchorY, z: neckAnchorZ, rx: neckR * 0.56, rz: neckR * 0.82, weights: [[0, 1.0]] }
      ];

      const armGeo = createLoftedGeometry(subdivideRings(armKeyRings, 84, false), 44, true, true);
      upperArmBone.add(
        this._makeOutlinedSkinnedMesh(armGeo, skinMat, armBones, `${side}ArmSkinnedMesh`)
      );

      const handGroup = new THREE.Group();
      handGroup.name = `${side}HandGroup`;
      handGroup.position.set(0, -foreLen, 0);
      forearmBone.add(handGroup);

      const palmLen = handLen * 0.54;
      const palmKeyRings = [
        { y: -palmLen,        rx: wristRx * 0.62, rz: wristRz * 1.24, offsetZ: wristRz * 0.05 },
        { y: -palmLen * 0.50, rx: wristRx * 0.78, rz: wristRz * 1.30, offsetZ: wristRz * 0.04 },
        { y: wristRz * 0.10,  rx: wristRx * 0.94, rz: wristRz * 0.98 }
      ];
      const palmGeo = createLoftedGeometry(subdivideRings(palmKeyRings, 16), 24, false);
      handGroup.add(this._makeOutlinedMesh(palmGeo, skinMat, `${side}PalmMesh`));

      const fingerSpecs = [
        { name: "Index",  zOff:  wristRz * 0.86, len: handLen * 0.44, r: wristRz * 0.19, curl: 0.18 },
        { name: "Middle", zOff:  wristRz * 0.29, len: handLen * 0.48, r: wristRz * 0.20, curl: 0.22 },
        { name: "Ring",   zOff: -wristRz * 0.29, len: handLen * 0.44, r: wristRz * 0.18, curl: 0.26 },
        { name: "Pinky",  zOff: -wristRz * 0.82, len: handLen * 0.35, r: wristRz * 0.16, curl: 0.30 }
      ];

      for (const f of fingerSpecs) {
        const fingerGroup = new THREE.Group();
        fingerGroup.name = `${side}${f.name}Finger`;
        fingerGroup.position.set(0, -palmLen * 0.94, f.zOff);
        fingerGroup.rotation.z = -sign * f.curl;
        handGroup.add(fingerGroup);

        const fGeo = createLoftedGeometry(
          subdivideRings([
            { y: -f.len,        rx: f.r * 0.65, rz: f.r * 0.65 },
            { y: -f.len * 0.52, rx: f.r * 0.88, rz: f.r * 0.88 },
            { y: f.r * 0.25,    rx: f.r * 1.05, rz: f.r * 1.05 }
          ], 12),
          14,
          false
        );
        fingerGroup.add(this._makeOutlinedMesh(fGeo, skinMat, `${side}${f.name}Mesh`));
      }

      const thumbGroup = new THREE.Group();
      thumbGroup.name = `${side}Thumb`;
      thumbGroup.position.set(-sign * wristRx * 0.32, -palmLen * 0.46, wristRz * 1.05);
      thumbGroup.rotation.set(0.46, 0, -sign * 0.26);
      handGroup.add(thumbGroup);

      const thumbLen = handLen * 0.42;
      const thumbR = wristRz * 0.23;
      const thumbGeo = createLoftedGeometry(
        subdivideRings([
          { y: -thumbLen,        rx: thumbR * 0.68, rz: thumbR * 0.68 },
          { y: -thumbLen * 0.48, rx: thumbR * 0.92, rz: thumbR * 0.92 },
          { y: thumbR * 0.3,     rx: thumbR * 1.12, rz: thumbR * 1.12 }
        ], 12),
        14,
        false
      );
      thumbGroup.add(this._makeOutlinedMesh(thumbGeo, skinMat, `${side}ThumbMesh`));
    };

    buildArm("Left");
    buildArm("Right");

    // --- 6. CONTINUOUS HIGH-RES SKINNED LEGS (THIGH -> KNEE -> CALF -> ANKLE -> FOOT) ---
    const buildLeg = (side) => {
      const sign = side === "Left" ? 1 : -1;
      const thighLen = legH * 0.51;
      const calfLen = legH * 0.44;
      const footH = legH * 0.05;

      const thighTopR = S * 0.068 * bulk * (1.03 - masc * 0.05);
      const kneeR = S * 0.041 * (0.88 + bulk * 0.20);
      const calfMaxR = S * 0.050 * bulk;
      const ankleR = S * 0.028 * (0.90 + bulk * 0.14);

      const thighBone = new THREE.Bone();
      thighBone.name = `${side}Thigh`;
      thighBone.position.set(sign * (hipRx * 0.54), -pelvisH * 0.18, 0);
      hipsBone.add(thighBone);
      this.joints[`${side}Thigh`] = thighBone;

      const calfBone = new THREE.Bone();
      calfBone.name = `${side}Calf`;
      calfBone.position.set(0, -thighLen, 0);
      thighBone.add(calfBone);
      this.joints[`${side}Calf`] = calfBone;

      const legBones = [thighBone, calfBone];
      const legKeyRings = [
        { y: -thighLen - calfLen - footH * 0.2, rx: ankleR * 0.96, rz: ankleR * 1.12, weights: [[1, 1.0]] },
        { y: -thighLen - calfLen * 0.85,        rx: ankleR * 0.92, rz: ankleR * 1.02, weights: [[1, 1.0]] },
        { y: -thighLen - calfLen * 0.58,        rx: ankleR * 1.10, rz: ankleR * 1.16, backBulge: ankleR * 0.16, weights: [[1, 1.0]] },
        { y: -thighLen - calfLen * 0.28,        rx: calfMaxR * 0.96, rz: calfMaxR * 1.05, backBulge: calfMaxR * 0.30, weights: [[1, 0.96], [0, 0.04]] },
        { y: -thighLen - calfLen * 0.08,        rx: kneeR * 0.96,  rz: kneeR * 1.00, frontBulge: kneeR * 0.10, weights: [[0, 0.35], [1, 0.65]] },
        { y: -thighLen + thighLen * 0.08,       rx: kneeR * 0.98,  rz: kneeR * 1.02, frontBulge: kneeR * 0.12, weights: [[0, 0.68], [1, 0.32]] },
        { y: -thighLen * 0.55,                  rx: thighTopR * 0.86, rz: thighTopR * 0.94, frontBulge: thighTopR * 0.14 * muscularity, weights: [[0, 1.0]] },
        { y: -thighLen * 0.16,                  rx: thighTopR * 1.02, rz: thighTopR * 1.06, backBulge: thighTopR * 0.15, weights: [[0, 1.0]] },
        { y: thighTopR * 0.42,                  rx: thighTopR * 0.84, rz: thighTopR * 0.88, weights: [[0, 1.0]] }
      ];

      const legGeo = createLoftedGeometry(subdivideRings(legKeyRings, 64), 36, true);
      thighBone.add(
        this._makeOutlinedSkinnedMesh(legGeo, skinMat, legBones, `${side}LegSkinnedMesh`)
      );

      const footLen = S * 0.173;
      const footW = ankleR * 1.65;
      const footKeyRings = [
        { y: -footLen * 0.26, rx: footW * 0.68, rz: footH * 0.82, offsetZ: footH * 0.10 },
        { y: footLen * 0.15,  rx: footW * 0.64, rz: footH * 0.65, offsetZ: footH * 0.26 },
        { y: footLen * 0.48,  rx: footW * 0.88, rz: footH * 0.56, offsetZ: footH * 0.36 },
        { y: footLen * 0.74,  rx: footW * 0.72, rz: footH * 0.38, offsetZ: footH * 0.54 }
      ];
      const footGeo = createLoftedGeometry(subdivideRings(footKeyRings, 24), 28, false);
      footGeo.rotateX(Math.PI / 2);
      footGeo.translate(0, -calfLen - footH * 0.08, 0);
      calfBone.add(this._makeOutlinedMesh(footGeo, skinMat, `${side}FootMesh`));
    };

    buildLeg("Left");
    buildLeg("Right");

    this._finalizeSkeletonBinds();

    if (pose) this.applyPose(pose);
    if (this.proxyMode !== "humanoid") this.setProxyMode(this.proxyMode);
  }

  _computePosedBounds() {
    this.humanoidGroup.updateMatrixWorld(true);
    const box = new THREE.Box3();
    const v = new THREE.Vector3();

    this.humanoidGroup.traverse((obj) => {
      if (obj.isSkinnedMesh) {
        const posAttr = obj.geometry.attributes.position;
        for (let i = 0; i < posAttr.count; i += 6) {
          v.fromBufferAttribute(posAttr, i);
          obj.applyBoneTransform(i, v);
          v.applyMatrix4(obj.matrixWorld);
          box.expandByPoint(v);
        }
      } else if (obj.isMesh && !obj.name.endsWith("_Outline")) {
        if (!obj.geometry.boundingBox) obj.geometry.computeBoundingBox();
        const meshBox = obj.geometry.boundingBox.clone().applyMatrix4(obj.matrixWorld);
        box.union(meshBox);
      }
    });

    return box;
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
    const box = this._computePosedBounds();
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
    const box = this._computePosedBounds();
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
