from collections.abc import Callable
from typing import Any

from fastapi import APIRouter, HTTPException

from app import geospatial

router = APIRouter(prefix="/api/geospatial", tags=["geospatial"])


def _run(operation: Callable[..., Any], *args: Any) -> Any:
    try:
        return operation(*args)
    except geospatial.DatasetUnavailableError as error:
        raise HTTPException(status_code=503, detail=str(error)) from error
    except geospatial.DatasetFormatError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error


@router.get("/status")
def dataset_status() -> dict:
    return geospatial.get_dataset_status()


@router.get("/vegetation/2024")
def vegetation_2024() -> dict:
    return _run(geospatial.get_vegetation_summary, 2024)


@router.get("/vegetation/2025")
def vegetation_2025() -> dict:
    return _run(geospatial.get_vegetation_summary, 2025)


@router.get("/vegetation/compare")
def vegetation_compare() -> dict:
    return _run(geospatial.compare_vegetation)


@router.get("/landcover")
def landcover() -> dict:
    return _run(geospatial.get_landcover_distribution)


@router.get("/change")
def vegetation_change() -> dict:
    return _run(geospatial.get_change_summary)
