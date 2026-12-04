import type { Role } from "./lib/permissions";

export interface AuthUser {
  id: string;
  email: string;
  displayName: string;
  isPlatformAdmin: boolean;
  emailVerifiedAt: string | null;
  mfaEnabled: boolean;
  status: string;
}

export interface TenantSettings {
  notifyHighPriority?: boolean;
  notifyWeeklyDigest?: boolean;
  matchThresholdHigh?: number;
  matchThresholdMedium?: number;
  senderName?: string;
  senderEmail?: string;
}

export interface TenantContext {
  id: string;
  name: string;
  slug: string;
  planId: string;
  planName: string;
  status: string;
  role: Role;
  settings: TenantSettings;
  trialEndsAt: string | null;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
      tenant?: TenantContext;
      requestId: string;
    }
  }
}

export type RequestStatus =
  | "draft"
  | "ready_for_approval"
  | "approved"
  | "submitted"
  | "submission_unconfirmed"
  | "acknowledged"
  | "more_info_requested"
  | "action_taken"
  | "rejected"
  | "closed";

export const REQUEST_STATUS_LABELS: Record<RequestStatus, string> = {
  draft: "Draft",
  ready_for_approval: "Ready for approval",
  approved: "Approved",
  submitted: "Submitted",
  submission_unconfirmed: "Submission unconfirmed",
  acknowledged: "Acknowledged",
  more_info_requested: "More information requested",
  action_taken: "Action taken",
  rejected: "Rejected",
  closed: "Closed",
};

export type CaseStatus =
  | "open"
  | "investigating"
  | "preparing_request"
  | "awaiting_response"
  | "resolved"
  | "closed";

export const CASE_STATUS_LABELS: Record<CaseStatus, string> = {
  open: "Open",
  investigating: "Investigating",
  preparing_request: "Preparing request",
  awaiting_response: "Awaiting response",
  resolved: "Resolved",
  closed: "Closed",
};

export type ReviewStatus =
  | "pending"
  | "confirmed"
  | "false_positive"
  | "authorized"
  | "needs_info"
  | "duplicate"
  | "escalated";

export const REVIEW_STATUS_LABELS: Record<ReviewStatus, string> = {
  pending: "Pending review",
  confirmed: "Confirmed for investigation",
  false_positive: "False positive",
  authorized: "Authorized use",
  needs_info: "Needs more information",
  duplicate: "Duplicate",
  escalated: "Escalated",
};

export type Priority = "high" | "medium" | "low";
