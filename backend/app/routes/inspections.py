from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from app import inspection_agent

router = APIRouter(prefix="/api/inspections", tags=["inspections"])


class InspectionRequest(BaseModel):
    title: str = Field(default="Vegetation inspection", min_length=3, max_length=120)
    request: str = Field(min_length=8, max_length=4000)


@router.post("")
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
