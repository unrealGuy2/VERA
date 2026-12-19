import json
import logging
import os
import random
import time
from pathlib import Path
from typing import Any, Callable

from dotenv import load_dotenv
from openai import APIStatusError, OpenAI, OpenAIError

from app import geospatial

load_dotenv(Path(__file__).resolve().parents[1] / ".env")

logger = logging.getLogger(__name__)
BASE_URL = (
    os.getenv("DEEPSEEK_BASE_URL", "https://api.deepseek.com").strip().rstrip("/")
    or "https://api.deepseek.com"
)
MODEL = os.getenv("DEEPSEEK_MODEL", "deepseek-v4-pro").strip() or "deepseek-v4-pro"
MAX_TOOL_ROUNDS = 5
MAX_503_RETRIES = 3
RETRY_BASE_DELAY_SECONDS = 1.0
RETRY_MAX_DELAY_SECONDS = 8.0

SYSTEM_PROMPT = """You are KARA, an evidence-based vegetation inspection assistant.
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

TOOL_DESCRIPTIONS = {
    "get_vegetation_2024": "Read actual 2024 NDVI, NDMI, and SAVI raster statistics.",
    "get_vegetation_2025": "Read actual 2025 NDVI, NDMI, and SAVI raster statistics.",
    "compare_vegetation": "Compare actual 2024 and 2025 vegetation indicators.",
    "get_landcover": "Read actual 2021 ESA WorldCover class distribution and area.",
    "get_vegetation_change": "Read actual NDVI change raster statistics.",
}

FUNCTION_TOOLS = [
    {
        "type": "function",
        "function": {
            "name": name,
            "description": TOOL_DESCRIPTIONS[name],
            "parameters": {
                "type": "object",
                "properties": {},
                "required": [],
                "additionalProperties": False,
            },
        },
    }
    for name in TOOL_FUNCTIONS
]


class AgentConfigurationError(Exception):
    pass


class AgentProviderError(Exception):
    pass


class AgentExecutionError(Exception):
    pass


class AgentDataUnavailableError(Exception):
    pass


def _create_completion_with_retry(client: OpenAI, **request: Any) -> Any:
    for retry_index in range(MAX_503_RETRIES + 1):
        try:
            return client.chat.completions.create(**request)
        except APIStatusError as error:
            if error.status_code != 503 or retry_index == MAX_503_RETRIES:
                raise

            delay_limit = min(
                RETRY_MAX_DELAY_SECONDS,
                RETRY_BASE_DELAY_SECONDS * (2**retry_index),
            )
            delay = random.uniform(0.0, delay_limit)
            logger.warning(
                "DeepSeek returned HTTP 503; retry %d/%d in %.2f seconds.",
                retry_index + 1,
                MAX_503_RETRIES,
                delay,
            )
            time.sleep(delay)

    raise AgentExecutionError("DeepSeek retry limit was exhausted.")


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
    api_key = os.getenv("DEEPSEEK_API_KEY")
    if not api_key:
        raise AgentConfigurationError(
            "DeepSeek is not configured. Set DEEPSEEK_API_KEY in backend/.env."
        )

    messages: list[dict[str, Any]] = [
        {"role": "system", "content": SYSTEM_PROMPT},
        {
            "role": "user",
            "content": (
                f"Inspection title: {title}\n"
                "Study area: Du, Jos South, Plateau State, Nigeria\n"
                "Observation period: 2024–2025\n"
                f"Request: {request}"
            ),
        },
    ]
    tools_used: list[dict[str, Any]] = []
    successful_tool_calls = 0

    try:
        with OpenAI(api_key=api_key, base_url=BASE_URL, max_retries=0) as client:
            for round_index in range(MAX_TOOL_ROUNDS):
                response = _create_completion_with_retry(
                    client,
                    model=MODEL,
                    messages=messages,
                    tools=FUNCTION_TOOLS,
                    tool_choice="required" if round_index == 0 else "auto",
                    temperature=0.2,
                    max_tokens=1400,
                    extra_body={"thinking": {"type": "disabled"}},
                )
                choices = response.choices
                if not choices:
                    raise AgentExecutionError(
                        "The DeepSeek API returned no inspection summary."
                    )

                message = choices[0].message
                tool_calls = message.tool_calls or []
                if tool_calls:
                    messages.append(
                        {
                            "role": "assistant",
                            "content": message.content,
                            "tool_calls": [
                                {
                                    "id": tool_call.id,
                                    "type": "function",
                                    "function": {
                                        "name": tool_call.function.name,
                                        "arguments": tool_call.function.arguments,
                                    },
                                }
                                for tool_call in tool_calls
                            ],
                        }
                    )
                    for tool_call in tool_calls:
                        result = _execute_tool(
                            tool_call.function.name,
                            tool_call.function.arguments,
                        )
                        if result["available"]:
                            successful_tool_calls += 1
                        tools_used.append(
                            {
                                "name": tool_call.function.name,
                                "label": TOOL_LABELS.get(
                                    tool_call.function.name, "Geospatial data tool"
                                ),
                                "available": result["available"],
                            }
                        )
                        messages.append(
                            {
                                "role": "tool",
                                "tool_call_id": tool_call.id,
                                "content": json.dumps(result, allow_nan=False),
                            }
                        )
                    continue

                text = (message.content or "").strip()
                if not text:
                    raise AgentExecutionError(
                        "The DeepSeek API returned no inspection summary."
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
    except OpenAIError as error:
        logger.exception("DeepSeek inspection request failed")
        if isinstance(error, APIStatusError) and error.status_code == 503:
            raise AgentProviderError(
                "DeepSeek is temporarily unavailable after bounded retries. "
                "Please try again shortly."
            ) from error
        raise AgentProviderError(
            "The DeepSeek inspection service could not complete the request. "
            "Check DEEPSEEK_API_KEY and the configured model."
        ) from error

    raise AgentExecutionError(
        "The DeepSeek API exceeded the geospatial tool-call limit without a summary."
    )
