<p align="center">
  <img src="resources/icon.png" width="112" alt="Ícone do Worktree Board">
</p>

<h1 align="center">Worktree Board</h1>

<p align="center">
  Um quadro estilo Trello para quem trabalha com <b>vários repositórios e git worktrees</b>.<br>
  Cada card é um arquivo Markdown; o app junta esse arquivo com o estado real do git.
</p>

<p align="center">
  Electron · React · TypeScript · Linux, macOS e Windows
</p>

![Board com as cinco raias](docs/screenshots/board.png)

## Por quê

Quando uma tarefa passa por vários repositórios, cada um com branches para `development` e `main` e um worktree para cada uma, fica difícil responder rápido:

- o que já foi feito e como;
- o que falta (aquele SQL de produção, aquele PR para main);
- em que ambiente cada coisa já está;
- quais worktrees estão abertos sem dono.

O Worktree Board mostra tudo isso num lugar só, por workspace.

## Como funciona

- **Workspace**: um grupo de repositórios mais uma pasta de tasks.
- **Task**: um arquivo `<pasta de tasks>/<KEY>.md` com frontmatter YAML. Pode ser escrito à mão ou por um agente como o Claude Code.
- **Raias**: A fazer → Desenvolvimento → Feito no worktree → Testado → Development → Produção. A raia é o campo `lane` do arquivo. Arrastar o card troca só esse campo, e o resto do arquivo fica intacto byte a byte.
- **Git como informação**: para cada branch da task, o app mostra se ela existe, se tem worktree, se o worktree está sujo, quantos commits estão à frente e se já está em `origin/<alvo>`. O git nunca move o card sozinho.
- **Aviso de divergência**: quando a raia e o git discordam. Exemplo: o card está em Produção, mas a branch `main` da task não está em `origin/main`.
- **Squash merge**: o grafo do git não mostra squash, então o app pergunta ao `gh` (`gh pr list --head <branch> --state merged`). Sem o `gh`, o estado aparece como não confirmado (`?`).

### Detalhe do card

Clique no card para ver as branches, o estado git de cada uma, as pendências (que dá para marcar como feitas) e o texto da task em Markdown.

![Detalhe de uma task](docs/screenshots/detail.png)

### Filtros e triagem

Busca por key e título, filtro por repositório, por tipo e "só com pendência" (por ambiente). Embaixo do board ficam os arquivos de task com erro de validação e os **worktrees sem task**, para triagem.

![Filtro de pendências](docs/screenshots/filter-pending.png)

### Workspaces

![Tela de workspaces](docs/screenshots/workspaces.png)

> Os prints usam dados fictícios (empresa "Acme", repositórios `web-app` e `api-server`).

## Arquivo de task

```markdown
---
key: ACME-114                       # obrigatório
title: Exportar relatório de vendas em CSV   # obrigatório
lane: development                   # todo | doing | done | tested | development | production
type: mixed                         # code | db | mixed
branches:
  - repo: web-app                   # nome do repositório no workspace
    branch: feat/114-csv-export-dev
    target: development             # alvo do merge: development ou main
  - repo: web-app
    branch: feat/114-csv-export-main
    target: main
pending:
  - text: Aplicar a migration 0042 no banco de produção
    env: production                 # development | production | none
    done: false
---

## Problema
## Solução
## Como foi feito
## O que falta
```

Modelo completo em [`docs/TASK-TEMPLATE.md`](docs/TASK-TEMPLATE.md). Um arquivo com frontmatter inválido não some: vira um card de erro com a mensagem de validação.

## Segurança

- O app **nunca escreve em repositório**. No git, só roda comandos de leitura e `git fetch`, sempre via `execFile` com lista de argumentos (sem shell).
- Nos arquivos de task, só grava dois campos: `lane` e `pending[].done`.
- O renderer não tem acesso ao Node (`contextIsolation`, `sandbox`, IPC tipado pelo preload), e só pode gravar em `.md` dentro de uma pasta de tasks cadastrada.
- HTML dentro do Markdown aparece como texto; links abrem no navegador do sistema.

## Rodando

Requer Node 22+ e `git` no PATH. O `gh` é opcional (para detectar squash merge).

```bash
npm install
npm run dev     # abre o app em modo desenvolvimento
npm test        # testes (Vitest)
npm run dist    # gera o instalador do sistema atual em dist/
```

Os instaladores de Linux (AppImage), macOS (dmg) e Windows (nsis) saem pelo workflow [`.github/workflows/build.yml`](.github/workflows/build.yml), disparado por tag `v*` ou manualmente. Os builds não são assinados.

A configuração dos workspaces fica em `workspaces.json`, no diretório de dados do app (Linux: `~/.config/worktree-board/`).

## Estrutura

```
src/
├── main/       processo principal: config, tasks (parse e escrita), git, board (função pura)
├── preload/    ponte IPC tipada
├── renderer/   React: board, detalhe, workspaces
└── shared/     tipos compartilhados
```

`board.ts` é uma função pura (`buildBoard(tasks, gitState)`) e é o módulo mais testado. Os testes de `git.ts` rodam contra um repositório temporário com worktree, merge normal e squash.
