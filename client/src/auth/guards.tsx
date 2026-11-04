import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router';
import { useTranslation } from 'react-i18next';
import { LoadingState } from '../components/ui/Spinner';
import { useAuth } from './AuthProvider';

function FullScreenLoading() {
  const { t } = useTranslation();
  return (
    <div className="full-screen-center">
      <LoadingState label={t('common.loading')} />
    </div>
  );
}

/** Screens for signed-in students only; others are sent to sign-in and brought back afterwards. */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const location = useLocation();
  if (session === undefined) return <FullScreenLoading />;
  if (!session) return <Navigate to="/sign-in" replace state={{ from: location.pathname }} />;
  return children;
}

/** Sign-in and sign-up: a signed-in student goes straight to the app. */
export function PublicOnly({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const location = useLocation();
  if (session === undefined) return <FullScreenLoading />;
  if (session) {
    const from = (location.state as { from?: string } | null)?.from;
    return <Navigate to={from && from.startsWith('/') ? from : '/'} replace />;
  }
  return children;
}
