import * as THREE from "three";
import type { PictureSet } from "../picture-types.js";
import { icon } from "./icons.js";

// Seções "Tamanho das imagens" e "Versão leve": quanto pesa a imagem, e passar o detalhe da pesada pra uma leve.
type Run = (tool: string, args: Record<string, unknown>) => Promise<{ content: { text?: string }[] } | null>;
const SIZES = [256, 512, 1024, 2048, 4096];
const option = (v: string | number, label: string, on: boolean) => `<option value="${v}" ${on ? "selected" : ""}>${label}</option>`;
const lowest = 500;

export function createDetailPanel(run: Run, toast: (text: string, err?: boolean) => void, select: (name: string) => void, materialOf: (o: THREE.Mesh) => THREE.MeshStandardMaterial) {
  let size = 1024;
  let replace = false;
  let busy = false;
  const asked = new Map<string, number>();

  const count = (o: THREE.Object3D) => {
    let n = 0;
    o.traverse((m) => {
      if (m instanceof THREE.Mesh) n += Math.floor((m.geometry.index?.count ?? m.geometry.getAttribute("position").count) / 3);
    });
    return n;
  };
  const suggest = (n: number) => Math.max(lowest, Math.min(5000, Math.round(n / 20 / 100) * 100));

  function html(o: THREE.Object3D): string {
    let picture: PictureSet | undefined;
    let any = false;
    let drawn: number | undefined;
    o.traverse((m) => {
      if (!(m instanceof THREE.Mesh)) return;
      const data = materialOf(m)?.userData;
      picture ??= data?.pictures as PictureSet | undefined;
      const own = Boolean(data?.smart) || Boolean((m.userData.paint as unknown[] | undefined)?.length);
      any ||= Boolean(data?.pictures) || own;
      drawn ??= data?.smart?.resolution ?? m.userData.texSize;
    });
    const n = count(o);
    let out = "";
    if (any) {
      const now = picture?.max ?? drawn;
      out +=
        `<div data-ptab="material"><div class="sec"><div class="sec-title">Tamanho das imagens</div>` +
        `<div class="prow"><span class="lbl">Lado</span><select class="sel" id="tex-size">${option("original", picture ? "Original" : "Automático", !now)}${SIZES.map((s) => option(s, `${s} px`, now === s)).join("")}</select></div>` +
        `<p class="note">Menor pesa menos no jogo. A original fica guardada, então dá pra voltar.</p>` +
        `<button class="btn wide-btn" id="tex-check">${icon("image", 14)}Conferir as imagens da cena</button><p class="note" id="tex-report" role="status"></p></div></div>`;
    }
    if (n > lowest && !o.userData.decal)
      out +=
        `<div data-ptab="material"><div class="sec"><div class="sec-title">Versão leve</div>` +
        `<div class="prow"><span class="lbl">Triângulos</span><div class="single"><div class="num"><input type="number" id="low-count" min="20" max="${n - 1}" step="100" value="${asked.get(o.name) ?? suggest(n)}" aria-label="Triângulos da versão leve"></div></div></div>` +
        `<div class="prow"><span class="lbl">Imagem</span><select class="sel" id="low-size">${SIZES.map((s) => option(s, `${s} px`, s === size)).join("")}</select></div>` +
        `<label class="check"><input type="checkbox" id="low-replace" ${replace ? "checked" : ""}> Trocar a pesada pela leve</label>` +
        `<button class="btn wide-btn" id="low-make" ${busy ? "disabled" : ""}>${icon("layers", 14)}${busy ? "Fazendo…" : "Fazer versão leve com o detalhe"}</button>` +
        `<p class="note">Agora são ${n.toLocaleString("pt-BR")} triângulos. A versão leve parece igual, mas o detalhe vira imagem.</p></div></div>`;
    return out;
  }

  function wire(o: THREE.Object3D) {
    const el = (id: string) => document.getElementById(id) as HTMLInputElement | null;
    el("tex-size")?.addEventListener("change", async (e) => {
      const v = (e.target as HTMLInputElement).value;
      const res = await run("set_texture_size", { name: o.name, size: v === "original" ? v : Number(v) });
      if (res && /só tem/.test(res.content[0]?.text ?? "")) toast("A imagem original é menor que isso: ficou no tamanho dela.");
    });
    el("tex-check")?.addEventListener("click", async () => {
      const text = (await run("check_textures", {}))?.content[0]?.text;
      const box = el("tex-report");
      if (!text || !box) return;
      // Pra pessoa vai só o que está errado; a dica com nome de ferramenta é da IA.
      const wrong = [...text.matchAll(/^Atenção: (.+)$/gm)].map((m) => m[1].replace(/ \([^)]*\)/g, "").split(/\. /)[0]);
      const memory = /até ([\d.,]+ MB)/.exec(text)?.[1];
      box.textContent = `${wrong.length ? `${wrong.join(". ")}.` : "Tudo certo: nenhuma imagem borrada, esticada ou grande demais."}${memory ? ` Ocupam ${memory} na placa de vídeo.` : ""}`;
    });
    el("low-count")?.addEventListener("change", (e) => asked.set(o.name, Number((e.target as HTMLInputElement).value)));
    el("low-size")?.addEventListener("change", (e) => (size = Number((e.target as HTMLInputElement).value)));
    el("low-replace")?.addEventListener("change", (e) => (replace = (e.target as HTMLInputElement).checked));
    el("low-make")?.addEventListener("click", async () => {
      const button = el("low-make")!;
      const triangles = Math.round(Number(el("low-count")!.value));
      if (!(triangles >= 20)) return toast("Diga quantos triângulos a versão leve deve ter (20 ou mais).", true);
      busy = true;
      button.disabled = true;
      button.lastChild!.textContent = "Fazendo…";
      toast("Passando o detalhe pra versão leve…");
      const res = await run("bake_detail", { from: o.name, triangles, size, replace });
      busy = false;
      const text = res?.content[0]?.text ?? "";
      const made = /^Criado "([^"]+)"/.exec(text)?.[1];
      const live = el("low-make");
      if (live) {
        live.disabled = false;
        live.lastChild!.textContent = "Fazer versão leve com o detalhe";
      }
      if (!made) return;
      select(made);
      const [from, to] = /([\d.]+) triângulos viraram ([\d.]+)/.exec(text)?.slice(1) ?? [];
      toast(`Pronto: de ${from} pra ${to} triângulos${replace ? "" : ". A leve está ao lado da original"}`);
    });
  }

  return { html, wire };
}
