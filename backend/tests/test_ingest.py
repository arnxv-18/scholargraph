"""OpenAlex normalisation (no network needed)."""
from ingest.fetch_openalex import citation_stats, normalize, rebuild_abstract, short_id


def test_rebuild_abstract_orders_words_by_position():
    inverted = {"graphs": [1], "Neural": [0], "on": [2], "graphs.": [3]}
    assert rebuild_abstract(inverted) == "Neural graphs on graphs."
    assert rebuild_abstract(None) == ""


def test_short_id():
    assert short_id("https://openalex.org/W123") == "W123"
    assert short_id(None) is None


def _work(n_authors=2):
    return {
        "id": "https://openalex.org/W1",
        "doi": "https://doi.org/10.1/x",
        "display_name": "A paper",
        "publication_year": 2020,
        "cited_by_count": 10,
        "type": "article",
        "abstract_inverted_index": {"Hello": [0], "world": [1]},
        "primary_location": {"source": {"id": "https://openalex.org/S9", "display_name": "NeurIPS", "type": "conference"}},
        "authorships": [
            {"author_position": "first", "author": {"id": f"https://openalex.org/A{i}", "display_name": f"Author {i}"},
             "institutions": [{"id": "https://openalex.org/I1", "display_name": "MIT", "country_code": "US", "type": "education"}]}
            for i in range(n_authors)
        ],
        "topics": [{"id": "https://openalex.org/T1", "display_name": "GNNs", "score": 0.9,
                    "subfield": {"display_name": "AI"}, "field": {"display_name": "CS"}}],
        "keywords": [{"display_name": "graph"}],
        "referenced_works": ["https://openalex.org/W2"],
    }


def test_normalize_shapes_record():
    n = normalize(_work())
    assert n["id"] == "W1"
    assert n["abstract"] == "Hello world"
    assert n["venue"] == {"id": "S9", "name": "NeurIPS", "type": "conference"}
    assert n["authors"][0]["institutions"][0] == {"id": "I1", "name": "MIT", "country": "US", "type": "education"}
    assert n["topics"][0]["subfield"] == "AI"
    assert n["references"] == ["W2"]


def test_normalize_caps_author_list():
    assert len(normalize(_work(n_authors=40))["authors"]) == 12


def test_citation_stats_counts_only_internal_links():
    works = [{"id": "W1", "references": ["W2", "W99"]}, {"id": "W2", "references": ["W1"]}]
    assert citation_stats(works) == {"papers": 2, "references": 3, "internal_citations": 2}
