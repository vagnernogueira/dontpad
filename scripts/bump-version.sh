#!/usr/bin/env bash
#
# Atualize os arquivos de versão na branch do PR com --prepare.
# Após integrar, execute --publish no SHA da main para enviar só a tag.
#
#   app  — backend, frontend e versions/dontpad.txt. A tag vX.Y.Z ou
#          vX.Y.Z-rc.N publica a imagem única pelo delivery.yml.
#   cli  — binários e checksums pela tag cli-vX.Y.Z em cli-release.yml.
#          A CLI também aceita a forma antiga em uma única etapa.

set -euo pipefail

phase=all
if [[ $# == 3 && ( $3 == --prepare || $3 == --publish ) ]]; then
    phase=$3
elif [[ $# != 2 || $1 != cli ]]; then
    echo "Uso: $0 app X.Y.Z[-rc.N] --prepare|--publish" >&2
    echo "     $0 cli X.Y.Z [--prepare|--publish]" >&2
    exit 1
fi

MODE="$1"
NEW_VERSION="$2"
version_pattern='(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)'

case "$MODE" in
    app)
        PKG_DIRS=(backend frontend)
        TAG="v$NEW_VERSION"
        version_pattern+='(-rc\.[1-9][0-9]*)?'
        ;;
    cli)
        PKG_DIRS=(cli)
        TAG="cli-v$NEW_VERSION"
        ;;
    *)
        echo "Erro: modo invalido '$MODE' — esperado 'app' ou 'cli'" >&2
        exit 1
        ;;
esac

if ! [[ $NEW_VERSION =~ ^$version_pattern$ ]]; then
    echo "Erro: versão inválida para $MODE" >&2
    exit 1
fi

# ---------------------------------------------------------------
# Rollback state machine — evita estado parcial se algo falhar
# ---------------------------------------------------------------
STEP="validated"

files=()
for dir in "${PKG_DIRS[@]}"; do
    files+=("$dir/package.json" "$dir/package-lock.json")
done
if [[ "$MODE" == app ]]; then
    files+=(versions/dontpad.txt)
fi

_cleanup() {
    local ec=$?
    [ $ec -eq 0 ] && return 0
    case "$STEP" in
        files_updated)
            echo "ERRO: falha na etapa de commit apos editar arquivos. Revertendo alteracoes..." >&2
            git restore --source=HEAD --staged --worktree -- "${files[@]}"
            echo "Arquivos de versão restaurados. Nenhum commit foi criado." >&2
            ;;
        committed)
            echo "ERRO: falha na etapa de tag apos commit. Revertendo..." >&2
            git reset --hard HEAD~1
            echo "OK: commit desfeito, tags anteriores preservadas." >&2
            ;;
        tagged)
            echo "ERRO: falha no push. Removendo tag local e desfazendo commit..." >&2
            git tag -d "$TAG" 2>/dev/null || true
            git reset --hard HEAD~1
            echo "OK: estado local revertido. O autor pode re-rodar o script para tentar novamente." >&2
            ;;
    esac
}

trap _cleanup EXIT

# ---------------------------------------------------------------
# Passo 2 — validar working tree limpa
# ---------------------------------------------------------------
if [[ "$phase" != all ]]; then
    # Evidências locais não rastreadas não entram no commit ou na tag.
    git diff --quiet && git diff --cached --quiet || exit 1
    if [[ "$phase" == --publish ]]; then
        git fetch origin main
        if [[ "$(git rev-parse HEAD)" != "$(git rev-parse FETCH_HEAD)" ]]; then
            echo "O commit local precisa corresponder à main remota." >&2
            exit 1
        fi
        if [[ "$MODE" == app && "$(cat versions/dontpad.txt)" != "$NEW_VERSION" ]]; then
            echo "Versão divergente em versions/dontpad.txt" >&2
            exit 1
        fi
        node -e '
            for (const dir of process.argv.slice(2)) {
                const lock = require("./" + dir + "/package-lock.json")
                const pkg = require("./" + dir + "/package.json")
                if (![lock.version, lock.packages[""].version, pkg.version].every(v => v === process.argv[1])) {
                    console.error("Versão divergente em " + dir)
                    process.exit(1)
                }
            }
        ' "$NEW_VERSION" "${PKG_DIRS[@]}"
        git tag -a "$TAG" -m "chore(release): bump $MODE version to $NEW_VERSION"
        git push origin "refs/tags/$TAG"
        exit 0
    fi
elif [ -n "$(git status --porcelain)" ]; then
    echo "Erro: working tree suja — ha mudancas pendentes ou arquivos nao rastreados" >&2
    exit 1
fi

# ---------------------------------------------------------------
# Passo 3 — atualizar arquivos
# ---------------------------------------------------------------
STEP="files_updated"

for dir in "${PKG_DIRS[@]}"; do
    echo "Atualizando versão em $dir ..."
    npm --prefix "$dir" version "$NEW_VERSION" --no-git-tag-version --ignore-scripts
done
if [[ "$MODE" == app ]]; then
    printf '%s\n' "$NEW_VERSION" > versions/dontpad.txt
fi

# ---------------------------------------------------------------
# Passo 4 — commit
# ---------------------------------------------------------------
COMMIT_MSG="chore(release): bump $MODE version to $NEW_VERSION"
git add -- "${files[@]}"
git commit -m "$COMMIT_MSG"

if [[ "$phase" == --prepare ]]; then
    exit 0
fi
STEP="committed"

# ---------------------------------------------------------------
# Passo 5 — tag anotada
# ---------------------------------------------------------------
git tag -a "$TAG" -m "$COMMIT_MSG"

STEP="tagged"

# ---------------------------------------------------------------
# Passo 6 — push
# ---------------------------------------------------------------
git push --follow-tags
