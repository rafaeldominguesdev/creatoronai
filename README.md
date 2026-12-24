<div align="center">

<sub>3D · JOGOS · INTELIGÊNCIA ARTIFICIAL</sub>

# CreatorOnAI

**Um modelador 3D que o Claude Code usa sozinho, do começo ao fim.**

**Português** · [English](README.en.md)

[![Testes](https://github.com/rafaeldominguesdev/creatoronai/actions/workflows/testes.yml/badge.svg)](https://github.com/rafaeldominguesdev/creatoronai/actions/workflows/testes.yml) [![Versão](https://img.shields.io/github/v/release/rafaeldominguesdev/creatoronai?label=vers%C3%A3o&color=ff5b1f)](https://github.com/rafaeldominguesdev/creatoronai/releases/latest) [![Licença MIT](https://img.shields.io/badge/licen%C3%A7a-MIT-3a3a40)](LICENSE)

Você pede "faz uma espada low-poly pro meu jogo". O Claude monta as peças, tira fotos pra conferir, corrige o que ficou errado e entrega um `.glb` que abre na Godot e na Unity. Enquanto isso, uma janela no estilo do Blender mostra tudo ao vivo, e você também pode modelar junto, na mão.

**Electron** &nbsp; · &nbsp; **three.js** &nbsp; · &nbsp; **TypeScript** &nbsp; · &nbsp; **MCP** &nbsp; · &nbsp; **glTF / .glb** &nbsp; · &nbsp; **macOS e Windows**

[O projeto](#sobre-o-projeto) · [Exemplo](#exemplo-espada-de-gelo) · [Como executar](#como-executar) · [Ferramentas](#ferramentas-que-o-claude-ganha) · [Atalhos](#atalhos) · [Testes](#testes)

<img src="imagens/editor-espada.png" alt="Janela do CreatorOnAI com a espada de gelo aberta: guarda com duas cabeças de dragão, lâmina com runas, lista da cena e propriedades ao lado" width="100%">

<sub>Espada de gelo modelada pelo Claude dentro do app, em dezembro de 2026.</sub>

</div>

## Sobre o projeto

O **CreatorOnAI** é a mão e o olho da IA no 3D. Ele roda como servidor MCP: o Claude Code liga o app com um comando e ganha ferramentas pra criar formas, editar a malha, pôr texturas, montar esqueletos, animar, tirar fotos da cena e exportar.

A IA tem 100% do controle. A janela não tem nenhum botão exclusivo da pessoa: tudo que você faz com o mouse passa pelas mesmas ferramentas que o Claude usa. Por isso dá pra trabalhar junto na mesma cena, e cada IA aparece com a sua seta laranja mostrando onde está mexendo.

O app não depende do Blender nem de outro programa instalado. Não tem login, nuvem nem assinatura: roda no seu computador.

## Exemplo: espada de gelo

O pedido foi "faz uma espada de gelo, com detalhes 3D no estilo Game of Thrones", e depois "dragões mais realistas nas laterais, em alta qualidade". O desenho é original e tudo foi feito com as ferramentas do app, sem modelo pronto.

<table>
  <tr>
    <td width="34%" rowspan="2"><img src="imagens/espada-inteira.png" alt="Espada de gelo inteira, de frente: lâmina de aço dentro do gelo, runas acesas, dragões na guarda e cristal na ponta do cabo" width="100%"></td>
    <td width="66%"><img src="imagens/espada-guarda.png" alt="Guarda da espada com duas cabeças de dragão, cristais, pingentes de gelo e uma joia azul no centro" width="100%"></td>
  </tr>
  <tr>
    <td width="66%"><img src="imagens/espada-dragao.png" alt="Cabeça de dragão de perto: escamas em relevo, olho de réptil, chifres com anéis, dentes e crista" width="100%"></td>
  </tr>
</table>

| Versão | Triângulos | Malhas | Arquivo |
| :--- | ---: | ---: | :--- |
| Completa | 225.564 | 278 | [espada-de-gelo.glb](exemplos/espada-de-gelo.glb) (11 MB) |
| Leve, pro jogo | 31.807 | 17 | [espada-de-gelo-leve.glb](exemplos/espada-de-gelo-leve.glb) (0,8 MB) |
| Leve, pra editar no app | 31.807 | | [espada-de-gelo-leve.creator](exemplos/espada-de-gelo-leve.creator) (5,4 MB) |

<div align="center">

<img src="imagens/ponte.png" alt="Ponte de madeira sobre um riacho, com guarda-corpo em curva, placa e uma pessoa acenando" width="70%">

<sub>Outro pedido, feito sozinho em 2 minutos com a versão 1.1: "uma ponte de madeira de vila sobre um riacho, leve pra celular". Saiu com 7.588 triângulos, colisão e animação.</sub>

</div>

## O que ele faz

| Recurso | O que você encontra |
| :--- | :--- |
| **Formas** | Caixa, esfera, cilindro, cone, rosca, cápsula, plano, contorno 2D com espessura, peça torneada, curva por pontos (cabo, trilho, chifre) e texto 3D com acentos. |
| **Modificadores** | Como os do Blender, em lista e sem estragar a malha original: espelhar, repetir em fila ou em roda, arredondar quinas, engrossar, subdividir, entortar, torcer, afinar e simplificar. |
| **Otimização pro jogo** | "O que está pesado?" dá nota pra celular e PC e conserta num clique. Versões de longe (LOD) e colisão já chegam prontas na Godot. |
| **Modo de edição** | Tab na janela, como no Blender: selecionar vértice, aresta e face com o mouse (ou por número, pela IA), extrudar (E), inserir (I), chanfro (Ctrl+B), corte em loop (Ctrl+R), faca (K), espelhar, juntar, preencher e mais. |
| **Malha da peça inteira** | Esculpir com pincel como argila, puxar faces, subdividir até 1,5 milhão de triângulos, relevo de pedra, alisar e simplificar. |
| **Texturas** | 12 texturas geradas pelo próprio app (madeira, tábuas, pedra, tijolo, metal, grama, terra, areia, tecido, azulejo e outras), com relevo, que vão junto no `.glb`. |
| **Suas imagens** | Imagem própria em cor, relevo, aspereza, metal ou brilho; adesivos; peça aberta no plano (UV) com costuras; e o detalhe de um modelo pesado passado pra uma versão leve. |
| **Materiais inteligentes** | Como no Substance: o app tira da malha as quinas e os cantos (curvatura e oclusão) e põe desgaste nas quinas, sujeira nos cantos e musgo ou poeira em cima. 7 prontos: metal pintado, ferro enferrujado, madeira velha, pedra com musgo, ouro sujo, plástico riscado e tecido sujo, com rugosidade e metal certos no `.glb`. |
| **Biblioteca** | 16 modelos prontos e editáveis: árvore, pinheiro, arbusto, pedra, cogumelo, terreno, casa, cerca, tocha, caixote, barril, baú, espada, escudo, boneco simples e pessoa (corpo inteiro com rosto, mãos e roupa; você escolhe altura, corpo e cores). |
| **Pintar com o mouse** | Pincel com cor, tamanho, borda macia e apagar tinta, por cima da cor, da textura ou do desgaste, sem aumentar os triângulos |
| **Tutorial** | 1 minuto, na primeira vez: colocar, girar, mover, pintar e desfazer fazendo de verdade |
| **Esqueleto e animação** | Ossos, pele que dobra no cotovelo e no joelho, peças duras presas num osso, quadros editados na linha do tempo, mãos e pés que seguem um alvo, expressões de rosto e 14 animações prontas (parado, andar, correr, pular, atacar, tomar dano, cair, acenar, agachado, rolar, nadar, sentado, mirar e defender) pra qualquer personagem com braços e pernas. O personagem sai com uma malha e um esqueleto só. |
| **Formatos** | Exporta `.glb`, `.gltf`, `.fbx`, `.obj`, `.stl`, `.ply` e `.usdz`; importa `.glb`, `.gltf`, `.fbx`, `.obj`, `.dae`, `.stl` e `.ply`. |
| **Olho da IA** | Fotos de várias vistas, de uma peça só ou numa pose da animação, e medidas reais de cada peça em cada pose. |
| **Janela** | Menus, lista da cena, propriedades em abas, linha do tempo, modos material, sólido, arame e raio-X, painéis redimensionáveis e Ajustes (⌘,): cor de destaque, unidade, encaixe, qualidade, câmera e setas da IA. |

### Um olhar pelo app

<table>
  <tr>
    <td width="50%"><img src="imagens/editor-cena.png" alt="Janela com uma clareira na floresta: árvores espalhadas, personagem, tocha acesa e parede com porta e janela furadas" width="100%"></td>
    <td width="50%"><img src="imagens/editor-pessoa.png" alt="Personagem correndo na linha do tempo, com a aba Esqueleto e as animações prontas" width="100%"></td>
  </tr>
  <tr>
    <td align="center"><strong>Cenário com árvores espalhadas, luz e parede furada</strong></td>
    <td align="center"><strong>Personagem com pele que dobra e animações prontas</strong></td>
  </tr>
  <tr>
    <td width="50%"><img src="imagens/duas-ias.png" alt="Duas IAs montando uma espada e um escudo, cada uma com a sua seta laranja e o nome" width="100%"></td>
    <td width="50%"><img src="imagens/texturas.png" alt="Doze peças com as texturas geradas pelo app: madeira, tábuas, pedra, tijolo, metal, grama, terra, areia, tecido, azulejo e xadrez" width="100%"></td>
  </tr>
  <tr>
    <td align="center"><strong>Duas IAs na mesma cena</strong></td>
    <td align="center"><strong>Texturas geradas pelo app</strong></td>
  </tr>
  <tr>
    <td width="50%"><img src="imagens/biblioteca.png" alt="Os modelos prontos da biblioteca lado a lado: árvores, casa, cerca, baú, barril, espada, escudo e personagens" width="100%"></td>
    <td width="50%"><img src="imagens/editor-pintar.png" alt="Escudo azul de metal gasto com um anel amarelo e uma estrela branca pintados com o pincel do app" width="100%"></td>
  </tr>
  <tr>
    <td align="center"><strong>Biblioteca de modelos prontos</strong></td>
    <td align="center"><strong>Pintar com o mouse</strong></td>
  </tr>
</table>

## Como executar

Precisa do **Claude Code** e de um **Mac com Apple Silicon** ou um PC com **Windows 10 ou 11** (64 bits). Pra gerar do código, também do **Node.js 22 ou mais novo**.

### Baixar pronto no Mac

1. Baixe o `.zip` da [última versão](https://github.com/rafaeldominguesdev/creatoronai/releases/latest), abra e arraste o **CreatorOnAI** pra pasta Aplicativos.
2. Abra o app. Ele não tem assinatura paga da Apple, então o macOS bloqueia na primeira vez: vá em **Ajustes do Sistema > Privacidade e Segurança** e clique em **Abrir Mesmo Assim**.
3. Ligue no Claude Code:
   ```sh
   claude mcp add creatoronai --scope user -- /Applications/CreatorOnAI.app/Contents/MacOS/CreatorOnAI
   ```
4. Numa sessão nova do Claude Code, peça um modelo. A janela abre quando ele começa a modelar.

### Baixar pronto no Windows

1. Baixe o `.exe` da [última versão](https://github.com/rafaeldominguesdev/creatoronai/releases/latest) e abra. Ele não tem assinatura paga, então o Windows avisa na primeira vez: clique em **Mais informações** e em **Executar assim mesmo**. Não precisa de senha de administrador.
2. Abra o **CreatorOnAI**, clique em **Sem IA**, no canto de cima, e em **Copiar comando**. Cole no terminal. É este, com o caminho do seu computador:
   ```powershell
   claude mcp add creatoronai -e ELECTRON_RUN_AS_NODE=1 -s user "C:\Users\VOCE\AppData\Local\Programs\CreatorOnAI\CreatorOnAI.exe" "C:\Users\VOCE\AppData\Local\Programs\CreatorOnAI\resources\app.asar\dist\espera.cjs"
   ```
3. Numa sessão nova do Claude Code, peça um modelo. A janela abre quando ele começa a modelar.

### Gerar do código

1. Clone o repositório e instale as dependências:
   ```sh
   npm install
   ```
2. Gere o app:
   ```sh
   npm run package
   ```
   Ele fica em `release/CreatorOnAI-darwin-arm64/CreatorOnAI.app`. Pode arrastar pra pasta Aplicativos. Pro Windows, é `npm run package:win`, que roda no Mac ou no Windows; o instalador precisa do [NSIS](https://nsis.sourceforge.io) (`brew install makensis`).
3. Ligue no Claude Code:
   ```sh
   claude mcp add creatoronai -- "$PWD/release/CreatorOnAI-darwin-arm64/CreatorOnAI.app/Contents/MacOS/CreatorOnAI"
   ```
4. Abra o Claude Code e peça um modelo. A janela abre quando ele começa a modelar.

Dentro da pasta do projeto, o `.mcp.json` já liga a versão de desenvolvimento (rode `npm run build` antes). Aberto pelo Finder, o app mostra o comando de ligar no Claude Code no botão do canto de cima.

## Ferramentas que o Claude ganha

| Ferramenta | Pra quê |
| :--- | :--- |
| `add_shape`, `update_shape` | Criar formas e mudar as medidas delas; `loft` faz pele orgânica por cima de vários cortes, pra cabeça, pescoço ou membro (`from` e `to` ligam dois pontos, pra corda, cano ou viga) |
| `add_prefab` | Modelos prontos da biblioteca |
| `scatter` | Espalhar: distribui árvores, pedras ou cópias de qualquer objeto em cima do relevo, sem atravessar nada, e troca por outra combinação |
| `add_light`, `update_light`, `set_ambient` | Luzes de verdade (ponto, foco e sol) que chegam na Godot, e a noite pra ver o efeito na janela e nas fotos |
| `import_model` | Trazer um modelo de fora, com imagens, esqueleto, expressões e animação |
| `get_mesh`, `edit_mesh` | Modo de edição: ler a malha numerada e mover, girar, escalar, extrudar, inserir, chanfrar, corte em loop, subdividir, apagar, juntar, preencher, virar e espelhar |
| `set_modifiers`, `apply_modifiers` | Ligar, mudar, desligar e aplicar modificadores |
| `sculpt_strokes`, `repeat_on_curve` | Esculpir com pincel e repetir objetos ao longo de uma curva |
| `extrude_faces`, `deform_mesh`, `subdivide`, `add_detail`, `smooth_mesh`, `simplify_mesh` | Editar a malha da peça inteira |
| `transform_objects`, `duplicate_objects`, `group_objects`, `paint_objects`, `delete_objects` | Mexer em várias peças, ou na cena inteira, de uma vez |
| `paint_strokes`, `clear_paint` | Pintar por cima da peça como um pincel: listra, rosto, mancha, símbolo |
| `combine` | Furar, juntar numa malha só e ficar com a parte em comum: porta e janela na parede, cano oco, encaixe |
| `mirror` | Espelhar: cópia do outro lado (braço esquerdo vira direito, com ossos e nomes trocados) ou peça igual dos dois lados |
| `remove_hidden_faces` | Otimizar: tira os polígonos que não aparecem, onde as peças se encontram |
| `set_texture`, `set_smart_material` | Texturas geradas pelo app e materiais inteligentes, gravados em imagem sem aumentar a malha |
| `set_image`, `add_decal`, `unwrap_uv`, `check_textures`, `bake_detail`, `set_texture_size` | Imagem própria, adesivo, abrir no plano, medir e passar o detalhe da peça pesada pra leve |
| `check_weight`, `set_lod`, `set_collision` | Raio-x de peso, versões de longe e forma de colisão |
| `add_group`, `update_object`, `duplicate_object`, `delete_object`, `clear_scene` | Montar e organizar a cena: brilho e transparência, repetir em fila ou em roda, apoiar em cima de outra peça |
| `add_bone`, `bind_skin`, `bind_to_bone`, `unbind` | Esqueleto: `bind_skin` prende a pele que dobra, `bind_to_bone` prende peça dura num osso só |
| `add_ready_animation`, `add_animation`, `delete_animation` | Animações prontas ou quadro a quadro |
| `get_rig`, `pose_ik`, `get_animation`, `edit_animation`, `shape_key` | Mão e pé que seguem um alvo, editar movimento e expressões |
| `set_person_detail` | Pessoa leve pra celular, normal ou alta |
| `render_view`, `describe_scene` | Fotos e um resumo da cena com medidas, pra IA conferir o que fez |
| `check_fit`, `allow_fit` | Peças que se atravessam, e marcar as que são de propósito |
| `check_file` | Abre de novo o arquivo exportado e diz se saiu certo |
| `undo`, `redo`, `get_selection`, `select_object` | Histórico e o que a pessoa selecionou na janela |
| `save_project`, `open_project`, `new_project`, `get_project`, `recover_last_scene` | Salvar e abrir o projeto (.creator) e recuperar a cena se o app fechou sem salvar |
| `export_glb`, `export_model` | Arquivo pra Godot e Unity, ou qualquer um dos outros formatos: a cena inteira, só alguns objetos ou um arquivo por objeto |

Toda ferramenta aceita um campo opcional `agent` com o nome da IA. Cada nome ganha a sua seta na janela.

## Atalhos

| Ação | Tecla |
| :--- | :--- |
| Adicionar forma | **Shift+A** |
| Mover, girar, escalar | **G**, **R**, **S** |
| Duplicar, apagar | **Shift+D**, **X** |
| Selecionar tudo | **A** ou **⌘A** |
| Escolher várias | **Shift** + clique, ou **Shift** + arrastar |
| Juntar num grupo | **⌘G** |
| Enquadrar a seleção | **F** |
| Modo foco: só o elemento na tela, em 360° | **/** (setas giram, sobem e descem; **espaço** gira sozinho; **Esc** sai) |
| Vistas de frente, lado, topo e diagonal | **1**, **3**, **7**, **0** |
| Trocar o modo de visualização | **Z** |
| Modo de edição; vértice, aresta, face | **Tab**; **1**, **2**, **3** |
| Extrudar, inserir, chanfrar, corte em loop | **E**, **I**, **Ctrl+B**, **Ctrl+R** |
| Novo, abrir, salvar, salvar como | **⌘N**, **⌘O**, **⌘S**, **⇧⌘S** |
| Ajustes | **⌘,** |
| Mostrar os ossos | **B** |
| Tocar a animação | **Espaço** |
| Desfazer, refazer | **Cmd+Z**, **Shift+Cmd+Z** |
| Exportar `.glb` | **Cmd+E** |
| Trazer modelo | **Cmd+I** ou arrastar o arquivo pra janela |

## Testes

```sh
npm test            # sobe o app como o Claude Code sobe e testa cada ferramenta, a janela e os .glb
npm run test:godot  # importa os .glb numa Godot de verdade (brew install --cask godot)
npm run test:app    # os mesmos testes contra o app empacotado (depois de npm run package)
```

Os `.glb` passam pelo validador oficial do glTF. `CREATORONAI_HEADLESS=1` roda sem janela e `CREATORONAI_CAPTURE=arquivo.png` grava um print da janela.

## Estrutura do código

| Pasta ou arquivo | O que tem |
| :--- | :--- |
| `src/main.ts` | Processo principal do Electron. É o próprio servidor MCP e abre as janelas. |
| `src/espera.ts`, `build/lancador.c` | A espera leve: 14 MB por sessão até alguém pedir algo em 3D. |
| `src/tools.ts` | Registro único das ferramentas, usado pela IA e pela janela. |
| `src/scene.ts` | A cena: formas, grupos, ossos, animações, histórico e exportação. |
| `src/topology.ts` | Modo de edição: vértices, arestas, faces e as operações. |
| `src/meshops.ts` | Edição da peça inteira: extrudar, esculpir, subdividir, relevo. |
| `src/boolean.ts` | Furar, juntar e parte em comum (biblioteca manifold-3d, Apache 2.0). |
| `src/modifiers.ts` | Modificadores e o encaixe deles na cena. |
| `src/sculpt.ts`, `src/curve.ts`, `src/text3d.ts` | Escultura, curvas e texto 3D. |
| `src/lod.ts`, `src/collision.ts`, `src/weight.ts` | Versões de longe, colisão e raio-x de peso. |
| `src/uv.ts`, `src/images.ts`, `src/detail.ts` | Abrir no plano, imagens e detalhe passado pra leve. |
| `src/shapes.ts`, `src/animedit.ts` | Expressões e edição de movimento. |
| `src/viewer/formats/` | Os outros formatos de arquivo. |
| `src/history.ts`, `src/changes.ts` | Desfazer e janela só com o que mudou. |
| `src/mirror.ts` | Espelhar peça, grupo e membro com ossos, sem escala negativa. |
| `src/prefabs.ts` | Receitas da biblioteca de modelos prontos. |
| `src/scatter.ts` | Espalhar modelos em cima de uma superfície. |
| `src/lights.ts` | Luzes da cena e claridade do ambiente. |
| `src/viewer/` | A janela: editor, texturas, fotos da IA e ícones. |
| `test/` | Testes de ponta a ponta, da interface e de importação na Godot. |

## Estado

Funciona no Mac. Uma sessão real do Claude Code fez sozinha uma espada e um personagem andando, e os dois abriram na Godot. Ainda falta testar os arquivos na Unity. A ideia original e as decisões ficam no [NORTE.md](NORTE.md).

## Contribuir

Veja o [guia de contribuição](CONTRIBUTING.md) e o [histórico de mudanças](CHANGELOG.md). Erros e ideias vão nas [issues](https://github.com/rafaeldominguesdev/creatoronai/issues).

## Autoria e licença

Projeto original de **[Rafael Domingues](https://github.com/rafaeldominguesdev)**. Se você copiar ou modificar, mantenha o aviso de autoria e use outro nome e outra logo; veja o [NOTICE.md](NOTICE.md).

[MIT](LICENSE): pode usar, modificar e distribuir, mantendo o aviso de autoria. As letras do texto 3D são uma versão convertida da Liberation Sans, com a [SIL OFL 1.1](static/fontes/LICENCA-LETRAS.txt).
