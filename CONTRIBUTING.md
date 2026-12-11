# Contributing

Read the [README](README.md), [ARCHITECTURE](docs/ARCHITECTURE.md) and [DEVELOPMENT](docs/DEVELOPMENT.md) first. The code and tests define behaviour; if a document disagrees with them, fix the document.

## Rules

- Keep changes small and in scope. Do not mix refactoring, behaviour changes and formatting.
- Every behaviour change needs a test at the lowest layer that can catch the regression. Move-generation changes need perft coverage.
- Search or evaluation changes need a before/after `bench` node count and a match against the previous build (see [ENGINE.md](docs/ENGINE.md#strength-measurement)). Report inconclusive results as inconclusive.
- Never hardcode opening lines, preferred moves or answers for specific positions.
- The engine must build and play without Python, a network or a model file.
- Never commit build output, datasets, checkpoints, models, `.env` files or credentials.
- Record decisions that change the architecture in [DECISIONS.md](docs/DECISIONS.md), and update the docs when behaviour changes.

## C++

- C++20 in namespace `rooksac`, formatted with `.clang-format` (`cmake --build <dir> --target format`).
- Naming:
  - `PascalCase` types
  - `camelCase` functions and variables
  - `kPascalCase` constants
  - kebab-case test files
- Public headers go in `engine/include/rooksac/`, implementation in `engine/src/`, executables in `engine/apps/`.
- Prefer values, references and RAII. Avoid allocation in search and evaluation, and do not rely on undefined behaviour.
- Validate input at the boundaries (FEN, UCI, model files) with result types; use assertions only for invariants.
- Profile before optimising and keep the measurements.

## Python and TypeScript

- Type hints on non-trivial public functions. Explicit inputs and outputs, and seeded randomness.
- Fail clearly on bad input; never swallow exceptions.
- Frontend: strict TypeScript with 4-space indentation, no state library. Use the design tokens in `src/index.css` (`bg-surface`, `text-muted`, `accent` and so on) rather than raw colours, so both themes keep working. Keep components focused and handle loading, error and empty states.

## Commits and pull requests

- Use conventional commit subjects, such as `fix(search): …` or `docs: …`.
- A pull request states the problem, the approach, the tests that were actually run, and any known limitations.
