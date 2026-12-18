from contextlib import contextmanager
from dataclasses import dataclass
from math import radians
from pathlib import Path
from typing import Iterator

import numpy as np
import rasterio


DATA_ROOT = Path(__file__).resolve().parents[1] / "data"


@dataclass(frozen=True)
class RasterDefinition:
    file_name: str
    path: Path


DATASETS = {
    "sentinel2_2024": RasterDefinition(
        "VERA_2024_Indices.tif",
        DATA_ROOT / "sentinel2" / "VERA_2024_Indices.tif",
    ),
    "sentinel2_2025": RasterDefinition(
        "VERA_2025_Indices.tif",
        DATA_ROOT / "sentinel2" / "VERA_2025_Indices.tif",
    ),
    "vegetation_change": RasterDefinition(
        "VERA_Vegetation_Change.tif",
        DATA_ROOT / "sentinel2" / "VERA_Vegetation_Change.tif",
    ),
    "landcover_2021": RasterDefinition(
        "VERA_LandCover_2021.tif",
        DATA_ROOT / "landcover" / "VERA_LandCover_2021.tif",
    ),
}

WORLD_COVER_CLASSES = {
    10: "Tree cover",
    20: "Shrubland",
    30: "Grassland",
    40: "Cropland",
    50: "Built-up",
    60: "Bare / sparse vegetation",
    70: "Snow and ice",
    80: "Permanent water bodies",
    90: "Herbaceous wetland",
    95: "Mangroves",
    100: "Moss and lichen",
}


class DatasetUnavailableError(Exception):
    pass


class DatasetFormatError(Exception):
    pass


@contextmanager
def _open_dataset(dataset_id: str) -> Iterator[rasterio.io.DatasetReader]:
    definition = DATASETS[dataset_id]
    if not definition.path.is_file():
        raise DatasetUnavailableError(f"Dataset file not found: {definition.file_name}")

    try:
        with rasterio.open(definition.path) as source:
            yield source
    except (OSError, rasterio.errors.RasterioError) as error:
        raise DatasetUnavailableError(
            f"Unable to read dataset {definition.file_name}: {error}"
        ) from error


def _read_valid_band(source: rasterio.io.DatasetReader, band_index: int) -> np.ma.MaskedArray:
    return np.ma.masked_invalid(source.read(band_index, masked=True))


def _metadata(
    source: rasterio.io.DatasetReader,
    definition: RasterDefinition,
    bands: list[np.ma.MaskedArray] | None = None,
) -> dict:
    if bands is None:
        bands = [
            _read_valid_band(source, band_index)
            for band_index in range(1, source.count + 1)
        ]

    descriptions = list(source.descriptions)
    crs = source.crs
    transform = source.transform
    bounds = source.bounds

    return {
        "file_name": definition.file_name,
        "width": source.width,
        "height": source.height,
        "crs": crs.to_string() if crs else None,
        "resolution": {
            "x": abs(float(source.res[0])),
            "y": abs(float(source.res[1])),
            "units": "degrees" if crs and crs.is_geographic else (
                crs.linear_units if crs else None
            ),
        },
        "bounds": {
            "west": float(bounds.left),
            "south": float(bounds.bottom),
            "east": float(bounds.right),
            "north": float(bounds.top),
        },
        "band_count": source.count,
        "band_descriptions": descriptions,
        "bands": [
            {
                "band": band_index,
                "description": descriptions[band_index - 1],
                "dtype": source.dtypes[band_index - 1],
                "nodata": source.nodatavals[band_index - 1],
                "valid_pixel_count": int(bands[band_index - 1].count()),
            }
            for band_index in range(1, source.count + 1)
        ],
        "transform": list(transform),
        "tags": source.tags(),
    }


def get_dataset_status() -> dict:
    datasets = {}
    for dataset_id, definition in DATASETS.items():
        if not definition.path.is_file():
            datasets[dataset_id] = {
                "file_name": definition.file_name,
                "available": False,
                "error": "File not found.",
                "metadata": None,
            }
            continue

        try:
            with _open_dataset(dataset_id) as source:
                metadata = _metadata(source, definition)
            datasets[dataset_id] = {
                "file_name": definition.file_name,
                "available": True,
                "error": None,
                "metadata": metadata,
            }
        except DatasetUnavailableError as error:
            datasets[dataset_id] = {
                "file_name": definition.file_name,
                "available": False,
                "error": str(error),
                "metadata": None,
            }

    return {
        "all_available": all(dataset["available"] for dataset in datasets.values()),
        "datasets": datasets,
    }


def _index_bands(source: rasterio.io.DatasetReader) -> dict[str, int]:
    described_bands: dict[str, list[int]] = {}
    for band_index, description in enumerate(source.descriptions, start=1):
        if description:
            described_bands.setdefault(description.strip().upper(), []).append(
                band_index
            )

    required = ("NDVI", "NDMI", "SAVI")
    invalid = [
        name
        for name in required
        if len(described_bands.get(name, [])) != 1
    ]
    if invalid:
        raise DatasetFormatError(
            "Expected exactly one band for each of NDVI, NDMI, and SAVI; "
            f"could not identify: {', '.join(invalid)}."
        )
    return {name: described_bands[name][0] for name in required}


def _year_dataset_id(year: int) -> str:
    if year == 2024:
        return "sentinel2_2024"
    if year == 2025:
        return "sentinel2_2025"
    raise ValueError(f"Unsupported vegetation year: {year}")


def get_vegetation_summary(year: int) -> dict:
    dataset_id = _year_dataset_id(year)
    definition = DATASETS[dataset_id]

    with _open_dataset(dataset_id) as source:
        indices = _index_bands(source)
        bands = {
            name: _read_valid_band(source, band_index)
            for name, band_index in indices.items()
        }
        counts = {name: int(values.count()) for name, values in bands.items()}
        common_valid = np.logical_and.reduce(
            [~np.ma.getmaskarray(values) for values in bands.values()]
        )
        metadata_bands = [
            _read_valid_band(source, band_index)
            for band_index in range(1, source.count + 1)
        ]
        metadata = _metadata(source, definition, metadata_bands)

        means = {
            name: float(values.mean()) if counts[name] else None
            for name, values in bands.items()
        }

    return {
        "year": year,
        "mean_ndvi": means["NDVI"],
        "mean_ndmi": means["NDMI"],
        "mean_savi": means["SAVI"],
        "valid_pixel_count": int(np.count_nonzero(common_valid)),
        "valid_pixel_counts_by_indicator": counts,
        "raster_metadata": metadata,
    }


def _change_values() -> tuple[dict, np.ma.MaskedArray]:
    definition = DATASETS["vegetation_change"]
    with _open_dataset("vegetation_change") as source:
        if source.count != 1 or (source.descriptions[0] or "").strip().upper() != "NDVI_CHANGE":
            raise DatasetFormatError(
                "Expected a single vegetation-change band named NDVI_CHANGE."
            )
        values = _read_valid_band(source, 1)
        metadata = _metadata(source, definition, [values])
    return metadata, values


def get_change_summary() -> dict:
    metadata, masked_values = _change_values()
    values = masked_values.compressed()
    valid_count = int(values.size)
    decline_count = int(np.count_nonzero(values < 0))
    increase_count = int(np.count_nonzero(values > 0))
    unchanged_count = valid_count - decline_count - increase_count

    def percentage(count: int) -> float | None:
        return float(count / valid_count * 100) if valid_count else None

    return {
        "mean_ndvi_change": float(values.mean()) if valid_count else None,
        "minimum_ndvi_change": float(values.min()) if valid_count else None,
        "maximum_ndvi_change": float(values.max()) if valid_count else None,
        "valid_pixel_count": valid_count,
        "decline": {
            "pixel_count": decline_count,
            "percentage_of_valid_pixels": percentage(decline_count),
        },
        "increase": {
            "pixel_count": increase_count,
            "percentage_of_valid_pixels": percentage(increase_count),
        },
        "unchanged": {
            "pixel_count": unchanged_count,
            "percentage_of_valid_pixels": percentage(unchanged_count),
        },
        "interpretation_note": (
            "NDVI decline describes an index change only and does not confirm "
            "mining disturbance."
        ),
        "raster_metadata": metadata,
    }


def compare_vegetation() -> dict:
    values_2024 = get_vegetation_summary(2024)
    values_2025 = get_vegetation_summary(2025)
    change = get_change_summary()

    absolute_differences = {}
    differences = {}
    percentage_differences = {}
    for indicator, field in (
        ("NDVI", "mean_ndvi"),
        ("NDMI", "mean_ndmi"),
        ("SAVI", "mean_savi"),
    ):
        baseline = values_2024[field]
        current = values_2025[field]
        if baseline is None or current is None:
            differences[indicator] = None
            absolute_differences[indicator] = None
            percentage_differences[indicator] = None
            continue

        difference = current - baseline
        differences[indicator] = difference
        absolute_differences[indicator] = abs(difference)
        percentage_differences[indicator] = (
            difference / abs(baseline) * 100 if baseline != 0 else None
        )

    return {
        "values_2024": values_2024,
        "values_2025": values_2025,
        "differences": differences,
        "absolute_differences": absolute_differences,
        "percentage_differences": percentage_differences,
        "mean_ndvi_change": change["mean_ndvi_change"],
    }


def _pixel_area_hectares_by_row(source: rasterio.io.DatasetReader) -> np.ndarray:
    crs = source.crs
    if crs is None:
        raise DatasetFormatError("Land-cover raster has no CRS; pixel area is unknown.")

    transform = source.transform
    if crs.is_geographic:
        if transform.b != 0 or transform.d != 0:
            raise DatasetFormatError(
                "Rotated geographic rasters are not supported for area calculation."
            )
        rows = np.arange(source.height, dtype=np.float64)
        north = np.radians(transform.f + rows * transform.e)
        south = np.radians(transform.f + (rows + 1) * transform.e)
        earth_radius_m = 6_371_008.8
        pixel_area_m2 = (
            earth_radius_m**2
            * radians(abs(transform.a))
            * np.abs(np.sin(north) - np.sin(south))
        )
        return pixel_area_m2 / 10_000

    if crs.is_projected:
        unit_to_meters = crs.linear_units_factor[1]
        pixel_area_m2 = abs(
            transform.a * transform.e - transform.b * transform.d
        ) * unit_to_meters**2
        return np.full(source.height, pixel_area_m2 / 10_000, dtype=np.float64)

    raise DatasetFormatError(
        f"Unsupported CRS for area calculation: {crs.to_string()}."
    )


def get_landcover_distribution() -> dict:
    dataset_id = "landcover_2021"
    definition = DATASETS[dataset_id]
    with _open_dataset(dataset_id) as source:
        if source.count != 1:
            raise DatasetFormatError(
                "Expected a single-band ESA WorldCover land-cover raster."
            )
        masked_values = _read_valid_band(source, 1)
        values = np.ma.getdata(masked_values)
        valid = ~np.ma.getmaskarray(masked_values)
        valid_values = values[valid]
        if valid_values.size and not np.equal(
            valid_values, np.floor(valid_values)
        ).all():
            raise DatasetFormatError("Land-cover class values must be integers.")

        row_areas = _pixel_area_hectares_by_row(source)
        metadata = _metadata(source, definition, [masked_values])

        class_codes, pixel_counts = np.unique(
            valid_values.astype(np.int64), return_counts=True
        )
        valid_pixel_count = int(valid_values.size)
        valid_pixels_by_row = np.count_nonzero(valid, axis=1)
        total_area_hectares = float(np.sum(row_areas * valid_pixels_by_row))
        classes = []

        for class_code, pixel_count in zip(class_codes, pixel_counts):
            class_code = int(class_code)
            class_mask = valid & (values == class_code)
            class_pixels_by_row = np.count_nonzero(class_mask, axis=1)
            area_hectares = float(np.sum(row_areas * class_pixels_by_row))
            classes.append(
                {
                    "class_code": class_code,
                    "class_name": WORLD_COVER_CLASSES.get(
                        class_code, f"Unknown class ({class_code})"
                    ),
                    "pixel_count": int(pixel_count),
                    "pixel_percentage": (
                        float(pixel_count / valid_pixel_count * 100)
                        if valid_pixel_count
                        else None
                    ),
                    "area_hectares": area_hectares,
                    "percentage_of_study_area": (
                        float(area_hectares / total_area_hectares * 100)
                        if total_area_hectares
                        else None
                    ),
                }
            )

    return {
        "year": 2021,
        "valid_pixel_count": valid_pixel_count,
        "total_area_hectares": total_area_hectares,
        "class_distribution": classes,
        "raster_metadata": metadata,
    }
