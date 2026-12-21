// Desenha static/icon.svg com o Electron e gera static/icon.png (Dock no desenvolvimento) e build/icon.icns (app empacotado).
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
  console.log("ícone gerado");
  app.quit();
});
