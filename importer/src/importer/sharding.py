"""Determistic portion assignment and sharding helpers."""

from __future__ import annotations


def portion_ordinal(global_index: int, portion_size: int) -> int:
    if portion_size <= 0:
        raise ValueError("portion_size must be > 0")
    return global_index // portion_size


def portion_name(ordinal: int) -> str:
    return f"portion-{ordinal + 1:04d}"


def assign_portion(global_index: int, portion_size: int) -> tuple[int, int, int, str]:
    ordinal = portion_ordinal(global_index, portion_size)
    start = ordinal * portion_size
    end = start + portion_size - 1
    return ordinal, start, end, portion_name(ordinal)


def in_shard(ordinal: int, shard_index: int, shard_count: int) -> bool:
    if shard_count <= 0:
        return True
    return ordinal % shard_count == shard_index
