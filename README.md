# Blanket Run: Kit README

## What's in this kit

```
contract/openapi.yaml    The API. Frozen.
contract/CONTRACT.md     Decisions, data model, claim/AI/planner specs, definition of done. Frozen.
contract/seed.json       Fictional demo data and sample shelter messages.
prompts/agent-a-backend.md    Paste into Cursor (or whichever agent does backend).
prompts/agent-b-frontend.md   Paste into Antigravity (or whichever agent does frontend).
```

Suggested assignment: **Cursor to backend** (it needs terminal and AWS CLI loops: SAM deploy, curl, tests) and **Antigravity to frontend** (its browser tooling can check the UI visually). Swap if you prefer.

## Who does what

| Owner | Scope |
|---|---|
| Agent A | `/backend`, `/infra`, `DEPLOY.md` |
| Agent B | `/frontend` |
| Human(s) | `/contract`, `/docs`, AWS account setup, merging branches, demo photos, video, writeup, submission |

## Setup (human, first 20 minutes)

1. Create the repo. Copy `contract/` and `prompts/` in. Create branches `backend` and `frontend`. Commit this to `main` first.
2. AWS: create or use the account, run `aws configure` (region `ap-south-1`), install SAM CLI, claim free-tier credits or request more through the organisers' credits form if needed.
3. **Bedrock check:** in the Bedrock console, enable access to an Amazon Nova model that accepts images, note the exact model ID and the region, and send it a test prompt. Put both in the repo as `BEDROCK_MODEL_ID` and `BEDROCK_REGION`. Past builders on fresh accounts hit zero quota or blocked access, so do this now. If it's blocked, the app still works in fallback mode, so keep going and fix it in parallel.
4. Verify your student status on AWS Builder Center (mandatory) and fill in the profile picture and bio.
5. Take 3 or 4 real photos of piles of blankets and jackets (a bed, a stack on a chair), and keep them in `/docs/demo-assets`. Real photos make the AI step convincing on video.
6. Start both agents with their prompt files. Tell each one: "Read the files listed in your prompt, then begin Milestone 1."

## Timeline (3 to 4 hour build, times relative to start)

| Time | Agent A (backend) | Agent B (frontend) | Human |
|---|---|---|---|
| 0:00 | Skeleton, DynamoDB, SAM deploy | API layer and mock mode, Board screen | AWS and Bedrock setup, photos |
| 0:40 | Live URL in `DEPLOY.md`, claim test | Add stock, Needs screens in mock mode | Review `DEPLOY.md`, tell B to switch to live |
| 1:30 | AI endpoints with fallbacks | Race page, switch to live API | Merge branches into `main`, smoke test |
| 2:15 | Planner, replan, stream Lambda | Run screen, replan banner | Write demo script, start architecture diagram |
| 3:00 | Bugfixes only | Bugfixes and polish only | **Feature freeze.** Full demo run-through |
| 3:15+ | Deploy final | Deploy final to Amplify | Record video (under 3 min), writeup, Builder Center blog, submit |

Submissions close at midnight IST and need the repo, writeup and demo video. Keep the last 60 to 75 minutes for these. Do not spend them on features.

## Integration rules

- Merge `backend` and `frontend` into `main` at 0:40, 1:30 and 2:15, then run the demo path from CONTRACT section 10 each time.
- Contract changes only through the human. Agents write to `CONTRACT_CHANGES.md`; you decide, update the contract files, and tell both agents.
- If an agent is stuck on one problem for more than 15 minutes, tell it to simplify and move on.

## Demo video outline (3 minutes)

1. 0:00 to 0:20: the problem (cold nights, WhatsApp chaos). Use a real news line you can verify.
2. 0:20 to 1:00: photo becomes stock.
3. 1:00 to 1:40: shelter message becomes a need.
4. 1:40 to 2:20: Race page, double claim, one winner.
5. 2:20 to 2:45: raise a need mid-route and watch the run replan.
6. 2:45 to 3:00: architecture slide listing AWS services and where each is used.

## Writeup checklist

- Who it's for and why this season.
- Architecture diagram (Amplify, API Gateway, Lambda, DynamoDB + Streams, Bedrock, Strands).
- The hard part: concurrent claims solved with a conditional write, and the concurrency test result.
- What broke and how you handled it (for example Bedrock access, fallback design). Honest notes are what winning write-ups had.
- Link to the live app, repo and video.
