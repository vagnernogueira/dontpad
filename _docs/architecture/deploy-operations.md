# Deploy e Operações

## Escopo

Documenta execução local, build, deploy conteinerizado, variáveis de ambiente, publicação em produção e os artefatos estáticos relevantes do frontend, incluindo PWA e tipografia local.

## Donos

- Time de Desenvolvimento DontPad

## Execução local

- `make build` executa os testes dos pacotes, recompõe as imagens e produz o bundle do frontend com `manifest.webmanifest`, `sw.js`, ícones PWA e fontes `.woff2` locais;
- `make dev-backend` para API/WS;
- `make dev-frontend` para SPA;
- `make run` / `make stop` para stack conteinerizada.

## Docker Compose

Serviços principais:

- `backend`: expõe `127.0.0.1:1234`, usa volume `yjs_data`, recebe `PORT` e `DOCUMENTS_MASTER_PASSWORD`;
- `frontend`: expõe `127.0.0.1:8080`, depende do backend, injeta `VITE_BACKEND_HTTP_URL` e `VITE_BACKEND_WS_URL`, serve o bundle estático com `manifest.webmanifest`, `sw.js`, ícones PWA e tipografia local, e encaminha `/api` e acessos `?raw` para o backend.

## Variáveis de ambiente críticas

- `DOCUMENTS_MASTER_PASSWORD`
- `VITE_BACKEND_HTTP_URL`
- `VITE_BACKEND_WS_URL`

Notas:

- `DOCUMENTS_MASTER_PASSWORD` é usada apenas pelo backend; o frontend não embute senha de acesso no build;
- recomendado usar senhas fortes e não reutilizar entre ambientes.

## Build backend

- Docker multi-stage com `node:24.22.1-alpine`;
- estágio builder compila TypeScript;
- estágio runtime instala dependências de produção e executa `npm start`.

## Build frontend

- Docker multi-stage com `node:24.22.1-alpine` no builder e `nginx:alpine` no runtime;
- estágio builder recebe `VITE_BACKEND_HTTP_URL` e `VITE_BACKEND_WS_URL` como `build args` e executa `npm ci --legacy-peer-deps`;
- `npm run build` gera o bundle Vite com `manifest.webmanifest`, `sw.js`, `robots.txt`, ícones públicos e assets tipográficos `.woff2` locais;
- estágio runtime copia `dist/` para o Nginx e aplica configuração de SPA com `try_files ... /index.html`, proxy de `/api` para o backend e bypass de `?raw` para o serviço Node.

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

O workflow `pr.yml` executa instalação limpa, lint, testes e build em Linux com Node 24 nos três pacotes. O job do CLI compila e executa com Bun os bundles local (`dist/index.cjs`) e de release (`dist/index.js`).

A partir do commit integrado e validado em `main`, uma tag anotada como `v1.1.3-rc.1` dispara `docker-publish.yml`. Verifique os dois digests no GHCR e confirme que `latest` permaneceu inalterada. O script `scripts/bump-version.sh` só aceita versões estáveis e já faz push. O fluxo `cli-v*` publica binários e skill separadamente.

Antes de promover, teste as imagens por digest em rede isolada com volume descartável e URLs de teste. O frontend publicado incorpora os endereços de produção. Intercepte HTTP e WebSocket no ambiente de teste ou faça um build local com URLs vazias e proxy de mesma origem. Valide edição entre dois navegadores, Explorer, download via `?pdf`, lock com recusa HTTP 403 e WS 4403 e recuperação do conteúdo e do lock após reinício.

Para backup consistente, bloqueie tráfego, pare frontend e backend e confirme que nenhum processo escreve no volume. Registre os digests em execução e exporte o volume inteiro com `podman volume export` em diretório protegido. Confira checksum e restaure em um volume novo com `podman volume import`. Verifique juntos `yjs-data/`, `document-locks.json` e `document-metadata.json`. Preserve separadamente a configuração protegida do deploy.

Para rollback, mantenha o tráfego suspenso, preserve o volume atual e recrie os dois serviços com os digests anteriores. Se precisar restaurar dados, use o volume novo verificado e reconcilie escritas posteriores ao backup antes de reabrir o tráfego. Confira saúde, edição, persistência e locks.
