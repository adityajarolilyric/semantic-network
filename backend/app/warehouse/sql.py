"""ClickHouse quoting primitives, independent of connections and repositories."""


def quote_identifier(value: str) -> str:
    return "`" + value.replace("\\", "\\\\").replace("`", "\\`") + "`"


def quote_literal(value: str) -> str:
    return "'" + value.replace("\\", "\\\\").replace("'", "\\'") + "'"


def owned_view_ddl(
    qualified_name: str, query: str, owner: str, *, replace=False
) -> str:
    """Publish ownership atomically with the query, without an alias wrapper."""
    operation = "CREATE OR REPLACE VIEW" if replace else "CREATE VIEW"
    return f"{operation} {qualified_name} AS ({query}) COMMENT {quote_literal(owner)}"
