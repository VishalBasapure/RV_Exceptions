from datetime import datetime, timezone

import bcrypt
from sqlalchemy import select
from sqlalchemy.orm import Session

from .db import SessionLocal
from .models import Location, SimState, Supplier, User, Vehicle

HUBS = [
    ("BLR", "Peenya Warehouse, Bengaluru", "WAREHOUSE", 13.0285, 77.5197),
    ("ECP", "Electronic City Hub", "HUB", 12.8452, 77.6602),
    ("WFD", "Whitefield Branch", "BRANCH", 12.9698, 77.7499),
    ("YHK", "Yelahanka Hub", "HUB", 13.1007, 77.5963),
    ("MYS", "Mysuru Branch", "BRANCH", 12.2958, 76.6394),
    ("TUM", "Tumakuru Hub", "HUB", 13.3379, 77.1173),
    ("HSN", "Hassan Branch", "BRANCH", 13.0068, 76.1004),
    ("MNG", "Mangaluru Branch", "BRANCH", 12.9141, 74.8560),
    ("HOS", "Hosur Branch", "BRANCH", 12.7409, 77.8253),
]

VEHICLES = [
    ("KA-01-TRK-01", "Darryl Philbin"),
    ("KA-01-TRK-02", "Lonny Collins"),
    ("KA-02-TRK-03", "Ravi Kumar"),
    ("KA-02-TRK-04", "Madge Madsen"),
    ("KA-03-TRK-05", "Arjun Gowda"),
    ("KA-03-TRK-06", "Jerry DiCanio"),
    ("KA-04-TRK-07", "Nate Nickerson"),
    ("KA-04-TRK-08", "Karthik Nair"),
    ("KA-05-TRK-09", "Val Johnson"),
    ("KA-05-TRK-10", "Deepak Shetty"),
    ("KA-09-TRK-11", "Matt Vance"),
    ("KA-19-TRK-12", "Suresh Rao"),
]

USERS = [
    ("dwight@dundermifflin.com", "Dwight Schrute", "ADMIN", "papertrail"),
    ("pam@dundermifflin.com", "Pam Beesly", "OPERATOR", "papertrail"),
    ("angela@dundermifflin.com", "Angela Martin", "VIEWER", "papertrail"),
]

SUPPLIERS = [
    "Dunder Mifflin Scranton Mill",
    "Hammermill Paper Co.",
    "Pendleton Paper",
]


def _hash_pw(password: str) -> str:
    return bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")


def run_seed(db: Session) -> None:
    for code, name, kind, lat, lng in HUBS:
        if not db.scalar(select(Location).where(Location.code == code)):
            db.add(Location(code=code, name=name, kind=kind, lat=lat, lng=lng))

    for truck_code, driver_name in VEHICLES:
        if not db.scalar(select(Vehicle).where(Vehicle.truck_code == truck_code)):
            db.add(Vehicle(truck_code=truck_code, driver_name=driver_name))

    for name in SUPPLIERS:
        if not db.scalar(select(Supplier).where(Supplier.name == name)):
            db.add(Supplier(name=name))

    for email, full_name, role, pw in USERS:
        if not db.scalar(select(User).where(User.email == email)):
            db.add(User(email=email, full_name=full_name, role=role, password_hash=_hash_pw(pw)))

    if not db.scalar(select(SimState).where(SimState.id == 1)):
        db.add(
            SimState(
                id=1,
                sim_now=datetime(2026, 12, 17, 10, 0, 0, tzinfo=timezone.utc),
                base_warp=60,
                speed=1.0,
                running=False,
            )
        )

    db.commit()


if __name__ == "__main__":
    with SessionLocal() as session:
        run_seed(session)
        print("Seeded hubs, vehicles, suppliers, demo users, and sim_state.")
