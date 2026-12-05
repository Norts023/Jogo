# Decisões técnicas

Registro das decisões tomadas. Cada item: decisão, motivo e o que muda se for revertida.

## D-001 — Monorepo com npm workspaces
- **Decisão:** `apps/api` (backend) e `apps/web` (frontend) no mesmo repositório, npm workspaces.
- **Motivo:** tipos e constantes compartilháveis (TypeScript de ponta a ponta), um único `docker compose`, um só CI.

## D-002 — Backend em NestJS 11 (TypeScript)
- **Decisão:** NestJS 11 sobre Express. Não usamos o Nest 12 ainda (ESM-only e ecossistema de throttler/jwt não estabilizado).
- **Motivo:** módulos e injeção de dependência para crescer por domínio (empresa, prédios, mercado…), guards e validação prontos, e um gateway de WebSocket (Socket.IO) previsto para a fase 4.
- **Alternativa descartada:** FastAPI/Django. Ficaria com linguagens diferentes entre front e back.

## D-003 — PostgreSQL com SQL puro (sem ORM)
- **Decisão:** migrations em `apps/api/migrations/*.sql` aplicadas por um runner próprio (`src/db/migrate.ts`), registradas em `schema_migrations`. Consultas pelo driver `pg`.
- **Motivo:** operações de dinheiro e estoque exigem controle fino de transação e `SELECT … FOR UPDATE`. Um ORM esconderia isso e complicaria locks. Migrations em SQL são revisáveis linha a linha.
- **Custo:** mais código de acesso a dados. Aceitável para o domínio.

## D-004 — Dinheiro sempre em centavos inteiros (BIGINT)
- **Decisão:** colunas `*_cents` / `money_cents` do tipo `BIGINT`. No Node, o parser de `int8` converte para `number` (seguro até ~9e15 centavos). No frontend, `formatMoney` converte para exibição.
- **Motivo:** regra crítica nº 2 do prompt (nunca float).

## D-005 — Transações e ledger desde a fase 1
- **Decisão:** `Db.withTransaction` encapsula BEGIN/COMMIT/ROLLBACK. Toda movimentação econômica gera linha em `transactions_ledger` (ex.: `capital_inicial` ao criar empresa).
- **Motivo:** regras críticas nº 1 e nº 4 (lock/transação e auditoria).
- **Verificação:** teste de concorrência com 5 criações simultâneas no mesmo reino → exatamente 1 empresa e 1 capital inicial.

## D-006 — Autenticação: email + senha, JWT, bcrypt
- **Decisão:** senha com bcryptjs (custo 12); token JWT (HS256) com expiração de `JWT_EXPIRES_IN` (padrão 7d); sem refresh token nesta fase. Login e cadastro retornam a mesma mensagem genérica para não revelar contas existentes.
- **Pendente:** OAuth (opcional no prompt) fica para depois; refresh token entra quando houver necessidade real de revogação.
- **Motivo de bcryptjs:** puro JS, sem build nativo, funciona em qualquer container.

## D-007 — Anti-abuso básico desde o início
- **Decisão:** `@nestjs/throttler`. 10 req/min por IP em `/auth/register` e `/auth/login`; 120 req/min globais. Ambos configuráveis por env (`AUTH_RATE_LIMIT`, `GLOBAL_RATE_LIMIT`).
- **Motivo:** regra crítica nº 5. Multicontas e detecção por dispositivo ficam para fase posterior.

## D-008 — Reinos definidos por seed na migration
- **Decisão:** `Reino Iniciante` (capital R$ 50.000) e `Reino Avançado` (capital R$ 20.000) inseridos em `001_fundacao.sql`. Capital inicial é coluna da tabela `realms`.
- **Motivo:** o prompt pede valores de balanceamento editáveis. Hoje a edição é via SQL; o painel admin entra na fase 11.
- **Regra:** uma empresa por conta por reino (`UNIQUE (user_id, realm_id)`); nome único por reino, case-insensitive.

## D-009 — Frontend: React + Vite + Tailwind v4 + React Query
- **Decisão:** React 19, Vite 8, Tailwind 4 (plugin Vite), TanStack Query 5 para estado de servidor, React Router 7. Mobile-first.
- **Motivo:** stack padrão, rápida de iterar, e React Query encaixa com o modelo de "dados do servidor" que o jogo usa.
- **Gráficos:** Recharts entra na fase 4 (histórico de preços), não agora.

## D-010 — Build e tipagem
- **Decisão:** TypeScript 5.9 (não 6/7 ainda). Nest CLI para build da API; Vite para o front.
- **Motivo:** versões mais novas do TS 6+ removeram opções usadas por ferramentas do ecossistema NestJS, o que quebrava o build.

## D-011 — Nível da empresa e rating ficam como colunas, mas sem lógica ainda
- **Decisão:** `company_level` (padrão 1), `company_value_cents` (0) e `credit_rating` (nulo) existem no schema para não exigir migration destrutiva depois. A lógica de cálculo entra nas fases 3 (valor) e 8 (rating).

## D-012 — Logo da empresa
- **Decisão:** coluna `logo_url` criada, sem endpoint de upload nesta fase. Upload entra com armazenamento de objetos (fase 12).

## D-013 — Docker
- **Decisão:** `docker-compose.yml` com Postgres 16, Redis 7, API e front (nginx com proxy `/api`). Redis ainda não é usado; já sobe para as filas da fase 3.
- **Status:** os Dockerfiles e o compose foram escritos mas **não foram executados** nesta sessão (o daemon Docker não estava acessível). Validar com `docker compose up --build`.

## D-014 — Terrenos e prédios (fase 2)
- **Terrenos:** 4 terrenos iniciais. Máximo liberado = 4 + 2 por nível da empresa. Extras custam R$ 10.000 e crescem 1,5x a cada extra. Como o nível ainda não sobe (depende do valor da empresa, fase 3), hoje ninguém passa de 4 terrenos; o endpoint e os testes usam nível 2 forçado.
- **Catálogo de prédios** em tabela `building_types` (8 tipos, uma por categoria principal). Editável no banco; painel admin na fase 11.
- **Construção, upgrade e demolição** são *jobs por timestamp*: `construction_jobs` guarda `starts_at` e `ends_at`. A conclusão é resolvida de forma preguiçosa (`settle`), toda vez que a empresa é tocada, dentro de transação com a empresa travada. Não há loop por segundo. Um job agendado (sweep) pode ser adicionado depois sem mudar o modelo.
- **Um job ativo por prédio** (índice único parcial), então não há duas obras no mesmo prédio.
- **Upgrade:** custo = base × nível atual × fator (`multiplicadorUpgradePorNivel` em `config/balance.json`). 1→2 custa 1x; 2→3 custa 2x. Tempo escala do mesmo jeito. Nível máximo 10.
- **Demolição:** devolve 50% do dinheiro investido (`invested_cents` acumulado em construção e upgrades). Materiais não voltam. Não é possível demolir com obra ativa.
- **Materiais** entram como `resources` (tijolos, tábuas, concreto) e `inventory` por qualidade (Q0..Q12, só Q0 em uso). Toda movimentação de estoque grava em `inventory_movements`. Kit inicial: 200 tijolos, 200 tábuas, 100 concreto (`config/balance.json`).
- **Locks:** toda operação econômica trava a linha da empresa (`lockCompany`, FOR UPDATE) antes de tocar em caixa, estoque ou prédio. Essa é a ordem de locks do sistema. Por isso `debitMaterials` não usa FOR UPDATE próprio (não é permitido no lado nulo de um LEFT JOIN).
- **Salários dos prédios** são armazenados (`salary_per_hour_cents`), mas **não são cobrados ainda**. A cobrança acontece com a produção, na fase 3 (seção 3.5 do prompt).
- **Invariante testada:** a soma do ledger de cada empresa é igual ao caixa, inclusive após construções, upgrades, demolições e compras de terreno, e sob concorrência.
