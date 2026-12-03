---
key: DEV-000            # número da task no Linear; obrigatório
title: Título igual ao do Linear   # obrigatório
cycle: 12               # cycle do Linear (opcional); o board tem um kanban por cycle
lane: todo              # id de uma raia do workspace (padrão: todo | doing | done | tested | development | production)
type: code              # code | db | mixed
branches:
  - repo: web-app       # nome do repositório no workspace
    branch: fix/000-exemplo-dev
    target: development # development | main
pending:
  - text: Aplicar SQL no PROD
    env: production     # development | production | none
    done: false
---

## Problema

## Solução

## Como foi feito

## O que falta
