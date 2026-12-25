.DEFAULT_GOAL := help

CONTAINER_ENGINE ?= podman
IMAGE_REGISTRY ?= ghcr.io/vagnernogueira
REVISION = $(shell git rev-parse HEAD)
TAG ?= $(shell git rev-parse --short HEAD)
IMAGE ?= localhost/dontpad:$(TAG)
NODE_VERSION = $(shell jq -er .nodeVersion delivery.json)
export IMAGE IMAGE_REGISTRY CONTAINER_ENGINE

.PHONY: help install dev dev-backend dev-frontend test check build-local build push test-image init-data run run-local status stop logs rollback-legacy

help:
	@echo "help - Lista alvos e parâmetros"
	@echo "install - Instala dependências do backend e frontend"
	@echo "dev - Inicia os servidores de desenvolvimento"
	@echo "dev-backend - Inicia o backend em desenvolvimento"
	@echo "dev-frontend - Inicia o frontend em desenvolvimento"
	@echo "test - Executa testes dos pacotes web"
	@echo "check - Valida versões, lint, testes e builds dos pacotes web"
	@echo "build-local - Constrói uma imagem local com IMAGE ou TAG"
	@echo "build - Executa check, constrói e testa a imagem local"
	@echo "test-image - Testa IMAGE em volume descartável com COMPONENT, OUTPUT e VERSION"
	@echo "push - Envia a imagem testada para IMAGE_REGISTRY/dontpad com TAG"
	@echo "init-data - Inicializa apenas um volume novo com a imagem local IMAGE"
	@echo "run - Ativa imagem publicada por VERSION ou digest sha256"
	@echo "run-local - Ativa IMAGE já disponível localmente sem pull"
	@echo "status - Confere imagem, revisão, portas, volume, API e SPA"
	@echo "stop - Encerra o serviço e preserva o volume"
	@echo "logs - Acompanha os logs do serviço"
	@echo "rollback-legacy - Reativa a stack anterior com LEGACY_COMPOSE por digest"

install:
	cd backend && npm install
	cd frontend && npm install

dev:
	$(MAKE) -j2 dev-backend dev-frontend

dev-backend:
	cd backend && npm run dev

dev-frontend:
	cd frontend && npm run dev

test:
	cd backend && npm test
	cd frontend && npm test

check:
	node scripts/check-version.cjs
ifeq ($(GITHUB_ACTIONS),true)
	cd backend && npm ci --no-audit
	cd frontend && npm ci --no-audit
endif
	cd backend && npm run lint && npm test && npm run build
	cd frontend && npm run lint && npm test && npm run build
ifeq ($(GITHUB_ACTIONS),true)
	CONTAINER_ENGINE=docker bash frontend/scripts/check-sw-cache.sh
endif

build-local:
	$(CONTAINER_ENGINE) build $(if $(filter podman,$(CONTAINER_ENGINE)),--format docker) --build-arg NODE_VERSION="$(NODE_VERSION)" \
		--build-arg VITE_BACKEND_HTTP_URL="$${VITE_BACKEND_HTTP_URL:-}" \
		--build-arg VITE_BACKEND_WS_URL="$${VITE_BACKEND_WS_URL:-}" \
		--label org.opencontainers.image.revision="$(REVISION)" \
		--label org.opencontainers.image.version="local-$(TAG)" \
		-f Dockerfile.dontpad -t "$(IMAGE)" .

build: check
	$(MAKE) build-local
	$(MAKE) test-image

test-image:
	@test "$(or $(COMPONENT),dontpad)" = dontpad && test "$(or $(OUTPUT),dontpad)" = dontpad
	bash scripts/test-image.sh "$(IMAGE)" "$(VERSION)"

push: build
	$(CONTAINER_ENGINE) tag "$(IMAGE)" "$(IMAGE_REGISTRY)/dontpad:$(TAG)"
	$(CONTAINER_ENGINE) push "$(IMAGE_REGISTRY)/dontpad:$(TAG)"

init-data run run-local status stop logs rollback-legacy:
	@python3 -B scripts/stack.py $@
