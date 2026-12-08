from importer.sharding import assign_portion, in_shard, portion_name


def test_portion_assignment() -> None:
    ordinal, start, end, name = assign_portion(1500, 1000)
    assert ordinal == 1
    assert start == 1000
    assert end == 1999
    assert name == "portion-0002"


def test_portion_name_format() -> None:
    assert portion_name(0) == "portion-0001"
    assert portion_name(12) == "portion-0013"


def test_sharding_by_portion() -> None:
    assert in_shard(0, 0, 2) is True
    assert in_shard(1, 0, 2) is False
    assert in_shard(2, 0, 2) is True
    assert in_shard(2, 1, 2) is False
