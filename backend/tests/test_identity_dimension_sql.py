"""Source-backed member catalogs must not validate themselves with a self-join."""

from copy import deepcopy

from sqlglot import exp, parse_one

from backend.app.domain.dimensions import expand_member_catalogs
from backend.app.engine.populations.compiler import DimensionCompiler
from backend.app.engine.populations.planner import DimensionPlanner
from backend.app.services.dimension_grains import dimension_grain
from backend.app.engine.object_views.dependencies import input_tokens, is_current


def source_dimension():
    members = {
        "objectId": "product_members",
        "name": "Product",
        "isTimeDim": False,
        "definition": {
            "sourceId": "source_product",
            "columns": [
                {
                    "columnId": cid,
                    "sourceColumnId": cid,
                    "name": name,
                    "displayName": name,
                }
                for cid, name in [("col_1", "product_id"), ("col_2", "brand")]
            ],
            "keyColumnIds": ["col_1"],
            "labelColumnId": "col_1",
            "attributeColumnIds": ["col_1", "col_2"],
        },
    }
    dimension = dimension_grain(members)
    objects = expand_member_catalogs(
        [
            dimension,
            {"objectId": "source_product", "kind": "source", "name": "product"},
        ]
    )
    relations = {
        "source_product": {
            "physicalName": "product",
            "artifactId": "source_artifact",
            "storageMode": "source_input",
            "columns": [
                {
                    "columnId": c["columnId"],
                    "name": c["name"],
                    "nullable": False,
                    "physicalType": "String",
                }
                for c in members["definition"]["columns"]
            ],
        }
    }
    return dimension, objects, relations


def test_plain_dimension_reads_source_once_and_preserves_distinct_and_lineage():
    dimension, objects, relations = source_dimension()
    plan = DimensionPlanner().plan(dimension, objects, relations)
    compiled = DimensionCompiler("semantic").compile(plan)
    query = parse_one(compiled.sql, read="clickhouse")
    assert not plan.joins
    assert not compiled.checks
    assert len(list(query.find_all(exp.Select))) == 1
    assert [t.name for t in query.find_all(exp.Table)] == ["product"]
    assert query.args["distinct"]
    assert [c["name"] for c in compiled.schema.columns] == ["product_id", "brand"]
    assert compiled.schema.columns[1]["lineage"]["columnId"] == "col_2"
    assert "assumeNotNull" not in compiled.sql


def test_semantic_column_rename_is_a_direct_alias():
    dimension, objects, relations = source_dimension()
    dimension["memberCatalog"]["columns"][1]["name"] = "product_brand"
    objects = expand_member_catalogs(
        [o for o in objects if o["kind"] != "dimensionMembers"]
    )
    compiled = DimensionCompiler("semantic").compile(
        DimensionPlanner().plan(dimension, objects, relations)
    )
    assert (
        "brand AS product_brand" in compiled.sql
        or '"brand" AS "product_brand"' in compiled.sql
    )
    assert "JOIN" not in compiled.sql


def test_only_identity_catalog_bindings_can_be_elided():
    dimension, _, _ = source_dimension()
    binding = dimension["definition"]["memberBindings"][0]
    catalog = dimension["memberCatalog"]
    for field, value in [
        ("sourceId", "other_source"),
        (
            "filters",
            {
                "root": {
                    "type": "condition",
                    "columnId": "col_2",
                    "operator": "eq",
                    "values": ["A"],
                }
            },
        ),
        ("pivot", {"enabled": True}),
    ]:
        changed = {**catalog, field: value}
        assert not DimensionPlanner.is_identity_member_lookup(
            dimension, binding, changed
        )
    changed = deepcopy(binding)
    changed["keyMappings"][0]["memberColumnId"] = "col_2"
    assert not DimensionPlanner.is_identity_member_lookup(dimension, changed, catalog)
    changed = {**binding, "memberCatalogId": "other_catalog"}
    assert not DimensionPlanner.is_identity_member_lookup(dimension, changed, catalog)


def test_old_views_are_stale_even_if_selected_metadata_is_unchanged():
    dimension, objects, _ = source_dimension()
    tokens = input_tokens(dimension, objects, {})
    assert is_current(tokens, dimension, objects, {})
    legacy = {
        key: value for key, value in tokens.items() if key != "columnSelectionPolicy"
    }
    assert not is_current(legacy, dimension, objects, {})
