import { useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, type Company, type Resource } from '../lib/api';
import { formatMoney } from '../lib/format';
import { feeOn, reaisToCents, transportFor } from '../lib/market';
import { useMarketRealtime } from '../lib/realtime';

interface Book {
  resource: { slug: string; name: string; referencePrice: number };
  levels: { price: number; quantity: number; orders: number }[];
  bestPrice: number | null;
}
interface HistoryDay {
  day: string;
  trades: number;
  volume: number;
  minPrice: number;
  maxPrice: number;
  avgPrice: number;
}
interface MyOrder {
  id: string;
  resource_slug: string;
  price_cents: number;
  quantity_total: number;
  quantity_remaining: number;
  quantity_filled: number;
  status: string;
}

export function MercadoPage() {
  const { companyId = '' } = useParams();
  const queryClient = useQueryClient();
  const [resourceSlug, setResourceSlug] = useState('tabuas');
  const [quality, setQuality] = useState(0);
  const research = useQuery({
    queryKey: ['research', companyId],
    queryFn: () => api<{ maxQuality: number }>(`/companies/${companyId}/research`),
    enabled: !!companyId,
  });
  const maxQuality = research.data?.maxQuality ?? 0;

  const company = useQuery({
    queryKey: ['company', companyId],
    queryFn: () => api<Company>(`/companies/${companyId}`),
    enabled: !!companyId,
  });
  const realm = company.data?.realm.slug;
  const catalog = useQuery({ queryKey: ['resources'], queryFn: () => api<Resource[]>('/resources') });
  const book = useQuery({
    queryKey: ['book', realm, resourceSlug, quality],
    queryFn: () => api<Book>(`/market/${realm}/${resourceSlug}/book?quality=${quality}`),
    enabled: !!realm,
  });
  const history = useQuery({
    queryKey: ['history', realm, resourceSlug],
    queryFn: () => api<HistoryDay[]>(`/market/${realm}/${resourceSlug}/history?days=30`),
    enabled: !!realm,
  });
  const orders = useQuery({
    queryKey: ['orders', companyId],
    queryFn: () => api<MyOrder[]>(`/companies/${companyId}/market/orders`),
    enabled: !!companyId,
  });

  // Atualiza ao vivo: o livro muda quando alguém negocia ou anuncia no mesmo reino.
  useMarketRealtime(realm, (u) => {
    queryClient.invalidateQueries({ queryKey: ['book', realm] });
    queryClient.invalidateQueries({ queryKey: ['history', realm] });
    if (u.type === 'negocio') {
      queryClient.invalidateQueries({ queryKey: ['company', companyId] });
      queryClient.invalidateQueries({ queryKey: ['map', companyId] });
    }
    queryClient.invalidateQueries({ queryKey: ['orders', companyId] });
  });

  const refreshAll = () => {
    queryClient.invalidateQueries({ queryKey: ['book', realm] });
    queryClient.invalidateQueries({ queryKey: ['history', realm] });
    queryClient.invalidateQueries({ queryKey: ['orders', companyId] });
    queryClient.invalidateQueries({ queryKey: ['company', companyId] });
    queryClient.invalidateQueries({ queryKey: ['map', companyId] });
  };

  if (!company.data || !catalog.data) return <p className="text-slate-500">Carregando mercado…</p>;

  const resource = catalog.data.find((r) => r.slug === resourceSlug);

  return (
    <section className="space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link to={`/empresa/${companyId}`} className="text-sm text-slate-500 hover:underline">
            ← Painel
          </Link>
          <h1 className="text-2xl font-bold tracking-tight">Mercado · {company.data.realm.name}</h1>
          <p className="text-sm text-slate-600">Ofertas de outros jogadores neste reino. Taxa de 3% sobre cada venda.</p>
        </div>
        <p className="text-sm text-slate-600">
          Caixa: <strong className="tabular-nums text-slate-900">{formatMoney(company.data.money)}</strong>
        </p>
      </header>

      <div className="flex gap-2 overflow-x-auto pb-1">
        {catalog.data.map((r) => (
          <button
            key={r.slug}
            onClick={() => setResourceSlug(r.slug)}
            className={`shrink-0 rounded-full px-3 py-1.5 text-sm ${
              r.slug === resourceSlug ? 'bg-slate-900 text-white' : 'bg-white text-slate-700 ring-1 ring-slate-200'
            }`}
          >
            {r.name}
          </button>
        ))}
      </div>

      {maxQuality > 0 && (
        <div className="flex items-center gap-2 overflow-x-auto pb-1 text-sm">
          <span className="shrink-0 text-slate-600">Qualidade do livro:</span>
          {Array.from({ length: maxQuality + 1 }, (_, i) => (
            <button
              key={i}
              onClick={() => setQuality(i)}
              className={`shrink-0 rounded-full px-3 py-1 ${i === quality ? 'bg-slate-900 text-white' : 'bg-white text-slate-700 ring-1 ring-slate-200'}`}
            >
              Q{i}
            </button>
          ))}
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        <BookCard book={book.data} resourceName={resource?.name ?? resourceSlug} />
        <BuyCard companyId={companyId} resourceSlug={resourceSlug} minQuality={quality} bestPrice={book.data?.bestPrice ?? null} onDone={refreshAll} />
        <SellCard companyId={companyId} resourceSlug={resourceSlug} maxQuality={maxQuality} onDone={refreshAll} />
        <HistoryCard history={history.data ?? []} />
      </div>

      <MyOrdersCard companyId={companyId} orders={orders.data ?? []} onDone={refreshAll} />
    </section>
  );
}

function BookCard({ book, resourceName }: { book?: Book; resourceName: string }) {
  return (
    <div className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
      <h2 className="font-semibold">Livro de ofertas · {resourceName}</h2>
      {!book ? (
        <p className="mt-2 text-sm text-slate-500">Carregando…</p>
      ) : book.levels.length === 0 ? (
        <p className="mt-2 text-sm text-slate-500">Nenhuma oferta à venda agora.</p>
      ) : (
        <table className="mt-3 w-full text-sm">
          <thead className="text-left text-xs uppercase text-slate-500">
            <tr>
              <th className="py-1">Preço/un</th>
              <th className="py-1 text-right">Quantidade</th>
              <th className="py-1 text-right">Ofertas</th>
            </tr>
          </thead>
          <tbody>
            {book.levels.map((l) => (
              <tr key={l.price} className="border-t border-slate-100">
                <td className="py-1.5 tabular-nums">{formatMoney(l.price)}</td>
                <td className="py-1.5 text-right tabular-nums">{l.quantity}</td>
                <td className="py-1.5 text-right tabular-nums">{l.orders}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {book && <p className="mt-3 text-xs text-slate-500">Referência NPC: {formatMoney(book.resource.referencePrice)} por unidade</p>}
    </div>
  );
}

function BuyCard({
  companyId,
  resourceSlug,
  minQuality,
  bestPrice,
  onDone,
}: {
  companyId: string;
  resourceSlug: string;
  minQuality: number;
  bestPrice: number | null;
  onDone: () => void;
}) {
  const [quantity, setQuantity] = useState(10);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const buy = useMutation({
    mutationFn: () =>
      api<{ filled: number; spent: number; requested: number }>(`/companies/${companyId}/market/buy`, {
        method: 'POST',
        body: { resourceSlug, quantity, minQuality },
      }),
    onMutate: () => setMsg(null),
    onSuccess: (r) => {
      setMsg({
        ok: true,
        text:
          r.filled < r.requested
            ? `Comprou ${r.filled} de ${r.requested} (o restante não estava disponível ou o caixa não cobriu).`
            : `Comprou ${r.filled} por ${formatMoney(r.spent)}.`,
      });
      onDone();
    },
    onError: (err) => setMsg({ ok: false, text: err instanceof ApiError ? err.message : 'Não foi possível comprar' }),
  });

  return (
    <div className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
      <h2 className="font-semibold">Comprar{minQuality > 0 ? ` a partir de Q${minQuality}` : ''}</h2>
      <p className="mt-1 text-sm text-slate-600">
        Compra pelas ofertas mais baratas primeiro.{' '}
        {bestPrice !== null ? `Melhor preço: ${formatMoney(bestPrice)}/un.` : 'Sem ofertas agora.'}
      </p>
      <div className="mt-3 flex gap-2">
        <input
          type="number"
          min={1}
          value={quantity}
          onChange={(e) => setQuantity(Number(e.target.value))}
          aria-label="Quantidade a comprar"
          className="w-28 rounded-lg border border-slate-300 px-3 py-2 tabular-nums"
        />
        <span className="self-center text-sm text-slate-600">
          unidades{bestPrice !== null && quantity > 0 && <> · até {formatMoney(bestPrice * quantity)}</>}
        </span>
      </div>
      {msg && (
        <p role={msg.ok ? 'status' : 'alert'} className={`mt-3 rounded-md px-3 py-2 text-sm ${msg.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-700'}`}>
          {msg.text}
        </p>
      )}
      <button
        onClick={() => buy.mutate()}
        disabled={buy.isPending || quantity < 1 || bestPrice === null}
        className="mt-3 w-full rounded-lg bg-slate-900 py-2.5 font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
      >
        {buy.isPending ? 'Comprando…' : 'Comprar'}
      </button>
    </div>
  );
}

function SellCard({
  companyId,
  resourceSlug,
  maxQuality,
  onDone,
}: {
  companyId: string;
  resourceSlug: string;
  maxQuality: number;
  onDone: () => void;
}) {
  const [quantity, setQuantity] = useState(100);
  const [quality, setQuality] = useState(0);
  const [price, setPrice] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const cents = reaisToCents(price);
  const transport = transportFor(quantity);

  const sell = useMutation({
    mutationFn: () =>
      api(`/companies/${companyId}/market/orders`, {
        method: 'POST',
        body: { resourceSlug, quantity, quality, pricePerUnit: cents },
      }),
    onMutate: () => setMsg(null),
    onSuccess: () => {
      setMsg({ ok: true, text: 'Oferta publicada. O produto e o transporte ficaram reservados.' });
      onDone();
    },
    onError: (err) => setMsg({ ok: false, text: err instanceof ApiError ? err.message : 'Não foi possível anunciar' }),
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    sell.mutate();
  }

  return (
    <form onSubmit={onSubmit} className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
      <h2 className="font-semibold">Vender</h2>
      <div className="mt-3 grid grid-cols-2 gap-3">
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
        </label>
        <label className="block">
          <span className="text-sm font-medium text-slate-700">Quantidade</span>
          <input
            type="number"
            min={1}
            value={quantity}
            onChange={(e) => setQuantity(Number(e.target.value))}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 tabular-nums"
          />
        </label>
        <label className="block">
          <span className="text-sm font-medium text-slate-700">Preço por unidade (R$)</span>
          <input
            inputMode="decimal"
            placeholder="0,00"
            value={price}
            onChange={(e) => setPrice(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 tabular-nums"
          />
        </label>
      </div>
      <p className="mt-3 text-sm text-slate-600">
        Transporte reservado: <strong>{transport}</strong> un. · Se vender tudo a {cents ? formatMoney(cents) : '—'}/un., você recebe{' '}
        <strong>{cents ? formatMoney(quantity * cents - feeOn(quantity * cents)) : '—'}</strong> (taxa de 3%).
      </p>
      {msg && (
        <p role={msg.ok ? 'status' : 'alert'} className={`mt-3 rounded-md px-3 py-2 text-sm ${msg.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-700'}`}>
          {msg.text}
        </p>
      )}
      <button
        type="submit"
        disabled={sell.isPending || quantity < 1 || cents <= 0}
        className="mt-3 w-full rounded-lg border border-slate-900 py-2.5 font-semibold text-slate-900 hover:bg-slate-50 disabled:opacity-50"
      >
        {sell.isPending ? 'Publicando…' : 'Anunciar venda'}
      </button>
    </form>
  );
}

function HistoryCard({ history }: { history: HistoryDay[] }) {
  const points = history.map((d) => d.avgPrice);
  const max = Math.max(1, ...points);
  const min = Math.min(...points, max);
  const span = Math.max(1, max - min);
  const W = 300;
  const H = 90;
  const coords = points.map((p, i) => {
    const x = points.length === 1 ? W / 2 : (i / (points.length - 1)) * W;
    const y = H - ((p - min) / span) * (H - 8) - 4;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });

  return (
    <div className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200 md:col-span-2">
      <h2 className="font-semibold">Histórico (30 dias)</h2>
      {history.length === 0 ? (
        <p className="mt-2 text-sm text-slate-500">Ainda não houve negócios com este recurso.</p>
      ) : (
        <>
          <svg viewBox={`0 0 ${W} ${H}`} className="mt-3 h-24 w-full" role="img" aria-label="Preço médio por dia">
            <polyline points={coords.join(' ')} fill="none" stroke="#0f172a" strokeWidth="2" />
          </svg>
          <ul className="mt-2 divide-y divide-slate-100 text-sm">
            {history.slice(-5).map((d) => (
              <li key={d.day} className="flex justify-between py-1.5">
                <span className="text-slate-600">{d.day}</span>
                <span className="tabular-nums">
                  {d.volume} un. · média {formatMoney(d.avgPrice)}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

function MyOrdersCard({ companyId, orders, onDone }: { companyId: string; orders: MyOrder[]; onDone: () => void }) {
  const cancel = useMutation({
    mutationFn: (id: string) => api(`/companies/${companyId}/market/orders/${id}`, { method: 'DELETE' }),
    onSuccess: onDone,
  });
  const open = orders.filter((o) => o.status === 'aberta');

  return (
    <div className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
      <h2 className="font-semibold">Minhas ofertas abertas</h2>
      {open.length === 0 ? (
        <p className="mt-2 text-sm text-slate-500">Você não tem ofertas abertas.</p>
      ) : (
        <ul className="mt-3 divide-y divide-slate-100">
          {open.map((o) => (
            <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <span>
                {o.resource_slug} · {o.quantity_remaining} de {o.quantity_total} un. a {formatMoney(o.price_cents)}
              </span>
              <button
                onClick={() => cancel.mutate(o.id)}
                disabled={cancel.isPending}
                className="rounded-md px-3 py-1 text-red-700 hover:bg-red-50 disabled:opacity-50"
              >
                Cancelar
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
