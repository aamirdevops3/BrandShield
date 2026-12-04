import React from "react";
import { MatchScore } from "../components/MatchScore";
import { Link } from "react-router-dom";
import {
  ArrowRight,
  ArrowUpRight,
  BadgeCheck,
  Clock3,
  FileSignature,
  Image as ImageIcon,
  Info,
  Radar,
  ScanSearch,
  ShieldCheck,
  TriangleAlert,
} from "lucide-react";
import { Card, CardHeader, EmptyState, InfoNote, LoadingBlock, MockBadge, PageHeader, Progress, StatusBadge } from "../components/ui";
import { DetectionTrend, Donut } from "../components/Charts";
import { useApiQuery } from "../lib/useApiQuery";
import { useSession } from "../lib/session";
import { fileUrl } from "../lib/api";
import { formatDateTime, formatMinutes, percent, timeAgo } from "../lib/format";

interface Overview {
  kpis: Record<string, number | null>;
  series: { day: string; detections: number; confirmed: number }[];
  requestsByStatus: { status: string; count: number }[];
  topDomains: { domain: string; count: number; avg_score: number }[];
  reviewFunnel: { review_status: string; count: number }[];
  scanCoverage: { provider: string; provider_is_mock: number; count: number }[];
  range: { from: string; to: string };
}

function Kpi({
  label,
  value,
  detail,
  icon: Icon,
  tone = "default",
  to,
}: {
  label: string;
  value: string | number;
  detail?: string;
  icon: React.ElementType;
  tone?: "default" | "amber" | "teal";
  to?: string;
}) {
  const content = (
    <Card className={`h-full p-4 ${to ? "card-hover cursor-pointer" : ""}`}>
      <div className="flex items-start justify-between gap-2">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{label}</p>
        <span className={`rounded-lg p-1.5 ${tone === "amber" ? "bg-amber-50 text-amber-700" : tone === "teal" ? "bg-brand-50 text-brand-700" : "bg-slate-100 text-slate-500"}`}>
          <Icon className="h-3.5 w-3.5" aria-hidden />
        </span>
      </div>
      <p className="mt-3 text-2xl font-semibold tracking-tight tabular-nums text-ink-900">{value}</p>
      {detail && <p className="mt-1 text-[10px] leading-relaxed text-slate-500">{detail}</p>}
    </Card>
  );
  return to ? <Link to={to}>{content}</Link> : content;
}

export default function Dashboard() {
  const { current, singleCompany } = useSession();
  const overview = useApiQuery<Overview>("/reports/overview");
  const pending = useApiQuery<any>("/matches?status=pending&limit=4");
  const requests = useApiQuery<any>("/requests?limit=5");
  const scans = useApiQuery<any>("/scans?limit=4");
  const schedules = useApiQuery<any>("/scans/schedules/list");

  if (overview.loading && !overview.data) {
    return (
      <div className="space-y-6">
        <PageHeader eyebrow="Overview" title="Dashboard" description="Loading the latest workspace activity…" />
        <LoadingBlock />
      </div>
    );
  }

  const kpis = overview.data?.kpis ?? {};
  const usage = current?.usage;
  const scanCreditsUsed = Number(usage?.scanCreditsUsed ?? 0);
  const scanCreditsLimit = Number(usage?.scanCreditsLimit ?? 0);
  const storageLimitMb = Number(current?.plan.limits.storageMb ?? 0);
  const storageUsedMb = Number(usage?.storageMb ?? 0);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Overview"
        title={`Good ${new Date().getHours() < 12 ? "morning" : new Date().getHours() < 18 ? "afternoon" : "evening"}, ${current?.tenant.name ?? ""}`}
        description={
          <>
            Candidate matches are leads for human review, not findings of infringement.{" "}
            <Link to="/legal" className="inline-flex items-center gap-0.5 font-semibold text-brand-700 hover:underline">
              Read the limitations <ArrowUpRight className="h-3 w-3" aria-hidden />
            </Link>
          </>
        }
        actions={
          <>
            <Link to="/detections" className="inline-flex h-10 items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold text-ink-800 shadow-sm transition hover:border-slate-400">
              Review queue
              {Number(kpis.pendingReview ?? 0) > 0 && (
                <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">{kpis.pendingReview}</span>
              )}
            </Link>
            <Link to="/scans" className="inline-flex h-10 items-center gap-2 rounded-lg bg-brand-600 px-4 text-sm font-semibold text-white shadow-sm transition hover:bg-brand-700">
              <Radar className="h-4 w-4" aria-hidden /> Run a scan
            </Link>
          </>
        }
      />

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
        <Kpi label="Assets protected" value={Number(kpis.assetsProtected ?? 0)} icon={ImageIcon} detail="Private originals with perceptual hashes" to="/assets" />
        <Kpi label="Candidate matches" value={Number(kpis.candidateMatches ?? 0)} icon={ScanSearch} detail="Similarity leads in this period" to="/detections" />
        <Kpi label="Pending review" value={Number(kpis.pendingReview ?? 0)} icon={Clock3} tone="amber" detail="Awaiting a human decision" to="/detections?status=pending" />
        <Kpi label="Confirmed" value={Number(kpis.confirmedForInvestigation ?? 0)} icon={BadgeCheck} tone="teal" detail="Cleared for investigation (not legal findings)" to="/detections?status=confirmed" />
        <Kpi label="Takedown requests" value={Number(kpis.takedownRequests ?? 0)} icon={FileSignature} detail={`${Number(kpis.takedownEmailed ?? 0)} sent · ${Number(kpis.takedownPending ?? 0) + Number(kpis.takedownFailed ?? 0)} need attention`} to="/requests" />
        <Kpi
          label="Avg review time"
          value={kpis.avgReviewMinutes === null || kpis.avgReviewMinutes === undefined ? "—" : formatMinutes(Number(kpis.avgReviewMinutes))}
          icon={Clock3}
          detail="From detection to human review"
        />
      </div>

      <div className="grid gap-4 xl:grid-cols-[1.65fr_1fr]">
        <Card>
          <CardHeader
            title="Detection trend"
            description="Candidate matches and human confirmations over the last 30 days. Similarity ≠ infringement."
            actions={<span className="text-[10px] text-slate-400">Last 30 days</span>}
          />
          <div className="p-4">
            <DetectionTrend data={overview.data?.series ?? []} />
          </div>
        </Card>
        <Card>
          <CardHeader title="Requests by status" description="Takedown requests emailed to the owner, waiting, or failed to send." />
          <div className="p-5">
            <Donut data={(overview.data?.requestsByStatus ?? []).map((row) => ({ label: row.status, count: row.count }))} />
            <div className="mt-5 grid grid-cols-2 gap-2">
              <Link to="/requests" className="rounded-lg border border-slate-200 px-3 py-2 text-center text-xs font-semibold text-slate-700 hover:border-brand-300 hover:text-brand-800">
                Takedown requests
              </Link>
              <Link to="/detections" className="rounded-lg border border-slate-200 px-3 py-2 text-center text-xs font-semibold text-slate-700 hover:border-brand-300 hover:text-brand-800">
                Detection review
              </Link>
            </div>
          </div>
        </Card>
      </div>

      <div className="grid gap-4 xl:grid-cols-[1.4fr_1fr]">
        <Card>
          <CardHeader
            title="Review queue"
            description="Your highest-scoring unreviewed candidates. Open each comparison before deciding."
            actions={<Link to="/detections" className="text-xs font-semibold text-brand-700 hover:underline">View all</Link>}
          />
          {pending.loading && !pending.data ? (
            <div className="p-5"><LoadingBlock label="Loading review queue…" /></div>
          ) : (pending.data?.matches ?? []).length === 0 ? (
            <div className="p-5">
              <EmptyState
                title="Nothing pending"
                description="New candidate matches will appear here after a scan. Mock scans are clearly labelled."
                action={<Link to="/scans" className="text-xs font-semibold text-brand-700 hover:underline">Run a scan</Link>}
                icon={<ShieldCheck className="h-6 w-6" aria-hidden />}
              />
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {(pending.data?.matches ?? []).map((match: any) => (
                <Link key={match.id} to={`/detections/${match.id}`} className="flex items-center gap-3 px-4 py-3 transition hover:bg-slate-50">
                  <div className="relative h-14 w-12 shrink-0 overflow-hidden rounded-lg bg-slate-100">
                    {fileUrl(match.asset_thumb_key) ? (
                      <img src={fileUrl(match.asset_thumb_key) ?? ""} alt="" className="h-full w-full object-cover" />
                    ) : null}
                    <span className="absolute inset-x-0 bottom-0 bg-ink-950/70 py-0.5 text-center text-[8px] font-semibold text-white">ORIG.</span>
                  </div>
                  <div className="relative h-14 w-12 shrink-0 overflow-hidden rounded-lg bg-slate-100 ring-1 ring-inset ring-slate-200">
                    {fileUrl(match.image_object_key) ? (
                      <img src={fileUrl(match.image_object_key) ?? ""} alt="" className="h-full w-full object-cover" />
                    ) : null}
                    <span className="absolute inset-x-0 bottom-0 bg-ink-950/70 py-0.5 text-center text-[8px] font-semibold text-white">FOUND</span>
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <p className="truncate text-xs font-semibold text-ink-900">{match.asset_title}</p>
                      {match.is_mock ? <MockBadge /> : null}
                    </div>
                    <p className="mt-0.5 truncate text-[10px] text-slate-500">{match.domain} · {match.page_title ?? match.found_url}</p>
                    <p className="mt-0.5 text-[10px] text-slate-400">{timeAgo(match.discovered_at)}</p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className={`text-sm font-bold tabular-nums ${match.priority === "high" ? "text-red-700" : match.priority === "medium" ? "text-amber-700" : "text-slate-500"}`}>{match.score}</p>
                    <p className="text-[9px] uppercase tracking-wide text-slate-400">{match.priority}</p>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </Card>

        <div className="space-y-4">
          {!singleCompany && (
          <Card>
            <CardHeader title="Plan usage" description={current ? `${current.plan.name} · ${current.tenant.status}` : ""} actions={<Link to="/settings/plan" className="text-xs font-semibold text-brand-700 hover:underline">Manage</Link>} />
            <div className="space-y-4 p-5">
              <div>
                <div className="mb-1 flex justify-between text-[11px]">
                  <span className="text-slate-500">Scan credits this month</span>
                  <span className="font-semibold text-ink-900">{scanCreditsUsed} / {scanCreditsLimit}</span>
                </div>
                <Progress value={scanCreditsUsed} max={scanCreditsLimit} />
              </div>
              <div>
                <div className="mb-1 flex justify-between text-[11px]">
                  <span className="text-slate-500">Protected assets</span>
                  <span className="font-semibold text-ink-900">{usage?.assets ?? 0} / {usage?.assetsLimit ?? 0}</span>
                </div>
                <Progress value={Number(usage?.assets ?? 0)} max={Number(usage?.assetsLimit ?? 0)} />
              </div>
              <div>
                <div className="mb-1 flex justify-between text-[11px]">
                  <span className="text-slate-500">Storage</span>
                  <span className="font-semibold text-ink-900">{storageUsedMb} / {storageLimitMb} MB</span>
                </div>
                <Progress value={storageUsedMb} max={storageLimitMb} />
              </div>
              <div>
                <div className="mb-1 flex justify-between text-[11px]">
                  <span className="text-slate-500">Seats</span>
                  <span className="font-semibold text-ink-900">{usage?.seatsIncludingPending ?? 0} / {usage?.seatsLimit ?? 0}</span>
                </div>
                <Progress value={Number(usage?.seatsIncludingPending ?? 0)} max={Number(usage?.seatsLimit ?? 0)} />
              </div>
            </div>
          </Card>
          )}

          <Card>
            <CardHeader title="Scan coverage" description="Only the methods actually used are reported." actions={<Link to="/scans" className="text-xs font-semibold text-brand-700 hover:underline">Scan centre</Link>} />
            <div className="p-5">
              {(overview.data?.scanCoverage ?? []).length === 0 ? (
                <EmptyState title="No scans in this period" description="Run a mock scan to exercise the workflow or inspect a public URL you supply." />
              ) : (
                <ul className="space-y-3">
                  {(overview.data?.scanCoverage ?? []).map((row) => (
                    <li key={`${row.provider}-${row.provider_is_mock}`} className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2">
                        <span className={`h-2 w-2 rounded-full ${row.provider_is_mock ? "bg-orange-400" : "bg-brand-500"}`} aria-hidden />
                        <span className="text-xs text-slate-600">{row.provider} {row.provider_is_mock ? <MockBadge className="ml-1" /> : null}</span>
                      </div>
                      <span className="text-xs font-semibold tabular-nums text-ink-900">{row.count} scans</span>
                    </li>
                  ))}
                </ul>
              )}
              <div className="mt-4 rounded-lg bg-slate-50 px-3 py-2 text-[10px] leading-relaxed text-slate-500">
                {(schedules.data?.schedules ?? []).length} schedule{(schedules.data?.schedules ?? []).length === 1 ? "" : "s"} configured · {Number((scans.data?.scans ?? []).length)} recent scan{(scans.data?.scans ?? []).length === 1 ? "" : "s"}
              </div>
            </div>
          </Card>
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-[1.4fr_1fr]">
        <Card>
          <CardHeader
            title="Recent requests"
            description="Each request is one detection, emailed to the owner and submitted to the takedown Google Form."
            actions={<Link to="/requests" className="text-xs font-semibold text-brand-700 hover:underline">All requests</Link>}
          />
          <div className="overflow-x-auto">
            <table className="table-base">
              <thead>
                <tr>
                  <th>Asset</th>
                  <th>Domain</th>
                  <th>Status</th>
                  <th>When</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {(requests.data?.requests ?? []).length === 0 ? (
                  <tr><td colSpan={5} className="py-8 text-center text-xs text-slate-400">No requests yet. High-scoring detections and reviewer decisions become takedown requests.</td></tr>
                ) : (
                  (requests.data?.requests ?? []).map((request: any) => (
                    <tr key={request.id}>
                      <td>
                        <Link to={`/requests/${request.id}`} className="text-xs font-semibold text-ink-900 hover:text-brand-700">{request.asset_title}</Link>
                        <p className="mt-0.5 max-w-56 truncate text-[10px] text-slate-500">{request.brand_name}</p>
                      </td>
                      <td className="text-xs">{request.domain}</td>
                      <td><StatusBadge value={request.status} /></td>
                      <td className="text-[10px] text-slate-500">{timeAgo(request.emailed_at ?? request.created_at)}</td>
                      <td className="text-right">
                        <Link to={`/requests/${request.id}`} aria-label={`Open request ${request.id}`} className="inline-flex rounded p-1 text-slate-400 hover:text-brand-700">
                          <ArrowRight className="h-3.5 w-3.5" aria-hidden />
                        </Link>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Card>

        <div className="space-y-4">
          <Card className="p-5">
            <div className="flex items-start gap-3">
              <span className="rounded-lg bg-brand-50 p-2 text-brand-700"><ShieldCheck className="h-4 w-4" aria-hidden /></span>
              <div>
                <h3 className="text-xs font-semibold text-ink-900">How detections are routed</h3>
                <p className="mt-1 text-[11px] leading-relaxed text-slate-500">
                  Only detections scoring <MatchScore /> against a protected asset are kept. Those not on social media become a pending takedown request automatically; you press Send email to email it. Matches on social media wait in Detection review for a person to decide. Anything below <MatchScore /> is discarded.
                </p>
                <Link to="/detections" className="mt-2 inline-flex items-center gap-1 text-[11px] font-semibold text-brand-700 hover:underline">
                  Open detection review <ArrowRight className="h-3 w-3" aria-hidden />
                </Link>
              </div>
            </div>
          </Card>
          <Card className="p-5">
            <h3 className="flex items-center gap-2 text-xs font-semibold text-ink-900">
              <TriangleAlert className="h-4 w-4 text-amber-600" aria-hidden /> Reminder
            </h3>
            <p className="mt-1.5 text-[11px] leading-relaxed text-slate-500">
              Takedown requests are emailed to the owner's mailbox and submitted to the takedown Google Form. BrandShield contacts no other platform, and
              cannot guarantee that content is removed.
            </p>
            <Link to="/requests" className="mt-2 inline-flex items-center gap-1 text-[11px] font-semibold text-brand-700 hover:underline">
              Takedown requests <ArrowRight className="h-3 w-3" aria-hidden />
            </Link>
          </Card>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <Card className="p-4">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">False positives</p>
          <p className="mt-1 text-xl font-semibold tabular-nums">{Number(kpis.falsePositives ?? 0)}</p>
          <p className="mt-1 text-[10px] text-slate-500">{percent(kpis.candidateMatches ? (Number(kpis.falsePositives) / Number(kpis.candidateMatches)) * 100 : null)} of reviewed leads in this period.</p>
        </Card>
        <Card className="p-4">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Evidence items</p>
          <p className="mt-1 text-xl font-semibold tabular-nums">{Number(kpis.evidenceItems ?? 0)}</p>
          <p className="mt-1 text-[10px] text-slate-500">Timestamped snapshots with SHA-256 hashes.</p>
        </Card>
        <Card className="p-4">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Emailed requests</p>
          <p className="mt-1 text-xl font-semibold tabular-nums">{Number(kpis.takedownEmailed ?? 0)}</p>
          <p className="mt-1 text-[10px] text-slate-500">{Number(kpis.takedownFailed ?? 0)} failed to send, {Number(kpis.takedownPending ?? 0)} pending.</p>
        </Card>
      </div>
    </div>
  );
}
