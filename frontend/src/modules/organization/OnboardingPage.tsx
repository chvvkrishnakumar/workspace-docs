import { useNavigate } from "@tanstack/react-router";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { auth } from "@/utils/auth";
import { CreateOrganizationForm } from "./CreateOrganizationForm";

/**
 * Shown to a logged-in user who has no active organization yet. They create one
 * (becoming its owner) — or accept an invite from the link in their email
 * (handled by the /accept-invitation route).
 */
export function OnboardingPage() {
  const navigate = useNavigate();

  return (
    <div className="flex min-h-screen w-full items-center justify-center bg-background p-6">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>Create your organization</CardTitle>
          <CardDescription>
            Create a workspace, or open an invitation link from a workspace owner to join an existing one.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <CreateOrganizationForm
            onCreated={() => navigate({ to: "/", replace: true })}
          />
          <Button
            variant="ghost"
            className="w-full text-muted-foreground"
            onClick={() => auth.logout()}
          >
            Sign out
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
