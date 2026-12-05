const BASE = import.meta.env.VITE_API_URL ?? '/api';
const TOKEN_KEY = 'imperio.token';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export const session = {
  getToken: () => localStorage.getItem(TOKEN_KEY),
  setToken: (token: string) => localStorage.setItem(TOKEN_KEY, token),
  clear: () => localStorage.removeItem(TOKEN_KEY),
};

interface RequestOptions {
  method?: 'GET' | 'POST' | 'DELETE';
  body?: unknown;
}

/** Cliente HTTP mínimo: adiciona o Bearer token e normaliza erros da API. */
export async function api<T>(path: string, { method = 'GET', body }: RequestOptions = {}): Promise<T> {
  const token = session.getToken();
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401 && token) session.clear();
    const raw = data?.message;
    const message = Array.isArray(raw) ? raw.join(', ') : (raw ?? 'Erro inesperado');
    throw new ApiError(res.status, message);
  }
  return data as T;
}

export interface User {
  id: string;
  email: string;
}

export interface Realm {
  id: number;
  slug: string;
  name: string;
  description: string;
  startingCapital: number;
  myCompanyId: string | null;
}

export interface Company {
  id: string;
  name: string;
  logoUrl: string | null;
  money: number;
  companyLevel: number;
  companyValue: number;
  creditRating: string | null;
  createdAt: string;
  realm: { id: number; slug: string; name: string };
}

export interface BuildingType {
  id: number;
  slug: string;
  name: string;
  category: string;
  description: string;
  buildCost: { money: number; tijolos: number; tabuas: number; concreto: number; seconds: number };
  salaryPerHour: number;
}

export interface CompanyMap {
  company: { id: string; money: number; companyLevel: number };
  inventory: { slug: string; name: string; quantity: number }[];
  landPurchase: { owned: number; max: number; nextPrice: number | null };
  slots: {
    id: string;
    slotNumber: number;
    building: {
      id: string;
      level: number;
      status: 'construindo' | 'pronto';
      investedCents: number;
      salaryPerHour: number;
      abundance: number | null;
      type: { id: number; slug: string; name: string; category: string };
      job: { kind: 'construcao' | 'upgrade'; toLevel: number; startsAt: string; endsAt: string } | null;
      production: { resourceSlug: string; resourceName: string; quantity: number; endsAt: string } | null;
    } | null;
  }[];
}

export interface Resource {
  slug: string;
  name: string;
  category: string;
  producer: { typeId: number; slug: string; name: string } | null;
  unitsPerHourPerLevel: number;
  referencePrice: number;
  inputs: { slug: string; name: string; qtyPerUnit: number; referencePrice: number }[];
}

export interface ProductionQuote {
  resource: { slug: string; name: string };
  quantity: number;
  quality: number;
  hours: number;
  seconds: number;
  salaryCents: number;
  inputCostCents: number;
  qualityCents: number;
  totalCents: number;
  inputs: { slug: string; need: number; unitPriceCents: number; costCents: number; have: number }[];
  shortages: { slug: string; missing: number }[];
  money: number;
  canStart: boolean;
}
