"""Validation layer for LLM-generated (and user-written) Cypher.

LLM output is never trusted. A query is only executed if it passes this check,
and it is then *also* run inside a read transaction with a timeout (see db.py),
so Neo4j itself refuses any write that got past this layer.

The query is scanned once, left to right, the way Cypher itself reads it, so
that quotes inside comments, comment markers inside strings and quoted
identifiers cannot be used to hide a keyword from the checks.
"""
from __future__ import annotations

import re
from dataclasses import dataclass

# Clauses and commands that modify data, schema or the server (INSERT is the GQL form of CREATE).
_FORBIDDEN = re.compile(
    r"\b(CREATE|MERGE|INSERT|DELETE|DETACH|SET|REMOVE|DROP|FOREACH|LOAD\s+CSV|"
    r"ALTER|GRANT|REVOKE|DENY|RENAME|SHOW|TERMINATE|USE|IN\s+TRANSACTIONS)\b",
    re.IGNORECASE,
)
# Procedure calls look like `CALL some.name(`; subqueries (`CALL {` / `CALL (x) {`) are allowed.
_PROCEDURE_CALL = re.compile(r"\bCALL\s+([A-Za-z_][\w.]*)\s*\(?", re.IGNORECASE)
ALLOWED_PROCEDURES = {"db.index.vector.querynodes", "db.index.fulltext.querynodes"}
# Plugin namespaces contain write and admin procedures and functions.
_FORBIDDEN_NAMESPACES = re.compile(r"\b(apoc|gds|dbms)\s*\.", re.IGNORECASE)
_FINAL_LIMIT = re.compile(r"\bLIMIT\s+(\d+)\s*$", re.IGNORECASE)


class UnsafeQueryError(ValueError):
    """Raised when a generated query is not an allowed read-only query."""


@dataclass(frozen=True)
class GuardedQuery:
    cypher: str
    limit_applied: int


@dataclass(frozen=True)
class _Scan:
    query: str       # the query with comments blanked out (this is what gets executed)
    code: str        # as `query`, with string and identifier contents blanked out
    names: str       # as `code`, but quoted identifiers keep their text (`apoc` -> apoc)


def _scan(cypher: str) -> _Scan:
    """Blank out comments, string literals and quoted identifiers in one pass.

    All three outputs have the same length as the input, so a position found in
    one of them is valid in the others.
    """
    query, code, names = [], [], []
    i, n = 0, len(cypher)

    def emit(q: str, c: str, m: str | None = None) -> None:
        query.append(q)
        code.append(c)
        names.append(c if m is None else m)

    while i < n:
        ch = cypher[i]
        two = cypher[i:i + 2]
        if two == "//":                                   # line comment
            end = cypher.find("\n", i)
            end = n if end == -1 else end
            blank = " " * (end - i)
            emit(blank, blank)
            i = end
        elif two == "/*":                                 # block comment
            end = cypher.find("*/", i + 2)
            if end == -1:
                raise UnsafeQueryError("Unterminated comment")
            blank = " " * (end + 2 - i)
            emit(blank, blank)
            i = end + 2
        elif ch in "'\"`":                                # string literal or quoted identifier
            j = i + 1
            while j < n:
                if cypher[j] == "\\" and ch != "`":
                    j += 2
                    continue
                if cypher[j] == ch:
                    if ch == "`" and cypher[j + 1:j + 2] == "`":   # `` is an escaped backtick
                        j += 2
                        continue
                    break
                j += 1
            if j >= n:
                raise UnsafeQueryError("Unterminated quote")
            text = cypher[i:j + 1]
            inner = "x" * (j - i - 1)
            masked = ch + inner + ch
            emit(text, masked, " " + text[1:-1] + " " if ch == "`" else masked)
            i = j + 1
        else:
            emit(ch, ch)
            i += 1
    return _Scan("".join(query), "".join(code), "".join(names))


def validate(cypher: str, max_rows: int = 200) -> GuardedQuery:
    if not cypher or not cypher.strip():
        raise UnsafeQueryError("Empty query")
    raw = cypher.strip()
    if raw.startswith("```"):
        raw = re.sub(r"^```\w*\s*|\s*```$", "", raw).strip()

    scan = _scan(raw)
    code = scan.code.rstrip()
    if code.endswith(";"):
        code = code[:-1].rstrip()
    if ";" in code:
        raise UnsafeQueryError("Only a single statement is allowed")
    query = scan.query[: len(code)].rstrip()

    m = _FORBIDDEN.search(code)
    if m:
        raise UnsafeQueryError(f"Write/admin operation '{m.group(1).upper()}' is not allowed")
    m = _FORBIDDEN_NAMESPACES.search(scan.names)
    if m:
        raise UnsafeQueryError(f"'{m.group(1).lower()}.*' procedures/functions are not allowed")
    for proc in _PROCEDURE_CALL.findall(scan.names[: len(code)]):
        if proc.lower() not in ALLOWED_PROCEDURES:
            raise UnsafeQueryError(f"Procedure '{proc}' is not on the allow-list")
    if not re.search(r"\bRETURN\b", code, re.IGNORECASE):
        raise UnsafeQueryError("Query must RETURN results")
    if not re.match(r"^\s*(MATCH|OPTIONAL\s+MATCH|WITH|UNWIND|CALL|RETURN)\b", code, re.IGNORECASE):
        raise UnsafeQueryError("Query must start with MATCH, OPTIONAL MATCH, WITH, UNWIND, CALL or RETURN")

    # Row cap. The driver also stops reading after `max_rows` rows (see
    # text2cypher.execute), so the cap holds for any query; the LIMIT added here
    # keeps the database from producing rows that would be thrown away.
    m = _FINAL_LIMIT.search(code)
    if m:
        n = min(int(m.group(1)), max_rows)
        return GuardedQuery(f"{query[: m.start()]}LIMIT {n}", n)
    if re.search(r"\bLIMIT\b[^()]*$", code, re.IGNORECASE):
        raise UnsafeQueryError("The final LIMIT must be a whole number")
    if re.search(r"\bUNION\b", code, re.IGNORECASE):
        return GuardedQuery(query, max_rows)       # a trailing LIMIT would only cap the last branch
    return GuardedQuery(f"{query}\nLIMIT {max_rows}", max_rows)
