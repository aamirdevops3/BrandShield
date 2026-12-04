import React, { useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowRight,
  BadgeCheck,
  BarChart3,
  CalendarDays,
  Download,
  FileText,
  Info,
  Layers,
  Radar,
  ScanSearch,
  ShieldCheck,
  TriangleAlert,
} from "lucide-react";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  Field,
  InfoNote,
  Input,
  LoadingBlock,
  MockBadge,
  PageHeader,
  Select,
} from "../components/ui";
import { Bars, DetectionTrend, Donut } from "../components/Charts";
import { useApiQuery } from "../lib/useApiQuery";
import { useSession } from "../lib/session";
import { useToast } from "../lib/toast";
import { ApiError, api } from "../lib/api";
import { percent } from "../lib/format";

function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export default function Reports() {
  const { can } = useSession();
  const { toast } = useToast();
  const today = new Date();
  const monthAgo = new Date();
  monthAgo.setUTCDate(monthAgo.getUTCDate() - 30);
  const [from, setFrom] = useState(isoDate(monthAgo));
  const [to, setTo] = useState(isoDate(today));
  const [brandId, setBrandId] = useState("");
  const [exportType, setExportType] = useState("requests");
  const brands = useApiQuery<any>("/brands");
  const report = useApiQuery<any>(`/reports/overview?from=${from}&to=${to}${brandId ? `&brandId=${brandId}` : ""}`, [from, to, brandId]);

  const downloadCsv = () => {
    window.location.assign(`/api/reports/export.csv?type=${encodeURIComponent(exportType)}`);
  };

  const downloadPdf = async () => {
    try {
      const response = await api<{ url: string }>(`/reports/export.pdf?from=${from}&to=${to}${brandId ? `&brandId=${brandId}` : ""}`);
      window.location.assign(response.url);
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not generate the report.", "error");
    }
  };

  const kpis = report.data?.kpis ?? {};

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Analytics"
        title="Reports"
        description="Operational reporting with explicit definitions. Candidate matches are leads, not infringement findings; takedown requests are emailed and submitted to the takedown form, and are not proof of removal."
        actions={
          can("reports.export") && (
            <>
              <Button tone="secondary" onClick={downloadPdf}><FileText className="h-4 w-4" aria-hidden /> PDF summary</Button>
              <Button tone="secondary" onClick={downloadCsv}><Download className="h-4 w-4" aria-hidden /> CSV export</Button>
            </>
          )
        }
      />

      <Card className="p-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="From" htmlFor="report-from"><Input id="report-from" type="date" value={from} onChange={(event) => setFrom(event.target.value)} /></Field>
          <Field label="To" htmlFor="report-to"><Input id="report-to" type="date" value={to} onChange={(event) => setTo(event.target.value)} /></Field>
          <Field label="Brand" htmlFor="report-brand">
            <select id="report-brand" className="field" value={brandId} onChange={(event) => setBrandId(event.target.value)}>
              <option value="">All brands</option>
              {(brands.data?.brands ?? []).map((brand: any) => <option key={brand.id} value={brand.id}>{brand.brand_name}</option>)}
            </select>
          </Field>
          <Field label="CSV dataset" htmlFor="report-export-type">
            <div className="flex gap-2">
              <select id="report-export-type" className="field" value={exportType} onChange={(event) => setExportType(event.target.value)}>
                <option value="requests">Takedown requests</option>
                <option value="matches">Detections</option>
              </select>
              <Button tone="secondary" onClick={downloadCsv} aria-label="Download CSV"><Download className="h-4 w-4" aria-hidden /></Button>
            </div>
          </Field>
        </div>
      </Card>

      {report.loading && !report.data ? (
        <LoadingBlock label="Building report…" />
      ) : report.error ? (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">{report.error}</div>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-5">
            {[
              ["Assets protected", kpis.assetsProtected, "Private originals in the library", ImageIconPlaceholder],
              ["Scans completed", kpis.scansCompleted, `${kpis.scansNonMock ?? 0} non-mock`, Radar],
              ["Candidate matches", kpis.candidateMatches, `${kpis.highPriorityMatches ?? 0} high priority`, ScanSearch],
              ["Confirmed for investigation", kpis.confirmedForInvestigation, "Human-reviewed leads", BadgeCheck],
              ["False positives", kpis.falsePositives, "Dismissed after review", ShieldCheck],
              ["Takedown requests", kpis.takedownRequests, "Created from detections", FileText],
              ["Emailed", kpis.takedownEmailed, "Delivered to the owner's mailbox", BadgeCheck],
              ["Pending / failed", `${kpis.takedownPending ?? 0} / ${kpis.takedownFailed ?? 0}`, "Waiting to send / email failed", TriangleAlert],
              ["Evidence items", kpis.evidenceItems, "Hashed captures", Layers],
            ].map(([title, value, detail, Icon]: any) => (
              <Card key={String(title)} className="p-4">
                <div className="flex items-start justify-between gap-2">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">{title}</p>
                  <Icon className="h-3.5 w-3.5 text-slate-300" aria-hidden />
                </div>
                <p className="mt-2 text-2xl font-semibold tabular-nums text-ink-900">{value ?? 0}</p>
                <p className="mt-1 text-[9px] leading-relaxed text-slate-400">{detail}</p>
              </Card>
            ))}
          </div>

          <div className="grid gap-4 xl:grid-cols-[1.6fr_1fr]">
            <Card>
              <CardHeader title="Detections over time" description="Candidate matches and human confirmations in the selected period." actions={<span className="text-[10px] text-slate-400">{from} → {to}</span>} />
              <div className="p-4"><DetectionTrend data={report.data.series ?? []} /></div>
            </Card>
            <Card>
              <CardHeader title="Requests by status" description="Pending, emailed and email failed." />
              <div className="p-5"><Donut data={(report.data.requestsByStatus ?? []).map((row: any) => ({ label: row.status, count: row.count }))} /></div>
            </Card>
          </div>

          <div className="grid gap-4 lg:grid-cols-3">
            <Card>
              <CardHeader title="Top source domains" description="Domains with the most candidate matches. Not a judgement about the domain." />
              <div className="p-5"><Bars data={(report.data.topDomains ?? []).map((row: any) => ({ label: row.domain, count: row.count }))} /></div>
            </Card>
            <Card>
              <CardHeader title="Review outcomes" description="What humans decided about candidate matches." />
              <div className="p-5"><Bars data={(report.data.reviewFunnel ?? []).map((row: any) => ({ label: row.review_status, count: row.count }))} /></div>
            </Card>
            <Card>
              <CardHeader title="Asset categories" description="Coverage of the protected library." />
              <div className="p-5"><Bars data={(report.data.assetCategories ?? []).map((row: any) => ({ label: row.asset_type, count: row.count }))} /></div>
            </Card>
          </div>

          <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
            <Card>
              <CardHeader title="Scan coverage" description="Methods actually used, including mock simulations. No claim of internet-wide coverage." />
              <div className="divide-y divide-slate-100">
                {(report.data.scanCoverage ?? []).length === 0 ? <p className="px-5 py-8 text-center text-xs text-slate-400">No scans in this period.</p> : (report.data.scanCoverage ?? []).map((row: any) => (
                  <div key={`${row.provider}-${row.provider_is_mock}`} className="flex items-center justify-between gap-3 px-5 py-3">
                    <div className="flex items-center gap-2 text-xs text-slate-600">
                      <span>{row.provider}</span>
                      {row.provider_is_mock ? <MockBadge /> : <Badge tone="green">Manual fetch</Badge>}
                    </div>
                    <span className="text-xs font-semibold tabular-nums">{row.count}</span>
                  </div>
                ))}
              </div>
            </Card>
            <Card>
              <CardHeader title="Metric definitions" />
              <div className="space-y-3 p-5 text-[10px] leading-relaxed text-slate-500">
                {Object.entries(report.data.definitions ?? {}).map(([key, value]) => (
                  <div key={key}>
                    <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">{key.replace(/([A-Z])/g, " $1")}</p>
                    <p className="mt-0.5">{String(value)}</p>
                  </div>
                ))}
                <p className="rounded-lg bg-slate-50 px-3 py-2 text-[9px] text-slate-400">
                  Average review time is calculated only for matches that have a human review timestamp. It is not a legal service-level metric.
                </p>
              </div>
            </Card>
          </div>

          <InfoNote tone="amber" icon={<TriangleAlert className="h-3.5 w-3.5" aria-hidden />} title="Reading these numbers">
            A high detection count may reflect broader scan coverage, not more infringement. A high false-positive count may reflect a stricter reviewer,
            not weaker matching. Do not present request volume as proven infringement.
          </InfoNote>
        </>
      )}
    </div>
  );
}

function ImageIconPlaceholder(props: { className?: string; "aria-hidden"?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" className={props.className} aria-hidden>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <circle cx="9" cy="10" r="1.5" />
      <path d="m4 17 5-5 4 4 3-3 4 4" />
    </svg>
  );
}
