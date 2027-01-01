import Link from "next/link";
import { DemoRequestsTable } from "@/components/admin/demo-requests-table";
import { countDemoRequests, demoRequestSummary, listDemoRequests } from "@/lib/demo-leads";

export const dynamic = "force-dynamic";

export default async function AdminDemoRequestsPage() {
  const [requests, total] = await Promise.all([listDemoRequests(), countDemoRequests()]);

  return (
    <main>
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Demo requests</h1>
          <p className="mt-1 text-sm text-muted">{demoRequestSummary(requests.length, total)}</p>
        </div>
        <Link href="/admin" className="text-sm text-brand hover:underline">
          Overview
        </Link>
      </div>
      <DemoRequestsTable rows={requests} />
    </main>
  );
}
