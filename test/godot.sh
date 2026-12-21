#!/bin/sh
# Importa .glb numa Godot de verdade. Sem argumentos, usa os gerados pelo `npm test`.
# Uso: sh test/godot.sh [arquivo.glb ...]
root="$(cd "$(dirname "$0")/.." && pwd)"
[ $# -eq 0 ] && set -- "$root/out/espada.glb" "$root/out/boneco.glb"
dest="$root/test/godot"
rm -f "$dest"/*.glb "$dest"/*.glb.import
names=""
for f in "$@"; do
  cp "$f" "$dest/" || exit 1
  names="$names $(basename "$f")"
done
cd "$dest" || exit 1
godot --headless --import >/dev/null 2>&1
out=$(godot --headless --script res://check.gd -- $names 2>&1)
code=$?
echo "$out" | grep -E "^(OK|FALHA|  )"
if [ $code -ne 0 ] || echo "$out" | grep -q "^FALHA"; then exit 1; fi
