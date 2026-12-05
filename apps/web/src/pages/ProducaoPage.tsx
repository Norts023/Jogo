import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, type CompanyMap, type ProductionQuote, type Resource } from '../lib/api';
import { formatDuration, formatMoney } from '../lib/format';
import { Countdown } from '../components/Countdown';

type ReadyBuilding = Extract<CompanyMap['slots'][number]['building'], object> & { id: string };

export function ProducaoPage() {
  const { companyId = '' } = useParams();
  const queryClient = useQueryClient();

  const map = useQuery({
    queryKey: ['map', companyId],
    queryFn: () => api<CompanyMap>(`/companies/${companyId}/map`),
    enabled: !!companyId,
    refetchInterval: 20_000,
  });
  const catalog = useQuery({ queryKey: ['resources'], queryFn: () => api<Resource[]>('/resources') });
  const research = useQuery({
    queryKey: ['research', companyId],
    queryFn: () => api<{ maxQuality: number }>(`/companies/${companyId}/research`),
    enabled: !!companyId,
  });
  const maxQuality = research.data?.maxQuality ?? 0;

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['map', companyId] });
    queryClient.invalidateQueries({ queryKey: ['company', companyId] });
  };

  if (map.isLoading || catalog.isLoading) return <p className="text-slate-500">Carregando produção…</p>;
  if (!map.data || !catalog.data) {
    return (
      <p role="alert" className="rounded-md bg-red-50 p-3 text-red-700">
        Não foi possível carregar a produção.
      </p>
    );
  }

  const producing = map.data.slots.filter((s) => s.building && s.building.status === 'pronto' && !s.building.job);
  const ready = producing.map((s) => s.building as ReadyBuilding);

  return (
    <section className="space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link to={`/empresa/${companyId}`} className="text-sm text-slate-500 hover:underline">
            ← Painel
          </Link>
          <h1 className="text-2xl font-bold tracking-tight">Produção</h1>
          <p className="text-sm text-slate-600">Escolha o que cada prédio produz. Insumos saem do estoque na hora.</p>
        </div>
        <p className="text-sm text-slate-600">
          Caixa: <strong className="tabular-nums text-slate-900">{formatMoney(map.data.company.money)}</strong>
        </p>
      </header>

      {ready.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center text-sm text-slate-600">
          Nenhum prédio pronto para produzir. <Link className="font-semibold underline" to={`/empresa/${companyId}/terrenos`}>Construa um prédio</Link>.
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {ready.map((b) => (
            <BuildingProduction
              key={b.id}
              companyId={companyId}
              building={b}
              options={catalog.data.filter((r) => r.producer?.typeId === b.type.id)}
              maxQuality={maxQuality}
              onChanged={refresh}
            />
          ))}
        </div>
      )}
    </section>
  );
}

function BuildingProduction({
  companyId,
  building,
  options,
  maxQuality,
  onChanged,
}: {
  companyId: string;
  building: ReadyBuilding;
  options: Resource[];
  maxQuality: number;
  onChanged: () => void;
}) {
  const [slug, setSlug] = useState(options[0]?.slug ?? '');
  const [quantity, setQuantity] = useState(100);
  const [quality, setQuality] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const busy = building.production !== null;
  const valid = !!slug && quantity >= 1 && quantity <= 100_000;

  const quote = useQuery({
    queryKey: ['quote', companyId, building.id, slug, quantity, quality],
    queryFn: () =>
      api<ProductionQuote>(
        `/companies/${companyId}/production/quote?buildingId=${building.id}&resourceSlug=${slug}&quantity=${quantity}&quality=${quality}`,
      ),
    enabled: valid && !busy,
    retry: false,
  });

  const start = useMutation({
    mutationFn: () =>
      api(`/companies/${companyId}/production`, {
        method: 'POST',
        body: { buildingId: building.id, resourceSlug: slug, quantity, quality },
      }),
    onMutate: () => setError(null),
    onSuccess: onChanged,
    onError: (err) => setError(err instanceof ApiError ? err.message : 'Não foi possível iniciar a produção'),
  });

  const q = quote.data;
  const quoteError = quote.error instanceof ApiError ? quote.error.message : null;

  return (
    <article className="space-y-4 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
      <div>
        <p className="text-lg font-bold">{building.type.name}</p>
        <p className="text-sm text-slate-500">
          Nível {building.level}
          {building.abundance !== null && ` · Jazida: ${building.abundance.toFixed(1)}%`}
        </p>
      </div>

      {busy ? (
        <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
          Produzindo {building.production!.quantity} {building.production!.resourceName} · faltam{' '}
          <Countdown endsAt={building.production!.endsAt} onDone={onChanged} />
        </p>
      ) : options.length === 0 ? (
        <p className="text-sm text-slate-500">Este prédio não produz nada ainda.</p>
      ) : (
        <>
          <div className="grid grid-cols-3 gap-3">
            <label className="col-span-2 block">
              <span className="text-sm font-medium text-slate-700">Recurso</span>
              <select
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
              >
                {options.map((r) => (
                  <option key={r.slug} value={r.slug}>
                    {r.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="text-sm font-medium text-slate-700">Quantidade</span>
              <input
                type="number"
                min={1}
                max={100000}
                value={quantity}
                onChange={(e) => setQuantity(Number(e.target.value))}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 tabular-nums"
              />
            </label>
          </div>
          <label className="block">
            <span className="text-sm font-medium text-slate-700">Qualidade</span>
            <select
              value={quality}
              onChange={(e) => setQuality(Number(e.target.value))}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
            >
              {Array.from({ length: maxQuality + 1 }, (_, i) => (
                <option key={i} value={i}>
                  Q{i}
                </option>
              ))}
            </select>
            <span className="mt-1 block text-xs text-slate-500">
              Insumos continuam em Q0. Cada nível de qualidade acrescenta 10% ao custo de produção.
              {maxQuality === 0 && ' Pesquise qualidade para liberar níveis maiores.'}
            </span>
          </label>

          {quoteError && (
            <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
              {quoteError}
            </p>
          )}

          {q && (
            <div className="space-y-2 rounded-lg bg-slate-50 p-3 text-sm">
              <p>
                Tempo: <strong>{formatDuration(q.seconds)}</strong> · Salários: {formatMoney(q.salaryCents)}
              </p>
              {q.inputs.length > 0 && (
                <ul className="space-y-1">
                  {q.inputs.map((i) => (
                    <li key={i.slug} className={i.have < i.need ? 'text-red-700' : 'text-slate-700'}>
                      {i.slug}: precisa {i.need}, tem {i.have}
                    </li>
                  ))}
                </ul>
              )}
              <p>
                {q.qualityCents > 0 && <span className="block text-slate-600">Sobretaxa de qualidade Q{q.quality}: {formatMoney(q.qualityCents)}</span>}
                Custo total: <strong>{formatMoney(q.totalCents)}</strong>
                {q.inputCostCents > 0 && <span className="text-slate-500"> (inclui insumos {formatMoney(q.inputCostCents)})</span>}
              </p>
              {!q.canStart && (
                <p className="text-red-700">
                  {q.shortages.length > 0 ? 'Faltam insumos.' : 'Caixa insuficiente.'}
                </p>
              )}
            </div>
          )}

          {error && (
            <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
              {error}
            </p>
          )}

          <button
            onClick={() => start.mutate()}
            disabled={!valid || !q?.canStart || start.isPending}
            className="w-full rounded-lg bg-slate-900 py-2.5 font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
          >
            {start.isPending ? 'Iniciando…' : 'Produzir'}
          </button>
        </>
      )}
    </article>
  );
}
