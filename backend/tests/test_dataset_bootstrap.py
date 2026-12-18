import hashlib
import io
import json
import os
import tempfile
import unittest
import zipfile
from email.message import Message
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError

import numpy as np
import rasterio
from rasterio.transform import from_origin

from app import dataset_bootstrap, geospatial


DATASET_BANDS = {
    "sentinel2/VERA_2024_Indices.tif": 3,
    "sentinel2/VERA_2025_Indices.tif": 3,
    "sentinel2/VERA_Vegetation_Change.tif": 1,
    "landcover/VERA_LandCover_2021.tif": 1,
}


class FakeResponse(io.BytesIO):
    def __init__(self, content: bytes, headers: dict[str, str] | None = None):
        super().__init__(content)
        self.status = 200
        self.headers = headers or {}


class DatasetBootstrapTests(unittest.TestCase):
    def _create_archive(self, path: Path, extra_path: str | None = None) -> bytes:
        with tempfile.TemporaryDirectory() as source_dir:
            source_root = Path(source_dir)
            raster_paths = {}
            for relative_path, band_count in DATASET_BANDS.items():
                raster_path = source_root.joinpath(*Path(relative_path).parts)
                raster_path.parent.mkdir(parents=True, exist_ok=True)
                with rasterio.open(
                    raster_path,
                    "w",
                    driver="GTiff",
                    width=2,
                    height=2,
                    count=band_count,
                    dtype="uint8" if "LandCover" in relative_path else "float32",
                    crs="EPSG:4326",
                    transform=from_origin(0, 2, 1, 1),
                ) as dataset:
                    dtype = np.uint8 if "LandCover" in relative_path else np.float32
                    for band_index in range(1, band_count + 1):
                        dataset.write(np.zeros((2, 2), dtype=dtype), band_index)
                raster_paths[relative_path] = raster_path

            with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as archive:
                for relative_path, raster_path in raster_paths.items():
                    archive.write(raster_path, relative_path)
                if extra_path:
                    archive.writestr(extra_path, b"unexpected")
        return path.read_bytes()

    def _environment(self, checksum: str) -> dict[str, str]:
        return {
            "GITHUB_DATA_REPOSITORY": "unrealGuy2/vera-geospatial-data",
            "GITHUB_DATA_RELEASE_TAG": "rasters-v1",
            "GITHUB_DATA_ASSET": "vera-geospatial-data.zip",
            "GITHUB_DATA_SHA256": checksum,
            "GITHUB_DATA_TOKEN": "private-test-token",
        }

    def test_bootstrap_downloads_checks_checksum_and_extracts_four_geotiffs(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_dir:
            root = Path(temporary_dir) / "data"
            archive_path = Path(temporary_dir) / "release.zip"
            archive_bytes = self._create_archive(archive_path)
            checksum = hashlib.sha256(archive_bytes).hexdigest()

            def write_mock_asset(
                _repository: str,
                _asset_id: int,
                _token: str,
                _size: int,
                destination: Path,
            ) -> None:
                destination.write_bytes(archive_bytes)

            with (
                patch.object(geospatial, "DATA_ROOT", root),
                patch.dict(os.environ, self._environment(checksum), clear=False),
                patch.object(
                    dataset_bootstrap,
                    "_find_release_asset",
                    return_value=(17, len(archive_bytes)),
                ) as find_asset,
                patch.object(
                    dataset_bootstrap,
                    "_download_release_asset",
                    side_effect=write_mock_asset,
                ),
            ):
                dataset_bootstrap.bootstrap_datasets()

            find_asset.assert_called_once()
            for relative_path in DATASET_BANDS:
                with self.subTest(dataset=relative_path):
                    self.assertTrue(root.joinpath(*Path(relative_path).parts).is_file())
            dataset_bootstrap._validate_geotiffs(root)

    def test_bootstrap_rejects_a_checksum_mismatch_before_extraction(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_dir:
            root = Path(temporary_dir) / "data"
            archive_path = Path(temporary_dir) / "release.zip"
            archive_bytes = self._create_archive(archive_path)

            def write_mock_asset(
                _repository: str,
                _asset_id: int,
                _token: str,
                _size: int,
                destination: Path,
            ) -> None:
                destination.write_bytes(archive_bytes)

            with (
                patch.object(geospatial, "DATA_ROOT", root),
                patch.dict(os.environ, self._environment("0" * 64), clear=False),
                patch.object(
                    dataset_bootstrap,
                    "_find_release_asset",
                    return_value=(17, len(archive_bytes)),
                ),
                patch.object(
                    dataset_bootstrap,
                    "_download_release_asset",
                    side_effect=write_mock_asset,
                ),
            ):
                with self.assertRaisesRegex(
                    dataset_bootstrap.DatasetBootstrapError, "SHA-256"
                ):
                    dataset_bootstrap.bootstrap_datasets()

            self.assertFalse(root.exists())

    def test_archive_rejects_path_traversal(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_dir:
            archive_path = Path(temporary_dir) / "unsafe.zip"
            with zipfile.ZipFile(archive_path, "w") as archive:
                for relative_path in DATASET_BANDS:
                    archive.writestr(relative_path, b"placeholder")
                archive.writestr("../outside.tif", b"unexpected")

            with self.assertRaisesRegex(
                dataset_bootstrap.DatasetBootstrapError, "unsafe file path"
            ):
                dataset_bootstrap._extract_archive(
                    archive_path, Path(temporary_dir) / "data"
                )
            self.assertFalse((Path(temporary_dir) / "outside.tif").exists())

    def test_release_lookup_sends_token_only_in_authorization_header(self) -> None:
        token = "private-test-token"
        payload = json.dumps(
            {
                "tag_name": "rasters-v1",
                "assets": [
                    {
                        "id": 17,
                        "name": "vera-geospatial-data.zip",
                        "size": 123,
                        "state": "uploaded",
                    }
                ],
            }
        ).encode()

        with patch(
            "app.dataset_bootstrap.urlopen", return_value=FakeResponse(payload)
        ) as mocked_urlopen:
            result = dataset_bootstrap._find_release_asset(
                "unrealGuy2/vera-geospatial-data",
                "rasters-v1",
                "vera-geospatial-data.zip",
                token,
            )

        request = mocked_urlopen.call_args.args[0]
        self.assertEqual(result, (17, 123))
        self.assertEqual(request.get_header("Authorization"), f"Bearer {token}")
        self.assertNotIn(token, request.full_url)

    def test_asset_redirect_does_not_forward_github_authorization(self) -> None:
        headers = Message()
        headers["Location"] = (
            "https://release-assets.githubusercontent.com/download/test?signature=hidden"
        )
        redirect = HTTPError(
            "https://api.github.com/repos/example/data/releases/assets/17",
            302,
            "Found",
            headers,
            io.BytesIO(),
        )
        mock_opener = unittest.mock.Mock()
        mock_opener.open.side_effect = redirect
        content = b"release data"

        with tempfile.TemporaryDirectory() as temporary_dir:
            destination = Path(temporary_dir) / "release.zip"
            with (
                patch(
                    "app.dataset_bootstrap.build_opener",
                    return_value=mock_opener,
                ),
                patch(
                    "app.dataset_bootstrap.urlopen",
                    return_value=FakeResponse(
                        content, {"Content-Length": str(len(content))}
                    ),
                ) as mocked_urlopen,
            ):
                dataset_bootstrap._download_release_asset(
                    "example/data", 17, "private-test-token", len(content), destination
                )

            redirected_request = mocked_urlopen.call_args.args[0]
            self.assertIsNone(redirected_request.get_header("Authorization"))
            self.assertEqual(destination.read_bytes(), content)


if __name__ == "__main__":
    unittest.main()
