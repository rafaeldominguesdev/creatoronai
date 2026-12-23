#!/bin/sh
# Importa .glb numa Godot de verdade. Sem argumentos, usa os gerados pelo `npm test`.
# Uso: sh test/godot.sh [arquivo.glb ...]
root="$(cd "$(dirname "$0")/.." && pwd)"
[ $# -eq 0 ] && set -- "$root/out/espada.glb" "$root/out/boneco.glb" "$root/out/materiais.glb" "$root/out/luzes.glb" "$root/out/pessoa.glb" "$root/out/jogo.glb" "$root/out/bake-bola.glb" "$root/out/detalhe.glb" "$root/out/imagens.glb" "$root/out/aberta.glb"
dest="$root/test/godot"
# A Godot extrai as texturas de cada .glb como .png ou .jpg ao importar; tudo isso é descartável.
clean() { rm -f "$dest"/*.tscn "$dest"/*.webp "$dest"/*.webp.import "$dest"/*.glb "$dest"/*.glb.import "$dest"/*.png "$dest"/*.png.import "$dest"/*.jpg "$dest"/*.jpg.import; }
clean
names=""
for f in "$@"; do
  cp "$f" "$dest/" || exit 1
  # Modelo com versões de longe vem com um .tscn ao lado.
  [ -f "${f%.glb}.tscn" ] && cp "${f%.glb}.tscn" "$dest/"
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
# Os três detalhes da pessoa: pele, expressões e animações; e a versão de longe dobrando junto com a de perto.
if [ -f "$root/out/pessoa-longe.tscn" ]; then
  cp "$root/out/pessoa-mobile.glb" "$root/out/pessoa-normal.glb" "$root/out/pessoa-high.glb" "$root/out/pessoa-longe.glb" "$root/out/pessoa-longe.tscn" "$dest/"
  godot --headless --import >/dev/null 2>&1
  people=$(godot --headless --script res://skin.gd -- pessoa-mobile.glb pessoa-normal.glb pessoa-high.glb 2>&1) || code=1
  people="$people
$(godot --headless --script res://person.gd 2>&1)" || code=1
  echo "$people" | grep -E "^(OK|FALHA|  |SCRIPT ERROR)"
  echo "$people" | grep -qE "^(FALHA|SCRIPT ERROR)" && code=1
fi
# Versões de longe ligadas, colisão que segura de verdade e imagem comprimida.
case "$names" in
  *jogo.glb*)
    game=$(godot --headless --script res://game.gd 2>&1) || code=1
    echo "$game" | grep -E "^(OK|FALHA|  |SCRIPT ERROR)"
    echo "$game" | grep -qE "^(FALHA|SCRIPT ERROR)" && code=1
    ;;
esac
# Detalhe assado: as imagens chegam ligadas no material e o relevo aponta pro mesmo lado que na pesada.
case "$names" in
  *bake-bola.glb*)
    maps=$(godot --headless --script res://detail.gd -- bake-bola.glb 2>&1) || code=1
    echo "$maps" | grep -E "^(OK|FALHA|  |SCRIPT ERROR)"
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
# O mesmo modelo em .fbx tem que chegar igual ao .glb.
[ -f "$root/out/formatos/cena.fbx" ] && { sh "$root/test/godot-formats.sh" || exit 1; }
exit 0
