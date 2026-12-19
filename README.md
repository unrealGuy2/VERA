# KARA

KARA — AI-Powered Geospatial Environmental Reconnaissance

## Prerequisites

- Node.js and npm
- Python 3.10 or newer

## Frontend

```powershell
cd frontend
npm install
Copy-Item .env.example .env.local
npm run dev
```

Open <http://localhost:3000>. The frontend proxies requests under `/api` to
the backend. `BACKEND_URL` can be set in `frontend/.env.local`; it defaults to
`http://127.0.0.1:8000`.

Set `NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN` in `frontend/.env.local` to enable the
Mapbox basemap. Without it, the map shows an approximate boundary schematic
without map tiles.

## Backend

In a second terminal:

```powershell
cd backend
py -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
python -m uvicorn app.main:app --reload
```

The health endpoint is available at <http://127.0.0.1:8000/health> and through
the frontend proxy at <http://localhost:3000/api/health>.

## AI inspections

The inspection agent uses the OpenAI Python SDK to call DeepSeek's
OpenAI-compatible Chat Completions API at `https://api.deepseek.com`. It
defaults to `deepseek-v4-pro` and requires a DeepSeek API key; no key is
included in this repository. In `backend/`, create a local environment file:

```powershell
Copy-Item .env.example .env
```

Set `DEEPSEEK_API_KEY` in `backend/.env` before starting the API. You may set
`DEEPSEEK_MODEL` or `DEEPSEEK_BASE_URL` there to override the defaults. The
agent disables DeepSeek thinking mode for its tool-call cycle so the initial
required geospatial function call remains supported.
The agent calls the existing raster analysis services before producing
findings. Requests and results are not persisted by KARA.

## Inspection PDF reports

After an inspection completes, use **Download PDF report** in the inspection
workspace. The backend exposes `POST /api/inspections/report`, which generates
the PDF in memory using fresh measurements from the existing raster services.
Reports are not stored by KARA.

## Geospatial data

The supplied GeoTIFFs are stored in `backend/data/sentinel2/` and
`backend/data/landcover/`; raster files are excluded from Git. Dataset status is
available at `GET /api/geospatial/status`. Analysis endpoints are
`/api/geospatial/vegetation/2024`, `/api/geospatial/vegetation/2025`,
`/api/geospatial/vegetation/compare`, `/api/geospatial/change`, and
`/api/geospatial/landcover`.

Run backend tests from `backend/`:

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
```

## Earth visualization

The landing page renders an interactive, textured 3D Earth with Three.js. It
uses locally served Earth surface, relief, specular, and cloud textures from the
[official Three.js planet examples](https://github.com/mrdoob/three.js/tree/dev/examples/textures/planets),
and follows a scroll-driven journey from Africa to West Africa, Nigeria, and the
Plateau study area. The globe's Plateau marker denotes an approximate study
center, not an authoritative boundary.

The globe and the Mapbox study-area map each use their own WebGL context. To keep
them from competing, the globe's render loop pauses while the landing journey is
outside the viewport or the browser tab is hidden, and it disposes its geometry,
materials, textures, and renderer on unmount. The Mapbox map is created once on a
dedicated empty container, resizes with it, and reports style, tile, token, and
WebGL context-loss errors in the map panel.

## Temporary hackathon deployment

Render Free has an ephemeral filesystem. Before Uvicorn starts, the native
Python service downloads and verifies the private release asset using
`backend/app/dataset_bootstrap.py`, then places the four GeoTIFFs under
`backend/data/`. The data files remain excluded from Git.

The local release asset is
`backend/deployment-assets/vera-geospatial-data.zip`. Its SHA-256 is
`4fbedab30016b0a58058ae403c07eb72741dbd7f57eb20826d8b014a8c4e3897`.
The archive contains:

```text
sentinel2/VERA_2024_Indices.tif
sentinel2/VERA_2025_Indices.tif
sentinel2/VERA_Vegetation_Change.tif
landcover/VERA_LandCover_2021.tif
```

The existing `unrealGuy2/VERA` repository is public; do not upload the data
there. The archive is published as release `v1.0.0` in the separate **private**
repository `unrealGuy2/vera-geospatial-data`. Release assets are external
copies of the private data even though they are not Git commits.

Create a fine-grained token in GitHub Settings → Developer settings →
Personal access tokens, restricted to this repository with **Contents:
Read-only**. Store it only in Render as `GITHUB_DATA_TOKEN`; never put it in
Git or Vercel.

Create a Render Free **Python** web service from this repository with root
directory `backend`. The deployment settings are in `render.yaml`:

- Build: `python -m pip install -r requirements.txt`
- Start: `python -m app.dataset_bootstrap && python -m uvicorn app.main:app --host 0.0.0.0 --port $PORT --workers 1`
- Health check: `/health`
- Python: `3.13.16`

Set these Render environment variables:

```text
GITHUB_DATA_REPOSITORY=unrealGuy2/vera-geospatial-data
GITHUB_DATA_RELEASE_TAG=v1.0.0
GITHUB_DATA_ASSET=vera-geospatial-data.zip
GITHUB_DATA_SHA256=4fbedab30016b0a58058ae403c07eb72741dbd7f57eb20826d8b014a8c4e3897
GITHUB_DATA_TOKEN=<fine-grained read-only token>
DEEPSEEK_API_KEY=<DeepSeek key>
DEEPSEEK_MODEL=deepseek-v4-pro
DEEPSEEK_BASE_URL=https://api.deepseek.com
VERA_API_DOCS=false
PYTHON_VERSION=3.13.16
```

Render supplies `PORT`. The data bootstrap runs at process start, so a failed
download or validation prevents the API from serving. Render Free can restart
or spin down the service; each fresh process downloads the archive again. A
five-minute UptimeRobot GET to `/health` prevents the 15-minute idle spin-down,
but uses about 720 of the workspace's 750 Free instance-hours in a 30-day
month. Also check `/api/geospatial/status` after deployment; `/health` alone
does not report dataset availability.

In Vercel Project Settings → Environment Variables, set `BACKEND_URL` to the
Render service origin, such as `https://vera-backend.onrender.com`, without a
trailing slash. Redeploy the frontend after changing it. The existing Next.js
rewrites proxy `/api/...` requests. `NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN` is
optional and must be a public Mapbox token.
