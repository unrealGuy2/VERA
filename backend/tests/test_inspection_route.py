import unittest
from unittest.mock import call, patch

from fastapi.testclient import TestClient

from app.main import app


class InspectionRouteTests(unittest.TestCase):
    def test_post_accepts_both_slash_forms_without_redirecting(self) -> None:
        payload = {
            "title": "Du field review",
            "request": "Compare vegetation indicators for the study area.",
        }
        result = {"response": "Inspection complete.", "tools_used": []}

        with (
            TestClient(app, follow_redirects=False) as client,
            patch(
                "app.routes.inspections.inspection_agent.run_inspection",
                return_value=result,
            ) as run_inspection,
        ):
            responses = [
                client.post(path, json=payload)
                for path in ("/api/inspections", "/api/inspections/")
            ]

        for response in responses:
            with self.subTest(path=response.request.url.path):
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.json(), result)
                self.assertNotIn("location", response.headers)

        self.assertEqual(
            run_inspection.call_args_list,
            [
                call(payload["title"], payload["request"]),
                call(payload["title"], payload["request"]),
            ],
        )


if __name__ == "__main__":
    unittest.main()
