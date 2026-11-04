import { Alert, Anchor, Button, Stack, Text } from '@mantine/core';
import { UI_MESSAGES } from '@reflex/shared';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { intercomNumbersApi } from '../../api/intercom-numbers';
import { usePermission } from '../../hooks/usePermission';
import { queryKeys } from '../../lib/query-keys';

const T = UI_MESSAGES.intercom.numbers;

/**
 * Номера, где учётная запись — адресат. Пустой список не показываем.
 * Ссылка в справочник — только при праве его вести.
 */
export function UserIntercomNumbers({ userId }: { userId: string }) {
  const canManage = usePermission('intercom.manage');
  const numbers = useQuery({
    queryKey: queryKeys.users.intercomNumbers(userId),
    queryFn: () => intercomNumbersApi.listForUser(userId),
  });

  if (numbers.isError) {
    return (
      <Alert color="red" title={numbers.error.message}>
        <Button type="button" variant="light" size="compact-sm" onClick={() => void numbers.refetch()}>
          {UI_MESSAGES.common.retry}
        </Button>
      </Alert>
    );
  }

  if (!numbers.data?.length) return null;

  return (
    <Stack gap={4}>
      <Text size="sm" fw={500}>
        {T.userBlockTitle}
      </Text>
      {numbers.data.map((item) => {
        const title = T.numberTitle(item.number, item.name);
        if (!canManage) {
          return (
            <Text key={item.id} size="sm">
              {title}
            </Text>
          );
        }
        return (
          <Anchor
            key={item.id}
            size="sm"
            renderRoot={(props) => <Link {...props} to="/intercom/numbers" search={{ open: item.id }} />}
          >
            {title}
          </Anchor>
        );
      })}
    </Stack>
  );
}
