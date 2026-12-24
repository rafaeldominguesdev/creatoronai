# Como contribuir

Issues e pull requests são bem-vindos, em português ou inglês. *(Issues and pull requests are welcome in Portuguese or English.)*

## Preparar o projeto

Precisa de um Mac com Apple Silicon ou um PC com Windows, e Node.js 22 ou mais novo. No Windows, três conjuntos de teste que usam programas do Mac ficam de fora.

```sh
npm install
npm run dev    # compila e abre o app
npm test       # todos os testes
```

Pra rodar um conjunto só: `npm run build && npx tsx test/mesh.ts`.

## Regras do projeto

1. **A IA tem 100% do controle.** Nada pode existir só na janela. Toda ação nova é registrada em `src/tools.ts`, e a janela chama essa mesma ferramenta.
2. **Nada de instalar outro programa.** O app não depende do Blender, de conta nem de servidor.
3. **Fácil pra quem nunca mexeu com 3D.** Botão com nome escrito e uma frase curta dizendo o que fazer. Sem emoji; os ícones são SVG de traço em `src/viewer/icons.ts`.
4. **O `.glb` tem que abrir na Godot** e passar no validador oficial do glTF.

A ideia e as decisões estão no [NORTE.md](NORTE.md). Se a sua mudança for grande, abra uma issue antes pra combinar.

## Enviar

- Um commit por funcionalidade, com mensagem em português no presente: "Adiciona a forma loft".
- Mudou o comportamento, tem teste em `test/`. Conjunto novo entra na lista de `test/run.mjs`.
- Mexeu na janela, mande um print no pull request.
