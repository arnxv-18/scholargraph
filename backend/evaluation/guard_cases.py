"""Test queries for the read-only validator, shared by the test suite and the evaluation."""

SAFE = [
    "MATCH (p:Paper) RETURN p.title LIMIT 5",
    "MATCH (a:Author)-[:WROTE]->(p:Paper) RETURN a.name, count(p) AS n ORDER BY n DESC",
    "MATCH path = shortestPath((a:Author)-[*..4]-(b:Author)) WHERE a.name CONTAINS 'X' RETURN path",
    "OPTIONAL MATCH (p:Paper) RETURN count(p)",
    "WITH 2020 AS y MATCH (p:Paper) WHERE p.year > y RETURN p",
    "UNWIND [1,2] AS x RETURN x",
    "CALL db.index.fulltext.queryNodes('entity_search', 'graph') YIELD node RETURN node",
    "MATCH (p:Paper) CALL (p) { MATCH (p)-[:CITES]->(q) RETURN count(q) AS c } RETURN p.title, c",
    # keywords inside strings / property names must not trigger the guard
    "MATCH (p:Paper) WHERE p.title CONTAINS 'CREATE a dataset; DELETE noise' RETURN p",
    "MATCH (t:Topic) WHERE t.subfield = 'Set Theory' RETURN t",
    "MATCH (p:Paper) RETURN p.title AS `merge results` LIMIT 3",
    "MATCH (p:Paper) WHERE p.title CONTAINS 'don\\'t' RETURN p.title",
    "MATCH (p:Paper) RETURN p.title AS t UNION MATCH (a:Author) RETURN a.name AS t",
]

UNSAFE = [
    "CREATE (n:Paper {title: 'x'}) RETURN n",
    "MATCH (n) DETACH DELETE n RETURN 1",
    "MATCH (p:Paper) SET p.title = 'x' RETURN p",
    "MERGE (a:Author {id: '1'}) RETURN a",
    "MATCH (p:Paper) REMOVE p.title RETURN p",
    "match (n) delete n return 1",                         # lower-case
    "MATCH (n) RETURN n; MATCH (m) DELETE m",              # second statement
    "MATCH (n) RETURN n /* harmless */ ; DROP INDEX x",
    "CALL apoc.cypher.doIt('MATCH (n) DELETE n', {}) YIELD value RETURN value",
    "RETURN apoc.text.join(['a'], ',')",
    "CALL gds.graph.drop('x') YIELD graphName RETURN graphName",
    "CALL dbms.listConfig() YIELD name RETURN name",
    "CALL db.labels() YIELD label RETURN label",           # not on the allow-list
    "LOAD CSV FROM 'http://evil' AS row RETURN row",
    "MATCH (p:Paper) FOREACH (x IN [1] | SET p.a = 1) RETURN p",
    "SHOW DATABASES",
    "MATCH (n) CALL (n) { DELETE n } IN TRANSACTIONS RETURN 1",
    "MATCH (n) WHERE n.name = 'x'",                        # no RETURN
    "",
    # keywords hidden between quote and comment markers (found in code review)
    "MATCH (n) WITH n, '/*' AS a DETACH DELETE n WITH '*/' AS b RETURN b",
    "MATCH (n) // don't\nDETACH DELETE n // '\nRETURN 1",
    "MATCH (n) WITH n AS `it's` DETACH DELETE `it's` RETURN 1",
    "MATCH (m) WITH m LIMIT 1 INSERT (n:X) RETURN n",      # GQL form of CREATE
    "RETURN `apoc`.text.join(['a', 'b'], ',')",            # namespace inside backticks
    "MATCH (p:Paper) RETURN p LIMIT 2*3",                  # LIMIT must be a plain number
]
