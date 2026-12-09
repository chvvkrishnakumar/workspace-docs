import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { AuthPage } from "@/modules/auth";

export const Route = createFileRoute("/_AuthLayout/login")({
  validateSearch: (search): { invite?: string } => ({
    invite: z.string().uuid().optional().catch(undefined).parse(search.invite),
  }),
  component: LoginPage,
});

function LoginPage() {
  return <AuthPage invitationId={Route.useSearch().invite} />;
}
