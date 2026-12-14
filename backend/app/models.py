"""SQLAlchemy models. Must match the "Baza de date" section of the documentation."""
from datetime import date, datetime

from sqlalchemy import (
    CheckConstraint,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    SmallInteger,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column

from .db import Base


class Route(Base):
    __tablename__ = "routes"
    route_id: Mapped[str] = mapped_column(String, primary_key=True)
    short_name: Mapped[str] = mapped_column(String)
    route_type: Mapped[int] = mapped_column(SmallInteger)  # GTFS: 0 tram, 3 bus, 11 trolleybus


class Stop(Base):
    __tablename__ = "stops"
    stop_id: Mapped[str] = mapped_column(String, primary_key=True)
    name: Mapped[str] = mapped_column(String)
    lat: Mapped[float] = mapped_column(Float)
    lon: Mapped[float] = mapped_column(Float)


class Segment(Base):
    __tablename__ = "segments"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    route_id: Mapped[str] = mapped_column(ForeignKey("routes.route_id"))
    direction_id: Mapped[int] = mapped_column(SmallInteger)
    sequence: Mapped[int] = mapped_column(Integer)
    from_stop_id: Mapped[str] = mapped_column(ForeignKey("stops.stop_id"))
    to_stop_id: Mapped[str] = mapped_column(ForeignKey("stops.stop_id"))
    length_m: Mapped[float] = mapped_column(Float)
    geometry: Mapped[str] = mapped_column(Text)  # GeoJSON LineString


class VehiclePosition(Base):
    __tablename__ = "vehicle_positions"
    # The feed repeats a position until the vehicle reports again: store each report once.
    __table_args__ = (UniqueConstraint("vehicle_id", "recorded_at"),)
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    vehicle_id: Mapped[str] = mapped_column(String, index=True)
    trip_id: Mapped[str | None] = mapped_column(String, index=True)
    route_id: Mapped[str] = mapped_column(ForeignKey("routes.route_id"))
    direction_id: Mapped[int | None] = mapped_column(SmallInteger)
    segment_id: Mapped[int | None] = mapped_column(ForeignKey("segments.id"))
    lat: Mapped[float] = mapped_column(Float)
    lon: Mapped[float] = mapped_column(Float)
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)


class SegmentSpeed(Base):
    __tablename__ = "segment_speeds"
    segment_id: Mapped[int] = mapped_column(ForeignKey("segments.id"), primary_key=True)
    hour: Mapped[int] = mapped_column(SmallInteger, primary_key=True)
    avg_speed_kmh: Mapped[float] = mapped_column(Float)
    samples: Mapped[int] = mapped_column(Integer)


class ArrivalDelay(Base):
    __tablename__ = "arrival_delays"
    __table_args__ = (UniqueConstraint("trip_id", "stop_id", "service_date"),)
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    trip_id: Mapped[str] = mapped_column(String)
    route_id: Mapped[str] = mapped_column(ForeignKey("routes.route_id"))
    stop_id: Mapped[str] = mapped_column(ForeignKey("stops.stop_id"))
    service_date: Mapped[date] = mapped_column(Date)
    delay_s: Mapped[int] = mapped_column(Integer)
    observed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class User(Base):
    __tablename__ = "users"
    __table_args__ = (CheckConstraint("role IN ('calator', 'dispecer')"),)
    uid: Mapped[str] = mapped_column(String, primary_key=True)  # Firebase uid
    email: Mapped[str] = mapped_column(String)
    role: Mapped[str] = mapped_column(String, default="calator")


class Favorite(Base):
    __tablename__ = "favorites"
    __table_args__ = (CheckConstraint("route_id IS NOT NULL OR stop_id IS NOT NULL"),)
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    uid: Mapped[str] = mapped_column(ForeignKey("users.uid"))
    route_id: Mapped[str | None] = mapped_column(ForeignKey("routes.route_id"))
    stop_id: Mapped[str | None] = mapped_column(ForeignKey("stops.stop_id"))


class Alert(Base):
    __tablename__ = "alerts"
    __table_args__ = (CheckConstraint("source IN ('dispecer', 'tpbi')"),)
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    route_id: Mapped[str | None] = mapped_column(ForeignKey("routes.route_id"))
    created_by: Mapped[str | None] = mapped_column(ForeignKey("users.uid"))
    message: Mapped[str] = mapped_column(Text)
    source: Mapped[str] = mapped_column(String)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
