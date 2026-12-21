import { PageHeader } from "@/components/admin/page-header";
import { NotConfigured, EmptyState } from "@/components/admin/empty-state";
import { AdjustTokens } from "@/components/admin/adjust-tokens";
import { GiveTokens } from "@/components/admin/give-tokens";
import { Pager, UrlFilters } from "@/components/admin/data-bits";
import { Smartphone } from "lucide-react";
import { Kpi, TableFrame } from "@/components/admin/layout-kit";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireSession } from "@/lib/auth";
import { can, type Role } from "@/lib/permissions";
import { isMongoConfigured, listDevices } from "@/lib/mongo";

export const metadata = { title: "Users & devices" };
const LIMIT = 30;

export default async function UsersPage(props: PageProps<"/users">) {
  const sp = await props.searchParams;
  const session = await requireSession();
  const canAdjust = can(session.profile.role as Role, "devices:write");

  if (!isMongoConfigured()) {
    return (
      <>
        <PageHeader title="Users & devices" description="The app has no accounts: every install is identified by a device id and holds a token balance." />
        <NotConfigured title="Backend database not connected">
          <p>Device records live in the existing backend&apos;s MongoDB (collection <code>usages</code>). Set <code>MONGODB_URI</code> (and <code>MONGODB_DB</code>) in this panel&apos;s server environment to list devices and adjust token balances.</p>
          <p>Use a dedicated database user. This panel only reads devices and, on request, increments or decrements a balance.</p>
        </NotConfigured>
      </>
    );
  }

  const q = typeof sp.q === "string" ? sp.q : "";
  const page = Math.max(Number(sp.page) || 1, 1);
  let data: Awaited<ReturnType<typeof listDevices>> | null = null;
  let error: string | null = null;
  try {
    data = await listDevices({ q: q || undefined, page, limit: LIMIT });
  } catch (e) {
    error = e instanceof Error ? e.message : "Could not reach the backend database.";
  }

  return (
    <>
      <PageHeader title="Users & devices" description="Every device that registered with the backend, its token balance and last activity." actions={canAdjust ? <GiveTokens /> : undefined} />
      {error ? (
        <NotConfigured title="Could not read devices"><p>{error}</p></NotConfigured>
      ) : (
        <>
          <div className="mb-6 grid gap-4 sm:grid-cols-3">
            <Kpi label={q ? "Matching devices" : "Devices"} value={data!.total.toLocaleString()} icon={Smartphone} hint="registered with the backend" />
            <Kpi label="Tokens on this page" value={data!.items.reduce((n, d) => n + (d.tokens ?? 0), 0).toLocaleString()} tone="success" hint={`${data!.items.length} devices shown`} />
            <Kpi label="Page" value={`${page} / ${Math.max(Math.ceil(data!.total / LIMIT), 1)}`} tone="neutral" hint={`${LIMIT} per page`} />
          </div>
          <UrlFilters placeholder="Search device id" />
          {data!.items.length === 0 ? (
            <EmptyState title="No devices found" />
          ) : (
            <TableFrame>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Device id</TableHead>
                    <TableHead>Platform</TableHead>
                    <TableHead className="text-right">Tokens</TableHead>
                    <TableHead className="hidden md:table-cell">Last used</TableHead>
                    <TableHead className="hidden lg:table-cell">First seen</TableHead>
                    {canAdjust && <TableHead className="w-24" />}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data!.items.map((d) => (
                    <TableRow key={d.device_id}>
                      <TableCell className="max-w-56" title={d.device_id}>
                        <span className="flex items-center gap-2.5">
                          <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary"><Smartphone className="size-3.5" /></span>
                          <span className="truncate font-mono text-xs">{d.device_id}</span>
                        </span>
                      </TableCell>
                      <TableCell>
                        {d.platform ? <Badge variant="outline" className="capitalize">{d.platform}</Badge> : "–"}
                        {d.app_version && <span className="ml-2 text-xs text-muted-foreground">v{d.app_version}</span>}
                      </TableCell>
                      <TableCell className="text-right tabular-nums"><span className="rounded-md bg-muted px-2 py-0.5 text-xs font-semibold">{d.tokens ?? 0}</span></TableCell>
                      <TableCell className="hidden text-xs text-muted-foreground md:table-cell">{d.last_used_at ? new Date(d.last_used_at).toLocaleString() : "–"}</TableCell>
                      <TableCell className="hidden text-xs text-muted-foreground lg:table-cell">{d.created_at ? new Date(d.created_at).toLocaleDateString() : "–"}</TableCell>
                      {canAdjust && <TableCell className="text-right"><AdjustTokens deviceId={d.device_id} balance={d.tokens} /></TableCell>}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableFrame>
          )}
          <Pager basePath="/users" params={{ q }} page={page} pages={Math.max(Math.ceil(data!.total / LIMIT), 1)} />
        </>
      )}
    </>
  );
}
