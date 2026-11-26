-- =====================================================================
-- TOPIC: Relational data modelling + multi-tenancy (shared schema, tenant_id column)
--
-- Every tenant-owned table carries tenant_id. Postgres Row-Level Security (RLS)
-- then guarantees a query can only ever see rows of the tenant set in
-- the session variable app.tenant_id -- even if a developer forgets a WHERE clause.
-- =====================================================================

CREATE TABLE tenants (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL,
  plan        text NOT NULL DEFAULT 'free' CHECK (plan IN ('free', 'pro', 'enterprise')),
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  email          text NOT NULL,
  password_hash  text NOT NULL,
  role           text NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member')),
  created_at     timestamptz NOT NULL DEFAULT now()
);
-- Email is globally unique (login does not know the tenant yet). lower() = case-insensitive.
CREATE UNIQUE INDEX users_email_uq ON users (lower(email));
CREATE INDEX users_tenant_idx ON users (tenant_id);

CREATE TABLE clusters (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name        text NOT NULL,
  provider    text NOT NULL CHECK (provider IN ('aws', 'gcp', 'azure', 'onprem')),
  region      text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, name)
);

-- Fact table: one row per (cluster, namespace, day) usage event after pricing.
CREATE TABLE cost_records (
  id               bigserial PRIMARY KEY,
  tenant_id        uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  cluster_id       uuid NOT NULL REFERENCES clusters(id) ON DELETE CASCADE,
  namespace        text NOT NULL,
  usage_date       date NOT NULL,
  cpu_core_hours   numeric(14,4) NOT NULL CHECK (cpu_core_hours >= 0),
  memory_gb_hours  numeric(14,4) NOT NULL CHECK (memory_gb_hours >= 0),
  cost_usd         numeric(14,6) NOT NULL CHECK (cost_usd >= 0),
  event_id         uuid NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now()
);
-- Query optimisation: the summary query filters by tenant + date range and sums cost.
-- A composite index on (tenant_id, usage_date) with INCLUDE lets Postgres answer from the index.
CREATE INDEX cost_records_tenant_date_idx
  ON cost_records (tenant_id, usage_date) INCLUDE (cost_usd, namespace, cluster_id);

-- Idempotent consumer: an event_id is processed at most once (see worker/metrics-handler.ts).
CREATE TABLE processed_events (
  event_id      uuid PRIMARY KEY,
  tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  processed_at  timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------
-- Row-Level Security
-- current_setting('app.tenant_id', true) returns NULL when unset -> no rows visible.
-- ---------------------------------------------------------------------
ALTER TABLE tenants          ENABLE ROW LEVEL SECURITY;
ALTER TABLE users            ENABLE ROW LEVEL SECURITY;
ALTER TABLE clusters         ENABLE ROW LEVEL SECURITY;
ALTER TABLE cost_records     ENABLE ROW LEVEL SECURITY;
ALTER TABLE processed_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON tenants
  USING (id = nullif(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY tenant_isolation ON users
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY tenant_isolation ON clusters
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY tenant_isolation ON cost_records
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY tenant_isolation ON processed_events
  USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);

-- The application connects as app_user: NOT the table owner, NOT superuser -> RLS applies.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    CREATE ROLE app_user LOGIN PASSWORD 'app_user';
  END IF;
END $$;
GRANT SELECT, INSERT, UPDATE, DELETE ON tenants, users, clusters, cost_records, processed_events TO app_user;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_user;
