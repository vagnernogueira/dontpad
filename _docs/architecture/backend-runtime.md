# Backend Runtime (Express + WebSocket + Yjs)

## Escopo

Este módulo cobre execução backend, contratos HTTP/WS, persistência CRDT, lock de documentos e responsabilidades de `server.ts` e `sync.ts`.

## Donos

- Time de Desenvolvimento DontPad

## Arquivos-fonte principais

- `backend/src/server.ts`
- `backend/src/sync.ts`
- `backend/db/document-locks.json`
- `backend/db/document-metadata.json`
- `backend/db/yjs-data/`

## Arquitetura de execução

- Processo Node único com Express + WebSocketServer;
- `server.ts` expõe rotas REST e delega sync/auth WS para `sync.ts`;
- `sync.ts` integra `y-websocket` e `y-leveldb`.

## Responsabilidades por módulo

### `server.ts`

- Boot de `Express` com `cors()` e `express.json()`;
- Criação de servidor HTTP e acoplamento WebSocket;
- Exposição das rotas de saúde, listagem, templates públicos, conteúdo administrativo, conteúdo público por URL parametrizada, rename, delete, lock e access;
- Delegação da validação de acesso e persistência para `sync.ts`.

### `sync.ts`

- Persistência incremental CRDT em LevelDB (`yjs-data`);
- Gestão de lock e metadados (memória + disco);
- Controle de estado de documento aberto por sessões WS;
- Hash de senha com `scrypt` + comparação `timingSafeEqual`;
- Wrapper de `setupWSConnection` com gate de autorização para docs lockados e aplicação opcional de template na primeira conexão.

## Contratos HTTP

Endpoints administrativos exigem header `x-docs-password` (senha mestra válida):

- `GET /api/health`
- `GET /api/documents`
- `GET /api/documents/backup` gera `dontpad-backup.zip` em memória com JSZip e DEFLATE. A exportação contém o texto dos documentos em arquivos Markdown. Para rollback, preserve separadamente o volume completo com o backend parado, incluindo o estado Yjs e os metadados dos locks.
- `GET /api/document-content?documentId=...`
- `POST /api/documents/rename`
- `DELETE /api/documents`

Endpoint público de templates:

- `GET /api/document-templates`
	- retorna apenas documentos sob `/_tmpl/`;
	- não exige `x-docs-password`;
	- resposta: `{ templates: string[] }`.

Endpoint de conteúdo para modos por URL parametrizada (sem `x-docs-password`):

- `GET /api/public-document-content?documentId=...&password=...`
	- se documento não estiver travado: retorna conteúdo;
	- se documento estiver travado: exige senha válida do documento;
	- senha inválida: `403` com `invalid_password`.

Endpoints de lock/acesso:

- `GET /api/document-lock?documentId=...`
- `POST /api/document-lock`
- `DELETE /api/document-lock`
- `POST /api/document-access`

## Contrato WebSocket

- Frontend conecta no endpoint base de `VITE_BACKEND_WS_URL`;
- Nome do documento é derivado do path;
- Para documento lockado, handshake exige `password` na query;
- Handshake pode receber `template` na query para solicitar cópia inicial de conteúdo;
- O template só é aplicado se o documento de destino estiver vazio e o nome solicitado existir sob `/_tmpl/`;
- Senha inválida fecha conexão com código `4403`.

## Fluxos críticos

### Handshake autorizado

1. Cliente conecta em `/api/<doc>?password=...`;
2. `server.ts` repassa para `setupWSConnection`;
3. `sync.ts` normaliza `docName` e valida lock/senha;
4. conexão é aceita ou recusada (`4403`).

### Aplicação de template

1. Cliente pode conectar em `/api/<doc>?template=_tmpl/<template>`;
2. `sync.ts` valida se o nome informado pertence ao diretório de templates;
3. O backend verifica se o documento de destino está vazio;
4. Se estiver vazio, copia o conteúdo do template para o documento antes de prosseguir com a sessão colaborativa;
5. Se o documento já tiver conteúdo, a sessão segue normalmente sem sobrescrever dados existentes.

### Persistência incremental

1. Update Yjs é gerado;
2. Hook de bind registra update;
3. `storeUpdate(docName, update)` persiste em LevelDB;
4. estado é restaurado no próximo bind.

## Compatibilidade do armazenamento

O backend usa `y-websocket` 1.5.4 por depender de `bin/utils` e registra seu próprio adaptador com `setPersistence`. Como essa biblioteca inicia `bindState` sem aguardar a Promise, o servidor adia a entrega das mensagens ao Yjs até carregar o documento e registrar o listener de atualizações. As conexões de uma mesma sala compartilham a leitura inicial. A última desconexão descarta a leitura pendente. Durante a abertura, o socket continua processando fechamentos. A fila transitória aceita até 128 mensagens e 1 MiB por conexão. Acima desses limites, a conexão fecha com código 1009. Se a inicialização falhar, o servidor encerra a conexão para evitar sincronizar um documento vazio.

A persistência da aplicação usa `y-leveldb` 0.2.0 com `level` 8. A dependência opcional 0.1.2 de `y-websocket` permanece aninhada. Não configure `YPERSISTENCE`, pois isso ativaria o armazenamento próprio da biblioteca. Use `YJS_DB_PATH`. As chaves de updates e metadados continuam no formato `v1` e os vetores usam `v1_sv`.

Para validar uma troca, execute na raiz com imagens locais do backend identificadas por digest.

```bash
backend/scripts/check-leveldb-compat.sh "$IMAGEM_ANTERIOR" "$IMAGEM_CANDIDATA"
```

O script usa Podman por padrão, aceita `CONTAINER_ENGINE=docker` e cria um volume descartável. Alterna quatro aberturas entre imagens, verifica leitura, escrita, exclusão de caracteres, compactação, metadados e vetores. Valide também os locks e o arquivo de metadados da aplicação, que ficam fora do LevelDB. Antes de uma troca real, faça backup frio verificado de todo o volume. Ao reverter imagens, mantenha o volume atual para preservar as escritas recentes.

## Decisões arquiteturais

- **LevelDB + y-leveldb:** simplicidade de operação self-hosted;
- **Lock metadata em JSON:** transparência e portabilidade;
- **API + WS no mesmo processo:** menos complexidade e menor latência interna.

## Limitações conhecidas

- Lock metadata local dificulta multi-réplica sem storage compartilhado;
- Observabilidade ainda sem stack estruturada completa (métricas/tracing);
- Rate limiting HTTP não nativo.

## Quando atualizar

Atualizar este módulo ao alterar:

- contratos de rotas `/api/*`;
- handshake/autorização WS;
- mecanismo de persistência CRDT;
- estratégia de lock/senha mestre.
