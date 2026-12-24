// Desenha static/icon.svg com o Electron e gera static/icon.png (Dock no desenvolvimento), build/icon.icns (Mac) e build/icon.ico (Windows).
import { app, BrowserWindow } from "electron";
import { readFile, writeFile, mkdir, rm } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
app.dock?.hide();
app.whenReady().then(async () => {
  const svg = await readFile(join(root, "static/icon.svg"), "utf8");
  const win = new BrowserWindow({ width: 1024, height: 1024, show: false, transparent: true, frame: false, webPreferences: { offscreen: true } });
  win.webContents.setFrameRate(1);
  const html = `<html><body style="margin:0;background:transparent">${svg}</body></html>`;
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
  await new Promise((r) => setTimeout(r, 400));
  const img = await win.webContents.capturePage({ x: 0, y: 0, width: 1024, height: 1024 });
  const png = img.resize({ width: 1024, height: 1024 }).toPNG();
  await writeFile(join(root, "static/icon.png"), png);

  const set = join(root, "build/icon.iconset");
  await rm(set, { recursive: true, force: true });
  await mkdir(set, { recursive: true });
  for (const size of [16, 32, 128, 256, 512]) {
    for (const scale of [1, 2]) {
      const px = size * scale;
      const name = scale === 1 ? `icon_${size}x${size}.png` : `icon_${size}x${size}@2x.png`;
      execFileSync("sips", ["-z", String(px), String(px), join(root, "static/icon.png"), "--out", join(set, name)], { stdio: "ignore" });
    }
  }
  execFileSync("iconutil", ["-c", "icns", set, "-o", join(root, "build/icon.icns")]);
  await rm(set, { recursive: true, force: true });

  // O .ico é uma lista de imagens .png: cabeçalho, uma linha de 16 bytes por tamanho e os arquivos em seguida.
  const icons = [16, 24, 32, 48, 64, 128, 256].map((px) => ({ px, data: img.resize({ width: px, height: px, quality: "best" }).toPNG() }));
  const head = Buffer.alloc(6 + icons.length * 16);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(icons.length, 4);
  let at = head.length;
  icons.forEach(({ px, data }, i) => {
    const line = 6 + i * 16;
    head.writeUInt8(px % 256, line);
    head.writeUInt8(px % 256, line + 1);
    head.writeUInt16LE(1, line + 4);
    head.writeUInt16LE(32, line + 6);
    head.writeUInt32LE(data.length, line + 8);
    head.writeUInt32LE(at, line + 12);
    at += data.length;
  });
  await writeFile(join(root, "build/icon.ico"), Buffer.concat([head, ...icons.map((i) => i.data)]));
  console.log("ícone gerado");
  app.quit();
});
