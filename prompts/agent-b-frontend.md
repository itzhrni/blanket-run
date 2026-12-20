# Agent B: Frontend

You are building the frontend for **Blanket Run** for a 3 to 4 hour hackathon (WeMakeDevs x AWS Winter Hacks). Judges score: idea and impact, built on AWS, **design and usability** ("would someone who isn't on your team know what to do?"), whether it works, and a 3-minute demo video. The video is all they see, so every screen must look good on a screen recording.

## Read first, in this order
1. `contract/CONTRACT.md`: decisions, behaviour, definition of done. Frozen.
2. `contract/openapi.yaml`: every endpoint and schema. Frozen.
3. `contract/seed.json`: demo data and sample messages.

## You own
`/frontend` only. Do not touch `/backend`, `/infra`, `/contract` or `/docs`.
If the contract has a gap, append a short note to `CONTRACT_CHANGES.md`, make the smallest reasonable assumption, and continue.
Work on branch `frontend`. Commit small and often.

## Stack
React + Vite + TypeScript + Tailwind, `react-leaflet` with OpenStreetMap tiles, React Router. Generate types with
`npx openapi-typescript contract/openapi.yaml -o frontend/src/api/schema.d.ts` and use them everywhere. No component library needed.

## API layer (do this first, 20 minutes)
- `src/api/client.ts` exposes one function per `operationId`. `VITE_API_MODE=mock|live` chooses the implementation.
- `src/api/mock.ts`: in-memory implementation seeded from `contract/seed.json`. It must reproduce: 409 `ClaimConflict` with suggestions, `aiMode` both `bedrock` and `fallback`, `analyze-photo` returning plausible counts after a 1.5s delay, `needs/parse` handling the sample messages, run planning with a simple nearest-neighbour plan, and a run that gets a `lastChange` and a bumped `version` when a need is patched.
- Default to mock. `DEPLOY.md` (written by the backend agent) will eventually contain the live API URL. Switch to live when it appears and fix any shape mismatches **on your side** unless the backend violates the OpenAPI file, in which case write to `CONTRACT_CHANGES.md`.
- Polling hook `usePolling(fn, 3000)` with pause when the tab is hidden. Board, events, and the active run all poll.

## Screens, in priority order

1. **Board (`/`)**: map (collection points, shelters, bundles as markers, colour by status) plus a side list of available bundles and open needs. Live event ticker at the bottom. Join dialog on first visit (name + join code), store `volunteerId` in localStorage.
2. **Add stock (`/stock`)**: choose a collection point, take or upload a photo, resize client-side to max 1280px JPEG 0.8, call `analyzePhoto`, show editable counts per item type with a confidence indicator, then Save. If `aiMode` is `fallback`, show a calm inline note that counts need to be entered manually. Never show a raw error.
3. **Shelter needs (`/needs`)**: textarea with buttons that fill in each `sampleMessages` entry. Parse, show editable draft cards (shelter picker, item counts, deadline), Confirm creates the need. A second panel lists existing needs with an inline "raise to N" control that calls `updateNeed` (used live in the demo to trigger replanning).
4. **Race (`/race`)**: **demo page, must be rock solid.** Two side-by-side panes, each a different fake volunteer, both showing the same bundle (default `demoRaceBundleId`). A single big "Claim at the same time" button fires both `claimBundle` calls with `Promise.all`. The winner pane turns green with "You got it". The loser pane shows "Riya got there 0.2s earlier" and the suggested alternatives from the 409 as tappable cards. A "Reset demo" button re-seeds by creating a fresh bundle via `createBundle`.
5. **My run (`/run`)**: pick claimed bundles, enter van capacity, use the browser location or a "use Saket" shortcut, call `planRun`. Show stops on the map with numbered markers and a polyline, a stop list (pickup/dropoff icons, ETA, red `lateRisk` chip), and the `explanation` text. Poll `getRun`; when `version` increases show a highlighted banner with `lastChange` and animate the new stop in. "Mark done" button per stop calls `completeStop`. When the run is DONE show a small summary (blankets delivered, shelters served).

## Design direction
- Warm winter feel: deep navy and cool grey base, warm amber and soft orange accents for blankets, white cards. Rounded 2xl cards, generous spacing, large tap targets (works on a phone-sized viewport and on a desktop recording at 1440px).
- One typeface (Inter or similar via the fontsource package, not a remote link).
- Status chips with consistent colours across the app: AVAILABLE green, CLAIMED amber, PICKED_UP blue, DELIVERED grey; need OPEN red, PARTIAL amber, FULFILLED green.
- Small "AI" badge next to anything with `aiMode: "bedrock"`, and a neutral "auto" badge for fallback. Do not hide fallback.
- Empty states, loading skeletons, and optimistic updates on claim. No dead buttons.
- Page title and favicon set. A short first-run hint on the board explaining the three steps: add stock, post a need, claim and run.

## Rules
- Never call `localStorage` for anything except `volunteerId`/`name`.
- Handle every error shape (`Error`, `ClaimConflict`) in the UI. Show human sentences, not codes.
- Do not add libraries that need a build-time secret or remote scripts.
- `npm run build` must succeed with zero TypeScript errors before every commit to `frontend`.
- Hosting is Amplify: keep the app a static build in `frontend/dist`, add `amplify.yml` at `/frontend`, and use hash-less client routing only if you add a `_redirects`-style rewrite note in `README`. (Simplest: use `HashRouter`.)
- If you are about to spend more than 15 minutes on one problem, simplify it and move on.

## Definition of done
Everything in CONTRACT section 10 works in both mock and live mode, the Race page works on first click every time, `npm run build` passes, and a `frontend/README.md` documents env vars (`VITE_API_MODE`, `VITE_API_BASE_URL`) and the Amplify deploy steps.
