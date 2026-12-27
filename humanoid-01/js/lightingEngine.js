import * as THREE from "three";

export class LightingEngine {
  constructor(scene) {
    this.scene = scene;
    this.lightGroup = new THREE.Group();
    this.lightGroup.name = "LightingRig";
    this.scene.add(this.lightGroup);

    // Subtle ambient base
    this.ambient = new THREE.HemisphereLight(0xbcd4ff, 0x2b2623, 0.25);
    this.lightGroup.add(this.ambient);

    // 1. Astronomical Sun Light
    this.sunLight = new THREE.DirectionalLight(0xfff4e0, 2.2);
    this.sunLight.name = "SunLight";
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 0.5;
    this.sunLight.shadow.camera.far = 25;
    const d = 3.5;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.lightGroup.add(this.sunLight);

    // 2. Semantic Theatre / Studio Lights
    this.studioLights = {
      key: {
        label: "Key Light (Front-Right)",
        enabled: true,
        intensity: 1.6,
        color: "#fff5e8",
        light: new THREE.DirectionalLight(0xfff5e8, 1.6)
      },
      fill: {
        label: "Fill Light (Front-Left Soft)",
        enabled: true,
        intensity: 0.7,
        color: "#cfe2ff",
        light: new THREE.DirectionalLight(0xcfe2ff, 0.7)
      },
      rim: {
        label: "Rim / Backlight",
        enabled: true,
        intensity: 1.2,
        color: "#a8d0ff",
        light: new THREE.DirectionalLight(0xa8d0ff, 1.2)
      },
      spot: {
        label: "Theatre Overhead Spotlight",
        enabled: false,
        intensity: 4.5,
        color: "#ffe6b8",
        light: new THREE.SpotLight(0xffe6b8, 4.5, 12, Math.PI / 6, 0.45, 1.2)
      }
    };

    this.studioLights.key.light.position.set(2.8, 3.4, 3.0);
    this.studioLights.key.light.castShadow = true;

    this.studioLights.fill.light.position.set(-3.2, 2.0, 2.4);
    this.studioLights.rim.light.position.set(-1.5, 3.0, -3.5);

    this.studioLights.spot.light.position.set(0, 4.5, 0.6);
    this.studioLights.spot.light.target.position.set(0, 0.9, 0);
    this.studioLights.spot.light.castShadow = true;
    this.lightGroup.add(this.studioLights.spot.light.target);

    for (const [key, cfg] of Object.entries(this.studioLights)) {
      cfg.light.name = `Studio_${key}`;
      cfg.light.visible = cfg.enabled;
      this.lightGroup.add(cfg.light);
    }

    // 3. Bonfire / Torch Point Light
    this.fireEnabled = false;
    this.fireBaseIntensity = 3.5;
    this.fireLight = new THREE.PointLight(0xff6b1a, 0, 8, 1.6);
    this.fireLight.name = "BonfireLight";
    this.fireLight.position.set(0.95, 0.45, 1.15);
    this.fireLight.castShadow = true;
    this.lightGroup.add(this.fireLight);
  }

  // NOAA / Meeus solar position approximation
  updateSun(dateStr, minutesOfDay, latDeg, lonDeg) {
    const date = dateStr ? new Date(`${dateStr}T00:00:00Z`) : new Date();
    const startOfYear = new Date(Date.UTC(date.getUTCFullYear(), 0, 0));
    const dayOfYear = Math.floor((date - startOfYear) / 86400000);

    const hours = minutesOfDay / 60;
    const gamma = ((2 * Math.PI) / 365) * (dayOfYear - 1 + (hours - 12) / 24);

    // Solar declination (radians)
    const decl =
      0.006918 -
      0.399912 * Math.cos(gamma) +
      0.070257 * Math.sin(gamma) -
      0.006758 * Math.cos(2 * gamma) +
      0.000907 * Math.sin(2 * gamma);

    // Equation of time (minutes)
    const eqTime =
      229.18 *
      (0.000075 +
        0.001868 * Math.cos(gamma) -
        0.032077 * Math.sin(gamma) -
        0.014615 * Math.cos(2 * gamma) -
        0.040849 * Math.sin(2 * gamma));

    const timeOffset = eqTime + 4 * lonDeg;
    const trueSolarTime = minutesOfDay + timeOffset;
    const hourAngleRad = ((trueSolarTime / 4 - 180) * Math.PI) / 180;
    const latRad = (latDeg * Math.PI) / 180;

    const sinAlt =
      Math.sin(latRad) * Math.sin(decl) +
      Math.cos(latRad) * Math.cos(decl) * Math.cos(hourAngleRad);
    const elevation = Math.asin(Math.max(-1, Math.min(1, sinAlt)));

    const cosAz =
      (Math.sin(decl) - Math.sin(elevation) * Math.sin(latRad)) /
      (Math.cos(elevation) * Math.cos(latRad) + 1e-6);
    let azimuth = Math.acos(Math.max(-1, Math.min(1, cosAz)));
    if (hourAngleRad > 0) azimuth = 2 * Math.PI - azimuth;

    const dist = 8;
    const y = Math.sin(elevation) * dist;
    const horiz = Math.cos(elevation) * dist;
    const x = Math.sin(azimuth) * horiz;
    const z = -Math.cos(azimuth) * horiz;

    this.sunLight.position.set(x, Math.max(y, -1), z);

    // Warm golden hour tint near horizon, dim below horizon
    const elevDeg = (elevation * 180) / Math.PI;
    if (elevDeg <= -2) {
      this.sunLight.intensity = 0;
    } else if (elevDeg < 15) {
      const t = Math.max(0, (elevDeg + 2) / 17);
      this.sunLight.intensity = 0.4 + t * 1.8;
      this.sunLight.color.setHSL(0.08 + t * 0.04, 0.85, 0.62 + t * 0.33);
    } else {
      this.sunLight.intensity = 2.3;
      this.sunLight.color.setHex(0xfff7ea);
    }
  }

  update(elapsedSeconds) {
    if (!this.fireEnabled) {
      this.fireLight.visible = false;
      return;
    }
    this.fireLight.visible = true;
    const flicker =
      Math.sin(elapsedSeconds * 11.3) * 0.18 +
      Math.sin(elapsedSeconds * 23.7) * 0.11 +
      Math.cos(elapsedSeconds * 5.1) * 0.14;

    this.fireLight.intensity = Math.max(0.2, this.fireBaseIntensity * (1 + flicker));
    this.fireLight.position.x = 0.95 + Math.sin(elapsedSeconds * 7.2) * 0.04;
    this.fireLight.position.y = 0.45 + Math.cos(elapsedSeconds * 9.4) * 0.04;
    this.fireLight.color.setHSL(0.065 + flicker * 0.02, 0.95, 0.55);
  }
}
