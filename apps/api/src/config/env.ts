export interface Env {
  DATABASE_URL: string;
  JWT_SECRET: string;
  JWT_EXPIRES_IN: string;
  PORT: number;
}

/**
 * Lê e valida variáveis de ambiente. Falha cedo se algo essencial faltar.
 * Em produção JWT_SECRET é obrigatório; em dev/test há um fallback explícito e inseguro.
 */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const isProd = source.NODE_ENV === 'production';
  const DATABASE_URL = source.DATABASE_URL;
  if (!DATABASE_URL) throw new Error('DATABASE_URL é obrigatória');

  const JWT_SECRET = source.JWT_SECRET ?? (isProd ? undefined : 'dev-only-insecure-secret');
  if (!JWT_SECRET) throw new Error('JWT_SECRET é obrigatória em produção');

  return {
    DATABASE_URL,
    JWT_SECRET,
    JWT_EXPIRES_IN: source.JWT_EXPIRES_IN ?? '7d',
    PORT: Number(source.PORT ?? 3000),
  };
}
