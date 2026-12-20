import { notFound } from "next/navigation";
import { customerContextEnabled } from "@/lib/customer-context/config";
import { currentUser } from "@/lib/session";

export default async function CustomersLayout({ children }: { children: React.ReactNode }) {
  const user = await currentUser();
  if (user.removedAt || !customerContextEnabled(user.orgId, user.org.slug)) notFound();
  return children;
}
