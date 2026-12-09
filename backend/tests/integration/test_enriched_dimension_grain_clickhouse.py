"""Final grain can use enrichment while lookup IDs remain internal."""

# ruff: noqa: F811
from copy import deepcopy

import pytest
from .test_csv_clickhouse import authored_clickhouse_app, clickhouse_app  # noqa: F401
from .test_planning_clickhouse import BASE, managed, create, build, table
from .test_measures_clickhouse import assert_post
from backend.app.services.dimensions import DimensionService
from backend.app.engine.graph.relationships import LevelRelationshipAnalyzer

pytestmark = pytest.mark.integration


def catalog(client, name, csv, fields, keys, time=False):
    source = managed(client, name + "Input", csv)
    definition = {
        "sourceId": source,
        "columns": [
            {
                "columnId": f"col_{i}",
                "sourceColumnId": f"col_{i}",
                "name": field,
                "displayName": field,
            }
            for i, field in enumerate(fields, 1)
        ],
        "keyColumnIds": [f"col_{i}" for i in keys],
        "labelColumnId": f"col_{keys[0]}",
        "attributeColumnIds": [f"col_{i}" for i in range(1, len(fields) + 1)],
    }
    if time:
        definition["time"] = {
            "baseGrain": "day",
            "dateColumnId": "col_1",
            "orderingColumnId": "col_1",
        }
    assert_post(
        client,
        "/dimension-members",
        {
            "objectId": name,
            "kind": "dimensionMembers",
            "name": name,
            "displayName": name,
            "isTimeDim": time,
            "definition": definition,
        },
    )
    owner = client.portal.call(
        client.app.state.container.dimension_members.owner,
        "default_model",
        "revision_1",
        name,
    )
    return owner


def setup_dimension(client):
    client.app.state.container.dimensions.validate_population_inputs = (
        DimensionService.validate_population_inputs
    )
    product = catalog(
        client,
        "Product",
        b"product_id,brand\nP1,A\nP2,A\nP3,B\n",
        ["product_id", "brand"],
        [1],
    )
    location = catalog(
        client,
        "Location",
        b"location_id,zone\nL1,West\nL2,West\nL3,North\n",
        ["location_id", "zone"],
        [1],
    )
    intersection = catalog(
        client,
        "ValidPairs",
        b"product_id,location_id\nP1,L1\nP2,L2\nP3,L3\n",
        ["product_id", "location_id"],
        [1, 2],
    )
    calendar = catalog(
        client,
        "Calendar",
        b"date,week_id,month\n2026-01-26,W5,2026-01\n2026-01-27,W5,2026-01\n2026-02-01,W5,2026-02\n2026-02-02,W6,2026-02\n",
        ["date", "week_id", "month"],
        [1],
        True,
    )
    columns = [
        {
            "grainColumnId": "join_product",
            "name": "product_id",
            "populationRef": {"factorId": "pairs", "columnId": "col_1"},
        },
        {
            "grainColumnId": "join_location",
            "name": "location_id",
            "populationRef": {"factorId": "pairs", "columnId": "col_2"},
        },
        {
            "grainColumnId": "week",
            "name": "week_id",
            "populationRef": {"factorId": "calendar", "columnId": "da_unused"},
        },
        {
            "grainColumnId": "month",
            "name": "month",
            "populationRef": {"factorId": "calendar", "columnId": "da_unused_month"},
        },
        {
            "grainColumnId": "brand",
            "name": "brand",
            "populationRef": {
                "memberCatalogId": product["memberCatalogId"],
                "memberColumnId": "col_2",
            },
        },
        {
            "grainColumnId": "zone",
            "name": "zone",
            "populationRef": {
                "memberCatalogId": location["memberCatalogId"],
                "memberColumnId": "col_2",
            },
        },
    ]
    schema = client.get(
        BASE + "/dimensions/" + calendar["objectId"] + "/schema"
    ).json()["columns"]
    time_columns = {c["name"]: c["columnId"] for c in schema}
    columns[2]["populationRef"]["columnId"] = time_columns["week_id"]
    columns[3]["populationRef"]["columnId"] = time_columns["month"]
    payload = {
        "objectId": "BrandZoneWeek",
        "kind": "dimension",
        "name": "BrandZoneWeek",
        "displayName": "BrandZoneWeek",
        "definition": {
            "population": {
                "operation": "cartesian_product",
                "factors": [
                    {
                        "factorId": "pairs",
                        "sourceId": intersection["objectId"],
                        "selectedColumnIds": ["col_1", "col_2"],
                    },
                    {
                        "factorId": "calendar",
                        "sourceId": calendar["objectId"],
                        "selectedColumnIds": [
                            time_columns["week_id"],
                            time_columns["month"],
                        ],
                    },
                ],
            },
            "grain": {"keyIds": ["brand", "zone", "week", "month"], "columns": columns},
            "hiddenColumnIds": ["join_product", "join_location"],
            "memberBindings": [
                {
                    "memberCatalogId": product["memberCatalogId"],
                    "keyMappings": [
                        {"grainColumnId": "join_product", "memberColumnId": "col_1"}
                    ],
                    "selectedAttributeColumnIds": ["col_2"],
                },
                {
                    "memberCatalogId": location["memberCatalogId"],
                    "keyMappings": [
                        {"grainColumnId": "join_location", "memberColumnId": "col_1"}
                    ],
                    "selectedAttributeColumnIds": ["col_2"],
                },
            ],
        },
    }
    return payload, product, location


def test_enriched_grain_preserves_valid_pairs_and_hides_lookup_ids(
    authored_clickhouse_app,
):
    client, _, _, _ = authored_clickhouse_app
    payload, product, _ = setup_dimension(client)
    create(client, payload)
    result = build(client, payload["objectId"])
    assert result["state"] == "succeeded", result
    actual = table(client, payload["objectId"])
    names = [c["name"] for c in actual["columns"]]
    assert set(names) == {"brand", "zone", "week_id", "month"}
    assert all(c["role"] == "key" for c in actual["columns"])
    expected = {
        (brand, zone, week, month)
        for brand, zone in [("A", "West"), ("B", "North")]
        for week, month in [("W5", "2026-01"), ("W5", "2026-02"), ("W6", "2026-02")]
    }
    assert {
        tuple(dict(zip(names, row))[k] for k in ["brand", "zone", "week_id", "month"])
        for row in actual["rows"]
    } == expected
    objects = client.portal.call(
        client.app.state.container.dimensions.graph_objects,
        client.app.state.container.store.repository,
        "default_model",
        "revision_1",
    )
    analyzer = LevelRelationshipAnalyzer(objects)
    assert set(analyzer.outputs("BrandZoneWeek")) == {"brand", "zone", "week", "month"}
    available = analyzer.available("BrandZoneWeek")
    assert not any(
        ("dimensionMembers", product["memberCatalogId"], "col_1") in c.tokens
        for c in available
    )
    assert analyzer.outputs("BrandZoneWeek")["week"].is_time
    tx_source = managed(
        client,
        "BrandTransactions",
        b"brand,zone,week_id,month,qty\nA,West,W5,2026-01,12\n",
    )
    transaction = {
        "objectId": "BrandTx",
        "kind": "transaction",
        "name": "BrandTx",
        "displayName": "BrandTx",
        "definition": {
            "sourceId": tx_source,
            "dimensionId": "BrandZoneWeek",
            "keyMappings": [
                {"grainColumnId": key, "sourceColumnId": f"col_{i}"}
                for i, key in enumerate(["brand", "zone", "week", "month"], 1)
            ],
        },
    }
    assert_post(client, "/transactions", transaction)
    # Conflicting visible attributes still fail rather than selecting an arbitrary member.
    bad = deepcopy(payload)
    bad["objectId"] = "BadBrandZone"
    bad["definition"]["hiddenColumnIds"] = ["join_location"]
    response = client.post(BASE + "/dimensions", json=bad)
    assert response.status_code == 422, response.text
    assert response.json()["error"]["code"] == "duplicate_planning_key"
