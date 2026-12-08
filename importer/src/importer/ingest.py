"""D1 ingest client for the admin automation endpoint."""

from __future__ import annotations

import json
from typing import Any

import requests


class IngestClient:
    def __init__(self, base_url: str, token: str | None) -> None:
        self.base_url = base_url.rstrip("/")
        self.token = token

    def post_images(self, payload: dict[str, Any]) -> dict[str, Any]:
        headers = {"Content-Type": "application/json"}
        if self.token:
            headers["Authorization"] = f"Bearer {self.token}"
        endpoint = self.base_url
        if not endpoint.endswith("/api/admin/ingest/images"):
            endpoint = f"{endpoint}/api/admin/ingest/images"
        response = requests.post(
            endpoint,
            json=payload,
            headers=headers,
            timeout=180,
        )
        body: dict[str, Any] = {}
        if response.content:
            try:
                parsed = response.json()
                if isinstance(parsed, dict):
                    body = parsed
            except Exception:
                body = {"_raw": response.text[:500]}
        if response.status_code >= 400:
            message = ""
            if isinstance(body.get("error"), dict):
                message = str(body["error"].get("message") or "")
            if not message:
                message = response.text[:500] or f"HTTP {response.status_code}"
            raise RuntimeError(f"ingest failed: {response.status_code} {message}")
        if response.content and not body:
            raise RuntimeError(f"ingest returned non-JSON response: {response.status_code} {response.text[:500]}")
        return body
