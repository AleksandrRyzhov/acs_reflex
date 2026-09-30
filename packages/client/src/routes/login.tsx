import { UI_MESSAGES } from '@reflex/shared';
import { createRoute, useNavigate } from '@tanstack/react-router';
import { LoginForm } from '../components/auth/LoginForm';
import { AuthLayout } from '../components/layout/AuthLayout';
import { rootRoute } from './root';

function LoginPage() {
  const navigate = useNavigate();

  return (
    <AuthLayout title={UI_MESSAGES.login.title} subtitle={UI_MESSAGES.login.subtitle}>
      <LoginForm onSuccess={() => void navigate({ to: '/' })} />
    </AuthLayout>
  );
}

export const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/login',
  component: LoginPage,
});
