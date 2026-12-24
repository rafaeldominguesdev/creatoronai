import { keys } from "./keys.js";
import * as THREE from "three";
import { collisionLabels, collisionOf, collisionShapes } from "../collision.js";
import { lodOf, lodOwners, MAX_LEVELS, previewLevel } from "../lod.js";
import { simplifyReady } from "../simplify.js";
import type { Fix, Target, Weight } from "../weight-types.js";
import { colliderLines } from "./collision-view.js";
import { icon } from "./icons.js";
import type { ToolResult } from "./viewer.js";

// Peso, colisão e versões de longe na janela: tudo pelas ferramentas check_weight, set_collision e set_lod.
export interface GameHooks {
  content: THREE.Group;
  world: THREE.Object3D;
  run(tool: string, args: Record<string, unknown>): Promise<ToolResult | null>;
  selected(): THREE.Object3D | null;
  select(name: string | null): void;
  look(name: string): void;
  toast(text: string, err?: boolean): void;
  // A cena da tela mudou: redesenhar.
  redraw(): void;
  opening(): void;
}

export function createGamePanel(h: GameHooks) {
  const panel = document.getElementById("weight-panel")!;
  const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const n = (v: number) => v.toLocaleString("pt-BR");
  let device: Target = "mobile";
  let data: Weight | null = null;
  let busy = "";
  let message = "";

  async function measure() {
    if (panel.hidden) return;
    if (!h.content.children.length) {
      [data, message] = [null, "A cena está vazia. Adicione ou peça um modelo primeiro."];
      return render();
    }
    // Sem o run da janela: medir não é uma ação da pessoa e o erro aparece aqui mesmo.
    const res = await window.creator.invoke("check_weight", { device, json: true });
    const text = res.content[0]?.text ?? "";
    [data, message] = res.isError ? [null, text] : [JSON.parse(text) as Weight, ""];
    render();
  }

  function render() {
    if (panel.hidden) return;
    const head = `<div class="sp-head"><b>O que está pesado?</b><button class="btn icon-only" data-do="close" aria-label="Fechar">${icon("x", 14)}</button></div>`;
    if (!data) {
      panel.innerHTML = `${head}<div class="sp-body"><p class="note">${esc(message || "Medindo...")}</p></div>`;
      return;
    }
    const w = data;
    const note = (t: Target, label: string) =>
      `<button data-device="${t}" aria-pressed="${t === device}"><span>${label}</span><b>${n(w.notes[t].note)}</b><small>${w.notes[t].word}</small></button>`;
    const fix = (f: Fix, i: number) =>
      `<li><span>${esc(f.text)}</span><button class="btn" data-fix="${i}" ${busy ? "disabled" : ""}>${busy === String(i) ? "Consertando..." : f.tool === "export_glb" ? "Exportar..." : "Consertar"}</button></li>`;
    panel.innerHTML =
      head +
      `<div class="sp-body"><div class="wp-notes">${note("mobile", "Celular")}${note("pc", "PC")}</div>` +
      `<p class="note">Nota de 0 a 10. ${w.notes[device].note < 8.5 ? `O que mais pesa: ${w.notes[device].worst}.` : "Está leve pro jogo."}</p>` +
      `<dl class="wp-list"><dt>Triângulos</dt><dd>${n(w.triangles)}</dd><dt>Vezes que o jogo desenha</dt><dd>${n(w.draws)}</dd><dt>Materiais</dt><dd>${n(w.materials)}</dd><dt>Imagens na placa de vídeo</dt><dd>${n(w.textures.mb)} MB</dd><dt>Arquivo .glb</dt><dd>uns ${n(w.fileMB)} MB</dd></dl>` +
      `<div class="sp-title">Mais pesadas</div><div class="wp-heavy">${w.heaviest.map((p) => `<button data-look="${esc(p.name)}" title="Mostrar na tela"><span>${esc(p.name)}</span><i style="width:${Math.max(2, p.share * 100)}%"></i><small>${n(p.triangles)}</small></button>`).join("")}</div>` +
      `<div class="sp-title">${w.fixes.length ? "Como consertar" : "Nada pra consertar"}</div>` +
      (w.fixes.length ? `<ol class="wp-fixes">${w.fixes.map(fix).join("")}</ol><p class="note">O primeiro é o que mais ajuda. ${keys("⌘Z")} desfaz.</p>` : `<p class="note">Do jeito que está, roda bem ${device === "mobile" ? "no celular" : "no PC"}.</p>`) +
      `</div>`;
  }

  async function repair(i: number) {
    const f = data?.fixes[i];
    if (!f || busy) return;
    busy = String(i);
    render();
    try {
      if (f.tool === "export_glb") {
        const { light, textures, texture_size } = f.args as { light?: boolean; textures?: "png" | "webp"; texture_size?: number };
        const res = await window.creator.exportDialog({ light, textures, texture_size });
        if (res) h.toast(res.content[0]?.text ?? "Exportado", res.isError);
      } else {
        const res = await h.run(f.tool, f.args);
        if (res) h.toast(res.content[0]?.text ?? "Consertado");
      }
    } finally {
      busy = "";
      await measure();
    }
  }

  panel.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("button");
    if (!b) return;
    if (b.dataset.do === "close") close();
    else if (b.dataset.device) {
      device = b.dataset.device as Target;
      void measure();
    } else if (b.dataset.look) {
      h.select(b.dataset.look);
      h.look(b.dataset.look);
    } else if (b.dataset.fix) void repair(Number(b.dataset.fix));
  });
  function open() {
    h.opening();
    panel.hidden = false;
    data = null;
    message = "";
    render();
    void measure();
  }
  function close() {
    panel.hidden = true;
  }

  // O que aparece por cima da cena: formas de colisão e como o objeto fica de longe.
  let showCollision = false;
  let far = 0;
  let extra: THREE.Object3D[] = [];
  let hidden: THREE.Object3D[] = [];
  function clear() {
    for (const o of extra) {
      o.removeFromParent();
      (o as THREE.Mesh).geometry?.dispose();
    }
    for (const o of hidden) o.visible = true;
    [extra, hidden] = [[], []];
  }
  async function view() {
    if (!showCollision && !far) {
      if (extra.length) h.redraw();
      return clear();
    }
    await simplifyReady;
    clear();
    if (far) {
      const seen: THREE.Object3D[] = [];
      h.content.traverseVisible((o) => o instanceof THREE.Mesh && seen.push(o));
      extra.push(...previewLevel(h.content, h.world, far));
      hidden = seen.filter((o) => !o.visible);
    }
    if (showCollision) {
      const lines = colliderLines(h.content);
      h.world.add(...lines);
      extra.push(...lines);
    }
    h.redraw();
  }
  const has = (test: (o: THREE.Object3D) => boolean) => {
    let any = false;
    h.content.traverse((o) => (any ||= test(o)));
    return any;
  };
  function toggleCollision(on = !showCollision) {
    if (on && !has((o) => Boolean(collisionOf(o)))) return h.toast("Nenhum objeto tem colisão ainda. Escolha um objeto e defina em Propriedades, no quadro No jogo.");
    showCollision = on;
    const box = document.getElementById("g-show") as HTMLInputElement | null;
    if (box) box.checked = on;
    void view();
  }
  function setFar(level: number) {
    if (level && !lodOwners(h.content).length) return h.toast("Nenhum objeto tem versão de longe ainda. Escolha um objeto e defina em Propriedades, no quadro No jogo.");
    far = level;
    void view();
  }

  // Quadro "No jogo" das propriedades.
  function html(o: THREE.Object3D): string {
    if (o instanceof THREE.Bone || o instanceof THREE.Light) return "";
    let meshes = 0;
    let own = "";
    o.traverse((c) => {
      if (!(c instanceof THREE.Mesh)) return;
      meshes++;
      if (c !== o && collisionOf(c)) own ||= collisionOf(c)!.shape;
    });
    if (!meshes) return "";
    const spec = collisionOf(o);
    const each = !spec && own && !(o instanceof THREE.Mesh);
    const now = spec?.shape ?? (each ? "each" : "none");
    const names: Record<string, string> = { none: "Nenhuma (atravessa)", auto: "Automática", box: "Caixa", sphere: "Esfera", capsule: "Cápsula", convex: "Casca em volta", mesh: "Segue a forma, com os vãos", ignore: "Não conta no grupo" };
    const options = ["none", ...collisionShapes, ...(o.parent !== h.content ? ["ignore"] : [])].map((k) => `<option value="${k}" ${k === now ? "selected" : ""}>${names[k] ?? collisionLabels[k]}</option>`).join("");
    const piece = !(o instanceof THREE.Mesh) && meshes > 1 ? `<option value="each" ${each ? "selected" : ""}>Uma pra cada peça</option>` : "";
    const lod = lodOf(o)?.levels ?? 0;
    return (
      `<div data-ptab="object"><div class="sec"><div class="sec-title">No jogo</div>` +
      `<div class="prow"><span class="lbl">Colisão</span><select class="sel" id="g-col">${options}${piece}</select></div>` +
      (o instanceof THREE.SkinnedMesh
        ? ""
        : `<div class="prow"><span class="lbl">De longe</span><select class="sel" id="g-lod">${Array.from({ length: MAX_LEVELS + 1 }, (_, i) => `<option value="${i}" ${i === lod ? "selected" : ""}>${i ? `${i} ${i === 1 ? "versão mais leve" : "versões mais leves"}` : "Sempre igual"}</option>`).join("")}</select></div>`) +
      `<label class="check"><input type="checkbox" id="g-show" ${showCollision ? "checked" : ""}> Mostrar a colisão na tela</label>` +
      (lod ? `<div class="prow"><span class="lbl">Na tela</span><select class="sel" id="g-far">${Array.from({ length: lod + 1 }, (_, i) => `<option value="${i}" ${i === far ? "selected" : ""}>${i ? `De longe, versão ${i}` : "De perto"}</option>`).join("")}</select></div>` : "") +
      `<p class="note">Colisão é a parede invisível que segura o jogador. Versão de longe deixa o jogo mais rápido.</p></div></div>`
    );
  }
  function wire(o: THREE.Object3D) {
    const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T | null;
    el<HTMLSelectElement>("g-col")?.addEventListener("change", async (e) => {
      const shape = (e.target as HTMLSelectElement).value;
      if (shape === "each") await h.run("set_collision", { names: [o.name], shape: "auto", each: true });
      else {
        // Uma forma só pro grupo substitui as das peças de dentro.
        if (!(o instanceof THREE.Mesh) && shape !== "none" && !collisionOf(o) && has((c) => c !== o && Boolean(collisionOf(c)) && Boolean(o.getObjectByName(c.name)))) await h.run("set_collision", { names: [o.name], shape: "none" });
        await h.run("set_collision", { names: [o.name], shape });
      }
      // Quem acabou de escolher quer ver a forma.
      if (shape !== "none" && shape !== "ignore" && !showCollision) toggleCollision(true);
    });
    el<HTMLSelectElement>("g-lod")?.addEventListener("change", async (e) => {
      const res = await h.run("set_lod", { name: o.name, levels: Number((e.target as HTMLSelectElement).value) });
      if (res) h.toast(res.content[0]?.text ?? "Pronto");
      if (!lodOwners(h.content).length) setFar(0);
    });
    el<HTMLInputElement>("g-show")?.addEventListener("change", (e) => {
      const box = e.target as HTMLInputElement;
      toggleCollision(box.checked);
      box.checked = showCollision;
    });
    el<HTMLSelectElement>("g-far")?.addEventListener("change", (e) => setFar(Number((e.target as HTMLSelectElement).value)));
  }

  let timer = 0;
  return {
    open,
    close,
    get isOpen() {
      return !panel.hidden;
    },
    html,
    wire,
    toggleCollision,
    setFar,
    get collision() {
      return showCollision;
    },
    get far() {
      return far;
    },
    // Cena nova: as peças da tela são outras.
    sceneChanged() {
      hidden = [];
      void view();
      clearTimeout(timer);
      if (!panel.hidden && !busy) timer = window.setTimeout(() => void measure(), 600);
    },
  };
}
