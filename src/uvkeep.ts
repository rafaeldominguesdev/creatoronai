import * as THREE from "three";
import { mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";

// Depois de editar uma peça com imagem de fora, devolve cada pedaço da imagem pro lugar dele.
// Face que não mudou copia; face que só andou copia da mesma face de antes; face nova pega a da superfície mais perto.
export function keepUV(before: THREE.BufferGeometry, after: THREE.BufferGeometry): THREE.BufferGeometry {
  const uvOld = before.getAttribute("uv");
  if (!uvOld) return after;
  const read = (geo: THREE.BufferGeometry) => {
    const pos = geo.getAttribute("position");
    const n = geo.index ? geo.index.count : pos.count;
    const ids = Array.from({ length: n }, (_, i) => (geo.index ? geo.index.getX(i) : i));
    return { pos, ids, count: n / 3 };
  };
  const old = read(before);
  const out = after.index ? after.toNonIndexed() : after;
  const now = read(out);
  const uv = new Float32Array(now.count * 6);
  const point = (g: typeof old, c: number) => new THREE.Vector3().fromBufferAttribute(g.pos, g.ids[c]);
  const tag = (g: typeof old, c: number) => {
    const v = g.ids[c];
    return `${Math.round(g.pos.getX(v) * 2e4)},${Math.round(g.pos.getY(v) * 2e4)},${Math.round(g.pos.getZ(v) * 2e4)}`;
  };

  const same = new Map<string, number[]>();
  for (let t = 0; t < old.count; t++) {
    const k = [0, 1, 2].map((c) => tag(old, t * 3 + c)).sort().join("|");
    const list = same.get(k);
    if (list) list.push(t);
    else same.set(k, [t]);
  }
  const taken = new Uint8Array(old.count);
  const left: number[] = [];
  for (let t = 0; t < now.count; t++) {
    const tags = [0, 1, 2].map((c) => tag(now, t * 3 + c));
    const hit = same.get([...tags].sort().join("|"))?.shift();
    if (hit === undefined) {
      left.push(t);
      continue;
    }
    taken[hit] = 1;
    const was = [0, 1, 2].map((c) => tag(old, hit * 3 + c));
    for (let c = 0; c < 3; c++) {
      const v = old.ids[hit * 3 + Math.max(0, was.indexOf(tags[c]))];
      uv.set([uvOld.getX(v), uvOld.getY(v)], (t * 3 + c) * 2);
    }
  }

  const gone: number[] = [];
  for (let t = 0; t < old.count; t++) if (!taken[t]) gone.push(t);
  if (gone.length === left.length) {
    // Mesma quantidade: as operações que só movem pontos mantêm a ordem das faces.
    left.forEach((t, i) => {
      for (let c = 0; c < 3; c++) {
        const v = old.ids[gone[i] * 3 + c];
        uv.set([uvOld.getX(v), uvOld.getY(v)], (t * 3 + c) * 2);
      }
    });
  } else if (left.length) {
    const near = nearest(Array.from({ length: old.count }, (_, t) => [0, 1, 2].map((c) => point(old, t * 3 + c))));
    const n = new THREE.Vector3();
    for (const t of left) {
      const p = [0, 1, 2].map((c) => point(now, t * 3 + c));
      n.subVectors(p[1], p[0]).cross(p[2].clone().sub(p[0])).normalize();
      const { tri, face } = near(p[0].clone().add(p[1]).add(p[2]).divideScalar(3), n);
      p.forEach((q, c) => {
        // Fora do triângulo a imagem continua reta; o limite segura parede de extrusão, que fica de lado.
        const b = tri.getBarycoord(tri.closestPointToPoint(q, new THREE.Vector3()), new THREE.Vector3()) ?? new THREE.Vector3(1, 0, 0);
        const flat = tri.getPlane(new THREE.Plane()).projectPoint(q, new THREE.Vector3());
        const wide = tri.getBarycoord(flat, new THREE.Vector3());
        if (wide && Math.min(wide.x, wide.y, wide.z) > -0.05) b.copy(wide);
        const w = [b.x, b.y, b.z];
        let [x, y] = [0, 0];
        for (let k = 0; k < 3; k++) {
          const v = old.ids[face * 3 + k];
          x += uvOld.getX(v) * w[k];
          y += uvOld.getY(v) * w[k];
        }
        uv.set([x, y], (t * 3 + c) * 2);
      });
    }
  }
  out.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  const merged = mergeVertices(out, 1e-6);
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

// Procura o triângulo mais perto numa grade, dando preferência ao que olha pro mesmo lado.
function nearest(tris: THREE.Vector3[][]) {
  const box = new THREE.Box3();
  for (const t of tris) for (const p of t) box.expandByPoint(p);
  const span = box.getSize(new THREE.Vector3());
  const cell = Math.max(span.x, span.y, span.z, 1e-6) / Math.min(64, Math.max(4, Math.ceil(Math.cbrt(tris.length))));
  const cells = new Map<string, number[]>();
  const spot = (p: THREE.Vector3) => [0, 1, 2].map((a) => Math.floor((p.getComponent(a) - box.min.getComponent(a)) / cell));
  const list = tris.map((t) => new THREE.Triangle(...(t as [THREE.Vector3, THREE.Vector3, THREE.Vector3])));
  const normals = list.map((t) => t.getNormal(new THREE.Vector3()));
  tris.forEach((t, i) => {
    const b = new THREE.Box3().setFromPoints(t);
    const [lo, hi] = [spot(b.min), spot(b.max)];
    for (let x = lo[0]; x <= hi[0]; x++) for (let y = lo[1]; y <= hi[1]; y++) for (let z = lo[2]; z <= hi[2]; z++) {
      const k = `${x},${y},${z}`;
      const c = cells.get(k);
      if (c) c.push(i);
      else cells.set(k, [i]);
    }
  });
  const q = new THREE.Vector3();
  return (p: THREE.Vector3, n: THREE.Vector3) => {
    const [cx, cy, cz] = spot(p);
    let best = Infinity, face = 0;
    const seen = new Set<number>();
    const test = (i: number) => {
      if (seen.has(i)) return;
      seen.add(i);
      const d = list[i].closestPointToPoint(p, q).distanceTo(p) + (normals[i].dot(n) < 0.3 ? cell * 0.25 : 0);
      if (d < best) [best, face] = [d, i];
    };
    for (let r = 0; r <= 66; r++) {
      for (let x = -r; x <= r; x++) for (let y = -r; y <= r; y++) for (let z = -r; z <= r; z++) {
        if (Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) !== r) continue;
        cells.get(`${cx + x},${cy + y},${cz + z}`)?.forEach(test);
      }
      if (best <= r * cell) break;
      // Ponto muito fora da peça: olhar todas sai mais barato que alargar a busca.
      if (r === 6) {
        list.forEach((_, i) => test(i));
        break;
      }
    }
    return { tri: list[face], face };
  };
}
