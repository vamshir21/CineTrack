"""
CineTrack FastAPI backend entry point.
"""
import logging
import os
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from backend.config import APP_DATA_DIR, ARTWORK_DIR, LOG_PATH, DEFAULT_SETTINGS

# ── Logging setup ──────────────────────────────────────────────────────────────
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
    handlers=[
        logging.StreamHandler(),
        logging.FileHandler(str(LOG_PATH)),
    ],
)
logger = logging.getLogger(__name__)


# ── Lifespan ───────────────────────────────────────────────────────────────────
@asynccontextmanager
async def lifespan(app: FastAPI):
    # Ensure directories exist
    APP_DATA_DIR.mkdir(parents=True, exist_ok=True)
    ARTWORK_DIR.mkdir(parents=True, exist_ok=True)

    # Init DB tables
    from backend.database import init_db
    init_db()

    # Seed default settings
    from backend.database import SessionLocal
    from backend.models import Settings
    db = SessionLocal()
    try:
        for key, value in DEFAULT_SETTINGS.items():
            if not db.query(Settings).filter(Settings.key == key).first():
                db.add(Settings(key=key, value=value))
        db.commit()
    finally:
        db.close()

    logger.info("CineTrack backend started. DB: %s", APP_DATA_DIR / "cinetrack.db")

    # Start mDNS broadcaster for cinema.local
    from backend.services.mdns_service import start_mdns, stop_mdns
    start_mdns(port=8088, hostname="cinema.local")

    yield

    stop_mdns()
    logger.info("CineTrack backend shutting down.")


# ── App ────────────────────────────────────────────────────────────────────────
app = FastAPI(
    title="CineTrack API",
    description="Netflix-style local media center backend",
    version="1.0.0",
    lifespan=lifespan,
)

# CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Static files for cached artwork
app.mount("/api/images", StaticFiles(directory=str(ARTWORK_DIR), html=False), name="images")

# ── Routers ────────────────────────────────────────────────────────────────────
from backend.routers import media, playback, tmdb, settings, search, watchlist, scanner, profiles, stream, lan  # noqa: E402

app.include_router(media.router)
app.include_router(scanner.router)
app.include_router(tmdb.router)
app.include_router(settings.router)
app.include_router(search.router)
app.include_router(watchlist.router)
app.include_router(playback.router)
app.include_router(profiles.router)
app.include_router(stream.router)
app.include_router(lan.router)


# ── Health check ─────────────────────────────────────────────────────────────
@app.get("/health")
def health():
    return {"status": "healthy"}


# ── Frontend static files & SPA routing ─────────────────────────────────────────
from fastapi.responses import FileResponse

frontend_dist = os.path.join(os.path.dirname(__file__), '..', 'frontend', 'dist')
assets_dir = os.path.join(frontend_dist, 'assets')
if os.path.exists(assets_dir):
    app.mount('/assets', StaticFiles(directory=assets_dir), name='assets')


@app.get("/{full_path:path}")
def serve_frontend(full_path: str):
    if full_path.startswith("api/") or full_path == "api":
        raise HTTPException(status_code=404, detail="API endpoint not found")
    # Resolve the requested asset and ensure it remains inside the built
    # frontend directory. This prevents path traversal through the SPA route.
    frontend_root = Path(frontend_dist).resolve()
    requested_path = (frontend_root / full_path).resolve()
    try:
        requested_path.relative_to(frontend_root)
    except ValueError:
        raise HTTPException(status_code=404, detail="File not found")

    if full_path and requested_path.is_file():
        return FileResponse(str(requested_path))
    index_file = os.path.join(frontend_dist, 'index.html')
    if os.path.exists(index_file):
        return FileResponse(index_file)
    return {"status": "ok", "app": "CineTrack", "version": "1.0.0"}

