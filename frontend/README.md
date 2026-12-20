# Blanket Run Frontend

React + Vite + TypeScript + Tailwind CSS frontend for **Blanket Run** (WeMakeDevs x AWS Winter Hacks).

## Screens

- **Board (`/`)**: Live Delhi OpenStreetMap view (`react-leaflet`) with collection desks, night shelters, colour-coded status markers, claim buttons, open needs, live activity ticker (3s polling), and first-visit Join modal (`WINTER26`).
- **Add stock (`/#/stock`)**: Upload or capture a donation photo, client-side resize to max 1280px JPEG (0.8), inspect counts (`aiMode: "bedrock"` or `"fallback"`), edit counts manually, and save to the board.
- **Shelter needs (`/#/needs`)**: Paste English/Hindi/Hinglish shelter messages (with one-click sample buttons), review parsed drafts, post needs, and raise existing needs inline to trigger live run replanning.
- **Race demo (`/#/race`)**: Side-by-side **Riya** and **Kabir** panes firing simultaneous `POST /bundles/:id/claim` requests via `Promise.all` (joining both volunteers via `POST /volunteers/join`). Shows the winner (`200`) and loser (`409`) with tappable alternative bundle cards and a **Reset demo** button.
- **My run (`/#/run`)**: Pick claimed bundles, set van capacity, pick browser GPS or **Use Saket**, plan a route, view numbered pickup/dropoff markers + polyline + dispatcher explanation, poll every 3s for replan banners (`lastChange`), mark stops done sequentially, and see a completion summary.

## Environment variables

| Variable | Default | Description |
|---|---|---|
| `VITE_API_MODE` | `mock` | `mock` uses the in-memory mock seeded from `..\contract\seed.json`. Set to `live` to call the deployed API Gateway URL. |
| `VITE_API_BASE_URL` | `http://localhost:3001` | Base URL for API calls when `VITE_API_MODE=live` (no trailing slash). Live backend: `https://f4fujvec47.execute-api.ap-south-1.amazonaws.com`. |

> Note: Vite bakes `VITE_*` variables into `frontend\dist\` at **build time**. Set them before running `npm run build`.

## Local development (PowerShell)

### Live mode (deployed backend)

```powershell
Set-Location frontend
npm install
$env:VITE_API_MODE = "live"
$env:VITE_API_BASE_URL = "https://f4fujvec47.execute-api.ap-south-1.amazonaws.com"
npm run dev
```

Or put them in `frontend\.env` (gitignored):

```env
VITE_API_MODE=live
VITE_API_BASE_URL=https://f4fujvec47.execute-api.ap-south-1.amazonaws.com
```

### Mock mode (offline fallback)

```powershell
Set-Location frontend
$env:VITE_API_MODE = "mock"
npm run dev
```

### Regenerating OpenAPI types

```powershell
Set-Location frontend
npm run gen:types
```

Runs `npx openapi-typescript ..\contract\openapi.yaml -o src\api\schema.d.ts`.

## Build & Deploy to AWS Amplify

### Option A: Connect Git repository (recommended)

1. Push the merged branch (`main` or `frontend`) to GitHub.
2. Open **AWS Amplify Console** → **Create new app** → choose GitHub and select the repo & branch.
3. Under **Build settings**, point Amplify to [amplify.yml](amplify.yml) (or set the app root to `frontend` and copy `amplify.yml` to the root / paste its contents in the Amplify editor):
   - Pre-build: `cd frontend && npm ci`
   - Build: `cd frontend && npm run build`
   - Artifacts `baseDirectory`: `frontend/dist`
4. Add **Environment variables** in Amplify Console (required at build time):
   - `VITE_API_MODE` = `live`
   - `VITE_API_BASE_URL` = `https://f4fujvec47.execute-api.ap-south-1.amazonaws.com`
5. Click **Save and deploy**. Amplify serves `frontend/dist` over HTTPS. No custom rewrite rules are needed because the app uses `HashRouter` (`/#/stock`, `/#/needs`, `/#/race`, `/#/run`).

### Option B: Manual zip deploy of `frontend\dist`

```powershell
Set-Location frontend
$env:VITE_API_MODE = "live"
$env:VITE_API_BASE_URL = "https://f4fujvec47.execute-api.ap-south-1.amazonaws.com"
npm run build
Compress-Archive -Path .\dist\* -DestinationPath .\blanket-run-dist.zip -Force
```

1. Open **AWS Amplify Console** → **Create new app** → **Deploy without Git**.
2. Drag and drop `frontend\blanket-run-dist.zip` and click **Save and deploy**.
3. Open the generated `https://*.amplifyapp.com` URL and run the demo path (`WINTER26`).

## Current live status

- **API**: `https://f4fujvec47.execute-api.ap-south-1.amazonaws.com` (CORS preflights return `204`).
- **AI mode**: `analyze-photo`, `needs/parse`, and run explanation currently return `aiMode: "fallback"` (neutral `auto` badge with calm manual-count and offline-rule guidance).
- **Verified**: All 7 steps of `CONTRACT.md` section 10 passed in Chrome against the live API with `0` console errors and `0` CORS errors.
- **Storage**: `localStorage` stores only `volunteerId` and `name`. Polling pauses automatically when the browser tab is hidden.
