import { useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, type Company } from '../lib/api';
import { formatMoney } from '../lib/format';
import { reaisToCents } from '../lib/market';
import { Countdown } from '../components/Countdown';

interface LoanView {
  id: string;
  principalCents: number;
  rateBp: number;
  installments: number;
  totalCents: number;
  installmentCents: number;
  lastInstallmentCents: number;
  scheduled: number;
  balanceCents: number;
  overdueCents: number;
  missedPeriods: number;
  defaulted: boolean;
  status: 'ativo' | 'quitado';
  nextDueAt: string;
}

interface Finance {
  rating: 'A' | 'B' | 'C' | 'D' | 'E';
  moneyCents: number;
  limitCents: number;
  exposureCents: number;
  availableCents: number;
  rates: { taxaPorParcelaBp: number | null; parcelasMinimas: number; parcelasMaximas: number; valorMinimoCents: number; periodoHoras: number };
  loans: LoanView[];
  report: { days: number; incomeCents: number; expenseCents: number; byKind: { kind: string; totalCents: number }[] };
}

const PARCELAS = [3, 6, 12, 18, 24];

export function FinancasPage() {
  const { companyId = '' } = useParams();
  const queryClient = useQueryClient();
  const [amount, setAmount] = useState('');
  const [installments, setInstallments] = useState(12);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const company = useQuery({
    queryKey: ['company', companyId],
    queryFn: () => api<Company>(`/companies/${companyId}`),
    enabled: !!companyId,
  });
  const fin = useQuery({
    queryKey: ['finance', companyId],
    queryFn: () => api<Finance>(`/companies/${companyId}/finance`),
    enabled: !!companyId,
    refetchInterval: 30_000,
  });

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['finance', companyId] });
    queryClient.invalidateQueries({ queryKey: ['company', companyId] });
  };

  const take = useMutation({
    mutationFn: (body: { amountCents: number; installments: number }) =>
      api(`/companies/${companyId}/loans`, { method: 'POST', body }),
    onMutate: () => setMsg(null),
    onSuccess: () => {
      setAmount('');
      setMsg({ ok: true, text: 'Empréstimo contratado. O valor já está no caixa.' });
      refresh();
    },
    onError: (err) => setMsg({ ok: false, text: err instanceof ApiError ? err.message : 'Não foi possível contratar' }),
  });

  if (fin.isLoading) return <p className="text-slate-500">Carregando finanças…</p>;
  if (fin.isError || !fin.data) {
    return (
      <p role="alert" className="rounded-md bg-red-50 p-3 text-red-700">
        Não foi possível carregar as finanças.
      </p>
    );
  }
  const f = fin.data;
  const valor = reaisToCents(amount);
  const taxa = f.rates.taxaPorParcelaBp;
  const preview =
    taxa !== null && valor >= f.rates.valorMinimoCents
      ? (() => {
          const total = valor + Math.floor((valor * taxa * installments) / 10000);
          return { total, parcela: Math.ceil(total / installments) };
        })()
      : null;
  const cabe = preview !== null && preview.total <= f.availableCents;

  function submit(e: FormEvent) {
    e.preventDefault();
    take.mutate({ amountCents: valor, installments });
  }

  return (
    <section className="space-y-5">
      <header>
        <Link to={`/empresa/${companyId}`} className="text-sm text-slate-500 hover:underline">
          ← {company.data?.name ?? 'Painel'}
        </Link>
        <h1 className="mt-1 text-2xl font-bold tracking-tight">Finanças</h1>
        <p className="text-sm text-slate-600">Empréstimo do banco com parcelas diárias. Atraso três períodos seguidos vira inadimplência e derruba o rating.</p>
      </header>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Rating" value={f.rating} />
        <Stat label="Caixa" value={formatMoney(f.moneyCents)} />
        <Stat label="Limite" value={formatMoney(f.limitCents)} />
        <Stat label="Disponível" value={formatMoney(f.availableCents)} />
      </div>

      <form onSubmit={submit} className="space-y-4 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
        <h2 className="font-semibold">Pedir empréstimo</h2>
        {taxa === null ? (
          <p className="text-sm text-slate-600">Sem crédito disponível para o seu rating.</p>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            <label className="block text-sm">
              <span className="text-slate-600">Valor (R$)</span>
              <input
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 tabular-nums"
                inputMode="decimal"
                placeholder="0,00"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
              <span className="mt-1 block text-xs text-slate-500">Mínimo {formatMoney(f.rates.valorMinimoCents)}.</span>
            </label>
            <label className="block text-sm">
              <span className="text-slate-600">Parcelas (diárias)</span>
              <select
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                value={installments}
                onChange={(e) => setInstallments(Number(e.target.value))}
              >
                {PARCELAS.map((p) => (
                  <option key={p} value={p}>
                    {p}x
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}
        {taxa !== null && (
          <p className="text-sm text-slate-600">
            Juros de {taxa / 100}% por parcela.
            {preview && (
              <>
                {' '}Total <strong>{formatMoney(preview.total)}</strong> em {installments}x de{' '}
                <strong>{formatMoney(preview.parcela)}</strong>.{!cabe && <span className="text-red-700"> Acima do disponível.</span>}
              </>
            )}
          </p>
        )}
        {msg && (
          <p role={msg.ok ? 'status' : 'alert'} className={`rounded-md px-3 py-2 text-sm ${msg.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-700'}`}>
            {msg.text}
          </p>
        )}
        {taxa !== null && (
          <button
            type="submit"
            disabled={take.isPending || !preview || !cabe}
            className="w-full rounded-lg bg-slate-900 py-2.5 font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
          >
            {take.isPending ? 'Contratando…' : 'Contratar'}
          </button>
        )}
      </form>

      <div className="space-y-3">
        <h2 className="font-semibold">Seus empréstimos</h2>
        {f.loans.length === 0 && <p className="text-sm text-slate-500">Nenhum empréstimo ainda.</p>}
        {f.loans.map((l) => (
          <article key={l.id} className="space-y-2 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="font-semibold">
                {formatMoney(l.principalCents)} em {l.installments}x
              </p>
              <span
                className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                  l.defaulted ? 'bg-red-50 text-red-800' : l.status === 'quitado' ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-100 text-slate-700'
                }`}
              >
                {l.defaulted ? 'Inadimplente' : l.status === 'quitado' ? 'Quitado' : 'Em dia'}
              </span>
            </div>
            <p className="text-sm text-slate-600">
              Falta pagar <strong className="tabular-nums">{formatMoney(l.balanceCents)}</strong> · parcela {formatMoney(l.installmentCents)} · {l.scheduled}/{l.installments} vencidas
            </p>
            {l.overdueCents > 0 && (
              <p role="alert" className="text-sm text-red-700">
                Em atraso: {formatMoney(l.overdueCents)} ({l.missedPeriods} período{l.missedPeriods === 1 ? '' : 's'} seguido{l.missedPeriods === 1 ? '' : 's'})
              </p>
            )}
            {l.status === 'ativo' && (
              <p className="text-xs text-slate-500">
                Próximo vencimento em <Countdown endsAt={l.nextDueAt} />
              </p>
            )}
          </article>
        ))}
      </div>

      <div className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
        <h2 className="font-semibold">Relatório de {f.report.days} dias</h2>
        <p className="mt-1 text-sm text-slate-600">
          Entradas <strong className="tabular-nums text-emerald-700">{formatMoney(f.report.incomeCents)}</strong> · saídas{' '}
          <strong className="tabular-nums text-red-700">{formatMoney(-f.report.expenseCents)}</strong>
        </p>
        <table className="mt-3 w-full text-sm">
          <thead className="text-left text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th className="py-2">Tipo</th>
              <th className="py-2 text-right">Total</th>
            </tr>
          </thead>
          <tbody>
            {f.report.byKind.map((k) => (
              <tr key={k.kind} className="border-t border-slate-100">
                <td className="py-2">{k.kind.replace(/_/g, ' ')}</td>
                <td className={`py-2 text-right tabular-nums ${k.totalCents < 0 ? 'text-red-700' : 'text-emerald-700'}`}>{formatMoney(k.totalCents)}</td>
              </tr>
            ))}
          </tbody>
        </table>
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
