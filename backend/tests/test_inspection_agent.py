import os
import unittest
from types import SimpleNamespace
from unittest.mock import call, patch

import httpx
from openai import APIStatusError

from app import geospatial, inspection_agent


RASTERS_AVAILABLE = all(
    definition.path.is_file() for definition in geospatial.DATASETS.values()
)


def make_status_error(status_code: int) -> APIStatusError:
    response = httpx.Response(
        status_code,
        headers={},
        request=httpx.Request(
            "POST", "https://api.deepseek.com/chat/completions"
        ),
    )
    return APIStatusError(
        f"HTTP {status_code}",
        response=response,
        body={"error": {"message": "Test provider error"}},
    )


class FakeCompletions:
    def __init__(self) -> None:
        self.requests = []
        self.tool_result = None

    def create(self, **kwargs):
        self.requests.append(kwargs)
        if len(self.requests) == 1:
            message = SimpleNamespace(
                content=None,
                tool_calls=[
                    SimpleNamespace(
                        id="call_vegetation",
                        function=SimpleNamespace(
                            name="get_vegetation_2024",
                            arguments="{}",
                        ),
                    )
                ],
            )
        else:
            tool_message = next(
                message for message in kwargs["messages"] if message["role"] == "tool"
            )
            self.tool_result = tool_message["content"]
            message = SimpleNamespace(
                content="The response uses the retrieved raster measurements.",
                tool_calls=None,
            )

        return SimpleNamespace(choices=[SimpleNamespace(message=message)])


class FakeDeepSeekClient:
    def __init__(self) -> None:
        self.chat = SimpleNamespace(completions=FakeCompletions())

    def __enter__(self):
        return self

    def __exit__(self, *_args) -> None:
        return None


class InspectionAgentTests(unittest.TestCase):
    def test_requires_deepseek_api_key(self) -> None:
        with patch.dict(os.environ, {"DEEPSEEK_API_KEY": ""}):
            with self.assertRaises(inspection_agent.AgentConfigurationError):
                inspection_agent.run_inspection(
                    "Vegetation review", "Review the observed vegetation changes."
                )

    @unittest.skipUnless(RASTERS_AVAILABLE, "GeoTIFF datasets are not installed.")
    def test_executes_a_real_geospatial_tool_before_summarizing(self) -> None:
        fake_client = FakeDeepSeekClient()
        with (
            patch.dict(os.environ, {"DEEPSEEK_API_KEY": "test-key"}),
            patch(
                "app.inspection_agent.OpenAI", return_value=fake_client
            ) as factory,
        ):
            result = inspection_agent.run_inspection(
                "Vegetation review", "Review the 2024 vegetation indicators."
            )

        factory.assert_called_once_with(
            api_key="test-key",
            base_url=inspection_agent.BASE_URL,
            max_retries=0,
        )
        first_request = fake_client.chat.completions.requests[0]
        self.assertEqual(first_request["tool_choice"], "required")
        self.assertEqual(first_request["model"], inspection_agent.MODEL)
        self.assertEqual(first_request["max_tokens"], 1400)
        self.assertEqual(
            first_request["extra_body"], {"thinking": {"type": "disabled"}}
        )
        self.assertEqual(
            {
                tool["function"]["name"] for tool in first_request["tools"]
            },
            set(inspection_agent.TOOL_FUNCTIONS),
        )
        self.assertIn('"available": true', fake_client.chat.completions.tool_result)
        self.assertIn('"mean_ndvi"', fake_client.chat.completions.tool_result)
        self.assertEqual(result["tools_used"][0]["name"], "get_vegetation_2024")
        self.assertIn("retrieved raster measurements", result["response"])

    def test_does_not_summarize_when_no_measurements_are_available(self) -> None:
        fake_client = FakeDeepSeekClient()
        with (
            patch.dict(os.environ, {"DEEPSEEK_API_KEY": "test-key"}),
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

        self.assertIn('"available": false', fake_client.chat.completions.tool_result)

    def test_retries_transient_503_with_exponential_jitter(self) -> None:
        fake_client = FakeDeepSeekClient()
        successful_response = object()
        unavailable = make_status_error(503)
        with (
            patch.object(
                fake_client.chat.completions,
                "create",
                side_effect=[unavailable, unavailable, successful_response],
            ) as create,
            patch("app.inspection_agent.time.sleep") as sleep,
            patch(
                "app.inspection_agent.random.uniform",
                side_effect=[0.25, 0.75],
            ) as jitter,
        ):
            result = inspection_agent._create_completion_with_retry(
                fake_client, model="test-model"
            )

        self.assertIs(result, successful_response)
        self.assertEqual(create.call_count, 3)
        self.assertEqual(
            jitter.call_args_list,
            [call(0.0, 1.0), call(0.0, 2.0)],
        )
        self.assertEqual(sleep.call_args_list, [call(0.25), call(0.75)])

    def test_stops_after_three_retries_for_persistent_503(self) -> None:
        fake_client = FakeDeepSeekClient()
        unavailable = make_status_error(503)
        with (
            patch.object(
                fake_client.chat.completions, "create", side_effect=unavailable
            ) as create,
            patch("app.inspection_agent.time.sleep"),
            patch("app.inspection_agent.random.uniform", return_value=0.1),
        ):
            with self.assertRaises(APIStatusError):
                inspection_agent._create_completion_with_retry(
                    fake_client, model="test-model"
                )

        self.assertEqual(create.call_count, 4)

    def test_does_not_retry_non_503_provider_errors(self) -> None:
        fake_client = FakeDeepSeekClient()
        invalid_request = make_status_error(400)
        with (
            patch.object(
                fake_client.chat.completions, "create", side_effect=invalid_request
            ) as create,
            patch("app.inspection_agent.time.sleep") as sleep,
        ):
            with self.assertRaises(APIStatusError):
                inspection_agent._create_completion_with_retry(
                    fake_client, model="test-model"
                )

        create.assert_called_once()
        sleep.assert_not_called()


if __name__ == "__main__":
    unittest.main()
