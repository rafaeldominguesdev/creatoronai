import { keys } from "./keys.js";
import * as THREE from "three";
import { icon } from "./icons.js";

// Pincel: arrastar em cima de uma peça pinta; arrastar no vazio continua girando a câmera.
interface Ctx {
  host: HTMLElement;
  canvas: HTMLCanvasElement;
  world: THREE.Object3D;
  content: THREE.Object3D;
  camera: THREE.Camera;
  run: (tool: string, args: Record<string, unknown>) => Promise<unknown>;
  toast: (text: string, err?: boolean) => void;
  changed: () => void;
}
const colors = ["#ff5b1f", "#d62828", "#f2c230", "#3f8f4f", "#2f6fb0", "#6b4a2f", "#f4f1ea", "#1c1c1f"];
const MAX = 1500;

export function createPainter(ctx: Ctx) {
  let active = false;
  let color = colors[0];
  // Tamanho em pixels da tela: serve igual pra peça pequena e grande; vira metros na hora de pintar.
  let px = 22;
  let soft = false;
  let erase = false;
  let made = 0;
  const bar = document.getElementById("paint-bar")!;
  const ring = document.getElementById("paint-ring")!;
  const ray = new THREE.Raycaster();

  bar.innerHTML =
    `<div class="sel-top"><b>Pintar</b><span>Arraste em cima da peça. No vazio, gira a câmera.</span></div>` +
    `<div class="sel-row"><span class="paint-colors">${colors.map((c) => `<button data-color="${c}" style="--c:${c}" aria-label="Cor ${c}"></button>`).join("")}` +
    `<input type="color" id="paint-color" value="${color}" aria-label="Outra cor" title="Outra cor"></span><span class="fsep"></span>` +
    `<label class="paint-size">Tamanho<input type="range" id="paint-size" min="5" max="90" value="${px}"></label><span class="fsep"></span>` +
    `<button id="paint-soft" aria-pressed="false" title="A tinta some aos poucos na borda">Borda macia</button>` +
    `<button id="paint-erase" aria-pressed="false" title="Tira a tinta e mostra o que estava embaixo">Apagar tinta</button>` +
    `<button id="paint-undo" title="Desfazer (${keys("⌘Z")})">${icon("undo")}Desfazer</button><span class="fsep"></span>` +
    `<button id="paint-done" title="Parar de pintar (Esc)">Pronto</button></div>`;
  const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

  function render() {
    bar.hidden = !active;
    if (!active) ring.hidden = true;
    bar.querySelectorAll<HTMLElement>("[data-color]").forEach((b) => b.setAttribute("aria-pressed", String(!erase && b.dataset.color === color)));
    el<HTMLInputElement>("paint-color").value = color;
    el("paint-soft").setAttribute("aria-pressed", String(soft));
    el("paint-erase").setAttribute("aria-pressed", String(erase));
    el<HTMLButtonElement>("paint-undo").disabled = made === 0;
    ring.style.width = ring.style.height = `${px * 2}px`;
    ring.style.setProperty("--c", erase ? "transparent" : color);
  }
  bar.addEventListener("click", (e) => {
    const c = (e.target as HTMLElement).closest<HTMLElement>("[data-color]")?.dataset.color;
    if (c) [color, erase] = [c, false];
    render();
  });
  el("paint-color").addEventListener("input", (e) => {
    [color, erase] = [(e.target as HTMLInputElement).value, false];
    render();
  });
  el("paint-size").addEventListener("input", (e) => {
    px = Number((e.target as HTMLInputElement).value);
    render();
  });
  el("paint-soft").addEventListener("click", () => (soft = !soft));
  el("paint-erase").addEventListener("click", () => (erase = !erase));
  el("paint-undo").addEventListener("click", async () => {
    if (made > 0 && (await ctx.run("undo", {}))) made--;
    render();
  });
  el("paint-done").addEventListener("click", () => stop());

  function start() {
    if (active) return stop();
    active = true;
    made = 0;
    render();
    ctx.changed();
  }
  function stop() {
    if (!active) return;
    active = false;
    render();
    ctx.changed();
  }

  function hitAt(e: PointerEvent) {
    const r = ctx.canvas.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), ctx.camera);
    const hit = ray.intersectObjects(ctx.content.children, true).find((h) => h.object.visible && h.object instanceof THREE.Mesh);
    return hit?.face ? { name: hit.object.name, point: hit.point, normal: hit.face.normal.clone().transformDirection(hit.object.matrixWorld), distance: hit.distance } : null;
  }
  const metres = (distance: number) => {
    const cam = ctx.camera as THREE.PerspectiveCamera;
    return (px * 2 * distance * Math.tan((cam.fov * Math.PI) / 360)) / cam.zoom / ctx.canvas.clientHeight;
  };

  ctx.host.addEventListener("pointermove", (e) => {
    if (!active) return;
    const r = ctx.host.getBoundingClientRect();
    ring.hidden = e.target !== ctx.canvas;
    ring.style.left = `${e.clientX - r.left}px`;
    ring.style.top = `${e.clientY - r.top}px`;
  });
  ctx.host.addEventListener("pointerleave", () => (ring.hidden = true));
  // Na descida, antes da câmera e da seleção.
  ctx.host.addEventListener(
    "pointerdown",
    (e) => {
      if (!active || e.button !== 0 || e.target !== ctx.canvas) return;
      const first = hitAt(e);
      if (!first) return;
      e.stopPropagation();
      e.preventDefault();
      const size = metres(first.distance);
      const parts: { name: string; points: number[][] }[] = [];
      // Enquanto arrasta, marcas simples mostram o caminho; a tinta de verdade entra ao soltar.
      const marks = new THREE.InstancedMesh(
        new THREE.CircleGeometry(size, 24),
        new THREE.MeshBasicMaterial({ color: erase ? "#8a8a90" : color, transparent: erase || soft, opacity: erase || soft ? 0.45 : 1, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }),
        MAX,
      );
      marks.count = 0;
      marks.frustumCulled = false;
      ctx.world.add(marks);
      let last: THREE.Vector3 | null = null;
      const put = (h: NonNullable<ReturnType<typeof hitAt>>) => {
        if (last && last.distanceTo(h.point) < size * 0.25 && parts.at(-1)?.name === h.name) return;
        last = h.point.clone();
        if (parts.at(-1)?.name !== h.name) parts.push({ name: h.name, points: [] });
        parts.at(-1)!.points.push(h.point.toArray());
        if (marks.count < MAX) {
          const turn = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), h.normal);
          marks.setMatrixAt(marks.count++, new THREE.Matrix4().compose(h.point.clone().addScaledVector(h.normal, size * 0.02), turn, new THREE.Vector3(1, 1, 1)));
          marks.instanceMatrix.needsUpdate = true;
        }
      };
      put(first);
      const move = (ev: PointerEvent) => {
        for (const c of ev.getCoalescedEvents?.().length ? ev.getCoalescedEvents() : [ev]) {
          const h = hitAt(c);
          if (h) put(h);
          else if (parts.at(-1)?.points.length) parts.push({ name: "", points: [] });
        }
      };
      const up = async () => {
        removeEventListener("pointermove", move);
        removeEventListener("pointerup", up);
        removeEventListener("pointercancel", up);
        const strokes = parts.filter((p) => p.points.length).map((p) => ({ name: p.name, points: p.points, size, color, soft: soft ? 1 : 0, ...(erase ? { erase } : {}) }));
        const ok = await ctx.run("paint_strokes", { strokes });
        marks.removeFromParent();
        marks.geometry.dispose();
        (marks.material as THREE.Material).dispose();
        marks.dispose();
        if (ok) made++;
        render();
      };
      addEventListener("pointermove", move);
      addEventListener("pointerup", up);
      addEventListener("pointercancel", up);
    },
    true,
  );
  render();
  return {
    start,
    stop,
    get active() {
      return active;
    },
  };
}
