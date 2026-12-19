import re
import unicodedata
from datetime import datetime, timezone
from io import BytesIO
from math import isfinite
from typing import Any
from xml.sax.saxutils import escape

from reportlab.lib import colors
from reportlab.lib.enums import TA_LEFT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.pdfgen import canvas
from reportlab.platypus import (
    HRFlowable,
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)

from app import geospatial

STUDY_AREA = "Du, Jos South, Plateau State, Nigeria"
OBSERVATION_PERIOD = "2024-2025"
_FOREST = colors.HexColor("#173c2b")
_MINT = colors.HexColor("#eaf1ec")
_BORDER = colors.HexColor("#d4ded7")
_TEXT = colors.HexColor("#27342c")
_MUTED = colors.HexColor("#657269")
_PAGE_WIDTH = A4[0]
_MARGIN = 17 * mm


def _format_number(value: Any, decimals: int = 6, signed: bool = False) -> str:
    if value is None:
        return "Unavailable"
    try:
        number = float(value)
    except (TypeError, ValueError):
        return "Unavailable"
    if not isfinite(number):
        return "Unavailable"
    return f"{number:+.{decimals}f}" if signed else f"{number:.{decimals}f}"


def _safe_text(value: Any) -> str:
    return escape(str(value)).replace("\r\n", "\n").replace("\n", "<br/>")


def _styles() -> dict[str, ParagraphStyle]:
    base = getSampleStyleSheet()
    return {
        "brand": ParagraphStyle(
            "KaraBrand",
            parent=base["Normal"],
            fontName="Helvetica-Bold",
            fontSize=18,
            leading=21,
            textColor=_FOREST,
            spaceAfter=2,
        ),
        "tagline": ParagraphStyle(
            "KaraTagline",
            parent=base["Normal"],
            fontName="Helvetica",
            fontSize=8,
            leading=11,
            textColor=_MUTED,
            spaceAfter=12,
        ),
        "title": ParagraphStyle(
            "ReportTitle",
            parent=base["Title"],
            fontName="Helvetica-Bold",
            fontSize=20,
            leading=24,
            alignment=TA_LEFT,
            textColor=_TEXT,
            spaceAfter=12,
        ),
        "section": ParagraphStyle(
            "SectionHeading",
            parent=base["Heading2"],
            fontName="Helvetica-Bold",
            fontSize=11,
            leading=14,
            textColor=_FOREST,
            spaceBefore=13,
            spaceAfter=6,
            keepWithNext=True,
        ),
        "body": ParagraphStyle(
            "ReportBody",
            parent=base["BodyText"],
            fontName="Helvetica",
            fontSize=8.5,
            leading=12,
            textColor=_TEXT,
            spaceAfter=5,
        ),
        "small": ParagraphStyle(
            "ReportSmall",
            parent=base["BodyText"],
            fontName="Helvetica",
            fontSize=7.5,
            leading=10,
            textColor=_MUTED,
            spaceAfter=4,
        ),
        "label": ParagraphStyle(
            "MetadataLabel",
            parent=base["Normal"],
            fontName="Helvetica-Bold",
            fontSize=7.5,
            leading=10,
            textColor=_FOREST,
        ),
        "cell": ParagraphStyle(
            "TableCell",
            parent=base["Normal"],
            fontName="Helvetica",
            fontSize=7.5,
            leading=10,
            textColor=_TEXT,
        ),
        "header": ParagraphStyle(
            "TableHeader",
            parent=base["Normal"],
            fontName="Helvetica-Bold",
            fontSize=7.5,
            leading=10,
            textColor=colors.white,
        ),
    }


def _table(
    rows: list[list[str]],
    widths: list[float],
    styles: dict[str, ParagraphStyle],
) -> Table:
    data = [
        [
            Paragraph(_safe_text(value), styles["header" if row_index == 0 else "cell"])
            for value in row
        ]
        for row_index, row in enumerate(rows)
    ]
    table = Table(data, colWidths=widths, repeatRows=1, hAlign="LEFT")
    table.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), _FOREST),
                ("GRID", (0, 0), (-1, -1), 0.35, _BORDER),
                ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, _MINT]),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("LEFTPADDING", (0, 0), (-1, -1), 6),
                ("RIGHTPADDING", (0, 0), (-1, -1), 6),
                ("TOPPADDING", (0, 0), (-1, -1), 5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
            ]
        )
    )
    return table


def _section(story: list[Any], title: str, styles: dict[str, ParagraphStyle]) -> None:
    story.append(Paragraph(_safe_text(title), styles["section"]))
    story.append(HRFlowable(width="100%", thickness=0.5, color=_BORDER, spaceAfter=6))


def _footer(pdf_canvas: canvas.Canvas, document: SimpleDocTemplate) -> None:
    pdf_canvas.saveState()
    pdf_canvas.setStrokeColor(_BORDER)
    pdf_canvas.setLineWidth(0.5)
    pdf_canvas.line(_MARGIN, 14 * mm, _PAGE_WIDTH - _MARGIN, 14 * mm)
    pdf_canvas.setFont("Helvetica", 7)
    pdf_canvas.setFillColor(_MUTED)
    pdf_canvas.drawString(_MARGIN, 9 * mm, "KARA | AI-Powered Geospatial Environmental Reconnaissance")
    pdf_canvas.drawRightString(
        _PAGE_WIDTH - _MARGIN, 9 * mm, f"Page {document.page}"
    )
    pdf_canvas.restoreState()


def _make_canvas(*args: Any, **kwargs: Any) -> canvas.Canvas:
    kwargs["pageCompression"] = 0
    return canvas.Canvas(*args, **kwargs)


def _executive_summary(comparison: dict, change: dict) -> str:
    values_2024 = comparison["values_2024"]
    values_2025 = comparison["values_2025"]
    differences = comparison["differences"]
    decline = change["decline"]["percentage_of_valid_pixels"]
    increase = change["increase"]["percentage_of_valid_pixels"]
    return (
        "Raster means for NDVI, NDMI, and SAVI were "
        f"{_format_number(values_2024['mean_ndvi'])}, "
        f"{_format_number(values_2024['mean_ndmi'])}, and "
        f"{_format_number(values_2024['mean_savi'])} in 2024, and "
        f"{_format_number(values_2025['mean_ndvi'])}, "
        f"{_format_number(values_2025['mean_ndmi'])}, and "
        f"{_format_number(values_2025['mean_savi'])} in 2025. "
        f"The corresponding signed differences were "
        f"{_format_number(differences['NDVI'], signed=True)} for NDVI, "
        f"{_format_number(differences['NDMI'], signed=True)} for NDMI, and "
        f"{_format_number(differences['SAVI'], signed=True)} for SAVI. "
        "The dedicated NDVI change raster recorded a mean change of "
        f"{_format_number(change['mean_ndvi_change'], signed=True)}; "
        f"{_format_number(decline, decimals=2)}% of valid pixels were negative "
        f"and {_format_number(increase, decimals=2)}% were positive. These are "
        "measured index observations and do not establish their cause."
    )


def _report_filename(title: str, report_date: str) -> str:
    normalized = unicodedata.normalize("NFKD", title)
    ascii_title = normalized.encode("ascii", "ignore").decode("ascii").lower()
    slug = re.sub(r"[^a-z0-9]+", "-", ascii_title).strip("-")[:60]
    return f"KARA_{slug or 'inspection'}_{report_date}.pdf"


def generate_inspection_report(
    title: str,
    request: str,
    interpretation: str,
    tools_used: list[dict[str, Any]],
) -> tuple[bytes, str]:
    comparison = geospatial.compare_vegetation()
    change = geospatial.get_change_summary()
    landcover = geospatial.get_landcover_distribution()
    generated_at = datetime.now(timezone.utc)
    report_date = generated_at.date().isoformat()
    styles = _styles()
    story: list[Any] = [
        Paragraph("KARA", styles["brand"]),
        Paragraph(
            "AI-POWERED GEOSPATIAL ENVIRONMENTAL RECONNAISSANCE",
            styles["tagline"],
        ),
        Paragraph(_safe_text(title), styles["title"]),
    ]

    metadata_rows = [
        ["Inspection date", report_date, "Study area", STUDY_AREA],
        ["Observation period", OBSERVATION_PERIOD, "Land-cover baseline", "ESA WorldCover 2021"],
    ]
    metadata = Table(
        [
            [
                Paragraph(_safe_text(value), styles["label" if column_index % 2 == 0 else "cell"])
                for column_index, value in enumerate(row)
            ]
            for row in metadata_rows
        ],
        colWidths=[24 * mm, 36 * mm, 32 * mm, 84 * mm],
    )
    metadata.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (0, -1), _MINT),
                ("BACKGROUND", (2, 0), (2, -1), _MINT),
                ("GRID", (0, 0), (-1, -1), 0.35, _BORDER),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("LEFTPADDING", (0, 0), (-1, -1), 6),
                ("RIGHTPADDING", (0, 0), (-1, -1), 6),
                ("TOPPADDING", (0, 0), (-1, -1), 6),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
            ]
        )
    )
    story.extend([metadata, Spacer(1, 7 * mm)])

    _section(story, "Inspection request", styles)
    story.append(Paragraph(_safe_text(request), styles["body"]))

    _section(story, "Executive summary", styles)
    story.append(Paragraph(_safe_text(_executive_summary(comparison, change)), styles["body"]))

    _section(story, "Vegetation indicator comparison", styles)
    years = (comparison["values_2024"], comparison["values_2025"])
    indicator_fields = (
        ("NDVI", "mean_ndvi"),
        ("NDMI", "mean_ndmi"),
        ("SAVI", "mean_savi"),
    )
    indicator_rows = [["Indicator", "Mean 2024", "Mean 2025", "Difference", "Change (%)"]]
    for indicator, field in indicator_fields:
        indicator_rows.append(
            [
                indicator,
                _format_number(years[0][field]),
                _format_number(years[1][field]),
                _format_number(comparison["differences"][indicator], signed=True),
                _format_number(
                    comparison["percentage_differences"][indicator],
                    decimals=2,
                    signed=True,
                ),
            ]
        )
    story.append(_table(indicator_rows, [32 * mm, 34 * mm, 34 * mm, 38 * mm, 37 * mm], styles))
    story.append(Spacer(1, 3 * mm))

    coverage_rows = [["Valid-pixel coverage", "2024", "2025"]]
    for label, key in (
        ("Common valid pixels", "valid_pixel_count"),
        ("NDVI valid pixels", "NDVI"),
        ("NDMI valid pixels", "NDMI"),
        ("SAVI valid pixels", "SAVI"),
    ):
        if key == "valid_pixel_count":
            values = [period[key] for period in years]
        else:
            values = [
                period["valid_pixel_counts_by_indicator"].get(key)
                for period in years
            ]
        coverage_rows.append(
            [label, _format_number(values[0], decimals=0), _format_number(values[1], decimals=0)]
        )
    story.append(_table(coverage_rows, [75 * mm, 50 * mm, 50 * mm], styles))
    story.append(
        Paragraph(
            "The 2024 and 2025 valid-pixel counts differ; annual means may therefore "
            "represent different valid-pixel coverage.",
            styles["small"],
        )
    )

    _section(story, "Vegetation change statistics", styles)
    change_rows = [
        ["Measure", "Value"],
        ["Mean NDVI change", _format_number(change["mean_ndvi_change"], signed=True)],
        ["Minimum NDVI change", _format_number(change["minimum_ndvi_change"], signed=True)],
        ["Maximum NDVI change", _format_number(change["maximum_ndvi_change"], signed=True)],
        ["Valid pixels", _format_number(change["valid_pixel_count"], decimals=0)],
        [
            "Decline pixels / valid pixels",
            f"{change['decline']['pixel_count']:,} / "
            f"{_format_number(change['decline']['percentage_of_valid_pixels'], decimals=2)}%",
        ],
        [
            "Increase pixels / valid pixels",
            f"{change['increase']['pixel_count']:,} / "
            f"{_format_number(change['increase']['percentage_of_valid_pixels'], decimals=2)}%",
        ],
        [
            "Unchanged pixels / valid pixels",
            f"{change['unchanged']['pixel_count']:,} / "
            f"{_format_number(change['unchanged']['percentage_of_valid_pixels'], decimals=2)}%",
        ],
    ]
    story.append(_table(change_rows, [78 * mm, 97 * mm], styles))

    _section(story, "Land-cover distribution", styles)
    story.append(
        Paragraph(
            f"ESA WorldCover 2021 baseline; "
            f"{landcover['valid_pixel_count']:,} valid pixels across "
            f"{_format_number(landcover['total_area_hectares'], decimals=2)} hectares.",
            styles["body"],
        )
    )
    landcover_rows = [
        ["Class code", "Class", "Pixels", "Area (ha)", "Study area (%)"]
    ]
    for item in landcover["class_distribution"]:
        landcover_rows.append(
            [
                str(item["class_code"]),
                str(item["class_name"]),
                f"{item['pixel_count']:,}",
                _format_number(item["area_hectares"], decimals=2),
                _format_number(item["percentage_of_study_area"], decimals=2),
            ]
        )
    if len(landcover_rows) == 1:
        landcover_rows.append(["-", "No valid land-cover pixels", "0", "Unavailable", "Unavailable"])
    story.append(
        _table(landcover_rows, [21 * mm, 62 * mm, 30 * mm, 31 * mm, 31 * mm], styles)
    )

    _section(story, "AI-generated interpretation", styles)
    story.append(Paragraph(_safe_text(interpretation), styles["body"]))

    _section(story, "Tools used during the inspection", styles)
    tool_rows = [["Tool", "Status"]]
    tool_rows.extend(
        [
            [str(tool["label"]), "Available" if tool["available"] else "Unavailable"]
            for tool in tools_used
        ]
    )
    story.append(_table(tool_rows, [125 * mm, 50 * mm], styles))

    _section(story, "Methodology", styles)
    story.append(
        Paragraph(
            "Indicator means, comparison values, vegetation-change statistics, and "
            "land-cover areas are retrieved at report-generation time from KARA's "
            "existing Rasterio-based services. Raster nodata and invalid pixels are "
            "excluded. Differences are calculated as 2025 minus 2024; percentage "
            "differences use the absolute 2024 mean as the denominator and are "
            "unavailable when that baseline is zero.",
            styles["body"],
        )
    )

    _section(story, "Data limitations and scientific caveats", styles)
    story.append(
        Paragraph(
            "Land-cover classes come from ESA WorldCover 2021 and are a historical "
            "baseline, not a 2024-2025 land-cover observation. The year-specific "
            "vegetation rasters have different valid-pixel counts, as reported above. "
            "A negative NDVI change is an observed index decline only; it does not "
            "prove mining activity or establish any other cause.",
            styles["body"],
        )
    )

    _section(story, "Final observations and recommendations", styles)
    story.append(
        Paragraph(
            "Treat raster-index differences as screening observations. Verify "
            "locations of interest with field observations and independent, "
            "date-appropriate evidence before attributing causes or making "
            "operational decisions.",
            styles["body"],
        )
    )
    story.append(
        Paragraph(
            "This PDF is generated on demand and is not stored by KARA.",
            styles["small"],
        )
    )

    buffer = BytesIO()
    document = SimpleDocTemplate(
        buffer,
        pagesize=A4,
        rightMargin=_MARGIN,
        leftMargin=_MARGIN,
        topMargin=17 * mm,
        bottomMargin=20 * mm,
        title=f"KARA Inspection Report - {title}",
        author="KARA",
    )
    document.build(
        story,
        onFirstPage=_footer,
        onLaterPages=_footer,
        canvasmaker=_make_canvas,
    )
    return buffer.getvalue(), _report_filename(title, report_date)
