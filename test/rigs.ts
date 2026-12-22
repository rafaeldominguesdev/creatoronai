// Esqueletos de teste: um completo com nomes em português, em várias proporções e posições de repouso.
type Must = (name: string, args?: Record<string, unknown>) => Promise<string>;
export interface Shape {
  leg?: number;
  arm?: number;
  torso?: number;
  // Quanto o braço fica abaixo da horizontal, em graus (0 = T).
  drop?: number;
}
const names = {
  pt: { hips: "quadril", spine: "coluna", chest: "peito", neck: "pescoco", head: "cabeca", upper: "braco", fore: "antebraco", hand: "mao", thigh: "coxa", shin: "canela", foot: "pe", l: "_e", r: "_d" },
  en: { hips: "Hips", spine: "Spine", chest: "Chest", neck: "Neck", head: "Head", upper: "Arm", fore: "ForeArm", hand: "Hand", thigh: "UpLeg", shin: "Leg", foot: "Foot", l: "Left", r: "Right" },
};

export async function stickman(must: Must, group: string, lang: "pt" | "en", s: Shape = {}, at: number[] = [0, 0, 0], turn = 0) {
  const n = names[lang];
  const side = (b: string, k: "l" | "r") => (lang === "pt" ? `${b}${n[k]}` : `${n[k]}${b}`);
  const leg = 0.42 * (s.leg ?? 1);
  const arm = 0.27 * (s.arm ?? 1);
  const torso = 0.22 * (s.torso ?? 1);
  const drop = ((s.drop ?? 45) * Math.PI) / 180;
  await must("add_group", { name: group, position: at, rotation: [0, turn, 0] });
  const hips = leg * 2 + 0.08;
  const part = async (name: string, bone: string, from: number[], to: number[], radius: number, color: string) => {
    await must("add_shape", { name: `${group}_${name}`, parent: group, shape: { type: "capsule", radius }, from, to, color });
    await must("bind_to_bone", { target: `${group}_${name}`, bone });
  };
  await must("add_bone", { name: n.hips, parent: group, position: [0, hips, 0] });
  await must("add_bone", { name: n.spine, parent: n.hips, position: [0, 0.1, 0] });
  await must("add_bone", { name: n.chest, parent: n.spine, position: [0, torso, 0] });
  await must("add_bone", { name: n.neck, parent: n.chest, position: [0, torso, 0] });
  await must("add_bone", { name: n.head, parent: n.neck, position: [0, 0.08, 0] });
  const top = hips + 0.1 + torso * 2;
  await part("bacia", n.hips, [0, hips - 0.08, 0], [0, hips + 0.16, 0], 0.11, "#38506b");
  await part("barriga", n.spine, [0, hips + 0.05, 0], [0, hips + 0.2 + torso, 0], 0.11, "#c8553d");
  await part("peito", n.chest, [0, hips + torso, 0], [0, top, 0], 0.14, "#c8553d");
  await part("cabeca", n.head, [0, top + 0.04, 0.01], [0, top + 0.34, 0.01], 0.11, "#e0b48a");
  for (const [k, x] of [["l", 1], ["r", -1]] as const) {
    const d = [Math.cos(drop) * x, -Math.sin(drop), 0];
    const go = (p: number[], len: number) => p.map((v, i) => v + d[i] * len);
    const shoulder = [0.18 * x, top - 0.05, 0];
    const [elbow, wrist, tip] = [go(shoulder, arm), go(shoulder, arm * 2), go(shoulder, arm * 2 + 0.16)];
    const shift = (a: number[], b: number[]) => b.map((v, i) => v - a[i]);
    await must("add_bone", { name: side(n.upper, k), parent: n.chest, position: shift([0, hips + 0.1 + torso, 0], shoulder) });
    await must("add_bone", { name: side(n.fore, k), parent: side(n.upper, k), position: shift(shoulder, elbow) });
    await must("add_bone", { name: side(n.hand, k), parent: side(n.fore, k), position: shift(elbow, wrist) });
    await part(`braco_${k}`, side(n.upper, k), shoulder, elbow, 0.05, "#e0b48a");
    await part(`antebraco_${k}`, side(n.fore, k), elbow, wrist, 0.042, "#e0b48a");
    await part(`mao_${k}`, side(n.hand, k), wrist, tip, 0.045, "#e0b48a");
    const hip = [0.095 * x, hips - 0.02, 0];
    const knee = [0.095 * x, 0.08 + leg, 0.005];
    const ankle = [0.095 * x, 0.08, 0];
    await must("add_bone", { name: side(n.thigh, k), parent: n.hips, position: shift([0, hips, 0], hip) });
    await must("add_bone", { name: side(n.shin, k), parent: side(n.thigh, k), position: shift(hip, knee) });
    await must("add_bone", { name: side(n.foot, k), parent: side(n.shin, k), position: shift(knee, ankle) });
    await part(`coxa_${k}`, side(n.thigh, k), hip, knee, 0.07, "#38506b");
    await part(`canela_${k}`, side(n.shin, k), knee, ankle, 0.055, "#38506b");
    await must("add_shape", { name: `${group}_pe_${k}`, parent: group, shape: { type: "box", width: 0.1, height: 0.08, depth: 0.26 }, position: [0.095 * x, 0.04, 0.06], color: "#222222" });
    await must("bind_to_bone", { target: `${group}_pe_${k}`, bone: side(n.foot, k) });
  }
}
