# Blanket Run

A winter dispatch board for volunteer groups delivering donated blankets and jackets to night shelters.

Live app: https://main.d36m2hn75uiiqe.amplifyapp.com/  
Live API: https://f4fujvec47.execute-api.ap-south-1.amazonaws.com

## 1. The problem and who it is for

On a cold night, donated stock and shelter requests often move through chat threads. One volunteer photographs a pile. Another volunteer claims the same pile. A shelter raises its blanket count after a van has already left.

Blanket Run is for a volunteer group running that delivery loop: collection desks, a shared board, and night shelters. The demo data is fictional Delhi localities. The workflow is the real one: log stock, post a need, claim a bundle once, plan a run, and change the plan when the need changes.

## 2. What Blanket Run does

A volunteer opens the board and joins with a name and the group code `WINTER26`.

The board shows collection desks, shelters, open needs, and bundles. The volunteer can claim an available bundle. If two people claim the same bundle, one claim succeeds and the other gets a conflict plus nearby alternatives. The Race page fires two claims at once so that rule is visible.

On Add stock, the volunteer can attach a photo. In this deployment Amazon Bedrock is off, so the API returns empty counts and the volunteer types the numbers, then saves the bundle to a collection desk.

On Needs, a shelter message can be pasted. With Bedrock off, the API extracts counts with simple text rules and the volunteer confirms the draft before it is posted. Raising an existing need writes the new quantity.

On My run, the volunteer picks claimed bundles, sets van capacity, and plans a route. The planner matches carried items to open shelter needs and returns pickup and dropoff stops. If a need on that route changes, the run is recalculated and the page shows a `lastChange` banner. The volunteer marks stops done in order until the run is complete.

## 3. How it works

The browser talks to one HTTP API. A Lambda function runs the FastAPI app and reads and writes one DynamoDB table. When a need item changes, DynamoDB Streams invokes a second Lambda, which replans any active run that still has a dropoff at that shelter. The frontend polls the board and the open run every few seconds.

```mermaid
flowchart LR
  Browser[Amplify-hosted React app]
  APIGW[API Gateway HTTP API]
  ApiFn[Lambda BlanketRunApi]
  Table[DynamoDB BlanketRun]
  StreamFn[Lambda BlanketRunStream]

  Browser --> APIGW
  APIGW --> ApiFn
  ApiFn --> Table
  Table -->|Streams NEED modify| StreamFn
  StreamFn --> Table
  Browser -->|poll board and run| APIGW
```

The route itself is ordinary code: nearest collection points first, then dropoffs ordered by need deadline and distance. Distances are straight-line, at a fixed 20 km/h plus 5 minutes per stop. The explanation text in this deployment is a template, because the model id is empty.

## 4. Built on AWS

| Service | Role | Why it fits |
|---|---|---|
| AWS Amplify Hosting | Serves the React app | The frontend is a static Vite build. |
| Amazon API Gateway HTTP API | Public HTTPS API and CORS | One API in front of the Lambda routes. |
| AWS Lambda | `BlanketRunApi` handles requests. `BlanketRunStream` handles need changes. | Request work and stream work stay separate. |
| Amazon DynamoDB | Single table `BlanketRun` for points, shelters, bundles, needs, runs, volunteers, and events | Conditional writes give one winner per bundle. Streams notify the replan function. |
| AWS IAM | Lambda roles for table access, stream reads, and unused Bedrock permissions | The functions get only the AWS access the template declares. |

Amazon Bedrock is present in the template and in the Python code. It is not in use on the live stack: `BEDROCK_MODEL_ID` is empty and `/health` returns `aiAvailable: false`.

## 5. The hard part and how we solved it

Two volunteers can press Claim on the same bundle. A read-then-write would let both succeed. The claim path uses one DynamoDB `UpdateItem` with the condition `attribute_exists(PK) AND #status = :available`. The first writer sets the bundle to `CLAIMED`. The second write fails the condition and the API returns 409 with the winner’s name and up to three other available bundles.

Shelter needs also change after a run exists. Patching a need updates the DynamoDB item. The stream function ignores records that are not need modifications, and ignores need writes that did not change items, deadline, or status. For each active run with an unfinished dropoff at that shelter, it replans the remaining stops. If the need grew and the van has room, replan can claim one extra nearby bundle with the same conditional write. The run `version` increases, `lastChange` is stored, and the My run page picks that up on the next poll.

## 6. Honest limitations

Bedrock photo counting is disabled in this deployment. `POST /bundles/analyze-photo` returns `aiMode: "fallback"` and empty counts. Volunteers enter counts manually. Need parsing uses regex fallback, and deadlines from fallback parse are empty until the volunteer fills them in. Plan explanations are templates.

Auth is a shared group code, not user accounts. After join, the API trusts a volunteer id or a run id. CORS allows any origin. The join code `WINTER26` is the documented default and is shown in the UI.

The planner does not use road routing. The Race page reset button creates a new bundle; it does not restore the seed table.

The account Lambda concurrency limit observed during backend testing was 10. A large simultaneous claim burst can throttle even though the conditional write is correct. The demo Race page uses two claims.

## 7. What we would build next

Turn Bedrock on only after a model id is confirmed, and keep the same fallback path. Add real volunteer sessions so a copied id cannot claim or complete someone else’s run. Lock CORS to the Amplify origin. Replace straight-line ETAs with road times. Add a seed reset that the Race page can call without creating leftover bundles.

## 8. Links

- Live app: https://main.d36m2hn75uiiqe.amplifyapp.com/
- Live API: https://f4fujvec47.execute-api.ap-south-1.amazonaws.com
- Health: https://f4fujvec47.execute-api.ap-south-1.amazonaws.com/health
