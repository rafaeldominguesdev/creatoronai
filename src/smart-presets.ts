// Receitas dos materiais inteligentes. Sem dependências: a janela também importa daqui.

export interface SmartSpec {
  preset: string;
  // Cor da camada de base (tinta, madeira, pedra...) e da camada de cima (poeira, musgo, ferrugem).
  color?: string;
  accent?: string;
  // Intensidades de 0 a 1: desgaste nas quinas, sujeira nos cantos, poeira/musgo no que olha pra cima.
  wear: number;
  dirt: number;
  top: number;
  seed: number;
  // Lado da imagem em pixels (512, 1024 ou 2048); sem ele, sai do tamanho da peça.
  resolution?: number;
}

// O que o app calcula de cada peça e a janela transforma em texturas. Viaja no userData da peça.
export interface SmartMaps {
  // Muda a cada cálculo novo: a janela guarda as texturas prontas por ele.
  id: number;
  size: number;
  // 4 bytes por pixel: desgaste, sujeira, camada de cima e variação de tom (128 = neutro).
  pixels: Uint8Array;
  // Coordenada da textura de detalhe, em metros, por canto de triângulo.
  detail: Float32Array;
}

export interface SmartLayer {
  label: string;
  color: string;
  roughness: number;
  metalness: number;
  // Textura de detalhe em tons de cinza (multiplica a cor da camada).
  detail: { kind: string; color: string; color2: string; scale: number; bump: number };
  soft?: boolean;
}

export interface SmartPreset {
  label: string;
  topLabel: string;
  base: SmartLayer;
  wear: SmartLayer;
  dirt: SmartLayer;
  top: SmartLayer;
  defaults: { wear: number; dirt: number; top: number };
  // Largura da faixa de desgaste (1 = padrão) e tamanho das manchas (maior = manchas menores).
  edgeScale: number;
  noise: number;
  // Quanto a cor da base varia em manchas largas (tinta irregular, pedra de vários tons).
  tone: number;
}

const grime = { kind: "dirt", color: "#ffffff", color2: "#b8b8b8", scale: 0.35, bump: 0.6 };
const dust = { kind: "sand", color: "#ffffff", color2: "#d0d0d0", scale: 0.3, bump: 0.2 };

export const smartPresets: Record<string, SmartPreset> = {
  painted_metal: {
    label: "Metal pintado gasto",
    topLabel: "Poeira",
    base: { label: "tinta", color: "#7a2d21", roughness: 0.55, metalness: 0, detail: { kind: "noise", color: "#ffffff", color2: "#dedede", scale: 0.6, bump: 0.25 } },
    wear: { label: "metal exposto", color: "#a7abb0", roughness: 0.32, metalness: 1, detail: { kind: "metal", color: "#ffffff", color2: "#b8b8b8", scale: 0.3, bump: 0.35 } },
    dirt: { label: "sujeira", color: "#3a3027", roughness: 0.9, metalness: 0, detail: grime, soft: true },
    top: { label: "poeira", color: "#8d8476", roughness: 0.95, metalness: 0, detail: dust, soft: true },
    defaults: { wear: 0.55, dirt: 0.45, top: 0.25 },
    edgeScale: 1,
    tone: 0.25,
    noise: 6,
  },
  rusty_iron: {
    label: "Ferro enferrujado",
    topLabel: "Ferrugem",
    base: { label: "ferro", color: "#5b5d60", roughness: 0.55, metalness: 0.85, detail: { kind: "metal", color: "#ffffff", color2: "#a8a8a8", scale: 0.35, bump: 0.4 } },
    wear: { label: "ferro polido", color: "#9b9ea2", roughness: 0.3, metalness: 1, detail: { kind: "metal", color: "#ffffff", color2: "#c4c4c4", scale: 0.3, bump: 0.3 } },
    dirt: { label: "ferrugem", color: "#6e3317", roughness: 0.95, metalness: 0, detail: { kind: "dirt", color: "#ffffff", color2: "#8a8a8a", scale: 0.25, bump: 1.2 } },
    top: { label: "ferrugem clara", color: "#a05a28", roughness: 0.92, metalness: 0, detail: { kind: "dirt", color: "#ffffff", color2: "#9a9a9a", scale: 0.2, bump: 1 } },
    defaults: { wear: 0.35, dirt: 0.65, top: 0.45 },
    edgeScale: 1,
    tone: 0.35,
    noise: 7,
  },
  old_wood: {
    label: "Madeira velha",
    topLabel: "Poeira",
    base: { label: "madeira", color: "#6e4a2e", roughness: 0.78, metalness: 0, detail: { kind: "wood", color: "#ffffff", color2: "#d4d4d4", scale: 0.9, bump: 0.6 } },
    wear: { label: "madeira gasta", color: "#a88a64", roughness: 0.7, metalness: 0, detail: { kind: "wood", color: "#ffffff", color2: "#e0e0e0", scale: 0.9, bump: 0.4 } },
    dirt: { label: "sujeira", color: "#2c2018", roughness: 0.92, metalness: 0, detail: grime, soft: true },
    top: { label: "poeira", color: "#8b8072", roughness: 0.95, metalness: 0, detail: dust, soft: true },
    defaults: { wear: 0.6, dirt: 0.55, top: 0.2 },
    edgeScale: 1.2,
    tone: 0.3,
    noise: 5,
  },
  mossy_stone: {
    label: "Pedra com musgo",
    topLabel: "Musgo",
    base: { label: "pedra", color: "#6b6a63", roughness: 0.9, metalness: 0, detail: { kind: "noise", color: "#ffffff", color2: "#c4c4c4", scale: 0.35, bump: 1.4 } },
    wear: { label: "pedra gasta", color: "#a3a097", roughness: 0.85, metalness: 0, detail: { kind: "noise", color: "#ffffff", color2: "#d0d0d0", scale: 0.35, bump: 1 } },
    dirt: { label: "sujeira", color: "#3a372e", roughness: 0.95, metalness: 0, detail: grime, soft: true },
    top: { label: "musgo", color: "#4f6a28", roughness: 1, metalness: 0, detail: { kind: "grass", color: "#ffffff", color2: "#b0b0b0", scale: 0.25, bump: 0.9 } },
    defaults: { wear: 0.25, dirt: 0.6, top: 0.6 },
    edgeScale: 1.3,
    tone: 0.9,
    noise: 4,
  },
  dirty_gold: {
    label: "Ouro polido com sujeira",
    topLabel: "Poeira",
    base: { label: "ouro", color: "#e2b356", roughness: 0.22, metalness: 1, detail: { kind: "metal", color: "#ffffff", color2: "#e4e4e4", scale: 0.4, bump: 0.12 } },
    wear: { label: "ouro polido", color: "#f6d892", roughness: 0.1, metalness: 1, detail: { kind: "metal", color: "#ffffff", color2: "#f0f0f0", scale: 0.4, bump: 0.08 } },
    dirt: { label: "sujeira", color: "#2d261b", roughness: 0.85, metalness: 0, detail: grime, soft: true },
    top: { label: "poeira", color: "#7b7367", roughness: 0.9, metalness: 0, detail: dust, soft: true },
    defaults: { wear: 0.4, dirt: 0.5, top: 0.15 },
    edgeScale: 0.8,
    tone: 0.1,
    noise: 6,
  },
  scratched_plastic: {
    label: "Plástico arranhado",
    topLabel: "Poeira",
    base: { label: "plástico", color: "#2f5f8c", roughness: 0.42, metalness: 0, detail: { kind: "noise", color: "#ffffff", color2: "#ececec", scale: 0.25, bump: 0.08 } },
    wear: { label: "arranhado", color: "#94a9bb", roughness: 0.75, metalness: 0, detail: { kind: "metal", color: "#ffffff", color2: "#d8d8d8", scale: 0.2, bump: 0.3 } },
    dirt: { label: "sujeira", color: "#2a2a29", roughness: 0.8, metalness: 0, detail: grime, soft: true },
    top: { label: "poeira", color: "#9b968d", roughness: 0.9, metalness: 0, detail: dust, soft: true },
    defaults: { wear: 0.55, dirt: 0.35, top: 0.15 },
    edgeScale: 1,
    tone: 0.08,
    noise: 9,
  },
  dirty_fabric: {
    label: "Tecido sujo",
    topLabel: "Poeira",
    base: { label: "tecido", color: "#7a6c50", roughness: 1, metalness: 0, detail: { kind: "fabric", color: "#ffffff", color2: "#c4c4c4", scale: 0.35, bump: 0.6 } },
    wear: { label: "tecido desbotado", color: "#b6a989", roughness: 1, metalness: 0, detail: { kind: "fabric", color: "#ffffff", color2: "#d4d4d4", scale: 0.35, bump: 0.5 } },
    dirt: { label: "sujeira", color: "#3b3125", roughness: 1, metalness: 0, detail: { kind: "fabric", color: "#ffffff", color2: "#c4c4c4", scale: 0.35, bump: 0.6 }, soft: true },
    top: { label: "poeira", color: "#968c7d", roughness: 1, metalness: 0, detail: { kind: "fabric", color: "#ffffff", color2: "#d0d0d0", scale: 0.35, bump: 0.4 }, soft: true },
    defaults: { wear: 0.35, dirt: 0.6, top: 0.3 },
    edgeScale: 1.4,
    tone: 0.3,
    noise: 4,
  },
};

export type SmartLayerName = "base" | "wear" | "dirt" | "top";

// Camada do preset com as cores que a pessoa escolheu.
export function layerOf(spec: SmartSpec, which: SmartLayerName): SmartLayer {
  const layer = smartPresets[spec.preset][which];
  if (which === "base" && spec.color) return { ...layer, color: spec.color };
  if (which === "top" && spec.accent) return { ...layer, color: spec.accent };
  return layer;
}

export const smartKinds = Object.keys(smartPresets);
