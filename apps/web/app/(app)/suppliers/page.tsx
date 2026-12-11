'use client';

import { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useAction, useList } from '@/lib/hooks';
import { formatDate, formatNumber } from '@/lib/format';
import type { Supplier } from '@/lib/types';
import {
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

const supplierSchema = z.object({
  code: z.string().min(2, 'At least 2 characters').max(20).regex(/^[A-Za-z0-9-]+$/, 'Letters, numbers and dashes only'),
  name: z.string().min(2, 'Enter the supplier name').max(200),
  contactName: z.string().max(120).optional(),
  email: z.union([z.string().email('Enter a valid email'), z.literal('')]).optional(),
  phone: z.string().max(40).optional(),
  address: z.string().max(500).optional(),
  status: z.enum(['ACTIVE', 'INACTIVE', 'BLOCKED']),
  leadTimeDays: z.coerce.number().int().min(0).max(365),
  rating: z.coerce.number().min(0).max(5),
  paymentTerms: z.string().max(40).optional(),
});

type SupplierForm = z.infer<typeof supplierSchema>;

const EMPTY: SupplierForm = {
  code: '',
  name: '',
  contactName: '',
  email: '',
  phone: '',
  address: '',
  status: 'ACTIVE',
  leadTimeDays: 7,
  rating: 3,
  paymentTerms: 'NET30',
};

export default function SuppliersPage() {
  const { user } = useAuth();
  const canWrite = user?.role === 'ADMIN' || user?.role === 'PROCUREMENT_OFFICER';
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [editing, setEditing] = useState<Supplier | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);

  const params = useMemo(
    () => ({ page, pageSize: 20, q: search || undefined, status: status || undefined }),
    [page, search, status],
  );
  const list = useList<Supplier>(['suppliers'], '/suppliers', params);

  const form = useForm<z.input<typeof supplierSchema>, unknown, z.output<typeof supplierSchema>>({
    resolver: zodResolver(supplierSchema),
    defaultValues: EMPTY,
  });

  const save = useAction(
    (values: SupplierForm) =>
      editing
        ? api.patch<Supplier>(`/suppliers/${editing.id}`, normalise(values))
        : api.post<Supplier>('/suppliers', normalise(values)),
    {
      successMessage: editing ? 'Supplier updated' : 'Supplier created',
      invalidate: [['list', 'suppliers'], ['reference', 'suppliers'], ['dashboard']],
      onSuccess: () => {
        setDialogOpen(false);
        setEditing(null);
      },
    },
  );

  function openCreate() {
    setEditing(null);
    form.reset(EMPTY);
    setDialogOpen(true);
  }

  function openEdit(supplier: Supplier) {
    setEditing(supplier);
    form.reset({
      code: supplier.code,
      name: supplier.name,
      contactName: supplier.contactName ?? '',
      email: supplier.email ?? '',
      phone: supplier.phone ?? '',
      address: supplier.address ?? '',
      status: supplier.status,
      leadTimeDays: supplier.leadTimeDays,
      rating: supplier.rating,
      paymentTerms: supplier.paymentTerms ?? 'NET30',
    });
    setDialogOpen(true);
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Suppliers"
        description="Master data, lead times and performance signals for every external partner."
        actions={
          canWrite ? (
            <Button icon="plus" onClick={openCreate}>
              New supplier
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
              placeholder="Search name or code"
            />
          </div>
          <Select
            value={status}
            onChange={(event) => {
              setStatus(event.target.value);
              setPage(1);
            }}
            aria-label="Filter by status"
            className="max-w-40"
          >
            <option value="">All statuses</option>
            <option value="ACTIVE">Active</option>
            <option value="INACTIVE">Inactive</option>
            <option value="BLOCKED">Blocked</option>
          </Select>
          <p className="ml-auto text-xs text-ink-500">{formatNumber(Number(list.data?.meta?.total ?? 0), 0)} suppliers</p>
        </div>

        <QueryState
          isLoading={list.isLoading}
          error={list.error}
          isEmpty={!list.data?.data.length}
          empty={<EmptySuppliers canWrite={canWrite} onCreate={openCreate} />}
          onRetry={() => void list.refetch()}
        >
          <Table>
            <thead>
              <tr>
                <Th>Supplier</Th>
                <Th>Contact</Th>
                <Th align="right">Lead time</Th>
                <Th align="right">Rating</Th>
                <Th>Terms</Th>
                <Th>Status</Th>
                <Th>Created</Th>
                <Th />
              </tr>
            </thead>
            <tbody>
              {(list.data?.data ?? []).map((supplier) => (
                <Tr key={supplier.id}>
                  <Td>
                    <p className="font-medium text-ink-900">{supplier.name}</p>
                    <p className="font-mono text-[11px] text-ink-400">{supplier.code}</p>
                  </Td>
                  <Td>
                    <p className="text-ink-800">{supplier.contactName ?? '—'}</p>
                    <p className="text-[11px] text-ink-500">{supplier.email ?? ''}</p>
                  </Td>
                  <Td align="right">{supplier.leadTimeDays} days</Td>
                  <Td align="right">
                    <span className="font-medium text-ink-900">{supplier.rating.toFixed(1)}</span>
                    <span className="text-xs text-ink-400"> / 5</span>
                  </Td>
                  <Td>{supplier.paymentTerms ?? '—'}</Td>
                  <Td>
                    <StatusBadge status={supplier.status} />
                  </Td>
                  <Td>{formatDate(supplier.createdAt)}</Td>
                  <Td align="right">
                    {canWrite ? (
                      <Button size="sm" variant="ghost" onClick={() => openEdit(supplier)}>
                        Edit
                      </Button>
                    ) : null}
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
        title={editing ? `Edit ${editing.name}` : 'New supplier'}
        description="Lead time drives MRP suggested order dates; approval limits still gate purchase orders."
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setDialogOpen(false)}>
              Cancel
            </Button>
            <Button
              loading={save.isPending}
              onClick={form.handleSubmit((values) => save.mutate(values))}
            >
              {editing ? 'Save changes' : 'Create supplier'}
            </Button>
          </>
        }
      >
        <form className="grid gap-4 sm:grid-cols-2" onSubmit={form.handleSubmit((values) => save.mutate(values))}>
          <Field label="Supplier code" htmlFor="code" required error={form.formState.errors.code?.message}>
            <Input id="code" placeholder="SUP-ACME" {...form.register('code')} />
          </Field>
          <Field label="Supplier name" htmlFor="name" required error={form.formState.errors.name?.message}>
            <Input id="name" placeholder="Acme Industrial" {...form.register('name')} />
          </Field>
          <Field label="Contact person" htmlFor="contactName" error={form.formState.errors.contactName?.message}>
            <Input id="contactName" {...form.register('contactName')} />
          </Field>
          <Field label="Email" htmlFor="email" error={form.formState.errors.email?.message}>
            <Input id="email" type="email" placeholder="sales@example.com" {...form.register('email')} />
          </Field>
          <Field label="Phone" htmlFor="phone">
            <Input id="phone" {...form.register('phone')} />
          </Field>
          <Field label="Payment terms" htmlFor="paymentTerms">
            <Input id="paymentTerms" placeholder="NET30" {...form.register('paymentTerms')} />
          </Field>
          <Field label="Lead time (days)" htmlFor="leadTimeDays" error={form.formState.errors.leadTimeDays?.message}>
            <Input id="leadTimeDays" type="number" min={0} max={365} {...form.register('leadTimeDays')} />
          </Field>
          <Field label="Rating" htmlFor="rating" error={form.formState.errors.rating?.message}>
            <Input id="rating" type="number" step="0.1" min={0} max={5} {...form.register('rating')} />
          </Field>
          <Field label="Status" htmlFor="status">
            <Select id="status" {...form.register('status')}>
              <option value="ACTIVE">Active</option>
              <option value="INACTIVE">Inactive</option>
              <option value="BLOCKED">Blocked</option>
            </Select>
          </Field>
          <Field label="Address" htmlFor="address" className="sm:col-span-2">
            <Textarea id="address" rows={2} {...form.register('address')} />
          </Field>
        </form>
      </Modal>
    </div>
  );
}

function EmptySuppliers({ canWrite, onCreate }: { canWrite: boolean; onCreate: () => void }) {
  return (
    <div className="px-4 py-12 text-center">
      <p className="text-sm font-medium text-ink-900">No suppliers match this filter</p>
      <p className="mt-1 text-sm text-ink-500">Adjust the search or add the first supplier to start procuring.</p>
      {canWrite ? (
        <Button className="mt-4" icon="plus" onClick={onCreate}>
          New supplier
        </Button>
      ) : null}
    </div>
  );
}

function normalise(values: SupplierForm): Record<string, unknown> {
  return {
    ...values,
    code: values.code.toUpperCase(),
    contactName: values.contactName || null,
    email: values.email || null,
    phone: values.phone || null,
    address: values.address || null,
    paymentTerms: values.paymentTerms || null,
  };
}
