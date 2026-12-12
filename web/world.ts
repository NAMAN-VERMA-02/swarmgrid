import * as THREE from 'three';

/*
 * Everything outside the simulated grid: the building shell, roof, catwalk, the road and
 * loading docks, and the hidden "secrets". None of it affects the simulation.
 *
 * Walls are a cutaway: tall on the far sides (north, east), knee-high on the sides the
 * default camera looks over (south, west), like an architect's model.
 */

export interface Secret {
  id: string;
  title: string;
  lore: string;
}

export const SECRETS: Secret[] = [
  {
    id: 'cat',
    title: 'Pixel, the night-shift cat',
    lore: 'She sleeps on top of rack row C and has never once been in a planned path. The robots only drive the floor; Pixel only walks the racks. Perfect separation of concerns.',
  },
  {
    id: 'hat',
    title: 'Unit 0',
    lore: 'The first robot switched on in this building. It wears the hat every shift. It has no idea why.',
  },
  {
    id: 'graffiti',
    title: '"PIBT WAS HERE"',
    lore: 'Priority Inheritance with Backtracking: when a robot wants a cell someone else holds, it lends that robot its priority and asks it to move first. If nobody can move, it backs off and tries another way. Someone painted this after the first week with zero collisions.',
  },
  {
    id: 'mug',
    title: 'A cold mug at station 3',
    lore: 'Note taped to it: "If the same pod comes back twice in a row, that is the order queue, not a ghost. Stop telling the new people it is a ghost."',
  },
  {
    id: 'sign',
    title: 'THE HIVE',
    lore: 'The official name is Fulfilment Centre 7. Nobody calls it that. From the road at night, the station lights glow through the skylights and the whole roof hums.',
  },
];

const ROOF_Y = 6.4;

function textTexture(text: string, opts: { w: number; h: number; font: string; color: string; bg?: string; glow?: string; rotate?: number }): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = opts.w;
  c.height = opts.h;
  const g = c.getContext('2d')!;
  if (opts.bg) {
    g.fillStyle = opts.bg;
    g.fillRect(0, 0, c.width, c.height);
  }
  g.translate(c.width / 2, c.height / 2);
  if (opts.rotate) g.rotate(opts.rotate);
  g.font = opts.font;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  if (opts.glow) {
    g.shadowColor = opts.glow;
    g.shadowBlur = 24;
  }
  g.fillStyle = opts.color;
  g.fillText(text, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export interface Exterior {
  group: THREE.Group;
  roof: THREE.Group;
  catwalkZ: number;
  catwalkY: number;
  hat: THREE.Object3D;
  /** Hit-test targets for the secrets, keyed back to SECRETS[].id via userData.secret. */
  secretTargets: THREE.Object3D[];
}

/**
 * width/height: grid size. rackTop: world position of a rack top where the cat sleeps.
 * stationPos: world position of station 3 and the side its wall is on.
 */
export function buildExterior(width: number, height: number, rackTop: THREE.Vector3, station: { pos: THREE.Vector3; side: number }): Exterior {
  const group = new THREE.Group();
  const secretTargets: THREE.Object3D[] = [];
  const W = width;
  const H = height;
  const mat = (color: number, extra: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.85, ...extra });
  const box = (w: number, h: number, d: number, m: THREE.Material, x: number, y: number, z: number) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
    mesh.position.set(x, y, z);
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };

  // ---------- ground, road, lot ----------
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(W + 220, H + 220).rotateX(-Math.PI / 2), mat(0x151a1f, { roughness: 0.95 }));
  ground.position.y = -0.02;
  ground.receiveShadow = true;
  group.add(ground);

  const roadX = W / 2 + 26;
  const road = new THREE.Mesh(new THREE.PlaneGeometry(11, H + 220).rotateX(-Math.PI / 2), mat(0x22272d, { roughness: 0.7 }));
  road.position.set(roadX, -0.005, 0);
  road.receiveShadow = true;
  group.add(road);
  const dashMat = new THREE.MeshBasicMaterial({ color: 0xe8c547 });
  const dashes = new THREE.InstancedMesh(new THREE.BoxGeometry(0.18, 0.01, 2.4), dashMat, Math.floor((H + 200) / 6));
  for (let i = 0; i < dashes.count; i++) dashes.setMatrixAt(i, new THREE.Matrix4().makeTranslation(roadX, 0.004, -H / 2 - 100 + i * 6));
  group.add(dashes);
  // Kerb lines on both sides of the road.
  for (const dx of [-5.3, 5.3]) box(0.15, 0.04, H + 220, new THREE.MeshBasicMaterial({ color: 0xbfc6cc }), roadX + dx, 0.02, 0);

  // Street lamps along the road: their heads feed the bloom.
  const lampPole = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.08, 0.1, 5, 8).translate(0, 2.5, 0), mat(0x3a434c), 14);
  const lampHead = new THREE.InstancedMesh(new THREE.BoxGeometry(1.1, 0.14, 0.4), new THREE.MeshBasicMaterial({ color: 0xffd9a0, toneMapped: false }), 14);
  for (let i = 0; i < 14; i++) {
    const z = -H / 2 - 30 + i * ((H + 60) / 13);
    lampPole.setMatrixAt(i, new THREE.Matrix4().makeTranslation(roadX - 6.2, 0, z));
    lampHead.setMatrixAt(i, new THREE.Matrix4().makeTranslation(roadX - 5.7, 5, z));
  }
  group.add(lampPole, lampHead);

  // Trees beyond the road.
  const trees = new THREE.InstancedMesh(new THREE.ConeGeometry(1.6, 4.5, 7).translate(0, 3, 0), mat(0x1f3a2c), 40);
  const trunks = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.18, 0.22, 1, 6).translate(0, 0.5, 0), mat(0x3b2c22), 40);
  for (let i = 0; i < 40; i++) {
    const z = -H / 2 - 40 + i * ((H + 80) / 39) + Math.sin(i * 12.9) * 2;
    const x = roadX + 10 + Math.abs(Math.sin(i * 7.7)) * 14;
    const s = 0.8 + Math.abs(Math.sin(i * 3.1)) * 0.6;
    const m = new THREE.Matrix4().compose(new THREE.Vector3(x, 0, z), new THREE.Quaternion(), new THREE.Vector3(s, s, s));
    trees.setMatrixAt(i, m);
    trunks.setMatrixAt(i, m);
  }
  trees.castShadow = true;
  group.add(trees, trunks);

  // ---------- building shell ----------
  const wallMat = mat(0x2a333d, { roughness: 0.9 });
  const tall = 6;
  const low = 0.9;
  box(W + 1, tall, 0.5, wallMat, 0, tall / 2, -H / 2 - 0.25); // north, tall
  box(0.5, tall, H + 1, wallMat, W / 2 + 0.25, tall / 2, 0); // east, tall (docks)
  box(W + 1, low, 0.5, wallMat, 0, low / 2, H / 2 + 0.25); // south, cutaway
  box(0.5, low, H + 1, wallMat, -W / 2 - 0.25, low / 2, 0); // west, cutaway
  // Cut faces of the low walls get a hatch colour, the architect's-model look.
  box(W + 1, 0.05, 0.5, mat(0xf5a524, { emissive: 0xf5a524, emissiveIntensity: 0.25 }), 0, low + 0.02, H / 2 + 0.25);
  box(0.5, 0.05, H + 1, mat(0xf5a524, { emissive: 0xf5a524, emissiveIntensity: 0.25 }), -W / 2 - 0.25, low + 0.02, 0);

  // Loading docks on the east wall, trucks backed up to them.
  const truckWhite = mat(0x9aa3ab, { roughness: 0.8 }); // grey, or the bloom turns it into a lamp
  const cabMat = mat(0x2f6fd6, { roughness: 0.5, metalness: 0.2 });
  const doorMat = mat(0x1a2027);
  for (let i = 0; i < 5; i++) {
    const z = -H / 2 + (H * (i + 1)) / 6;
    box(0.08, 3.4, 3.2, doorMat, W / 2 + 0.52, 1.7, z);
    if (i % 2 === 0 || i === 3) {
      box(9, 3, 2.6, truckWhite, W / 2 + 5.3, 1.9, z); // trailer
      box(2.4, 2.6, 2.5, cabMat, W / 2 + 11.2, 1.7, z); // cab
      box(0.06, 0.9, 2.1, new THREE.MeshBasicMaterial({ color: 0x9ad7ff }), W / 2 + 12.42, 2.3, z); // windscreen
    }
  }

  // ---------- catwalk (inspector route) ----------
  const catwalkZ = -H / 2 + Math.round(H * 0.28) + 0.5;
  const catwalkY = 4.2;
  box(W - 2, 0.08, 1.3, mat(0x5a6570, { metalness: 0.6, roughness: 0.5 }), 0, catwalkY, catwalkZ);
  for (const dz of [-0.62, 0.62]) box(W - 2, 0.05, 0.05, mat(0xf5a524), 0, catwalkY + 1, catwalkZ + dz);
  const posts = new THREE.InstancedMesh(new THREE.BoxGeometry(0.08, catwalkY, 0.08).translate(0, catwalkY / 2, 0), mat(0x3a434c), Math.floor(W / 12) + 1);
  for (let i = 0; i < posts.count; i++) posts.setMatrixAt(i, new THREE.Matrix4().makeTranslation(-W / 2 + 1 + i * 12, 0, catwalkZ - 0.7));
  group.add(posts);

  // ---------- roof (shown only on the visitor tour) ----------
  const roof = new THREE.Group();
  const roofSlab = new THREE.Mesh(new THREE.BoxGeometry(W + 1, 0.4, H + 1), mat(0x2b323a, { roughness: 0.95 }));
  roofSlab.position.set(0, ROOF_Y, 0);
  roof.add(roofSlab);
  const sky = new THREE.InstancedMesh(new THREE.BoxGeometry(W * 0.8, 0.05, 0.7), new THREE.MeshBasicMaterial({ color: 0x8a7656 }), Math.floor(H / 9));
  for (let i = 0; i < sky.count; i++) sky.setMatrixAt(i, new THREE.Matrix4().makeTranslation(0, ROOF_Y + 0.23, -H / 2 + 5 + i * 9));
  roof.add(sky);
  const roofSign = new THREE.Mesh(
    new THREE.PlaneGeometry(40, 10).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ map: textTexture('THE HIVE · FC-7', { w: 1024, h: 256, font: '600 150px IBM Plex Sans, sans-serif', color: '#ffb63f', glow: '#f5a524' }), transparent: true, toneMapped: false }),
  );
  roofSign.rotateZ(-Math.PI / 2);
  roofSign.position.set(W / 2 - 14, ROOF_Y + 0.26, 0);
  roof.add(roofSign);
  roof.visible = false;
  group.add(roof);

  // ---------- secrets ----------
  // 1. Neon sign on the east facade (visible from the overview, far side).
  const sign = new THREE.Mesh(
    new THREE.PlaneGeometry(14, 3.2),
    new THREE.MeshBasicMaterial({ map: textTexture('THE HIVE', { w: 1024, h: 240, font: '600 170px IBM Plex Sans, sans-serif', color: '#ffc457', glow: '#f5a524' }), transparent: true, toneMapped: false }),
  );
  sign.rotateY(Math.PI / 2);
  sign.position.set(W / 2 + 0.55, 4.6, -H / 2 + H * 0.12);
  sign.userData.secret = 'sign';
  group.add(sign);
  secretTargets.push(sign);

  // 2. Graffiti on the inside of the north wall.
  const graffiti = new THREE.Mesh(
    new THREE.PlaneGeometry(10, 2.6),
    new THREE.MeshBasicMaterial({ map: textTexture('PIBT WAS HERE', { w: 1024, h: 256, font: 'italic 700 120px IBM Plex Mono, monospace', color: '#b59cff', glow: '#b59cff', rotate: -0.06 }), transparent: true, toneMapped: false }),
  );
  graffiti.position.set(-W / 2 + W * 0.62, 3.2, -H / 2 + 0.02);
  graffiti.userData.secret = 'graffiti';
  group.add(graffiti);
  secretTargets.push(graffiti);

  // 3. Pixel the cat, asleep on a rack top.
  const cat = new THREE.Group();
  const fur = mat(0xe08a3c, { roughness: 0.9 });
  const body = new THREE.Mesh(new THREE.SphereGeometry(0.22, 14, 10).scale(1.4, 0.8, 1), fur);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.14, 12, 10), fur);
  head.position.set(0.3, 0.05, 0.05);
  const earGeo = new THREE.ConeGeometry(0.05, 0.1, 6);
  for (const dz of [-0.07, 0.07]) {
    const ear = new THREE.Mesh(earGeo, fur);
    ear.position.set(0.33, 0.17, 0.05 + dz);
    cat.add(ear);
  }
  const tail = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.035, 6, 16, Math.PI), fur);
  tail.rotation.x = Math.PI / 2;
  tail.position.set(-0.15, -0.08, 0.05);
  cat.add(body, head, tail);
  cat.position.copy(rackTop).add(new THREE.Vector3(0, 0.15, 0));
  cat.traverse((o) => {
    o.castShadow = true;
    o.userData.secret = 'cat';
  });
  group.add(cat);
  secretTargets.push(cat);

  // 4. A mug on the ledge at station 3.
  const mug = new THREE.Group();
  const ceramic = mat(0xf2f2ee, { roughness: 0.4 });
  const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.08, 0.2, 16), ceramic);
  const handle = new THREE.Mesh(new THREE.TorusGeometry(0.06, 0.018, 6, 12), ceramic);
  handle.position.x = 0.1;
  const ledge = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.06, 0.7), mat(0x3a434c));
  ledge.position.y = -0.13;
  mug.add(cup, handle, ledge);
  mug.position.copy(station.pos).add(new THREE.Vector3(station.side * 0.55, 1.0, 0.6));
  mug.traverse((o) => (o.userData.secret = 'mug'));
  group.add(mug);
  secretTargets.push(mug);

  // 5. Unit 0's party hat: positioned on robot 0 every frame by the renderer.
  const hat = new THREE.Mesh(new THREE.ConeGeometry(0.17, 0.42, 14), new THREE.MeshStandardMaterial({ color: 0xff4fa3, emissive: 0xff4fa3, emissiveIntensity: 0.4 }));
  hat.userData.secret = 'hat';
  group.add(hat);
  secretTargets.push(hat);

  return { group, roof, catwalkZ, catwalkY, hat, secretTargets };
}
