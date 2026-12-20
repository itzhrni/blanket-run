# Contract change notes

Agent A assumptions (human to confirm):

1. `ItemCounts` responses always include `blanket`, `jacket`, `sweater`, and `other` as integers. Omitted request keys are treated as 0.
2. Event IDs use the `ev_` prefix plus 8 hex chars. Table PK remains `EVENT#{id}`.
3. `POST /runs/{id}/stops/{idx}/complete` requires earlier stops to already be done. Pickup marks the bundle `PICKED_UP`. Dropoff adds the stop items to `itemsDelivered` and sets the need to `PARTIAL` or `FULFILLED`. When every stop is done the run becomes `DONE` and picked-up bundles become `DELIVERED`.
4. Pickup stops always have `lateRisk: false`. Dropoff `lateRisk` uses the need deadline.
5. One pickup stop is created per bundle, even when two bundles share a collection point.
6. `GET /health` reports `aiAvailable: false` until `BEDROCK_MODEL_ID` is set and a Bedrock call succeeds.
7. Join reuses a volunteer when the lowercased name already exists, as described in OpenAPI.

Agent B findings while integrating live API (human / Agent A to resolve):

8. **Blocker — CORS preflight `OPTIONS` returns `405 Method Not Allowed`**: From `http://localhost:5173`, `OPTIONS /volunteers/join`, `OPTIONS /needs/nd_seed1`, and `OPTIONS /bundles/bd_seed1/claim` with `Origin` + `Access-Control-Request-Method` + `Access-Control-Request-Headers: content-type` all return HTTP `405` (with `access-control-allow-origin: *`, `access-control-allow-methods: GET,OPTIONS,PATCH,POST`, `access-control-allow-headers: *`). Cause: `infra/template.yaml` binds `Method: ANY` on `/` and `/{proxy+}`, so API Gateway HTTP API forwards `OPTIONS` to FastAPI instead of auto-returning `204`, and FastAPI has no `OPTIONS` route. Browsers reject non-2xx preflight responses, blocking every `POST`/`PATCH` call from localhost and Amplify. Fix options: bind explicit `GET`/`POST`/`PATCH` events instead of `ANY` in `infra/template.yaml` (recommended, keeps CORS configured once on HTTP API), or handle `OPTIONS` with `204` in FastAPI without adding duplicate CORS headers.
9. `POST /bundles/{bundleId}/claim` returns `404` when `volunteerId` is not found in DynamoDB (frontend Race page updated to call `POST /volunteers/join` for Riya and Kabir first).

10. **CORS follow-up.** Item 8 described the `Method: ANY` template. The live stack was later redeployed from `backend` with `GET`, `POST`, and `PATCH` routes and `CodeUri: ../backend/lambda.zip`. `main` already contained that backend before this merge branch. The original item 8 note is kept above.

