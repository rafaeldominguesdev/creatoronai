// Quanto detalhe a Pessoa tem. A receita é a mesma; muda só em quantos pedaços cada parte é dividida.
export const personDetails = ["mobile", "normal", "high"] as const;
export type Detail = (typeof personDetails)[number];
export const detailLabels: Record<Detail, string> = { mobile: "leve, pra celular", normal: "normal", high: "alto" };

// Quanto dá cada um, arredondado.
export const detailTriangles: Record<Detail, number> = { mobile: 3500, normal: 8400, high: 15900 };

export interface DetailSpec {
  // Corpo: gaiola alisada inteira, só com as voltas alisadas, ou só com os pontos dela.
  body: "full" | "round" | "cage";
  // Anéis que saem no "cage": número do anel no tronco, distância do ombro no braço, altura na perna.
  melt: { arm: number[]; leg: number[]; trunk: number[] };
  head: { cols: number; front: number; rows: number[] };
  ear: [number, number];
  hair: { cols: number; rows: number; lift: number };
  finger: { sides: number; steps: [number, number][]; curl: number };
  eye: [number, number, number];
  lid: [number, number];
  // Folga da pálpebra e da boca, em metros: malha grossa corta caminho por dentro da curva.
  puff: number;
  line: { lash: number; brow: number; mouth: number; sides: number; open: boolean };
}

const even = (n: number, from = 0) => Array.from({ length: n }, (_, i) => from + ((i + 1) / n) * (1 - from));
const none = { arm: [], leg: [], trunk: [] };

export const detailSpecs: Record<Detail, DetailSpec> = {
  high: {
    body: "full",
    melt: none,
    head: { cols: 44, front: 0.42, rows: even(34) },
    ear: [12, 6],
    hair: { cols: 72, rows: 18, lift: 0 },
    finger: { sides: 7, steps: [[0, 0.98], [0.3, 1], [0.34, 1], [0.24, 0.94], [0.11, 0.74], [0.05, 0.4]], curl: 1 },
    eye: [16, 14, 12],
    lid: [12, 6],
    puff: 0,
    line: { lash: 8, brow: 7, mouth: 10, sides: 6, open: false },
  },
  // Embaixo do cabelo ninguém vê: poucas voltas ali e na nuca, e as do rosto continuam juntas.
  normal: {
    body: "round",
    melt: none,
    head: { cols: 36, front: 0.52, rows: [0.14, 0.27, ...even(20, 0.36)] },
    ear: [12, 5],
    hair: { cols: 60, rows: 11, lift: 0.001 },
    finger: { sides: 6, steps: [[0, 0.98], [0.32, 1], [0.34, 1], [0.28, 0.88], [0.08, 0.5]], curl: 1.2 },
    eye: [12, 12, 8],
    lid: [10, 5],
    puff: 0,
    line: { lash: 8, brow: 7, mouth: 10, sides: 6, open: true },
  },
  mobile: {
    body: "cage",
    melt: { arm: [0.085, 0.2, 0.345, 0.485, 0.61], leg: [0.68, 0.24, 0.095, 0.024, 0.004], trunk: [3, 5, 10, 13] },
    head: { cols: 28, front: 0.62, rows: [0.2, 0.36, 0.44, 0.5, 0.56, 0.605, 0.635, 0.665, 0.71, 0.76, 0.81, 0.87, 0.935, 1] },
    ear: [8, 3],
    hair: { cols: 32, rows: 7, lift: 0.002 },
    finger: { sides: 5, steps: [[0, 1], [0.46, 1], [0.5, 0.72]], curl: 2.4 },
    eye: [10, 10, 6],
    lid: [8, 4],
    puff: 0.0009,
    line: { lash: 5, brow: 4, mouth: 6, sides: 4, open: true },
  },
};
