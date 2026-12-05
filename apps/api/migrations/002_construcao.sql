-- 002_construcao.sql
-- Fase 2: terrenos, catálogo de prédios, construção/upgrade/demolição (jobs por timestamp) e estoque.

-- Catálogo de recursos (materiais de construção entram aqui; a fase 3 amplia o catálogo).
CREATE TABLE resources (
  id       SERIAL PRIMARY KEY,
  slug     TEXT NOT NULL UNIQUE,
  name     TEXT NOT NULL,
  category TEXT NOT NULL,
  unit     TEXT NOT NULL DEFAULT 'un'
);
INSERT INTO resources (slug, name, category) VALUES
  ('tijolos', 'Tijolos', 'construcao'),
  ('tabuas', 'Tábuas', 'construcao'),
  ('concreto', 'Concreto', 'construcao');

-- Estoque por empresa, recurso e qualidade (Q0..Q12).
CREATE TABLE inventory (
  company_id  UUID NOT NULL REFERENCES companies (id) ON DELETE CASCADE,
  resource_id INTEGER NOT NULL REFERENCES resources (id),
  quality     SMALLINT NOT NULL DEFAULT 0 CHECK (quality BETWEEN 0 AND 12),
  quantity    BIGINT NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  PRIMARY KEY (company_id, resource_id, quality)
);

-- Auditoria de movimentação de estoque.
CREATE TABLE inventory_movements (
  id           BIGSERIAL PRIMARY KEY,
  company_id   UUID NOT NULL REFERENCES companies (id) ON DELETE CASCADE,
  resource_id  INTEGER NOT NULL REFERENCES resources (id),
  quality      SMALLINT NOT NULL DEFAULT 0,
  delta        BIGINT NOT NULL,
  balance_after BIGINT NOT NULL CHECK (balance_after >= 0),
  reason       TEXT NOT NULL,
  ref          TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Catálogo de tipos de prédio (editável; balanceamento).
CREATE TABLE building_types (
  id                   SERIAL PRIMARY KEY,
  slug                 TEXT NOT NULL UNIQUE,
  name                 TEXT NOT NULL,
  category             TEXT NOT NULL,
  description          TEXT NOT NULL DEFAULT '',
  base_cost_cents      BIGINT NOT NULL CHECK (base_cost_cents >= 0),
  cost_tijolos         BIGINT NOT NULL DEFAULT 0 CHECK (cost_tijolos >= 0),
  cost_tabuas          BIGINT NOT NULL DEFAULT 0 CHECK (cost_tabuas >= 0),
  cost_concreto        BIGINT NOT NULL DEFAULT 0 CHECK (cost_concreto >= 0),
  build_seconds        INTEGER NOT NULL CHECK (build_seconds > 0),
  salary_per_hour_cents BIGINT NOT NULL CHECK (salary_per_hour_cents >= 0)
);

INSERT INTO building_types (slug, name, category, description, base_cost_cents, cost_tijolos, cost_tabuas, cost_concreto, build_seconds, salary_per_hour_cents) VALUES
  ('fazenda',        'Fazenda',               'agricultura',  'Cultiva sementes e plantas.',           2000000, 20, 30,  0,  900, 1500),
  ('poco',           'Poço de água',          'energia_agua', 'Extrai água para produções.',           1500000, 30,  0, 20,  600, 1200),
  ('usina',          'Usina de energia',      'energia_agua', 'Gera energia para as fábricas.',        3000000, 40,  0, 60, 1800, 2500),
  ('mina',           'Mina de minério',       'mineracao',    'Extrai minério com abundância variável.', 4000000, 50, 20, 40, 2400, 3000),
  ('fabrica',        'Fábrica',               'manufatura',   'Transforma insumos em produtos.',       5000000, 60, 40, 50, 2700, 3500),
  ('loja',           'Loja de varejo',        'varejo',       'Vende para consumidores NPC.',          2500000, 30, 30, 10, 1200, 2000),
  ('laboratorio',    'Laboratório',           'pesquisa',     'Produz pontos de pesquisa.',            3500000, 30, 20, 40, 2100, 2800),
  ('armazem',        'Armazém logístico',     'logistica',    'Gera unidades de transporte.',          2200000, 40, 40, 20, 1500, 1800);

-- Terrenos da empresa. Slot ocupado tem building_id; livre tem NULL.
CREATE TABLE land_slots (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  UUID NOT NULL REFERENCES companies (id) ON DELETE CASCADE,
  slot_number INTEGER NOT NULL CHECK (slot_number >= 1),
  UNIQUE (company_id, slot_number)
);

-- Prédios. Um prédio ocupa exatamente um terreno.
CREATE TABLE buildings (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id       UUID NOT NULL REFERENCES companies (id) ON DELETE CASCADE,
  land_slot_id     UUID NOT NULL UNIQUE REFERENCES land_slots (id) ON DELETE CASCADE,
  building_type_id INTEGER NOT NULL REFERENCES building_types (id),
  level            INTEGER NOT NULL DEFAULT 0 CHECK (level >= 0),
  invested_cents   BIGINT NOT NULL DEFAULT 0 CHECK (invested_cents >= 0),
  status           TEXT NOT NULL DEFAULT 'construindo' CHECK (status IN ('construindo', 'pronto')),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX buildings_company_idx ON buildings (company_id);

-- Jobs de tempo: construção inicial e upgrade. Resolvidos por timestamp (lazy) e por job agendado.
CREATE TABLE construction_jobs (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id   UUID NOT NULL REFERENCES companies (id) ON DELETE CASCADE,
  building_id  UUID NOT NULL REFERENCES buildings (id) ON DELETE CASCADE,
  kind         TEXT NOT NULL CHECK (kind IN ('construcao', 'upgrade')),
  from_level   INTEGER NOT NULL,
  to_level     INTEGER NOT NULL,
  starts_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  ends_at      TIMESTAMPTZ NOT NULL,
  status       TEXT NOT NULL DEFAULT 'ativo' CHECK (status IN ('ativo', 'concluido')),
  CHECK (ends_at > starts_at),
  CHECK (to_level = from_level + 1)
);
-- No máximo um job ativo por prédio (sem construir duas coisas ao mesmo tempo).
CREATE UNIQUE INDEX construction_jobs_one_active ON construction_jobs (building_id) WHERE status = 'ativo';
CREATE INDEX construction_jobs_due_idx ON construction_jobs (ends_at) WHERE status = 'ativo';

-- Backfill: empresas criadas na fase 1 ganham terrenos e kit inicial (valores de config/balance.json).
INSERT INTO land_slots (company_id, slot_number)
  SELECT c.id, s.n FROM companies c CROSS JOIN generate_series(1, 4) AS s(n)
  ON CONFLICT DO NOTHING;
INSERT INTO inventory (company_id, resource_id, quality, quantity)
  SELECT c.id, r.id, 0,
    CASE r.slug WHEN 'tijolos' THEN 200 WHEN 'tabuas' THEN 200 WHEN 'concreto' THEN 100 END
  FROM companies c JOIN resources r ON r.category = 'construcao'
  ON CONFLICT DO NOTHING;
