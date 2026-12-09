import { Building2, Check, ChevronsUpDown } from "lucide-react";
import { useRouter } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useOrg } from "@/lib/org-context";

/**
 * Active-organization picker for multi-org users. Switching sets the active org
 * server-side; `setActiveOrg` then invalidates every query so all tenant-scoped
 * data refetches in place under the new org — no page reload, no blank flash.
 */
export function OrgSwitcher() {
  const router = useRouter();
  const { memberships, activeOrg, activeOrgId, setActiveOrg, isLoading } = useOrg();

  if (isLoading) {
    return (
      <div className="h-9 w-full animate-pulse rounded-md bg-muted" aria-hidden />
    );
  }
  if (memberships.length === 0) return null;

  const switchTo = async (id: string) => {
    if (id === activeOrgId) return;
    if (router.state.location.pathname.startsWith("/documents/")) {
      await router.navigate({ to: "/" });
      if (router.state.location.pathname !== "/") return;
    }
    // React Query keeps showing current data while it refetches, so the UI
    // updates in place rather than unmounting to a blank screen.
    await setActiveOrg(id);
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" className="w-full justify-between">
          <span className="flex min-w-0 items-center gap-2">
            <Building2 className="h-4 w-4 shrink-0" />
            <span className="truncate">{activeOrg?.name ?? "Select organization"}</span>
          </span>
          <ChevronsUpDown className="h-4 w-4 opacity-50" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56">
        <DropdownMenuLabel>Organizations</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {memberships.map((org) => (
          <DropdownMenuItem
            key={org.id}
            onClick={() => org.id && switchTo(org.id)}
            className="justify-between"
          >
            <span className="truncate">{org.name}</span>
            {org.id === activeOrgId && <Check className="h-4 w-4" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
