-- 005_varejo.sql
-- Fase 5: varejo NPC. Lojas (prédio 'loja') vendem recursos para a demanda do reino.

-- Demanda do varejo por reino e recurso: unidades por dia, por nível de loja, ao preço de referência.
CREATE TABLE retail_demand (
  realm_id                INTEGER NOT NULL REFERENCES realms (id),
  resource_id             INTEGER NOT NULL REFERENCES resources (id),
  units_per_day_per_level NUMERIC(10, 2) NOT NULL CHECK (units_per_day_per_level > 0),
  PRIMARY KEY (realm_id, resource_id)
);

INSERT INTO retail_demand (realm_id, resource_id, units_per_day_per_level)
SELECT re.id, res.id, v.u
  FROM (VALUES
          ('iniciante', 'alimentos', 200), ('iniciante', 'pecas', 60), ('iniciante', 'tabuas', 150),
          ('avancado',  'alimentos', 150), ('avancado',  'pecas', 45), ('avancado',  'tabuas', 120)
       ) AS v(realm_slug, res_slug, u)
  JOIN realms re ON re.slug = v.realm_slug
  JOIN resources res ON res.slug = v.res_slug;

-- Prateleira: uma linha por loja e recurso. Estado da simulação fica aqui.
CREATE TABLE retail_listings (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id           UUID NOT NULL REFERENCES companies (id) ON DELETE CASCADE,
  building_id          UUID NOT NULL REFERENCES buildings (id) ON DELETE CASCADE,
  resource_id          INTEGER NOT NULL REFERENCES resources (id),
  price_cents          BIGINT NOT NULL CHECK (price_cents > 0),
  shelf_quantity       BIGINT NOT NULL DEFAULT 0 CHECK (shelf_quantity >= 0),
  saturation           NUMERIC(14, 4) NOT NULL DEFAULT 0 CHECK (saturation >= 0),
  sales_carry          NUMERIC(14, 6) NOT NULL DEFAULT 0 CHECK (sales_carry >= 0),
  sold_total           BIGINT NOT NULL DEFAULT 0 CHECK (sold_total >= 0),
  revenue_total_cents  BIGINT NOT NULL DEFAULT 0 CHECK (revenue_total_cents >= 0),
  simulated_until      TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (building_id, resource_id)
);
CREATE INDEX retail_listings_company_idx ON retail_listings (company_id);

-- Auditoria de movimentação da prateleira (abastecer, retirar, vender).
CREATE TABLE retail_shelf_movements (
  id              BIGSERIAL PRIMARY KEY,
  listing_id      UUID NOT NULL REFERENCES retail_listings (id) ON DELETE CASCADE,
  delta           BIGINT NOT NULL CHECK (delta <> 0),
  balance_after   BIGINT NOT NULL CHECK (balance_after >= 0),
  reason          TEXT NOT NULL,
  ref             TEXT NOT NULL DEFAULT '',
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX retail_shelf_movements_listing_idx ON retail_shelf_movements (listing_id, created_at);
