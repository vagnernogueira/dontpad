# Deploy e operações

[Voltar à arquitetura do DontPad](../ARCHITECTURE.md)

## Uma imagem e um volume externo

O [Dockerfile.dontpad](../../Dockerfile.dontpad) usa o contexto raiz e lockfiles separados. Compila o Vue e o TypeScript, instala as dependências de produção em Alpine e preserva a versão de Node de [delivery.json](../../delivery.json). O [supervisor](../../deploy/supervisord.conf) inicia um único Node em `127.0.0.1:1234` interno e o [Nginx](../../frontend/nginx.conf) serve a SPA, a API e o WebSocket. Somente o Nginx recebe portas publicadas. A CLI tem [distribuição independente](../../cli/README.md).

O [Compose](../../docker-compose.yml) exige o volume externo `dontpad_yjs_data` em `/usr/src/app/db`. Ele guarda `yjs-data/`, `document-locks.json` e `document-metadata.json` juntos. Mantenha o mesmo usuário Podman rootless e um único escritor. A imagem exige montagem RW, senha mestra e banco existente com os dois índices válidos. Em uma falha, examine `make logs` e a origem do volume antes de tentar novamente.

## Build e operação local

Use GNU Make, Git, Bash, jq e Podman. A operação da stack também requer podman-compose, Python 3 e python-dotenv. A reversão para a stack antiga lê o manifesto com PyYAML. Instale os pacotes web conforme o [README](../../README.md). Use a versão de Node indicada em [delivery.json](../../delivery.json) para reproduzir a validação web.

- `make dev` inicia os dois processos de desenvolvimento. `make dev-backend` e `make dev-frontend` permitem executá-los separadamente.
- `make check` verifica versões, lint, testes e builds. `make build` acrescenta a imagem e `make test-image`. Use `make build-local` para empacotar separadamente.
- A imagem local padrão é `localhost/dontpad:<sha-curto>`. Para identificação precisa use um checkout limpo e confirme a revisão OCI e o ID. O formato Docker no Podman preserva o HEALTHCHECK.
- `make test-image IMAGE=...` cria um volume aleatório, sem rede externa, testa a aplicação antes e depois de um reinício e remove apenas os recursos do ensaio. `backend/scripts/check-leveldb-compat.sh "$ANTIGA" "$NOVA"` alterna as imagens sobre outra base descartável. Rode ambos antes de trocar o runtime. A extensão nativa `classic-level` precisa ser compatível com musl e a arquitetura de destino.

O [Dockerfile](../../Dockerfile.dontpad) separa a compilação da SPA, a compilação do servidor e a instalação das dependências de produção com `npm ci --omit=dev`. O build da SPA inclui o pacote local em `frontend/vendor` e usa `--legacy-peer-deps`. Valide também com `npm ci` sem essa opção, como faz o [workflow de PR](../../.github/workflows/pr.yml), para detectar incompatibilidades de plugins.

### Instalação nova

Crie `.env` a partir de `.env.example` apenas se ainda não existir. Restrinja sua leitura e defina `DOCUMENTS_MASTER_PASSWORD` exclusiva. A [operação](../../scripts/stack.py) aceita `DONTPAD_ENV_FILE` ou a senha no ambiente e passa somente a chave necessária em execução. O valor não faz parte do build.

```bash
make build
make init-data    # somente se o volume ainda não existe
make run-local
make status
```

Em uma instalação existente, omita `init-data`. Esse alvo exige uma imagem local e falha se o nome de volume já existir. Para testar o Compose em paralelo, defina juntos `DONTPAD_NAME`, `DONTPAD_VOLUME`, `DONTPAD_PORT` e uma credencial de teste. Repita os mesmos parâmetros em todos os comandos.

### Troca de revisão com dados existentes

Registre `make status` e guarde a referência anterior. Confirme o backup e a disponibilidade da imagem de reversão. O [script de deploy](../../scripts/stack.py) serializa as trocas e verifica o volume, a presença da senha, a imagem e os demais usuários do volume antes de parar o contêiner atual.

Para instalar um build local, execute os comandos abaixo na raiz de um checkout limpo, após instalar as dependências. O alvo `run-local` usa a imagem local sem fazer pull. Confira se a revisão impressa por `make status` coincide com `git rev-parse HEAD`.

```bash
make build
make run-local IMAGE="localhost/dontpad:$(git rev-parse --short HEAD)"
make status
```

- Para uma versão única já publicada, execute `make run VERSION=X.Y.Z` ou `make run VERSION=sha256:<digest>`. A versão é explícita. As imagens separadas publicadas até v1.1.4 servem apenas para reversão da transição.
- `make status` confere ID, revisão, portas, montagem, exclusividade, API e SPA. Repetir a ativação com a mesma configuração e imagem preserva o contêiner. `make stop` aguarda o encerramento e remove apenas o contêiner.
- Em caso de falha, interrompa o tráfego e reative a imagem anterior pelo mesmo alvo com a referência registrada. Preserve o volume atual para manter as gravações mais recentes.

### Saúde e agendamento

`make status` consulta o estado atual. O [healthcheck da imagem](../../deploy/health.sh) passa pelo Nginx e verifica se `/api/health` devolve `{"status":"ok"}` e se a raiz contém o elemento `app`. O intervalo é de 30 segundos, com timeout de 5 segundos, carência inicial de 10 segundos e três tentativas. Se a persistência falhar, investigue o HTTP 503 e os [logs do backend](./backend-runtime.md#inicialização-e-parada-em-produção) antes de reiniciar.

No VPS com Podman rootless e systemd, confira o agendamento na conta que iniciou o serviço. O nome da unidade acompanha o ID completo do contêiner e muda a cada recriação.

```bash
id=$(podman inspect --format '{{.Id}}' dontpad)
systemctl --user show "$id.timer" -p ActiveState -p LastTriggerUSec
systemctl --user show "$id.service" -p ExecMainStatus -p Result
podman inspect --format '{{.State.Health.Status}}' dontpad
```

Repita a consulta depois de um intervalo. Confirme que o horário avançou, o serviço terminou com código zero e a saúde está em `healthy`. A execução manual do healthcheck por si só não comprova o agendamento.

Se o timer faltar, confira o journal do usuário e a conectividade de `$XDG_RUNTIME_DIR/systemd/private`. No incidente de 24/12/2026, o D-Bus respondia, mas o socket privado recusava conexões. A recuperação do gerenciador de usuário com `systemctl --user daemon-reexec` restabeleceu o socket. Após corrigir o gerenciador, recrie o contêiner com `make stop` e o alvo de ativação da mesma imagem se o timer continuar ausente. No VPS, execute `systemd-analyze` pelo PATH para usar o isolamento de runtime instalado pela automação do host. O serviço depende apenas do timer nativo do Podman.

## Proxy e compatibilidade

Caddy termina TLS e conserva o Host nos dois domínios. O segundo host entrega o backend integral, incluindo 404 fora da API. Troque o nome no segundo servidor do Nginx se precisar dessa separação em outro domínio.

```caddyfile
dontpad.vagnernogueira.com, dontpadsrv.vagnernogueira.com {
    reverse_proxy 127.0.0.1:8080
}
```

A instalação atual publica apenas `127.0.0.1:8080`. A porta `1234` do host só é necessária durante a migração de um proxy antigo. Nesse caso, use `make run-local IMAGE=... DONTPAD_LEGACY_PORT=1234`. O [arquivo complementar](../../deploy/legacy-port.yml) encaminha essa porta à 8081 do Nginx. Atualize o proxy após validar os dois caminhos. Retire a publicação complementar ativando a mesma imagem sem o parâmetro depois de confirmar a configuração persistente do Caddy e a ausência de clientes locais nessa porta.

O frontend usa [mesma origem](../../frontend/src/services/config.ts) por padrão. HTTP recebe o domínio sem `/api` e WebSocket recebe `/api`. Se necessário, passe `VITE_BACKEND_HTTP_URL` e `VITE_BACKEND_WS_URL` no ambiente do build. O Dockerfile também aceita os argumentos `VITE_API_URL` e `VITE_WS_URL` do workflow compartilhado. A configuração do contêiner em execução não altera o JavaScript já compilado.

O servidor encaminha `/api`, upgrades WebSocket inclusive em caminhos diretos usados pela CLI e URLs com `?raw`. Teste dois editores, leitura e escrita pela CLI, Explorer, templates, `?view`, `?pdf`, `?raw`, reconexão e autenticação. Uma senha inválida deve produzir HTTP 403 e fechamento WS 4403. Proteja parâmetros de consulta também nos logs do proxy externo.

### Cache do service worker

O arquivo `frontend/nginx.conf` envia `Cache-Control: no-store, no-cache, must-revalidate` para `/sw.js`, inclusive com parâmetros de consulta. O nome do script é fixo e o conteúdo pode mudar em cada release. A regra preserva o cache dos assets com hash, do manifesto e do HTML.

O build usa `inlineWorkboxRuntime: true` para incluir o runtime do service worker no próprio `sw.js`. Assim, a instalação do worker independe de um segundo arquivo `workbox-*.js` na raiz. O cliente `workbox-window` segue como asset versionado. O fallback de navegação continua restrito a `/` e `/explorer`.

O frontend fixa glob 15.0.9 apenas para workbox-build 7.4.1 e js-beautify 1.15.4. Fixa minimatch 11.0.19 para editorconfig 1.0.7 e @vue/language-core 2.2.12. As faixas originais não incluem as correções de seleção e exclusão de arquivos. Reavalie cada exceção ao atualizar o respectivo pai. Confira `npm ls glob minimatch`, padrões de exclusão em caminhos com espaços e chaves, tipos dos templates e a lista de URLs do precache em `dist/sw.js`.

Após `npm run build`, execute `bash scripts/check-sw-cache.sh` em `frontend/` com Docker ou use `CONTAINER_ENGINE=podman bash scripts/check-sw-cache.sh`. A CI confere os bytes e cabeçalhos em um nginx descartável.

Em uma publicação atrás de CDN, compare o SHA-256 de `sw.js` na imagem, na origem e na borda. Confira também `Cache-Control`, `Age` e o estado do cache. Se uma regra da CDN continuar armazenando o script, configure o bypass apenas para o host do frontend e o caminho exato `/sw.js`. Uma resposta antiga já armazenada pode exigir invalidação pontual. Valide a atualização em um perfil com o worker anterior, fechando as abas controladas após a instalação, e em um perfil limpo.

## Backup, recuperação e primeira migração

1. Registre IDs, digests, configuração protegida, contagem de documentos, conteúdo, metadados e bloqueios sem registrar valores sensíveis. Suspenda o tráfego e aguarde a sincronização. Pare a versão ativa pelo Makefile apropriado e confirme que `podman ps --filter volume=dontpad_yjs_data` não mostra nenhum escritor.
2. Exporte o volume inteiro, confira o checksum e guarde o arquivo em local protegido. O ZIP do Explorer exporta Markdown. A recuperação exige também o estado Yjs e os dois índices JSON.
3. Restaure em um **volume novo**. Valide o conteúdo e o estado Yjs com as duas imagens em sequência. Use um ambiente sem acesso público. Preserve o volume original.

```bash
set -eu
umask 077
mkdir -p "$HOME/tmp"
dir=$(mktemp -d "$HOME/tmp/dontpad-backup-XXXXXXXX")
test -z "$(podman ps -q --filter volume=dontpad_yjs_data)"
podman volume export -o "$dir/db.tar" dontpad_yjs_data
(cd "$dir" && sha256sum db.tar > db.sha256 && sha256sum -c db.sha256)
restore=$(podman volume create)
podman volume import "$restore" "$dir/db.tar"
```

Na primeira migração, mantenha o manifesto antigo por digest e seu arquivo de ambiente protegido. Suba a imagem única no volume original, inicialmente com a porta complementar. Compare o inventário e teste as duas rotas antes de liberar. Para voltar à stack dupla, restaure a rota antiga do Caddy e execute `make rollback-legacy LEGACY_COMPOSE=/caminho/absoluto/stable.yml`. Confira imagem, montagem, API, SPA, escrita e bloqueios. Em suspeita de corrupção isole o original, reconcilie alterações posteriores ao backup e só então aponte para a restauração validada. Evite remoção de volumes, limpeza por etiqueta e trocas de proprietário.

## Publicação web

[Delivery](../../.github/workflows/delivery.yml) valida PR, main e execuções manuais. O [workflow de PR](../../.github/workflows/pr.yml) complementa a cobertura com Node 24 e a CLI. O [contrato web](../../delivery.json) usa `Dockerfile.dontpad` e uma saída em `ghcr.io/vagnernogueira/dontpad`.

Prepare o PR com `bash scripts/bump-version.sh app X.Y.Z --prepare` ou a variante `X.Y.Z-rc.N`. A versão do backend e frontend, seus lockfiles e `versions/dontpad.txt` devem coincidir. Após integração e validação, somente para uma publicação autorizada, use `--publish` na mesma versão e na revisão da main. O push da tag `v*` aciona os testes por digest. Uma RC preserva os aliases estáveis. Confira o manifesto da release. O fluxo `cli-v*` publica apenas os binários e checksums da CLI.
