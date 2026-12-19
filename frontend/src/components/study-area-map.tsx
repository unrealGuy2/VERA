"use client";

import mapboxgl, {
  type GeoJSONSource,
  type Map as MapboxMap,
} from "mapbox-gl";
import { useEffect, useRef, useState } from "react";
import type { RasterBounds } from "./geospatial-data-panel";

const mapboxToken = process.env.NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN?.trim();
const fallbackCenter: [number, number] = [8.866686, 9.766663];

function getFootprintData(bounds: RasterBounds | null) {
  const extent = bounds ?? {
    west: fallbackCenter[0] - 0.02,
    south: fallbackCenter[1] - 0.02,
    east: fallbackCenter[0] + 0.02,
    north: fallbackCenter[1] + 0.02,
  };
  const center: [number, number] = [
    (extent.west + extent.east) / 2,
    (extent.south + extent.north) / 2,
  ];

  return {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: { name: "Raster data footprint" },
        geometry: {
          type: "Polygon",
          coordinates: [
            [
              [extent.west, extent.south],
              [extent.east, extent.south],
              [extent.east, extent.north],
              [extent.west, extent.north],
              [extent.west, extent.south],
            ],
          ],
        },
      },
      {
        type: "Feature",
        properties: { name: "Raster extent center" },
        geometry: {
          type: "Point",
          coordinates: center,
        },
      },
    ],
  } as const;
}

function formatCoordinates(bounds: RasterBounds | null): string {
  const longitude = bounds
    ? (bounds.west + bounds.east) / 2
    : fallbackCenter[0];
  const latitude = bounds ? (bounds.south + bounds.north) / 2 : fallbackCenter[1];
  return `${Math.abs(latitude).toFixed(4)}° ${latitude >= 0 ? "N" : "S"} · ${Math.abs(longitude).toFixed(4)}° ${longitude >= 0 ? "E" : "W"}`;
}

const layers = [
  {
    id: "satellite",
    name: "Satellite imagery",
    detail: "Mapbox basemap",
  },
  {
    id: "ndvi",
    name: "NDVI",
    detail: "Raster overlay not configured",
  },
  {
    id: "change",
    name: "Vegetation change",
    detail: "Raster overlay not configured",
  },
  {
    id: "land-cover",
    name: "Land cover",
    detail: "Raster overlay not configured",
  },
] as const;

function LayerIcon() {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.6"
      viewBox="0 0 24 24"
    >
      <path d="m12 3 9 5-9 5-9-5 9-5zm-9 9 9 5 9-5M3 16l9 5 9-5" />
    </svg>
  );
}

function ZoomIcon({ direction }: { direction: "in" | "out" }) {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeWidth="1.7"
      viewBox="0 0 24 24"
    >
      <path d="M5 12h14" />
      {direction === "in" && <path d="M12 5v14" />}
    </svg>
  );
}

export default function StudyAreaMap({
  rasterBounds,
}: {
  rasterBounds: RasterBounds | null;
}) {
  const mapContainer = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapboxMap | null>(null);
  const boundsRef = useRef<RasterBounds | null>(rasterBounds);
  const [layerMenuOpen, setLayerMenuOpen] = useState(false);
  const [fallbackZoom, setFallbackZoom] = useState(1);
  const [mapError, setMapError] = useState<string | null>(null);

  // Create the Mapbox map exactly once. The study-area bounds arrive later and
  // are applied by the effect below, so the map is never torn down and rebuilt
  // (each rebuild opened a new WebGL context on a not-yet-cleaned container).
  useEffect(() => {
    const container = mapContainer.current;
    if (!mapboxToken || !container) return;

    // Mapbox requires a dedicated, empty element.
    if (container.childNodes.length > 0) container.replaceChildren();

    mapboxgl.accessToken = mapboxToken;
    let map: MapboxMap;
    try {
      const initialBounds = boundsRef.current;
      map = new mapboxgl.Map({
        container,
        style: "mapbox://styles/mapbox/satellite-streets-v12",
        center: initialBounds
          ? [
              (initialBounds.west + initialBounds.east) / 2,
              (initialBounds.south + initialBounds.north) / 2,
            ]
          : fallbackCenter,
        zoom: 11,
        attributionControl: true,
        cooperativeGestures: true,
      });
    } catch (error) {
      const message =
        error instanceof Error && error.message
          ? `Map could not be started: ${error.message}`
          : "Map could not be started. A WebGL-capable browser is required.";
      queueMicrotask(() => setMapError(message));
      return;
    }

    mapRef.current = map;

    const resizeObserver = new ResizeObserver(() => {
      if (mapRef.current === map) map.resize();
    });
    resizeObserver.observe(container);

    map.on("load", () => setMapError(null));
    map.on("webglcontextlost", () =>
      setMapError("The map's graphics context was lost. Reload to restore it."),
    );
    map.on("webglcontextrestored", () => setMapError(null));

    map.on("style.load", () => {
      if (map.getSource("vera-raster-footprint")) return;

      map.addSource("vera-raster-footprint", {
        type: "geojson",
        data: getFootprintData(boundsRef.current),
      });
      map.addLayer({
        id: "vera-raster-footprint-fill",
        type: "fill",
        source: "vera-raster-footprint",
        filter: ["==", ["geometry-type"], "Polygon"],
        paint: {
          "fill-color": "#58bd79",
          "fill-opacity": 0.12,
        },
      });
      map.addLayer({
        id: "vera-raster-footprint-line",
        type: "line",
        source: "vera-raster-footprint",
        filter: ["==", ["geometry-type"], "Polygon"],
        paint: {
          "line-color": "#8fdda2",
          "line-width": 2,
          "line-dasharray": [2, 1.5],
        },
      });
      map.addLayer({
        id: "vera-raster-center",
        type: "circle",
        source: "vera-raster-footprint",
        filter: ["==", ["geometry-type"], "Point"],
        paint: {
          "circle-radius": 4,
          "circle-color": "#c0f1c8",
          "circle-stroke-color": "#1b3022",
          "circle-stroke-width": 2,
        },
      });
    });

    map.on("error", (event) => {
      const error = event.error as (Error & { status?: number }) | undefined;
      const status = error?.status;
      if (status === 401 || status === 403) {
        setMapError(
          `Mapbox rejected the request (HTTP ${status}). Check that the public token is valid and allowed for this site and the satellite-streets style.`,
        );
      } else if (status === 404) {
        setMapError("The configured Mapbox style could not be found (HTTP 404).");
      } else {
        setMapError(
          `Map data could not be loaded${error?.message ? `: ${error.message}` : "."} Check the Mapbox token and connection.`,
        );
      }
    });

    return () => {
      resizeObserver.disconnect();
      mapRef.current = null;
      map.remove();
      container.replaceChildren();
    };
  }, []);

  // Apply study-area bounds to the existing map without recreating it.
  useEffect(() => {
    boundsRef.current = rasterBounds;
    const map = mapRef.current;
    if (!map || !rasterBounds) return;

    const applyBounds = () => {
      const source = map.getSource("vera-raster-footprint") as
        | GeoJSONSource
        | undefined;
      source?.setData(getFootprintData(rasterBounds) as never);
      map.fitBounds(
        [
          [rasterBounds.west, rasterBounds.south],
          [rasterBounds.east, rasterBounds.north],
        ],
        { padding: 40, duration: 0 },
      );
    };

    if (map.isStyleLoaded()) applyBounds();
    else map.once("load", applyBounds);

    return () => {
      map.off("load", applyBounds);
    };
  }, [rasterBounds]);

  function changeZoom(direction: "in" | "out") {
    const map = mapRef.current;

    if (map) {
      if (direction === "in") map.zoomIn();
      else map.zoomOut();
      return;
    }

    setFallbackZoom((zoom) =>
      direction === "in"
        ? Math.min(zoom + 0.2, 1.8)
        : Math.max(zoom - 0.2, 0.8),
    );
  }

  return (
    <div className="map-content" aria-label="Map of the Du study area">
      {mapboxToken ? (
        <div className="mapbox-canvas" ref={mapContainer} />
      ) : (
        <div className="map-fallback">
          <svg
            aria-hidden="true"
            className="fallback-boundary"
            style={{ transform: `scale(${fallbackZoom})` }}
            viewBox="0 0 1000 680"
          >
            <path d="M398 292 435 255 503 245 559 279 577 331 551 388 493 418 437 400 395 358Z" />
            <circle cx="488" cy="334" r="6" />
          </svg>
          <div className="fallback-label">
            {rasterBounds ? "Raster data footprint" : "Approximate study area"}
          </div>
          <div className="fallback-notice">
            <strong>Mapbox basemap not configured</strong>
            <p>
              Add <code>NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN</code> to{" "}
              <code>frontend/.env.local</code> to load map imagery. This outline
              is approximate and is not an authoritative boundary.
            </p>
          </div>
        </div>
      )}

      <div className="map-top-overlay">
        <div className="map-coordinate-tag">
          {formatCoordinates(rasterBounds)}
        </div>
        {!mapboxToken && <div className="map-preview-tag">Schematic preview · no map tiles</div>}
      </div>

      <div className="layer-control">
        <button
          aria-expanded={layerMenuOpen}
          aria-haspopup="true"
          className="layer-toggle"
          onClick={() => setLayerMenuOpen((open) => !open)}
          type="button"
        >
          <LayerIcon />
          Layers
        </button>
        {layerMenuOpen && (
          <div aria-label="Map layers" className="layer-popover" role="group">
            <div className="layer-popover-heading">Data layers</div>
            {layers.map((layer) => {
              const isAvailable = layer.id === "satellite" && Boolean(mapboxToken);
              const isSelected = layer.id === "satellite" && isAvailable;

              return (
                <button
                  aria-pressed={isSelected}
                  className={`layer-option${isSelected ? " is-selected" : ""}`}
                  disabled={!isAvailable}
                  key={layer.id}
                  onClick={() => {
                    if (isAvailable) setLayerMenuOpen(false);
                  }}
                  type="button"
                >
                  <span aria-hidden="true" className="layer-radio" />
                  <span className="layer-copy">
                    <span className="layer-name">{layer.name}</span>
                    <span className="layer-detail">
                      {layer.id === "satellite" && !mapboxToken
                        ? "Mapbox token required"
                        : layer.detail}
                    </span>
                  </span>
                  <span className="layer-state">
                    {isAvailable ? (isSelected ? "On" : "Ready") : "Unavailable"}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div aria-label="Map zoom controls" className="map-zoom-controls">
        <button
          aria-label="Zoom in"
          onClick={() => changeZoom("in")}
          type="button"
        >
          <ZoomIcon direction="in" />
        </button>
        <button
          aria-label="Zoom out"
          onClick={() => changeZoom("out")}
          type="button"
        >
          <ZoomIcon direction="out" />
        </button>
      </div>

      {mapError && mapboxToken && (
        <div className="map-error" role="status">
          {mapError}
        </div>
      )}
      <div className="map-attribution">
        {mapboxToken ? "Mapbox · Approximate study outline" : "Approximate outline only"}
      </div>
    </div>
  );
}
