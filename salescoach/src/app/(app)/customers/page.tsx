import { PageHeader } from "@/components/ui";
import { scopeFromParams, withScope } from "./customer-context";
import { CustomerWorkspace } from "./customer-workspace";

export default async function CustomersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const scope = scopeFromParams(await searchParams);
  return (
    <div>
      <PageHeader
        title="Customers"
        subtitle="Review the account and the people involved before you practice the next conversation."
      />
      <CustomerWorkspace key={withScope("/customers", scope)} initialScope={scope} />
    </div>
  );
}
