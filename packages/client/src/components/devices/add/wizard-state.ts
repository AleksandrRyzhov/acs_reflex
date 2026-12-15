import type { DeviceItem, DeviceProbeResult, DiscoveredDevice } from '@reflex/shared';

/** К чему подключаемся: найденное поиском или введённое вручную. */
export interface ConnectTarget {
  catalogModel: string;
  host: string;
  /** ZKTeco Push (ADR-0053): SN терминала; для ISAPI не задаётся. */
  serialNumber?: string;
  /** Строка поиска; `null` — адрес введён вручную. */
  found: DiscoveredDevice | null;
}

export type ConnectedProbe = Extract<DeviceProbeResult, { outcome: 'connected' }>;

export interface WizardState {
  step: 'find' | 'connect' | 'door' | 'adopt';
  /** «Найти»: ручной ввод вместо списка. */
  manual: boolean;
  /** MAC выбранной строки поиска. */
  selected: string | null;
  /** Ручной ввод: «Назад» с «Подключить» возвращает к нему с тем, что было введено. */
  manualValues: { catalogModel: string; host: string; serialNumber: string };
  target: ConnectTarget | null;
  /** Созданный черновик: повтор подключения меняет его, а не создаёт второе устройство. */
  device: DeviceItem | null;
  /** Отпечаток, подтверждённый в этом окне: повтор после неверного пароля не спрашивает сертификат снова. */
  trustedFingerprint: string | null;
  connected: ConnectedProbe | null;
}

export type WizardAction =
  | { type: 'select'; macAddress: string }
  | { type: 'manual'; manual: boolean }
  | { type: 'toConnect'; target: ConnectTarget }
  | { type: 'created'; device: DeviceItem }
  | { type: 'trusted'; fingerprint: string | null }
  | { type: 'connected'; result: ConnectedProbe }
  /** С «Подключить» на «Найти»; черновик к этому моменту удалён. */
  | { type: 'back' }
  | { type: 'toDoor' }
  | { type: 'toAdopt' }
  /** С «Двери» на карточку терминала: устройство уже создано, черновик не трогаем. */
  | { type: 'backToConnect' }
  | { type: 'backToDoor' };

export function initialWizardState(catalogModel: string): WizardState {
  return {
    step: 'find',
    manual: false,
    selected: null,
    manualValues: { catalogModel, host: '', serialNumber: '' },
    target: null,
    device: null,
    trustedFingerprint: null,
    connected: null,
  };
}

export function wizardReducer(state: WizardState, action: WizardAction): WizardState {
  switch (action.type) {
    case 'select':
      return { ...state, selected: action.macAddress };
    case 'manual':
      return { ...state, manual: action.manual };
    case 'toConnect': {
      const { target } = action;
      const manualValues =
        target.found === null
          ? {
              catalogModel: target.catalogModel,
              host: target.host,
              serialNumber: target.serialNumber ?? '',
            }
          : state.manualValues;
      return { ...state, step: 'connect', target, manualValues };
    }
    case 'created':
      return { ...state, device: action.device };
    case 'trusted':
      return { ...state, trustedFingerprint: action.fingerprint };
    case 'connected':
      return { ...state, connected: action.result };
    case 'back':
      return { ...state, step: 'find', target: null, device: null, trustedFingerprint: null, connected: null };
    case 'toDoor':
      return { ...state, step: 'door' };
    case 'toAdopt':
      return { ...state, step: 'adopt' };
    case 'backToConnect':
      return { ...state, step: 'connect' };
    case 'backToDoor':
      return { ...state, step: 'door' };
  }
}
