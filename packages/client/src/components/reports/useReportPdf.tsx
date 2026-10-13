import { Anchor, CopyButton, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { UI_MESSAGES, type ReportType } from '@reflex/shared';
import { useMutation } from '@tanstack/react-query';
import { reportsApi, type ReportPdf, type ReportQueryParams } from '../../api/reports';

const T = UI_MESSAGES.reports;

/** Ссылка-объект живёт, пока браузер не начал сохранение; потом память освобождается. */
const REVOKE_DELAY_MS = 1_000;

/**
 * Выгрузка PDF (шаг 144): `POST …/pdf` → файл сохраняется под именем из
 * `Content-Disposition`, номер документа — в нотификации с копированием.
 * Ошибку (`reports.tooLarge`, `reports.busy`) показывает общая нотификация мутаций.
 */
export function useReportPdf(type: ReportType, params: ReportQueryParams) {
  return useMutation({
    mutationFn: () => reportsApi.pdf(type, params),
    onSuccess: (pdf) => {
      saveFile(pdf);
      showSaved(pdf.documentNumber);
    },
  });
}

function saveFile({ blob, fileName }: ReportPdf): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), REVOKE_DELAY_MS);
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
