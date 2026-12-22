import * as THREE from "three";
import { expand, slideRails, type Expand } from "../meshedit.js";
import type { Selection, Topology } from "../topology.js";
import { icon } from "./icons.js";
import { shown, stored, unitTag } from "./settings.js";

// Faca, deslizar, ligar, dissolver, ponte, seleção que cresce e puxar macio: a parte de mouse do modo de edição.
// O corte de verdade é sempre do edit_mesh; aqui só se vê a linha e a prévia.

interface Inner {
  dom: HTMLCanvasElement;
  camera: THREE.PerspectiveCamera;
  world: THREE.Object3D;
  mesh(): THREE.Mesh | null;
  topo(): Topology | null;
  selection(): Selection;
  setSelection(s: Selection): void;
  pickEdge(x: number, y: number): [number, number] | null;
  center(): THREE.Vector3 | null; // meio da seleção, no espaço da peça
  run(args: Record<string, unknown>): Promise<boolean>;
  preview(moves: Map<number, THREE.Vector3>): void;
  commit(args: Record<string, unknown> | null): Promise<void>;
  refresh(): void;
  toast(text: string, err?: boolean): void;
  translating(): boolean;
}

type Mode = "knife" | "slide";
const asks: Record<Mode, string> = {
  knife: "Arraste uma linha por cima da peça pra cortar",
  slide: "Arraste pros lados pra deslizar a aresta",
};

export function createEditTools(ctx: Inner) {
  const host = document.getElementById("viewport")!;
  let mode: Mode | null = null;
  let through = false;
  let soft = false;
  let radius = 0.3;

  const bar = document.createElement("div");
  bar.id = "edit-bar";
  bar.className = "focus-bar cut-bar";
  bar.setAttribute("role", "status");
  bar.hidden = true;
  bar.innerHTML = `<span class="dot"></span><span id="edit-ask"></span><button id="edit-through" aria-pressed="false" title="Corta também o lado de trás">Atravessar</button><button id="edit-stop" title="Parar (Esc)">Pronto</button>`;
  host.appendChild(bar);
  const line = document.createElement("div");
  line.className = "knife-line";
  line.hidden = true;
  host.appendChild(line);

  // Roda que mostra até onde o puxar macio alcança.
  const ring = new THREE.LineLoop(
    new THREE.BufferGeometry().setFromPoints(Array.from({ length: 64 }, (_, i) => new THREE.Vector3(Math.cos((i / 32) * Math.PI), Math.sin((i / 32) * Math.PI), 0))),
    new THREE.LineBasicMaterial({ color: "#d6d6db", transparent: true, opacity: 0.7, depthTest: false }),
  );
  ring.renderOrder = 20;
  ring.visible = false;
  ring.frustumCulled = false;
  ctx.world.add(ring);

  function show() {
    bar.hidden = !mode;
    line.hidden = true;
    if (mode) document.getElementById("edit-ask")!.textContent = asks[mode];
    document.getElementById("edit-through")!.hidden = mode !== "knife";
    document.getElementById("edit-through")!.setAttribute("aria-pressed", String(through));
  }
  function start(next: Mode) {
    if (mode === next) return stop();
    if (next === "slide") {
      const t = ctx.topo();
      const s = ctx.selection();
      if (!t || !s.edges?.length) return ctx.toast("Escolha as arestas que vão deslizar: tecle 2 e clique nelas (dois cliques pegam a linha inteira)");
      try {
        slideRails(t, s);
      } catch (e) {
        return ctx.toast((e as Error).message, true);
      }
    }
    mode = next;
    show();
  }
  function stop() {
    if (!mode) return;
    mode = null;
    show();
  }
  document.getElementById("edit-stop")!.addEventListener("click", stop);
  document.getElementById("edit-through")!.addEventListener("click", () => {
    through = !through;
    show();
  });

  const ray = new THREE.Raycaster();
  function under(x: number, y: number, m: THREE.Mesh, far: number): THREE.Vector3 {
    const r = ctx.dom.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1), ctx.camera);
    return m.worldToLocal(ray.ray.at(far, new THREE.Vector3()));
  }
  const r6 = (v: THREE.Vector3) => v.toArray().map((n) => Math.round(n * 1e6) / 1e6);

  // Na descida, antes da câmera, das setas e da seleção.
  document.getElementById("canvas-host")!.addEventListener(
    "pointerdown",
    (e) => {
      const m = ctx.mesh();
      if (!mode || !m || e.button !== 0 || e.target !== ctx.dom) return;
      e.stopPropagation();
      e.preventDefault();
      m.updateWorldMatrix(true, false);
      const track = mode === "knife" ? knifeDrag(e, m) : slideDrag(e, m);
      const move = (ev: PointerEvent) => track.move(ev);
      const up = (ev: PointerEvent) => {
        removeEventListener("pointermove", move);
        removeEventListener("pointerup", up);
        removeEventListener("pointercancel", up);
        void track.up(ev);
      };
      addEventListener("pointermove", move);
      addEventListener("pointerup", up);
      addEventListener("pointercancel", up);
    },
    true,
  );

  function knifeDrag(e: PointerEvent, m: THREE.Mesh) {
    const [x0, y0] = [e.clientX, e.clientY];
    const at = host.getBoundingClientRect();
    return {
      move(ev: PointerEvent) {
        const [dx, dy] = [ev.clientX - x0, ev.clientY - y0];
        line.hidden = false;
        line.style.width = `${Math.hypot(dx, dy)}px`;
        line.style.transform = `translate(${x0 - at.left}px, ${y0 - at.top}px) rotate(${Math.atan2(dy, dx)}rad)`;
      },
      async up(ev: PointerEvent) {
        line.hidden = true;
        if (ev.type !== "pointerup" || Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6) return;
        const far = ctx.camera.position.distanceTo(new THREE.Box3().setFromObject(m).getCenter(new THREE.Vector3()));
        const pts = [under(x0, y0, m, far), under(ev.clientX, ev.clientY, m, far)].map(r6);
        const eye = r6(m.worldToLocal(ctx.camera.getWorldPosition(new THREE.Vector3())));
        if (await ctx.run({ op: "knife", line: pts, eye, through })) document.getElementById("edit-ask")!.textContent = "Cortado. Arraste outra linha, ou Pronto pra terminar";
      },
    };
  }

  function slideDrag(e: PointerEvent, m: THREE.Mesh) {
    const t = ctx.topo()!;
    const s = ctx.selection();
    const rails = s.edges?.length ? slideRails(t, s) : [];
    const px = (p: THREE.Vector3) => {
      const q = p.clone().applyMatrix4(m.matrixWorld).project(ctx.camera);
      return new THREE.Vector2((q.x / 2) * ctx.dom.clientWidth, (-q.y / 2) * ctx.dom.clientHeight);
    };
    const own = (v: number) => new THREE.Vector3().fromArray(t.pos, v * 3);
    // Na tela, quanto cada lado anda: o mouse segue o lado pra onde foi puxado.
    const lean = { left: new THREE.Vector2(), right: new THREE.Vector2() };
    for (const k of ["left", "right"] as const) {
      const list = rails.filter((r) => r[k]);
      for (const r of list) lean[k].add(px(r[k]!).sub(px(own(r.v))).divideScalar(list.length));
    }
    let amount = 0;
    return {
      move(ev: PointerEvent) {
        const d = new THREE.Vector2(ev.clientX - e.clientX, ev.clientY - e.clientY);
        const part = (l: THREE.Vector2) => (l.length() > 2 ? d.dot(l) / l.lengthSq() : 0);
        const [l, r] = [part(lean.left), part(lean.right)];
        amount = Math.round(Math.min(1, Math.max(l, r, 0)) * 1000) / 1000;
        if (r > l) amount = -amount;
        const moves = new Map<number, THREE.Vector3>();
        for (const k of rails) {
          const to = amount > 0 ? k.left : k.right;
          moves.set(k.v, to ? own(k.v).lerp(to, Math.abs(amount)) : own(k.v));
        }
        ctx.preview(moves);
        document.getElementById("edit-ask")!.textContent = `Deslizando ${Math.round(Math.abs(amount) * 100)}% do caminho`;
      },
      async up(ev: PointerEvent) {
        await ctx.commit(ev.type === "pointerup" && amount ? { op: "slide", amount } : null);
        stop();
      },
    };
  }

  function more(how: Expand, x?: number, y?: number) {
    const t = ctx.topo();
    if (!t) return;
    let s = ctx.selection();
    if (x !== undefined && y !== undefined) {
      const edge = ctx.pickEdge(x, y);
      if (!edge) return;
      s = { edges: [edge] };
    }
    try {
      ctx.setSelection(expand(t, s, how));
    } catch {
      ctx.toast(how === "grow" || how === "shrink" ? "Escolha algo antes" : "Tecle 2 e clique numa aresta: a linha sai dela");
    }
  }

  const ops = {
    knife: () => start("knife"),
    slide: () => start("slide"),
    connect: () => {
      const t = ctx.topo();
      const s = ctx.selection();
      if (!t || s.vertices?.length !== 2) return ctx.toast("Escolha 2 vértices pra ligar: tecle 1 e clique neles segurando Shift");
      void ctx.run({ op: "connect", ...s });
    },
    dissolve: () => {
      const s = ctx.selection();
      if (!s.vertices?.length && !s.edges?.length && !s.faces?.length) return ctx.toast("Escolha as arestas, vértices ou faces que vão sumir");
      void ctx.run({ op: "dissolve", ...s });
    },
    bridge: () => {
      const s = ctx.selection();
      if (!s.edges?.length && !s.faces?.length) return ctx.toast("Escolha duas faces (tecla 3) ou as arestas de duas bordas abertas (tecla 2)");
      void ctx.run({ op: "bridge", ...s });
    },
    soft: () => {
      soft = !soft;
      ctx.refresh();
      ctx.toast(soft ? "Puxar macio ligado: a vizinhança acompanha" : "Puxar macio desligado");
    },
  };

  const btn = (id: string, ic: string, label: string, k: string, tip: string) => `<button class="btn" id="${id}" title="${tip}">${icon(ic, 14)}${label}${k ? `<kbd>${k}</kbd>` : ""}</button>`;

  return {
    ops,
    more,
    stop,
    get mode() {
      return mode;
    },
    get softRadius() {
      return soft ? radius : 0;
    },
    // Teclas novas do modo de edição, as mesmas do Blender. Devolve true se era daqui.
    key(e: KeyboardEvent): boolean {
      const k = e.key.toLowerCase();
      if (e.metaKey || e.altKey) return false;
      if (e.ctrlKey) {
        if (k === "x") ops.dissolve();
        else if (k === "+" || k === "=") more("grow");
        else if (k === "-") more("shrink");
        else return false;
        return true;
      }
      if (e.shiftKey) return false;
      if (k === "escape" && mode) stop();
      else if (k === "k") ops.knife();
      else if (k === "j") ops.connect();
      else if (k === "o") ops.soft();
      else if (k === "g" && ctx.translating() && ctx.selection().edges?.length) ops.slide();
      else return false;
      return true;
    },
    menu: () => [
      { label: "Faca", key: "K", icon: "knife", run: ops.knife },
      { label: "Ligar 2 vértices", key: "J", icon: "connect", run: ops.connect },
      { label: "Deslizar aresta", key: "G G", icon: "slide", run: ops.slide },
      { label: "Dissolver", key: "⌃X", icon: "dissolve", run: ops.dissolve },
      { label: "Ponte entre dois lados", icon: "bridge", run: ops.bridge },
      { sep: true as const },
      { label: "Escolher a linha inteira", icon: "edgeLoop", run: () => more("loop") },
      { label: "Escolher as paralelas em volta", icon: "loopCut", run: () => more("ring") },
      { label: "Escolher a volta de faces", icon: "faceMode", run: () => more("face_loop") },
      { label: "Aumentar a escolha", key: "⌃+", icon: "plus", run: () => more("grow") },
      { label: "Diminuir a escolha", key: "⌃−", icon: "minus", run: () => more("shrink") },
      { label: soft ? "Desligar o puxar macio" : "Puxar macio, com a vizinhança", key: "O", icon: "smooth", run: ops.soft },
    ],
    html: () =>
      `<div class="sec"><div class="sec-title">Cortar e ligar</div><div class="ebtns">` +
      btn("e-knife", "knife", "Faca", "K", "Arraste uma linha por cima da peça pra cortar") +
      btn("e-connect", "connect", "Ligar", "J", "Uma aresta nova entre 2 vértices") +
      btn("e-slide", "slide", "Deslizar", "G", "A aresta escolhida anda por cima das faces vizinhas") +
      btn("e-dissolve", "dissolve", "Dissolver", "⌃X", "Some com a aresta sem abrir buraco") +
      btn("e-bridge", "bridge", "Ponte", "", "Liga duas faces ou duas bordas abertas") +
      `</div></div><div class="sec"><div class="sec-title">Escolher mais</div><div class="ebtns">` +
      btn("e-loop", "edgeLoop", "Linha inteira", "", "A linha de arestas toda. Dois cliques numa aresta fazem o mesmo") +
      btn("e-ring", "loopCut", "Paralelas", "", "As arestas paralelas em volta da peça") +
      btn("e-strip", "faceMode", "Volta de faces", "", "A tira de faces que cruza a aresta") +
      btn("e-grow", "plus", "Aumentar", "⌃+", "Pega os vizinhos também") +
      btn("e-shrink", "minus", "Diminuir", "⌃−", "Larga a beirada") +
      `</div></div><div class="sec"><div class="sec-title">Puxar macio</div>` +
      `<label class="check"><input type="checkbox" id="e-soft" ${soft ? "checked" : ""}> A vizinhança acompanha <kbd>O</kbd></label>` +
      `<div class="op"><div class="fields"><label><span>Até que distância${unitTag("edit.soft")}</span><input type="number" id="e-soft-r" value="${shown("edit.soft", radius)}" step="${shown("edit.soft", 0.05)}" min="0"></label></div></div></div>`,
    wire(root: HTMLElement) {
      const on = (id: string, fn: () => void) => root.querySelector(`#${id}`)?.addEventListener("click", fn);
      on("e-knife", ops.knife);
      on("e-connect", ops.connect);
      on("e-slide", ops.slide);
      on("e-dissolve", ops.dissolve);
      on("e-bridge", ops.bridge);
      on("e-loop", () => more("loop"));
      on("e-ring", () => more("ring"));
      on("e-strip", () => more("face_loop"));
      on("e-grow", () => more("grow"));
      on("e-shrink", () => more("shrink"));
      root.querySelector("#e-soft")?.addEventListener("change", ops.soft);
      const r = root.querySelector<HTMLInputElement>("#e-soft-r");
      r?.addEventListener("change", () => {
        const v = stored("edit.soft", Number(r.value));
        if (v > 0) radius = v;
        r.value = String(shown("edit.soft", radius));
      });
    },
    frame() {
      const m = ctx.mesh();
      const c = soft && m ? ctx.center() : null;
      ring.visible = Boolean(c);
      if (!c || !m) return;
      ring.position.copy(c.applyMatrix4(m.matrixWorld));
      ring.quaternion.copy(ctx.camera.quaternion);
      ring.scale.setScalar(radius * m.getWorldScale(new THREE.Vector3()).x);
    },
    exit() {
      stop();
      ring.visible = false;
    },
  };
}
