# Roadmap

Legenda: ✅ concluída · 🔄 em andamento · ⬜ pendente

| Fase | Tema | Status |
|------|------|--------|
| 1 | Fundação: projeto, Docker, auth, empresa, reinos, painel vazio | ✅ código e testes (Docker pendente de execução) |
| 2 | Prédios e construção: terrenos, construir, upgrade, jobs de tempo | ✅ código e testes |
| 3 | Produção: catálogo de recursos, receitas, estoque, produção por timestamp | ✅ código e testes |
| 4 | Mercado: ofertas, compra, taxas, transporte, histórico de preços, WebSocket | ✅ código e testes |
| 5 | Varejo NPC: lojas, demanda, saturação | ✅ código e testes |
| 6 | Qualidade e pesquisa | ✅ código e testes |
| 7 | Executivos e overhead | ✅ código e testes |
| 8 | Finanças: empréstimos (banco e P2P), rating, inadimplência, títulos, relatórios | ✅ parcial: banco, rating, inadimplência e relatório (P2P e títulos pendentes) |
| 9 | Missões e leilões | ✅ código e testes |
| 10 | Social: ranking, conquistas, chat, notificações, enciclopédia | ⬜ |
| 11 | Balanceamento: simulador de bots, painel admin, ajustes | ⬜ |
| 12 | Polimento e deploy: carga, segurança, monitoramento | ⬜ |

## Fase 1 — o que entrou
- Monorepo (npm workspaces), Docker Compose, runner de migrations SQL.
- Cadastro, login, `/auth/me`, rate limit em auth.
- Reinos seedados (Iniciante e Avançado), listagem com a empresa do usuário em cada um.
- Criação de empresa com capital inicial e lançamento no ledger, em transação.
- Front: login/cadastro, escolha de reino, fundação de empresa, painel vazio com caixa, valor, nível e rating.
- Testes: 3 unitários e 16 e2e no backend (incluindo concorrência), 2 unitários no front.

## Fora da fase 1 (conscientemente)
- Terrenos (`land_slots`) — entram na fase 2 junto com prédios.
- Upload de logo, OAuth, refresh token, recuperação de senha.
- Redis em uso (sobe no compose, mas nenhuma fila ainda).

## Fase 2 — o que entrou
- Terrenos (`land_slots`): 4 iniciais, ampliação por compra limitada pelo nível.
- Catálogo de 8 tipos de prédio com custo em dinheiro e materiais, tempo e salário/hora.
- Construir, melhorar (até nível 10) e demolir (reembolso de 50%). Obras por timestamp, resolvidas de forma preguiçosa.
- Materiais e estoque por qualidade, com auditoria de movimentação. Kit inicial na criação da empresa.
- Front: tela "Terrenos e prédios" com contagem regressiva, materiais, compra de terreno e ações por prédio. Mobile-first e verificada por screenshot em 390 px.
- Testes: API 9 unitários (inclui cálculos de terreno, upgrade e reembolso) + 30 e2e (inclui 2 cenários de concorrência: duas construções com caixa para uma, e 10 upgrades simultâneos). Front 3 unitários.

## Pendências conscientes da fase 2
- Cobrança de salários dos prédios: fase 3, junto com a produção.
- Sweep agendado para resolver obras vencidas sem acesso do jogador: não necessário para corretude (a resolução é preguiçosa), entra com notificações (fase 10).
- Materiais demolidos não são reembolsados.

## Fase 3 — o que entrou
- Catálogo de 14 recursos (base, agricultura, mineração, alimentos, construção, manufatura), cada um com produtor, taxa, preço de referência e receita.
- Produção por timestamp: cotação (`GET .../production/quote`) e início (`POST .../production`). Reserva de insumos, cobrança de salário e custo de insumos, tudo em transação.
- Abundância de poços e minas, com decaimento preguiçoso (0,2 ponto/dia) e efeito direto no tempo.
- Liquidação centralizada (`settleCompany`): obras, produção e abundância.
- Qualidade parametrizada (Q0 até a pesquisa).
- Front: tela "Produção" com cotação em tempo real, insumos faltantes em vermelho e contagem regressiva.
- Testes: API 18 unitários (cálculo puro) + 44 e2e (inclui 3 cenários de concorrência, idempotência de liquidação e invariante do ledger). Front 3 unitários.

## Pendências conscientes da fase 3
- Bônus de executivos (fase 7) e overhead (fase 7): o fator fica em 1 e 0.
- Cancelar produção em andamento não existe ainda.
- Regeneração de abundância não existe (ver D-017).
- Insumos de qualidade > 0 não são consumidos (ver D-022: produção em Qn usa insumos Q0 e paga sobretaxa).

## Fase 4 — o que entrou
- Livro de ofertas por reino, com compra pela oferta mais barata que atende a qualidade mínima.
- Anúncio com custódia de produto e transporte, cancelamento e conclusão com devolução do transporte não usado.
- Taxa de 3% do vendedor como sumidouro. Faixa de preço de 10% a 1000% da referência.
- Histórico de negócios por dia (média, mínimo, máximo, volume) e gráfico na tela.
- WebSocket autenticado com atualização ao vivo do livro.
- Front: tela "Mercado" com livro, compra, venda com cálculo de taxa e transporte, minhas ofertas e histórico.
- Testes: API 23 unitários + 63 e2e (inclui 3 cenários de concorrência, conservação de bens, conexão WebSocket recusada sem token e evento recebido). Web 5 unitários.

## Pendências conscientes da fase 4
- Contratos diretos entre jogadores (seção 3.10 do prompt) não entraram nesta fase.
- Ofertas de qualidade > 0 esperam a pesquisa (fase 6).
- Ainda não há cancelamento parcial nem alteração de preço de oferta aberta.
- Recurso "transporte" só aparece no catálogo como produto do armazém; não há tela própria para ele.

## Fase 5 — o que entrou
- Lojas (prédio `loja`) com prateleira por recurso: abastecer tira do estoque, retirar devolve.
- Demanda por reino e recurso (`retail_demand`): alimentos, peças e tábuas.
- Vendas por hora, com preço (elasticidade e teto), saturação do bairro (meia-vida de 72 h) e nível da loja. Liquidação preguiçosa e aditiva dentro de `settleCompany`.
- Receita entra no caixa pelo ledger (`venda_varejo`), sem taxa. Histórico da prateleira em `retail_shelf_movements`.
- Demolição de loja bloqueada enquanto houver estoque na prateleira.
- Front: tela "Varejo" com lojas, saturação, potencial por dia, retirada, abastecimento com faixa de preço e tabela de demanda. Link no painel.
- Testes: API 35 unitários (12 novos: fatores, limite de prateleira, aditividade, saturação, limite de horas) + 73 e2e (10 novos: demanda, rejeições, abastecer e retirar, liquidação com ledger, idempotência, demolição, concorrência). Web 5 unitários.

## Pendências conscientes da fase 5
- Lojas concorrentes do mesmo reino não dividem a demanda do bairro (ver D-021).
- Sem tempo real para o varejo: a tela atualiza sozinha a cada 30 s.
- Salários e overhead das lojas ainda não são cobrados (fase 7).
- Qualidade acima de Q0 no varejo espera a pesquisa (fase 6).
- A tela de varejo não foi conferida por screenshot em 390 px nesta entrega.

## Fase 6 — o que entrou
- Catálogo de 4 projetos de pesquisa em cadeia (Q3, Q6, Q9, Q12), com laboratório de nível 1 a 5, custo e duração. Uma pesquisa por vez.
- Limite de qualidade da empresa derivado da pesquisa concluída. Liquidação marca a conclusão.
- Produção em Qn: sobretaxa de 10% por nível sobre o custo base. Insumos seguem em Q0 (D-022).
- Mercado: anúncio em Qn até o limite; faixa de preço sobe 10% por nível; livro e compra por qualidade mínima.
- Bug da fase 4 corrigido: o transporte de uma venda agora sai sempre de Q0.
- Front: tela "Pesquisa e qualidade" (laboratório, qualidade máxima, em andamento, projetos com motivo de bloqueio); seletor de qualidade na Produção e no Mercado.
- Testes: API 45 unitários (10 novos: estado de pesquisa, multiplicador, sobretaxa) + 81 e2e (8 novos: catálogo, bloqueios, conclusão, sobretaxa e crédito em Q3, venda acima e dentro do limite, isolamento entre empresas). Web 5 unitários.

## Pendências conscientes da fase 6
- Insumos de qualidade > 0 não são consumidos (D-022).
- Efeito de qualidade no varejo ainda não existe.
- Catálogo de pesquisas fixo em migração; o painel admin (fase 11) edita.
- Telas de pesquisa e qualidade não conferidas por screenshot em 390 px nesta entrega.

## Fase 7 — o que entrou
- Três cargos de executivo (operações, comercial, P&D), um por empresa, com bônus de produção, varejo e pesquisa. Contratar e demitir pelo ledger.
- Overhead: lojas e laboratórios cobram salário/hora desde que ficaram prontos; executivos desde a contratação. Cobrança preguiçosa, sem perda de centavo.
- Atraso de overhead quando o caixa não cobre. Quitado primeiro quando houver caixa.
- Front: tela "Executivos e overhead" com caixa, overhead por hora, atraso, contratar e demitir. Link no painel.
- Migração 007 (ready_at, estado do overhead, cargos e contratos).
- Testes: API 52 unitários (7 novos: acumulação, pagamento parcial, duração com bônus) + 88 e2e (7 novos: contratação, overhead em 10 h, atraso e quitação, bônus de produção e de pesquisa, demissão). Web 5 unitários.

## Pendências conscientes da fase 7
- Executivos sem nível nem progressão (ver D-023).
- Bônus comercial: testado só em unitário (potencial do varejo), não em e2e.
- Custos de executivo e de contratação são calibração inicial; fase 11 ajusta.
- Atraso de overhead ainda não tem juros nem consequência. A fase 8 (inadimplência) define isso.
- Telas de executivos não conferidas por screenshot em 390 px nesta entrega.

## Fase 8 — o que entrou
- Empréstimo do banco NPC: 3 a 24 parcelas diárias, juros simples por parcela, limite pelo rating.
- Cobrança por período no `settleCompany`, com atraso, vencido e inadimplência definitiva após 3 períodos seguidos.
- Rating A a E derivado do histórico de contratos, gravado em `companies.credit_rating`.
- Relatório de 30 dias do ledger por tipo de lançamento.
- Front: tela "Finanças" com rating, limite e disponível, formulário com prévia de total e parcela, contratos e relatório.
- Migração 008 e configuração `financas` em `balance.json`.
- Testes: API 58 unitários (7 novos: rating, termos, cobrança por período) + 94 e2e (6 novos: contrato exato, validações, cobrança de dois períodos, inadimplência com rating D, quitação com rating B). Web 5 unitários.

## Pendências conscientes da fase 8
- **Empréstimo P2P (entre jogadores)** não entrou. Precisa de ofertas, aceite e garantia.
- **Títulos (dívida emitida pela empresa)** não entraram.
- Penalidades da inadimplência além do rating: juros de mora, cobrança extra, bloqueio de funções.
- Relatório sem balanço patrimonial, DRE ou fluxo de caixa por dia.
- Telas de finanças não conferidas por screenshot em 390 px nesta entrega.


## Fase 9 — o que entrou
- Missões: seis missões seeded (construir fazenda e laboratório, produção de sementes, vitrine de alimentos no varejo, pesquisa controle-básico, caixa de 10 milhões). Progresso contado só depois de aceitar; resgate único que paga pelo ledger.
- Leilões entre empresas no reino: lote reservado no estoque, lance mínimo de +5%, reembolso automático do líder superado, taxa de 3%, fechamento preguiçoso e devolução do lote quando não há lances.
- Lances com travas ordenadas por empresa e 409 quando o líder mudou durante a espera.
- Front: tela "Missões e leilões" com progresso, leilões abertos com prévia de lance mínimo, criação de lote e meus lotes. Link no painel.
- Migração 009 e configuração `leiloes` em `balance.json`.
- Testes: API 63 unitários (5 novos: status da missão, lance mínimo) + 104 e2e (10 novos: 5 de missões, 5 de leilões). Web 5 unitários.

## Pendências conscientes da fase 9
- Anti-sniping (prolongar leilão com lance no fim) e histórico de leilões fechados.
- Missões dinâmicas, por evento ou com cadeias.
- Contabilidade da taxa de leilão (hoje é destruída).
- Telas de missões e leilões não conferidas por screenshot em 390 px.
- Cenários de concorrência de leilão com mais de dois lances simultâneos e fechamento concorrente com lance ainda não cobertos por e2e.
