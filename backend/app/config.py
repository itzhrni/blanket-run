"""Environment configuration. Bedrock IDs are never hardcoded."""

from __future__ import annotations

import os


def table_name() -> str:
    return os.environ.get("TABLE_NAME", "").strip()


def join_code() -> str:
    return os.environ.get("JOIN_CODE", "WINTER26")


def bedrock_region() -> str:
    return os.environ.get("BEDROCK_REGION", "us-east-1").strip() or "us-east-1"


def bedrock_model_id() -> str:
    return os.environ.get("BEDROCK_MODEL_ID", "").strip()


def use_memory_store() -> bool:
    flag = os.environ.get("USE_MEMORY_STORE", "").strip().lower()
    if flag in {"1", "true", "yes"}:
        return True
    return not table_name()


def aws_region() -> str:
    return os.environ.get("AWS_REGION") or os.environ.get("AWS_DEFAULT_REGION") or "ap-south-1"
