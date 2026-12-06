-- 007_executivos.sql
-- Fase 7: executivos (bônus) e overhead (salários de prédios que não produzem e de executivos).

-- Quando o prédio ficou pronto pela primeira vez. Base do overhead (salário por hora desde então).
ALTER TABLE buildings ADD COLUMN ready_at TIMESTAMPTZ;
UPDATE buildings SET ready_at = created_at WHERE status = 'pronto';

-- Estado do overhead da empresa: até quando já foi cobrado, fração de centavo acumulada e atraso não pago.
ALTER TABLE companies ADD COLUMN overhead_settled_at TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE companies ADD COLUMN overhead_carry NUMERIC(14, 6) NOT NULL DEFAULT 0 CHECK (overhead_carry >= 0);
ALTER TABLE companies ADD COLUMN overhead_arrears_cents BIGINT NOT NULL DEFAULT 0 CHECK (overhead_arrears_cents >= 0);

-- Cargos. bonus_kind diz o que o bônus afeta: 'producao' (taxa), 'varejo' (potencial), 'pesquisa' (duração).
CREATE TABLE executive_roles (
  id                    SERIAL PRIMARY KEY,
  slug                  TEXT NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9_-]{2,40}$'),
  name                  TEXT NOT NULL,
  description           TEXT NOT NULL DEFAULT '',
  bonus_kind            TEXT NOT NULL CHECK (bonus_kind IN ('producao', 'varejo', 'pesquisa')),
  bonus_bp              INTEGER NOT NULL CHECK (bonus_bp BETWEEN 1 AND 5000),
  hire_cost_cents       BIGINT NOT NULL CHECK (hire_cost_cents >= 0),
  salary_per_hour_cents BIGINT NOT NULL CHECK (salary_per_hour_cents >= 0)
);

INSERT INTO executive_roles (slug, name, description, bonus_kind, bonus_bp, hire_cost_cents, salary_per_hour_cents) VALUES
  ('diretor-operacoes', 'Diretor de operações', 'Aumenta a taxa de todos os prédios produtivos em 10%.', 'producao', 1000, 3000000, 2500),
  ('diretor-comercial', 'Diretor comercial', 'Aumenta o potencial de venda das lojas em 10%.', 'varejo', 1000, 3000000, 2500),
  ('diretor-pesquisa', 'Diretor de P&D', 'Reduz em 15% o tempo das pesquisas.', 'pesquisa', 1500, 4000000, 2500);

-- Um cargo por empresa. Contratação e demissão ficam no ledger e no histórico (hired_at).
CREATE TABLE company_executives (
  company_id  UUID NOT NULL REFERENCES companies (id) ON DELETE CASCADE,
  role_id     INTEGER NOT NULL REFERENCES executive_roles (id),
  hired_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, role_id)
);
