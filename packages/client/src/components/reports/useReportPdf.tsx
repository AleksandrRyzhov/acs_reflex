import { Anchor, CopyButton, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { UI_MESSAGES, type ReportType } from '@reflex/shared';
import { useMutation } from '@tanstack/react-query';
import { reportsApi, type ReportQueryParams } from '../../api/reports';
import { saveBlob } from '../../lib/save-blob';

const T = UI_MESSAGES.reports;

/**
 * Выгрузка PDF (шаг 144): `POST …/pdf` → файл сохраняется под именем из
 * `Content-Disposition`, номер документа — в нотификации с копированием.
 * Ошибку (`reports.tooLarge`, `reports.busy`) показывает общая нотификация мутаций.
 */
export function useReportPdf(type: ReportType, params: ReportQueryParams) {
  return useMutation({
    mutationFn: () => reportsApi.pdf(type, params),
    onSuccess: (pdf) => {
      saveBlob(pdf.blob, pdf.fileName);
      showSaved(pdf.documentNumber);
    },
  });
}

function showSaved(documentNumber: string): void {
  notifications.show({
    color: 'green',
    autoClose: 10_000,
    message: (
      <Stack gap={4}>
        <Text size="sm">{T.documentSaved(documentNumber)}</Text>
        <CopyButton value={documentNumber}>
          {({ copied, copy }) => (
            <Anchor component="button" type="button" size="sm" ta="left" onClick={copy}>
              {copied ? T.numberCopied : T.copyNumber}
            </Anchor>
          )}
        </CopyButton>
      </Stack>
    ),
  });
}
