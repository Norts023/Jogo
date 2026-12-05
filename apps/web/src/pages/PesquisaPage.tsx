import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, type Company } from '../lib/api';
import { formatDuration, formatMoney } from '../lib/format';
import { Countdown } from '../components/Countdown';

interface ProjetoView {
  slug: string;
  name: string;
  description: string;
  requires: string | null;
  labLevelMin: number;
  costCents: number;
  durationSeconds: number;
  qualityGrant: number;
  status: 'concluido' | 'ativo' | 'disponivel' | 'bloqueado';
  reason: string | null;
}

interface Overview {
  labLevel: number;
  money: number;
  maxQuality: number;
  active: { slug: string; endsAt: string } | null;
  projects: ProjetoView[];
}

const STATUS_LABEL: Record<ProjetoView['status'], string> = {
  concluido: 'Concluído',
  ativo: 'Em andamento',
  disponivel: 'Disponível',
  bloqueado: 'Bloqueado',
};

export function PesquisaPage() {
  const { companyId = '' } = useParams();
  const queryClient = useQueryClient();

  const company = useQuery({
    queryKey: ['company', companyId],
    queryFn: () => api<Company>(`/companies/${companyId}`),
    enabled: !!companyId,
  });
  const overview = useQuery({
    queryKey: ['research', companyId],
    queryFn: () => api<Overview>(`/companies/${companyId}/research`),
    enabled: !!companyId,
  });

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['research', companyId] });
    queryClient.invalidateQueries({ queryKey: ['company', companyId] });
  };

  const start = useMutation({
    mutationFn: (projectSlug: string) =>
      api(`/companies/${companyId}/research`, { method: 'POST', body: { projectSlug } }),
    onSuccess: refresh,
  });

  if (overview.isLoading) return <p className="text-slate-500">Carregando pesquisa…</p>;
  if (overview.isError || !overview.data) {
    return (
      <p role="alert" className="rounded-md bg-red-50 p-3 text-red-700">
        Não foi possível carregar a pesquisa.
      </p>
    );
  }
  const o = overview.data;
  const startError = start.error instanceof ApiError ? start.error.message : null;

  return (
    <section className="space-y-5">
      <header>
        <Link to={`/empresa/${companyId}`} className="text-sm text-slate-500 hover:underline">
          ← {company.data?.name ?? 'Painel'}
        </Link>
        <h1 className="mt-1 text-2xl font-bold tracking-tight">Pesquisa e qualidade</h1>
        <p className="text-sm text-slate-600">
          Pesquisas liberam níveis de qualidade para produção e venda. Uma pesquisa por vez, com laboratório no nível exigido.
        </p>
      </header>

      <div className="grid grid-cols-3 gap-3">
        <Stat label="Caixa" value={formatMoney(o.money)} />
        <Stat label="Laboratório" value={`Nível ${o.labLevel}`} />
        <Stat label="Qualidade máxima" value={`Q${o.maxQuality}`} />
      </div>

      {o.active && (
        <div className="rounded-2xl bg-amber-50 p-4 text-sm text-amber-900">
          Em andamento: <strong>{o.projects.find((p) => p.slug === o.active!.slug)?.name}</strong> · faltam{' '}
          <Countdown endsAt={o.active.endsAt} onDone={refresh} />
        </div>
      )}

      {startError && (
        <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
          {startError}
        </p>
      )}

      <div className="grid gap-3 md:grid-cols-2">
        {o.projects.map((p) => (
          <article key={p.slug} className="space-y-3 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="font-semibold">{p.name}</h2>
                <p className="text-sm text-slate-600">{p.description}</p>
              </div>
              <span className="shrink-0 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700">
                {STATUS_LABEL[p.status]}
              </span>
            </div>
            <p className="text-sm text-slate-600">
              Custo {formatMoney(p.costCents)} · {formatDuration(p.durationSeconds)} · laboratório nível {p.labLevelMin} · libera Q{p.qualityGrant}
            </p>
            {p.reason && p.status !== 'concluido' && p.status !== 'ativo' && <p className="text-sm text-slate-500">{p.reason}</p>}
            {p.status === 'disponivel' && !p.reason && (
              <button
                onClick={() => start.mutate(p.slug)}
                disabled={start.isPending}
                className="w-full rounded-lg bg-slate-900 py-2.5 font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {start.isPending && start.variables === p.slug ? 'Iniciando…' : 'Pesquisar'}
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
