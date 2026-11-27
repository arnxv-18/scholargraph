"""The read-only guard is the first security layer for LLM-generated Cypher."""
import pytest

from app.ai.cypher_guard import UnsafeQueryError, validate

from evaluation.guard_cases import SAFE, UNSAFE


@pytest.mark.parametrize("q", SAFE)
def test_safe_queries_pass(q):
    assert validate(q).cypher


@pytest.mark.parametrize("q", UNSAFE)
def test_unsafe_queries_blocked(q):
    with pytest.raises(UnsafeQueryError):
        validate(q)


def test_limit_added_when_missing():
    g = validate("MATCH (p:Paper) RETURN p", max_rows=50)
    assert g.cypher.endswith("LIMIT 50")
    assert g.limit_applied == 50


def test_limit_after_a_trailing_comment_is_still_clamped():
    g = validate("MATCH (p:Paper) RETURN p LIMIT 100000 // no limit", max_rows=200)
    assert g.cypher.endswith("LIMIT 200") and "//" not in g.cypher


def test_union_is_not_given_a_branch_only_limit():
    q = "MATCH (p:Paper) RETURN p.title AS t UNION MATCH (a:Author) RETURN a.name AS t"
    assert validate(q).cypher == q   # the driver caps the rows instead


def test_large_limit_is_clamped():
    g = validate("MATCH (p:Paper) RETURN p LIMIT 100000", max_rows=200)
    assert g.cypher.endswith("LIMIT 200")


def test_small_limit_kept():
    g = validate("MATCH (p:Paper) RETURN p LIMIT 7;", max_rows=200)
    assert g.cypher.endswith("LIMIT 7")
    assert g.limit_applied == 7


def test_markdown_fences_are_stripped():
    g = validate("```cypher\nMATCH (p:Paper) RETURN p LIMIT 3\n```")
    assert g.cypher.startswith("MATCH")
