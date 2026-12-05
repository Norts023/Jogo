# Império S.A.

Jogo de navegador, multiplayer e persistente, de gestão de empresas em tempo real.
Este README cobre a **Fase 1 (Fundação)**. Veja `ROADMAP.md` e `DECISOES.md`.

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

## Estado desta entrega

- Testes automatizados: API 3 unitários + 16 e2e (incluindo 5 criações simultâneas de empresa), web 2 unitários.
- Build do front e da API validados localmente.
- Os Dockerfiles e o `docker-compose.yml` foram escritos, mas **não executados** ainda. Valide com `docker compose up --build`.
