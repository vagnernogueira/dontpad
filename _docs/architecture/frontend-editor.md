# Frontend Editor (Vue + CodeMirror + Yjs)

[Voltar à arquitetura do DontPad](../ARCHITECTURE.md)

## Escopo

Este módulo documenta a arquitetura do frontend focada no editor colaborativo e no shell executado no browser: bootstrap da SPA/PWA, componentes, comandos, extensões, plugins, serviços e fluxos de dados.

## Convenções de interface

Use componentes de `lucide-vue-next` para ícones. Evite SVG inline nos templates Vue. Reutilize os componentes em `src/components/ui/` e execute `npm run shadcn:info` dentro de `frontend/` para conferir a configuração. O manifest usa ícones SVG em `public/`. Verifique a compatibilidade se o instalador exigir PNG.

## Build do frontend

O [frontend](../../frontend/package.json) usa Vite 6 com `@vitejs/plugin-vue` 5 e `vite-plugin-pwa` 1. O Vite usado pelo Vitest no backend e na CLI é independente. No frontend, uma atualização para Vite 8 requer plugins com faixas compatíveis e a migração da [divisão de chunks](../../frontend/vite.config.ts). O [guia de migração do Vite](https://vite.dev/guide/migration.html) descreve a remoção de `manualChunks` em formato de objeto. Revise também `maxParallelFileOps`.

Valide a resolução com `npm ci` em `frontend/`. A instalação com `--legacy-peer-deps` usada na imagem ignora conflitos entre plugins. Execute lint, testes e `npm run build`, que também [confere a versão do jsPDF](../../frontend/scripts/check-pdf-bundle.mjs). Verifique o carregamento sob demanda de Markdown e PDF e o [cache da PWA](./deploy-operations.md#cache-do-service-worker).

## Compatibilidade das dependências do editor

- Ao atualizar CodeMirror, confira com `npm ls @codemirror/state @codemirror/view` se as extensões e o binding Yjs compartilham as mesmas instâncias. Valide seleção, atalhos e undo local após uma edição remota.
- Reka UI 2.12.0 requer Vue >= 3.5.22. Verifique o peer e a versão do compilador ao atualizar os diálogos.
- O plugin PostCSS do Tailwind 4.3.5 depende de Tailwind 4.3.5 e PostCSS ^8.5.25. Confira o grafo com `npm ls tailwindcss @tailwindcss/postcss postcss`. O utilitário `tailwind-merge` roda no navegador.
- O lint de Markdown usa RE2JS no editor. Ao alterar essa dependência, confira o tamanho do precache e o funcionamento do diálogo de lint. Teste também o seletor com os dados locais em português e as fontes WOFF2 nos dois temas.
- O markdownlint 0.42.2 usa a sintaxe matemática de micromark-extension-math 3.1.0. A prévia e o PDF usam marked e preservam as fórmulas como texto. O cálculo com `= ` usa o avaliador local.
- O override de KaTeX 0.18.10 vale somente para micromark-extension-math 3.1.0. O intervalo original `^0.16.0` não recebe a correção de GHSA-238p-pmpm-9mq7. Remova a exceção quando o pacote pai aceitar uma versão corrigida. Ao atualizar, teste a correção de títulos junto de fórmulas e confira se o renderizador HTML do KaTeX continua ausente dos chunks.

## Donos

- Time de Desenvolvimento DontPad

## Arquivos-fonte principais

- `frontend/index.html` — shell HTML mínimo da SPA/PWA
- `frontend/src/main.ts` — bootstrap Vue Router + registro do service worker + import de tipografia local
- `frontend/vite.config.ts` — configuração de build, manifest e service worker via `vite-plugin-pwa`
- `frontend/src/components/*.vue` — componentes Vue
- `frontend/src/components/ui/` — diretórios de componentes shadcn-vue (`alert`, `alert-dialog`, `avatar`, `badge`, `button`, `card`, `checkbox`, `dialog`, `dropdown-menu`, `input`, `label`, `scroll-area`, `separator`, `switch`, `table`)
- `frontend/src/lib/utils.ts` — utilitário `cn()` (clsx + tailwind-merge)
- `frontend/src/composables/*.ts` — composables Vue 3
- `frontend/src/cm-commands/*` — arquivos (editor, formatting, history, insertions, table, index)
- `frontend/src/cm-extensions/*` — 2 arquivos (editor-theme, index)
- `frontend/src/cm-plugins/*` — plugins do editor (widgets, keymaps estaticos, keymaps contextuais e barrel index)
- `frontend/src/cm-utils/*` — módulos utilitários (inclui helper local de foco/seleção do editor)
- `frontend/src/services/*` — serviços + barrel index
- `frontend/src/styles/*.css` — 5 arquivos CSS modulares (inclui camada de componentes)
- `frontend/src/__tests__/unit/*` — testes unitários Vitest para utilitários e serviços do frontend

## Visão da camada

```filesystem
src/
├── components/       # componentes Vue
│   └── ui/           # componentes shadcn-vue compartilhados
├── lib/              # utils.ts — cn()
├── composables/      # composables (lógica reativa extraída)
├── services/         # serviços + barrel index
├── cm-commands/      # arquivos (editor, formatting, history, insertions, table, index)
├── cm-extensions/    # 2 arquivos (editor-theme, index)
├── cm-plugins/       # plugins do editor (widgets, keymaps estaticos, keymaps contextuais e barrel index)
├── cm-utils/         # módulos utilitários
└── styles/           # 5 arquivos CSS modulares
```

- `DocumentRoute.vue` resolve modos de acesso por query params e delega fallback para edição padrão;
- `main.ts` inicializa o app Vue, importa a tipografia local versionada e registra o service worker apenas em produção;
- `vite.config.ts` gera `manifest.webmanifest` e `sw.js` com fallback de navegação restrito a `/` e `/explorer`;
- `index.html` permanece como shell HTML mínimo e não referencia mais Google Fonts externamente;
- `Editor.vue` orquestra composables e integrações (CodeMirror + Yjs + APIs) no modo de edição;
- `composables` encapsulam lógica reativa extraída de componentes complexos;
- `cm-commands` concentra ações stateless sobre o editor;
- `cm-extensions` aplica comportamento contínuo (tema, highlight);
- `cm-plugins` encapsula decorações DOM, keymaps e interações;
- `cm-utils` fornece utilitários puros (parsing, snippet registry, math evaluator);
- `services` isola infraestrutura (API, export, config, persistence);
- a base visual usa Tailwind CSS v4 em `src/styles/base.css`, mantendo `tailwind.config.js` referenciado via `@config` para tokens e plugins;
- `styles` organiza CSS global em módulos por responsabilidade.

## Bootstrap e shell PWA

- `frontend/index.html` carrega apenas o `#app`, os metadados básicos da aplicação e o entrypoint `src/main.ts`.
- Fora do `#app`, o shell inclui um link estático relativo `href="?raw"` (`#dontpad-raw-link`), visualmente oculto (técnica *visually-hidden* inline, `tabindex="-1"`, `aria-hidden="true"`), sem impacto no layout. Ele torna a versão raw de cada documento descobrível por crawlers sem execução de JavaScript — necessário para que ferramentas web de agentes (ex.: link safety da OpenAI, que só busca URLs já indexadas) consigam ler `?raw`. Coberto por `src/__tests__/unit/index-html-raw-link.test.ts`.
- `frontend/public/robots.txt` é servido como arquivo estático (antes caía no fallback SPA): permite documentos e `?raw`, bloqueia `/api/`, `/explorer` e `/?raw`.
- `frontend/src/main.ts` importa `@fontsource-variable/fira-code/wght.css` e `@fontsource-variable/jetbrains-mono/wght.css`, garantindo que o Vite emita os `.woff2` como assets versionados do bundle.
- O registro do service worker usa `registerSW` de `virtual:pwa-register` apenas quando `import.meta.env.PROD` e `navigator.serviceWorker` estão disponíveis.
- `frontend/vite.config.ts` usa `VitePWA({ strategies: 'generateSW' })` para gerar `manifest.webmanifest` e `sw.js`, incluindo `favicon.svg`, `pwa-icon.svg` e `pwa-maskable.svg` no conjunto de assets estáticos.
- A estratégia do service worker é deliberadamente conservadora: o fallback de navegação atende apenas `/` e `/explorer`, enquanto APIs, documentos dinâmicos, respostas `?raw` e sincronização WebSocket permanecem fora da política automática de fallback/cache.

## Componentes e responsabilidades

### `Home.vue`

- Landing page inicial;
- Entrada para criação/acesso por `documentId`;
- Lista templates reais carregados por `document-api.ts` a partir de `GET /api/document-templates`;
- Mantém a opção virtual `blank` como primeira linha e seleção padrão;
- Encaminha o template selecionado para a rota do documento apenas quando a escolha for diferente de `blank`.

### `Editor.vue`

- Orquestra composables `useYjsEditor`, `useDocumentAccess` e `useCollaborators`;
- Delega header para `EditorHeader.vue`;
- Delega toolbar para `EditorToolbar.vue`;
- Delega diálogos para componentes focados (`LinkDialog`, `ImageDialog`, `LockDialog`, `AccessDialog`, `ProfileDialog`);
- Consome o query param transitório `template`, repassa o valor para a conexão colaborativa e remove o param da URL após a inicialização;
- Captura a seleção atual do CodeMirror antes de abrir diálogos controlados pelo editor e decide entre restaurar a posição anterior ou preservar a nova seleção após inserções;
- Delega regras para comandos/plugins/services.

### `EditorHeader.vue`

- Header bar extraída do `Editor.vue` (descoplada em 2026-03-18);
- Renderiza navegação (link Início + `ArrowLeft`), badge `/documentId`, avatares de colaboradores e indicador de status de conexão;
- Aceita props `documentId`, `collaborators`, `status`;
- Emite `@edit-profile` ao clicar nos avatares;
- Isola completamente o markup e as classes `.page-header`, `.page-header-link`, `.page-header-badge`.

### `EditorToolbar.vue`

- Toolbar de formatação extraída do Editor;
- Contém undo/redo, botões de formatação Markdown, downloads;
- Utiliza `ToolbarButton.vue` para cada ação;
- Emite eventos para o `Editor.vue` orquestrar (`@format`, `@undo`, `@redo`, `@open-link`, etc.).

### `BaseDialog.vue`

- Thin wrapper shadcn-vue: encapsula `Dialog` + `DialogContent` + `DialogHeader` + `DialogTitle` + `DialogFooter` do pacote `@/components/ui/dialog`;
- Aceita `title` e `cardClass` como props;
- Slot default para conteúdo e slot `#actions` para botões do footer;
- Fecha ao atualizar o estado do `Dialog` para `false` (via `@update:open`);
- Mantido para retro-compatibilidade; todos os diálogos do projeto usam shadcn `Dialog` diretamente.

### Diálogos focados

| Componente | Responsabilidade |
|---|---|
| `LinkDialog.vue` | Inserção de link Markdown com campos texto/URL |
| `ImageDialog.vue` | Inserção de imagem Markdown com campos alt/URL |
| `LockDialog.vue` | Travar/destravar documento com senha |
| `AccessDialog.vue` | Solicitar senha para abrir documento protegido |
| `ProfileDialog.vue` | Edição de perfil do colaborador (emoji, nome, telemetria) |

Todos usam **diretamente** os primitivos shadcn-vue (`Dialog`, `DialogContent`, `DialogHeader`, `DialogTitle`, `DialogFooter` de `@/components/ui/dialog`) — não dependem de `BaseDialog.vue`. O foco inicial em cada diálogo é gerenciado via `@open-auto-focus.prevent` no `DialogContent`, eliminando o padrão anterior de `onMounted` + `nextTick`. O fechamento também usa `@close-auto-focus.prevent`, para que o retorno do foco fique sob controle do `Editor.vue` e da lógica de restauração de seleção. Focus trap, Escape e `aria-modal` são gerenciados automaticamente por `reka-ui`.

### `DocumentRoute.vue`

- Resolve parâmetros de URL para formatos alternativos (`pdf`, `view`, `raw`);
- Centraliza regra de prioridade quando há conflito de params (`pdf` > `view` > `raw`);
- Centraliza fluxo de autenticação para documento travado em modos especiais;
- Faz fallback explícito para `Editor.vue` quando não há modo especial.

### `Explorer.vue`

- Tela administrativa protegida para gestão de documentos;
- Orquestra composables `useExplorerSession` e `useDocumentList`;
- Lista, busca, ordena e executa ações por item.

### `ToolbarButton.vue`

- Componente reutilizável que encapsula estilo base de botões de toolbar;
- Aceita props `title`, `active` e `disabled`;
- Slot default para conteúdo (texto ou ícone);
- Elimina repetição de ~20 instâncias do mesmo padrão de classes.

## Commands Pattern (`cm-commands`)

Assinatura padrão: `(view: EditorView, ...args) => boolean`.

- `formatting.ts`: inline/line format (`formatInline`, `formatLinePrefix`, `applyFormat`);
- `insertions.ts`: inserção de links/imagens Markdown;
- `history.ts`: undo/redo via `Yjs UndoManager`;
- `table.ts`: normalização de tabelas Markdown selecionadas ou sob cursor;
- `index.ts`: registry central de comandos.

## Extensions (`cm-extensions`)

- `editor-theme.ts` define highlight style e tema visual;
- `editorTheme` compõe extensões para uso direto no `EditorState`.

## Composables (`src/composables`)

| Composable | Descrição |
|---|---|
| `useYjsEditor(documentId, password, templateId?)` | Setup/teardown de Yjs, CodeMirror, awareness, status de conexão, autofocus inicial do cursor em linha 1/coluna 1 e envio opcional do template inicial no handshake WS |
| `useDocumentAccess(documentId, api)` | Lock, acesso, password management |
| `useCollaborators(provider, profile)` | Tracking de participantes via awareness |
| `useExplorerSession(api)` | Autenticação e ciclo de vida da sessão do Explorer |
| `useDocumentList(api, password)` | Listagem, filtro e ordenação no Explorer |

Os composables retornam objetos com refs. No template Vue, refs dentro de objetos retornados por composables **não** são auto-unwrapped — por isso os bindings usam `.value` (ex: `access.hasDocumentAccess.value`).

## Plugins e keymaps

Detalhamento completo no módulo [plugins-codemirror.md](./plugins-codemirror.md).

Resumo arquitetural:
- `frontend/src/cm-plugins/keymaps.ts` agrega apenas keymaps estaticos reutilizaveis do editor, com precedencia explicita.
- Keymaps contextuais dependentes de callbacks do `Editor.vue` sao compostos em `frontend/src/composables/useYjsEditor.ts`.
- Exemplos atuais de atalhos contextuais: paleta de comandos, lint de Markdown e abertura do modo raw em nova aba.

## Utils (`cm-utils`)

- `word-boundaries.ts`: expansão inteligente de seleção por palavra;
- `cursor.ts`: nomes/cores de awareness colaborativo;
- `markdown-parsing.ts`: helpers de parsing Markdown;
- `initial-editor-focus.ts`: helper local do ciclo de vida do editor para autofocus inicial e captura/restauração explícita da seleção em fluxos com diálogos;
- `snippet-registry.ts`: registry compartilhado de snippets, prefixes e `getWordBeforeCursor` (consumido por `tab-keymap.ts` e `snippet.ts`);
- `math-evaluator.ts`: tokenizer + parser recursivo descendente para expressões matemáticas (extraído de `cm-plugins/math.ts`);
- `document-name.ts`: normalização de nomes de documento.

Os módulos compartilhados continuam re-exportados pelo barrel `cm-utils/index.ts`. O arquivo `initial-editor-focus.ts` permanece importado diretamente por `Editor.vue` e `useYjsEditor.ts`, pois encapsula um helper específico do ciclo de foco/seleção do editor.

## Testes unitários relevantes

- `frontend/src/__tests__/unit/initial-editor-focus.test.ts`: valida autofocus inicial em `anchor/head = 0`, restauração de seleção explícita e o guard clause que evita focar uma view já desmontada.

## Services (`src/services`)

- `document-api.ts`: lock/unlock/access, operações administrativas, listagem pública de templates (`listTemplates`) e leitura pública para modos parametrizados (`getPublicDocumentContent`);
- `config.ts`: resolução de URLs HTTP/WS por ambiente;
- `export.ts`: download Markdown/PDF com lazy loading;
- `persistence.ts`: wrapper type-safe para `localStorage`;
- `pdf-styles.ts`: estilos de renderização para export PDF.

Todos os serviços são re-exportados pelo barrel `services/index.ts`.

## Styles (`src/styles`)

CSS global organizado em módulos importados sequencialmente por `index.css`:

| Arquivo | Conteúdo |
|---|---|
| `base.css` | Entrada do Tailwind CSS v4 com `@import "tailwindcss"`, `@config "../../tailwind.config.js"`, `@custom-variant dark`, variáveis CSS do projeto/shadcn-vue, mapeamento de `--font-ui`/`--font-code` para fontes locais variáveis e estilos de `html`/`body` |
| `codemirror.css` | Estilos do CodeMirror (editor chrome, cursor, gutter) |
| `plugins.css` | Widgets de plugins CM (code blocks, links, images, checkboxes, etc.) |
| `collaboration.css` | Cursores Yjs e avatares de colaboradores |
| `responsive.css` | Media queries para mobile/tablet |

### Tailwind CSS v4 (modelo atual)

- `frontend/src/styles/base.css` é o ponto de entrada do Tailwind no frontend e também o arquivo apontado por `frontend/components.json` para a CLI do shadcn-vue.
- O projeto usa Tailwind CSS v4 em modo híbrido: o CSS é inicializado por `@import "tailwindcss"`, mas `frontend/tailwind.config.js` continua ativo via `@config`.
- `tailwind.config.js` concentra tokens customizados (`spacing`, `fontFamily`, `colors`, `borderRadius`), breakpoint `xs` e plugins como `tailwindcss-animate`.
- A documentação não deve tratar este setup como uma configuração v4 puramente CSS-first com todos os tokens migrados para `@theme inline`, porque esse não é o estado atual do repositório.

## Design tokens Tailwind

Tokens customizados registrados em `tailwind.config.js`:

| Categoria | Token | Valor | Classe utilitária |
|---|---|---|---|
| Spacing | `btn` | 7.2px | `py-btn` |
| Spacing | `btn-sm` | 5.4px | `py-btn-sm` |
| Spacing | `header` | 9px | `py-header` |
| Font | `ui` | Fira Code, system | `font-ui` |
| Font | `code` | Fira Code, Consolas | `font-code` |
| Color | `code-bg` | #e8eef2 | `bg-code-bg` |
| Screen | `xs` | 480px | `xs:...` |
| Colors (shadcn) | `background`, `foreground`, `primary`, `secondary`, `muted`, `accent`, `destructive`, `border`, `input`, `ring`, `card`, `popover` | `var(--nome-do-token)` | `bg-background`, `text-foreground`, etc. |
| Border radius (shadcn) | `lg`, `md`, `sm` | `var(--radius)` derivados | `rounded-lg`, `rounded-md`, `rounded-sm` |

Observação:
Os tokens declarados em `tailwind.config.js` mantêm os nomes históricos para compatibilidade com utilitários existentes, mas o runtime do app shell remapeia `--font-ui` e `--font-code` em `base.css` para `Fira Code Variable` e `JetBrains Mono Variable`, carregadas localmente no bootstrap.

## Fluxos críticos

### Bootstrap PWA e tipografia local

1. `index.html` entrega um shell HTML mínimo sem referências remotas a tipografia.
2. `main.ts` importa os CSS de `@fontsource-variable/*`, permitindo ao Vite emitir os arquivos `.woff2` no bundle final.
3. O bootstrap monta Vue Router e registra o service worker somente em produção.
4. `vite-plugin-pwa` gera `manifest.webmanifest` e `sw.js`, com precache dos assets versionados do frontend, ícones públicos e tipografia local empacotada.
5. O service worker não passa a servir APIs, conteúdo colaborativo dinâmico ou tráfego WebSocket; a PWA melhora revisitas do shell, não adiciona edição colaborativa offline completa.

### Acesso ao documento

1. Router resolve `/:documentId`;
2. `DocumentRoute.vue` avalia query params para detectar modo especial;
3. Em modo especial, carrega conteúdo por API e aplica `pdf`, `view` ou `raw`;
4. Se o documento estiver travado, exige senha antes de liberar conteúdo;
5. Sem modo especial, delega para `Editor.vue`, que mantém o fluxo padrão de edição colaborativa.

### Criação a partir de template

1. `Home.vue` carrega a lista pública de templates e mantém `blank` como seleção inicial;
2. Ao submeter o formulário com um template real selecionado, a navegação inclui `?template=<nome-do-template>`;
3. `Editor.vue` lê esse valor e o envia para `useYjsEditor` como parâmetro opcional da conexão colaborativa;
4. Após a inicialização, o query param é removido da URL para evitar reaplicação em refreshs internos;
5. O backend decide se o conteúdo do template pode ou não ser copiado para o documento de destino.

### Acesso por URL parametrizada

Formatos suportados:

- `/<documento>?pdf`
- `/<documento>?view`
- `/<documento>?raw`

Regras:

- Sem parâmetro especial, o comportamento padrão continua sendo edição colaborativa.
- Quando a [SPA interpreta a URL](../../frontend/src/components/DocumentRoute.vue), a prioridade é `pdf` > `view` > `raw`. Para uma nota protegida, ela solicita a senha antes de exibir o conteúdo.
- Em uma navegação HTTP direta na imagem de produção, o [Nginx](../../frontend/nginx.conf) encaminha o parâmetro `raw` ao backend antes de servir a SPA, mesmo que a consulta inclua outros parâmetros. A resposta é HTML com o texto escapado em `<pre>` ou HTTP 403 para acesso negado. Veja [acesso por URL](./security.md#acesso-parametrizado-por-url).

### Edição colaborativa

Na reconexão, `useYjsEditor` republica o estado local de presença para avançar o relógio do protocolo de awareness. Assim, os demais clientes podem exibir o colaborador novamente sem esperar a atualização periódica. O texto continua em `Y.Text("codemirror")` e o histórico local usa `Y.UndoManager`.

1. CodeMirror gera transaction local;
2. binding Yjs aplica update no CRDT local;
3. update é propagado por WebSocket;
4. demais clientes recebem merge automático (CRDT).

### Foco inicial e restauração após diálogos

1. `useYjsEditor.ts` cria o `EditorView` e agenda `focusEditorAtStart(view)` para aplicar foco e cursor na posição zero após a montagem do DOM;
2. `Editor.vue` captura a seleção corrente antes de abrir `LinkDialog`, `ImageDialog`, `LockDialog` ou `ProfileDialog`;
3. Os diálogos impedem o auto-retorno de foco do `DialogContent` com `@close-auto-focus.prevent`;
4. Ao cancelar ou concluir um diálogo sem inserir conteúdo no documento, `Editor.vue` reaplica a seleção salva e refoca o editor;
5. Ao inserir link ou imagem, o comando atualiza o documento e o editor é refocado preservando a seleção corrente resultante, posicionada após o conteúdo inserido.

### Export PDF

1. Usuário aciona export;
2. `export.ts` carrega `marked` + `html2pdf.js` sob demanda;
3. Markdown é renderizado em HTML;
4. Browser gera e baixa o PDF.

O alias de `html2pdf.js` em `vite.config.ts` carrega a entrada de código-fonte para usar o jsPDF do lockfile. A distribuição pré-compilada de html2pdf.js 0.14.0 inclui uma cópia de jsPDF 4.0.0. Após o build, `scripts/check-pdf-bundle.mjs` confere a versão nos arquivos JavaScript gerados e falha se faltar a identificação ou houver divergência.

## shadcn-vue (`src/components/ui/`)

Components copiados via CLI (`npx shadcn-vue@latest add`) para `src/components/ui/`. Não são dependência versionada — pertencem ao projeto e podem ser editados. A verificação operacional atual (`npm run shadcn:info` em `frontend/`) identifica o frontend como `vite`, usa `src/styles/base.css`, `tailwind.config.js` e reporta `tailwindVersion: v4`.

Contexto operacional: a configuração da CLI vive em `frontend/components.json`. Para inspecionar ou adicionar componentes, executar os comandos dentro de `frontend/` com `npx shadcn-vue@latest ...` ou scripts do pacote. Executar `npx shadcn@latest` na raiz do workspace produz falso negativo (`framework: Manual`) porque consulta a ferramenta/diretório errados para este projeto Vue.

| Diretório | Papel principal | Status |
|---|---|---|
| `ui/alert/` | Feedback inline com `Alert`, `AlertTitle`, `AlertDescription` | Instalado |
| `ui/alert-dialog/` | Confirmações bloqueantes e ações destrutivas | Instalado |
| `ui/avatar/` | Avatares e fallback visual de colaboradores | Instalado |
| `ui/badge/` | Badges e rótulos visuais compactos | Instalado |
| `ui/button/` | `Button` com variantes via `class-variance-authority` | Instalado |
| `ui/card/` | Containers visuais estruturados | Instalado |
| `ui/checkbox/` | Seleção booleana em formulários | Instalado |
| `ui/dropdown-menu/` | Menus de ações | Instalado |
| `ui/scroll-area/` | Área de rolagem | Instalado |
| `ui/dialog/` | Diálogos, overlay, header/footer e variações de conteúdo | Instalado |
| `ui/input/` | Campos de texto base | Instalado |
| `ui/label/` | Labels de formulário | Instalado |
| `ui/separator/` | Separadores visuais horizontais/verticais | Instalado |
| `ui/switch/` | Toggle booleano | Instalado |
| `ui/table/` | Estrutura tabular reutilizável | Instalado |

Dependência headless: `reka-ui` (gerencia focus trap, Escape, `aria-modal`, `role=dialog`, portal DOM).  
Utilidade de classes: `cn()` em `src/lib/utils.ts` (combina `clsx` + `tailwind-merge`).

## Barrel indexes

Todos os diretórios de módulos possuem barrel `index.ts` para centralizar exports:

- `cm-commands/index.ts` — registry central de comandos;
- `cm-extensions/index.ts` — tema e highlight;
- `cm-plugins/index.ts` — plugins reutilizaveis e keymaps estaticos; alguns keymaps contextuais podem permanecer fora do barrel quando sao consumidos diretamente por `useYjsEditor.ts`;
- `cm-utils/index.ts` — utilitários, snippet registry, math evaluator;
- `services/index.ts` — API, config, export, persistence, pdf-styles.

## Quando atualizar

Atualizar este módulo ao alterar:

- bootstrap de `frontend/index.html`, `frontend/src/main.ts` ou `frontend/vite.config.ts`;
- estratégia de manifest/service worker, fallback de navegação ou política de cache do shell estático;
- forma de carregamento e empacotamento da tipografia local do frontend;
- contratos entre `Editor.vue` e `cm-*`;
- props/eventos de `EditorHeader.vue` ou `EditorToolbar.vue`;
- comportamento de foco/seleção entre `Editor.vue`, `useYjsEditor.ts` e diálogos associados;
- inicialização do editor/Yjs;
- composables e suas interfaces;
- interfaces públicas de `services/*`;
- componentes instalados em `src/components/ui/` (shadcn-vue);
- `frontend/components.json`, `src/styles/base.css` ou `tailwind.config.js` quando mudarem a integração do Tailwind CSS v4;
- estrutura de arquivos CSS, CSS Component Layer ou design tokens Tailwind;
- fluxos de acesso, edição ou export.
