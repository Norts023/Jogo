# Roadmap

Legenda: ✅ concluída · 🔄 em andamento · ⬜ pendente

| Fase | Tema | Status |
|------|------|--------|
| 1 | Fundação: projeto, Docker, auth, empresa, reinos, painel vazio | ✅ código e testes (Docker pendente de execução) |
| 2 | Prédios e construção: terrenos, construir, upgrade, jobs de tempo | ✅ código e testes |
| 3 | Produção: catálogo de recursos, receitas, estoque, produção por timestamp | ✅ código e testes |
| 4 | Mercado: ofertas, compra, taxas, transporte, histórico de preços, WebSocket | ⬜ |
| 5 | Varejo NPC: lojas, demanda, saturação | ⬜ |
| 6 | Qualidade e pesquisa | ⬜ |
| 7 | Executivos e overhead | ⬜ |
| 8 | Finanças: empréstimos (banco e P2P), rating, inadimplência, títulos, relatórios | ⬜ |
| 9 | Missões e leilões | ⬜ |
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
- Insumos de qualidade > 0 não são consumidos (só Q0, até a fase 6).
