import os

from fastapi import FastAPI

from app.routes.geospatial import router as geospatial_router
from app.routes.inspections import router as inspections_router

docs_enabled = os.getenv("VERA_API_DOCS", "true").strip().lower() in {
    "1",
    "true",
    "yes",
    "on",
}

app = FastAPI(
    title="KARA API",
    docs_url="/docs" if docs_enabled else None,
    redoc_url="/redoc" if docs_enabled else None,
    openapi_url="/openapi.json" if docs_enabled else None,
)
app.include_router(geospatial_router)
app.include_router(inspections_router)


@app.get("/health")
def health_check() -> dict[str, str]:
    return {"status": "ok"}
