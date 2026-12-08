-- 009_missoes_leiloes.sql
-- Fase 9: missões (metas com recompensa) e leilões de lotes de recursos entre jogadores.

CREATE TABLE missions (
  id             SERIAL PRIMARY KEY,
  slug           TEXT NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9_-]{2,40}$'),
  name           TEXT NOT NULL,
  description    TEXT NOT NULL,
  goal_kind      TEXT NOT NULL CHECK (goal_kind IN ('construir', 'producao', 'varejo', 'pesquisa', 'caixa')),
  goal_param     TEXT NOT NULL DEFAULT '',   -- slug do prédio, recurso ou projeto (vazio em 'caixa')
  goal_target    BIGINT NOT NULL CHECK (goal_target > 0),
  reward_cents   BIGINT NOT NULL CHECK (reward_cents > 0)
);

INSERT INTO missions (slug, name, description, goal_kind, goal_param, goal_target, reward_cents) VALUES
  ('primeira-fazenda',   'Primeira fazenda',       'Construa uma fazenda depois de aceitar a missão.',         'construir', 'fazenda',      1,        500000),
  ('laboratorio-aberto', 'Laboratório aberto',     'Construa um laboratório depois de aceitar a missão.',      'construir', 'laboratorio',  1,        800000),
  ('safra-de-sementes',  'Safra de sementes',      'Produza 500 unidades de sementes.',                        'producao',  'sementes',     500,      1000000),
  ('vitrine-cheia',      'Vitrine cheia',          'Venda 200 unidades de alimentos no varejo.',               'varejo',    'alimentos',    200,      1500000),
  ('primeira-pesquisa',  'Primeira pesquisa',      'Conclua a pesquisa de controle de qualidade básico.',     'pesquisa',  'controle-basico', 1,     2000000),
  ('caixa-de-guerra',    'Caixa de guerra',        'Tenha 10 milhões de centavos em caixa.',                   'caixa',     '',             10000000, 3000000);

CREATE TABLE company_missions (
  company_id   UUID NOT NULL REFERENCES companies (id) ON DELETE CASCADE,
  mission_id   INTEGER NOT NULL REFERENCES missions (id),
  accepted_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  claimed_at   TIMESTAMPTZ,
  PRIMARY KEY (company_id, mission_id)
);

-- Leilão de um lote de recurso. O lote sai do estoque ao abrir e fica em custódia.
-- Lance do líder fica retido na empresa dele até ser superado ou o leilão fechar.
CREATE TABLE auctions (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  realm_id              INTEGER NOT NULL REFERENCES realms (id),
  seller_company_id     UUID NOT NULL REFERENCES companies (id) ON DELETE CASCADE,
  resource_id           INTEGER NOT NULL REFERENCES resources (id),
  quality               SMALLINT NOT NULL DEFAULT 0 CHECK (quality BETWEEN 0 AND 12),
  quantity              BIGINT NOT NULL CHECK (quantity > 0),
  starting_price_cents  BIGINT NOT NULL CHECK (starting_price_cents > 0),
  current_price_cents   BIGINT NOT NULL CHECK (current_price_cents > 0),
  leader_company_id     UUID REFERENCES companies (id),
  bids_count            INTEGER NOT NULL DEFAULT 0 CHECK (bids_count >= 0),
  status                TEXT NOT NULL DEFAULT 'aberta' CHECK (status IN ('aberta', 'vendida', 'sem_lances')),
  fee_cents             BIGINT NOT NULL DEFAULT 0 CHECK (fee_cents >= 0),
  ends_at               TIMESTAMPTZ NOT NULL,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at             TIMESTAMPTZ,
  CHECK (current_price_cents >= starting_price_cents)
);
CREATE INDEX auctions_open_idx ON auctions (realm_id, ends_at) WHERE status = 'aberta';
CREATE INDEX auctions_seller_idx ON auctions (seller_company_id, created_at);
