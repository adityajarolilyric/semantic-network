"""Object views refer to physical inputs when managed definitions are identity."""

from dataclasses import replace
from sqlglot import exp, parse_one
from sqlglot.optimizer.merge_subqueries import merge_subqueries
from ..sql.contracts import Check


def compact_view_projection(compiled):
    """Fold scalar projections/CTEs around grouped stages, without merging groups."""
    query = compiled.query.copy()
    if any(query.find_all(exp.Join, exp.Window)):
        return compiled
    # SQLGlot protects GROUP BY subqueries. ClickHouse aggregate combinators can
    # be parsed as CombinedAggFunc rather than AggFunc, so additionally protect
    # global aggregate stages from being mistaken for scalar projections.
    if any(
        not select.args.get("group")
        and any(
            expression.find(exp.AggFunc, exp.CombinedAggFunc)
            for expression in select.expressions
        )
        for select in query.find_all(exp.Select)
    ):
        return compiled
    return replace(compiled, query=merge_subqueries(query))


def direct_identity_inputs(compiled, objects, managed, definitions):
    by_id = {o["objectId"]: o for o in objects}
    replacements = {
        a["physicalName"]: by_id[sid]["definition"]["tableName"]
        for sid, a in managed.items()
        if sid in definitions
        and sid in by_id
        and by_id[sid]["kind"] == "source"
        and not definitions[sid]["definition"].get("pipeline")
    }

    def transform(sql):
        query = parse_one(sql, read="clickhouse")
        for table in query.find_all(exp.Table):
            if table.db and table.name in replacements:
                table.set(
                    "this", exp.to_identifier(replacements[table.name], quoted=True)
                )
        return query

    return replace(
        compiled,
        query=transform(compiled.sql),
        checks=tuple(
            Check(c.code, transform(c.sql).sql(dialect="clickhouse"))
            for c in compiled.checks
        ),
    )
