import * as THREE from "three";
import { asShown } from "./modifiers.js";
import { addGroup, find, freeName, scene, type Transform, type Vec3 } from "./scene.js";
import type { LightKind, LightSpec } from "./light-spec.js";

// Luzes: na cena de origem, cada uma é um objeto vazio com a receita em userData.light.
// Assim ela move, copia, agrupa, salva e desfaz como qualquer objeto. compile() troca pela luz de verdade.
export const lightLabels: Record<LightKind, string> = { point: "ponto de luz", spot: "foco", sun: "sol" };
const names: Record<LightKind, string> = { point: "luz", spot: "foco", sun: "sol" };
const defaults: Record<LightKind, LightSpec> = {
  point: { type: "point", color: "#ffb46b", power: 12, range: 12, angle: 60, shadow: false },
  spot: { type: "spot", color: "#fff1d6", power: 60, range: 20, angle: 60, shadow: false },
  sun: { type: "sun", color: "#fff4e0", power: 2, range: 0, angle: 60, shadow: false },
};
// Sem direção pedida, o foco olha pra baixo e o sol desce de lado.
const facing: Record<LightKind, Vec3 | undefined> = { point: undefined, spot: [-90, 0, 0], sun: [-50, 35, 0] };

export function lightOf(o: THREE.Object3D): LightSpec | undefined {
  return o.userData.light as LightSpec | undefined;
}

export type LightChanges = Partial<LightSpec> & Transform & { point_to?: string | Vec3 };

export function addLight(opts: LightChanges & { type: LightKind; name?: string; parent?: string }): string {
  const { name: asked, parent, point_to, position, rotation, scale, ...look } = opts;
  const name = asked ?? freeName(names[opts.type]);
  addGroup({ name, parent, position: position ?? [0, 2, 0], rotation: rotation ?? facing[opts.type] });
  setLight(name, look);
  if (point_to) aim(name, point_to);
  return name;
}

export function updateLight(name: string, opts: LightChanges) {
  const o = find(name);
  if (!lightOf(o)) throw new Error(`"${name}" não é uma luz`);
  const { point_to, position, rotation, scale: _s, ...look } = opts;
  setLight(name, look);
  if (position) o.position.set(...position);
  if (rotation) o.rotation.set(...(rotation.map(THREE.MathUtils.degToRad) as Vec3));
  if (point_to) aim(name, point_to);
}

function setLight(name: string, change: Partial<LightSpec>) {
  const o = find(name);
  const now = lightOf(o);
  const base = change.type && change.type !== now?.type ? { ...defaults[change.type], ...(now ? { color: now.color, shadow: now.shadow } : {}) } : now!;
  const next = { ...base, ...Object.fromEntries(Object.entries(change).filter(([, v]) => v !== undefined)) } as LightSpec;
  // Objeto novo: o histórico de desfazer guarda o userData antigo por referência.
  o.userData = { ...o.userData, light: next };
}

// Vira a luz (que sai pelo -Z) pra um objeto ou ponto do mundo.
function aim(name: string, to: string | Vec3) {
  const o = find(name);
  scene.updateMatrixWorld(true);
  let goal: THREE.Vector3;
  if (typeof to === "string") {
    const t = find(to);
    const box = asShown(t, () => new THREE.Box3().setFromObject(t));
    goal = box.isEmpty() ? t.getWorldPosition(new THREE.Vector3()) : box.getCenter(new THREE.Vector3());
  } else goal = new THREE.Vector3(...to);
  const dir = goal.sub(o.getWorldPosition(new THREE.Vector3()));
  if (dir.length() < 1e-4) throw new Error(`"${name}" já está em cima do ponto pra onde deveria apontar`);
  const world = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, -1), dir.normalize());
  o.quaternion.copy(o.parent!.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(world));
}

export function describeLight(s: LightSpec): string {
  const n = (v: number) => Number(v.toFixed(2));
  return `luz ${s.color}, força ${n(s.power)}${s.type === "sun" ? "" : `, alcance ${s.range ? `${n(s.range)} m` : "sem fim"}`}${s.type === "spot" ? `, abertura ${n(s.angle)}°` : ""}${s.shadow ? ", com sombra" : ""}`;
}

// Troca cada objeto-luz da cópia pela luz do three.js, com o mesmo nome, lugar e filhos.
export function buildLights(out: THREE.Object3D) {
  const found: THREE.Object3D[] = [];
  out.traverse((o) => lightOf(o) && found.push(o));
  for (const o of found) {
    const s = lightOf(o)!;
    const color = new THREE.Color(s.color);
    const light =
      s.type === "point"
        ? new THREE.PointLight(color, s.power, s.range)
        : s.type === "spot"
          ? new THREE.SpotLight(color, s.power, s.range, THREE.MathUtils.degToRad(s.angle / 2), 0.4)
          : new THREE.DirectionalLight(color, s.power);
    light.uuid = o.uuid;
    light.name = o.name;
    light.userData = o.userData;
    light.position.copy(o.position);
    light.quaternion.copy(o.quaternion);
    light.scale.copy(o.scale);
    for (const c of [...o.children]) light.add(c);
    const list = o.parent!.children;
    const at = list.indexOf(o);
    o.parent!.add(light);
    list.splice(list.indexOf(light), 1);
    list[at] = light;
    o.parent = null;
  }
}

// Claridade do ambiente do app (não vai pro .glb): 1 é o dia de sempre, e nesse caso nada fica guardado.
export const NIGHT = 0.1;
export function setAmbient(level: number) {
  const { ambient: _, ...rest } = scene.userData;
  scene.userData = level >= 1 ? rest : { ...rest, ambient: level };
}
export function describeAmbient(): string {
  const level = scene.userData.ambient as number | undefined;
  return level === undefined ? "" : `Ambiente escurecido: claridade ${Number(level.toFixed(2))} de 1${level <= 0.25 ? " (noite)" : ""}.`;
}
