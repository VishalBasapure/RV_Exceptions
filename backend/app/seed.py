from datetime import datetime, timezone

import bcrypt
from sqlalchemy import select
from sqlalchemy.orm import Session

from .db import SessionLocal
from .models import InventoryLevel, Location, SimState, Supplier, User, Vehicle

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


INVENTORY_SEEDS = [
    # (location_code, sku, on_hand, reserved, daily_demand, demand_std, safety, rop, target, lead_hours)
    ("BLR", "COPY-20LB", 190, 10, 90.0, 12.0, 110, 245, 600, 36.0),
    ("BLR", "CARDSTOCK-80LB", 120, 10, 45.0, 7.0, 60, 130, 350, 36.0),
    ("BLR", "GLOSSY-BROCHURE", 340, 20, 40.0, 6.0, 50, 110, 450, 36.0),
    ("BLR", "LEGAL-85X14", 280, 10, 30.0, 5.0, 45, 90, 350, 36.0),
    ("BLR", "RECYCLED-100", 0, 0, 35.0, 6.0, 50, 105, 300, 36.0),
    ("MYS", "COPY-20LB", 38, 8, 28.0, 5.5, 25, 65, 200, 18.0),
    ("MYS", "CARDSTOCK-80LB", 74, 4, 12.0, 2.5, 15, 35, 120, 18.0),
    ("ECP", "COPY-20LB", 52, 12, 34.0, 6.0, 28, 70, 240, 12.0),
    ("ECP", "GLOSSY-BROCHURE", 14, 4, 18.0, 3.5, 18, 40, 140, 12.0),
    ("WFD", "RECYCLED-100", 110, 10, 24.0, 4.0, 22, 55, 180, 12.0),
    ("WFD", "COPY-20LB", 145, 15, 30.0, 5.0, 25, 65, 220, 12.0),
    ("TUM", "CARDSTOCK-80LB", 22, 6, 16.0, 3.0, 16, 40, 130, 20.0),
    ("HSN", "GLOSSY-BROCHURE", 19, 3, 15.0, 3.0, 15, 38, 120, 24.0),
    ("MNG", "LEGAL-85X14", 68, 8, 14.0, 2.5, 18, 45, 140, 30.0),
    ("HOS", "COPY-20LB", 92, 10, 22.0, 4.0, 20, 50, 170, 16.0),
    ("YHK", "CARDSTOCK-80LB", 0, 0, 14.0, 3.0, 14, 34, 110, 12.0),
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

    db.flush()
    locs_by_code = {loc.code: loc for loc in db.scalars(select(Location))}
    for loc_code, sku, on_hand, reserved, demand, std, safety, rop, target, lead_h in INVENTORY_SEEDS:
        loc = locs_by_code.get(loc_code)
        if not loc:
            continue
        exists = db.scalar(
            select(InventoryLevel).where(InventoryLevel.location_id == loc.id, InventoryLevel.product_sku == sku)
        )
        if not exists:
            db.add(
                InventoryLevel(
                    location_id=loc.id,
                    product_sku=sku,
                    on_hand_cases=on_hand,
                    reserved_cases=reserved,
                    daily_demand_cases=demand,
                    demand_std_cases=std,
                    safety_stock_cases=safety,
                    reorder_point_cases=rop,
                    target_stock_cases=target,
                    lead_time_hours=lead_h,
                )
            )

    db.commit()


if __name__ == "__main__":
    with SessionLocal() as session:
        run_seed(session)
        print("Seeded hubs, vehicles, suppliers, demo users, and sim_state.")
