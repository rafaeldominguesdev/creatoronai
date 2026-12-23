// O que check_fit devolve, usado também na janela.
type V3 = [number, number, number];

export type FitKind = "cross" | "ground" | "air" | "plane" | "twin";
export interface FitCase {
  kind: FitKind;
  a: string;
  b?: string;
  // Peças exatas, quando os nomes acima são de grupos.
  parts?: [string, string];
  more?: number;
  cm: number;
  at: V3;
  // Quanto andar no mundo, em metros, e quem anda.
  move?: V3;
  time?: number;
  // Dentro do mesmo personagem: quem se mexe é a pose, não a peça.
  body?: boolean;
}
export interface FitReport {
  cases: FitCase[];
  pieces: number;
  // Grupos com peças que não foram comparadas entre si.
  inside: string[];
  frames?: number;
}
