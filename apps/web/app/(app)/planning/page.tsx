'use client';

import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useAction, useReferenceData } from '@/lib/hooks';
import { formatCurrency, formatNumber, titleCase } from '@/lib/format';
import type { CapacityWeek, ForecastResult, MrpResult } from '@/lib/types';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardHeader,
  Field,
  Input,
  PageHeader,
  QueryState,
  Select,
  Table,
  Tabs,
  Td,
  Th,
  Tr,
} from '@/components/ui';
import { BarChart, LineChart, ProgressBar } from '@/components/charts';

interface ShortageRow {
  itemId: string;
  sku: string;
  name: string;
  uom: string;
  onHand: number;
  held: number;
  reserved: number;
  available: number;
  reorderPoint: number;
  deficit: number;
  leadTimeDays: number;
  valueAtRisk: number;
}

type Tab = 'mrp' | 'forecast' | 'capacity' | 'shortages';

export default function PlanningPage() {
  const [tab, setTab] = useState<Tab>('mrp');
  const [horizon, setHorizon] = useState('30');
  const [safetyFactor, setSafetyFactor] = useState('1');
  const [includeWorkOrders, setIncludeWorkOrders] = useState(true);
  const [mrp, setMrp] = useState<MrpResult | null>(null);
  const [forecastItem, setForecastItem] = useState('');
  const [periods, setPeriods] = useState('6');
  const [method, setMethod] = useState<'moving_average' | 'exponential_smoothing'>('moving_average');
  const [forecast, setForecast] = useState<ForecastResult | null>(null);
  const reference = useReferenceData();

  const shortages = useQuery({
    queryKey: ['analytics-shortages'],
    queryFn: () => api.get<ShortageRow[]>('/analytics/shortages'),
    enabled: tab === 'shortages',
  });

  const capacity = useQuery({
    queryKey: ['analytics-capacity'],
    queryFn: () => api.get<{ weeks: CapacityWeek[] }>('/analytics/capacity'),
    enabled: tab === 'capacity',
  });

  const runMrp = useAction(
    () =>
      api.post<MrpResult>('/analytics/mrp', {
        horizonDays: Number(horizon),
        safetyStockFactor: Number(safetyFactor),
        includeWorkOrders,
      }),
    {
      successMessage: 'MRP explosion completed',
      onSuccess: (result) => setMrp(result),
    },
  );

  const runForecast = useAction(
    () =>
      api.post<ForecastResult>('/analytics/forecast', {
        itemId: forecastItem || undefined,
        periods: Number(periods),
        method,
      }),
    {
      successMessage: 'Forecast generated',
      onSuccess: (result) => setForecast(result),
    },
  );

  const shortageRows = mrp?.shortages ?? [];
  const requirements = mrp?.requirements ?? [];
  const mrpCapacity = mrp?.capacity ?? [];

  const forecastLabels = useMemo(
    () => [...(forecast?.history ?? []).map((point) => point.period), ...(forecast?.forecast ?? []).map((point) => point.period)],
    [forecast],
  );
  const historyPoints = useMemo(() => forecast?.history.map((point) => point.quantity) ?? [], [forecast]);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="FastAPI planning service"
        title="Planning & MRP"
        description="Material requirements explode active BOMs with scrap, netting on-hand, safety stock and open work orders. Forecasts and capacity run in the Python service against the same PostgreSQL system of record."
      />

      <Card>
        <div className="px-4 pt-3">
          <Tabs
            value={tab}
            onChange={setTab}
            tabs={[
              { value: 'mrp', label: 'MRP' },
              { value: 'forecast', label: 'Demand forecast' },
              { value: 'capacity', label: 'Capacity' },
              { value: 'shortages', label: 'Shortages' },
            ]}
          />
        </div>

        {tab === 'mrp' ? (
          <div className="space-y-5 p-4">
            <div className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Field label="Horizon (days)" htmlFor="horizon">
                <Input id="horizon" type="number" min={1} max={365} value={horizon} onChange={(event) => setHorizon(event.target.value)} />
              </Field>
              <Field label="Safety stock factor" htmlFor="safety" hint="1 = use recorded safety stock">
                <Input id="safety" type="number" min={0} max={5} step="0.1" value={safetyFactor} onChange={(event) => setSafetyFactor(event.target.value)} />
              </Field>
              <label className="flex items-center gap-2 pb-2 text-sm text-ink-700">
                <input type="checkbox" className="h-4 w-4" checked={includeWorkOrders} onChange={(event) => setIncludeWorkOrders(event.target.checked)} />
                Include open work orders
              </label>
              <Button loading={runMrp.isPending} onClick={() => runMrp.mutate(undefined as never)}>Run MRP</Button>
            </div>

            {!mrp ? (
              <Alert tone="info" title="No run yet">
                Run MRP to net gross BOM requirements against stock, safety stock, open purchase orders and existing work orders.
              </Alert>
            ) : (
              <>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <Metric label="Requirement lines" value={formatNumber(mrp.summary?.requirementLines ?? requirements.length, 0)} />
                  <Metric label="Shortage lines" value={formatNumber(mrp.summary?.shortageLines ?? shortageRows.length, 0)} tone={shortageRows.length ? 'danger' : 'default'} />
                  <Metric label="Shortage value" value={formatCurrency(mrp.summary?.totalShortageValue ?? 0)} tone={shortageRows.length ? 'warning' : 'default'} />
                  <Metric label="BOMs used" value={formatNumber(mrp.summary?.bomsUsed ?? 0, 0)} />
                </div>

                {mrp.errors?.length ? (
                  <Alert tone="warning" title="Planning warnings">
                    <ul className="list-disc pl-4">{mrp.errors.map((error) => <li key={error}>{error}</li>)}</ul>
                  </Alert>
                ) : null}

                <Card>
                  <CardHeader title="Suggested purchase requirements" description="Only net requirements above zero need action" />
                  <Table>
                    <thead>
                      <tr>
                        <Th>Item</Th>
                        <Th align="right">Gross</Th>
                        <Th align="right">On hand</Th>
                        <Th align="right">On order</Th>
                        <Th align="right">Safety target</Th>
                        <Th align="right">Net</Th>
                        <Th align="right">Suggested qty</Th>
                        <Th>Order by</Th>
                        <Th align="right">Value</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {requirements.filter((row) => row.net_requirement > 0).length === 0 ? (
                        <Tr>
                          <Td colSpan={9} className="text-center text-sm text-ink-400">No net purchase requirements in this horizon.</Td>
                        </Tr>
                      ) : (
                        requirements.filter((row) => row.net_requirement > 0).map((row) => (
                          <Tr key={row.item_id}>
                            <Td>
                              <p className="font-medium text-ink-900">{row.name}</p>
                              <p className="font-mono text-[11px] text-ink-400">{row.sku}</p>
                            </Td>
                            <Td align="right">{formatNumber(row.gross_requirement)}</Td>
                            <Td align="right">{formatNumber(row.on_hand)}</Td>
                            <Td align="right">{formatNumber(row.on_order)}</Td>
                            <Td align="right">{formatNumber(row.safety_target)}</Td>
                            <Td align="right" className="font-medium">{formatNumber(row.net_requirement)}</Td>
                            <Td align="right" className="font-medium text-brand-800">{formatNumber(row.suggested_order_qty)} {row.uom}</Td>
                            <Td>{row.suggested_order_date}</Td>
                            <Td align="right">{formatCurrency(row.shortage_value)}</Td>
                          </Tr>
                        ))
                      )}
                    </tbody>
                  </Table>
                </Card>

                {shortageRows.length > 0 ? (
                  <div className="rounded-lg border border-rose-200 bg-rose-50 p-3">
                    <p className="text-sm font-semibold text-rose-900">{shortageRows.length} components are short for current demand</p>
                    <ul className="mt-1.5 space-y-1 text-xs text-rose-800">
                      {shortageRows.map((row) => (
                        <li key={row.item_id}>
                          {row.sku} — short {formatNumber(row.shortage)} {row.uom} ({formatCurrency(row.shortage_value)})
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                {mrp.assumptions?.length ? (
                  <div className="rounded-lg border border-ink-100 p-3">
                    <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-ink-500">Assumptions</p>
                    <ul className="space-y-1 text-xs text-ink-600">
                      {mrp.assumptions.map((assumption) => (
                        <li key={assumption.code}><span className="font-medium text-ink-800">{titleCase(assumption.code)}:</span> {assumption.description}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                {mrpCapacity.length > 0 ? (
                  <Card>
                    <CardHeader title="Capacity impact" description="Planned output against weekly capacity" />
                    <BarChart
                      data={mrpCapacity.map((week) => ({ label: week.week_start.slice(5), value: week.planned_units, tone: week.overloaded ? 'rose' : 'brand' }))}
                      height={150}
                    />
                  </Card>
                ) : null}
              </>
            )}
          </div>
        ) : null}

        {tab === 'forecast' ? (
          <div className="space-y-5 p-4">
            <div className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Field label="Item (optional)" htmlFor="fc-item">
                <Select id="fc-item" value={forecastItem} onChange={(event) => setForecastItem(event.target.value)}>
                  <option value="">All finished goods</option>
                  {reference.items.filter((item) => item.itemType === 'FINISHED_GOOD').map((item) => (
                    <option key={item.id} value={item.id}>{item.sku} · {item.name}</option>
                  ))}
                </Select>
              </Field>
              <Field label="Periods" htmlFor="fc-periods">
                <Input id="fc-periods" type="number" min={1} max={24} value={periods} onChange={(event) => setPeriods(event.target.value)} />
              </Field>
              <Field label="Method" htmlFor="fc-method">
                <Select id="fc-method" value={method} onChange={(event) => setMethod(event.target.value as typeof method)}>
                  <option value="moving_average">Moving average</option>
                  <option value="exponential_smoothing">Exponential smoothing</option>
                </Select>
              </Field>
              <Button loading={runForecast.isPending} onClick={() => runForecast.mutate(undefined as never)}>Generate forecast</Button>
            </div>

            {!forecast ? (
              <Alert tone="info">Generate a baseline forecast from completed production history. This is a planning aid, not a commitment.</Alert>
            ) : (
              <>
                <div className="grid gap-3 sm:grid-cols-3">
                  <Metric label="Method" value={titleCase(forecast.method)} />
                  <Metric label="Historical periods" value={formatNumber(forecast.history.length, 0)} />
                  <Metric label="MAPE" value={forecast.mape_percent === null ? 'n/a' : `${formatNumber(forecast.mape_percent)}%`} />
                </div>
                <Card>
                  <CardHeader title="History vs forecast" description={forecast.baseline_note} />
                  <LineChart
                    labels={forecastLabels}
                    series={[
                      {
                        name: 'Actual then forecast',
                        color: '#0ea89a',
                        points: [...historyPoints, ...forecast.forecast.map((point) => point.quantity)],
                      },
                    ]}
                  />
                </Card>
              </>
            )}
          </div>
        ) : null}

        {tab === 'capacity' ? (
          <div className="p-4">
            <QueryState isLoading={capacity.isLoading} error={capacity.error} isEmpty={!capacity.data?.weeks.length} onRetry={() => void capacity.refetch()}>
              <div className="space-y-4">
                <Card>
                  <CardHeader title="Weekly capacity utilisation" description="Planned work order units compared with configured weekly capacity" />
                  <BarChart
                    data={(capacity.data?.weeks ?? []).map((week) => ({
                      label: week.week_start.slice(5),
                      value: week.planned_units,
                      tone: week.overloaded ? 'rose' : 'brand',
                      hint: `${week.utilization_percent}% utilised`,
                    }))}
                    valueFormatter={(value) => formatNumber(value, 0)}
                    height={180}
                  />
                </Card>
                <Card>
                  <CardHeader title="Week detail" />
                  <Table>
                    <thead>
                      <tr>
                        <Th>Week start</Th>
                        <Th align="right">Planned units</Th>
                        <Th align="right">Capacity</Th>
                        <Th align="right">Available</Th>
                        <Th>Utilisation</Th>
                        <Th align="right">Work orders</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {(capacity.data?.weeks ?? []).map((week) => (
                        <Tr key={week.week_start}>
                          <Td className="font-mono text-xs">{week.week_start}</Td>
                          <Td align="right">{formatNumber(week.planned_units)}</Td>
                          <Td align="right">{formatNumber(week.capacity_units)}</Td>
                          <Td align="right">{formatNumber(week.available_units)}</Td>
                          <Td className="w-40">
                            <div className="flex items-center gap-2">
                              <ProgressBar value={week.utilization_percent} tone={week.overloaded ? 'rose' : week.utilization_percent > 80 ? 'amber' : 'emerald'} />
                              <span className="w-12 text-right text-xs">{formatNumber(week.utilization_percent, 1)}%</span>
                            </div>
                          </Td>
                          <Td align="right">{week.work_order_count}</Td>
                        </Tr>
                      ))}
                    </tbody>
                  </Table>
                </Card>
              </div>
            </QueryState>
          </div>
        ) : null}

        {tab === 'shortages' ? (
          <div className="p-4">
            <QueryState isLoading={shortages.isLoading} error={shortages.error} isEmpty={!shortages.data?.length} onRetry={() => void shortages.refetch()}>
              <Table>
                <thead>
                  <tr>
                    <Th>Item</Th>
                    <Th align="right">Available</Th>
                    <Th align="right">Reorder point</Th>
                    <Th align="right">Deficit</Th>
                    <Th align="right">Lead time</Th>
                    <Th align="right">Value at risk</Th>
                    <Th>Severity</Th>
                  </tr>
                </thead>
                <tbody>
                  {(shortages.data ?? []).map((row) => (
                    <Tr key={row.itemId}>
                      <Td>
                        <p className="font-medium text-ink-900">{row.name}</p>
                        <p className="font-mono text-[11px] text-ink-400">{row.sku}</p>
                      </Td>
                      <Td align="right">{formatNumber(row.available)} {row.uom}</Td>
                      <Td align="right">{formatNumber(row.reorderPoint)}</Td>
                      <Td align="right" className="font-medium text-rose-700">{formatNumber(row.deficit)}</Td>
                      <Td align="right">{row.leadTimeDays}d</Td>
                      <Td align="right">{formatCurrency(row.valueAtRisk)}</Td>
                      <Td>
                        <Badge tone={row.leadTimeDays > 10 ? 'danger' : 'warning'}>
                          {row.leadTimeDays > 10 ? 'Long lead' : 'Reorder'}
                        </Badge>
                      </Td>
                    </Tr>
                  ))}
                </tbody>
              </Table>
            </QueryState>
          </div>
        ) : null}
      </Card>
    </div>
  );
}

function Metric({ label, value, tone = 'default' }: { label: string; value: string; tone?: 'default' | 'danger' | 'warning' }) {
  return (
    <div className="rounded-lg border border-ink-100 bg-white px-3 py-2.5">
      <p className="text-[10px] font-medium uppercase tracking-wide text-ink-400">{label}</p>
      <p className={`mt-1 text-lg font-semibold ${tone === 'danger' ? 'text-rose-700' : tone === 'warning' ? 'text-amber-700' : 'text-ink-950'}`}>{value}</p>
    </div>
  );
}
