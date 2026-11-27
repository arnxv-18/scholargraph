"""ScholarGraph API entry point.

Run locally:  uvicorn app.main:app --reload   (from the backend/ folder)
"""
from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from neo4j.exceptions import AuthError, ClientError, ServiceUnavailable

from .ai.llm import LLMError
from .config import get_settings
from .db import get_driver
from .routers import router

log = logging.getLogger("scholargraph")


@asynccontextmanager
async def lifespan(_: FastAPI):
    # Load the embedding model once at startup so the first search is fast.
    try:
        from .ai.embeddings import embed
        embed("warm up")
    except Exception as e:  # noqa: BLE001
        log.warning("Embedding model not loaded at startup: %s", e)
    yield
    get_driver().close()
    get_driver.cache_clear()


app = FastAPI(
    lifespan=lifespan,
    title="ScholarGraph API",
    description=("REST API for the ScholarGraph research knowledge graph "
                 "(Neo4j, graph algorithms, semantic search, natural-language queries)."),
    version="1.0.0",
    docs_url="/api/docs",
    openapi_url="/api/openapi.json",
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[o.strip() for o in get_settings().cors_origins.split(",")],
    allow_methods=["*"],
    allow_headers=["*"],
)
app.include_router(router)


@app.exception_handler(LLMError)
def llm_error(_: Request, exc: LLMError):
    return JSONResponse(status_code=exc.status_code, content={"detail": str(exc)})


@app.exception_handler(ServiceUnavailable)
def db_unavailable(_: Request, exc: ServiceUnavailable):
    return JSONResponse(status_code=503, content={"detail": "Neo4j is not reachable. Is the database running?"})


@app.exception_handler(AuthError)
def db_auth_error(_: Request, exc: AuthError):
    log.error("Neo4j rejected the configured credentials: %s", exc)
    return JSONResponse(status_code=503, content={"detail": "The database rejected the server's credentials."})


@app.exception_handler(ClientError)
def db_client_error(_: Request, exc: ClientError):
    # Queries written by users or the language model handle their own errors (400);
    # reaching this handler means one of the application's fixed queries failed.
    log.exception("Unexpected Cypher error: %s", exc)
    return JSONResponse(status_code=500, content={"detail": "The database could not answer this request."})


@app.get("/", include_in_schema=False)
def root():
    return {"name": "ScholarGraph API", "docs": "/api/docs", "health": "/api/health"}
