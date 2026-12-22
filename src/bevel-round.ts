import * as THREE from "three";
import { faceNormals, sideKey, sides, type Poly } from "./polymesh.js";

// Arredondar quinas: toda aresta com dobra maior que o ângulo vira uma faixa curva.
// Cada vértice com quina é dividido em setores (o espaço entre duas quinas); cada setor ganha um ponto recuado,
// as faixas ligam os pontos e, onde três ou mais quinas se encontram, um remendo curvo fecha o canto.

interface Ngon {
  rings: number[][];
  tris: number[]; // faces de origem, pra repetir quando não há o que mudar
  n: THREE.Vector3;
}

export interface BevelResult {
  poly: Poly;
  edges: number;
  width: number; // menor que a pedida quando não cabia
}

export function bevelRound(p: Poly, width: number, segments: number, minAngle: number): BevelResult {
  const pos = p.pos.slice();
  const at = (i: number, out = new THREE.Vector3()) => out.set(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]);
  const add = (v: THREE.Vector3) => (pos.push(v.x, v.y, v.z), pos.length / 3 - 1);
  const faces = ngons(p);

  // Meias arestas: cada lado de cada face, com quem está do outro lado.
  const org: number[] = [];
  const next: number[] = [];
  const prev: number[] = [];
  const face: number[] = [];
  faces.forEach((f, fi) => {
    for (const ring of f.rings) {
      const base = org.length;
      ring.forEach((v, i) => {
        org.push(v);
        face.push(fi);
        next.push(base + ((i + 1) % ring.length));
        prev.push(base + ((i + ring.length - 1) % ring.length));
      });
    }
  });
  const nh = org.length;
  const twin = new Int32Array(nh).fill(-1);
  const seen = new Map<number, number>();
  const broken = new Set<number>();
  for (let h = 0; h < nh; h++) {
    const k = sideKey(org[h], org[next[h]]);
    if (seen.has(k)) broken.add(k);
    seen.set(k, h);
  }
  for (let h = 0; h < nh; h++) {
    const [a, b] = [org[h], org[next[h]]];
    if (broken.has(sideKey(a, b)) || broken.has(sideKey(b, a))) continue;
    twin[h] = seen.get(sideKey(b, a)) ?? -1;
  }
  const limit = Math.cos(THREE.MathUtils.degToRad(minAngle));
  const sharp = new Uint8Array(nh);
  let edges = 0;
  for (let h = 0; h < nh; h++) if (twin[h] > h && faces[face[h]].n.dot(faces[face[twin[h]]].n) < limit - 1e-6) sharp[h] = sharp[twin[h]] = ++edges ? 1 : 0;
  if (!edges) return { poly: p, edges: 0, width };

  const dir = (h: number) => at(org[next[h]]).sub(at(org[h]));
  const len = (h: number) => dir(h).length();
  // Setores: ponto recuado = vértice + direção * largura.
  interface Sector {
    v: number;
    dir: THREE.Vector3;
    n: THREE.Vector3;
    id: number;
  }
  const make = (v: number, d: THREE.Vector3, n: THREE.Vector3): Sector => ({ v, dir: d, n: n.lengthSq() > 1e-12 ? n.clone().normalize() : new THREE.Vector3(0, 1, 0), id: -1 });
  // Por canto de face (a meia aresta que sai dele): os pontos que entram no lugar do vértice, na ordem da face.
  const swap = new Map<number, { sectors: Sector[]; arc?: number }>();
  // Por meia aresta de quina, na ponta de onde ela sai: setor da face dela e setor da vizinha.
  const ends = new Map<number, [Sector, Sector]>();
  const arcOf = new Map<number, number>(); // reaproveita o arco da outra quina quando só duas passam pelo vértice
  const caps: { spokes: number[]; sectors: Sector[]; open: boolean }[] = [];

  const visited = new Uint8Array(nh);
  for (let h0 = 0; h0 < nh; h0++) {
    if (visited[h0]) continue;
    // Leque de cantos em volta do vértice, no sentido anti-horário.
    let first = h0;
    let open = false;
    for (let c = h0; ; ) {
      if (twin[c] < 0) {
        first = c;
        open = true;
        break;
      }
      c = next[twin[c]];
      if (c === h0) break;
    }
    const fan: number[] = [];
    for (let c = first; ; ) {
      fan.push(c);
      visited[c] = 1;
      const t = twin[prev[c]];
      if (t < 0) break;
      c = t;
      if (c === first) break;
    }
    const m = fan.length;
    const spokesSharp = fan.map((c) => sharp[c]);
    const k = spokesSharp.reduce((a, b) => a + b, 0);
    if (!k) continue;
    const v = org[h0];
    // Direção e comprimento de cada raio do leque. No leque aberto há um raio a mais, o da última borda.
    const spokeDir = fan.map((c) => dir(c).normalize());
    if (open) spokeDir.push(at(org[prev[fan[m - 1]]]).sub(at(v)).normalize());
    const cornerAngle = fan.map((c, i) => {
      const a = spokeDir[i];
      const b = spokeDir[open ? i + 1 : (i + 1) % m];
      const n = faces[face[c]].n;
      const s = new THREE.Vector3().crossVectors(a, b).dot(n);
      const t = Math.atan2(s, a.dot(b));
      return t <= 1e-4 ? t + Math.PI * 2 : t;
    });
    const nrm = (from: number, count: number) => {
      const n = new THREE.Vector3();
      for (let i = 0; i < count; i++) n.addScaledVector(faces[face[fan[(from + i) % m]]].n, cornerAngle[(from + i) % m]);
      return n;
    };
    const slide = (a: number) => (a < Math.PI / 2 ? Math.max(Math.sin(a), 0.2) : Math.max(Math.sin(a), 0.5));

    // Setor com os cantos from..from+count-1, entre duas quinas (left e right dizem se cada lado é quina).
    const sector = (from: number, count: number, left: boolean, right: boolean): Sector => {
      const n = nrm(from, count);
      const spoke = (i: number) => spokeDir[open ? from + i : (from + i) % m];
      const angle = (i: number) => cornerAngle[(from + i) % m];
      if (left && right && count === 1) {
        const f = faces[face[fan[from % m]]].n;
        const t = angle(0);
        const s = Math.sin(t);
        const d = Math.abs(s) < 2e-2 ? new THREE.Vector3().crossVectors(f, spoke(0)) : spoke(0).clone().add(spoke(1)).divideScalar(s);
        // Canto muito fechado: não deixa o ponto fugir pra longe.
        return make(v, d.clampLength(0, 6), n);
      }
      if (!left) return make(v, spoke(0).clone().divideScalar(slide(sum(angle, 0, count))), n);
      if (!right) return make(v, spoke(count).clone().divideScalar(slide(sum(angle, 0, count))), n);
      const total = sum(angle, 0, count);
      let best = 1;
      for (let i = 1; i < count; i++) if (Math.abs(sum(angle, 0, i) - total / 2) < Math.abs(sum(angle, 0, best) - total / 2)) best = i;
      const a = sum(angle, 0, best);
      return make(v, spoke(best).clone().divideScalar((slide(a) + slide(total - a)) / 2), n);
    };

    const marks = spokesSharp.flatMap((s, i) => (s ? [i] : []));
    if (!open && k === 1) {
      const b = marks[0];
      const turn = (i: number) => (b + i) % m;
      if (m < 2) continue;
      if (m === 2) {
        const s = make(v, spokeDir[turn(1)].clone(), nrm(0, m));
        for (const c of fan) swap.set(c, { sectors: [s] });
        ends.set(fan[b], [s, s]);
        continue;
      }
      // A quina acaba aqui: ela termina contra a face do outro lado, que ganha o recorte da curva.
      const total = cornerAngle.reduce((a, c) => a + c, 0);
      let split = 1;
      let best = Infinity;
      for (let i = 1, a = cornerAngle[turn(0)]; i < m - 1; a += cornerAngle[turn(i)], i++) {
        const off = Math.abs(a + cornerAngle[turn(i)] / 2 - total / 2);
        if (off < best) [best, split] = [off, i];
      }
      const a = make(v, spokeDir[turn(1)].clone().divideScalar(slide(cornerAngle[turn(0)])), faces[face[fan[turn(0)]]].n);
      const z = make(v, spokeDir[turn(m - 1)].clone().divideScalar(slide(cornerAngle[turn(m - 1)])), faces[face[fan[turn(m - 1)]]].n);
      for (let i = 0; i < m; i++) swap.set(fan[turn(i)], i < split ? { sectors: [a] } : i > split ? { sectors: [z] } : { sectors: [z, a], arc: fan[b] });
      ends.set(fan[b], [a, z]);
      continue;
    }
    const list: Sector[] = [];
    if (open) {
      const cutsAt = [0, ...marks, m];
      for (let i = 0; i + 1 < cutsAt.length; i++) {
        const s = sector(cutsAt[i], cutsAt[i + 1] - cutsAt[i], i > 0, i + 2 < cutsAt.length);
        list.push(s);
        for (let c = cutsAt[i]; c < cutsAt[i + 1]; c++) swap.set(fan[c], { sectors: [s] });
      }
      marks.forEach((b, i) => ends.set(fan[b], [list[i + 1], list[i]]));
      if (k > 1) caps.push({ spokes: marks.map((b) => fan[b]), sectors: list, open: true });
    } else {
      marks.forEach((b, i) => {
        const count = ((marks[(i + 1) % k] - b + m) % m) || m;
        const s = sector(b, count, true, true);
        list.push(s);
        for (let c = 0; c < count; c++) swap.set(fan[(b + c) % m], { sectors: [s] });
      });
      marks.forEach((b, i) => ends.set(fan[b], [list[i], list[(i + k - 1) % k]]));
      if (k === 2) arcOf.set(fan[marks[1]], fan[marks[0]]);
      else caps.push({ spokes: marks.map((b) => fan[b]), sectors: list, open: false });
    }
  }

  // Largura que cabe: em nenhum lado de face os dois recuos podem se cruzar.
  let w = width;
  for (let h = 0; h < nh; h++) {
    const a = swap.get(h);
    const b = swap.get(next[h]);
    if (!a && !b) continue;
    const u = dir(h);
    const l = u.length();
    if (l < 1e-9) continue;
    u.divideScalar(l);
    const use = (a ? a.sectors.at(-1)!.dir.dot(u) : 0) - (b ? b.sectors[0].dir.dot(u) : 0);
    if (use > 1e-6) w = Math.min(w, (0.98 * l) / use);
  }
  if (!(w > 1e-7)) return { poly: p, edges: 0, width: 0 };

  const id = (s: Sector) => (s.id < 0 ? (s.id = add(at(s.v).addScaledVector(s.dir, w))) : s.id);
  const arcs = new Map<number, number[]>();
  // Pontos da curva numa ponta da quina, do setor da face dela pro da vizinha.
  const arc = (h: number): number[] => {
    const made = arcs.get(h);
    if (made) return made;
    const other = arcOf.get(h);
    let out: number[];
    if (other !== undefined) out = arc(other).slice().reverse();
    else {
      const [a, b] = ends.get(h)!;
      const [ia, ib] = [id(a), id(b)];
      out = [ia];
      if (ia === ib) for (let i = 1; i < segments; i++) out.push(ia);
      else {
        const f = curve(at(ia), a.n, at(ib), b.n);
        for (let i = 1; i < segments; i++) out.push(add(f(i / segments)));
      }
      out.push(ib);
    }
    arcs.set(h, out);
    return out;
  };

  const f: number[] = [];
  const emit = (...ring: number[]) => {
    const r = ring.filter((v, i) => v !== ring[(i + ring.length - 1) % ring.length]);
    if (r.length === 3) f.push(r[0], r[1], r[2], -1);
    else if (r.length === 4) f.push(r[0], r[1], r[2], r[3]);
  };
  let h = 0;
  for (const g of faces) {
    let changed = false;
    const rings = g.rings.map((ring) => {
      const out: number[] = [];
      for (let i = 0; i < ring.length; i++, h++) {
        const s = swap.get(h);
        if (!s) {
          out.push(ring[i]);
          continue;
        }
        changed = true;
        if (s.arc !== undefined) out.push(...arc(s.arc).slice().reverse());
        else out.push(id(s.sectors[0]));
      }
      return out.filter((v, i) => v !== out[(i + out.length - 1) % out.length]);
    });
    if (!changed) for (const t of g.tris) f.push(p.f[t * 4], p.f[t * 4 + 1], p.f[t * 4 + 2], p.f[t * 4 + 3]);
    else if (rings.length === 1 && rings[0].length <= 4) emit(...rings[0]);
    else f.push(...fillRings(pos, rings.filter((r) => r.length > 2), g.n));
  }
  // Faixas
  for (let e = 0; e < nh; e++) {
    if (!sharp[e] || twin[e] < e) continue;
    const a = arc(e);
    const b = arc(twin[e]).slice().reverse();
    for (let i = 0; i < segments; i++) emit(b[i], a[i], a[i + 1], b[i + 1]);
  }
  // Cantos
  for (const c of caps) {
    if (c.open) {
      const ring = [id(c.sectors[0])];
      for (const s of c.spokes) ring.push(...arc(s).slice().reverse().slice(1));
      for (let i = 1; i < ring.length - 1; i++) emit(ring[0], ring[i], ring[i + 1]);
      continue;
    }
    const k = c.sectors.length;
    // Lado i: do setor i ao i+1, passando pela quina entre eles.
    const border = c.sectors.map((_, i) => arc(c.spokes[(i + 1) % k]).slice().reverse());
    corner(border, c.sectors.map((s) => [at(id(s)), s.n] as const));
  }

  // Remendo do canto: anéis de quadrados que vão fechando, em cima da esfera que encosta nas faces.
  function corner(border: number[][], ends: (readonly [THREE.Vector3, THREE.Vector3])[]) {
    const k = border.length;
    const ball = sphere(ends);
    if (!ball && k === 3) return fan(border, ends);
    const round = ball ?? ((q: THREE.Vector3) => q);
    const mid = ends.reduce((c, [q]) => c.add(q), new THREE.Vector3()).divideScalar(k);
    let outer = border;
    for (let s = segments, level = 1; ; s -= 2, level++) {
      if (s === 1) {
        const ring = outer.map((side) => side[0]);
        if (k <= 4) emit(...ring);
        else for (let i = 1; i < k - 1; i++) emit(ring[0], ring[i], ring[i + 1]);
        return;
      }
      const inner: number[][] = [];
      const t = Math.min(1, (2 * level) / segments);
      if (s === 2) {
        const c = add(round(mid));
        for (let i = 0; i < k; i++) inner.push([c]);
      } else {
        const tips = ends.map(([q]) => add(round(q.clone().lerp(mid, t))));
        for (let i = 0; i < k; i++) {
          const [a, b] = [ends[i][0].clone().lerp(mid, t), ends[(i + 1) % k][0].clone().lerp(mid, t)];
          const side = [tips[i]];
          for (let j = 1; j < s - 2; j++) side.push(add(round(a.clone().lerp(b, j / (s - 2)))));
          side.push(tips[(i + 1) % k]);
          inner.push(side);
        }
      }
      for (let i = 0; i < k; i++) {
        const before = outer[(i + k - 1) % k];
        emit(before[s - 1], outer[i][0], outer[i][1], inner[i][0]);
        for (let j = 1; j < s - 1; j++) emit(outer[i][j], outer[i][j + 1], inner[i][j], inner[i][j - 1]);
      }
      if (s === 2) return;
      outer = inner;
    }
  }

  // Canto onde uma quina é diferente das outras duas (a de dentro de um furo, a ponta fina de uma estrela):
  // fileiras que abrem do ponto oposto até o arco dela, cada uma com a curva dela em tamanho menor.
  function fan(border: number[][], ends: (readonly [THREE.Vector3, THREE.Vector3])[]) {
    const r = ends.map(([p, n], i) => radiusOf(p, n, ...ends[(i + 1) % 3]));
    const odd = [0, 1, 2].reduce((best, i) => {
      const off = (x: number) => Math.min(Math.abs(r[x] - r[(x + 1) % 3]), Math.abs(r[x] - r[(x + 2) % 3]));
      return off(i) > off(best) ? i : best;
    }, 0);
    const [a, b] = [ends[odd], ends[(odd + 1) % 3]];
    const shape = curve(a[0], a[1], b[0], b[1]);
    const wide = a[0].distanceTo(b[0]) || 1;
    const left = border[(odd + 2) % 3];
    const right = border[(odd + 1) % 3].slice().reverse();
    let before = [left[0]];
    for (let i = 1; i <= segments; i++) {
      const [p, q] = [at(left[i]), at(right[i])];
      const scale = p.distanceTo(q) / wide;
      const row = i === segments ? border[odd] : [left[i]];
      if (i < segments) {
        for (let j = 1; j < i; j++) {
          const t = j / i;
          row.push(add(p.clone().lerp(q, t).add(shape(t).sub(a[0].clone().lerp(b[0], t)).multiplyScalar(scale))));
        }
        row.push(right[i]);
      }
      for (let j = 0; j < i - 1; j++) emit(before[j], row[j], row[j + 1], before[j + 1]);
      emit(before[i - 1], row[i - 1], row[i]);
      before = row;
    }
  }
  return { poly: { pos, f }, edges, width: w };
}

const sum = (f: (i: number) => number, from: number, to: number) => {
  let t = 0;
  for (let i = from; i < to; i++) t += f(i);
  return t;
};

// Raio do arco que encosta nas duas faces: positivo na quina pra fora, negativo na pra dentro.
function radiusOf(a: THREE.Vector3, na: THREE.Vector3, b: THREE.Vector3, nb: THREE.Vector3): number {
  const dn = na.clone().sub(nb);
  return dn.lengthSq() < 1e-6 ? 0 : a.clone().sub(b).dot(dn) / dn.lengthSq();
}

// Arco que sai encostado na face A e chega encostado na face B, mesmo quando os dois pontos não estão de frente um pro outro.
function curve(a: THREE.Vector3, na: THREE.Vector3, b: THREE.Vector3, nb: THREE.Vector3): (t: number) => THREE.Vector3 {
  const r = radiusOf(a, na, b, nb);
  const angle = na.angleTo(nb);
  if (!(angle > 1e-3) || angle > 3.1 || Math.abs(r) > a.distanceTo(b) * 20) return (t) => a.clone().lerp(b, t);
  const [ca, cb] = [a.clone().addScaledVector(na, -r), b.clone().addScaledVector(nb, -r)];
  const s = Math.sin(angle);
  return (t) => ca.clone().lerp(cb, t).addScaledVector(na, (r * Math.sin((1 - t) * angle)) / s).addScaledVector(nb, (r * Math.sin(t * angle)) / s);
}

// Leva um ponto do canto pra esfera que encosta em todas as faces dele.
function sphere(ends: (readonly [THREE.Vector3, THREE.Vector3])[]): ((q: THREE.Vector3) => THREE.Vector3) | null {
  const k = ends.length;
  const slack = k === 3 ? 0.15 : 0.6;
  const [mp, mn] = [new THREE.Vector3(), new THREE.Vector3()];
  for (const [p, n] of ends) (mp.add(p), mn.add(n));
  mp.divideScalar(k);
  mn.divideScalar(k);
  let [cov, varn] = [0, 0];
  for (const [p, n] of ends) {
    const dn = n.clone().sub(mn);
    cov += p.clone().sub(mp).dot(dn);
    varn += dn.lengthSq();
  }
  const r = varn > 1e-9 ? cov / varn : 0;
  const c = mp.clone().addScaledVector(mn, -r);
  const reach = ends.map(([p]) => p.distanceTo(c));
  const radius = reach.reduce((a, b) => a + b, 0) / k;
  const wide = Math.max(...ends.map(([p]) => p.distanceTo(mp)));
  // Canto em sela não tem esfera que sirva: fica reto.
  const fits = Math.abs(r) > wide * 0.05 && radius < wide * 20 && ends.every(([p, n]) => p.clone().addScaledVector(n, -r).distanceTo(c) < wide * slack);
  if (!fits) return null;
  return (q) => {
    const d = q.clone().sub(c);
    return d.lengthSq() > 1e-16 ? d.setLength(radius).add(c) : q;
  };
}

// Junta os triângulos do mesmo plano (tampa do cilindro, contorno) numa face só; os quadrados ficam como estão.
function ngons(p: Poly): Ngon[] {
  const n = p.f.length / 4;
  const fn = faceNormals(p);
  const normal = (i: number) => new THREE.Vector3(fn[i * 3], fn[i * 3 + 1], fn[i * 3 + 2]).normalize();
  const ring = (i: number) => p.f.slice(i * 4, i * 4 + sides(p, i));
  const edge = new Map<number, number>();
  for (let i = 0; i < n; i++) ring(i).forEach((v, c, r) => edge.set(sideKey(v, r[(c + 1) % r.length]), i));
  const done = new Uint8Array(n);
  const out: Ngon[] = [];
  const at = (v: number) => new THREE.Vector3(p.pos[v * 3], p.pos[v * 3 + 1], p.pos[v * 3 + 2]);
  // Os maiores primeiro: têm a direção mais certa.
  const order = Array.from({ length: n }, (_, i) => i).filter((i) => sides(p, i) === 3);
  const area = (i: number) => fn[i * 3] ** 2 + fn[i * 3 + 1] ** 2 + fn[i * 3 + 2] ** 2;
  order.sort((a, b) => area(b) - area(a));
  for (const s of order) {
    if (done[s]) continue;
    const ns = normal(s);
    const d = ns.dot(at(p.f[s * 4]));
    const part = [s];
    const inside = new Set(part);
    let size = 0;
    for (const v of ring(s)) size = Math.max(size, at(v).distanceTo(at(p.f[s * 4])));
    for (const i of part)
      ring(i).forEach((v, c, r) => {
        const j = edge.get(sideKey(r[(c + 1) % r.length], v));
        if (j === undefined || done[j] || inside.has(j) || normal(j).dot(ns) < 0.9999) return;
        if (ring(j).some((q) => Math.abs(ns.dot(at(q)) - d) > size * 1e-3)) return;
        inside.add(j);
        part.push(j);
      });
    if (part.length < 2) continue;
    const rings = outline(part.map(ring));
    if (!rings) continue;
    // Malha já dividida por dentro (terreno, face subdividida): juntar perderia os pontos do meio.
    const border = new Set(rings.flat());
    const inner = new Set(part.flatMap(ring).filter((v) => !border.has(v)));
    if (inner.size > 1) continue;
    for (const i of part) done[i] = 1;
    out.push({ rings, tris: part, n: ns });
  }
  for (let i = 0; i < n; i++) if (!done[i]) out.push({ rings: [ring(i)], tris: [i], n: normal(i) });
  return out;
}

function outline(loops: number[][]): number[][] | null {
  const own = new Set<number>();
  for (const l of loops) l.forEach((v, i) => own.add(sideKey(v, l[(i + 1) % l.length])));
  const next = new Map<number, number>();
  for (const l of loops)
    for (let i = 0; i < l.length; i++) {
      const [a, b] = [l[i], l[(i + 1) % l.length]];
      if (own.has(sideKey(b, a))) continue;
      if (next.has(a)) return null;
      next.set(a, b);
    }
  const rings: number[][] = [];
  while (next.size) {
    const r: number[] = [];
    let v = next.keys().next().value!;
    while (next.has(v)) {
      r.push(v);
      const w = next.get(v)!;
      next.delete(v);
      v = w;
    }
    if (v !== r[0]) return null;
    rings.push(r);
  }
  return rings;
}

// Preenche um contorno plano, com ou sem furos.
function fillRings(pos: number[], rings: number[][], n: THREE.Vector3): number[] {
  if (!rings.length) return [];
  const u = new THREE.Vector3(Math.abs(n.x) < 0.9 ? 1 : 0, Math.abs(n.x) < 0.9 ? 0 : 1, 0).cross(n).normalize();
  const w = n.clone().cross(u);
  const flat = (v: number) => {
    const q = new THREE.Vector3(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]);
    return new THREE.Vector2(q.dot(u), q.dot(w));
  };
  const drawn = rings.map((r) => ({ r, pts: r.map(flat) })).sort((a, b) => Math.abs(THREE.ShapeUtils.area(b.pts)) - Math.abs(THREE.ShapeUtils.area(a.pts)));
  const all = drawn.flatMap((d) => d.r);
  const tris: number[][] = [];
  for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(drawn[0].pts, drawn.slice(1).map((d) => d.pts))) {
    const [p0, p1, p2] = [flat(all[a]), flat(all[b]), flat(all[c])];
    const turn = (p1.x - p0.x) * (p2.y - p0.y) - (p1.y - p0.y) * (p2.x - p0.x);
    tris.push(turn < 0 ? [all[a], all[c], all[b]] : [all[a], all[b], all[c]]);
  }
  // O preenchimento pula pontos no meio de um lado reto, e a face vizinha usa eles: volta cada um pro lugar.
  const used = new Set(tris.flat());
  for (const r of rings) {
    const start = r.findIndex((v) => used.has(v));
    if (start < 0) continue;
    for (let i = 0; i < r.length; i++) {
      const a = r[(start + i) % r.length];
      const gap: number[] = [];
      while (gap.length < r.length && !used.has(r[(start + i + 1 + gap.length) % r.length])) gap.push(r[(start + i + 1 + gap.length) % r.length]);
      if (!gap.length) continue;
      const b = r[(start + i + 1 + gap.length) % r.length];
      const t = tris.findIndex((x) => x.some((v, c) => v === a && x[(c + 1) % 3] === b));
      if (t >= 0) {
        const o = tris[t].find((v) => v !== a && v !== b)!;
        const chain = [a, ...gap, b];
        tris.splice(t, 1, ...chain.slice(1).map((v, c) => [chain[c], v, o]));
      }
      i += gap.length;
    }
  }
  return tris.flatMap((t) => [...t, -1]);
}
