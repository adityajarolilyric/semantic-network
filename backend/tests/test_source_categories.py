from copy import deepcopy
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from backend.app.core.errors import Conflict, MetadataError
from backend.app.schemas.source_categories import CategoryAssignment, CategorySelection
from backend.app.schemas.sources import SourceInput
from backend.app.services.base import now
from backend.app.services.measures import MeasureService
from backend.app.services.sources import SourceService
from backend.app.services.source_categories import SourceCategoryService
from backend.app.services.transaction_measures import TransactionMeasureFactory
from backend.app.services.transactions import TransactionService
from backend.app.services.upload_metadata import UploadMetadataService
from backend.tests.memory_store import MemoryStore


@pytest.fixture
def category_setup():
    store = MemoryStore()
    timestamp = now()
    source = {
        **SourceInput.model_validate(
            {
                "objectId": "source",
                "name": "Items",
                "definition": {
                    "tableName": "Items",
                    "inScope": True,
                    "columns": [
                        {"columnId": "id", "name": "item_id", "physicalType": "String"},
                        {"columnId": "qty", "name": "qty", "physicalType": "Float64"},
                    ],
                },
            }
        ).model_dump(),
        "modelId": "m",
        "revisionId": "r",
        "version": 1,
        "createdAt": timestamp,
        "updatedAt": timestamp,
    }
    store.documents = {
        "semantic_revisions": [
            {
                "modelId": "m",
                "revisionId": "r",
                "version": 1,
                "approvalStatus": "draft",
                "metadataContractVersion": 1,
                "baseDimensionId": None,
                "createdAt": timestamp,
                "updatedAt": timestamp,
            }
        ],
        "semantic_objects": [source],
    }
    transactions = TransactionService(
        store, measure_factory=TransactionMeasureFactory(MeasureService(store))
    )
    defaults = UploadMetadataService(store, 5000, None, None, transactions)
    return store, SourceCategoryService(store, 5000, defaults), defaults


async def assign(service, category, keys=None):
    selection = CategorySelection(category=category, keyColumnIds=keys)
    plan = await service.plan("m", "r", "source", selection)
    assert plan["canApply"], plan
    return await service.assign(
        "m",
        "r",
        "source",
        CategoryAssignment(
            **selection.model_dump(), expectedRevisionVersion=plan["revisionVersion"]
        ),
        plan["sourceVersion"],
    )


@pytest.mark.asyncio
async def test_dimension_role_accepts_numeric_attributes_and_selected_keys(
    category_setup,
):
    store, service, _ = category_setup
    await assign(service, "dimension", ["id"])
    objects = store.documents["semantic_objects"]
    dimension = next(o for o in objects if o["kind"] == "dimension")
    assert dimension["definition"]["grain"]["keyIds"] == ["id"]
    assert len(dimension["memberCatalog"]["columns"]) == 2
    assert not any(o["kind"] in {"measure", "transaction"} for o in objects)
    assert objects[0]["definition"]["category"] == "dimension"


@pytest.mark.asyncio
async def test_supporting_role_is_data_only_and_retry_does_not_recreate_defaults(
    category_setup,
):
    store, service, defaults = category_setup
    await assign(service, "dimension", ["id"])
    await assign(service, "supporting")
    assert [o["kind"] for o in store.documents["semantic_objects"]] == ["source"]
    assert store.documents["semantic_objects"][0]["definition"]["keyColumns"] == ["id"]
    defaults.workspace = SimpleNamespace(
        bootstrap=AsyncMock(return_value={"modelId": "m", "draftRevisionId": "r"})
    )
    defaults.is_scoped = AsyncMock(return_value=True)
    before = deepcopy(store.documents)
    assert await defaults.onboard("Items", "retry") == []
    assert store.documents == before


@pytest.mark.asyncio
async def test_transaction_role_creates_default_measures_and_blocks_their_removal(
    category_setup,
):
    store, service, _ = category_setup
    await assign(service, "transaction", ["id"])
    assert sorted(o["kind"] for o in store.documents["semantic_objects"]) == [
        "measure",
        "source",
        "transaction",
    ]
    plan = await service.plan(
        "m", "r", "source", CategorySelection(category="dimension")
    )
    assert not plan["canApply"]
    assert any("qty depends on Items" in message for message in plan["blockers"])
    before = deepcopy(store.documents)
    with pytest.raises(MetadataError, match="dependencies"):
        await service.assign(
            "m",
            "r",
            "source",
            CategoryAssignment(
                category="dimension", expectedRevisionVersion=plan["revisionVersion"]
            ),
            plan["sourceVersion"],
        )
    assert store.documents == before


@pytest.mark.asyncio
async def test_base_dimension_blocks_role_change_without_clearing_base(category_setup):
    store, service, _ = category_setup
    await assign(service, "dimension", ["id"])
    dimension = next(
        o for o in store.documents["semantic_objects"] if o["kind"] == "dimension"
    )
    store.documents["semantic_revisions"][0]["baseDimensionId"] = dimension["objectId"]
    plan = await service.plan(
        "m", "r", "source", CategorySelection(category="supporting")
    )
    assert not plan["canApply"]
    assert any("Base Dimension" in reason for reason in plan["blockers"])
    assert (
        store.documents["semantic_revisions"][0]["baseDimensionId"]
        == dimension["objectId"]
    )


@pytest.mark.asyncio
async def test_stale_plan_and_direct_source_update_cannot_bypass_category_validation(
    category_setup,
):
    store, service, _ = category_setup
    plan = await service.plan(
        "m", "r", "source", CategorySelection(category="supporting")
    )
    store.documents["semantic_revisions"][0]["version"] += 1
    before = deepcopy(store.documents)
    with pytest.raises(Conflict, match="Metadata changed"):
        await service.assign(
            "m",
            "r",
            "source",
            CategoryAssignment(
                category="supporting", expectedRevisionVersion=plan["revisionVersion"]
            ),
            plan["sourceVersion"],
        )
    assert store.documents == before
    payload = SourceInput.model_validate(
        {
            k: v
            for k, v in store.documents["semantic_objects"][0].items()
            if k not in {"modelId", "revisionId", "version", "createdAt", "updatedAt"}
        }
    )
    payload.definition.category = "supporting"
    with pytest.raises(Conflict, match="assignment endpoint"):
        await SourceService(store).update("m", "r", "source", payload, 1)
    assert store.documents == before


@pytest.mark.asyncio
async def test_empty_or_unknown_keys_cannot_commit(category_setup):
    store, service, _ = category_setup
    for keys in [[], ["missing"]]:
        plan = await service.plan(
            "m",
            "r",
            "source",
            CategorySelection(category="transaction", keyColumnIds=keys),
        )
        assert not plan["canApply"]
        assert "Select 1–32 keys" in plan["blockers"][0]
    assert len(store.documents["semantic_objects"]) == 1


@pytest.mark.asyncio
async def test_view_failure_reports_committed_metadata_and_retry_reuses_definition(
    category_setup,
):
    store, service, _ = category_setup
    service.object_views = SimpleNamespace(
        ensure_saved=AsyncMock(side_effect=Conflict("View unavailable"))
    )
    result = await assign(service, "dimension", ["id"])
    assert result["warnings"]
    assert result["source"]["definition"]["category"] == "dimension"
    dimension_id = next(
        o["objectId"]
        for o in store.documents["semantic_objects"]
        if o["kind"] == "dimension"
    )
    service.object_views.ensure_saved = AsyncMock()
    result = await assign(service, "dimension")
    assert not result["warnings"]
    assert [
        o["objectId"]
        for o in store.documents["semantic_objects"]
        if o["kind"] == "dimension"
    ] == [dimension_id]


@pytest.mark.asyncio
async def test_derived_dimension_dependency_is_named_and_blocks_conversion(
    category_setup,
):
    store, service, _ = category_setup
    await assign(service, "dimension", ["id"])
    parent = next(
        o for o in store.documents["semantic_objects"] if o["kind"] == "dimension"
    )
    child = {
        **deepcopy(parent),
        "objectId": "derived",
        "name": "Grouped items",
        "definition": {
            "population": {
                "operation": "distinct_projection",
                "sourceDimensionId": parent["objectId"],
            },
            "grain": deepcopy(parent["definition"]["grain"]),
            "memberBindings": [],
        },
    }
    child.pop("memberCatalog", None)
    child.pop("memberCatalogId", None)
    child["definition"]["grain"]["columns"][0]["populationRef"] = {
        "sourceGrainColumnId": "id"
    }
    store.documents["semantic_objects"].append(child)
    plan = await service.plan(
        "m", "r", "source", CategorySelection(category="supporting")
    )
    assert not plan["canApply"]
    assert any(
        "Grouped items depends on Items" in reason for reason in plan["blockers"]
    )


@pytest.mark.asyncio
@pytest.mark.parametrize("category", ["dimension", "transaction", "supporting"])
async def test_explicit_category_prevents_replay_from_recreating_removed_definitions(
    category_setup, category
):
    store, _, defaults = category_setup
    store.documents["semantic_objects"][0]["definition"]["category"] = category
    defaults.workspace = SimpleNamespace(
        bootstrap=AsyncMock(return_value={"modelId": "m", "draftRevisionId": "r"})
    )
    defaults.is_scoped = AsyncMock(return_value=True)
    before = deepcopy(store.documents)
    assert await defaults.onboard("Items", "retry") == []
    assert store.documents == before


def test_category_routes_are_versioned_and_plan_is_read_only(client, category_setup):
    store, _, _ = category_setup
    client.app.state.container.store.documents = deepcopy(store.documents)
    root = "/api/v1/models/m/revisions/r/sources/source/category"
    before = deepcopy(client.app.state.container.store.documents["semantic_objects"])
    response = client.post(root + "/plan", json={"category": "supporting"})
    assert response.status_code == 200, response.text
    plan = response.json()
    assert plan["canApply"]
    assert client.app.state.container.store.documents["semantic_objects"] == before
    response = client.put(
        root,
        json={
            "category": "supporting",
            "keyColumnIds": ["id"],
            "expectedRevisionVersion": plan["revisionVersion"],
        },
        headers={"If-Match": str(plan["sourceVersion"])},
    )
    assert response.status_code == 200, response.text
    assert response.json()["source"]["definition"]["category"] == "supporting"
    assert response.headers["etag"] == '"2"'
    assert client.post(root + "/plan", json={"category": "other"}).status_code == 422


@pytest.mark.asyncio
async def test_supporting_category_requires_and_persists_declared_primary_keys(
    category_setup,
):
    _, service, _ = category_setup
    plan = await service.plan(
        "m", "r", "source", CategorySelection(category="supporting", keyColumnIds=[])
    )
    assert not plan["canApply"]
    assert plan["requiresKeys"]
    result = await assign(service, "supporting", ["id"])
    assert result["source"]["definition"]["keyColumns"] == ["id"]
