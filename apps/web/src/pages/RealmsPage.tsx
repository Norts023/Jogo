import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, type Company, type Realm } from '../lib/api';
import { formatMoney } from '../lib/format';

export function RealmsPage() {
  const realms = useQuery({ queryKey: ['realms'], queryFn: () => api<Realm[]>('/realms') });

  return (
    <section>
      <h1 className="text-2xl font-bold tracking-tight">Escolha seu reino</h1>
      <p className="mt-1 text-sm text-slate-600">
        Cada reino é uma economia independente, com mercado e ranking próprios. Você pode ter uma empresa em cada um.
      </p>

      {realms.isLoading && <p className="mt-6 text-slate-500">Carregando reinos…</p>}
      {realms.isError && (
        <p role="alert" className="mt-6 rounded-md bg-red-50 p-3 text-red-700">
          Não foi possível carregar os reinos.
        </p>
      )}

      <div className="mt-6 grid gap-4 md:grid-cols-2">
        {realms.data?.map((realm) => (
          <RealmCard key={realm.id} realm={realm} />
        ))}
      </div>
    </section>
  );
}

function RealmCard({ realm }: { realm: Realm }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const create = useMutation({
    mutationFn: () =>
      api<Company>('/companies', { method: 'POST', body: { realmSlug: realm.slug, name } }),
    onSuccess: (company) => {
      queryClient.invalidateQueries({ queryKey: ['realms'] });
      navigate(`/empresa/${company.id}`);
    },
    onError: (err) => setError(err instanceof ApiError ? err.message : 'Erro ao criar empresa'),
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    create.mutate();
  }

  return (
    <article className="flex flex-col rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
      <h2 className="text-lg font-semibold">{realm.name}</h2>
      <p className="mt-1 flex-1 text-sm text-slate-600">{realm.description}</p>
      <p className="mt-3 text-sm text-slate-500">
        Capital inicial: <strong className="text-slate-800">{formatMoney(realm.startingCapital)}</strong>
      </p>

      {realm.myCompanyId ? (
        <Link
          to={`/empresa/${realm.myCompanyId}`}
          className="mt-4 rounded-lg bg-slate-900 py-2 text-center font-semibold text-white hover:bg-slate-800"
        >
          Abrir painel
        </Link>
      ) : !open ? (
        <button
          onClick={() => setOpen(true)}
          className="mt-4 rounded-lg border border-slate-900 py-2 font-semibold text-slate-900 hover:bg-slate-50"
        >
          Fundar empresa aqui
        </button>
      ) : (
        <form onSubmit={onSubmit} className="mt-4 space-y-3" noValidate>
          <label className="block">
            <span className="text-sm font-medium text-slate-700">Nome da empresa</span>
            <input
              required
              minLength={3}
              maxLength={40}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 focus:border-slate-900 focus:outline-none"
            />
          </label>
          {error && (
            <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
              {error}
            </p>
          )}
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={create.isPending}
              className="flex-1 rounded-lg bg-slate-900 py-2 font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
            >
              {create.isPending ? 'Criando…' : 'Criar'}
            </button>
            <button type="button" onClick={() => setOpen(false)} className="rounded-lg px-3 text-slate-600 hover:bg-slate-100">
              Cancelar
            </button>
          </div>
        </form>
      )}
    </article>
  );
}
