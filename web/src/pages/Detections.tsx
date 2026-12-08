import React, { useMemo, useState } from "react";
import { MatchScore } from "../components/MatchScore";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowRight, Eye, Info, Filter, ScanSearch, ShieldCheck, SlidersHorizontal, TriangleAlert } from "lucide-react";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  InfoNote,
  LoadingBlock,
  MockBadge,
  PageHeader,
  SearchInput,
  StatusBadge,
  Tabs,
} from "../components/ui";
import { useApiQuery } from "../lib/useApiQuery";
import { fileUrl } from "../lib/api";
import { formatDate, label, timeAgo } from "../lib/format";

export default function Detections() {
  const [searchParams, setSearchParams] = useSearchParams();
  const statusParam = searchParams.get("status") ?? "";
  const priorityParam = searchParams.get("priority") ?? "";
  const brandParam = searchParams.get("brandId") ?? "";
  const [search, setSearch] = useState("");
  const [score, setScore] = useState("");
  const query = new URLSearchParams();
  if (statusParam) query.set("status", statusParam);
  if (priorityParam) query.set("priority", priorityParam);
  if (brandParam) query.set("brandId", brandParam);
  if (score) query.set("minScore", score);
  query.set("limit", "150");
  const matches = useApiQuery<any>(`/matches?${query.toString()}`, [statusParam, priorityParam, brandParam, score]);
  const brands = useApiQuery<any>("/brands");

  const stats = matches.data?.stats ?? {};
  const rows = useMemo(
    () =>
      (matches.data?.matches ?? []).filter((match: any) =>
        `${match.asset_title} ${match.domain} ${match.page_title ?? ""} ${match.found_url}`.toLowerCase().includes(search.toLowerCase()),
      ),
    [matches.data, search],
  );

  const setFilter = (key: string, value: string) => {
    const next = new URLSearchParams(searchParams);
    if (value) next.set(key, value);
    else next.delete(key);
    setSearchParams(next);
  };

  const tabs = [
    { id: "", label: "All", count: Number(stats.total ?? 0) },
    { id: "pending", label: "Pending", count: Number(stats.pending ?? 0) },
    { id: "confirmed", label: "Confirmed", count: Number(stats.confirmed ?? 0) },
    { id: "false_positive", label: "False positive", count: Number(stats.false_positive ?? 0) },
    { id: "authorized", label: "Authorised", count: Number(stats.authorized ?? 0) },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Human review"
        title="Detection review"
        description="Compare the original with the discovered content and record a reasoned decision. A similarity score is a lead — it is not a conclusion that anything is infringing."
        actions={
          <Link to="/scans">
            <Button tone="secondary"><ScanSearch className="h-4 w-4" aria-hidden /> Run another scan</Button>
          </Link>
        }
      />

      <InfoNote tone="teal" title="How detections get here" icon={<Info className="h-3.5 w-3.5" aria-hidden />}>
        After a scan, only detections scoring <MatchScore /> are kept. Those become a pending takedown request automatically, on any platform; nothing is emailed until you press Send email. Anything below <MatchScore /> is discarded.
      </InfoNote>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          ["Pending review", Number(stats.pending ?? 0), "Awaiting a human decision", "amber"],
          ["High priority pending", Number(stats.high_pending ?? 0), "Score above your high threshold", "red"],
          ["Confirmed", Number(stats.confirmed ?? 0), "Cleared for investigation", "green"],
          ["Average review time", stats.avg_review_minutes ? `${Math.round(stats.avg_review_minutes)}m` : "—", "From discovery to review", "slate"],
        ].map(([title, value, detail, tone]) => (
          <Card key={String(title)} className="p-4">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">{title}</p>
            <p className={`mt-1 text-2xl font-semibold tabular-nums ${tone === "amber" ? "text-amber-700" : tone === "red" ? "text-red-700" : tone === "green" ? "text-brand-700" : "text-ink-900"}`}>{value}</p>
            <p className="mt-1 text-[10px] text-slate-400">{detail}</p>
          </Card>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs tabs={tabs} value={statusParam} onChange={(value) => setFilter("status", value)} />
        <div className="flex flex-wrap items-center gap-2">
          <select className="field w-auto" value={brandParam} onChange={(event) => setFilter("brandId", event.target.value)} aria-label="Filter by brand">
            <option value="">All brands</option>
            {(brands.data?.brands ?? []).map((brand: any) => <option key={brand.id} value={brand.id}>{brand.brand_name}</option>)}
          </select>
          <select className="field w-auto" value={priorityParam} onChange={(event) => setFilter("priority", event.target.value)} aria-label="Filter by priority">
            <option value="">All priorities</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>
          <select className="field w-auto" value={score} onChange={(event) => setScore(event.target.value)} aria-label="Minimum score">
            <option value="">Any score</option>
            <option value="85">85+</option>
            <option value="75">75+</option>
          </select>
          <SearchInput value={search} onChange={setSearch} placeholder="Search matches…" className="w-full sm:w-60" />
        </div>
      </div>

      {matches.loading && !matches.data ? (
        <LoadingBlock label="Loading review queue…" />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<Filter className="h-6 w-6" aria-hidden />}
          title="No detections match these filters"
          description="Try a different status or brand, or run a new scan. Mock results are clearly marked."
        />
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="table-base w-full table-fixed min-w-[1100px] [&_td]:px-3 [&_th]:px-3">
              <thead>
                <tr>
                  <th className="w-10">#</th>
                  <th className="w-[22%]">Comparison</th>
                  <th className="w-[16%]">Found at</th>
                  <th className="w-16">Score</th>
                  <th className="w-24">Priority</th>
                  <th className="w-56">Review</th>
                  <th className="w-40">Takedown</th>
                  <th className="w-32" />
                </tr>
              </thead>
              <tbody>
                {rows.map((match: any, index: number) => (
                  <tr key={match.id}>
                    <td className="text-xs font-semibold tabular-nums text-slate-500">{index + 1}</td>
                    <td>
                      <div className="flex items-center gap-2">
                        <div className="relative h-12 w-10 shrink-0 overflow-hidden rounded bg-slate-100">
                          {fileUrl(match.asset_thumb_key) ? <img src={fileUrl(match.asset_thumb_key) ?? ""} alt="" className="h-full w-full object-cover" loading="lazy" /> : null}
                        </div>
                        <div className="relative h-12 w-10 shrink-0 overflow-hidden rounded bg-slate-100 ring-1 ring-slate-200">
                          {fileUrl(match.image_object_key) ? <img src={fileUrl(match.image_object_key) ?? ""} alt="" className="h-full w-full object-cover" loading="lazy" /> : null}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <p className="truncate text-xs font-semibold text-ink-900">{match.asset_title}</p>
                            {match.is_mock ? <MockBadge /> : null}
                          </div>
                          <p className="text-[10px] text-slate-400">{match.brand_name} · {label(match.asset_type)}</p>
                        </div>
                      </div>
                    </td>
                    <td>
                      <p className="truncate text-xs text-slate-700">{match.page_title ?? "Untitled page"}</p>
                      <p className="truncate text-[10px] text-slate-400">{match.domain}</p>
                    </td>
                    <td>
                      <span className={`text-sm font-bold tabular-nums ${match.priority === "high" ? "text-red-700" : match.priority === "medium" ? "text-amber-700" : "text-slate-500"}`}>{Math.round(match.score)}</span>
                    </td>
                    <td><StatusBadge value={match.priority} /></td>
                    <td>
                      <StatusBadge value={match.review_status} />
                      {match.reviewer_name && <p className="mt-1 text-[9px] text-slate-400">by {match.reviewer_name}</p>}
                    </td>
                    <td>
                      {match.takedown_request_id ? (
                        <Link to={`/requests/${match.takedown_request_id}`} className="inline-flex items-center gap-1" aria-label="Open takedown request">
                          <StatusBadge value={match.takedown_status} />
                        </Link>
                      ) : (
                        <span className="text-[10px] text-slate-300">—</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap text-right">
                      <Link to={`/detections/${match.id}`} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:border-brand-300 hover:text-brand-700">
                        <Eye className="h-3 w-3" aria-hidden /> Review
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-3 text-[11px] leading-relaxed text-amber-900">
        <TriangleAlert className="mr-1 inline h-3.5 w-3.5" aria-hidden />
        Do not describe a candidate match as "criminal", "confirmed thief" or "guilty". Similarity can be caused by legitimate resale, licensed use,
        a different product, fair use or simple coincidence.
      </div>
    </div>
  );
}
