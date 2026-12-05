-- 006_pesquisa.sql
-- Fase 6: qualidade e pesquisa. Projetos de pesquisa encadeados concedem limite de qualidade (Q0..Q12).

CREATE TABLE research_projects (
  id                SERIAL PRIMARY KEY,
  slug              TEXT NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9_-]{2,40}$'),
  name              TEXT NOT NULL,
  description       TEXT NOT NULL DEFAULT '',
  requires_id       INTEGER REFERENCES research_projects (id),
  lab_level_min     INTEGER NOT NULL CHECK (lab_level_min >= 1),
  cost_cents        BIGINT NOT NULL CHECK (cost_cents > 0),
  duration_seconds  INTEGER NOT NULL CHECK (duration_seconds > 0),
  quality_grant     SMALLINT NOT NULL CHECK (quality_grant BETWEEN 1 AND 12)
);

INSERT INTO research_projects (slug, name, description, requires_id, lab_level_min, cost_cents, duration_seconds, quality_grant) VALUES
  ('controle-basico', 'Controle de qualidade básico', 'Permite produzir e vender até Q3.', NULL, 1, 2000000, 3600, 3);
INSERT INTO research_projects (slug, name, description, requires_id, lab_level_min, cost_cents, duration_seconds, quality_grant)
SELECT 'controle-avancado', 'Controle de qualidade avançado', 'Permite produzir e vender até Q6.', id, 2, 10000000, 14400, 6
  FROM research_projects WHERE slug = 'controle-basico';
INSERT INTO research_projects (slug, name, description, requires_id, lab_level_min, cost_cents, duration_seconds, quality_grant)
SELECT 'certificacao', 'Certificação de processos', 'Permite produzir e vender até Q9.', id, 3, 40000000, 43200, 9
  FROM research_projects WHERE slug = 'controle-avancado';
INSERT INTO research_projects (slug, name, description, requires_id, lab_level_min, cost_cents, duration_seconds, quality_grant)
SELECT 'padrao-premium', 'Padrão premium', 'Permite produzir e vender até Q12.', id, 5, 150000000, 172800, 12
  FROM research_projects WHERE slug = 'certificacao';

-- Uma linha por empresa e projeto. No máximo uma pesquisa ativa por empresa.
CREATE TABLE company_research (
  company_id   UUID NOT NULL REFERENCES companies (id) ON DELETE CASCADE,
  project_id   INTEGER NOT NULL REFERENCES research_projects (id),
  status       TEXT NOT NULL DEFAULT 'ativo' CHECK (status IN ('ativo', 'concluido')),
  starts_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  ends_at      TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (company_id, project_id),
  CHECK (ends_at > starts_at)
);
CREATE UNIQUE INDEX company_research_one_active_idx ON company_research (company_id) WHERE status = 'ativo';
