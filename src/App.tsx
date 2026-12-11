import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { lazy, Suspense } from 'react'
import { HashRouter, Navigate, Outlet, Route, Routes } from 'react-router-dom'
import { AppErrorBoundary } from './components/AppErrorBoundary'
import { AppShell } from './components/AppShell'
import { LoadingScreen } from './components/LoadingScreen'
import { AuthProvider, useAuth } from './contexts/AuthContext'
import { NavigationGuardProvider } from './contexts/NavigationGuardContext'
import { StudentScopeProvider } from './contexts/StudentScopeContext'
import { ToastProvider } from './contexts/ToastContext'
import { ThemeProvider } from './contexts/ThemeContext'
import { signOut } from './lib/api'

const DashboardPage = lazy(() => import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage })))
const ExamDetailPage = lazy(() => import('./pages/ExamDetailPage').then((m) => ({ default: m.ExamDetailPage })))
const ExamFormPage = lazy(() => import('./pages/ExamFormPage').then((m) => ({ default: m.ExamFormPage })))
const ExamsPage = lazy(() => import('./pages/ExamsPage').then((m) => ({ default: m.ExamsPage })))
const InsightsPage = lazy(() => import('./pages/InsightsPage').then((m) => ({ default: m.InsightsPage })))
const LoginPage = lazy(() => import('./pages/LoginPage').then((m) => ({ default: m.LoginPage })))
const NotFoundPage = lazy(() => import('./pages/NotFoundPage').then((m) => ({ default: m.NotFoundPage })))
const ReplayPage = lazy(() => import('./pages/ReplayPage').then((m) => ({ default: m.ReplayPage })))
const SettingsPage = lazy(() => import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })))
const TrashPage = lazy(() => import('./pages/TrashPage').then((m) => ({ default: m.TrashPage })))

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 30_000, gcTime: 30 * 60_000, retry: 1, refetchOnWindowFocus: false },
    mutations: { retry: 0 },
  },
})

function ProtectedLayout() {
  const { user, profile, membership, loading, configured, isOfflineReadOnly, refreshIdentity } = useAuth()
  if (loading) return <LoadingScreen />
  if (!configured || (!user && !isOfflineReadOnly)) return <Navigate to="/login" replace />
  if (!profile || !membership) {
    return (
      <main className="identity-gate">
        <section className="panel">
          <p className="eyebrow">访问已拒绝</p>
          <h1>这个账号不在双人空间里</h1>
          <p>它可能尚未完成初始化，或当前网络暂时无法读取成员资格。业务数据仍会由 RLS 拒绝访问。</p>
          <div>
            <button className="button button--primary" type="button" onClick={() => void refreshIdentity()}>重新检查</button>
            <button className="button button--secondary" type="button" onClick={() => void signOut().catch(() => undefined)}>退出账号</button>
          </div>
        </section>
      </main>
    )
  }
  return <Outlet />
}

function AppRoutes() {
  return (
    <Suspense fallback={<LoadingScreen />}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route element={<ProtectedLayout />}>
          <Route path="replay" element={<ReplayPage />} />
          <Route element={<AppShell />}>
            <Route index element={<DashboardPage />} />
            <Route path="exams" element={<ExamsPage />} />
            <Route path="exams/new" element={<ExamFormPage />} />
            <Route path="exams/:examId" element={<ExamDetailPage />} />
            <Route path="exams/:examId/edit" element={<ExamFormPage />} />
            <Route path="insights" element={<InsightsPage />} />
            <Route path="trash" element={<TrashPage />} />
            <Route path="settings" element={<SettingsPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Route>
      </Routes>
    </Suspense>
  )
}

export default function App() {
  return (
    <AppErrorBoundary>
      <ThemeProvider>
        <QueryClientProvider client={queryClient}>
          <HashRouter>
            <ToastProvider>
              <NavigationGuardProvider>
                <AuthProvider><StudentScopeProvider><AppRoutes /></StudentScopeProvider></AuthProvider>
              </NavigationGuardProvider>
            </ToastProvider>
          </HashRouter>
        </QueryClientProvider>
      </ThemeProvider>
    </AppErrorBoundary>
  )
}
