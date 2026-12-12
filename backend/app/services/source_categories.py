"""Atomic semantic-role assignment for managed source tables."""

from ..core.errors import Conflict, MetadataError
from ..domain.grains import transaction_grain_id
from ..domain.typed_values import NUMERIC, result_type
from ..engine.execution.network_gate import NetworkBuildGate
from ..engine.sql.contracts import digest
from ..repositories.metadata import metadata_repositories
from ..repositories.metadata.criteria import BindingLookup, ObjectLookup, RevisionLookup
from ..validation.graph import SemanticGraphValidator
from .base import Service, now


class SourceCategoryService(Service):
    def __init__(self, store, max_objects, onboarding):
        super().__init__(store, max_objects)
        self.onboarding = onboarding
        self.object_views = None
        self.gate = NetworkBuildGate(store)

    @staticmethod
    def owned(source, objects):
        source_id = source["objectId"]
        return [
            obj
            for obj in objects
            if (
                obj["kind"] == "transaction"
                and obj["definition"]["sourceId"] == source_id
            )
            or (
                obj["kind"] == "dimension"
                and (
                    (obj.get("memberCatalog") or {}).get("sourceId") == source_id
                    or obj["definition"]["population"].get("sourceId") == source_id
                )
            )
        ]

    async def prepare(self, repo, model, revision, source_id, selection):
        repositories = metadata_repositories(repo)
        rev = await repositories.revisions.require(
            RevisionLookup(model_id=model, revision_id=revision), "Revision"
        )
        objects = await self.definitions(repo, model, revision)
        source = next(
            (
                o
                for o in objects
                if o["objectId"] == source_id and o["kind"] == "source"
            ),
            None,
        )
        if source is None:
            raise MetadataError("not_found", "Source table was not found.", 404)
        if not source["definition"]["inScope"]:
            raise Conflict("Manage this table before assigning its category.")
        owned = self.owned(source, objects)
        retained = [o for o in owned if o["kind"] == selection.category]
        removed = [o for o in owned if o not in retained]
        columns = source["definition"]["columns"]
        non_numeric = [
            c
            for c in columns
            if (result_type(c["physicalType"]) or {}).get("type") not in NUMERIC
        ]
        suggested = source["definition"]["keyColumns"] or [
            c["columnId"] for c in non_numeric
        ]
        if selection.category == "dimension" and not suggested:
            suggested = [c["columnId"] for c in columns]
        if len(suggested) > 32:
            suggested = []
        keys = (
            selection.keyColumnIds if selection.keyColumnIds is not None else suggested
        )
        needs_keys = selection.category == "supporting" or not retained
        blockers = []
        created = []
        if rev["approvalStatus"] != "draft":
            blockers.append("This revision is read-only.")
        if needs_keys and (
            not keys or not set(keys) <= {c["columnId"] for c in columns}
        ):
            blockers.append("Select 1–32 keys from this table.")
        if needs_keys and any(
            column.get("nullable", False)
            for column in columns
            if column["columnId"] in keys
        ):
            blockers.append("Primary key columns cannot be nullable.")
        if needs_keys and selection.category != "supporting" and not blockers:
            created, warnings = self.onboarding.defaults(
                source,
                model,
                revision,
                [o for o in objects if o not in removed],
                category=selection.category,
                key_column_ids=keys,
                identity_token=digest(
                    ["category", source_id, rev["version"], selection.category]
                )[:28],
            )
            if not created:
                blockers.extend(
                    warnings or ["The selected category could not be configured."]
                )
        for obj in removed:
            if obj["objectId"] == rev["baseDimensionId"]:
                blockers.append(
                    f"{obj['name']} is the Base Dimension. Select another Base Dimension first."
                )
            for object_id in {obj["objectId"], obj.get("memberCatalogId")} - {None}:
                try:
                    await repositories.ensure_object_unreferenced(
                        model,
                        revision,
                        object_id,
                        f"{obj['name']} is referenced by saved evidence or examples.",
                    )
                except MetadataError as error:
                    blockers.append(error.message)
        if removed:
            aliases = {}
            for obj in removed:
                aliases[obj["objectId"]] = obj["name"]
                if obj.get("memberCatalogId"):
                    aliases[obj["memberCatalogId"]] = obj["name"]
                if obj["kind"] == "transaction":
                    aliases[transaction_grain_id(obj["objectId"])] = obj["name"]
            graph = SemanticGraphValidator()
            graph.validate(
                await self.effective(repo, model, revision, objects),
                rev["baseDimensionId"],
            )
            for obj in objects:
                if obj["objectId"] in aliases:
                    continue
                for dependency in (
                    graph.edges.get(obj["objectId"], set()) & aliases.keys()
                ):
                    blockers.append(
                        f"{obj['name']} depends on {aliases[dependency]}. Reassign or remove that dependency first."
                    )
        updated = {
            **source,
            "definition": {
                **source["definition"],
                "category": selection.category,
                **({"keyColumns": keys} if selection.category == "supporting" else {}),
            },
            "version": source["version"] + 1,
            "updatedAt": now(),
        }
        removed_ids = {o["objectId"] for o in removed}
        candidates = [
            updated if o["objectId"] == source_id else o
            for o in objects
            if o["objectId"] not in removed_ids
        ] + created
        if len(candidates) > self.max_objects:
            blockers.append("The revision has reached its metadata object limit.")
        if not blockers:
            try:
                self.validate(
                    await self.effective(repo, model, revision, candidates),
                    rev["baseDimensionId"],
                )
            except MetadataError as error:
                diagnostics = error.details if isinstance(error.details, list) else []
                names = {o["objectId"]: o["name"] for o in objects}
                messages = [
                    (
                        (names.get(d.get("objectId"), "") + ": ")
                        if d.get("objectId")
                        else ""
                    )
                    + d.get("message", error.message)
                    for d in diagnostics
                ] or [error.message]
                for message in messages:
                    for object_id, name in names.items():
                        message = message.replace(object_id, name)
                    blockers.append(message)
        plan = {
            "category": selection.category,
            "sourceVersion": source["version"],
            "revisionVersion": rev["version"],
            "keyColumnIds": keys,
            "keyOptions": columns,
            "requiresKeys": needs_keys,
            "remove": [
                {"objectId": o["objectId"], "name": o["name"], "kind": o["kind"]}
                for o in removed
            ],
            "create": [
                {"objectId": o["objectId"], "name": o["name"], "kind": o["kind"]}
                for o in created
            ],
            "blockers": list(dict.fromkeys(blockers)),
            "canApply": not blockers,
        }
        return plan, updated, removed, [*retained, *created]

    async def plan(self, model, revision, source_id, selection):
        result, *_ = await self.prepare(
            self.store.repository, model, revision, source_id, selection
        )
        return result

    async def assign(self, model, revision, source_id, selection, expected):
        async def operation(repo):
            await self.gate.admit_read(repo, model, revision)
            plan, source, removed, targets = await self.prepare(
                repo, model, revision, source_id, selection
            )
            if (
                plan["sourceVersion"] != expected
                or plan["revisionVersion"] != selection.expectedRevisionVersion
            ):
                raise Conflict("Metadata changed. Review the category change again.")
            if not plan["canApply"]:
                raise MetadataError(
                    "category_dependencies",
                    "This category change would break semantic dependencies.",
                    details=[{"message": m} for m in plan["blockers"]],
                )
            repositories = metadata_repositories(repo)
            await self.touch_revision(repo, model, revision)
            for obj in removed:
                deleted = await repositories.objects.delete(
                    ObjectLookup(
                        model_id=model,
                        revision_id=revision,
                        object_id=obj["objectId"],
                        version=obj["version"],
                    )
                )
                if not deleted:
                    raise Conflict()
                contexts = [
                    ("objectView", obj["objectId"]),
                    ("dimension", obj["objectId"]),
                    ("measureValues", obj["objectId"]),
                ]
                if obj["kind"] == "transaction":
                    contexts.append(
                        ("measureValues", transaction_grain_id(obj["objectId"]))
                    )
                for kind, resource in contexts:
                    await repositories.bindings.delete(
                        BindingLookup(
                            model_id=model,
                            revision_id=revision,
                            resource_kind=kind,
                            resource_id=resource,
                        )
                    )
            if not await repositories.objects.replace(
                ObjectLookup(
                    model_id=model,
                    revision_id=revision,
                    object_id=source_id,
                    version=expected,
                ),
                source,
            ):
                raise Conflict()
            created_ids = {o["objectId"] for o in plan["create"]}
            for obj in targets:
                if obj["objectId"] in created_ids:
                    await repositories.objects.insert(obj)
            return source, targets

        source, targets = await self.store.transaction(operation)
        warnings = []
        if self.object_views:
            for obj in targets:
                if obj["kind"] in {"dimension", "transaction"}:
                    try:
                        await self.object_views.ensure_saved(obj)
                    except MetadataError as error:
                        warnings.append(
                            f"Category saved. {obj['name']} view needs retry: {error.message}"
                        )
        return {"source": source, "warnings": warnings}
