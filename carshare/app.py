import os
import secrets
import sqlite3
import time
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated, Literal

from fastapi import Depends, FastAPI, Request, Response
from fastapi.openapi.docs import get_swagger_ui_html
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, Field, field_validator

from . import accounts, fleet, rentals
from .storage import Database

WEB = Path(__file__).with_name("web")
SESSION_SECONDS = 8 * 3600


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class Login(Input):
    email: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=1, max_length=128)


class Reservation(Input):
    vehicle_id: int = Field(gt=0, strict=True)


class NewVehicle(Input):
    model: str = Field(min_length=2, max_length=60)
    plate: str = Field(min_length=5, max_length=16)
    category: Literal["economy", "comfort", "crossover"]
    location: str = Field(min_length=2, max_length=100)
    rate: int = Field(gt=0, le=100000, strict=True)

    @field_validator("plate", mode="before")
    @classmethod
    def normalize_plate(cls, value):
        if isinstance(value, str):
            return " ".join(value.upper().split())
        return value


class Maintenance(Input):
    maintenance: bool = Field(strict=True)


class Error(BaseModel):
    detail: str


class User(BaseModel):
    id: int
    name: str
    email: str
    role: Literal["driver", "operator"]


class Session(BaseModel):
    token: str
    user: User


class Vehicle(NewVehicle):
    id: int
    maintenance: bool
    status: Literal["available", "reserved", "active", "maintenance"]


class Rental(BaseModel):
    id: int
    vehicle_id: int
    status: Literal["reserved", "active", "finished", "cancelled", "expired"]
    rate: int
    reserved_at: int
    expires_at: int
    started_at: int | None
    closed_at: int | None
    minutes: int | None
    total: int | None


class HistoryItem(Rental):
    model: str
    plate: str


def create_app(path=None, clock=None):
    db = Database(path or os.environ.get("CARSHARE_DB", "data/carsharing.sqlite3"))
    clock = clock or (lambda: int(time.time()))

    @asynccontextmanager
    async def lifespan(_app):
        db.initialize()
        accounts.seed(db)
        yield

    app = FastAPI(title="Парк — API каршеринга", version="1.0.0", lifespan=lifespan, docs_url=None,
                  responses={422: {"model": Error}, 503: {"model": Error}})
    bearer = HTTPBearer(auto_error=False)

    @app.exception_handler(rentals.RuleError)
    def rule_error(_request, exc):
        return JSONResponse({"detail": exc.message}, status_code=exc.status)

    @app.exception_handler(RequestValidationError)
    def validation_error(_request, _exc):
        return JSONResponse({"detail": "Проверьте значения полей."}, status_code=422)

    @app.exception_handler(sqlite3.OperationalError)
    def storage_error(_request, exc):
        if getattr(exc, "sqlite_errorcode", 0) & 255 in {sqlite3.SQLITE_BUSY, sqlite3.SQLITE_LOCKED}:
            return JSONResponse({"detail": "Хранилище занято. Повторите запрос."}, status_code=503)
        raise exc

    @app.middleware("http")
    async def headers(request: Request, call_next):
        response = await call_next(request)
        if request.url.path.startswith("/api/"):
            response.headers["Cache-Control"] = "no-store"
        response.headers["X-Content-Type-Options"] = "nosniff"
        return response

    def current(credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)]):
        if credentials:
            with db.connect() as conn:
                user = conn.execute(
                    "SELECT u.id,u.name,u.email,u.role FROM users u JOIN sessions s ON s.user_id=u.id "
                    "WHERE s.token_hash=? AND s.expires_at>?",
                    (accounts.token_hash(credentials.credentials), clock()),
                ).fetchone()
            if user:
                return dict(user)
        raise rentals.RuleError(401, "Войдите в систему.")

    def role(required):
        def check(user=Depends(current)):
            if user["role"] != required:
                raise rentals.RuleError(403, "Операция недоступна для вашей роли.")
            return user
        return check

    driver = role("driver")
    operator = role("operator")
    private = {401: {"model": Error}}
    restricted = {**private, 403: {"model": Error}}
    changes = {**restricted, 404: {"model": Error}, 409: {"model": Error}}

    @app.get("/api/health")
    def health():
        with db.connect() as conn:
            conn.execute("SELECT 1 FROM vehicles").fetchone()
        return {"status": "ok"}

    @app.get("/api/vehicles", response_model=list[Vehicle])
    def vehicles():
        return fleet.catalog(db, clock())

    @app.post("/api/sessions", response_model=Session, responses=private)
    def login(payload: Login):
        with db.connect() as conn:
            row = conn.execute("SELECT * FROM users WHERE email=?", (payload.email.lower(),)).fetchone()
        if row is None or not accounts.matches(payload.password, row["password"]):
            raise rentals.RuleError(401, "Неверная почта или пароль.")
        token = secrets.token_urlsafe(32)
        with db.connect(write=True) as conn:
            now = clock()
            conn.execute("DELETE FROM sessions WHERE expires_at<=?", (now,))
            conn.execute("INSERT INTO sessions VALUES(?,?,?)",
                         (accounts.token_hash(token), row["id"], now + SESSION_SECONDS))
        return {"token": token, "user": dict(row)}

    @app.delete("/api/sessions/current", status_code=204, responses=private)
    def logout(credentials=Depends(bearer), _user=Depends(current)):
        with db.connect(write=True) as conn:
            conn.execute("DELETE FROM sessions WHERE token_hash=?", (accounts.token_hash(credentials.credentials),))
        return Response(status_code=204)

    @app.get("/api/me", response_model=User, responses=private)
    def profile(user=Depends(current)):
        return user

    @app.get("/api/rentals", response_model=list[HistoryItem], responses=restricted)
    def history(user=Depends(driver)):
        with db.connect() as conn:
            rows = conn.execute(
                "SELECT r.*,v.model,v.plate FROM rentals r JOIN vehicles v ON v.id=r.vehicle_id "
                "WHERE r.user_id=? ORDER BY r.id DESC", (user["id"],)
            ).fetchall()
        now = clock()
        result = []
        for row in rows:
            item = dict(row)
            if item["status"] == "reserved" and item["expires_at"] <= now:
                item.update(status="expired", closed_at=item["expires_at"])
            result.append(item)
        return result

    @app.post("/api/rentals", status_code=201, response_model=Rental, responses=changes)
    def book(payload: Reservation, user=Depends(driver)):
        return rentals.reserve(db, user["id"], payload.vehicle_id, clock)

    @app.post("/api/rentals/{rental_id}/{action}", response_model=Rental, responses=changes)
    def change(rental_id: int, action: Literal["start", "finish", "cancel"], user=Depends(driver)):
        return rentals.transition(db, user["id"], rental_id, action, clock)

    @app.post("/api/fleet", status_code=201, response_model=Vehicle, responses=changes)
    def create_vehicle(payload: NewVehicle, _user=Depends(operator)):
        return fleet.add_vehicle(db, payload)

    @app.patch("/api/fleet/{vehicle_id}", status_code=204, responses=changes)
    def maintenance(vehicle_id: int, payload: Maintenance, _user=Depends(operator)):
        fleet.set_maintenance(db, vehicle_id, payload.maintenance, clock)
        return Response(status_code=204)

    @app.get("/docs", include_in_schema=False)
    def api_docs(request: Request):
        root = request.scope.get("root_path", "").rstrip("/")
        return get_swagger_ui_html(
            openapi_url=root + app.openapi_url,
            title=app.title + " — документация",
            swagger_js_url=root + "/assets/swagger/swagger-ui-bundle.js",
            swagger_css_url=root + "/assets/swagger/swagger-ui.css",
            swagger_favicon_url="data:,",
            swagger_ui_parameters={"validatorUrl": None},
        )

    @app.get("/", include_in_schema=False)
    def home():
        return FileResponse(WEB / "index.html")

    app.mount("/assets", StaticFiles(directory=WEB), name="assets")
    return app


app = create_app()
