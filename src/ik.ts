// Braço e perna que alcançam um ponto (IK). Só mexe em ossos do three.js: a janela e a IA usam a mesma conta.
import * as THREE from "three";

const V = () => new THREE.Vector3();
const Q = () => new THREE.Quaternion();
export const placeOf = (o: THREE.Object3D) => V().setFromMatrixPosition(o.matrixWorld);
const between = (a: THREE.Vector3, b: THREE.Vector3) => Q().setFromUnitVectors(a.clone().normalize(), b.clone().normalize());

// Gira um osso no espaço do mundo, com tudo que está dentro dele.
export function turnWorld(o: THREE.Object3D, q: THREE.Quaternion) {
  const up = o.parent ? o.parent.getWorldQuaternion(Q()) : Q();
  o.quaternion.premultiply(up.clone().invert().multiply(q).multiply(up)).normalize();
  o.updateMatrixWorld(true);
}
export function setWorldTurn(o: THREE.Object3D, q: THREE.Quaternion) {
  const up = o.parent ? o.parent.getWorldQuaternion(Q()) : Q();
  o.quaternion.copy(up.invert().multiply(q)).normalize();
  o.updateMatrixWorld(true);
}

export interface Reach {
  // Pra que lado o cotovelo ou o joelho aponta: um lugar no mundo.
  hint?: THREE.Vector3;
  // Direção usada quando o membro está esticado e nada diz pra onde dobrar.
  fallback: THREE.Vector3;
  // Ponto que precisa encostar no alvo (palma, sola), no espaço do osso da ponta.
  tip?: THREE.Vector3;
  // Giro da ponta no mundo; sem ele a mão acompanha o antebraço.
  turn?: THREE.Quaternion;
}

// Dois ossos (braço e antebraço, coxa e canela). Devolve quantos metros faltaram pra chegar.
export function solveTwoBone(top: THREE.Object3D, mid: THREE.Object3D, end: THREE.Object3D, goal: THREE.Vector3, opts: Reach): number {
  const scale = end.getWorldScale(V());
  const reach = goal.clone();
  // Com giro próprio, a palma sai do lugar da junta de um jeito já conhecido: o alvo passa a ser a junta.
  if (opts.turn && opts.tip) reach.sub(opts.tip.clone().multiply(scale).applyQuaternion(opts.turn));
  const point = () => (opts.tip && !opts.turn ? end.localToWorld(opts.tip.clone()) : placeOf(end));
  const a = placeOf(top);
  const [l1, l2] = [placeOf(mid).distanceTo(a), point().distanceTo(placeOf(mid))];
  const to = reach.clone().sub(a);
  const far = to.length();
  const d = THREE.MathUtils.clamp(far, Math.abs(l1 - l2) + 1e-5, (l1 + l2) * 0.9995);
  const dir = far > 1e-6 ? to.clone().normalize() : point().sub(a).normalize();

  const now = point().sub(a);
  if (now.length() > 1e-6) turnWorld(top, between(now, dir));
  const off = (p: THREE.Vector3) => p.clone().addScaledVector(dir, -p.dot(dir));
  let bend = off(placeOf(mid).sub(a));
  const bent = bend.length() > l1 * 0.03;
  const want = opts.hint ? off(opts.hint.clone().sub(a)) : null;
  if (want && want.length() > 1e-4) {
    if (bent) {
      const turn = Math.atan2(V().crossVectors(bend, want).dot(dir), bend.dot(want));
      turnWorld(top, Q().setFromAxisAngle(dir, turn));
    }
    bend = want;
  } else if (!bent) {
    bend = off(opts.fallback);
    if (bend.length() < 1e-3) bend = off(Math.abs(dir.y) < 0.9 ? V().set(0, 1, 0) : V().set(0, 0, 1));
  }
  bend.normalize();
  const cos = THREE.MathUtils.clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1);
  const joint = a.clone().addScaledVector(dir, cos * l1).addScaledVector(bend, Math.sqrt(1 - cos * cos) * l1);
  turnWorld(top, between(placeOf(mid).sub(a), joint.sub(a)));
  const b = placeOf(mid);
  turnWorld(mid, between(point().sub(b), a.clone().addScaledVector(dir, d).sub(b)));
  if (opts.turn) setWorldTurn(end, opts.turn);
  return point().distanceTo(reach);
}

// Corrente maior (cauda, tentáculo, corda): a dobra se divide entre todos os ossos.
export function solveChain(chain: THREE.Object3D[], goal: THREE.Vector3, tip?: THREE.Vector3): number {
  const end = chain[chain.length - 1];
  const last = () => (tip ? end.localToWorld(tip.clone()) : placeOf(end));
  const p = chain.map(placeOf);
  if (tip) p.push(last());
  const len = p.slice(1).map((q, i) => q.distanceTo(p[i]));
  const total = len.reduce((s, l) => s + l, 0);
  const base = p[0].clone();
  const to = goal.clone().sub(base);
  const target = to.length() > total * 0.9995 ? base.clone().addScaledVector(to.normalize(), total * 0.9995) : goal.clone();
  // Corrente reta com o alvo na mesma linha não saberia pra que lado dobrar.
  const line = p[p.length - 1].clone().sub(base).normalize();
  const side = V().crossVectors(line, Math.abs(line.y) < 0.9 ? V().set(0, 1, 0) : V().set(1, 0, 0)).normalize();
  if (p.every((q) => q.clone().sub(base).cross(line).length() < total * 1e-3)) p.forEach((q, i) => i && q.addScaledVector(side, total * 0.01 * Math.sin((i / p.length) * Math.PI)));
  for (let pass = 0; pass < 60 && p[p.length - 1].distanceTo(target) > total * 1e-5; pass++) {
    p[p.length - 1].copy(target);
    for (let i = p.length - 2; i >= 0; i--) p[i].sub(p[i + 1]).setLength(len[i]).add(p[i + 1]);
    p[0].copy(base);
    for (let i = 1; i < p.length; i++) p[i].sub(p[i - 1]).setLength(len[i - 1]).add(p[i - 1]);
  }
  for (let i = 0; i + 1 < p.length; i++) {
    const at = placeOf(chain[i]);
    const next = i + 1 < chain.length ? placeOf(chain[i + 1]) : last();
    if (next.distanceTo(at) > 1e-7) turnWorld(chain[i], between(next.sub(at), p[i + 1].clone().sub(at)));
  }
  return last().distanceTo(goal);
}

// Olhar: a cabeça vira pro alvo sem entortar pro lado, até onde um pescoço de verdade vai.
// body é o giro do peito em relação ao repouso; rest é o giro de repouso de cada osso no mundo.
export function lookAt(head: { bone: THREE.Object3D; rest: THREE.Quaternion }, neck: { bone: THREE.Object3D; rest: THREE.Quaternion } | null, body: THREE.Quaternion, front: THREE.Quaternion, goal: THREE.Vector3): number {
  const aim = goal.clone().sub(placeOf(head.bone)).normalize();
  const frame = body.clone().multiply(front);
  const local = aim.applyQuaternion(frame.clone().invert());
  const [yaw, pitch] = [Math.atan2(local.x, local.z), Math.asin(THREE.MathUtils.clamp(local.y, -1, 1))];
  const [y, x] = [THREE.MathUtils.clamp(yaw, -1.4, 1.4), THREE.MathUtils.clamp(pitch, -0.9, 0.9)];
  const turn = Q().setFromEuler(new THREE.Euler(-x, y, 0, "YXZ"));
  const inWorld = (q: THREE.Quaternion) => frame.clone().multiply(q).multiply(front.clone().invert());
  if (neck) setWorldTurn(neck.bone, inWorld(Q().slerp(turn, 0.4)).multiply(neck.rest));
  setWorldTurn(head.bone, inWorld(turn).multiply(head.rest));
  return THREE.MathUtils.radToDeg(Math.hypot(yaw - y, pitch - x));
}

// Qualquer osso (canhão, olho) aponta a frente dele pro alvo.
export function aim(bone: THREE.Object3D, front: THREE.Vector3, goal: THREE.Vector3) {
  const now = front.clone().applyQuaternion(bone.getWorldQuaternion(Q()));
  turnWorld(bone, between(now, goal.clone().sub(placeOf(bone))));
}
