// Pintura à mão: os traços ficam guardados na peça, no espaço dela, e a janela transforma em imagem.
export interface PaintStroke {
  color: string;
  // Raio do pincel, em metros.
  size: number;
  // 0 = borda seca, 1 = borda bem macia.
  soft: number;
  erase?: boolean;
  // Escala da peça no mundo quando foi pintada: o traço cresce junto se a peça crescer.
  scale: [number, number, number];
  // x, y, z de cada ponto e a direção da superfície ali.
  points: number[];
  normals: number[];
}

// Peça pintada sem material inteligente: tamanho da imagem e o que havia embaixo da tinta.
export interface PaintMaps {
  id: number;
  size: number;
}
export interface PaintBase {
  color: string;
  roughness: number;
  metalness: number;
}
