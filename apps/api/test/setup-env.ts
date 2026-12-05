// Carregado antes dos testes e2e: relaxa rate limit (muitas requisições do mesmo IP)
// e aponta para o banco de teste.
process.env.AUTH_RATE_LIMIT = '1000';
process.env.GLOBAL_RATE_LIMIT = '10000';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/imperio_test';
process.env.JWT_SECRET = 'test-secret';
