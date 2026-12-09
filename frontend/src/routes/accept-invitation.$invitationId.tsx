import { useState } from "react";
import { createFileRoute, Link, redirect, useNavigate } from "@tanstack/react-router";
import { isAxiosError } from "axios";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { postApiAuthOrganizationAcceptInvitation, postApiAuthOrganizationSetActive } from "@/services/organizations";
import { auth } from "@/utils/auth";
import { resetActiveOrgCache } from "@/utils/org";

const invitationIdSchema = z.string().uuid();
const acceptanceSchema = z.object({ invitation: z.object({ organizationId: z.string().min(1) }) });

export const Route = createFileRoute("/accept-invitation/$invitationId")({
  beforeLoad: async ({ params }) => {
    if (!invitationIdSchema.safeParse(params.invitationId).success) return;
    if (!await auth.ensureAuthenticated()) {
      throw redirect({ to: "/login", search: { invite: params.invitationId } });
    }
  },
  component: AcceptInvitation,
});

function AcceptInvitation() {
  const { invitationId } = Route.useParams();
  const navigate = useNavigate();
  const [organizationId, setOrganizationId] = useState<string>();
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");

  async function join() {
    setWorking(true);
    setError("");
    try {
      let id = organizationId;
      if (!id) {
        const { data } = await postApiAuthOrganizationAcceptInvitation({ invitationId });
        id = acceptanceSchema.parse(data).invitation.organizationId;
        setOrganizationId(id);
      }
      await postApiAuthOrganizationSetActive({ organizationId: id });
      resetActiveOrgCache();
      await navigate({ to: "/", replace: true });
    } catch (cause) {
      setError(isAxiosError<{ message?: string }>(cause) && cause.response?.data?.message
        ? cause.response.data.message
        : "Could not open the workspace. Try again.");
      setWorking(false);
    }
  }

  const valid = invitationIdSchema.safeParse(invitationId).success;

  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>Workspace invitation</CardTitle>
          <CardDescription>
            {valid
              ? `Accept the invitation to join using ${auth.getUser()?.email ?? "your signed-in account"}.`
              : "This invitation link is invalid."}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          {valid ? (
            <div className="flex flex-wrap gap-2">
              <Button disabled={working} onClick={() => void join()}>
                {working ? "Opening workspace…" : organizationId ? "Open workspace" : "Accept invitation"}
              </Button>
              <Button variant="ghost" disabled={working} onClick={() => void auth.logout(invitationId)}>Use another account</Button>
            </div>
          ) : (
            <Button asChild><Link to="/">Return to the app</Link></Button>
          )}
        </CardContent>
      </Card>
    </main>
  );
}
