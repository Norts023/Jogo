# Império S.A.

Jogo de navegador, multiplayer e persistente, de gestão de empresas em tempo real.
Este README cobre as **Fases 1 a 9 (Fundação, Terrenos e construção, Produção, Mercado, Varejo NPC, Qualidade e pesquisa, Executivos e overhead, Finanças parciais, Missões e leilões)**. Veja `ROADMAP.md` e `DECISOES.md`.

## Estrutura

```
apps/api     NestJS 11 + PostgreSQL (SQL puro, migrations em apps/api/migrations)
apps/web     React 19 + Vite + Tailwind 4 + TanStack Query
docker-compose.yml   Postgres, Redis, API e front
```

## Rodar com Docker (recomendado)

```bash
cp .env.example .env
docker compose up --build
```

- Front: http://localhost:8080
- API: http://localhost:3000/api/health

As migrations são aplicadas automaticamente quando a API sobe.

## Rodar localmente (sem Docker)

Pré-requisitos: Node 22+, PostgreSQL 16 (e Redis 7, opcional nesta fase).

```bash
npm install
export DATABASE_URL=postgres://imperio:imperio@localhost:5432/imperio
export JWT_SECRET=troque-isto

npm run migrate            # aplica migrations pendentes
npm run dev:api            # API em :3000 (watch)
npm run dev:web            # front em :5173 (faz proxy de /api para :3000)
```

## Testes

```bash
export TEST_DATABASE_URL=postgres://postgres:postgres@localhost:5432/imperio_test
DATABASE_URL=$TEST_DATABASE_URL npm run migrate -w apps/api
npm test                       # unitários (api) + unitários (web)
npm run test:e2e -w apps/api   # e2e contra o Postgres real
```

O e2e cria/limpa dados nas tabelas de usuários, empresas e ledger. Use um banco **dedicado a testes**.

## Endpoints da Fase 1

| Método | Rota | Auth | Descrição |
|---|---|---|---|
| GET | `/api/health` | não | Status da API e do banco |
| POST | `/api/auth/register` | não | Cria conta; devolve `token` |
| POST | `/api/auth/login` | não | Login; devolve `token` |
| GET | `/api/auth/me` | Bearer | Usuário logado |
| GET | `/api/realms` | Bearer | Reinos e a empresa do usuário em cada um |
| GET | `/api/companies` | Bearer | Empresas do usuário |
| POST | `/api/companies` | Bearer | Funda empresa `{ realmSlug, name }` |
| GET | `/api/companies/:id` | Bearer | Detalhe (404 se não for sua) |
| GET | `/api/companies/:id/map` | Bearer | Terrenos, prédios, jobs em andamento, estoque e compra de terreno |
| POST | `/api/companies/:id/land-slots` | Bearer | Compra o próximo terreno (limitado pelo nível) |
| POST | `/api/companies/:id/buildings` | Bearer | Constrói `{ landSlotId, buildingTypeId }` |
| POST | `/api/companies/:id/buildings/:buildingId/upgrade` | Bearer | Melhora o prédio um nível |
| POST | `/api/companies/:id/buildings/:buildingId/demolish` | Bearer | Demole e devolve 50% do investido em dinheiro |
| GET | `/api/building-types` | Bearer | Catálogo de prédios com custos e tempos |
| GET | `/api/resources` | Bearer | Catálogo de recursos: produtor, taxa, preço e receita |
| GET | `/api/companies/:id/production/quote` | Bearer | Cotação: tempo, salário, insumos (com o que falta) e se pode iniciar |
| POST | `/api/companies/:id/production` | Bearer | Inicia produção `{ buildingId, resourceSlug, quantity, quality? }` |
| GET | `/api/market/:realm/:resource/book` | Bearer | Livro de ofertas agregado por preço |
| GET | `/api/market/:realm/:resource/history?days=30` | Bearer | Histórico diário: volume, mínimo, máximo e média |
| GET | `/api/companies/:id/market/orders` | Bearer | Ofertas da empresa |
| POST | `/api/companies/:id/market/orders` | Bearer | Anuncia venda `{ resourceSlug, quantity, pricePerUnit, quality? }` |
| DELETE | `/api/companies/:id/market/orders/:orderId` | Bearer | Cancela oferta aberta |
| POST | `/api/companies/:id/market/buy` | Bearer | Compra `{ resourceSlug, quantity, minQuality? }` pelas ofertas mais baratas |
| WS | `/socket.io` | token no handshake | Assinar `market:subscribe` `{ realmSlug }`; recebe `market:update` |

## Checklist de teste manual

Ambiente: `docker compose up --build` ou o modo local.

**Cadastro e login**
- [ ] Criar conta com email em maiúsculas e espaços: o email é salvo normalizado.
- [ ] Senha com menos de 8 caracteres mostra erro e não cria conta.
- [ ] Email já cadastrado mostra "Este email já está cadastrado".
- [ ] Login com senha errada e com email inexistente mostram a mesma mensagem.
- [ ] Recarregar a página mantém a sessão; "Sair" volta para o login.
- [ ] Acessar `/` sem login redireciona para `/login` e volta para a página pedida depois de entrar.

**Reinos e empresa**
- [ ] A tela mostra "Reino Iniciante" (capital R$ 50.000,00) e "Reino Avançado" (R$ 20.000,00).
- [ ] "Fundar empresa aqui" abre o formulário; nome com 2 caracteres mostra erro.
- [ ] Ao criar, vai direto para o painel com caixa igual ao capital do reino.
- [ ] Depois de criada, o reino mostra "Abrir painel" e não aceita nova empresa.
- [ ] Criar empresa com o mesmo nome (em maiúsculas/minúsculas) no mesmo reino mostra erro.
- [ ] Com outra conta, é possível fundar empresa com o mesmo nome em outro reino.
- [ ] Abrir `/empresa/<id-de-outra-conta>` mostra "Empresa não encontrada".

**Painel e responsividade**
- [ ] Painel mostra caixa, valor da empresa, nível, rating ("Sem rating") e estado vazio de terreno.
- [ ] Layout em 390 px (celular): cards em 2 colunas, sem overflow horizontal.
- [ ] Layout em desktop: cards em 4 colunas.

**Robustez**
- [ ] Desligar a API e recarregar mostra erro amigável, não tela branca.
- [ ] Mais de 10 tentativas de login em 1 minuto retornam erro de limite (HTTP 429).

## Checklist de teste manual — Fase 2

- [ ] Painel tem o link "Terrenos e prédios"; a tela mostra 4 terrenos e os materiais iniciais (200 tijolos, 200 tábuas, 100 concreto).
- [ ] Escolher um prédio mostra descrição, tempo e materiais. "Construir" debita o caixa e os materiais na hora.
- [ ] A contagem regressiva decresce a cada segundo e, ao zerar, o prédio vira "Em operação" sem recarregar a página.
- [ ] Durante a obra, "Melhorar" e "Demolir" ficam desabilitados.
- [ ] Sem materiais suficientes, a mensagem diz qual material falta e nada é debitado.
- [ ] "Demolir" pede confirmação e devolve 50% do investido ao caixa.
- [ ] Em 390 px a grade vira uma coluna e nada transborda na horizontal.

## Checklist de teste manual — Fase 3

- [ ] Construa um poço e uma usina: produzir água e energia não pede insumos e só cobra salário.
- [ ] Na tela "Produção", escolher uma fazenda e "Sementes" mostra insumos em vermelho enquanto faltar água e energia.
- [ ] Com insumos suficientes, a cotação mostra o tempo, o salário e o custo total (incluindo insumos), e "Produzir" debita o caixa.
- [ ] Durante a produção, o card mostra a contagem regressiva e não aceita nova produção no mesmo prédio.
- [ ] Ao vencer, o produto aparece no "Materiais" da tela de terrenos sem recarregar a página.
- [ ] Mina: o card mostra "Jazida: X%" e a cotação fica mais lenta quando a jazida cai.
- [ ] Quantidade acima de 100.000 ou qualidade acima de Q0 são recusadas com mensagem clara.

## Checklist de teste manual — Fase 4

- [ ] Com dois jogadores no mesmo reino, o vendedor anuncia tábuas: o estoque de tábuas e de transporte diminui na hora.
- [ ] Sem transporte suficiente, o anúncio é recusado com mensagem clara e nada sai do estoque.
- [ ] Preço fora da faixa (menos de 10% ou mais de 1000% da referência) é recusado.
- [ ] Na tela "Mercado", o outro jogador vê a oferta no livro sem recarregar a página.
- [ ] Comprar mostra quanto foi comprado e o caixa cai pelo valor exato; o vendedor recebe o bruto menos 3%.
- [ ] Comprar com menos caixa que o pedido compra só o que dá, e informa isso.
- [ ] Cancelar uma oferta devolve o produto que sobrou e o transporte não usado.
- [ ] O histórico de 30 dias mostra o volume e a média depois de um negócio.
- [ ] Em 390 px, os chips de recursos rolam na horizontal e nada transborda.

## Checklist de teste manual — Fase 5

- [ ] Sem loja construída, a tela "Varejo" orienta a construir uma e leva a terrenos.
- [ ] Abastecer 40 alimentos com preço de referência tira 40 do estoque da empresa e aparece na prateleira.
- [ ] Preço abaixo de 10% ou acima de 1000% da referência é recusado com a faixa permitida na mensagem.
- [ ] Recurso de produção (ex.: minério) não aparece na lista de produtos e, se enviado pela API, é recusado.
- [ ] Depois de algumas horas, a prateleira diminui, o caixa sobe pelo valor da receita e a saturação passa de 0%.
- [ ] Preço alto (2x a referência) vende visivelmente menos do que o preço de referência no mesmo período.
- [ ] Retirar mais do que há na prateleira é recusado. Retirar o que há devolve ao estoque.
- [ ] Demolir uma loja com estoque na prateleira é recusado. Depois de esvaziar a prateleira, a demolição funciona.
- [ ] Em 390 px, a tabela de demanda e o formulário ficam legíveis, sem transbordar.

## Checklist de teste manual — Fase 6

- [ ] Sem laboratório, a tela "Pesquisa e qualidade" mostra o projeto bloqueado com o motivo (laboratório nível 1).
- [ ] Com laboratório pronto, pesquisar "Controle de qualidade básico" debita o custo e mostra a contagem regressiva.
- [ ] Não é possível iniciar uma segunda pesquisa enquanto a primeira está em andamento.
- [ ] Ao vencer, o projeto aparece como concluído e a qualidade máxima vira Q3.
- [ ] Na Produção, o seletor de qualidade só vai até o limite. Q3 mostra a sobretaxa de 30% sobre o custo base.
- [ ] No Mercado, anunciar acima do limite é recusado. Q3 aceita preço até 1000% da referência ajustada (×1,30).
- [ ] Vender em Q3 não consome transporte de Q3; o transporte sai de Q0.
- [ ] Em 390 px, o seletor de qualidade e a lista de projetos não transbordam.

## Checklist de teste manual — Fase 7

- [ ] Na tela "Executivos e overhead", o overhead por hora é zero antes de construir loja ou laboratório.
- [ ] Construir uma loja aumenta o overhead por hora em R$ 20. Contratar o diretor de operações aumenta em R$ 25.
- [ ] Contratar um cargo debita o custo e o cargo fica "Contratado". Um segundo clique não contrata de novo.
- [ ] Com caixa insuficiente para o overhead, aparece o aviso de atraso; quando entra dinheiro, o atraso some.
- [ ] Demitir remove o bônus e o salário na hora.
- [ ] Em 390 px, os cartões de cargo e o resumo cabem na tela.

## Checklist de teste manual — Fase 8

- [ ] Na tela "Finanças", o rating começa em C e o limite disponível é R$ 200 mil.
- [ ] Pedir R$ 10.000 em 12x mostra a prévia do total com juros de 2% por parcela e a parcela. Depois de contratar, o caixa sobe pelo valor pedido.
- [ ] Valor acima do disponível mostra "Acima do disponível" e o botão fica desabilitado.
- [ ] Com caixa zerado, depois de alguns dias sem pagar, aparece "Em atraso" e o empréstimo vira "Inadimplente" no terceiro período seguido.
- [ ] Com inadimplência, o rating vira D e o limite cai para R$ 50 mil.
- [ ] Quitar um contrato sem atraso sobe o rating para B.
- [ ] O relatório de 30 dias mostra as parcelas pagas como saídas.
- [ ] Em 390 px, o formulário e os cartões de contrato cabem na tela.

## Checklist de teste manual — Fase 9

- [ ] Na tela "Missões e leilões", as seis missões aparecem como "Disponível" com progresso zero.
- [ ] Aceitar "Primeira fazenda" muda o status para "Em andamento". Construir uma fazenda depois disso leva a barra a 1/1 e mostra "Resgatar recompensa".
- [ ] Resgatar paga R$ 5 mil e o botão some. Recarregar a página não permite resgatar de novo.
- [ ] Colocar um lote de alimentos em leilão tira o lote do estoque na hora e aparece em "Meus lotes" como "Aberto".
- [ ] Um segundo jogador vê o leilão em "Leilões abertos", com o lance mínimo calculado (+5% sobre o lance atual).
- [ ] Um lance abaixo do mínimo fica com o botão desabilitado. Um lance válido aparece como novo lance atual e o líder anterior recebe o dinheiro de volta.
- [ ] Ao terminar o tempo, o comprador recebe o lote e o vendedor recebe o lance menos 3%. Em "Meus lotes", aparece o valor e a taxa.
- [ ] Um leilão sem lances volta ao vendedor como "Sem lances".
- [ ] Em 390 px, a lista de missões e os formulários de lance cabem na tela.

## Estado desta entrega

- Testes automatizados: API 63 unitários + 104 e2e (incluindo concorrência em empresa, construção, upgrade, produção, mercado, varejo, pesquisa, executivos, finanças, missões e leilões), web 5 unitários.
- Build do front e da API validados localmente.
- Os Dockerfiles e o `docker-compose.yml` foram escritos, mas **não executados** ainda. Valide com `docker compose up --build`.
