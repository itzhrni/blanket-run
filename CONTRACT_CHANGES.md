# Contract change notes

Agent A assumptions (human to confirm):

1. `ItemCounts` responses always include `blanket`, `jacket`, `sweater`, and `other` as integers. Omitted request keys are treated as 0.
2. Event IDs use the `ev_` prefix plus 8 hex chars. Table PK remains `EVENT#{id}`.
3. `POST /runs/{id}/stops/{idx}/complete` requires earlier stops to already be done. Pickup marks the bundle `PICKED_UP`. Dropoff adds the stop items to `itemsDelivered` and sets the need to `PARTIAL` or `FULFILLED`. When every stop is done the run becomes `DONE` and picked-up bundles become `DELIVERED`.
4. Pickup stops always have `lateRisk: false`. Dropoff `lateRisk` uses the need deadline.
5. One pickup stop is created per bundle, even when two bundles share a collection point.
6. `GET /health` reports `aiAvailable: false` until `BEDROCK_MODEL_ID` is set and a Bedrock call succeeds.
7. Join reuses a volunteer when the lowercased name already exists, as described in OpenAPI.
