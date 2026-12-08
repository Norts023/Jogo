-- 008_financas.sql
-- Fase 8: empréstimo bancário NPC, cobrança por período, inadimplência e rating.

CREATE TABLE loans (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id         UUID NOT NULL REFERENCES companies (id) ON DELETE CASCADE,
  principal_cents    BIGINT NOT NULL CHECK (principal_cents > 0),
  rate_bp            INTEGER NOT NULL CHECK (rate_bp > 0),          -- juros por parcela, em basis points
  installments       INTEGER NOT NULL CHECK (installments BETWEEN 1 AND 60),
  total_cents        BIGINT NOT NULL CHECK (total_cents >= principal_cents),
  installment_cents  BIGINT NOT NULL CHECK (installment_cents > 0),
  last_installment_cents BIGINT NOT NULL CHECK (last_installment_cents > 0),
  scheduled          INTEGER NOT NULL DEFAULT 0 CHECK (scheduled BETWEEN 0 AND installments), -- parcelas já vencidas
  balance_cents      BIGINT NOT NULL CHECK (balance_cents >= 0),     -- o que ainda falta pagar
  overdue_cents      BIGINT NOT NULL DEFAULT 0 CHECK (overdue_cents >= 0), -- vencido e não pago
  missed_periods     INTEGER NOT NULL DEFAULT 0 CHECK (missed_periods >= 0), -- períodos seguidos com vencido
  defaulted          BOOLEAN NOT NULL DEFAULT false,                 -- virou inadimplente (definitivo)
  ever_missed        BOOLEAN NOT NULL DEFAULT false,                 -- já teve algum atraso
  status             TEXT NOT NULL DEFAULT 'ativo' CHECK (status IN ('ativo', 'quitado')),
  next_due_at        TIMESTAMPTZ NOT NULL,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (overdue_cents <= balance_cents)
);
CREATE INDEX loans_company_idx ON loans (company_id);
CREATE INDEX loans_due_idx ON loans (company_id, next_due_at) WHERE status = 'ativo';
