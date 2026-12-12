from typing import Literal

from pydantic import Field, model_validator

from .common import Identifier, Name, Schema, unique
from .sources import SourceColumn, SourceDocument

TableCategory = Literal["dimension", "transaction", "supporting"]


class CategorySelection(Schema):
    category: TableCategory
    keyColumnIds: list[Identifier] | None = Field(default=None, max_length=32)

    @model_validator(mode="after")
    def unique_keys(self):
        if self.keyColumnIds is not None:
            unique(self.keyColumnIds, "keyColumnIds")
        return self


class CategoryAssignment(CategorySelection):
    expectedRevisionVersion: int = Field(ge=1)


class CategoryObject(Schema):
    objectId: Identifier
    name: Name
    kind: Literal["dimension", "transaction", "measure"]


class CategoryPlan(Schema):
    category: TableCategory
    sourceVersion: int
    revisionVersion: int
    keyColumnIds: list[Identifier]
    keyOptions: list[SourceColumn]
    requiresKeys: bool
    remove: list[CategoryObject]
    create: list[CategoryObject]
    blockers: list[str]
    canApply: bool


class CategoryResult(Schema):
    source: SourceDocument
    warnings: list[str]
