import { loadEnv } from './env';

describe('loadEnv', () => {
  it('exige DATABASE_URL', () => {
    expect(() => loadEnv({})).toThrow('DATABASE_URL é obrigatória');
  });

  it('exige JWT_SECRET em produção', () => {
    expect(() => loadEnv({ DATABASE_URL: 'postgres://x', NODE_ENV: 'production' })).toThrow('JWT_SECRET');
  });

  it('usa defaults em desenvolvimento', () => {
    const env = loadEnv({ DATABASE_URL: 'postgres://x' });
    expect(env.JWT_EXPIRES_IN).toBe('7d');
    expect(env.PORT).toBe(3000);
    expect(env.JWT_SECRET).toBeTruthy();
  });
});
