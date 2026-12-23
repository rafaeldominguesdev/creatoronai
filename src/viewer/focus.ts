import * as THREE from "three";
import type { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

// Modo foco: só o elemento escolhido na tela, com giro de 360° e setas pra subir e descer nele.
export interface FocusHooks {
  content: THREE.Group;
  camera: THREE.PerspectiveCamera;
  orbit: OrbitControls;
  floor: THREE.Object3D[];
  gliding(): boolean;
  stopGlide(): void;
  frame(name: string | null): void;
  glideBack(pos: THREE.Vector3, target: THREE.Vector3): void;
  changed(): void;
}
type Dir = "left" | "right" | "up" | "down";
const HIDDEN = 7;
const TURN = (Math.PI * 2) / 12;

export function createFocus(h: FocusHooks) {
  const $ = (id: string) => document.getElementById(id)!;
  const bar = $("focus-bar");
  const held = new Set<Dir>();
  const box = new THREE.Box3();
  const up = new THREE.Vector3(0, 1, 0);
  let name: string | null = null;
  let active = false;
  let spinning = false;
  let before: { pos: THREE.Vector3; target: THREE.Vector3; floor: boolean[] } | null = null;

  const target = () => (name === null ? h.content : h.content.getObjectByName(name));

  // Camada em vez de visible: esconder um pai não pode esconder o filho em foco, e o clique também ignora o que sumiu.
  function isolate() {
    const t = target();
    if (!t) return;
    const inside = new Set<THREE.Object3D>();
    t.traverse((o) => inside.add(o));
    h.content.traverse((o) => o.layers.set(!active || inside.has(o) || o instanceof THREE.Light ? 0 : HIDDEN));
    box.setFromObject(t);
  }
  function parentName(): string | null | undefined {
    const p = name === null ? null : target()?.parent;
    if (!p) return undefined;
    return p === h.content || !p.name ? null : p.name;
  }
  function render() {
    bar.hidden = !active;
    $("focus-name").textContent = name ?? "Cena inteira";
    ($("focus-parent") as HTMLButtonElement).disabled = parentName() === undefined;
    $("focus-spin").setAttribute("aria-pressed", String(spinning));
    $("tool-focus").setAttribute("aria-pressed", String(active));
  }
  function enter(next: string | null) {
    const t = next === null ? h.content : h.content.getObjectByName(next);
    if (!t || new THREE.Box3().setFromObject(t).isEmpty()) return false;
    if (!active) {
      before = { pos: h.camera.position.clone(), target: h.orbit.target.clone(), floor: h.floor.map((f) => f.visible) };
      for (const f of h.floor) f.visible = false;
    }
    active = true;
    name = next;
    isolate();
    h.frame(name);
    render();
    h.changed();
    return true;
  }
  function exit() {
    if (!active) return;
    active = false;
    spinning = false;
    held.clear();
    h.content.traverse((o) => o.layers.set(0));
    if (before) {
      h.floor.forEach((f, i) => (f.visible = before!.floor[i]));
      h.glideBack(before.pos, before.target);
    }
    before = null;
    render();
    h.changed();
  }
  function spin(on = !spinning) {
    spinning = on;
    render();
  }

  // Segurar o botão continua andando, como segurar a tecla.
  for (const b of bar.querySelectorAll<HTMLButtonElement>("[data-go]")) {
    const dir = b.dataset.go as Dir;
    b.addEventListener("pointerdown", (e) => {
      b.setPointerCapture(e.pointerId);
      held.add(dir);
    });
    for (const ev of ["pointerup", "pointercancel", "lostpointercapture"]) b.addEventListener(ev, () => held.delete(dir));
    b.addEventListener("keydown", (e) => (e.key === "Enter" || e.key === " ") && held.add(dir));
    b.addEventListener("keyup", () => held.delete(dir));
    b.addEventListener("blur", () => held.delete(dir));
  }
  const arrows: Record<string, Dir> = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" };
  document.addEventListener("keyup", (e) => arrows[e.key] && held.delete(arrows[e.key]));
  window.addEventListener("blur", () => held.clear());
  $("focus-parent").addEventListener("click", () => {
    const p = parentName();
    if (p !== undefined) enter(p);
  });
  $("focus-spin").addEventListener("click", () => spin());
  $("focus-exit").addEventListener("click", exit);

  return {
    get active() {
      return active;
    },
    get name() {
      return name;
    },
    enter,
    exit,
    spin,
    contains(other: string) {
      return !!target()?.getObjectByName(other);
    },
    // Devolve true se a tecla era do foco.
    key(e: KeyboardEvent): boolean {
      if (!active || !arrows[e.key]) return false;
      held.add(arrows[e.key]);
      return true;
    },
    sceneChanged() {
      if (!active) return;
      if (target()) isolate();
      else exit();
    },
    // Devolve true enquanto a câmera anda sozinha ou com a seta apertada.
    frame(dt: number): boolean {
      if (!active) return false;
      const turn = (held.has("right") ? 1 : 0) - (held.has("left") ? 1 : 0);
      const lift = (held.has("up") ? 1 : 0) - (held.has("down") ? 1 : 0);
      if (turn || lift) h.stopGlide();
      else if (!spinning || h.gliding()) return spinning;
      const step = Math.min(dt, 0.05);
      const offset = h.camera.position.clone().sub(h.orbit.target);
      offset.applyAxisAngle(up, turn ? turn * step * 1.6 : spinning ? step * TURN : 0);
      if (lift) h.orbit.target.y = THREE.MathUtils.clamp(h.orbit.target.y + lift * step * offset.length() * 0.55, box.min.y, box.max.y);
      h.camera.position.copy(h.orbit.target).add(offset);
      return true;
    },
  };
}
