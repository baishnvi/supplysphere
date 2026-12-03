'use client';

import { useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useAction, useDetail, useList, useReferenceData } from '@/lib/hooks';
import { formatDate, formatDateTime, formatNumber, titleCase } from '@/lib/format';
import type { Batch, Dispatch } from '@/lib/types';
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
  Td,
  Textarea,
  Th,
  Tr,
} from '@/components/ui';
import { Icon } from '@/components/icon';

interface DispatchLineDraft {
  batchId: string;
  quantity: string;
}

export default function DispatchPage() {
  const { user } = useAuth();
  const canShip = user?.role === 'WAREHOUSE_OPERATOR' || user?.role === 'PRODUCTION_PLANNER' || user?.role === 'ADMIN';
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [warehouseId, setWarehouseId] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerReference, setCustomerReference] = useState('');
  const [carrier, setCarrier] = useState('SupplySphere Sandbox Freight');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<DispatchLineDraft[]>([{ batchId: '', quantity: '' }]);

  const reference = useReferenceData();
  const params = useMemo(() => ({ page, pageSize: 15, q: search || undefined, status: status || undefined }), [page, search, status]);
  const list = useList<Dispatch>(['dispatches'], '/dispatches', params);
  const detail = useDetail<Dispatch>(['dispatch', detailId], detailId ? `/dispatches/${detailId}` : null);
  const released = useList<Batch>(['released-batches'], '/inventory/batches', { status: 'RELEASED', pageSize: 200 }, createOpen);

  const create = useAction(
    () => {
      if (!warehouseId) throw new Error('Select the dispatch warehouse');
      if (customerName.trim().length < 2) throw new Error('Enter the customer name');
      const payloadLines = lines
        .filter((line) => line.batchId && Number(line.quantity) > 0)
        .map((line) => {
          const batch = (released.data?.data ?? []).find((entry) => entry.id === line.batchId);
          if (!batch) throw new Error('A selected batch is no longer available');
          return { itemId: batch.itemId, batchId: line.batchId, quantity: Number(line.quantity) };
        });
      if (payloadLines.length === 0) throw new Error('Add at least one released batch');
      return api.post<Dispatch>('/dispatches', {
        warehouseId,
        customerName,
        customerReference: customerReference || null,
        carrier: carrier || null,
        notes: notes || null,
        lines: payloadLines,
        idempotencyKey: crypto.randomUUID(),
      });
    },
    {
      successMessage: 'Dispatch created',
      invalidate: [['list', 'dispatches'], ['dashboard']],
      onSuccess: (created) => {
        setCreateOpen(false);
        setWarehouseId('');
        setCustomerName('');
        setCustomerReference('');
        setNotes('');
        setLines([{ batchId: '', quantity: '' }]);
        setDetailId(created.id);
      },
    },
  );

  const action = useAction(
    ({ id, name }: { id: string; name: 'ready' | 'ship' | 'delivered' | 'cancel' }) =>
      api.post<Dispatch>(`/dispatches/${id}/${name}`),
    {
      successMessage: 'Dispatch updated',
      invalidate: [['list', 'dispatches'], ['detail', 'dispatch'], ['list', 'inventory-ledger'], ['list', 'quality-batches'], ['dashboard']],
    },
  );

  const current = detail.data;
  const availableBatches = released.data?.data ?? [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Dispatch"
        description="Only quality-released lots can ship. Marking ready validates stock, shipping posts the ledger and requests a sandbox carrier label."
        actions={canShip ? <Button icon="plus" onClick={() => setCreateOpen(true)}>New dispatch</Button> : null}
      />

      <Card>
        <div className="flex flex-wrap items-center gap-3 border-b border-ink-100 px-4 py-3">
          <div className="w-full max-w-xs">
            <SearchInput value={search} onChange={(value) => { setSearch(value); setPage(1); }} placeholder="Search dispatch or customer" />
          </div>
          <Select value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }} aria-label="Status" className="max-w-44">
            <option value="">All statuses</option>
            {['DRAFT', 'READY', 'SHIPPED', 'DELIVERED', 'CANCELLED'].map((value) => (
              <option key={value} value={value}>{titleCase(value)}</option>
            ))}
          </Select>
        </div>

        <QueryState isLoading={list.isLoading} error={list.error} isEmpty={!list.data?.data.length} onRetry={() => void list.refetch()}>
          <Table>
            <thead>
              <tr>
                <Th>Dispatch</Th>
                <Th>Customer</Th>
                <Th>Warehouse</Th>
                <Th>Status</Th>
                <Th align="right">Lines</Th>
                <Th>Carrier</Th>
                <Th>Tracking</Th>
                <Th>Shipped</Th>
                <Th />
              </tr>
            </thead>
            <tbody>
              {(list.data?.data ?? []).map((dispatch) => (
                <Tr key={dispatch.id}>
                  <Td className="font-medium text-ink-900">{dispatch.dispatchNumber}</Td>
                  <Td>
                    <p className="font-medium text-ink-900">{dispatch.customerName}</p>
                    <p className="text-[11px] text-ink-400">{dispatch.customerReference ?? ''}</p>
                  </Td>
                  <Td>{dispatch.warehouseName}</Td>
                  <Td><StatusBadge status={dispatch.status} /></Td>
                  <Td align="right">{dispatch.lineCount ?? 0}</Td>
                  <Td className="max-w-40 truncate">{dispatch.carrier ?? '—'}</Td>
                  <Td className="font-mono text-[11px]">{dispatch.trackingNumber ?? '—'}</Td>
                  <Td>{formatDate(dispatch.shippedAt)}</Td>
                  <Td align="right">
                    <Button size="sm" variant="secondary" onClick={() => setDetailId(dispatch.id)}>Open</Button>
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
        title="New dispatch"
        description="Pick released batch lots. Quantities are checked against the selected warehouse ledger."
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button loading={create.isPending} onClick={() => create.mutate(undefined as never)}>Create dispatch</Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Warehouse" htmlFor="d-wh" required>
              <Select id="d-wh" value={warehouseId} onChange={(event) => setWarehouseId(event.target.value)}>
                <option value="">Select warehouse…</option>
                {reference.warehouses.map((warehouse) => (
                  <option key={warehouse.id} value={warehouse.id}>{warehouse.name}</option>
                ))}
              </Select>
            </Field>
            <Field label="Carrier" htmlFor="d-carrier">
              <Input id="d-carrier" value={carrier} onChange={(event) => setCarrier(event.target.value)} />
            </Field>
            <Field label="Customer" htmlFor="d-customer" required>
              <Input id="d-customer" value={customerName} onChange={(event) => setCustomerName(event.target.value)} />
            </Field>
            <Field label="Customer reference" htmlFor="d-ref">
              <Input id="d-ref" value={customerReference} onChange={(event) => setCustomerReference(event.target.value)} />
            </Field>
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-ink-900">Released lots</h3>
              <Button size="sm" variant="secondary" icon="plus" onClick={() => setLines((current) => [...current, { batchId: '', quantity: '' }])}>
                Add lot
              </Button>
            </div>
            <div className="space-y-3">
              {lines.map((line, index) => (
                <div key={index} className="grid gap-3 rounded-lg border border-ink-100 bg-ink-50/40 p-3 sm:grid-cols-[2fr_1fr_auto]">
                  <Field label="Batch" htmlFor={`d-batch-${index}`}>
                    <Select
                      id={`d-batch-${index}`}
                      value={line.batchId}
                      onChange={(event) => {
                        const batch = availableBatches.find((entry) => entry.id === event.target.value);
                        setLines((current) =>
                          current.map((row, rowIndex) =>
                            rowIndex === index
                              ? { batchId: event.target.value, quantity: batch ? String(batch.quantityOnHand) : row.quantity }
                              : row,
                          ),
                        );
                      }}
                    >
                      <option value="">Select released batch…</option>
                      {availableBatches.map((batch) => (
                        <option key={batch.id} value={batch.id}>
                          {batch.batchNumber} · {batch.itemName} · {formatNumber(batch.quantityOnHand)} {batch.uom}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Quantity" htmlFor={`d-qty-${index}`}>
                    <Input
                      id={`d-qty-${index}`}
                      type="number"
                      step="0.01"
                      min={0}
                      value={line.quantity}
                      onChange={(event) =>
                        setLines((current) =>
                          current.map((row, rowIndex) => (rowIndex === index ? { ...row, quantity: event.target.value } : row)),
                        )
                      }
                    />
                  </Field>
                  <div className="flex items-end">
                    <Button size="sm" variant="ghost" aria-label="Remove lot" disabled={lines.length === 1} onClick={() => setLines((current) => current.filter((_, rowIndex) => rowIndex !== index))}>
                      <Icon name="close" size={14} />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
            {availableBatches.length === 0 ? (
              <Alert tone="warning">No released batches are available. Release a quality inspection first.</Alert>
            ) : null}
          </div>

          <Field label="Notes" htmlFor="d-notes">
            <Textarea id="d-notes" rows={2} value={notes} onChange={(event) => setNotes(event.target.value)} />
          </Field>
        </div>
      </Modal>

      <Modal
        open={Boolean(detailId)}
        onClose={() => setDetailId(null)}
        title={current ? current.dispatchNumber : 'Dispatch'}
        description={current ? `${current.customerName} · ${current.warehouseName}` : undefined}
        size="lg"
        footer={
          current ? (
            <div className="flex w-full flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-2">
                {current.status === 'DRAFT' ? (
                  <Button size="sm" loading={action.isPending} onClick={() => action.mutate({ id: current.id, name: 'ready' })}>Mark ready</Button>
                ) : null}
                {current.status === 'READY' ? (
                  <Button size="sm" loading={action.isPending} onClick={() => action.mutate({ id: current.id, name: 'ship' })}>Ship & get label</Button>
                ) : null}
                {current.status === 'SHIPPED' ? (
                  <Button size="sm" variant="success" loading={action.isPending} onClick={() => action.mutate({ id: current.id, name: 'delivered' })}>Mark delivered</Button>
                ) : null}
                {['DRAFT', 'READY'].includes(current.status) ? (
                  <Button size="sm" variant="danger" onClick={() => action.mutate({ id: current.id, name: 'cancel' })}>Cancel dispatch</Button>
                ) : null}
              </div>
              <Button size="sm" variant="secondary" onClick={() => setDetailId(null)}>Close</Button>
            </div>
          ) : null
        }
      >
        {detail.isLoading ? (
          <p className="py-8 text-center text-sm text-ink-500">Loading dispatch…</p>
        ) : detail.error ? (
          <Alert tone="danger">{(detail.error as Error).message}</Alert>
        ) : current ? (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Info label="Status" value={<StatusBadge status={current.status} />} />
              <Info label="Carrier" value={current.carrier ?? '—'} />
              <Info label="Tracking" value={<span className="font-mono text-xs">{current.trackingNumber ?? '—'}</span>} />
              <Info label="Customer ref" value={current.customerReference ?? '—'} />
              <Info label="Shipped" value={formatDateTime(current.shippedAt)} />
              <Info label="Delivered" value={formatDateTime(current.deliveredAt)} />
              <Info label="Work order" value={current.workOrderId ? 'Linked' : '—'} />
              <Info label="Created by" value={current.createdByName} />
            </div>
            {current.notes ? <Alert tone="info" title="Notes">{current.notes}</Alert> : null}
            <Table>
              <thead>
                <tr>
                  <Th>Item</Th>
                  <Th>Batch</Th>
                  <Th align="right">Quantity</Th>
                  <Th>Batch status</Th>
                </tr>
              </thead>
              <tbody>
                {(current.lines ?? []).map((line) => (
                  <Tr key={line.id}>
                    <Td>
                      <p className="font-medium text-ink-900">{line.itemName}</p>
                      <p className="font-mono text-[11px] text-ink-400">{line.sku}</p>
                    </Td>
                    <Td className="font-mono text-xs">{line.batchNumber}</Td>
                    <Td align="right">{formatNumber(line.quantity)} {line.uom}</Td>
                    <Td><StatusBadge status={line.batchStatus as string} /></Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
            {current.status === 'DRAFT' ? (
              <Alert tone="info">Marking ready validates stock and lot status. Shipping consumes the ledger and requests a carrier label from the mock shipping integration.</Alert>
            ) : null}
            {current.trackingNumber ? (
              <div className="flex items-center gap-2 rounded-lg border border-dashed border-ink-200 p-3">
                <Icon name="truck" size={18} className="text-brand-600" />
                <div className="text-xs text-ink-600">
                  <p className="font-medium text-ink-800">Carrier label issued</p>
                  <p className="font-mono">{current.trackingNumber}</p>
                </div>
                <Badge tone="success" dot>sandbox</Badge>
              </div>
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
