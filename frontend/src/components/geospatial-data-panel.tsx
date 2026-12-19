"use client";

import { useEffect, useState } from "react";

export interface RasterBounds {
  west: number;
  south: number;
  east: number;
  north: number;
}

interface RasterMetadata {
  width: number;
  height: number;
  crs: string | null;
  resolution: { x: number; y: number; units: string | null };
  bounds: RasterBounds;
  band_count: number;
  band_descriptions: (string | null)[];
}

type DatasetId =
  | "sentinel2_2024"
  | "sentinel2_2025"
  | "vegetation_change"
  | "landcover_2021";

interface DatasetStatus {
  file_name: string;
  available: boolean;
  error: string | null;
  metadata: RasterMetadata | null;
}

interface StatusResponse {
  all_available: boolean;
  datasets: Record<DatasetId, DatasetStatus>;
}

interface VegetationSummary {
  year: number;
  mean_ndvi: number | null;
  mean_ndmi: number | null;
  mean_savi: number | null;
  valid_pixel_count: number;
  raster_metadata: RasterMetadata;
}

interface ComparisonResponse {
  differences: Record<string, number | null>;
  absolute_differences: Record<string, number | null>;
  percentage_differences: Record<string, number | null>;
  mean_ndvi_change: number | null;
}

interface ChangeResponse {
  mean_ndvi_change: number | null;
  minimum_ndvi_change: number | null;
  maximum_ndvi_change: number | null;
  valid_pixel_count: number;
  decline: ChangeClass;
  increase: ChangeClass;
  interpretation_note: string;
}

interface ChangeClass {
  pixel_count: number;
  percentage_of_valid_pixels: number | null;
}

interface LandcoverClass {
  class_code: number;
  class_name: string;
  pixel_count: number;
  area_hectares: number;
  percentage_of_study_area: number | null;
}

interface LandcoverResponse {
  valid_pixel_count: number;
  total_area_hectares: number;
  class_distribution: LandcoverClass[];
}

interface Resource<T> {
  data: T | null;
  error: string | null;
}

interface Resources {
  status: Resource<StatusResponse>;
  vegetation2024: Resource<VegetationSummary>;
  vegetation2025: Resource<VegetationSummary>;
  comparison: Resource<ComparisonResponse>;
  change: Resource<ChangeResponse>;
  landcover: Resource<LandcoverResponse>;
}

const datasetLabels: { id: DatasetId; label: string }[] = [
  { id: "sentinel2_2024", label: "Sentinel-2 · 2024" },
  { id: "sentinel2_2025", label: "Sentinel-2 · 2025" },
  { id: "vegetation_change", label: "Vegetation change" },
  { id: "landcover_2021", label: "ESA WorldCover · 2021" },
];

const initialResources: Resources = {
  status: { data: null, error: null },
  vegetation2024: { data: null, error: null },
  vegetation2025: { data: null, error: null },
  comparison: { data: null, error: null },
  change: { data: null, error: null },
  landcover: { data: null, error: null },
};

async function fetchResource<T>(
  path: string,
  signal: AbortSignal,
): Promise<Resource<T>> {
  try {
    const response = await fetch(path, { cache: "no-store", signal });
    const payload: unknown = await response.json();

    if (!response.ok) {
      const detail =
        typeof payload === "object" &&
        payload !== null &&
        "detail" in payload &&
        typeof payload.detail === "string"
          ? payload.detail
          : `Request failed with status ${response.status}.`;
      return { data: null, error: detail };
    }

    return { data: payload as T, error: null };
  } catch (error) {
    if (signal.aborted) return { data: null, error: null };
    return {
      data: null,
      error:
        error instanceof Error
          ? error.message
          : "The geospatial service could not be reached.",
    };
  }
}

function findRasterBounds(status: StatusResponse | null): RasterBounds | null {
  if (!status) return null;

  for (const id of [
    "sentinel2_2024",
    "sentinel2_2025",
    "vegetation_change",
    "landcover_2021",
  ] as const) {
    const dataset = status.datasets[id];
    if (dataset?.available && dataset.metadata?.bounds) {
      return dataset.metadata.bounds;
    }
  }

  return null;
}

function formatNumber(value: number | null | undefined, digits = 4): string {
  return typeof value === "number" && Number.isFinite(value)
    ? value.toFixed(digits)
    : "—";
}

function formatCount(value: number | null | undefined): string {
  return typeof value === "number" && Number.isFinite(value)
    ? new Intl.NumberFormat("en-US").format(value)
    : "—";
}

function formatSigned(value: number | null | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  return `${value > 0 ? "+" : ""}${value.toFixed(4)}`;
}

function formatPercent(value: number | null | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  return `${value.toFixed(1)}%`;
}

function formatSignedPercent(value: number | null | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  return `${value > 0 ? "+" : ""}${value.toFixed(1)}%`;
}

function ndviPosition(value: number | null | undefined): string | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return `${((Math.min(1, Math.max(-1, value)) + 1) / 2) * 100}%`;
}

function metadataSummary(metadata: RasterMetadata): string {
  const bandNames = metadata.band_descriptions.filter(Boolean).join(", ");
  return `${metadata.width} × ${metadata.height} · ${metadata.crs ?? "CRS unavailable"} · ${bandNames || `${metadata.band_count} band(s)`}`;
}

export function GeospatialDataPanel({
  onRasterBoundsChange,
}: {
  onRasterBoundsChange: (bounds: RasterBounds | null) => void;
}) {
  const [resources, setResources] = useState(initialResources);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const controller = new AbortController();

    async function loadData() {
      setLoading(true);
      const [
        status,
        vegetation2024,
        vegetation2025,
        comparison,
        change,
        landcover,
      ] = await Promise.all([
        fetchResource<StatusResponse>("/api/geospatial/status", controller.signal),
        fetchResource<VegetationSummary>(
          "/api/geospatial/vegetation/2024",
          controller.signal,
        ),
        fetchResource<VegetationSummary>(
          "/api/geospatial/vegetation/2025",
          controller.signal,
        ),
        fetchResource<ComparisonResponse>(
          "/api/geospatial/vegetation/compare",
          controller.signal,
        ),
        fetchResource<ChangeResponse>(
          "/api/geospatial/change",
          controller.signal,
        ),
        fetchResource<LandcoverResponse>(
          "/api/geospatial/landcover",
          controller.signal,
        ),
      ]);

      if (controller.signal.aborted) return;

      setResources({
        status,
        vegetation2024,
        vegetation2025,
        comparison,
        change,
        landcover,
      });
      onRasterBoundsChange(findRasterBounds(status.data));
      setLoading(false);
    }

    void loadData();
    return () => controller.abort();
  }, [onRasterBoundsChange]);

  const statusData = resources.status.data;
  const availableCount = statusData
    ? Object.values(statusData.datasets).filter((dataset) => dataset.available)
        .length
    : null;

  const indicators = [
    { name: "NDVI", field: "mean_ndvi" as const },
    { name: "NDMI", field: "mean_ndmi" as const },
    { name: "SAVI", field: "mean_savi" as const },
  ];

  return (
    <section
      aria-labelledby="raster-analysis-title"
      className="panel geospatial-data-panel"
      id="analysis"
    >
      <div className="panel-header">
        <div className="panel-title-wrap">
          <h2 className="panel-title" id="raster-analysis-title">
            Raster analysis
          </h2>
          <div className="panel-subtitle">
            File-backed statistics · calculated from the supplied GeoTIFFs
          </div>
        </div>
        <div
          aria-live="polite"
          className={`api-status${loading ? " is-loading" : availableCount === 4 ? " is-ready" : ""}`}
        >
          <span />
          {loading
            ? "Reading datasets"
            : availableCount === null
              ? "Data service unavailable"
              : `${availableCount} of 4 datasets available`}
        </div>
      </div>

      <div className="geospatial-data-content">
        <div aria-label="Dataset availability" className="dataset-status-grid">
          {datasetLabels.map(({ id, label }) => {
            const dataset = statusData?.datasets[id];
            const state = dataset
              ? dataset.available
                ? "Available"
                : "Missing"
              : loading
                ? "Checking"
                : "Unavailable";

            return (
              <article
                className={`dataset-status-card${dataset?.available ? " is-available" : ""}`}
                key={id}
              >
                <div className="dataset-status-heading">
                  <strong>{label}</strong>
                  <span
                    className={`dataset-state${dataset?.available ? " is-available" : ""}`}
                  >
                    {state}
                  </span>
                </div>
                <div className="dataset-file">
                  {dataset?.file_name ?? "Waiting for backend status"}
                </div>
                {dataset?.metadata ? (
                  <div className="dataset-metadata">
                    {metadataSummary(dataset.metadata)}
                  </div>
                ) : dataset?.error ? (
                  <div className="dataset-metadata is-error">{dataset.error}</div>
                ) : resources.status.error && !loading ? (
                  <div className="dataset-metadata is-error">
                    {resources.status.error}
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>

        <div className="raster-analysis-grid">
          <section aria-labelledby="indicator-means-title" className="analysis-block">
            <div className="analysis-block-heading">
              <h3 id="indicator-means-title">Vegetation index means</h3>
              <span>2025 − 2024</span>
            </div>
            <div className="analysis-table-wrap">
              <table className="analysis-table">
                <thead>
                  <tr>
                    <th scope="col">Index</th>
                    <th scope="col">2024 mean</th>
                    <th scope="col">2025 mean</th>
                    <th scope="col">Difference</th>
                  </tr>
                </thead>
                <tbody>
                  {indicators.map(({ name, field }) => (
                    <tr key={name}>
                      <th scope="row">{name}</th>
                      <td>
                        {formatNumber(resources.vegetation2024.data?.[field])}
                      </td>
                      <td>
                        {formatNumber(resources.vegetation2025.data?.[field])}
                      </td>
                      <td>
                        {formatSigned(resources.comparison.data?.differences[name])}
                        <span className="table-subvalue">
                          {formatSignedPercent(
                            resources.comparison.data?.percentage_differences[name],
                          )}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <th scope="row">Valid pixels</th>
                    <td>
                      {formatCount(
                        resources.vegetation2024.data?.valid_pixel_count,
                      )}
                    </td>
                    <td>
                      {formatCount(
                        resources.vegetation2025.data?.valid_pixel_count,
                      )}
                    </td>
                    <td>—</td>
                  </tr>
                </tfoot>
              </table>
            </div>
            {(resources.vegetation2024.error ||
              resources.vegetation2025.error ||
              resources.comparison.error) && (
              <p className="data-error" role="status">
                {[
                  resources.vegetation2024.error &&
                    `2024: ${resources.vegetation2024.error}`,
                  resources.vegetation2025.error &&
                    `2025: ${resources.vegetation2025.error}`,
                  resources.comparison.error &&
                    `Comparison: ${resources.comparison.error}`,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            )}
          </section>

          <section aria-labelledby="change-summary-title" className="analysis-block">
            <div className="analysis-block-heading">
              <h3 id="change-summary-title">NDVI change raster</h3>
              <span>Dedicated change product</span>
            </div>
            <div className="change-metrics">
              <div className="change-metric change-metric-primary">
                <span>Mean change</span>
                <strong>
                  {formatSigned(resources.change.data?.mean_ndvi_change)}
                </strong>
              </div>
              <div className="change-metric">
                <span>Valid pixels</span>
                <strong>
                  {formatCount(resources.change.data?.valid_pixel_count)}
                </strong>
              </div>
              <div className="change-metric">
                <span>Decline</span>
                <strong>
                  {resources.change.data
                    ? `${formatCount(resources.change.data.decline.pixel_count)} · ${formatPercent(resources.change.data.decline.percentage_of_valid_pixels)}`
                    : "—"}
                </strong>
              </div>
              <div className="change-metric">
                <span>Increase</span>
                <strong>
                  {resources.change.data
                    ? `${formatCount(resources.change.data.increase.pixel_count)} · ${formatPercent(resources.change.data.increase.percentage_of_valid_pixels)}`
                    : "—"}
                </strong>
              </div>
            </div>
            {resources.change.data && (
              <p className="change-range">
                Range {formatSigned(resources.change.data.minimum_ndvi_change)}{" "}
                to {formatSigned(resources.change.data.maximum_ndvi_change)}
              </p>
            )}
            {resources.change.error && (
              <p className="data-error" role="status">
                {resources.change.error}
              </p>
            )}
            <p className="analysis-caution">
              {resources.change.data?.interpretation_note ??
                "NDVI change is an index difference, not confirmation of a specific cause."}
            </p>
          </section>
        </div>

        <figure
          aria-labelledby="ndvi-profile-title"
          className="analysis-block ndvi-comparison"
        >
          <figcaption className="analysis-block-heading">
            <h3 id="ndvi-profile-title">Mean NDVI · measured values</h3>
            <span>Normalized scale · −1 to +1</span>
          </figcaption>
          <div className="ndvi-plot">
            {[
              {
                year: "2024",
                value: resources.vegetation2024.data?.mean_ndvi,
              },
              {
                year: "2025",
                value: resources.vegetation2025.data?.mean_ndvi,
              },
            ].map(({ year, value }) => {
              const position = ndviPosition(value);

              return (
                <div className="ndvi-plot-row" key={year}>
                  <span>{year}</span>
                  <div
                    aria-hidden="true"
                    className="ndvi-track"
                  >
                    <span className="ndvi-zero-line" />
                    {position && (
                      <span
                        className="ndvi-marker"
                        style={{ left: position }}
                      />
                    )}
                  </div>
                  <strong>{formatNumber(value)}</strong>
                </div>
              );
            })}
            <div aria-hidden="true" className="ndvi-axis">
              <span>−1</span>
              <span>0</span>
              <span>+1</span>
            </div>
          </div>
          <p className="ndvi-caption">
            Markers reflect the mean values returned by the raster analysis;
            unavailable measurements are left unplotted.
          </p>
        </figure>

        <section aria-labelledby="landcover-title" className="analysis-block landcover-block">
          <div className="analysis-block-heading">
            <h3 id="landcover-title">Land-cover distribution · 2021</h3>
            <span>
              {resources.landcover.data
                ? `${formatNumber(resources.landcover.data.total_area_hectares, 1)} ha valid area`
                : "ESA WorldCover classes"}
            </span>
          </div>
          {resources.landcover.data ? (
            <div className="landcover-list">
              {resources.landcover.data.class_distribution.map((landcoverClass) => (
                <div
                  className="landcover-row"
                  key={landcoverClass.class_code}
                >
                  <div className="landcover-class-name">
                    <span>{landcoverClass.class_name}</span>
                    <small>{landcoverClass.class_code}</small>
                  </div>
                  <div
                    aria-label={`${formatPercent(landcoverClass.percentage_of_study_area)} of study area`}
                    className="landcover-bar-track"
                  >
                    <span
                      className="landcover-bar-fill"
                      style={{
                        width: `${Math.min(
                          100,
                          Math.max(
                            0,
                            landcoverClass.percentage_of_study_area ?? 0,
                          ),
                        )}%`,
                      }}
                    />
                  </div>
                  <span className="landcover-pixels">
                    {formatCount(landcoverClass.pixel_count)} px
                  </span>
                  <span className="landcover-area">
                    {formatNumber(landcoverClass.area_hectares, 1)} ha
                  </span>
                  <strong className="landcover-percent">
                    {formatPercent(landcoverClass.percentage_of_study_area)}
                  </strong>
                </div>
              ))}
            </div>
          ) : (
            <div className="data-empty-state">
              {resources.landcover.error
                ? `Land-cover data unavailable: ${resources.landcover.error}`
                : loading
                  ? "Calculating land-cover distribution..."
                  : "Land-cover data unavailable."}
            </div>
          )}
        </section>
      </div>
    </section>
  );
}
