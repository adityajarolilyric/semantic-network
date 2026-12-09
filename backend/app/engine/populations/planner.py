from dataclasses import replace

from ...core.errors import MetadataError
from ..sql.contracts import (
    CrossJoin,
    DimensionPlan,
    DistinctProject,
    Filter,
    LookupJoin,
    RelationScan,
    RelationSchema,
    digest,
)
from ..transformations.dates.calendar import effective_calendar_objects
from ..transformations.inputs import input_plan
from .inputs import member_population_transform, population_columns, population_owner


def invalid(message):
    raise MetadataError("invalid_planning_definition", message)


class DimensionPlanner:
    """Analyze stable logical references; SQL generation belongs to the compiler."""

    def __init__(self, resolution_max_rows=1000000):
        self.resolution_max_rows = resolution_max_rows

    def plan(self, level, objects, relations):
        objects = {o["objectId"]: o for o in objects}
        definition = level["definition"]
        saved = relations.get(level["objectId"])
        if (
            saved
            and saved.get("resourceKind") == "objectView"
            and saved.get("viewRole") != "members"
        ):
            scan = RelationScan(
                saved["physicalName"],
                tuple(
                    (c["columnId"], c.get("storageName", c["name"]))
                    for c in saved["columns"]
                ),
            )
            return DimensionPlan(
                DistinctProject(scan),
                RelationSchema(tuple(saved["columns"])),
                tuple(definition["grain"]["keyIds"]),
                (scan,),
                (),
                (),
                True,
            )
        population = definition["population"]
        projection = population["operation"] == "distinct_projection"
        selections = [
            (c["grainColumnId"], c["populationRef"])
            for c in definition["grain"]["columns"]
            if not c["populationRef"].get("memberCatalogId")
        ]
        selections += [
            (a["columnId"], a["populationRef"])
            for a in definition.get("populationAttributes", [])
            if not a["populationRef"].get("memberCatalogId")
        ]
        schema, scans, joins = [], [], []
        if projection:
            factors = [{"sourceId": population["sourceDimensionId"], "factorId": None}]
        elif population["operation"] == "source":
            factors = [{"sourceId": population["sourceId"], "factorId": None}]
        else:
            factors = population["factors"]
        if not factors:
            invalid("Choose at least one population factor.")
        for factor in factors:
            relation = relations[factor["sourceId"]]
            dimension_factor = objects[factor["sourceId"]]["kind"] == "dimension"
            pipeline = None
            if population.get("inputTransform"):
                effective = effective_calendar_objects(
                    list(objects.values()), relations
                )
                relation = {
                    **relation,
                    "columns": population_columns(
                        population, effective, relation["columns"]
                    ),
                }
                pipeline = {
                    "owner": population_owner(population),
                    "objects": effective,
                    "relations": relations,
                    "maxRows": self.resolution_max_rows,
                }
            available = {c["columnId"]: c for c in relation["columns"]}
            selected = [
                (cid, ref)
                for cid, ref in selections
                if ref.get("factorId") == factor.get("factorId")
            ]
            if not selected:
                invalid(
                    "Every Cartesian factor must contribute a key or output attribute."
                )
            columns = []
            for cid, ref in selected:
                input_id = (
                    (ref.get("sourceGrainColumnId") or ref.get("sourceOutputColumnId"))
                    if projection
                    else ref["columnId"]
                )
                if input_id not in available:
                    invalid(
                        "A population column no longer exists in its effective input schema."
                    )
                source_column = available[input_id]
                columns.append(
                    (
                        cid,
                        source_column["name"]
                        if pipeline
                        or relation.get("query")
                        or relation.get("storageMode") == "current"
                        else source_column.get("storageName", source_column["name"]),
                    )
                )
                schema.append(
                    {
                        **source_column,
                        "columnId": cid,
                        "name": self.semantic_name(source_column, objects),
                        "role": "key"
                        if cid in definition["grain"]["keyIds"]
                        else "attribute",
                        "ownerName": objects[factor["sourceId"]]["name"],
                        "lineage": {
                            "kind": "population",
                            "resourceId": factor["sourceId"],
                            "factorId": factor.get("factorId"),
                            "columnId": input_id,
                        },
                    }
                )
            scans.append(
                RelationScan(
                    relation.get("viewName", relation["physicalName"]),
                    tuple(columns),
                    input_pipeline=pipeline,
                    query=relation.get("query"),
                    generation=relation.get("generationToken", relation["artifactId"])
                    if (projection or dimension_factor)
                    and not relation.get("query")
                    and relation.get("storageMode")
                    not in {"current", "source", "source_input", "object_view"}
                    else None,
                    nonnullable_ids=tuple(
                        cid
                        for cid, _ in columns
                        if not next(c for c in schema if c["columnId"] == cid)[
                            "nullable"
                        ]
                    ),
                )
            )
        by_output = {c["columnId"]: c for c in schema}
        schema = [by_output[cid] for cid, _ in selections]
        root = scans[0] if len(scans) == 1 else CrossJoin(tuple(scans))
        if projection:
            root = DistinctProject(scans[0])
        lookups = []
        for index, binding in enumerate(definition["memberBindings"]):
            dimension = objects[binding["memberCatalogId"]]
            dim_def = dimension["definition"]
            saved_member = relations.get(binding["memberCatalogId"])
            relation = saved_member or relations[dim_def["sourceId"]]

            transform = (
                None
                if saved_member
                else input_plan(
                    dimension, relation["columns"], relation["physicalName"]
                )
            )
            source_columns = {
                c["columnId"]: c
                for c in (
                    transform.schema.columns if transform else relation["columns"]
                )
            }
            dim_columns = {c["columnId"]: c for c in dim_def["columns"]}
            required_members = {
                *binding["selectedAttributeColumnIds"],
                *(m["memberColumnId"] for m in binding["keyMappings"]),
            }
            lookup_columns = [
                c
                for c in dim_def["columns"]
                if not saved_member or c["columnId"] in required_members
            ]
            if any(c["sourceColumnId"] not in source_columns for c in lookup_columns):
                invalid("A bound Dimension column is not exposed in its saved view.")
            # Names within a dimension relation are semantic IDs, never ambiguous physical names.
            scan = RelationScan(
                relation["physicalName"],
                tuple(
                    (c["columnId"], source_columns[c["sourceColumnId"]]["name"])
                    for c in lookup_columns
                ),
                None if saved_member else dim_def.get("filters"),
                transform=transform,
                filter_columns=tuple(
                    {**source_columns[c["sourceColumnId"]], "columnId": c["columnId"]}
                    for c in lookup_columns
                ),
            )
            mappings = tuple(
                (
                    m.get("grainColumnId") or m.get("populationColumnId"),
                    m["memberColumnId"],
                )
                for m in binding["keyMappings"]
            )
            outputs = []
            for dim_id in binding["selectedAttributeColumnIds"]:
                dim_column = dim_columns[dim_id]
                source_column = source_columns[dim_column["sourceColumnId"]]
                promoted = next(
                    (
                        c
                        for c in definition["grain"]["columns"]
                        if c["populationRef"].get("memberCatalogId")
                        == binding["memberCatalogId"]
                        and c["populationRef"].get("memberColumnId") == dim_id
                    ),
                    None,
                )
                cid = (
                    promoted["grainColumnId"]
                    if promoted
                    else (
                        "da_"
                        + digest(
                            [level["objectId"], binding["memberCatalogId"], dim_id]
                        )[:28]
                    )
                )
                outputs.append((cid, dim_id))
                schema.append(
                    {
                        **source_column,
                        "columnId": cid,
                        "name": promoted["name"] if promoted else dim_column["name"],
                        "displayName": dim_column["displayName"],
                        "role": "attribute",
                        "ownerName": dimension["name"],
                        "lineage": {
                            "kind": "dimensionMembers",
                            "memberCatalogId": dimension["objectId"],
                            "columnId": dim_id,
                            "sourceId": dim_def["sourceId"],
                            "sourceColumnId": dim_column["sourceColumnId"],
                        },
                    }
                )
            if isinstance(root, RelationScan) and self.is_identity_member_lookup(
                level, binding, dim_def
            ):
                # The catalog describes these very source rows. Read its selected
                # attributes directly instead of validating membership by self-join.
                extra_columns = tuple(
                    (
                        output_id,
                        source_columns[dim_columns[member_id]["sourceColumnId"]][
                            "name"
                        ],
                    )
                    for output_id, member_id in outputs
                )
                root = replace(root, columns=(*root.columns, *extra_columns))
                scans[0] = root
                continue
            join = LookupJoin(
                root, scan, mappings, tuple(outputs), "__match_" + str(index)
            )
            joins.append(join)
            lookups.append(scan)
            root = join
        if definition.get("filters"):
            root = Filter(root, definition["filters"], tuple(schema))
        hidden = set(definition.get("hiddenColumnIds", []))
        schema = [c for c in schema if c["columnId"] not in hidden]
        keys = set(definition["grain"]["keyIds"])
        if not keys <= {c["columnId"] for c in schema}:
            invalid(
                "Final grain keys must be selected, exposed population or enriched columns."
            )
        for column in schema:
            column["role"] = "key" if column["columnId"] in keys else "attribute"
        if hidden or any(
            c["populationRef"].get("memberCatalogId")
            for c in definition["grain"]["columns"]
        ):
            positions = {cid: i for i, cid in enumerate(definition["grain"]["keyIds"])}
            schema.sort(key=lambda c: positions.get(c["columnId"], len(positions)))
        self.assign_output_names(schema)
        if len(schema) > 2000:
            invalid("Planning output exceeds 2000 columns.")
        return DimensionPlan(
            root,
            RelationSchema(tuple(schema)),
            tuple(definition["grain"]["keyIds"]),
            tuple(scans),
            tuple(lookups),
            tuple(joins),
            projection,
        )

    @staticmethod
    def is_identity_member_lookup(level, binding, catalog):
        definition = level["definition"]
        population = definition["population"]
        if (
            population["operation"] != "source"
            or binding["memberCatalogId"] != level.get("memberCatalogId")
            or catalog["sourceId"] != population["sourceId"]
            or catalog.get("calendarResolution")
        ):
            return False
        actual_transform = {
            key: value
            for key, value in (population.get("inputTransform") or {}).items()
            if value is not None
        }
        if actual_transform != (
            member_population_transform(binding["memberCatalogId"], catalog) or {}
        ):
            return False
        population_columns = {
            c["grainColumnId"]: c["populationRef"].get("columnId")
            for c in definition["grain"]["columns"]
        }
        member_columns = {
            c["columnId"]: c["sourceColumnId"] for c in catalog["columns"]
        }
        return all(
            population_columns.get(
                m.get("grainColumnId") or m.get("populationColumnId")
            )
            == member_columns[m["memberColumnId"]]
            for m in binding["keyMappings"]
        )

    @staticmethod
    def semantic_name(column, objects):
        """Recover a parent's business name without stripping genuine source names."""
        if column.get("semanticName"):
            return column["semanticName"]
        origin = column.get("lineage", {})
        if origin.get("kind") == "dimensionMembers":
            dimension = objects.get(origin.get("memberCatalogId"), {})
            original = next(
                (
                    c
                    for c in dimension.get("definition", {}).get("columns", [])
                    if c["columnId"] == origin.get("columnId")
                ),
                None,
            )
            if original:
                return original["name"]
        return column["name"]

    @staticmethod
    def assign_output_names(schema):
        # Grain/population columns precede enrichment. The first occurrence keeps
        # its plain name; reserve all plain names before qualifying later outputs
        # so generated aliases cannot steal a real selected column's name.
        reserved = {c["name"] for c in schema}
        used = set()
        for column in schema:
            base = column["name"]
            column["semanticName"] = base
            name = base
            if name in used:
                candidate = column["ownerName"] + "__" + base
                name = candidate
                if name in used or name in reserved:
                    name = candidate + "__" + digest(column["columnId"])[:8]
                suffix = 2
                while name in used or name in reserved:
                    name = (
                        candidate
                        + "__"
                        + digest(column["columnId"])[:8]
                        + "_"
                        + str(suffix)
                    )
                    suffix += 1
            used.add(name)
            column["name"] = name
