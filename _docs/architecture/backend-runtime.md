# Backend Runtime (Express + WebSocket + Yjs)

[Voltar à arquitetura do DontPad](../ARCHITECTURE.md)

## Escopo

Este módulo cobre execução backend, contratos HTTP/WS, persistência CRDT, lock de documentos e responsabilidades de `server.ts` e `sync.ts`.

## Reinício em desenvolvimento

`make dev-backend` continua chamando `npm run dev` em `backend/`. O nodemon executa `ts-node src/server.ts` e observa TypeScript e JSON. O arquivo `backend/nodemon.json` exclui `db/**`, `document-locks.json` e `document-metadata.json` para que gravar dados não reinicie a API. A exclusão padrão de `node_modules` continua ativa. Se configurar outros caminhos de dados dentro do projeto, confira as exclusões.

O nodemon 3.1.14 pede minimatch ^10.2.1. A exceção npm para esse caminho usa 11.0.19, pois a linha 10 não inclui as correções de seleção de arquivos. Remova a exceção quando o nodemon aceitar uma versão corrigida e valide as exclusões e o reinício por mudança em um arquivo TypeScript. O runtime usa `npm ci --omit=dev` e inicia o JavaScript compilado.

## Donos

- Time de Desenvolvimento DontPad

## Arquivos-fonte principais

- `backend/src/server.ts`
- `backend/src/sync.ts`

### Dados persistentes

O [código de persistência](../../backend/src/sync.ts) resolve os caminhos abaixo a partir de `backend/db/` em desenvolvimento. Na imagem, o [entrypoint](../../deploy/entrypoint.sh) fixa os três caminhos no volume externo montado em `/usr/src/app/db`.

| Caminho relativo | Variável | Conteúdo |
| --- | --- | --- |
| `yjs-data/` | `YJS_DB_PATH` | Estado e atualizações Yjs em LevelDB |
| `document-locks.json` | `DOCUMENT_LOCKS_FILE` | Bloqueios por documento |
| `document-metadata.json` | `DOCUMENT_METADATA_FILE` | Metadados dos documentos |

## Arquitetura de execução

- Processo Node único com Express + WebSocketServer;
- `server.ts` expõe rotas REST e delega sync/auth WS para `sync.ts`;
- `sync.ts` integra `y-websocket` e `y-leveldb`.

### Inicialização e parada em produção

Na imagem, o supervisor executa `node dist/server.js` com `HOST=127.0.0.1`, `PORT=1234` e `DONTPAD_STRICT_STORAGE=1`. Antes de escutar, o servidor exige uma senha mestra, ambos os índices JSON íntegros e graváveis, o arquivo CURRENT e acesso ao LevelDB existente com criação desativada. O Nginx aguarda a API. Uma falha assíncrona de gravação Yjs faz `GET /api/health` devolver HTTP 503 e `{"status":"error"}`. Investigue o banco antes de reiniciar. O retorno saudável continua HTTP 200 e `{"status":"ok"}`.

Em SIGTERM ou SIGINT, o processo deixa de aceitar conexões, aguarda as salas em abertura e encerra os sockets. Aguarda as mutações HTTP e atualizações Yjs em curso antes de fechar o banco. Para backup consistente, confirme a parada do escritor conforme [operações](./deploy-operations.md).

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

O servidor usa Express 5. As rotas da API precedem o fallback HTML. `GET /api/health` e `GET /api/client-info` são públicos. O middleware CORS roda antes do parser de JSON e responde ao preflight com 204.

- `GET /{*documentId}` com `?raw` retorna HTML com texto escapado e `X-Robots-Tag: index, follow` em caso de sucesso. Sem credencial válida, um documento protegido retorna 403 em HTML. Sem `raw`, a requisição segue para o próximo handler (404 no backend). A raiz usa `default`. O curinga nomeado do Express 5 retorna segmentos decodificados, reunidos com `/` antes da normalização existente.
- O parser de query continua em `extended` para preservar o tratamento de parâmetros repetidos e com colchetes. Cada rota lê a query uma vez. IDs não escalares resultam em 400 nas leituras por ID e senhas não escalares não autorizam o acesso.
- `express.json()` pode deixar o corpo ausente. As rotas validam os campos antes de usá-los. JSON malformado retorna 400 e conteúdo acima de 100 KiB retorna 413, em HTML pelo handler padrão. O body-parser 2 também aceita Brotli (`Content-Encoding: br`), antes rejeitado com 415. O mesmo limite se aplica aos dados descomprimidos em Brotli, gzip e deflate. Codificação sem suporte retorna 415.
- Os handlers assíncronos mantêm as respostas de erro específicas de cada rota. Rejeições não capturadas seguem para o middleware de erro do Express 5. O upgrade WebSocket continua no servidor HTTP, fora do roteador.

Endpoints administrativos exigem `x-docs-password` quando há senha mestra configurada.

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

- O [frontend](../../frontend/src/services/config.ts) usa a origem da página com `/api` em produção, salvo se o build definir `VITE_BACKEND_WS_URL`. Em desenvolvimento, usa `ws://localhost:1234`.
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
