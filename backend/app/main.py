"""FastAPI application. CORS is configured only on the HTTP API in SAM."""

from __future__ import annotations

import logging
from typing import Any

from fastapi import FastAPI, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from app.ai import ai_available
from app.errors import ApiError
from app.service import (
    analyze_photo_request,
    board_snapshot,
    claim_bundle,
    complete_stop,
    create_bundle,
    create_need,
    events_feed,
    health_payload,
    join_volunteer,
    parse_need_request,
    plan_new_run,
    read_run,
    replan_existing_run,
    update_need,
)

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("blanket-run")

app = FastAPI(title="Blanket Run API", version="1.0.0")


class JoinBody(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    joinCode: str


class ItemCounts(BaseModel):
    blanket: int = Field(default=0, ge=0)
    jacket: int = Field(default=0, ge=0)
    sweater: int = Field(default=0, ge=0)
    other: int = Field(default=0, ge=0)

    def as_dict(self) -> dict[str, int]:
        return {
            "blanket": self.blanket,
            "jacket": self.jacket,
            "sweater": self.sweater,
            "other": self.other,
        }


class CreateBundleBody(BaseModel):
    pointId: str
    items: ItemCounts
    source: str
    createdBy: str | None = None


class ClaimBody(BaseModel):
    volunteerId: str


class AnalyzePhotoBody(BaseModel):
    imageBase64: str
    mediaType: str


class ParseNeedBody(BaseModel):
    message: str = Field(max_length=2000)
    shelterId: str | None = None


class CreateNeedBody(BaseModel):
    shelterId: str
    items: ItemCounts
    deadline: str
    rawMessage: str | None = None


class PatchNeedBody(BaseModel):
    items: ItemCounts | None = None
    deadline: str | None = None
    status: str | None = None


class PlanRunBody(BaseModel):
    volunteerId: str
    lat: float
    lng: float
    vanCapacity: int = Field(ge=1)
    bundleIds: list[str] = Field(min_length=1)


class ReplanBody(BaseModel):
    reason: str | None = None


def _error_response(status: int, code: str, message: str) -> JSONResponse:
    return JSONResponse(status_code=status, content={"error": {"code": code, "message": message}})


@app.exception_handler(ApiError)
async def api_error_handler(_: Request, exc: ApiError) -> JSONResponse:
    return JSONResponse(status_code=exc.status_code, content=exc.body())


@app.exception_handler(RequestValidationError)
async def validation_handler(_: Request, exc: RequestValidationError) -> JSONResponse:
    return _error_response(400, "BAD_REQUEST", "Request validation failed")


@app.exception_handler(Exception)
async def unhandled_handler(_: Request, exc: Exception) -> JSONResponse:
    logger.exception("unhandled error: %s", exc)
    return _error_response(500, "INTERNAL_ERROR", "Unexpected server error")


@app.get("/health")
def health() -> dict[str, Any]:
    return health_payload(ai_available())


@app.post("/volunteers/join")
def volunteers_join(body: JoinBody) -> dict[str, Any]:
    return join_volunteer(body.name, body.joinCode)


@app.get("/board")
def board() -> dict[str, Any]:
    return board_snapshot()


@app.get("/events")
def events(
    since: str | None = None,
    limit: int = Query(default=50, ge=1, le=200),
) -> dict[str, Any]:
    return events_feed(since, limit)


@app.post("/bundles/analyze-photo")
def bundles_analyze_photo(body: AnalyzePhotoBody) -> dict[str, Any]:
    return analyze_photo_request(body.imageBase64, body.mediaType)


@app.post("/bundles", status_code=201)
def bundles_create(body: CreateBundleBody) -> dict[str, Any]:
    return create_bundle(body.pointId, body.items.as_dict(), body.source, body.createdBy)


@app.post("/bundles/{bundleId}/claim")
def bundles_claim(bundleId: str, body: ClaimBody) -> dict[str, Any]:
    return claim_bundle(bundleId, body.volunteerId)


@app.post("/needs/parse")
def needs_parse(body: ParseNeedBody) -> dict[str, Any]:
    return parse_need_request(body.message, body.shelterId)


@app.post("/needs", status_code=201)
def needs_create(body: CreateNeedBody) -> dict[str, Any]:
    return create_need(body.shelterId, body.items.as_dict(), body.deadline, body.rawMessage)


@app.patch("/needs/{needId}")
def needs_patch(needId: str, body: PatchNeedBody) -> dict[str, Any]:
    items = body.items.as_dict() if body.items is not None else None
    return update_need(needId, items, body.deadline, body.status)


@app.post("/runs/plan", status_code=201)
def runs_plan(body: PlanRunBody) -> dict[str, Any]:
    return plan_new_run(body.volunteerId, body.lat, body.lng, body.vanCapacity, body.bundleIds)


@app.get("/runs/{runId}")
def runs_get(runId: str) -> dict[str, Any]:
    return read_run(runId)


@app.post("/runs/{runId}/replan")
def runs_replan(runId: str, body: ReplanBody | None = None) -> dict[str, Any]:
    reason = body.reason if body else None
    return replan_existing_run(runId, reason)


@app.post("/runs/{runId}/stops/{idx}/complete")
def runs_complete_stop(runId: str, idx: int) -> dict[str, Any]:
    return complete_stop(runId, idx)
