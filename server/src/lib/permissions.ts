import { config } from "../config";

export const ROLES =["owner", "manager", "reviewer", "legal_approver", "viewer"] as const;
export type Role = (typeof ROLES)[number];

export const ACTIONS = [
  "org.view",
  "org.manage",
  "members.view",
  "members.manage",
  "billing.view",
  "billing.manage",
  "brands.view",
  "brands.manage",
  "authorizations.manage",
  "assets.view",
  "assets.manage",
  "scans.view",
  "scans.manage",
  "matches.view",
  "matches.review",
  "evidence.view",
  "evidence.manage",
  "requests.view",
  "requests.prepare",
  "reports.view",
  "reports.export",
  "audit.view",
] as const;
export type Action = (typeof ACTIONS)[number];

const VIEW_ACTIONS: Action[] = [
  "org.view",
  "members.view",
  "brands.view",
  "assets.view",
  "scans.view",
  "matches.view",
  "evidence.view",
  "requests.view",
];

const MATRIX: Record<Role, Set<Action>> = {
  owner: new Set(ACTIONS),
  manager: new Set([
    ...VIEW_ACTIONS,
    "org.manage",
    "members.manage",
    "billing.view",
    "brands.manage",
    "authorizations.manage",
    "assets.manage",
    "scans.manage",
    "matches.review",
      "evidence.manage",
    "requests.prepare",
    "reports.view",
    "reports.export",
    "audit.view",
    ]),
  reviewer: new Set([
    ...VIEW_ACTIONS,
    "scans.manage",
    "matches.review",
      "evidence.manage",
    "reports.view",
    "reports.export",
  ]),
  legal_approver: new Set([
    ...VIEW_ACTIONS,
      "reports.view",
    "reports.export",
    "audit.view",
  ]),
  viewer: new Set(VIEW_ACTIONS),
};

// Reviewers can create takedown requests (the Detection Review "send to takedown" action).
MATRIX.reviewer.add("requests.prepare");

export function can(role: Role, action: Action): boolean {
  return MATRIX[role]?.has(action) ?? false;
}

export function permissionsFor(role: Role): Action[] {
  return [...(MATRIX[role] ?? new Set())];
}

export const ROLE_LABELS: Record<Role, string> = config.singleCompany
  ? { owner: "Admin", manager: "Admin", reviewer: "User", legal_approver: "Admin", viewer: "User" }
  : {
      owner: "Brand Owner",
      manager: "Brand Manager",
      reviewer: "Reviewer / Analyst",
      legal_approver: "Legal Approver",
      viewer: "Read-only Viewer",
    };

/** Roles an admin may assign through invitations / member updates. */
export const ASSIGNABLE_ROLES: readonly [string, ...string[]] = config.singleCompany
  ? ["admin", "user"]
  : [...ROLES];

/** Convert an assignable role from the API ("admin"/"user") into the stored role. */
export function toStoredRole(role: string): Role {
  if (config.singleCompany) return role === "admin" ? "owner" : "reviewer";
  return role as Role;
}

export const ROLE_DESCRIPTIONS: Record<Role, string> = {
  owner: "Full access, including billing, members and tenant ownership.",
  manager: "Manage brands, assets, scans, detection reviews and takedown requests. Cannot change billing.",
  reviewer: "Review detections and send them to takedown. Cannot manage members or billing.",
  legal_approver: "Read-only access to detections, takedown requests and reports.",
  viewer: "Read-only access to dashboards, detections, takedown requests and reports.",
};
