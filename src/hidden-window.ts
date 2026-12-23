import type { BrowserWindow } from "electron";

// A janela das fotos, exportações e conversões nasce no primeiro pedido e fecha depois de um tempo sem uso.
// Só fecha sem nenhum pedido em andamento; o que chegar depois abre outra.
export function hiddenWindow(make: () => BrowserWindow, closed: () => void, seconds: number) {
  let win: BrowserWindow | null = null;
  let jobs = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;

  function close() {
    if (timer) clearTimeout(timer);
    timer = null;
    if (jobs) return;
    if (win && !win.isDestroyed()) win.destroy();
    win = null;
  }

  async function use<T>(job: (win: BrowserWindow) => Promise<T>): Promise<T> {
    jobs++;
    if (timer) clearTimeout(timer);
    timer = null;
    try {
      if (!win || win.isDestroyed()) {
        win = make();
        win.once("closed", closed);
      }
      return await job(win);
    } finally {
      if (--jobs === 0) timer = setTimeout(close, seconds * 1000);
    }
  }
  return { use, close };
}
