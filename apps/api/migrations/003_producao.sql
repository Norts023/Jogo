-- 003_producao.sql
-- Fase 3: catálogo de recursos com produtor e taxa, receitas (insumos), abundância de
-- minas/poços e produção por timestamp com insumos e salários reservados.

-- Tipos de prédio com abundância (jazidas): poço e mina.
ALTER TABLE building_types ADD COLUMN has_abundance BOOLEAN NOT NULL DEFAULT false;
UPDATE building_types SET has_abundance = true WHERE slug IN ('poco', 'mina');

-- Estado de cada prédio: abundância (0..100) decai com o tempo; o instante do último cálculo fica salvo.
ALTER TABLE buildings
  ADD COLUMN abundance NUMERIC(6,3) NOT NULL DEFAULT 100 CHECK (abundance BETWEEN 0 AND 100),
  ADD COLUMN abundance_updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

-- Recursos ganham produtor, taxa (unidades/h por nível) e preço de referência NPC (centavos por unidade).
ALTER TABLE resources
  ADD COLUMN building_type_id INTEGER REFERENCES building_types (id),
  ADD COLUMN units_per_hour_per_level NUMERIC(12,4) NOT NULL DEFAULT 0 CHECK (units_per_hour_per_level >= 0),
  ADD COLUMN reference_price_cents BIGINT NOT NULL DEFAULT 0 CHECK (reference_price_cents >= 0);

-- Catálogo completo da fase 3. Os três materiais da fase 2 ganham produtor (fábrica).
INSERT INTO resources (slug, name, category, unit, building_type_id, units_per_hour_per_level, reference_price_cents) VALUES
  ('agua',      'Água',          'base',       'm3', (SELECT id FROM building_types WHERE slug = 'poco'),    120, 10),
  ('energia',   'Energia',       'base',       'kWh',(SELECT id FROM building_types WHERE slug = 'usina'),   200, 20),
  ('sementes',  'Sementes',      'agricultura','kg', (SELECT id FROM building_types WHERE slug = 'fazenda'), 100, 150),
  ('plantas',   'Plantas',       'agricultura','kg', (SELECT id FROM building_types WHERE slug = 'fazenda'),  60, 300),
  ('madeira',   'Madeira',       'agricultura','m3', (SELECT id FROM building_types WHERE slug = 'fazenda'),  50, 200),
  ('argila',    'Argila',        'mineracao',  't',  (SELECT id FROM building_types WHERE slug = 'mina'),    80, 150),
  ('pedra',     'Pedra',         'mineracao',  't',  (SELECT id FROM building_types WHERE slug = 'mina'),    70, 200),
  ('minerio',   'Minério',       'mineracao',  't',  (SELECT id FROM building_types WHERE slug = 'mina'),    60, 300),
  ('alimentos', 'Alimentos',     'alimentos',  'kg', (SELECT id FROM building_types WHERE slug = 'fabrica'), 50, 900),
  ('tijolos',   'Tijolos',       'construcao', 'un', (SELECT id FROM building_types WHERE slug = 'fabrica'), 60, 400),
  ('tabuas',    'Tábuas',        'construcao', 'un', (SELECT id FROM building_types WHERE slug = 'fabrica'), 40, 500),
  ('concreto',  'Concreto',      'construcao', 'm3', (SELECT id FROM building_types WHERE slug = 'fabrica'), 40, 700),
  ('aco',       'Aço',           'manufatura', 't',  (SELECT id FROM building_types WHERE slug = 'fabrica'), 30, 1200),
  ('pecas',     'Peças',         'manufatura', 'un', (SELECT id FROM building_types WHERE slug = 'fabrica'), 25, 3000)
ON CONFLICT (slug) DO UPDATE SET
  category = EXCLUDED.category,
  building_type_id = EXCLUDED.building_type_id,
  units_per_hour_per_level = EXCLUDED.units_per_hour_per_level,
  reference_price_cents = EXCLUDED.reference_price_cents;

-- Receitas: quantidade de cada insumo por unidade produzida.
CREATE TABLE recipe_inputs (
  resource_id       INTEGER NOT NULL REFERENCES resources (id) ON DELETE CASCADE,
  input_resource_id INTEGER NOT NULL REFERENCES resources (id),
  qty_per_unit      NUMERIC(12,4) NOT NULL CHECK (qty_per_unit > 0),
  PRIMARY KEY (resource_id, input_resource_id),
  CHECK (resource_id <> input_resource_id)
);

INSERT INTO recipe_inputs (resource_id, input_resource_id, qty_per_unit)
SELECT r.id, i.id, v.q
  FROM (VALUES
    ('sementes',  'agua',     1),
    ('sementes',  'energia',  1),
    ('plantas',   'sementes', 1),
    ('plantas',   'agua',     1),
    ('madeira',   'agua',     1),
    ('madeira',   'energia',  1),
    ('argila',    'energia',  1),
    ('pedra',     'energia',  1),
    ('minerio',   'energia',  2),
    ('alimentos', 'plantas',  2),
    ('alimentos', 'energia',  1),
    ('tijolos',   'argila',   2),
    ('tijolos',   'energia',  1),
    ('tabuas',    'madeira',  2),
    ('tabuas',    'energia',  1),
    ('concreto',  'pedra',    2),
    ('concreto',  'agua',     1),
    ('concreto',  'energia',  1),
    ('aco',       'minerio',  2),
    ('aco',       'energia',  2),
    ('pecas',     'aco',      1),
    ('pecas',     'energia',  1)
  ) AS v(out_slug, in_slug, q)
  JOIN resources r ON r.slug = v.out_slug
  JOIN resources i ON i.slug = v.in_slug;

-- Produção por timestamp. Insumos e salários são reservados/debitados no início;
-- o produto entra no estoque quando ends_at vence (avaliação preguiçosa).
CREATE TABLE production_jobs (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id       UUID NOT NULL REFERENCES companies (id) ON DELETE CASCADE,
  building_id      UUID NOT NULL REFERENCES buildings (id) ON DELETE CASCADE,
  resource_id      INTEGER NOT NULL REFERENCES resources (id),
  quality          SMALLINT NOT NULL DEFAULT 0 CHECK (quality BETWEEN 0 AND 12),
  quantity         BIGINT NOT NULL CHECK (quantity > 0),
  salary_cents     BIGINT NOT NULL CHECK (salary_cents >= 0),
  input_cost_cents BIGINT NOT NULL CHECK (input_cost_cents >= 0),
  inputs           JSONB NOT NULL DEFAULT '[]'::jsonb,
  starts_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  ends_at          TIMESTAMPTZ NOT NULL,
  status           TEXT NOT NULL DEFAULT 'ativo' CHECK (status IN ('ativo', 'concluido')),
  CHECK (ends_at > starts_at)
);
-- Um prédio produz uma coisa por vez.
CREATE UNIQUE INDEX production_jobs_one_active ON production_jobs (building_id) WHERE status = 'ativo';
CREATE INDEX production_jobs_due_idx ON production_jobs (ends_at) WHERE status = 'ativo';
