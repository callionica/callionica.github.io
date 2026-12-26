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
