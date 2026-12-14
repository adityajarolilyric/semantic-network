"""Attribute/key-family provenance for mapping suggestions, never inferred from names."""


def matching_axes(analyzer, level_id, column_id):
    keys = analyzer.levels[level_id]["definition"]["grain"]["keyIds"]
    if column_id in keys:
        return [column_id]
    outputs = analyzer.outputs(level_id)
    coordinate = outputs[column_id]
    if len(keys) == 1:
        return list(keys)
    families = {key for key in keys if coordinate.tokens & outputs[key].tokens}
    for catalog in analyzer.dimension_members.values():
        owner = catalog["objectId"]
        if any(t[0] == "dimensionMembers" and t[1] == owner for t in coordinate.tokens):
            families.update(
                key
                for key in keys
                if any(
                    t[0] == "dimensionMembers" and t[1] == owner
                    for t in outputs[key].tokens
                )
            )
    for owner, level in analyzer.levels.items():
        origin_keys = level["definition"]["grain"]["keyIds"]
        if owner == level_id or len(origin_keys) != 1:
            continue
        if any(t[0] == "level" and t[1] == owner for t in coordinate.tokens):
            origin = analyzer.outputs(owner).get(origin_keys[0])
            if origin:
                families.update(
                    key for key in keys if outputs[key].tokens & origin.tokens
                )
    return [key for key in keys if key in families]
