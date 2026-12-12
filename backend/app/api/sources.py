from fastapi import Depends, Response

from ..core.http import expected_version
from ..schemas.common import Identifier
from ..schemas.sources import SourceDocument, SourceInput
from ..services.sources import SourceService
from ..schemas.source_categories import (
    CategoryAssignment,
    CategorySelection,
    CategoryPlan,
    CategoryResult,
)
from .base import RevisionResourceAPI


class SourceAPI(RevisionResourceAPI):
    def __init__(self, service: SourceService, categories=None):
        super().__init__(service, "sources", SourceDocument)
        self.categories = categories
        self.router.add_api_route(
            "/{resource_id}/category/plan",
            self.category_plan,
            methods=["POST"],
            response_model=CategoryPlan,
        )
        self.router.add_api_route(
            "/{resource_id}/category",
            self.assign_category,
            methods=["PUT"],
            response_model=CategoryResult,
        )

    async def category_plan(
        self,
        model_id: Identifier,
        revision_id: Identifier,
        resource_id: Identifier,
        payload: CategorySelection,
    ):
        return await self.categories.plan(model_id, revision_id, resource_id, payload)

    async def assign_category(
        self,
        model_id: Identifier,
        revision_id: Identifier,
        resource_id: Identifier,
        payload: CategoryAssignment,
        response: Response,
        expected: int = Depends(expected_version),
    ):
        result = await self.categories.assign(
            model_id, revision_id, resource_id, payload, expected
        )
        response.headers["ETag"] = f'"{result["source"]["version"]}"'
        return result

    async def create(
        self,
        model_id: Identifier,
        revision_id: Identifier,
        payload: SourceInput,
        response: Response,
    ):
        return await super().create(model_id, revision_id, payload, response)

    async def update(
        self,
        model_id: Identifier,
        revision_id: Identifier,
        resource_id: Identifier,
        payload: SourceInput,
        response: Response,
        expected: int = Depends(expected_version),
    ):
        return await super().update(
            model_id, revision_id, resource_id, payload, response, expected
        )
