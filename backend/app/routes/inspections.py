from typing import Literal

from fastapi import APIRouter, HTTPException, Response
from pydantic import BaseModel, Field

from app import geospatial, inspection_agent, inspection_report

router = APIRouter(prefix="/api/inspections", tags=["inspections"])


class InspectionRequest(BaseModel):
    title: str = Field(default="Vegetation inspection", min_length=3, max_length=120)
    request: str = Field(min_length=8, max_length=4000)


class InspectionToolUse(BaseModel):
    name: Literal[
        "get_vegetation_2024",
        "get_vegetation_2025",
        "compare_vegetation",
        "get_landcover",
        "get_vegetation_change",
    ]
    label: str = Field(min_length=1, max_length=100)
    available: bool


class InspectionReportRequest(BaseModel):
    title: str = Field(default="Vegetation inspection", min_length=3, max_length=120)
    request: str = Field(min_length=8, max_length=4000)
    response: str = Field(min_length=1, max_length=30000)
    tools_used: list[InspectionToolUse] = Field(min_length=1, max_length=25)


@router.post("")
@router.post("/")
def create_inspection(payload: InspectionRequest) -> dict:
    try:
        return inspection_agent.run_inspection(payload.title, payload.request)
    except inspection_agent.AgentConfigurationError as error:
        raise HTTPException(status_code=503, detail=str(error)) from error
    except inspection_agent.AgentDataUnavailableError as error:
        raise HTTPException(status_code=503, detail=str(error)) from error
    except inspection_agent.AgentExecutionError as error:
        raise HTTPException(status_code=502, detail=str(error)) from error
    except inspection_agent.AgentProviderError as error:
        raise HTTPException(status_code=502, detail=str(error)) from error


@router.post("/report")
def download_inspection_report(payload: InspectionReportRequest) -> Response:
    try:
        pdf_bytes, filename = inspection_report.generate_inspection_report(
            title=payload.title,
            request=payload.request,
            interpretation=payload.response,
            tools_used=[
                tool.model_dump() for tool in payload.tools_used
            ],
        )
    except (
        geospatial.DatasetUnavailableError,
        geospatial.DatasetFormatError,
    ) as error:
        raise HTTPException(
            status_code=503,
            detail=f"Cannot generate a report from geospatial data: {error}",
        ) from error

    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Cache-Control": "no-store",
        },
    )
