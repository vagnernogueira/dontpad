# DontPad — Arquitetura

[Voltar ao README](../README.md) · [Módulos](#módulos) · [Contratos](#contratos-compartilhados) · [Histórico](#9-histórico-de-ondas-e-changelog)

## Visão arquitetural

O caminho da URL identifica a nota. O navegador e a [CLI](../cli/README.md) usam a mesma API HTTP e o mesmo protocolo Yjs por WebSocket. O frontend, o backend e a CLI têm dependências independentes. O [build web](../Dockerfile.dontpad) reúne o frontend compilado e o servidor Node.js em uma imagem. A CLI é distribuída separadamente.

### Produção no VPS

```mermaid
flowchart LR
  Web[Navegador] <-->|HTTPS e WSS| Caddy
  CLI[CLI] <-->|HTTPS e WSS| Caddy
  Caddy <-->|127.0.0.1:8080| Proxy
  subgraph App["Contêiner dontpad · Podman rootless"]
    Proxy["Nginx · porta 80"] --> SPA["SPA Vue e arquivos da PWA"]
    Proxy <-->|HTTP e WS| API["Node.js · Express, ws e Yjs · 127.0.0.1:1234"]
  end
  subgraph Volume["Volume externo dontpad_yjs_data · /usr/src/app/db"]
    DB[("yjs-data/ · LevelDB")]
    Index["document-locks.json e document-metadata.json"]
  end
  API <--> DB
  API <--> Index
```

O Caddy termina TLS e preserva o cabeçalho `Host`. Os dois domínios chegam à mesma porta do host. O [Nginx](../frontend/nginx.conf) decide o destino de cada requisição.

| Entrada | Destino |
| --- | --- |
| `dontpad.vagnernogueira.com` | Arquivos estáticos e SPA, inclusive `/explorer`, `?view` e `?pdf` |
| Mesmo domínio com `/api`, upgrade WebSocket ou parâmetro `raw` | Backend, com o caminho e a consulta originais |
| `dontpadsrv.vagnernogueira.com` | Backend para todos os caminhos. A raiz sem parâmetros retorna 404 |

O [supervisord](../deploy/supervisord.conf) inicia o backend em modo estrito. O [entrypoint](../deploy/entrypoint.sh) aguarda a abertura do banco antes de iniciar o Nginx. O [healthcheck](../deploy/health.sh) do Podman verifica a API e a SPA pelo Nginx. Uma falha assíncrona de persistência faz a API responder 503.

**Um único processo escreve no volume.** A substituição do contêiner reutiliza o LevelDB e os dois índices JSON. Para testar outra revisão em paralelo, use um volume isolado. O [guia de operações](./architecture/deploy-operations.md) descreve a troca de imagem, os testes, o backup e a recuperação.

### Desenvolvimento

Com `make dev-backend` e `make dev-frontend`, o Vite atende em `localhost:3000` e o navegador acessa HTTP e WebSocket diretamente em `localhost:1234`. Os arquivos locais ficam por padrão em `backend/db/`. Na [stack Podman](../docker-compose.yml), a entrada padrão é `127.0.0.1:8080` e a porta 1234 fica dentro do contêiner.

## Módulos

| Quando a dúvida envolve | Guia | Ponto de entrada |
| --- | --- | --- |
| Rotas, interface, PWA ou foco | [Editor](./architecture/frontend-editor.md) | [main.ts](../frontend/src/main.ts) |
| Atalhos, tabelas, snippets ou cálculos | [Plugins do CodeMirror](./architecture/plugins-codemirror.md) | [cm-plugins](../frontend/src/cm-plugins/) |
| API, salas e persistência | [Backend](./architecture/backend-runtime.md) | [server.ts](../backend/src/server.ts) |
| Listagem, filtros e backup | [Explorer](./architecture/explorer.md) | [Explorer.vue](../frontend/src/components/Explorer.vue) |
| Senhas e permissões | [Segurança](./architecture/security.md) | [sync.ts](../backend/src/sync.ts) |
| Imagens, proxy e recuperação | [Operações](./architecture/deploy-operations.md) | [Makefile](../Makefile) |

Atualize o módulo quando sua implementação mudar. Se mudar um contrato entre clientes e servidor, atualize também este guia e confira os links nos dois sentidos.

## Contratos compartilhados

- **Sincronização.** O Yjs combina edições concorrentes. A sala carrega o estado persistido antes da primeira resposta. A [fila inicial](./architecture/backend-runtime.md#compatibilidade-do-armazenamento) aceita até 128 mensagens e 1 MiB por conexão. Exceder um limite fecha o socket com código `1009`.
- **Leitura e escrita.** A CLI lê por `GET /api/document-content` ou `GET /api/public-document-content` e cria ou atualiza pelo WebSocket. Antes de substituir texto, compara o estado sincronizado à leitura HTTP. Veja os [comandos e limites de concorrência](../cli/README.md#atualização-de-conteúdo).
- **HTTP.** O limite de JSON é 100 KiB após descompressão de Brotli, gzip ou deflate. Consulte os [contratos HTTP](./architecture/backend-runtime.md#contratos-http).
- **Acesso.** A administração exige `x-docs-password`. Uma nota protegida exige autenticação inclusive em `?view`, `?pdf` e `?raw`, também em caminhos aninhados. O handshake WebSocket recusa senha inválida com `4403`.
- **Criação.** `GET /api/document-templates` lista os modelos públicos de `/_tmpl/`. O cliente só aplica o modelo se o destino estiver vazio.
- **Rede.** O service worker guarda arquivos estáticos e fontes locais. O fallback atende apenas `/` e `/explorer`. Documentos, API e WebSocket precisam de rede.

## Decisões e integrações

[Vue 3](https://vuejs.org/guide/) separa a lógica reativa em composables. O editor usa comandos do [CodeMirror 6](https://codemirror.net/docs/), serviços criados por fábricas e componentes shadcn-vue sobre Reka UI. [Vite](https://vitejs.dev/guide/) empacota [Tailwind CSS 4](https://tailwindcss.com/docs) e as fontes locais. A exportação carrega `marked` e `html2pdf.js` sob demanda.

Para aplicar negrito a partir de uma ação da interface, reutilize o [comando de formatação](../frontend/src/cm-commands/formatting.ts) com a instância `view` do editor.

```ts
import { formatInline } from '@/cm-commands'
formatInline(view, '**', '**')
```

O [Yjs](https://docs.yjs.dev/) usa `y-leveldb` para persistência incremental. Os arquivos locais de bloqueio e metadados limitam o uso de réplicas sem armazenamento compartilhado. As rotas HTTP não têm limitação nativa de requisições e a observabilidade carece de métricas e rastreamento estruturados.

Cada pacote usa ESLint 9 com configuração plana, typescript-eslint 8 e `eslint-config-prettier`. O backend CommonJS usa `eslint.config.mjs`. O frontend acrescenta `eslint-plugin-vue`. O [backend](../backend/package.json) e a [CLI](../cli/package.json) usam Vite 8 com Vitest. O [frontend](../frontend/package.json) mantém Vite 6 para o build da SPA e os testes. Consulte as [restrições de atualização](./architecture/frontend-editor.md#build-do-frontend).

## 9. Histórico de Ondas e Changelog

### 9.1 Registro de Ondas

- **Onda 3 — Imagem única**
  - O deploy web passou a substituir um único contêiner. O estado Yjs, os bloqueios e os metadados permanecem no volume externo. A CLI continua com publicação própria.

- **Onda 1 — MVP colaborativo**
  - Principais alterações arquiteturais: base SPA + API/WS, adoção de Yjs/CodeMirror e persistência em LevelDB.
- **Onda 2 — PWA mínima + tipografia local**
  - Principais alterações arquiteturais: introdução de `manifest.webmanifest` e `sw.js` com cache conservador do shell estático, registro controlado do service worker no bootstrap e remoção da dependência de Google Fonts via fontes locais versionadas no build.

### 9.2 Changelog do Documento

- **24/12/2026** — Atualização do diagrama de produção, das rotas por domínio e das diferenças entre desenvolvimento, imagem local e publicação web.

- **Versão 4.0**
  - **Data:** 2026-05-16
  - **Autor:** GitHub Copilot
  - **Mudanças:** Hub atualizado para refletir a base de PWA no frontend (`vite-plugin-pwa`, `manifest.webmanifest`, `sw.js`, fallback restrito a `/` e `/explorer`) e a internalização das fontes com assets `.woff2` locais empacotados no bundle.

- **Versão 3.9**
  - **Data:** 2026-04-25
  - **Autor:** GitHub Copilot
  - **Mudanças:** Hub atualizado para incluir o pacote `cli/` como terceiro módulo do sistema, com referência aos comandos `config/get/update/create`, aos contratos HTTP reutilizados para leitura e ao fluxo Yjs/WebSocket reutilizado para escrita e criação.

- **Versão 3.8**
  - **Data:** 2026-04-16
  - **Autor:** GitHub Copilot
  - **Mudanças:** Documentação alinhada ao autofocus inicial do CodeMirror, à restauração explícita da seleção do editor após fechar diálogos e aos novos arquivos `frontend/src/cm-utils/initial-editor-focus.ts` e `frontend/src/__tests__/unit/initial-editor-focus.test.ts`.

- **Versão 3.7**
  - **Data:** 2026-04-15
  - **Autor:** GitHub Copilot
  - **Mudanças:** Documentação alinhada ao suporte a templates de documentos na Home, com seleção baseada em `/_tmpl/`, novo endpoint público `GET /api/document-templates` e aplicação automática apenas para documento novo ou vazio.

- **Versão 3.6**
  - **Data:** 2026-04-14
  - **Autor:** GitHub Copilot
  - **Mudanças:** Documentação alinhada ao estado atual do frontend com Tailwind CSS v4 em modelo híbrido (`base.css` + `@config` para `tailwind.config.js`), inventário expandido de `frontend/src/components/ui/` e inclusão de arquivos operacionais relevantes da camada de UI.

- **Versão 3.5**
  - **Data:** 2026-03-23
  - **Autor:** Claude Sonnet 4.6
  - **Mudanças:** Adoção de estratégia de lint unificada. ESLint v9 (flat config) + typescript-eslint v8 + eslint-plugin-vue v9 + Prettier v3 configurados em frontend e backend. Scripts `lint`, `lint:fix` e `format` adicionados a ambos os pacotes. Seção 6.3 (qualidade de código) adicionada ao hub. Linha "Qualidade de código" adicionada à tabela de stack (seção 2).

- **Versão 3.4**
  - **Data:** 2026-03-18
  - **Autor:** GitHub Copilot
  - **Mudanças:** Extração de `EditorHeader.vue` do `Editor.vue` (header bar descoplada como componente próprio). Contagem de componentes: 13 → 14.

- **Versão 3.3**
  - **Data:** 2026-03-18
  - **Autor:** GitHub Copilot
  - **Mudanças:** Adoção de shadcn-vue (Fase 1 + 2): infraestrutura (`components.json`, `src/lib/utils.ts`, CSS variables em `base.css`, tokens shadcn em `tailwind.config.js`), instalação de `dialog` e `button`, migração de todos os 6 diálogos para primitivos `reka-ui` (focus trap, aria-modal, Escape nativo). Stack UI/UX adicionada: `reka-ui`, `shadcn-vue`.

- **Versão 3.2**
  - **Data:** 2026-03-18
  - **Autor:** GitHub Copilot
  - **Mudanças:** Componentização avançada do Editor (EditorToolbar, BaseDialog, 5 diálogos focados). CSS Component Layer com `@apply` para 19 classes reutilizáveis. Aplicação das classes em Editor, Explorer, ProfileDialog e DocumentRoute. Contagem de componentes: 7 → 13.

- **Versão 3.1**
  - **Data:** 2026-03-18
  - **Autor:** GitHub Copilot
  - **Mudanças:** Atualização para refletir refatoração completa do frontend: composables extraídos de Editor/Explorer, ToolbarButton.vue, snippet-registry.ts, math-evaluator.ts, barrel indexes, CSS modular, design tokens Tailwind.

- **Versão 3.0**
  - **Data:** 2026-03-12
  - **Autor:** GitHub Copilot
  - **Mudanças:** Refatoração para modelo IA-first (hub central + módulos em `_docs/architecture`).

- **Versão 2.3**
  - **Data:** 2026-03-12
  - **Autor:** GitHub Copilot
  - **Mudanças:** Consolidação da documentação do Explorer no documento principal e remoção do documento dedicado.

- **Versão 2.2**
  - **Data:** 2026-03-12
  - **Autor:** GitHub Copilot
  - **Mudanças:** Consolidação da arquitetura de plugins no documento principal.
