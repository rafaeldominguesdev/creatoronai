// Modificadores: o que cada um guarda e como aparece na janela. A conta mora em modifiers.ts.

export type ModAxis = "x" | "y" | "z";

interface Common {
  // Só aparece quando está desligado.
  off?: boolean;
}

export type Modifier = Common &
  (
    | { type: "mirror"; axis: ModAxis; keep: "+" | "-"; at: number }
    | { type: "array"; count: number; offset: [number, number, number] }
    | { type: "radial"; count: number; axis: ModAxis; radius: number; angle: number }
    | { type: "bevel"; width: number; segments: number; angle: number }
    | { type: "solidify"; thickness: number; side: "in" | "out" | "center" }
    | { type: "subdivide"; levels: number; smooth: boolean }
    | { type: "bend"; along: ModAxis; toward: ModAxis; angle: number; pivot: number; cuts?: number }
    | { type: "twist"; along: ModAxis; angle: number; pivot: number; cuts?: number }
    | { type: "taper"; along: ModAxis; factor: number; flip: boolean }
    | { type: "decimate"; ratio: number }
  );

export type ModType = Modifier["type"];
export const MAX_MODIFIERS = 12;

export const modLabels: Record<ModType, [string, string]> = {
  mirror: ["Espelhar", "Refaz o outro lado igual, soldado no meio"],
  array: ["Repetir em fila", "Cópias uma depois da outra"],
  radial: ["Repetir em roda", "Cópias em volta de um centro"],
  bevel: ["Arredondar quinas", "Tira o fio das quinas vivas"],
  solidify: ["Engrossar", "Dá espessura a uma casca, ou deixa oco"],
  subdivide: ["Subdividir", "Mais polígonos, com a forma mais lisa"],
  bend: ["Entortar", "Curva a peça como um arco"],
  twist: ["Torcer", "Gira uma ponta em relação à outra"],
  taper: ["Afinar", "Uma ponta mais fina que a outra"],
  decimate: ["Simplificar", "Menos polígonos, mais leve no jogo"],
};
export const modTypes = Object.keys(modLabels) as ModType[];

// Medidas da peça que chega no modificador, pra escolher valores que já mostram o efeito.
export interface Extent {
  min: [number, number, number];
  max: [number, number, number];
}
const AXES: ModAxis[] = ["x", "y", "z"];
const round = (n: number) => Number(n.toPrecision(3));

export function defaultsFor(type: ModType, box: Extent, given: Record<string, unknown> = {}): Modifier {
  const size = box.max.map((m, i) => m - box.min[i]);
  const big = Math.max(...size, 1e-3);
  const small = Math.min(...size.filter((s) => s > 1e-6), big);
  // Empate fica com a altura: é o que se espera ao torcer um cubo.
  const long = size[1] >= big - 1e-6 ? "y" : AXES[size.indexOf(Math.max(...size))];
  switch (type) {
    case "mirror":
      return { type, axis: "x", keep: "+", at: 0 };
    case "array":
      return { type, count: 3, offset: [round((size[0] || big) * 1.1), 0, 0] };
    case "radial": {
      const count = Number(given.count ?? 6);
      const axis = (given.axis as ModAxis | undefined) ?? "y";
      // Largura de cada cópia na volta e fundo dela pra dentro: com esse raio elas não se atravessam.
      const [wide, deep] = axis === "y" ? [size[0], size[2]] : axis === "x" ? [size[2], size[1]] : [size[0], size[1]];
      return { type, count, axis, radius: round(((wide || big) * 1.15) / (2 * Math.tan(Math.PI / Math.max(count, 3))) + deep / 2), angle: 360 };
    }
    case "bevel":
      return { type, width: round(small * 0.1), segments: 3, angle: 30 };
    case "solidify":
      return { type, thickness: round(Math.max(small < big * 0.02 ? big * 0.05 : small * 0.1, 1e-3)), side: "in" };
    case "subdivide":
      return { type, levels: 1, smooth: true };
    case "bend": {
      const along = (given.along as ModAxis | undefined) ?? long;
      const rest = AXES.filter((a) => a !== along);
      const thin = size[AXES.indexOf(rest[0])] <= size[AXES.indexOf(rest[1])] + 1e-6 ? rest[0] : rest[1];
      return { type, along, toward: thin, angle: 60, pivot: 0 };
    }
    case "twist":
      return { type, along: long, angle: 90, pivot: 0 };
    case "taper":
      return { type, along: long, factor: 0.5, flip: false };
    case "decimate":
      return { type, ratio: 0.5 };
  }
}

// Cortes no comprimento pra curva sair lisa, quando a pessoa não diz quantos.
export const autoCuts = (angle: number) => Math.min(48, Math.max(4, Math.ceil(Math.abs(angle) / 10)));

// Uma linha por modificador, com os mesmos nomes de campo que set_modifiers aceita.
export function modText(m: Modifier): string {
  const { type, off, ...rest } = m;
  const parts = Object.entries(rest).map(([k, v]) => `${k} ${Array.isArray(v) ? `[${v.join(", ")}]` : v}`);
  return `${type} (${parts.join(", ")})${off ? " desligado" : ""}`;
}

export const activeMods = (list: Modifier[] | undefined) => (list ?? []).filter((m) => !m.off);
