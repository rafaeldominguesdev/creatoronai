// Resposta do raio-x de peso, usada pela ferramenta e pela janela.
export type Target = "mobile" | "pc";
export interface Fix {
  text: string;
  tool: string;
  args: Record<string, unknown>;
  // Quanto a nota do pior número melhora: serve só pra ordenar.
  gain: number;
  // Peça ou grupo pra mostrar na tela.
  name?: string;
}
export interface Weight {
  target: Target;
  what: "objeto" | "cena";
  triangles: number;
  draws: number;
  materials: number;
  textures: { count: number; mb: number };
  fileMB: number;
  notes: Record<Target, { note: number; word: string; worst: string }>;
  heaviest: { name: string; triangles: number; share: number }[];
  fixes: Fix[];
}
