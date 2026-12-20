# Agent A: Backend + Infra

You are building the backend for **Blanket Run** for a 3 to 4 hour hackathon (WeMakeDevs x AWS Winter Hacks). Judges score: idea and impact, built on AWS, usability, **does it actually work**, and a 3-minute demo video. One feature that runs beats five that almost do.

## Read first, in this order
1. `contract/CONTRACT.md`: decisions, data model, behaviour specs. Frozen.
2. `contract/openapi.yaml`: every endpoint and schema. Frozen. Your responses must match it exactly.
3. `contract/seed.json`: demo data.

## You own
`/backend` and `/infra` only. Do not touch `/frontend`, `/contract` or `/docs`.
If the contract has a gap, append a short note to `CONTRACT_CHANGES.md`, make the smallest reasonable assumption, and continue. Do not wait for an answer.
Work on branch `backend`. Commit small and often.

## Build order (do not skip ahead)

**Milestone 1, target 30 to 40 minutes: deployed skeleton.**
- `infra/template.yaml` (SAM): DynamoDB table `BlanketRun` with GSI1 and Streams, HTTP API with CORS configured **once here**, API Lambda (FastAPI + Mangum, Python 3.12, 28s timeout, 512 MB), env vars `TABLE_NAME`, `JOIN_CODE`, `BEDROCK_REGION`, `BEDROCK_MODEL_ID`.
- `GET /health`, `POST /volunteers/join`, `GET /board`, `GET /events`, `POST /bundles`, `POST /bundles/{id}/claim`.
- `backend/scripts/seed.py` loads `contract/seed.json` (resolve `deadlineInMinutes` against the current time). Idempotent. Add a `--reset` flag.
- `sam build && sam deploy --guided` once, then `sam deploy`. **Post the API URL into `DEPLOY.md` at the repo root as soon as it works**, because the frontend agent switches to live mode on it.
- Test the atomic claim with 20 concurrent requests (see CONTRACT section 5).

**Milestone 2, target +45 minutes: AI endpoints.**
- `POST /bundles/analyze-photo` and `POST /needs/parse` with Bedrock and the fallbacks described in CONTRACT section 7.
- First thing: a tiny script `backend/scripts/check_bedrock.py` that invokes the configured model once and prints success or the exact error. New AWS accounts sometimes have zero Bedrock quota or no model access. If it fails, **keep building against the fallback path** and tell the human immediately by writing the error into `DEPLOY.md`. Do not block on it.
- Use the Bedrock Converse API with an image content block for the photo. Set an 8 second client timeout and no retries beyond one.
- Always return 200 with `aiMode: "fallback"` rather than a 5xx when the model fails.

**Milestone 3, target +50 minutes: planner and replan.**
- `backend/app/planner.py` implementing CONTRACT section 8 as pure functions, with unit tests (capacity exceeded, allocation by deadline, lateRisk, replan adding a pickup).
- `POST /runs/plan`, `GET /runs/{id}`, `POST /runs/{id}/replan`, `POST /runs/{id}/stops/{idx}/complete`, `PATCH /needs/{id}`, `POST /needs`.
- Strands agent in `backend/app/agent.py`: tools `list_open_needs`, `list_available_bundles`, `distance_km`, `describe_plan`. It receives the already computed plan and writes `explanation` (2 to 4 plain sentences, mention the deadline-critical shelter) and, on replan, `lastChange` (one sentence). Wrap in try/except and fall back to a template.
- Stream Lambda `backend/app/stream_handler.py` for need changes (CONTRACT section 8, Triggering). Test it by patching a need and checking the run's `version` increases and a `RUN_REPLANNED` event appears within about 5 seconds.

**Milestone 4, only if everything above passes: polish.**
- Input validation with clear error codes, structured logging, a README section on architecture for `/docs`.

## Rules
- Match the OpenAPI shapes exactly: field names, enums, status codes, the 409 `ClaimConflict` body.
- No reserved or provisioned Lambda concurrency. No CORS headers in Lambda code.
- No secrets in the repo. Region `ap-south-1` for everything except possibly Bedrock (`BEDROCK_REGION`).
- Keep dependencies small. Pin versions in `requirements.txt`.
- Every endpoint must be callable with `curl` against the deployed URL. Put working example commands in `DEPLOY.md`.
- If you are about to spend more than 15 minutes on one problem, write it into `CONTRACT_CHANGES.md` or `DEPLOY.md` under "Blocked", take the simplest workaround, and move on.

## Definition of done
Everything in CONTRACT section 10 works against your deployed API, the 20-way concurrent claim test passes, planner unit tests pass, and `DEPLOY.md` contains the live URL, the `aiMode` status of Bedrock, and curl examples for each endpoint.
