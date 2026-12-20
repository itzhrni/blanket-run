# Blanket Run backend architecture

Source notes for the writeup. Live API: `https://f4fujvec47.execute-api.ap-south-1.amazonaws.com`. Region for Lambda, API Gateway, and DynamoDB is `ap-south-1`. Bedrock is still in fallback mode until `BEDROCK_MODEL_ID` and `BEDROCK_REGION` are confirmed.

## Services

| Service | Role |
|---|---|
| Amazon API Gateway HTTP API | Public HTTPS API. CORS is configured once on the API resource. |
| AWS Lambda `BlanketRunApi` | FastAPI + Mangum. Python 3.12, x86_64, 512 MB, 28s timeout. |
| AWS Lambda `BlanketRunStream` | DynamoDB Streams consumer. Replans active runs when a need changes. |
| Amazon DynamoDB table `BlanketRun` | Single-table store, on-demand billing, Streams `NEW_AND_OLD_IMAGES`. |
| Amazon Bedrock | Optional multimodal and text model via Converse. Model ID and region come from `BEDROCK_MODEL_ID` and `BEDROCK_REGION`. |
| Strands Agents SDK | Dispatcher explanation only. The route itself is deterministic code. |

The frontend polls `GET /board`, `GET /events`, and `GET /runs/{id}` every few seconds. There is no websocket.

Auth is a shared join code (`JOIN_CODE`, default `WINTER26`) on `POST /volunteers/join`. There is no Cognito.

## Data model

One table, keys `PK` / `SK`, one GSI (`GSI1PK` / `GSI1SK`, projection ALL).

| Entity | PK | SK | GSI1PK | GSI1SK |
|---|---|---|---|---|
| Point | `POINT#{id}` | `META` | `TYPE#POINT` | `{id}` |
| Shelter | `SHELTER#{id}` | `META` | `TYPE#SHELTER` | `{id}` |
| Bundle | `BUNDLE#{id}` | `META` | `TYPE#BUNDLE` | `{createdAt}#{id}` |
| Need | `NEED#{id}` | `META` | `TYPE#NEED` | `{createdAt}#{id}` |
| Run | `RUN#{id}` | `META` | `TYPE#RUN` | `{createdAt}#{id}` |
| Volunteer | `VOL#{id}` | `META` | `TYPE#VOL` | `{name lowercased}` |
| Event | `EVENT#{id}` | `META` | `TYPE#EVENT` | `{ts}#{id}` |

The board is four GSI queries: points, shelters, bundles, needs. The table is small, so there is no pagination. Every mutable entity has an integer `version` that increments on update.

IDs are short prefixed strings (`bd_`, `nd_`, `rn_`, `vol_`, `ev_`) plus 8 hex chars.

## Atomic claim

`POST /bundles/{id}/claim` is one DynamoDB `UpdateItem`:

- Condition: `attribute_exists(PK) AND #status = :available`
- Update: set `status = CLAIMED`, `claimedBy`, `claimedByName`, `version = version + 1`

There is no read-then-write and no application lock. The condition is the lock. If the condition fails, the handler reads the bundle, writes a `CLAIM_REJECTED` event, and returns **409** with `claimedByName` and up to 3 nearest `AVAILABLE` alternatives.

A live two-volunteer race on `bd_seed1` produced one `200` and one `409`. The concurrency script now fires **8** simultaneous claims and expects **1 × 200** and **7 × 409**. That 8-way run passed on the deployed API.

## Planner

`backend/app/planner.py` computes stops. The Strands agent may rewrite `explanation` and `lastChange`, but it does not choose a different route. If the agent call fails, a template string is used and `aiMode` is `fallback`.

`plan_run`:

1. Reject `CAPACITY_EXCEEDED` if bundle items exceed van capacity. Reject `NO_OPEN_NEEDS` if no need has remaining quantity.
2. Pickup order is nearest-neighbour from the volunteer start, one stop per bundle.
3. Allocate carried items to open needs sorted by deadline, then distance from the last pickup. Each item type gets `min(carried, remaining)`. Leftovers go in `unallocated`.
4. Dropoff order is nearest-neighbour from the last pickup over shelters that received an allocation.
5. ETA uses haversine km at 20 km/h plus 5 minutes per stop. `lateRisk` is true when arrival is after the need deadline.
6. Remaining need is requested minus delivered minus quantities already allocated to other active runs.

## Stream-driven replan

`BlanketRunStream` is subscribed to the table stream. On a `NEED` `MODIFY` where `items`, `deadline`, or `status` changed, it finds `PLANNED` or `IN_PROGRESS` runs with a not-done dropoff for that shelter and calls replan.

Replan keeps completed stops, reallocates remaining cargo, and may atomically claim an extra `AVAILABLE` bundle within 5 km of the route if the need grew and the van has spare capacity. Bundles that lose the claim race are skipped. The run `version` increments, `lastChange` is set, and a `RUN_REPLANNED` event is written.

On the live stack, patching `nd_seed1` caused the run version to move from 1 to 2 and added pickup `bd_seed5` in about 1 second.

## Fallback design

Every AI path tries Bedrock and, on missing model ID, timeout (8s), exception, or unparseable output, returns a deterministic fallback with `aiMode: "fallback"`. The demo path does not depend on model access.

- Photo: empty counts, `confidence: 0`, note `AI unavailable, please enter counts manually`.
- Need parse: regex for a number followed by blanket/kambal/jacket/sweater, shelter match by keyword, deadline `null`.
- Dispatcher: template explanation that names the earliest-deadline shelter.

`GET /health` currently returns `aiAvailable: false` because `BEDROCK_MODEL_ID` is empty.

## Account limits and measurements

**Lambda concurrency.** `aws lambda get-account-settings` reported `ConcurrentExecutions: 10`. A 20-way claim burst produced one winner plus some `503` responses, and CloudWatch `Throttles` confirmed the cause. Reserved or provisioned concurrency is not used. The live concurrency script is capped at 8 so it stays under the account limit of 10.

**CORS preflight.** The deployed API has CORS `AllowOrigins: *`, methods `GET, POST, PATCH, OPTIONS`, headers `*`. Routes are registered as `GET`, `POST`, and `PATCH` separately so API Gateway answers `OPTIONS` itself. Preflight from `Origin: http://localhost:5173` returns **204** with `access-control-allow-origin`, `access-control-allow-methods`, and `access-control-allow-headers`.

**Cold start** (client time from this machine, after forcing a new execution environment):

| Request | Cold | Warm |
|---|---|---|
| `GET /board` | 2.94 s | 0.39 s |
| `POST /runs/plan` | 3.06 s | n/a (plan is a create) |
| `GET /runs/{id}` after plan | n/a | 0.37 s |

CloudWatch `Init Duration` on those cold invokes was about **1.33 s**. Handler duration was about **272 ms** for `/board` and about **1.03 s** for `/runs/plan` in fallback mode. The package is about 70 MB unzipped because it includes Strands and its dependencies.

**Build.** Docker Desktop is installed but the daemon was not running. The Lambda zip was built with manylinux wheels for Python 3.12 x86_64 so Windows-only packages such as `pywin32` were not included. SAM's Python builder excludes `*.so` when it copies a prebuilt folder, so the template points at `backend/lambda.zip` produced by `backend/scripts/build_linux_package.py`.
