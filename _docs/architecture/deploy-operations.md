# Deploy e Operações

[Voltar à arquitetura do DontPad](../ARCHITECTURE.md)

## Escopo

Documenta execução local, build, deploy conteinerizado, variáveis de ambiente, publicação em produção e os artefatos estáticos relevantes do frontend, incluindo PWA e tipografia local.

## Donos

- Time de Desenvolvimento DontPad

## Arquivos-fonte principais

Consulte o [Makefile](../../Makefile), o [Compose](../../docker-compose.yml), o [workflow de imagens](../../.github/workflows/docker-publish.yml) e a [resolução de URLs](../../frontend/src/services/config.ts).

## Execução local

- `make build` executa os testes dos pacotes, recompõe as imagens e produz o bundle do frontend com `manifest.webmanifest`, `sw.js`, ícones PWA e fontes `.woff2` locais;
- `make dev-backend` para API/WS;
- `make dev-frontend` para SPA;
- `make run` / `make stop` para stack conteinerizada.

## Docker Compose

Serviços principais:

- `backend`: expõe `127.0.0.1:1234`, usa volume `yjs_data`, recebe `PORT` e `DOCUMENTS_MASTER_PASSWORD`;
- `frontend`: expõe `127.0.0.1:8080`, depende do backend, serve o bundle estático com `manifest.webmanifest`, `sw.js`, ícones PWA e tipografia local, e encaminha `/api` e acessos `?raw` para o backend.

## Imagens e configuração da instância

Em uma instalação nova, copie `.env.example` para `.env` na raiz e defina uma senha mestra exclusiva. Use `make run` para iniciar a pilha do Compose e `make stop` para encerrá-la preservando o volume. O Compose aponta por padrão para `latest` no GHCR. Confira a imagem escolhida antes de subir a pilha, inclusive se acabou de executar `make build`.

O workflow publica versões `v*` e atualiza `latest` em versões estáveis. Para inspecionar as imagens, use Podman ou substitua `podman` por `docker`.

```bash
podman pull ghcr.io/vagnernogueira/dontpad-backend:latest
podman pull ghcr.io/vagnernogueira/dontpad-frontend:latest
```

**Opção A — URLs compiladas.** A imagem pública do frontend incorpora os endereços de produção definidos no build. Para outro domínio, configure `VITE_BACKEND_HTTP_URL` e `VITE_BACKEND_WS_URL` antes de gerar a imagem e selecione a imagem correspondente no Compose. Alterar o ambiente do contêiner em execução não reescreve o bundle. Com ambas vazias no build, o navegador usa a mesma origem e o caminho `/api` para WebSocket.

## Variáveis de ambiente críticas

- `DOCUMENTS_MASTER_PASSWORD`
- `VITE_BACKEND_HTTP_URL`
- `VITE_BACKEND_WS_URL`

Notas:

- `DOCUMENTS_MASTER_PASSWORD` é usada apenas pelo backend; o frontend não embute senha de acesso no build;
- recomendado usar senhas fortes e não reutilizar entre ambientes.

## Build backend

- Docker multi-stage com `node:26.15.1-alpine`;
- estágio builder compila TypeScript;
- os dois estágios usam `npm ci` com o lockfile. O runtime instala apenas dependências de produção e executa `npm start`.

Ao mudar a versão do Node ou do Alpine, valide o carregamento do módulo nativo do `classic-level` na arquitetura de destino. O Alpine usa musl. Não copie `node_modules` de um host com glibc. Antes do deploy execute `bash backend/scripts/check-leveldb-compat.sh "$IMAGEM_ANTERIOR" "$IMAGEM_CANDIDATA"` com referências por digest. O teste alterna as duas imagens sobre um volume descartável e verifica compactação, metadados e escritas após rollback.

## Build frontend

- Docker multi-stage com `node:26.15.1-alpine` no builder e `nginx:alpine` no runtime;
- estágio builder recebe `VITE_BACKEND_HTTP_URL` e `VITE_BACKEND_WS_URL` como `build args` e executa `npm ci --legacy-peer-deps`;
- `npm run build` gera o bundle Vite com `manifest.webmanifest`, `sw.js`, `robots.txt`, ícones públicos e assets tipográficos `.woff2` locais;
- estágio runtime copia `dist/` para o Nginx e aplica configuração de SPA com `try_files ... /index.html`, proxy de `/api` para o backend e bypass de `?raw` para o serviço Node.

### Cache do service worker

O arquivo `frontend/nginx.conf` envia `Cache-Control: no-store, no-cache, must-revalidate` para `/sw.js`, inclusive com parâmetros de consulta. O nome do script é fixo e o conteúdo pode mudar em cada release. A regra preserva o cache dos assets com hash, do manifesto e do HTML.

O build usa `inlineWorkboxRuntime: true` para incluir o runtime do service worker no próprio `sw.js`. Assim, a instalação do worker independe de um segundo arquivo `workbox-*.js` na raiz. O cliente `workbox-window` segue como asset versionado. O fallback de navegação continua restrito a `/` e `/explorer`.

O frontend fixa glob 15.0.9 apenas para workbox-build 7.4.1 e js-beautify 1.15.4. Fixa minimatch 11.0.19 para editorconfig 1.0.7 e @vue/language-core 2.2.12. As faixas originais não incluem as correções de seleção e exclusão de arquivos. Reavalie cada exceção ao atualizar o respectivo pai. Confira `npm ls glob minimatch`, padrões de exclusão em caminhos com espaços e chaves, tipos dos templates e a lista de URLs do precache em `dist/sw.js`.

Após `npm run build`, execute `bash scripts/check-sw-cache.sh` em `frontend/` com Docker ou use `CONTAINER_ENGINE=podman bash scripts/check-sw-cache.sh`. A CI confere os bytes e cabeçalhos em um nginx descartável.

Em uma publicação atrás de CDN, compare o SHA-256 de `sw.js` na imagem, na origem e na borda. Confira também `Cache-Control`, `Age` e o estado do cache. Se uma regra da CDN continuar armazenando o script, configure o bypass apenas para o host do frontend e o caminho exato `/sw.js`. Uma resposta antiga já armazenada pode exigir invalidação pontual. Valide a atualização em um perfil com o worker anterior, fechando as abas controladas após a instalação, e em um perfil limpo.

## Proxy reverso

Recomendado publicar frontend e backend via proxy para TLS e roteamento simples.

Exemplo (Caddy):

```caddyfile
dontpad.seusite.com {
  reverse_proxy localhost:8080
}

dontpadsrv.seusite.com {
  reverse_proxy localhost:1234
}
```

## Checklist operacional

- validar URLs HTTP/WS de produção;
- validar resposta de `manifest.webmanifest` e `sw.js` no frontend publicado;
- validar que o HTML servido pelo frontend não referencia `fonts.googleapis.com` nem `fonts.gstatic.com`;
- validar que o CSS publicado referencia `.woff2` locais emitidos em `dist/assets`;
- validar handshake WS em documento lockado;
- validar persistência em volume `yjs_data`;
- validar acesso ao Explorer com senha mestre;
- validar export Markdown/PDF em ambiente final.

## Quando atualizar

Atualizar este módulo ao alterar:

- topologia de deploy/compose;
- contratos de variáveis de ambiente;
- passos de run/build;
- artefatos estáticos servidos pelo frontend (manifest, service worker, ícones PWA, fontes locais);
- estratégia de proxy/domínios.

### Validação de PR e release candidata

O workflow `pr.yml` executa instalação limpa, lint, testes e build em Linux com Node 26.15.1 e Node 24 nos três pacotes. O job do CLI compila e executa com Bun os bundles local (`dist/index.cjs`) e de release (`dist/index.js`).

Os workflows de publicação usam Node 26.15.1. Ao atualizar a imagem base, confira a versão também em `pr.yml`, `docker-publish.yml` e `cli-release.yml`. Os testes de frontend desativam o WebStorage do Node apenas nos processos do Vitest com `--no-experimental-webstorage`. Assim o jsdom fornece o armazenamento de cada janela, sem depender de um arquivo compartilhado no host.

A partir do commit integrado e validado em `main`, uma tag anotada como `v1.1.3-rc.1` dispara `docker-publish.yml`. Verifique os dois digests no GHCR e confirme que `latest` permaneceu inalterada. O script `scripts/bump-version.sh` só aceita versões estáveis e já faz push. O fluxo `cli-v*` publica somente `dontpad-linux-x64`, `dontpad-darwin-arm64` e `dontpad-win-x64.exe`, cada um com seu `.sha256`. A skill `dontpad-cli` pertence exclusivamente ao catálogo `vagnernogueira/agent-skills` (`skills/dontpad-cli`) e é gerenciada por `skillctl`. Consulte [o guia do CLI](../../cli/README.md#publicação-do-executável) para preparação e publicação da versão.

Antes de promover, teste as imagens por digest em rede isolada com volume descartável e URLs de teste. O frontend publicado incorpora os endereços de produção. Intercepte HTTP e WebSocket no ambiente de teste ou faça um build local com URLs vazias e proxy de mesma origem. Valide edição entre dois navegadores, Explorer, download via `?pdf`, lock com recusa HTTP 403 e WS 4403 e recuperação do conteúdo e do lock após reinício.

Para backup consistente, bloqueie tráfego, pare frontend e backend e confirme que nenhum processo escreve no volume. Registre os digests em execução e exporte o volume inteiro com `podman volume export` em diretório protegido. Confira checksum e restaure em um volume novo com `podman volume import`. Verifique juntos `yjs-data/`, `document-locks.json` e `document-metadata.json`. Preserve separadamente a configuração protegida do deploy.

Para rollback, mantenha o tráfego suspenso, preserve o volume atual e recrie os dois serviços com os digests anteriores. Se precisar restaurar dados, use o volume novo verificado e reconcilie escritas posteriores ao backup antes de reabrir o tráfego. Confira saúde, edição, persistência e locks.
