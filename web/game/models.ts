import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { INK, MINT, PAPER, RED } from './paint.ts';

/* The game's few objects as plain geometry with painted corners (vertex colours). One unit = one cell. */

const CREAM = '#ffecd4';
const CORAL = '#f5836c';
const BLUE = '#4f8cf0';

function part(geometry: THREE.BufferGeometry, color: string): THREE.BufferGeometry {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  const c = new THREE.Color(color);
  const n = g.attributes.position.count;
  const colors = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) colors.set([c.r, c.g, c.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  g.deleteAttribute('uv');
  return g;
}
const box = (w: number, h: number, d: number, r: number, smooth = 2) => new RoundedBoxGeometry(w, h, d, smooth, r);

/**
 * Robots are round and 0.70 cells wide on purpose. When one drives into the cell another is
 * just leaving round the corner, their middles come within 0.707 cells: close, but never touching.
 */
export const RADIUS = 0.35;

/** Where the eyes sit on a robot, and how big they are when nobody is chasing it. */
export const EYE = { x: 0.135, y: 0.4, z: 0.155, r: 0.132 };

/** Eyes of a robot that is `scared` (0..1): bigger, taller and further up, but still inside RADIUS. */
export const eyePose = (scared: number) => ({ y: EYE.y + scared * 0.1, z: EYE.z - scared * 0.05, wide: 1 + scared * 0.36, tall: 1 + scared * 0.7 });

const lathe = (points: [number, number][], from = 0, angle = Math.PI * 2) =>
  new THREE.LatheGeometry(points.map(([r, y]) => new THREE.Vector2(r, y)), angle > 6 ? 28 : 12, from, angle);

export function robotGeometry(red: boolean): THREE.BufferGeometry {
  return mergeGeometries([
    part(lathe([[0.3, 0.03], [RADIUS, 0.05], [RADIUS, 0.12], [0.33, 0.14]]), red ? '#7a150d' : INK),
    part(lathe([[0.335, 0.13], [0.342, 0.22], [0.325, 0.31], [0.27, 0.365], [0.16, 0.385], [0, 0.39]]), red ? RED : CREAM),
    // The face is a dark screen round the front.
    part(lathe([[0.344, 0.15], [0.349, 0.22], [0.334, 0.305], [0.3, 0.348]], -0.95, 1.9), red ? '#4d0d08' : INK),
    part(new THREE.CylinderGeometry(0.15, 0.16, 0.04, 18).translate(0, 0.395, -0.12), red ? PAPER : CORAL),
  ]);
}

/** One eye looking along +z, around its own middle. */
export function eyeGeometry(): THREE.BufferGeometry {
  const cap = (r: number, angle: number, color: string) => part(new THREE.SphereGeometry(r, 12, 3, 0, Math.PI * 2, 0, angle).rotateX(Math.PI / 2), color);
  return mergeGeometries([
    part(new THREE.SphereGeometry(EYE.r, 14, 10), '#ffffff'),
    cap(EYE.r * 1.03, 0.72, INK),
    part(new THREE.SphereGeometry(EYE.r * 0.2, 6, 4).translate(EYE.r * 0.32, EYE.r * 0.36, EYE.r * 0.92), '#ffffff'),
  ]);
}

/** Smile and startled mouth, on the screen. */
export const smileGeometry = () => part(new THREE.TorusGeometry(0.06, 0.014, 5, 12, Math.PI).rotateZ(Math.PI).translate(0, 0.235, 0.35), CREAM);
export const gaspGeometry = () => part(new THREE.CircleGeometry(0.04, 14).scale(1, 1.2, 1).translate(0, 0.205, 0.354), CREAM);

/** The red robot's eyebrows: down in the middle while it hunts. */
export const browGeometry = () => part(box(0.23, 0.06, 0.08, 0.025, 1), '#4d0d08');

/** A shelf of bins that rides on a robot. Under half a cell wide, so two of them pass each other too. */
export function podGeometry(): THREE.BufferGeometry {
  const parts = [part(box(0.46, 0.46, 0.46, 0.045, 1).translate(0, 0.23, 0), BLUE)];
  const bins = ['#ffc9d6', '#c9f3e0', '#fff1de'];
  for (let side = 0; side < 4; side++) {
    for (let k = 0; k < 4; k++) {
      const [x, y] = [k % 2 ? 0.105 : -0.105, k < 2 ? 0.32 : 0.13];
      parts.push(part(new THREE.BoxGeometry(0.16, 0.13, 0.012).translate(x, y, 0.23).rotateY((side * Math.PI) / 2), bins[(k + side) % 3]));
    }
  }
  parts.push(part(box(0.22, 0.12, 0.2, 0.02, 1).translate(-0.09, 0.52, 0.08), '#d8a878'));
  parts.push(part(box(0.18, 0.16, 0.2, 0.02, 1).translate(0.12, 0.54, -0.08), '#c08f61'));
  return mergeGeometries(parts);
}

/** The hatch over a pod that waits: flat, so everybody can drive across it. */
export function hatchGeometry(): THREE.BufferGeometry {
  const plate = (size: number, y: number, color: string) => part(box(size, 0.03, size, 0.014, 1).translate(0, y, 0), color);
  return mergeGeometries([plate(0.82, 0.005, '#2f62c0'), plate(0.68, 0.012, BLUE), part(new THREE.BoxGeometry(0.68, 0.004, 0.035).translate(0, 0.029, 0), '#2f62c0')]);
}

export function crateGeometry(): THREE.BufferGeometry {
  const plank = '#d79a5b';
  const frame = '#a9682f';
  const parts = [part(new THREE.BoxGeometry(0.8, 0.8, 0.8).translate(0, 0.42, 0), plank)];
  for (let side = 0; side < 4; side++) {
    const turn = (g: THREE.BufferGeometry) => part(g.rotateY((side * Math.PI) / 2), frame);
    parts.push(turn(new THREE.BoxGeometry(0.88, 0.13, 0.05).translate(0, 0.09, 0.42)));
    parts.push(turn(new THREE.BoxGeometry(0.88, 0.13, 0.05).translate(0, 0.76, 0.42)));
    parts.push(turn(new THREE.BoxGeometry(0.13, 0.8, 0.05).translate(-0.375, 0.42, 0.42)));
    parts.push(turn(new THREE.BoxGeometry(0.1, 0.78, 0.04).rotateZ(-0.78).translate(0, 0.42, 0.415)));
  }
  parts.push(part(new THREE.BoxGeometry(0.88, 0.04, 0.14).translate(0, 0.83, -0.37), frame), part(new THREE.BoxGeometry(0.88, 0.04, 0.14).translate(0, 0.83, 0.37), frame));
  parts.push(part(new THREE.BoxGeometry(0.14, 0.04, 0.6).translate(-0.37, 0.83, 0), frame), part(new THREE.BoxGeometry(0.14, 0.04, 0.6).translate(0.37, 0.83, 0), frame));
  return mergeGeometries(parts);
}

/** The packing desk behind a station: mint, with a conveyor mouth. It faces +z. */
export function deskGeometry(): THREE.BufferGeometry {
  return mergeGeometries([
    part(box(0.96, 0.62, 0.8, 0.08).translate(0, 0.31, 0), MINT),
    part(new THREE.BoxGeometry(0.66, 0.3, 0.02).translate(0, 0.32, 0.4), INK),
    part(box(1.02, 0.08, 0.86, 0.03, 1).translate(0, 0.64, 0), PAPER),
  ]);
}

export const parcelGeometry = () =>
  mergeGeometries([part(box(0.42, 0.3, 0.36, 0.02, 1).translate(0, 0.15, 0), '#e2b67f'), part(new THREE.BoxGeometry(0.08, 0.31, 0.365).translate(0, 0.15, 0), '#c08a4d')]);

/** Flat on the floor: where you drove at somebody. */
export const crossGeometry = () =>
  mergeGeometries([0.785, -0.785].map((a) => new THREE.PlaneGeometry(0.66, 0.13).rotateZ(a))).rotateX(-Math.PI / 2);

export const mastGeometry = () => part(new THREE.CylinderGeometry(0.02, 0.025, 0.95, 6).translate(0, 0.475, 0), INK);

export function flagTexture(white: boolean): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 96;
  c.height = 64;
  const g = c.getContext('2d')!;
  g.fillStyle = white ? '#ffffff' : INK;
  g.fillRect(0, 0, 96, 64);
  if (!white) {
    g.strokeStyle = PAPER;
    g.lineWidth = 11;
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(33, 17);
    g.lineTo(63, 47);
    g.moveTo(63, 17);
    g.lineTo(33, 47);
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
