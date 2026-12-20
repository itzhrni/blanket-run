# Blanket Run audit

This audit is based on the code on `merge-live-backend`, which was branched from `main`, and on read-only checks of the live API and Amplify URLs. Nothing here is a guess about unstated product intent.

Live checks used for this audit:

- `GET https://f4fujvec47.execute-api.ap-south-1.amazonaws.com/health` returned `{"ok":true,"aiAvailable":false,"version":"1.0.0"}`.
- `GET https://main.d36m2hn75uiiqe.amplifyapp.com/` returned HTTP 200.
- Live API Gateway routes: `GET /{proxy+}`, `POST /{proxy+}`, `PATCH /{proxy+}`, `GET /`.
- Live Lambda handlers: `BlanketRunApi` = `app.handler.handler`, `BlanketRunStream` = `app.stream_handler.handler`. Both have empty `BEDROCK_MODEL_ID`.
- CloudFormation stack `blanket-run` status: `UPDATE_COMPLETE`. API output: `https://f4fujvec47.execute-api.ap-south-1.amazonaws.com`.

## 1. User-facing features

Routes are declared in `frontend/src/App.tsx`. Navigation labels are in `frontend/src/components/Layout.tsx`. Live versus mock API selection is in `frontend/src/api/client.ts` (`VITE_API_MODE === 'live'`).

### Join

`JoinModal` in `frontend/src/components/JoinModal.tsx` asks for a name and a join code. The join code field is prefilled with `WINTER26`. Submit calls `joinVolunteer` in `frontend/src/api/live.ts`, which posts to `POST /volunteers/join`.

Backend: `volunteers_join` in `backend/app/main.py` calls `join_volunteer` in `backend/app/service.py`. The code must equal `JOIN_CODE` (default `WINTER26` in `backend/app/config.py`). If a volunteer with the same lowercased name already exists, that record is returned. Otherwise a new `vol_` id is stored. The browser keeps only `volunteerId` and `name` in `localStorage` (`frontend/src/hooks/useVolunteer.ts`).

The join modal opens on first visit because `App` sets `showJoinModal = joinOpen || !volunteer`.

### Board

`BoardPage` in `frontend/src/pages/BoardPage.tsx` polls `GET /board` and `GET /events` every 3 seconds through `usePolling` (`frontend/src/hooks/usePolling.ts`). Polling pauses while the tab is hidden.

Backend: `board` / `board_snapshot` returns points, shelters, bundles, needs, and `serverTime`. `events` / `events_feed` returns recent events.

The page draws a Leaflet map with OpenStreetMap tiles (`https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png`). A joined volunteer can claim an available bundle. `handleClaim` posts `POST /bundles/{id}/claim`. On 409 it shows the winner name and suggested alternatives.

### Add stock

`StockPage` in `frontend/src/pages/StockPage.tsx` lets a volunteer pick a collection point, upload or capture a photo, resize it in the browser to a JPEG with max edge 1280 and quality 0.8, then call `POST /bundles/analyze-photo`.

Backend: `bundles_analyze_photo` calls `analyze_photo_request`, then `analyze_photo` in `backend/app/ai.py`. If `BEDROCK_MODEL_ID` is empty, `analyze_photo` returns `photo_fallback()`: empty counts, `confidence: 0`, note `AI unavailable, please enter counts manually`, `aiMode: "fallback"`. The volunteer edits counts and saves with `POST /bundles` (`create_bundle`). Source is `photo` if an image was attached, otherwise `manual`.

The stock page copy currently says “Counts are suggested automatically”. That is not what the live fallback path does. See section 6.

### Needs

`NeedsPage` in `frontend/src/pages/NeedsPage.tsx` polls the board every 3 seconds. A volunteer can paste a message and call `POST /needs/parse`. Backend `parse_need` in `backend/app/ai.py` uses Bedrock only when a model id is set. Otherwise `parse_need_fallback` extracts counts with regex and guesses a shelter from names and keywords. Fallback deadlines are `null`. The volunteer edits the draft and confirms with `POST /needs` (`create_need`).

Existing needs can be raised with `PATCH /needs/{id}` (`handleRaiseNeed` / `update_need`). That write is what the stream handler watches.

### Race demo

`RacePage` in `frontend/src/pages/RacePage.tsx` joins two volunteers named Riya and Kabir with join code `WINTER26`, then fires two `POST /bundles/{id}/claim` calls with `Promise.all`. One 200 and one 409 is the expected result. The default target is `DEMO_RACE_BUNDLE_ID` from the mock module (seed id `bd_seed1`). **Reset demo** does not reseed the table. It creates a new manual bundle of 20 blankets and 4 jackets at the first board point, or `pt_saket`.

### My run

`RunPage` in `frontend/src/pages/RunPage.tsx` lists bundles claimed by the joined volunteer. The volunteer sets van capacity (default 60), start location (browser GPS, or **Use Saket** at `28.5245, 77.2066`), and calls `POST /runs/plan`.

Backend: `plan_new_run` in `backend/app/service.py` requires each bundle to be `CLAIMED` by that volunteer, then calls `plan_run` in `backend/app/planner.py`. The route is deterministic: nearest-neighbour pickups, allocate to open needs by deadline then distance, nearest-neighbour dropoffs. ETA uses haversine distance at 20 km/h plus 5 minutes per stop (`backend/app/geo.py`). Explanation comes from `explain_plan` in `backend/app/agent.py`. With no model id, that function returns a template string and `aiMode: "fallback"`.

The page polls `GET /runs/{id}` every 3 seconds. If `version` increases and `lastChange` is set, it shows a replan banner. Stops are completed in order with `POST /runs/{id}/stops/{idx}/complete`. The page also has a manual replan button that calls `POST /runs/{id}/replan`.

### Health

`GET /health` returns `{ok, aiAvailable, version}`. `ai_available` in `backend/app/ai.py` is false when `BEDROCK_MODEL_ID` is empty. Live health currently reports `aiAvailable: false`.

## 2. AWS services really used

The live stack matches `infra/template.yaml` on this branch and on `backend` commit `b1e4da2`.

| Service | How it is used |
|---|---|
| Amazon API Gateway HTTP API | Public API. CORS is set once on `HttpApi`: origins `*`, methods GET/POST/PATCH/OPTIONS, headers `*`. |
| AWS Lambda `BlanketRunApi` | FastAPI app via Mangum (`backend/app/handler.py`). Python 3.12, x86_64, 512 MB, 28 s timeout. |
| AWS Lambda `BlanketRunStream` | DynamoDB stream consumer (`backend/app/stream_handler.py`). Same runtime settings. |
| Amazon DynamoDB | Table `BlanketRun`, on-demand, GSI1, stream `NEW_AND_OLD_IMAGES`. |
| Amazon Bedrock | IAM and code paths exist. Live `BEDROCK_MODEL_ID` is empty, so Bedrock is not invoked. |
| AWS Amplify Hosting | Frontend build config is `frontend/amplify.yml`. The live app URL returned HTTP 200. |
| AWS IAM | SAM `DynamoDBCrudPolicy` on both functions, `DynamoDBStreamReadPolicy` on the stream function, and Bedrock invoke/converse actions on `Resource: "*"`. |
| AWS SAM / CloudFormation | Stack name `blanket-run` in `infra/samconfig.toml`, region `ap-south-1`. |

S3 is used by SAM as a deploy artifact bucket (`resolve_s3 = true`). The running app does not read or write an application S3 bucket.

Maps use OpenStreetMap tiles, not an AWS map service.

### API Gateway routes

`infra/template.yaml` on this branch registers:

- `GET /{proxy+}`
- `POST /{proxy+}`
- `PATCH /{proxy+}`
- `GET /`

Those are the same route keys returned by the live API. OPTIONS is not forwarded to Lambda, so API Gateway can answer CORS preflight.

FastAPI routes in `backend/app/main.py`:

- `GET /health`
- `POST /volunteers/join`
- `GET /board`
- `GET /events`
- `POST /bundles/analyze-photo`
- `POST /bundles`
- `POST /bundles/{bundleId}/claim`
- `POST /needs/parse`
- `POST /needs`
- `PATCH /needs/{needId}`
- `POST /runs/plan`
- `GET /runs/{runId}`
- `POST /runs/{runId}/replan`
- `POST /runs/{runId}/stops/{idx}/complete`

The `frontend` branch still has the older template (`CodeUri: ../backend/package/`, `Method: ANY`). That older template is not what is live, and it is not what this branch contains.

### DynamoDB table design

From `infra/template.yaml` and `backend/app/store.py`:

- Table name: `BlanketRun`
- Keys: `PK` (hash), `SK` (range). Every item uses `SK = META`.
- GSI1: `GSI1PK` / `GSI1SK`, projection ALL.

| Entity | PK | GSI1PK | GSI1SK |
|---|---|---|---|
| Point | `POINT#{id}` | `TYPE#POINT` | `{id}` |
| Shelter | `SHELTER#{id}` | `TYPE#SHELTER` | `{id}` |
| Bundle | `BUNDLE#{id}` | `TYPE#BUNDLE` | `{createdAt}#{id}` |
| Need | `NEED#{id}` | `TYPE#NEED` | `{createdAt}#{id}` |
| Run | `RUN#{id}` | `TYPE#RUN` | `{createdAt}#{id}` |
| Volunteer | `VOL#{id}` | `TYPE#VOL` | lowercased name |
| Event | `EVENT#{id}` | `TYPE#EVENT` | `{ts}#{id}` |

Reads of a list go through `query_gsi`. Single items use `get_item`. Seed reset uses `scan` plus `delete_item` (`DynamoStore.reset`).

### Stream trigger

`BlanketRunStream` is subscribed to `BlanketRunTable.StreamArn` with `StartingPosition: LATEST`, `BatchSize: 10`, `MaximumRetryAttempts: 2`.

### IAM

Both functions can CRUD the table. The stream function can read the stream. Both functions are allowed `bedrock:InvokeModel`, `InvokeModelWithResponseStream`, `Converse`, and `ConverseStream` on `*`. There is no Cognito, no API Gateway authorizer, and no per-route auth in the template. SAM deploy notes in `DEPLOY.md` record that the no-authorization prompts were accepted.

## 3. Double-claim prevention

This is a DynamoDB conditional `UpdateItem`, not a transaction and not an application lock.

`DynamoStore.claim_bundle` in `backend/app/store.py`:

```python
ConditionExpression="attribute_exists(PK) AND #status = :available"
UpdateExpression="SET #status = :claimed, claimedBy = :vid, claimedByName = :vname, version = version + :one"
```

`:available` is `AVAILABLE`. `:claimed` is `CLAIMED`. If DynamoDB raises `ConditionalCheckFailedException`, the store loads the existing item. Missing item becomes 404. Existing non-available item becomes `ConditionalFailed`.

`claim_bundle` in `backend/app/service.py` then writes a `CLAIM_REJECTED` event and returns HTTP 409 `ALREADY_CLAIMED` with `claimedByName` and up to 3 nearest other `AVAILABLE` bundles.

The in-memory test store uses a thread lock and the same `AVAILABLE` check. Production uses the conditional write.

Replan extra pickups call the same `store.claim_bundle`. If that claim loses, the candidate is skipped.

Run updates can also use a version condition: `attribute_exists(PK) AND #version = :expected` in `update_run`. That protects concurrent replans. It is separate from the claim race.

## 4. How a changed shelter need triggers replan

1. `PATCH /needs/{needId}` calls `update_need` in `backend/app/service.py`, which calls `DynamoStore.update_need`. That increments `version` and writes `items`, `deadline`, and/or `status`.
2. DynamoDB Streams emits a `MODIFY` record with old and new images.
3. `handler` in `backend/app/stream_handler.py` ignores non-`MODIFY` records. It keeps records whose new image `entityType` is `NEED`, or whose `PK` starts with `NEED#`.
4. `_need_changed` is true when `items`, `deadline`, or `status` differs between old and new images.
5. The handler calls `replan_runs_for_need` in `backend/app/service.py`.
6. That function loads active runs (`PLANNED` or `IN_PROGRESS`) and keeps those with a not-done dropoff whose `placeId` equals the need’s `shelterId`.
7. For each matching run it calls `replan_existing_run`, which calls `replan_run` in `backend/app/planner.py`.
8. Replan keeps completed stops, reallocates remaining cargo, and may atomically claim one extra available bundle within 5 km of the remaining route if the need grew and the van has spare capacity.
9. The run is written with `update_run(..., expected_version=...)`. A `RUN_REPLANNED` event is stored.
10. The My run page sees the new `version` and `lastChange` on its next poll and shows the banner.

The stream reason string is `Need {id} at {shelterId} changed`. It uses the shelter id, not the shelter name.

## 5. Implemented but disabled or unused

- **Amazon Bedrock photo counting, need parsing, and dispatcher rewrite.** Code is in `backend/app/ai.py` and `backend/app/agent.py`. Live `BEDROCK_MODEL_ID` is empty. `GET /health` returns `aiAvailable: false`. `POST /bundles/analyze-photo` returns fallback with empty counts. Need parse uses regex. Plan explanations use the template in `template_explanation`.
- **Strands Agents SDK.** Imported only inside `explain_plan` when Bedrock is configured. Unused on the live path.
- **`backend/scripts/check_bedrock.py`.** Manual check script. Not part of the request path.
- **Frontend mock mode.** `VITE_API_MODE` defaults to mock unless set to `live`. Mock can simulate `aiMode: "bedrock"`. The live Amplify app is a separate deployed build; this audit did not inspect the Amplify environment variables.
- **`infer_deadline_from_message`.** Present in `backend/app/ai.py`. Comment says fallback keeps deadline null. Fallback parse does not call it.
- **Memory store.** Used when `USE_MEMORY_STORE` is set or `TABLE_NAME` is empty. Live Lambda sets `TABLE_NAME`.
- **`backend/scripts/concurrent_claim.py`.** On this branch the script is capped at 8 because the account Lambda concurrency limit observed during deploy was 10. `DEPLOY.md` still describes the earlier 20-way run and the 503 throttles.

## 6. Claims in existing docs that are not true of the current code or live deploy

| Source | Claim | What is actually true | Fix |
|---|---|---|---|
| Previous root `README.md` | Kit/build instructions, including Bedrock setup as if it were part of the running demo | That was a hackathon kit README. Live Bedrock is off. | This branch replaces it with a judge README that states fallback mode. |
| `contract/CONTRACT.md` section 1 | “photograph a donation pile (AI counts items)” and “shelter post a need in plain text (AI structures it)” and “dispatcher agent” | Live photo path returns empty counts. Live parse is regex. Live explanation is a template. The contract is frozen; the live deploy does not match the AI sentences. | In submission docs, describe the live fallback behaviour. Do not edit the frozen contract. |
| `contract/CONTRACT.md` section 10 step 2 | “see AI counts (or fallback counts)” | Fallback photo counts are empty, not a guessed count. | Say volunteers enter counts manually when `aiMode` is `fallback`. |
| `frontend/README.md` Add stock | Inspect counts with `aiMode: "bedrock"` or `"fallback"` | Live analyze-photo is fallback only. | Say live mode currently returns fallback and empty counts. |
| `frontend/README.md` live status | “All 7 steps of CONTRACT.md section 10 passed in Chrome” | This audit did not re-run that browser pass. Step 2 cannot show AI counts on the live API. | Do not repeat the 7-step claim without a fresh check. Describe fallback photo entry. |
| `frontend/src/pages/StockPage.tsx` UI copy | “Counts are suggested automatically” | Live fallback does not suggest counts. | Change the UI copy. |
| `DEPLOY.md` | 20-way claim test | The 20-way burst hit the account concurrency limit of 10 and returned some 503s. | Describe the two-volunteer Race page, and the 8-way script on this branch. |
| `DEPLOY.md` build steps | `sam build` against `backend/package/` | The live template points at `backend/lambda.zip` because SAM’s Python builder dropped `*.so` files. | Update deploy notes to the zip build. |
| `CONTRACT_CHANGES.md` item 8 | CORS OPTIONS returns 405 | That was true of the `ANY` template. Live routes are now GET/POST/PATCH. Item 8 is kept as history; item 10 records the follow-up. | Keep both notes. |
| Kit README demo outline | “photo becomes stock” as an AI moment | Live photo analysis does not count items. | Script the video as manual count after a fallback response. |

## 7. Known limitations, rough edges, and security notes

**Auth.** There is no login, session, or Cognito. `POST /volunteers/join` checks a shared group code. After that, claim, plan, create bundle, and complete-stop calls send a `volunteerId` or a run id. The API does not re-check the join code on those routes. Anyone who can guess or copy a volunteer id can claim as that volunteer. Anyone who knows a run id can read it and complete its stops. `complete_stop` does not check that the caller is the run’s volunteer.

**Join code.** Default and documented code is `WINTER26`. It is hardcoded as the Race page constant, the Join modal default, and the SAM parameter default. The join modal also prints the default code on screen.

**Name reuse.** Joining with an existing name returns the existing volunteer id. That is convenient for the demo and weak as identity.

**CORS.** Allow origin is `*`. That is open, not locked to the Amplify domain.

**No API authorization.** The HTTP API routes are unauthenticated at API Gateway.

**Bedrock IAM.** Bedrock actions are allowed on `Resource: "*"`. Unused while the model id is empty.

**Photo path.** Live fallback returns zeros. The volunteer must type counts. Need-parse fallback can propose counts from the message text, then the volunteer confirms.

**Planner.** Distances are straight-line haversine, not road routing. Speed is a fixed 20 km/h. Replan claims at most one extra bundle.

**Race page timing.** Displayed elapsed times use `Math.max(12, ...)`. They are UI numbers, not a measured network race.

**Race reset.** Creates a new bundle. It does not restore seed data. Use `backend\scripts\seed.py --reset` to restore the demo table.

**Seed data.** `contract/seed.json` says names are invented and coordinates are approximate Delhi localities.

**Polling, not push.** The board and run screens poll every 3 seconds. There is no websocket.

**Frontend branch drift.** The `frontend` branch still has the older SAM template. `main` and this merge branch already contain the live backend.

**Account concurrency.** Earlier deploy notes record Lambda `ConcurrentExecutions` of 10. A large simultaneous claim burst can 503 even when the conditional write is correct.

**complete_stop and needs.** Completing a dropoff updates `itemsDelivered` and may set the need to `PARTIAL` or `FULFILLED`. That need `MODIFY` can also enter the stream handler because `status` changed.

## Open questions

- Which git branch is Amplify building? The live app returned 200, but this audit did not read the Amplify console.
- Are Amplify build env vars `VITE_API_MODE=live` and the live API URL? The 200 response does not prove the built bundle is in live mode.
- `frontend/README.md` says the 7-step demo path passed in Chrome. That was not re-verified in this audit.
