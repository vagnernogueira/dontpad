# DontPad — Arquitetura

[Voltar ao README](../README.md) · [Módulos](#módulos) · [Contratos](#contratos-compartilhados) · [Histórico](#9-histórico-de-ondas-e-changelog)

## Visão arquitetural

O caminho da URL identifica a nota. O navegador e a [CLI](../cli/README.md) usam o mesmo processo Node.js para consultar documentos por HTTP e sincronizar alterações pelo WebSocket. Cada pacote tem seu próprio `package.json`.

```mermaid
flowchart LR
  Web[Vue 3 e CodeMirror 6] <-->|HTTP e WebSocket| API[Express 5 e ws]
  CLI[CLI e Commander] <-->|HTTP e WebSocket| API
  API <--> Y[Yjs]
  Y <--> DB[(LevelDB)]
  API --> M[Metadados e bloqueios em JSON]
```

Em produção uma [imagem Podman](./architecture/deploy-operations.md) reúne Nginx e Node sob supervisord. Nginx serve a SPA e encaminha API, WebSocket e `?raw`. O único escritor monta `dontpad_yjs_data` em `/usr/src/app/db`. A CLI continua independente. A saúde do backend inclui a abertura do banco em modo estrito e responde 503 após uma falha de persistência assíncrona.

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

Cada pacote usa ESLint 9 com configuração plana, typescript-eslint 8 e Prettier 3. O backend CommonJS usa `eslint.config.mjs`. O frontend acrescenta `eslint-plugin-vue`. Consulte os scripts de [backend](../backend/package.json), [frontend](../frontend/package.json) e [CLI](../cli/package.json).

## 9. Histórico de Ondas e Changelog

### 9.1 Registro de Ondas

- **Onda 1 — MVP colaborativo**
  - Principais alterações arquiteturais: base SPA + API/WS, adoção de Yjs/CodeMirror e persistência em LevelDB.
- **Onda 2 — PWA mínima + tipografia local**
  - Principais alterações arquiteturais: introdução de `manifest.webmanifest` e `sw.js` com cache conservador do shell estático, registro controlado do service worker no bootstrap e remoção da dependência de Google Fonts via fontes locais versionadas no build.

### 9.2 Changelog do Documento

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
