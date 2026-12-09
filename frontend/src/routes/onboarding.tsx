import { createFileRoute, redirect } from "@tanstack/react-router";
import { auth } from "@/utils/auth";
import { ensureActiveOrg } from "@/utils/org";
import { OnboardingPage } from "@/modules/organization";

export const Route = createFileRoute("/onboarding")({
  beforeLoad: async ({ location }) => {
    const user = await auth.ensureAuthenticated();
    if (!user) {
      throw redirect({ to: "/home", search: { redirect: location.pathname } });
    }
    // Already in an org → no need to onboard.
    const org = await ensureActiveOrg();
    if (org) throw redirect({ to: "/" });
  },
  component: OnboardingPage,
});
