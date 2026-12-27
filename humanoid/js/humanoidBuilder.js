import * as THREE from "three";

// ============================================================================
// 1. ANALYTICAL SDF PRIMITIVES & POLYNOMIAL SMOOTH BOOLEAN OPERATORS
// ============================================================================

function smin(a, b, k) {
  if (k <= 1e-6) return a < b ? a : b;
  const h = Math.max(0.0, Math.min(1.0, 0.5 + (0.5 * (b - a)) / k));
  return a * h + b * (1.0 - h) - k * h * (1.0 - h);
}

function smax(a, b, k) {
  return -smin(-a, -b, k);
}

/**
 * Exact distance from point p to a 3D line segment [a, b] with tapered radii [ra, rb].
 */
function sdTaperedCapsule(px, py, pz, ax, ay, az, bx, by, bz, ra, rb) {
  const pax = px - ax;
  const pay = py - ay;
  const paz = pz - az;
  const bax = bx - ax;
  const bay = by - ay;
  const baz = bz - az;
  const baLenSq = bax * bax + bay * bay + baz * baz;
  const h = baLenSq > 1e-10
    ? Math.max(0.0, Math.min(1.0, (pax * bax + pay * bay + paz * baz) / baLenSq))
    : 0.0;
  const dx = pax - bax * h;
  const dy = pay - bay * h;
  const dz = paz - baz * h;
  const r = ra + (rb - ra) * h;
  return Math.sqrt(dx * dx + dy * dy + dz * dz) - r;
}

/**
 * Fast, accurate bound-preserving ellipsoid SDF (Inigo Quilez formulation).
 */
function sdEllipsoid(px, py, pz, cx, cy, cz, rx, ry, rz) {
  const qx = (px - cx) / rx;
  const qy = (py - cy) / ry;
  const qz = (pz - cz) / rz;
  const k0 = Math.sqrt(qx * qx + qy * qy + qz * qz);
  if (k0 < 1e-8) return -Math.min(rx, Math.min(ry, rz));
  const qx2 = qx / rx;
  const qy2 = qy / ry;
  const qz2 = qz / rz;
  const k1 = Math.sqrt(qx2 * qx2 + qy2 * qy2 + qz2 * qz2);
  return (k0 * (k0 - 1.0)) / Math.max(1e-8, k1);
}

/**
 * Rounded box SDF for sculpted jawlines, clavicles, and anatomical slabs.
 */
function sdRoundBox(px, py, pz, cx, cy, cz, bx, by, bz, r) {
  const qx = Math.abs(px - cx) - bx;
  const qy = Math.abs(py - cy) - by;
  const qz = Math.abs(pz - cz) - bz;
  const ox = Math.max(qx, 0.0);
  const oy = Math.max(qy, 0.0);
  const oz = Math.max(qz, 0.0);
  const outside = Math.sqrt(ox * ox + oy * oy + oz * oz);
  const inside = Math.min(Math.max(qx, Math.max(qy, qz)), 0.0);
  return outside + inside - r;
}

// ============================================================================
// 2. FAST SPATIALLY-CULLED VOLUMETRIC SURFACE NETS ISOSURFACE EXTRACTOR
// ============================================================================

const CUBE_CORNERS = [
  [0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0],
  [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]
];

const CUBE_EDGES = [
  [0, 1], [2, 3], [4, 5], [6, 7],
  [0, 2], [1, 3], [4, 6], [5, 7],
  [0, 4], [1, 5], [2, 6], [3, 7]
];

/**
 * Extracts a single watertight manifold triangle mesh from an SDF evaluator
 * using dual Surface Nets, Taubin anti-shrink smoothing, and exact SDF gradient normals.
 */
function extractSurfaceNetsMesh(evalSDF, bounds, cellSize, taubinPasses = 4) {
  const minX = bounds.min.x - cellSize * 2;
  const minY = bounds.min.y - cellSize * 2;
  const minZ = bounds.min.z - cellSize * 2;
  const maxX = bounds.max.x + cellSize * 2;
  const maxY = bounds.max.y + cellSize * 2;
  const maxZ = bounds.max.z + cellSize * 2;

  const nx = Math.max(4, Math.ceil((maxX - minX) / cellSize) + 1);
  const ny = Math.max(4, Math.ceil((maxY - minY) / cellSize) + 1);
  const nz = Math.max(4, Math.ceil((maxZ - minZ) / cellSize) + 1);

  const strideY = nx;
  const strideZ = nx * ny;
  const totalCorners = nx * ny * nz;

  const field = new Float32Array(totalCorners);
  for (let iz = 0; iz < nz; iz++) {
    const z = minZ + iz * cellSize;
    const zOff = iz * strideZ;
    for (let iy = 0; iy < ny; iy++) {
      const y = minY + iy * cellSize;
      const yzOff = zOff + iy * strideY;
      for (let ix = 0; ix < nx; ix++) {
        const x = minX + ix * cellSize;
        field[yzOff + ix] = evalSDF(x, y, z);
      }
    }
  }

  // Map active voxel cell index -> vertex index
  const cellVertMap = new Int32Array(totalCorners);
  cellVertMap.fill(-1);

  const positions = [];
  const cornerVals = new Float32Array(8);

  for (let iz = 0; iz < nz - 1; iz++) {
    const z0 = minZ + iz * cellSize;
    const zOff = iz * strideZ;
    for (let iy = 0; iy < ny - 1; iy++) {
      const y0 = minY + iy * cellSize;
      const yzOff = zOff + iy * strideY;
      for (let ix = 0; ix < nx - 1; ix++) {
        const cIdx = yzOff + ix;
        let mask = 0;

        for (let c = 0; c < 8; c++) {
          const cc = CUBE_CORNERS[c];
          const v = field[cIdx + cc[0] + cc[1] * strideY + cc[2] * strideZ];
          cornerVals[c] = v;
          if (v < 0.0) mask |= 1 << c;
        }

        if (mask === 0 || mask === 255) continue;

        let sumX = 0;
        let sumY = 0;
        let sumZ = 0;
        let crossings = 0;

        for (let e = 0; e < 12; e++) {
          const e0 = CUBE_EDGES[e][0];
          const e1 = CUBE_EDGES[e][1];
          const v0 = cornerVals[e0];
          const v1 = cornerVals[e1];
          if ((v0 < 0.0) !== (v1 < 0.0)) {
            const t = v0 / (v0 - v1);
            const c0 = CUBE_CORNERS[e0];
            const c1 = CUBE_CORNERS[e1];
            sumX += c0[0] + (c1[0] - c0[0]) * t;
            sumY += c0[1] + (c1[1] - c0[1]) * t;
            sumZ += c0[2] + (c1[2] - c0[2]) * t;
            crossings++;
          }
        }

        if (crossings > 0) {
          const inv = 1.0 / crossings;
          const vIdx = positions.length / 3;
          cellVertMap[cIdx] = vIdx;
          positions.push(
            minX + (ix + sumX * inv) * cellSize,
            y0 + sumY * inv * cellSize,
            z0 + sumZ * inv * cellSize
          );
        }
      }
    }
  }

  const indices = [];
  const emitQuad = (v0, v1, v2, v3, flip) => {
    if (v0 < 0 || v1 < 0 || v2 < 0 || v3 < 0) return;
    if (flip) {
      indices.push(v0, v3, v2, v0, v2, v1);
    } else {
      indices.push(v0, v1, v2, v0, v2, v3);
    }
  };

  for (let iz = 1; iz < nz - 1; iz++) {
    const zOff = iz * strideZ;
    for (let iy = 1; iy < ny - 1; iy++) {
      const yzOff = zOff + iy * strideY;
      for (let ix = 1; ix < nx - 1; ix++) {
        const cIdx = yzOff + ix;
        const vCenter = cellVertMap[cIdx];
        if (vCenter < 0) continue;

        const d0 = field[cIdx];

        // X-axis edge crossing (connects 4 cells sharing edge along +X)
        const dX = field[cIdx + 1];
        if ((d0 < 0.0) !== (dX < 0.0)) {
          emitQuad(
            vCenter,
            cellVertMap[cIdx - strideY],
            cellVertMap[cIdx - strideY - strideZ],
            cellVertMap[cIdx - strideZ],
            d0 < 0.0
          );
        }

        // Y-axis edge crossing (connects 4 cells sharing edge along +Y)
        const dY = field[cIdx + strideY];
        if ((d0 < 0.0) !== (dY < 0.0)) {
          emitQuad(
            vCenter,
            cellVertMap[cIdx - strideZ],
            cellVertMap[cIdx - 1 - strideZ],
            cellVertMap[cIdx - 1],
            d0 < 0.0
          );
        }

        // Z-axis edge crossing (connects 4 cells sharing edge along +Z)
        const dZ = field[cIdx + strideZ];
        if ((d0 < 0.0) !== (dZ < 0.0)) {
          emitQuad(
            vCenter,
            cellVertMap[cIdx - 1],
            cellVertMap[cIdx - 1 - strideY],
            cellVertMap[cIdx - strideY],
            d0 < 0.0
          );
        }
      }
    }
  }

  const vertCount = positions.length / 3;
  const posArr = new Float32Array(positions);

  // Taubin (lambda / mu) anti-shrink Laplacian smoothing to eliminate grid stepping
  if (taubinPasses > 0 && vertCount > 0 && indices.length > 0) {
    const neighbors = Array.from({ length: vertCount }, () => []);
    for (let i = 0; i < indices.length; i += 3) {
      const a = indices[i];
      const b = indices[i + 1];
      const c = indices[i + 2];
      if (!neighbors[a].includes(b)) neighbors[a].push(b);
      if (!neighbors[a].includes(c)) neighbors[a].push(c);
      if (!neighbors[b].includes(a)) neighbors[b].push(a);
      if (!neighbors[b].includes(c)) neighbors[b].push(c);
      if (!neighbors[c].includes(a)) neighbors[c].push(a);
      if (!neighbors[c].includes(b)) neighbors[c].push(b);
    }

    const tmp = new Float32Array(posArr.length);
    const stepSmooth = (weight) => {
      for (let i = 0; i < vertCount; i++) {
        const nb = neighbors[i];
        const i3 = i * 3;
        if (nb.length === 0) {
          tmp[i3] = posArr[i3];
          tmp[i3 + 1] = posArr[i3 + 1];
          tmp[i3 + 2] = posArr[i3 + 2];
          continue;
        }
        let ax = 0;
        let ay = 0;
        let az = 0;
        for (let k = 0; k < nb.length; k++) {
          const n3 = nb[k] * 3;
          ax += posArr[n3];
          ay += posArr[n3 + 1];
          az += posArr[n3 + 2];
        }
        const inv = 1.0 / nb.length;
        tmp[i3] = posArr[i3] + weight * (ax * inv - posArr[i3]);
        tmp[i3 + 1] = posArr[i3 + 1] + weight * (ay * inv - posArr[i3 + 1]);
        tmp[i3 + 2] = posArr[i3 + 2] + weight * (az * inv - posArr[i3 + 2]);
      }
      posArr.set(tmp);
    };

    for (let p = 0; p < taubinPasses; p++) {
      stepSmooth(0.45);
      stepSmooth(-0.47);
    }
  }

  // Exact analytical SDF gradient normals + triplanar UVs
  const normals = new Float32Array(posArr.length);
  const uvs = new Float32Array(vertCount * 2);
  const eps = cellSize * 0.45;

  for (let i = 0; i < vertCount; i++) {
    const i3 = i * 3;
    const x = posArr[i3];
    const y = posArr[i3 + 1];
    const z = posArr[i3 + 2];

    const gx = evalSDF(x + eps, y, z) - evalSDF(x - eps, y, z);
    const gy = evalSDF(x, y + eps, z) - evalSDF(x, y - eps, z);
    const gz = evalSDF(x, y, z + eps) - evalSDF(x, y, z - eps);
    const len = Math.sqrt(gx * gx + gy * gy + gz * gz) || 1.0;

    normals[i3] = gx / len;
    normals[i3 + 1] = gy / len;
    normals[i3 + 2] = gz / len;

    uvs[i * 2] = Math.atan2(x, z) / (Math.PI * 2) + 0.5;
    uvs[i * 2 + 1] = y;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(posArr, 3));
  geo.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  geo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

// ============================================================================
// 3. HUMANOID BUILDER CLASS (UNIFIED SDF + 13-BONE VOLUMETRIC SKINNING)
// ============================================================================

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
  build(params, pose, options = {}) {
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
    const trapScale = Math.max(0.1, muscularity);

    const jawScale = jawWidth ?? (0.86 + masc * 0.16);
    const chinScale = chinWidth ?? (0.84 + masc * 0.20);

    // --- 1. 13-BONE SKELETON HIERARCHY ---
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

    const deltR = S * 0.043 * (0.80 + muscularity * 0.34);
    const upperLen = armTotalLen * 0.46;
    const foreLen = armTotalLen * 0.38;
    const handLen = armTotalLen * 0.16;

    const buildArmBones = (side) => {
      const sign = side === "Left" ? 1 : -1;
      const glenoidX = sign * (chestRx * 0.80 + deltR * 0.24);
      const glenoidY = chestH * 0.74;
      const glenoidZ = neckBaseZ * 0.55;

      const uBone = new THREE.Bone();
      uBone.name = `${side}UpperArm`;
      uBone.position.set(glenoidX, glenoidY, glenoidZ);
      chestBone.add(uBone);
      this.joints[`${side}UpperArm`] = uBone;

      const fBone = new THREE.Bone();
      fBone.name = `${side}Forearm`;
      fBone.position.set(0, -upperLen, 0);
      uBone.add(fBone);
      this.joints[`${side}Forearm`] = fBone;

      return { uBone, fBone };
    };

    const leftArmBones = buildArmBones("Left");
    const rightArmBones = buildArmBones("Right");

    const thighLen = legH * 0.51;
    const calfLen = legH * 0.44;
    const footH = legH * 0.05;

    const buildLegBones = (side) => {
      const sign = side === "Left" ? 1 : -1;
      const tBone = new THREE.Bone();
      tBone.name = `${side}Thigh`;
      tBone.position.set(sign * (hipRx * 0.54), -pelvisH * 0.18, 0);
      hipsBone.add(tBone);
      this.joints[`${side}Thigh`] = tBone;

      const cBone = new THREE.Bone();
      cBone.name = `${side}Calf`;
      cBone.position.set(0, -thighLen, 0);
      tBone.add(cBone);
      this.joints[`${side}Calf`] = cBone;

      return { tBone, cBone };
    };

    const leftLegBones = buildLegBones("Left");
    const rightLegBones = buildLegBones("Right");

    const allBones = [
      hipsBone,                          // 0
      spineBone,                         // 1
      chestBone,                         // 2
      neckBone,                          // 3
      headBone,                          // 4
      leftArmBones.uBone,                // 5
      leftArmBones.fBone,                // 6
      rightArmBones.uBone,               // 7
      rightArmBones.fBone,               // 8
      leftLegBones.tBone,                // 9
      leftLegBones.cBone,                // 10
      rightLegBones.tBone,               // 11
      rightLegBones.cBone                // 12
    ];

    this.humanoidGroup.updateMatrixWorld(true);

    // --- 2. ANATOMICAL LANDMARK POSITIONS IN REST POSE (WORLD SPACE) ---
    const yHips = legH;
    const yPelvisTop = yHips + pelvisH * 0.42;
    const yChestBase = yPelvisTop + abdomenH;
    const yAxilla = yChestBase + chestH * 0.54;
    const yClavicle = yChestBase + chestH * 0.82;
    const yNeckBase = yChestBase + chestH * 0.88;
    const yHeadBase = yNeckBase + neckH * 0.86;

    const headRx = headH * 0.36;
    const headRz = headH * 0.43;
    const headW = headRx * 2;
    const craniumCenterZ = neckTopZ + headRz * 0.12;
    const chinTipZ = neckTopZ + neckR + headRz * 0.44;

    const eyeYRatioClamped = eyeYRatio ?? 0.50;
    const eyeYPos = yHeadBase + headH * eyeYRatioClamped;
    const eyeHalfSep = (headW * eyeSeparationRatio) * 0.5;
    const eyeWidth = headW * eyeWidthRatio;
    const eyeHeight = eyeWidth * (0.56 + (1 - masc) * 0.08);
    const socketDepth = headRz * 0.08;

    const noseTopY = Math.max(mouthYRatio + 0.08, eyeYRatioClamped);
    const noseBotY = mouthYRatio + (noseTopY - mouthYRatio) * 0.34;
    const earRatioClamped = earYRatio ?? 0.44;

    const lShoulder = new THREE.Vector3();
    const lElbow = new THREE.Vector3();
    const rShoulder = new THREE.Vector3();
    const rElbow = new THREE.Vector3();
    leftArmBones.uBone.getWorldPosition(lShoulder);
    leftArmBones.fBone.getWorldPosition(lElbow);
    rightArmBones.uBone.getWorldPosition(rShoulder);
    rightArmBones.fBone.getWorldPosition(rElbow);

    const lWrist = new THREE.Vector3(lElbow.x, lElbow.y - foreLen, lElbow.z);
    const rWrist = new THREE.Vector3(rElbow.x, rElbow.y - foreLen, rElbow.z);

    const lHip = new THREE.Vector3();
    const lKnee = new THREE.Vector3();
    const rHip = new THREE.Vector3();
    const rKnee = new THREE.Vector3();
    leftLegBones.tBone.getWorldPosition(lHip);
    leftLegBones.cBone.getWorldPosition(lKnee);
    rightLegBones.tBone.getWorldPosition(rHip);
    rightLegBones.cBone.getWorldPosition(rKnee);

    const lAnkle = new THREE.Vector3(lKnee.x, lKnee.y - calfLen, lKnee.z);
    const rAnkle = new THREE.Vector3(rKnee.x, rKnee.y - calfLen, rKnee.z);

    // Muscle radii scaled by muscularity & sex
    const bicepsR = S * 0.032 * (0.82 + muscularity * 0.32);
    const elbowR = S * 0.026 * (0.86 + muscularity * 0.18);
    const forearmR = S * 0.030 * (0.84 + muscularity * 0.26);
    const wristR = S * 0.018 * (0.88 + muscularity * 0.14);

    const thighTopR = S * 0.068 * bulk * (1.03 - masc * 0.05);
    const kneeR = S * 0.040 * (0.88 + bulk * 0.20);
    const calfMaxR = S * 0.049 * bulk;
    const ankleR = S * 0.027 * (0.90 + bulk * 0.14);

    const pecRadius = S * (0.042 + muscularity * 0.022 + fem * 0.016);
    const gluteRadius = hipRz * (0.76 + fem * 0.14 + muscularity * 0.12);
    const footLen = S * 0.172;
    const footW = ankleR * 1.68;

    // --- 3. CONTINUOUS WATER-TIGHT ANATOMICAL SDF EVALUATOR ---
    const kFascia = S * 0.022;
    const kJoint = S * 0.016;
    const kFine = S * 0.006;

    const evalBodySDF = (px, py, pz) => {
      const ax = Math.abs(px); // Bilateral symmetry helper for paired structures
      let d = 1e6;

      // A. PELVIS, GLUTES & ABDOMINAL CORE (Spatial Culling: py <= yChestBase + chestH * 0.35)
      if (py >= yHips - pelvisH * 0.7 && py <= yChestBase + chestH * 0.35) {
        const dPelvis = sdEllipsoid(px, py, pz, 0, yHips, 0, hipRx, pelvisH * 0.56, hipRz);
        const dGlutes = sdEllipsoid(
          ax, py, pz,
          hipRx * 0.46, yHips - pelvisH * 0.06, -hipRz * 0.44,
          hipRx * 0.58, pelvisH * 0.54, gluteRadius
        );
        const dAbs = sdTaperedCapsule(
          px, py, pz,
          0, yPelvisTop, 0,
          0, yChestBase + chestH * 0.18, 0,
          waistRx * 0.94, chestRx * 0.88
        );
        // Flatten & sculpt anterior rectus abdominis / lumbar lordosis
        const dCoreFront = sdEllipsoid(
          px, py, pz,
          0, (yPelvisTop + yChestBase) * 0.5, waistRz * 0.22,
          waistRx * 0.92, abdomenH * 0.65, waistRz * 0.88
        );
        const dLowerTorso = smin(smin(dPelvis, dGlutes, kFascia * 1.15), smin(dAbs, dCoreFront, kFascia), kFascia);
        d = Math.min(d, dLowerTorso);
      }

      // B. THORAX, PECTORALS, LATS, CLAVICLES & MUSCULAR TRAPEZIUS YOKE
      if (py >= yChestBase - chestH * 0.2 && py <= yHeadBase + headH * 0.25) {
        // Tapered ribcage (broad at axilla, narrowing cleanly toward 1st rib)
        const dRibsLow = sdEllipsoid(
          px, py, pz,
          0, yAxilla - chestH * 0.04, 0,
          chestRx * 0.96, chestH * 0.46, chestRz
        );
        const dRibsHigh = sdTaperedCapsule(
          px, py, pz,
          0, yAxilla, 0,
          0, yClavicle + neckH * 0.05, neckBaseZ * 0.75,
          chestRx * 0.84, Math.max(neckR * 1.25, chestRx * 0.46)
        );
        let dUpper = smin(dRibsLow, dRibsHigh, kFascia * 1.1);

        // Pectoralis Major / Bust slabs sweeping toward anterior deltoid
        const dPecs = sdEllipsoid(
          ax, py, pz,
          chestRx * 0.48, yAxilla - chestH * 0.04, chestRz * (0.58 + fem * 0.14),
          chestRx * 0.54, chestH * 0.28, pecRadius
        );
        dUpper = smin(dUpper, dPecs, kFascia * 0.85);

        // Latissimus Dorsi V-taper wings
        const dLats = sdTaperedCapsule(
          ax, py, pz,
          waistRx * 0.78, yPelvisTop + abdomenH * 0.75, -waistRz * 0.35,
          chestRx * 0.86, yAxilla + chestH * 0.04, -chestRz * 0.32,
          waistRz * 0.48, chestRz * 0.62
        );
        dUpper = smin(dUpper, dLats, kFascia);

        // Clavicles (collarbones) sweeping from suprasternal notch out to acromion
        const dClav = sdTaperedCapsule(
          ax, py, pz,
          neckR * 0.42, yClavicle - chestH * 0.02, chestRz * 0.48,
          chestRx * 0.92, yClavicle + chestH * 0.03, neckBaseZ * 0.35,
          S * 0.013, S * 0.015
        );
        dUpper = smin(dUpper, dClav, kJoint * 0.75);

        // Paired Muscular Trapezius Wedges: sweep from mastoid/occiput down & out to acromion!
        const trapTopY = yNeckBase + neckH * (0.48 + trapScale * 0.32);
        const trapShoulderY = yClavicle + chestH * (0.04 + trapScale * 0.06);
        const trapThick = neckR * (0.42 + trapScale * 0.36);
        const dTraps = sdTaperedCapsule(
          ax, py, pz,
          neckR * 0.44, trapTopY, neckTopZ - neckR * 0.35,
          chestRx * 0.90, trapShoulderY, neckBaseZ * 0.75 - chestRz * 0.10,
          trapThick * 0.72, trapThick * 1.15
        );
        dUpper = smin(dUpper, dTraps, kFascia * 0.95);

        // Forward-angled Cervical Neck Column
        const dNeck = sdTaperedCapsule(
          px, py, pz,
          0, yNeckBase - neckH * 0.15, neckBaseZ,
          0, yHeadBase + headH * 0.24, neckTopZ - headRz * 0.04,
          neckR * 1.08, neckR * 0.94
        );

        // Paired Sternocleidomastoid (SCM) V-muscles framing the suprasternal notch
        const dSCM = sdTaperedCapsule(
          ax, py, pz,
          neckR * 0.82, yHeadBase + headH * 0.08, neckTopZ - neckR * 0.25,
          neckR * 0.24, yClavicle - chestH * 0.02, chestRz * 0.46,
          neckR * 0.24, neckR * 0.20
        );

        dUpper = smin(dUpper, smin(dNeck, dSCM, kJoint * 0.75), kJoint * 0.9);
        d = Math.min(d, dUpper);
      }

      // C. CANTILEVERED HEAD, MANDIBLE, FACIAL PLANES & ORBITAL SOCKETS
      if (py >= yHeadBase - headH * 0.12) {
        // Cranial Vault
        const dCranium = sdEllipsoid(
          px, py, pz,
          0, yHeadBase + headH * 0.54, craniumCenterZ,
          headRx * 0.98, headH * 0.46, headRz
        );

        // Zygomatic (cheekbone) & mid-face mass
        const dCheeks = sdEllipsoid(
          ax, py, pz,
          headRx * 0.52, yHeadBase + headH * 0.40, craniumCenterZ + headRz * 0.46,
          headRx * 0.42, headH * 0.16, headRz * 0.46
        );

        // Cantilevered Mandible & Chin (separated cleanly in front of the throat!)
        const jawY = yHeadBase + headH * 0.13;
        const dMandible = sdRoundBox(
          px, py, pz,
          0, jawY, (neckTopZ + chinTipZ) * 0.5 + headRz * 0.06,
          headRx * 0.52 * jawScale, headH * 0.11, (chinTipZ - neckTopZ) * 0.46,
          headRx * 0.26 * chinScale
        );
        const dChinTip = sdEllipsoid(
          px, py, pz,
          0, yHeadBase + headH * 0.07, chinTipZ - headRz * 0.08,
          headRx * 0.34 * chinScale, headH * 0.065, headRz * 0.22
        );

        let dHead = smin(dCranium, dCheeks, kJoint * 0.9);
        dHead = smin(dHead, smin(dMandible, dChinTip, kJoint * 0.75), kJoint * 0.95);

        // Sculpted Nose bridge & tip
        const noseBaseZ = craniumCenterZ + headRz * 0.88;
        const dNose = sdTaperedCapsule(
          px, py, pz,
          0, yHeadBase + headH * noseTopY, noseBaseZ - headRz * 0.04,
          0, yHeadBase + headH * noseBotY, noseBaseZ + headRz * 0.16,
          headRx * 0.075, headRx * 0.125
        );
        dHead = smin(dHead, dNose, kFine * 1.1);

        // Upper & Lower Lips
        const mouthY = yHeadBase + headH * mouthYRatio;
        const mouthZ = craniumCenterZ + headRz * 0.86;
        const lipW = headW * (0.14 + (1 - masc) * 0.02);
        const dUpperLip = sdTaperedCapsule(
          px, py, pz,
          -lipW, mouthY + headH * 0.012, mouthZ,
          lipW, mouthY + headH * 0.012, mouthZ,
          headH * 0.014, headH * 0.014
        );
        const dLowerLip = sdTaperedCapsule(
          px, py, pz,
          -lipW * 0.85, mouthY - headH * 0.014, mouthZ - headH * 0.004,
          lipW * 0.85, mouthY - headH * 0.014, mouthZ - headH * 0.004,
          headH * 0.015, headH * 0.015
        );
        dHead = smin(dHead, smin(dUpperLip, dLowerLip, kFine * 0.5), kFine * 0.8);

        // Ears
        const dEar = sdEllipsoid(
          ax, py, pz,
          headRx * 0.96, yHeadBase + headH * earRatioClamped, craniumCenterZ - headRz * 0.04,
          headRx * 0.12, headH * 0.11, headRz * 0.16
        );
        dHead = smin(dHead, dEar, kFine * 0.9);

        // Carve smooth orbital eye sockets so eyeballs & eyelids sit recessed in the skull
        const dSocket = sdEllipsoid(
          ax, py, pz,
          eyeHalfSep, eyeYPos, craniumCenterZ + headRz * 0.86,
          eyeWidth * 0.58, eyeHeight * 0.68, socketDepth * 1.65
        );
        dHead = smax(dHead, -dSocket, kFine * 1.1);

        d = smin(d, dHead, kJoint * 0.85);
      }

      // D. SEAMLESS 3-HEADED DELTOIDS, BICEPS/TRICEPS, FOREARMS & 5-FINGER HANDS
      if (py >= lWrist.y - handLen * 1.1 && py <= lShoulder.y + deltR * 1.5) {
        const sign = px >= 0 ? 1 : -1;
        const sh = px >= 0 ? lShoulder : rShoulder;
        const el = px >= 0 ? lElbow : rElbow;
        const wr = px >= 0 ? lWrist : rWrist;

        // 3-Headed Deltoid cap originating flush on the acromion/clavicle & tapering to deltoid tuberosity
        const dDeltCap = sdEllipsoid(
          px, py, pz,
          sh.x + sign * deltR * 0.08, sh.y + deltR * 0.06, sh.z,
          deltR * 1.06, deltR * 1.18, deltR * 1.14
        );
        const dDeltTaper = sdTaperedCapsule(
          px, py, pz,
          sh.x + sign * deltR * 0.06, sh.y + deltR * 0.04, sh.z,
          el.x, sh.y - upperLen * 0.42, el.z,
          deltR * 1.02, bicepsR * 0.84
        );

        // Biceps & Triceps upper arm shaft
        const dUpperArm = sdTaperedCapsule(
          px, py, pz,
          sh.x, sh.y - upperLen * 0.15, sh.z,
          el.x, el.y, el.z,
          bicepsR * 0.96, elbowR
        );
        const dBicepsPeak = sdEllipsoid(
          px, py, pz,
          el.x, sh.y - upperLen * 0.54, el.z + bicepsR * (0.28 + muscularity * 0.16),
          bicepsR * 0.78, upperLen * 0.24, bicepsR * (0.76 + muscularity * 0.22)
        );
        const dTriceps = sdEllipsoid(
          px, py, pz,
          el.x, sh.y - upperLen * 0.48, el.z - bicepsR * (0.26 + muscularity * 0.14),
          bicepsR * 0.82, upperLen * 0.26, bicepsR * (0.74 + muscularity * 0.18)
        );

        // Forearm (proximal brachioradialis belly tapering to slim oval wrist)
        const dForearm = sdTaperedCapsule(
          px, py, pz,
          el.x, el.y, el.z,
          wr.x, wr.y, wr.z,
          forearmR, wristR
        );

        let dArm = smin(dDeltCap, dDeltTaper, kJoint * 0.8);
        dArm = smin(dArm, dUpperArm, kJoint * 0.8);
        dArm = smin(dArm, dBicepsPeak, kJoint * 0.8);
        dArm = smin(dArm, dTriceps, kJoint * 0.8);
        dArm = smin(dArm, dForearm, kJoint * 0.75);

        // Sculpted Palm & 5 Individual Fingers
        if (py <= wr.y + wristR * 1.5) {
          const palmLen = handLen * 0.54;
          const dPalm = sdRoundBox(
            px, py, pz,
            wr.x, wr.y - palmLen * 0.50, wr.z + wristR * 0.04,
            wristR * 0.42, palmLen * 0.46, wristR * 0.96,
            wristR * 0.26
          );
          let dHand = dPalm;

          const fingerDefs = [
            { zOff:  wristR * 0.88, len: handLen * 0.44, r: wristR * 0.18, curl: 0.16 },
            { zOff:  wristR * 0.30, len: handLen * 0.48, r: wristR * 0.19, curl: 0.20 },
            { zOff: -wristR * 0.30, len: handLen * 0.44, r: wristR * 0.18, curl: 0.24 },
            { zOff: -wristR * 0.84, len: handLen * 0.35, r: wristR * 0.16, curl: 0.28 }
          ];
          const fy0 = wr.y - palmLen * 0.92;
          for (let f = 0; f < fingerDefs.length; f++) {
            const fd = fingerDefs[f];
            const tipX = wr.x - sign * Math.sin(fd.curl) * fd.len;
            const tipY = fy0 - Math.cos(fd.curl) * fd.len;
            const dFinger = sdTaperedCapsule(
              px, py, pz,
              wr.x, fy0, wr.z + fd.zOff,
              tipX, tipY, wr.z + fd.zOff * 0.95,
              fd.r, fd.r * 0.68
            );
            dHand = smin(dHand, dFinger, kFine * 0.55);
          }

          // Opposable Thumb
          const thumbLen = handLen * 0.40;
          const dThumb = sdTaperedCapsule(
            px, py, pz,
            wr.x - sign * wristR * 0.22, wr.y - palmLen * 0.42, wr.z + wristR * 0.98,
            wr.x - sign * wristR * 0.52, wr.y - palmLen * 0.42 - thumbLen * 0.86, wr.z + wristR * 1.38,
            wristR * 0.23, wristR * 0.17
          );
          dHand = smin(dHand, dThumb, kFine * 0.7);
          dArm = smin(dArm, dHand, kFine * 0.85);
        }

        // Smooth fascia blend into upper chest, pectorals, lats & trapezius (zero seam!)
        d = smin(d, dArm, kFascia * 0.95);
      }

      // E. SEAMLESS THIGHS, KNEES, CALVES & ANATOMICAL FEET
      if (py <= lHip.y + thighTopR * 1.4) {
        const hp = px >= 0 ? lHip : rHip;
        const kn = px >= 0 ? lKnee : rKnee;
        const an = px >= 0 ? lAnkle : rAnkle;

        // Thigh (quadriceps & hamstrings)
        const dThigh = sdTaperedCapsule(
          px, py, pz,
          hp.x, hp.y + thighTopR * 0.25, hp.z,
          kn.x, kn.y, kn.z,
          thighTopR, kneeR
        );
        const dQuads = sdEllipsoid(
          px, py, pz,
          hp.x, hp.y - thighLen * 0.48, hp.z + thighTopR * (0.20 + muscularity * 0.12),
          thighTopR * 0.86, thighLen * 0.34, thighTopR * (0.82 + muscularity * 0.16)
        );

        // Knee / Patella
        const dPatella = sdEllipsoid(
          px, py, pz,
          kn.x, kn.y, kn.z + kneeR * 0.22,
          kneeR * 0.82, kneeR * 0.85, kneeR * 0.88
        );

        // Calf (gastrocnemius belly + Achilles taper to ankle)
        const dShin = sdTaperedCapsule(
          px, py, pz,
          kn.x, kn.y, kn.z,
          an.x, an.y, an.z,
          kneeR * 0.95, ankleR
        );
        const dGastroc = sdEllipsoid(
          px, py, pz,
          kn.x, kn.y - calfLen * 0.30, kn.z - calfMaxR * 0.34,
          calfMaxR * 0.94, calfLen * 0.26, calfMaxR * 0.96
        );

        let dLeg = smin(dThigh, dQuads, kFascia * 0.85);
        dLeg = smin(dLeg, dPatella, kJoint * 0.85);
        dLeg = smin(dLeg, smin(dShin, dGastroc, kJoint * 0.95), kJoint * 0.85);

        // Anatomical Foot with Heel, Arch & Forefoot
        if (py <= an.y + footH * 1.2) {
          const soleY = an.y - footH * 0.72;
          const dHeel = sdEllipsoid(
            px, py, pz,
            an.x, soleY + footH * 0.56, an.z - footLen * 0.16,
            footW * 0.44, footH * 0.58, footLen * 0.24
          );
          const dMidFoot = sdTaperedCapsule(
            px, py, pz,
            an.x, soleY + footH * 0.48, an.z - footLen * 0.10,
            an.x, soleY + footH * 0.30, an.z + footLen * 0.56,
            footW * 0.44, footW * 0.52
          );
          // Flat sole clipping plane so feet stand solidly on the ground
          const dFlatSole = soleY - py;
          const dFoot = smax(smin(dHeel, dMidFoot, kJoint * 0.75), dFlatSole, kFine * 0.6);
          dLeg = smin(dLeg, dFoot, kJoint * 0.75);
        }

        // Smooth hip/glute/groin fascia blend into pelvis
        d = smin(d, dLeg, kFascia * 1.05);
      }

      return d;
    };

    // --- 4. EXTRACT WATER-TIGHT MANIFOLD BODY MESH ---
    const maxSpanX = Math.max(chestRx + deltR * 2.4, hipRx * 1.4);
    const bodyBounds = new THREE.Box3(
      new THREE.Vector3(-maxSpanX - 0.04, -0.02, -Math.max(chestRz, hipRz) * 1.8 - 0.04),
      new THREE.Vector3(maxSpanX + 0.04, yHeadBase + headH + 0.04, Math.max(chestRz, headRz + chinTipZ) * 1.5 + 0.04)
    );

    // High-resolution voxel grid (preview mode uses coarser step for instant drag feedback)
    const cellSize = options.preview
      ? Math.max(0.011, S * 0.0085)
      : Math.max(0.0068, S * 0.0052);
    const bodyGeo = extractSurfaceNetsMesh(evalBodySDF, bodyBounds, cellSize, options.preview ? 2 : 4);

    // --- 5. VOLUMETRIC 13-BONE CAPSULE SKINNING WEIGHTS ---
    // Bone segments in rest-pose world space for automatic smooth distance skinning
    const boneSegments = [
      { idx: 0, a: new THREE.Vector3(0, yHips - pelvisH * 0.4, 0), b: new THREE.Vector3(0, yPelvisTop, 0), r: hipRx },
      { idx: 1, a: new THREE.Vector3(0, yPelvisTop, 0), b: new THREE.Vector3(0, yChestBase, 0), r: waistRx },
      { idx: 2, a: new THREE.Vector3(0, yChestBase, 0), b: new THREE.Vector3(0, yNeckBase, neckBaseZ), r: chestRx },
      { idx: 3, a: new THREE.Vector3(0, yNeckBase, neckBaseZ), b: new THREE.Vector3(0, yHeadBase, neckTopZ), r: neckR * 1.3 },
      { idx: 4, a: new THREE.Vector3(0, yHeadBase, neckTopZ), b: new THREE.Vector3(0, yHeadBase + headH, craniumCenterZ), r: headH * 0.55 },
      { idx: 5, a: lShoulder, b: lElbow, r: deltR * 1.35 },
      { idx: 6, a: lElbow, b: new THREE.Vector3(lWrist.x, lWrist.y - handLen, lWrist.z), r: forearmR * 1.2 },
      { idx: 7, a: rShoulder, b: rElbow, r: deltR * 1.35 },
      { idx: 8, a: rElbow, b: new THREE.Vector3(rWrist.x, rWrist.y - handLen, rWrist.z), r: forearmR * 1.2 },
      { idx: 9, a: lHip, b: lKnee, r: thighTopR * 1.3 },
      { idx: 10, a: lKnee, b: new THREE.Vector3(lAnkle.x, lAnkle.y - footH, lAnkle.z + footLen * 0.4), r: calfMaxR * 1.2 },
      { idx: 11, a: rHip, b: rKnee, r: thighTopR * 1.3 },
      { idx: 12, a: rKnee, b: new THREE.Vector3(rAnkle.x, rAnkle.y - footH, rAnkle.z + footLen * 0.4), r: calfMaxR * 1.2 }
    ];

    const posAttr = bodyGeo.attributes.position;
    const vCount = posAttr.count;
    const skinIndices = new Uint16Array(vCount * 4);
    const skinWeights = new Float32Array(vCount * 4);

    const distToSeg = (px, py, pz, a, b) => {
      const bax = b.x - a.x;
      const bay = b.y - a.y;
      const baz = b.z - a.z;
      const lenSq = bax * bax + bay * bay + baz * baz;
      const t = lenSq > 1e-10
        ? Math.max(0, Math.min(1, ((px - a.x) * bax + (py - a.y) * bay + (pz - a.z) * baz) / lenSq))
        : 0;
      const dx = px - (a.x + bax * t);
      const dy = py - (a.y + bay * t);
      const dz = pz - (a.z + baz * t);
      return Math.sqrt(dx * dx + dy * dy + dz * dz);
    };

    const falloff = S * 0.048;
    const scores = new Float32Array(boneSegments.length);

    for (let i = 0; i < vCount; i++) {
      const px = posAttr.getX(i);
      const py = posAttr.getY(i);
      const pz = posAttr.getZ(i);

      for (let b = 0; b < boneSegments.length; b++) {
        const seg = boneSegments[b];
        // Prevent cross-side bleeding between left & right limbs or limb-to-torso below shoulder/hip
        let penalty = 0;
        if ((seg.idx === 5 || seg.idx === 6) && px < lShoulder.x - deltR * 0.85) penalty += S * 0.25;
        if ((seg.idx === 7 || seg.idx === 8) && px > rShoulder.x + deltR * 0.85) penalty += S * 0.25;
        if ((seg.idx === 9 || seg.idx === 10) && px < 0.005) penalty += S * 0.35;
        if ((seg.idx === 11 || seg.idx === 12) && px > -0.005) penalty += S * 0.35;
        // Keep torso/chest from grabbing mid-arm or mid-leg vertices
        if (seg.idx <= 2 && Math.abs(px) > chestRx * 0.96 && py < yAxilla) penalty += S * 0.22;
        if (seg.idx === 0 && py < yHips - pelvisH * 0.38) penalty += S * 0.18;

        const dSeg = distToSeg(px, py, pz, seg.a, seg.b) + penalty;
        scores[b] = Math.exp(-Math.pow(dSeg / falloff, 2.1));
      }

      // Pick top 4 bone influences and normalize
      const topIdx = [0, 0, 0, 0];
      const topW = [0, 0, 0, 0];
      for (let k = 0; k < 4; k++) {
        let bestB = 0;
        let bestVal = -1;
        for (let b = 0; b < boneSegments.length; b++) {
          if (scores[b] > bestVal) {
            bestVal = scores[b];
            bestB = b;
          }
        }
        topIdx[k] = boneSegments[bestB].idx;
        topW[k] = Math.max(0, bestVal);
        scores[bestB] = -1;
      }

      const sum = topW[0] + topW[1] + topW[2] + topW[3] || 1.0;
      const base4 = i * 4;
      for (let k = 0; k < 4; k++) {
        skinIndices[base4 + k] = topIdx[k];
        skinWeights[base4 + k] = topW[k] / sum;
      }
    }

    bodyGeo.setAttribute("skinIndex", new THREE.BufferAttribute(skinIndices, 4));
    bodyGeo.setAttribute("skinWeight", new THREE.BufferAttribute(skinWeights, 4));

    this.humanoidGroup.add(
      this._makeOutlinedSkinnedMesh(bodyGeo, skinMat, allBones, "UnifiedAnatomicalBodyMesh")
    );

    // --- 6. FITTED SHORTS OVERLAY (EXTRACTED FROM PELVIS SDF SHELL) ---
    const shortsThickness = S * 0.0055;
    const evalShortsSDF = (px, py, pz) => {
      if (py < yHips - pelvisH * 0.48 || py > yPelvisTop + abdomenH * 0.06) return 1.0;
      const dBody = evalBodySDF(px, py, pz);
      const dOuter = dBody - shortsThickness;
      const dTopCut = py - (yPelvisTop + abdomenH * 0.04);
      const dBotCut = (yHips - pelvisH * 0.45) - py;
      return Math.max(dOuter, Math.max(dTopCut, dBotCut));
    };

    const shortsBounds = new THREE.Box3(
      new THREE.Vector3(-hipRx * 1.35, yHips - pelvisH * 0.52, -hipRz * 1.7),
      new THREE.Vector3(hipRx * 1.35, yPelvisTop + abdomenH * 0.10, hipRz * 1.4)
    );
    const shortsGeo = extractSurfaceNetsMesh(evalShortsSDF, shortsBounds, cellSize * 1.25, 2);
    const sPos = shortsGeo.attributes.position;
    const sIdx = new Uint16Array(sPos.count * 4);
    const sWts = new Float32Array(sPos.count * 4);
    for (let i = 0; i < sPos.count; i++) {
      const py = sPos.getY(i);
      const t = THREE.MathUtils.clamp((py - (yHips - pelvisH * 0.1)) / (pelvisH * 0.6), 0, 1);
      sIdx[i * 4] = 0;
      sIdx[i * 4 + 1] = 1;
      sWts[i * 4] = 1.0 - t * 0.35;
      sWts[i * 4 + 1] = t * 0.35;
    }
    shortsGeo.setAttribute("skinIndex", new THREE.BufferAttribute(sIdx, 4));
    shortsGeo.setAttribute("skinWeight", new THREE.BufferAttribute(sWts, 4));
    this.humanoidGroup.add(
      this._makeOutlinedSkinnedMesh(shortsGeo, outfitMat, allBones, "PelvisShortsMesh")
    );

    // --- 7. EYEBALLS, IRISES, EYELIDS & BROWS SEATED IN ORBITAL SOCKETS ---
    const scleraMat = this.pipeline.createSurfaceMaterial("#f5f7fa", "eye");
    const irisMat = this.pipeline.createSurfaceMaterial("#1b222c", "eye");
    const browMat = this.pipeline.createSurfaceMaterial("#241c18", "hair");

    const eyeLocalY = headH * eyeYRatioClamped;
    const eyeLocalZ = (craniumCenterZ - neckTopZ) + headRz * 0.84;

    for (const side of ["Left", "Right"]) {
      const sign = side === "Left" ? 1 : -1;
      const ex = sign * eyeHalfSep;
      const yawAngle = Math.atan2(ex, headRz);

      const eyeGroup = new THREE.Group();
      eyeGroup.name = `${side}Eye`;
      eyeGroup.position.set(ex, eyeLocalY, eyeLocalZ);
      eyeGroup.rotation.y = yawAngle * 0.55;
      headBone.add(eyeGroup);

      const scleraGeo = new THREE.SphereGeometry(eyeWidth * 0.46, 20, 16);
      scleraGeo.scale(1.0, eyeHeight / Math.max(1e-4, eyeWidth), 0.58);
      eyeGroup.add(this._makeOutlinedMesh(scleraGeo, scleraMat, `${side}ScleraMesh`));

      const irisGeo = new THREE.SphereGeometry(eyeHeight * 0.42, 16, 14);
      irisGeo.scale(0.95, 1.0, 0.35);
      irisGeo.translate(0, 0, eyeWidth * 0.22);
      const irisMesh = new THREE.Mesh(irisGeo, irisMat);
      irisMesh.name = `${side}IrisMesh`;
      eyeGroup.add(irisMesh);

      const upperLidGeo = new THREE.TorusGeometry(eyeWidth * 0.45, eyeHeight * 0.09, 10, 20, Math.PI);
      upperLidGeo.scale(1.0, eyeHeight / Math.max(1e-4, eyeWidth), 0.65);
      upperLidGeo.translate(0, eyeHeight * 0.05, eyeWidth * 0.22);
      eyeGroup.add(this._makeOutlinedMesh(upperLidGeo, skinMat, `${side}UpperLidMesh`));

      const browGeo = new THREE.CapsuleGeometry(eyeHeight * 0.12, eyeWidth * 0.86, 6, 12);
      browGeo.rotateZ(Math.PI / 2 - sign * 0.07);
      browGeo.scale(1.0, 0.85, 0.55);
      browGeo.translate(0, eyeHeight * 0.78, eyeWidth * 0.28);
      eyeGroup.add(this._makeOutlinedMesh(browGeo, browMat, `${side}BrowMesh`));
    }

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
        for (let i = 0; i < posAttr.count; i += 8) {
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
