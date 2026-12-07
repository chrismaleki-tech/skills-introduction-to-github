import { NextResponse } from "next/server";
import { listDemoRequests } from "@/lib/demo-leads";
import { requirePlatformOwnerApi } from "@/lib/platform-admin";

export const dynamic = "force-dynamic";

export async function GET() {
  const gate = await requirePlatformOwnerApi();
  if (gate.response) return gate.response;

  const requests = await listDemoRequests(200);
  return NextResponse.json({
    count: requests.length,
    requests: requests.map((request) => ({
      id: request.id,
      name: request.name,
      email: request.email,
      company: request.company,
      role: request.role,
      teamSize: request.teamSize,
      channel: request.channel,
      createdAt: request.createdAt,
    })),
  });
}
