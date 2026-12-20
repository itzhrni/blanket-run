# Blanket Run Frontend

React + Vite + TypeScript + Tailwind CSS frontend for **Blanket Run** (WeMakeDevs x AWS Winter Hacks).

## Features

- **Board (`/`)**: Live Delhi OpenStreetMap view (`react-leaflet`) with collection desks, night shelters, colour-coded status markers, claim buttons, open needs, live activity ticker (3s polling), and first-visit Join modal (`WINTER26`).
- **Add stock (`/stock`)**: Upload or capture a donation photo, client-side resize to max 1280px JPEG (0.8), inspect counts (`aiMode: "bedrock"` or `"fallback"`), edit counts manually, and save to the board.
- **Shelter needs (`/needs`)**: Paste English/Hindi/Hinglish shelter messages (with one-click sample buttons), review parsed drafts, post needs, and raise existing needs inline to trigger live run replanning.
- **Race demo (`/race`)**: Side-by-side **Riya** and **Kabir** panes firing simultaneous `POST /bundles/:id/claim` requests via `Promise.all`. Shows the winner (200) and loser (409) with tappable alternative bundle cards and a **Reset demo** button.
- **My run (`/run`)**: Pick claimed bundles, set van capacity, pick browser GPS or **Use Saket**, plan a route, view numbered pickup/dropoff markers + polyline + dispatcher explanation, poll every 3s for replan banners (`lastChange`), mark stops done, and see a completion summary.

## Environment variables

| Variable | Default | Description |
|---|---|---|
| `VITE_API_MODE` | `mock` | `mock` uses the in-memory mock seeded from `..\contract\seed.json`. Set to `live` to call the deployed API Gateway URL. |
| `VITE_API_BASE_URL` | `http://localhost:3001` | Base URL for API calls when `VITE_API_MODE=live` (no trailing slash). |

## Local development (PowerShell)

```powershell
Set-Location frontend
npm install
$env:VITE_API_MODE="mock"
npm run dev
```

To switch to the live backend later:

```powershell
$env:VITE_API_MODE="live"
$env:VITE_API_BASE_URL="https://YOUR_API_ID.execute-api.ap-south-1.amazonaws.com"
npm run dev
```

## Regenerating OpenAPI types

```powershell
Set-Location frontend
npm run gen:types
```

Runs `npx openapi-typescript ..\contract\openapi.yaml -o src\api\schema.d.ts`.

## Production build & AWS Amplify hosting

```powershell
Set-Location frontend
npm run build
```

Static output is written to `frontend\dist\`. The app uses `HashRouter` so client routes (`/#/stock`, `/#/needs`, `/#/race`, `/#/run`) work out of the box on static hosting without custom rewrite rules.

### Amplify setup steps
1. Connect the repository in the AWS Amplify Console and select the branch (`main` after merging `frontend`).
2. Set the build spec to use `frontend\amplify.yml` (or copy it to the repository root if preferred when deploying from monorepo root).
3. Add environment variables in Amplify:
   - `VITE_API_MODE` = `live` (or `mock` for a standalone demo build)
   - `VITE_API_BASE_URL` = the deployed HTTP API URL from `DEPLOY.md`
4. Deploy. Amplify builds and publishes `frontend/dist`.

## Notes

- `localStorage` stores only `volunteerId` and `name`.
- Polling automatically pauses when the browser tab is hidden.
