"""Hand-written benchmarks.

TEXT2CYPHER: natural-language questions with a *gold* Cypher query written by hand.
Every gold query returns a single column `answer`. A generated query counts as
correct when its results contain at least 80% of the gold answers (values are
compared case-insensitively after flattening all returned values). This is
lenient about column names/extra columns, but strict about the actual entities.

SEMANTIC: natural-language queries with relevance defined independently of our
embeddings - by OpenAlex's own topic/keyword labels on each paper.
"""

TEXT2CYPHER = [
    ("Who wrote the paper 'Graph Attention Networks'?",
     "MATCH (a:Author)-[:WROTE]->(p:Paper) WHERE toLower(p.title) = 'graph attention networks' RETURN a.name AS answer"),
    ("In which year was 'Attention Is All You Need' published?",
     "MATCH (p:Paper) WHERE toLower(p.title) = 'attention is all you need' RETURN p.year AS answer"),
    ("How many papers are in the graph?",
     "MATCH (p:Paper) RETURN count(p) AS answer"),
    ("Which 5 papers have the highest PageRank?",
     "MATCH (p:Paper) RETURN p.title AS answer ORDER BY p.pagerank DESC LIMIT 5"),
    ("Which 5 papers have the most global citations?",
     "MATCH (p:Paper) RETURN p.title AS answer ORDER BY p.citedBy DESC LIMIT 5"),
    ("Which author wrote the most papers in the graph? Give the top 3.",
     "MATCH (a:Author)-[:WROTE]->(p:Paper) RETURN a.name AS answer, count(p) AS n ORDER BY n DESC LIMIT 3"),
    ("List the co-authors of Yoshua Bengio.",
     "MATCH (a:Author)-[:COAUTHOR]-(c:Author) WHERE a.name = 'Yoshua Bengio' RETURN DISTINCT c.name AS answer"),
    ("Which institution is Jure Leskovec affiliated with?",
     "MATCH (a:Author)-[:AFFILIATED_WITH]->(i:Institution) WHERE a.name = 'Jure Leskovec' RETURN i.name AS answer"),
    ("Which papers in the graph cite 'Semi-Supervised Classification with Graph Convolutional Networks'?",
     "MATCH (p:Paper)-[:CITES]->(t:Paper) WHERE toLower(t.title) STARTS WITH 'semi-supervised classification with graph convolutional' RETURN p.title AS answer"),
    ("Which papers does 'Graph Attention Networks' cite?",
     "MATCH (p:Paper)-[:CITES]->(t:Paper) WHERE toLower(p.title) = 'graph attention networks' RETURN t.title AS answer"),
    ("In which venue was 'Deep Residual Learning for Image Recognition' published?",
     "MATCH (p:Paper)-[:PUBLISHED_IN]->(v:Venue) WHERE toLower(p.title) = 'deep residual learning for image recognition' RETURN v.name AS answer"),
    ("How many papers were published in 2021?",
     "MATCH (p:Paper) WHERE p.year = 2021 RETURN count(p) AS answer"),
    ("Which 5 countries have the most papers, by author institution?",
     "MATCH (i:Institution)<-[:AFFILIATED_WITH]-(:Author)-[:WROTE]->(p:Paper) WHERE i.country IS NOT NULL "
     "RETURN i.country AS answer, count(DISTINCT p) AS n ORDER BY n DESC LIMIT 5"),
    ("Which 5 institutions have the most papers?",
     "MATCH (i:Institution)<-[:AFFILIATED_WITH]-(:Author)-[:WROTE]->(p:Paper) "
     "RETURN i.name AS answer, count(DISTINCT p) AS n ORDER BY n DESC LIMIT 5"),
    ("What topics is the paper 'BERT: Pre-training of Deep Bidirectional Transformers for Language Understanding' about?",
     "MATCH (p:Paper)-[:ABOUT]->(t:Topic) WHERE toLower(p.title) STARTS WITH 'bert: pre-training' RETURN t.name AS answer"),
    ("Which authors have co-authored with Thomas Kipf?",
     "MATCH (a:Author)-[:COAUTHOR]-(c:Author) WHERE a.name = 'Thomas Kipf' RETURN DISTINCT c.name AS answer"),
    ("Which 5 authors have the highest collaboration PageRank?",
     "MATCH (a:Author) RETURN a.name AS answer ORDER BY a.pagerank DESC LIMIT 5"),
    ("How many papers did Kaiming He write in this graph?",
     "MATCH (a:Author)-[:WROTE]->(p:Paper) WHERE a.name = 'Kaiming He' RETURN count(p) AS answer"),
    ("Which 5 papers about recommender systems have the most citations?",
     "MATCH (p:Paper)-[:ABOUT]->(t:Topic) WHERE toLower(t.name) CONTAINS 'recommend' "
     "WITH DISTINCT p RETURN p.title AS answer ORDER BY p.citedBy DESC LIMIT 5"),
    ("Which papers are most similar to 'Graph Attention Networks' according to SIMILAR_TO edges?",
     "MATCH (p:Paper)-[:SIMILAR_TO]-(q:Paper) WHERE toLower(p.title) = 'graph attention networks' RETURN q.title AS answer"),
    ("Who are the authors of the most cited paper published after 2020?",
     "MATCH (p:Paper) WHERE p.year > 2020 WITH p ORDER BY p.citedBy DESC LIMIT 1 "
     "MATCH (a:Author)-[:WROTE]->(p) RETURN a.name AS answer"),
    ("Which venues published the most papers? Give the top 3.",
     "MATCH (p:Paper)-[:PUBLISHED_IN]->(v:Venue) RETURN v.name AS answer, count(p) AS n ORDER BY n DESC LIMIT 3"),
]

# query -> substrings; a retrieved paper is relevant if any of its OpenAlex topics
# or keywords contains one of the substrings.
SEMANTIC = [
    ("neural networks that learn from graph-structured data", ["graph neural", "graph convolution"]),
    ("suggesting items to users based on their past interactions", ["recommend", "collaborative filtering"]),
    ("predicting missing links between nodes in a network", ["link prediction", "complex network"]),
    ("storing entities and relations as triples for reasoning", ["knowledge graph", "semantic web", "knowledge representation"]),
    ("giving language models access to retrieved documents when generating answers", ["retrieval", "question answering", "information retrieval"]),
    ("very large pretrained transformer models for text", ["language model", "natural language processing", "topic modeling"]),
    ("learning low-dimensional vector representations of nodes", ["network embedding", "graph embedding", "representation learning", "complex network"]),
    ("deep convolutional networks for recognising objects in images", ["image", "object detection", "convolutional"]),
    ("teaching chatbots to follow human instructions with feedback", ["language model", "reinforcement learning", "natural language processing", "topic modeling"]),
    ("querying property graphs with a declarative language", ["graph database", "graph theory", "database", "query"]),
    ("molecules and proteins modelled as graphs", ["protein", "molecul", "drug", "bioinformatics", "genomic"]),
    ("social network analysis and community detection", ["complex network", "community", "social network"]),
]
