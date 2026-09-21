import { Card, Center, Stack, Title } from '@mantine/core';
import { createRoute, useNavigate } from '@tanstack/react-router';
import { LoginForm } from '../components/auth/LoginForm';
import { rootRoute } from './root';

function LoginPage() {
  const navigate = useNavigate();

  return (
    <Center mih="calc(100vh - 56px)">
      <Card withBorder padding="lg" w={400}>
        <Stack gap="md">
          <Title order={2}>Вход</Title>
          <LoginForm onSuccess={() => void navigate({ to: '/' })} />
        </Stack>
      </Card>
    </Center>
  );
}

export const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/login',
  component: LoginPage,
});
