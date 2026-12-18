import json
import logging
import os
from pathlib import Path
from typing import Any, Callable

from dotenv import load_dotenv
from google import genai
from google.genai import errors, types

from app import geospatial

load_dotenv(Path(__file__).resolve().parents[1] / ".env")

logger = logging.getLogger(__name__)
MODEL = os.getenv("GEMINI_MODEL", "gemini-2.5-flash").strip() or "gemini-2.5-flash"
MAX_TOOL_ROUNDS = 5

SYSTEM_PROMPT = """You are VERA, an evidence-based vegetation inspection assistant.
Use the supplied geospatial function tools before making any factual claim about
vegetation, land cover, or change. Only report measurements present in tool
results, and state when a dataset is unavailable. Explain NDVI as a vegetation
greenness indicator, NDMI as a canopy-moisture indicator, and SAVI as a
soil-adjusted vegetation indicator. Distinguish observed index changes from
possible causes. Never claim that vegetation decline proves mining or any
specific disturbance. Keep the report concise and mention relevant valid-pixel
counts and the 2024–2025 observation period when applicable."""

TOOL_LABELS = {
    "get_vegetation_2024": "2024 vegetation statistics",
    "get_vegetation_2025": "2025 vegetation statistics",
    "compare_vegetation": "2024–2025 vegetation comparison",
    "get_landcover": "2021 land-cover statistics",
    "get_vegetation_change": "NDVI change statistics",
}

TOOL_FUNCTIONS: dict[str, Callable[[], dict]] = {
    "get_vegetation_2024": lambda: geospatial.get_vegetation_summary(2024),
    "get_vegetation_2025": lambda: geospatial.get_vegetation_summary(2025),
    "compare_vegetation": geospatial.compare_vegetation,
    "get_landcover": geospatial.get_landcover_distribution,
    "get_vegetation_change": geospatial.get_change_summary,
}

FUNCTION_DECLARATIONS = [
    types.FunctionDeclaration(
        name=name,
        description=description,
        parameters=types.Schema(type=types.Type.OBJECT, properties={}, required=[]),
    )
    for name, description in (
        ("get_vegetation_2024", "Read actual 2024 NDVI, NDMI, and SAVI raster statistics."),
        ("get_vegetation_2025", "Read actual 2025 NDVI, NDMI, and SAVI raster statistics."),
        ("compare_vegetation", "Compare actual 2024 and 2025 vegetation indicators."),
        ("get_landcover", "Read actual 2021 ESA WorldCover class distribution and area."),
        ("get_vegetation_change", "Read actual NDVI change raster statistics."),
    )
]
FUNCTION_TOOLS = [types.Tool(function_declarations=FUNCTION_DECLARATIONS)]


class AgentConfigurationError(Exception):
    pass


class AgentProviderError(Exception):
    pass


class AgentExecutionError(Exception):
    pass


class AgentDataUnavailableError(Exception):
    pass


def _execute_tool(name: str, arguments_json: str) -> dict[str, Any]:
    try:
        arguments = json.loads(arguments_json or "{}")
    except json.JSONDecodeError:
        return {"available": False, "error": "Tool arguments were not valid JSON."}

    if not isinstance(arguments, dict) or arguments:
        return {"available": False, "error": "This data tool does not accept arguments."}

    operation = TOOL_FUNCTIONS.get(name)
    if operation is None:
        return {"available": False, "error": "Unknown geospatial tool."}

    try:
        return {"available": True, "data": operation()}
    except geospatial.DatasetUnavailableError as error:
        return {"available": False, "error": str(error)}
    except geospatial.DatasetFormatError as error:
        return {"available": False, "error": str(error)}


def run_inspection(title: str, request: str) -> dict:
    api_key = os.getenv("GEMINI_API_KEY")
    if not api_key:
        raise AgentConfigurationError(
            "Gemini is not configured. Set GEMINI_API_KEY in backend/.env."
        )

    contents: list[types.Content] = [
        types.Content(
            role="user",
            parts=[
                types.Part.from_text(
                    text=(
                        f"Inspection title: {title}\n"
                        "Study area: Du, Jos South, Plateau State, Nigeria\n"
                        f"Observation period: 2024–2025\nRequest: {request}"
                    )
                )
            ],
        )
    ]
    tools_used: list[dict[str, Any]] = []
    successful_tool_calls = 0

    try:
        with genai.Client(api_key=api_key) as client:
            for round_index in range(MAX_TOOL_ROUNDS):
                response = client.models.generate_content(
                    model=MODEL,
                    contents=contents,
                    config=types.GenerateContentConfig(
                        system_instruction=SYSTEM_PROMPT,
                        tools=FUNCTION_TOOLS,
                        tool_config=types.ToolConfig(
                            function_calling_config=types.FunctionCallingConfig(
                                mode="ANY" if round_index == 0 else "AUTO"
                            )
                        ),
                        temperature=0.2,
                        max_output_tokens=1400,
                    ),
                )
                candidates = response.candidates or []
                if not candidates or candidates[0].content is None:
                    raise AgentExecutionError(
                        "The Gemini API returned no inspection summary."
                    )

                model_content = candidates[0].content
                function_calls = [
                    part.function_call
                    for part in model_content.parts or []
                    if part.function_call is not None
                ]

                if function_calls:
                    contents.append(model_content)
                    function_responses = []
                    for function_call in function_calls:
                        arguments = function_call.args or {}
                        result = _execute_tool(
                            function_call.name,
                            json.dumps(arguments, allow_nan=False),
                        )
                        if result["available"]:
                            successful_tool_calls += 1
                        tools_used.append(
                            {
                                "name": function_call.name,
                                "label": TOOL_LABELS.get(
                                    function_call.name, "Geospatial data tool"
                                ),
                                "available": result["available"],
                            }
                        )
                        function_responses.append(
                            types.Part.from_function_response(
                                name=function_call.name,
                                response=result,
                            )
                        )
                    contents.append(
                        types.Content(role="user", parts=function_responses)
                    )
                    continue

                text = "\n".join(
                    part.text for part in model_content.parts or [] if part.text
                ).strip()
                if not text:
                    raise AgentExecutionError(
                        "The Gemini API returned no inspection summary."
                    )
                if successful_tool_calls == 0:
                    raise AgentDataUnavailableError(
                        "No geospatial measurements were available for this request."
                    )

                return {
                    "status": "complete",
                    "title": title,
                    "response": text,
                    "tools_used": tools_used,
                }
    except errors.APIError as error:
        logger.exception("Gemini inspection request failed")
        raise AgentProviderError(
            "The Gemini inspection service could not complete the request. "
            "Check GEMINI_API_KEY and the configured model."
        ) from error

    raise AgentExecutionError(
        "The Gemini API exceeded the geospatial tool-call limit without a summary."
    )
