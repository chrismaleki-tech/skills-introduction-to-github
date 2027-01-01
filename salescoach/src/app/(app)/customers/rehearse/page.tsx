import { LinkButton, PageHeader } from "@/components/ui";
import { voiceAvailable } from "@/lib/roleplay";
import { scopeFromParams, withScope } from "../customer-context";
import { CustomerRehearsal } from "../customer-rehearsal";

export default async function CustomerRehearsalPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const scope = scopeFromParams(await searchParams);
  return (
    <div>
      <PageHeader
        title="Create from customer"
        subtitle="Choose who to practice with, review the briefing, then start a spoken or typed practice call."
        actions={<LinkButton href={withScope("/customers", scope)} variant="secondary">Back to Customers</LinkButton>}
      />
      <CustomerRehearsal key={withScope("/customers/rehearse", scope)} initialScope={scope} voiceEnabled={voiceAvailable()} />
    </div>
  );
}
