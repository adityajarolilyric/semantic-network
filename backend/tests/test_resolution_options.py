from backend.tests.conftest import ROOT, object_payload


def test_match_targets_are_only_actual_native_outputs(populated):
    response = populated.get(
        ROOT + "/transactions/resolution/options?dimensionId=pl_pt"
    )
    assert response.status_code == 200, response.text
    targets = response.json()["targets"]
    assert {option["target"]["columnId"] for option in targets} == {
        "pt_product",
        "pt_date",
    }
    assert all(option["target"]["memberCatalogId"] is None for option in targets)
    assert not any(
        "Product Name" in option["label"] or "Location" in option["label"]
        for option in targets
    )
    product = next(
        option for option in targets if option["target"]["columnId"] == "pt_product"
    )
    assert {"memberCatalogId": "dim_product", "columnId": "product_id"} in product[
        "aliases"
    ]
    assert (
        populated.get(ROOT + "/transactions/resolution/options").json()["targets"] == []
    )


def test_selected_dimension_attributes_are_native_choices_with_saved_reference_aliases(
    populated,
):
    original = populated.get(ROOT + "/dimensions/pl_pt").json()
    payload = object_payload(original)
    binding = next(
        binding
        for binding in payload["definition"]["memberBindings"]
        if binding["memberCatalogId"] == "dim_product"
    )
    binding["selectedAttributeColumnIds"] = ["product_name"]
    saved = populated.put(
        ROOT + "/dimensions/pl_pt",
        json=payload,
        headers={"If-Match": str(original["version"])},
    )
    assert saved.status_code == 200, saved.text
    targets = populated.get(
        ROOT + "/transactions/resolution/options?dimensionId=pl_pt"
    ).json()["targets"]
    assert len(targets) == 3
    name = next(option for option in targets if "Product Name" in option["label"])
    assert name["target"]["memberCatalogId"] is None
    assert {"memberCatalogId": "dim_product", "columnId": "product_name"} in name[
        "aliases"
    ]


def test_attribute_matching_suggestions_include_proven_native_key_family(populated):
    original = populated.get(ROOT + "/dimensions/pl_pt").json()
    payload = object_payload(original)
    binding = next(
        item
        for item in payload["definition"]["memberBindings"]
        if item["memberCatalogId"] == "dim_product"
    )
    binding["selectedAttributeColumnIds"] = ["product_name"]
    saved = populated.put(
        ROOT + "/dimensions/pl_pt",
        json=payload,
        headers={"If-Match": str(original["version"])},
    )
    assert saved.status_code == 200, saved.text
    targets = populated.get(
        ROOT + "/transactions/resolution/options?dimensionId=pl_pt"
    ).json()["targets"]
    name = next(item for item in targets if item.get("name") == "Product Name")
    assert name["grainColumnIds"] == ["pt_product"]
    assert next(item for item in targets if item["target"]["columnId"] == "pt_date")[
        "grainColumnIds"
    ] == ["pt_date"]


def test_matching_suggestions_do_not_attribute_intersection_fields_by_name():
    from types import SimpleNamespace
    from backend.app.engine.graph.relationships import Coordinate
    from backend.app.engine.transformations.multigrain.matching_fields import (
        matching_axes,
    )

    outputs = {
        key: Coordinate(frozenset({("source", "intersection", key)}))
        for key in ("product", "location", "brand")
    }
    analyzer = SimpleNamespace(
        levels={
            "native": {"definition": {"grain": {"keyIds": ["product", "location"]}}}
        },
        dimension_members={},
        outputs=lambda _: outputs,
    )
    assert matching_axes(analyzer, "native", "product") == ["product"]
    assert matching_axes(analyzer, "native", "brand") == []
