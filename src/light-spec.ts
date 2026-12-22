// Receita de uma luz, usada pela cena e pela janela.
export type LightKind = "point" | "spot" | "sun";
export interface LightSpec {
  type: LightKind;
  color: string;
  power: number;
  range: number;
  angle: number;
  shadow: boolean;
}
