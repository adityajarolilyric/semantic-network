"""Verify name allocation under real Mongo snapshot transactions in disposable databases."""

import asyncio
from uuid import uuid4

import pytest
import pytest_asyncio

from backend.app.core.config import Settings
from backend.app.core.errors import MetadataError
from backend.app.repositories.mongo import MongoMetadataStore
from backend.app.repositories.metadata import metadata_repositories
from backend.app.repositories.metadata.criteria import ObjectLookup
from backend.app.schemas.sources import SourceInput
from backend.app.services.base import now
from backend.app.services.measures import MeasureService
from backend.app.services.transaction_measures import TransactionMeasureFactory
from backend.app.services.transactions import TransactionService
from backend.tests.test_semantic_names import transaction

pytestmark = pytest.mark.integration


@pytest_asyncio.fixture
async def mongo_naming():
    database_name = "semantic_naming_test_" + uuid4().hex
    store = MongoMetadataStore(
        Settings(
            _env_file=None,
            environment="test",
            mongo_uri="mongodb://127.0.0.1:27018/?replicaSet=metadata-rs&directConnection=true",
            mongo_database=database_name,
        )
    )
    try:
        await store.open()
        timestamp = now()

        async def seed(repo):
            repositories = metadata_repositories(repo)
            await repositories.revisions.insert(
                {
                    "modelId": "m",
                    "revisionId": "r",
                    "revisionNumber": 1,
                    "version": 1,
                    "approvalStatus": "draft",
                    "metadataContractVersion": 1,
                    "baseDimensionId": None,
                    "createdAt": timestamp,
                    "updatedAt": timestamp,
                }
            )
            for source_id, name in [("source", "table1"), ("source2", "table2")]:
                source = SourceInput.model_validate(
                    {
                        "objectId": source_id,
                        "name": name,
                        "definition": {
                            "tableName": name,
                            "columns": [
                                {
                                    "columnId": "id",
                                    "name": "item_id",
                                    "physicalType": "String",
                                },
                                {
                                    "columnId": "qty",
                                    "name": "forecast_qty",
                                    "physicalType": "Float64",
                                },
                            ],
                        },
                    }
                )
                await repositories.objects.insert(
                    {
                        **source.model_dump(),
                        "modelId": "m",
                        "revisionId": "r",
                        "version": 1,
                        "createdAt": timestamp,
                        "updatedAt": timestamp,
                    }
                )

        await store.transaction(seed)
        service = TransactionService(
            store, measure_factory=TransactionMeasureFactory(MeasureService(store))
        )
        yield store, service
    finally:
        if store.client:
            # This fixture owns only its newly generated database; never the app database.
            assert database_name.startswith("semantic_naming_test_")
            await store.client.drop_database(database_name)
        await store.close()


@pytest.mark.asyncio
async def test_mongo_concurrent_auto_creation_retries_name_allocation(mongo_naming):
    store, service = mongo_naming
    await asyncio.wait_for(
        asyncio.gather(
            *(
                service.create("m", "r", transaction(f"tx_{i}", "source2"))
                for i in range(4)
            )
        ),
        timeout=60,
    )
    measures = await metadata_repositories(store.repository).objects.list(
        ObjectLookup(model_id="m", revision_id="r", kind="measure")
    )
    assert {measure["name"] for measure in measures} == {
        "forecast_qty",
        "table2_forecast_qty",
        "table2_forecast_qty_2",
        "table2_forecast_qty_3",
    }


@pytest.mark.asyncio
async def test_mongo_concurrent_manual_creation_commits_only_one_name(mongo_naming):
    store, service = mongo_naming
    outcomes = await asyncio.wait_for(
        asyncio.gather(
            service.create(
                "m", "r", transaction("first", "source", name="Shared", measures=False)
            ),
            service.create(
                "m",
                "r",
                transaction("second", "source2", name="SHARED", measures=False),
            ),
            return_exceptions=True,
        ),
        timeout=60,
    )
    errors = [outcome for outcome in outcomes if isinstance(outcome, MetadataError)]
    assert len(errors) == 1 and errors[0].code == "duplicate_name"
    transactions = await metadata_repositories(store.repository).objects.list(
        ObjectLookup(model_id="m", revision_id="r", kind="transaction")
    )
    assert len(transactions) == 1
