# DontPad

> Edite uma nota Markdown com outras pessoas em tempo real pelo navegador.

## Visão Geral

Cada nota tem um endereço. Ao abrir o mesmo caminho, os participantes veem o mesmo texto e podem escrever juntos. O servidor salva as alterações automaticamente. A colaboração exige conexão com a instância do DontPad.

## Stack de Tecnologias

- **Editor** — Vue 3, TypeScript, Vite, CodeMirror 6, Tailwind CSS 4 e shadcn-vue.
- **Servidor** — Node.js, Express 5, WebSocket (`ws`) e LevelDB.
- **Colaboração** — Yjs, `y-websocket` e `y-codemirror.next`.
- **Terminal e operação** — CLI em TypeScript com Commander, Make, Podman e Compose.

## Principais Funcionalidades

- Edite texto e Markdown com cursores compartilhados. Use `Alt+Shift+T` para normalizar uma tabela.
- Organize notas em caminhos como `equipe/pauta` e comece a partir de um modelo.
- Proteja uma nota com senha, visualize o Markdown e exporte em PDF.
- Administre documentos no Explorer ou automatize leituras e edições pela CLI.

## Como Usar

1. Na página inicial de uma instância de teste, digite um nome novo, por exemplo `equipe/pauta-demo`. Mantenha `blank` selecionado e pressione **Enter**.
2. Escreva `Reunião de quinta`. Copie o endereço da barra do navegador e compartilhe com quem vai editar.
3. Abra o endereço em outra janela privada e acrescente ` às 10h` ao fim da linha.

As duas janelas devem mostrar **Reunião de quinta às 10h** sem recarregar. Um caminho já usado abre a nota existente. Quem tiver o link pode editar uma nota sem senha.

| Para consultar a mesma nota | Acrescente ao endereço |
| --- | --- |
| Ver a prévia formatada | `?view` |
| Ler o Markdown bruto | `?raw` |
| Baixar um PDF | `?pdf` |

Os três modos respeitam a senha da nota. Na página inicial, os modelos de `/_tmpl/` só preenchem notas novas ou vazias. Para listar, filtrar, renomear ou fazer backup, abra [o Explorer](./_docs/architecture/explorer.md) em `/explorer` com a senha mestra.

### Uso pelo terminal

Consulte a [instalação da CLI](./cli/README.md#instalação) e a [referência dos comandos](./cli/README.md#uso). Com o servidor de desenvolvimento local, configure a URL e leia a nota pelo caminho, sem a barra inicial.

```bash
dontpad config set --base-url http://localhost:1234
dontpad get equipe/pauta-demo
```

## Guia de Onboarding para desenvolvedores

Use o Node.js de [delivery.json](./delivery.json) ou a linha 24, npm e GNU Make. Para gerar a imagem única, instale também Podman e jq. Os três pacotes têm dependências independentes.

```bash
git clone https://github.com/vagnernogueira/dontpad.git
cd dontpad
npm --prefix backend ci
npm --prefix frontend ci
```

Na raiz, execute cada comando em um terminal. Para testar o Explorer, defina `DOCUMENTS_MASTER_PASSWORD` no ambiente do primeiro terminal antes de iniciar o backend.

```bash
make dev-backend   # HTTP e WebSocket em localhost:1234
make dev-frontend  # abra http://localhost:3000
```

### Compilação e testes

```bash
make test
npm --prefix backend run lint
npm --prefix frontend run lint
npm --prefix backend run build
npm --prefix frontend run build
```

`make check` reúne as verificações de versão, lint, testes e builds dos dois pacotes web. A CLI tem [build e testes próprios](./cli/README.md#build-e-execução-a-partir-do-código-fonte).

### Imagem única com Podman

`make build` executa `make check`, monta `localhost/dontpad:<sha-curto>` e testa a aplicação antes e depois de um reinício em um volume descartável. A imagem reúne a SPA, o Nginx e o servidor Node.js.

O serviço atende em `http://127.0.0.1:8080`. O volume externo `dontpad_yjs_data` guarda as notas, os bloqueios e os metadados. Em uma instalação existente, mantenha o volume e a senha mestra. Reserve `make init-data` para uma instalação nova.

- [Instalar pela primeira vez](./_docs/architecture/deploy-operations.md#instalação-nova)
- [Trocar a imagem mantendo os dados](./_docs/architecture/deploy-operations.md#troca-de-revisão-com-dados-existentes)
- [Verificar a saúde e o agendamento do Podman](./_docs/architecture/deploy-operations.md#saúde-e-agendamento)
- [Fazer backup e restaurar em volume separado](./_docs/architecture/deploy-operations.md#backup-recuperação-e-primeira-migração)

## Documentação Adicional

Comece pelo [guia de arquitetura](./_docs/ARCHITECTURE.md) ou abra a [pasta técnica](./_docs/).

- [Editor e convenções da interface](./_docs/architecture/frontend-editor.md) e [plugins do CodeMirror](./_docs/architecture/plugins-codemirror.md)
- [Backend e sincronização](./_docs/architecture/backend-runtime.md) e [controle de acesso](./_docs/architecture/security.md)
- [Explorer](./_docs/architecture/explorer.md) e [operação](./_docs/architecture/deploy-operations.md)

## Licença

[BSD-3-Clause](./LICENSE)
