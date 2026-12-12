import asyncio
from copy import deepcopy

import pytest

from backend.app.core.errors import MetadataError
from backend.app.domain.naming import (
    automatic_name,
    name_conflicts,
    name_conflict_message,
    normalized_name,
)
from backend.app.schemas.dimension_members import DimensionMembersInput
from backend.app.schemas.measures import MeasureInput
from backend.app.schemas.sources import SourceInput
from backend.app.schemas.transactions import TransactionCreateInput
from backend.app.services.dimensions import DimensionService
from backend.app.services.sources import SourceService
from .test_source_categories import category_setup  # noqa: F401 -- shared isolated service fixture


@pytest.fixture
def naming(request):
    store, _, defaults = request.getfixturevalue("category_setup")
    source = store.documents["semantic_objects"][0]
    source["name"] = source["definition"]["tableName"] = "table1"
    source["definition"]["columns"][1]["name"] = "forecast_qty"
    second = deepcopy(source)
    second["objectId"] = "source2"
    second["name"] = second["definition"]["tableName"] = "table2"
    store.documents["semantic_objects"].append(second)
    return store, defaults.transactions, defaults


def transaction(object_id, source_id, *, name=None, measures=True):
    return TransactionCreateInput.model_validate(
        {
            "objectId": object_id,
            "name": name or object_id,
            "displayName": name or object_id,
            "definition": {"sourceId": source_id, "grainColumnIds": ["id"]},
            "measures": [
                {
                    "valueColumnId": "qty",
                    "editable": False,
                    "aggregation": {"nonTime": "sum", "time": "sum"},
                }
            ]
            if measures
            else [],
        }
    )


def measure_payload(name, transaction_id, object_id="manual"):
    return MeasureInput.model_validate(
        {
            "objectId": object_id,
            "name": name,
            "displayName": name,
            "business": {},
            "definition": {
                "measureType": "referenced",
                "transactionId": transaction_id,
                "valueColumnId": "qty",
                "aggregation": {"nonTime": "sum", "time": "sum"},
            },
        }
    )


def dimension_payload(name):
    return DimensionMembersInput.model_validate(
        {
            "objectId": "members",
            "name": name,
            "displayName": name,
            "isTimeDim": False,
            "definition": {
                "sourceId": "source",
                "columns": [
                    {
                        "columnId": "id",
                        "name": "item_id",
                        "displayName": "Item ID",
                        "sourceColumnId": "id",
                    }
                ],
                "keyColumnIds": ["id"],
                "attributeColumnIds": ["id"],
                "labelColumnId": "id",
            },
        }
    )


def test_namespaces_ignore_physical_sources_owned_catalogs_and_engine_grains():
    objects = [
        {
            "objectId": "d",
            "kind": "dimension",
            "name": "Items",
            "memberCatalogId": "members",
            "memberCatalog": {"sourceId": "s"},
        },
        {"objectId": "members", "kind": "dimensionMembers", "name": "Items"},
        {"objectId": "s", "kind": "source", "name": "Items", "definition": {}},
        {"objectId": "grain", "kind": "grain", "name": "Items"},
        {"objectId": "m", "kind": "measure", "name": "Items"},
    ]
    assert list(name_conflicts(objects)) == []
    objects.append(
        {
            "objectId": "support",
            "kind": "source",
            "name": " items ",
            "definition": {"category": "supporting"},
        }
    )
    assert len(list(name_conflicts(objects))) == 1


def test_automatic_names_prefix_then_number_and_stay_inside_name_limit():
    used = {
        normalized_name(name)
        for name in ["Forecast_Qty", "table2_forecast_qty", "table2_forecast_qty_2"]
    }
    assert (
        automatic_name("forecast_qty", used, prefix="table2") == "table2_forecast_qty_3"
    )
    assert automatic_name("forecast_qty", set(), prefix="table2") == "forecast_qty"
    long = "x" * 200
    assert len(automatic_name(long, {normalized_name(long)}, prefix="y" * 200)) == 200
    assert normalized_name("  FQTY  ") == normalized_name("fqty")


@pytest.mark.asyncio
async def test_auto_measures_prefix_collisions_and_repeated_collisions(naming):
    store, transactions, _ = naming
    for object_id, source_id in [
        ("first", "source"),
        ("second", "source2"),
        ("third", "source2"),
    ]:
        await transactions.create("m", "r", transaction(object_id, source_id))
    measures = [
        obj for obj in store.documents["semantic_objects"] if obj["kind"] == "measure"
    ]
    assert [obj["name"] for obj in measures] == [
        "forecast_qty",
        "table2_forecast_qty",
        "table2_forecast_qty_2",
    ]
    assert [
        obj["definition"]["tableName"]
        for obj in store.documents["semantic_objects"]
        if obj["kind"] == "source"
    ] == ["table1", "table2"]


@pytest.mark.asyncio
async def test_manual_measure_create_and_rename_reject_duplicates_atomically(naming):
    store, transactions, _ = naming
    await transactions.create("m", "r", transaction("first", "source"))
    await transactions.create("m", "r", transaction("second", "source2"))
    measures = transactions.measure_factory.measures
    before = deepcopy(store.documents)
    with pytest.raises(MetadataError, match="already exists") as caught:
        await measures.create("m", "r", measure_payload(" FORECAST_QTY ", "first"))
    assert caught.value.code == "duplicate_name"
    assert store.documents == before
    second = next(
        obj
        for obj in store.documents["semantic_objects"]
        if obj.get("name") == "table2_forecast_qty"
    )
    with pytest.raises(MetadataError, match="already exists"):
        await measures.update(
            "m",
            "r",
            second["objectId"],
            measure_payload("Forecast_Qty", "second", second["objectId"]),
            1,
        )
    assert store.documents == before


@pytest.mark.asyncio
async def test_all_entity_kinds_share_one_namespace(naming):
    store, transactions, _ = naming
    dimension = await DimensionService(store).create(
        "m", "r", dimension_payload("Shared")
    )
    # An owner's generated member catalog has the same name and must be accepted.
    assert dimension["name"] == "Shared"
    before = deepcopy(store.documents)
    with pytest.raises(MetadataError, match="already exists"):
        await transactions.create(
            "m", "r", transaction("tx", "source2", name=" SHARED ", measures=False)
        )
    source = SourceInput.model_validate(
        {
            "objectId": "support",
            "name": "shared",
            "definition": {
                "category": "supporting",
                "tableName": "support",
                "keyColumns": ["id"],
                "columns": [{"columnId": "id", "name": "id", "physicalType": "String"}],
            },
        }
    )
    with pytest.raises(MetadataError, match="already exists"):
        await SourceService(store).create("m", "r", source)
    assert store.documents == before


@pytest.mark.asyncio
async def test_replay_reuses_renamed_measure_and_rename_preserves_formula_references(
    naming,
):
    store, transactions, _ = naming
    payload = transaction("first", "source")
    await transactions.create("m", "r", payload)
    measure = next(
        obj for obj in store.documents["semantic_objects"] if obj["kind"] == "measure"
    )
    service = transactions.measure_factory.measures
    formula = MeasureInput.model_validate(
        {
            "objectId": "formula",
            "name": "Double Forecast",
            "displayName": "Double Forecast",
            "business": {},
            "definition": {
                "measureType": "calculated",
                "outputGrain": {"kind": "transaction", "objectId": "first"},
                "calculationType": "AggregateFirst",
                "formula": {
                    "displayText": "Forecast * 2",
                    "expression": {
                        "type": "binary",
                        "operator": "multiply",
                        "left": {
                            "type": "measureRef",
                            "measureId": measure["objectId"],
                        },
                        "right": {"type": "literal", "value": 2},
                    },
                },
            },
        }
    )
    await service.create("m", "r", formula)
    renamed = await service.update(
        "m",
        "r",
        measure["objectId"],
        measure_payload("My Forecast", "first", measure["objectId"]),
        1,
    )
    before = deepcopy(store.documents)
    await transactions.create("m", "r", payload, allow_existing=True)
    assert store.documents == before
    assert renamed["objectId"] == measure["objectId"]
    stored_formula = next(
        obj
        for obj in store.documents["semantic_objects"]
        if obj["objectId"] == "formula"
    )
    assert (
        stored_formula["definition"]["formula"]["expression"]["left"]["measureId"]
        == renamed["objectId"]
    )


@pytest.mark.asyncio
async def test_concurrent_automatic_creation_gets_distinct_measure_names(naming):
    store, service, _ = naming
    await asyncio.gather(
        service.create("m", "r", transaction("first", "source")),
        service.create("m", "r", transaction("second", "source2")),
    )
    names = [
        obj["name"]
        for obj in store.documents["semantic_objects"]
        if obj["kind"] == "measure"
    ]
    assert len({normalized_name(name) for name in names}) == 2
    assert "forecast_qty" in names


@pytest.mark.asyncio
async def test_concurrent_manual_names_accept_only_one_writer(naming):
    store, service, _ = naming
    outcomes = await asyncio.gather(
        service.create(
            "m", "r", transaction("first", "source", name="Same", measures=False)
        ),
        service.create(
            "m", "r", transaction("second", "source2", name="same", measures=False)
        ),
        return_exceptions=True,
    )
    assert sum(isinstance(outcome, MetadataError) for outcome in outcomes) == 1
    assert (
        len(
            [
                obj
                for obj in store.documents["semantic_objects"]
                if obj["kind"] == "transaction"
            ]
        )
        == 1
    )


@pytest.mark.asyncio
async def test_automatic_entity_names_also_avoid_collisions_without_renaming_source(
    naming,
):
    store, _, defaults = naming
    await DimensionService(store).create("m", "r", dimension_payload("table2"))
    source = next(
        obj
        for obj in store.documents["semantic_objects"]
        if obj["objectId"] == "source2"
    )
    created, warnings = defaults.defaults(
        source, "m", "r", store.documents["semantic_objects"]
    )
    assert not warnings
    assert created[0]["name"] == "table2_2"
    assert source["name"] == source["definition"]["tableName"] == "table2"


def test_duplicate_message_suggests_an_available_name_without_repeating_the_rule():
    existing = {"objectId": "first", "kind": "measure", "name": "forecast_qty"}
    second = {"objectId": "second", "kind": "measure", "name": "FORECAST_QTY_2"}
    requested = {"objectId": "new", "kind": "measure", "name": "forecast_qty"}
    message = name_conflict_message(
        "measure", requested, existing, [existing, second, requested]
    )
    assert (
        message
        == "A measure named “forecast_qty” already exists. Try “forecast_qty_3”."
    )
