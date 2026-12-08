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

## D-015 — Catálogo de recursos, receitas e preços (fase 3)
- **Catálogo** em `resources`: cada recurso tem o prédio produtor (`building_type_id`), taxa em unidades/h por nível e preço de referência NPC em centavos. Receitas em `recipe_inputs` (insumos por unidade). Tudo editável no banco.
- **Cadeias:** água (poço) e energia (usina) não têm insumos e são o ponto de partida. Sementes, madeira e argila/pedra/minério usam energia e água. Alimentos, tijolos, tábuas, concreto, aço e peças são fabricados. Os materiais de construção da fase 2 agora são produzíveis, então a economia fecha sem depender do kit inicial.
- **Fórmula:** `tempo = quantidade / (taxa × nível × abundância)` e `custo = salário/h × tempo + custo_insumos` (prompt, 3.5). Bônus de executivos e overhead entram na fase 7; até lá o fator fica em 1 e o overhead em 0.

## D-016 — Produção por timestamp e reserva
- **Início:** insumos saem do estoque e salários + custo de insumos são debitados na hora (ledger `producao`). Um job em `production_jobs` guarda o que foi reservado.
- **Conclusão:** preguiçosa, como as obras. Ao vencer, o produto entra no estoque com linha de auditoria. A liquidação centralizada está em `economy/settlement.ts` (obras, produção e abundância) e roda sempre dentro da transação com a empresa travada.
- **Um prédio produz uma coisa por vez** (índice único parcial). Upgrade e demolição ficam bloqueados durante a produção.
- **Custo de insumos em caixa:** a fórmula do prompt inclui o custo de insumos, então está ligado por padrão (`custoInsumosEmCaixa`). Pode ser desligado em `balance.json` se o balanceamento pedir: os insumos continuam sendo consumidos, só não são cobrados em dinheiro.

## D-017 — Abundância (jazidas)
- Poço e mina têm `has_abundance`. A abundância (0–100) de cada prédio decai 0,2 ponto por dia, aplicado de forma preguiçosa. Com abundância `a`, o tempo é multiplicado por `100/a`. Jazida esgotada (0) bloqueia a produção.
- A abundância não se regenera hoje, como o prompt descreve ("reduz com o tempo"). Se o balanceamento pedir regeneração ou reset por exploração, a mudança fica localizada em `settleAbundance`.

## D-018 — Qualidade (Q0..Q12)
- A pesquisa é a fase 6, então o limite atual é `qualidadeMaximaSemPesquisa = 0`. O cálculo já recebe `maxQuality`, e a fase 6 só precisa alimentar esse valor com o nível de pesquisa.

## D-019 — Mercado entre jogadores (fase 4)
- **Livro de ofertas por reino.** Cada reino tem seu mercado. Compra pela oferta mais barata que atende a qualidade mínima, com empate por ordem de chegada. Não é possível comprar da própria oferta.
- **Custódia.** Ao anunciar, produto e transporte saem do estoque e ficam na oferta. Ao cancelar, o produto que sobrou volta. Ao concluir, o transporte não usado volta.
- **Transporte.** Vender exige 1 unidade de transporte a cada 100 unidades (`capacidadePorUnidadeTransporte`), reservada no anúncio. A unidade é consumida pelo que foi vendido. O excedente é devolvido quando a oferta termina. O transporte é produzido no armazém (receita: tábuas + energia).
- **Taxa de 3%** do vendedor sobre o bruto (`taxaTransacaoBp = 300`). É um sumidouro: o comprador paga o bruto, o vendedor recebe o bruto menos a taxa, e a taxa some da economia. Fica registrada em `market_trades.fee_cents`.
- **Faixa de preço.** Entre 10% e 1000% do preço de referência NPC, para evitar preços absurdos que distorçam o mercado.
- **Concorrência.** A compra trava, numa única consulta e em ordem de id, a empresa compradora e todas as vendedoras envolvidas. Assim, compras que se cruzam não entram em deadlock. Depois disso, as ofertas são travadas e revalidadas.
- **Tempo real.** WebSocket (socket.io) autenticado pelo JWT no handshake. O cliente assina o reino e recebe `market:update` após cada negócio ou anúncio. Ele só recarrega o livro, não recebe o estado completo.
- **Quantidade parcial.** Pedido maior que a oferta, ou caixa insuficiente, compra o que for possível. Só falha se não houver nada para comprar.

## D-020 — Dependências do workspace
- O lockfile foi regenerado do zero. As versões antigas estavam registradas com o `@nestjs/platform-express` e outros pacotes aninhados em `apps/api/node_modules`, e o Nest não os encontrava a partir do `@nestjs/core` hoisted. A instalação agora fica toda na raiz.

## D-021 — Varejo NPC (fase 5)
- **Lojas vendem da prateleira.** Abastecer tira unidades do estoque da empresa e põe na prateleira da loja (`retail_listings`). Retirar devolve ao estoque. Só vende o que está na prateleira. Só recurso de varejo (`alimentos`, `pecas`, `tabuas` por reino, em `retail_demand`) aceita venda.
- **Modelo por hora, por loja e recurso:** `potencial/h = demanda_por_dia_por_nível × nível / 24 × f(preço) × h(saturação)`.
  - `f(preço) = min(5, (referência/preço)²)`: preço alto vende menos, e preço baixo tem teto para não virar máquina de dinheiro.
  - `h(saturação) = 1 / (1 + saturação / 5000)`: vender sem parar cansa o bairro.
  - A saturação sobe com as vendas e cai pela meia-vida de 72 horas.
- **Liquidação preguiçosa, em horas inteiras.** Parte do `settleCompany`, como o resto. Avança cada prateleira em horas inteiras desde `simulated_until`, e a fração de hora fica para a próxima. Por isso liquidar 10 horas de uma vez dá o mesmo resultado que liquidar 4 e depois 6 (teste unitário). Não há contagem dupla.
- **Teto de 720 horas por liquidação.** Horas além disso não vendem (demanda perdida), mas a saturação decai por elas. Assim, um jogador ausente por semanas não gera receita infinita.
- **Receita sem taxa.** O varejo é comprador NPC: a receita entra no caixa integral, em um lançamento `venda_varejo` do ledger.
- **Preço.** Faixa de 10% a 1000% da referência, igual ao mercado. Preço muda sempre depois de liquidar, então as horas já passadas usam o preço antigo.
- **Demolição bloqueada** enquanto a prateleira tiver estoque (409). Assim o estoque não se perde sem aviso.
- **Concorrência.** Tudo passa pelo lock da empresa, então abastecer, retirar e liquidar não se cruzam. Dez retiradas simultâneas numa prateleira de 50 resultam em exatamente 5 sucessos (teste e2e).

**Aproximações conscientes (a revisar na fase 11, com o simulador de bots):**
- A demanda de cada loja é independente. Lojas concorrentes no mesmo reino **não dividem** a demanda do bairro. A concorrência entra só pela saturação e pelo preço.
- Dentro de uma hora, o preço novo vale a partir da hora seguinte. Se o jogador troca o preço no meio de uma hora, essa fração já é liquidada no preço novo. Efeito pequeno, aceito por enquanto.
- Parâmetros em `config/balance.json` (seção `varejo`). A demanda por reino fica em tabela (`retail_demand`), para o painel admin editar depois.

## D-022 — Qualidade e pesquisa (fase 6)
- **Limite de qualidade vem da pesquisa concluída.** Cada projeto da tabela `research_projects` concede um limite (Q3, Q6, Q9, Q12), em cadeia: cada um exige o anterior. O limite da empresa é o maior concedido (`companyMaxQuality`), sem coluna desnormalizada. Antes da primeira pesquisa, o limite é Q0.
- **Laboratório e caixa.** Cada projeto exige um laboratório pronto no nível mínimo (1 a 5) e custa caixa, pelo ledger. Dura de 1 hora a 2 dias. Só uma pesquisa por vez por empresa (índice único parcial). Ao vencer, a liquidação marca como concluída.
- **Insumos continuam em Q0.** A alternativa seria exigir insumos de qualidade Q>0 na receita. Isso cria um problema de ovo e galinha: nenhum insumo Q>0 existe antes de alguém produzir em Q>0. Por isso, produzir em Qn usa insumos Q0 e paga uma sobretaxa de 10% por nível sobre o custo base (salário + insumos). O tempo não muda. O estoque resultante entra na qualidade Qn.
- **Venda no mercado.** Só anuncia até o limite da empresa. A faixa de preço sobe 10% por nível sobre a referência (Q3 = referência × 1,30). O produto sai do estoque na qualidade anunciada. **O transporte sempre sai de Q0.** Isso corrige um bug da fase 4: o transporte era debitado com a qualidade do produto, então vender em Q>0 falharia sem estoque de transporte Q>0. Os testes de qualidade pegaram o problema.
- **Pendências deste desenho:** qualidade não é atributo do insumo, então uma receita não depende da qualidade do material. Se o jogo precisar disso, a mudança é de receita, não de limite. Sem pesquisa paralela, sem efeito de qualidade no varejo (fica para a fase 7 ou depois), e o catálogo de projetos é fixo em migração (o painel admin da fase 11 edita).

## D-023 — Executivos e overhead (fase 7)
- **Executivos: um de cada cargo por empresa.** Três cargos no catálogo (`executive_roles`), cada um com um bônus e um custo de contratação:
  - Diretor de operações: +10% na taxa de produção (tempo menor, salário de produção menor).
  - Diretor comercial: +10% no potencial das lojas.
  - Diretor de P&D: −15% na duração das pesquisas.
  Contratar debita o custo pelo ledger. Demitir não devolve nada, e o salário já cobrado até então fica cobrado.
- **Overhead cobra só prédios que não produzem e executivos.** Loja e laboratório (tipos sem receita de produção) cobram o salário/hora desde o momento em que ficaram prontos (`buildings.ready_at`). Executivos cobram desde a contratação. **Prédios produtivos não entram:** continuam pagando salário só pelo tempo de produção (D-016). O armazém é produtivo (gera transporte), então também não entra.
- **Cobrança preguiçosa e exata.** Em cada liquidação, cobra-se `salário × segundos desde o último acerto`, a partir do início de cada fonte (`GREATEST(último acerto, pronto/contratação)`). A fração de centavo fica em `overhead_carry`, então dividir o intervalo não muda o total cobrado (teste unitário).
- **Caixa insuficiente não quebra a liquidação.** O overhead paga o que o caixa cobre e o resto vira `overhead_arrears_cents`. O atraso é quitado primeiro quando houver caixa. O caixa nunca fica negativo. Vale a pena lembrar que o atraso é uma dívida real, e a fase 8 (finanças, inadimplência e rating) deve usá-lo, não criar outro mecanismo.
- **Bônus aplicados onde o cálculo acontece:** taxa na cotação e no início da produção (`productionBonusBp`), potencial na simulação do varejo (`bonusBp`), duração na abertura da pesquisa.

**Aproximações conscientes:**
- Os bônus são de cargo fixo, sem nível de executivo. Um executivo mais experiente, com nível e custo crescentes, pode vir no balanceamento (fase 11).
- O salário dos executivos e o custo de contratação são uma primeira calibração. Fase 11 ajusta com o simulador.
- Após uma demissão, o bônus some na hora. Não há carência.

## D-024 — Finanças: empréstimo bancário, cobrança e rating (fase 8)
- **Escopo desta entrega:** empréstimo do banco NPC, cobrança por período, inadimplência, rating e relatório. **P2P e títulos ficam para depois** (ver pendências do roadmap); não entram nesta fase.
- **Juros simples por parcela.** `total = principal + principal × taxaBp × parcelas / 10000`. Parcela = `ceil(total / parcelas)`. A última parcela fecha o total exato. A taxa depende do rating: A 1%, B 1,5%, C 2%, D 4% por parcela. Sem rating E, que não tem crédito.
- **Parcelas diárias** (`periodoParcelaHoras = 24`), de 3 a 24 parcelas. Valor mínimo de R$ 1.000.
- **Limite por rating.** A R$ 1 milhão, B R$ 500 mil, C R$ 200 mil, D R$ 50 mil, E zero. O limite vale para o **total do contrato** somado aos saldos em aberto, não só para o principal. Como o saldo inclui juros, um contrato em aberto reduz o limite disponível até ser pago.
- **Cobrança preguiçosa por período.** Cada período vencido acrescenta a parcela ao *vencido* e tenta pagar com o caixa. Paga o que dá e o resto fica em aberto. Limite de 60 períodos por liquidação; o restante é cobrado na próxima.
- **Inadimplência.** Três períodos seguidos com vencido em aberto viram **inadimplência definitiva** (`defaulted`). O contrato continua sendo cobrado até quitar, mas o histórico fica registrado.
- **Rating derivado do histórico.** Sem histórico é C. Um quitado é B. Dois quitados sem nenhum atraso são A. Uma inadimplência é D; duas ou mais são E. O rating é gravado em `companies.credit_rating` a cada liquidação.
- **Relatório de 30 dias.** Soma do ledger por tipo de lançamento, com entradas e saídas.

**Aproximações conscientes:**
- Os períodos vencidos são cobrados todos com o caixa do momento da liquidação, não com o caixa que existia em cada dia. É a mesma aproximação que o overhead usa.
- A inadimplência não tem penalidade além do rating. Juros de mora, cobrança extra e bloqueios ficam para a fase 11.
- O relatório é uma soma do ledger, sem balanço patrimonial, DRE ou títulos.

## D-025 — Missões e leilões (fase 9)
- **Missões medem progresso só depois de aceitas.** Ao aceitar, a empresa grava `accepted_at`. Todo progresso é contado a partir desse instante: construções, produção e saldo atual (no caso do caixa). Construir uma fazenda antes de aceitar a missão não conta. Isso evita que o jogador aceite uma missão já cumprida e resgate de graça.
- **Progresso é derivado, não armazenado.** Cada consulta calcula o progresso pelo histórico (prédios, lotes de produção, pesquisas, ledger). Não há contador a manter sincronizado. O status (`disponivel`, `aceita`, `concluida`, `recebida`) vem de uma função pura (`missionStatus`).
- **Resgate único.** `claimed_at` é gravado na mesma transação em que o crédito vai ao ledger (`recompensa_missao`). Um segundo resgate responde 409 e não paga de novo.
- **Leilão reserva o lote.** Abrir um leilão tira o lote do estoque na hora (`debitMaterials`, motivo `leilao`), com o id do leilão como referência. Se ninguém der lance, o lote volta ao vendedor (`devolucao_leilao`, status `sem_lances`).
- **Lance mínimo.** Sem lances, é o preço inicial. Com lances, é o lance atual mais 5% (`incrementoMinimoLanceBp = 500`), arredondado para cima. A regra está em `minNextBid`, testada em unidade.
- **Lance é debitado na hora; o líder anterior é reembolsado** (`reembolso_lance`) na mesma transação. Assim o caixa do líder atual sempre reflete o lance e nunca fica dinheiro preso sem dono.
- **Concorrência entre empresas.** Um lance trava as empresas envolvidas em ordem crescente de id (`SELECT … ORDER BY id FOR UPDATE`) antes de travar o leilão. Assim dois lances simultâneos não se deadlockam. Se o líder mudou enquanto o lance esperava o lock, o servidor responde 409 e o cliente tenta de novo; nenhum dinheiro é debitado no conflito.
- **Fechamento preguiçoso.** Leilões vencidos são fechados ao listar o reino (`GET /auctions/:realm`) e antes de cada lance no reino. Cada leilão fecha numa transação separada, para que um erro num não trave os outros. A lista de lotes da própria empresa só lê o estado.
- **Taxa de 3%** (`taxaTransacaoBp = 300`, a mesma do mercado) é descontada do valor que o vendedor recebe. O comprador paga o lance inteiro. A taxa não é creditada a ninguém: o dinheiro sai de circulação. O comprador recebe o lote com a qualidade do lote.
- **Qualidade limitada à pesquisa.** Um lote só pode ter qualidade até a melhor pesquisa concluída da empresa, como no mercado.

**Aproximações conscientes:**
- A lista de leilões é pública dentro do reino, sem paginação além de 50 abertos. Filtros e histórico ficam para depois.
- O lance mínimo não depende de tempo restante. Leilões com um lance no último minuto não ganham prazo extra (anti-sniping fica para a fase 11).
- A taxa de 3% some da economia, sem conta de sistema que a receba. Isso mantém o caixa consistente com o ledger, mas não há como medir quanto a taxa rendeu. Uma conta de sistema fica para a fase 11.
- Missões são um catálogo fixo de seis, criado por migração. Missões dinâmicas ou por evento não entram.
