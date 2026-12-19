import re
import unittest

from fastapi.testclient import TestClient

from app import geospatial
from app.main import app


RASTERS_AVAILABLE = all(
    definition.path.is_file() for definition in geospatial.DATASETS.values()
)

TOOLS_USED = [
    {
        "name": name,
        "label": label,
        "available": True,
    }
    for name, label in (
        ("get_vegetation_2024", "2024 vegetation statistics"),
        ("get_vegetation_2025", "2025 vegetation statistics"),
        ("compare_vegetation", "2024-2025 vegetation comparison"),
        ("get_landcover", "2021 land-cover statistics"),
        ("get_vegetation_change", "NDVI change statistics"),
    )
]


class InspectionReportTests(unittest.TestCase):
    @unittest.skipUnless(RASTERS_AVAILABLE, "GeoTIFF datasets are not installed.")
    def test_report_endpoint_returns_valid_pdf_with_actual_raster_sections(self) -> None:
        expected = geospatial.compare_vegetation()
        payload = {
            "title": "Du field review",
            "request": "Compare observed vegetation indicators for the study area.",
            "response": "The indicators changed; field verification is recommended.",
            "tools_used": TOOLS_USED,
        }

        with TestClient(app) as client:
            response = client.post("/api/inspections/report", json=payload)

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers["content-type"], "application/pdf")
        self.assertRegex(
            response.headers["content-disposition"],
            r'attachment; filename="KARA_du-field-review_\d{4}-\d{2}-\d{2}\.pdf"',
        )

        pdf = response.content
        self.assertTrue(pdf.startswith(b"%PDF-"))
        self.assertTrue(pdf.rstrip().endswith(b"%%EOF"))
        self.assertIn(b"KARA", pdf)
        self.assertIn(b"AI-POWERED GEOSPATIAL ENVIRONMENTAL RECONNAISSANCE", pdf)
        startxref = re.search(rb"startxref\s+(\d+)\s+%%EOF", pdf)
        self.assertIsNotNone(startxref)
        self.assertTrue(pdf[int(startxref.group(1)) :].startswith(b"xref"))

        for section in (
            b"Executive summary",
            b"Vegetation indicator comparison",
            b"Vegetation change statistics",
            b"Land-cover distribution",
            b"AI-generated interpretation",
            b"Tools used during the inspection",
            b"Methodology",
            b"Data limitations and scientific caveats",
            b"Final observations and recommendations",
            b"ESA WorldCover 2021",
        ):
            self.assertIn(section, pdf)

        actual_ndvi_2024 = f"{expected['values_2024']['mean_ndvi']:.6f}".encode()
        self.assertIn(actual_ndvi_2024, pdf)
        self.assertIn(
            payload["response"].encode(),
            pdf,
        )

    def test_report_endpoint_validates_tool_names(self) -> None:
        payload = {
            "title": "Du field review",
            "request": "Compare observed vegetation indicators for the study area.",
            "response": "Findings are based on raster measurements.",
            "tools_used": [
                {"name": "unknown_tool", "label": "Unknown", "available": True}
            ],
        }

        with TestClient(app) as client:
            response = client.post("/api/inspections/report", json=payload)

        self.assertEqual(response.status_code, 422)


if __name__ == "__main__":
    unittest.main()
