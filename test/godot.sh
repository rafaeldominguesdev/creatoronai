#!/bin/sh
# Importa os .glb gerados pelos testes numa Godot de verdade. Precisa rodar `npm test` antes.
cd "$(dirname "$0")/godot" || exit 1
cp ../../out/espada.glb ../../out/boneco.glb . || exit 1
godot --headless --import >/dev/null 2>&1
out=$(godot --headless --script res://check.gd 2>&1)
code=$?
echo "$out" | grep -E "^(OK|FALHA|res://|  )"
if [ $code -ne 0 ] || echo "$out" | grep -q "^FALHA"; then exit 1; fi
