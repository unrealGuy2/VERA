# VERA

Vegetation & Environmental Reconnaissance Agent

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

The inspection agent uses Google's Gemini API function calling and defaults
to `gemini-2.5-flash`. It requires a Gemini API key; no key is included in
this repository. In `backend/`, create a local environment file:

```powershell
Copy-Item .env.example .env
```

Set `GEMINI_API_KEY` in `backend/.env` before starting the API. You may set
`GEMINI_MODEL` there to use a different model that supports function calling.
Google has deprecated `gemini-2.5-flash`; API requests for existing projects
are routed to `gemini-3.5-flash-lite`. For projects that cannot use that model
alias, set `GEMINI_MODEL=gemini-3.5-flash-lite`.
The agent calls the existing raster analysis services before producing
findings. Requests and results are not persisted by VERA.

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
