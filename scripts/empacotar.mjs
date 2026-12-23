// Depois do electron-packager: põe o lançador, tira os idiomas que o app não usa e assina.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";

const app = "release/CreatorOnAI-darwin-arm64/CreatorOnAI.app";
const run = (cmd, ...args) => execFileSync(cmd, args, { stdio: ["ignore", "ignore", "inherit"] });
const bins = join(app, "Contents/MacOS");

// CreatorOnAI é o que o Claude Code chama; CreatorOnAI-app é o Electron, que o Finder abre direto.
renameSync(join(bins, "CreatorOnAI"), join(bins, "CreatorOnAI-app"));
run("plutil", "-replace", "CFBundleExecutable", "-string", "CreatorOnAI-app", join(app, "Contents/Info.plist"));
run("xcrun", "clang", "-Os", "-Wall", "-arch", "arm64", "-mmacosx-version-min=12.0", "-o", join(bins, "CreatorOnAI"), "build/lancador.c");

// O app é em português; o inglês fica porque é o idioma de reserva do Electron.
const keep = /^(en|pt_BR)(_[A-Z]+)?\.lproj$/;
for (const dir of ["Contents/Resources", "Contents/Frameworks/Electron Framework.framework/Versions/A/Resources"]) {
  for (const f of readdirSync(join(app, dir))) if (f.endsWith(".lproj") && !keep.test(f)) rmSync(join(app, dir, f), { recursive: true });
}
if (!existsSync(join(app, "Contents/Frameworks/Electron Framework.framework/Versions/A/Resources/en.lproj"))) throw new Error("faltou o idioma de reserva do Electron");

run("codesign", "--force", "-s", "-", join(bins, "CreatorOnAI"));
run("codesign", "--force", "--deep", "-s", "-", app);
run("codesign", "--verify", "--deep", "--strict", app);
