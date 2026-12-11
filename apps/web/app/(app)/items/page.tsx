'use client';

import { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useAction, useList } from '@/lib/hooks';
import { formatCurrency, formatNumber } from '@/lib/format';
import type { Item, UnitConversion } from '@/lib/types';
import {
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

const itemSchema = z.object({
  sku: z.string().min(2, 'SKU is required').max(40).regex(/^[A-Za-z0-9._-]+$/, 'Use letters, numbers, dot, dash or underscore'),
  barcode: z.string().max(80).optional(),
  name: z.string().min(2, 'Name is required').max(200),
  description: z.string().max(1000).optional(),
  itemType: z.enum(['RAW_MATERIAL', 'COMPONENT', 'FINISHED_GOOD', 'CONSUMABLE']),
  uom: z.string().min(1, 'Unit is required').max(20),
  category: z.string().max(80).optional(),
  standardCost: z.coerce.number().min(0),
  reorderPoint: z.coerce.number().min(0),
  safetyStock: z.coerce.number().min(0),
  leadTimeDays: z.coerce.number().int().min(0).max(365),
  isBatchTracked: z.boolean(),
  requiresQualityCheck: z.boolean(),
  status: z.enum(['ACTIVE', 'INACTIVE']),
});

type ItemForm = z.infer<typeof itemSchema>;

const EMPTY: ItemForm = {
  sku: '',
  barcode: '',
  name: '',
  description: '',
  itemType: 'RAW_MATERIAL',
  uom: 'PCS',
  category: '',
  standardCost: 0,
  reorderPoint: 0,
  safetyStock: 0,
  leadTimeDays: 7,
  isBatchTracked: true,
  requiresQualityCheck: false,
  status: 'ACTIVE',
};

const ITEM_TYPES = [
  ['RAW_MATERIAL', 'Raw material'],
  ['COMPONENT', 'Component'],
  ['FINISHED_GOOD', 'Finished good'],
  ['CONSUMABLE', 'Consumable'],
] as const;

export default function ItemsPage() {
  const { user } = useAuth();
  const canWrite = user?.role === 'ADMIN' || user?.role === 'PROCUREMENT_OFFICER' || user?.role === 'PRODUCTION_PLANNER';
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [type, setType] = useState('');
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Item | null>(null);
  const [conversionItem, setConversionItem] = useState<Item | null>(null);
  const [conversions, setConversions] = useState<UnitConversion[]>([]);
  const [conversion, setConversion] = useState({ fromUom: '', toUom: '', factor: '' });

  const params = useMemo(
    () => ({ page, pageSize: 20, q: search || undefined, itemType: type || undefined }),
    [page, search, type],
  );
  const list = useList<Item>(['items'], '/items', params);
  const form = useForm<z.input<typeof itemSchema>, unknown, z.output<typeof itemSchema>>({
    resolver: zodResolver(itemSchema),
    defaultValues: EMPTY,
  });

  const save = useAction(
    (values: ItemForm) =>
      editing
        ? api.patch<Item>(`/items/${editing.id}`, normalise(values))
        : api.post<Item>('/items', { ...normalise(values), conversions: [] }),
    {
      successMessage: editing ? 'Item updated' : 'Item created',
      invalidate: [['list', 'items'], ['reference', 'items'], ['dashboard']],
      onSuccess: () => {
        setDialogOpen(false);
        setEditing(null);
      },
    },
  );

  async function openEdit(item: Item) {
    setEditing(item);
    form.reset({
      sku: item.sku,
      barcode: item.barcode ?? '',
      name: item.name,
      description: '',
      itemType: item.itemType,
      uom: item.uom,
      category: item.category ?? '',
      standardCost: item.standardCost,
      reorderPoint: item.reorderPoint,
      safetyStock: item.safetyStock,
      leadTimeDays: item.leadTimeDays,
      isBatchTracked: item.isBatchTracked,
      requiresQualityCheck: item.requiresQualityCheck,
      status: item.status,
    });
    setDialogOpen(true);
    try {
      const detail = await api.get<Item & { conversions: UnitConversion[] }>(`/items/${item.id}`);
      setConversions(detail.conversions ?? []);
    } catch {
      setConversions([]);
    }
  }

  function openCreate() {
    setEditing(null);
    setConversions([]);
    form.reset(EMPTY);
    setDialogOpen(true);
  }

  const addConversion = useAction(
    async () => {
      if (!conversionItem) throw new Error('No item selected');
      const factor = Number(conversion.factor);
      if (!conversion.fromUom.trim() || !conversion.toUom.trim() || !Number.isFinite(factor) || factor <= 0) {
        throw new Error('Enter both units and a positive factor');
      }
      return api.post(`/items/${conversionItem.id}/conversions`, {
        fromUom: conversion.fromUom.trim().toUpperCase(),
        toUom: conversion.toUom.trim().toUpperCase(),
        factor,
      });
    },
    {
      successMessage: 'Conversion saved',
      invalidate: [['list', 'items'], ['reference', 'items']],
      onSuccess: () => {
        setConversions((current) => [
          ...current.filter(
            (row) =>
              !(row.fromUom === conversion.fromUom.toUpperCase() && row.toUom === conversion.toUom.toUpperCase()),
          ),
          { fromUom: conversion.fromUom.toUpperCase(), toUom: conversion.toUom.toUpperCase(), factor: Number(conversion.factor) },
        ]);
        setConversion({ fromUom: '', toUom: '', factor: '' });
      },
    },
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Item master"
        description="Every stockable and purchasable item, its unit of measure, reorder policy and traceability settings."
        actions={canWrite ? <Button icon="plus" onClick={openCreate}>New item</Button> : null}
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
              placeholder="Search SKU, name or barcode"
            />
          </div>
          <Select
            value={type}
            onChange={(event) => {
              setType(event.target.value);
              setPage(1);
            }}
            aria-label="Filter by item type"
            className="max-w-44"
          >
            <option value="">All item types</option>
            {ITEM_TYPES.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
          <p className="ml-auto text-xs text-ink-500">{formatNumber(Number(list.data?.meta?.total ?? 0), 0)} items</p>
        </div>

        <QueryState
          isLoading={list.isLoading}
          error={list.error}
          isEmpty={!list.data?.data.length}
          empty={<p className="px-4 py-12 text-center text-sm text-ink-500">No items match this filter.</p>}
          onRetry={() => void list.refetch()}
        >
          <Table>
            <thead>
              <tr>
                <Th>Item</Th>
                <Th>Type</Th>
                <Th>Unit</Th>
                <Th align="right">Standard cost</Th>
                <Th align="right">Reorder point</Th>
                <Th align="right">Lead time</Th>
                <Th>Tracking</Th>
                <Th>Status</Th>
                <Th />
              </tr>
            </thead>
            <tbody>
              {(list.data?.data ?? []).map((item) => (
                <Tr key={item.id}>
                  <Td>
                    <p className="font-medium text-ink-900">{item.name}</p>
                    <p className="font-mono text-[11px] text-ink-400">
                      {item.sku}
                      {item.barcode ? ` · ${item.barcode}` : ''}
                    </p>
                  </Td>
                  <Td>{ITEM_TYPES.find(([value]) => value === item.itemType)?.[1]}</Td>
                  <Td>{item.uom}</Td>
                  <Td align="right">{formatCurrency(item.standardCost)}</Td>
                  <Td align="right">{formatNumber(item.reorderPoint)}</Td>
                  <Td align="right">{item.leadTimeDays}d</Td>
                  <Td>
                    <div className="flex flex-wrap gap-1">
                      {item.isBatchTracked ? <Badge tone="info">Batch</Badge> : null}
                      {item.requiresQualityCheck ? <Badge tone="warning">QC</Badge> : null}
                    </div>
                  </Td>
                  <Td>
                    <StatusBadge status={item.status} />
                  </Td>
                  <Td align="right">
                    <div className="flex justify-end gap-1">
                      {canWrite ? (
                        <Button size="sm" variant="ghost" onClick={() => void openEdit(item)}>
                          Edit
                        </Button>
                      ) : null}
                      {canWrite ? (
                        <Button size="sm" variant="ghost" onClick={() => { setConversionItem(item); setConversion({ fromUom: item.uom, toUom: '', factor: '' }); setConversions(item.conversions ?? []); }}>
                          Units
                        </Button>
                      ) : null}
                    </div>
                  </Td>
                </Tr>
              ))}
            </tbody>
          </Table>
          <Pagination meta={list.data?.meta} onPage={setPage} />
        </QueryState>
      </Card>

      <Modal
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        title={editing ? `Edit ${editing.sku}` : 'New item'}
        description="SKU and unit of measure cannot be duplicated. Batch-tracked items create lot records on receipt."
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setDialogOpen(false)}>Cancel</Button>
            <Button loading={save.isPending} onClick={form.handleSubmit((values) => save.mutate(values))}>
              {editing ? 'Save changes' : 'Create item'}
            </Button>
          </>
        }
      >
        <form className="grid gap-4 sm:grid-cols-2" onSubmit={form.handleSubmit((values) => save.mutate(values))}>
          <Field label="SKU" htmlFor="sku" required error={form.formState.errors.sku?.message}>
            <Input id="sku" placeholder="RM-STEEL-01" {...form.register('sku')} />
          </Field>
          <Field label="Barcode" htmlFor="barcode" error={form.formState.errors.barcode?.message}>
            <Input id="barcode" placeholder="Optional scanner code" {...form.register('barcode')} />
          </Field>
          <Field label="Name" htmlFor="name" required error={form.formState.errors.name?.message} className="sm:col-span-2">
            <Input id="name" {...form.register('name')} />
          </Field>
          <Field label="Item type" htmlFor="itemType">
            <Select id="itemType" {...form.register('itemType')}>
              {ITEM_TYPES.map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </Select>
          </Field>
          <Field label="Unit of measure" htmlFor="uom" required error={form.formState.errors.uom?.message}>
            <Input id="uom" placeholder="KG, PCS, L" {...form.register('uom')} />
          </Field>
          <Field label="Category" htmlFor="category">
            <Input id="category" placeholder="Metals" {...form.register('category')} />
          </Field>
          <Field label="Status" htmlFor="status">
            <Select id="status" {...form.register('status')}>
              <option value="ACTIVE">Active</option>
              <option value="INACTIVE">Inactive</option>
            </Select>
          </Field>
          <Field label="Standard cost" htmlFor="standardCost">
            <Input id="standardCost" type="number" step="0.01" min={0} {...form.register('standardCost')} />
          </Field>
          <Field label="Lead time (days)" htmlFor="leadTimeDays">
            <Input id="leadTimeDays" type="number" min={0} max={365} {...form.register('leadTimeDays')} />
          </Field>
          <Field label="Reorder point" htmlFor="reorderPoint">
            <Input id="reorderPoint" type="number" step="0.01" min={0} {...form.register('reorderPoint')} />
          </Field>
          <Field label="Safety stock" htmlFor="safetyStock">
            <Input id="safetyStock" type="number" step="0.01" min={0} {...form.register('safetyStock')} />
          </Field>
          <Field label="Description" htmlFor="description" className="sm:col-span-2">
            <Textarea id="description" rows={2} {...form.register('description')} />
          </Field>
          <label className="flex items-center gap-2 text-sm text-ink-700">
            <input type="checkbox" className="h-4 w-4 rounded border-ink-300" {...form.register('isBatchTracked')} />
            Batch tracked
          </label>
          <label className="flex items-center gap-2 text-sm text-ink-700">
            <input type="checkbox" className="h-4 w-4 rounded border-ink-300" {...form.register('requiresQualityCheck')} />
            Requires quality check
          </label>
        </form>
      </Modal>

      <Modal
        open={Boolean(conversionItem)}
        onClose={() => setConversionItem(null)}
        title={`Unit conversions · ${conversionItem?.sku ?? ''}`}
        description="Conversions let a BOM request 2 BOX while stock is held in PCS, or 1 KG while receipts arrive in G."
        footer={<Button variant="secondary" onClick={() => setConversionItem(null)}>Close</Button>}
      >
        <div className="space-y-4">
          <div className="rounded-lg border border-ink-100">
            <Table>
              <thead>
                <tr>
                  <Th>From</Th>
                  <Th>To</Th>
                  <Th align="right">Factor</Th>
                </tr>
              </thead>
              <tbody>
                {conversions.length === 0 ? (
                  <tr>
                    <Td colSpan={3} className="text-center text-sm text-ink-400">
                      No conversions defined. Base unit is {conversionItem?.uom}.
                    </Td>
                  </tr>
                ) : (
                  conversions.map((row) => (
                    <Tr key={`${row.fromUom}-${row.toUom}`}>
                      <Td className="font-mono text-xs">{row.fromUom}</Td>
                      <Td className="font-mono text-xs">{row.toUom}</Td>
                      <Td align="right">{formatNumber(row.factor, 4)}</Td>
                    </Tr>
                  ))
                )}
              </tbody>
            </Table>
          </div>
          <div className="grid gap-3 sm:grid-cols-4">
            <Field label="From UOM" htmlFor="fromUom">
              <Input id="fromUom" value={conversion.fromUom} onChange={(event) => setConversion((c) => ({ ...c, fromUom: event.target.value }))} />
            </Field>
            <Field label="To UOM" htmlFor="toUom">
              <Input id="toUom" value={conversion.toUom} onChange={(event) => setConversion((c) => ({ ...c, toUom: event.target.value }))} />
            </Field>
            <Field label="Factor" htmlFor="factor">
              <Input id="factor" type="number" step="0.0001" min={0} value={conversion.factor} onChange={(event) => setConversion((c) => ({ ...c, factor: event.target.value }))} />
            </Field>
            <div className="flex items-end">
              <Button className="w-full" loading={addConversion.isPending} onClick={() => addConversion.mutate(undefined as never)}>
                Add
              </Button>
            </div>
          </div>
          <p className="text-xs text-ink-400">
            Example: 1 KG = 1000 G means factor 1000 when converting KG to G.
          </p>
        </div>
      </Modal>
    </div>
  );
}

function normalise(values: ItemForm): Record<string, unknown> {
  return {
    ...values,
    sku: values.sku.toUpperCase(),
    uom: values.uom.toUpperCase(),
    barcode: values.barcode || null,
    description: values.description || null,
    category: values.category || 'General',
  };
}
