import { lazy, Suspense } from 'react';
import { createBrowserRouter, Navigate, Outlet, RouterProvider } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider } from './auth/AuthProvider';
import { PublicOnly, RequireAuth } from './auth/guards';
import { useAuth } from './auth/AuthProvider';
import { AppShell } from './components/AppShell';
import { ToastProvider } from './components/ui/Toast';
import { ForgotPasswordPage } from './pages/ForgotPasswordPage';
import { HomePage } from './pages/HomePage';
import { LandingPage } from './pages/LandingPage';
import { AccountPage } from './pages/AccountPage';
import { ResetPasswordPage } from './pages/ResetPasswordPage';
import { SignInPage } from './pages/SignInPage';
import { SignUpPage } from './pages/SignUpPage';
import { LoadingState } from './components/ui/Spinner';

// The study environment is the largest screen: loaded when a course is opened (NFR-1).
const StudyEnvironment = lazy(() => import('./study/StudyEnvironment').then((m) => ({ default: m.StudyEnvironment })));

function Study() {
  return (
    <Suspense fallback={<LoadingState label="" />}>
      <StudyEnvironment />
    </Suspense>
  );
}

/** "/" is the public landing page for a visitor and the course list for a signed-in student. */
function Home() {
  const { session } = useAuth();
  if (session === undefined) return <LoadingState label="" />;
  if (!session) return <LandingPage />;
  return (
    <AppShell>
      <HomePage />
    </AppShell>
  );
}

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 30_000, refetchOnWindowFocus: false, retry: 1 } },
});

const router = createBrowserRouter([
  { path: '/sign-in', element: <PublicOnly><SignInPage /></PublicOnly> },
  { path: '/sign-up', element: <PublicOnly><SignUpPage /></PublicOnly> },
  { path: '/forgot-password', element: <PublicOnly><ForgotPasswordPage /></PublicOnly> },
  { path: '/reset-password', element: <ResetPasswordPage /> },
  { path: '/', element: <Home /> },
  // The study environment has its own editor-like frame (Arch §4.2).
  { path: '/workspaces/:id', element: <RequireAuth><Study /></RequireAuth> },
  { path: '/workspaces/:id/setup', element: <RequireAuth><Study /></RequireAuth> },
  { path: '/workspaces/:id/topics/:topicId', element: <RequireAuth><Study /></RequireAuth> },
  { path: '/workspaces/:id/record', element: <RequireAuth><Study /></RequireAuth> },
  { path: '/workspaces/:id/plan', element: <RequireAuth><Study /></RequireAuth> },
  { path: '/workspaces/:id/recordings/:recordingId', element: <RequireAuth><Study /></RequireAuth> },
  {
    element: (
      <RequireAuth>
        <AppShell>
          <Outlet />
        </AppShell>
      </RequireAuth>
    ),
    children: [
      { path: '/account', element: <AccountPage /> },
      // An unknown address goes to the course list.
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
]);

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <ToastProvider>
          <RouterProvider router={router} />
        </ToastProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
}
