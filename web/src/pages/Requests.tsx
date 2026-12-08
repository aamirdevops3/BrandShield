import React, { useEffect, useState } from "react";
import { MatchScore } from "../components/MatchScore";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowRight, FileSignature, Mail, Trash2, TriangleAlert } from "lucide-react";
import { Button, Card, EmptyState, InfoNote, LoadingBlock, MockBadge, PageHeader, SearchInput, StatusBadge } from "../components/ui";
import { useApiQuery } from "../lib/useApiQuery";
import { timeAgo } from "../lib/format";
import { api, ApiError } from "../lib/api";
import { useToast } from "../lib/toast";
import { useSession } from "../lib/session";

interface RequestsConfig {
  emailConfigured: boolean;
  recipient: string;
  setupHint: string;
}

interface RequestRow {
  id: string;
  status: "pending" | "emailed" | "email_failed";
  found_url: string;
  domain: string;
  score: number;
  source: "auto" | "reviewer";
  match_id: string;
  scan_id: string | null;
  recipient_email: string | null;
  emailed_at: string | null;
  email_error: string | null;
  created_at: string;
  brand_name: string;
  asset_title: string;
  is_mock: number | boolean;
}

interface RequestsResponse {
  requests: RequestRow[];
  counts: { total: number; pending: number; emailed: number; email_failed: number };
  limit: number;
  offset: number;
}

export default function Requests() {
  const [searchParams, setSearchParams] = useSearchParams();
  const status = searchParams.get("status") ?? "";
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const { toast } = useToast();
  const { can } = useSession();
  const [retrying, setRetrying] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(search.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  const query = new URLSearchParams();
  if (status) query.set("status", status);
  if (debounced) query.set("q", debounced);
  query.set("limit", "100");
  const requests = useApiQuery<RequestsResponse>(`/requests?${query.toString()}`, [status, debounced]);
  const config = useApiQuery<RequestsConfig>("/requests/config");

  const counts = requests.data?.counts ?? { total: 0, pending: 0, emailed: 0, email_failed: 0 };
  const rows = requests.data?.requests ?? [];
  const canSend = can("requests.prepare");
  const needsSending = counts.pending + counts.email_failed;

  const setFilter = (key: string, value: string) => {
    const next = new URLSearchParams(searchParams);
    if (value) next.set(key, value);
    else next.delete(key);
    setSearchParams(next);
  };

  const retryAll = async () => {
    setRetrying(true);
    try {
      const result = await api<{ attempted: number; sent: number; failed: number; error: string | null }>("/requests/email-pending", { method: "POST" });
      if (result.attempted === 0) {
        toast("Nothing to send. There are no pending or failed requests.", "info");
      } else if (result.failed === 0) {
        toast(`Sent ${result.sent} takedown request${result.sent === 1 ? "" : "s"} to your mailbox.`);
      } else {
        toast(
          `Sent ${result.sent} of ${result.attempted}. ${result.failed} failed${result.error ? `: ${result.error}` : "."} Fix the email settings and try again.`,
          "error",
        );
      }
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not retry the pending requests.", "error");
    } finally {
      setRetrying(false);
      void requests.refresh();
      void config.refresh();
    }
  };

  const deleteRequest = async (request: RequestRow) => {
    if (!window.confirm(`Delete the takedown request for "${request.asset_title}" (${request.domain})?\n\nThe detection returns to Detection review as pending. An email that was already sent cannot be recalled.`)) return;
    setDeletingId(request.id);
    try {
      await api(`/requests/${request.id}`, { method: "DELETE" });
      toast("Takedown request deleted.");
      void requests.refresh();
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not delete the request.", "error");
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Takedown requests"
        title="Takedown requests"
        description={
          <>
            Each request is one detection, emailed to {config.data?.recipient ? <strong>{config.data.recipient}</strong> : "the owner's private mailbox"}.
            Each is also submitted to the takedown Google Form automatically.
          </>
        }
        actions={
          canSend && (
            <Button tone="secondary" loading={retrying} disabled={needsSending === 0} onClick={retryAll}>
              <Mail className="h-4 w-4" aria-hidden /> Send pending / retry failed{needsSending > 0 ? ` (${needsSending})` : ""}
            </Button>
          )
        }
      />

      {config.data && !config.data.emailConfigured && (
        <InfoNote tone="amber" title="Email is not set up yet" icon={<TriangleAlert className="h-3.5 w-3.5" aria-hidden />}>
          {config.data.setupHint} Requests are still saved. They show as Email failed until SMTP_USER and SMTP_PASS are set in the server .env file;
          after that, use Send pending / retry failed (or resend one request) and they will be emailed.
        </InfoNote>
      )}

      <div className="grid gap-3 sm:grid-cols-3">
        {[
          ["Pending", counts.pending, "Created, waiting to be emailed", "pending"],
          ["Emailed", counts.emailed, "Delivered to the owner's mailbox", "emailed"],
          ["Email failed", counts.email_failed, "Saved, not sent. Fix email settings, then resend", "email_failed"],
        ].map(([title, value, detail, key]) => (
          <button
            key={String(key)}
            type="button"
            onClick={() => setFilter("status", status === key ? "" : String(key))}
            aria-pressed={status === key}
            className="text-left"
          >
            <Card className={`h-full p-4 card-hover ${status === key ? "ring-2 ring-brand-400" : ""}`}>
              <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">{title}</p>
              <p className={`mt-1 text-2xl font-semibold tabular-nums ${key === "email_failed" && Number(value) > 0 ? "text-red-700" : "text-ink-900"}`}>{value}</p>
              <p className="mt-1 text-[9px] leading-relaxed text-slate-400">{detail}</p>
            </Card>
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <select className="field w-auto" value={status} onChange={(event) => setFilter("status", event.target.value)} aria-label="Filter by status">
          <option value="">All statuses ({counts.total})</option>
          <option value="pending">Pending</option>
          <option value="emailed">Emailed</option>
          <option value="email_failed">Email failed</option>
        </select>
        <SearchInput value={search} onChange={setSearch} placeholder="Search requests…" className="w-full sm:w-64" />
      </div>

      {requests.error ? (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">{requests.error}</div>
      ) : requests.loading && !requests.data ? (
        <LoadingBlock label="Loading requests…" />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<FileSignature className="h-6 w-6" aria-hidden />}
          title="No takedown requests match"
          description="Exact-match detections on any platform are turned into requests automatically."
          action={<Link to="/detections"><Button size="sm">Open detection review</Button></Link>}
        />
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="table-base w-full table-fixed min-w-[900px] [&_td]:px-3 [&_th]:px-3">
              <thead>
                <tr>
                  <th className="w-10">#</th>
                  <th className="w-[14%]">Brand</th>
                  <th className="w-[20%]">Asset</th>
                  <th className="w-[16%]">Domain</th>
                  <th className="w-16">Score</th>
                  <th className="w-28">Status</th>
                  <th className="w-24">Source</th>
                  <th className="w-20">Time</th>
                  <th className="w-20" />
                </tr>
              </thead>
              <tbody>
                {rows.map((request, index) => (
                  <tr key={request.id}>
                    <td className="text-xs font-semibold tabular-nums text-slate-500">{index + 1}</td>
                    <td className="truncate text-xs">{request.brand_name}</td>
                    <td>
                      <div className="flex items-center gap-1.5">
                        <Link to={`/requests/${request.id}`} className="block truncate text-xs font-semibold text-ink-900 hover:text-brand-700">{request.asset_title}</Link>
                        {request.is_mock ? <MockBadge /> : null}
                      </div>
                    </td>
                    <td className="truncate text-xs text-slate-600" title={request.found_url}>{request.domain}</td>
                    <td className="text-sm font-bold tabular-nums text-ink-900">{Math.round(request.score)}%</td>
                    <td>
                      <StatusBadge value={request.status} />
                      {request.status === "email_failed" && request.email_error && (
                        <p className="mt-1 max-w-48 truncate text-[9px] text-red-700" title={request.email_error}>{request.email_error}</p>
                      )}
                    </td>
                    <td className="text-xs text-slate-600">{request.source === "auto" ? "Automatic" : "Reviewer"}</td>
                    <td className="text-[10px] text-slate-400">{timeAgo(request.emailed_at ?? request.created_at)}</td>
                    <td className="whitespace-nowrap text-right">
                      {canSend && (
                        <button
                          type="button"
                          onClick={() => void deleteRequest(request)}
                          disabled={deletingId === request.id}
                          aria-label={`Delete request for ${request.asset_title}`}
                          title="Delete this request"
                          className="inline-flex rounded p-1 text-slate-400 hover:text-red-700 disabled:opacity-40"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden />
                        </button>
                      )}
                      <Link to={`/requests/${request.id}`} aria-label={`Open request for ${request.asset_title}`} className="inline-flex rounded p-1 text-slate-400 hover:text-brand-700">
                        <ArrowRight className="h-3.5 w-3.5" aria-hidden />
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Card className="p-5">
        <div className="flex items-start gap-3">
          <span className="rounded-lg bg-brand-50 p-2 text-brand-700"><Mail className="h-4 w-4" aria-hidden /></span>
          <div>
            <h3 className="text-xs font-semibold text-ink-900">How requests are created</h3>
            <p className="mt-1 text-[11px] leading-relaxed text-slate-500">
              After a scan, a detection scoring <MatchScore /> becomes a request automatically. Anything below <MatchScore /> is discarded. Requests are emailed to {config.data?.recipient ?? "your mailbox"} and submitted to the takedown Google Form, and a
              sent email or form is not proof that anything was removed.
            </p>
          </div>
        </div>
      </Card>
    </div>
  );
}
