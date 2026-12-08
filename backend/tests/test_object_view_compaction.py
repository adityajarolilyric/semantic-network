"""Compact scalar scaffolding without changing Pivot's grouping or guards."""

from sqlglot import exp, parse_one

from backend.app.engine.object_views.compilation import compact_view_projection
from backend.app.engine.sql.contracts import Check, ExecutionPlan


def compile_sql(sql):
    return ExecutionPlan(
        parse_one(sql, read="clickhouse"), (Check("example", "SELECT 1"),), None
    )


def test_pivot_keeps_grouped_cells_but_removes_cte_and_rename_layers():
    original = compile_sql("""
        SELECT DISTINCT col_1 AS location_id, da_city AS city FROM (
            SELECT assumeNotNull(location_id) AS col_1, city AS da_city FROM (
                WITH measure_node_0 AS (SELECT * FROM (
                    SELECT location_id,
                        if(empty(cells_city), CAST(NULL AS Nullable(String)), tupleElement(cells_city[1], 1)) AS city,
                        if(empty(cells_hidden), CAST(NULL AS Nullable(String)), tupleElement(cells_hidden[1], 1)) AS hidden
                    FROM (
                        SELECT location_id,
                            groupArrayIf(2)(tuple(value), attribute='city') AS cells_city,
                            groupArrayIf(2)(tuple(value), attribute='hidden') AS cells_hidden
                        FROM semantic.location GROUP BY location_id
                    ) WHERE throwIf(length(cells_city)>1 OR length(cells_hidden)>1, 'SEMANTIC_DUPLICATE_PIVOT_CELL')=0
                )) SELECT location_id, city, hidden FROM measure_node_0
            )
        )
    """)
    compact = compact_view_projection(original)
    assert len(list(compact.query.find_all(exp.Select))) == 2
    assert not list(compact.query.find_all(exp.CTE))
    assert [e.alias_or_name for e in compact.query.expressions] == [
        "location_id",
        "city",
    ]
    assert compact.query.args["distinct"]
    assert "SEMANTIC_DUPLICATE_PIVOT_CELL" in compact.sql
    assert "cells_hidden" in compact.query.args["where"].sql()
    assert compact.checks == original.checks
    grouped = next(s for s in compact.query.find_all(exp.Select) if s.args.get("group"))
    original_group = next(
        s for s in original.query.find_all(exp.Select) if s.args.get("group")
    )
    assert grouped.sql() == original_group.sql()
    assert (
        len(list(original.query.find_all(exp.Select))) > 2
    )  # No mutation of the input.


def test_filter_on_pivot_output_stays_after_grouping():
    plan = compile_sql("""
        SELECT city FROM (
            SELECT if(empty(cells), CAST(NULL AS Nullable(String)), tupleElement(cells[1], 1)) AS city
            FROM (SELECT location_id, groupArrayIf(2)(tuple(value), attribute='city') AS cells
                  FROM semantic.location GROUP BY location_id)
        ) WHERE city='Mumbai'
    """)
    compact = compact_view_projection(plan)
    grouped = next(s for s in compact.query.find_all(exp.Select) if s.args.get("group"))
    assert not grouped.args.get("where")
    assert compact.query.args["where"]
    assert len(list(compact.query.find_all(exp.Select))) == 2


def test_global_aggregate_combinators_are_not_folded_as_scalar_projections():
    plan = compile_sql(
        "SELECT total FROM (SELECT sumOrNull(qty) AS total FROM semantic.sales)"
    )
    assert compact_view_projection(plan).sql == plan.sql
