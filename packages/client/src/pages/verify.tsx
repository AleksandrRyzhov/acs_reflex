import { Alert, Anchor, Button, FileButton, Group, Loader, Stack, Table, Text, TextInput, Title } from '@mantine/core';
import {
  REPORT_MESSAGES,
  REPORT_VERIFY_MAX_BYTES,
  UI_MESSAGES,
  formatDocumentNumber,
  parseDocumentNumber,
  type ReportDocumentPublic,
} from '@reflex/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState, type DragEvent, type ReactNode } from 'react';
import { ApiError } from '../api/client';
import { verifyApi } from '../api/reports';
import { AuthLayout } from '../components/layout/AuthLayout';
import { IconFileCheck, IconUpload } from '../components/icons';
import { formatDateTime } from '../lib/format';
import { queryKeys } from '../lib/query-keys';
import { verifyDocumentRoute } from '../routes/verify';

const T = UI_MESSAGES.verify;

/** Ширина колонки: хэш (64 знака) и строки «подпись — значение» не теснятся. */
const LAYOUT_WIDTH = 560;
const MAX_MEGABYTES = REPORT_VERIFY_MAX_BYTES / 1024 ** 2;

/** `/verify` — ввод номера с бланка и проверка файла (шаг 144). Без входа. */
export function VerifyRouteComponent() {
  return (
    <AuthLayout title={T.title} subtitle={T.subtitle} width={LAYOUT_WIDTH}>
      <NumberForm />
      <FileCheck />
      <LoginLink />
    </AuthLayout>
  );
}

/** `/verify/<номер>` — сюда ведёт QR-код документа. */
export function VerifyDocumentRouteComponent() {
  const { documentNumber } = verifyDocumentRoute.useParams();

  return (
    <AuthLayout title={T.title} subtitle={T.subtitle} width={LAYOUT_WIDTH}>
      <DocumentCard input={documentNumber} />
      <Anchor component={Link} to="/verify" size="sm">
        {T.otherNumber}
      </Anchor>
      <FileCheck />
      <LoginLink />
    </AuthLayout>
  );
}

function NumberForm() {
  const navigate = useNavigate();
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const number = parseDocumentNumber(value);
        if (!number) return setError(T.numberInvalid);
        void navigate({ to: '/verify/$documentNumber', params: { documentNumber: formatDocumentNumber(number) } });
      }}
    >
      <Group gap="sm" align="flex-start" wrap="nowrap">
        <TextInput
          label={T.number}
          placeholder={T.numberPlaceholder}
          description={T.numberHint}
          inputWrapperOrder={['label', 'input', 'description', 'error']}
          autoComplete="off"
          maxLength={20}
          style={{ flex: 1 }}
          value={value}
          error={error}
          onChange={(event) => {
            setError(null);
            setValue(event.currentTarget.value);
          }}
        />
        {/* Отступ — под подпись поля: кнопка стоит вровень с полем ввода. */}
        <Button type="submit" mt={25}>
          {T.find}
        </Button>
      </Group>
    </form>
  );
}

/** Карточка документа по номеру: что, за какой период, кем и когда выдан; подпись. */
function DocumentCard({ input }: { input: string }) {
  const number = parseDocumentNumber(input);
  const document = useQuery({
    queryKey: queryKeys.verifyDocument(number ?? input),
    queryFn: () => verifyApi.byNumber(number ?? input),
    // Документ не меняется; подпись перепроверяется при каждом открытии страницы.
    staleTime: Infinity,
  });

  if (document.isPending) {
    return (
      <Group justify="center" py="md">
        <Loader />
      </Group>
    );
  }

  if (document.isError) {
    const notFound = document.error instanceof ApiError && document.error.code === 'reports.documentNotFound';
    return <Alert color="red" title={notFound ? T.notFound : document.error.message} />;
  }

  return <DocumentDetails document={document.data} />;
}

function DocumentDetails({ document }: { document: ReportDocumentPublic }) {
  const rows: [string, ReactNode][] = [
    [T.report, document.title],
    [T.period, REPORT_MESSAGES.periodShort(document.period)],
    [T.generated, T.generatedValue(formatDateTime(document.generatedAt), document.generatedByName)],
    [T.pages, document.pageCount],
    [T.sha256, <span className="rx-hash">{document.sha256}</span>],
    [
      T.signature,
      document.signatureValid ? (
        T.signatureValid
      ) : (
        <Text span size="sm" c="red" fw={600}>
          {T.signatureInvalid}
        </Text>
      ),
    ],
  ];

  return (
    <Stack gap="sm">
      <Alert color="green" icon={<IconFileCheck size={18} />} title={T.issued}>
        <Text size="sm" ff="monospace">
          {formatDocumentNumber(document.number)}
        </Text>
      </Alert>
      <Table>
        <Table.Tbody>
          {rows.map(([label, value]) => (
            <Table.Tr key={label}>
              <Table.Td c="dimmed" w="38%" style={{ verticalAlign: 'top' }}>
                {label}
              </Table.Td>
              <Table.Td>{value}</Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </Stack>
  );
}

/**
 * Сверка файла: перетащить или выбрать PDF → `POST /verify`. Свой приём
 * перетаскивания (`onDragOver`/`onDrop`), без `@mantine/dropzone` — новой
 * зависимости нет. Больше 25 МБ — отказ до отправки.
 */
function FileCheck() {
  const [over, setOver] = useState(false);
  const [tooLarge, setTooLarge] = useState(false);
  const check = useMutation({ mutationFn: (file: File) => verifyApi.byFile(file) });
  const matched = check.data?.match ? formatDocumentNumber(check.data.document.number) : null;

  const take = (file: File | null) => {
    if (!file) return;
    check.reset();
    setTooLarge(file.size > REPORT_VERIFY_MAX_BYTES);
    if (file.size <= REPORT_VERIFY_MAX_BYTES) check.mutate(file);
  };

  const drop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setOver(false);
    take(event.dataTransfer.files[0] ?? null);
  };

  return (
    <Stack gap="sm">
      <Title order={4}>{T.fileTitle}</Title>
      <div
        className="rx-drop"
        data-over={over || undefined}
        onDragOver={(event) => {
          event.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={drop}
      >
        <Stack gap="sm" align="center">
          <Text size="sm" c="dimmed">
            {T.fileHint}
          </Text>
          <FileButton onChange={take} accept="application/pdf,.pdf">
            {(props) => (
              <Button {...props} variant="default" leftSection={<IconUpload size={16} />} loading={check.isPending}>
                {T.fileChoose}
              </Button>
            )}
          </FileButton>
        </Stack>
      </div>

      {tooLarge && <Alert color="red" title={T.fileTooLarge(MAX_MEGABYTES)} />}
      {matched && (
        <Alert color="green" title={T.fileMatch(matched)}>
          <Anchor size="sm" renderRoot={(props) => <Link {...props} to="/verify/$documentNumber" params={{ documentNumber: matched }} />}>
            {T.openDocument}
          </Anchor>
        </Alert>
      )}
      {check.data?.match === false && <Alert color="red" title={T.fileMismatch} />}
    </Stack>
  );
}

function LoginLink() {
  return (
    <Anchor component={Link} to="/login" size="sm" ta="center">
      {T.login}
    </Anchor>
  );
}
