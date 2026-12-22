import * as THREE from "three";
import { addGroup, deleteObject, duplicateObject, find, freeName, scene } from "./scene.js";
import { walk, type CurveSpec } from "./curve.js";

// Repetir um objeto ao longo de uma curva: cerca, corrente, postes, trilho.
export interface AlongRecipe {
  count?: number;
  spacing?: number;
  axis?: "x" | "y" | "z";
  between: boolean;
  upright: boolean;
  turn: number;
  offset: [number, number];
}
interface Along extends AlongRecipe {
  curve: string;
  // Tamanho e giro que a peça tinha antes de entrar na fila.
  scale: number[];
  // Onde a curva está vista da fila, e onde estavam as duas da última vez.
  link: number[];
  curveAt: number[];
  groupAt: number[];
  seen: string;
}

const MAX = 2000;
const mat = (a: number[]) => new THREE.Matrix4().fromArray(a);
const same = (a: number[], b: number[]) => a.every((v, i) => Math.abs(v - b[i]) < 1e-6);

export const alongOf = (o: THREE.Object3D) => o.userData.along as Along | undefined;
const byId = (uuid: string) => scene.getObjectByProperty("uuid", uuid);

function curveSpec(o: THREE.Object3D | undefined): CurveSpec | null {
  return o?.userData.spec?.type === "curve" ? (o.userData.spec as CurveSpec) : null;
}

const lengths = (o: THREE.Object3D): [number, number, number] => {
  const e = o.matrixWorld.elements;
  return [Math.hypot(e[0], e[1], e[2]), Math.hypot(e[4], e[5], e[6]), Math.hypot(e[8], e[9], e[10])];
};

// Tamanho da peça sem o giro dela, já com a escala, em volta da própria origem.
function sizeOf(source: THREE.Object3D, scale: THREE.Vector3): THREE.Box3 {
  const back = source.matrixWorld.clone().invert();
  const box = new THREE.Box3();
  const v = new THREE.Vector3();
  source.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const m = back.clone().multiply(o.matrixWorld);
    const p = o.geometry.getAttribute("position");
    for (let i = 0; i < p.count; i++) box.expandByPoint(v.fromBufferAttribute(p, i).applyMatrix4(m));
  });
  if (box.isEmpty()) throw new Error(`"${source.name}" não tem malha pra repetir`);
  box.min.multiply(scale);
  box.max.multiply(scale);
  return box;
}

function look(source: THREE.Object3D): string {
  const parts: string[] = [];
  source.traverse((o) => {
    if (o instanceof THREE.Mesh) parts.push(o.geometry.uuid, JSON.stringify((o.material as THREE.MeshStandardMaterial).color?.getHex()), JSON.stringify(o.userData.smart ?? ""), String(o.userData.paint?.length ?? ""));
    if (o !== source) parts.push(o.matrix.elements.map((n) => n.toFixed(5)).join());
  });
  return parts.join("|");
}

function build(group: THREE.Object3D, a: Along, spec: CurveSpec, fresh: boolean): number {
  const source = group.children[0];
  if (!source) return 0;
  scene.updateMatrixWorld(true);
  const link = mat(a.link);
  // A curva pode estar esticada: as distâncias valem no tamanho em que ela aparece.
  const real = { ...spec, points: spec.points.map((p) => new THREE.Vector3(...p).applyMatrix4(link).toArray() as [number, number, number]) };
  const path = walk(real, a.upright || Boolean(spec.profile));
  const scale = new THREE.Vector3().fromArray(a.scale);
  const box = sizeOf(source, scale);
  const size = box.getSize(new THREE.Vector3());
  const longest = size.x >= size.y && size.x >= size.z ? "x" : size.z >= size.y ? "z" : "y";
  const axis = a.axis ?? (a.between ? longest : "z");
  const gaps = a.count !== undefined ? (spec.closed || a.between ? a.count : Math.max(1, a.count - 1)) : Math.max(1, Math.round(path.length / a.spacing!));
  const total = spec.closed || a.between ? gaps : a.count === 1 ? 1 : gaps + 1;
  if (total > MAX) throw new Error(`Seriam ${total} cópias, e o limite é ${MAX}: aumente spacing`);
  const step = path.length / gaps;

  while (group.children.length > (fresh ? 1 : total)) deleteCopy(group.children[group.children.length - 1]);
  for (let i = group.children.length; i < total; i++) duplicateObject({ name: source.name, newName: freeName(`${source.name}_${i + 1}`), share: true });

  // Gira o eixo escolhido da peça pra frente da curva, com o Y dela pra cima (peça em pé no eixo Y: o Z dela fica pra cima).
  const local = new THREE.Matrix4();
  if (axis === "z") local.identity();
  else if (axis === "x") local.makeBasis(new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 1, 0), new THREE.Vector3(-1, 0, 0));
  else local.makeBasis(new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, -1, 0));
  const toFront = new THREE.Quaternion().setFromRotationMatrix(local);
  const Y = new THREE.Vector3(0, 1, 0);
  const m = new THREE.Matrix4();
  group.children.forEach((piece, i) => {
    const spot = path.at(a.between ? step * (i + 0.5) : step * i);
    const forward = spot.forward.clone();
    let up = spot.up.clone();
    const where = spot.p.clone();
    let grow = 1;
    if (a.between) {
      const [p, q] = [path.at(step * i).p, path.at(step * (i + 1)).p];
      if (!spec.closed && i === total - 1) q.copy(path.at(path.length).p);
      where.copy(p).add(q).multiplyScalar(0.5);
      forward.copy(q).sub(p);
      grow = forward.length() / Math.max(1e-9, size[axis]);
      forward.normalize();
      up.addScaledVector(forward, -up.dot(forward)).normalize();
    }
    if (a.upright && !a.between) {
      forward.y = 0;
      if (forward.lengthSq() < 1e-6) forward.set(0, 0, 1);
      forward.normalize();
      up = Y.clone();
    }
    const side = up.clone().cross(forward);
    m.makeBasis(side, up, forward);
    const q = new THREE.Quaternion().setFromRotationMatrix(m);
    where.addScaledVector(side, -a.offset[0]).addScaledVector(up, a.offset[1]);
    if (a.turn) q.multiply(new THREE.Quaternion().setFromAxisAngle(a.upright && !a.between ? Y : new THREE.Vector3(0, 0, 1), THREE.MathUtils.degToRad(a.turn * i)));
    piece.quaternion.copy(q).multiply(toFront);
    piece.scale.copy(scale);
    if (a.between) {
      piece.scale[axis] *= grow;
      const middle = new THREE.Vector3();
      middle[axis] = ((box.min[axis] + box.max[axis]) / 2) * grow;
      where.sub(middle.applyQuaternion(piece.quaternion));
    }
    piece.position.copy(where);
    piece.updateMatrix();
  });
  a.seen = JSON.stringify(spec) + look(source);
  return total;
}

function deleteCopy(o: THREE.Object3D) {
  // A malha é dividida com o original: some só a peça.
  o.traverse((c) => c instanceof THREE.Mesh && (c.material as THREE.Material).dispose());
  o.removeFromParent();
}

export function repeatAlong(opts: { name: string; curve?: string; newName?: string } & Partial<AlongRecipe>): { name: string; count: number; again: boolean } {
  const target = find(opts.name);
  const asked = Object.fromEntries((["count", "spacing", "axis", "between", "upright", "turn", "offset"] as const).filter((k) => opts[k] !== undefined).map((k) => [k, opts[k]]));
  if (opts.count !== undefined && opts.spacing !== undefined) throw new Error("Escolha um só: count (quantidade) ou spacing (distância)");
  const old = alongOf(target);
  const curveObj = opts.curve !== undefined ? find(opts.curve) : old ? byId(old.curve) : undefined;
  if (!curveObj) throw new Error(old ? "A curva desta fila foi apagada: diga outra em curve" : "Diga em curve qual é a curva a seguir");
  const spec = curveSpec(curveObj);
  if (!spec) throw new Error(`"${curveObj.name}" não é uma curva (crie com add_shape type curve). Curva já editada como malha não serve de caminho`);
  scene.updateMatrixWorld(true);
  if (old) {
    const next: Along = { ...old, ...asked, curve: curveObj.uuid };
    if (opts.count !== undefined) delete next.spacing;
    if (opts.spacing !== undefined) delete next.count;
    if (opts.curve !== undefined && curveObj.uuid !== old.curve) next.link = target.matrixWorld.clone().invert().multiply(curveObj.matrixWorld).toArray();
    next.curveAt = curveObj.matrixWorld.toArray();
    next.groupAt = target.matrixWorld.toArray();
    const count = build(target, next, spec, false);
    target.userData.along = next;
    return { name: target.name, count, again: true };
  }
  if (target === curveObj) throw new Error("A peça repetida e a curva são o mesmo objeto");
  for (let p: THREE.Object3D | null = curveObj; p; p = p.parent) if (p === target) throw new Error(`A curva está dentro de "${target.name}": tire ela de lá primeiro`);
  if (target.parent && alongOf(target.parent)) throw new Error(`"${target.name}" já está na fila "${target.parent.name}": mude por ela`);
  target.traverse((o) => {
    if (o instanceof THREE.Bone) throw new Error("Peça com ossos não dá pra repetir na curva");
  });
  const world = lengths(target);
  // Confere o tamanho antes de criar o grupo, pra um pedido errado não deixar nada pela metade.
  const at = target.parent!;
  const group = addGroup({ name: opts.newName ?? freeName(`${target.name}_em_fila`), parent: at === scene ? undefined : at.name });
  scene.updateMatrixWorld(true);
  const home = lengths(group);
  const a: Along = {
    between: false,
    upright: true,
    turn: 0,
    offset: [0, 0],
    ...asked,
    curve: curveObj.uuid,
    scale: world.map((s, i) => s / home[i]),
    link: group.matrixWorld.clone().invert().multiply(curveObj.matrixWorld).toArray(),
    curveAt: curveObj.matrixWorld.toArray(),
    groupAt: group.matrixWorld.toArray(),
    seen: "",
  };
  if (a.count === undefined && a.spacing === undefined) {
    const box = sizeOf(target, new THREE.Vector3().fromArray(a.scale)).getSize(new THREE.Vector3());
    a.spacing = Math.max(box[a.axis ?? "z"], 0.05);
  }
  const order = at.children.indexOf(target);
  const kept = { position: target.position.clone(), quaternion: target.quaternion.clone(), scale: target.scale.clone() };
  group.attach(target);
  try {
    const count = build(group, a, spec, true);
    group.userData.along = a;
    return { name: group.name, count, again: false };
  } catch (err) {
    at.add(target);
    at.children.splice(at.children.indexOf(target), 1);
    at.children.splice(order, 0, target);
    target.position.copy(kept.position);
    target.quaternion.copy(kept.quaternion);
    target.scale.copy(kept.scale);
    deleteObject(group.name);
    throw err;
  }
}

// Depois de cada mudança: a fila acompanha a curva que mudou de forma ou de lugar, e a peça original que mudou de cara.
export function followCurves() {
  const rows: THREE.Object3D[] = [];
  scene.traverse((o) => o.userData.along && rows.push(o));
  if (!rows.length) return;
  scene.updateMatrixWorld(true);
  for (const group of rows) {
    const a = alongOf(group)!;
    const curve = byId(a.curve);
    const spec = curveSpec(curve);
    if (!curve || !spec || !group.children.length) continue;
    const [now, here] = [curve.matrixWorld.toArray(), group.matrixWorld.toArray()];
    const moved = !same(now, a.curveAt);
    const looked = look(group.children[0]);
    if (moved) {
      // Curva e fila andando juntas não mudam nada; só a curva andando leva a fila.
      const delta = mat(now).multiply(mat(a.curveAt).invert());
      const link = mat(here).invert().multiply(delta).multiply(mat(a.groupAt)).multiply(mat(a.link)).toArray();
      const stay = same(link, a.link);
      Object.assign(a, { link, curveAt: now });
      if (stay && a.seen === JSON.stringify(spec) + looked) {
        a.groupAt = here;
        continue;
      }
    }
    a.groupAt = here;
    const fresh = !a.seen.endsWith(looked);
    if (!moved && a.seen === JSON.stringify(spec) + looked) continue;
    try {
      build(group, a, spec, fresh);
    } catch {
      // Curva que ficou sem jeito de medir: a fila fica como está até ela mudar de novo.
      a.seen = JSON.stringify(spec) + looked;
    }
  }
}
