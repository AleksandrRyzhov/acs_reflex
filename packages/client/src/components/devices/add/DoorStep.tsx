import { Alert, Anchor, Button, SimpleGrid, Skeleton, Stack, Text, TextInput } from '@mantine/core';
import { useForm } from '@mantine/form';
import {
  UI_MESSAGES,
  saveDevicePlacementSchema,
  saveDeviceSchema,
  type DeviceItem,
  type PassageConfirmationMode,
  type PassageKind,
  type PlacementImpact,
  type SaveDevicePlacementDto,
} from '@reflex/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useId, useState, type Dispatch, type ReactNode } from 'react';
import { devicesApi } from '../../../api/devices';
import { applyServerFieldErrors, revealFormErrors, zodFormValidator } from '../../../lib/forms';
import { notify } from '../../../lib/notify';
import { queryKeys } from '../../../lib/query-keys';
import { ConfirmModal } from '../../common/ConfirmModal';
import { IconInfoCircle } from '../../icons';
import { PermissionGate } from '../../PermissionGate';
import { PassageFields } from '../PassageFields';
import {
  DevicePlacementFields,
  placementFieldsFrom,
  placementToDto,
  type PlacementFields,
} from '../../territories/DevicePlacementFields';
import { lostPersonaCount, placementPreviewQuery } from '../../territories/PlacementImpactNote';
import type { WizardAction } from './wizard-state';
import { WizardFooter } from './WizardFooter';

const D = UI_MESSAGES.devices;
const T = D.add;
const Z = UI_MESSAGES.territories;

interface DoorValues extends PlacementFields {
  name: string;
  passageConfirmation: PassageConfirmationMode;
  passageKind: PassageKind;
}

/** Зона не меняется — доступ тоже. */
const NO_IMPACT: PlacementImpact = { gains: [], losses: [] };

/**
 * Шаг «Дверь» (шаг 226): название-заготовка, фиксация прохода и размещение.
 * «Далее» пишет только изменившееся: `PUT /devices/:id` и `PUT /:id/placement`.
 * Без зоны дверь можно оставить — после вопроса.
 */
export function DoorStep({ device, dispatch }: { device: DeviceItem; dispatch: Dispatch<WizardAction> }) {
  const queryClient = useQueryClient();
  const formId = useId();
  const [skipZone, setSkipZone] = useState<DoorValues | null>(null);
  const [loss, setLoss] = useState<{ values: DoorValues; count: number } | null>(null);

  const reference = useQuery({
    queryKey: queryKeys.devices.placementReference,
    queryFn: devicesApi.placementReference,
  });
  const zones = reference.data?.territories ?? [];

  const form = useForm<DoorValues>({
    initialValues: {
      name: device.name,
      passageConfirmation: device.passageConfirmation,
      passageKind: device.passageKind,
      ...placementFieldsFrom(device.placement),
    },
    validate: (values) => {
      const errors = zodFormValidator(saveDeviceSchema)({
        name: values.name,
        passageConfirmation: values.passageConfirmation,
        passageKind: values.passageKind,
      });
      if (values.territoryId !== null) Object.assign(errors, zodFormValidator(saveDevicePlacementSchema)(placementToDto(values)));
      return errors;
    },
  });

  const save = useMutation({
    mutationFn: async (values: DoorValues) => {
      let result = device;
      let placed = false;
      const { name, passageConfirmation, passageKind } = values;
      if (result.name !== name.trim() || result.passageConfirmation !== passageConfirmation || result.passageKind !== passageKind) {
        result = await devicesApi.update(result.id, { name, passageConfirmation, passageKind });
        dispatch({ type: 'created', device: result });
      }
      if (values.territoryId !== null) {
        const dto = placementToDto(values);
        if (!samePlacement(result, dto)) {
          result = await devicesApi.setPlacement(result.id, dto);
          dispatch({ type: 'created', device: result });
          placed = true;
        }
      }
      return { device: result, placed };
    },
    onSuccess: ({ device: saved, placed }) => {
      dispatch({ type: 'created', device: saved });
      dispatch({ type: 'toAdopt' });
      void queryClient.invalidateQueries({ queryKey: queryKeys.devices.all });
      if (placed) void queryClient.invalidateQueries({ queryKey: queryKeys.territories.all });
    },
    onError: (error) => {
      setSkipZone(null);
      setLoss(null);
      // Название могло сохраниться до ошибки размещения.
      void queryClient.invalidateQueries({ queryKey: queryKeys.devices.all });
      if (!applyServerFieldErrors(form, error)) notify.error(error);
    },
  });

  const values = form.getValues();
  const previewZone = values.territoryId === null ? null : Number(values.territoryId);
  const currentZone = device.placement?.territory.id ?? null;
  const zoneChanged = previewZone !== null && previewZone !== currentZone;
  const preview = useQuery({
    ...placementPreviewQuery(device.id, previewZone),
    enabled: zoneChanged,
    placeholderData: keepPreviousData,
  });

  const proceed = async (submitted: DoorValues) => {
    if (submitted.territoryId === null) {
      setSkipZone(submitted);
      return;
    }
    const dto = placementToDto(submitted);
    if (dto.territoryId !== currentZone) {
      let impact;
      try {
        impact = await queryClient.fetchQuery(placementPreviewQuery(device.id, dto.territoryId));
      } catch (error) {
        notify.error(error);
        return;
      }
      // Потеря доступа — только с подтверждением, как в окне размещения.
      if (impact.losses.length > 0) {
        setLoss({ values: submitted, count: lostPersonaCount(impact) });
        return;
      }
    }
    save.mutate(submitted);
  };

  const nameInput = form.getInputProps('name');
  const noZones = reference.isSuccess && zones.length === 0;

  return (
    <>
      <form id={formId} onSubmit={form.onSubmit((submitted) => void proceed(submitted), revealFormErrors)}>
        <SimpleGrid cols={{ base: 1, md: 2 }} spacing="lg" verticalSpacing="md">
          <Stack gap="md">
            <TextInput
              label={D.name}
              data-autofocus
              {...nameInput}
              onFocus={(event) => {
                nameInput.onFocus(event);
                event.currentTarget.select();
              }}
            />
            <PassageFields form={form} />
          </Stack>
          <Stack gap="md">{placementColumn()}</Stack>
        </SimpleGrid>
      </form>

      <WizardFooter onBack={() => dispatch({ type: 'backToConnect' })} backDisabled={save.isPending}>
        <Button type="submit" form={formId} loading={save.isPending} disabled={reference.isPending}>
          {T.next}
        </Button>
      </WizardFooter>

      <ConfirmModal
        opened={skipZone !== null}
        title={T.confirmNoZoneTitle}
        message={T.confirmNoZoneMessage}
        confirmLabel={T.confirmNoZoneContinue}
        cancelLabel={UI_MESSAGES.common.cancel}
        loading={save.isPending}
        onConfirm={() => skipZone && save.mutate(skipZone)}
        onClose={() => setSkipZone(null)}
      />
      <ConfirmModal
        opened={loss !== null}
        title={Z.confirmLossTitle}
        message={loss ? Z.confirmLossMessage(loss.count, device.name) : ''}
        confirmLabel={Z.confirmLossSave}
        cancelLabel={UI_MESSAGES.common.cancel}
        loading={save.isPending}
        onConfirm={() => loss && save.mutate(loss.values)}
        onClose={() => setLoss(null)}
      />
    </>
  );

  function placementColumn(): ReactNode {
    if (reference.isPending) {
      return (
        <Stack gap="sm">
          <Skeleton height={36} radius="sm" />
          <Skeleton height={72} radius="md" />
        </Stack>
      );
    }
    if (reference.isError) {
      return (
        <Alert color="red" title={reference.error.message}>
          <Button variant="light" onClick={() => void reference.refetch()}>
            {UI_MESSAGES.common.retry}
          </Button>
        </Alert>
      );
    }
    if (noZones) {
      return (
        <Alert variant="light" color="gray" icon={<IconInfoCircle size={16} />}>
          <Stack gap={6}>
            <Text size="sm">{T.noZones}</Text>
            <PermissionGate permission="territories.view">
              <Anchor component={Link} to="/territories" size="sm">
                {UI_MESSAGES.nav.territories}
              </Anchor>
            </PermissionGate>
          </Stack>
        </Alert>
      );
    }
    return (
      <DevicePlacementFields
        form={form}
        zones={zones}
        impact={zoneChanged ? preview.data : NO_IMPACT}
        impactError={zoneChanged ? (preview.error ?? null) : null}
        showImpact={values.territoryId !== null}
        zoneDescription={T.noZoneHint}
      />
    );
  }
}

function samePlacement(device: DeviceItem, dto: SaveDevicePlacementDto): boolean {
  const current = device.placement;
  if (current === null) return false;
  return (
    current.territory.id === dto.territoryId &&
    (current.outer?.id ?? null) === dto.outerTerritoryId &&
    current.terminalDirection === dto.terminalDirection &&
    current.buttonDirection === dto.buttonDirection
  );
}
