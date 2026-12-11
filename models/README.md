# Models

Drop exported `.rks` models here to use them with Docker Compose. This folder is mounted
read-only at `/opt/rooksac/models` in the backend container. Model files are git-ignored
and never baked into an image.

Classical evaluation needs no model. To enable Neural or Hybrid evaluation:

1. Train a model (`make train`, see [docs/ML.md](../docs/ML.md)) or use one you exported
   earlier. The training run writes it to `research/runs/<run>/model/rooksac_policy_value.rks`.
2. Copy it here, for example as `models/rooksac.rks`.
3. Point the backend at it, in the shell or in `deploy/docker/.env`:

   ```sh
   ENGINE_MODEL_PATH=/opt/rooksac/models/rooksac.rks
   ENGINE_EVAL_MODE=Classical   # default for requests that do not choose; Neural or Hybrid also work
   ```

4. Rebuild and start: `make docker-up`.
5. Check that it loaded: `curl -s http://localhost:8000/api/v1/health` shows
   `"model_ready": true` and `"available_modes": ["Classical", "Neural", "Hybrid"]`.
   If it did not, `model_error` says why (missing file, bad checksum, wrong format).
6. Start a game on the Play page with Neural or Hybrid evaluation. The engine panel shows
   how many network evaluations each move used; zero means the network was not used.

A request for Neural or Hybrid evaluation is refused when no model is loaded; the
server never answers it with Classical evaluation instead.
