import os
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from app import geospatial, inspection_agent
from google.genai import types


RASTERS_AVAILABLE = all(
    definition.path.is_file() for definition in geospatial.DATASETS.values()
)


class FakeModels:
    def __init__(self) -> None:
        self.requests = []
        self.tool_result = None

    def generate_content(self, **kwargs):
        self.requests.append(kwargs)
        if len(self.requests) == 1:
            content = types.Content(
                role="model",
                parts=[
                    types.Part(
                        function_call=types.FunctionCall(
                            name="get_vegetation_2024",
                            args={},
                        )
                    )
                ],
            )
        else:
            function_response = next(
                part.function_response
                for content in kwargs["contents"]
                for part in content.parts or []
                if part.function_response is not None
            )
            self.tool_result = function_response.response
            content = types.Content(
                role="model",
                parts=[
                    types.Part(
                        text="The response uses the retrieved raster measurements."
                    )
                ],
            )

        return SimpleNamespace(candidates=[SimpleNamespace(content=content)])


class FakeGeminiClient:
    def __init__(self) -> None:
        self.models = FakeModels()

    def __enter__(self):
        return self

    def __exit__(self, *_args) -> None:
        return None


class InspectionAgentTests(unittest.TestCase):
    def test_requires_gemini_api_key(self) -> None:
        with patch.dict(os.environ, {"GEMINI_API_KEY": ""}):
            with self.assertRaises(inspection_agent.AgentConfigurationError):
                inspection_agent.run_inspection(
                    "Vegetation review", "Review the observed vegetation changes."
                )

    @unittest.skipUnless(RASTERS_AVAILABLE, "GeoTIFF datasets are not installed.")
    def test_executes_a_real_geospatial_tool_before_summarizing(self) -> None:
        fake_client = FakeGeminiClient()
        with (
            patch.dict(os.environ, {"GEMINI_API_KEY": "test-key"}),
            patch(
                "app.inspection_agent.genai.Client", return_value=fake_client
            ) as factory,
        ):
            result = inspection_agent.run_inspection(
                "Vegetation review", "Review the 2024 vegetation indicators."
            )

        factory.assert_called_once_with(api_key="test-key")
        self.assertEqual(
            fake_client.models.requests[0]["config"]
            .tool_config.function_calling_config.mode,
            types.FunctionCallingConfigMode.ANY,
        )
        self.assertEqual(
            {
                declaration.name
                for declaration in fake_client.models.requests[0][
                    "config"
                ].tools[0].function_declarations
            },
            set(inspection_agent.TOOL_FUNCTIONS),
        )
        self.assertTrue(fake_client.models.tool_result["available"])
        self.assertIsNotNone(
            fake_client.models.tool_result["data"]["mean_ndvi"]
        )
        self.assertEqual(result["tools_used"][0]["name"], "get_vegetation_2024")
        self.assertIn("retrieved raster measurements", result["response"])

    def test_does_not_summarize_when_no_measurements_are_available(self) -> None:
        fake_client = FakeGeminiClient()
        with (
            patch.dict(os.environ, {"GEMINI_API_KEY": "test-key"}),
            patch("app.inspection_agent.genai.Client", return_value=fake_client),
            patch(
                "app.inspection_agent.geospatial.get_vegetation_summary",
                side_effect=geospatial.DatasetUnavailableError("File not found."),
            ),
        ):
            with self.assertRaises(inspection_agent.AgentDataUnavailableError):
                inspection_agent.run_inspection(
                    "Vegetation review", "Review the 2024 vegetation indicators."
                )

        self.assertFalse(fake_client.models.tool_result["available"])


if __name__ == "__main__":
    unittest.main()
