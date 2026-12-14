import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { BLANK_RUBRIC_NAME, blankRubricDimensions } from "@/lib/blank-rubric";
import { currentUser, isManagerRole } from "@/lib/session";

// POST /api/rubrics — create an org-owned rubric the team can edit from scratch.
// It is not set active. The team chooses that on the library page.

export async function POST() {
  const user = await currentUser();
  if (!isManagerRole(user.role)) {
    return NextResponse.json({ error: "Managers only." }, { status: 403 });
  }

  const rubric = await db.methodology.create({
    data: {
      orgId: user.orgId,
      name: BLANK_RUBRIC_NAME,
      description: "",
      isPreset: false,
      dimensionsJson: JSON.stringify(blankRubricDimensions()),
    },
  });
  return NextResponse.json({ ok: true, id: rubric.id });
}
