import * as THREE from "three";
import { icon } from "./icons.js";
import type { LightKind, LightSpec } from "../light-spec.js";

// Luzes na janela: ícone clicável em cima da cena (só aqui, nunca nas fotos nem no arquivo) e o painel com palavras simples.
export const lightInfo: Record<LightKind, { label: string; icon: string }> = {
  point: { label: "Ponto de luz", icon: "bulb" },
  spot: { label: "Foco", icon: "spot" },
  sun: { label: "Sol", icon: "sun" },
};
export const isLight = (o: THREE.Object3D | null): o is THREE.Light => o instanceof THREE.Light && Boolean(o.userData.light);

// A força vai de vela a refletor: o controle anda em proporção, senão as fracas caberiam em um milímetro.
const reach = (t: LightKind): [number, number] => (t === "sun" ? [0.05, 10] : [0.5, 300]);
const toPower = (t: LightKind, v: number) => {
  const [a, b] = reach(t);
  return Number((a * (b / a) ** (v / 100)).toPrecision(3));
};
const toSlider = (t: LightKind, p: number) => {
  const [a, b] = reach(t);
  return Math.round(THREE.MathUtils.clamp((Math.log(Math.max(p, 1e-4) / a) / Math.log(b / a)) * 100, 0, 100));
};
const powerWord = (t: LightKind, p: number) => {
  if (t === "sun") return p < 0.4 ? "luar" : p < 1.5 ? "fraca" : p < 4 ? "dia claro" : "muito forte";
  return p < 3 ? "vela" : p < 12 ? "tocha" : p < 45 ? "fogueira" : p < 120 ? "poste" : "refletor";
};
const SWATCHES: [string, string][] = [["#ff8a3c", "Fogo"], ["#ffb46b", "Lâmpada"], ["#ffffff", "Branca"], ["#9db8ff", "Lua"]];

const row = (label: string, id: string, min: number, max: number, step: number, value: number, text: string) =>
  `<label class="sp-range"><span>${label}</span><output>${text}</output><input type="range" id="${id}" min="${min}" max="${max}" step="${step}" value="${value}"></label>`;
const metres = (v: number) => (v ? `${v.toLocaleString("pt-BR")} m` : "sem fim");

export function lightPanel(o: THREE.Light, night: boolean): string {
  const s = o.userData.light as LightSpec;
  return (
    `<div data-ptab="object"><div class="sec"><div class="sec-title">Luz</div>` +
    `<div class="prow"><span class="lbl">Tipo</span><select class="sel" id="l-type">${(Object.keys(lightInfo) as LightKind[]).map((k) => `<option value="${k}" ${k === s.type ? "selected" : ""}>${lightInfo[k].label}</option>`).join("")}</select></div>` +
    `<div class="prow"><span class="lbl">Cor</span><div class="color-row"><input type="color" id="l-color" value="${s.color}" aria-label="Cor da luz">` +
    SWATCHES.map(([c, n]) => `<button class="swatch" data-light-color="${c}" style="background:${c}" aria-label="${n}" title="${n}"></button>`).join("") +
    `</div></div>` +
    row("Força", "l-power", 0, 100, 1, toSlider(s.type, s.power), powerWord(s.type, s.power)) +
    (s.type === "sun" ? "" : row("Até onde a luz chega", "l-range", 1, 60, 1, s.range || 60, metres(s.range))) +
    (s.type === "spot" ? row("Abertura do foco", "l-angle", 10, 160, 5, s.angle, `${s.angle}°`) : "") +
    `<label class="check"><input type="checkbox" id="l-shadow" ${s.shadow ? "checked" : ""}> Fazer sombra</label>` +
    nightBox(night) +
    `<p class="note">${s.type === "point" ? "Ilumina pra todos os lados." : "Use Girar pra escolher pra onde a luz aponta."}</p></div></div>`
  );
}
export const nightBox = (on: boolean) => `<label class="check" title="Escurece tudo em volta, também nas fotos da IA. Não muda o arquivo exportado."><input type="checkbox" data-night ${on ? "checked" : ""}> Noite, pra ver as luzes</label>`;

export function wireLightPanel(o: THREE.Light, run: (tool: string, args: Record<string, unknown>) => Promise<unknown>) {
  const s = o.userData.light as LightSpec;
  const el = (id: string) => document.getElementById(id) as HTMLInputElement | null;
  const send = (change: Partial<LightSpec>) => void run("update_light", { name: o.name, ...change });
  const live = (id: string, show: (v: number) => string, apply: (v: number) => void, commit: (v: number) => Partial<LightSpec>) => {
    const inp = el(id);
    inp?.addEventListener("input", () => {
      inp.previousElementSibling!.textContent = show(Number(inp.value));
      apply(Number(inp.value));
    });
    inp?.addEventListener("change", () => send(commit(Number(inp.value))));
  };
  el("l-type")!.addEventListener("change", () => send({ type: el("l-type")!.value as LightKind }));
  el("l-color")!.addEventListener("input", () => o.color.set(el("l-color")!.value));
  el("l-color")!.addEventListener("change", () => send({ color: el("l-color")!.value }));
  document.querySelectorAll<HTMLElement>("[data-light-color]").forEach((b) => b.addEventListener("click", () => send({ color: b.dataset.lightColor! })));
  live("l-power", (v) => powerWord(s.type, toPower(s.type, v)), (v) => (o.intensity = toPower(s.type, v)), (v) => ({ power: toPower(s.type, v) }));
  live("l-range", metres, (v) => ((o as THREE.PointLight).distance = v), (v) => ({ range: v }));
  live("l-angle", (v) => `${v}°`, (v) => ((o as THREE.SpotLight).angle = THREE.MathUtils.degToRad(v / 2)), (v) => ({ angle: v }));
  el("l-shadow")!.addEventListener("change", () => send({ shadow: el("l-shadow")!.checked }));
}

export function createLightIcons(h: { content: THREE.Group; camera: THREE.PerspectiveCamera; select(name: string): void }) {
  const layer = document.getElementById("light-icons")!;
  let marks: { light: THREE.Light; el: HTMLButtonElement; ray: HTMLElement | null }[] = [];
  const at = new THREE.Vector3();
  const tip = new THREE.Vector3();
  layer.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("[data-light]");
    if (b) h.select(b.dataset.light!);
  });
  function sync(selected: string | null, visible: (o: THREE.Object3D) => boolean) {
    const lights: THREE.Light[] = [];
    h.content.traverse((o) => isLight(o) && visible(o) && lights.push(o));
    layer.innerHTML = "";
    marks = lights.map((light) => {
      const s = light.userData.light as LightSpec;
      const el = document.createElement("button");
      el.className = `light-mark${light.name === selected ? " on" : ""}`;
      el.dataset.light = light.name;
      el.title = light.name;
      el.setAttribute("aria-label", `Luz ${light.name}`);
      el.innerHTML = icon(lightInfo[s.type].icon, 16);
      el.style.setProperty("--lamp", s.color);
      let ray: HTMLElement | null = null;
      // Na luz escolhida, um risco mostra pra onde ela aponta.
      if (light.name === selected && s.type !== "point") {
        ray = document.createElement("i");
        ray.className = "light-ray";
        layer.append(ray);
      }
      layer.append(el);
      return { light, el, ray };
    });
  }
  function frame() {
    if (!marks.length) return;
    const [w, hh] = [layer.clientWidth, layer.clientHeight];
    const px = (v: THREE.Vector3) => {
      v.project(h.camera);
      return [((v.x + 1) / 2) * w, ((1 - v.y) / 2) * hh];
    };
    for (const { light, el, ray } of marks) {
      at.setFromMatrixPosition(light.matrixWorld);
      const front = tip.copy(at).applyMatrix4(h.camera.matrixWorldInverse).z < 0;
      el.hidden = !front;
      if (ray) ray.hidden = !front;
      if (!front) continue;
      tip.set(0, 0, -1).transformDirection(light.matrixWorld).multiplyScalar(at.distanceTo(h.camera.position) * 0.16).add(at);
      const [x, y] = px(at);
      el.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`;
      if (ray) {
        const [tx, ty] = px(tip);
        ray.style.width = `${Math.hypot(tx - x, ty - y)}px`;
        ray.style.transform = `translate(${x}px, ${y}px) rotate(${Math.atan2(ty - y, tx - x)}rad)`;
      }
    }
  }
  return { sync, frame };
}
