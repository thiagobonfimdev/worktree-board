<p align="center">
  <img src="resources/icon.png" width="112" alt="Ícone do Worktree Board">
</p>

<h1 align="center">Worktree Board</h1>

<p align="center">
  Um quadro estilo Trello para quem trabalha com <b>vários repositórios e git worktrees</b>.<br>
  Cada card é um arquivo Markdown; o site junta esse arquivo com o estado real do git<br>
  e compartilha o board com quem você convidar.
</p>

<p align="center">
  Web · React · TypeScript · Firebase (Auth + Firestore + Hosting)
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

- **Workspace**: um grupo de repositórios mais uma pasta de tasks, ligado a uma pasta do seu computador.
- **Leitura local pelo navegador**: o dono do workspace escolhe a pasta no Chrome ou Edge (File System Access API). O site lê os arquivos de task e o `.git` dos repositórios direto do disco, monta o board e publica no Firestore. Com **Permitir em todas as visitas**, o Chrome não pergunta de novo.
- **Convites**: o dono cadastra e-mails como **Leitor** (só vê) ou **Editor** (cria, edita, exclui e move cards, e marca pendências). A pessoa cria conta com login e senha usando esse e-mail e confirma o e-mail. A mudança de um editor fica na fila até o board do dono estar aberto, que grava no arquivo e republica na hora; a task nova aparece para o editor como "aguardando" até entrar no board, e um erro (ex.: task que já existe) aparece em vermelho.
- **Task**: um arquivo `<pasta de tasks>/<KEY>.md` com frontmatter YAML. Pode ser escrito à mão ou por um agente como o Claude Code.
- **Raias**: por padrão, A fazer → Desenvolvimento → Feito no worktree → Testado → Development → Produção. Cada workspace pode ter as suas: em Configurar, o dono renomeia, reordena, cria e remove raias. A raia é o campo `lane` do arquivo (o id da raia). Arrastar o card troca só esse campo, e o resto do arquivo fica intacto byte a byte.
- **Git como informação**: para cada branch da task, o site mostra se ela existe, se tem worktree, se o worktree está sujo, quantos commits estão à frente e se já está em `origin/<alvo>`. O git nunca move o card sozinho.
- **Aviso de divergência**: quando a raia e o git discordam. Exemplo: o card está em Produção, mas a branch `main` da task não está em `origin/main`.
- **Squash merge**: o grafo do git não mostra squash, então o site pergunta à API do GitHub se o PR da branch foi mergeado. Para repositórios privados é preciso um token do GitHub, que fica só no seu navegador. Sem ele, o estado aparece como não confirmado (`?`).
- **Sem `git fetch`**: o navegador não roda git. O estado remoto é o do último `git fetch` que você fez no terminal.

### Detalhe do card

Clique no card para ver as branches, o estado git de cada uma, as pendências (que dá para marcar como feitas) e o texto da task em Markdown.

![Detalhe de uma task](docs/screenshots/detail.png)

### Filtros e triagem

Um kanban por **cycle**: abas no topo do board (Todos, cada cycle, Sem cycle), e o site lembra a última escolhida. Busca por key e título, filtro por repositório, por tipo e "só com pendência" (por ambiente). Embaixo do board ficam os arquivos de task com erro de validação e os **worktrees sem task**, para triagem.

![Filtro de pendências](docs/screenshots/filter-pending.png)

> Os prints são da versão desktop, com o mesmo board, e usam dados fictícios (empresa "Acme", repositórios `web-app` e `api-server`).

## Arquivo de task

```markdown
---
key: ACME-114                       # obrigatório
title: Exportar relatório de vendas em CSV   # obrigatório
cycle: 12                           # cycle do Linear (opcional): um kanban por cycle
lane: development                   # id de uma raia do workspace (padrão: todo | doing | done | tested | development | production)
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

- O site **nunca escreve em repositório**: lê o `.git` e grava só na pasta de tasks. Mover card e marcar pendência trocam só aquele valor. Editar troca só título, cycle, tipo e o texto, e é recusado se o arquivo mudou desde que a pessoa abriu. Excluir move o arquivo para `tasks/.excluidas/`, de onde dá para recuperar.
- O acesso é controlado pelas regras do Firestore ([`firestore.rules`](firestore.rules)): só o dono publica o board e muda o workspace; convidados precisam de e-mail confirmado; só editores criam pedidos de mudança, validados campo a campo.
- O token do GitHub e o acesso à pasta ficam só no navegador do dono, nunca no Firebase.
- HTML dentro do Markdown aparece como texto; links abrem em outra aba.

## Publicando no Firebase

Não usa Cloud Functions: o plano gratuito (Spark) basta.

1. No [console do Firebase](https://console.firebase.google.com), crie um projeto.
2. **Authentication** → Sign-in method → ative **E-mail/senha**.
3. **Firestore Database** → criar banco (modo produção; as regras deste repositório substituem as padrão).
4. Configurações do projeto → **Seus apps** → adicione um app **Web** e copie a config.
5. Neste repositório:

```bash
npm install
cp .env.example .env.local   # cole a config do app web
firebase login
firebase use --add            # escolha o projeto; grava no .firebaserc
npm run deploy                # build + hosting + regras e índices do Firestore
```

6. Em Authentication → Settings → **Authorized domains**, confira se o domínio do Hosting está lá (vem por padrão).

Para desenvolver local: `npm run dev`. Com `VITE_USE_EMULATORS=1` e `firebase emulators:start` (precisa de Java), nada toca o projeto real.

## Rodando os testes

```bash
npm test        # núcleo do board, parser dos arquivos de task e git lido como o navegador lê
```

## Estrutura

```
src/
├── core/    puro: tipos, board (buildBoard), parse e escrita dos arquivos de task
├── local/   leitura da pasta pelo navegador: File System Access, git (isomorphic-git + index), GitHub
├── cloud/   Firebase: login, workspaces e convites, board publicado, pedidos de mudança
└── ui/      React: login, board, detalhe, configurações
```

`board.ts` é uma função pura (`buildBoard(tasks, gitState)`) e é o módulo mais testado. Os testes de `local/git.ts` rodam o mesmo código do navegador contra um repositório temporário com packfile, worktrees, merge normal e squash.
