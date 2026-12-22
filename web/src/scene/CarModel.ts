import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { Team } from "../types";

export interface BuiltCarModel {
  root: THREE.Group;
  flameGroup: THREE.Group;
  frontWheelPivots: THREE.Group[];
  wheelMeshes: THREE.Object3D[];
}

const COLOR_BLUE = 0x0066ff;
const COLOR_BLUE_DARK = 0x0047cc;
const COLOR_ORANGE = 0xff5a00;
const COLOR_ORANGE_DARK = 0xd93800;
const COLOR_INK = 0x0f172a;
const COLOR_WHITE = 0xffffff;
const COLOR_CHASSIS = 0x374151;
const COLOR_RUBBER = 0x3a4150;
const COLOR_METAL = 0xdbe3ec;
const COLOR_ALLOY = 0xf4f7fb;
const COLOR_VISOR = 0x263244;
const COLOR_HEADLIGHT = 0xfffbeb;
const COLOR_TAILLIGHT = 0xff2233;

interface BakedCarVariant {
  bodyGeo: THREE.BufferGeometry;
  lightsGeo: THREE.BufferGeometry;
  edgesGeo: THREE.BufferGeometry;
  frontWheelGeo: THREE.BufferGeometry;
  rearWheelGeo: THREE.BufferGeometry;
}

interface SharedCarAssets {
  bodyMat: THREE.MeshStandardMaterial;
  wheelMat: THREE.MeshStandardMaterial;
  lightsMat: THREE.MeshBasicMaterial;
  inkEdgeMat: THREE.LineBasicMaterial;
  flameMats: Record<Team, { outer: THREE.MeshBasicMaterial; inner: THREE.MeshBasicMaterial }>;
  mergedOuterFlameGeo: THREE.BufferGeometry;
  mergedInnerFlameGeo: THREE.BufferGeometry;
  variants: Record<Team, BakedCarVariant[]>;
}

let sharedAssets: SharedCarAssets | null = null;

const _mat4 = new THREE.Matrix4();
const _quat = new THREE.Quaternion();
const _euler = new THREE.Euler();
const _pos = new THREE.Vector3();
const _scale = new THREE.Vector3(1, 1, 1);
const _col = new THREE.Color();

/**
 * Clones, transforms, converts to non-indexed (position + normal + linear vertex color)
 * so heterogeneous primitives merge into 1 single draw call cleanly.
 */
function bakePart(
  src: THREE.BufferGeometry,
  hex: number,
  px = 0,
  py = 0,
  pz = 0,
  rx = 0,
  ry = 0,
  rz = 0
): THREE.BufferGeometry {
  const g = src.index ? src.toNonIndexed() : src.clone();
  if (px !== 0 || py !== 0 || pz !== 0 || rx !== 0 || ry !== 0 || rz !== 0) {
    _pos.set(px, py, pz);
    _euler.set(rx, ry, rz);
    _quat.setFromEuler(_euler);
    _mat4.compose(_pos, _quat, _scale);
    g.applyMatrix4(_mat4);
  }
  if (!g.attributes.normal) g.computeVertexNormals();
  // Strip any extra attributes (uv, etc.) so all merged parts share the exact same attribute layout
  for (const name of Object.keys(g.attributes)) {
    if (name !== "position" && name !== "normal") {
      g.deleteAttribute(name);
    }
  }
  const count = g.attributes.position.count;
  const colors = new Float32Array(count * 3);
  _col.setHex(hex);
  for (let i = 0; i < count; i++) {
    colors[i * 3] = _col.r;
    colors[i * 3 + 1] = _col.g;
    colors[i * 3 + 2] = _col.b;
  }
  g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  return g;
}

function bakeEdgePart(
  edges: THREE.EdgesGeometry,
  px = 0,
  py = 0,
  pz = 0,
  rx = 0,
  ry = 0,
  rz = 0
): THREE.BufferGeometry {
  const g = edges.clone();
  if (px !== 0 || py !== 0 || pz !== 0 || rx !== 0 || ry !== 0 || rz !== 0) {
    _pos.set(px, py, pz);
    _euler.set(rx, ry, rz);
    _quat.setFromEuler(_euler);
    _mat4.compose(_pos, _quat, _scale);
    g.applyMatrix4(_mat4);
  }
  return g;
}

function mustMerge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!merged) {
    throw new Error("CarModel: mergeGeometries failed");
  }
  return merged;
}

function buildMergedWheel(radius: number, width: number, hubHex: number): THREE.BufferGeometry {
  const tire = new THREE.CylinderGeometry(radius, radius, width, 18);
  tire.rotateX(Math.PI / 2);
  const rim = new THREE.CylinderGeometry(radius * 0.62, radius * 0.62, width + 0.015, 14);
  rim.rotateX(Math.PI / 2);
  const spokeH = new THREE.BoxGeometry(radius * 1.05, radius * 0.24, width + 0.025);
  const spokeV = new THREE.BoxGeometry(radius * 0.24, radius * 1.05, width + 0.025);
  const hub = new THREE.CylinderGeometry(radius * 0.22, radius * 0.22, width + 0.035, 10);
  hub.rotateX(Math.PI / 2);

  const merged = mustMerge([
    bakePart(tire, COLOR_RUBBER),
    bakePart(rim, COLOR_ALLOY),
    bakePart(spokeH, COLOR_CHASSIS),
    bakePart(spokeV, COLOR_CHASSIS),
    bakePart(hub, hubHex),
  ]);
  tire.dispose();
  rim.dispose();
  spokeH.dispose();
  spokeV.dispose();
  hub.dispose();
  return merged;
}

function getSharedCarAssets(): SharedCarAssets {
  if (sharedAssets) return sharedAssets;

  // Base sculpted fuselage & aero primitives (disposed after baking into merged variant buffers!)
  const bodyShape = new THREE.Shape();
  bodyShape.moveTo(-0.76, 0.12);
  bodyShape.lineTo(0.72, 0.1);
  bodyShape.lineTo(0.84, 0.18);
  bodyShape.lineTo(0.76, 0.29);
  bodyShape.lineTo(0.32, 0.37);
  bodyShape.lineTo(0.06, 0.62);
  bodyShape.lineTo(-0.34, 0.62);
  bodyShape.lineTo(-0.62, 0.42);
  bodyShape.lineTo(-0.78, 0.34);
  bodyShape.closePath();

  const bodyWidth = 0.64;
  const bodyGeo = new THREE.ExtrudeGeometry(bodyShape, {
    depth: bodyWidth,
    bevelEnabled: true,
    bevelThickness: 0.045,
    bevelSize: 0.035,
    bevelSegments: 2,
  });
  bodyGeo.translate(0, 0, -bodyWidth / 2);

  const podShape = new THREE.Shape();
  podShape.moveTo(-0.28, 0.08);
  podShape.lineTo(0.28, 0.08);
  podShape.lineTo(0.22, 0.31);
  podShape.lineTo(-0.24, 0.34);
  podShape.closePath();
  const podGeo = new THREE.ExtrudeGeometry(podShape, {
    depth: 0.13,
    bevelEnabled: true,
    bevelThickness: 0.025,
    bevelSize: 0.02,
    bevelSegments: 2,
  });

  const tubGeo = new THREE.BoxGeometry(1.48, 0.11, 0.72);
  const splitterGeo = new THREE.BoxGeometry(0.18, 0.08, 0.84);
  const sideDecalGeo = new THREE.BoxGeometry(0.36, 0.055, 0.02);
  const windshieldGeo = new THREE.BoxGeometry(0.32, 0.035, 0.54);
  const sideWinGeo = new THREE.BoxGeometry(0.42, 0.16, 0.03);
  const hoodStripe0 = new THREE.BoxGeometry(0.44, 0.02, 0.18);
  const roofStripe0 = new THREE.BoxGeometry(0.4, 0.025, 0.22);
  const hoodStripe1 = new THREE.BoxGeometry(0.44, 0.02, 0.075);
  const roofStripe1 = new THREE.BoxGeometry(0.4, 0.025, 0.085);
  const roofCap2 = new THREE.BoxGeometry(0.41, 0.028, 0.56);
  const noseBand2 = new THREE.BoxGeometry(0.14, 0.025, 0.56);
  const headlightGeo = new THREE.BoxGeometry(0.05, 0.075, 0.15);
  const tailBarGeo = new THREE.BoxGeometry(0.04, 0.055, 0.52);
  const wingBladeGeo = new THREE.BoxGeometry(0.24, 0.048, 0.94);
  const wingStripeGeo = new THREE.BoxGeometry(0.25, 0.052, 0.14);
  const pylonGeo = new THREE.BoxGeometry(0.11, 0.28, 0.045);
  const endplateGeo = new THREE.BoxGeometry(0.32, 0.16, 0.035);
  const nozzleGeo = new THREE.CylinderGeometry(0.08, 0.115, 0.22, 12);
  nozzleGeo.rotateZ(Math.PI / 2);
  const nozzleCoreGeo = new THREE.CylinderGeometry(0.065, 0.085, 0.06, 10);
  nozzleCoreGeo.rotateZ(Math.PI / 2);
  const frontAxleGeo = new THREE.CylinderGeometry(0.035, 0.035, 0.96, 8);
  frontAxleGeo.rotateX(Math.PI / 2);
  const rearAxleGeo = new THREE.CylinderGeometry(0.04, 0.04, 1.02, 8);
  rearAxleGeo.rotateX(Math.PI / 2);

  const bodyEdgesSrc = new THREE.EdgesGeometry(bodyGeo, 32);
  const splitterEdgesSrc = new THREE.EdgesGeometry(splitterGeo, 35);
  const podEdgesSrc = new THREE.EdgesGeometry(podGeo, 34);
  const wingBladeEdgesSrc = new THREE.EdgesGeometry(wingBladeGeo, 35);
  const endplateEdgesSrc = new THREE.EdgesGeometry(endplateGeo, 35);

  const sharedEdgesGeo = mustMerge([
    bakeEdgePart(bodyEdgesSrc),
    bakeEdgePart(splitterEdgesSrc, 0.82, 0.11, 0),
    bakeEdgePart(podEdgesSrc, -0.02, 0, 0.31),
    bakeEdgePart(podEdgesSrc, -0.02, 0, -0.44),
    bakeEdgePart(wingBladeEdgesSrc, -0.68, 0.72, 0, 0, 0, 0.18),
    bakeEdgePart(endplateEdgesSrc, -0.68, 0.72, 0.48, 0, 0, 0.12),
    bakeEdgePart(endplateEdgesSrc, -0.68, 0.72, -0.48, 0, 0, 0.12),
  ]);

  const sharedLightsGeo = mustMerge([
    bakePart(headlightGeo, COLOR_HEADLIGHT, 0.845, 0.22, 0.22),
    bakePart(headlightGeo, COLOR_HEADLIGHT, 0.845, 0.22, -0.22),
    bakePart(tailBarGeo, COLOR_TAILLIGHT, -0.79, 0.29, 0),
  ]);

  // Twin merged boost flame cones pivoted right at thruster nozzles (flameGroup.position.x = -0.86)
  const outerConeSrc = new THREE.ConeGeometry(0.125, 0.92, 10);
  outerConeSrc.rotateZ(Math.PI / 2);
  const innerConeSrc = new THREE.ConeGeometry(0.075, 0.58, 8);
  innerConeSrc.rotateZ(Math.PI / 2);
  const mergedOuterFlameGeo = mustMerge([
    bakePart(outerConeSrc, 0xffffff, -0.46, 0, -0.18),
    bakePart(outerConeSrc, 0xffffff, -0.46, 0, 0.18),
  ]);
  const mergedInnerFlameGeo = mustMerge([
    bakePart(innerConeSrc, 0xffffff, -0.28, 0, -0.18),
    bakePart(innerConeSrc, 0xffffff, -0.28, 0, 0.18),
  ]);
  outerConeSrc.dispose();
  innerConeSrc.dispose();

  const buildVariant = (team: Team, vMod: number): BakedCarVariant => {
    const paintHex = team === "blue" ? COLOR_BLUE : COLOR_ORANGE;
    const accentHex = team === "blue" ? COLOR_BLUE_DARK : COLOR_ORANGE_DARK;

    const parts: THREE.BufferGeometry[] = [
      // Main fuselage, chassis tub, front aero splitter
      bakePart(bodyGeo, paintHex),
      bakePart(tubGeo, COLOR_CHASSIS, 0.02, 0.08, 0),
      bakePart(splitterGeo, COLOR_CHASSIS, 0.82, 0.11, 0),
      // Side pods + white racing decals
      bakePart(podGeo, accentHex, -0.02, 0, 0.31),
      bakePart(podGeo, accentHex, -0.02, 0, -0.44),
      bakePart(sideDecalGeo, COLOR_WHITE, -0.01, 0.21, 0.465),
      bakePart(sideDecalGeo, COLOR_WHITE, -0.01, 0.21, -0.465),
      // Cockpit visor + side windows
      bakePart(windshieldGeo, COLOR_VISOR, 0.19, 0.49, 0, 0, 0, -0.77),
      bakePart(sideWinGeo, COLOR_VISOR, -0.14, 0.49, 0.355),
      bakePart(sideWinGeo, COLOR_VISOR, -0.14, 0.49, -0.355),
      // Rear wing + stripe + pylons + endplates
      bakePart(wingBladeGeo, paintHex, -0.68, 0.72, 0, 0, 0, 0.18),
      bakePart(wingStripeGeo, COLOR_WHITE, -0.68, 0.722, 0, 0, 0, 0.18),
      bakePart(pylonGeo, COLOR_CHASSIS, -0.64, 0.56, 0.24, 0, 0, 0.16),
      bakePart(pylonGeo, COLOR_CHASSIS, -0.64, 0.56, -0.24, 0, 0, 0.16),
      bakePart(endplateGeo, COLOR_WHITE, -0.68, 0.72, 0.48, 0, 0, 0.12),
      bakePart(endplateGeo, COLOR_WHITE, -0.68, 0.72, -0.48, 0, 0, 0.12),
      // Twin rocket nozzles + cores
      bakePart(nozzleGeo, COLOR_METAL, -0.78, 0.36, -0.18),
      bakePart(nozzleGeo, COLOR_METAL, -0.78, 0.36, 0.18),
      bakePart(nozzleCoreGeo, COLOR_CHASSIS, -0.87, 0.36, -0.18),
      bakePart(nozzleCoreGeo, COLOR_CHASSIS, -0.87, 0.36, 0.18),
      // Front & rear axles
      bakePart(frontAxleGeo, COLOR_METAL, 0.54, 0.1, 0),
      bakePart(rearAxleGeo, COLOR_METAL, -0.52, 0.125, 0),
    ];

    // Per-teammate racing livery stripe variant (3 distinct designs per 3v3 squad)
    if (vMod === 0) {
      parts.push(
        bakePart(hoodStripe0, COLOR_WHITE, 0.55, 0.355, 0, 0, 0, -0.18),
        bakePart(roofStripe0, COLOR_WHITE, -0.14, 0.665, 0)
      );
    } else if (vMod === 1) {
      for (const zOff of [-0.11, 0.11]) {
        parts.push(
          bakePart(hoodStripe1, COLOR_WHITE, 0.55, 0.355, zOff, 0, 0, -0.18),
          bakePart(roofStripe1, COLOR_WHITE, -0.14, 0.665, zOff)
        );
      }
    } else {
      parts.push(
        bakePart(roofCap2, COLOR_WHITE, -0.14, 0.665, 0),
        bakePart(noseBand2, COLOR_WHITE, 0.66, 0.328, 0, 0, 0, -0.2)
      );
    }

    return {
      bodyGeo: mustMerge(parts),
      lightsGeo: sharedLightsGeo,
      edgesGeo: sharedEdgesGeo,
      frontWheelGeo: buildMergedWheel(0.195, 0.19, paintHex),
      rearWheelGeo: buildMergedWheel(0.225, 0.24, paintHex),
    };
  };

  const variants: Record<Team, BakedCarVariant[]> = {
    blue: [0, 1, 2].map((v) => buildVariant("blue", v)),
    orange: [0, 1, 2].map((v) => buildVariant("orange", v)),
  };

  // Dispose temporary source primitives now that everything is merged
  for (const g of [
    bodyGeo,
    podGeo,
    tubGeo,
    splitterGeo,
    sideDecalGeo,
    windshieldGeo,
    sideWinGeo,
    hoodStripe0,
    roofStripe0,
    hoodStripe1,
    roofStripe1,
    roofCap2,
    noseBand2,
    headlightGeo,
    tailBarGeo,
    wingBladeGeo,
    wingStripeGeo,
    pylonGeo,
    endplateGeo,
    nozzleGeo,
    nozzleCoreGeo,
    frontAxleGeo,
    rearAxleGeo,
    bodyEdgesSrc,
    splitterEdgesSrc,
    podEdgesSrc,
    wingBladeEdgesSrc,
    endplateEdgesSrc,
  ]) {
    g.dispose();
  }

  sharedAssets = {
    bodyMat: new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.32,
      metalness: 0.12,
    }),
    wheelMat: new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.62,
      metalness: 0.1,
    }),
    lightsMat: new THREE.MeshBasicMaterial({ vertexColors: true }),
    inkEdgeMat: new THREE.LineBasicMaterial({
      color: COLOR_INK,
      transparent: true,
      opacity: 0.3,
    }),
    flameMats: {
      blue: {
        outer: new THREE.MeshBasicMaterial({
          color: 0x3fa9ff,
          transparent: true,
          opacity: 0.56,
          depthWrite: false,
        }),
        inner: new THREE.MeshBasicMaterial({ color: 0xffffff }),
      },
      orange: {
        outer: new THREE.MeshBasicMaterial({
          color: 0xff7a1a,
          transparent: true,
          opacity: 0.56,
          depthWrite: false,
        }),
        inner: new THREE.MeshBasicMaterial({ color: 0xfff3c4 }),
      },
    },
    mergedOuterFlameGeo,
    mergedInnerFlameGeo,
    variants,
  };

  return sharedAssets;
}

/**
 * Builds a sleek, stylized die-cast / arcade rocket-buggy car mesh using merged vertex-colored
 * geometries (~9 draw calls per car instead of ~58 — 84% reduction across a 3v3 match!).
 * Local axes: +X = nose/forward, +Y = roof/up, ±Z = left/right.
 */
export function buildStylizedCar(team: Team, variant: number): BuiltCarModel {
  const a = getSharedCarAssets();
  const vMod = ((variant % 3) + 3) % 3;
  const baked = a.variants[team][vMod];

  const root = new THREE.Group();
  const model = new THREE.Group();
  model.scale.setScalar(1.42);
  root.add(model);

  // 1. Merged chassis + fuselage + pods + wing + racing livery (1 draw call!)
  const bodyMesh = new THREE.Mesh(baked.bodyGeo, a.bodyMat);
  bodyMesh.castShadow = true;
  bodyMesh.receiveShadow = true;
  model.add(bodyMesh);

  // 2. Merged crisp editorial ink edges (1 draw call!)
  model.add(new THREE.LineSegments(baked.edgesGeo, a.inkEdgeMat));

  // 3. Merged bright headlights & tail-light bar (1 draw call!)
  model.add(new THREE.Mesh(baked.lightsGeo, a.lightsMat));

  // 4. Merged twin team-colored boost plumes pivoted right at the nozzles (2 draw calls!)
  const flameGroup = new THREE.Group();
  flameGroup.position.set(-0.86, 0.36, 0);
  const fMats = a.flameMats[team];
  flameGroup.add(
    new THREE.Mesh(a.mergedOuterFlameGeo, fMats.outer),
    new THREE.Mesh(a.mergedInnerFlameGeo, fMats.inner)
  );
  flameGroup.visible = false;
  model.add(flameGroup);

  // 5. Four merged staggered wheels (4 draw calls total!)
  const frontWheelPivots: THREE.Group[] = [];
  const wheelMeshes: THREE.Object3D[] = [];

  for (const side of [-1, 1]) {
    const fw = new THREE.Mesh(baked.frontWheelGeo, a.wheelMat);
    fw.castShadow = true;
    wheelMeshes.push(fw);
    const pivot = new THREE.Group();
    pivot.position.set(0.54, 0.1, side * 0.49);
    pivot.add(fw);
    frontWheelPivots.push(pivot);
    model.add(pivot);
  }

  for (const side of [-1, 1]) {
    const rw = new THREE.Mesh(baked.rearWheelGeo, a.wheelMat);
    rw.castShadow = true;
    rw.position.set(-0.52, 0.125, side * 0.52);
    wheelMeshes.push(rw);
    model.add(rw);
  }

  return { root, flameGroup, frontWheelPivots, wheelMeshes };
}
