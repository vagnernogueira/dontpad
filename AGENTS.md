# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Visão Geral

DontPad é um editor de texto colaborativo em tempo real (Markdown), estilo dontpad.com, self-hosted.
Três pacotes independentes coexistem no repositório, **sem workspace npm na raiz**:

- `backend/` — Node.js + Express + WebSocket (`ws`), sincronização CRDT via Yjs, persistência em LevelDB.
- `frontend/` — Vue 3 + Vite + TypeScript, editor CodeMirror 6, PWA (`vite-plugin-pwa`), Tailwind CSS v4, shadcn-vue.
- `cli/` — Node.js + TypeScript + commander.js, cliente de terminal que reutiliza os contratos HTTP/WS existentes (sem endpoints próprios no backend).

Cada pacote tem seu próprio `package.json`, `node_modules`, lint e testes. Instale/rode cada um separadamente.

## Comandos

### Setup

```bash
cp .env.example .env   # definir DOCUMENTS_MASTER_PASSWORD na raiz
make install            # npm install em backend/ e frontend/
cd cli && npm install   # cli/ é instalado à parte
```

### Build e testes (a partir da raiz)

```bash
make help    # lista os alvos disponíveis e seus parâmetros
make test    # roda os testes de backend/ e frontend/
make check   # lint, testes e build dos pacotes web
make build   # valida, empacota e testa a imagem única no Podman
```

### Rodar em desenvolvimento

```bash
make dev-backend    # backend/: nodemon src/server.ts
make dev-frontend   # frontend/: vite --port 3000
```

### Stack conteinerizada (Podman)

```bash
make run VERSION=sha256:...     # digest publicado da imagem única
make run-local IMAGE=localhost/dontpad:$(git rev-parse --short HEAD)  # imagem local já testada
make status
make stop                       # preserva o volume
```

O único escritor usa o volume externo `dontpad_yjs_data` em `/usr/src/app/db`. Para migração e recuperação, siga [Deploy e operações](_docs/architecture/deploy-operations.md). Reserve `make init-data` para instalação nova. A publicação web `v*` é independente da CLI `cli-v*`.

### Lint e formatação por pacote

```bash
cd backend && npm run lint      # ou lint:fix / format
cd frontend && npm run lint     # eslint src --ext .ts,.vue
cd cli && npm run lint
```

### Testes de um pacote / de um arquivo específico

Todos os pacotes usam **Vitest**.

```bash
cd backend && npm run test              # YJS_DB_PATH=.tmp/test-yjs-data DOCUMENTS_MASTER_PASSWORD= vitest run
cd backend && npx vitest run src/algum.test.ts

cd frontend && npm run test             # vitest run (ambiente jsdom)
cd frontend && npx vitest run src/__tests__/unit/algum.test.ts
cd frontend && npm run test:watch

cd cli && npm run test
```

- `frontend`: testes ficam em `src/__tests__/{unit,components,composables,cm-extensions,integration}`; setup em `src/__tests__/setup.ts`; cobertura restrita a `src/cm-utils/**` e `src/composables/**`.
- `backend`: os testes exigem `YJS_DB_PATH` apontando para um diretório temporário (já configurado nos scripts npm) para não colidir com o LevelDB de dev.

### CLI (uso manual)

```bash
# 1) Build do CLI a partir do código-fonte (runtime via Node.js)
cd cli
npm run build
npm start -- --help

# 2) Build local de binário standalone (sem dependência de Node.js no runtime)
npm run build:binary

# 3) Configurar base-url e (opcionalmente) senha mestra
# (store persiste em ~/.config/dontpad/cli.json)
npm run dev -- config set --base-url http://localhost:3001 --master-password minha-senha

# 4) Auto-update do binário standalone (usando dontpad standalone)
# (disponível apenas no binário compilado)
dontpad cli update --check-only
dontpad cli update --yes

# 5) Skill para agentes: usar o catálogo vagnernogueira/agent-skills
# Gerenciar dontpad-cli pelo skillctl, conforme as instruções do catálogo.
```

## Arquitetura

Documentação completa e viva vive em `_docs/` — **leia-a antes de mudanças estruturais**, é a fonte de verdade e deve ser atualizada junto com o código:

- [`_docs/ARCHITECTURE.md`](./_docs/ARCHITECTURE.md) — hub central: visão geral, contratos globais, decisões arquiteturais, mapa de arquivos importantes.
- [`_docs/architecture/backend-runtime.md`](./_docs/architecture/backend-runtime.md) — rotas HTTP/WS, `server.ts`/`sync.ts`, persistência.
- [`_docs/architecture/frontend-editor.md`](./_docs/architecture/frontend-editor.md) — componentes, composables, services do editor.
- [`_docs/architecture/plugins-codemirror.md`](./_docs/architecture/plugins-codemirror.md) — plugins, keymaps, snippets, parser.
- [`_docs/architecture/explorer.md`](./_docs/architecture/explorer.md) — rota administrativa `/explorer`.
- [`_docs/architecture/security.md`](./_docs/architecture/security.md) — lock de documento, senha mestre, riscos conhecidos.
- [`_docs/architecture/deploy-operations.md`](./_docs/architecture/deploy-operations.md) — build, compose, variáveis de ambiente, proxy.
- [`cli/README.md`](./cli/README.md) — documentação detalhada do CLI.

**Regra de atualização da documentação:** mudanças de contrato global (rotas, WS, autenticação) devem atualizar o hub *e* o módulo afetado; mudanças locais de implementação atualizam só o módulo correspondente.

### Fluxo de dados essencial

```
Browser (Vue 3 + CodeMirror 6 + Yjs)
    │  HTTP API + WebSocket (sync Yjs)
Backend (Express + ws, mesmo processo)
    │  y-leveldb
LevelDB (backend/db/yjs-data/)

CLI (commander.js) ──┬─ leitura: GET /api/document-content | /api/public-document-content
                      └─ escrita/criação: mesma sincronização Yjs/WebSocket do editor (sem endpoint próprio)
```

- Sincronização em tempo real usa **Yjs (CRDT)**, não OT — fonte de verdade de consistência entre clientes.
- Nome do documento é derivado do path da URL/WS; documentos são criados implicitamente ao acessar uma URL nova.
- Endpoints administrativos (`/api/documents*`, listagem, rename, delete) exigem header `x-docs-password` (senha mestra, `DOCUMENTS_MASTER_PASSWORD`).
- Endpoint público `GET /api/public-document-content` (usado pelos modos `?pdf`/`?view`/`?raw` e pelo CLI) não exige senha mestra, mas respeita lock por documento.
- Documento lockado por senha própria: handshake WS exige `password` na query; senha inválida fecha a conexão com código `4403`.
- Templates de documentos vivem sob `/_tmpl/` e só são aplicados automaticamente se o documento de destino estiver vazio/novo (`GET /api/document-templates`, público).
- Senhas de documento nunca são armazenadas em texto puro: hash com `scrypt` + comparação `timingSafeEqual`, salt exclusivo por documento.

### Padrões do frontend

- **Commands Pattern** para ações do editor, **Factory Pattern** em services, **Composables Pattern** para lógica reativa (`useYjsEditor`, `useDocumentAccess`, `useCollaborators`, `useExplorerSession`, `useDocumentList`).
- Componentes do editor decompostos: `Editor.vue` orquestra `EditorHeader.vue`, `EditorToolbar.vue`, diálogos focados (`LinkDialog`, `ImageDialog`, `LockDialog`, `AccessDialog`, `ProfileDialog`) via `BaseDialog.vue` (thin wrapper shadcn-vue).
- Barrel indexes em todos os módulos `cm-*`, `services` e `composables`.
- **Ícones:** usar `lucide-vue-next`; nunca `<svg>` inline em templates.
- **shadcn-vue:** rodar a CLI a partir de `frontend/` (`npx shadcn-vue@latest ...` ou `npm run shadcn:info`/`shadcn:add`) — nunca `npx shadcn@latest` na raiz, que não reconhece o workspace real.
- **Tailwind CSS v4 híbrido:** `frontend/src/styles/base.css` é a entrada CSS-first (`@import "tailwindcss"`); `frontend/tailwind.config.js` segue ativo via `@config` para tokens/breakpoints/plugins.
- **PWA:** gerada via `vite-plugin-pwa` (`manifest.webmanifest`, `sw.js`); fallback de navegação restrito a `/` e `/explorer` — não cachear rotas dinâmicas de documento, `?raw`, APIs HTTP ou WebSocket.
- Tipografia local via `@fontsource-variable/*` (sem dependência de Google Fonts).

### Qualidade de código

ESLint v9 (flat config) + typescript-eslint v8 + Prettier v3 em todos os pacotes; `eslint-plugin-vue` só no frontend. Backend usa `eslint.config.mjs` (ESM explícito, pacote é CommonJS). Regras notáveis: `no-explicit-any` em `warn`, `no-unused-vars` em `error` (prefixo `_` é ignorado).

### Limitações conhecidas

- Lock metadata local em JSON não é ideal em cenário multi-réplica sem storage compartilhado.
- Sem rate limiting nativo nas rotas HTTP.
- Sem edição colaborativa offline completa — documentos, auth e estado em tempo real dependem de rede.


- delivery-exception validate - A matriz legada de PR mantém a compatibilidade com Node 24 e o teste dos binários da CLI.

<!-- project-delivery:begin sha256=7b1c948e00f81007279819dfe6a2f8febb61e4731cf6eb5b32e9ad67b77d0369 -->
## Entrega por tag

Antes de mudar testes, build ou entrega, confira delivery.json e Makefile. Use [project-delivery](https://github.com/vagnernogueira/agent-skills/tree/main/skills/project-delivery) para atualizar o contrato e [ci-workflows](https://github.com/vagnernogueira/ci-workflows) para conferir o schema e os workflows reutilizáveis.

- Mantenha skills próprias no catálogo agent-skills com gerenciar-skills e skillctl. Preserve a separação entre a distribuição do produto e a instalação de skills nos clientes.

- Quando usar Node.js, defina `nodeVersion` exato em delivery.json e use essa versão na CI e no desenvolvimento. Evite instalar outro Node nas receitas. Registre `nodeUpdates` como `minor` para PRs de minor e patch, `patch` para correções na mesma série ou `manual` para desativar. Projetos sem Node omitem ambos.
- Em PRs automáticos do Node, confira o diff de `nodeVersion`, a compatibilidade e os testes nativos ou de imagem no GitHub. Mantenha a revisão antes da integração. Mudanças de major exigem decisão explícita. O atualizador não integra, cria tags nem publica.
- Use `make help` para descobrir os alvos. Documente cada alvo público no formato `alvo - descrição`. Registre a justificativa de cada job local fora deste bloco com `- delivery-exception nome-do-job - motivo técnico`.
- Desenvolva com `make dev`, rode `make test` e conclua com `make check`. Registre o ambiente e os resultados. Use `make build-local` para pacotes ou imagens sem publicação.
- PR e push direto na branch padrão validam. Siga git-workflow para integrar mudanças e preparar versões. Informe componente, versão, tag, SHA e saídas antes de publicar.
- Agrupe mudanças relacionadas em uma entrega. Antes da tag ou de repetir um job de publicação, confira a cota com project-delivery. Pause envios em caso de esgotamento.
- Somente uma tag autorizada publica. Confira a versão, a ancestralidade na branch padrão, os testes e todas as saídas do mesmo SHA. Preserve tags e assets existentes. Uma RC gera pré-release sem mover latest.
- Implante no VPS somente sob pedido separado, via make com versão explícita. Registre versão anterior, versão ativa, saúde e caminho de rollback. Preserve dados persistentes.
<!-- project-delivery:end -->
