import json
import os
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from app import geospatial, inspection_agent


RASTERS_AVAILABLE = all(
    definition.path.is_file() for definition in geospatial.DATASETS.values()
)


class FakeCompletions:
    def __init__(self) -> None:
        self.requests = []
        self.tool_result = None

    def create(self, **kwargs):
        self.requests.append(kwargs)
        if len(self.requests) == 1:
            tool_call = SimpleNamespace(
                id="call_2024",
                function=SimpleNamespace(
                    name="get_vegetation_2024",
                    arguments="{}",
                ),
            )
            message = SimpleNamespace(tool_calls=[tool_call], content=None)
        else:
            tool_message = next(
                item for item in kwargs["messages"] if item.get("role") == "tool"
            )
            self.tool_result = json.loads(tool_message["content"])
            message = SimpleNamespace(
                tool_calls=None,
                content="The response uses the retrieved raster measurements.",
            )

        return SimpleNamespace(choices=[SimpleNamespace(message=message)])


class FakeOpenAI:
    def __init__(self) -> None:
        self.chat = SimpleNamespace(completions=FakeCompletions())

    def __enter__(self):
        return self

    def __exit__(self, *_args) -> None:
        return None


class InspectionAgentTests(unittest.TestCase):
    def test_requires_provider_key(self) -> None:
        with patch.dict(os.environ, {"OPENAI_API_KEY": ""}):
            with self.assertRaises(inspection_agent.AgentConfigurationError):
                inspection_agent.run_inspection(
                    "Vegetation review", "Review the observed vegetation changes."
                )

    @unittest.skipUnless(RASTERS_AVAILABLE, "GeoTIFF datasets are not installed.")
    def test_executes_a_real_geospatial_tool_before_summarizing(self) -> None:
        fake_client = FakeOpenAI()
        with (
            patch.dict(os.environ, {"OPENAI_API_KEY": "test-key"}),
            patch("app.inspection_agent.OpenAI", return_value=fake_client) as factory,
        ):
            result = inspection_agent.run_inspection(
                "Vegetation review", "Review the 2024 vegetation indicators."
            )

        factory.assert_called_once_with(api_key="test-key")
        self.assertEqual(
            fake_client.chat.completions.requests[0]["tool_choice"], "required"
        )
        self.assertEqual(
            {
                tool["function"]["name"]
                for tool in fake_client.chat.completions.requests[0]["tools"]
            },
            set(inspection_agent.TOOL_FUNCTIONS),
        )
        self.assertTrue(fake_client.chat.completions.tool_result["available"])
        self.assertIsNotNone(
            fake_client.chat.completions.tool_result["data"]["mean_ndvi"]
        )
        self.assertEqual(
            result["tools_used"][0]["name"], "get_vegetation_2024"
        )
        self.assertIn("retrieved raster measurements", result["response"])

    def test_does_not_summarize_when_no_measurements_are_available(self) -> None:
        fake_client = FakeOpenAI()
        with (
            patch.dict(os.environ, {"OPENAI_API_KEY": "test-key"}),
            patch("app.inspection_agent.OpenAI", return_value=fake_client),
            patch(
                "app.inspection_agent.geospatial.get_vegetation_summary",
                side_effect=geospatial.DatasetUnavailableError("File not found."),
            ),
        ):
            with self.assertRaises(inspection_agent.AgentDataUnavailableError):
                inspection_agent.run_inspection(
                    "Vegetation review", "Review the 2024 vegetation indicators."
                )

        self.assertFalse(fake_client.chat.completions.tool_result["available"])


if __name__ == "__main__":
    unittest.main()
