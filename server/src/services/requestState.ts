import { RequestStatus } from "../types";

const TRANSITIONS: Record<RequestStatus, RequestStatus[]> = {
  draft: ["ready_for_approval", "closed"],
  ready_for_approval: ["approved", "draft", "closed"],
  approved: ["draft", "closed"],
  submitted: ["acknowledged", "more_info_requested", "action_taken", "rejected", "closed"],
  submission_unconfirmed: ["submitted", "acknowledged", "more_info_requested", "action_taken", "rejected", "closed"],
  acknowledged: ["more_info_requested", "action_taken", "rejected", "closed"],
  more_info_requested: ["acknowledged", "action_taken", "rejected", "closed"],
  action_taken: ["closed"],
  rejected: ["closed", "draft"],
  closed: ["draft"],
};

export function canTransition(from: RequestStatus, to: RequestStatus): boolean {
  return TRANSITIONS[from]?.includes(to) ?? false;
}

export function allowedNext(from: RequestStatus): RequestStatus[] {
  return TRANSITIONS[from] ?? [];
}

/** Outcomes that can never be reached through the generic status endpoint. */
export function requiresApproval(from: RequestStatus, to: RequestStatus): boolean {
  return to === "approved" && from === "ready_for_approval";
}

export function requiresSubmissionRecord(from: RequestStatus, to: RequestStatus): boolean {
  return to === "submitted" || (to === "submission_unconfirmed" && from === "approved");
}

const TERMINAL: RequestStatus[] = ["closed"];

export function isTerminal(status: RequestStatus): boolean {
  return TERMINAL.includes(status);
}

export const OUTCOME_STATUSES: RequestStatus[] = [
  "acknowledged",
  "more_info_requested",
  "action_taken",
  "rejected",
  "closed",
];
