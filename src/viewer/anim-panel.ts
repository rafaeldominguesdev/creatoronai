import * as THREE from "three";
import { lookAt, placeOf, solveTwoBone } from "../ik.js";
import { keyTimes, metaOf, readKeys } from "../tracks.js";
import { icon } from "./icons.js";
import type { ToolResult } from "./viewer.js";

// Modo Animar: alças nas mãos, nos pés, no quadril e no olhar, e os botões dos quadros-chave.
// Tudo que se solta vira uma chamada de pose_ik ou edit_animation, as mesmas que a IA usa.
interface Ctx {
  content: THREE.Object3D;
  camera: THREE.PerspectiveCamera;
  viewport: HTMLElement;
  canvas: HTMLElement;
  esc(s: string): string;
  run(tool: string, args: Record<string, unknown>): Promise<ToolResult | null>;
  ask(tool: string, args: Record<string, unknown>): Promise<ToolResult>;
  toast(text: string, err?: boolean): void;
  clip(): THREE.AnimationClip | null;
  clips(): THREE.AnimationClip[];
  time(): number;
  seek(t: number): void;
  stop(): void;
  open(name: string): void;
  selected(): THREE.Object3D | null;
  busy(): boolean;
  refresh(): void;
}

interface Limb {
  top: string;
  mid: string;
  end: string;
  // Palma ou sola, no espaço do osso da ponta.
  tip: THREE.Vector3;
}
interface Rig {
  root: string;
  limbs: Map<string, Limb>;
  hips?: string;
  head?: string;
  front: THREE.Quaternion;
  size: number;
}
const labels: Record<string, string> = { left_hand: "Mão esquerda", right_hand: "Mão direita", left_foot: "Pé esquerdo", right_foot: "Pé direito", head: "Olhar", body: "Corpo" };
const joints: Record<string, string> = { left_hand: "Cotovelo esquerdo", right_hand: "Cotovelo direito", left_foot: "Joelho esquerdo", right_foot: "Joelho direito" };
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const vec = (v: THREE.Vector3) => [r3(v.x), r3(v.y), r3(v.z)];
const by = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

export function createAnimPanel(ctx: Ctx) {
  let on = false;
  let rig: Rig | null = null;
  let looked = "";
  let picked: number | null = null;
  let waiting = false;
  const layer = document.createElement("div");
  layer.className = "handles";
  layer.hidden = true;
  ctx.viewport.appendChild(layer);
  const handles = new Map<string, HTMLElement>();
  const get = (n: string | undefined) => (n ? (ctx.content.getObjectByName(n) ?? null) : null);

  const tools = by("tl-tools");
  const seg = (id: string, label: string, tip: string) => `<button class="btn" data-curve="${id}" data-tip="${tip}">${label}</button>`;
  tools.innerHTML =
    `<button class="btn" id="tk-pose" data-tip="Guarda a posição de agora neste instante">${icon("plus", 14)}Gravar pose</button>` +
    `<button class="btn" id="tk-copy" data-tip="Repete aqui a pose do quadro escolhido">${icon("copy", 14)}Copiar pra cá</button>` +
    `<button class="btn danger" id="tk-del" data-tip="Tira o quadro escolhido">${icon("trash", 14)}Apagar quadro</button>` +
    `<span class="tk-sep"></span><span class="tk-lbl">Passagem</span><span class="tk-seg" role="group" aria-label="Passagem até o próximo quadro">${seg("smooth", "Suave", "Começa e termina devagar")}${seg("linear", "Reta", "Mesma velocidade o tempo todo")}${seg("step", "Degrau", "Pula direto pro próximo quadro")}</span>` +
    `<span class="tk-sep"></span><label class="tk-lbl" for="tk-dur">Duração</label><input id="tk-dur" class="tk-num" inputmode="decimal" aria-label="Duração em segundos"><span class="tk-lbl">s</span>` +
    `<button class="btn" id="tk-loop" aria-pressed="false">${icon("rotate", 14)}Repetir</button>` +
    `<button class="btn" id="tk-more" aria-haspopup="menu" aria-expanded="false">Mais ${icon("chevronDown", 12)}</button>` +
    `<span class="tk-hint" id="tk-hint"></span>`;

  // O esqueleto que a animação mexe; sem ela, o do que está selecionado.
  function bonesTop(): THREE.Object3D | null {
    const climb = (o: THREE.Object3D | null) => {
      let b = o instanceof THREE.Bone ? o : null;
      while (b?.parent instanceof THREE.Bone) b = b.parent as THREE.Bone;
      return b;
    };
    for (const t of ctx.clip()?.tracks ?? []) {
      const b = climb(get(t.name.slice(0, t.name.lastIndexOf("."))));
      if (b) return b;
    }
    const s = ctx.selected();
    const own = climb(s) ?? climb(get(s?.userData.skin?.root ?? s?.userData.bone));
    if (own) return own;
    let found: THREE.Object3D | null = null;
    s?.traverse((o) => (found ??= climb(o)));
    return found;
  }

  async function findRig() {
    const top = bonesTop();
    const key = top?.name ?? "";
    if (key === looked && (rig || !key)) return;
    looked = key;
    rig = null;
    draw();
    const clip = ctx.clip();
    if (!top) return;
    const time = r3(ctx.time());
    const res = await ctx.ask("get_rig", { target: top.name, ...(clip ? { animation: clip.name, time } : {}) });
    if (res.isError || looked !== key) return;
    const text = res.content[0]?.text ?? "";
    // A resposta é da pose gravada neste instante; a palma vai pro espaço do osso da mão.
    ctx.seek(time);
    ctx.content.updateMatrixWorld(true);
    const nums = (s: string) => new THREE.Vector3(...(s.split(",").map(Number) as [number, number, number]));
    const ahead = nums(/Frente: \[([^\]]+)\]/.exec(text)?.[1] ?? "0,0,1");
    const limbs = new Map<string, Limb>();
    for (const m of text.matchAll(/^- (\w+): ossos (.+?) > (.+?) > (.+?), \w+ em \[([^\]]+)\]/gm)) {
      const end = get(m[4]);
      if (end && get(m[2]) && get(m[3])) limbs.set(m[1], { top: m[2], mid: m[3], end: m[4], tip: end.worldToLocal(nums(m[5])) });
    }
    const head = /^- head: osso (.+?) em \[/m.exec(text)?.[1];
    const hips = /^- body: osso (.+?) em \[/m.exec(text)?.[1];
    const reach = Math.max(0.2, ...[...text.matchAll(/alcança ([\d.]+) m/g)].map((m) => Number(m[1])));
    rig = { root: top.name, limbs, hips, head, front: new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), ahead), size: reach };
    draw();
  }

  const palm = (l: Limb) => get(l.end)!.localToWorld(l.tip.clone());
  function spot(id: string): THREE.Vector3 | null {
    if (!rig) return null;
    const [name, joint] = id.split(":");
    if (name === "body") return rig.hips && get(rig.hips) ? placeOf(get(rig.hips)!) : null;
    if (name === "head") {
      const h = get(rig.head);
      return h && restHead ? placeOf(h).add(new THREE.Vector3(0, 0, rig.size * 0.9).applyQuaternion(rig.front).applyQuaternion(h.getWorldQuaternion(new THREE.Quaternion()).multiply(restHead.clone().invert()))) : null;
    }
    const l = rig.limbs.get(name);
    if (!l || !get(l.end)) return null;
    return joint ? placeOf(get(l.mid)!) : palm(l);
  }
  // Giro de repouso da cabeça no mundo, pra saber pra onde ela olha agora.
  let restHead: THREE.Quaternion | null = null;

  function draw() {
    layer.replaceChildren();
    handles.clear();
    restHead = null;
    if (!on || !rig) return;
    const ids = [...rig.limbs.keys()].flatMap((k) => [k, `${k}:joint`]);
    if (rig.hips) ids.push("body");
    if (rig.head) {
      const h = get(rig.head)!;
      const source = (o: THREE.Object3D): THREE.Quaternion => {
        const q = (o.userData.restTurn as THREE.Quaternion | undefined) ?? o.quaternion;
        return o.parent && o !== ctx.content ? source(o.parent).multiply(q) : q.clone();
      };
      restHead = source(h);
      ids.push("head");
    }
    for (const id of ids) {
      const [name, joint] = id.split(":");
      const el = document.createElement("button");
      el.className = `handle${joint ? " small" : ""}${name === "head" ? " look" : ""}`;
      el.dataset.handle = id;
      el.dataset.tip = joint ? joints[name] : labels[name];
      el.setAttribute("aria-label", `Arrastar: ${el.dataset.tip}`);
      if (name === "head") el.innerHTML = icon("eye", 13);
      el.addEventListener("pointerdown", (e) => grab(e, id, el));
      layer.appendChild(el);
      handles.set(id, el);
    }
    place();
  }

  let drag: { id: string; at: THREE.Vector3 } | null = null;
  function grab(e: PointerEvent, id: string, el: HTMLElement) {
    if (!rig || waiting || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    ctx.stop();
    ctx.content.updateMatrixWorld(true);
    const [name, joint] = id.split(":") as [string, string | undefined];
    const start = spot(id);
    if (!start) return;
    const used = [...rig.limbs.values()].flatMap((l) => [l.top, l.mid, l.end]).concat(rig.hips ?? [], rig.head ?? []);
    const pose = used.map((n) => ({ o: get(n)!, q: get(n)!.quaternion.clone(), p: get(n)!.position.clone() }));
    const held = [...rig.limbs].map(([k, l]) => ({ k, l, palm: palm(l), knee: placeOf(get(l.mid)!), turn: get(l.end)!.getWorldQuaternion(new THREE.Quaternion()) }));
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(ctx.camera.getWorldDirection(new THREE.Vector3()), start);
    const ray = new THREE.Raycaster();
    const rect = ctx.canvas.getBoundingClientRect();
    const under = (ev: PointerEvent) => {
      ray.setFromCamera(new THREE.Vector2(((ev.clientX - rect.left) / rect.width) * 2 - 1, -((ev.clientY - rect.top) / rect.height) * 2 + 1), ctx.camera);
      return ray.ray.intersectPlane(plane, new THREE.Vector3());
    };
    const off = start.clone().sub(under(e) ?? start);
    const reach = (k: string, goal: THREE.Vector3, hint: THREE.Vector3) => {
      const h = held.find((x) => x.k === k)!;
      solveTwoBone(get(h.l.top)!, get(h.l.mid)!, get(h.l.end)!, goal, { hint, fallback: new THREE.Vector3(0, 0, 1), tip: h.l.tip, turn: k.endsWith("foot") ? h.turn : undefined });
    };
    drag = { id, at: start.clone() };
    el.classList.add("on");
    el.setPointerCapture?.(e.pointerId);
    let moved = false;
    const feet = held.filter((h) => h.k.endsWith("foot"));
    const move = (ev: PointerEvent) => {
      const p = under(ev);
      if (!p || !drag || !rig) return;
      if (!moved && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 3) return;
      moved = true;
      drag.at.copy(p).add(off);
      for (const { o, q, p: at } of pose) (o.quaternion.copy(q), o.position.copy(at));
      ctx.content.updateMatrixWorld(true);
      const h = held.find((x) => x.k === name);
      if (name === "body") {
        const b = get(rig.hips)!;
        b.position.copy(b.parent!.worldToLocal(drag.at.clone()));
        b.updateMatrixWorld(true);
        for (const f of feet) reach(f.k, f.palm, f.knee.clone().add(drag.at).sub(start));
      } else if (name === "head") {
        const b = get(rig.head)!;
        const up = b.parent!.getWorldQuaternion(new THREE.Quaternion());
        lookAt({ bone: b, rest: restHead!.clone() }, null, up.clone().multiply(parentRest(b).invert()), rig.front, drag.at);
      } else if (h) reach(name, joint ? h.palm : drag.at, joint ? drag.at : h.knee);
    };
    const up = async (ev: PointerEvent) => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      el.classList.remove("on");
      const end = drag?.at;
      drag = null;
      if (!moved || !end || ev.type === "pointercancel") return ctx.seek(ctx.time());
      const h = held.find((x) => x.k === name);
      const goals =
        name === "body"
          ? [{ limb: name, at: vec(end) }, ...feet.map((f) => ({ limb: f.k, at: vec(f.palm) }))]
          : [joint ? { limb: name, at: vec(h!.palm), bend_to: vec(end) } : { limb: name, at: vec(end) }];
      await send("pose_ik", { target: rig!.root, animation: ctx.clip()!.name, time: r3(ctx.time()), goals });
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
  }
  const parentRest = (b: THREE.Object3D) => {
    const own = (b.userData.restTurn as THREE.Quaternion | undefined) ?? b.quaternion;
    return restHead!.clone().multiply(own.clone().invert());
  };

  async function send(tool: string, args: Record<string, unknown>): Promise<ToolResult | null> {
    waiting = true;
    const res = await ctx.run(tool, args);
    waiting = false;
    if (!res) ctx.seek(ctx.time());
    const warn = /Atenção: ([^\n]+)/.exec(res?.content[0]?.text ?? "")?.[1];
    if (warn) ctx.toast(warn.replace(/(left|right)_(hand|foot)/, (m) => labels[m]));
    return res;
  }
  const edit = (op: string, more: Record<string, unknown> = {}) => send("edit_animation", { name: ctx.clip()!.name, op, ...more });

  const v = new THREE.Vector3();
  function place() {
    const hide = !on || !rig || ctx.busy();
    layer.hidden = hide;
    if (hide) return;
    const [w, h] = [ctx.canvas.clientWidth, ctx.canvas.clientHeight];
    for (const [id, el] of handles) {
      const at = drag?.id === id ? drag.at : spot(id);
      if (!at) continue;
      v.copy(at).project(ctx.camera);
      el.style.visibility = v.z > 1 ? "hidden" : "";
      el.style.transform = `translate(${((v.x + 1) / 2) * w}px, ${((1 - v.y) / 2) * h}px)`;
    }
  }

  // Quadros na linha do tempo: clicar escolhe, arrastar muda de lugar.
  const bar = by("tl-track");
  bar.addEventListener(
    "pointerdown",
    (e) => {
      const k = (e.target as HTMLElement).closest<HTMLElement>(".k");
      const clip = ctx.clip();
      if (!on || !k || !clip) return;
      e.stopImmediatePropagation();
      ctx.stop();
      const from = Number(k.dataset.t);
      picked = from;
      ctx.seek(from);
      render();
      const el = bar.querySelector<HTMLElement>(`.k[data-t="${from}"]`)!;
      const rect = bar.getBoundingClientRect();
      let to = from;
      el.setPointerCapture?.(e.pointerId);
      const move = (ev: PointerEvent) => {
        if (Math.abs(ev.clientX - e.clientX) < 3 && to === from) return;
        to = snap(Math.min(1, Math.max(0, (ev.clientX - rect.left) / rect.width)) * clip.duration, clip, true);
        el.style.left = `${(to / clip.duration) * 100}%`;
      };
      const up = async () => {
        el.removeEventListener("pointermove", move);
        el.removeEventListener("pointerup", up);
        if (Math.abs(to - from) < 1e-3) return;
        picked = to;
        await edit("move_keys", { time: from, to });
        ctx.seek(to);
      };
      el.addEventListener("pointermove", move);
      el.addEventListener("pointerup", up);
    },
    true,
  );

  // Instantes redondos: gruda no quadro perto ou de 1/30 em 1/30 de segundo.
  function snap(t: number, clip: THREE.AnimationClip, free = false): number {
    if (!on) return t;
    const near = free ? undefined : keyTimes(clip).find((k) => Math.abs(k - t) < clip.duration * 0.008);
    return near ?? Math.min(r3(Math.round(t * 30) / 30), r3(clip.duration));
  }

  function keysHtml(clip: THREE.AnimationClip): string {
    const list = keyTimes(clip).map(r3);
    if (picked !== null && !list.some((t) => Math.abs(t - picked!) < 2e-3)) picked = null;
    return list.map((t) => `<span class="k${picked !== null && Math.abs(t - picked) < 2e-3 ? " on" : ""}" data-t="${t}" style="left:${(t / clip.duration) * 100}%"></span>`).join("");
  }

  function render() {
    const clip = ctx.clip();
    by("timeline").classList.toggle("edit", on);
    by("tl-edit").setAttribute("aria-pressed", String(on));
    tools.hidden = !on;
    if (!clip) return;
    by("tl-keys").innerHTML = keysHtml(clip);
    if (!on) return;
    const none = picked === null;
    for (const id of ["tk-copy", "tk-del"]) by<HTMLButtonElement>(id).disabled = none;
    const curve = clip.tracks.map((t) => readKeys(clip, t)).flatMap((k) => k.times.flatMap((t, i) => (none || Math.abs(t - picked!) < 2e-3 ? [k.curves[i]] : [])));
    tools.querySelectorAll<HTMLElement>("[data-curve]").forEach((b) => b.setAttribute("aria-pressed", String(curve.length > 0 && curve.every((c) => c === b.dataset.curve))));
    const dur = by<HTMLInputElement>("tk-dur");
    if (document.activeElement !== dur) dur.value = String(r3(clip.duration)).replace(".", ",");
    by("tk-loop").setAttribute("aria-pressed", String(metaOf(clip).loop === true));
    by("tk-hint").textContent = rig ? "Arraste a mão, o pé ou o corpo na cena: fica gravado neste instante" : "Gire ou mova uma peça na cena: fica gravado neste instante";
  }

  by("tk-pose").addEventListener("click", async () => {
    const time = r3(ctx.time());
    if (await edit("set_key", { time })) picked = time;
    render();
  });
  by("tk-copy").addEventListener("click", async () => {
    const to = r3(ctx.time());
    if (picked === null) return;
    if (Math.abs(to - picked) < 2e-3) return ctx.toast("Leve o marcador laranja pra outro instante e clique de novo");
    if (await edit("copy_keys", { time: picked, to })) picked = to;
    render();
  });
  const removeKey = () => picked !== null && void edit("delete_keys", { time: picked });
  by("tk-del").addEventListener("click", removeKey);
  tools.querySelectorAll<HTMLElement>("[data-curve]").forEach((b) => b.addEventListener("click", () => void edit("set_curve", { curve: b.dataset.curve, ...(picked === null ? {} : { time: picked }) })));
  const dur = by<HTMLInputElement>("tk-dur");
  dur.addEventListener("change", () => {
    const n = Number(dur.value.replace(",", "."));
    const clip = ctx.clip();
    if (!(n > 0) || !clip) return render();
    if (picked !== null) picked = (picked * n) / clip.duration;
    void edit("duration", { duration: n });
  });
  dur.addEventListener("keydown", (e) => e.key === "Enter" && dur.blur());
  by("tk-loop").addEventListener("click", () => void edit("loop", { loop: by("tk-loop").getAttribute("aria-pressed") !== "true" }));

  // Menu Mais: o que se faz com a animação inteira.
  const pop = by("tl-pop");
  const more = by("tk-more");
  const closeMenu = () => {
    pop.hidden = true;
    more.setAttribute("aria-expanded", "false");
  };
  more.addEventListener("click", (e) => {
    e.stopPropagation();
    if (!pop.hidden) return closeMenu();
    const clip = ctx.clip()!;
    const others = ctx.clips().filter((c) => c.name !== clip.name);
    const item = (id: string, ic: string, label: string, hint = "") => `<button role="menuitem" data-do="${id}"><span class="ic">${icon(ic, 14)}</span>${label}${hint ? `<span class="hint">${hint}</span>` : ""}</button>`;
    pop.innerHTML =
      `<div class="tk-field"><label for="tk-name">Nome</label><input id="tk-name" value="${ctx.esc(clip.name)}" spellcheck="false"></div><div class="msep"></div>` +
      item("mirror", "mirror", "Trocar esquerda e direita") +
      item("mirror-copy", "mirror", "Cópia com os lados trocados") +
      item("reverse", "undo", "De trás pra frente") +
      item("thin", "simplify", "Menos quadros", "mais fácil de editar") +
      item("duplicate", "copy", "Duplicar") +
      (others.length
        ? `<div class="msep"></div><div class="tk-field"><label for="tk-with">Com</label><select id="tk-with" class="sel">${others.map((c) => `<option>${ctx.esc(c.name)}</option>`).join("")}</select></div>` +
          item("join", "arrow", "Tocar ela depois desta") +
          `<div class="tk-field"><label for="tk-weight">Quanto dela</label><input id="tk-weight" type="range" min="0" max="1" step="0.05" value="0.5"></div>` +
          item("mix", "group", "Misturar as duas") +
          item("arms", "group", "Usar os braços dela nesta")
        : "") +
      `<div class="msep"></div>` +
      item("delete", "trash", "Apagar animação");
    pop.hidden = false;
    more.setAttribute("aria-expanded", "true");
    const at = more.getBoundingClientRect();
    pop.style.left = `${Math.min(at.left, innerWidth - pop.offsetWidth - 8)}px`;
    pop.style.top = `${at.top - pop.offsetHeight - 6}px`;
    const name = by<HTMLInputElement>("tk-name");
    const rename = async () => {
      const next = name.value.trim();
      if (!next || next === clip.name) return;
      closeMenu();
      if (await edit("rename", { newName: next })) ctx.open(next);
    };
    name.addEventListener("keydown", (ev) => ev.key === "Enter" && void rename());
    name.addEventListener("change", () => void rename());
  });
  const free = (base: string) => {
    let name = base;
    for (let i = 2; ctx.clips().some((c) => c.name === name); i++) name = `${base}_${i}`;
    return name;
  };
  pop.addEventListener("click", async (e) => {
    const what = (e.target as HTMLElement).closest<HTMLElement>("[data-do]")?.dataset.do;
    if (!what) return;
    const clip = ctx.clip()!;
    const other = by<HTMLSelectElement>("tk-with")?.value;
    const weight = Number(by<HTMLInputElement>("tk-weight")?.value ?? 0.5);
    closeMenu();
    if (what === "delete") return void ctx.run("delete_animation", { name: clip.name });
    if (["mirror", "reverse", "thin"].includes(what)) return void edit(what);
    // Os braços da outra: o osso de onde os dois saem leva tudo que está dentro.
    const arms = rig ? [...new Set([...rig.limbs].filter(([k]) => k.endsWith("hand")).map(([, l]) => l.top))] : [];
    if (what === "arms" && !arms.length) return ctx.toast("Não achei os braços deste esqueleto", true);
    const [op, base, extra] = ({
      "mirror-copy": ["mirror", `${clip.name}_espelhada`, {}],
      duplicate: ["duplicate", `${clip.name}_copia`, {}],
      join: ["join", `${clip.name}_e_${other}`, { with: other }],
      mix: ["mix", `${clip.name}_com_${other}`, { with: other, weight }],
      arms: ["mix", `${clip.name}_com_${other}`, { with: other, weight: 1, bones: arms }],
    } as Record<string, [string, string, object]>)[what];
    const newName = free(base);
    if (await edit(op, { newName, ...extra })) {
      ctx.open(newName);
      ctx.toast(`Animação criada: ${newName}`);
    }
  });
  addEventListener("pointerdown", (e) => !pop.hidden && !pop.contains(e.target as Node) && !more.contains(e.target as Node) && closeMenu());

  function toggle(next = !on) {
    if (next && !ctx.clip()) return;
    on = next;
    picked = null;
    looked = "";
    closeMenu();
    if (on) {
      ctx.stop();
      ctx.seek(snap(ctx.time(), ctx.clip()!));
      void findRig().then(render);
    } else draw();
    render();
    place();
    ctx.refresh();
  }
  by("tl-edit").addEventListener("click", () => toggle());

  return {
    get active() {
      return on;
    },
    toggle,
    render,
    frame: () => on && place(),
    snap: (t: number) => (ctx.clip() ? snap(t, ctx.clip()!) : t),
    // Chegou cena nova: os ossos são outros objetos, com os mesmos nomes.
    sceneChanged() {
      if (!on) return;
      if (!ctx.clip()) return toggle(false);
      void findRig().then(render);
      if (rig) draw();
      render();
    },
    // Guarda o giro de repouso antes de a animação mexer nos ossos.
    remember() {
      ctx.content.traverse((o) => o instanceof THREE.Bone && (o.userData.restTurn = o.quaternion.clone()));
    },
    clipChanged() {
      picked = null;
      if (on) void findRig().then(render);
    },
    // Em modo Animar, girar ou mover com as setas grava um quadro em vez de mudar o modelo.
    async record(o: THREE.Object3D, what: "translate" | "rotate" | "scale"): Promise<boolean> {
      const clip = ctx.clip();
      if (!on || !clip) return false;
      const deg = (e: THREE.Euler) => [e.x, e.y, e.z].map((n) => r3(THREE.MathUtils.radToDeg(n)));
      const value = what === "rotate" ? { rotation: deg(o.rotation) } : what === "scale" ? { scale: vec(o.scale) } : { position: vec(o.position) };
      await edit("set_key", { time: r3(ctx.time()), keys: [{ bone: o.name, ...value }] });
      return true;
    },
    key(e: KeyboardEvent): boolean {
      if (!on) return false;
      if (e.key === "Escape") {
        toggle(false);
        return true;
      }
      // Aqui o Delete é do quadro: sem nenhum escolhido, avisa em vez de apagar o personagem.
      if (e.key === "Delete" || e.key === "Backspace") {
        if (picked === null) ctx.toast("Clique num quadro da linha do tempo pra escolher qual apagar");
        else removeKey();
        return true;
      }
      return false;
    },
    shape: (name: string, key: string, value: number) => edit("set_key", { time: r3(ctx.time()), keys: [{ bone: name, shapes: { [key]: value } }] }),
  };
}
