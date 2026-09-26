import { Alert, Anchor, List, Stack, Table, Text } from '@mantine/core';
import { UI_MESSAGES, type BulkPreview } from '@reflex/shared';
import { Link } from '@tanstack/react-router';
import { formatDateOnly } from '../../../lib/format';
import { formatChange } from '../history/change-format';

const T = UI_MESSAGES.personaBulk;

/**
 * Результат предпросмотра (шаг 77) — только то, что прислал сервер:
 * своих подсчётов «кого затронет» на клиенте нет.
 */
export function BulkPreviewResult({ preview, isDelete }: { preview: BulkPreview; isDelete: boolean }) {
  const rest = preview.affectedCount - preview.sample.length;

  return (
    <Stack gap="md">
      <Text fw={500}>
        {isDelete && preview.revoked
          ? T.deleteTotals(preview.affectedCount, preview.revoked)
          : T.updateTotals(preview.matchedCount, preview.affectedCount, preview.unchangedCount)}
      </Text>

      {preview.conflictCount > 0 && (
        <Alert color="red" title={T.conflictsTitle(preview.conflictCount)}>
          <List size="sm">
            {preview.conflictSample.map((item) => (
              <List.Item key={item.id}>
                {T.conflictItem(item.fio, formatDateOnly(item.validFrom), formatDateOnly(item.validUntil))}
              </List.Item>
            ))}
          </List>
        </Alert>
      )}

      {preview.affectedCount === 0 ? (
        <Text c="dimmed">{T.nobody}</Text>
      ) : (
        <>
          {/* На узком экране прокручивается таблица, а не вся страница. */}
          <Table.ScrollContainer minWidth={560}>
            <Table striped verticalSpacing="sm">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{T.columns.fio}</Table.Th>
                  <Table.Th>{T.columns.department}</Table.Th>
                  {!isDelete && <Table.Th>{T.columns.changes}</Table.Th>}
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {preview.sample.map((item) => (
                  <Table.Tr key={item.id}>
                    <Table.Td>
                      {/* Новая вкладка — чтобы не потерять собранную фразу. */}
                      <Anchor
                        // renderRoot, а не component={Link}: полиморфный component теряет типы params маршрута.
                        renderRoot={(props) => (
                          <Link {...props} to="/personas/$personaId" params={{ personaId: item.id }} target="_blank" />
                        )}
                      >
                        {item.fio}
                      </Anchor>
                    </Table.Td>
                    <Table.Td>{item.department}</Table.Td>
                    {!isDelete && (
                      <Table.Td>
                        <Stack gap={2}>
                          {item.changes.map((change) => (
                            <Text key={change.field} size="sm">
                              <Text span size="sm" c="dimmed">
                                {UI_MESSAGES.personaHistory.fields[change.field]}:
                              </Text>{' '}
                              {formatChange(change)}
                            </Text>
                          ))}
                        </Stack>
                      </Table.Td>
                    )}
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
          {rest > 0 && <Text c="dimmed">{T.more(rest)}</Text>}
        </>
      )}
    </Stack>
  );
}
