import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EYE, browGeometry, crateGeometry, deskGeometry, eyeGeometry, eyePose, gaspGeometry, hatchGeometry, parcelGeometry, podGeometry, robotGeometry, smileGeometry } from './models.ts';
import type { Mood, Thing } from './sheet.ts';
import { MOODS, PITCH, ROBOT, S, SHEET, THING, THINGS, TURNS } from './sheet.ts';

/* Photographs the game's 3D models from every side, for browsers without 3D. Run it again after changing models.ts. */

const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
renderer.setSize(SHEET.w, SHEET.h);
renderer.setClearColor(0, 0);
renderer.setScissorTest(true);
const scene = new THREE.Scene();
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.3;
const sun = new THREE.DirectionalLight(0xfff8ec, 2.05);
sun.position.set(-20, 34, 15);
scene.add(sun, new THREE.HemisphereLight(0xffffff, 0xe4dcd2, 1.4));
const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 40);
camera.position.set(0, Math.sin(PITCH) * 20, Math.cos(PITCH) * 20);
camera.lookAt(0, 0, 0);

const mesh = (geometry: THREE.BufferGeometry, roughness = 0.42) => new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ vertexColors: true, roughness }));

function robot(mood: Mood): THREE.Group {
  const red = mood === 'hunt' || mood === 'lost';
  const scared = mood === 'scared' ? 1 : 0;
  const pose = eyePose(scared);
  const g = new THREE.Group();
  g.add(mesh(robotGeometry(red)));
  for (const side of [-1, 1]) {
    const eye = mesh(eyeGeometry(), 0.18);
    eye.position.set(side * EYE.x, pose.y, pose.z);
    eye.rotation.x = -0.5;
    eye.scale.set(pose.wide, mood === 'blink' ? 0.12 : pose.tall, pose.wide);
    g.add(eye);
    if (!red) continue;
    const brow = mesh(browGeometry());
    brow.position.set(side * EYE.x * 1.02, EYE.y + 0.125, EYE.z + 0.045);
    brow.rotation.set(-0.5, 0, side * (mood === 'lost' ? -0.4 : 0.42));
    g.add(brow);
  }
  if (!red) g.add(new THREE.Mesh(scared ? gaspGeometry() : smileGeometry(), new THREE.MeshBasicMaterial({ vertexColors: true })));
  return g;
}

function thing(name: Thing): THREE.Object3D {
  if (name === 'pod') return mesh(podGeometry(), 0.7);
  if (name === 'crate') return mesh(crateGeometry(), 0.8);
  if (name === 'parcel') return mesh(parcelGeometry(), 0.8);
  if (name === 'hatch') return mesh(hatchGeometry(), 0.6);
  const desk = mesh(deskGeometry(), 0.6);
  desk.rotation.y = { deskEast: Math.PI / 2, deskWest: -Math.PI / 2, deskSouth: 0, deskNorth: Math.PI }[name];
  return desk;
}

function photograph(what: THREE.Object3D, x: number, y: number, frame: { w: number; h: number; foot: number }): void {
  Object.assign(camera, { left: -frame.w / 2 / S, right: frame.w / 2 / S, top: frame.foot / S, bottom: (frame.foot - frame.h) / S });
  camera.updateProjectionMatrix();
  renderer.setViewport(x, SHEET.h - y - frame.h, frame.w, frame.h);
  renderer.setScissor(x, SHEET.h - y - frame.h, frame.w, frame.h);
  scene.add(what);
  renderer.render(scene, camera);
  scene.remove(what);
}

MOODS.forEach((mood, row) => {
  const g = robot(mood);
  for (let turn = 0; turn < TURNS; turn++) {
    g.rotation.y = (turn / TURNS) * Math.PI * 2;
    photograph(g, turn * ROBOT.w, row * ROBOT.h, ROBOT);
  }
});
THINGS.forEach((name, i) => photograph(thing(name), i * THING.w, MOODS.length * ROBOT.h, THING));

document.body.append(renderer.domElement);
(document.getElementById('save') as HTMLAnchorElement).href = renderer.domElement.toDataURL('image/webp', 0.9);
