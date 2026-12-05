# Roadmap

Legenda: ✅ concluída · 🔄 em andamento · ⬜ pendente

| Fase | Tema | Status |
|------|------|--------|
| 1 | Fundação: projeto, Docker, auth, empresa, reinos, painel vazio | ✅ código e testes (Docker pendente de execução) |
| 2 | Prédios e construção: terrenos, construir, upgrade, jobs de tempo | ⬜ |
| 3 | Produção: catálogo de recursos, receitas, estoque, produção por timestamp | ⬜ |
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
