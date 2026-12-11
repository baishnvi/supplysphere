'use client';

import { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { api } from '@/lib/api';
import { useAction, useList, useReferenceData } from '@/lib/hooks';
import { formatCurrency, formatDateTime, titleCase } from '@/lib/format';
import type { Role } from '@/lib/types';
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
  Th,
  Tr,
} from '@/components/ui';

interface AdminUser {
  id: string;
  email: string;
  full_name: string;
  role: Role;
  plant_id: string | null;
  warehouse_id: string | null;
  supplier_id: string | null;
  approval_limit: string | number;
  is_active: boolean;
  last_login_at: string | null;
  created_at: string;
}

const ROLES: Role[] = [
  'ADMIN',
  'PROCUREMENT_OFFICER',
  'SUPPLIER',
  'WAREHOUSE_OPERATOR',
  'PRODUCTION_PLANNER',
  'QUALITY_INSPECTOR',
  'FINANCE_OFFICER',
];

const userSchema = z
  .object({
    email: z.string().email('Enter a valid email'),
    password: z.string().min(12, 'At least 12 characters'),
    fullName: z.string().min(2, 'Enter the full name'),
    role: z.enum(ROLES as [Role, ...Role[]]),
    plantId: z.string().optional(),
    warehouseId: z.string().optional(),
    supplierId: z.string().optional(),
    approvalLimit: z.coerce.number().min(0).max(100_000_000),
  })
  .superRefine((values, ctx) => {
    if (values.role === 'SUPPLIER' && !values.supplierId) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['supplierId'], message: 'Supplier users need a supplier scope' });
    }
  });

type UserForm = z.infer<typeof userSchema>;

const EMPTY: UserForm = {
  email: '',
  password: '',
  fullName: '',
  role: 'WAREHOUSE_OPERATOR',
  plantId: '',
  warehouseId: '',
  supplierId: '',
  approvalLimit: 0,
};

export default function UsersPage() {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [role, setRole] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const reference = useReferenceData();
  const list = useList<AdminUser>(['admin-users'], '/users', { page, pageSize: 20 });
  const form = useForm<z.input<typeof userSchema>, unknown, z.output<typeof userSchema>>({
    resolver: zodResolver(userSchema),
    defaultValues: EMPTY,
  });
  const watchRole = form.watch('role');
  const watchPlant = form.watch('plantId');

  const create = useAction(
    (values: UserForm) =>
      api.post<AdminUser>('/users', {
        ...values,
        plantId: values.plantId || null,
        warehouseId: values.warehouseId || null,
        supplierId: values.supplierId || null,
        approvalLimit: values.approvalLimit,
      }),
    {
      successMessage: 'User account created',
      invalidate: [['list', 'admin-users']],
      onSuccess: () => {
        setCreateOpen(false);
        form.reset(EMPTY);
      },
    },
  );

  const rows = useMemo(() => {
    const query = search.trim().toLowerCase();
    return (list.data?.data ?? []).filter((user) => {
      const matchesQuery =
        !query ||
        user.full_name.toLowerCase().includes(query) ||
        user.email.toLowerCase().includes(query);
      const matchesRole = !role || user.role === role;
      return matchesQuery && matchesRole;
    });
  }, [list.data?.data, role, search]);

  const plants = reference.plants;
  const warehouses = reference.warehouses.filter((warehouse) => !watchPlant || warehouse.plantId === watchPlant);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Users & roles"
        description="Accounts are scoped by role. Supplier users only see their own orders and lots; approval limits cap purchase order authority."
        actions={<Button icon="plus" onClick={() => { form.reset(EMPTY); setCreateOpen(true); }}>New user</Button>}
      />

      <Card>
        <div className="flex flex-wrap items-center gap-3 border-b border-ink-100 px-4 py-3">
          <div className="w-full max-w-xs">
            <SearchInput value={search} onChange={setSearch} placeholder="Search name or email" />
          </div>
          <Select value={role} onChange={(event) => setRole(event.target.value)} aria-label="Role" className="max-w-52">
            <option value="">All roles</option>
            {ROLES.map((value) => (
              <option key={value} value={value}>{titleCase(value)}</option>
            ))}
          </Select>
          <p className="ml-auto text-xs text-ink-500">{(list.data?.data ?? []).length} accounts loaded</p>
        </div>

        <QueryState isLoading={list.isLoading} error={list.error} isEmpty={rows.length === 0} onRetry={() => void list.refetch()}>
          <Table>
            <thead>
              <tr>
                <Th>User</Th>
                <Th>Role</Th>
                <Th>Scope</Th>
                <Th align="right">Approval limit</Th>
                <Th>Status</Th>
                <Th>Last login</Th>
                <Th>Created</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((user) => {
                const plant = plants.find((entry) => entry.id === user.plant_id);
                const warehouse = reference.warehouses.find((entry) => entry.id === user.warehouse_id);
                const supplier = reference.suppliers.find((entry) => entry.id === user.supplier_id);
                const scope = supplier?.name ?? warehouse?.name ?? plant?.name ?? 'Global';
                return (
                  <Tr key={user.id}>
                    <Td>
                      <p className="font-medium text-ink-900">{user.full_name}</p>
                      <p className="text-[11px] text-ink-400">{user.email}</p>
                    </Td>
                    <Td><Badge tone="info">{titleCase(user.role)}</Badge></Td>
                    <Td className="text-xs">{scope}</Td>
                    <Td align="right">{formatCurrency(Number(user.approval_limit))}</Td>
                    <Td><StatusBadge status={user.is_active ? 'ACTIVE' : 'INACTIVE'} /></Td>
                    <Td className="text-xs">{user.last_login_at ? formatDateTime(user.last_login_at) : 'Never'}</Td>
                    <Td className="text-xs">{formatDateTime(user.created_at)}</Td>
                  </Tr>
                );
              })}
            </tbody>
          </Table>
          <Pagination meta={list.data?.meta} onPage={setPage} />
        </QueryState>
      </Card>

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create user account"
        description="The password must be at least 12 characters. Role determines both navigation and API authorization."
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button loading={create.isPending} onClick={form.handleSubmit((values) => create.mutate(values))}>Create account</Button>
          </>
        }
      >
        <form className="grid gap-4 sm:grid-cols-2" onSubmit={form.handleSubmit((values) => create.mutate(values))}>
          <Field label="Full name" htmlFor="u-name" required error={form.formState.errors.fullName?.message}>
            <Input id="u-name" {...form.register('fullName')} />
          </Field>
          <Field label="Email" htmlFor="u-email" required error={form.formState.errors.email?.message}>
            <Input id="u-email" type="email" autoComplete="off" {...form.register('email')} />
          </Field>
          <Field label="Temporary password" htmlFor="u-password" required error={form.formState.errors.password?.message}>
            <Input id="u-password" type="password" autoComplete="new-password" {...form.register('password')} />
          </Field>
          <Field label="Role" htmlFor="u-role" required>
            <Select
              id="u-role"
              {...form.register('role')}
              onChange={(event) => {
                form.setValue('role', event.target.value as Role);
                form.setValue('plantId', '');
                form.setValue('warehouseId', '');
                form.setValue('supplierId', '');
              }}
            >
              {ROLES.map((value) => (
                <option key={value} value={value}>{titleCase(value)}</option>
              ))}
            </Select>
          </Field>

          {watchRole === 'SUPPLIER' ? (
            <Field label="Supplier scope" htmlFor="u-supplier" required error={form.formState.errors.supplierId?.message} className="sm:col-span-2">
              <Select id="u-supplier" {...form.register('supplierId')}>
                <option value="">Select supplier…</option>
                {reference.suppliers.map((supplier) => (
                  <option key={supplier.id} value={supplier.id}>{supplier.name}</option>
                ))}
              </Select>
            </Field>
          ) : (
            <>
              <Field label="Plant scope (optional)" htmlFor="u-plant">
                <Select id="u-plant" {...form.register('plantId')}>
                  <option value="">All plants</option>
                  {plants.map((plant) => (
                    <option key={plant.id} value={plant.id}>{plant.name}</option>
                  ))}
                </Select>
              </Field>
              <Field label="Warehouse scope (optional)" htmlFor="u-warehouse">
                <Select id="u-warehouse" {...form.register('warehouseId')}>
                  <option value="">All warehouses</option>
                  {warehouses.map((warehouse) => (
                    <option key={warehouse.id} value={warehouse.id}>{warehouse.name}</option>
                  ))}
                </Select>
              </Field>
            </>
          )}

          <Field
            label="Approval limit"
            htmlFor="u-limit"
            hint="Applies to purchase order approval authority"
            className="sm:col-span-2"
          >
            <Input id="u-limit" type="number" min={0} step="500" {...form.register('approvalLimit')} />
          </Field>
        </form>
      </Modal>
    </div>
  );
}
