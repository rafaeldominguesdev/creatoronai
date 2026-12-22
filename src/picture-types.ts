// Sem dependências: a janela também importa daqui.

// Imagens que vieram de fora (modelo importado). O material guarda só o código de cada uma; os bytes moram em pictures.ts,
// uma vez só, e viajam com o projeto salvo e com a cena que vai pra janela.
export interface Picture {
  mime: string;
  data: Uint8Array;
  width: number;
  height: number;
}

// Como a imagem se encaixa na peça, do jeito do glTF.
export interface PictureUse {
  id: string;
  wrapS: number;
  wrapT: number;
  repeat: [number, number];
  offset: [number, number];
  rotation: number;
}

export interface PictureSet {
  map?: PictureUse;
  normal?: PictureUse;
  orm?: PictureUse;
  emissive?: PictureUse;
  ao?: PictureUse;
  // Aspereza e metal em imagens separadas (as que a pessoa escolheu); juntas, é o orm.
  rough?: PictureUse;
  metal?: PictureUse;
  // Encaixe escolhido no app. Sem ele, a malha já traz o lugar certo de cada imagem (modelo importado).
  place?: PicturePlace;
  // Cor e valores da peça antes das imagens, pra devolver quando elas saem.
  was?: PictureWas;
  // Maior lado das imagens ao desenhar e exportar; o original fica no projeto.
  max?: number;
  // Peça de onde veio o detalhe.
  baked?: string;
  normalScale?: number;
  // O verde do relevo aponta pra baixo da imagem (o comum no glTF é pra cima).
  greenDown?: boolean;
}

export interface PicturePlace {
  // sides = inteira em cada lado da peça; repeat = repete a cada tantos metros; uv = no lugar aberto com unwrap_uv.
  fit: "sides" | "repeat" | "uv";
  size?: number;
  scale: number;
  rotation: number;
  offset: [number, number];
  wrap: "repeat" | "once" | "mirror";
}

export interface PictureWas {
  color?: string;
  roughness?: number;
  metalness?: number;
  emissive?: string;
  alpha?: { transparent: boolean; alphaTest: number };
}
