# Blanket Run

Blanket Run is a winter dispatch board for volunteer groups. Volunteers join with a name and a group code, log donated stock at collection desks, post shelter needs, claim a bundle, and plan a pickup-and-dropoff run. If a shelter need changes, the open run is recalculated.

Live app: https://main.d36m2hn75uiiqe.amplifyapp.com/

Live API: https://f4fujvec47.execute-api.ap-south-1.amazonaws.com

Demo video: https://youtu.be/F_jz-s_J4BI?si=4OleEJruEZnePqXe

This deployment does **not** use Amazon Bedrock. `GET /health` returns `aiAvailable: false`. Photo analysis returns fallback with empty counts, and the volunteer enters counts manually. Need parsing uses text rules, and the volunteer confirms the draft.

## Architecture

The React app is a static frontend. It calls one API Gateway HTTP API. Lambda `BlanketRunApi` runs the FastAPI app and stores data in DynamoDB table `BlanketRun`. When a need item changes, DynamoDB Streams invokes Lambda `BlanketRunStream`, which replans active runs that still deliver to that shelter.

A bundle claim is one DynamoDB conditional update: the item must exist and `status` must be `AVAILABLE`. The first writer wins. Later writers get HTTP 409.

```mermaid
flowchart LR
  Browser[React app] --> APIGW[API Gateway HTTP API]
  APIGW --> ApiFn[Lambda BlanketRunApi]
  ApiFn --> Table[DynamoDB BlanketRun]
  Table -->|Streams| StreamFn[Lambda BlanketRunStream]
  StreamFn --> Table
```

## Built on AWS

| Service | Role | Why it fits |
|---|---|---|
| AWS Amplify Hosting | Serves the React app | The frontend is a static Vite build. |
| Amazon API Gateway HTTP API | Public HTTPS API and CORS | One API in front of the Lambda routes. |
| AWS Lambda | `BlanketRunApi` handles requests. `BlanketRunStream` handles need changes. | Request work and stream work stay separate. |
| Amazon DynamoDB | Single table `BlanketRun` plus Streams | Conditional writes give one winner per bundle. Streams start replanning. |
| AWS IAM | Lambda roles for the table, the stream, and unused Bedrock permissions | Access is declared in `infra/template.yaml`. |

Amazon Bedrock is wired in code and IAM, and it is disabled on the live stack because `BEDROCK_MODEL_ID` is empty.

## Run locally

Frontend, live API:

```powershell
Set-Location frontend
npm install
$env:VITE_API_MODE = "live"
$env:VITE_API_BASE_URL = "https://f4fujvec47.execute-api.ap-south-1.amazonaws.com"
npm run dev
```

Frontend, mock API (no backend required):

```powershell
Set-Location frontend
$env:VITE_API_MODE = "mock"
npm run dev
```

Join code used by the demo: `WINTER26`.

Backend unit tests:

```powershell
.\.venv\Scripts\python.exe -m pytest backend\tests -q
```

## Reseed the demo table

```powershell
$env:TABLE_NAME = "BlanketRun"
$env:AWS_DEFAULT_REGION = "ap-south-1"
.\.venv\Scripts\python.exe backend\scripts\seed.py --reset
```

`--reset` deletes the current table items, then loads `contract/seed.json`.

## More detail

- Judges writeup: [WRITEUP.md](WRITEUP.md)
- Code audit: [AUDIT.md](AUDIT.md)
- Short submission text: [SUBMISSION_FORM.md](SUBMISSION_FORM.md)
- Backend architecture notes: [backend/ARCHITECTURE.md](backend/ARCHITECTURE.md)
- Frontend notes: [frontend/README.md](frontend/README.md)
- Deploy notes: [DEPLOY.md](DEPLOY.md)
