// Cena pesada demais pra girar lisa: enquanto a imagem se mexe, desenha com menos pontos; parou, volta inteira.
// Num computador que dá conta, nunca entra em ação.
const SLOW = 24;
const SAMPLE = 8;
const REST = 160;
const LEVELS = [1, 0.75, 0.5];

export function createPace(set: (scale: number) => void, keep: (ms: number) => void) {
  let on = true;
  let level = 0;
  // O ponto que esta cena pede: na próxima vez que girar, já começa nele.
  let learned = 0;
  let useless = false;
  let last = 0;
  let before = 0;
  let gaps: number[] = [];

  function go(to: number) {
    if (level === to) return;
    level = to;
    gaps = [];
    last = 0;
    set(LEVELS[to]);
  }
  return {
    // Cena nova pode ser mais leve ou mais pesada: aprende de novo.
    reset() {
      learned = before = last = 0;
      gaps = [];
      useless = false;
    },
    enable(yes: boolean) {
      on = yes;
      if (!on) go(0);
    },
    // Antes de desenhar um quadro com movimento.
    moving(now: number) {
      if (!on) return;
      if (!level && learned) go(learned);
      const gap = now - last;
      if (last && gap < 400) gaps.push(gap);
      last = now;
      if (gaps.length < SAMPLE) return;
      const usual = gaps.sort((a, b) => a - b)[SAMPLE >> 1];
      gaps = [];
      // Baixou e não ajudou: o peso não está nos pontos da tela, então fica com a imagem inteira.
      if (level && before && usual > before * 0.9) {
        useless = true;
        learned = 0;
        return go(0);
      }
      if (useless || usual < SLOW || level === LEVELS.length - 1) return;
      before = usual;
      learned = level + 1;
      go(learned);
    },
    // Devolve true quando acabou de parar e falta o quadro inteiro.
    rested(now: number): boolean {
      if (!level) return false;
      if (now - last < REST) {
        keep(REST);
        return false;
      }
      go(0);
      return true;
    },
    get scale() {
      return LEVELS[level];
    },
  };
}
