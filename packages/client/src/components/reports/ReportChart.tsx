import { Button, Group, Paper, Stack, Table, Text, Title, Tooltip } from '@mantine/core';
import { useElementSize } from '@mantine/hooks';
import { REPORT_MESSAGES, UI_MESSAGES, chartLabelEvery, chartScale, type ReportChartSection } from '@reflex/shared';
import { useState } from 'react';

const T = UI_MESSAGES.reports.chart;

/** Высота графика; ширина — по контейнеру. */
const HEIGHT = 220;
/** Слева — подписи делений оси Y. */
const AXIS_WIDTH = 36;
/** Сверху — подпись единиц и линии нормы, снизу — подписи оси X. */
const TOP_GAP = 18;
const BOTTOM_GAP = 22;
/** Столбец — доля места на него, но не шире этого. */
const BAR_SHARE = 0.7;
const BAR_MAX_WIDTH = 40;
/** Ширина символа подписи оси X (11 px) с запасом — чтобы подписи не наезжали. */
const LABEL_CHAR_WIDTH = 7;
const LABEL_GAP = 8;
/** Легенда нормы справа сверху: образец пунктира + «норма 90 %». */
const TARGET_LEGEND_WIDTH = 96;

/**
 * Раздел-график отчёта (шаг 156): свой SVG, без библиотек. Деления оси Y —
 * `chartScale`, подписи оси X — каждая N-я (`chartLabelEvery`): те же правила,
 * что у PDF. Цвета — классы `rx-chart-*` на переменных палитры (тёмная тема —
 * сама). Под графиком — те же значения таблицей.
 */
export function ReportChart({ section }: { section: ReportChartSection }) {
  const { ref, width } = useElementSize<HTMLDivElement>();
  const [asTable, setAsTable] = useState(false);
  const { bars, unit } = section;
  const value = (raw: number) => REPORT_MESSAGES.chart.value(raw, unit);

  const scale = chartScale(section);
  const plot = { x: AXIS_WIDTH, y: TOP_GAP, width: Math.max(0, width - AXIS_WIDTH), height: HEIGHT - TOP_GAP - BOTTOM_GAP };
  const yOf = (raw: number) => plot.y + plot.height - (Math.min(Math.max(raw, 0), scale.max) / scale.max) * plot.height;
  const slot = plot.width / Math.max(1, bars.length);
  const barWidth = Math.min(slot * BAR_SHARE, BAR_MAX_WIDTH);
  const longest = Math.max(0, ...bars.map((bar) => bar.label.length));
  const every = chartLabelEvery(bars.length, slot, longest * LABEL_CHAR_WIDTH + LABEL_GAP);

  // Крайняя подпись оси X не выходит за край: прижата к нему.
  const labelX = (center: number, label: string) => Math.min(center, width - (label.length * LABEL_CHAR_WIDTH) / 2);
  const values = bars.map((bar) => bar.value);
  const ariaLabel = T.ariaLabel(section.title, value(Math.min(...values)), value(Math.max(...values)));
  const hintOf = (index: number) => bars[index]!.hint ?? T.defaultHint(bars[index]!.label, value(bars[index]!.value));

  return (
    <Stack gap="xs">
      <Title order={4}>{section.title}</Title>
      <Paper withBorder p="md">
        <div ref={ref} className="rx-chart">
          {width > 0 && (
            <svg width={width} height={HEIGHT} role="img" aria-label={ariaLabel}>
              <text className="rx-chart-text" x={0} y={10}>
                {REPORT_MESSAGES.chart.units[unit]}
              </text>
              {scale.ticks.map((tick) => (
                <g key={tick}>
                  <line className="rx-chart-grid" x1={plot.x} x2={plot.x + plot.width} y1={yOf(tick)} y2={yOf(tick)} />
                  <text className="rx-chart-text" x={plot.x - 6} y={yOf(tick)} textAnchor="end" dominantBaseline="middle">
                    {tick}
                  </text>
                </g>
              ))}
              {bars.map((bar, index) => {
                const y = yOf(bar.value);
                const center = plot.x + slot * index + slot / 2;
                return (
                  <Tooltip key={index} label={hintOf(index)}>
                    <g className="rx-chart-slot">
                      {/* Всё место столбца ловит наведение — и у нулевого. */}
                      <rect x={plot.x + slot * index} y={plot.y} width={slot} height={plot.height} fill="transparent" />
                      <rect
                        className="rx-chart-bar"
                        data-tone={bar.tone && bar.tone !== 'default' ? bar.tone : undefined}
                        x={center - barWidth / 2}
                        y={y}
                        width={barWidth}
                        height={plot.y + plot.height - y}
                        rx={2}
                      />
                      {index % every === 0 && (
                        <text className="rx-chart-text" x={labelX(center, bar.label)} y={HEIGHT - 6} textAnchor="middle">
                          {bar.label}
                        </text>
                      )}
                    </g>
                  </Tooltip>
                );
              })}
              {section.target !== undefined && (
                <g>
                  <line
                    className="rx-chart-target"
                    x1={plot.x}
                    x2={plot.x + plot.width}
                    y1={yOf(section.target)}
                    y2={yOf(section.target)}
                  />
                  {/* Подпись нормы — легендой в верхнем поле: над линией она наезжала бы на столбцы. */}
                    <line className="rx-chart-target" x1={width - TARGET_LEGEND_WIDTH} x2={width - TARGET_LEGEND_WIDTH + 16} y1={8} y2={8} />
                    <text className="rx-chart-text" x={width} y={12} textAnchor="end">
                      {REPORT_MESSAGES.chart.target(section.target, unit)}
                  </text>
                </g>
              )}
            </svg>
          )}
        </div>
        <Group justify="flex-end" mt="xs">
          <Button variant="subtle" size="compact-sm" onClick={() => setAsTable((prev) => !prev)}>
            {asTable ? T.hideTable : T.showTable}
          </Button>
        </Group>
        {asTable && (
          <Table.ScrollContainer minWidth={360} type="native">
            <Table striped>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>{T.columns.label}</Table.Th>
                  <Table.Th ta="right">{T.columns.value}</Table.Th>
                  <Table.Th>{T.columns.hint}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {bars.map((bar, index) => (
                  <Table.Tr key={index}>
                    <Table.Td className="rx-col-nowrap">{bar.label}</Table.Td>
                    <Table.Td ta="right" className="rx-col-nowrap">
                      {value(bar.value)}
                    </Table.Td>
                    <Table.Td>
                      <Text size="sm" c="dimmed">
                        {bar.hint ?? ''}
                      </Text>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        )}
      </Paper>
    </Stack>
  );
}
