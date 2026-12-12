import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { Simulation } from '../src/core/sim.ts';
import type { Exterior } from './world.ts';
import { buildExterior } from './world.ts';

/*
 * The static warehouse in 3D: palette, canvas textures, and everything that does not move
 * (floor, racks, walls, charging bays, building shell, ceiling lights, stations).
 * One grid cell = one world unit; the floor lies in the XZ plane.
 */

export const C = {
  bg: 0xd8d3ca,
  floor: 0xc4b8a4, // warm sand, darker than the cream robots so they read
  wall: 0x8c867c,
  robot: 0xfff4e6, // cream shell; status shows in the eyes
  detour: 0xd9c9ff,
  robotTop: 0xf2b8a8,
  station: 0x6fd8b8,
  worker: 0xdfe5ea,
  vest: 0xd8ff3e,
  dropped: 0xff6b5e,
  path: 0xffd27a,
};

export const ROBOT_H = 0.26;
export const POD_LEGS = 0.34; // a waiting pod stands this high, so a robot fits under it
export const LIFT = 0.1; // extra height while carried

/** World X of a grid cell's centre. */
export function cellX(sim: Simulation, cell: number): number {
  return (cell % sim.grid.width) - sim.grid.width / 2 + 0.5;
}

/** World Z of a grid cell's centre. */
export function cellZ(sim: Simulation, cell: number): number {
  return Math.floor(cell / sim.grid.width) - sim.grid.height / 2 + 0.5;
}

/** One InstancedMesh per kind of object, so thousands of cells cost one draw call. */
export function instanced(parent: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material | THREE.Material[], count: number, shadow = true): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, count));
  mesh.count = count;
  mesh.castShadow = shadow;
  mesh.receiveShadow = true;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  parent.add(mesh);
  return mesh;
}

/**
 * Frees the GPU side of a subtree: geometries, materials, instance buffers and every texture
 * the materials use, except the shared ones in `keep` (they outlive a world rebuild).
 */
export function disposeTree(root: THREE.Object3D, keep: ReadonlySet<THREE.Texture> = new Set()): void {
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh || o instanceof THREE.Line || o instanceof THREE.Points || o instanceof THREE.Sprite)) return;
    o.geometry.dispose();
    const mats: THREE.Material[] = Array.isArray(o.material) ? o.material : [o.material];
    for (const mat of mats) {
      for (const value of Object.values(mat)) if (value instanceof THREE.Texture && !keep.has(value)) value.dispose();
      mat.dispose();
    }
    if (o instanceof THREE.InstancedMesh) o.dispose();
  });
}

/** Canvas-drawn texture: blue frame with rows of yellow bins, like a Kiva pod. */
export function podTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  // Mostly blue with small bins, so pods still read as blue from far away.
  g.fillStyle = '#6ea4ea'; // a step deeper than before so pods stand apart from the sage racks
  g.fillRect(0, 0, 128, 128);
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 3; col++) {
      g.fillStyle = ['#ffc2d1', '#b8ecd4', '#ffe3a3'][(row + col) % 3];
      g.fillRect(14 + col * 38, 14 + row * 30, 24, 12);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Steel racking: dark uprights, orange beams, cartons on each level. */
export function rackTexture(): THREE.CanvasTexture {
  // One rack bay face: sage uprights, coral beams, three levels of kraft cartons in
  // varied sizes with tape and a soft shadow under each, so it reads at any distance.
  const S = 256;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  g.fillStyle = '#dfe8de'; // back panel, pale sage
  g.fillRect(0, 0, S, S);
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let level = 0; level < 3; level++) {
    const floorY = 78 + level * 84; // beam top of this level
    let x = 16;
    while (x < S - 30) {
      const w = 36 + Math.floor(rnd() * 34);
      const h = 34 + Math.floor(rnd() * 28);
      if (x + w > S - 14) break;
      const y = floorY - h;
      g.fillStyle = 'rgba(80,60,40,0.18)';
      g.fillRect(x + 3, floorY - 4, w, 4); // contact shadow
      g.fillStyle = ['#ddbf95', '#e6cba4', '#d3b388'][Math.floor(rnd() * 3)];
      g.fillRect(x, y, w, h);
      g.fillStyle = 'rgba(255,255,255,0.25)';
      g.fillRect(x, y, w, 4); // top light
      g.fillStyle = '#c9a676';
      g.fillRect(x + w / 2 - 3, y, 6, h); // tape
      if (rnd() > 0.5) {
        g.fillStyle = '#fffaf2';
        g.fillRect(x + 6, y + h - 16, 14, 9); // label
      }
      x += w + 6;
    }
    g.fillStyle = '#ef9c88'; // beam
    g.fillRect(0, floorY, S, 8);
    g.fillStyle = '#d9826e';
    g.fillRect(0, floorY + 8, S, 2);
  }
  g.fillStyle = '#a6c4a9'; // uprights
  g.fillRect(0, 0, 10, S);
  g.fillRect(S - 10, 0, 10, S);
  g.fillStyle = '#8fb093';
  for (let y = 6; y < S; y += 14) {
    g.fillRect(3, y, 4, 6);
    g.fillRect(S - 7, y, 4, 6);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Rack seen from above: four carton tops with tape, on a sage frame. */
function rackTopTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  // Wider sage frame and smaller cartons than before: from above, racks read green, pods blue.
  g.fillStyle = '#a6c4a9';
  g.fillRect(0, 0, 128, 128);
  const tones = ['#e6cba4', '#ddbf95', '#d9b98e', '#e9d1ad'];
  [[14, 14], [70, 14], [14, 70], [70, 70]].forEach(([x, y], k) => {
    g.fillStyle = tones[k];
    g.fillRect(x, y, 44, 44);
    g.fillStyle = '#c9a676';
    g.fillRect(x + 19, y, 6, 44); // tape
    g.fillStyle = 'rgba(80,60,40,0.12)';
    g.fillRect(x, y + 40, 44, 4);
  });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

export function podGeometry(): THREE.BufferGeometry {
  // Non-indexed so it merges with the legs (RoundedBoxGeometry and BoxGeometry differ).
  const body = new RoundedBoxGeometry(0.74, 0.78, 0.74, 2, 0.04).toNonIndexed();
  body.translate(0, POD_LEGS + 0.39, 0);
  const legs: THREE.BufferGeometry[] = [];
  for (const [x, z] of [[-0.32, -0.32], [0.32, -0.32], [-0.32, 0.32], [0.32, 0.32]]) {
    const leg = new THREE.BoxGeometry(0.06, POD_LEGS, 0.06).toNonIndexed();
    leg.translate(x, POD_LEGS / 2, z);
    legs.push(leg);
  }
  // group 0 = textured body, group 1 = legs
  return mergeGeometries([body, mergeGeometries(legs)], true);
}

export interface StaticWorld {
  exterior: Exterior;
  ceiling: THREE.InstancedMesh;
  chargerLed: THREE.InstancedMesh;
  workerMeshes: THREE.InstancedMesh[];
}

/** Builds the parts of the floor that do not move into `world`, and aims the lights at it. */
export function buildStaticWorld(sim: Simulation, scene: THREE.Scene, world: THREE.Group, rackTex: THREE.Texture): StaticWorld {
  const { grid, layout } = sim;
  const { width, height } = grid;
  const m = new THREE.Matrix4();
  const wx = (cell: number) => cellX(sim, cell);
  const wz = (cell: number) => cellZ(sim, cell);
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material | THREE.Material[], count: number, shadow = true) => instanced(world, geo, mat, count, shadow);

  const sun = scene.getObjectByName('sun') as THREE.DirectionalLight;
  // Low warm key for long shadows across the aisles.
  sun.position.set(-width * 0.55, Math.max(width, height) * 0.42, height * 0.75);
  (scene.getObjectByName('rim') as THREE.DirectionalLight).position.set(width * 0.6, 25, -height * 0.7);
  const cam = sun.shadow.camera;
  cam.left = -width / 2 - 2;
  cam.right = width / 2 + 2;
  cam.top = height / 2 + 2;
  cam.bottom = -height / 2 - 2;
  cam.far = Math.max(width, height) * 3;
  cam.updateProjectionMatrix();

  const floor = new THREE.Mesh(new THREE.PlaneGeometry(width, height).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: C.floor, roughness: 0.55, metalness: 0.1, envMapIntensity: 0.45 })); // glossy, but no white glare at eye level
  floor.receiveShadow = true;
  world.add(floor);

  // Faint cell grid, one LineSegments for the whole floor.
  const pts: number[] = [];
  for (let x = 0; x <= width; x++) pts.push(x - width / 2, 0.003, -height / 2, x - width / 2, 0.003, height / 2);
  for (let z = 0; z <= height; z++) pts.push(-width / 2, 0.003, z - height / 2, width / 2, 0.003, z - height / 2);
  const gridGeo = new THREE.BufferGeometry();
  gridGeo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  world.add(new THREE.LineSegments(gridGeo, new THREE.LineBasicMaterial({ color: 0x5a554d, transparent: true, opacity: 0.08 })));

  // Racks (inner blocked cells) and outer walls.
  const racks: number[] = [];
  const walls: number[] = [];
  for (let c = 0; c < grid.free.length; c++) {
    if (grid.free[c] || sim.droppedObstacles.includes(c)) continue;
    const x = c % width;
    const y = Math.floor(c / width);
    (x === 0 || y === 0 || x === width - 1 || y === height - 1 ? walls : racks).push(c);
  }
  const rackMat = new THREE.MeshStandardMaterial({ map: rackTex, roughness: 0.8, metalness: 0.2 });
  const rackTopMat = new THREE.MeshStandardMaterial({ map: rackTopTexture(), roughness: 0.8 });
  // Side faces get the racking texture, top and bottom a plain colour.
  const rackMesh = add(new RoundedBoxGeometry(0.96, 1.5, 0.96, 2, 0.035).translate(0, 0.75, 0), [rackMat, rackMat, rackTopMat, rackTopMat, rackMat, rackMat], racks.length);
  racks.forEach((c, i) => rackMesh.setMatrixAt(i, m.makeTranslation(wx(c), 0, wz(c))));
  const wallMesh = add(new THREE.BoxGeometry(1, 0.45, 1).translate(0, 0.225, 0), new THREE.MeshStandardMaterial({ color: C.wall, roughness: 0.95 }), walls.length);
  walls.forEach((c, i) => wallMesh.setMatrixAt(i, m.makeTranslation(wx(c), 0, wz(c))));

  // Charging bays: the simulation's own bay cells (row 1), charger post against the north wall.
  // Robots only use them when the battery option is on; otherwise they are scenery.
  const bays = sim.bays;
  const bayPlate = add(new THREE.BoxGeometry(0.9, 0.03, 0.9).translate(0, 0.015, 0), new THREE.MeshStandardMaterial({ color: 0x9fd8b4, emissive: 0x39e07a, emissiveIntensity: 0.25 }), bays.length, false);
  const charger = add(new THREE.BoxGeometry(0.5, 0.9, 0.18).translate(0, 0.45, 0), new THREE.MeshStandardMaterial({ color: 0x8c867c, metalness: 0.3, roughness: 0.5 }), bays.length);
  const chargerLed = add(new THREE.BoxGeometry(0.3, 0.06, 0.02).translate(0, 0.72, 0.1), new THREE.MeshBasicMaterial({ color: 0x5dff9a, toneMapped: false }), bays.length, false);
  bays.forEach((c, i) => {
    bayPlate.setMatrixAt(i, m.makeTranslation(wx(c), 0, wz(c)));
    charger.setMatrixAt(i, m.makeTranslation(wx(c), 0, wz(c) - 0.6));
    chargerLed.setMatrixAt(i, m.makeTranslation(wx(c), 0, wz(c) - 0.6));
  });

  // Shell, road, docks, catwalk, roof and the hidden secrets.
  const rackCell = racks[Math.floor(racks.length * 0.37)] ?? 0;
  const pick = layout.stations[Math.min(2, layout.stations.length - 1)];
  const exterior = buildExterior(
    width,
    height,
    new THREE.Vector3(wx(rackCell), 1.5, wz(rackCell)),
    { pos: new THREE.Vector3(wx(pick), 0, wz(pick)), side: pick % width < width / 2 ? -1 : 1 },
  );
  world.add(exterior.group);

  // Ceiling light strips: only shown near eye level (the clock-in shot), so the
  // POV view has a roof instead of a black void, and they don't clutter the overview.
  const lights: [number, number][] = [];
  for (let z = 3; z < height - 2; z += 7) for (let x = 2; x < width - 3; x += 6) lights.push([x, z]);
  const ceiling = add(new THREE.BoxGeometry(3.2, 0.06, 0.22), new THREE.MeshBasicMaterial({ color: 0xfff0d8, toneMapped: false }), lights.length, false);
  lights.forEach(([x, z], i) => ceiling.setMatrixAt(i, m.makeTranslation(x - width / 2, 7.5, z - height / 2)));

  // Picking stations: glowing pad + a worker standing on the wall side.
  const st = layout.stations;
  const pad = add(new THREE.BoxGeometry(0.92, 0.05, 0.92).translate(0, 0.025, 0), new THREE.MeshStandardMaterial({ color: C.station, emissive: C.station, emissiveIntensity: 0.55 }), st.length, false);
  const worker = add(new THREE.CapsuleGeometry(0.17, 0.55, 4, 10).translate(0, 0.45, 0), new THREE.MeshStandardMaterial({ color: C.worker }), st.length);
  const vest = add(new THREE.CylinderGeometry(0.2, 0.2, 0.28, 12).translate(0, 0.5, 0), new THREE.MeshStandardMaterial({ color: C.vest, emissive: C.vest, emissiveIntensity: 0.15 }), st.length);
  st.forEach((c, i) => {
    pad.setMatrixAt(i, m.makeTranslation(wx(c), 0, wz(c)));
    const side = c % width < width / 2 ? -1 : 1;
    m.makeTranslation(wx(c) + side * 0.95, 0, wz(c));
    worker.setMatrixAt(i, m);
    vest.setMatrixAt(i, m);
  });

  return { exterior, ceiling, chargerLed, workerMeshes: [worker, vest] };
}
