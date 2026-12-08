import { useState, type FormEvent } from 'react';
import { useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, type Company, type Resource } from '../lib/api';
import { formatMoney } from '../lib/format';
import { reaisToCents } from '../lib/market';
import { Countdown } from '../components/Countdown';

type MissionStatus = 'disponivel' | 'aceita' | 'concluida' | 'recebida';

interface MissionView {
  slug: string;
  name: string;
  description: string;
  rewardCents: number;
  target: number;
  progress: number;
  status: MissionStatus;
}

interface AuctionView {
  id: string;
  resourceSlug: string;
  resourceName: string;
  quality: number;
  quantity: number;
  startingPriceCents: number;
  currentPriceCents: number;
  minNextBidCents: number;
  bids: number;
  seller: string;
  endsAt: string;
}

interface MyAuction {
  id: string;
  resourceSlug: string;
  quality: number;
  quantity: number;
  currentPriceCents: number;
  bids: number;
  status: 'aberta' | 'vendida' | 'sem_lances';
  feeCents: number;
  endsAt: string;
}

const STATUS_LABEL: Record<MissionStatus, string> = {
  disponivel: 'Disponível',
  aceita: 'Em andamento',
  concluida: 'Concluída',
  recebida: 'Recompensa recebida',
};

const DURACOES = [1, 6, 24, 72];

export function MissoesPage() {
  const { companyId = '' } = useParams();
  const queryClient = useQueryClient();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const company = useQuery({
    queryKey: ['company', companyId],
    queryFn: () => api<Company>(`/companies/${companyId}`),
    enabled: !!companyId,
  });
  const missions = useQuery({
    queryKey: ['missions', companyId],
    queryFn: () => api<MissionView[]>(`/companies/${companyId}/missions`),
    enabled: !!companyId,
  });
  const realmSlug = company.data?.realm.slug ?? '';
  const auctions = useQuery({
    queryKey: ['auctions', realmSlug],
    queryFn: () => api<AuctionView[]>(`/auctions/${realmSlug}`),
    enabled: !!realmSlug,
    refetchInterval: 15_000,
  });
  const mine = useQuery({
    queryKey: ['my-auctions', companyId],
    queryFn: () => api<MyAuction[]>(`/companies/${companyId}/auctions`),
    enabled: !!companyId,
  });
  const resources = useQuery({ queryKey: ['resources'], queryFn: () => api<Resource[]>('/resources') });

  const refreshAll = () => {
    queryClient.invalidateQueries({ queryKey: ['missions', companyId] });
    queryClient.invalidateQueries({ queryKey: ['company', companyId] });
    queryClient.invalidateQueries({ queryKey: ['auctions', realmSlug] });
    queryClient.invalidateQueries({ queryKey: ['my-auctions', companyId] });
  };

  const onError = (err: unknown) => setMsg({ ok: false, text: err instanceof ApiError ? err.message : 'Operação não concluída' });

  const act = useMutation({
    mutationFn: (req: { path: string; body?: unknown }) =>
      api<unknown>(req.path, { method: 'POST', body: req.body }),
    onMutate: () => setMsg(null),
    onSuccess: (_data, vars) => {
      if (vars.path.endsWith('/claim')) setMsg({ ok: true, text: 'Recompensa creditada no caixa.' });
      else if (vars.path.endsWith('/accept')) setMsg({ ok: true, text: 'Missão aceita. Só conta o que acontecer daqui em diante.' });
      else if (vars.path.endsWith('/bids')) setMsg({ ok: true, text: 'Lance registrado. O líder anterior foi reembolsado.' });
      else setMsg({ ok: true, text: 'Lote colocado em leilão.' });
      refreshAll();
    },
    onError,
  });

  if (missions.isLoading) return <p className="text-slate-500">Carregando missões…</p>;
  if (missions.isError || !missions.data) {
    return (
      <p role="alert" className="rounded-md bg-red-50 p-3 text-red-700">
        Não foi possível carregar as missões.
      </p>
    );
  }

  return (
    <div className="space-y-8">
      <h1 className="text-2xl font-bold">Missões e leilões</h1>

      {msg && (
        <p role={msg.ok ? 'status' : 'alert'} className={`rounded-md p-3 ${msg.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-700'}`}>
          {msg.text}
        </p>
      )}

      <section aria-labelledby="missoes-titulo" className="space-y-3">
        <h2 id="missoes-titulo" className="text-lg font-semibold">Missões</h2>
        <ul className="grid gap-3 md:grid-cols-2">
          {missions.data.map((m) => {
            const pct = Math.round((m.progress / m.target) * 100);
            return (
              <li key={m.slug} className="rounded-lg border border-slate-200 bg-white p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="font-semibold">{m.name}</p>
                    <p className="text-sm text-slate-600">{m.description}</p>
                  </div>
                  <span className="whitespace-nowrap text-sm font-medium text-emerald-700">{formatMoney(m.rewardCents)}</span>
                </div>
                <div className="mt-3">
                  <div className="flex justify-between text-xs text-slate-500">
                    <span>{STATUS_LABEL[m.status]}</span>
                    <span>
                      {m.progress} / {m.target}
                    </span>
                  </div>
                  <div className="mt-1 h-2 rounded bg-slate-200" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
                    <div className="h-2 rounded bg-emerald-500" style={{ width: `${pct}%` }} />
                  </div>
                </div>
                <div className="mt-3">
                  {m.status === 'disponivel' && (
                    <button
                      className="rounded-md bg-slate-900 px-3 py-1.5 text-sm text-white disabled:opacity-50"
                      disabled={act.isPending}
                      onClick={() => act.mutate({ path: `/companies/${companyId}/missions/${m.slug}/accept` })}
                    >
                      Aceitar
                    </button>
                  )}
                  {m.status === 'concluida' && (
                    <button
                      className="rounded-md bg-emerald-600 px-3 py-1.5 text-sm text-white disabled:opacity-50"
                      disabled={act.isPending}
                      onClick={() => act.mutate({ path: `/companies/${companyId}/missions/${m.slug}/claim` })}
                    >
                      Resgatar recompensa
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      <section aria-labelledby="leiloes-titulo" className="space-y-3">
        <h2 id="leiloes-titulo" className="text-lg font-semibold">Leilões abertos no reino</h2>
        {auctions.isLoading && <p className="text-slate-500">Carregando leilões…</p>}
        {auctions.data && auctions.data.length === 0 && <p className="text-slate-500">Nenhum leilão aberto agora.</p>}
        <ul className="space-y-3">
          {auctions.data?.map((a) => (
            <AuctionRow
              key={a.id}
              auction={a}
              busy={act.isPending}
              onBid={(amountCents) =>
                act.mutate({ path: `/companies/${companyId}/auctions/${a.id}/bids`, body: { amountCents } })
              }
              onExpire={() => queryClient.invalidateQueries({ queryKey: ['auctions', realmSlug] })}
            />
          ))}
        </ul>
      </section>

      <section aria-labelledby="criar-titulo" className="space-y-3">
        <h2 id="criar-titulo" className="text-lg font-semibold">Colocar um lote à venda</h2>
        <CreateLot
          resources={resources.data ?? []}
          busy={act.isPending}
          onSubmit={(body) => act.mutate({ path: `/companies/${companyId}/auctions`, body })}
        />
      </section>

      <section aria-labelledby="meus-titulo" className="space-y-3">
        <h2 id="meus-titulo" className="text-lg font-semibold">Meus lotes</h2>
        {mine.data && mine.data.length === 0 && <p className="text-slate-500">Nenhum lote colocado ainda.</p>}
        <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
          {mine.data?.map((a) => (
            <li key={a.id} className="flex flex-wrap justify-between gap-2 p-3 text-sm">
              <span>
                {a.resourceSlug} · Q{a.quality} · {a.quantity} un.
              </span>
              <span className="text-slate-600">
                {a.status === 'aberta' && 'Aberto'}
                {a.status === 'vendida' && `Vendido por ${formatMoney(a.currentPriceCents)} (taxa ${formatMoney(a.feeCents)})`}
                {a.status === 'sem_lances' && 'Sem lances: lote devolvido ao estoque'}
              </span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function AuctionRow({
  auction: a,
  busy,
  onBid,
  onExpire,
}: {
  auction: AuctionView;
  busy: boolean;
  onBid: (amountCents: number) => void;
  onExpire: () => void;
}) {
  const [amount, setAmount] = useState('');
  const valor = reaisToCents(amount);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (valor >= a.minNextBidCents) onBid(valor);
  }

  return (
    <li className="rounded-lg border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-semibold">
            {a.resourceName} · Q{a.quality} · {a.quantity} un.
          </p>
          <p className="text-sm text-slate-600">
            Vendedor: {a.seller} · {a.bids} {a.bids === 1 ? 'lance' : 'lances'}
          </p>
        </div>
        <div className="text-right text-sm">
          <p>
            Lance atual: <strong>{formatMoney(a.currentPriceCents)}</strong>
          </p>
          <p className="text-slate-600">Mínimo: {formatMoney(a.minNextBidCents)}</p>
          <p className="text-slate-500">
            Termina em <Countdown endsAt={a.endsAt} onDone={onExpire} />
          </p>
        </div>
      </div>
      <form onSubmit={submit} className="mt-3 flex gap-2">
        <label className="sr-only" htmlFor={`lance-${a.id}`}>
          Valor do lance em reais
        </label>
        <input
          id={`lance-${a.id}`}
          inputMode="decimal"
          placeholder={`ex.: ${(a.minNextBidCents / 100).toFixed(2).replace('.', ',')}`}
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          className="w-40 rounded-md border border-slate-300 px-2 py-1.5 text-sm"
        />
        <button
          type="submit"
          disabled={busy || valor < a.minNextBidCents}
          className="rounded-md bg-slate-900 px-3 py-1.5 text-sm text-white disabled:opacity-50"
        >
          Dar lance
        </button>
      </form>
    </li>
  );
}

function CreateLot({
  resources,
  busy,
  onSubmit,
}: {
  resources: Resource[];
  busy: boolean;
  onSubmit: (body: { resourceSlug: string; quality: number; quantity: number; startingPriceCents: number; durationHours: number }) => void;
}) {
  const [resourceSlug, setResourceSlug] = useState('');
  const [quality, setQuality] = useState(0);
  const [quantity, setQuantity] = useState(1);
  const [starting, setStarting] = useState('');
  const [duration, setDuration] = useState(24);

  function submit(e: FormEvent) {
    e.preventDefault();
    onSubmit({
      resourceSlug: resourceSlug || resources[0]?.slug || '',
      quality,
      quantity,
      startingPriceCents: reaisToCents(starting),
      durationHours: duration,
    });
  }

  return (
    <form onSubmit={submit} className="grid gap-3 rounded-lg border border-slate-200 bg-white p-4 md:grid-cols-5">
      <label className="flex flex-col text-sm">
        Recurso
        <select value={resourceSlug} onChange={(e) => setResourceSlug(e.target.value)} className="mt-1 rounded-md border border-slate-300 px-2 py-1.5">
          {resources.map((r) => (
            <option key={r.slug} value={r.slug}>
              {r.name}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col text-sm">
        Qualidade (0 a 12)
        <input type="number" min={0} max={12} value={quality} onChange={(e) => setQuality(Number(e.target.value))} className="mt-1 rounded-md border border-slate-300 px-2 py-1.5" />
      </label>
      <label className="flex flex-col text-sm">
        Quantidade
        <input type="number" min={1} value={quantity} onChange={(e) => setQuantity(Number(e.target.value))} className="mt-1 rounded-md border border-slate-300 px-2 py-1.5" />
      </label>
      <label className="flex flex-col text-sm">
        Lance inicial (R$)
        <input inputMode="decimal" value={starting} onChange={(e) => setStarting(e.target.value)} className="mt-1 rounded-md border border-slate-300 px-2 py-1.5" />
      </label>
      <label className="flex flex-col text-sm">
        Duração
        <select value={duration} onChange={(e) => setDuration(Number(e.target.value))} className="mt-1 rounded-md border border-slate-300 px-2 py-1.5">
          {DURACOES.map((h) => (
            <option key={h} value={h}>
              {h} h
            </option>
          ))}
        </select>
      </label>
      <div className="md:col-span-5">
        <button type="submit" disabled={busy || reaisToCents(starting) === 0} className="rounded-md bg-slate-900 px-4 py-2 text-sm text-white disabled:opacity-50">
          Colocar em leilão (o lote sai do estoque agora)
        </button>
      </div>
    </form>
  );
}
