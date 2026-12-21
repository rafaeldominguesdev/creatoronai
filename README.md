# CreatorOnAI

Modelador 3D que o Claude Code usa sozinho. A pessoa pede "faz uma espada low-poly pro meu jogo", o Claude monta as peças, tira fotos pra conferir, corrige e exporta um `.glb` que abre na Godot e na Unity. Também faz personagem com esqueleto e animação.

Só Mac (Apple Silicon) por enquanto.

## Ligar no Claude Code

```sh
npm install
npm run package
claude mcp add creatoronai -- "$PWD/release/CreatorOnAI-darwin-arm64/CreatorOnAI.app/Contents/MacOS/CreatorOnAI"
```

Na pasta deste projeto o `.mcp.json` já liga a versão de desenvolvimento (precisa de `npm run build` antes).

A janela abre quando o Claude começa a modelar. Dá pra girar a câmera, clicar numa peça e mover, girar ou escalar com o mouse (W, E, R). Clicar numa peça presa em osso seleciona o osso.

## Ferramentas que o Claude ganha

| Ferramenta | Pra quê |
|---|---|
| `add_shape` | caixa, esfera, cilindro, cone, rosca, cápsula, plano, extrusão de contorno 2D, torno |
| `add_prefab` | 15 modelos prontos: árvore, pinheiro, arbusto, pedra, cogumelo, terreno, casa, cerca, tocha, caixote, barril, baú, espada, escudo, personagem |
| `extrude_faces`, `deform_mesh`, `subdivide`, `add_detail`, `smooth_mesh`, `simplify_mesh` | editar a malha: puxar faces, esculpir, mais ou menos polígonos, relevo |
| `set_texture` | 12 texturas geradas pelo app, com relevo, que vão junto no .glb |
| `undo`, `redo`, `update_shape`, `get_selection`, `select_object` | histórico, medidas da forma e o que a pessoa selecionou |
| `add_group`, `update_object`, `duplicate_object`, `delete_object`, `clear_scene` | montar e editar |
| `add_bone`, `bind_to_bone`, `unbind` | esqueleto e peças presas nos ossos |
| `add_animation`, `delete_animation` | animação por quadros-chave |
| `render_view` | fotos de várias vistas, de um objeto só, numa pose da animação, com os ossos |
| `describe_scene` | hierarquia, medidas reais, e limites de cada peça numa pose |
| `export_glb` | arquivo pra Godot e Unity (personagem sai com uma malha e um esqueleto) |

## Testes

```sh
npm test            # sobe o app como o Claude Code sobe, monta espada e boneco, valida os .glb
npm run test:godot  # importa os .glb numa Godot de verdade (brew install --cask godot)
npm run test:app    # os mesmos testes contra o app empacotado (depois de npm run package)
```

`CREATORONAI_HEADLESS=1` roda sem janela. `CREATORONAI_CAPTURE=arquivo.png` grava um print da janela.
