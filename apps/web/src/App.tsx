import { Navigate, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout';
import { RequireAuth } from './components/RequireAuth';
import { LoginPage } from './pages/LoginPage';
import { RealmsPage } from './pages/RealmsPage';
import { PanelPage } from './pages/PanelPage';
import { TerrenosPage } from './pages/TerrenosPage';
import { ProducaoPage } from './pages/ProducaoPage';
import { MercadoPage } from './pages/MercadoPage';
import { VarejoPage } from './pages/VarejoPage';
import { PesquisaPage } from './pages/PesquisaPage';
import { ExecutivosPage } from './pages/ExecutivosPage';
import { FinancasPage } from './pages/FinancasPage';
import { MissoesPage } from './pages/MissoesPage';

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route
        element={
          <RequireAuth>
            <Layout />
          </RequireAuth>
        }
      >
        <Route index element={<RealmsPage />} />
        <Route path="empresa/:companyId" element={<PanelPage />} />
        <Route path="empresa/:companyId/terrenos" element={<TerrenosPage />} />
        <Route path="empresa/:companyId/producao" element={<ProducaoPage />} />
        <Route path="empresa/:companyId/mercado" element={<MercadoPage />} />
        <Route path="empresa/:companyId/varejo" element={<VarejoPage />} />
        <Route path="empresa/:companyId/pesquisa" element={<PesquisaPage />} />
        <Route path="empresa/:companyId/executivos" element={<ExecutivosPage />} />
        <Route path="empresa/:companyId/financas" element={<FinancasPage />} />
        <Route path="empresa/:companyId/missoes" element={<MissoesPage />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
