from __future__ import annotations

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from .api import agent, alerts, auth, health, inventory, ml, shipments, stats, stream, telemetry, vehicles
from .config import get_settings

settings = get_settings()

app = FastAPI(
    title="Paper Trail API",
    version="0.1.0",
    description="EXCEPTIONS 2026 Path 4 · Real-time shipment tracking with audit hash chain & telemetry stream",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(HTTPException)
async def http_exception_envelope(_request: Request, exc: HTTPException) -> JSONResponse:
    return JSONResponse(
        status_code=exc.status_code,
        content={
            "error": {
                "code": f"HTTP_{exc.status_code}",
                "message": str(exc.detail),
                "details": None,
            }
        },
    )


app.include_router(health.router, prefix="/api")
app.include_router(auth.router, prefix="/api")
app.include_router(shipments.router, prefix="/api")
app.include_router(telemetry.router, prefix="/api")
app.include_router(vehicles.router, prefix="/api")
app.include_router(alerts.router, prefix="/api")
app.include_router(stats.router, prefix="/api")
app.include_router(stream.router, prefix="/api")
app.include_router(inventory.router, prefix="/api")
app.include_router(agent.router, prefix="/api")
app.include_router(ml.router, prefix="/api")
