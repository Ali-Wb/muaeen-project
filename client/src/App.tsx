import type { ReactNode } from 'react';
import { createBrowserRouter, Outlet, RouterProvider } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider, useAuth } from './auth/AuthProvider';
import { PublicOnly, RequireAuth } from './auth/guards';
import { AppShell } from './components/AppShell';
import { AuthLayout } from './components/AuthLayout';
import { ToastProvider } from './components/ui/Toast';
import { AboutPage } from './pages/AboutPage';
import { ForgotPasswordPage } from './pages/ForgotPasswordPage';
import { HomePage } from './pages/HomePage';
import { NotFoundPage } from './pages/NotFoundPage';
import { ResetPasswordPage } from './pages/ResetPasswordPage';
import { SignInPage } from './pages/SignInPage';
import { SignUpPage } from './pages/SignUpPage';
import { WorkspacePage } from './pages/WorkspacePage';

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 30_000, refetchOnWindowFocus: false, retry: 1 } },
});

/** Pages readable whether or not the student is signed in use the frame that fits the current state. */
function EitherFrame({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  return session ? <AppShell>{children}</AppShell> : <AuthLayout>{children}</AuthLayout>;
}

const router = createBrowserRouter([
  { path: '/sign-in', element: <PublicOnly><SignInPage /></PublicOnly> },
  { path: '/sign-up', element: <PublicOnly><SignUpPage /></PublicOnly> },
  { path: '/forgot-password', element: <PublicOnly><ForgotPasswordPage /></PublicOnly> },
  { path: '/reset-password', element: <ResetPasswordPage /> },
  { path: '/about', element: <EitherFrame><AboutPage /></EitherFrame> },
  {
    element: (
      <RequireAuth>
        <AppShell>
          <Outlet />
        </AppShell>
      </RequireAuth>
    ),
    children: [
      { path: '/', element: <HomePage /> },
      { path: '/workspaces/:id', element: <WorkspacePage /> },
      { path: '*', element: <NotFoundPage /> },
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
