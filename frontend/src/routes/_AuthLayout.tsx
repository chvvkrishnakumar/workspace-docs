import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { getStoredUser } from "@/lib/auth-storage";

export const Route = createFileRoute("/_AuthLayout")({
  beforeLoad: async ({ location }) => {
    const isHomeRoute = location.pathname === "/home";

    // If the user is already authenticated, bounce them off auth pages (login),
    // but still allow the public landing page at /home. A fast local check is
    // fine here — the guarded side (_MainLayout) does the authoritative check.
    if (getStoredUser() && !isHomeRoute) {
      throw redirect({ to: "/" });
    }
  },
  component: RouteComponent,
});

function RouteComponent() {
  return (
    <div className="min-h-screen w-full">
      <Outlet />
    </div>
  );
}
