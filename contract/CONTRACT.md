# Blanket Run: Shared Contract

Both agents read this file first. It is frozen. If something is missing or wrong, do **not** edit it.
Append a note to `CONTRACT_CHANGES.md` at the repo root, make the smallest reasonable assumption, and keep going.

## 1. Product in one paragraph

Volunteer groups collect donated blankets and jackets and deliver them to night shelters. Today this runs on WhatsApp chaos.
Blanket Run lets a volunteer photograph a donation pile (AI counts items), lets a shelter post a need in plain text (AI structures it),
shows everything on a live board, lets volunteers claim bundles with an **atomic claim** (two people can never get the same bundle),
and has a **dispatcher agent** plan a pickup-and-dropoff run and **re-plan** when a shelter's need changes mid-route.

The demo must show five moments: photo to stock, message to need, double-claim race with one winner, run plan with explanation, mid-route replan.

## 2. Frozen technical decisions

| Area | Decision |
|---|---|
| Region | Lambda/API/DynamoDB in `ap-south-1`. Bedrock region is configurable via `BEDROCK_REGION` (default `us-east-1`). |
| Model | Configurable via `BEDROCK_MODEL_ID`. Use an Amazon Nova model that accepts image input. **Human confirms the exact ID in the Bedrock console before Agent A hardcodes anything.** |
| Backend | Python 3.12, AWS SAM, one HTTP API (API Gateway) plus Lambdas, FastAPI + Mangum for routing. |
| Database | One DynamoDB table `BlanketRun`, on-demand billing, Streams on (NEW_AND_OLD_IMAGES). |
| Agent | Strands Agents SDK for the dispatcher explanation. The route itself is computed by deterministic code. |
| Frontend | React + Vite + TypeScript + Tailwind, `react-leaflet` with OpenStreetMap tiles. Hosted on Amplify. |
| Auth | None beyond `POST /volunteers/join` with a shared join code (env `JOIN_CODE`, default `WINTER26`). No Cognito in this build. |
| Updates | Polling only. Board every 3s, events every 3s, active run every 3s. |
| CORS | Configure **once**, on the HTTP API resource in `template.yaml`. Do not also add CORS headers in Lambda code (duplicate headers get rejected by browsers). |
| Lambda limits | Do **not** set reserved or provisioned concurrency (new AWS accounts reject it). API Gateway timeout is 30s, so Lambda timeout is 28s max. |

## 3. Repo layout and ownership

```
/contract        HUMAN owns. Read-only for both agents.
/backend         AGENT A owns. Python source, tests.
/infra           AGENT A owns. template.yaml (SAM), samconfig.toml.
/frontend        AGENT B owns. Vite app.
/docs            HUMAN owns. Writeup, architecture diagram, demo script.
CONTRACT_CHANGES.md   Either agent may append. Human resolves.
```

Never edit files outside your own directory. Shared types: Agent B generates TypeScript types from `contract/openapi.yaml`
with `npx openapi-typescript contract/openapi.yaml -o frontend/src/api/schema.d.ts`.

## 4. DynamoDB model (single table)

Table `BlanketRun`. Keys: `PK` (string), `SK` (string). One GSI: `GSI1` with `GSI1PK` (string) and `GSI1SK` (string), projection ALL.

| Entity | PK | SK | GSI1PK | GSI1SK |
|---|---|---|---|---|
| Point | `POINT#{id}` | `META` | `TYPE#POINT` | `{id}` |
| Shelter | `SHELTER#{id}` | `META` | `TYPE#SHELTER` | `{id}` |
| Bundle | `BUNDLE#{id}` | `META` | `TYPE#BUNDLE` | `{createdAt}#{id}` |
| Need | `NEED#{id}` | `META` | `TYPE#NEED` | `{createdAt}#{id}` |
| Run | `RUN#{id}` | `META` | `TYPE#RUN` | `{createdAt}#{id}` |
| Volunteer | `VOL#{id}` | `META` | `TYPE#VOL` | `{name lowercased}` |
| Event | `EVENT#{ulid}` | `META` | `TYPE#EVENT` | `{ts}#{ulid}` |

IDs: short prefixed strings (`bd_`, `nd_`, `rn_`, `vol_`, `ev_`) plus 8 random chars. Every mutable entity has an integer `version` starting at 1, incremented on every update.
The board is served with four `Query` calls on GSI1 (`TYPE#POINT`, `TYPE#SHELTER`, `TYPE#BUNDLE`, `TYPE#NEED`). The table is tiny, so no pagination is needed.

## 5. Atomic claim (the headline engineering feature)

`POST /bundles/{id}/claim` is one `UpdateItem`:

- `ConditionExpression`: `attribute_exists(PK) AND #status = :available`
- `UpdateExpression`: set `status = CLAIMED`, `claimedBy`, `claimedByName`, `version = version + 1`
- On `ConditionalCheckFailedException`: read the bundle, write a `CLAIM_REJECTED` event, and return **409** with `claimedByName` and up to 3 `suggestions` (AVAILABLE bundles, nearest to the bundle the caller wanted, by haversine).
- No read-then-write. No locks. The condition is the lock.

Backend must include a test that fires 20 concurrent claims at one bundle and asserts exactly one 200 and nineteen 409s.

## 6. Events

Every state change writes an `Event` (types listed in `openapi.yaml`). `message` is a short human sentence for the live ticker, for example
`Riya claimed 20 blankets at Saket`, `Kashmere Gate Night Shelter raised its need to 35 blankets`.

## 7. AI behaviour

All three AI features follow the same rule: **try Bedrock, and on any exception, timeout (8s) or unparseable output, return a deterministic fallback with `aiMode: "fallback"`.** The demo must never break because of a model.

**Photo analysis** (`/bundles/analyze-photo`): one multimodal call. Prompt asks for strict JSON `{blanket, jacket, sweater, other, confidence, notes}`. Parse defensively (strip code fences). Fallback: empty counts, `confidence: 0`, note `"AI unavailable, please enter counts manually"`.

**Need parsing** (`/needs/parse`): one text call. Input may be English, Hindi (Devanagari), or Hinglish. Output strict JSON list of drafts (`items`, `shelterNameGuess`, `deadline` as ISO in IST context, `confidence`, `notes`). Match `shelterNameGuess` to a real shelter by fuzzy name match against the seed list and set `shelterId` if confident. Fallback: regex for numbers followed by blanket/kambal/jacket/sweater, shelter match by keyword, deadline null.

**Dispatcher** (`/runs/plan`, `/runs/{id}/replan`): see section 8.

## 8. Planner

The route is **deterministic code** in `backend/app/planner.py`. The Strands agent is used to call tools and to write the `explanation` and `lastChange` text. If the agent call fails, use a template string and set `aiMode: "fallback"`. The stops themselves are identical either way.

`plan_run(start, van_capacity, bundles, open_needs)`:

1. Reject with `CAPACITY_EXCEEDED` if total items across bundles exceed `van_capacity`. Reject with `NO_OPEN_NEEDS` if no need has remaining quantity.
2. Pickup order: nearest-neighbour from `start` across the bundles' collection points.
3. Allocate carried items to open needs. Sort needs by deadline ascending, then distance from the last pickup. For each need and each item type, allocate `min(carried, remaining)`. Leftovers go in `unallocated`.
4. Dropoff order: nearest-neighbour from the last pickup, over shelters that received an allocation.
5. ETA: haversine km, 20 km/h average, plus 5 minutes per stop. `lateRisk = (now + etaMin) > need.deadline`.
6. Remaining need = requested minus delivered minus quantities already allocated to other active runs.

`replan(run, reason)`:

- Keep stops with `done = true` untouched. Re-run steps 3 to 5 for what the van is still carrying, from the position of the last completed stop.
- If a need is now larger than what the van carries, and there is spare capacity, and an AVAILABLE bundle exists within 5 km of the route, **atomically claim it on the volunteer's behalf** (same conditional write as section 5), insert a pickup before the affected dropoff, and re-allocate. Skip bundles that lose the race.
- Bump `version`, set `lastChange` to a one-sentence explanation, write a `RUN_REPLANNED` event.

Triggering: a Lambda subscribed to the table stream. On a `NEED` item MODIFY where `items` or `deadline` or `status` changed, find active runs (`PLANNED` or `IN_PROGRESS`) with a not-done dropoff for that need's shelter and call `replan`.

## 9. Frontend mock mode

Frontend must work **without the backend**. `VITE_API_MODE=mock` (default until the human says otherwise) swaps the API client for an in-memory implementation seeded from `contract/seed.json` that obeys the same shapes, including: a 409 with suggestions on claiming an already-claimed bundle, `aiMode: "bedrock"` and `"fallback"` responses, and a run that replans when a need is patched. Setting `VITE_API_MODE=live` and `VITE_API_BASE_URL` switches to the real API with no other code change.

## 10. Definition of done (demo path)

A fresh browser session can, on the deployed URLs, do all of this without errors:

1. Join as a volunteer with the join code.
2. Upload a donation photo, see AI counts (or fallback counts), edit them, save the bundle, see it on the board.
3. Paste a shelter message, see parsed drafts, confirm, see the need on the board.
4. Open the Race page, fire two simultaneous claims on one bundle, see one winner and one 409 with a suggested alternative.
5. Claim bundles, plan a run, see stops on the map with an explanation.
6. Patch a need from the Shelter page while the run is open, and watch the run replan with a visible `lastChange` banner within about 5 seconds.
7. Complete stops until the run is DONE and the needs show as fulfilled.

If time runs out, cut in this order: complete-stop polish, map styling, Hindi tuning. Never cut steps 4 to 6.
