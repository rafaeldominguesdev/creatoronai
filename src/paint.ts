import * as THREE from "three";
import { unwrap } from "./atlas.js";
import { withAtlas } from "./smart.js";
import { shownGeometry } from "./modifiers.js";
import type { PaintMaps, PaintStroke } from "./paint-types.js";

const MAX_POINTS = 20000;

export function strokesOf(o: THREE.Object3D): PaintStroke[] {
  return (o.userData.paint as PaintStroke[] | undefined) ?? [];
}

const round = (n: number) => Math.round(n * 1e5) / 1e5;

// Leva pontos do mundo pra superfície da peça e guarda o traço. Devolve quantos pontos encostaram.
export function addStroke(mesh: THREE.Mesh, world: [number, number, number][], look: { color: string; size: number; soft: number; erase?: boolean }): number {
  const m = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.Material;
  if (Array.isArray(mesh.material) || m.userData?.pictures) throw new Error(`"${mesh.name}" usa a imagem do arquivo de onde veio, que ainda não dá pra pintar por cima. Tire a imagem com set_texture kind "none" e pinte depois.`);
  mesh.updateWorldMatrix(true, false);
  const scale = new THREE.Vector3().setFromMatrixScale(mesh.matrixWorld);
  const inverse = mesh.matrixWorld.clone().invert();
  const near = nearest(shownGeometry(mesh), scale);
  const points: number[] = [];
  const normals: number[] = [];
  const add = (p: THREE.Vector3) => {
    const hit = near(p.clone().applyMatrix4(inverse));
    if (!hit || hit.distance > look.size) return;
    points.push(round(hit.point.x), round(hit.point.y), round(hit.point.z));
    normals.push(round(hit.normal.x), round(hit.normal.y), round(hit.normal.z));
  };
  let last: THREE.Vector3 | null = null;
  for (const w of world) {
    const p = new THREE.Vector3(...w);
    // Entre dois pontos distantes o traço continua, acompanhando a superfície.
    const steps = last ? Math.min(400, Math.ceil(last.distanceTo(p) / (look.size * 0.4))) : 1;
    for (let i = 1; i <= steps; i++) add(last ? last.clone().lerp(p, i / steps) : p);
    last = p;
  }
  if (!points.length) return 0;
  const before = strokesOf(mesh);
  if (before.reduce((n, s) => n + s.points.length / 3, points.length / 3) > MAX_POINTS) throw new Error(`"${mesh.name}" já tem pintura demais. Use clear_paint pra recomeçar, ou um pincel maior.`);
  const stroke: PaintStroke = { color: `#${new THREE.Color(look.color).getHexString()}`, size: look.size, soft: look.soft, scale: [scale.x, scale.y, scale.z], points, normals };
  if (look.erase) stroke.erase = true;
  // Lista nova, nunca a mesma: o desfazer guarda a antiga por referência.
  mesh.userData.paint = [...before, stroke];
  return points.length / 3;
}

// Ponto da malha mais perto, medido em metros do mundo.
export function nearest(geo: THREE.BufferGeometry, scale: THREE.Vector3) {
  const pos = geo.getAttribute("position");
  const index = geo.index;
  const count = (index ? index.count : pos.count) / 3;
  const tri = new THREE.Triangle();
  const load = (t: number) => {
    const v = [0, 1, 2].map((k) => (index ? index.getX(t * 3 + k) : t * 3 + k));
    tri.a.fromBufferAttribute(pos, v[0]).multiply(scale);
    tri.b.fromBufferAttribute(pos, v[1]).multiply(scale);
    tri.c.fromBufferAttribute(pos, v[2]).multiply(scale);
  };
  const ball = new Float64Array(count * 4);
  const c = new THREE.Vector3();
  for (let t = 0; t < count; t++) {
    load(t);
    tri.getMidpoint(c);
    ball.set([c.x, c.y, c.z, Math.max(c.distanceTo(tri.a), c.distanceTo(tri.b), c.distanceTo(tri.c))], t * 4);
  }
  const q = new THREE.Vector3();
  return (local: THREE.Vector3) => {
    const p = local.multiply(scale);
    let best = Infinity;
    let at = -1;
    const point = new THREE.Vector3();
    for (let t = 0; t < count; t++) {
      const d = Math.hypot(ball[t * 4] - p.x, ball[t * 4 + 1] - p.y, ball[t * 4 + 2] - p.z) - ball[t * 4 + 3];
      if (d >= best) continue;
      load(t);
      tri.closestPointToPoint(p, q);
      const e = q.distanceTo(p);
      if (e < best) {
        best = e;
        at = t;
        point.copy(q);
      }
    }
    if (at < 0) return null;
    load(at);
    return { distance: best, point: point.divide(scale), normal: tri.getNormal(new THREE.Vector3()) };
  };
}

// Peça espelhada: a pintura vai pro mesmo lado que a malha.
export function moveStrokes(strokes: PaintStroke[], m: THREE.Matrix4): PaintStroke[] {
  const n = new THREE.Matrix3().getNormalMatrix(m);
  const v = new THREE.Vector3();
  const each = (list: number[], f: () => void) => {
    const out: number[] = [];
    for (let i = 0; i < list.length; i += 3) {
      v.fromArray(list, i);
      f();
      out.push(round(v.x), round(v.y), round(v.z));
    }
    return out;
  };
  return strokes.map((s) => ({ ...s, points: each(s.points, () => v.applyMatrix4(m)), normals: each(s.normals, () => v.applyMatrix3(n).normalize()) }));
}

// Peça deixada igual dos dois lados: a tinta do lado que fica é copiada pro outro.
export function mirrorStrokes(strokes: PaintStroke[], axis: number, side: number, at: number): PaintStroke[] {
  return strokes.flatMap((s) => {
    const points: number[] = [];
    const normals: number[] = [];
    for (let i = 0; i < s.points.length; i += 3) {
      const p = s.points.slice(i, i + 3);
      const n = s.normals.slice(i, i + 3);
      // Quem está pouco além do meio também alcança o lado que fica.
      if ((p[axis] - at) * side * s.scale[axis] < -s.size) continue;
      points.push(...p);
      normals.push(...n);
      p[axis] = round(2 * at - p[axis]);
      n[axis] = -n[axis];
      points.push(...p);
      normals.push(...n);
    }
    return points.length ? [{ ...s, points, normals }] : [];
  });
}

const cache = new Map<string, { geometry: THREE.BufferGeometry; maps: PaintMaps }>();
let made = 0;

// Na cópia da cena que vai ser desenhada: a peça pintada ganha lugar próprio numa imagem.
export function applyPaint(out: THREE.Object3D) {
  out.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || !strokesOf(o).length || Array.isArray(o.material)) return;
    const m = o.material as THREE.MeshStandardMaterial;
    // Com material inteligente, a peça já tem a imagem dela: a tinta vai por cima.
    if (o.userData.smartMaps || m.userData?.pictures) return;
    const src = o.geometry as THREE.BufferGeometry;
    const scale = new THREE.Vector3().setFromMatrixScale(o.matrixWorld);
    const pos = src.getAttribute("position");
    let sum = 0;
    for (let i = 0; i < pos.count; i++) sum += (pos.getX(i) * 3 + pos.getY(i) * 5 + pos.getZ(i) * 7) * ((i % 97) + 1);
    const key = `${src.uuid}|${sum}|${src.getAttribute("position").count}|${scale.toArray().map((n) => n.toFixed(3))}|${o.userData.texSize ?? ""}`;
    let hit = cache.get(key);
    if (!hit) {
      const atlas = unwrap(src, scale, o.userData.texSize as number | undefined);
      const geometry = withAtlas(src, atlas);
      // A textura comum continua no mesmo lugar de antes da pintura.
      const uv = src.getAttribute("uv");
      if (uv) {
        const corners = geometry.index!.count;
        const old = new Float32Array(corners * 2);
        for (let c = 0; c < corners; c++) {
          const v = src.index ? src.index.getX(c) : c;
          old[c * 2] = uv.getX(v);
          old[c * 2 + 1] = uv.getY(v);
        }
        geometry.userData.detail = Array.from(old);
      }
      hit = { geometry, maps: { id: ++made, size: atlas.size } };
    }
    cache.delete(key);
    cache.set(key, hit);
    if (cache.size > 48) cache.delete(cache.keys().next().value!);
    const next = m.clone();
    // Código fixo: sem mudança na peça, o material não volta pra janela.
    Object.assign(next, { uuid: o.uuid });
    next.userData = { ...m.userData, painted: { color: `#${m.color.getHexString()}`, roughness: m.roughness, metalness: m.metalness } };
    o.geometry = hit.geometry;
    o.material = next;
    o.userData = { ...o.userData, paintMaps: hit.maps };
  });
}
