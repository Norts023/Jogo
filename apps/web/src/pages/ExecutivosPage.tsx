import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, type Company } from '../lib/api';
import { formatMoney } from '../lib/format';

interface Role {
  slug: string;
  name: string;
  description: string;
  bonusKind: 'producao' | 'varejo' | 'pesquisa';
  bonusPct: number;
  hireCostCents: number;
  salaryPerHourCents: number;
  hired: boolean;
  hiredAt: string | null;
}

interface Overview {
  money: number;
  overhead: { perHourCents: number; buildingsCharged: number; arrearsCents: number };
  roles: Role[];
}

const EFFECT: Record<Role['bonusKind'], string> = {
  producao: 'Taxa de produção',
  varejo: 'Potencial das lojas',
  pesquisa: 'Duração das pesquisas (reduz)',
};

export function ExecutivosPage() {
  const { companyId = '' } = useParams();
  const queryClient = useQueryClient();

  const company = useQuery({
    queryKey: ['company', companyId],
    queryFn: () => api<Company>(`/companies/${companyId}`),
    enabled: !!companyId,
  });
  const data = useQuery({
    queryKey: ['executives', companyId],
    queryFn: () => api<Overview>(`/companies/${companyId}/executives`),
    enabled: !!companyId,
  });

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['executives', companyId] });
    queryClient.invalidateQueries({ queryKey: ['company', companyId] });
  };

  const hire = useMutation({
    mutationFn: (roleSlug: string) => api(`/companies/${companyId}/executives`, { method: 'POST', body: { roleSlug } }),
    onSuccess: refresh,
  });
  const dismiss = useMutation({
    mutationFn: (roleSlug: string) => api(`/companies/${companyId}/executives/${roleSlug}`, { method: 'DELETE' }),
    onSuccess: refresh,
  });

  if (data.isLoading) return <p className="text-slate-500">Carregando executivos…</p>;
  if (data.isError || !data.data) {
    return (
      <p role="alert" className="rounded-md bg-red-50 p-3 text-red-700">
        Não foi possível carregar os executivos.
      </p>
    );
  }
  const o = data.data;
  const error = (hire.error ?? dismiss.error) instanceof ApiError ? ((hire.error ?? dismiss.error) as ApiError).message : null;

  return (
    <section className="space-y-5">
      <header>
        <Link to={`/empresa/${companyId}`} className="text-sm text-slate-500 hover:underline">
          ← {company.data?.name ?? 'Painel'}
        </Link>
        <h1 className="mt-1 text-2xl font-bold tracking-tight">Executivos e overhead</h1>
        <p className="text-sm text-slate-600">Diretores dão bônus permanentes e cobram salário por hora. Lojas e laboratórios também têm custo fixo.</p>
      </header>

      <div className="grid grid-cols-3 gap-3">
        <Stat label="Caixa" value={formatMoney(o.money)} />
        <Stat label="Overhead por hora" value={formatMoney(o.overhead.perHourCents)} />
        <Stat label="Atraso" value={formatMoney(o.overhead.arrearsCents)} />
      </div>

      {o.overhead.arrearsCents > 0 && (
        <p role="alert" className="rounded-2xl bg-red-50 p-4 text-sm text-red-800">
          Há {formatMoney(o.overhead.arrearsCents)} de overhead em atraso. Ele é quitado primeiro quando houver caixa.
        </p>
      )}

      {error && (
        <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}

      <div className="grid gap-3 md:grid-cols-2">
        {o.roles.map((r) => (
          <article key={r.slug} className="space-y-3 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="font-semibold">{r.name}</h2>
                <p className="text-sm text-slate-600">{r.description}</p>
              </div>
              {r.hired && <span className="shrink-0 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-800">Contratado</span>}
            </div>
            <p className="text-sm text-slate-600">
              Bônus: {r.bonusPct}% em {EFFECT[r.bonusKind].toLowerCase()} · contratação {formatMoney(r.hireCostCents)} · salário {formatMoney(r.salaryPerHourCents)}/h
            </p>
            {r.hired ? (
              <button
                onClick={() => dismiss.mutate(r.slug)}
                disabled={dismiss.isPending}
                className="w-full rounded-lg border border-slate-300 py-2.5 font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
              >
                Demitir
              </button>
            ) : (
              <button
                onClick={() => hire.mutate(r.slug)}
                disabled={hire.isPending || o.money < r.hireCostCents}
                className="w-full rounded-lg bg-slate-900 py-2.5 font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {o.money < r.hireCostCents ? 'Caixa insuficiente' : 'Contratar'}
              </button>
            )}
          </article>
        ))}
      </div>
    </section>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
      <p className="text-xs uppercase tracking-wide text-slate-500">{label}</p>
      <p className="mt-1 text-lg font-bold tabular-nums md:text-xl">{value}</p>
    </div>
  );
}
