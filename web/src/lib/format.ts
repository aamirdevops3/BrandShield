export function titleCase(value: string | null | undefined): string {
  if (!value) return "";
  return value
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

export function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric" }).format(date);
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

export function timeAgo(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value).getTime();
  if (Number.isNaN(date)) return "—";
  const diff = Date.now() - date;
  const future = diff < 0;
  const abs = Math.abs(diff);
  const minutes = Math.round(abs / 60_000);
  const hours = Math.round(abs / 3_600_000);
  const days = Math.round(abs / 86_400_000);
  const text = minutes < 1 ? "just now" : minutes < 60 ? `${minutes}m` : hours < 24 ? `${hours}h` : `${days}d`;
  if (text === "just now") return text;
  return future ? `in ${text}` : `${text} ago`;
}

export function formatMinutes(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined || !Number.isFinite(minutes)) return "—";
  if (minutes < 1) return "<1m";
  if (minutes < 60) return `${Math.round(minutes)}m`;
  if (minutes < 60 * 48) return `${(minutes / 60).toFixed(1)}h`;
  return `${(minutes / 1440).toFixed(1)}d`;
}

export function formatBytes(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return "0 MB";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function percent(value: number | null | undefined): string {
  if (value === null || value === undefined) return "—";
  return `${Math.round(value)}%`;
}

export function formatSafeHref(value: string | null | undefined): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
    return url.toString();
  } catch {
    return undefined;
  }
}

export function pluralize(count: number, singular: string, plural?: string): string {
  return `${count} ${count === 1 ? singular : (plural ?? `${singular}s`)}`;
}

export function truncate(value: string | null | undefined, length = 90): string {
  if (!value) return "";
  return value.length > length ? `${value.slice(0, length)}…` : value;
}

export function initials(name: string | null | undefined): string {
  if (!name) return "?";
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join("");
}

export const statusLabels: Record<string, string> = {
  pending: "Pending review",
  confirmed: "Confirmed for investigation",
  false_positive: "False positive",
  authorized: "Authorised use",
  needs_info: "Needs more information",
  duplicate: "Duplicate",
  escalated: "Escalated",
  closed: "Closed",
  draft: "Draft",
  emailed: "Takedown Request Sent",
  email_failed: "Email failed",
  approved: "Approved",
  submitted: "Submitted",
  submission_unconfirmed: "Submission unconfirmed",
  acknowledged: "Acknowledged",
  more_info_requested: "More information requested",
  action_taken: "Action taken",
  rejected: "Rejected",
  high: "High",
  medium: "Medium",
  low: "Low",
  active: "Active",
  trialing: "Trialing",
  suspended: "Suspended",
  cancelled: "Cancelled",
  past_due: "Past due",
  ready: "Ready",
  processing: "Processing",
  failed: "Failed",
  health: "Healthy",
  copyright: "Copyright",
  trademark: "Trademark",
  counterfeit: "Counterfeit",
  other: "Other",
  copyright_owner: "Copyright owner",
  authorized_agent: "Authorised agent",
  trademark_owner: "Trademark owner",
};

export function label(value: string | null | undefined): string {
  if (!value) return "—";
  return statusLabels[value] ?? titleCase(value);
}

export function includesQuery(haystack: (string | null | undefined)[], query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return haystack.some((value) => (value ?? "").toLowerCase().includes(needle));
}
