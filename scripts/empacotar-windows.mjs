// Gera o app do Windows em release/ e, com o makensis instalado, o instalador. Roda no Mac ou no Windows.
import { packager } from "@electron/packager";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

const { version } = JSON.parse(readFileSync("package.json", "utf8"));
const [dir] = await packager({
  dir: ".",
  name: "CreatorOnAI",
  platform: "win32",
  arch: "x64",
  out: "release",
  overwrite: true,
  asar: true,
  prune: false,
  icon: "build/icon.ico",
  appCopyright: "Copyright (c) 2026 Rafael Domingues. Licença MIT.",
  win32metadata: { CompanyName: "Rafael Domingues", FileDescription: "CreatorOnAI", ProductName: "CreatorOnAI" },
  // Só entra o que o app usa.
  ignore: (path) => path !== "" && !/^\/(dist|static|package\.json|LICENSE|NOTICE\.md)(\/|$)/.test(path),
});

// O app é em português; o inglês fica porque é o idioma de reserva do Electron.
for (const f of readdirSync(join(dir, "locales"))) if (!/^(en-US|pt-BR)\.pak$/.test(f)) rmSync(join(dir, "locales", f));

const nsis = [process.env.MAKENSIS, "C:\\Program Files (x86)\\NSIS\\makensis.exe", "/opt/homebrew/bin/makensis"].find((p) => p && existsSync(p));
if (!nsis) {
  console.log(`App em ${dir}. Sem o makensis (NSIS) instalado, o instalador não foi gerado.`);
} else {
  execFileSync(nsis, ["-V2", "-INPUTCHARSET", "UTF8", `-DVERSAO=${version}`, `-DORIGEM=${join(process.cwd(), dir, "*")}`, `-DSAIDA=${join(process.cwd(), "release", `CreatorOnAI-${version}-windows-x64.exe`)}`, "build/instalador.nsi"], { stdio: "inherit" });
  console.log(`Instalador em release/CreatorOnAI-${version}-windows-x64.exe`);
}
