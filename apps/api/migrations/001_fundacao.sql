-- 001_fundacao.sql
-- Fase 1: usuários, reinos, empresas e ledger de auditoria.
-- Convenções:
--   * dinheiro sempre em centavos (BIGINT), nunca float;
--   * toda mudança de saldo acontece em transação com SELECT ... FOR UPDATE (fase 3+);
--   * toda transação econômica gera linha em transactions_ledger.

CREATE TABLE users (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email         TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT users_email_lower CHECK (email = lower(email))
);
CREATE UNIQUE INDEX users_email_key ON users (email);

-- Reinos = servidores econômicos independentes (mercado, ranking e preços próprios).
CREATE TABLE realms (
  id                     SERIAL PRIMARY KEY,
  slug                   TEXT NOT NULL UNIQUE,
  name                   TEXT NOT NULL,
  description            TEXT NOT NULL DEFAULT '',
  starting_capital_cents BIGINT NOT NULL CHECK (starting_capital_cents >= 0),
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO realms (slug, name, description, starting_capital_cents) VALUES
  ('iniciante', 'Reino Iniciante', 'Cadeias curtas e preços de referência generosos. Ideal para começar.', 5000000),
  ('avancado',  'Reino Avançado',  'Cadeias longas e mais concorrência entre jogadores.', 2000000);

CREATE TABLE companies (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id              UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  realm_id             INTEGER NOT NULL REFERENCES realms (id),
  name                 TEXT NOT NULL CHECK (char_length(name) BETWEEN 3 AND 40),
  logo_url             TEXT,
  money_cents          BIGINT NOT NULL DEFAULT 0 CHECK (money_cents >= 0),
  company_level        INTEGER NOT NULL DEFAULT 1 CHECK (company_level >= 1),
  company_value_cents  BIGINT NOT NULL DEFAULT 0 CHECK (company_value_cents >= 0),
  credit_rating        TEXT,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- "Uma empresa por conta por reino"
  CONSTRAINT companies_one_per_user_realm UNIQUE (user_id, realm_id)
);
-- Nome de empresa único dentro de um reino (case-insensitive)
CREATE UNIQUE INDEX companies_name_per_realm ON companies (realm_id, lower(name));
CREATE INDEX companies_realm_value_idx ON companies (realm_id, company_value_cents DESC);

-- Ledger de auditoria: toda movimentação econômica é registrada aqui.
CREATE TABLE transactions_ledger (
  id                 BIGSERIAL PRIMARY KEY,
  company_id         UUID NOT NULL REFERENCES companies (id) ON DELETE CASCADE,
  kind               TEXT NOT NULL,
  amount_cents       BIGINT NOT NULL,
  balance_after_cents BIGINT NOT NULL CHECK (balance_after_cents >= 0),
  metadata           JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX transactions_ledger_company_idx ON transactions_ledger (company_id, id DESC);
