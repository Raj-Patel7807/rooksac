# RookSac — Provenance Ledger

This record documents the origin, licensing, and terms of every external asset, dataset, model, and constant set in RookSac.

---

## 1. Provenance Inventory

| Item                            | Category                     | Exact Source / Version                                   | Upstream URL                                                                                                         | License / Terms                      | Status in Project                                                                      |                     Attribution Required?                      |
| ------------------------------- | ---------------------------- | -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------ | -------------------------------------------------------------------------------------- | :------------------------------------------------------------: |
| **Piece-Square Tables (PSTs)**  | Evaluation Constants         | PeSTO / CPW classical PSTs (Tomasz Michniewski)          | [CPW PeSTO](https://www.chessprogramming.org/PeSTO%27s_Evaluation_Function)                                          | Public Domain / CC0 equivalent       | Included in `engine/src/evaluation.cpp` as default parameters                          | Yes (Documented in `evaluation.cpp`, `THIRD_PARTY_NOTICES.md`) |
| **Bitboard & Attack Math**      | Algorithmic Reference        | Chess Programming Wiki (CPW), public literature          | [CPW Bitboards](https://www.chessprogramming.org/Bitboards)                                                          | Educational Reference / Ideas        | Independent C++20 reimplementation; no code copied                                     |            Yes (Attributed in docstrings and docs)             |
| **Canonical Perft Positions**   | Test Fixtures                | CPW Perft Test Results (Positions 1–5, Kiwipete)         | [CPW Perft Results](https://www.chessprogramming.org/Perft_Results)                                                  | Public Domain / Standard Fixtures    | Included in `engine/tests/perft-test.cpp` for correctness verification                 |                              Yes                               |
| **Fixed Opening Suite**         | Test Positions               | Standard public-domain theoretical openings (20 FENs)    | `tools/openings.epd` (SHA-256: `2ACAF3EC...`)                                                                        | Public Domain / Standard Openings    | Tracked in `tools/openings.epd`                                                        |                               No                               |
| **Lichess Open Database**       | Training Dataset (Sprint 08) | `database.lichess.org` (Monthly Standard Rated Games)    | [Lichess Database](https://database.lichess.org/)                                                                    | Creative Commons CC0 (Public Domain) | Ingested via streaming pipeline (`tools/pgn_extract.py`); raw archives never committed |                              Yes                               |
| **UCI Protocol Specification**  | Protocol Standard            | Stefan Meyer-Kahlen & Rudolf Huber                       | [UCI Protocol Draft](https://web.archive.org/web/20040713072242/http://www.wbec-ridderkerk.nl/html/UCIProtocol.html) | Open Standard                        | Implemented in `engine/src/uci.cpp`                                                    |                               No                               |
| **Python Backend Dependencies** | Runtime Package (Backend)    | FastAPI (0.115+), Uvicorn, Pydantic, HTTPX               | [PyPI](https://pypi.org)                                                                                             | MIT / BSD-3-Clause                   | Declared in `app/backend/requirements.txt` (not bundled in git)                        |              Yes (Retained in wheel/pip metadata)              |
| **Python ML Dependencies**      | Research Package             | PyTorch, numpy                                          | [PyTorch.org](https://pytorch.org)                                                                                   | BSD-3-Clause                         | Used in `research/` for offline model training                                         |                              Yes                               |
| **Frontend Dependencies**       | UI Libraries                 | React (19), Vite, Lucide-React, Tailwind CSS             | [npmjs.com](https://npmjs.com)                                                                                       | MIT                                  | Declared in `app/frontend/package.json` (not bundled in git)                           |                              Yes                               |
| **Chessboard UI Assets**        | Graphics / Icons             | Lucide icons / CSS rendered vector elements              | [Lucide.dev](https://lucide.dev)                                                                                     | ISC / MIT                            | Native SVG/CSS rendering in frontend                                                   |                              Yes                               |
| **Test Checkpoint**             | ML Artifact                  | Synthetic test checkpoint generated by `research/tests/` | Internal pipeline                                                                                                    | MIT (Self-generated)                 | `research/checkpoints/policy_value_test.pt` (internal test artifact only)              |                               No                               |
| **Opening Books & Tablebases**  | Data Files                   | None                                                     | N/A                                                                                                                  | N/A                                  | **Zero bundled files**. Engine searches from first principles                          |                              N/A                               |

---

## 2. In-Depth Analysis of Critical Provenance Items

### 2.1 Piece-Square Tables (PeSTO / CPW)

- **Origin**: Tomasz Michniewski published the simplified piece-square tables for PeSTO on the Chess Programming Wiki. They are universally cited as public educational reference tables for classical evaluation baselines.
- **Project Usage**: Initialized in `engine/src/evaluation.cpp` within `initDefaultParameters()`.
- **Policy**:
    - The tables are not copied executable source code; they are numerical constants.
    - Their presence is explicitly credited in source comments and notices.
    - RookSac includes a Texel tuning framework (`engine/src/tuning.cpp`) capable of re-tuning these constants against custom game data if required by tournament rules.

### 2.2 Neural Evaluator & PyTorch Research Pipeline

- **Claim vs Reality**:
    - `docs/PROJECT_STATUS.md` references a native neural evaluator.
    - Inspection of `engine/src/neural_evaluator.cpp` reveals `loadModel()` does not load external weights, and `evaluate()` passes classical eval through a sigmoid transformation.
    - **Verdict**: The C++ neural evaluator is currently a placeholder scaffold. No unverified or third-party neural weights exist in the engine binary. The active production evaluation is 100% classical tapered evaluation.

### 2.3 Training Data Policy for Offline Research (Sprint 08)

- **Lichess Database License & Terms**:
    - Games on `database.lichess.org` are dedicated to the public domain under Creative Commons CC0.
    - Competition regulations (e.g. TCEC, CCC) permit models trained on Lichess CC0 game records provided no copyrighted proprietary network weights or proprietary engine evaluations are ingested.
- **Data Hygiene Rules**:
    - Raw PGN archives (which can be 30GB+ compressed) must **never** be committed to the git repository.
    - Extracted shards, manifests and training runs (`research/data/`, `research/runs/`) are git-ignored. The only committed game data is a 62 KB test fixture with the first 300 games of the January 2014 Lichess database (`research/tests/fixtures/`).
    - All data ingestion occurs through streaming generator pipelines (`tools/pgn_extract.py`) to bound peak working memory.
    - Whole-game partitioning strictly prevents position-level data leakage across train, validation, and test splits.
