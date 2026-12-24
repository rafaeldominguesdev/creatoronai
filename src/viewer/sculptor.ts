import { keys } from "./keys.js";
import * as THREE from "three";
import { round5, SculptMesh, Stroke, type Brush, type SculptStroke } from "../sculpt.js";
import { icon } from "./icons.js";

// Esculpir com o mouse. Ao vivo roda a mesma conta do app; ao soltar, o traço vai pro sculpt_strokes, que grava.
interface Ctx {
  host: HTMLElement;
  canvas: HTMLCanvasElement;
  content: THREE.Object3D;
  camera: THREE.PerspectiveCamera;
  selected: () => THREE.Object3D | null;
  run: (tool: string, args: Record<string, unknown>) => Promise<unknown>;
  toast: (text: string, err?: boolean) => void;
  changed: () => void;
}
type P3 = [number, number, number];

const list: [Brush, string, string, string][] = [
  ["draw", "Puxar", "sculptDraw", "Levanta a superfície por onde passa"],
  ["inflate", "Inflar", "sculptInflate", "Engorda, cada ponto pra onde ele olha"],
  ["smooth", "Alisar", "smooth", "Tira as ondulações (ou segure Shift)"],
  ["flatten", "Achatar", "sculptFlat", "Deixa a parte plana"],
  ["crease", "Vincar", "sculptCrease", "Faz um sulco fino"],
  ["grab", "Agarrar", "sculptGrab", "Pega um pedaço e leva junto com o mouse"],
];
const MAX_POINTS = 4900;
// Trechos de vértices próximos sobem juntos pra placa de vídeo.
const GAP = 600;

export function createSculptor(ctx: Ctx) {
  let active = false;
  let name: string | null = null;
  let brush: Brush = "draw";
  let px = 40;
  let strength = 0.5;
  let invert = false;
  let mirror: "" | "x" | "y" | "z" = "";
  let made = 0;
  let work: SculptMesh | null = null;
  let busy = false;
  const ray = new THREE.Raycaster();
  const spent = { build: 0, move: [] as number[], save: 0 };

  const bar = document.createElement("div");
  bar.id = "sculpt-bar";
  bar.className = "sel-bar";
  bar.setAttribute("role", "toolbar");
  bar.setAttribute("aria-label", "Esculpir");
  const ring = document.createElement("div");
  ring.className = "paint-ring";
  ring.id = "sculpt-ring";
  ring.style.setProperty("--c", "transparent");
  ring.hidden = true;
  document.getElementById("paint-bar")!.after(bar, ring);
  const axis = (a: string) => `<button data-mirror="${a}" title="Repete igual do outro lado, no eixo ${a.toUpperCase()} da peça">${a.toUpperCase()}</button>`;
  bar.innerHTML =
    `<div class="sel-top"><b>Esculpir</b><span id="sculpt-hint"></span></div>` +
    `<div class="sel-row">${list.map(([b, label, ic, tip]) => `<button data-brush="${b}" title="${tip}">${icon(ic)}${label}</button>`).join("")}</div>` +
    `<div class="sel-row"><label class="paint-size" title="Teclas [ e ]">Tamanho<input type="range" id="sculpt-size" min="8" max="180" value="${px}"></label>` +
    `<label class="paint-size">Força<input type="range" id="sculpt-force" min="0.05" max="1" step="0.05" value="${strength}"></label><span class="fsep"></span>` +
    `<button id="sculpt-invert" title="Afunda em vez de levantar (ou segure Ctrl)">Ao contrário</button><span class="fsep"></span>` +
    `<span class="sculpt-label">Espelho</span>${["x", "y", "z"].map(axis).join("")}<span class="fsep"></span>` +
    `<button id="sculpt-more" title="Divide cada triângulo em quatro pra caber mais detalhe">${icon("subdivide")}Mais detalhe</button>` +
    `<button id="sculpt-undo" title="Desfazer (${keys("⌘Z")})">${icon("undo")}Desfazer</button>` +
    `<button id="sculpt-done" title="Parar de esculpir (Esc)">Pronto</button></div>`;
  const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

  const mesh = () => {
    const o = name ? ctx.content.getObjectByName(name) : null;
    return o instanceof THREE.Mesh && !(o instanceof THREE.SkinnedMesh) ? o : null;
  };

  function render() {
    bar.hidden = !active;
    if (!active) ring.hidden = true;
    bar.querySelectorAll<HTMLElement>("[data-brush]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.brush === brush)));
    bar.querySelectorAll<HTMLElement>("[data-mirror]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.mirror === mirror)));
    el("sculpt-invert").setAttribute("aria-pressed", String(invert));
    el<HTMLButtonElement>("sculpt-invert").disabled = brush === "smooth" || brush === "grab" || brush === "flatten";
    el<HTMLButtonElement>("sculpt-undo").disabled = made === 0;
    el<HTMLInputElement>("sculpt-size").value = String(px);
    ring.style.width = ring.style.height = `${px * 2}px`;
    const m = mesh();
    const tris = m ? (m.geometry.index?.count ?? m.geometry.getAttribute("position").count) / 3 : 0;
    el("sculpt-hint").textContent = tris && tris < 2000 ? "Esta peça tem poucos polígonos: aperte Mais detalhe antes" : "Arraste em cima da peça. No vazio, gira a câmera.";
  }

  bar.addEventListener("click", (e) => {
    const t = e.target as HTMLElement;
    const b = t.closest<HTMLElement>("[data-brush]")?.dataset.brush as Brush | undefined;
    if (b) brush = b;
    const m = t.closest<HTMLElement>("[data-mirror]")?.dataset.mirror as "x" | undefined;
    if (m) mirror = mirror === m ? "" : m;
    render();
  });
  el("sculpt-size").addEventListener("input", (e) => {
    px = Number((e.target as HTMLInputElement).value);
    render();
  });
  el("sculpt-force").addEventListener("input", (e) => (strength = Number((e.target as HTMLInputElement).value)));
  el("sculpt-invert").addEventListener("click", () => {
    invert = !invert;
    render();
  });
  el("sculpt-more").addEventListener("click", async () => {
    if (!name || busy) return;
    busy = true;
    if (await ctx.run("subdivide", { name, levels: 1, smooth: false })) made++;
    busy = false;
    render();
  });
  el("sculpt-undo").addEventListener("click", async () => {
    if (made > 0 && (await ctx.run("undo", {}))) made--;
    render();
  });
  el("sculpt-done").addEventListener("click", () => stop());

  function start() {
    if (active) return stop();
    const o = ctx.selected();
    if (!(o instanceof THREE.Mesh)) return ctx.toast(o ? "Clique numa peça só pra esculpir, não no grupo" : "Selecione uma peça pra esculpir");
    if (o instanceof THREE.SkinnedMesh) return ctx.toast("Peça presa em osso não dá pra esculpir aqui: solte ela do osso antes");
    active = true;
    name = o.name;
    made = 0;
    work = null;
    render();
    ctx.changed();
  }
  function stop() {
    if (!active) return;
    active = false;
    work = null;
    render();
    ctx.changed();
  }
  // Cena nova: a peça pode ter sumido (apagada, desfeita).
  function sceneChanged() {
    if (!active) return;
    if (!mesh()) stop();
    else render();
  }

  // Uma cópia da malha só pro traço: a original pode ser dividida com outras peças.
  function prepare(m: THREE.Mesh): SculptMesh {
    const t0 = performance.now();
    const old = m.geometry as THREE.BufferGeometry;
    const geo = new THREE.BufferGeometry();
    for (const [k, a] of Object.entries(old.attributes)) geo.setAttribute(k, k === "position" || k === "normal" ? (a as THREE.BufferAttribute).clone() : a);
    geo.setIndex(old.index);
    geo.groups = old.groups;
    for (const k of ["position", "normal"]) (geo.getAttribute(k) as THREE.BufferAttribute).setUsage(THREE.DynamicDrawUsage);
    m.updateWorldMatrix(true, false);
    if (!work || !work.adopt(geo, m.matrixWorld)) work = new SculptMesh(geo, m.matrixWorld.clone());
    m.geometry = geo;
    m.frustumCulled = false;
    spent.build = performance.now() - t0;
    return work;
  }

  function upload(geo: THREE.BufferGeometry, verts: number[]) {
    if (!verts.length) return;
    const sorted = Uint32Array.from(verts).sort();
    const runs: [number, number][] = [];
    for (const v of sorted) {
      const now = runs[runs.length - 1];
      if (now && v - now[1] <= GAP) now[1] = v;
      else runs.push([v, v]);
    }
    for (const k of ["position", "normal"]) {
      const a = geo.getAttribute(k) as THREE.BufferAttribute;
      if (runs.length < 48) for (const [from, to] of runs) a.addUpdateRange(from * 3, (to - from + 1) * 3);
      a.needsUpdate = true;
    }
  }

  function aim(x: number, y: number) {
    const r = ctx.canvas.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1), ctx.camera);
    return ray.ray;
  }
  const metres = (distance: number) => (px * 2 * distance * Math.tan((ctx.camera.fov * Math.PI) / 360)) / ctx.camera.zoom / ctx.canvas.clientHeight;

  ctx.host.addEventListener("pointermove", (e) => {
    if (!active) return;
    const r = ctx.host.getBoundingClientRect();
    ring.hidden = e.target !== ctx.canvas;
    ring.style.left = `${e.clientX - r.left}px`;
    ring.style.top = `${e.clientY - r.top}px`;
  });
  ctx.host.addEventListener("pointerleave", () => (ring.hidden = true));

  ctx.host.addEventListener(
    "pointerdown",
    (e) => {
      if (!active || e.button !== 0 || e.target !== ctx.canvas) return;
      const m = mesh();
      if (!m) return stop();
      // Clique fora da peça continua sendo da câmera.
      const sight = aim(e.clientX, e.clientY);
      const box = new THREE.Box3().setFromObject(m);
      if (!sight.intersectBox(box, new THREE.Vector3())) return;
      const original = m.geometry as THREE.BufferGeometry;
      const s = prepare(m);
      const first = s.raycast(sight.origin, sight.direction);
      if (busy || !first) {
        m.geometry = original;
        if (first) {
          e.stopPropagation();
          e.preventDefault();
        }
        return;
      }
      e.stopPropagation();
      e.preventDefault();
      busy = true;
      spent.move = [];
      const now = e.shiftKey ? "smooth" : brush;
      const flips = now === "draw" || now === "inflate" || now === "crease";
      const args = {
        brush: now,
        size: round5(metres(first.distanceTo(ctx.camera.position))) || 1e-5,
        strength,
        ...(flips && invert !== e.ctrlKey ? { invert: true } : {}),
        ...(mirror ? { mirror } : {}),
      } satisfies Omit<SculptStroke, "points">;
      const stroke = new Stroke(s, args);
      const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(ctx.camera.getWorldDirection(new THREE.Vector3()), first);
      const points: P3[] = [];
      const add = (p: THREE.Vector3) => {
        const q = p.toArray().map(round5) as P3;
        const was = points.at(-1);
        if (was && Math.hypot(q[0] - was[0], q[1] - was[1], q[2] - was[2]) < args.size * 0.04) return;
        if (points.length >= MAX_POINTS) return;
        // Agarrar só precisa do começo e do fim: o meio do caminho não muda o resultado.
        if (now === "grab" && points.length > 1) points[1] = q;
        else points.push(q);
        stroke.add(q);
      };
      const show = () => upload(m.geometry, s.flush());
      add(first);
      show();
      const move = (ev: PointerEvent) => {
        const t0 = performance.now();
        const steps = now !== "grab" && ev.getCoalescedEvents?.().length ? ev.getCoalescedEvents() : [ev];
        for (const c of steps) {
          const line = aim(c.clientX, c.clientY);
          const p = now === "grab" ? line.intersectPlane(plane, new THREE.Vector3()) : s.raycast(line.origin, line.direction);
          if (p) add(p);
        }
        show();
        spent.move.push(performance.now() - t0);
      };
      const up = async () => {
        removeEventListener("pointermove", move);
        removeEventListener("pointerup", up);
        removeEventListener("pointercancel", up);
        const live = m.geometry;
        const t0 = performance.now();
        const useful = stroke.moved.size > 0 && (now !== "grab" || points.length > 1);
        const ok = useful && (await ctx.run("sculpt_strokes", { strokes: [{ name: m.name, points, ...args }] }));
        spent.save = performance.now() - t0;
        if (ok) made++;
        else {
          m.geometry = original;
          work = null;
          if (!useful && now !== "grab") ctx.toast("A malha é grossa pra este pincel: aperte Mais detalhe ou aumente o tamanho");
        }
        if (mesh()?.geometry !== live) live.dispose();
        busy = false;
        render();
      };
      addEventListener("pointermove", move);
      addEventListener("pointerup", up);
      addEventListener("pointercancel", up);
    },
    true,
  );
  render();

  // Só leitura, pro teste da janela medir o tempo.
  (window as unknown as { __sculpt: unknown }).__sculpt = { spent, state: () => ({ active, name, brush, mirror, busy }) };
  return {
    start,
    stop,
    sceneChanged,
    key(k: string): boolean {
      if (!active) return false;
      if (k === "[") px = Math.max(8, Math.round(px / 1.2));
      else if (k === "]") px = Math.min(180, Math.round(px * 1.2));
      else return false;
      render();
      return true;
    },
    get active() {
      return active;
    },
  };
}
