# Histórico de mudanças

Segue o [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/) e o [Versionamento Semântico](https://semver.org/lang/pt-BR/).

## [Não lançado]

### Windows
- Versão pra Windows 10 e 11 (64 bits), com instalador que não pede senha de administrador, atalho no menu Iniciar e duplo clique nos projetos `.creator`.
- Os atalhos aparecem com os nomes do teclado do Windows (Ctrl, Shift, Del).

### Janela
- Em janela estreita, a barra de cima não empurra mais o painel da direita pra fora da tela.

## [1.2.0] - 2026-12-23

Mesma qualidade na tela, gastando muito menos do computador.

### Mais leve
- **Sem usar, 14 MB:** cada sessão do Claude Code deixa só um processo pequeno esperando; o app inteiro só acorda quando alguém pede algo em 3D.
- **Janela parada não trabalha:** quando nada muda, ou quando ela está escondida, para de desenhar.
- **Florestas com dez vezes menos desenhos:** peças iguais saem juntas. A memória de vídeo não cresce mais com o uso.
- **Desfazer guarda só o que mudou**, e a janela recebe só a peça alterada. Salvar, a cópia automática e tirar faces escondidas quase não travam mais o app.
- **Pessoa mais leve:** 8 mil triângulos no normal e 3,5 mil no modo celular (antes, 16 mil). `set_person_detail` troca depois de pronta, e pessoas também ganham versões de longe.

### Pra IA
- `describe_scene` resume a cena; o detalhe vem só quando pedido. As respostas e as descrições das ferramentas ficaram mais curtas.
- `check_fit`: avisa onde uma peça atravessa a outra e como consertar. `allow_fit` marca o que é de propósito.
- `check_file` e a exportação: o app abre de novo o arquivo gravado e diz se ele saiu certo.

### Janela
- Botão **Ajustes** na barra de cima, com seções novas: **Exportar** e **Projetos**.
- Botão **Atravessadas?**, que mostra e conserta peças que se atravessam.
- **Qualidade** nos Ajustes: Economia, Automática e Alta.

### Mudou
- Animações que se repetem são exportadas com o final `-loop` (como `walk-loop`), pra Godot repetir sozinha.

### Corrigido
- O fim das animações não é mais cortado na exportação.
- Vão na lâmina da espada e personagem flutuando 5 cm, na biblioteca.
- Salvar logo depois de duplicar gravava a cópia no lugar errado.
- A peça recém-criada às vezes não ficava selecionada.

## [1.1.0] - 2026-12-22

O que o Blender tem e serve pra fazer jogo, leve e operável pela IA.

### Modelar
- **Modificadores**, em lista e sem estragar a malha original: espelhar, repetir em fila ou em roda, arredondar quinas, engrossar, subdividir, entortar, torcer, afinar e simplificar.
- **Modelagem fina:** faca, deslizar, ligar, dissolver, ponte e puxar macio no modo de edição.
- **Curvas** por pontos (cabo, trilho, chifre) com objetos em fila, **texto 3D** com acentos e **escultura** com pincel.

### Otimização
- "O que está pesado?": nota pra celular e PC, com conserto num clique.
- Versões de longe (LOD) e colisão que chegam prontas na Godot.
- A colisão de um personagem mede o corpo, sem os braços abertos.
- Imagens comprimidas (WebP), peças iguais dividindo a mesma malha e janela que só redesenha quando algo muda.

### Texturas
- Imagem própria (cor, relevo, aspereza, metal e brilho) e adesivos.
- Abrir a peça no plano (UV), com costuras, xadrez e medidas.
- Passar o detalhe de um modelo pesado pra uma versão leve e escolher o tamanho das imagens, de 256 a 4096.

### Animação
- Arrastar mãos, pés e olhar, e o corpo acompanha.
- Editar quadros na linha do tempo; expressões de rosto; mais 6 animações prontas, 14 no total.
- Personagem de fora entra com esqueleto, pele, expressões e movimentos.

### Formatos
- Exportar também em `.gltf`, `.fbx`, `.obj`, `.stl`, `.ply` e `.usdz`.
- Importar também `.fbx`, `.dae`, `.stl` e `.ply`.

### Corrigido
- Um erro interno vai pro arquivo `erros.log`, em vez de abrir uma janela de erro.

## [1.0.0] - 2026-12-22

Primeira versão pública.

### Modelar
- Formas básicas, contorno com espessura, torno e `loft` pra formas orgânicas.
- Modo de edição com vértice, aresta e face: extrudar, inserir, chanfro, corte em loop e mais.
- Furar, juntar e recortar uma peça com outra; espelhar; escolher várias peças.
- Biblioteca com 16 modelos editáveis e o espalhar pelo terreno.
- Importar `.glb`, `.gltf` e `.obj`.

### Aparência
- 12 texturas geradas pelo app e 7 materiais inteligentes, gravados em imagem.
- Pintura com o mouse e luzes de ponto, foco e sol.

### Personagens
- Pessoa com rosto, mãos e roupa, esqueleto e pele que dobra.
- 8 animações prontas e animação por quadros-chave.

### App
- Servidor MCP pro Claude Code, com uma seta na tela pra cada IA.
- Projetos `.creator`, recuperação da última cena, desfazer e refazer.
- Exportação `.glb`, com opção leve que junta peças e tira faces escondidas.
- Modo foco em 360°, Ajustes e tutorial de 1 minuto.

[1.1.0]: https://github.com/rafaeldominguesdev/creatoronai/releases/tag/v1.1.0
[1.0.0]: https://github.com/rafaeldominguesdev/creatoronai/releases/tag/v1.0.0
