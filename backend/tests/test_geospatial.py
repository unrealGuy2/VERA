import math
import unittest
from unittest.mock import patch

from app import geospatial


RASTER_FILES = [definition.path for definition in geospatial.DATASETS.values()]
RASTERS_AVAILABLE = all(path.is_file() for path in RASTER_FILES)


class GeospatialServiceTests(unittest.TestCase):
    def test_missing_dataset_is_reported_without_replacement_data(self) -> None:
        missing_definition = geospatial.RasterDefinition(
            "VERA_2024_Indices.tif",
            geospatial.DATA_ROOT / "missing" / "VERA_2024_Indices.tif",
        )
        with patch.dict(
            geospatial.DATASETS, {"sentinel2_2024": missing_definition}
        ):
            status = geospatial.get_dataset_status()
            self.assertFalse(status["datasets"]["sentinel2_2024"]["available"])
            self.assertEqual(
                status["datasets"]["sentinel2_2024"]["error"], "File not found."
            )
            with self.assertRaises(geospatial.DatasetUnavailableError):
                geospatial.get_vegetation_summary(2024)

    @unittest.skipUnless(RASTERS_AVAILABLE, "GeoTIFF datasets are not installed.")
    def test_status_reads_metadata_and_verified_band_descriptions(self) -> None:
        status = geospatial.get_dataset_status()
        self.assertTrue(status["all_available"])
        self.assertEqual(
            status["datasets"]["sentinel2_2024"]["metadata"]["band_descriptions"],
            ["NDVI", "NDMI", "SAVI"],
        )
        self.assertEqual(
            status["datasets"]["vegetation_change"]["metadata"]["band_descriptions"],
            ["NDVI_CHANGE"],
        )
        self.assertEqual(
            status["datasets"]["landcover_2021"]["metadata"]["crs"], "EPSG:4326"
        )

    @unittest.skipUnless(RASTERS_AVAILABLE, "GeoTIFF datasets are not installed.")
    def test_vegetation_and_change_statistics_use_valid_pixels(self) -> None:
        status = geospatial.get_dataset_status()
        summary_2024 = geospatial.get_vegetation_summary(2024)
        summary_2025 = geospatial.get_vegetation_summary(2025)
        change = geospatial.get_change_summary()

        expected_2024_pixels = status["datasets"]["sentinel2_2024"]["metadata"][
            "bands"
        ][0]["valid_pixel_count"]
        expected_2025_pixels = status["datasets"]["sentinel2_2025"]["metadata"][
            "bands"
        ][0]["valid_pixel_count"]
        self.assertEqual(summary_2024["valid_pixel_count"], expected_2024_pixels)
        self.assertEqual(summary_2025["valid_pixel_count"], expected_2025_pixels)
        self.assertTrue(math.isfinite(summary_2024["mean_ndvi"]))
        self.assertEqual(
            change["decline"]["pixel_count"]
            + change["increase"]["pixel_count"]
            + change["unchanged"]["pixel_count"],
            change["valid_pixel_count"],
        )
        self.assertAlmostEqual(
            change["decline"]["percentage_of_valid_pixels"]
            + change["increase"]["percentage_of_valid_pixels"],
            100.0 - change["unchanged"]["percentage_of_valid_pixels"],
        )
        self.assertIn("does not confirm mining disturbance", change["interpretation_note"])

    @unittest.skipUnless(RASTERS_AVAILABLE, "GeoTIFF datasets are not installed.")
    def test_comparison_and_landcover_area_are_consistent(self) -> None:
        comparison = geospatial.compare_vegetation()
        landcover = geospatial.get_landcover_distribution()

        expected_ndvi_difference = (
            comparison["values_2025"]["mean_ndvi"]
            - comparison["values_2024"]["mean_ndvi"]
        )
        self.assertAlmostEqual(
            comparison["differences"]["NDVI"], expected_ndvi_difference
        )
        self.assertAlmostEqual(
            comparison["absolute_differences"]["NDVI"],
            abs(expected_ndvi_difference),
        )
        self.assertEqual(
            sum(row["pixel_count"] for row in landcover["class_distribution"]),
            landcover["valid_pixel_count"],
        )
        self.assertAlmostEqual(
            sum(row["area_hectares"] for row in landcover["class_distribution"]),
            landcover["total_area_hectares"],
            places=6,
        )
        self.assertAlmostEqual(
            sum(
                row["percentage_of_study_area"]
                for row in landcover["class_distribution"]
            ),
            100.0,
        )


if __name__ == "__main__":
    unittest.main()
