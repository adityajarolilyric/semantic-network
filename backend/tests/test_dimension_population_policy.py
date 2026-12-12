from copy import deepcopy

import pytest

from backend.app.core.errors import MetadataError
from backend.app.services.dimensions import DimensionService


def document(population):
    return {
        "objectId": "new_dimension",
        "kind": "dimension",
        "definition": {"population": population},
    }


def test_derived_inputs_are_checked_by_kind_not_by_business_names():
    dimensions = [
        {"objectId": "arbitrary_a", "kind": "dimension"},
        {"objectId": "arbitrary_b", "kind": "dimension"},
    ]
    for population in [
        {"operation": "distinct_projection", "sourceDimensionId": "arbitrary_a"},
        {
            "operation": "cartesian_product",
            "factors": [{"sourceId": "arbitrary_a"}, {"sourceId": "arbitrary_b"}],
        },
    ]:
        DimensionService.validate_population_inputs(document(population), dimensions)
    dimensions[1]["kind"] = "source"
    with pytest.raises(MetadataError, match="semantic Dimensions"):
        DimensionService.validate_population_inputs(document(population), dimensions)


def test_initial_source_dimension_owns_physical_mapping_but_derived_source_is_rejected():
    root = document({"operation": "source", "sourceId": "raw"})
    with pytest.raises(MetadataError, match="existing Dimension"):
        DimensionService.validate_population_inputs(root, [])
    root["memberCatalog"] = {"sourceId": "raw"}
    DimensionService.validate_population_inputs(root, [])


def test_existing_population_can_rebuild_without_migration_but_new_raw_inputs_cannot_be_added():
    old = document(
        {"operation": "cartesian_product", "factors": [{"sourceId": "old_raw"}]}
    )
    DimensionService.validate_population_inputs(deepcopy(old), [old])
    changed = deepcopy(old)
    changed["definition"]["population"]["factors"].append({"sourceId": "new_raw"})
    with pytest.raises(MetadataError):
        DimensionService.validate_population_inputs(changed, [old])


def test_supporting_table_can_join_dimensions_as_a_population_input():
    objects = [
        {"objectId": "products", "kind": "dimension"},
        {
            "objectId": "links",
            "kind": "source",
            "definition": {"category": "supporting", "inScope": True},
        },
    ]
    population = {
        "operation": "cartesian_product",
        "factors": [{"sourceId": "products"}, {"sourceId": "links"}],
    }
    DimensionService.validate_population_inputs(document(population), objects)
    objects[1]["definition"]["inScope"] = False
    with pytest.raises(MetadataError):
        DimensionService.validate_population_inputs(document(population), objects)
