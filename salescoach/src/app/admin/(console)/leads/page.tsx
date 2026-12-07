import Link from "next/link";
import { DemoRequestsTable } from "@/components/admin/demo-requests-table";
import { listDemoRequests } from "@/lib/demo-leads";

export const dynamic = "force-dynamic";

export default async function AdminDemoRequestsPage() {
  const requests = await listDemoRequests(200);

  return (
    <main>
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Demo requests</h1>
          <p className="mt-1 text-sm text-muted">
            {requests.length} from the homepage form, newest first. Stored in the same database as the rest of this
            dashboard.
          </p>
        </div>
        <Link href="/admin" className="text-sm text-brand hover:underline">
          Overview
        </Link>
      </div>
      <DemoRequestsTable rows={requests} />
    </main>
  );
}
