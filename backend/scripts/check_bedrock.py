"""Invoke the configured Bedrock model once and print success or the exact error."""

from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from app.ai import check_bedrock_once  # noqa: E402
from app.config import bedrock_model_id, bedrock_region  # noqa: E402


def main() -> None:
    print(f"BEDROCK_REGION={bedrock_region()}")
    print(f"BEDROCK_MODEL_ID={bedrock_model_id() or '(unset)'}")
    ok, detail = check_bedrock_once()
    if ok:
        print("SUCCESS")
        print(detail)
        sys.exit(0)
    print("FAILED")
    print(detail)
    sys.exit(1)


if __name__ == "__main__":
    main()
