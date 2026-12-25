[![release](https://img.shields.io/badge/release-v0.2.0-blue)](https://github.com/vagnernogueira/dontpad/releases)

# Dontpad CLI

CLI para leitura, exportação, criação e atualização de documentos Markdown em uma
instância self-hosted do [Dontpad](https://github.com/vagnernogueira/dontpad),
reutilizando os mesmos contratos HTTP e WebSocket/Yjs do editor web.

O módulo `cli/` é um pacote Node.js isolado, sem dependência de workspace npm na raiz
e sem impacto direto nos pacotes `frontend/` e `backend/`.

## Pré-requisitos

- Node.js 24+ para executar os bundles via Node. Para compilar com tsup 9 use Node 24.11+ na linha 24 ou Node 26+. O CI testa as linhas 24 e 26, e a release usa Node 26.15.1 para o build.
- npm 10+ (apenas para build a partir do código-fonte)

## Instalação

### Via npm (Node.js runtime)

```bash
cd cli
npm install
```

### Via GitHub Release (binário standalone, sem Node.js)

Baixe o binário da [página de releases](https://github.com/vagnernogueira/dontpad/releases) —
procure pela tag `cli-v*` mais recente. Cada release publica artefatos para as três
plataformas suportadas:

| Plataforma     | Artefato                     | SHA-256                          |
|----------------|------------------------------|----------------------------------|
| Linux x64      | `dontpad-linux-x64`          | `dontpad-linux-x64.sha256`       |
| macOS arm64    | `dontpad-darwin-arm64`       | `dontpad-darwin-arm64.sha256`    |
| Windows x64    | `dontpad-win-x64.exe`        | `dontpad-win-x64.exe.sha256`     |

**Linux / macOS:**

```bash
# Download do binário (substitua X.Y.Z pela versão desejada)
curl -LO https://github.com/vagnernogueira/dontpad/releases/download/cli-vX.Y.Z/dontpad-linux-x64

# Verificação da soma SHA-256
curl -LO https://github.com/vagnernogueira/dontpad/releases/download/cli-vX.Y.Z/dontpad-linux-x64.sha256
sha256sum -c dontpad-linux-x64.sha256

# Tornar executável e mover para o PATH
chmod +x dontpad-linux-x64
sudo mv dontpad-linux-x64 /usr/local/bin/dontpad
```

Para macOS arm64, troque `linux-x64` por `darwin-arm64`.

**Windows (PowerShell):**

```powershell
# Download do binário (substitua X.Y.Z pela versão desejada)
Invoke-WebRequest -Uri "https://github.com/vagnernogueira/dontpad/releases/download/cli-vX.Y.Z/dontpad-win-x64.exe" -OutFile "dontpad.exe"

# Verificação da soma SHA-256
Invoke-WebRequest -Uri "https://github.com/vagnernogueira/dontpad/releases/download/cli-vX.Y.Z/dontpad-win-x64.exe.sha256" -OutFile "dontpad.exe.sha256"
Get-FileHash dontpad.exe -Algorithm SHA256 | Select-Object -ExpandProperty Hash
Get-Content dontpad.exe.sha256
```

Após a instalação, verifique:

```bash
dontpad --version
```

## Build e execução (a partir do código-fonte)

```bash
cd cli
npm run build
npm start -- --help
```

Durante o desenvolvimento, deixe `npm run dev` em um terminal para recompilar a cada alteração. Em outro terminal na pasta `cli/`, use `npm start -- --help` para executar o bundle.

### Binários standalone (build local)

Para compilar executáveis autossuficientes (sem dependência do Node.js em runtime):

```bash
cd cli
npm run build
npm run build:binary
```

O binário standalone incorpora o runtime do Bun. Atualizar o Node usado na compilação do TypeScript não muda esse runtime. O workflow `cli-release.yml` compila `dist/index.js` em cada plataforma. O script local usa `dist/index.cjs`.

O script em `cli/scripts/build-binary.mjs` requer o Bun no PATH. Ele usa
`bun build --compile` para gerar os binários das três plataformas na raiz do pacote.

A versão exibida por `--version` é embutida em tempo de build pelo `tsup`, então
cada binário reporta sua própria versão mesmo sem um `package.json` adjacente.

## Uso

### Ajuda

```bash
dontpad --help
dontpad cli update --help
dontpad get --help
dontpad update --help
dontpad create --help
dontpad config --help
```

### Configuração

O CLI persiste sua configuração em `${XDG_CONFIG_HOME}/dontpad/cli.json` ou
`~/.config/dontpad/cli.json`.

```bash
dontpad config set --base-url https://dontpad.example.com
dontpad config set --base-url https://dontpad.example.com --master-password minha-senha
dontpad config show
dontpad config path
```

### Leitura e exportação

```bash
dontpad get me/todo
dontpad get https://dontpad.example.com/me/todo --output ./tmp/todo.md --no-print
dontpad get secreto/roadmap --password 1234
```

### Atualização de conteúdo

```bash
dontpad update me/todo --file ./tmp/todo.md
printf '# Atualizado pelo CLI\n' | dontpad update me/todo --stdin
```

O CLI usa `y-websocket` 3.1 e compartilha o protocolo Yjs com o servidor 1.5. A criação e a atualização comparam o texto recebido por WebSocket com a leitura HTTP inicial. Em servidores antigos, o CLI aguarda o conteúdo salvo quando a primeira sincronização chega vazia. Se houver divergência, leia novamente o documento e revise as edições antes de repetir o comando. Essa verificação não torna a substituição atômica. Edições simultâneas podem ser mescladas pelo Yjs durante a escrita.

### Criação de documento

```bash
dontpad create drafts/nova-nota
dontpad create drafts/nova-nota --content '# Rascunho\n'
```

### Auto-update do binário (standalone)

> Disponível apenas no binário standalone compilado (não em instalações via npm).

O subcomando `cli update` verifica a página de releases em busca de uma tag `cli-v*`
mais recente que a versão local, baixa o artefato da plataforma atual, verifica a
soma SHA-256 e substitui o binário atomicamente:

```bash
# Apenas verificar se há nova versão
dontpad cli update --check-only

# Atualizar (com confirmação interativa)
dontpad cli update

# Atualizar sem confirmação (automação)
dontpad cli update --yes

# Reinstalar a versão atual
dontpad cli update --force --yes
```

**Segurança:**

- A URL do asset é validada contra o padrão canônico de release do repositório.
- O checksum SHA-256 é baixado separadamente e verificado.
- A substituição é atômica no mesmo filesystem; o binário anterior é preservado
  como `<binary>.bak` e restaurado em caso de falha.
- Em Windows, o auto-update é desabilitado porque um `.exe` em execução não pode
  ser substituído atomicamente.

### Skill para agentes (catálogo externo)

A skill `dontpad-cli` é mantida exclusivamente no catálogo
[vagnernogueira/agent-skills](https://github.com/vagnernogueira/agent-skills), em
`skills/dontpad-cli`. Use o `skillctl` conforme as instruções do catálogo para
instalar, sincronizar e validar a skill para seu cliente de agentes.

O CLI não distribui nem gerencia skills. O grupo `dontpad skill` foi removido;
instalação e atualização da skill passam pelo catálogo, independentemente da
versão do executável. Instalações e metadados legados não são removidos ou migrados
pelo executável: siga o procedimento de adoção do catálogo com `skillctl`.
Releases antigas permanecem como histórico; seus pacotes de skill não são a
origem para novas instalações.

### Publicação do executável

A release `cli-vX.Y.Z` publica somente os três binários da tabela de instalação e
seus três checksums `.sha256`. Não há pacote de skill ou companion obrigatório.
A partir da raiz do repositório, prepare a versão na branch do PR:

```bash
bash scripts/bump-version.sh cli X.Y.Z --prepare
```

Após CI e integração em `main`, o responsável pela publicação executa:

```bash
bash scripts/bump-version.sh cli X.Y.Z --publish
```

O workflow `cli-release.yml` valida os executáveis e checksums e publica a release
sem mudar o Latest do aplicativo web. Instale somente o binário da sua plataforma
seguindo a seção de instalação acima; `dontpad cli update` continua atualizando
somente esse executável.

## Contratos reutilizados

Use a origem pública da aplicação como `--base-url`, sem acrescentar `/api`. A [imagem única](../_docs/ARCHITECTURE.md#produção-no-vps) recebe HTTP e WebSocket pela mesma porta do Nginx. Ao executar a CLI no host do Podman, use `http://127.0.0.1:8080`. Com `make dev-backend`, use `http://localhost:1234`.

A CLI reutiliza os contratos do editor.

- `GET /api/document-content`
- `GET /api/public-document-content`
- fluxo de sync Yjs via WebSocket com `WebsocketProvider`

## Validação recomendada

Execute os comandos em uma sessão com `XDG_CONFIG_HOME` isolado. O exemplo pressupõe o backend de desenvolvimento em execução.

```bash
(
  set -eu
  cd cli
  mkdir -p "$HOME/tmp"
  work=$(mktemp -d "$HOME/tmp/dontpad-cli.XXXXXXXX")
  trap 'rm -r -- "$work"' EXIT
  export XDG_CONFIG_HOME="$work/config" TMPDIR="$work"
  npm ci
  npm run lint
  npm test
  npm run build
  npm start -- config set --base-url http://localhost:1234
  npm start -- --help
)
```
