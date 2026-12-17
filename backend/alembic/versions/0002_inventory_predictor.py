"""Checkpoint 2 Inventory Predictor tables

Revision ID: 0002_inventory_predictor
Revises: 0001_initial
Create Date: 2026-12-17
"""

from alembic import op

revision = "0002_inventory_predictor"
down_revision = "0001_initial"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE inventory_levels (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          location_id uuid NOT NULL REFERENCES locations(id),
          product_sku text NOT NULL,
          on_hand_cases int NOT NULL CHECK (on_hand_cases >= 0),
          reserved_cases int NOT NULL DEFAULT 0 CHECK (reserved_cases >= 0),
          daily_demand_cases numeric(8,2) NOT NULL CHECK (daily_demand_cases > 0),
          demand_std_cases numeric(8,2) NOT NULL DEFAULT 2.0 CHECK (demand_std_cases >= 0),
          reorder_point_cases int NOT NULL,
          safety_stock_cases int NOT NULL,
          target_stock_cases int NOT NULL CHECK (target_stock_cases > 0),
          lead_time_hours numeric(6,2) NOT NULL DEFAULT 24.0 CHECK (lead_time_hours > 0),
          updated_at timestamptz NOT NULL DEFAULT now(),
          UNIQUE (location_id, product_sku)
        );
        CREATE INDEX ix_inv_loc ON inventory_levels(location_id);

        CREATE TABLE restock_orders (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          location_id uuid NOT NULL REFERENCES locations(id),
          source_location_id uuid NOT NULL REFERENCES locations(id),
          product_sku text NOT NULL,
          recommended_cases int NOT NULL CHECK (recommended_cases > 0),
          status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','DISPATCHED','DISMISSED')),
          shipment_id uuid NULL REFERENCES shipments(id),
          rationale text NOT NULL,
          created_by uuid NULL REFERENCES users(id),
          created_at timestamptz NOT NULL DEFAULT now(),
          updated_at timestamptz NOT NULL DEFAULT now()
        );
        CREATE INDEX ix_restock_status ON restock_orders(status, created_at DESC);
        """
    )


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS restock_orders;")
    op.execute("DROP TABLE IF EXISTS inventory_levels;")
