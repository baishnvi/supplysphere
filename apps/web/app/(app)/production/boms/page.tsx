'use client';

import { useMemo, useState } from 'react';
import { useFieldArray, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useAction, useList, useReferenceData } from '@/lib/hooks';
import { formatCurrency, formatDate, formatNumber } from '@/lib/format';
import type { Bom } from '@/lib/types';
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
  componentItemId: z.string().uuid('Choose a component'),
  quantityPer: z.coerce.number().positive('Quantity must be positive'),
  uom: z.string().min(1, 'Unit is required'),
  scrapPercent: z.coerce.number().min(0).max(99.99),
});

const bomSchema = z.object({
  itemId: z.string().uuid('Choose the finished good'),
  outputQty: z.coerce.number().positive(),
  outputUom: z.string().min(1),
  effectiveFrom: z.string().optional(),
  notes: z.string().max(1000).optional(),
  lines: z.array(lineSchema).min(1, 'Add at least one component'),
});

type BomForm = z.infer<typeof bomSchema>;

const EMPTY: BomForm = {
  itemId: '',
  outputQty: 1,
  outputUom: 'PCS',
  effectiveFrom: '',
  notes: '',
  lines: [{ componentItemId: '', quantityPer: 1, uom: 'PCS', scrapPercent: 0 }],
};

interface ValidationResult {
  valid: boolean;
  errors: string[];
  warnings: Array<{ code: string; message: string }>;
}

export default function BomsPage() {
  const { user } = useAuth();
  const canWrite = user?.role === 'PRODUCTION_PLANNER' || user?.role === 'ADMIN';
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Bom | null>(null);
  const [validation, setValidation] = useState<(ValidationResult & { bom?: string }) | null>(null);

  const reference = useReferenceData();
  const params = useMemo(() => ({ page, pageSize: 15, q: search || undefined, status: status || undefined }), [page, search, status]);
  const list = useList<Bom>(['boms'], '/boms', params);

  const form = useForm<z.input<typeof bomSchema>, unknown, z.output<typeof bomSchema>>({
    resolver: zodResolver(bomSchema),
    defaultValues: EMPTY,
  });
  const lines = useFieldArray({ control: form.control, name: 'lines' });

  const save = useAction(
    (values: BomForm) => {
      const payload = {
        outputQty: values.outputQty,
        outputUom: values.outputUom,
        effectiveFrom: values.effectiveFrom || undefined,
        notes: values.notes || null,
        lines: values.lines.map((line) => ({
          ...line,
          uom: line.uom.toUpperCase(),
        })),
      };
      return editing
        ? api.put<Bom>(`/boms/${editing.id}`, payload)
        : api.post<Bom>('/boms', { ...payload, itemId: values.itemId });
    },
    {
      successMessage: editing ? 'BOM updated' : 'BOM created as draft',
      invalidate: [['list', 'boms'], ['reference', 'boms']],
      onSuccess: () => {
        setDialogOpen(false);
        setEditing(null);
      },
    },
  );

  const validationAction = useAction(
    (id: string) => api.post<ValidationResult>(`/boms/${id}/validate`),
    {
      successMessage: 'BOM validated',
      invalidate: [['list', 'boms']],
      onSuccess: (result) => setValidation({ ...result }),
    },
  );

  const activate = useAction(
    (id: string) => api.post<Bom>(`/boms/${id}/activate`),
    {
      successMessage: 'BOM activated — previous version obsoleted',
      invalidate: [['list', 'boms'], ['reference', 'boms']],
    },
  );

  const remove = useAction(
    (id: string) => api.delete<void>(`/boms/${id}`),
    {
      successMessage: 'Draft BOM deleted',
      invalidate: [['list', 'boms'], ['reference', 'boms']],
    },
  );

  async function openEdit(bom: Bom) {
    setEditing(bom);
    try {
      const detail = await api.get<Bom & { lines: Array<{ componentItemId: string; quantityPer: number; uom: string; scrapPercent: number }> }>(`/boms/${bom.id}`);
      form.reset({
        itemId: detail.itemId,
        outputQty: detail.outputQty,
        outputUom: detail.outputUom,
        effectiveFrom: detail.effectiveFrom?.slice(0, 10) ?? '',
        notes: detail.notes ?? '',
        lines: detail.lines.map((line) => ({
          componentItemId: line.componentItemId,
          quantityPer: line.quantityPer,
          uom: line.uom,
          scrapPercent: line.scrapPercent,
        })),
      });
    } catch {
      form.reset({ ...EMPTY, itemId: bom.itemId, outputQty: bom.outputQty, outputUom: bom.outputUom });
    }
    setDialogOpen(true);
  }

  const finishedGoods = reference.items.filter((item) => item.itemType === 'FINISHED_GOOD' && item.status === 'ACTIVE');
  const components = reference.items.filter((item) => item.itemType !== 'FINISHED_GOOD' || item.id !== form.watch('itemId'));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Bills of materials"
        description="Versioned BOMs with per-component scrap and unit conversion support. Only one version can be active per finished good."
        actions={canWrite ? <Button icon="plus" onClick={() => { setEditing(null); form.reset(EMPTY); setDialogOpen(true); }}>New BOM</Button> : null}
      />

      <Card>
        <div className="flex flex-wrap items-center gap-3 border-b border-ink-100 px-4 py-3">
          <div className="w-full max-w-xs">
            <SearchInput value={search} onChange={(value) => { setSearch(value); setPage(1); }} placeholder="Search finished good" />
          </div>
          <Select value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }} aria-label="Status" className="max-w-40">
            <option value="">All statuses</option>
            <option value="DRAFT">Draft</option>
            <option value="ACTIVE">Active</option>
            <option value="OBSOLETE">Obsolete</option>
          </Select>
        </div>

        <QueryState isLoading={list.isLoading} error={list.error} isEmpty={!list.data?.data.length} onRetry={() => void list.refetch()}>
          <Table>
            <thead>
              <tr>
                <Th>Finished good</Th>
                <Th>Version</Th>
                <Th>Status</Th>
                <Th align="right">Output</Th>
                <Th align="right">Components</Th>
                <Th>Effective from</Th>
                <Th>Created by</Th>
                <Th />
              </tr>
            </thead>
            <tbody>
              {(list.data?.data ?? []).map((bom) => (
                <Tr key={bom.id}>
                  <Td>
                    <p className="font-medium text-ink-900">{bom.itemName}</p>
                    <p className="font-mono text-[11px] text-ink-400">{bom.sku}</p>
                  </Td>
                  <Td className="font-mono text-xs">v{bom.version}</Td>
                  <Td><StatusBadge status={bom.status} /></Td>
                  <Td align="right">{formatNumber(bom.outputQty)} {bom.outputUom}</Td>
                  <Td align="right">{bom.lineCount ?? bom.lines?.length ?? 0}</Td>
                  <Td>{formatDate(bom.effectiveFrom)}</Td>
                  <Td className="text-xs">{bom.createdBy ? '—' : '—'}</Td>
                  <Td align="right">
                    <div className="flex flex-wrap justify-end gap-1">
                      <Button size="sm" variant="ghost" onClick={() => validationAction.mutate(bom.id)}>Validate</Button>
                      {canWrite && bom.status === 'DRAFT' ? (
                        <>
                          <Button size="sm" variant="ghost" onClick={() => void openEdit(bom)}>Edit</Button>
                          <Button size="sm" variant="success" loading={activate.isPending} onClick={() => activate.mutate(bom.id)}>Activate</Button>
                          <Button size="sm" variant="ghost" aria-label="Delete BOM" onClick={() => { if (confirm('Delete this draft BOM?')) remove.mutate(bom.id); }}>
                            <Icon name="close" size={13} />
                          </Button>
                        </>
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

      {validation ? (
        <Card className="p-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-ink-900">Validation result</h3>
              {validation.valid ? (
                <p className="mt-1 text-sm text-emerald-700">Structure is valid. No circular references and all units convert.</p>
              ) : (
                <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-rose-700">
                  {validation.errors.map((error) => <li key={error}>{error}</li>)}
                </ul>
              )}
              {validation.warnings?.length ? (
                <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-amber-700">
                  {validation.warnings.map((warning) => <li key={warning.code}>{warning.message}</li>)}
                </ul>
              ) : null}
            </div>
            <Button size="sm" variant="ghost" onClick={() => setValidation(null)}>Dismiss</Button>
          </div>
        </Card>
      ) : null}

      <Modal
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        title={editing ? `Edit BOM v${editing.version}` : 'New bill of materials'}
        description="Components can use a different unit to the item base unit when a conversion exists."
        size="xl"
        footer={
          <>
            <Button variant="secondary" onClick={() => setDialogOpen(false)}>Cancel</Button>
            <Button loading={save.isPending} onClick={form.handleSubmit((values) => save.mutate(values))}>
              {editing ? 'Save BOM' : 'Create draft BOM'}
            </Button>
          </>
        }
      >
        <form className="space-y-4" onSubmit={form.handleSubmit((values) => save.mutate(values))}>
          <div className="grid gap-4 sm:grid-cols-4">
            <Field label="Finished good" htmlFor="itemId" required error={form.formState.errors.itemId?.message} className="sm:col-span-2">
              <Select id="itemId" disabled={Boolean(editing)} {...form.register('itemId')}>
                <option value="">Select finished good…</option>
                {finishedGoods.map((item) => (
                  <option key={item.id} value={item.id}>{item.sku} · {item.name}</option>
                ))}
              </Select>
            </Field>
            <Field label="Output quantity" htmlFor="outputQty" required error={form.formState.errors.outputQty?.message}>
              <Input id="outputQty" type="number" step="0.01" min={0} {...form.register('outputQty')} />
            </Field>
            <Field label="Output UOM" htmlFor="outputUom" required>
              <Input id="outputUom" {...form.register('outputUom')} />
            </Field>
            <Field label="Effective from" htmlFor="effectiveFrom">
              <Input id="effectiveFrom" type="date" {...form.register('effectiveFrom')} />
            </Field>
            <Field label="Notes" htmlFor="bom-notes" className="sm:col-span-3">
              <Input id="bom-notes" {...form.register('notes')} />
            </Field>
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-ink-900">Components</h3>
              <Button size="sm" variant="secondary" icon="plus" onClick={() => lines.append({ componentItemId: '', quantityPer: 1, uom: 'PCS', scrapPercent: 0 })}>
                Add component
              </Button>
            </div>
            {form.formState.errors.lines?.message ? <p className="mb-2 text-xs text-rose-600">{form.formState.errors.lines.message}</p> : null}
            <div className="space-y-3">
              {lines.fields.map((field, index) => (
                <div key={field.id} className="grid gap-3 rounded-lg border border-ink-100 bg-ink-50/40 p-3 sm:grid-cols-[2fr_1fr_1fr_1fr_auto]">
                  <Field label="Component" htmlFor={`comp-${index}`} error={form.formState.errors.lines?.[index]?.componentItemId?.message}>
                    <Select
                      id={`comp-${index}`}
                      {...form.register(`lines.${index}.componentItemId`)}
                      onChange={(event) => {
                        form.register(`lines.${index}.componentItemId`).onChange(event);
                        const chosen = reference.items.find((entry) => entry.id === event.target.value);
                        if (chosen) form.setValue(`lines.${index}.uom`, chosen.uom);
                      }}
                    >
                      <option value="">Select component…</option>
                      {components.map((item) => (
                        <option key={item.id} value={item.id}>{item.sku} · {item.name}</option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Qty per output" htmlFor={`qty-${index}`} error={form.formState.errors.lines?.[index]?.quantityPer?.message}>
                    <Input id={`qty-${index}`} type="number" step="0.0001" min={0} {...form.register(`lines.${index}.quantityPer`)} />
                  </Field>
                  <Field label="UOM" htmlFor={`cuom-${index}`} error={form.formState.errors.lines?.[index]?.uom?.message}>
                    <Input id={`cuom-${index}`} {...form.register(`lines.${index}.uom`)} />
                  </Field>
                  <Field label="Scrap %" htmlFor={`scrap-${index}`} error={form.formState.errors.lines?.[index]?.scrapPercent?.message}>
                    <Input id={`scrap-${index}`} type="number" step="0.01" min={0} max={99.99} {...form.register(`lines.${index}.scrapPercent`)} />
                  </Field>
                  <div className="flex items-end">
                    <Button size="sm" variant="ghost" aria-label={`Remove component ${index + 1}`} disabled={lines.fields.length === 1} onClick={() => lines.remove(index)}>
                      <Icon name="close" size={14} />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </div>
          <Alert tone="info">
            Activation runs circular-reference and unit-conversion validation server-side, then obsoletes the previous active version.
          </Alert>
        </form>
      </Modal>
    </div>
  );
}
