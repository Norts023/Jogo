import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { session } from '../lib/api';

export function RequireAuth({ children }: { children: ReactNode }) {
  const location = useLocation();
  if (!session.getToken()) {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }
  return <>{children}</>;
}
