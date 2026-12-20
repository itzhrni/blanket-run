# Blanket Run deploy notes

Live API URL: **https://f4fujvec47.execute-api.ap-south-1.amazonaws.com**

Bedrock `aiMode`: **fallback** (`BedrockModelId` is empty; `/health` returns `"aiAvailable": false`)

Stack: `blanket-run` in `ap-south-1`  
Join code: `WINTER26`

## Local unit tests

```powershell
cd D:\HACKATHON\Winter-Hacks\br-backend
.\.venv\Scripts\python.exe -m pytest backend\tests -q
```

## Build and deploy (Windows, no Docker daemon)

Docker Desktop is installed but the daemon is not running, so the Lambda package is built with manylinux wheels:

```powershell
cd D:\HACKATHON\Winter-Hacks\br-backend
.\.venv\Scripts\python.exe backend\scripts\build_linux_package.py
sam build -t infra\template.yaml
sam deploy --guided -t infra\template.yaml
```

Guided answers used: stack `blanket-run`, region `ap-south-1`, `JoinCode=WINTER26`, `BedrockRegion=us-east-1`, empty `BedrockModelId`, allow IAM role creation, yes to the no-authorization prompts.

## Seed

```powershell
$env:TABLE_NAME = "BlanketRun"
$env:AWS_DEFAULT_REGION = "ap-south-1"
$env:JOIN_CODE = "WINTER26"
.\.venv\Scripts\python.exe backend\scripts\seed.py --reset
```

## Live checks already run

- `GET /health` → `{"ok":true,"aiAvailable":false,"version":"1.0.0"}`
- Photo and need parse return `aiMode: "fallback"`
- Two simultaneous claims on `bd_seed1`: one `200`, one `409` with suggestions
- Plan created a run with fallback explanation
- Patching `nd_seed1` caused the stream Lambda to replan within about 1s (`version` 1 → 2, `RUN_REPLANNED`, extra pickup `bd_seed5`)

## 20-way claim test

```powershell
.\.venv\Scripts\python.exe backend\scripts\concurrent_claim.py --base-url https://f4fujvec47.execute-api.ap-south-1.amazonaws.com --bundle-id bd_seed1
```

Result on this account: **1 winner**, remaining completed claims were **409**, but some requests returned **503**. CloudWatch `Throttles` confirmed Lambda throttling. Account setting `ConcurrentExecutions` is **10**, so 20 simultaneous invokes cannot all run. The two-volunteer Race page still works. A full 20×200/409 result needs a concurrency quota of at least 20.

## Curl examples

`$API_URL = "https://f4fujvec47.execute-api.ap-south-1.amazonaws.com"`

```powershell
curl.exe -s "$API_URL/health"

$join = Join-Path $env:TEMP "join.json"
[System.IO.File]::WriteAllText($join, '{"name":"Riya","joinCode":"WINTER26"}')
curl.exe -s -X POST "$API_URL/volunteers/join" -H "Content-Type: application/json" --data-binary "@$join"

curl.exe -s "$API_URL/board"
curl.exe -s "$API_URL/events"

$bundle = Join-Path $env:TEMP "bundle.json"
[System.IO.File]::WriteAllText($bundle, '{"pointId":"pt_saket","items":{"blanket":3},"source":"manual"}')
curl.exe -s -X POST "$API_URL/bundles" -H "Content-Type: application/json" --data-binary "@$bundle"

$claim = Join-Path $env:TEMP "claim.json"
[System.IO.File]::WriteAllText($claim, '{"volunteerId":"VOLUNTEER_ID"}')
curl.exe -s -X POST "$API_URL/bundles/bd_seed1/claim" -H "Content-Type: application/json" --data-binary "@$claim"

$photo = Join-Path $env:TEMP "photo.json"
[System.IO.File]::WriteAllText($photo, '{"imageBase64":"aaaa","mediaType":"image/jpeg"}')
curl.exe -s -X POST "$API_URL/bundles/analyze-photo" -H "Content-Type: application/json" --data-binary "@$photo"

$parse = Join-Path $env:TEMP "parse.json"
[System.IO.File]::WriteAllText($parse, '{"message":"Kashmere Gate shelter: need 30 blankets before 11pm tonight, temp dropping."}')
curl.exe -s -X POST "$API_URL/needs/parse" -H "Content-Type: application/json" --data-binary "@$parse"

$need = Join-Path $env:TEMP "need.json"
[System.IO.File]::WriteAllText($need, '{"shelterId":"sh_dwarka","items":{"sweater":12},"deadline":"2026-12-21T03:30:00.000Z"}')
curl.exe -s -X POST "$API_URL/needs" -H "Content-Type: application/json" --data-binary "@$need"

$patch = Join-Path $env:TEMP "patch.json"
[System.IO.File]::WriteAllText($patch, '{"items":{"blanket":35}}')
curl.exe -s -X PATCH "$API_URL/needs/nd_seed1" -H "Content-Type: application/json" --data-binary "@$patch"

$plan = Join-Path $env:TEMP "plan.json"
[System.IO.File]::WriteAllText($plan, '{"volunteerId":"VOLUNTEER_ID","lat":28.5245,"lng":77.2066,"vanCapacity":40,"bundleIds":["bd_seed1"]}')
curl.exe -s -X POST "$API_URL/runs/plan" -H "Content-Type: application/json" --data-binary "@$plan"

curl.exe -s "$API_URL/runs/RUN_ID"

$replan = Join-Path $env:TEMP "replan.json"
[System.IO.File]::WriteAllText($replan, '{"reason":"Kashmere Gate raised its need"}')
curl.exe -s -X POST "$API_URL/runs/RUN_ID/replan" -H "Content-Type: application/json" --data-binary "@$replan"

curl.exe -s -X POST "$API_URL/runs/RUN_ID/stops/0/complete"
```

Replace `VOLUNTEER_ID` and `RUN_ID` with values from join and plan.

## Bedrock check (optional)

```powershell
$env:BEDROCK_REGION = "us-east-1"
$env:BEDROCK_MODEL_ID = "amazon.nova-lite-v1:0"
.\.venv\Scripts\python.exe backend\scripts\check_bedrock.py
```

If this fails, keep `BedrockModelId` empty and redeploy. Photo, parse, and plan still return `aiMode: "fallback"`.
