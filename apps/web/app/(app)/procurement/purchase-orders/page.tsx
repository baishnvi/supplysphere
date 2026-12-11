'use client';

import { useMemo, useState } from 'react';
import { useFieldArray, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useAction, useDetail, useList, useReferenceData } from '@/lib/hooks';
import { formatCurrency, formatDate, formatNumber } from '@/lib/format';
import type { PurchaseOrder } from '@/lib/types';
import {
  Alert,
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

const lineSchema = z.object({
  itemId: z.string().uuid('Choose an item'),
  orderedQty: z.coerce.number().positive('Quantity must be greater than zero'),
  uom: z.string().min(1, 'Unit is required'),
  unitPrice: z.coerce.number().min(0, 'Price cannot be negative'),
});

const poSchema = z.object({
  supplierId: z.string().uuid('Choose a supplier'),
  plantId: z.string().uuid().optional().or(z.literal('')),
  warehouseId: z.string().uuid().optional().or(z.literal('')),
  currency: z.string().length(3, 'Use a 3-letter currency code'),
  expectedDate: z.string().optional(),
  notes: z.string().max(1000).optional(),
  idempotencyKey: z.string().max(100).optional(),
  lines: z.array(lineSchema).min(1, 'Add at least one line'),
});

type PoForm = z.infer<typeof poSchema>;

const STATUSES = ['DRAFT', 'SUBMITTED', 'APPROVED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CANCELLED'];

export default function PurchaseOrdersPage() {
  const { user } = useAuth();
  const isSupplier = user?.role === 'SUPPLIER';
  const isProcurement = user?.role === 'PROCUREMENT_OFFICER' || user?.role === 'ADMIN';
  const canApprove = user?.role === 'FINANCE_OFFICER' || user?.role === 'PROCUREMENT_OFFICER' || user?.role === 'ADMIN';
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');

  const reference = useReferenceData();
  const params = useMemo(
    () => ({ page, pageSize: 15, q: search || undefined, status: status || undefined }),
    [page, search, status],
  );
  const list = useList<PurchaseOrder>(['purchase-orders'], '/purchase-orders', params);
  const detail = useDetail<PurchaseOrder>(['purchase-order', detailId], detailId ? `/purchase-orders/${detailId}` : null);

  const form = useForm<z.input<typeof poSchema>, unknown, z.output<typeof poSchema>>({
    resolver: zodResolver(poSchema),
    defaultValues: {
      supplierId: '',
      plantId: '',
      warehouseId: '',
      currency: 'USD',
      expectedDate: '',
      notes: '',
      lines: [{ itemId: '', orderedQty: 1, uom: 'PCS', unitPrice: 0 }],
    },
  });
  const lines = useFieldArray({ control: form.control, name: 'lines' });

  const create = useAction(
    (values: PoForm) =>
      api.post<PurchaseOrder>('/purchase-orders', {
        ...values,
        plantId: values.plantId || null,
        warehouseId: values.warehouseId || null,
        expectedDate: values.expectedDate || null,
        idempotencyKey: values.idempotencyKey || crypto.randomUUID(),
      }),
    {
      successMessage: 'Purchase order created',
      invalidate: [['list', 'purchase-orders'], ['dashboard']],
      onSuccess: (created) => {
        setCreateOpen(false);
        form.reset();
        setDetailId(created.id);
      },
    },
  );

  const action = useAction(
    ({ id, name, body }: { id: string; name: string; body?: unknown }) =>
      api.post<PurchaseOrder>(`/purchase-orders/${id}/${name}`, body),
    {
      successMessage: 'Purchase order updated',
      invalidate: [['list', 'purchase-orders'], ['detail', 'purchase-order'], ['dashboard']],
      onSuccess: () => {
        setCancelOpen(false);
        setCancelReason('');
      },
    },
  );

  const total = form.watch('lines').reduce((sum, line) => {
    const qty = Number(line.orderedQty);
    const price = Number(line.unitPrice);
    return sum + (Number.isFinite(qty) && Number.isFinite(price) ? qty * price : 0);
  }, 0);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Purchase orders"
        description={
          isSupplier
            ? 'Orders the manufacturer has placed with you. Acknowledge approved orders to confirm capacity.'
            : 'Raise, submit and approve purchase orders with idempotent creation and separation of duties.'
        }
        actions={
          isProcurement ? (
            <Button icon="plus" onClick={() => setCreateOpen(true)}>
              New purchase order
            </Button>
          ) : null
        }
      />

      <Card>
        <div className="flex flex-wrap items-center gap-3 border-b border-ink-100 px-4 py-3">
          <div className="w-full max-w-xs">
            <SearchInput
              value={search}
              onChange={(value) => {
                setSearch(value);
                setPage(1);
              }}
              placeholder="Search order or supplier"
            />
          </div>
          <Select
            value={status}
            onChange={(event) => {
              setStatus(event.target.value);
              setPage(1);
            }}
            aria-label="Filter by status"
            className="max-w-48"
          >
            <option value="">All statuses</option>
            {STATUSES.map((value) => (
              <option key={value} value={value}>
                {value.replaceAll('_', ' ')}
              </option>
            ))}
          </Select>
          <p className="ml-auto text-xs text-ink-500">{formatNumber(Number(list.data?.meta?.total ?? 0), 0)} orders</p>
        </div>

        <QueryState
          isLoading={list.isLoading}
          error={list.error}
          isEmpty={!list.data?.data.length}
          empty={<p className="px-4 py-12 text-center text-sm text-ink-500">No purchase orders match this filter.</p>}
          onRetry={() => void list.refetch()}
        >
          <Table>
            <thead>
              <tr>
                <Th>Order</Th>
                <Th>Supplier</Th>
                <Th>Status</Th>
                <Th align="right">Lines</Th>
                <Th align="right">Total</Th>
                <Th>Expected</Th>
                <Th>Created by</Th>
                <Th />
              </tr>
            </thead>
            <tbody>
              {(list.data?.data ?? []).map((po) => (
                <Tr key={po.id}>
                  <Td className="font-medium text-ink-900">
                    {po.poNumber}
                    {po.acknowledgedAt ? <span className="ml-2 text-[10px] text-emerald-600">acknowledged</span> : null}
                  </Td>
                  <Td className="max-w-44 truncate">{po.supplierName}</Td>
                  <Td>
                    <StatusBadge status={po.status} />
                  </Td>
                  <Td align="right">{po.lineCount ?? 0}</Td>
                  <Td align="right" className="font-medium">
                    {formatCurrency(po.totalAmount, po.currency)}
                  </Td>
                  <Td>{formatDate(po.expectedDate)}</Td>
                  <Td>{po.createdByName}</Td>
                  <Td align="right">
                    <Button size="sm" variant="secondary" onClick={() => setDetailId(po.id)}>
                      Open
                    </Button>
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
        title="New purchase order"
        description="Line totals are recalculated server-side. Submitting locks the order for approval."
        size="xl"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button loading={create.isPending} onClick={form.handleSubmit((values) => create.mutate(values))}>
              Create order
            </Button>
          </>
        }
      >
        <form className="space-y-5" onSubmit={form.handleSubmit((values) => create.mutate(values))}>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Supplier" htmlFor="supplierId" required error={form.formState.errors.supplierId?.message}>
              <Select id="supplierId" {...form.register('supplierId')}>
                <option value="">Select supplier…</option>
                {reference.suppliers.filter((s) => s.status === 'ACTIVE').map((supplier) => (
                  <option key={supplier.id} value={supplier.id}>
                    {supplier.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Plant" htmlFor="plantId">
              <Select id="plantId" {...form.register('plantId')}>
                <option value="">Use my plant</option>
                {reference.plants.map((plant) => (
                  <option key={plant.id} value={plant.id}>{plant.name}</option>
                ))}
              </Select>
            </Field>
            <Field label="Deliver to" htmlFor="warehouseId">
              <Select id="warehouseId" {...form.register('warehouseId')}>
                <option value="">No specific warehouse</option>
                {reference.warehouses.map((warehouse) => (
                  <option key={warehouse.id} value={warehouse.id}>{warehouse.name}</option>
                ))}
              </Select>
            </Field>
            <Field label="Currency" htmlFor="currency" required error={form.formState.errors.currency?.message}>
              <Input id="currency" maxLength={3} {...form.register('currency')} />
            </Field>
            <Field label="Expected date" htmlFor="expectedDate">
              <Input id="expectedDate" type="date" {...form.register('expectedDate')} />
            </Field>
            <Field label="Notes" htmlFor="notes">
              <Input id="notes" {...form.register('notes')} />
            </Field>
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-ink-900">Order lines</h3>
              <Button
                size="sm"
                variant="secondary"
                icon="plus"
                onClick={() => lines.append({ itemId: '', orderedQty: 1, uom: 'PCS', unitPrice: 0 })}
              >
                Add line
              </Button>
            </div>
            {form.formState.errors.lines?.message ? (
              <p className="mb-2 text-xs text-rose-600" role="alert">{form.formState.errors.lines.message}</p>
            ) : null}
            <div className="space-y-3">
              {lines.fields.map((field, index) => {
                const item = reference.items.find((entry) => entry.id === form.watch(`lines.${index}.itemId`));
                return (
                  <div key={field.id} className="grid gap-3 rounded-lg border border-ink-100 bg-ink-50/40 p-3 sm:grid-cols-[2fr_1fr_1fr_1fr_auto]">
                    <Field label="Item" htmlFor={`item-${index}`} error={form.formState.errors.lines?.[index]?.itemId?.message}>
                      <Select
                        id={`item-${index}`}
                        {...form.register(`lines.${index}.itemId`)}
                        onChange={(event) => {
                          form.register(`lines.${index}.itemId`).onChange(event);
                          const chosen = reference.items.find((entry) => entry.id === event.target.value);
                          if (chosen) form.setValue(`lines.${index}.uom`, chosen.uom);
                        }}
                      >
                        <option value="">Select item…</option>
                        {reference.items.filter((entry) => entry.status === 'ACTIVE').map((entry) => (
                          <option key={entry.id} value={entry.id}>
                            {entry.sku} · {entry.name}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <Field label="Quantity" htmlFor={`qty-${index}`} error={form.formState.errors.lines?.[index]?.orderedQty?.message}>
                      <Input id={`qty-${index}`} type="number" step="0.01" min={0} {...form.register(`lines.${index}.orderedQty`)} />
                    </Field>
                    <Field label="UOM" htmlFor={`uom-${index}`} error={form.formState.errors.lines?.[index]?.uom?.message}>
                      <Input id={`uom-${index}`} {...form.register(`lines.${index}.uom`)} />
                    </Field>
                    <Field label="Unit price" htmlFor={`price-${index}`} error={form.formState.errors.lines?.[index]?.unitPrice?.message}>
                      <Input id={`price-${index}`} type="number" step="0.01" min={0} {...form.register(`lines.${index}.unitPrice`)} />
                    </Field>
                    <div className="flex items-end justify-between gap-2">
                      <div className="text-right">
                        <p className="text-[10px] uppercase tracking-wide text-ink-400">Line</p>
                        <p className="text-sm font-medium text-ink-800">
                          {formatCurrency(Number(form.watch(`lines.${index}.orderedQty`)) * Number(form.watch(`lines.${index}.unitPrice`)))}
                        </p>
                        {item ? <p className="text-[10px] text-ink-400">{item.uom}</p> : null}
                      </div>
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={`Remove line ${index + 1}`}
                        disabled={lines.fields.length === 1}
                        onClick={() => lines.remove(index)}
                      >
                        <Icon name="close" size={14} />
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="flex items-center justify-between rounded-lg bg-brand-50 px-4 py-3">
            <span className="text-sm font-medium text-brand-900">Order total</span>
            <span className="text-lg font-semibold text-brand-900">{formatCurrency(total, form.watch('currency'))}</span>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(detailId)}
        onClose={() => setDetailId(null)}
        title={detail.data ? detail.data.poNumber : 'Purchase order'}
        description={detail.data ? `${detail.data.supplierName} · created by ${detail.data.createdByName}` : 'Loading order…'}
        size="xl"
        footer={
          detail.data ? (
            <div className="flex w-full flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-2">
                {detail.data.status === 'DRAFT' && isProcurement ? (
                  <Button
                    size="sm"
                    loading={action.isPending}
                    onClick={() => action.mutate({ id: detail.data!.id, name: 'submit' })}
                  >
                    Submit for approval
                  </Button>
                ) : null}
                {detail.data.status === 'SUBMITTED' && canApprove ? (
                  <Button
                    size="sm"
                    loading={action.isPending}
                    onClick={() => action.mutate({ id: detail.data!.id, name: 'approve', body: {} })}
                  >
                    Approve order
                  </Button>
                ) : null}
                {detail.data.status === 'APPROVED' && isSupplier && !detail.data.acknowledgedAt ? (
                  <Button
                    size="sm"
                    loading={action.isPending}
                    onClick={() => action.mutate({ id: detail.data!.id, name: 'acknowledge' })}
                  >
                    Acknowledge order
                  </Button>
                ) : null}
                {['DRAFT', 'SUBMITTED', 'APPROVED'].includes(detail.data.status) && (isProcurement || user?.role === 'FINANCE_OFFICER') ? (
                  <Button size="sm" variant="danger" onClick={() => setCancelOpen(true)}>
                    Cancel order
                  </Button>
                ) : null}
              </div>
              <Button size="sm" variant="secondary" onClick={() => setDetailId(null)}>
                Close
              </Button>
            </div>
          ) : null
        }
      >
        {detail.isLoading ? (
          <p className="py-8 text-center text-sm text-ink-500">Loading order…</p>
        ) : detail.error ? (
          <Alert tone="danger">{(detail.error as Error).message}</Alert>
        ) : detail.data ? (
          <div className="space-y-5">
            <div className="grid gap-3 sm:grid-cols-4">
              <Info label="Status" value={<StatusBadge status={detail.data.status} />} />
              <Info label="Total" value={formatCurrency(detail.data.totalAmount, detail.data.currency)} />
              <Info label="Expected" value={formatDate(detail.data.expectedDate)} />
              <Info label="Approved by" value={detail.data.approvedByName ?? '—'} />
              <Info label="Created" value={formatDate(detail.data.createdAt)} />
              <Info label="Submitted" value={formatDate(detail.data.submittedAt)} />
              <Info label="Approved at" value={formatDate(detail.data.approvedAt)} />
              <Info label="Acknowledged" value={formatDate(detail.data.acknowledgedAt)} />
            </div>
            {detail.data.notes ? (
              <Alert tone="info" title="Notes">{detail.data.notes}</Alert>
            ) : null}
            <Table>
              <thead>
                <tr>
                  <Th>Item</Th>
                  <Th align="right">Ordered</Th>
                  <Th align="right">Received</Th>
                  <Th>UOM</Th>
                  <Th align="right">Unit price</Th>
                  <Th align="right">Line total</Th>
                </tr>
              </thead>
              <tbody>
                {(detail.data.lines ?? []).map((line) => (
                  <Tr key={line.id}>
                    <Td>
                      <p className="font-medium text-ink-900">{line.itemName}</p>
                      <p className="font-mono text-[11px] text-ink-400">{line.sku}</p>
                    </Td>
                    <Td align="right">{formatNumber(line.orderedQty)}</Td>
                    <Td align="right">{formatNumber(line.receivedQty)}</Td>
                    <Td>{line.uom}</Td>
                    <Td align="right">{formatCurrency(line.unitPrice, detail.data.currency)}</Td>
                    <Td align="right">{formatCurrency(line.lineTotal, detail.data.currency)}</Td>
                  </Tr>
                ))}
              </tbody>
            </Table>

            {cancelOpen ? (
              <div className="rounded-lg border border-rose-200 bg-rose-50 p-3">
                <Field label="Cancellation reason" htmlFor="cancelReason" required>
                  <Textarea
                    id="cancelReason"
                    value={cancelReason}
                    onChange={(event) => setCancelReason(event.target.value)}
                    placeholder="Explain why this order is being cancelled"
                  />
                </Field>
                <div className="mt-2 flex justify-end gap-2">
                  <Button size="sm" variant="secondary" onClick={() => setCancelOpen(false)}>Keep order</Button>
                  <Button
                    size="sm"
                    variant="danger"
                    loading={action.isPending}
                    disabled={cancelReason.trim().length < 3}
                    onClick={() => action.mutate({ id: detail.data!.id, name: 'cancel', body: { reason: cancelReason } })}
                  >
                    Confirm cancellation
                  </Button>
                </div>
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
