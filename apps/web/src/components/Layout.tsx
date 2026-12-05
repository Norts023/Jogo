import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, Outlet, useNavigate } from 'react-router-dom';
import { api, session, type User } from '../lib/api';

export function Layout() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const me = useQuery({ queryKey: ['me'], queryFn: () => api<User>('/auth/me') });

  const logout = () => {
    session.clear();
    queryClient.clear();
    navigate('/login', { replace: true });
  };

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-10 bg-slate-900 text-white shadow">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-3">
          <Link to="/" className="text-lg font-bold tracking-tight">
            Império S.A.
          </Link>
          <div className="flex items-center gap-3 text-sm">
            <span className="hidden max-w-[180px] truncate text-slate-300 sm:inline" title={me.data?.email}>
              {me.data?.email}
            </span>
            <button
              onClick={logout}
              className="rounded-md border border-slate-600 px-3 py-1.5 hover:bg-slate-800"
            >
              Sair
            </button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-6">
        <Outlet />
      </main>
    </div>
  );
}
