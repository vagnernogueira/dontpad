.DEFAULT_GOAL := help
.PHONY: help
help:
	@echo "help - Lista os alvos e seus parâmetros"
	@echo "install - Instala dependências do backend e frontend"
	@echo "dev-backend - Inicia o backend em desenvolvimento"
	@echo "dev-frontend - Inicia o frontend em desenvolvimento"
	@echo "test - Executa os testes do backend e frontend"
	@echo "build - Testa e gera as duas imagens locais com IMAGE_REGISTRY e TAG"
	@echo "push - Constrói e envia as duas imagens com IMAGE_REGISTRY e TAG"
	@echo "run - Inicia o Compose com imagens publicadas no GHCR"
	@echo "stop - Para os serviços sem excluir os volumes"

IMAGE_REGISTRY ?= ghcr.io/vagnernogueira
TAG ?= latest

.PHONY: build push run stop dev-frontend dev-backend install test

test:
	cd backend && npm run test
	cd frontend && npm run test

build: test
	podman build -f ./backend/Dockerfile -t $(IMAGE_REGISTRY)/dontpad-backend:$(TAG) ./backend
	set -a; [ ! -f ./.env ] || . ./.env; set +a; \
	podman build --no-cache -f ./frontend/Dockerfile -t $(IMAGE_REGISTRY)/dontpad-frontend:$(TAG) --build-arg VITE_BACKEND_HTTP_URL=$${VITE_BACKEND_HTTP_URL:-} --build-arg VITE_BACKEND_WS_URL=$${VITE_BACKEND_WS_URL:-} ./frontend

push: build
	podman push $(IMAGE_REGISTRY)/dontpad-backend:$(TAG)
	podman push $(IMAGE_REGISTRY)/dontpad-frontend:$(TAG)

run:
	@echo "Subindo as imagens publicadas no GHCR (ghcr.io/vagnernogueira/dontpad-*:latest), nao um build local. Para usar imagem local, veja os comentarios em docker-compose.yml."
	podman-compose up -d

stop:
	podman-compose down

install:
	cd backend && npm install
	cd frontend && npm install

dev-frontend:
	cd frontend && npm run dev

dev-backend:
	cd backend && npm run dev
