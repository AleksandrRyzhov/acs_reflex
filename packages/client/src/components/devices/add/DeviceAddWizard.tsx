import { Modal, Stack, Stepper } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { UI_MESSAGES, type DeviceItem } from '@reflex/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useReducer, useRef } from 'react';
import { devicesApi } from '../../../api/devices';
import { notify } from '../../../lib/notify';
import { queryKeys } from '../../../lib/query-keys';
import { defaultCatalogModel } from '../DeviceModelSelect';
import { ConnectStep } from './ConnectStep';
import { FindStep } from './FindStep';
import { initialWizardState, wizardReducer } from './wizard-state';

const T = UI_MESSAGES.devices.add;

/**
 * Мастер «Добавить устройство» (шаг 225, ADR-0044, п. 10): найти → подключить
 * → дверь → принять, одно устройство. «Дверь» и «Принять» — шаг 226; до него
 * «Далее» после карточки терминала ведёт на страницу устройства.
 *
 * Монтируется на время открытия: состояние (`useReducer`) и поиск — заново при
 * каждом открытии. Устройство создаётся на шаге «Подключить»; закрыли окно
 * после этого — оно остаётся непринятым, его страница ведёт дальше.
 */
export function DeviceAddWizard({ onClose, onAdded }: { onClose: () => void; onAdded: (device: DeviceItem) => void }) {
  const queryClient = useQueryClient();
  const narrow = useMediaQuery('(max-width: 48em)') ?? false;
  const [state, dispatch] = useReducer(wizardReducer, defaultCatalogModel(), initialWizardState);

  // Поиск — мутация (рассылка в сеть, ~3 с), без автоповторов; ошибка — в окне.
  const search = useMutation({ mutationFn: () => devicesApi.discover(), onError: () => undefined });
  // Один поиск на открытие: StrictMode в разработке вызывает эффект дважды.
  const searched = useRef(false);
  const startSearch = search.mutate;
  useEffect(() => {
    if (searched.current) return;
    searched.current = true;
    startSearch();
  }, [startSearch]);

  // «Назад» с «Подключить» после создания: черновик ещё не на связи и пуст — удаляется,
  // иначе повтор (другая модель, другой адрес) создал бы второе устройство.
  const back = useMutation({
    mutationFn: async () => {
      if (state.device) await devicesApi.remove(state.device.id);
    },
    onSuccess: () => {
      dispatch({ type: 'back' });
      void queryClient.invalidateQueries({ queryKey: queryKeys.devices.all });
    },
    onError: (error) => notify.error(error),
  });

  const active = state.step === 'find' ? 0 : 1;
  // На узком четыре подписи не встают в строку — подписан только текущий шаг.
  const label = (index: number, text: string) => (narrow && index !== active ? undefined : text);

  const close = () => {
    if (state.device) {
      notify.info(T.leftUnadopted(state.device.name));
      void queryClient.invalidateQueries({ queryKey: queryKeys.devices.all });
    }
    onClose();
  };

  return (
    <Modal opened onClose={close} size="xl" fullScreen={narrow} title={T.title} closeOnClickOutside={false}>
      <Stack gap="lg">
        <Stepper active={active} size="sm">
          <Stepper.Step label={label(0, T.steps.find)} aria-label={T.steps.find} />
          <Stepper.Step label={label(1, T.steps.connect)} aria-label={T.steps.connect} />
          <Stepper.Step label={label(2, T.steps.door)} aria-label={T.steps.door} disabled />
          <Stepper.Step label={label(3, T.steps.adopt)} aria-label={T.steps.adopt} disabled />
        </Stepper>
        <div>
          {state.step === 'find' ? (
            <FindStep search={search} state={state} dispatch={dispatch} />
          ) : (
            <ConnectStep
              state={state}
              dispatch={dispatch}
              onBack={() => back.mutate()}
              backPending={back.isPending}
              onNext={() => state.device && onAdded(state.device)}
            />
          )}
        </div>
      </Stack>
    </Modal>
  );
}
