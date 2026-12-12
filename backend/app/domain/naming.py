"""Shared semantic name namespaces and deterministic automatic naming."""

from unicodedata import normalize

MAX_NAME_LENGTH = 200


def normalized_name(name: str) -> str:
    return normalize("NFKC", name).strip().casefold()


def public_names(objects):
    """Physical sources, engine grains and owned catalog projections are not extra objects."""
    owned_catalogs = {
        obj.get("memberCatalogId")
        for obj in objects
        if obj["kind"] == "dimension" and obj.get("memberCatalog")
    }
    for obj in objects:
        kind = obj["kind"]
        if kind == "measure":
            yield "measure", obj
        elif kind in {"dimension", "transaction"} or (
            kind == "dimensionMembers" and obj["objectId"] not in owned_catalogs
        ):
            yield "entity", obj
        elif kind == "source" and obj["definition"].get("category") == "supporting":
            yield "entity", obj


def name_conflicts(objects):
    seen = {}
    for namespace, obj in public_names(objects):
        if not obj.get("name"):
            continue
        key = (namespace, normalized_name(obj["name"]))
        previous = seen.get(key)
        if previous and previous["objectId"] != obj["objectId"]:
            yield namespace, obj, previous
        else:
            seen[key] = obj


def name_conflict_message(namespace, obj, previous, objects):
    kind = {"dimensionMembers": "dimension", "source": "supporting table"}.get(
        previous["kind"], previous["kind"]
    )
    suggested = automatic_name(
        obj["name"], occupied_names(objects, namespace, exclude_ids=[obj["objectId"]])
    )
    return f"A {kind} named “{previous['name']}” already exists. Try “{suggested}”."


def occupied_names(objects, namespace, *, exclude_ids=()):
    excluded = set(exclude_ids)
    return {
        normalized_name(obj["name"])
        for group, obj in public_names(objects)
        if group == namespace and obj["objectId"] not in excluded and obj.get("name")
    }


def automatic_name(preferred, occupied, *, prefix=None):
    """Keep the plain name first; prefix collisions, then append _2, _3, ..."""
    preferred = preferred.strip()[:MAX_NAME_LENGTH]
    if normalized_name(preferred) not in occupied:
        return preferred
    base = f"{prefix.strip()}_{preferred}" if prefix else preferred
    candidate = base[:MAX_NAME_LENGTH]
    suffix = 2
    while normalized_name(candidate) in occupied:
        ending = f"_{suffix}"
        candidate = base[: MAX_NAME_LENGTH - len(ending)] + ending
        suffix += 1
    return candidate
