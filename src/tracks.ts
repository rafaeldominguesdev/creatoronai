// Quadros-chave de uma animação: ler, gravar e trocar a curva.
// O three.js e o glTF só tocam reta ou degrau, então a curva suave vai com quadros extras no meio,
// e a lista dos quadros de verdade fica guardada em clip.userData.
import * as THREE from "three";

export type Curve = "linear" | "smooth" | "step";
export interface Keys {
  times: number[];
  values: number[][];
  // Como sai de cada quadro até o próximo.
  curves: Curve[];
}
interface Meta {
  keys?: Record<string, { t: number[]; c: string }>;
  // true = repete no jogo; false = toca uma vez; sem valor = não foi escolhido.
  loop?: boolean;
}
export type Prop = "position" | "quaternion" | "scale" | "morphTargetInfluences";

const letters: Record<Curve, string> = { linear: "l", smooth: "s", step: "d" };
const curveOf = (c: string): Curve => (c === "s" ? "smooth" : c === "d" ? "step" : "linear");
const FRAME = 1 / 30;
export const SAME = 1e-3;

export const metaOf = (clip: THREE.AnimationClip) => clip.userData as Meta;

export function trackParts(name: string): { node: string; prop: Prop; key?: string } {
  const m = /^(.*)\.(position|quaternion|scale|morphTargetInfluences)(?:\[(.+)\])?$/.exec(name);
  return m ? { node: m[1], prop: m[2] as Prop, key: m[3] } : { node: name.split(".")[0], prop: "position" };
}
export const trackName = (node: string, prop: Prop, key?: string) => `${node}.${prop}${key === undefined ? "" : `[${key}]`}`;

// Troca o nome das trilhas; quem devolve null sai da animação.
export function renameTracks(clip: THREE.AnimationClip, to: (name: string) => string | null) {
  const meta = metaOf(clip);
  const keys: Meta["keys"] = {};
  clip.tracks = clip.tracks.filter((t) => {
    const next = to(t.name);
    if (next === null) return false;
    if (meta.keys?.[t.name]) keys[next] = meta.keys[t.name];
    t.name = next;
    return true;
  });
  clip.userData = { ...meta, keys };
}

export function renameNode(clip: THREE.AnimationClip, from: string, to: string) {
  if (!clip.tracks.some((t) => trackParts(t.name).node === from)) return;
  renameTracks(clip, (n) => {
    const p = trackParts(n);
    return p.node === from ? trackName(to, p.prop, p.key) : n;
  });
}

export function sample(track: THREE.KeyframeTrack, time: number): number[] {
  const it = (track as unknown as { createInterpolant(): { evaluate(t: number): ArrayLike<number> } }).createInterpolant();
  return Array.from(it.evaluate(time));
}

export function readKeys(clip: THREE.AnimationClip, track: THREE.KeyframeTrack): Keys {
  const size = track.getValueSize();
  const at = (i: number) => Array.from(track.values.slice(i * size, i * size + size));
  const meta = metaOf(clip).keys?.[track.name];
  if (meta) {
    const found = meta.t.map((t) => track.times.findIndex((x) => Math.abs(x - t) < 2e-4));
    if (found.every((i) => i >= 0)) return { times: [...meta.t], values: found.map(at), curves: meta.t.map((_, i) => curveOf(meta.c[i])) };
  }
  const step = track.getInterpolation() === THREE.InterpolateDiscrete;
  const times = Array.from(track.times, (t) => Math.round(t * 1e5) / 1e5);
  return { times, values: times.map((_, i) => at(i)), curves: times.map(() => (step ? "step" : "linear")) };
}

// Curva que passa pelos quadros sem passar do ponto. Em animação que repete, o fim emenda no começo.
function smoother(k: Keys, loop: boolean): (i: number, t: number) => number[] {
  const n = k.times.length;
  const size = k.values[0].length;
  const slope = (i: number, c: number) => (k.values[i + 1][c] - k.values[i][c]) / (k.times[i + 1] - k.times[i]);
  const tangent = (i: number, c: number) => {
    let [a, b] = [0, 0];
    if (i > 0 && i < n - 1) [a, b] = [slope(i - 1, c), slope(i, c)];
    else if (loop && n > 2) [a, b] = [slope(n - 2, c), slope(0, c)];
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  };
  const m = k.values.map((_, i) => Array.from({ length: size }, (_, c) => tangent(i, c)));
  return (i, t) => {
    const h = k.times[i + 1] - k.times[i];
    const u = (t - k.times[i]) / h;
    return k.values[i].map((a, c) => {
      const b = k.values[i + 1][c];
      return a * (1 + 2 * u) * (1 - u) ** 2 + m[i][c] * h * u * (1 - u) ** 2 + b * u * u * (3 - 2 * u) + m[i + 1][c] * h * u * u * (u - 1);
    });
  };
}

const near = (a: number[], b: number[]) => a.every((v, i) => Math.abs(v - b[i]) < 2e-3) || (a.length === 4 && a.every((v, i) => Math.abs(v + b[i]) < 2e-3));

// Põe os quadros em ordem, com os giros sempre pelo caminho mais curto.
function tidy(k: Keys, quat: boolean): Keys {
  const order = k.times.map((_, i) => i).sort((a, b) => k.times[a] - k.times[b]);
  const out: Keys = { times: [], values: [], curves: [] };
  for (const i of order) {
    // Dois quadros no mesmo instante: vale o último.
    if (out.times.length && k.times[i] - out.times.at(-1)! < SAME) {
      out.times.pop();
      out.values.pop();
      out.curves.pop();
    }
    let v = [...k.values[i]];
    if (quat) {
      const l = Math.hypot(...v) || 1;
      v = v.map((x) => x / l);
      const last = out.values.at(-1);
      if (last && last.reduce((s, x, c) => s + x * v[c], 0) < 0) v = v.map((x) => -x);
    }
    out.times.push(k.times[i]);
    out.values.push(v);
    out.curves.push(k.curves[i] ?? "linear");
  }
  return out;
}

function makeTrack(name: string, times: number[], values: number[]): THREE.KeyframeTrack {
  const { prop } = trackParts(name);
  if (prop === "quaternion") return new THREE.QuaternionKeyframeTrack(name, times, values);
  if (prop === "morphTargetInfluences") return new THREE.NumberKeyframeTrack(name, times, values);
  return new THREE.VectorKeyframeTrack(name, times, values);
}

// Grava os quadros de uma trilha (sem quadros, a trilha sai da animação).
export function writeKeys(clip: THREE.AnimationClip, name: string, raw: Keys) {
  const at = clip.tracks.findIndex((t) => t.name === name);
  const { [name]: _, ...keys } = metaOf(clip).keys ?? {};
  if (!raw.times.length) {
    if (at >= 0) clip.tracks.splice(at, 1);
    clip.userData = { ...clip.userData, keys };
    return;
  }
  const quat = trackParts(name).prop === "quaternion";
  const k = tidy(raw, quat);
  const last = k.times.length - 1;
  const used = k.curves.slice(0, Math.max(1, last));
  const steps = used.every((c) => c === "step");
  const loop = metaOf(clip).loop !== false && k.times[0] < SAME && k.times[last] > clip.duration - SAME && near(k.values[0], k.values[last]);
  const curve = used.includes("smooth") && last > 0 ? smoother(k, loop) : null;
  const times: number[] = [];
  const values: number[] = [];
  const put = (t: number, v: number[]) => {
    const l = quat ? Math.hypot(...v) || 1 : 1;
    times.push(t);
    values.push(...v.map((x) => x / l));
  };
  for (let i = 0; i <= last; i++) {
    put(k.times[i], k.values[i]);
    if (i === last || steps) continue;
    const [a, b] = [k.times[i], k.times[i + 1]];
    if (k.curves[i] === "step" && b - a > 2 * SAME) put(b - SAME, k.values[i]);
    else if (k.curves[i] === "smooth" && !near(k.values[i], k.values[i + 1])) {
      const n = Math.round((b - a) / FRAME);
      for (let s = 1; s < n; s++) put(a + ((b - a) * s) / n, curve!(i, a + ((b - a) * s) / n));
    }
  }
  const track = makeTrack(name, times, values);
  if (steps && last > 0) track.setInterpolation(THREE.InterpolateDiscrete);
  if (at >= 0) clip.tracks[at] = track;
  else clip.tracks.push(track);
  if (!used.every((c) => c === "linear") && !steps) keys[name] = { t: k.times, c: k.curves.map((c) => letters[c]).join("") };
  clip.userData = { ...clip.userData, keys };
}

// Refaz as trilhas com curva (a duração ou o repetir mudou).
export function rebake(clip: THREE.AnimationClip) {
  for (const t of [...clip.tracks]) if (metaOf(clip).keys?.[t.name]) writeKeys(clip, t.name, readKeys(clip, t));
}

export const isDense = (k: Keys) => k.times.length > 5 && (k.times.at(-1)! - k.times[0]) / (k.times.length - 1) < 0.1;
export const loops = (clip: THREE.AnimationClip) =>
  metaOf(clip).loop ?? clip.tracks.every((t) => near(sample(t, 0), sample(t, clip.duration)));

// Escolhe poucos quadros que, ligados por curva suave, refazem o movimento. Iguais em todas as trilhas.
export function thin(clip: THREE.AnimationClip, tolerance: number): number {
  const all = clip.tracks.map((t) => ({ name: t.name, prop: trackParts(t.name).prop, keys: readKeys(clip, t) }));
  const times = [...new Set(all.flatMap((a) => a.keys.times.map((t) => Math.round(t * 1e4) / 1e4)))].sort((a, b) => a - b);
  if (times.length < 4) return times.length;
  const moving = all
    .filter((a) => a.keys.values.some((v) => !near(v, a.keys.values[0])))
    .map((a) => {
      const track = clip.tracks.find((t) => t.name === a.name)!;
      return { ...a, full: tidy({ times, values: times.map((t) => sample(track, t)), curves: times.map(() => "smooth" as Curve) }, a.prop === "quaternion") };
    });
  // Erro em graus; posição e tamanho entram na mesma régua (1 cm vale 1 grau).
  const unit = (p: Prop) => (p === "quaternion" ? 115 : p === "morphTargetInfluences" ? 20 : 100);
  const loop = loops(clip);
  const keep = new Set([0, times.length - 1]);
  while (keep.size < times.length) {
    const ids = [...keep].sort((a, b) => a - b);
    const worst = { e: 0, i: -1 };
    for (const m of moving) {
      const k: Keys = { times: ids.map((i) => times[i]), values: ids.map((i) => m.full.values[i]), curves: ids.map(() => "smooth") };
      const curve = smoother(k, loop);
      for (let s = 0; s + 1 < ids.length; s++)
        for (let i = ids[s] + 1; i < ids[s + 1]; i++) {
          const e = Math.hypot(...curve(s, times[i]).map((v, c) => v - m.full.values[i][c])) * unit(m.prop);
          if (e > worst.e) [worst.e, worst.i] = [e, i];
        }
    }
    if (worst.i < 0 || worst.e <= tolerance) break;
    keep.add(worst.i);
  }
  const ids = [...keep].sort((a, b) => a - b);
  for (const m of moving) writeKeys(clip, m.name, { times: ids.map((i) => times[i]), values: ids.map((i) => m.full.values[i]), curves: ids.map(() => "smooth") });
  return ids.length;
}

// Todos os instantes que têm quadro, de qualquer osso.
export function keyTimes(clip: THREE.AnimationClip): number[] {
  const times = clip.tracks.flatMap((t) => readKeys(clip, t).times).sort((a, b) => a - b);
  return times.filter((t, i) => i === 0 || t - times[i - 1] > 1e-3);
}
