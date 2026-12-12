from ..core.errors import ImmutableRevision, MetadataError
from ..repositories.metadata import metadata_repositories
from ..repositories.metadata.criteria import ObjectLookup, RevisionLookup
from ..schemas.dimension_members import DimensionMembersInput
from ..schemas.dimensions import DimensionInput
from .dimension_grains import dimension_grain
from .objects import ObjectService


class DimensionService(ObjectService):
    kind = "dimension"

    @staticmethod
    def validate_population_inputs(document, objects):
        population = document["definition"]["population"]
        by_id = {o["objectId"]: o for o in objects}
        previous = by_id.get(document["objectId"])
        if (
            previous
            and previous["kind"] == "dimension"
            and previous["definition"]["population"] == population
        ):
            return  # Existing populations remain readable/rebuildable without migration.
        if population["operation"] == "source":
            catalog = document.get("memberCatalog")
            if catalog and catalog["sourceId"] == population["sourceId"]:
                return  # The initial source-backed Dimension owns the physical mapping.
            raise MetadataError(
                "dimension_population_required",
                "Create a derived Dimension from an existing Dimension or Dimensions.",
            )
        inputs = (
            [population["sourceDimensionId"]]
            if population["operation"] == "distinct_projection"
            else [f["sourceId"] for f in population["factors"]]
        )

        def allowed_input(object_id):
            target = by_id.get(object_id, {})
            if target.get("kind") == "dimension":
                return True
            return (
                population["operation"] == "cartesian_product"
                and target.get("kind") == "source"
                and target.get("definition", {}).get("category") == "supporting"
                and target["definition"].get("inScope", False)
            )

        if any(not allowed_input(object_id) for object_id in inputs):
            raise MetadataError(
                "dimension_population_required",
                "Derived Dimension inputs must be semantic Dimensions or scoped Supporting Tables.",
            )

    def prepare_document(self, document, objects):
        self.validate_population_inputs(document, objects)
        return document

    async def validate_population_candidate(self, model_id, revision_id, payload):
        objects = await self.definitions(self.store.repository, model_id, revision_id)
        self.validate_population_inputs(payload.model_dump(), objects)

    async def saved_schema(self, model_id, revision_id, object_id):
        await self.get(model_id, revision_id, object_id)
        return await self.object_views.schema(model_id, revision_id, object_id)

    async def create(self, model_id, revision_id, payload):
        if isinstance(payload, DimensionMembersInput):
            payload = DimensionInput.model_validate(
                dimension_grain(payload.model_dump())
            )
        return await super().create(model_id, revision_id, payload)

    async def update(self, model_id, revision_id, object_id, payload, expected):
        async def unchanged(repo):
            repositories = metadata_repositories(repo)
            revision = await repositories.revisions.require(
                RevisionLookup(model_id=model_id, revision_id=revision_id), "Revision"
            )
            if revision["approvalStatus"] != "draft":
                raise ImmutableRevision()
            document = await repositories.objects.require(
                ObjectLookup(
                    model_id=model_id,
                    revision_id=revision_id,
                    object_id=object_id,
                    kind=self.kind,
                ),
                "Dimension",
            )
            self.check_version(document, expected)
            return (
                document
                if all(
                    document.get(key) == value
                    for key, value in payload.model_dump().items()
                )
                else None
            )

        current = await self.store.transaction(unchanged)
        if current is not None:
            if self.object_views:
                await self.object_views.ensure_saved(current)
            return current
        return await super().update(model_id, revision_id, object_id, payload, expected)
