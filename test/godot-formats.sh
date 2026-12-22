#!/bin/sh
# Abre o mesmo modelo em .glb e .fbx numa Godot de verdade e compara. Usa os arquivos de `npx tsx test/export.ts`.
# Uso: sh test/godot-formats.sh [/pasta/nome ...] (sem a extensão)
root="$(cd "$(dirname "$0")/.." && pwd)"
[ $# -eq 0 ] && set -- "$root/out/formatos/cena"
dest="$(mktemp -d)"
trap 'rm -rf "$dest"' EXIT
cp "$root/test/godot/project.godot" "$root/test/godot/formats.gd" "$dest/"
# Nomes diferentes: a Godot grava as imagens de cada um ao lado, com o nome do arquivo.
names=""
for f in "$@"; do
  cp "$f.glb" "$dest/" && cp "$f.fbx" "$dest/$(basename "$f")-fbx.fbx" || exit 1
  names="$names $(basename "$f")"
done
cd "$dest" || exit 1
godot --headless --import >"$dest/import.log" 2>&1
grep -iE "^ERROR" "$dest/import.log" | head -5
code=0
for n in $names; do
  out=$(godot --headless --script res://formats.gd -- "$n" 2>&1) || code=1
  echo "$out" | grep -E "^(OK|FALHA|  |SCRIPT ERROR|ERROR)"
done
exit $code
