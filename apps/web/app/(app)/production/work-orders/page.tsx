'use client';

import { useEffect, useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useAction, useBoms, useDetail, useList, useReferenceData } from '@/lib/hooks';
import { formatDate, formatDateTime, formatNumber } from '@/lib/format';
import type { WorkOrderDetail, WorkOrderSummary } from '@/lib/types';
import {
  Alert,
  Badge,
  Button,
  Card,
  Field,
  Input,
  Modal,
  PageHeader,
  Pagination,
  QueryState,
  SearchInput,
  Select,
  StatusBadge,
  Table,
  Tabs,
  Td,
  Textarea,
  Th,
  Tr,
} from '@/components/ui';

const woSchema = z.object({
  itemId: z.string().uuid('Choose a finished good'),
  bomId: z.string().optional(),
  plantId: z.string().uuid('Choose a plant'),
  warehouseId: z.string().uuid('Choose a warehouse'),
  plannedQty: z.coerce.number().positive('Planned quantity must be positive'),
  scheduledStart: z.string().optional(),
  scheduledEnd: z.string().optional(),
});

type WoForm = z.infer<typeof woSchema>;

const EMPTY: WoForm = {
  itemId: '',
  bomId: '',
  plantId: '',
  warehouseId: '',
  plannedQty: 1,
  scheduledStart: '',
  scheduledEnd: '',
};

interface Requirements {
  workOrderId: string;
  status: string;
  requirements: Array<{
    itemId: string;
    sku: string;
    itemName: string;
    uom: string;
    requiredQty: number;
    available: number;
    shortage: number;
    canFulfil: boolean;
  }>;
}

type DetailTab = 'materials' | 'issues' | 'events' | 'batches';

export default function WorkOrdersPage() {
  const { user } = useAuth();
  const isPlanner = user?.role === 'PRODUCTION_PLANNER' || user?.role === 'ADMIN';
  const canIssue = isPlanner || user?.role === 'WAREHOUSE_OPERATOR';
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<DetailTab>('materials');
  const [requirements, setRequirements] = useState<Requirements | null>(null);
  const [reason, setReason] = useState('');
  const [reasonAction, setReasonAction] = useState<'hold' | 'cancel' | null>(null);
  const [completeOpen, setCompleteOpen] = useState(false);
  const [producedQty, setProducedQty] = useState('');

  const reference = useReferenceData();
  const boms = useBoms(createOpen);
  const params = useMemo(() => ({ page, pageSize: 15, q: search || undefined, status: status || undefined }), [page, search, status]);
  const list = useList<WorkOrderSummary>(['work-orders'], '/work-orders', params);
  const detail = useDetail<WorkOrderDetail>(['work-order', detailId], detailId ? `/work-orders/${detailId}` : null);

  const form = useForm<z.input<typeof woSchema>, unknown, z.output<typeof woSchema>>({
    resolver: zodResolver(woSchema),
    defaultValues: EMPTY,
  });
  const selectedPlant = form.watch('plantId');
  const selectedItem = form.watch('itemId');
  const plantWarehouses = reference.warehouses.filter((warehouse) => !selectedPlant || warehouse.plantId === selectedPlant);
  const activeBoms = (boms.data ?? []).filter((bom) => bom.status === 'ACTIVE' && (!selectedItem || bom.itemId === selectedItem));
  const finishedGoods = reference.items.filter((item) => item.itemType === 'FINISHED_GOOD' && item.status === 'ACTIVE');

  useEffect(() => {
    if (detail.data?.status === 'COMPLETED') setDetailTab('batches');
  }, [detail.data?.status]);

  const create = useAction(
    (values: WoForm) =>
      api.post<WorkOrderDetail>('/work-orders', {
        ...values,
        bomId: values.bomId || null,
        scheduledStart: values.scheduledStart || null,
        scheduledEnd: values.scheduledEnd || null,
      }),
    {
      successMessage: 'Work order created as draft',
      invalidate: [['list', 'work-orders'], ['dashboard']],
      onSuccess: (created) => {
        setCreateOpen(false);
        form.reset(EMPTY);
        setDetailId(created.id);
      },
    },
  );

  const action = useAction(
    ({ id, name, body }: { id: string; name: string; body?: unknown }) =>
      api.post<WorkOrderDetail>(`/work-orders/${id}/${name}`, body),
    {
      successMessage: 'Work order updated',
      invalidate: [['list', 'work-orders'], ['detail', 'work-order'], ['list', 'inventory'], ['list', 'inventory-ledger'], ['dashboard']],
      onSuccess: () => {
        setReason('');
        setReasonAction(null);
        setCompleteOpen(false);
        setRequirements(null);
      },
    },
  );

  const requirementAction = useAction(
    (id: string) => api.get<Requirements>(`/work-orders/${id}/requirements`),
    { successMessage: 'Material requirements calculated', onSuccess: (result) => setRequirements(result) },
  );

  function openDetail(id: string) {
    setDetailId(id);
    setDetailTab('materials');
    setRequirements(null);
  }

  const current = detail.data;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Work orders"
        description="Release reserves components with per-item advisory locks, so competing orders can never over-allocate the same stock. Issue writes the ledger; completion creates a quality-held lot."
        actions={isPlanner ? <Button icon="plus" onClick={() => { form.reset(EMPTY); setCreateOpen(true); }}>New work order</Button> : null}
      />

      <Card>
        <div className="flex flex-wrap items-center gap-3 border-b border-ink-100 px-4 py-3">
          <div className="w-full max-w-xs">
            <SearchInput value={search} onChange={(value) => { setSearch(value); setPage(1); }} placeholder="Search order or item" />
          </div>
          <Select value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }} aria-label="Status" className="max-w-44">
            <option value="">All statuses</option>
            {['DRAFT', 'RELEASED', 'IN_PROGRESS', 'ON_HOLD', 'COMPLETED', 'CANCELLED'].map((value) => (
              <option key={value} value={value}>{value.replaceAll('_', ' ')}</option>
            ))}
          </Select>
          <p className="ml-auto text-xs text-ink-500">{formatNumber(Number(list.data?.meta?.total ?? 0), 0)} work orders</p>
        </div>

        <QueryState isLoading={list.isLoading} error={list.error} isEmpty={!list.data?.data.length} onRetry={() => void list.refetch()}>
          <Table>
            <thead>
              <tr>
                <Th>Work order</Th>
                <Th>Finished good</Th>
                <Th>Status</Th>
                <Th align="right">Planned</Th>
                <Th align="right">Produced</Th>
                <Th>Warehouse</Th>
                <Th>Scheduled</Th>
                <Th>Created by</Th>
                <Th />
              </tr>
            </thead>
            <tbody>
              {(list.data?.data ?? []).map((wo) => (
                <Tr key={wo.id}>
                  <Td className="font-medium text-ink-900">{wo.woNumber}</Td>
                  <Td>
                    <p className="font-medium text-ink-900">{wo.itemName}</p>
                    <p className="font-mono text-[11px] text-ink-400">{wo.sku}</p>
                  </Td>
                  <Td><StatusBadge status={wo.status} /></Td>
                  <Td align="right">{formatNumber(wo.plannedQty)} {wo.uom}</Td>
                  <Td align="right">{formatNumber(wo.producedQty)}</Td>
                  <Td>{wo.warehouseName}</Td>
                  <Td>{formatDate(wo.scheduledStart)}</Td>
                  <Td className="text-xs">{wo.createdByName}</Td>
                  <Td align="right">
                    <Button size="sm" variant="secondary" onClick={() => openDetail(wo.id)}>Open</Button>
                  </Td>
                </Tr>
              ))}
            </tbody>
          </Table>
          <Pagination meta={list.data?.meta} onPage={setPage} />
        </QueryState>
      </Card>

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="New work order"
        description="The active BOM for the finished good is used automatically when no specific version is selected."
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button loading={create.isPending} onClick={form.handleSubmit((values) => create.mutate(values))}>Create work order</Button>
          </>
        }
      >
        <form className="grid gap-4 sm:grid-cols-2" onSubmit={form.handleSubmit((values) => create.mutate(values))}>
          <Field label="Finished good" htmlFor="wo-item" required error={form.formState.errors.itemId?.message} className="sm:col-span-2">
            <Select id="wo-item" {...form.register('itemId')}>
              <option value="">Select finished good…</option>
              {finishedGoods.map((item) => (
                <option key={item.id} value={item.id}>{item.sku} · {item.name}</option>
              ))}
            </Select>
          </Field>
          <Field label="BOM version" htmlFor="wo-bom" hint={activeBoms.length ? undefined : 'No active BOM found for this item'}>
            <Select id="wo-bom" {...form.register('bomId')}>
              <option value="">Use active BOM</option>
              {activeBoms.map((bom) => (
                <option key={bom.id} value={bom.id}>v{bom.version} · {bom.outputQty} {bom.outputUom} output</option>
              ))}
            </Select>
          </Field>
          <Field label="Planned quantity" htmlFor="wo-qty" required error={form.formState.errors.plannedQty?.message}>
            <Input id="wo-qty" type="number" step="0.01" min={0} {...form.register('plannedQty')} />
          </Field>
          <Field label="Plant" htmlFor="wo-plant" required error={form.formState.errors.plantId?.message}>
            <Select id="wo-plant" {...form.register('plantId')} onChange={(event) => { form.setValue('plantId', event.target.value); form.setValue('warehouseId', ''); }}>
              <option value="">Select plant…</option>
              {reference.plants.map((plant) => (
                <option key={plant.id} value={plant.id}>{plant.name}</option>
              ))}
            </Select>
          </Field>
          <Field label="Component warehouse" htmlFor="wo-wh" required error={form.formState.errors.warehouseId?.message}>
            <Select id="wo-wh" {...form.register('warehouseId')}>
              <option value="">Select warehouse…</option>
              {plantWarehouses.map((warehouse) => (
                <option key={warehouse.id} value={warehouse.id}>{warehouse.name}</option>
              ))}
            </Select>
          </Field>
          <Field label="Scheduled start" htmlFor="wo-start">
            <Input id="wo-start" type="date" {...form.register('scheduledStart')} />
          </Field>
          <Field label="Scheduled end" htmlFor="wo-end">
            <Input id="wo-end" type="date" {...form.register('scheduledEnd')} />
          </Field>
        </form>
      </Modal>

      <Modal
        open={Boolean(detailId)}
        onClose={() => setDetailId(null)}
        title={current ? `${current.woNumber} · ${current.itemName}` : 'Work order'}
        description={current ? `${current.plantName} · ${current.warehouseName} · planned ${formatNumber(current.plannedQty)} ${current.uom}` : undefined}
        size="xl"
        footer={
          current ? (
            <div className="flex w-full flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-2">
                {current.status === 'DRAFT' && isPlanner ? (
                  <Button size="sm" loading={action.isPending} onClick={() => action.mutate({ id: current.id, name: 'release' })}>Release & reserve</Button>
                ) : null}
                {current.status === 'RELEASED' && canIssue ? (
                  <Button size="sm" loading={action.isPending} onClick={() => action.mutate({ id: current.id, name: 'issue-materials' })}>Issue materials</Button>
                ) : null}
                {current.status === 'RELEASED' && isPlanner ? (
                  <Button size="sm" variant="secondary" loading={action.isPending} onClick={() => action.mutate({ id: current.id, name: 'start' })}>Start production</Button>
                ) : null}
                {current.status === 'IN_PROGRESS' && isPlanner ? (
                  <Button size="sm" variant="success" onClick={() => { setProducedQty(String(current.plannedQty)); setCompleteOpen(true); }}>Complete</Button>
                ) : null}
                {['RELEASED', 'IN_PROGRESS'].includes(current.status) ? (
                  <Button size="sm" variant="secondary" onClick={() => { setReasonAction('hold'); setReason(''); }}>Hold</Button>
                ) : null}
                {current.status === 'ON_HOLD' && isPlanner ? (
                  <Button size="sm" variant="secondary" loading={action.isPending} onClick={() => action.mutate({ id: current.id, name: 'resume' })}>Resume</Button>
                ) : null}
                {['DRAFT', 'RELEASED', 'ON_HOLD'].includes(current.status) && isPlanner ? (
                  <Button size="sm" variant="danger" onClick={() => { setReasonAction('cancel'); setReason(''); }}>Cancel</Button>
                ) : null}
              </div>
              <Button size="sm" variant="secondary" onClick={() => setDetailId(null)}>Close</Button>
            </div>
          ) : null
        }
      >
        {detail.isLoading ? (
          <p className="py-8 text-center text-sm text-ink-500">Loading work order…</p>
        ) : detail.error ? (
          <Alert tone="danger">{(detail.error as Error).message}</Alert>
        ) : current ? (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Info label="Status" value={<StatusBadge status={current.status} />} />
              <Info label="BOM" value={current.bomVersion ? `v${current.bomVersion}` : '—'} />
              <Info label="Started" value={formatDate(current.startedAt)} />
              <Info label="Completed" value={formatDate(current.completedAt)} />
            </div>

            {current.holdReason ? <Alert tone="warning" title={current.status === 'ON_HOLD' ? 'On hold' : 'Hold history'}>{current.holdReason}</Alert> : null}

            {reasonAction ? (
              <div className="rounded-lg border border-ink-200 bg-ink-50 p-3">
                <Field label={reasonAction === 'hold' ? 'Hold reason' : 'Cancellation reason'} htmlFor="wo-reason" required>
                  <Textarea id="wo-reason" rows={2} value={reason} onChange={(event) => setReason(event.target.value)} />
                </Field>
                <div className="mt-2 flex justify-end gap-2">
                  <Button size="sm" variant="secondary" onClick={() => setReasonAction(null)}>Back</Button>
                  <Button
                    size="sm"
                    variant={reasonAction === 'cancel' ? 'danger' : 'primary'}
                    disabled={reason.trim().length < 3}
                    loading={action.isPending}
                    onClick={() => action.mutate({ id: current.id, name: reasonAction, body: { reason } })}
                  >
                    Confirm {reasonAction}
                  </Button>
                </div>
              </div>
            ) : null}

            {completeOpen ? (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3">
                <Field label="Produced quantity" htmlFor="wo-produced" required hint="The finished lot always starts on quality hold when the item requires inspection.">
                  <Input id="wo-produced" type="number" step="0.01" min={0} value={producedQty} onChange={(event) => setProducedQty(event.target.value)} />
                </Field>
                <div className="mt-2 flex justify-end gap-2">
                  <Button size="sm" variant="secondary" onClick={() => setCompleteOpen(false)}>Cancel</Button>
                  <Button
                    size="sm"
                    variant="success"
                    loading={action.isPending}
                    disabled={!producedQty || Number(producedQty) <= 0}
                    onClick={() => action.mutate({ id: current.id, name: 'complete', body: { producedQty: Number(producedQty) } })}
                  >
                    Complete work order
                  </Button>
                </div>
              </div>
            ) : null}

            <div className="flex items-center justify-between">
              <Tabs
                value={detailTab}
                onChange={setDetailTab}
                tabs={[
                  { value: 'materials', label: 'Reservations', count: current.reservations?.length ?? 0 },
                  { value: 'issues', label: 'Issued', count: current.issues?.length ?? 0 },
                  { value: 'events', label: 'Timeline', count: current.events?.length ?? 0 },
                  { value: 'batches', label: 'Output lots', count: current.productionBatches?.length ?? 0 },
                ]}
              />
              {current.status === 'DRAFT' ? (
                <Button size="sm" variant="secondary" loading={requirementAction.isPending} onClick={() => requirementAction.mutate(current.id)}>
                  Check requirements
                </Button>
              ) : null}
            </div>

            {requirements ? (
              <div className="rounded-lg border border-ink-100">
                <Table>
                  <thead>
                    <tr>
                      <Th>Component</Th>
                      <Th align="right">Required</Th>
                      <Th align="right">Available</Th>
                      <Th align="right">Shortage</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {requirements.requirements.map((row) => (
                      <Tr key={row.itemId}>
                        <Td>
                          <p className="font-medium text-ink-900">{row.itemName}</p>
                          <p className="font-mono text-[11px] text-ink-400">{row.sku}</p>
                        </Td>
                        <Td align="right">{formatNumber(row.requiredQty)} {row.uom}</Td>
                        <Td align="right">{formatNumber(row.available)}</Td>
                        <Td align="right" className={row.shortage > 0 ? 'font-medium text-rose-700' : 'text-emerald-700'}>
                          {row.shortage > 0 ? `${formatNumber(row.shortage)} short` : 'Ready'}
                        </Td>
                      </Tr>
                    ))}
                  </tbody>
                </Table>
              </div>
            ) : null}

            {detailTab === 'materials' ? (
              current.reservations.length === 0 ? (
                <Alert tone="info">No reservations yet. Releasing the work order locks and reserves each component.</Alert>
              ) : (
                <Table>
                  <thead>
                    <tr>
                      <Th>Component</Th>
                      <Th align="right">Reserved</Th>
                      <Th align="right">On hand</Th>
                      <Th>Status</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {current.reservations.map((row) => (
                      <Tr key={row.id}>
                        <Td>
                          <p className="font-medium text-ink-900">{row.itemName}</p>
                          <p className="font-mono text-[11px] text-ink-400">{row.sku}</p>
                        </Td>
                        <Td align="right">{formatNumber(row.quantity)} {row.uom}</Td>
                        <Td align="right">{formatNumber(row.onHand)}</Td>
                        <Td><StatusBadge status={row.status} /></Td>
                      </Tr>
                    ))}
                  </tbody>
                </Table>
              )
            ) : null}

            {detailTab === 'issues' ? (
              current.issues.length === 0 ? (
                <Alert tone="info">No materials issued yet. Issuing consumes stock and links the exact lots used.</Alert>
              ) : (
                <Table>
                  <thead>
                    <tr>
                      <Th>Component</Th>
                      <Th>Batch</Th>
                      <Th align="right">Issued</Th>
                      <Th>When</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {current.issues.map((row) => (
                      <Tr key={row.id}>
                        <Td>
                          <p className="font-medium text-ink-900">{row.itemName}</p>
                          <p className="font-mono text-[11px] text-ink-400">{row.sku}</p>
                        </Td>
                        <Td className="font-mono text-xs">{row.batchNumber ?? '—'}</Td>
                        <Td align="right">{formatNumber(row.quantity)} {row.uom}</Td>
                        <Td className="text-xs">{formatDateTime(row.createdAt)}</Td>
                      </Tr>
                    ))}
                  </tbody>
                </Table>
              )
            ) : null}

            {detailTab === 'events' ? (
              <ol className="relative ml-3 space-y-3 border-l border-ink-200 pl-4">
                {current.events.map((event) => (
                  <li key={event.id} className="relative">
                    <span className="absolute -left-[1.42rem] top-1 h-2.5 w-2.5 rounded-full border-2 border-white bg-brand-500" />
                    <p className="text-sm font-medium text-ink-900">{event.status.replaceAll('_', ' ')}</p>
                    <p className="text-xs text-ink-500">{event.note ?? '—'}</p>
                    <p className="text-[11px] text-ink-400">{event.actorName ?? 'System'} · {formatDateTime(event.createdAt)}</p>
                  </li>
                ))}
              </ol>
            ) : null}

            {detailTab === 'batches' ? (
              current.productionBatches.length === 0 ? (
                <Alert tone="info">No output lots yet. Completing the work order creates the finished batch.</Alert>
              ) : (
                <div className="space-y-3">
                  {current.productionBatches.map((batch) => (
                    <div key={batch.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-ink-100 px-3 py-2.5">
                      <div>
                        <p className="font-mono text-sm font-medium text-ink-900">{batch.batchNumber}</p>
                        <p className="text-xs text-ink-500">{formatNumber(batch.qtyProduced)} units · {formatDate(batch.productionDate)}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        <Badge tone={batch.status === 'QUALITY_HOLD' ? 'warning' : 'success'}>{batch.status.replaceAll('_', ' ')}</Badge>
                        <a href={`/inventory/traceability/${batch.batchId}`} className="text-xs font-medium text-brand-700 hover:underline">Trace</a>
                      </div>
                    </div>
                  ))}
                  {current.inspections.length > 0 ? (
                    <div>
                      <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-ink-400">Inspections</p>
                      <ul className="space-y-1.5">
                        {current.inspections.map((inspection) => (
                          <li key={inspection.id} className="flex items-center justify-between gap-2 text-sm">
                            <span className="font-mono text-xs">{inspection.inspectionNumber}</span>
                            <StatusBadge status={inspection.status} />
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </div>
              )
            ) : null}
          </div>
        ) : null}
      </Modal>
    </div>
  );
}

function Info({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-ink-100 px-3 py-2">
      <p className="text-[10px] font-medium uppercase tracking-wide text-ink-400">{label}</p>
      <div className="mt-0.5 text-sm text-ink-800">{value}</div>
    </div>
  );
}
