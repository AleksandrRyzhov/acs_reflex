import { Button, Indicator, Menu } from '@mantine/core';
import { UI_MESSAGES, type ReportPreset, type ReportType } from '@reflex/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { reportPresetsApi } from '../../api/reports';
import { notify } from '../../lib/notify';
import { queryKeys } from '../../lib/query-keys';
import { IconCheck, IconChevronDown, IconPlus } from '../icons';
import { PresetNameModal } from './PresetNameModal';
import { presetInputFromSearch, sameReportSearch, searchFromPreset, type ReportSearch } from './report-search';

const T = UI_MESSAGES.reports.presets;

export interface SavePresetButtonProps {
  type: ReportType;
  /** Параметры экрана из URL — то, что сохраняется. */
  search: ReportSearch;
  /** Набор, из которого открыт экран (`preset` в URL); нет — сохранение нового. */
  preset: ReportPreset | undefined;
  /** Сохранён новый набор — экран переходит в него (`preset` в URL). */
  onCreated: (preset: ReportPreset) => void;
}

/**
 * «Сохранить» в заголовке экрана отчёта (шаг 147). Без набора — модалка с
 * именем. Открыт из набора — меню «Сохранить изменения» / «Сохранить как
 * новый»; параметры в URL отличаются от набора — точка у кнопки.
 */
export function SavePresetButton({ type, search, preset, onCreated }: SavePresetButtonProps) {
  const queryClient = useQueryClient();
  const [nameModal, setNameModal] = useState<'create' | 'copy' | null>(null);
  const dirty = preset !== undefined && !sameReportSearch(search, searchFromPreset(preset));

  const update = useMutation({
    mutationFn: (current: ReportPreset) =>
      reportPresetsApi.update(current.id, presetInputFromSearch(search, type, current.name)),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.reportPresets.all });
      notify.success(T.updated);
    },
  });

  const modal = (
    <PresetNameModal
      opened={nameModal !== null}
      title={nameModal === 'copy' ? T.saveAsNewTitle : T.saveTitle}
      hint={T.saveHint}
      initialName={nameModal === 'copy' && preset ? preset.name : ''}
      save={(name) => reportPresetsApi.create(presetInputFromSearch(search, type, name))}
      successMessage={(saved) => T.saved(saved.name)}
      onSaved={onCreated}
      onClose={() => setNameModal(null)}
    />
  );

  if (!preset) {
    return (
      <>
        <Button variant="subtle" onClick={() => setNameModal('create')}>
          {T.save}
        </Button>
        {modal}
      </>
    );
  }

  return (
    <>
      <Menu position="bottom-end" withinPortal>
        <Menu.Target>
          <Indicator disabled={!dirty} size={8} offset={4} color="orange">
            <Button
              variant="subtle"
              loading={update.isPending}
              rightSection={<IconChevronDown size={14} />}
              aria-description={dirty ? T.unsaved : undefined}
            >
              {T.save}
            </Button>
          </Indicator>
        </Menu.Target>
        <Menu.Dropdown>
          {dirty && <Menu.Label>{T.unsaved}</Menu.Label>}
          <Menu.Item leftSection={<IconCheck size={16} />} disabled={!dirty} onClick={() => update.mutate(preset)}>
            {T.saveChanges}
          </Menu.Item>
          <Menu.Item leftSection={<IconPlus size={16} />} onClick={() => setNameModal('copy')}>
            {T.saveAsNew}
          </Menu.Item>
        </Menu.Dropdown>
      </Menu>
      {modal}
    </>
  );
}
