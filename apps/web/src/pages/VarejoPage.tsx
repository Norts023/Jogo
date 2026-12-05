import { useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, type Company } from '../lib/api';
import { formatMoney } from '../lib/format';
import { reaisToCents } from '../lib/market';

interface DemandItem {
  resourceSlug: string;
  name: string;
  referencePrice: number;
  unitsPerDayPerLevel: number;
  minPrice: number;
  maxPrice: number;
}

interface Listing {
  id: string;
  resourceSlug: string;
  resourceName: string;
  pricePerUnit: number;
  shelfQuantity: number;
  saturationPct: number;
  potentialPerDay: number;
  soldTotal: number;
  revenueTotal: number;
  priceBounds: { min: number; max: number };
}

interface Store {
  buildingId: string;
  level: number;
  status: string;
  listings: Listing[];
}

export function VarejoPage() {
  const { companyId = '' } = useParams();
  const queryClient = useQueryClient();

  const company = useQuery({
    queryKey: ['company', companyId],
    queryFn: () => api<Company>(`/companies/${companyId}`),
    enabled: !!companyId,
  });
  const realm = company.data?.realm.slug;

  const stores = useQuery({
    queryKey: ['stores', companyId],
    queryFn: () => api<Store[]>(`/companies/${companyId}/retail/stores`),
    enabled: !!companyId,
    refetchInterval: 30_000,
  });
  const demand = useQuery({
    queryKey: ['demand', realm],
    queryFn: () => api<DemandItem[]>(`/retail/${realm}/demand`),
    enabled: !!realm,
  });

  const [buildingId, setBuildingId] = useState('');
  const [resourceSlug, setResourceSlug] = useState('');
  const [price, setPrice] = useState('');
  const [toShelf, setToShelf] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['stores', companyId] });
    queryClient.invalidateQueries({ queryKey: ['company', companyId] });
  };

  const stock = useMutation({
    mutationFn: (body: { buildingId: string; resourceSlug: string; pricePerUnit: number; quantityToShelf: number }) =>
      api(`/companies/${companyId}/retail/listings`, { method: 'POST', body }),
    onSuccess: () => {
      setToShelf('');
      setFormError(null);
      refresh();
    },
    onError: (err) => setFormError(err instanceof ApiError ? err.message : 'Erro ao abastecer a loja'),
  });

  const withdraw = useMutation({
    mutationFn: (vars: { listingId: string; quantity: number }) =>
      api(`/companies/${companyId}/retail/listings/${vars.listingId}/withdraw`, { method: 'POST', body: { quantity: vars.quantity } }),
    onSuccess: refresh,
  });

  const allStores = stores.data ?? [];
  const sellable = demand.data ?? [];
  const selectedDemand = sellable.find((d) => d.resourceSlug === resourceSlug);
  const selectedBuilding = buildingId || allStores[0]?.buildingId || '';

  function submit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    if (!selectedBuilding) return setFormError('Construa uma loja primeiro.');
    if (!selectedDemand) return setFormError('Escolha um produto.');
    const pricePerUnit = reaisToCents(price);
    if (!pricePerUnit) return setFormError('Informe o preço por unidade.');
    if (pricePerUnit < selectedDemand.minPrice || pricePerUnit > selectedDemand.maxPrice) {
      return setFormError(`Preço deve ficar entre ${formatMoney(selectedDemand.minPrice)} e ${formatMoney(selectedDemand.maxPrice)}.`);
    }
    const quantityToShelf = toShelf.trim() === '' ? 0 : Number(toShelf);
    if (!Number.isInteger(quantityToShelf) || quantityToShelf < 0) return setFormError('Quantidade inválida.');
    stock.mutate({ buildingId: selectedBuilding, resourceSlug: selectedDemand.resourceSlug, pricePerUnit, quantityToShelf });
  }

  return (
    <section className="space-y-6">
      <header>
        <Link to={`/empresa/${companyId}`} className="text-sm text-slate-500 underline">
          ← {company.data?.name ?? 'Empresa'}
        </Link>
        <h1 className="mt-1 text-2xl font-bold tracking-tight">Varejo</h1>
        <p className="text-sm text-slate-600">Suas lojas vendem da prateleira para a demanda do reino. Preço alto vende menos; giro repetido cansa o bairro.</p>
      </header>

      {stores.isLoading && <p className="text-slate-500">Carregando lojas…</p>}
      {stores.isError && <p className="text-slate-700">Erro ao carregar as lojas.</p>}

      {stores.data && allStores.length === 0 && (
        <div className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
          <p className="text-slate-700">Você ainda não tem lojas. Construa uma loja em um terreno para começar a vender.</p>
          <Link to={`/empresa/${companyId}/terrenos`} className="mt-3 inline-block font-semibold text-slate-900 underline">
            Ir para terrenos e prédios
          </Link>
        </div>
      )}

      {allStores.map((store) => (
        <div key={store.buildingId} className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
          <div className="flex items-baseline justify-between">
            <h2 className="font-semibold">Loja · nível {store.level}</h2>
            {store.status !== 'pronto' && <span className="text-xs text-slate-500">em obra</span>}
          </div>
          {store.listings.length === 0 ? (
            <p className="mt-2 text-sm text-slate-500">Sem produtos à venda. Abasteça pelo formulário abaixo.</p>
          ) : (
            <ul className="mt-3 divide-y divide-slate-100">
              {store.listings.map((l) => (
                <ListingRow
                  key={l.id}
                  listing={l}
                  busy={withdraw.isPending}
                  onWithdraw={(quantity) => withdraw.mutate({ listingId: l.id, quantity })}
                />
              ))}
            </ul>
          )}
        </div>
      ))}

      <form onSubmit={submit} className="space-y-4 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
        <h2 className="font-semibold">Abastecer ou definir preço</h2>
        <div className="grid gap-3 md:grid-cols-2">
          <label className="block text-sm">
            <span className="text-slate-600">Loja</span>
            <select
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
              value={selectedBuilding}
              onChange={(e) => setBuildingId(e.target.value)}
              disabled={allStores.length === 0}
            >
              {allStores.map((s, i) => (
                <option key={s.buildingId} value={s.buildingId}>
                  Loja {i + 1} · nível {s.level}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm">
            <span className="text-slate-600">Produto</span>
            <select
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2"
              value={resourceSlug}
              onChange={(e) => setResourceSlug(e.target.value)}
            >
              <option value="">Escolha…</option>
              {sellable.map((d) => (
                <option key={d.resourceSlug} value={d.resourceSlug}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm">
            <span className="text-slate-600">Preço por unidade (R$)</span>
            <input
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 tabular-nums"
              inputMode="decimal"
              placeholder={selectedDemand ? (selectedDemand.referencePrice / 100).toFixed(2).replace('.', ',') : '0,00'}
              value={price}
              onChange={(e) => setPrice(e.target.value)}
            />
            {selectedDemand && (
              <span className="mt-1 block text-xs text-slate-500">
                Referência {formatMoney(selectedDemand.referencePrice)} · faixa {formatMoney(selectedDemand.minPrice)} a{' '}
                {formatMoney(selectedDemand.maxPrice)}
              </span>
            )}
          </label>
          <label className="block text-sm">
            <span className="text-slate-600">Unidades para a prateleira</span>
            <input
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 tabular-nums"
              inputMode="numeric"
              placeholder="0"
              value={toShelf}
              onChange={(e) => setToShelf(e.target.value)}
            />
            <span className="mt-1 block text-xs text-slate-500">Sai do estoque da empresa. Deixe vazio para só mudar o preço.</span>
          </label>
        </div>
        {formError && <p className="text-sm text-red-600">{formError}</p>}
        <button
          type="submit"
          disabled={stock.isPending || allStores.length === 0}
          className="rounded-lg bg-slate-900 px-4 py-2 font-semibold text-white disabled:opacity-50"
        >
          {stock.isPending ? 'Salvando…' : 'Salvar'}
        </button>
      </form>

      <div className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
        <h2 className="font-semibold">Demanda do reino</h2>
        <p className="mt-1 text-sm text-slate-500">Unidades por dia para uma loja de nível 1 vendendo ao preço de referência.</p>
        {demand.data && (
          <table className="mt-3 w-full text-sm">
            <thead className="text-left text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="py-2">Produto</th>
                <th className="py-2 text-right">Un./dia</th>
                <th className="py-2 text-right">Referência</th>
              </tr>
            </thead>
            <tbody>
              {sellable.map((d) => (
                <tr key={d.resourceSlug} className="border-t border-slate-100">
                  <td className="py-2">{d.name}</td>
                  <td className="py-2 text-right tabular-nums">{d.unitsPerDayPerLevel}</td>
                  <td className="py-2 text-right tabular-nums">{formatMoney(d.referencePrice)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}

function ListingRow({ listing: l, busy, onWithdraw }: { listing: Listing; busy: boolean; onWithdraw: (qty: number) => void }) {
  const [qty, setQty] = useState('');
  return (
    <li className="py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="font-medium">{l.resourceName}</p>
        <p className="text-sm tabular-nums text-slate-700">
          {formatMoney(l.pricePerUnit)} · {l.shelfQuantity} na prateleira
        </p>
      </div>
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-100" aria-label="Saturação do bairro">
        <div className="h-full bg-slate-700" style={{ width: `${l.saturationPct}%` }} />
      </div>
      <p className="mt-1 text-xs text-slate-500">
        Saturação {l.saturationPct}% · potencial ~{l.potentialPerDay} un./dia · vendidos {l.soldTotal} · receita{' '}
        {formatMoney(l.revenueTotal)}
      </p>
      <div className="mt-2 flex gap-2">
        <input
          className="w-24 rounded-lg border border-slate-300 px-2 py-1 text-sm tabular-nums"
          inputMode="numeric"
          placeholder="qtd"
          value={qty}
          onChange={(e) => setQty(e.target.value)}
        />
        <button
          type="button"
          disabled={busy || !Number.isInteger(Number(qty)) || Number(qty) < 1 || Number(qty) > l.shelfQuantity}
          onClick={() => {
            onWithdraw(Number(qty));
            setQty('');
          }}
          className="rounded-lg border border-slate-300 px-3 py-1 text-sm font-semibold disabled:opacity-40"
        >
          Retirar
        </button>
      </div>
    </li>
  );
}
