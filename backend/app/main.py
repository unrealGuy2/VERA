from fastapi import FastAPI

from app.routes.geospatial import router as geospatial_router
from app.routes.inspections import router as inspections_router

app = FastAPI(title="VERA API")
app.include_router(geospatial_router)
app.include_router(inspections_router)


@app.get("/health")
def health_check() -> dict[str, str]:
    return {"status": "ok"}
