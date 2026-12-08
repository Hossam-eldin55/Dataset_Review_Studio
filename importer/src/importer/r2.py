"""R2 (S3-compatible) upload client."""

from __future__ import annotations

import os
from typing import Any

CACHE_CONTROL = "public, max-age=3600"


class R2Client:
    def __init__(
        self,
        endpoint: str,
        access_key_id: str,
        secret_access_key: str,
        bucket: str,
        public_base_url: str,
    ) -> None:
        try:
            import boto3
        except ImportError as error:  # pragma: no cover - environment dependent
            raise RuntimeError("boto3 is required for R2 uploads: pip install -r importer/requirements.txt") from error
        self._client = boto3.client(
            "s3",
            endpoint_url=endpoint,
            aws_access_key_id=access_key_id,
            aws_secret_access_key=secret_access_key,
            region_name="auto",
        )
        self._bucket = bucket
        self._public_base_url = public_base_url.rstrip("/")

    def _key(self, dataset_slug: str, key: str) -> str:
        return f"datasets/{dataset_slug}/{key}"

    def exists(self, dataset_slug: str, key: str, size: int | None = None) -> bool:
        response = self._client.head_object(
            Bucket=self._bucket,
            Key=self._key(dataset_slug, key),
        )
        if size is None:
            return True
        return int(response.get("ContentLength") or 0) == size

    def put_bytes(self, dataset_slug: str, key: str, data: bytes, content_type: str) -> None:
        self._client.put_object(
            Bucket=self._bucket,
            Key=self._key(dataset_slug, key),
            Body=data,
            ContentType=content_type,
            CacheControl=CACHE_CONTROL,
        )

    def put_file(self, dataset_slug: str, key: str, path: str, content_type: str) -> None:
        self._client.upload_file(
            Filename=path,
            Bucket=self._bucket,
            Key=self._key(dataset_slug, key),
            ExtraArgs={"ContentType": content_type, "CacheControl": CACHE_CONTROL},
        )

    def public_url(self, dataset_slug: str, key: str) -> str:
        return f"{self._public_base_url}/{self._key(dataset_slug, key)}"


def public_url(public_base_url: str, dataset_slug: str, key: str) -> str:
    return f"{public_base_url.rstrip('/')}/datasets/{dataset_slug}/{key}"
