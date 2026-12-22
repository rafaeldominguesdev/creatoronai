#!/bin/sh
# Importa .glb numa Godot de verdade. Sem argumentos, usa os gerados pelo `npm test`.
# Uso: sh test/godot.sh [arquivo.glb ...]
root="$(cd "$(dirname "$0")/.." && pwd)"
[ $# -eq 0 ] && set -- "$root/out/espada.glb" "$root/out/boneco.glb" "$root/out/materiais.glb" "$root/out/luzes.glb" "$root/out/pessoa.glb"
dest="$root/test/godot"
# A Godot extrai as texturas de cada .glb como .png ou .jpg ao importar; tudo isso é descartável.
clean() { rm -f "$dest"/*.glb "$dest"/*.glb.import "$dest"/*.png "$dest"/*.png.import "$dest"/*.jpg "$dest"/*.jpg.import; }
clean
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
# Pessoa da biblioteca: a pele do braço dobra de forma contínua também dentro da Godot.
case "$names" in
  *pessoa.glb*)
    skin=$(godot --headless --script res://skin.gd -- pessoa.glb 2>&1) || code=1
    echo "$skin" | grep -E "^(OK|FALHA|  |SCRIPT ERROR)"
    ;;
esac
# Animação: esqueleto, expressões mexendo a malha e repetição escolhida no app.
if [ -f "$root/out/formas.glb" ]; then
  cp "$root/out/formas.glb" "$dest/"
  [ -f "$root/out/fora-volta.glb" ] && cp "$root/out/fora-volta.glb" "$dest/"
  godot --headless --import >/dev/null 2>&1
  anim=$(godot --headless --script res://anim.gd 2>&1) || code=1
  echo "$anim" | grep -E "^(OK|FALHA|  |SCRIPT ERROR)"
fi
clean
if [ $code -ne 0 ] || echo "$out" | grep -q "^FALHA"; then exit 1; fi
