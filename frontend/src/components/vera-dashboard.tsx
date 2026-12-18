"use client";

import dynamic from "next/dynamic";
import { useState, type FormEvent } from "react";
import {
  GeospatialDataPanel,
  type RasterBounds,
} from "./geospatial-data-panel";

const StudyAreaMap = dynamic(() => import("./study-area-map"), {
  ssr: false,
  loading: () => <div className="map-loading">Preparing study area map...</div>,
});

type IconName =
  | "overview"
  | "inspections"
  | "analysis"
  | "reports"
  | "settings"
  | "location"
  | "calendar"
  | "layers"
  | "send"
  | "download"
  | "info"
  | "activity"
  | "chevron";

type AgentStatus = "idle" | "running" | "complete" | "error";

type InspectionAgentResult = {
  response: string;
  tools_used: {
    name: string;
    label: string;
    available: boolean;
  }[];
};

type CompletedInspectionContext = {
  title: string;
  request: string;
};

function Icon({ name }: { name: IconName }) {
  const paths: Record<IconName, string> = {
    overview: "M3 3h7v7H3zM14 3h7v7h-7zM14 14h7v7h-7zM3 14h7v7H3z",
    inspections: "M8 3h8l4 4v14H4V3h4zm0 0v5h8V3M8 13h8M8 17h5",
    analysis: "M3 19V5m0 14h18M6 15l4-4 3 2 6-7",
    reports: "M6 3h9l4 4v14H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zm8 1v5h5M8 13h8M8 17h8",
    settings:
      "M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7zm0-6v2m0 15v2m9-9h-2M5 12H3m15.36-6.36-1.42 1.42M7.06 16.94l-1.42 1.42m12.72 0-1.42-1.42M7.06 7.06 5.64 5.64",
    location:
      "M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0zm-5 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0z",
    calendar:
      "M7 3v3m10-3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v14H4V6a1 1 0 0 1 1-1zM8 13h3m-3 4h3m3-4h2",
    layers: "m12 3 9 5-9 5-9-5 9-5zm-9 9 9 5 9-5M3 16l9 5 9-5",
    send: "m22 2-7 20-4-9-9-4 20-7zM22 2 11 13",
    download: "M12 3v12m0 0 4-4m-4 4-4-4m-5 7v3h18v-3",
    info: "M12 11v6m0-10h.01M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0z",
    activity: "M3 12h4l3-8 4 16 3-8h4",
    chevron: "m9 18 6-6-6-6",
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

const navItems: {
  id: string;
  label: string;
  icon: IconName;
  target?: string;
}[] = [
  { id: "overview", label: "Overview", icon: "overview", target: "#overview" },
  {
    id: "inspections",
    label: "Inspections",
    icon: "inspections",
    target: "#inspection",
  },
  {
    id: "analysis",
    label: "Geospatial Analysis",
    icon: "analysis",
    target: "#geospatial",
  },
  { id: "reports", label: "Reports", icon: "reports" },
  { id: "settings", label: "Settings", icon: "settings" },
];

export function VeraDashboard() {
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [activeNav, setActiveNav] = useState("overview");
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
    setAgentStatus("running");

    try {
      const response = await fetch("/api/inspections", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          request,
        }),
      });
      const payload = (await response.json()) as
        | InspectionAgentResult
        | { detail?: unknown };

      if (!response.ok) {
        const detail = "detail" in payload ? payload.detail : undefined;
        throw new Error(
          typeof detail === "string"
            ? detail
            : "The inspection request could not be completed.",
        );
      }

      if (
        !("response" in payload) ||
        typeof payload.response !== "string" ||
        !Array.isArray(payload.tools_used)
      ) {
        throw new Error("The inspection service returned an invalid response.");
      }

      setAgentResult(payload);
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
        "VERA-inspection-report.pdf";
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

  function navigateTo(itemId: string) {
    setActiveNav(itemId);
    setMobileNavOpen(false);
  }

  return (
    <div
      className={`app-shell${sidebarCollapsed ? " sidebar-is-collapsed" : ""}${mobileNavOpen ? " mobile-nav-open" : ""}`}
    >
      {mobileNavOpen && (
        <button
          aria-label="Close navigation"
          className="mobile-backdrop"
          onClick={() => setMobileNavOpen(false)}
          type="button"
        />
      )}

      <aside aria-label="Main sidebar" className="sidebar">
        <div className="sidebar-header">
          <div aria-hidden="true" className="vera-mark">
            <svg fill="none" viewBox="0 0 24 24">
              <path
                d="M19.5 4.5c-7.1.1-12.6 2.4-14.4 7.1-1.2 3.1.5 6.4 3.7 6.4 5.7 0 8.5-6.8 10.7-13.5ZM5 20c1.8-4.1 5.2-6.7 10.1-8.5"
                stroke="currentColor"
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="1.6"
              />
            </svg>
          </div>
          <div className="brand-lockup">
            <div className="brand-name">VERA</div>
            <div className="brand-subtitle">Environmental reconnaissance</div>
          </div>
          <button
            aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            className="sidebar-toggle"
            onClick={() => setSidebarCollapsed((collapsed) => !collapsed)}
            type="button"
          >
            <svg
              aria-hidden="true"
              fill="none"
              stroke="currentColor"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth="1.8"
              viewBox="0 0 24 24"
            >
              <path d="m14 6-6 6 6 6" />
            </svg>
          </button>
        </div>

        <div className="sidebar-section-label">Workspace</div>
        <nav aria-label="Workspace navigation" className="side-nav">
          {navItems.map((item) =>
            item.target ? (
              <a
                aria-current={activeNav === item.id ? "page" : undefined}
                aria-label={item.label}
                className={`nav-link${activeNav === item.id ? " is-active" : ""}`}
                href={item.target}
                key={item.id}
                onClick={() => navigateTo(item.id)}
                title={item.label}
              >
                <Icon name={item.icon} />
                <span>{item.label}</span>
              </a>
            ) : (
              <div
                aria-disabled="true"
                className="nav-disabled"
                key={item.id}
                title={`${item.label} is not available yet`}
              >
                <Icon name={item.icon} />
                <span>{item.label}</span>
                <em>Later</em>
              </div>
            ),
          )}
        </nav>

        <div className="sidebar-footer">
          <div className="study-location">
            <Icon name="location" />
            <div className="location-copy">
              <div className="location-title">Current study area</div>
              <div className="location-detail">Du · Jos South, Nigeria</div>
            </div>
          </div>
        </div>
      </aside>

      <div className="workspace">
        <header className="topbar">
          <div className="topbar-left">
            <button
              aria-label="Open navigation"
              className="mobile-menu-button"
              onClick={() => setMobileNavOpen(true)}
              type="button"
            >
              <svg
                aria-hidden="true"
                fill="none"
                stroke="currentColor"
                strokeLinecap="round"
                strokeWidth="1.7"
                viewBox="0 0 24 24"
              >
                <path d="M4 6h16M4 12h16M4 18h16" />
              </svg>
            </button>
            <div aria-label="Current project and study area" className="crumb">
              <span>VERA</span>
              <Icon name="chevron" />
              <strong className="crumb-current">Du, Jos South</strong>
            </div>
          </div>
          <div className="topbar-right">
            <div className="period-indicator">
              <Icon name="calendar" />
              <span>Study period</span>
              <strong>2024–2025</strong>
            </div>
            <div aria-hidden="true" className="topbar-divider" />
            <div className="project-code">PLATEAU · NG</div>
          </div>
        </header>

        <main className="main-content" id="overview">
          <section aria-labelledby="overview-title" className="page-heading">
            <div>
              <p className="eyebrow">Environmental intelligence · Plateau State</p>
              <h1 id="overview-title">Study overview</h1>
              <p>
                Vegetation inspection workspace for Du, Jos South, Nigeria.
              </p>
            </div>
            <div className="inspection-status">
              <span aria-hidden="true" className="status-dot" />
              No inspection recorded
            </div>
          </section>

          <section aria-label="Study overview" className="overview-grid">
            <article className="overview-card">
              <div className="card-label">
                <Icon name="location" />
                Inspection area
              </div>
              <div className="card-value">Du, Jos South</div>
              <div className="card-subvalue">Plateau State, Nigeria</div>
            </article>
            <article className="overview-card">
              <div className="card-label">
                <Icon name="calendar" />
                Study period
              </div>
              <div className="card-value">2024–2025</div>
              <div className="card-subvalue">Comparison window</div>
            </article>
            <article className="overview-card">
              <div className="card-label">
                <Icon name="analysis" />
                Vegetation indicators
              </div>
              <div aria-label="NDVI, NDMI, SAVI available" className="indicator-list">
                <span className="indicator-chip">NDVI</span>
                <span className="indicator-chip">NDMI</span>
                <span className="indicator-chip">SAVI</span>
              </div>
            </article>
            <article className="overview-card">
              <div className="card-label">
                <Icon name="activity" />
                Latest inspection
              </div>
              <div className="card-value is-empty">No inspection recorded</div>
              <div className="card-subvalue">No inspection results to display</div>
            </article>
          </section>

          <GeospatialDataPanel onRasterBoundsChange={setRasterBounds} />

          <div className="workspaces-grid">
            <section
              aria-labelledby="map-title"
              className="panel map-panel"
              id="geospatial"
            >
              <div className="panel-header">
                <div className="panel-title-wrap">
                  <h2 className="panel-title" id="map-title">
                    Geospatial workspace
                  </h2>
                  <div className="panel-subtitle">
                    Raster footprint · extent shown for orientation only
                  </div>
                </div>
                <div className="map-header-meta">
                  <div className="map-reference-label">
                    <span />
                    Raster extent
                  </div>
                </div>
              </div>
              <StudyAreaMap rasterBounds={rasterBounds} />
            </section>

            <section
              aria-labelledby="inspection-title"
              className="panel inspection-panel"
              id="inspection"
            >
              <div className="panel-header">
                <div className="inspection-heading-mark">
                  <Icon name="inspections" />
                </div>
                <div className="panel-title-wrap">
                  <h2 className="panel-title" id="inspection-title">
                    Inspection workspace
                  </h2>
                  <div className="panel-subtitle">Prepare an inspection request</div>
                </div>
              </div>

              <div className="inspection-panel-content">
                <div aria-label="Inspection context" className="inspection-summary">
                  <div className="summary-row">
                    <span>Study area</span>
                    <strong>Du, Jos South</strong>
                  </div>
                  <div className="summary-row">
                    <span>Observation period</span>
                    <strong>2024–2025</strong>
                  </div>
                </div>

                <form onSubmit={handleInspectionSubmit}>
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
                      Inspection request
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
                      placeholder="Describe the area or environmental change you want to inspect..."
                      value={inspectionRequest}
                    />
                    <p className="inspection-hint" id="inspection-hint">
                      Use natural language to describe what you want reviewed.
                    </p>
                  </div>

                  <button
                    className="inspection-submit"
                    disabled={agentStatus === "running"}
                    type="submit"
                  >
                    <Icon name="send" />
                    {agentStatus === "running" ? "Analyzing..." : "Initiate inspection"}
                  </button>
                  {requestFeedback && (
                    <p aria-live="polite" className="request-feedback" role="status">
                      {requestFeedback}
                    </p>
                  )}
                </form>

                {agentStatus === "running" && (
                  <div
                    aria-live="polite"
                    className="agent-progress"
                    role="status"
                  >
                    <span aria-hidden="true" className="agent-spinner" />
                    <div>
                      <strong>Inspection in progress</strong>
                      <p>
                        Calling geospatial data tools and preparing an
                        evidence-based summary. The request and measurements
                        are sent to DeepSeek and are not saved by VERA.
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

                {agentStatus === "complete" && agentResult && (
                  <section
                    aria-label="Inspection findings"
                    className="agent-result"
                  >
                    <div className="agent-result-heading">
                      <strong>Evidence-based findings</strong>
                      <span>
                        {agentResult.tools_used.length} data tool
                        {agentResult.tools_used.length === 1 ? "" : "s"} called
                      </span>
                    </div>
                    <ul aria-label="Geospatial tools used" className="agent-tool-list">
                      {agentResult.tools_used.map((tool, index) => (
                        <li key={`${tool.name}-${index}`}>
                          <span
                            aria-hidden="true"
                            className={
                              tool.available
                                ? "agent-tool-indicator"
                                : "agent-tool-indicator is-unavailable"
                            }
                          />
                          {tool.label}
                          {!tool.available && " · unavailable"}
                        </li>
                      ))}
                    </ul>
                    <div className="agent-response-body">
                      {agentResult.response}
                    </div>
                    <div className="report-actions">
                      <button
                        className="report-download"
                        disabled={reportStatus === "loading"}
                        onClick={() => void handleDownloadReport()}
                        type="button"
                      >
                        <Icon name="download" />
                        {reportStatus === "loading"
                          ? "Generating PDF..."
                          : "Download PDF report"}
                      </button>
                      {reportError && (
                        <p aria-live="polite" className="report-error" role="alert">
                          {reportError}
                        </p>
                      )}
                    </div>
                  </section>
                )}

                <div className="inspection-disclaimer">
                  <Icon name="info" />
                  Findings use available raster data. Requests are sent to
                  DeepSeek and are not saved as inspection records.
                </div>
              </div>
            </section>
          </div>

          <section
            aria-labelledby="activity-title"
            className="panel activity-panel"
          >
            <div className="panel-header">
              <div className="panel-title-wrap">
                <h2 className="panel-title" id="activity-title">
                  Recent inspection activity
                </h2>
                <div className="panel-subtitle">
                  Inspection records for the current study area
                </div>
              </div>
            </div>
            <div className="activity-empty">
              <div className="activity-empty-icon">
                <Icon name="activity" />
              </div>
              <div>
                <strong>No inspection activity yet</strong>
                <p>Completed inspections will appear here when available.</p>
              </div>
            </div>
          </section>
        </main>
      </div>
    </div>
  );
}
