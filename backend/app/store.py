"""Single-table persistence. Memory store is used for local unit tests."""

from __future__ import annotations

import copy
import threading
from typing import Any, Iterable

from boto3.dynamodb.conditions import Key
from botocore.exceptions import ClientError

from app.clock import now_iso
from app.config import aws_region, table_name, use_memory_store
from app.ids import new_id
from app.serialize import from_dynamo, public_item, to_dynamo


class ConditionalFailed(Exception):
    """Raised when a conditional write loses the race."""


def _bundle_keys(bundle_id: str, created_at: str) -> dict[str, str]:
    return {
        "PK": f"BUNDLE#{bundle_id}",
        "SK": "META",
        "GSI1PK": "TYPE#BUNDLE",
        "GSI1SK": f"{created_at}#{bundle_id}",
        "entityType": "BUNDLE",
    }


def _need_keys(need_id: str, created_at: str) -> dict[str, str]:
    return {
        "PK": f"NEED#{need_id}",
        "SK": "META",
        "GSI1PK": "TYPE#NEED",
        "GSI1SK": f"{created_at}#{need_id}",
        "entityType": "NEED",
    }


def _run_keys(run_id: str, created_at: str) -> dict[str, str]:
    return {
        "PK": f"RUN#{run_id}",
        "SK": "META",
        "GSI1PK": "TYPE#RUN",
        "GSI1SK": f"{created_at}#{run_id}",
        "entityType": "RUN",
    }


def _event_keys(event_id: str, ts: str) -> dict[str, str]:
    return {
        "PK": f"EVENT#{event_id}",
        "SK": "META",
        "GSI1PK": "TYPE#EVENT",
        "GSI1SK": f"{ts}#{event_id}",
        "entityType": "EVENT",
    }


def _vol_keys(vol_id: str, name: str) -> dict[str, str]:
    return {
        "PK": f"VOL#{vol_id}",
        "SK": "META",
        "GSI1PK": "TYPE#VOL",
        "GSI1SK": name.strip().lower(),
        "entityType": "VOL",
    }


def _point_keys(point_id: str) -> dict[str, str]:
    return {
        "PK": f"POINT#{point_id}",
        "SK": "META",
        "GSI1PK": "TYPE#POINT",
        "GSI1SK": point_id,
        "entityType": "POINT",
    }


def _shelter_keys(shelter_id: str) -> dict[str, str]:
    return {
        "PK": f"SHELTER#{shelter_id}",
        "SK": "META",
        "GSI1PK": "TYPE#SHELTER",
        "GSI1SK": shelter_id,
        "entityType": "SHELTER",
    }


class MemoryStore:
    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._items: dict[tuple[str, str], dict[str, Any]] = {}

    def reset(self) -> None:
        with self._lock:
            self._items.clear()

    def put(self, item: dict[str, Any]) -> None:
        with self._lock:
            self._items[(item["PK"], item["SK"])] = copy.deepcopy(item)

    def get(self, pk: str, sk: str = "META") -> dict[str, Any] | None:
        with self._lock:
            item = self._items.get((pk, sk))
            return copy.deepcopy(item) if item else None

    def query_gsi(self, gsi1pk: str) -> list[dict[str, Any]]:
        with self._lock:
            rows = [copy.deepcopy(v) for v in self._items.values() if v.get("GSI1PK") == gsi1pk]
        rows.sort(key=lambda r: r.get("GSI1SK", ""))
        return rows

    def scan_all(self) -> list[dict[str, Any]]:
        with self._lock:
            return [copy.deepcopy(v) for v in self._items.values()]

    def delete(self, pk: str, sk: str = "META") -> None:
        with self._lock:
            self._items.pop((pk, sk), None)

    def claim_bundle(self, bundle_id: str, volunteer_id: str, volunteer_name: str) -> dict[str, Any]:
        with self._lock:
            key = (f"BUNDLE#{bundle_id}", "META")
            item = self._items.get(key)
            if not item:
                raise KeyError(bundle_id)
            if item.get("status") != "AVAILABLE":
                raise ConditionalFailed(bundle_id)
            item["status"] = "CLAIMED"
            item["claimedBy"] = volunteer_id
            item["claimedByName"] = volunteer_name
            item["version"] = int(item.get("version", 1)) + 1
            return copy.deepcopy(item)

    def update_need(self, need_id: str, fields: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            key = (f"NEED#{need_id}", "META")
            item = self._items.get(key)
            if not item:
                raise KeyError(need_id)
            item.update(fields)
            item["version"] = int(item.get("version", 1)) + 1
            item["updatedAt"] = fields.get("updatedAt", now_iso())
            return copy.deepcopy(item)

    def put_run(self, item: dict[str, Any]) -> None:
        self.put(item)

    def update_run(self, run_id: str, fields: dict[str, Any], expected_version: int | None = None) -> dict[str, Any]:
        with self._lock:
            key = (f"RUN#{run_id}", "META")
            item = self._items.get(key)
            if not item:
                raise KeyError(run_id)
            if expected_version is not None and int(item.get("version", 1)) != expected_version:
                raise ConditionalFailed(run_id)
            item.update(fields)
            item["version"] = int(item.get("version", 1)) + 1
            return copy.deepcopy(item)

    def update_bundle_status(self, bundle_id: str, status: str) -> dict[str, Any]:
        with self._lock:
            key = (f"BUNDLE#{bundle_id}", "META")
            item = self._items.get(key)
            if not item:
                raise KeyError(bundle_id)
            item["status"] = status
            item["version"] = int(item.get("version", 1)) + 1
            return copy.deepcopy(item)


class DynamoStore:
    def __init__(self) -> None:
        import boto3

        self._table = boto3.resource("dynamodb", region_name=aws_region()).Table(table_name())

    def reset(self) -> None:
        for item in self.scan_all():
            self.delete(item["PK"], item["SK"])

    def put(self, item: dict[str, Any]) -> None:
        self._table.put_item(Item=to_dynamo(item))

    def get(self, pk: str, sk: str = "META") -> dict[str, Any] | None:
        resp = self._table.get_item(Key={"PK": pk, "SK": sk})
        item = resp.get("Item")
        return from_dynamo(item) if item else None

    def query_gsi(self, gsi1pk: str) -> list[dict[str, Any]]:
        items: list[dict[str, Any]] = []
        kwargs: dict[str, Any] = {
            "IndexName": "GSI1",
            "KeyConditionExpression": Key("GSI1PK").eq(gsi1pk),
        }
        while True:
            resp = self._table.query(**kwargs)
            items.extend(from_dynamo(i) for i in resp.get("Items", []))
            last = resp.get("LastEvaluatedKey")
            if not last:
                break
            kwargs["ExclusiveStartKey"] = last
        return items

    def scan_all(self) -> list[dict[str, Any]]:
        items: list[dict[str, Any]] = []
        kwargs: dict[str, Any] = {}
        while True:
            resp = self._table.scan(**kwargs)
            items.extend(from_dynamo(i) for i in resp.get("Items", []))
            last = resp.get("LastEvaluatedKey")
            if not last:
                break
            kwargs["ExclusiveStartKey"] = last
        return items

    def delete(self, pk: str, sk: str = "META") -> None:
        self._table.delete_item(Key={"PK": pk, "SK": sk})

    def claim_bundle(self, bundle_id: str, volunteer_id: str, volunteer_name: str) -> dict[str, Any]:
        try:
            resp = self._table.update_item(
                Key={"PK": f"BUNDLE#{bundle_id}", "SK": "META"},
                ConditionExpression="attribute_exists(PK) AND #status = :available",
                UpdateExpression="SET #status = :claimed, claimedBy = :vid, claimedByName = :vname, version = version + :one",
                ExpressionAttributeNames={"#status": "status"},
                ExpressionAttributeValues={
                    ":available": "AVAILABLE",
                    ":claimed": "CLAIMED",
                    ":vid": volunteer_id,
                    ":vname": volunteer_name,
                    ":one": 1,
                },
                ReturnValues="ALL_NEW",
            )
        except ClientError as exc:
            code = exc.response.get("Error", {}).get("Code")
            if code == "ConditionalCheckFailedException":
                existing = self.get(f"BUNDLE#{bundle_id}")
                if not existing:
                    raise KeyError(bundle_id) from exc
                raise ConditionalFailed(bundle_id) from exc
            raise
        return from_dynamo(resp["Attributes"])

    def update_need(self, need_id: str, fields: dict[str, Any]) -> dict[str, Any]:
        names = {"#version": "version"}
        values: dict[str, Any] = {":one": 1, ":updated": fields.get("updatedAt", now_iso())}
        sets = ["#version = #version + :one", "updatedAt = :updated"]
        idx = 0
        for key, value in fields.items():
            if key in {"updatedAt", "version"}:
                continue
            idx += 1
            nk, vk = f"#f{idx}", f":v{idx}"
            names[nk] = key
            values[vk] = to_dynamo(value)
            sets.append(f"{nk} = {vk}")
        try:
            resp = self._table.update_item(
                Key={"PK": f"NEED#{need_id}", "SK": "META"},
                ConditionExpression="attribute_exists(PK)",
                UpdateExpression="SET " + ", ".join(sets),
                ExpressionAttributeNames=names,
                ExpressionAttributeValues=values,
                ReturnValues="ALL_NEW",
            )
        except ClientError as exc:
            if exc.response.get("Error", {}).get("Code") == "ConditionalCheckFailedException":
                raise KeyError(need_id) from exc
            raise
        return from_dynamo(resp["Attributes"])

    def put_run(self, item: dict[str, Any]) -> None:
        self.put(item)

    def update_run(self, run_id: str, fields: dict[str, Any], expected_version: int | None = None) -> dict[str, Any]:
        names = {"#version": "version"}
        values: dict[str, Any] = {":one": 1}
        sets = ["#version = #version + :one"]
        idx = 0
        for key, value in fields.items():
            if key == "version":
                continue
            idx += 1
            nk, vk = f"#f{idx}", f":v{idx}"
            names[nk] = key
            values[vk] = to_dynamo(value)
            sets.append(f"{nk} = {vk}")
        condition = "attribute_exists(PK)"
        if expected_version is not None:
            condition += " AND #version = :expected"
            values[":expected"] = expected_version
        try:
            resp = self._table.update_item(
                Key={"PK": f"RUN#{run_id}", "SK": "META"},
                ConditionExpression=condition,
                UpdateExpression="SET " + ", ".join(sets),
                ExpressionAttributeNames=names,
                ExpressionAttributeValues=values,
                ReturnValues="ALL_NEW",
            )
        except ClientError as exc:
            code = exc.response.get("Error", {}).get("Code")
            if code == "ConditionalCheckFailedException":
                existing = self.get(f"RUN#{run_id}")
                if not existing:
                    raise KeyError(run_id) from exc
                raise ConditionalFailed(run_id) from exc
            raise
        return from_dynamo(resp["Attributes"])

    def update_bundle_status(self, bundle_id: str, status: str) -> dict[str, Any]:
        try:
            resp = self._table.update_item(
                Key={"PK": f"BUNDLE#{bundle_id}", "SK": "META"},
                ConditionExpression="attribute_exists(PK)",
                UpdateExpression="SET #status = :status, version = version + :one",
                ExpressionAttributeNames={"#status": "status"},
                ExpressionAttributeValues={":status": status, ":one": 1},
                ReturnValues="ALL_NEW",
            )
        except ClientError as exc:
            if exc.response.get("Error", {}).get("Code") == "ConditionalCheckFailedException":
                raise KeyError(bundle_id) from exc
            raise
        return from_dynamo(resp["Attributes"])


_STORE: MemoryStore | DynamoStore | None = None
_STORE_LOCK = threading.Lock()


def get_store() -> MemoryStore | DynamoStore:
    global _STORE
    with _STORE_LOCK:
        if _STORE is None:
            _STORE = MemoryStore() if use_memory_store() else DynamoStore()
        return _STORE


def reset_store_for_tests() -> MemoryStore:
    global _STORE
    with _STORE_LOCK:
        _STORE = MemoryStore()
        return _STORE


# --- entity helpers ---

def put_point(store: Any, point: dict[str, Any]) -> None:
    item = {**point, **_point_keys(point["id"])}
    store.put(item)


def put_shelter(store: Any, shelter: dict[str, Any]) -> None:
    item = {**shelter, **_shelter_keys(shelter["id"])}
    store.put(item)


def put_volunteer(store: Any, volunteer: dict[str, Any]) -> None:
    item = {**volunteer, **_vol_keys(volunteer["id"], volunteer["name"])}
    store.put(item)


def put_bundle(store: Any, bundle: dict[str, Any]) -> None:
    item = {**bundle, **_bundle_keys(bundle["id"], bundle["createdAt"])}
    store.put(item)


def put_need(store: Any, need: dict[str, Any]) -> None:
    item = {**need, **_need_keys(need["id"], need["createdAt"])}
    store.put(item)


def put_run(store: Any, run: dict[str, Any]) -> None:
    item = {**run, **_run_keys(run["id"], run["createdAt"])}
    store.put_run(item)


def write_event(store: Any, event_type: str, message: str, refs: dict[str, str] | None = None) -> dict[str, Any]:
    event_id = new_id("ev_")
    ts = now_iso()
    event = {
        "id": event_id,
        "ts": ts,
        "type": event_type,
        "message": message,
        "refs": refs or {},
    }
    store.put({**event, **_event_keys(event_id, ts)})
    return event


def get_point(store: Any, point_id: str) -> dict[str, Any] | None:
    return public_item(store.get(f"POINT#{point_id}"))


def get_shelter(store: Any, shelter_id: str) -> dict[str, Any] | None:
    return public_item(store.get(f"SHELTER#{shelter_id}"))


def get_bundle(store: Any, bundle_id: str) -> dict[str, Any] | None:
    return public_item(store.get(f"BUNDLE#{bundle_id}"))


def get_need(store: Any, need_id: str) -> dict[str, Any] | None:
    return public_item(store.get(f"NEED#{need_id}"))


def get_run(store: Any, run_id: str) -> dict[str, Any] | None:
    return public_item(store.get(f"RUN#{run_id}"))


def get_volunteer(store: Any, volunteer_id: str) -> dict[str, Any] | None:
    return public_item(store.get(f"VOL#{volunteer_id}"))


def list_type(store: Any, gsi1pk: str) -> list[dict[str, Any]]:
    return [public_item(i) for i in store.query_gsi(gsi1pk) if public_item(i)]


def list_points(store: Any) -> list[dict[str, Any]]:
    return list_type(store, "TYPE#POINT")


def list_shelters(store: Any) -> list[dict[str, Any]]:
    return list_type(store, "TYPE#SHELTER")


def list_bundles(store: Any) -> list[dict[str, Any]]:
    return list_type(store, "TYPE#BUNDLE")


def list_needs(store: Any) -> list[dict[str, Any]]:
    return list_type(store, "TYPE#NEED")


def list_runs(store: Any) -> list[dict[str, Any]]:
    return list_type(store, "TYPE#RUN")


def list_events(store: Any, since: str | None = None, limit: int = 50) -> list[dict[str, Any]]:
    events = list_type(store, "TYPE#EVENT")
    if since:
        events = [e for e in events if e.get("ts", "") > since]
    events.sort(key=lambda e: (e.get("ts", ""), e.get("id", "")))
    if limit and len(events) > limit:
        events = events[-limit:]
    return events


def find_volunteer_by_name(store: Any, name: str) -> dict[str, Any] | None:
    needle = name.strip().lower()
    for row in store.query_gsi("TYPE#VOL"):
        if row.get("GSI1SK") == needle:
            return public_item(row)
    return None


def available_bundles(store: Any) -> list[dict[str, Any]]:
    return [b for b in list_bundles(store) if b.get("status") == "AVAILABLE"]


def active_runs(store: Any) -> list[dict[str, Any]]:
    return [r for r in list_runs(store) if r.get("status") in {"PLANNED", "IN_PROGRESS"}]
