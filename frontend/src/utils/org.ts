/**
 * Imperative organization helpers for route guards (`beforeLoad` runs outside
 * React, so it can't use the org hooks). Resolves the session's active
 * organization; the result is cached for the app's lifetime so guards are cheap.
 * Call `resetActiveOrgCache()` after creating/switching/leaving an org.
 */
import {
  getApiAuthOrganizationGetFullOrganization,
  getApiAuthOrganizationList,
  postApiAuthOrganizationSetActive,
} from "@/services/organizations";
import type { GetApiAuthOrganizationGetFullOrganization200Data } from "@/services/hooks.schemas";

export type ActiveOrg = GetApiAuthOrganizationGetFullOrganization200Data;

let activeOrgCheck: Promise<ActiveOrg | null> | null = null;

async function fetchActiveOrg(): Promise<ActiveOrg | null> {
  try {
    const res = await getApiAuthOrganizationGetFullOrganization();
    if (res?.data) return res.data;

    // Recover sessions created before their first organization was activated.
    const { data: memberships = [] } = await getApiAuthOrganizationList();
    const organizationId = memberships.length === 1 ? memberships[0].id : undefined;
    if (!organizationId) return null;

    await postApiAuthOrganizationSetActive({ organizationId });
    return (await getApiAuthOrganizationGetFullOrganization()).data ?? null;
  } catch {
    // No active org / transient error → treat as "no org" for guarding.
    return null;
  }
}

/** Returns the active organization (with members) or null. Cached; `force` bypasses. */
export function ensureActiveOrg(force = false): Promise<ActiveOrg | null> {
  if (force) activeOrgCheck = null;
  if (activeOrgCheck) return activeOrgCheck;

  const pending = fetchActiveOrg().then((org) => {
    if (!org && activeOrgCheck === pending) activeOrgCheck = null;
    return org;
  });
  activeOrgCheck = pending;
  return pending;
}

/** Drop the cached active-org check (after create/switch/leave). */
export function resetActiveOrgCache(): void {
  activeOrgCheck = null;
}
