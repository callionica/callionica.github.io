import {
  PARAM_SCHEMA,
  MODEL_PRESETS,
  BONE_NAMES,
  BUILTIN_POSES
} from "./presets.js";
import { RendererPipeline } from "./rendererPipeline.js";
import { HumanoidBuilder } from "./humanoidBuilder.js";
import { LightingEngine } from "./lightingEngine.js";
import { exportSettingsJSON, exportSceneGLB } from "./exporter.js";

const STORAGE_KEY = "humanoid_custom_poses_v1";

function loadCustomPoses() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
  } catch {
    return {};
  }
}

const state = {
  renderMode: "cartoon-outline",
  presetName: "Adult Man",
  params: { ...MODEL_PRESETS["Adult Man"] },
  poseName: "Standing",
  pose: structuredClone(BUILTIN_POSES["Standing"]),
  customPoses: loadCustomPoses(),
  proxyMode: "humanoid",
  headGroupOpen: true,
  handGroupOpen: true
};

const viewport = document.getElementById("viewport");
const pipeline = new RendererPipeline(viewport);
const builder = new HumanoidBuilder(pipeline);
const lighting = new LightingEngine(pipeline.scene);

// --- Collapsible Panel (collapsed by default on thin screens) ---
const uiPanel = document.getElementById("ui-panel");
const panelToggleBtn = document.getElementById("panel-toggle-btn");

function setPanelCollapsed(collapsed) {
  uiPanel.classList.toggle("collapsed", collapsed);
  panelToggleBtn.setAttribute("aria-expanded", String(!collapsed));
  panelToggleBtn.innerHTML = collapsed ? "&#9656;" : "&#9662;";
  panelToggleBtn.title = collapsed ? "Expand Panel" : "Collapse Panel";
}

panelToggleBtn.addEventListener("click", () => {
  setPanelCollapsed(!uiPanel.classList.contains("collapsed"));
});

setPanelCollapsed(window.innerWidth <= 768);

// --- Render Mode Switcher ---
const renderModeSelect = document.getElementById("render-mode-select");
renderModeSelect.addEventListener("change", () => {
  state.renderMode = renderModeSelect.value;
  pipeline.setMode(state.renderMode);
  builder.build(state.params, state.pose);
});

// --- Tabs ---
document.querySelectorAll(".tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
    document.querySelectorAll(".tab-content").forEach((c) => c.classList.remove("active"));
    btn.classList.add("active");
    document.getElementById(`tab-${btn.dataset.tab}`).classList.add("active");
  });
});

// --- Model & Preset UI ---
const presetSelect = document.getElementById("preset-select");
const paramSlidersEl = document.getElementById("param-sliders");
const humanoidControlsFieldset = document.getElementById("humanoid-controls");
const proxySelect = document.getElementById("proxy-select");

Object.keys(MODEL_PRESETS).forEach((name) => {
  const opt = document.createElement("option");
  opt.value = name;
  opt.textContent = name;
  presetSelect.appendChild(opt);
});

function createParamControl(def) {
  const val = state.params[def.key] ?? def.default;
  state.params[def.key] = val;

  const wrap = document.createElement("div");
  wrap.className = "control-group";

  if (def.type === "select") {
    const optsHtml = (def.options || [])
      .map((o) => `<option value="${o.value}" ${o.value === val ? "selected" : ""}>${o.label}</option>`)
      .join("");
    wrap.innerHTML = `
      <label for="param-${def.key}">
        <span>${def.label}</span>
      </label>
      <select id="param-${def.key}">${optsHtml}</select>
    `;
    const select = wrap.querySelector("select");
    select.addEventListener("change", () => {
      state.params[def.key] = select.value;
      builder.build(state.params, state.pose);
    });
  } else if (def.type === "color") {
    wrap.innerHTML = `
      <label>
        <span>${def.label}</span>
        <span id="val-${def.key}">${val}</span>
      </label>
      <input type="color" id="param-${def.key}" value="${val}" style="width:100%; height:30px; border:1px solid #323846; border-radius:6px; background:#121418; cursor:pointer;" />
    `;
    const input = wrap.querySelector("input");
    input.addEventListener("input", () => {
      state.params[def.key] = input.value;
      document.getElementById(`val-${def.key}`).textContent = input.value;
      builder.build(state.params, state.pose);
    });
  } else {
    const decimals = def.step < 0.01 ? 3 : 2;
    wrap.innerHTML = `
      <label>
        <span>${def.label}</span>
        <span id="val-${def.key}">${Number(val).toFixed(decimals)}</span>
      </label>
      <input type="range" id="param-${def.key}" min="${def.min}" max="${def.max}" step="${def.step}" value="${val}" />
    `;
    const input = wrap.querySelector("input");
    input.addEventListener("input", () => {
      state.params[def.key] = parseFloat(input.value);
      document.getElementById(`val-${def.key}`).textContent = state.params[def.key].toFixed(decimals);
      builder.build(state.params, state.pose);
    });
  }

  return wrap;
}


function buildCollapsibleGroup(title, defs, isOpen, onToggle) {
  const details = document.createElement("details");
  details.className = "param-group-details";
  details.open = isOpen;

  const summary = document.createElement("summary");
  summary.textContent = title;
  details.appendChild(summary);

  const inner = document.createElement("div");
  inner.className = "param-group-body";
  for (const def of defs) {
    inner.appendChild(createParamControl(def));
  }
  details.appendChild(inner);

  details.addEventListener("toggle", () => onToggle(details.open));
  return details;
}

function renderParamSliders() {
  paramSlidersEl.innerHTML = "";

  const bodyParams = PARAM_SCHEMA.filter((d) => !d.group);
  const headParams = PARAM_SCHEMA.filter((d) => d.group === "head");
  const handParams = PARAM_SCHEMA.filter((d) => d.group === "hand");

  for (const def of bodyParams) {
    paramSlidersEl.appendChild(createParamControl(def));
  }

  if (headParams.length > 0) {
    paramSlidersEl.appendChild(
      buildCollapsibleGroup("Head & Face Settings", headParams, state.headGroupOpen, (open) => {
        state.headGroupOpen = open;
      })
    );
  }

  if (handParams.length > 0) {
    paramSlidersEl.appendChild(
      buildCollapsibleGroup("Hand Settings", handParams, state.handGroupOpen, (open) => {
        state.handGroupOpen = open;
      })
    );
  }
}

presetSelect.addEventListener("change", () => {
  state.presetName = presetSelect.value;
  state.params = { ...MODEL_PRESETS[state.presetName] };
  renderParamSliders();
  builder.build(state.params, state.pose);
});

proxySelect.addEventListener("change", () => {
  state.proxyMode = proxySelect.value;
  humanoidControlsFieldset.disabled = state.proxyMode !== "humanoid";
  builder.setProxyMode(state.proxyMode);
});

// --- Pose UI ---
const poseSelect = document.getElementById("pose-select");
const jointSlidersEl = document.getElementById("joint-sliders");

function getAllPoses() {
  return { ...BUILTIN_POSES, ...state.customPoses };
}

function populatePoseSelect() {
  const all = getAllPoses();
  poseSelect.innerHTML = "";
  Object.keys(all).forEach((name) => {
    const opt = document.createElement("option");
    opt.value = name;
    opt.textContent = state.customPoses[name] ? `${name} (Custom)` : name;
    if (name === state.poseName) opt.selected = true;
    poseSelect.appendChild(opt);
  });
}

function renderJointSliders() {
  jointSlidersEl.innerHTML = "";
  const axes = ["X (Pitch)", "Y (Yaw)", "Z (Roll)"];

  for (const bone of BONE_NAMES) {
    if (!state.pose[bone]) state.pose[bone] = [0, 0, 0];
    const angles = state.pose[bone];
    const card = document.createElement("div");
    card.className = "joint-card";
    card.innerHTML = `<div class="joint-card-title">${bone}</div>`;

    axes.forEach((axisLabel, idx) => {
      const row = document.createElement("div");
      row.className = "control-group";
      row.innerHTML = `
        <label><span>${axisLabel}</span><span>${angles[idx]}°</span></label>
        <input type="range" min="-175" max="175" step="1" value="${angles[idx]}" />
      `;
      const slider = row.querySelector("input");
      const valSpan = row.querySelectorAll("span")[1];
      slider.addEventListener("input", () => {
        state.pose[bone][idx] = parseFloat(slider.value);
        valSpan.textContent = `${state.pose[bone][idx]}°`;
        builder.applyPose(state.pose);
      });
      card.appendChild(row);
    });

    jointSlidersEl.appendChild(card);
  }
}

poseSelect.addEventListener("change", () => {
  const all = getAllPoses();
  state.poseName = poseSelect.value;
  state.pose = structuredClone(all[state.poseName]);
  renderJointSliders();
  builder.applyPose(state.pose);
});

document.getElementById("save-pose-btn").addEventListener("click", () => {
  const input = document.getElementById("new-pose-name");
  const name = input.value.trim();
  if (!name) return alert("Enter a name for the custom pose.");
  state.customPoses[name] = structuredClone(state.pose);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state.customPoses));
  state.poseName = name;
  input.value = "";
  populatePoseSelect();
});

// --- Lighting UI ---
const sunEnabled = document.getElementById("sun-enabled");
const sunDate = document.getElementById("sun-date");
const sunTime = document.getElementById("sun-time");
const sunTimeVal = document.getElementById("sun-time-val");
const sunLat = document.getElementById("sun-lat");
const sunLon = document.getElementById("sun-lon");

sunDate.value = new Date().toISOString().slice(0, 10);

function syncSun() {
  const mins = parseInt(sunTime.value, 10);
  const hh = String(Math.floor(mins / 60)).padStart(2, "0");
  const mm = String(mins % 60).padStart(2, "0");
  sunTimeVal.textContent = `${hh}:${mm}`;

  lighting.sunLight.visible = sunEnabled.checked;
  if (sunEnabled.checked) {
    lighting.updateSun(
      sunDate.value,
      mins,
      parseFloat(sunLat.value) || 0,
      parseFloat(sunLon.value) || 0
    );
  }
}

[sunEnabled, sunDate, sunTime, sunLat, sunLon].forEach((el) =>
  el.addEventListener("input", syncSun)
);

// Studio semantic lights
const studioUi = document.getElementById("studio-lights-ui");
Object.entries(lighting.studioLights).forEach(([key, cfg]) => {
  const card = document.createElement("div");
  card.className = "joint-card";
  card.innerHTML = `
    <div class="control-group checkbox">
      <input type="checkbox" id="light-en-${key}" ${cfg.enabled ? "checked" : ""} />
      <label for="light-en-${key}"><strong>${cfg.label}</strong></label>
    </div>
    <div class="control-group two-col">
      <div>
        <label>Intensity</label>
        <input type="range" id="light-int-${key}" min="0" max="8" step="0.1" value="${cfg.intensity}" />
      </div>
      <div>
        <label>Color</label>
        <input type="color" id="light-col-${key}" value="${cfg.color}" />
      </div>
    </div>
  `;
  studioUi.appendChild(card);

  card.querySelector(`#light-en-${key}`).addEventListener("change", (e) => {
    cfg.light.visible = e.target.checked;
  });
  card.querySelector(`#light-int-${key}`).addEventListener("input", (e) => {
    cfg.light.intensity = parseFloat(e.target.value);
  });
  card.querySelector(`#light-col-${key}`).addEventListener("input", (e) => {
    cfg.light.color.set(e.target.value);
  });
});

// Fire controls
const fireEnabled = document.getElementById("fire-enabled");
const fireIntensity = document.getElementById("fire-intensity");
fireEnabled.addEventListener("change", () => {
  lighting.fireEnabled = fireEnabled.checked;
});
fireIntensity.addEventListener("input", () => {
  lighting.fireBaseIntensity = parseFloat(fireIntensity.value);
});

// --- Export / Import ---
function buildSnapshot() {
  return {
    renderMode: state.renderMode,
    presetName: state.presetName,
    params: { ...state.params },
    poseName: state.poseName,
    pose: structuredClone(state.pose),
    customPoses: structuredClone(state.customPoses),
    lighting: {
      sunEnabled: sunEnabled.checked,
      sunDate: sunDate.value,
      sunTime: parseInt(sunTime.value, 10),
      sunLat: parseFloat(sunLat.value),
      sunLon: parseFloat(sunLon.value),
      fireEnabled: fireEnabled.checked,
      fireIntensity: parseFloat(fireIntensity.value)
    }
  };
}

document.getElementById("export-json-btn").addEventListener("click", () => {
  exportSettingsJSON(buildSnapshot());
});

document.getElementById("import-json-input").addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (data.renderMode) {
      state.renderMode = data.renderMode;
      renderModeSelect.value = state.renderMode;
      pipeline.setMode(state.renderMode);
    }
    if (data.params) state.params = { ...state.params, ...data.params };
    if (data.presetName) {
      state.presetName = data.presetName;
      if (MODEL_PRESETS[state.presetName]) {
        presetSelect.value = state.presetName;
      }
    }
    if (data.customPoses) {
      state.customPoses = { ...state.customPoses, ...data.customPoses };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state.customPoses));
    }
    if (data.pose) state.pose = structuredClone(data.pose);
    if (data.poseName) state.poseName = data.poseName;

    if (data.lighting) {
      sunEnabled.checked = !!data.lighting.sunEnabled;
      if (data.lighting.sunDate) sunDate.value = data.lighting.sunDate;
      if (typeof data.lighting.sunTime === "number") sunTime.value = data.lighting.sunTime;
      if (typeof data.lighting.sunLat === "number") sunLat.value = data.lighting.sunLat;
      if (typeof data.lighting.sunLon === "number") sunLon.value = data.lighting.sunLon;
      fireEnabled.checked = !!data.lighting.fireEnabled;
      lighting.fireEnabled = fireEnabled.checked;
      if (typeof data.lighting.fireIntensity === "number") {
        fireIntensity.value = data.lighting.fireIntensity;
        lighting.fireBaseIntensity = data.lighting.fireIntensity;
      }
      syncSun();
    }

    renderParamSliders();
    populatePoseSelect();
    renderJointSliders();
    builder.build(state.params, state.pose);
  } catch (err) {
    alert("Invalid Humanoid JSON file.");
    console.error(err);
  }
});

document.getElementById("export-glb-btn").addEventListener("click", () => {
  const prevMode = pipeline.mode;
  if (prevMode === "cartoon-outline" || prevMode === "wireframe") {
    pipeline.setMode("realistic-pbr");
  }

  builder.build(state.params, state.pose, { exportMode: true });

  const exporter = new GLTFExporter();
  const target = state.proxyMode === "humanoid" ? builder.humanoidGroup : builder.proxyGroup;

  exporter.parse(
    target,
    (gltf) => {
      const blob = new Blob([gltf], { type: "model/gltf-binary" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      const safeName = state.presetName.toLowerCase().replace(/\s+/g, "_");
      a.download = `${safeName}_${state.proxyMode}_blender.glb`;
      a.click();
      URL.revokeObjectURL(url);

      pipeline.setMode(prevMode);
      builder.build(state.params, state.pose);
    },
    (err) => {
      console.error("GLB Export failed:", err);
      pipeline.setMode(prevMode);
      builder.build(state.params, state.pose);
    },
    { binary: true }
  );
});

document.getElementById("export-blender-bundle-btn").addEventListener("click", () => {
  const slug = state.presetName.toLowerCase().replace(/\s+/g, "-");
  const wasProxy = state.proxyMode !== "humanoid";
  if (wasProxy) builder.setProxyMode("humanoid");
  exportSceneGLB(builder.humanoidGroup, `humanoid-${slug}.glb`);
  if (wasProxy) builder.setProxyMode(state.proxyMode);
  exportSettingsJSON(buildSnapshot(), `humanoid-${slug}-blender.json`);
});

// --- Boot ---
pipeline.setMode(state.renderMode);
renderParamSliders();
populatePoseSelect();
renderJointSliders();
syncSun();
builder.build(state.params, state.pose);

const startTime = performance.now();
function animate(now) {
  requestAnimationFrame(animate);
  lighting.update((now - startTime) * 0.001);
  pipeline.render();
}
requestAnimationFrame(animate);
