export const PARAM_SCHEMA = [
  { key: "shoulderHeight", label: "Height to Shoulder (m)", min: 0.7, max: 2.2, step: 0.01, default: 1.48 },
  { key: "scale", label: "Viewport Scale", min: 0.6, max: 1.6, step: 0.02, default: 1.0 },
  { key: "headRatio", label: "Head / Shoulder Height", min: 0.1, max: 1.0, step: 0.01, default: 0.16 },
  { key: "legRatio", label: "Legs / Shoulder Height", min: 0.1, max: 1.0, step: 0.01, default: 0.59 },
  { key: "armRatio", label: "Arms / Shoulder Height", min: 0.1, max: 1.0, step: 0.01, default: 0.42 },
  { key: "sex", label: "Sex (0 Fem - 1 Masc)", min: 0, max: 1, step: 0.02, default: 1.0 },
  { key: "muscularity", label: "Muscularity", min: 0.1, max: 1.5, step: 0.02, default: 0.60 },
  { key: "shoulderWidth", label: "Shoulder Width", min: 0.7, max: 1.6, step: 0.02, default: 1.08 },
  { key: "hipWidth", label: "Hip Width", min: 0.7, max: 1.5, step: 0.02, default: 0.92 },
  { key: "eyeYRatio", label: "Eye Vertical / Head Height", min: 0.15, max: 0.85, step: 0.01, default: 0.50 },
  { key: "eyeSeparationRatio", label: "Eye Separation / Head Width", min: 0.15, max: 0.75, step: 0.01, default: 0.36 },
  { key: "eyeWidthRatio", label: "Eye Width / Head Width", min: 0.06, max: 0.38, step: 0.01, default: 0.16 },
  { key: "mouthYRatio", label: "Mouth Vertical / Head Height", min: 0.05, max: 0.60, step: 0.01, default: 0.22 },
  { key: "skinColor", label: "Body / Skin Colour", type: "color", default: "#d99b78" }
];

export const MODEL_PRESETS = {
  "Adult Man": {
    shoulderHeight: 1.48,
    scale: 1.0,
    headRatio: 0.16,
    legRatio: 0.59,
    armRatio: 0.42,
    sex: 1.0,
    muscularity: 0.60,
    shoulderWidth: 1.08,
    hipWidth: 0.92,
    eyeYRatio: 0.50,
    eyeSeparationRatio: 0.36,
    eyeWidthRatio: 0.16,
    mouthYRatio: 0.22,
    skinColor: "#d99b78"
  },
  "Adult Woman": {
    shoulderHeight: 1.37,
    scale: 1.0,
    headRatio: 0.16,
    legRatio: 0.60,
    armRatio: 0.40,
    sex: 0.0,
    muscularity: 0.35,
    shoulderWidth: 0.88,
    hipWidth: 1.12,
    eyeYRatio: 0.49,
    eyeSeparationRatio: 0.37,
    eyeWidthRatio: 0.17,
    mouthYRatio: 0.22,
    skinColor: "#e6b093"
  },
  "Hench Beast": {
    shoulderHeight: 1.78,
    scale: 1.12,
    headRatio: 0.13,
    legRatio: 0.55,
    armRatio: 0.44,
    sex: 1.0,
    muscularity: 1.45,
    shoulderWidth: 1.46,
    hipWidth: 1.04,
    eyeYRatio: 0.52,
    eyeSeparationRatio: 0.35,
    eyeWidthRatio: 0.14,
    mouthYRatio: 0.21,
    skinColor: "#c47d58"
  },
  "Roswell": {
    shoulderHeight: 0.96,
    scale: 0.95,
    headRatio: 0.30,
    legRatio: 0.68,
    armRatio: 0.56,
    sex: 0.5,
    muscularity: 0.14,
    shoulderWidth: 0.74,
    hipWidth: 0.72,
    eyeYRatio: 0.44,
    eyeSeparationRatio: 0.46,
    eyeWidthRatio: 0.28,
    mouthYRatio: 0.14,
    skinColor: "#8fb888"
  }
};

export const BONE_NAMES = [
  "Hips", "Spine", "Chest", "Neck", "Head",
  "LeftUpperArm", "LeftForearm", "RightUpperArm", "RightForearm",
  "LeftThigh", "LeftCalf", "RightThigh", "RightCalf"
];

// Euler angles in degrees [x, y, z]
export const BUILTIN_POSES = {
  "Standing": {
    Hips: [0, 0, 0],
    Spine: [0, 0, 0],
    Chest: [0, 0, 0],
    Neck: [0, 0, 0],
    Head: [0, 0, 0],
    LeftUpperArm: [0, 0, 8],
    LeftForearm: [-8, 0, 0],
    RightUpperArm: [0, 0, -8],
    RightForearm: [-8, 0, 0],
    LeftThigh: [0, 0, -2],
    LeftCalf: [0, 0, 0],
    RightThigh: [0, 0, 2],
    RightCalf: [0, 0, 0]
  },
  "Sitting": {
    Hips: [-8, 0, 0],
    Spine: [6, 0, 0],
    Chest: [4, 0, 0],
    Neck: [0, 0, 0],
    Head: [0, 0, 0],
    LeftUpperArm: [-25, 0, 12],
    LeftForearm: [-55, 0, 0],
    RightUpperArm: [-25, 0, -12],
    RightForearm: [-55, 0, 0],
    LeftThigh: [-88, 0, -4],
    LeftCalf: [88, 0, 0],
    RightThigh: [-88, 0, 4],
    RightCalf: [88, 0, 0]
  },
  "Da Vinci Pose": {
    Hips: [0, 0, 0],
    Spine: [0, 0, 0],
    Chest: [0, 0, 0],
    Neck: [0, 0, 0],
    Head: [0, 0, 0],
    LeftUpperArm: [0, 0, 90],
    LeftForearm: [0, 0, 0],
    RightUpperArm: [0, 0, -90],
    RightForearm: [0, 0, 0],
    LeftThigh: [0, 0, -22],
    LeftCalf: [0, 0, 0],
    RightThigh: [0, 0, 22],
    RightCalf: [0, 0, 0]
  },
  "Bomb": {
    Hips: [22, 0, 0],
    Spine: [24, 0, 0],
    Chest: [22, 0, 0],
    Neck: [12, 0, 0],
    Head: [10, 0, 0],
    LeftUpperArm: [-65, 18, 12],
    LeftForearm: [-95, 0, 0],
    RightUpperArm: [-65, -18, -12],
    RightForearm: [-95, 0, 0],
    LeftThigh: [-138, 0, -6],
    LeftCalf: [142, 0, 0],
    RightThigh: [-138, 0, 6],
    RightCalf: [142, 0, 0]
  },
  "Karate": {
    Hips: [0, -35, 0],
    Spine: [0, 15, 0],
    Chest: [0, 15, 0],
    Neck: [0, 10, 0],
    Head: [0, 10, 0],
    LeftUpperArm: [-55, 0, 22],
    LeftForearm: [-95, 0, 0],
    RightUpperArm: [15, 0, -25],
    RightForearm: [-105, 0, 0],
    LeftThigh: [-35, 0, -14],
    LeftCalf: [35, 0, 0],
    RightThigh: [28, 0, 14],
    RightCalf: [12, 0, 0]
  },
  "Defensive": {
    Hips: [8, -25, 0],
    Spine: [10, 10, 0],
    Chest: [12, 10, 0],
    Neck: [-8, 12, 0],
    Head: [-6, 8, 0],
    LeftUpperArm: [-78, 25, 12],
    LeftForearm: [-125, 0, 0],
    RightUpperArm: [-70, -25, -14],
    RightForearm: [-130, 0, 0],
    LeftThigh: [-24, 0, -10],
    LeftCalf: [32, 0, 0],
    RightThigh: [18, 0, 12],
    RightCalf: [28, 0, 0]
  }
};
