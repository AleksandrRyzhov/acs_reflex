import { Select, type SelectProps } from '@mantine/core';
import { UI_MESSAGES, addableCatalogModels, findCatalogModel, matchReportedModel, type DeviceItem } from '@reflex/shared';

const T = UI_MESSAGES.devices.catalog;

/**
 * Выбор модели из справочника (шаг 231, ADR-0046): только те, что можно
 * добавить, по группам производителей. Окно создания и мастер добавления
 * (шаг 225) — общий кирпич.
 */
export function DeviceModelSelect(props: Omit<SelectProps, 'data' | 'label' | 'description'>) {
  const groups = new Map<string, Array<{ value: string; label: string }>>();
  for (const entry of addableCatalogModels()) {
    const vendor = UI_MESSAGES.devices.vendors[entry.vendor];
    const items = groups.get(vendor) ?? [];
    items.push({ value: entry.key, label: UI_MESSAGES.devices.catalogModelLabel(entry) });
    groups.set(vendor, items);
  }
  return (
    <Select
      label={T.modelLabel}
      placeholder={T.modelPlaceholder}
      description={T.modelHint}
      inputWrapperOrder={['label', 'input', 'description', 'error']}
      allowDeselect={false}
      data={[...groups.entries()].map(([group, items]) => ({ group, items }))}
      {...props}
    />
  );
}

/** Ключ, выбранный заранее: в справочнике одна модель — её и добавляют. */
export function defaultCatalogModel(): string {
  const addable = addableCatalogModels();
  return addable.length === 1 ? addable[0]!.key : '';
}

/** «iFlow F-KD-3323PMC» по ключу; `null` — ключа нет в справочнике этого выпуска. */
export function catalogModelLabelOf(key: string): string | null {
  const entry = findCatalogModel(key);
  return entry ? UI_MESSAGES.devices.catalogModelLabel(entry) : null;
}

/**
 * Что сообщает о себе устройство, чья модель расходится со справочником:
 * подпись справочника, если модель в нём есть (другая запись), иначе как
 * сообщило устройство.
 */
export function reportedModelLabel(device: Pick<DeviceItem, 'catalogModel' | 'model'>): string {
  const reported = device.model ?? '';
  const driver = findCatalogModel(device.catalogModel)?.driver;
  const matched = driver ? matchReportedModel(driver, reported) : null;
  return matched ? UI_MESSAGES.devices.catalogModelLabel(matched) : reported.trim() || '—';
}
