import * as THREE from "three";

/**
 * Smoothly subdivides anatomical key-rings along a 3D centerline curve using Catmull-Rom
 * splines, supporting both vertical Y-lofts and curved 3D limb/hip/foot sweeps.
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
    "frontBulge", "backBulge", "pecSpread", "scapulaBulge", "jawSquare", "grooveFront", "grooveBack",
    "clavicleRidge", "glenoidIndent", "hipIndent", "malleolusBulge", "patellaBulge",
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

    const t = 0.25;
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
function createLoftedGeometry(rings, radialSegments = 48, skinned = false, sweepAlongCurve = false, customRefUp = null) {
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
      const refDir = customRefUp ? customRefUp.clone().normalize() : new THREE.Vector3(0, 0, 1);
      const N = new THREE.Vector3().crossVectors(T, refDir);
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
    const pecSpread = r.pecSpread || 0;
    const scapulaBulge = r.scapulaBulge || 0;
    const jawSquare = r.jawSquare || 0;
    const grooveFront = r.grooveFront || 0;
    const grooveBack = r.grooveBack || 0;
    const clavicleRidge = r.clavicleRidge || 0;
    const glenoidIndent = r.glenoidIndent || 0;
    const hipIndent = r.hipIndent || 0;
    const malleolusBulge = r.malleolusBulge || 0;
    const patellaBulge = r.patellaBulge || 0;
    const socketDepth = r.socketDepth || 0;

    for (let j = 0; j <= radialSegments; j++) {
      const u = j / radialSegments;
      const theta = u * Math.PI * 2;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);

      let lx = cosT * r.rx;
      let lz = sinT * r.rz;

      if (glenoidIndent !== 0) {
        const latSeat = Math.pow(Math.abs(cosT), 2.8) * Math.exp(-(sinT * sinT) / 0.36);
        lx -= Math.sign(cosT) * latSeat * glenoidIndent;
      }

      if (hipIndent !== 0) {
        const hipSeat = Math.pow(Math.abs(cosT), 2.2) * Math.exp(-(sinT * sinT) / 0.55);
        lx -= Math.sign(cosT) * hipSeat * hipIndent;
      }

      if (malleolusBulge !== 0) {
        const sideKnob = Math.pow(Math.abs(cosT), 2.6) * Math.exp(-(sinT * sinT) / 0.35);
        lx += Math.sign(cosT) * sideKnob * malleolusBulge;
      }

      if (sinT > 0.35 && patellaBulge !== 0) {
        const capMask = Math.exp(-(cosT * cosT) / 0.16) * Math.pow(sinT, 2.0);
        lz += capMask * patellaBulge;
      }

      if (sinT > 0 && frontBulge !== 0) {
        lz += Math.pow(sinT, 1.55) * frontBulge;
      } else if (sinT < 0 && backBulge !== 0) {
        lz -= Math.pow(-sinT, 1.55) * backBulge;
      }

      if (sinT > 0.1 && pecSpread !== 0) {
        const pecLobe = Math.sin(Math.min(1, Math.abs(cosT) * 1.12) * Math.PI);
        lz += pecLobe * Math.pow(sinT, 1.25) * pecSpread;
      }

      if (sinT < -0.15 && scapulaBulge !== 0) {
        const scapWave = Math.sin(Math.min(1, Math.abs(cosT) * 1.18) * Math.PI);
        lz -= Math.pow(scapWave, 1.25) * Math.pow(-sinT, 1.45) * scapulaBulge;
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

      let px = C.x + N.x * lx + B.x * lz;
      let py = C.y + N.y * lx + B.y * lz;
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

/**
 * Dikko Edge-Loop Head Generator:
 * Builds a high-density quad sphere projected onto anatomical facial edge loops:
 * - Concentric orbital (raccoon-mask) loops around left & right eye sockets
 * - Concentric oral/muzzle loop around the mouth and nasolabial fold
 * - Zygomatic cheekbone & jawline edge-loop contour
 * - Extruded cranium dome and submental/chin wedge
 */
function createDikkoLoopHeadGeometry({
  yHeadBase, headH, headRx, headRz,
  craniumCenterZ, chinTipZ, submentalCenterZ, submentalHalfZ,
  eyeYPos, eyeHalfSep, eyeWidth, eyeHeight, socketDepth,
  mouthYPos, mouthW, jawScale, chinScale
}) {
  const segU = 72;
  const segV = 56;
  const positions = [];
  const uvs = [];
  const indices = [];
  const skinIndices = [];
  const skinWeights = [];

  const yCenter = yHeadBase + headH * 0.52;
  const ry = headH * 0.50;

  for (let iv = 0; iv <= segV; iv++) {
    const v = iv / segV;
    const phi = v * Math.PI; // 0 = crown (+Y), PI = chin/submental (-Y)
    const sinPhi = Math.sin(phi);
    const cosPhi = Math.cos(phi);

    // Normalized height from chin (0) to crown (1)
    const hNorm = (cosPhi + 1) * 0.5;
    const py = yCenter + cosPhi * ry;

    // Jaw, cheek, and cranium width profile shaped by Dikko's jawline & zygomatic loops
    let widthScale = 1.0;
    if (hNorm < 0.22) {
      const t = hNorm / 0.22;
      widthScale = THREE.MathUtils.lerp(0.36 * chinScale, 0.72 * jawScale, Math.pow(t, 0.75));
    } else if (hNorm < 0.45) {
      const t = (hNorm - 0.22) / 0.23;
      widthScale = THREE.MathUtils.lerp(0.72 * jawScale, 0.96, t);
    } else if (hNorm < 0.78) {
      widthScale = 0.96 + Math.sin(((hNorm - 0.45) / 0.33) * Math.PI) * 0.04;
    } else {
      const t = (hNorm - 0.78) / 0.22;
      widthScale = THREE.MathUtils.lerp(0.96, 0.20, t * t);
    }

    // Sagittal center & depth transitions smoothly from submental jaw wedge to cranium dome
    const jawBlend = THREE.MathUtils.smoothstep(hNorm, 0.04, 0.44);
    const centerZ = THREE.MathUtils.lerp(submentalCenterZ + submentalHalfZ * 0.08, craniumCenterZ, jawBlend);
    const depthZ = THREE.MathUtils.lerp(submentalHalfZ * 0.90, headRz, jawBlend);

    // Skin weights: upper neck influence at submental base, 100% Head bone above jaw
    const neckW = hNorm < 0.18 ? (1 - hNorm / 0.18) * 0.22 : 0.0;
    const headWgt = 1.0 - neckW;

    for (let iu = 0; iu <= segU; iu++) {
      const u = iu / segU;
      const theta = u * Math.PI * 2; // theta = PI/2 is +Z (face front), -PI/2 is -Z (occiput)
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);

      let px = cosT * sinPhi * headRx * widthScale;
      let pz = centerZ + sinT * sinPhi * depthZ;

      // Facial mask edge-loop sculpting on anterior hemisphere (sinT > 0)
      if (sinT > 0.05) {
        const frontMask = Math.pow(sinT, 1.35);

        // 1. Chin & mandibular border prominence
        const chinDistY = (py - (yHeadBase + headH * 0.07)) / (headH * 0.09);
        const chinDistX = px / Math.max(1e-4, headRx * 0.34 * chinScale);
        const chinField = Math.exp(-(chinDistX * chinDistX + chinDistY * chinDistY) * 1.4);
        pz += chinField * headRz * 0.14 * frontMask;

        // 2. Concentric Oral / Muzzle Loop (upper & lower orbicularis oris cylinder)
        const mouthDy = (py - mouthYPos) / Math.max(1e-4, headH * 0.075);
        const mouthDx = px / Math.max(1e-4, mouthW * 0.72);
        const muzzleR2 = mouthDx * mouthDx + mouthDy * mouthDy;
        const muzzleLoop = Math.exp(-muzzleR2 * 1.35);
        pz += muzzleLoop * headRz * 0.12 * frontMask;

        // 3. Concentric Orbital Loops (left & right raccoon-mask eye socket recesses + brow ridge)
        const dyEye = (py - eyeYPos) / Math.max(1e-4, eyeHeight * 1.05);
        const dxEyeL = (px - eyeHalfSep) / Math.max(1e-4, eyeWidth * 0.68);
        const dxEyeR = (px + eyeHalfSep) / Math.max(1e-4, eyeWidth * 0.68);
        const d2L = dxEyeL * dxEyeL + dyEye * dyEye;
        const d2R = dxEyeR * dxEyeR + dyEye * dyEye;

        const socketRecess = Math.exp(-d2L * 2.1) + Math.exp(-d2R * 2.1);
        pz -= socketRecess * socketDepth * 1.15 * frontMask;

        // Supraorbital brow ridge & orbital rim ring surrounding the eye sockets
        const rimRingL = Math.exp(-Math.pow(Math.sqrt(d2L) - 1.15, 2) * 3.2);
        const rimRingR = Math.exp(-Math.pow(Math.sqrt(d2R) - 1.15, 2) * 3.2);
        const browBoost = dyEye > 0 ? 1.35 : 0.65;
        pz += (rimRingL + rimRingR) * headRz * 0.042 * browBoost * frontMask;

        // 4. Zygomatic Cheekbone Loop (wraps from outer orbital rim down to jaw corner)
        const cheekDy = (py - (eyeYPos - headH * 0.10)) / (headH * 0.11);
        const cheekDx = (Math.abs(px) - eyeHalfSep * 1.32) / Math.max(1e-4, headRx * 0.28);
        const cheekField = Math.exp(-(cheekDx * cheekDx + cheekDy * cheekDy) * 1.6);
        px += Math.sign(px) * cheekField * headRx * 0.055 * frontMask;
        pz += cheekField * headRz * 0.048 * frontMask;

        // 5. Glabella & Nasal Bridge Root transition between the orbital loops
        const noseRootDy = (py - (eyeYPos - headH * 0.03)) / (headH * 0.08);
        const noseRootDx = px / Math.max(1e-4, eyeHalfSep * 0.42);
        const noseRootField = Math.exp(-(noseRootDx * noseRootDx + noseRootDy * noseRootDy) * 1.8);
        pz += noseRootField * headRz * 0.055 * frontMask;
      } else {
        // Occipital skull fullness on posterior hemisphere
        const occiputMask = Math.pow(-sinT, 1.4) * Math.sin(phi);
        pz -= occiputMask * headRz * 0.06;
      }

      positions.push(px, py, pz);
      uvs.push(u, 1 - v);
      skinIndices.push(3, 4, 0, 0);
      skinWeights.push(neckW, headWgt, 0, 0);
    }
  }

  const cols = segU + 1;
  for (let iv = 0; iv < segV; iv++) {
    for (let iu = 0; iu < segU; iu++) {
      const a = iv * cols + iu;
      const b = (iv + 1) * cols + iu;
      const c = (iv + 1) * cols + (iu + 1);
      const d = iv * cols + (iu + 1);

      indices.push(a, b, d);
      indices.push(b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(skinIndices, 4));
  geo.setAttribute("skinWeight", new THREE.Float32BufferAttribute(skinWeights, 4));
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
      shoulderHeight, scale, headMethod, headRatio, neckRatio, neckWidthRatio, legRatio, kneeRatio, armRatio,
      sex, muscularity, shoulderWidth, hipWidth,
      jawWidth, chinWidth,
      palmWidth, palmHeight, fingerLength,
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
    const palmWidthScale = palmWidth ?? (0.92 + masc * 0.12);
    const palmHeightScale = palmHeight ?? 1.0;
    const fingerLengthScale = fingerLength ?? 1.0;

    // --- 1. SKELETON BONE HIERARCHY ---
    const pelvisH = torsoH * 0.28;
    const abdomenH = torsoH * 0.36;
    const chestH = torsoH * 0.50;

    const hipRx = S * 0.107 * hipWidth * (1.06 - masc * 0.10) * (0.92 + bulk * 0.12);
    const hipRz = S * 0.075 * (0.92 + bulk * 0.14);
    const chestRx = S * 0.119 * shoulderWidth * (0.90 + masc * 0.18) * (0.88 + bulk * 0.18);
    const chestRz = S * 0.083 * (0.90 + bulk * 0.18);
    const shoulderTaperFactor = 0.82 + Math.min(1.6, shoulderWidth) * 0.18;
    const waistRx = hipRx * (0.76 + masc * 0.13) * (0.90 + bulk * 0.14) * shoulderTaperFactor;
    const waistRz = hipRz * (0.82 + masc * 0.10) * (0.90 + bulk * 0.14) * (0.90 + Math.min(1.6, shoulderWidth) * 0.10);
    const diaphragmRx = THREE.MathUtils.lerp(waistRx, chestRx * 0.84, 0.56);
    const diaphragmRz = THREE.MathUtils.lerp(waistRz, chestRz * 0.92, 0.56);

    // Constrain lateral neck radius (neckRx) and sagittal depth (neckRz) to stay strictly inside upper chest envelope
    const rawNeckR = chestRx * (neckWidthRatio ?? 0.28);
    const maxNeckRx = chestRx * 0.54;
    const maxNeckRz = chestRz * 0.68;
    const neckRx = Math.min(rawNeckR, maxNeckRx);
    const neckRz = Math.min(rawNeckR * 0.94, maxNeckRz);

    // Clamp forward cervical lean so the front and back of the neck never protrude past the chest wall
    const neckBaseZ = -chestRz * 0.10;
    const rawNeckTopZ = neckBaseZ + neckH * 0.20;
    const frontChestLimitZ = chestRz * 0.86;
    const backChestLimitZ = -chestRz * 0.90;
    const neckTopZ = THREE.MathUtils.clamp(
      rawNeckTopZ,
      backChestLimitZ + neckRz * 1.05,
      frontChestLimitZ - neckRz * 1.05
    );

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
    const yAxilla = yChestBase + chestH * 0.50;
    const yClavicle = yChestBase + chestH * 0.80;
    const yHeadBase = yClavicle + neckH * 0.86;

    // Muscularity-scaled pectoral, latissimus, and mid-thorax scapular relief
    const muscNorm = THREE.MathUtils.clamp((muscularity - 0.1) / 1.4, 0, 1);
    const pecBulge = fem * S * 0.028 * (0.85 + bulk * 0.18) + masc * S * 0.024 * muscNorm;
    const pecLateralSweep = chestRz * (0.04 + muscNorm * 0.16);
    const latBulge = chestRz * (0.04 + muscNorm * 0.18);
    const scapulaRelief = chestRz * (0.015 + Math.pow(muscNorm, 1.15) * 0.14);
    const clavProminence = chestRz * (0.02 + muscNorm * 0.045);

    const headRx = headH * 0.36;
    const headRz = headH * 0.43;
    const headW = headRx * 2;

    // --- 2. UNIFIED TORSO + DIAGONAL SHOULDER-TO-NECK SLOPE + MID-THORAX SCAPULAE ---
    const ySkullEntry = yHeadBase + headH * 0.24;
    const yUpperChest = THREE.MathUtils.lerp(yAxilla, yClavicle, 0.52);

    const acromionRx = THREE.MathUtils.lerp(chestRx * 0.94, neckRx * (1.28 + muscNorm * 0.26), 0.58);
    const lowTrapRx = THREE.MathUtils.lerp(acromionRx, neckRx * (1.08 + muscNorm * 0.16), 0.55);
    const midNeckRx = THREE.MathUtils.lerp(lowTrapRx, neckRx * 0.98, 0.72);

    const torsoNeckKeyRings = [
      {
        y: -pelvisH * 0.48,
        rx: hipRx * 0.52,
        rz: hipRz * 0.62,
        backBulge: hipRz * 0.12,
        grooveBack: hipRz * 0.08,
        hipIndent: hipRx * 0.05,
        weights: [[0, 1.0]]
      },
      {
        y: -pelvisH * 0.18,
        rx: hipRx * 0.94,
        rz: hipRz * 0.95,
        backBulge: hipRz * (0.34 + fem * 0.12),
        grooveBack: hipRz * 0.12,
        hipIndent: hipRx * 0.09,
        weights: [[0, 1.0]]
      },
      {
        y: pelvisH * 0.15,
        rx: hipRx * 1.02,
        rz: hipRz * 1.00,
        backBulge: hipRz * (0.28 + fem * 0.10),
        grooveBack: hipRz * 0.10,
        hipIndent: hipRx * 0.05,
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
        frontBulge: waistRz * (0.06 + muscNorm * 0.12),
        backBulge: -waistRz * 0.06,
        grooveFront: waistRz * (0.04 + muscNorm * 0.08),
        grooveBack: waistRz * (0.08 + muscNorm * 0.08),
        weights: [[1, 0.88], [2, 0.12]]
      },
      {
        y: yPelvisTop + abdomenH * 0.85,
        rx: diaphragmRx,
        rz: diaphragmRz,
        frontBulge: diaphragmRz * (0.06 + muscNorm * 0.08),
        grooveFront: diaphragmRz * (0.05 + muscNorm * 0.07),
        grooveBack: diaphragmRz * (0.08 + muscNorm * 0.08),
        weights: [[1, 0.45], [2, 0.55]]
      },
      {
        y: yChestBase + chestH * 0.22,
        rx: chestRx * (0.87 + muscNorm * 0.04),
        rz: chestRz * 0.95,
        frontBulge: pecBulge * 0.52,
        backBulge: latBulge * 0.68,
        pecSpread: pecLateralSweep * 0.58,
        scapulaBulge: scapulaRelief * 0.42,
        grooveFront: chestRz * (0.05 + muscNorm * 0.07),
        grooveBack: chestRz * (0.08 + muscNorm * 0.08),
        glenoidIndent: chestRx * 0.03,
        weights: [[1, 0.12], [2, 0.88]]
      },
      {
        y: yAxilla,
        rx: chestRx * 0.95,
        rz: chestRz * 0.98,
        offsetZ: neckBaseZ * 0.14,
        frontBulge: pecBulge,
        backBulge: latBulge * 0.82,
        pecSpread: pecLateralSweep,
        scapulaBulge: scapulaRelief,
        grooveFront: chestRz * (0.07 + muscNorm * 0.08),
        grooveBack: chestRz * (0.08 + muscNorm * 0.09),
        glenoidIndent: chestRx * 0.09,
        weights: [[2, 1.0]]
      },
      {
        y: yUpperChest,
        rx: chestRx * 0.80,
        rz: chestRz * 0.82,
        offsetZ: neckBaseZ * 0.42,
        frontBulge: pecBulge * 0.42,
        backBulge: latBulge * 0.36,
        pecSpread: pecLateralSweep * 0.38,
        scapulaBulge: scapulaRelief * 0.32,
        grooveFront: chestRz * (0.08 + muscNorm * 0.05),
        grooveBack: chestRz * (0.07 + muscNorm * 0.06),
        glenoidIndent: chestRx * 0.05,
        weights: [[2, 0.92], [3, 0.08]]
      },
      {
        y: yClavicle,
        rx: acromionRx,
        rz: THREE.MathUtils.lerp(chestRz * 0.68, neckRz * 1.12, 0.42),
        offsetZ: neckBaseZ * 0.74,
        frontBulge: chestRz * (0.02 + muscNorm * 0.03),
        backBulge: chestRz * (0.03 + muscNorm * 0.09),
        grooveFront: chestRz * (0.09 + muscNorm * 0.05),
        grooveBack: chestRz * (0.06 + muscNorm * 0.06),
        clavicleRidge: clavProminence,
        weights: [[2, 0.76], [3, 0.24]]
      },
      {
        y: yClavicle + neckH * 0.24,
        rx: lowTrapRx,
        rz: Math.min(chestRz * 0.70, neckRz * (1.04 + muscNorm * 0.14)),
        offsetZ: THREE.MathUtils.lerp(neckBaseZ * 0.82, neckTopZ, 0.26),
        backBulge: neckRz * muscNorm * 0.14,
        grooveFront: neckRz * 0.06,
        grooveBack: neckRz * (0.06 + muscNorm * 0.05),
        weights: [[2, 0.36], [3, 0.64]]
      },
      {
        y: yClavicle + neckH * 0.56,
        rx: midNeckRx,
        rz: Math.min(chestRz * 0.68, neckRz * (1.00 + muscNorm * 0.05)),
        offsetZ: THREE.MathUtils.lerp(neckBaseZ, neckTopZ, 0.62),
        grooveBack: neckRz * 0.06,
        weights: [[2, 0.08], [3, 0.88], [4, 0.04]]
      },
      {
        y: yHeadBase,
        rx: neckRx * 0.96,
        rz: neckRz * 0.98,
        offsetZ: neckTopZ,
        grooveBack: neckRz * 0.05,
        weights: [[3, 0.72], [4, 0.28]]
      },
      {
        y: ySkullEntry,
        rx: Math.min(neckRx * 0.92, headRx * 0.68),
        rz: Math.min(neckRz * 0.96, headRz * 0.62),
        offsetZ: neckTopZ - headRz * 0.06,
        weights: [[3, 0.25], [4, 0.75]]
      }
    ];

    const torsoNeckGeo = createLoftedGeometry(subdivideRings(torsoNeckKeyRings, 112), 56, true);
    hipsBone.add(
      this._makeOutlinedSkinnedMesh(torsoNeckGeo, skinMat, bodyBones, "TorsoNeckSkinnedMesh")
    );

    const shortsKeyRings = [
      { y: -pelvisH * 0.46, rx: hipRx * 0.58, rz: hipRz * 0.68, backBulge: hipRz * 0.13, grooveBack: hipRz * 0.07, weights: [[0, 1.0]] },
      { y: -pelvisH * 0.16, rx: hipRx * 0.975, rz: hipRz * 0.985, backBulge: hipRz * (0.35 + fem * 0.12), grooveBack: hipRz * 0.10, weights: [[0, 1.0]] },
      { y: pelvisH * 0.15,  rx: hipRx * 1.045, rz: hipRz * 1.025, backBulge: hipRz * (0.29 + fem * 0.10), grooveBack: hipRz * 0.09, weights: [[0, 0.9], [1, 0.1]] },
      { y: yPelvisTop + abdomenH * 0.04, rx: hipRx * 0.905, rz: hipRz * 0.925, frontBulge: hipRz * 0.06, weights: [[0, 0.5], [1, 0.5]] }
    ];
    const shortsGeo = createLoftedGeometry(subdivideRings(shortsKeyRings, 28), 48, true);
    hipsBone.add(
      this._makeOutlinedSkinnedMesh(shortsGeo, outfitMat, bodyBones, "PelvisShortsMesh")
    );

    // --- 3. HEAD SKINNED MESH (LOFTED RING METHOD OR DIKKO EDGE-LOOP METHOD) ---
    const eyeYRatioClamped = eyeYRatio ?? 0.50;
    const eyeYPos = yHeadBase + headH * eyeYRatioClamped;
    const eyeHalfSep = (headW * eyeSeparationRatio) * 0.5;
    const eyeWidth = headW * eyeWidthRatio;
    const eyeHeight = eyeWidth * (0.56 + (1 - masc) * 0.08);
    const socketDepth = headRz * 0.075;

    const craniumCenterZ = neckTopZ + headRz * 0.12;
    const chinTipZ = neckTopZ + neckRz + headRz * 0.42;

    const submentalCenterZ = (neckTopZ - neckRz * 0.85 + chinTipZ) * 0.5;
    const submentalHalfZ = (chinTipZ - (neckTopZ - neckRz * 0.85)) * 0.5;

    const mouthYPos = yHeadBase + headH * mouthYRatio;
    const mouthW = headW * (0.24 + (1 - masc) * 0.03);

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

    const headGeo =
      headMethod === "dikko-loops"
        ? createDikkoLoopHeadGeometry({
            yHeadBase, headH, headRx, headRz,
            craniumCenterZ, chinTipZ, submentalCenterZ, submentalHalfZ,
            eyeYPos, eyeHalfSep, eyeWidth, eyeHeight, socketDepth,
            mouthYPos, mouthW, jawScale, chinScale
          })
        : createLoftedGeometry(headRings, 64, true);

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

    // --- 5. DELTOID BALL-AND-SOCKET ARM, DISTINCT WRIST & FULL-SCALE HANDS ---
    const buildArm = (side) => {
      const sign = side === "Left" ? 1 : -1;
      const upperLen = armTotalLen * 0.45;
      const foreLen = armTotalLen * 0.37;
      const baseHandLen = armTotalLen * 0.235;

      const deltR = S * 0.043 * (0.80 + muscularity * 0.34);
      const bicepsRx = S * 0.032 * (0.82 + muscularity * 0.30);
      const bicepsRz = S * 0.036 * (0.82 + muscularity * 0.34);
      const elbowR = S * 0.027 * (0.86 + muscularity * 0.18);
      const forearmR = S * 0.032 * (0.84 + muscularity * 0.26);

      const wristRx = S * 0.0155 * (0.88 + muscularity * 0.12);
      const wristRz = S * 0.0215 * (0.88 + muscularity * 0.12);

      const glenoidX = sign * (chestRx * 0.78 + deltR * 0.16);
      const glenoidY = chestH * 0.72;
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

      const palmLen = baseHandLen * 0.52 * palmHeightScale;
      const palmRx = wristRx * (0.78 + palmWidthScale * 0.22);
      const palmRz = wristRz * 1.66 * palmWidthScale;

      const armKeyRings = [
        { y: -upperLen - foreLen - palmLen,        rx: palmRx * 0.46, rz: palmRz * 0.74, offsetZ: wristRz * 0.05, weights: [[2, 1.0]] },
        { y: -upperLen - foreLen - palmLen * 0.58, rx: palmRx * 0.82, rz: palmRz * 1.02, offsetZ: wristRz * 0.05, frontBulge: palmRx * 0.22, weights: [[2, 1.0]] },
        { y: -upperLen - foreLen - palmLen * 0.18, rx: palmRx * 0.94, rz: palmRz * 0.86, offsetZ: wristRz * 0.02, frontBulge: palmRx * 0.16, weights: [[2, 1.0]] },
        { y: -upperLen - foreLen,                  rx: wristRx * 0.88, rz: wristRz * 0.90, weights: [[2, 1.0]] },
        { y: -upperLen - foreLen * 0.90,           rx: wristRx * 1.04, rz: wristRz * 1.12, weights: [[2, 1.0]] },
        { y: -upperLen - foreLen * 0.62,           rx: forearmR * 0.78, rz: forearmR * 0.86, weights: [[2, 1.0]] },
        { y: -upperLen - foreLen * 0.24,           rx: forearmR * 1.00, rz: forearmR * 1.06, frontBulge: forearmR * 0.12 * muscularity, weights: [[2, 0.96], [1, 0.04]] },
        { y: -upperLen - foreLen * 0.07,           rx: elbowR * 0.96, rz: elbowR * 0.98, backBulge: elbowR * 0.10, weights: [[1, 0.35], [2, 0.65]] },
        { y: -upperLen + upperLen * 0.07,          rx: elbowR * 0.98, rz: elbowR * 1.00, backBulge: elbowR * 0.08, weights: [[1, 0.68], [2, 0.32]] },
        { y: -upperLen * 0.54,                     rx: bicepsRx, rz: bicepsRz, frontBulge: bicepsRz * (0.14 + muscularity * 0.24), backBulge: bicepsRz * (0.10 + muscularity * 0.18), weights: [[1, 1.0]] },
        { y: -upperLen * 0.25,                     rx: deltR * 0.96, rz: deltR * 1.04, frontBulge: deltR * 0.10 * muscularity, backBulge: deltR * 0.10 * muscularity, weights: [[0, 0.16], [1, 0.84]] },
        { y: -deltR * 0.02,                        rx: deltR * 1.08, rz: deltR * 1.16, offsetX: -sign * deltR * 0.04, frontBulge: deltR * 0.08 * muscularity, backBulge: deltR * 0.10 * muscularity, weights: [[0, 0.36], [1, 0.64]] },
        { y:  deltR * 0.42,                        rx: deltR * 0.86, rz: deltR * 0.96, offsetX: -sign * deltR * 0.26, weights: [[0, 0.68], [1, 0.32]] },
        { y:  deltR * 0.68,                        rx: deltR * 0.36, rz: deltR * 0.44, offsetX: -sign * deltR * 0.54, weights: [[0, 0.90], [1, 0.10]] }
      ];

      const armGeo = createLoftedGeometry(subdivideRings(armKeyRings, 96, true), 44, true, false);
      upperArmBone.add(
        this._makeOutlinedSkinnedMesh(armGeo, skinMat, armBones, `${side}ArmSkinnedMesh`)
      );

      const handGroup = new THREE.Group();
      handGroup.name = `${side}HandGroup`;
      handGroup.position.set(0, -foreLen, 0);
      forearmBone.add(handGroup);

      const baseFingerLen = baseHandLen * 0.48 * fingerLengthScale;
      const fingerBaseR = Math.min(palmRx * 0.62, palmRz * 0.128);

      const fingerSpecs = [
        { name: "Index",  zOff:  palmRz * 0.68, yOff: -palmLen * 0.86, len: baseFingerLen * 0.94, r: fingerBaseR * 0.98, spread:  0.06, curl: 0.18 },
        { name: "Middle", zOff:  palmRz * 0.23, yOff: -palmLen * 0.90, len: baseFingerLen * 1.04, r: fingerBaseR * 1.03, spread:  0.01, curl: 0.22 },
        { name: "Ring",   zOff: -palmRz * 0.23, yOff: -palmLen * 0.86, len: baseFingerLen * 0.96, r: fingerBaseR * 0.95, spread: -0.04, curl: 0.27 },
        { name: "Pinky",  zOff: -palmRz * 0.65, yOff: -palmLen * 0.78, len: baseFingerLen * 0.78, r: fingerBaseR * 0.84, spread: -0.09, curl: 0.32 }
      ];

      for (const f of fingerSpecs) {
        const fingerGroup = new THREE.Group();
        fingerGroup.name = `${side}${f.name}Finger`;
        fingerGroup.position.set(0, f.yOff, f.zOff);
        fingerGroup.rotation.set(f.spread, 0, -sign * f.curl);
        handGroup.add(fingerGroup);

        const fKeyRings = [
          { y: -f.len,        rx: f.r * 0.36, rz: f.r * 0.36 },
          { y: -f.len * 0.93, rx: f.r * 0.68, rz: f.r * 0.66 },
          { y: -f.len * 0.72, rx: f.r * 0.82, rz: f.r * 0.80 },
          { y: -f.len * 0.56, rx: f.r * 0.80, rz: f.r * 0.78 },
          { y: -f.len * 0.42, rx: f.r * 0.94, rz: f.r * 0.92 },
          { y: -f.len * 0.18, rx: f.r * 0.92, rz: f.r * 0.90 },
          { y:  f.r * 0.45,   rx: f.r * 1.06, rz: f.r * 1.04 }
        ];
        const fGeo = createLoftedGeometry(subdivideRings(fKeyRings, 20), 16, false);
        fingerGroup.add(this._makeOutlinedMesh(fGeo, skinMat, `${side}${f.name}Mesh`));
      }

      const thumbGroup = new THREE.Group();
      thumbGroup.name = `${side}Thumb`;
      thumbGroup.position.set(-sign * palmRx * 0.38, -palmLen * 0.44, palmRz * 0.84);
      thumbGroup.rotation.set(0.48, -sign * 0.18, -sign * 0.28);
      handGroup.add(thumbGroup);

      const thumbLen = baseHandLen * 0.44 * fingerLengthScale;
      const thumbR = fingerBaseR * 1.24;
      const thumbKeyRings = [
        { y: -thumbLen,        rx: thumbR * 0.38, rz: thumbR * 0.38 },
        { y: -thumbLen * 0.90, rx: thumbR * 0.72, rz: thumbR * 0.70 },
        { y: -thumbLen * 0.52, rx: thumbR * 0.94, rz: thumbR * 0.92 },
        { y: -thumbLen * 0.22, rx: thumbR * 0.96, rz: thumbR * 0.94 },
        { y:  thumbR * 0.55,   rx: thumbR * 1.18, rz: thumbR * 1.14 }
      ];
      const thumbGeo = createLoftedGeometry(subdivideRings(thumbKeyRings, 18), 16, false);
      thumbGroup.add(this._makeOutlinedMesh(thumbGeo, skinMat, `${side}ThumbMesh`));
    };

    buildArm("Left");
    buildArm("Right");

    // --- 6. SEAMLESS HIP-SWEPT LEGS, SCULPTED PATELLA KNEECAPS & ARCHED FEET ---
    const buildLeg = (side) => {
      const sign = side === "Left" ? 1 : -1;
      const footH = legH * 0.06;
      const limbShaftLen = Math.max(legH * 0.25, legH - footH);
      const kneeFromGround = THREE.MathUtils.clamp(kneeRatio ?? 0.51, 0.35, 0.70);
      const calfLen = limbShaftLen * kneeFromGround;
      const thighLen = limbShaftLen * (1.0 - kneeFromGround);

      const thighTopR = S * 0.068 * bulk * (1.03 - masc * 0.05);
      const kneeR = S * 0.041 * (0.88 + bulk * 0.20);
      const calfMaxR = S * 0.050 * bulk;
      const ankleR = S * 0.0255 * (0.90 + bulk * 0.12);

      const hipX = sign * (hipRx * 0.52);
      const hipY = -pelvisH * 0.18;

      const thighBone = new THREE.Bone();
      thighBone.name = `${side}Thigh`;
      thighBone.position.set(hipX, hipY, 0);
      hipsBone.add(thighBone);
      this.joints[`${side}Thigh`] = thighBone;

      const calfBone = new THREE.Bone();
      calfBone.name = `${side}Calf`;
      calfBone.position.set(0, -thighLen, 0);
      thighBone.add(calfBone);
      this.joints[`${side}Calf`] = calfBone;

      const legBones = [hipsBone, thighBone, calfBone];

      const pelvisAnchorX = sign * (hipRx * 0.22) - hipX;
      const pelvisAnchorY = pelvisH * 0.28 - hipY;

      const legKeyRings = [
        { x: 0, y: -thighLen - calfLen - footH * 0.34, z: 0, rx: ankleR * 0.90, rz: ankleR * 1.05, weights: [[2, 1.0]] },
        { x: 0, y: -thighLen - calfLen - footH * 0.06, z: 0, rx: ankleR * 1.06, rz: ankleR * 1.14, malleolusBulge: ankleR * 0.24, weights: [[2, 1.0]] },
        { x: 0, y: -thighLen - calfLen * 0.88,        z: -ankleR * 0.05, rx: ankleR * 0.82, rz: ankleR * 0.94, backBulge: ankleR * 0.16, weights: [[2, 1.0]] },
        { x: 0, y: -thighLen - calfLen * 0.60,        z: -ankleR * 0.03, rx: calfMaxR * 0.80, rz: calfMaxR * 0.86, backBulge: calfMaxR * 0.22, weights: [[2, 1.0]] },
        { x: 0, y: -thighLen - calfLen * 0.28,        z: 0, rx: calfMaxR * 0.96, rz: calfMaxR * 1.05, backBulge: calfMaxR * 0.32, weights: [[2, 0.94], [1, 0.06]] },
        { x: 0, y: -thighLen - calfLen * 0.11,        z: kneeR * 0.04, rx: kneeR * 0.94, rz: kneeR * 0.96, frontBulge: kneeR * 0.08, patellaBulge: kneeR * 0.06, grooveBack: kneeR * 0.08, weights: [[1, 0.24], [2, 0.76]] },
        { x: 0, y: -thighLen,                         z: kneeR * 0.08, rx: kneeR * 0.98, rz: kneeR * 1.00, frontBulge: kneeR * 0.10, patellaBulge: kneeR * 0.18, grooveBack: kneeR * 0.12, weights: [[1, 0.50], [2, 0.50]] },
        { x: 0, y: -thighLen + thighLen * 0.11,       z: kneeR * 0.04, rx: kneeR * 1.00, rz: kneeR * 1.02, frontBulge: kneeR * 0.10, patellaBulge: kneeR * 0.07, grooveBack: kneeR * 0.08, weights: [[1, 0.76], [2, 0.24]] },
        { x: 0, y: -thighLen * 0.54,                  z: 0, rx: thighTopR * 0.88, rz: thighTopR * 0.96, frontBulge: thighTopR * (0.14 + muscularity * 0.12), backBulge: thighTopR * 0.08, weights: [[1, 0.96], [2, 0.04]] },
        { x: sign * thighTopR * 0.04, y: -thighLen * 0.18, z: 0, rx: thighTopR * 1.02, rz: thighTopR * 1.08, backBulge: thighTopR * (0.16 + fem * 0.08), weights: [[0, 0.18], [1, 0.82]] },
        { x: -sign * thighTopR * 0.04, y: 0.0,        z: 0, rx: thighTopR * 0.98, rz: thighTopR * 1.06, backBulge: thighTopR * (0.18 + fem * 0.10), weights: [[0, 0.48], [1, 0.52]] },
        { x: pelvisAnchorX, y: pelvisAnchorY,         z: 0, rx: thighTopR * 0.72, rz: hipRz * 0.84, weights: [[0, 0.90], [1, 0.10]] }
      ];

      const legGeo = createLoftedGeometry(subdivideRings(legKeyRings, 88, false), 40, true, true);
      thighBone.add(
        this._makeOutlinedSkinnedMesh(legGeo, skinMat, legBones, `${side}LegSkinnedMesh`)
      );

      const footGroup = new THREE.Group();
      footGroup.name = `${side}FootGroup`;
      footGroup.position.set(0, -calfLen, 0);
      calfBone.add(footGroup);

      const footLen = S * 0.174;
      const footW = ankleR * 1.72;
      const soleY = -footH * 0.88;

      const footSweepRings = [
        { x: 0, y: soleY + footH * 0.46, z: -footLen * 0.28, rx: footW * 0.24, rz: footH * 0.30 },
        { x: 0, y: soleY + footH * 0.58, z: -footLen * 0.16, rx: footW * 0.44, rz: footH * 0.58 },
        { x: 0, y: soleY + footH * 0.88, z: -footLen * 0.01, rx: ankleR * 1.06, rz: footH * 0.84, backBulge: footH * 0.16 },
        { x: 0, y: soleY + footH * 0.72, z:  footLen * 0.23, rx: footW * 0.45, rz: footH * 0.54, backBulge: footH * 0.22 },
        { x: -sign * footW * 0.03, y: soleY + footH * 0.42, z: footLen * 0.48, rx: footW * 0.55, rz: footH * 0.42, backBulge: footH * 0.12 },
        { x: -sign * footW * 0.04, y: soleY + footH * 0.28, z: footLen * 0.62, rx: footW * 0.47, rz: footH * 0.28 }
      ];

      const footBodyGeo = createLoftedGeometry(
        subdivideRings(footSweepRings, 36, false),
        28,
        false,
        true,
        new THREE.Vector3(0, 1, 0)
      );
      footGroup.add(this._makeOutlinedMesh(footBodyGeo, skinMat, `${side}FootBodyMesh`));

      const toeSpecs = [
        { name: "BigToe",    xOff: -sign * footW * 0.30, zOff: footLen * 0.58, len: footLen * 0.20, rx: footW * 0.145, ry: footH * 0.25 },
        { name: "SecondToe", xOff: -sign * footW * 0.10, zOff: footLen * 0.60, len: footLen * 0.18, rx: footW * 0.095, ry: footH * 0.20 },
        { name: "ThirdToe",  xOff:  sign * footW * 0.07, zOff: footLen * 0.58, len: footLen * 0.16, rx: footW * 0.090, ry: footH * 0.19 },
        { name: "FourthToe", xOff:  sign * footW * 0.23, zOff: footLen * 0.54, len: footLen * 0.14, rx: footW * 0.085, ry: footH * 0.18 },
        { name: "PinkyToe",  xOff:  sign * footW * 0.37, zOff: footLen * 0.48, len: footLen * 0.11, rx: footW * 0.080, ry: footH * 0.17 }
      ];

      for (const t of toeSpecs) {
        const toeRings = [
          { x: t.xOff, y: soleY + t.ry * 1.06, z: t.zOff - t.len * 0.25, rx: t.rx * 1.08, rz: t.ry * 1.08 },
          { x: t.xOff, y: soleY + t.ry * 0.98, z: t.zOff + t.len * 0.45, rx: t.rx * 0.94, rz: t.ry * 0.94 },
          { x: t.xOff, y: soleY + t.ry * 0.92, z: t.zOff + t.len * 0.88, rx: t.rx * 0.78, rz: t.ry * 0.78 },
          { x: t.xOff, y: soleY + t.ry * 0.86, z: t.zOff + t.len * 1.00, rx: t.rx * 0.38, rz: t.ry * 0.38 }
        ];
        const toeGeo = createLoftedGeometry(
          subdivideRings(toeRings, 12, false),
          14,
          false,
          true,
          new THREE.Vector3(0, 1, 0)
        );
        footGroup.add(this._makeOutlinedMesh(toeGeo, skinMat, `${side}${t.name}Mesh`));
      }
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
