import { useParams, Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api, ApiError, type Company } from '../lib/api';
import { formatMoney } from '../lib/format';

export function PanelPage() {
  const { companyId } = useParams();
  const company = useQuery({
    queryKey: ['company', companyId],
    queryFn: () => api<Company>(`/companies/${companyId}`),
    enabled: !!companyId,
  });

  if (company.isLoading) return <p className="text-slate-500">Carregando empresa…</p>;

  if (company.isError) {
    const notFound = company.error instanceof ApiError && company.error.status === 404;
    return (
      <div className="rounded-2xl bg-white p-6 shadow-sm">
        <p className="text-slate-700">{notFound ? 'Empresa não encontrada.' : 'Erro ao carregar a empresa.'}</p>
        <Link to="/" className="mt-3 inline-block font-semibold text-slate-900 underline">
          Voltar aos reinos
        </Link>
      </div>
    );
  }

  const c = company.data!;

  return (
    <section className="space-y-6">
      <header>
        <p className="text-sm text-slate-500">{c.realm.name}</p>
        <h1 className="text-2xl font-bold tracking-tight">{c.name}</h1>
      </header>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Caixa" value={formatMoney(c.money)} />
        <Stat label="Valor da empresa" value={formatMoney(c.companyValue)} />
        <Stat label="Nível" value={String(c.companyLevel)} />
        <Stat label="Rating de crédito" value={c.creditRating ?? 'Sem rating'} />
      </div>

      <div className="grid gap-3 md:grid-cols-3">
        <Link
          to={`/empresa/${c.id}/terrenos`}
          className="block rounded-2xl bg-slate-900 p-5 text-white shadow-sm hover:bg-slate-800"
        >
          <p className="font-semibold">Terrenos e prédios →</p>
          <p className="mt-1 text-sm text-slate-300">Construa, melhore e gerencie seus prédios.</p>
        </Link>
        <Link
          to={`/empresa/${c.id}/mercado`}
          className="block rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200 hover:bg-slate-50"
        >
          <p className="font-semibold">Mercado →</p>
          <p className="mt-1 text-sm text-slate-600">Compre e venda com outros jogadores.</p>
        </Link>
        <Link
          to={`/empresa/${c.id}/producao`}
          className="block rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200 hover:bg-slate-50"
        >
          <p className="font-semibold">Produção →</p>
          <p className="mt-1 text-sm text-slate-600">Transforme insumos em recursos nos seus prédios.</p>
        </Link>
        <Link
          to={`/empresa/${c.id}/varejo`}
          className="block rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200 hover:bg-slate-50"
        >
          <p className="font-semibold">Varejo →</p>
          <p className="mt-1 text-sm text-slate-600">Abasteça suas lojas e defina preços.</p>
        </Link>
        <Link
          to={`/empresa/${c.id}/pesquisa`}
          className="block rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200 hover:bg-slate-50"
        >
          <p className="font-semibold">Pesquisa →</p>
          <p className="mt-1 text-sm text-slate-600">Libere qualidade para produzir e vender.</p>
        </Link>
        <Link
          to={`/empresa/${c.id}/executivos`}
          className="block rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200 hover:bg-slate-50"
        >
          <p className="font-semibold">Executivos e overhead →</p>
          <p className="mt-1 text-sm text-slate-600">Contrate diretores e veja os custos fixos.</p>
        </Link>
        <Link
          to={`/empresa/${c.id}/financas`}
          className="block rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200 hover:bg-slate-50"
        >
          <p className="font-semibold">Finanças →</p>
          <p className="mt-1 text-sm text-slate-600">Empréstimos, rating e relatório.</p>
        </Link>
        <Link
          to={`/empresa/${c.id}/missoes`}
          className="block rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200 hover:bg-slate-50"
        >
          <p className="font-semibold">Missões e leilões →</p>
          <p className="mt-1 text-sm text-slate-600">Metas com recompensa e lotes no leilão do reino.</p>
        </Link>
      </div>

      <div className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
        <h2 className="font-semibold">Alertas</h2>
        <p className="mt-1 text-sm text-slate-500">Nenhum alerta no momento.</p>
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
