"""Initial Paper Trail PostgreSQL 16 schema

Revision ID: 0001_initial
Revises:
Create Date: 2026-12-17
"""

from alembic import op

revision = "0001_initial"
down_revision = None
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("CREATE EXTENSION IF NOT EXISTS pgcrypto;")
    op.execute("CREATE SEQUENCE IF NOT EXISTS tracking_code_seq START 1;")

    op.execute(
        """
        CREATE TABLE locations (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          code text UNIQUE NOT NULL,
          name text NOT NULL,
          kind text NOT NULL CHECK (kind IN ('WAREHOUSE','HUB','BRANCH','SUPPLIER_SITE')),
          lat double precision NOT NULL CHECK (lat BETWEEN -90 AND 90),
          lng double precision NOT NULL CHECK (lng BETWEEN -180 AND 180),
          created_at timestamptz NOT NULL DEFAULT now()
        );
        """
    )

    op.execute(
        """
        CREATE TABLE users (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          firebase_uid text UNIQUE NULL,
          email text UNIQUE NOT NULL,
          password_hash text NULL,
          full_name text NOT NULL,
          role text NOT NULL CHECK (role IN ('ADMIN','OPERATOR','VIEWER')),
          branch_id uuid NULL REFERENCES locations(id),
          created_at timestamptz NOT NULL DEFAULT now()
        );
        """
    )

    op.execute(
        """
        CREATE TABLE suppliers (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          name text UNIQUE NOT NULL,
          created_at timestamptz NOT NULL DEFAULT now()
        );
        """
    )

    op.execute(
        """
        CREATE TABLE vehicles (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          truck_code text UNIQUE NOT NULL,
          driver_name text NOT NULL,
          created_at timestamptz NOT NULL DEFAULT now()
        );
        """
    )

    op.execute(
        """
        CREATE TABLE sim_state (
          id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
          sim_now timestamptz NOT NULL,
          base_warp integer NOT NULL DEFAULT 60 CHECK (base_warp > 0),
          speed numeric(4,2) NOT NULL DEFAULT 1.0 CHECK (speed > 0),
          running boolean NOT NULL DEFAULT false,
          updated_at timestamptz NOT NULL DEFAULT now()
        );
        """
    )

    op.execute(
        """
        CREATE TABLE shipments (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          tracking_code text UNIQUE NOT NULL,
          origin_id uuid NOT NULL REFERENCES locations(id),
          destination_id uuid NOT NULL REFERENCES locations(id),
          supplier_id uuid NULL REFERENCES suppliers(id),
          vehicle_id uuid NULL REFERENCES vehicles(id),
          priority text NOT NULL DEFAULT 'STANDARD' CHECK (priority IN ('STANDARD','RUSH','CRITICAL')),
          product_sku text NOT NULL,
          quantity_cases int NOT NULL CHECK (quantity_cases > 0),
          weight_kg numeric(10,2) NOT NULL CHECK (weight_kg > 0),
          transport_mode text NOT NULL DEFAULT 'ROAD' CHECK (transport_mode IN ('ROAD','RAIL','AIR','SEA')),
          route_key text NULL,
          promised_at timestamptz NOT NULL,
          planned_distance_km numeric(10,2) NOT NULL CHECK (planned_distance_km >= 0),
          expected_ping_seconds int NOT NULL DEFAULT 30 CHECK (expected_ping_seconds > 0),
          data_source text NOT NULL CHECK (data_source IN ('SIMULATED','MANUAL','DEVICE','API')),
          sim_controlled boolean NOT NULL DEFAULT false,
          current_status text NOT NULL DEFAULT 'ORDER_PLACED' CHECK (current_status IN
            ('ORDER_PLACED','PACKED_AT_WAREHOUSE','IN_TRANSIT','OUT_FOR_DELIVERY','DELIVERED','EXCEPTION','CANCELLED')),
          resume_status text NULL CHECK (resume_status IS NULL OR resume_status IN
            ('ORDER_PLACED','PACKED_AT_WAREHOUSE','IN_TRANSIT','OUT_FOR_DELIVERY')),
          exception_type text NULL CHECK (exception_type IS NULL OR exception_type IN
            ('DELAY','BREAKDOWN','WEATHER','WAREHOUSE_ISSUE','OTHER')),
          current_lat double precision NULL,
          current_lng double precision NULL,
          speed_kmh numeric(6,2) NULL,
          heading_deg numeric(5,2) NULL,
          route_progress_km numeric(10,2) NOT NULL DEFAULT 0,
          deviation_km numeric(8,3) NULL,
          distance_travelled_km numeric(10,2) NOT NULL DEFAULT 0,
          last_telemetry_at timestamptz NULL,
          telemetry_stale boolean NOT NULL DEFAULT false,
          signal_lost boolean NOT NULL DEFAULT false,
          last_event_at timestamptz NULL,
          last_shipment_seq int NOT NULL DEFAULT 0,
          last_event_hash text NULL,
          delivered_at timestamptz NULL,
          sla_risk_pct smallint NULL CHECK (sla_risk_pct BETWEEN 0 AND 100),
          health_score smallint NULL CHECK (health_score BETWEEN 0 AND 100),
          health_band text NULL CHECK (health_band IN ('HEALTHY','WATCH','AT_RISK')),
          health_reasons jsonb NOT NULL DEFAULT '[]'::jsonb,
          archived_at timestamptz NULL,
          created_by uuid NULL REFERENCES users(id),
          created_at timestamptz NOT NULL DEFAULT now(),
          updated_at timestamptz NOT NULL DEFAULT now(),
          CHECK (origin_id <> destination_id)
        );
        CREATE INDEX ix_ship_status ON shipments(current_status) WHERE archived_at IS NULL;
        CREATE INDEX ix_ship_health ON shipments(health_band) WHERE archived_at IS NULL;
        CREATE INDEX ix_ship_priority ON shipments(priority) WHERE archived_at IS NULL;
        CREATE INDEX ix_ship_vehicle ON shipments(vehicle_id) WHERE archived_at IS NULL;
        CREATE INDEX ix_ship_source ON shipments(data_source, archived_at);
        CREATE INDEX ix_ship_active ON shipments(last_telemetry_at)
          WHERE current_status NOT IN ('DELIVERED','CANCELLED') AND archived_at IS NULL;
        """
    )

    op.execute(
        """
        CREATE TABLE shipment_events (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          seq bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
          shipment_id uuid NOT NULL REFERENCES shipments(id),
          shipment_seq int NOT NULL CHECK (shipment_seq > 0),
          event_type text NOT NULL CHECK (event_type IN
            ('ORDER_PLACED','PACKED','DISPATCHED','GPS_MILESTONE','ARRIVED_AT_HUB','DEPARTED_HUB',
             'OUT_FOR_DELIVERY','DELIVERED','EXCEPTION_RAISED','EXCEPTION_RESOLVED','CANCELLED','NOTE')),
          channel text NOT NULL CHECK (channel IN ('WAREHOUSE_SCAN','GPS_TELEMETRY','OPERATOR','INCIDENT_REPORT','SYSTEM')),
          occurred_at timestamptz NOT NULL,
          recorded_at timestamptz NOT NULL DEFAULT now(),
          lat double precision NULL CHECK (lat IS NULL OR lat BETWEEN -90 AND 90),
          lng double precision NULL CHECK (lng IS NULL OR lng BETWEEN -180 AND 180),
          location_name text NULL,
          location_id uuid NULL REFERENCES locations(id),
          status_after text NOT NULL CHECK (status_after IN
            ('ORDER_PLACED','PACKED_AT_WAREHOUSE','IN_TRANSIT','OUT_FOR_DELIVERY','DELIVERED','EXCEPTION','CANCELLED')),
          is_late boolean NOT NULL DEFAULT false,
          source text NOT NULL CHECK (source IN ('SIMULATED','MANUAL','DEVICE','API')),
          actor_id uuid NULL REFERENCES users(id),
          actor_label text NULL,
          idempotency_key text NOT NULL,
          payload jsonb NOT NULL DEFAULT '{}'::jsonb,
          prev_hash text NOT NULL,
          event_hash text NOT NULL,
          UNIQUE (shipment_id, shipment_seq),
          UNIQUE (shipment_id, idempotency_key)
        );
        CREATE INDEX ix_events_ship_time ON shipment_events(shipment_id, occurred_at);

        CREATE OR REPLACE FUNCTION prevent_shipment_event_mutation()
        RETURNS trigger AS $$
        BEGIN
          RAISE EXCEPTION 'shipment_events is append-only (operation: %)', TG_OP;
        END;
        $$ LANGUAGE plpgsql;

        CREATE TRIGGER trg_shipment_events_immutable
        BEFORE UPDATE OR DELETE ON shipment_events
        FOR EACH ROW EXECUTE FUNCTION prevent_shipment_event_mutation();
        """
    )

    op.execute(
        """
        CREATE TABLE telemetry_points (
          id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
          shipment_id uuid NOT NULL REFERENCES shipments(id),
          vehicle_id uuid NOT NULL REFERENCES vehicles(id),
          device_seq bigint NOT NULL,
          recorded_at timestamptz NOT NULL,
          received_at timestamptz NOT NULL DEFAULT now(),
          lat double precision NOT NULL CHECK (lat BETWEEN -90 AND 90),
          lng double precision NOT NULL CHECK (lng BETWEEN -180 AND 180),
          speed_kmh numeric(6,2) NULL,
          heading_deg numeric(5,2) NULL,
          route_progress_km numeric(10,2) NULL,
          deviation_km numeric(8,3) NULL,
          humidity_pct numeric(5,2) NULL,
          temp_c numeric(5,2) NULL,
          source text NOT NULL CHECK (source IN ('SIMULATED','MANUAL','DEVICE','API')),
          is_replayed boolean NOT NULL DEFAULT false,
          UNIQUE (shipment_id, vehicle_id, device_seq)
        );
        CREATE INDEX ix_tele_ship_time ON telemetry_points(shipment_id, recorded_at DESC);
        CREATE INDEX ix_tele_received ON telemetry_points(received_at);
        """
    )

    op.execute(
        """
        CREATE TABLE rejected_events (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          shipment_id uuid NULL REFERENCES shipments(id),
          attempted_event_type text NULL,
          attempted_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
          reason_code text NOT NULL CHECK (reason_code IN
            ('INVALID_TRANSITION','FUTURE_TIMESTAMP','TERMINAL_STATE','VALIDATION')),
          reason_detail text NOT NULL,
          source text NOT NULL CHECK (source IN ('SIMULATED','MANUAL','DEVICE','API')),
          received_at timestamptz NOT NULL DEFAULT now()
        );
        CREATE INDEX ix_rejected_ship_time ON rejected_events(shipment_id, received_at DESC);
        """
    )

    op.execute(
        """
        CREATE TABLE alerts (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          shipment_id uuid NOT NULL REFERENCES shipments(id),
          alert_type text NOT NULL CHECK (alert_type IN
            ('DELAY_RISK','DELAYED','SIGNAL_LOST','EXCEPTION_OPEN','IDLE','ROUTE_DEVIATION','HUMIDITY','DATA_QUALITY')),
          severity text NOT NULL CHECK (severity IN ('INFO','WARNING','CRITICAL')),
          status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','ACKNOWLEDGED','RESOLVED')),
          title text NOT NULL,
          explanation text NOT NULL,
          evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
          opened_at timestamptz NOT NULL,
          acknowledged_by uuid NULL REFERENCES users(id),
          acknowledged_at timestamptz NULL,
          resolved_at timestamptz NULL,
          resolution text NULL CHECK (resolution IN ('AUTO','MANUAL'))
        );
        CREATE UNIQUE INDEX ux_alert_open ON alerts(shipment_id, alert_type) WHERE status <> 'RESOLVED';
        CREATE INDEX ix_alerts_status_sev ON alerts(status, severity, opened_at DESC);
        """
    )


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS alerts;")
    op.execute("DROP TABLE IF EXISTS rejected_events;")
    op.execute("DROP TABLE IF EXISTS telemetry_points;")
    op.execute("DROP TRIGGER IF EXISTS trg_shipment_events_immutable ON shipment_events;")
    op.execute("DROP FUNCTION IF EXISTS prevent_shipment_event_mutation();")
    op.execute("DROP TABLE IF EXISTS shipment_events;")
    op.execute("DROP TABLE IF EXISTS shipments;")
    op.execute("DROP TABLE IF EXISTS sim_state;")
    op.execute("DROP TABLE IF EXISTS vehicles;")
    op.execute("DROP TABLE IF EXISTS suppliers;")
    op.execute("DROP TABLE IF EXISTS users;")
    op.execute("DROP TABLE IF EXISTS locations;")
    op.execute("DROP SEQUENCE IF EXISTS tracking_code_seq;")
