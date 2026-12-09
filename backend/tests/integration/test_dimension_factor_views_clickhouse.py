"""Cartesian Dimension populations reuse saved semantic outputs, not raw inputs."""

# ruff: noqa: F811
from copy import deepcopy

import pytest
from .test_csv_clickhouse import authored_clickhouse_app, clickhouse_app  # noqa: F401
from .test_planning_clickhouse import BASE, managed, create, build, table
from .test_measures_clickhouse import assert_post
from .test_object_pivots_clickhouse import pivot, schema
from .test_saved_object_views_clickhouse import raw_dimension
from backend.app.engine.graph.dependencies import ordered_dimensions
from backend.app.engine.graph.relationships import LevelRelationshipAnalyzer
from backend.app.services.dimensions import DimensionService

pytestmark = pytest.mark.integration


def public_input(document):
    return {
        k: v
        for k, v in document.items()
        if k
        not in {"version", "createdAt", "updatedAt", "modelId", "revisionId", "_id"}
    }


def test_cartesian_dimension_uses_pivoted_location_schema_and_values(
    authored_clickhouse_app,
):
    client, _, _, _ = authored_clickhouse_app
    # This test uses the current authoring policy, not historical raw-population fixtures.
    client.app.state.container.dimensions.validate_population_inputs = (
        DimensionService.validate_population_inputs
    )
    product_source = managed(client, "Products", b"product_id,brand\nP1,A\nP2,B\n")
    product = raw_dimension(product_source)
    product.update(objectId="Product", name="Product", displayName="Product")
    product["definition"].update(
        columns=[
            {
                "columnId": f"col_{i}",
                "sourceColumnId": f"col_{i}",
                "name": name,
                "displayName": name,
            }
            for i, name in enumerate(["product_id", "brand"], 1)
        ],
        keyColumnIds=["col_1"],
        labelColumnId="col_1",
        attributeColumnIds=["col_1", "col_2"],
    )
    assert_post(client, "/dimension-members", product)
    location_source = managed(
        client,
        "Locations",
        b"location_id,attribute,value\nL1,city,Mumbai\nL1,zone,West\nL2,city,Delhi\nL2,zone,North\n",
    )
    location = raw_dimension(location_source)
    stage = pivot(["col_1"], ["city", "zone"], keys=["col_1"])
    columns = schema(client, "dimension-members", "Location", location_source, stage)
    location["definition"].update(
        pivot=stage,
        columns=[
            {
                "columnId": c["columnId"],
                "sourceColumnId": c["columnId"],
                "name": c["name"],
                "displayName": c["name"],
            }
            for c in columns
        ],
        keyColumnIds=["col_1"],
        labelColumnId="col_1",
        attributeColumnIds=[c["columnId"] for c in columns],
    )
    saved_location = assert_post(client, "/dimension-members", location)
    owners = {}
    for name in ["Product", "Location"]:
        owner = client.portal.call(
            client.app.state.container.dimension_members.owner,
            "default_model",
            "revision_1",
            name,
        )
        output = client.post(BASE + "/dimensions/schema", json=public_input(owner))
        assert output.status_code == 200, output.text
        owners[name] = (
            owner,
            {c["name"]: c["columnId"] for c in output.json()["columns"]},
        )
    product_owner, product_columns = owners["Product"]
    location_owner, location_columns = owners["Location"]
    assert set(location_columns) == {"location_id", "city", "zone"}
    child = {
        "objectId": "product_location",
        "kind": "dimension",
        "name": "ProductLocation",
        "displayName": "ProductLocation",
        "definition": {
            "population": {
                "operation": "cartesian_product",
                "factors": [
                    {
                        "factorId": "p",
                        "sourceId": product_owner["objectId"],
                        "selectedColumnIds": [product_columns["product_id"]],
                    },
                    {
                        "factorId": "l",
                        "sourceId": location_owner["objectId"],
                        "selectedColumnIds": list(location_columns.values()),
                    },
                ],
            },
            "grain": {
                "keyIds": ["product", "location"],
                "columns": [
                    {
                        "grainColumnId": "product",
                        "name": "product_id",
                        "populationRef": {
                            "factorId": "p",
                            "columnId": product_columns["product_id"],
                        },
                    },
                    {
                        "grainColumnId": "location",
                        "name": "location_id",
                        "populationRef": {
                            "factorId": "l",
                            "columnId": location_columns["location_id"],
                        },
                    },
                ],
            },
            "populationAttributes": [
                {
                    "columnId": name,
                    "name": name,
                    "populationRef": {
                        "factorId": "l",
                        "columnId": location_columns[name],
                    },
                }
                for name in ["city", "zone"]
            ],
            "memberBindings": [],
        },
    }
    raw_child = deepcopy(child)
    raw_child["objectId"] = "rejected_raw_population"
    raw_child["definition"]["population"]["factors"][0]["sourceId"] = product_source
    rejected_raw = client.post(BASE + "/dimensions", json=raw_child)
    assert rejected_raw.status_code == 422, rejected_raw.text
    assert rejected_raw.json()["error"]["code"] == "dimension_population_required"
    rejected_draft = client.post(
        BASE + "/dimensions/editor/draft/build",
        json={"definition": raw_child, "expectedVersion": None},
        headers={"Idempotency-Key": "raw-input-not-allowed"},
    )
    assert rejected_draft.status_code == 422, rejected_draft.text
    assert rejected_draft.json()["error"]["code"] == "dimension_population_required"
    create(client, child)
    result = build(client, "product_location")
    assert result["state"] == "succeeded", result
    actual = table(client, "product_location")
    assert {tuple(row) for row in actual["rows"]} == {
        ("P1", "L1", "Mumbai", "West"),
        ("P1", "L2", "Delhi", "North"),
        ("P2", "L1", "Mumbai", "West"),
        ("P2", "L2", "Delhi", "North"),
    }
    objects = client.portal.call(
        client.app.state.container.dimensions.graph_objects,
        client.app.state.container.store.repository,
        "default_model",
        "revision_1",
    )
    ordered = [d["objectId"] for d in ordered_dimensions(objects)]
    assert ordered.index(location_owner["objectId"]) < ordered.index("product_location")
    analyzer = LevelRelationshipAnalyzer(objects)
    assert (
        analyzer.outputs(location_owner["objectId"])[
            location_columns["location_id"]
        ].tokens
        <= analyzer.outputs("product_location")["location"].tokens
    )
    changed = deepcopy(location)
    changed["definition"]["attributeColumnIds"] = ["col_1"]
    rejected = client.put(
        BASE + "/dimension-members/Location",
        json=changed,
        headers={"If-Match": str(saved_location["version"])},
    )
    assert rejected.status_code == 422, (
        rejected.text
    )  # A dependent selection cannot silently turn into a raw-field read.
