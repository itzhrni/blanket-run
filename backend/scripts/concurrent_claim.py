"""Fire 20 concurrent claims at one bundle against a live API URL."""

from __future__ import annotations

import argparse
import json
import sys
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed


def post_json(url: str, payload: dict) -> tuple[int, dict]:
    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(url, data=data, headers={"Content-Type": "application/json"}, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            body = json.loads(resp.read().decode("utf-8"))
            return resp.status, body
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8")
        try:
            body = json.loads(raw)
        except json.JSONDecodeError:
            body = {"raw": raw}
        return exc.code, body


def join(base: str, name: str, join_code: str) -> str:
    status, body = post_json(f"{base}/volunteers/join", {"name": name, "joinCode": join_code})
    if status != 200:
        raise SystemExit(f"join failed for {name}: {status} {body}")
    return body["id"]


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--base-url", required=True)
    parser.add_argument("--bundle-id", default="bd_seed1")
    parser.add_argument("--join-code", default="WINTER26")
    parser.add_argument("--n", type=int, default=20)
    args = parser.parse_args()
    base = args.base_url.rstrip("/")

    volunteer_ids = [join(base, f"Racer{i:02d}", args.join_code) for i in range(args.n)]

    def claim(vid: str) -> int:
        status, _ = post_json(f"{base}/bundles/{args.bundle_id}/claim", {"volunteerId": vid})
        return status

    statuses: list[int] = []
    with ThreadPoolExecutor(max_workers=args.n) as pool:
        futures = [pool.submit(claim, vid) for vid in volunteer_ids]
        for fut in as_completed(futures):
            statuses.append(fut.result())

    wins = statuses.count(200)
    losses = statuses.count(409)
    print(json.dumps({"wins": wins, "conflicts": losses, "statuses": statuses}))
    if wins != 1 or losses != args.n - 1:
        sys.exit(1)


if __name__ == "__main__":
    main()
