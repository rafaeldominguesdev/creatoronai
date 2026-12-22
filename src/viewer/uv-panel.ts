import * as THREE from "three";
import type { UvRecipe } from "../uv.js";
import { checkerCanvas, showChecker } from "./checker.js";
import { icon } from "./icons.js";
import { drawUV, uvPictureOf } from "./uv-draw.js";
import { drawable } from "./work.js";

// Seção "Abrir a peça": em que lugar da imagem cai cada pedaço, com desenho no plano e xadrez.
type Run = (tool: string, args: Record<string, unknown>) => Promise<{ content: { text?: string }[] } | null>;
const ways: [string, string][] = [
  ["auto", "Automático"],
  ["seams", "Pelas costuras"],
  ["box", "Pelos 6 lados"],
  ["plane", "De um lado só"],
  ["cylinder", "Em volta (rótulo)"],
  ["sphere", "Em volta (bola)"],
];
const SIDE = 552;
// Desenhar uma peça pesada demora: só quando a pessoa pede.
const HEAVY = 120000;

export function createUvPanel(run: Run, toast: (text: string, err?: boolean) => void, content: THREE.Object3D, world: THREE.Object3D, materialOf: (o: THREE.Mesh) => THREE.MeshStandardMaterial) {
  let method = "auto";
  let checker: string | null = null;
  let back: (() => void) | null = null;
  const drawn = new Map<string, HTMLCanvasElement>();

  const recipeOf = (o: THREE.Object3D) => o.userData.uv as UvRecipe | undefined;

  function html(o: THREE.Object3D): string {
    if (!(o instanceof THREE.Mesh) || o.userData.decal) return "";
    const r = recipeOf(o);
    const now = r?.method ?? method;
    return (
      `<div data-ptab="material"><div class="sec"><div class="sec-title">Abrir a peça</div>` +
      (r ? `<canvas id="uv-map" class="uv-map" width="${SIDE}" height="${SIDE}" aria-label="A peça aberta no plano, em cima da imagem"></canvas><p class="note">Aberta em ${r.islands ?? 1} ${r.islands === 1 ? "pedaço" : "pedaços"}. Onde estiver vermelho, duas partes usam o mesmo lugar da imagem.</p>` : "") +
      `<div class="prow"><span class="lbl">Jeito</span><select class="sel" id="uv-way">${ways.map(([v, l]) => `<option value="${v}" ${v === now ? "selected" : ""}>${l}</option>`).join("")}</select></div>` +
      `<button class="btn wide-btn" id="uv-open">${icon("unfold", 14)}${r ? "Abrir de novo" : "Abrir a peça"}</button>` +
      `<p class="note">Desmonta a peça no plano, como uma caixa de papelão, pra imagem encaixar sem esticar.${now === "seams" ? " Marque onde cortar no modo de edição (Tab), escolhendo arestas." : ""}</p>` +
      `<label class="check"><input type="checkbox" id="uv-check" ${checker === o.name ? "checked" : ""}> Ver com xadrez de conferência</label>` +
      (r ? `<button class="btn wide-btn" id="uv-none">Voltar ao encaixe normal</button>` : "") +
      `</div></div>`
    );
  }

  function draw(o: THREE.Mesh, force = false) {
    const canvas = document.getElementById("uv-map") as HTMLCanvasElement | null;
    if (!canvas) return;
    const g = canvas.getContext("2d")!;
    const map = materialOf(o).map;
    const key = `${o.geometry.uuid}|${checker === o.name ? "xadrez" : (map?.source.uuid ?? "")}`;
    let hit = drawn.get(key);
    const corners = o.geometry.index?.count ?? o.geometry.getAttribute("position").count;
    if (!hit && corners > HEAVY * 3 && !force) {
      g.fillStyle = "#a6a6ad";
      g.font = "26px -apple-system, sans-serif";
      g.textAlign = "center";
      g.fillText("Peça pesada: clique aqui pra desenhar", SIDE / 2, SIDE / 2);
      canvas.addEventListener("click", () => draw(o, true), { once: true });
      return;
    }
    if (!hit) {
      hit = document.createElement("canvas");
      hit.width = hit.height = SIDE;
      drawUV(hit, uvPictureOf(o, checker === o.name ? checkerCanvas() : drawable(map), materialOf(o)));
      drawn.set(key, hit);
      if (drawn.size > 12) drawn.delete(drawn.keys().next().value!);
    }
    g.drawImage(hit, 0, 0);
  }

  // A cena é refeita a cada mudança: o xadrez precisa voltar pra peça.
  function sync() {
    back?.();
    back = null;
    const o = checker && content.getObjectByName(checker);
    if (o instanceof THREE.Mesh) back = showChecker(o);
  }

  function wire(o: THREE.Object3D) {
    if (!(o instanceof THREE.Mesh)) return;
    const el = (id: string) => document.getElementById(id) as HTMLInputElement | null;
    if (!el("uv-way")) return;
    draw(o);
    el("uv-way")!.addEventListener("change", (e) => (method = (e.target as HTMLSelectElement).value));
    el("uv-open")!.addEventListener("click", async () => {
      method = el("uv-way")!.value;
      toast("Abrindo a peça…");
      const res = await run("unwrap_uv", { name: o.name, method });
      if (!res) return;
      const text = res.content[0]?.text ?? "";
      const warn = /^Atenção: (.+)$/m.exec(text)?.[1];
      toast(warn ?? `Peça aberta em ${/: (\d+ pedaços?)/.exec(text)?.[1] ?? "pedaços"}`, Boolean(warn));
    });
    el("uv-none")?.addEventListener("click", () => void run("unwrap_uv", { name: o.name, method: "none" }));
    el("uv-check")!.addEventListener("change", (e) => {
      checker = (e.target as HTMLInputElement).checked ? o.name : null;
      sync();
      draw(o);
    });
  }

  // Costuras à mostra no modo de edição.
  const lines = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: "#ff5b1f", depthTest: false, transparent: true, linewidth: 2 }));
  lines.renderOrder = 20;
  lines.visible = false;
  lines.matrixAutoUpdate = false;
  world.add(lines);
  function showSeams(o: THREE.Object3D | null) {
    const seams = o && recipeOf(o)?.seams;
    lines.visible = Boolean(seams?.length);
    if (!o || !seams?.length) return;
    lines.geometry.dispose();
    lines.geometry = new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(seams.flat(), 3));
    o.updateWorldMatrix(true, false);
    lines.matrix.copy(o.matrixWorld);
  }

  async function seam(name: string, edges: [number, number][], mode: "add" | "remove") {
    if (!edges.length) return toast("Escolha arestas primeiro: aperte 2 e clique nelas (Shift junta várias).", true);
    const old = content.getObjectByName(name)?.userData.uv as UvRecipe | undefined;
    if (await run("unwrap_uv", { name, method: old && old.method !== "auto" ? undefined : "seams", seams: edges, seam_mode: mode })) toast(mode === "add" ? "Costura marcada: a peça foi cortada aí e aberta de novo" : "Costura tirada");
  }

  return { html, wire, sync, showSeams, seam };
}
