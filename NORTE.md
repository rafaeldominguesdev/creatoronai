# NORTE — CreatorOnAI

## A promessa
CreatorOnAI deixa o Claude Code da pessoa fazer qualquer coisa em 3D sozinho, de forma 100% autônoma, e entregar o arquivo pronto pra jogar na Unity ou na Godot.

## Problema e público
- Problema: a IA não consegue modelar em 3D sozinha; as ferramentas existentes (Blender) foram feitas pra humano e exigem instalar coisa pesada.
- Pra quem: quem faz jogo na Unity ou na Godot e já usa o Claude Code.
- Visão de longo prazo: fazer qualquer coisa em 3D e exportar em qualquer formato.

## v1 obrigatório
- [x] Servidor MCP: o Claude Code liga o app com um comando e ganha ferramentas pra criar e editar objetos 3D (forma, cor, material)
- [x] Olho da IA + janela: o Claude renderiza imagens pra conferir e corrigir o modelo; uma janela mostra a modelagem ao vivo e a pessoa também pode mexer com o mouse (editor no estilo Blender: menu, lista da cena, propriedades, linha do tempo; arrastar as setas com o mouse testado pelo usuário em 21/12)
- [x] Personagem com esqueleto e animação (ex.: andar, atacar)
- [x] Exportar .glb que abre certo na Godot (proposta: glTF é o único formato que leva malha + animação e abre nas duas) (provado na Godot 4.8; Unity foi pra depois, porque o usuário usa a Godot)

## NÃO é (não-objetivos)
- Não tem login, nuvem nem assinatura: roda local no computador da pessoa
- Não depende do Blender nem de outro programa instalado: o app já vem com tudo
- Não tem IA própria dentro (proposta): quem pensa é o Claude Code da pessoa; o app é só a ferramenta
- Não é gerador "texto → modelo" de um clique: a IA modela passo a passo, como um artista

## Restrições
- Plataforma: Mac (Apple Silicon) e Windows 10/11 de 64 bits
- Conexão com a IA: servidor MCP
- Stack: TypeScript + three.js, janela em Electron (proposta: three.js já exporta .glb com esqueleto e animação, e você já usa Electron no Blackbox); o próprio app Electron é o servidor MCP
- Pasta: ~/Projetos/CreatorOnAI

## Pronto quando
- Num Mac limpo, a pessoa liga o CreatorOnAI no Claude Code, pede "faz uma espada low-poly pro meu jogo" e recebe um .glb que abre certo na Godot, sem ninguém ajudar o Claude
- O mesmo com "faz um personagem simples que anda": o .glb abre na Godot com o esqueleto e a animação de andar tocando

## Foco agora
- v1 fechado em 21/12
- As seis partes do rumo novo estão prontas (22/12): modificadores, otimização, modelagem fina, texturas, animação e formatos
- Próximo passo: usar num jogo de verdade na Godot e corrigir o que atrapalhar

## Estado
21/12: v1 quase fechado. 18 ferramentas MCP; `npm test`, `npm run test:godot` e `npm run test:app` passam. Uma sessão real do Claude Code (`claude -p`, só com as ferramentas do CreatorOnAI) fez sozinha uma espada (31s) e um personagem de 8 ossos com animação walk (1min52s); os dois abriram na Godot 4.8. Empacotado em release/CreatorOnAI.app (assinatura ad-hoc). Unity não está instalada. Janela virou editor completo (21/12). Depois (21/12): edição de malha (extrudar, esculpir, subdividir, relevo, alisar, simplificar), 12 texturas procedurais com relevo embutidas no .glb, biblioteca de 15 modelos prontos (inclui terreno e personagem com walk/idle), barra de menus, modos material/sólido/arame/raio-X, abas de propriedades e painéis redimensionáveis. 30 ferramentas MCP; `npm test` tem 6 suítes (30 passos de interface); .glb com textura, malha e biblioteca abrem na Godot. Fim de 21/12: modo de edição na janela (Tab, vértice/aresta/face com o mouse, E/I/Ctrl+B/Ctrl+R), materiais inteligentes (7 presets, curvatura + oclusão da malha, PBR), Ajustes (⌘,), paleta grafite + laranja #ff5b1f e logo C low-poly. 33 ferramentas; `npm test` tem 8 suítes (58 passos de interface) e passa no app empacotado; materiais.glb abre na Godot. Salvar e abrir projeto (.creator, cópia automática, recentes, duplo clique no Finder): 38 ferramentas, 9 suítes, 63 passos de interface. Noite de 21/12: material inteligente assado em imagem com a malha original (caixote de 34.608 pra 12 triângulos), centímetros em toda a janela, cópia automática por sessão. Teste real com 4 sessões do Claude Code: baú velho (falhou em 25 min antes das correções; depois, 7min15s), acampamento salvo em projeto (2min21s) e reaberto e mudado em outra sessão (1min16s); os .glb abrem na Godot. 10 suítes em paralelo (cerca de 30 s), 86 passos de interface.


22/12: as dez melhorias pedidas estão prontas: escolher várias peças, espalhar no cenário, luzes, espelhar, furar e recortar, trazer modelos de fora, versão leve com o desgaste pintado, personagem com pele que dobra e animações prontas, pintar com o mouse e tutorial de 1 minuto. 20 suítes, 157 passos de interface.
22/12, versão 1.1.0: as seis partes juntas. 36 suítes, incluindo uma que mistura as funções na mesma peça (`test/together.ts`), e os arquivos abrem na Godot.
23/12, versão 1.2.0: app mais leve (parado, escondido, desfazer e memória), pessoa leve, lista da cena curta pra IA, peças atravessadas, conferência do arquivo exportado e Ajustes na barra. 43 suítes.

## Decisões
- 2026-12-21 — projeto criado
- 2026-12-21 — animação entra no v1 — escolha do usuário, mesmo sabendo que é a parte mais difícil
- 2026-12-21 — app próprio em vez de Blender — pra pessoa não precisar instalar nada
- 2026-12-21 — o app Electron é o servidor MCP — uma cena só pra IA, janela e fotos
- 2026-12-21 — peças rígidas presas em ossos (peso 1), viram uma malha e um esqueleto só na exportação — mais fácil pra IA e é o padrão de personagem de jogo
- 2026-12-21 — janela vira editor no estilo Blender, bonito, onde a pessoa também modela na mão — pedido do usuário
- 2026-12-21 — a IA continua com 100% do controle: a janela só chama as mesmas ferramentas do MCP, nada é exclusivo da pessoa — pedido do usuário
- 2026-12-21 — linguagens: TypeScript (app, MCP, interface) + GLSL (desenho) agora; Rust→WebAssembly quando entrar geometria pesada (terreno grande, booleanas); fica no Electron em vez de Tauri porque a janela escondida das fotos da IA é o ponto fraco do Tauri no macOS — usuário pediu "melhores linguagens pro negócio"
- 2026-12-21 — setas laranja por IA (campo opcional agent) — pra pessoa ver quando e onde o Claude está mexendo
- 2026-12-21 — describe_scene dá medidas por pose — o Claude real reclamou que a foto de lado não mostra se o pé encosta no chão
- 2026-12-21 — edição de malha de verdade (puxar faces, esculpir, subdividir até 1,5 milhão de triângulos) — pedido do usuário ("puxar uma parte pra dentro ou pra fora, escolher o tamanho dos polígonos")
- 2026-12-21 — texturas procedurais desenhadas pelo app (sem imagem externa) e o .glb passou a ser montado na janela escondida, que sabe desenhar — pedido "textura tudo"
- 2026-12-21 — biblioteca de modelos prontos feita com as mesmas peças das ferramentas, pra IA e pessoa editarem depois — usuário escolheu na lista de "interface simples demais"

- 2026-12-21 — modo de edição na janela e materiais inteligentes no estilo Substance (curvatura e oclusão tiradas da malha) — pedido "ferramentas dos principais estúdios"
- 2026-12-21 — ferramentas grandes feitas por agentes em paralelo, eu integro — pedido do usuário
- 2026-12-21 — paleta grafite neutro + laranja internacional; logo = letra C de triângulos low-poly com uma faceta laranja — escolhas do usuário
- 2026-12-21 — tela de Ajustes com preferências salvas no app — pedido do usuário

- 2026-12-21 — projeto salvo em .creator (JSON com a cena de origem e as animações) + cópia automática pra recuperar — a cena sumia ao fechar o app
- 2026-12-21 — desgaste gravado em imagem, não na malha — caixote com 30 mil triângulos é pesado demais pra jogo
- 2026-12-21 — v1 fechado só com a Godot; testar na Unity fica pra depois — o usuário usa a Godot
- 2026-12-21 — forma loft (pele por cima de cortes) pra modelagem orgânica — usuário pediu dragões realistas e as formas básicas não davam conta
- 2026-12-21 — modo foco: só o elemento na tela, giro de 360° e setas pra subir e descer — pedido do usuário
- 2026-12-22 — Otimizar: tira as faces que ninguém vê onde as peças se encontram; exportação leve também junta peças de mesmo material — pedido do usuário
- 2026-12-22 — Selecionar tudo e barra com palavras na área 3D: funções têm que ser fáceis de entender por quem nunca usou — pedido do usuário
- 2026-12-22 — pele que dobra com pesos calculados na hora (não ficam salvos): mudar a malha ou o osso refaz sozinho; peças rígidas continuam iguais
- 2026-12-22 — animações prontas guiadas pelo pé no chão, pra qualquer humanoide, e uma Pessoa de corpo inteiro na biblioteca — pedido de melhorar os personagens
- 2026-12-22 — furar e juntar com a biblioteca manifold-3d (Apache 2.0), que garante malha fechada
- 2026-12-22 — pintura guardada como traços na peça, transformada em imagem na hora: a malha não muda e dá pra desfazer
- 2026-12-22 — tutorial em que cada passo só avança quando a pessoa faz de verdade; aparece uma vez, com a cena vazia
- 2026-12-22 — repositório público, licença MIT, autoria no NOTICE.md — pedido do usuário
- 2026-12-22 — rumo: o poder do Blender pra fazer jogo, leve e focado na IA; o que é de cinema e edição de vídeo fica fora (proposta aceita) — pedido do usuário
- 2026-12-22 — todo formato sai do .glb pronto: o que vale pra ele vale pra todos
- 2026-12-22 — erro interno vai pro erros.log, nunca pra uma janela de erro na tela — pedido do usuário
- 2026-12-23 — versão pro Windows, com o mesmo código; lá a espera leve abre o app ao lado e serve de ponte, porque o Electron não lê a entrada padrão no Windows — pedido do usuário

## Depois (backlog fora do v1)
- Material inteligente em várias peças de uma vez, com variação entre elas
- Aviso de peças atravessadas, foto de perto com o entorno (faltas apontadas no teste real)
- Testar os .glb na Unity (com o pacote glTFast)
- Testar os outros formatos na Unity, Unreal, Maya e iPhone
- Linux
- Diminuir o app (257 MB, quase tudo é o Chromium do Electron)
