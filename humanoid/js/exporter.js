import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportSettingsJSON(stateSnapshot, filename = "humanoid-settings.json") {
  const payload = {
    app: "Humanoid",
    version: 1,
    exportedAt: new Date().toISOString(),
    ...stateSnapshot
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  downloadBlob(blob, filename);
}

export function exportSceneGLB(targetObject, filename = "humanoid-model.glb") {
  const exporter = new GLTFExporter();
  exporter.parse(
    targetObject,
    (gltfBuffer) => {
      const blob = new Blob([gltfBuffer], { type: "model/gltf-binary" });
      downloadBlob(blob, filename);
    },
    (err) => {
      console.error("GLTFExporter error:", err);
      alert("Failed to export .glb. Check console for details.");
    },
    { binary: true }
  );
}
