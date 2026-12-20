import { PageHeader } from "@/components/ui";
import { scopeFromParams, withScope } from "./customer-context";
import { CustomerWorkspace } from "./customer-workspace";

export default async function CustomersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const scope = scopeFromParams(await searchParams);
  return (
    <div>
      <PageHeader
        title="Customers"
        subtitle="Review the account, stakeholders and source evidence before you practice your next conversation."
      />
      <CustomerWorkspace key={withScope("/customers", scope)} initialScope={scope} />
    </div>
  );
}
