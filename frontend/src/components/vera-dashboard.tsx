"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  GeospatialDataPanel,
  type RasterBounds,
} from "./geospatial-data-panel";
import { EarthGlobe } from "./earth-globe";
import { InspectionMarkdown } from "./inspection-markdown";
import {
  normalizeInspectionResult,
  type InspectionResult,
} from "../lib/inspection-response";

const StudyAreaMap = dynamic(() => import("./study-area-map"), {
  ssr: false,
  loading: () => <div className="map-loading">Preparing the study map…</div>,
});

type IconName = "chevron" | "download" | "info" | "send";
type AgentStatus = "idle" | "running" | "complete" | "error";

type InspectionAgentResult = InspectionResult;

// Geographic stage of the scroll journey, shown beside the wordmark. Indexed by
// the same activeScene value that drives the globe and the scene copy.
const journeyLocations = [
  "Africa",
  "West Africa",
  "Nigeria",
  "Plateau",
] as const;

// The geospatial tools KARA may call. Labels mirror the backend's TOOL_LABELS.
// This is capability metadata only: which tools actually ran is reported by the
// API when the inspection finishes, so the loading state never claims otherwise.
const availableTools = [
  "2024 vegetation statistics",
  "2025 vegetation statistics",
  "2024–2025 vegetation comparison",
  "2021 land-cover statistics",
  "NDVI change statistics",
] as const;

type CompletedInspectionContext = {
  title: string;
  request: string;
};

function Icon({ name }: { name: IconName }) {
  const paths: Record<IconName, string> = {
    chevron: "m9 18 6-6-6-6",
    download: "M12 3v12m0 0 4-4m-4 4-4-4m-5 7v3h18v-3",
    info: "M12 11v6m0-10h.01M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0z",
    send: "m22 2-7 20-4-9-9-4 20-7zM22 2 11 13",
  };

  return (
    <svg
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.55"
      viewBox="0 0 24 24"
    >
      <path d={paths[name]} />
    </svg>
  );
}

export function VeraDashboard() {
  const journeyRef = useRef<HTMLElement | null>(null);
  const [activeScene, setActiveScene] = useState(0);
  const [rasterBounds, setRasterBounds] = useState<RasterBounds | null>(null);
  const [inspectionTitle, setInspectionTitle] = useState("");
  const [inspectionRequest, setInspectionRequest] = useState("");
  const [requestFeedback, setRequestFeedback] = useState("");
  const [agentStatus, setAgentStatus] = useState<AgentStatus>("idle");
  const [agentError, setAgentError] = useState("");
  const [reportStatus, setReportStatus] = useState<"idle" | "loading">("idle");
  const [reportError, setReportError] = useState("");
  const [agentResult, setAgentResult] = useState<InspectionAgentResult | null>(
    null,
  );
  const [completedInspectionContext, setCompletedInspectionContext] =
    useState<CompletedInspectionContext | null>(null);
  const [pendingInspection, setPendingInspection] =
    useState<CompletedInspectionContext | null>(null);
  const [startedAt, setStartedAt] = useState(0);
  const [now, setNow] = useState(0);
  const [resultsAhead, setResultsAhead] = useState(false);
  const resultsRef = useRef<HTMLElement | null>(null);
  const resultsHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const scrolledResultRef = useRef<InspectionAgentResult | null>(null);

  // Real elapsed time while a request is in flight (no simulated progress).
  useEffect(() => {
    if (agentStatus !== "running") return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [agentStatus]);

  // Bring a freshly completed report into view once, smoothly, and move focus
  // to its heading so keyboard and screen-reader users land there too.
  useEffect(() => {
    if (agentStatus !== "complete" || !agentResult) return;
    if (scrolledResultRef.current === agentResult) return;
    scrolledResultRef.current = agentResult;

    const frame = window.requestAnimationFrame(() => {
      const section = resultsRef.current;
      if (!section) return;
      const reduceMotion = window.matchMedia(
        "(prefers-reduced-motion: reduce)",
      ).matches;
      section.scrollIntoView({
        behavior: reduceMotion ? "auto" : "smooth",
        block: "start",
      });
      resultsHeadingRef.current?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [agentStatus, agentResult]);

  // Track whether the results are still below the viewport, for the floating
  // "View reconnaissance results" prompt.
  const hasResults = agentStatus === "complete" && Boolean(agentResult);
  useEffect(() => {
    const section = resultsRef.current;
    if (!hasResults || !section) return;

    // The bottom margin means a sliver of the section at the very bottom edge of
    // the screen does not count as "visible", so the prompt stays until the
    // report heading is genuinely on screen.
    const observer = new IntersectionObserver(
      ([entry]) => {
        setResultsAhead(
          !entry.isIntersecting && entry.boundingClientRect.top > 0,
        );
      },
      { rootMargin: "0px 0px -30% 0px" },
    );
    observer.observe(section);
    return () => {
      observer.disconnect();
      setResultsAhead(false);
    };
  }, [hasResults]);

  function scrollToResults() {
    const reduceMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    resultsRef.current?.scrollIntoView({
      behavior: reduceMotion ? "auto" : "smooth",
      block: "start",
    });
    resultsHeadingRef.current?.focus({ preventScroll: true });
  }

  useEffect(() => {
    let frame = 0;

    function updateScene() {
      frame = 0;
      const journey = journeyRef.current;
      if (!journey) return;

      const bounds = journey.getBoundingClientRect();
      const travel = Math.max(1, bounds.height - window.innerHeight);
      const progress = Math.min(1, Math.max(0, -bounds.top / travel));
      journey.style.setProperty("--journey-progress", `${progress * 100}%`);
      const scene = Math.min(3, Math.floor(progress * 4));
      setActiveScene((current) => (current === scene ? current : scene));
    }

    function scheduleSceneUpdate() {
      if (frame) return;
      frame = window.requestAnimationFrame(updateScene);
    }

    window.addEventListener("scroll", scheduleSceneUpdate, { passive: true });
    window.addEventListener("resize", scheduleSceneUpdate);
    scheduleSceneUpdate();

    return () => {
      window.removeEventListener("scroll", scheduleSceneUpdate);
      window.removeEventListener("resize", scheduleSceneUpdate);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, []);

  async function handleInspectionSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const request = inspectionRequest.trim();
    const title = inspectionTitle.trim() || "Vegetation inspection";

    if (request.length < 8) {
      setRequestFeedback("Enter an inspection request with at least 8 characters.");
      return;
    }

    setRequestFeedback("");
    setAgentError("");
    setReportError("");
    setAgentResult(null);
    setCompletedInspectionContext(null);
    scrolledResultRef.current = null;
    setPendingInspection({ title, request });
    const submittedAt = Date.now();
    setStartedAt(submittedAt);
    setNow(submittedAt);
    setAgentStatus("running");

    try {
      const response = await fetch("/api/inspections", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, request }),
      });
      const payload: unknown = await response.json().catch(() => null);

      if (!response.ok) {
        const detail =
          typeof payload === "object" && payload !== null && "detail" in payload
            ? payload.detail
            : undefined;
        throw new Error(
          typeof detail === "string"
            ? detail
            : "The inspection request could not be completed.",
        );
      }

      const result = normalizeInspectionResult(payload);
      if (!result) {
        throw new Error("The inspection service returned an invalid response.");
      }

      setAgentResult(result);
      setCompletedInspectionContext({ title, request });
      setAgentStatus("complete");
    } catch (error) {
      setAgentError(
        error instanceof Error
          ? error.message
          : "The inspection request could not be completed.",
      );
      setAgentStatus("error");
    }
  }

  async function handleDownloadReport() {
    if (!agentResult || !completedInspectionContext) return;

    setReportError("");
    setReportStatus("loading");
    try {
      const response = await fetch("/api/inspections/report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: completedInspectionContext.title,
          request: completedInspectionContext.request,
          response: agentResult.response,
          tools_used: agentResult.tools_used,
        }),
      });

      if (!response.ok) {
        let message = "The PDF report could not be generated.";
        const payload = (await response.json().catch(() => null)) as
          | { detail?: unknown }
          | null;
        if (typeof payload?.detail === "string") message = payload.detail;
        throw new Error(message);
      }

      const blob = await response.blob();
      if (!blob.size || !blob.type.includes("application/pdf")) {
        throw new Error("The report service returned an invalid PDF file.");
      }

      const disposition = response.headers.get("content-disposition") ?? "";
      const filename =
        disposition.match(/filename="?([^";]+)"?/i)?.[1] ??
        "KARA-inspection-report.pdf";
      const downloadUrl = URL.createObjectURL(blob);
      const downloadLink = document.createElement("a");
      downloadLink.href = downloadUrl;
      downloadLink.download = filename;
      document.body.appendChild(downloadLink);
      downloadLink.click();
      downloadLink.remove();
      window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
    } catch (error) {
      setReportError(
        error instanceof Error
          ? error.message
          : "The PDF report could not be generated.",
      );
    } finally {
      setReportStatus("idle");
    }
  }

  const scenes = [
    <div className="scene-copy scene-copy-hero" key="hero">
      <p className="scene-kicker">Earth observation · environmental intelligence</p>
      <h1>
        The land
        <br />
        <em>is never still.</em>
      </h1>
      <p className="scene-description">
        Read the living surface through satellite observation and evidence-led
        reconnaissance.
      </p>
      <div className="hero-actions">
        <a className="action-primary" href="#inspection" tabIndex={activeScene === 0 ? 0 : -1}>
          Begin reconnaissance
          <Icon name="chevron" />
        </a>
        <a className="action-secondary" href="#geospatial" tabIndex={activeScene === 0 ? 0 : -1}>
          Explore the study area
        </a>
      </div>
    </div>,
    <div className="scene-copy scene-copy-approach" key="approach">
      <p className="scene-kicker">Surface approach / 01</p>
      <h2>
        Every pixel
        <br />
        <em>holds a signal.</em>
      </h2>
      <p className="scene-description">
        Satellite observations reveal patterns across a changing landscape.
      </p>
      <div className="scene-coordinate">
        <span>Approximate study focus</span>
        <strong>09° 46′ N · 08° 52′ E</strong>
      </div>
    </div>,
    <div className="scene-copy scene-copy-study" key="study">
      <p className="scene-kicker">Plateau State · Nigeria</p>
      <h2>
        A closer look
        <br />
        <em>at the surface.</em>
      </h2>
      <p className="scene-description">
        Du, Jos South. The marker identifies an approximate study center, not an
        authoritative boundary.
      </p>
    </div>,
    <div className="scene-copy scene-copy-arrival" key="arrival">
      <p className="scene-kicker">From orbit to evidence</p>
      <h2>
        Observe.
        <br />
        <em>Then investigate.</em>
      </h2>
      <p className="scene-description">
        Move from planetary context to measured vegetation indicators and
        AI-assisted reconnaissance.
      </p>
      <a className="action-primary" href="#geospatial" tabIndex={activeScene === 3 ? 0 : -1}>
        Open the field workspace
        <Icon name="chevron" />
      </a>
      <p className="scene-data-note">
        Sentinel-2 observations · measured indicators · geospatial tools
      </p>
    </div>,
  ];

  return (
    <div className="app-shell">
      <header className="topbar" data-scene={activeScene}>
        <a aria-label="KARA overview" className="brand-lockup" href="#overview">
          <span aria-hidden="true" className="brand-mark">K</span>
          <span className="brand-name">KARA</span>
          <span aria-hidden="true" className="brand-locator">
            {journeyLocations.map((location, index) => (
              <span
                className={`brand-locator-item${activeScene === index ? " is-active" : ""}`}
                key={location}
              >
                {location}
              </span>
            ))}
          </span>
        </a>
        <nav aria-label="Main navigation" className="top-navigation">
          <a href="#overview">Overview</a>
          <a href="#geospatial">Field workspace</a>
          <a href="#analysis">Measured evidence</a>
        </nav>
      </header>

      <main>
        <section
          aria-label="Scroll-driven Earth observation journey"
          className="earth-journey"
          id="overview"
          ref={journeyRef}
        >
          <div className="journey-sticky">
            <div aria-hidden="true" className="journey-graticule" />
            <EarthGlobe journeyRef={journeyRef} />
            <div
              aria-hidden="true"
              className="hero-wordmark"
              data-scene={activeScene}
            >
              <span className="hero-wordmark-initial">K</span>ARA
            </div>
            <div className="journey-topline">
              <span>KARA / Earth observatory</span>
            </div>
            <div className="journey-scenes">
              {scenes.map((scene, index) => (
                <article
                  aria-hidden={activeScene !== index}
                  className={`journey-scene${activeScene === index ? " is-active" : ""}`}
                  inert={activeScene !== index}
                  key={index}
                >
                  {scene}
                </article>
              ))}
            </div>
            {activeScene === 2 && (
              <div aria-hidden="true" className="study-marker-label">
                <span>Approximate study center</span>
              </div>
            )}
            <div aria-hidden="true" className="journey-progress">
              <span className="journey-progress-count">
                0{activeScene + 1} <span>/ 04</span>
              </span>
              <span className="journey-progress-track">
                <span />
              </span>
              <span className="journey-progress-hint">
                {activeScene === 0 ? "Scroll to approach" : "Continue the journey"}
                <span>↓</span>
              </span>
            </div>
          </div>
        </section>

        <section
          aria-labelledby="workspace-title"
          className="field-workspace"
          id="geospatial"
        >
          <div className="section-heading">
            <p className="section-kicker">Field workspace / Du, Jos South</p>
            <h2 id="workspace-title">
              The landscape,
              <br />
              <em>in context.</em>
            </h2>
            <p>
              Explore the study focus, then ask KARA to investigate the
              available geospatial evidence.
            </p>
          </div>

          <div className="workspace-grid">
            <section
              aria-labelledby="map-title"
              className="map-panel"
            >
              <div className="panel-heading">
                <div>
                  <p className="panel-index">01 / Study area</p>
                  <h3 id="map-title">Study-area map</h3>
                </div>
                <span className="study-state">Plateau State, Nigeria</span>
              </div>
              <StudyAreaMap rasterBounds={rasterBounds} />
            </section>

            <section
              aria-labelledby="inspection-title"
              className="inspection-panel"
              id="inspection"
            >
              <div className="panel-heading">
                <div>
                  <p className="panel-index">02 / AI reconnaissance</p>
                  <h3 id="inspection-title">Ask KARA</h3>
                </div>
                <span className="agent-status">
                  <span
                    className={`status-dot${agentStatus === "running" ? " is-running" : agentStatus === "error" ? " is-error" : agentStatus === "complete" ? " is-complete" : ""}`}
                  />
                  {agentStatus === "running"
                    ? "Working"
                    : agentStatus === "complete"
                      ? "Complete"
                      : agentStatus === "error"
                        ? "Needs attention"
                        : "Ready"}
                </span>
              </div>
              <p className="inspection-intro">
                Describe the environmental question you want to examine.
              </p>

              <form className="inspection-form" onSubmit={handleInspectionSubmit}>
                <div className="form-field">
                  <label className="field-label" htmlFor="inspection-name">
                    Inspection title
                  </label>
                  <input
                    className="inspection-input"
                    disabled={agentStatus === "running"}
                    id="inspection-name"
                    onChange={(event) => {
                      setInspectionTitle(event.target.value);
                      setRequestFeedback("");
                    }}
                    placeholder="e.g. Ridge-line vegetation review"
                    value={inspectionTitle}
                  />
                </div>

                <div className="form-field">
                  <label className="field-label" htmlFor="inspection-request">
                    What should KARA inspect?
                  </label>
                  <textarea
                    aria-describedby="inspection-hint"
                    className="inspection-textarea"
                    disabled={agentStatus === "running"}
                    id="inspection-request"
                    onChange={(event) => {
                      setInspectionRequest(event.target.value);
                      setRequestFeedback("");
                    }}
                    placeholder="Describe an area, vegetation change, or environmental signal…"
                    value={inspectionRequest}
                  />
                  <p className="inspection-hint" id="inspection-hint">
                    KARA retrieves available raster measurements before
                    producing its interpretation.
                  </p>
                </div>

                <button
                  className="inspection-submit"
                  disabled={agentStatus === "running"}
                  type="submit"
                >
                  <span>
                    <Icon name="send" />
                    {agentStatus === "running"
                      ? "Investigating…"
                      : "Begin inspection"}
                  </span>
                  <Icon name="chevron" />
                </button>
                {requestFeedback && (
                  <p aria-live="polite" className="request-feedback" role="status">
                    {requestFeedback}
                  </p>
                )}
              </form>

              {agentStatus === "running" && (
                <div aria-live="polite" className="agent-progress" role="status">
                  <span aria-hidden="true" className="agent-spinner" />
                  <div className="agent-progress-body">
                    <strong>Request received. KARA is investigating.</strong>
                    {pendingInspection && (
                      <p className="agent-progress-request">
                        “{pendingInspection.request}”
                      </p>
                    )}
                    <p>
                      KARA is choosing which geospatial tools to run and
                      reading the measured evidence before it writes its
                      interpretation. Which tools were used will be listed
                      with the report.
                    </p>
                    <ul
                      aria-label="Geospatial tools KARA can use"
                      className="agent-progress-tools"
                    >
                      {availableTools.map((tool) => (
                        <li key={tool}>{tool}</li>
                      ))}
                    </ul>
                    <p className="agent-progress-elapsed">
                      Elapsed {Math.max(0, Math.floor((now - startedAt) / 1000))}s
                    </p>
                  </div>
                </div>
              )}

              {agentStatus === "error" && (
                <div className="agent-error" role="alert">
                  <strong>Inspection could not be completed</strong>
                  <p>{agentError}</p>
                </div>
              )}

              <p className="inspection-disclaimer">
                <Icon name="info" />
                Requests are sent to DeepSeek and are not saved by KARA.
              </p>
            </section>
          </div>
        </section>

        {agentStatus === "complete" && agentResult && (
          <section
            aria-labelledby="results-title"
            className="results-section"
            id="results"
            ref={resultsRef}
          >
            <div className="results-banner">
              <p className="section-kicker">
                Analysis complete / evidence record
              </p>
              <h2 id="results-title" ref={resultsHeadingRef} tabIndex={-1}>
                Your reconnaissance report
              </h2>
              <p className="results-banner-note">
                Analysis complete. Your environmental findings are ready.
              </p>
            </div>

            <div className="results-heading">
              <p className="panel-index">Inspection</p>
              <h3 className="results-inspection-title">
                {completedInspectionContext?.title ?? "Inspection findings"}
              </h3>
              {completedInspectionContext && (
                <p className="request-quote">
                  “{completedInspectionContext.request}”
                </p>
              )}
            </div>

            <div className="results-grid">
              <section aria-labelledby="tools-title" className="tool-ledger">
                <p className="panel-index">Measured first</p>
                <h3 id="tools-title">Geospatial activities</h3>
                <p>
                  These are the data tools returned by the inspection service.
                </p>
                {(agentResult.tools_used ?? []).length > 0 ? (
                  <ul aria-label="Geospatial tools used" className="agent-tool-list">
                    {(agentResult.tools_used ?? []).map((tool, index) => (
                      <li key={`${tool.name}-${index}`}>
                        <span
                          aria-hidden="true"
                          className={`agent-tool-indicator${tool.available ? " is-available" : " is-unavailable"}`}
                        />
                        <span>{tool.label}</span>
                        {!tool.available && <small>Unavailable</small>}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>No geospatial tools were reported for this inspection.</p>
                )}
                {(agentResult.evidence ?? []).length > 0 && (
                  <dl aria-label="Measured evidence" className="agent-evidence-list">
                    {(agentResult.evidence ?? []).map((item, index) => (
                      <div key={`${item.label}-${index}`}>
                        <dt>{item.label}</dt>
                        <dd>{item.value}</dd>
                      </div>
                    ))}
                  </dl>
                )}
              </section>

              <section aria-labelledby="interpretation-title" className="agent-interpretation">
                <p className="panel-index">AI interpretation</p>
                <h3 id="interpretation-title">Findings</h3>
                <InspectionMarkdown source={agentResult.response} />
                {(agentResult.findings ?? []).length > 0 && (
                  <ul aria-label="Key findings" className="agent-findings-list">
                    {(agentResult.findings ?? []).map((finding, index) => (
                      <li key={index}>{finding}</li>
                    ))}
                  </ul>
                )}
                <div className="report-actions">
                  <button
                    className="report-download"
                    disabled={reportStatus === "loading"}
                    onClick={() => void handleDownloadReport()}
                    type="button"
                  >
                    <Icon name="download" />
                    {reportStatus === "loading"
                      ? "Generating PDF…"
                      : "Download PDF report"}
                  </button>
                  {reportError && (
                    <p aria-live="polite" className="report-error" role="alert">
                      {reportError}
                    </p>
                  )}
                </div>
              </section>
            </div>
          </section>
        )}

        <GeospatialDataPanel onRasterBoundsChange={setRasterBounds} />

        {hasResults && resultsAhead && (
          <button
            className="results-jump"
            onClick={scrollToResults}
            type="button"
          >
            View reconnaissance results
            <svg
              aria-hidden="true"
              fill="none"
              stroke="currentColor"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth="1.6"
              viewBox="0 0 24 24"
            >
              <path d="M12 5v14m0 0 6-6m-6 6-6-6" />
            </svg>
          </button>
        )}
      </main>

      <footer className="site-footer">
        <a className="footer-brand" href="#overview">KARA</a>
        <p>AI-Powered Geospatial Environmental Reconnaissance</p>
        <span>Study focus and map outline are approximate.</span>
      </footer>
    </div>
  );
}
