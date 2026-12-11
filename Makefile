# RookSac developer commands. Run `make help` for the list.
#
# Needs a POSIX shell (Linux, macOS, WSL, or Git Bash on Windows) plus the tools in
# docs/DEVELOPMENT.md. Machine-specific settings go in an untracked config.mk, for example:
#
#   TOOLS_PATH := /c/MinGW/mingw64/bin:/path/to/cmake/bin
#
# TOOLS_PATH is put first on PATH for every command. On Windows the MinGW bin directory must
# come first, or the engine and tests fail to start with 0xC0000139.

-include config.mk

BUILD_DIR   ?= build
DEBUG_DIR   ?= build-debug
BUILD_TYPE  ?= Release
CMAKE       ?= cmake
NPM         ?= npm
UV          ?= uv
COMPOSE_FILE ?= deploy/docker/docker-compose.yml
COMPOSE     ?= docker compose -f $(COMPOSE_FILE)
FRONTEND    := app/frontend

ifeq ($(OS),Windows_NT)
EXE := .exe
GENERATOR ?= MinGW Makefiles
else
EXE :=
GENERATOR ?= Unix Makefiles
endif

ENGINE := $(CURDIR)/$(BUILD_DIR)/rooksac$(EXE)
PROBE  := $(CURDIR)/$(BUILD_DIR)/rooksac_nn_probe$(EXE)
SH := export PATH="$(TOOLS_PATH)$(if $(TOOLS_PATH),:)$$PATH";

# Training and matches (override on the command line, e.g. make train INPUT=games.pgn.zst).
INPUT  ?=
OUTPUT ?= research/runs/my-run
TRAIN_CONFIG ?= research/configs/lichess.toml
BASELINE ?=
PAIRS ?= 30
TC ?= 5+0.05
JOBS ?= 4

.PHONY: help setup configure build build-debug engine uci bench \
        test test-engine test-debug test-python test-backend test-research test-tools \
        test-frontend lint e2e check \
        backend frontend dev train-smoke train verify-model match \
        docker-build docker-up docker-down docker-logs docker-ps docker-health docker-restart \
        clean clean-frontend

help: ## Show this help
	@echo "Usage: make <target> [VAR=value]"
	@echo
	@grep -hE '^[a-zA-Z_-]+:.*## ' $(firstword $(MAKEFILE_LIST)) | sed 's/:.*## /\t/' | awk -F '\t' '{printf "  %-16s %s\n", $$1, $$2}'

# ---------------------------------------------------------------- setup
setup: ## Install Python and frontend dependencies
	$(SH) $(UV) sync --extra research
	$(SH) cd $(FRONTEND) && $(NPM) ci

# ---------------------------------------------------------------- engine
$(BUILD_DIR)/CMakeCache.txt:
	$(SH) $(CMAKE) -S . -B $(BUILD_DIR) -G "$(GENERATOR)" -DCMAKE_BUILD_TYPE=$(BUILD_TYPE)

configure: $(BUILD_DIR)/CMakeCache.txt ## Configure the Release build (first time only)

build: configure ## Build the engine, tools and tests (Release)
	$(SH) $(CMAKE) --build $(BUILD_DIR) --parallel

engine: build ## Alias for build

build-debug: ## Build a Debug tree in $(DEBUG_DIR)
	$(SH) [ -f $(DEBUG_DIR)/CMakeCache.txt ] || $(CMAKE) -S . -B $(DEBUG_DIR) -G "$(GENERATOR)" -DCMAKE_BUILD_TYPE=Debug
	$(SH) $(CMAKE) --build $(DEBUG_DIR) --parallel

uci: build ## Start the engine in UCI mode (type uci, isready, go depth 10, quit)
	$(SH) "$(ENGINE)"

bench: build ## Run the UCI bench (node count and NPS)
	$(SH) echo bench | "$(ENGINE)"

# ---------------------------------------------------------------- tests
test-engine: build ## Run the C++ test suites (Release)
	$(SH) ctest --test-dir $(BUILD_DIR) --output-on-failure

test-debug: build-debug ## Run the C++ test suites (Debug; perft is slow)
	$(SH) ctest --test-dir $(DEBUG_DIR) --output-on-failure

test-backend: build ## Run backend tests (includes real-engine tests)
	$(SH) ENGINE_BINARY_PATH="$(ENGINE)" ROOKSAC_ENGINE_BINARY="$(ENGINE)" $(UV) run python -m unittest discover -s app/backend/tests

test-research: build ## Run research tests (pipeline smoke and native parity, about 2 min)
	$(SH) ROOKSAC_NN_PROBE="$(PROBE)" $(UV) run python -m unittest discover -s research/tests

test-tools: ## Run tools tests
	$(SH) $(UV) run python -m unittest discover -s tools/tests

test-python: test-backend test-research test-tools ## Run all Python suites

lint: ## Lint and typecheck the frontend
	$(SH) cd $(FRONTEND) && $(NPM) run lint && npx tsc -b

test-frontend: lint ## Frontend lint, typecheck, unit tests and build
	$(SH) cd $(FRONTEND) && $(NPM) test && $(NPM) run build

e2e: build ## Playwright end-to-end tests against the real backend and engine
	$(SH) cd $(FRONTEND) && ENGINE_BINARY_PATH="$(ENGINE)" $(NPM) run e2e

test: test-engine test-python test-frontend ## Run C++, Python and frontend tests

check: test e2e ## Everything in test, plus end-to-end tests

# ---------------------------------------------------------------- run locally
backend: build ## Run the backend on :8000 with auto-reload
	$(SH) ENGINE_BINARY_PATH="$(ENGINE)" $(UV) run uvicorn app.backend.main:app --reload --port 8000

frontend: ## Run the Vite dev server (proxies /api to :8000)
	$(SH) cd $(FRONTEND) && $(NPM) run dev

dev: build ## Run backend and frontend together (Ctrl+C stops both)
	@$(MAKE) --no-print-directory -j2 backend frontend

# ---------------------------------------------------------------- training
train-smoke: build ## Run the whole training pipeline on the test fixture
	$(SH) ROOKSAC_NN_PROBE="$(PROBE)" $(UV) run python -m research.pipeline run --smoke-test --output research/runs/smoke

train: build ## Train on Lichess data: make train INPUT=<file.pgn.zst> [OUTPUT=dir]
	@[ -n "$(INPUT)" ] || { echo "Set INPUT=<lichess .pgn.zst file>"; exit 1; }
	$(SH) ROOKSAC_NN_PROBE="$(PROBE)" $(UV) run python -m research.pipeline run --config $(TRAIN_CONFIG) --input "$(INPUT)" --output "$(OUTPUT)"

verify-model: build ## Re-check C++/PyTorch parity for a run: make verify-model OUTPUT=dir
	$(SH) ROOKSAC_NN_PROBE="$(PROBE)" $(UV) run python -m research.pipeline verify --config $(TRAIN_CONFIG) --output "$(OUTPUT)" --force

match: build ## Match vs another build: make match BASELINE=<engine binary> [PAIRS=30 TC=5+0.05]
	@[ -n "$(BASELINE)" ] || { echo "Set BASELINE=<path to the baseline engine binary>"; exit 1; }
	$(SH) $(UV) run python tools/run_match.py --binary-a "$(ENGINE)" --binary-b "$(BASELINE)" \
		--mode-a classical --mode-b classical --pairs $(PAIRS) --tc $(TC) --concurrency $(JOBS) \
		--output-dir research/experiments/match-latest

# ---------------------------------------------------------------- docker
docker-build: ## Build the backend and frontend images
	$(COMPOSE) build

docker-up: ## Start the stack in the background (app on http://localhost:8080)
	$(COMPOSE) up --build -d
	@echo "Frontend: http://localhost:8080   Backend: http://localhost:8000/api/v1/health"

docker-down: ## Stop and remove the stack
	$(COMPOSE) down

docker-restart: docker-down docker-up ## Restart the stack

docker-logs: ## Follow the stack's logs
	$(COMPOSE) logs -f

docker-ps: ## Show the stack's containers and health
	$(COMPOSE) ps

docker-health: ## Show the backend's engine and model status
	curl -s http://localhost:8000/api/v1/health
	@echo

# ---------------------------------------------------------------- cleanup
clean: ## Remove the Release and Debug build directories
	rm -rf $(BUILD_DIR) $(DEBUG_DIR)

clean-frontend: ## Remove the frontend build output
	rm -rf $(FRONTEND)/dist
