from __future__ import annotations

import hashlib
import json
import os
import re
import stat
import sys
import tempfile
import zipfile
from pathlib import Path, PurePosixPath
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener, urlopen

from dotenv import load_dotenv

from app import geospatial


load_dotenv(Path(__file__).resolve().parents[1] / ".env")

GITHUB_API = "https://api.github.com"
GITHUB_API_VERSION = "2026-03-10"
MAX_ARCHIVE_BYTES = 64 * 1024 * 1024
MAX_UNCOMPRESSED_BYTES = 128 * 1024 * 1024
MAX_FILE_BYTES = 64 * 1024 * 1024
MAX_METADATA_BYTES = 1024 * 1024
REQUEST_TIMEOUT_SECONDS = 30

ARCHIVE_FILES = {
    "sentinel2/VERA_2024_Indices.tif": 3,
    "sentinel2/VERA_2025_Indices.tif": 3,
    "sentinel2/VERA_Vegetation_Change.tif": 1,
    "landcover/VERA_LandCover_2021.tif": 1,
}
ARCHIVE_DIRECTORIES = {"sentinel2", "landcover"}
REPOSITORY_PATTERN = re.compile(r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$")
SHA256_PATTERN = re.compile(r"^[A-Fa-f0-9]{64}$")


class DatasetBootstrapError(Exception):
    pass


class _NoRedirectHandler(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def _configuration() -> dict[str, str]:
    required = (
        "GITHUB_DATA_REPOSITORY",
        "GITHUB_DATA_RELEASE_TAG",
        "GITHUB_DATA_ASSET",
        "GITHUB_DATA_SHA256",
        "GITHUB_DATA_TOKEN",
    )
    values = {name: os.getenv(name, "").strip() for name in required}
    missing = [name for name, value in values.items() if not value]
    if missing:
        raise DatasetBootstrapError(
            "Missing required dataset settings: " + ", ".join(missing)
        )

    repository = values["GITHUB_DATA_REPOSITORY"]
    if not REPOSITORY_PATTERN.fullmatch(repository):
        raise DatasetBootstrapError(
            "GITHUB_DATA_REPOSITORY must use the owner/repository format."
        )
    owner, repo = repository.split("/", maxsplit=1)
    if owner in {".", ".."} or repo in {".", ".."}:
        raise DatasetBootstrapError("GITHUB_DATA_REPOSITORY is invalid.")
    if not SHA256_PATTERN.fullmatch(values["GITHUB_DATA_SHA256"]):
        raise DatasetBootstrapError("GITHUB_DATA_SHA256 must be a SHA-256 hex digest.")
    if len(values["GITHUB_DATA_RELEASE_TAG"]) > 200:
        raise DatasetBootstrapError("GITHUB_DATA_RELEASE_TAG is too long.")
    if not values["GITHUB_DATA_ASSET"] or "/" in values["GITHUB_DATA_ASSET"]:
        raise DatasetBootstrapError("GITHUB_DATA_ASSET must be an asset filename.")

    return values


def _find_release_asset(
    repository: str,
    release_tag: str,
    asset_name: str,
    token: str,
) -> tuple[int, int]:
    owner, repo = repository.split("/", maxsplit=1)
    release_url = (
        f"{GITHUB_API}/repos/{quote(owner, safe='')}/{quote(repo, safe='')}"
        f"/releases/tags/{quote(release_tag, safe='')}"
    )
    request = Request(
        release_url,
        headers={
            "Accept": "application/vnd.github+json",
            "Authorization": f"Bearer {token}",
            "X-GitHub-Api-Version": GITHUB_API_VERSION,
        },
    )

    try:
        with urlopen(request, timeout=REQUEST_TIMEOUT_SECONDS) as response:
            payload = response.read(MAX_METADATA_BYTES + 1)
    except HTTPError as error:
        status = error.code
        error.close()
        raise DatasetBootstrapError(
            f"GitHub release lookup failed with HTTP {status}."
        ) from None
    except (URLError, OSError):
        raise DatasetBootstrapError("Could not reach the GitHub release API.") from None

    if len(payload) > MAX_METADATA_BYTES:
        raise DatasetBootstrapError("GitHub release metadata exceeded the size limit.")
    try:
        release = json.loads(payload)
    except (UnicodeDecodeError, json.JSONDecodeError):
        raise DatasetBootstrapError("GitHub returned invalid release metadata.") from None

    if not isinstance(release, dict) or release.get("tag_name") != release_tag:
        raise DatasetBootstrapError("The requested GitHub release tag was not found.")
    assets = release.get("assets")
    if not isinstance(assets, list):
        raise DatasetBootstrapError("GitHub release metadata has no valid assets list.")

    asset = next(
        (
            candidate
            for candidate in assets
            if isinstance(candidate, dict) and candidate.get("name") == asset_name
        ),
        None,
    )
    if asset is None or asset.get("state") != "uploaded":
        raise DatasetBootstrapError(
            f"Release asset '{asset_name}' is missing or not uploaded."
        )

    asset_id = asset.get("id")
    asset_size = asset.get("size")
    if (
        not isinstance(asset_id, int)
        or isinstance(asset_id, bool)
        or not isinstance(asset_size, int)
        or isinstance(asset_size, bool)
        or asset_size < 1
        or asset_size > MAX_ARCHIVE_BYTES
    ):
        raise DatasetBootstrapError("GitHub release asset metadata is invalid.")
    return asset_id, asset_size


def _open_signed_asset(location: str):
    parsed = urlsplit(location)
    hostname = (parsed.hostname or "").lower()
    if (
        parsed.scheme != "https"
        or parsed.username is not None
        or not (
            hostname == "githubusercontent.com"
            or hostname.endswith(".githubusercontent.com")
        )
    ):
        raise DatasetBootstrapError("GitHub returned an unsafe asset download URL.")

    try:
        return urlopen(
            Request(location, headers={"Accept": "application/octet-stream"}),
            timeout=REQUEST_TIMEOUT_SECONDS,
        )
    except HTTPError as error:
        status = error.code
        error.close()
        raise DatasetBootstrapError(
            f"GitHub asset download failed with HTTP {status}."
        ) from None
    except (URLError, OSError):
        raise DatasetBootstrapError("Could not download the GitHub release asset.") from None


def _download_release_asset(
    repository: str,
    asset_id: int,
    token: str,
    expected_size: int,
    destination: Path,
) -> None:
    owner, repo = repository.split("/", maxsplit=1)
    asset_url = (
        f"{GITHUB_API}/repos/{quote(owner, safe='')}/{quote(repo, safe='')}"
        f"/releases/assets/{asset_id}"
    )
    request = Request(
        asset_url,
        headers={
            "Accept": "application/octet-stream",
            "Authorization": f"Bearer {token}",
            "X-GitHub-Api-Version": GITHUB_API_VERSION,
        },
    )

    try:
        response = build_opener(_NoRedirectHandler()).open(
            request, timeout=REQUEST_TIMEOUT_SECONDS
        )
    except HTTPError as error:
        if error.code != 302:
            status = error.code
            error.close()
            raise DatasetBootstrapError(
                f"GitHub asset download failed with HTTP {status}."
            ) from None
        location = error.headers.get("Location", "")
        error.close()
        response = _open_signed_asset(location)
    except (URLError, OSError):
        raise DatasetBootstrapError("Could not download the GitHub release asset.") from None

    if getattr(response, "status", 200) == 302:
        location = response.headers.get("Location", "")
        response.close()
        response = _open_signed_asset(location)

    try:
        with response:
            if getattr(response, "status", 200) != 200:
                raise DatasetBootstrapError("GitHub returned an invalid asset response.")
            content_length = response.headers.get("Content-Length")
            if content_length is not None:
                try:
                    declared_size = int(content_length)
                except ValueError:
                    raise DatasetBootstrapError(
                        "GitHub returned an invalid asset size."
                    ) from None
                if declared_size != expected_size or declared_size > MAX_ARCHIVE_BYTES:
                    raise DatasetBootstrapError(
                        "GitHub asset size does not match its release metadata."
                    )

            downloaded = 0
            with destination.open("wb") as output:
                while True:
                    chunk = response.read(64 * 1024)
                    if not chunk:
                        break
                    downloaded += len(chunk)
                    if downloaded > MAX_ARCHIVE_BYTES:
                        raise DatasetBootstrapError(
                            "GitHub release asset exceeded the size limit."
                        )
                    output.write(chunk)
    except OSError:
        raise DatasetBootstrapError("Could not save the GitHub release asset.") from None

    if downloaded != expected_size:
        raise DatasetBootstrapError(
            "Downloaded asset size does not match GitHub release metadata."
        )


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    try:
        with path.open("rb") as source:
            for chunk in iter(lambda: source.read(1024 * 1024), b""):
                digest.update(chunk)
    except OSError:
        raise DatasetBootstrapError("Could not read the downloaded dataset ZIP.") from None
    return digest.hexdigest()


def _validate_geotiffs(root: Path) -> None:
    for relative_path, expected_bands in ARCHIVE_FILES.items():
        path = root.joinpath(*PurePosixPath(relative_path).parts)
        if not path.is_file() or path.stat().st_size == 0:
            raise DatasetBootstrapError(f"Required dataset is missing: {relative_path}.")
        try:
            with geospatial.rasterio.open(path) as dataset:
                if dataset.width < 1 or dataset.height < 1:
                    raise DatasetBootstrapError(
                        f"Dataset has invalid raster dimensions: {relative_path}."
                    )
                if dataset.count != expected_bands:
                    raise DatasetBootstrapError(
                        f"Dataset has an unexpected band count: {relative_path}."
                    )
        except (OSError, geospatial.rasterio.errors.RasterioError):
            raise DatasetBootstrapError(
                f"Dataset is not a readable GeoTIFF: {relative_path}."
            ) from None


def _extract_archive(archive_path: Path, destination_root: Path) -> None:
    expected_files = set(ARCHIVE_FILES)
    found_files: dict[str, zipfile.ZipInfo] = {}
    total_uncompressed = 0

    try:
        with zipfile.ZipFile(archive_path) as archive:
            for info in archive.infolist():
                name = info.filename
                if not name or "\\" in name:
                    raise DatasetBootstrapError("ZIP contains an invalid file path.")
                normalized_name = name[:-1] if info.is_dir() else name
                path = PurePosixPath(normalized_name)
                if (
                    path.is_absolute()
                    or not path.parts
                    or any(part in {"", ".", ".."} for part in path.parts)
                ):
                    raise DatasetBootstrapError("ZIP contains an unsafe file path.")
                if stat.S_ISLNK(info.external_attr >> 16):
                    raise DatasetBootstrapError("ZIP contains a symbolic link.")

                if info.is_dir():
                    if normalized_name not in ARCHIVE_DIRECTORIES:
                        raise DatasetBootstrapError("ZIP contains an unexpected directory.")
                    continue
                if normalized_name not in expected_files:
                    raise DatasetBootstrapError("ZIP contains an unexpected file.")
                if normalized_name in found_files or info.flag_bits & 0x1:
                    raise DatasetBootstrapError("ZIP contains duplicate or encrypted files.")
                if info.file_size < 1 or info.file_size > MAX_FILE_BYTES:
                    raise DatasetBootstrapError("ZIP dataset size is invalid.")
                total_uncompressed += info.file_size
                if total_uncompressed > MAX_UNCOMPRESSED_BYTES:
                    raise DatasetBootstrapError("ZIP expands beyond the allowed size.")
                found_files[normalized_name] = info

            if set(found_files) != expected_files:
                raise DatasetBootstrapError("ZIP does not contain all four required datasets.")

            destination_root.parent.mkdir(parents=True, exist_ok=True)
            with tempfile.TemporaryDirectory(
                prefix="vera-datasets-", dir=destination_root.parent
            ) as staging_dir:
                staging_root = Path(staging_dir)
                for relative_path, info in found_files.items():
                    staged_file = staging_root.joinpath(
                        *PurePosixPath(relative_path).parts
                    )
                    staged_file.parent.mkdir(parents=True, exist_ok=True)
                    copied = 0
                    with archive.open(info) as source, staged_file.open("wb") as output:
                        while True:
                            chunk = source.read(64 * 1024)
                            if not chunk:
                                break
                            copied += len(chunk)
                            if copied > info.file_size:
                                raise DatasetBootstrapError(
                                    "ZIP dataset expanded beyond its declared size."
                                )
                            output.write(chunk)
                    if copied != info.file_size:
                        raise DatasetBootstrapError(
                            "ZIP dataset size does not match its directory entry."
                        )

                _validate_geotiffs(staging_root)
                for relative_path in expected_files:
                    source = staging_root.joinpath(
                        *PurePosixPath(relative_path).parts
                    )
                    target = destination_root.joinpath(
                        *PurePosixPath(relative_path).parts
                    )
                    target.parent.mkdir(parents=True, exist_ok=True)
                    os.replace(source, target)
    except DatasetBootstrapError:
        raise
    except (OSError, RuntimeError, zipfile.BadZipFile):
        raise DatasetBootstrapError("Dataset ZIP is invalid or could not be extracted.") from None


def _local_datasets_are_valid() -> bool:
    try:
        _validate_geotiffs(geospatial.DATA_ROOT)
    except DatasetBootstrapError:
        return False
    return True


def bootstrap_datasets() -> None:
    if _local_datasets_are_valid():
        print("All four GeoTIFF datasets are already available.")
        return

    config = _configuration()
    repository = config["GITHUB_DATA_REPOSITORY"]
    asset_id, asset_size = _find_release_asset(
        repository,
        config["GITHUB_DATA_RELEASE_TAG"],
        config["GITHUB_DATA_ASSET"],
        config["GITHUB_DATA_TOKEN"],
    )

    data_root = geospatial.DATA_ROOT
    data_root.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(
        prefix="vera-release-", dir=data_root.parent
    ) as temporary_dir:
        archive_path = Path(temporary_dir) / "datasets.zip"
        _download_release_asset(
            repository,
            asset_id,
            config["GITHUB_DATA_TOKEN"],
            asset_size,
            archive_path,
        )
        if _sha256(archive_path).lower() != config["GITHUB_DATA_SHA256"].lower():
            raise DatasetBootstrapError(
                "Dataset ZIP SHA-256 does not match GITHUB_DATA_SHA256."
            )
        _extract_archive(archive_path, data_root)

    _validate_geotiffs(data_root)
    print("Downloaded and validated all four GeoTIFF datasets.")


def main() -> None:
    try:
        bootstrap_datasets()
    except DatasetBootstrapError as error:
        print(f"Dataset bootstrap failed: {error}", file=sys.stderr)
        raise SystemExit(1) from None


if __name__ == "__main__":
    main()
