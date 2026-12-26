export const PARAM_SCHEMA = [
  { key: "height", label: "Total Height (m)", min: 1.0, max: 2.5, step: 0.01, default: 1.78 },
  { key: "scale", label: "Viewport Scale", min: 0.6, max: 1.6, step: 0.02, default: 1.0 },
  { key: "headRatio", label: "Head / Height Ratio", min: 0.10, max: 0.25, step: 0.005, default: 0.130 },
  { key: "legRatio", label: "Legs / Height Ratio", min: 0.40, max: 0.58, step: 0.005, default: 0.485 },
  { key: "armRatio", label: "Arms / Height Ratio", min: 0.28, max: 0.46, step: 0.005, default: 0.340 },
  { key: "sex", label: "Sex (0 Fem - 1 Masc)", min: 0, max: 1, step: 0.02, default: 1.0 },
  { key: "muscularity", label: "Muscularity", min: 0.1, max: 1.5, step: 0.02, default: 0.55 },
  { key: "shoulderWidth", label: "Shoulder Width", min: 0.7, max: 1.6, step: 0.02, default: 1.05 },
  { key: "hipWidth", label: "Hip Width", min: 0.7, max: 1.5, step: 0.02, default: 0.95 },
  { key: "skinHue", label: "Skin Tone Hue", min: 0, max: 360, step: 1, default: 26 },
  { key: "skinLightness", label: "Skin Lightness", min: 25, max: 85, step: 1, default: 64 }
];

export const MODEL_PRESETS = {
  "Adult Man": {
    height: 1.80,
    scale: 1.0,
    headRatio: 0.130,
    legRatio: 0.485,
    armRatio: 0.340,
    sex: 1.0,
    muscularity: 0.60,
    shoulderWidth: 1.08,
    hipWidth: 0.92,
    skinHue: 25,
    skinLightness: 62
  },
  "Adult Woman": {
    height: 1.66,
    scale: 1.0,
    headRatio: 0.132,
    legRatio: 0.495,
    armRatio: 0.330,
    sex: 0.0,
    muscularity: 0.35,
    shoulderWidth: 0.88,
    hipWidth: 1.12,
    skinHue: 24,
    skinLightness: 68
  },
  "Hench Beast": {
    height: 2.12,
    scale: 1.12,
    headRatio: 0.112,
    legRatio: 0.465,
    armRatio: 0.365,
    sex: 1.0,
    muscularity: 1.45,
    shoulderWidth: 1.46,
    hipWidth: 1.04,
    skinHue: 20,
    skinLightness: 52
  },
  "Roswell": {
    height: 1.32,
    scale: 0.95,
    headRatio: 0.215,
    legRatio: 0.515,
    armRatio: 0.415,
    sex: 0.5,
    muscularity: 0.14,
    shoulderWidth: 0.74,
    hipWidth: 0.72,
    skinHue: 105,
    skinLightness: 65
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
