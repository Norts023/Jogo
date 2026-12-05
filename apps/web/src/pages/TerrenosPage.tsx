import { useCallback, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, type BuildingType, type CompanyMap } from '../lib/api';
import { formatDuration, formatMoney } from '../lib/format';
import { Countdown } from '../components/Countdown';

export function TerrenosPage() {
  const { companyId = '' } = useParams();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);

  const map = useQuery({
    queryKey: ['map', companyId],
    queryFn: () => api<CompanyMap>(`/companies/${companyId}/map`),
    enabled: !!companyId,
    refetchInterval: 20_000,
  });
  const types = useQuery({ queryKey: ['building-types'], queryFn: () => api<BuildingType[]>('/building-types') });

  const refresh = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ['map', companyId] });
    queryClient.invalidateQueries({ queryKey: ['company', companyId] });
  }, [queryClient, companyId]);

  const action = useMutation({
    mutationFn: (fn: () => Promise<unknown>) => fn(),
    onMutate: () => setError(null),
    onSuccess: refresh,
    onError: (err) => setError(err instanceof ApiError ? err.message : 'Não foi possível concluir a ação'),
  });

  const buyLand = () => action.mutate(() => api(`/companies/${companyId}/land-slots`, { method: 'POST' }));
  const build = (landSlotId: string, buildingTypeId: number) =>
    action.mutate(() => api(`/companies/${companyId}/buildings`, { method: 'POST', body: { landSlotId, buildingTypeId } }));
  const upgrade = (buildingId: string) =>
    action.mutate(() => api(`/companies/${companyId}/buildings/${buildingId}/upgrade`, { method: 'POST' }));
  const demolish = (buildingId: string, name: string) => {
    if (!window.confirm(`Demolir ${name}? Você recebe parte do investimento de volta.`)) return;
    action.mutate(() => api(`/companies/${companyId}/buildings/${buildingId}/demolish`, { method: 'POST' }));
  };

  if (map.isLoading) return <p className="text-slate-500">Carregando terrenos…</p>;
  if (map.isError || !map.data) {
    return (
      <p role="alert" className="rounded-md bg-red-50 p-3 text-red-700">
        Não foi possível carregar os terrenos.
      </p>
    );
  }

  const m = map.data;

  return (
    <section className="space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link to={`/empresa/${companyId}`} className="text-sm text-slate-500 hover:underline">
            ← Painel
          </Link>
          <h1 className="text-2xl font-bold tracking-tight">Terrenos e prédios</h1>
        </div>
        <p className="text-sm text-slate-600">
          Caixa: <strong className="tabular-nums text-slate-900">{formatMoney(m.company.money)}</strong>
        </p>
      </header>

      <div className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
        <h2 className="text-sm font-semibold text-slate-700">Materiais</h2>
        <ul className="mt-2 flex flex-wrap gap-2">
          {m.inventory.map((i) => (
            <li key={i.slug} className="rounded-full bg-slate-100 px-3 py-1 text-sm">
              {i.name}: <strong className="tabular-nums">{i.quantity}</strong>
            </li>
          ))}
        </ul>
      </div>

      {error && (
        <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        {m.slots.map((slot) => (
          <article key={slot.id} className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
            <p className="text-xs uppercase tracking-wide text-slate-500">Terreno {slot.slotNumber}</p>
            {slot.building ? (
              <BuildingCard
                name={slot.building.type.name}
                category={slot.building.type.category}
                level={slot.building.level}
                status={slot.building.status}
                job={slot.building.job}
                salaryPerHour={slot.building.salaryPerHour}
                busy={action.isPending}
                onUpgrade={() => upgrade(slot.building!.id)}
                onDemolish={() => demolish(slot.building!.id, slot.building!.type.name)}
                onJobDone={refresh}
              />
            ) : (
              <EmptySlot types={types.data ?? []} busy={action.isPending} onBuild={(typeId) => build(slot.id, typeId)} />
            )}
          </article>
        ))}
      </div>

      <div className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
        <h2 className="font-semibold">Ampliar terrenos</h2>
        <p className="mt-1 text-sm text-slate-600">
          {m.landPurchase.nextPrice !== null
            ? `Próximo terreno: ${formatMoney(m.landPurchase.nextPrice)} (${m.landPurchase.owned} de ${m.landPurchase.max} liberados)`
            : `Você já tem todos os terrenos liberados para o seu nível (${m.landPurchase.owned}). Suba de nível para ampliar.`}
        </p>
        {m.landPurchase.nextPrice !== null && (
          <button
            onClick={buyLand}
            disabled={action.isPending}
            className="mt-3 rounded-lg bg-slate-900 px-4 py-2 font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
          >
            Comprar terreno
          </button>
        )}
      </div>
    </section>
  );
}

function EmptySlot({
  types,
  busy,
  onBuild,
}: {
  types: BuildingType[];
  busy: boolean;
  onBuild: (typeId: number) => void;
}) {
  const [typeId, setTypeId] = useState<number | ''>('');
  const selected = useMemo(() => types.find((t) => t.id === typeId), [types, typeId]);

  return (
    <div className="mt-2 space-y-3">
      <p className="font-semibold text-slate-500">Terreno vazio</p>
      <select
        aria-label="Tipo de prédio"
        value={typeId}
        onChange={(e) => setTypeId(e.target.value ? Number(e.target.value) : '')}
        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
      >
        <option value="">Escolha um prédio…</option>
        {types.map((t) => (
          <option key={t.id} value={t.id}>
            {t.name} — {formatMoney(t.buildCost.money)}
          </option>
        ))}
      </select>
      {selected && (
        <div className="rounded-lg bg-slate-50 p-3 text-sm text-slate-700">
          <p>{selected.description}</p>
          <p className="mt-1">
            Tempo: <strong>{formatDuration(selected.buildCost.seconds)}</strong> · Materiais: {selected.buildCost.tijolos} tijolos,{' '}
            {selected.buildCost.tabuas} tábuas, {selected.buildCost.concreto} concreto
          </p>
        </div>
      )}
      <button
        disabled={!selected || busy}
        onClick={() => selected && onBuild(selected.id)}
        className="w-full rounded-lg bg-slate-900 py-2 font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
      >
        Construir
      </button>
    </div>
  );
}

function BuildingCard(props: {
  name: string;
  category: string;
  level: number;
  status: 'construindo' | 'pronto';
  job: { kind: 'construcao' | 'upgrade'; toLevel: number; endsAt: string } | null;
  salaryPerHour: number;
  busy: boolean;
  onUpgrade: () => void;
  onDemolish: () => void;
  onJobDone: () => void;
}) {
  const { name, category, level, status, job, busy, onUpgrade, onDemolish, onJobDone } = props;
  const working = job !== null;
  return (
    <div className="mt-2 space-y-3">
      <div>
        <p className="text-lg font-bold">{name}</p>
        <p className="text-sm text-slate-500">
          {category.replace('_', ' / ')} · Nível {level}
        </p>
      </div>
      {working ? (
        <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
          {job!.kind === 'construcao' ? 'Em construção' : `Melhorando para o nível ${job!.toLevel}`} · faltam{' '}
          <Countdown endsAt={job!.endsAt} onDone={onJobDone} />
        </p>
      ) : status === 'pronto' ? (
        <p className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">Em operação</p>
      ) : null}
      <div className="flex gap-2">
        <button
          onClick={onUpgrade}
          disabled={busy || working || status !== 'pronto'}
          className="flex-1 rounded-lg border border-slate-900 py-2 font-semibold text-slate-900 hover:bg-slate-50 disabled:opacity-40"
        >
          Melhorar
        </button>
        <button
          onClick={onDemolish}
          disabled={busy || working}
          className="rounded-lg px-3 py-2 text-red-700 hover:bg-red-50 disabled:opacity-40"
        >
          Demolir
        </button>
      </div>
    </div>
  );
}
