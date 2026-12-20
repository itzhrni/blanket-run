"""Strands dispatcher explanation with a template fallback."""

from __future__ import annotations

import logging
from typing import Any, Callable

from app.ai import bedrock_configured
from app.config import bedrock_model_id, bedrock_region
from app.geo import haversine_km
from app.planner import critical_shelter_name

logger = logging.getLogger(__name__)


def template_explanation(run: dict[str, Any], needs: list[dict[str, Any]]) -> str:
    stops = run.get("stops") or []
    pickups = [s for s in stops if s.get("type") == "pickup"]
    dropoffs = [s for s in stops if s.get("type") == "dropoff"]
    critical = critical_shelter_name(stops, needs) or "the earliest deadline shelter"
    pickup_names = ", ".join(s.get("name", "a collection point") for s in pickups) or "the claimed bundles"
    drop_names = ", ".join(s.get("name", "a shelter") for s in dropoffs) or "open shelters"
    late = [s.get("name") for s in dropoffs if s.get("lateRisk")]
    late_sentence = (
        f" {', '.join(late)} may be reached after the posted deadline, so those stops are marked late-risk."
        if late
        else " Current ETAs stay within the posted deadlines."
    )
    return (
        f"This run picks up stock at {pickup_names} and then delivers to {drop_names}. "
        f"{critical} has the most urgent deadline, so allocation fills that need before later shelters. "
        f"Stops follow a nearest-neighbour path from the volunteer start so the van spends less time crossing Delhi."
        f"{late_sentence}"
    )


def template_last_change(run: dict[str, Any], reason: str | None, claimed_extra: dict[str, Any] | None) -> str:
    base = (reason or "A shelter need changed").rstrip(".")
    if claimed_extra:
        return f"{base}, so I added a pickup for bundle {claimed_extra.get('id')}."
    return f"{base}, so I recalculated the remaining stops."


def _build_tools(
    list_needs: Callable[[], list[dict[str, Any]]],
    list_bundles: Callable[[], list[dict[str, Any]]],
    run: dict[str, Any],
):
    from strands import tool

    @tool
    def list_open_needs() -> list[dict[str, Any]]:
        """List open shelter needs with remaining quantities."""
        return list_needs()

    @tool
    def list_available_bundles() -> list[dict[str, Any]]:
        """List bundles that are still AVAILABLE to claim."""
        return list_bundles()

    @tool
    def distance_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
        """Return haversine distance in kilometres between two coordinates."""
        return round(haversine_km(lat1, lng1, lat2, lng2), 3)

    @tool
    def describe_plan() -> dict[str, Any]:
        """Return the already computed run plan, including stops and unallocated items."""
        return {
            "stops": run.get("stops"),
            "unallocated": run.get("unallocated"),
            "vanCapacity": run.get("vanCapacity"),
            "status": run.get("status"),
        }

    return [list_open_needs, list_available_bundles, distance_km, describe_plan]


def explain_plan(
    run: dict[str, Any],
    needs: list[dict[str, Any]],
    list_needs: Callable[[], list[dict[str, Any]]],
    list_bundles: Callable[[], list[dict[str, Any]]],
    replan: bool = False,
    reason: str | None = None,
    claimed_extra: dict[str, Any] | None = None,
) -> tuple[str, str | None, str]:
    fallback_explanation = template_explanation(run, needs)
    fallback_change = template_last_change(run, reason, claimed_extra) if replan else None
    if not bedrock_configured():
        return fallback_explanation, fallback_change, "fallback"
    try:
        from strands import Agent
        from strands.models import BedrockModel

        model = BedrockModel(
            model_id=bedrock_model_id(),
            region_name=bedrock_region(),
            max_tokens=400,
            temperature=0.2,
        )
        tools = _build_tools(list_needs, list_bundles, run)
        agent = Agent(
            model=model,
            tools=tools,
            system_prompt=(
                "You are the Blanket Run dispatcher. Call describe_plan and list_open_needs. "
                "Write 2 to 4 plain sentences explaining the already computed route. "
                "Mention the deadline-critical shelter by name. Do not invent a different route. "
                "If this is a replan, also write one sentence for lastChange."
            ),
        )
        prompt = "Explain this delivery plan."
        if replan:
            prompt = (
                f"The run was replanned because: {reason or 'a need changed'}. "
                "Explain the new plan and give one lastChange sentence."
            )
        result = agent(prompt)
        text = str(result).strip()
        if not text:
            raise RuntimeError("empty agent response")
        explanation = text
        last_change = fallback_change
        if replan:
            sentences = [s.strip() for s in text.replace("\n", " ").split(".") if s.strip()]
            if sentences:
                last_change = sentences[-1] + "."
                explanation = ". ".join(sentences[:-1] or sentences) + "."
        return explanation, last_change, "bedrock"
    except Exception as exc:  # noqa: BLE001
        logger.warning("dispatcher agent fell back: %s", exc)
        return fallback_explanation, fallback_change, "fallback"
