-- 004_mercado.sql
-- Fase 4: mercado entre jogadores (livro de ofertas por reino), transporte, histórico de negócios.

-- Unidades de transporte: produzidas no armazém logístico. Vender exige transporte.
INSERT INTO resources (slug, name, category, unit, building_type_id, units_per_hour_per_level, reference_price_cents) VALUES
  ('transporte', 'Unidades de transporte', 'logistica', 'un', (SELECT id FROM building_types WHERE slug = 'armazem'), 100, 500);

INSERT INTO recipe_inputs (resource_id, input_resource_id, qty_per_unit)
SELECT r.id, i.id, v.q
  FROM (VALUES ('transporte', 'tabuas', 1), ('transporte', 'energia', 1)) AS v(out_slug, in_slug, q)
  JOIN resources r ON r.slug = v.out_slug
  JOIN resources i ON i.slug = v.in_slug;

-- Ofertas. O produto e o transporte ficam em custódia (saem do estoque ao listar).
CREATE TABLE market_orders (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  realm_id           INTEGER NOT NULL REFERENCES realms (id),
  seller_company_id  UUID NOT NULL REFERENCES companies (id) ON DELETE CASCADE,
  resource_id        INTEGER NOT NULL REFERENCES resources (id),
  quality            SMALLINT NOT NULL DEFAULT 0 CHECK (quality BETWEEN 0 AND 12),
  price_cents        BIGINT NOT NULL CHECK (price_cents > 0),
  quantity_total     BIGINT NOT NULL CHECK (quantity_total > 0),
  quantity_remaining BIGINT NOT NULL CHECK (quantity_remaining >= 0),
  quantity_filled    BIGINT NOT NULL DEFAULT 0 CHECK (quantity_filled >= 0),
  transport_reserved BIGINT NOT NULL CHECK (transport_reserved >= 0),
  status             TEXT NOT NULL DEFAULT 'aberta' CHECK (status IN ('aberta', 'concluida', 'cancelada')),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (quantity_remaining + quantity_filled <= quantity_total)
);
-- Índice do livro de ofertas: melhor preço primeiro, depois ordem de chegada.
CREATE INDEX market_orders_book_idx
  ON market_orders (realm_id, resource_id, quality, price_cents, created_at, id) WHERE status = 'aberta';
CREATE INDEX market_orders_seller_idx ON market_orders (seller_company_id) WHERE status = 'aberta';

-- Negócios executados (histórico de preços e volume).
CREATE TABLE market_trades (
  id                 BIGSERIAL PRIMARY KEY,
  realm_id           INTEGER NOT NULL REFERENCES realms (id),
  order_id           UUID NOT NULL REFERENCES market_orders (id) ON DELETE CASCADE,
  buyer_company_id   UUID NOT NULL REFERENCES companies (id) ON DELETE CASCADE,
  seller_company_id  UUID NOT NULL REFERENCES companies (id) ON DELETE CASCADE,
  resource_id        INTEGER NOT NULL REFERENCES resources (id),
  quality            SMALLINT NOT NULL,
  quantity           BIGINT NOT NULL CHECK (quantity > 0),
  price_cents        BIGINT NOT NULL CHECK (price_cents > 0),
  gross_cents        BIGINT NOT NULL CHECK (gross_cents >= 0),
  fee_cents          BIGINT NOT NULL CHECK (fee_cents >= 0),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX market_trades_history_idx ON market_trades (realm_id, resource_id, created_at);
