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
  normalScale?: number;
  // O verde do relevo aponta pra baixo da imagem (o comum no glTF é pra cima).
  greenDown?: boolean;
}
