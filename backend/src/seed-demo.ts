import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { db, pg } from "./db";
import { member, organization, user } from "./db/schema";
import { auth } from "./lib/auth";

const demoUsers = [
  { name: "Alex Rivera", email: "alex@example.test", role: "owner" },
  { name: "Sam Carter", email: "sam@example.test", role: "member" },
];

async function seed() {
  if (process.env.NODE_ENV === "production") throw new Error("Demo seeding is for local development only");
  const slug = "document-editor-demo";
  await db.insert(organization).values({
    id: randomUUID(),
    name: "Editorial Workspace",
    slug,
    createdAt: new Date(),
  }).onConflictDoNothing({ target: organization.slug });

  const workspace = await db.query.organization.findFirst({ where: eq(organization.slug, slug) });
  if (!workspace) throw new Error("Could not load the demo workspace");

  for (const { name, email, role } of demoUsers) {
    const existing = await db.query.user.findFirst({ where: eq(user.email, email) });
    const account = existing ?? (await auth.api.signUpEmail({
      body: { name, email, password: "LocalDemo2026!" },
    })).user;

    const membership = await db.query.member.findFirst({
      where: and(eq(member.userId, account.id), eq(member.organizationId, workspace.id)),
    });
    if (!membership) {
      await db.insert(member).values({
        id: randomUUID(),
        userId: account.id,
        organizationId: workspace.id,
        role,
        createdAt: new Date(),
      });
    }
  }
  console.log("Demo workspace ready for alex@example.test and sam@example.test.");
}

try {
  await seed();
} finally {
  await pg.end();
}
