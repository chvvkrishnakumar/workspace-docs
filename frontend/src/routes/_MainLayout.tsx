import { createFileRoute, Outlet, redirect, Link, useRouter } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { FileText, LogOut, User } from "lucide-react";
import { ThemeToggle } from "@/components/theme-toggle";
import { auth } from "@/utils/auth";
import { ensureActiveOrg } from "@/utils/org";
import { OrgProvider, useOrg } from "@/lib/org-context";
import { OrgSwitcher } from "@/modules/organization";
import { InviteWorkspaceMember } from "@/modules/organization/InviteWorkspaceMember";

const APP_NAME = import.meta.env.VITE_APP_NAME || "Workspace Docs";

function initials(name?: string, email?: string) {
  const base = name?.trim() || email?.trim() || "?";
  return base
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join("");
}

export const Route = createFileRoute("/_MainLayout")({
  beforeLoad: async ({ location }) => {
    // Validate the session against the server rather than trusting
    // localStorage — a stale/forged `user` key must not grant access.
    const user = await auth.ensureAuthenticated();

    if (!user) {
      throw redirect({
        to: "/home",
        search: { redirect: location.pathname },
      });
    }

    // Tenant guard: the app requires an active organization. Users without one
    // are sent to onboarding to create or join an org.
    const org = await ensureActiveOrg();
    if (!org) {
      throw redirect({ to: "/onboarding" });
    }

    return { auth: { isAuthenticated: true, user } };
  },
  component: RouteComponent,
});

function RouteComponent() {
  const { auth } = Route.useRouteContext();
  return <OrgProvider key={auth.user.id} userId={auth.user.id}><WorkspaceLayout /></OrgProvider>;
}

function WorkspaceLayout() {
  const user = auth.getUser();
  const { role, roles, activeOrgId } = useOrg();
  const router = useRouter();

  async function signOut() {
    // Let the editor finish or confirm discarding changes before ending the session.
    await router.navigate({ to: "/home" });
    if (router.state.location.pathname === "/home") await auth.logout();
  }

  return (
    <div className="flex h-dvh w-full flex-col overflow-hidden bg-background md:flex-row">
      <aside className="flex w-full shrink-0 flex-wrap items-center border-b bg-muted/30 md:w-60 md:flex-col md:flex-nowrap md:items-stretch md:overflow-hidden md:border-r md:border-b-0">
        <div className="flex h-14 shrink-0 items-center justify-between gap-3 px-4 md:border-b">
          <span className="font-semibold">{APP_NAME}</span>
          <ThemeToggle />
        </div>

        <div className="min-w-0 flex-1 p-2 md:flex-none md:shrink-0 md:border-b md:p-3">
          <OrgSwitcher />
        </div>

        <nav className="order-last flex w-full gap-1 px-2 pb-2 md:order-none md:block md:flex-1 md:space-y-1 md:overflow-y-auto md:p-3">
          <Link
            to="/"
            activeOptions={{ exact: true }}
            className="flex items-center gap-2 rounded-md px-3 py-2 text-sm text-muted-foreground hover:bg-accent hover:text-accent-foreground [&.active]:bg-accent [&.active]:text-accent-foreground"
          >
            <FileText className="h-4 w-4" />
            Documents
          </Link>
          <Link
            to="/profile"
            className="flex items-center gap-2 rounded-md px-3 py-2 text-sm text-muted-foreground hover:bg-accent hover:text-accent-foreground [&.active]:bg-accent [&.active]:text-accent-foreground"
          >
            <User className="h-4 w-4" />
            Profile
          </Link>
          {activeOrgId && (roles.includes("owner") || roles.includes("admin")) && (
            <InviteWorkspaceMember key={activeOrgId} organizationId={activeOrgId} />
          )}
        </nav>

        <div className="shrink-0 p-2 md:space-y-2 md:border-t md:p-3">
          {user && (
            <div className="hidden items-center gap-2 px-1 md:flex">
              <Avatar className="h-8 w-8">
                <AvatarFallback>{initials(user.name, user.email)}</AvatarFallback>
              </Avatar>
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">
                  {user.name || user.email}
                </p>
                {user.name && (
                  <p className="truncate text-xs text-muted-foreground">
                    {user.email}
                  </p>
                )}
              </div>
              {role && (
                <Badge variant="secondary" className="ml-auto capitalize">
                  {role}
                </Badge>
              )}
            </div>
          )}
          <Button
            variant="ghost"
            className="size-9 justify-center text-muted-foreground md:w-full md:justify-start"
            aria-label="Sign out"
            onClick={() => void signOut()}
          >
            <LogOut className="h-4 w-4 md:mr-2" />
            <span className="hidden md:inline">Sign out</span>
          </Button>
        </div>
      </aside>

      <main className="min-h-0 min-w-0 flex-1 overflow-auto p-4 sm:p-6">
        <Outlet />
      </main>
    </div>
  );
}
