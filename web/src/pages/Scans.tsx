import React, { useEffect, useState } from "react";
import { ScanAutomation } from "../components/ScanAutomation";
import { MatchScore } from "../components/MatchScore";
import { Link, useSearchParams } from "react-router-dom";
import {
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  Clock3,
  ExternalLink,
  Eye,
  Globe2,
  Loader2,
  Play,
  Plus,
  Radar,
  Search,
  ShieldAlert,
  Sparkles,
  TriangleAlert,
  Trash2,
  Zap,
} from "lucide-react";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  Field,
  InfoNote,
  Input,
  LoadingBlock,
  MockBadge,
  Modal,
  PageHeader,
  StatusBadge,
  Tabs,
  Textarea,
} from "../components/ui";
import { useApiQuery } from "../lib/useApiQuery";
import { useSession } from "../lib/session";
import { useToast } from "../lib/toast";
import { ApiError, api, fileUrl } from "../lib/api";
import { formatDateTime, formatSafeHref, label, timeAgo } from "../lib/format";

export default function Scans() {
  const [searchParams] = useSearchParams();
  const { can } = useSession();
  const { toast } = useToast();
  const brandFilter = searchParams.get("brandId") ?? "";
  const scans = useApiQuery<any>("/scans");
  const providers = useApiQuery<any>("/scans/providers");
  const searchMode = providers.data?.liveDiscovery?.searchMode === "lens" ? "lens" : "text";
  const schedules = useApiQuery<any>("/scans/schedules/list");
  const brands = useApiQuery<any>("/brands");

  const [open, setOpen] = useState(false);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [selectedScan, setSelectedScan] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [runningSchedule, setRunningSchedule] = useState<string | null>(null);
  const [form, setForm] = useState({
    brandId: brandFilter,
    provider: "crawl",
    assetIds: [] as string[],
    manualPageUrl: "",
    manualImageUrl: "",
    seedUrlsText: "",
    searchQueriesText: "",
    maxPages: "20",
  });
  const [scheduleForm, setScheduleForm] = useState({
    brandId: brandFilter,
    provider: "crawl",
    cadence: "weekly",
    seedUrlsText: "",
    maxPages: "20",
  });

  useEffect(() => {
    if (brandFilter) {
      setForm((current) => ({ ...current, brandId: current.brandId || brandFilter }));
      setScheduleForm((current) => ({ ...current, brandId: current.brandId || brandFilter }));
    }
  }, [brandFilter]);

  useEffect(() => {
    if (!providers.data) return;
    const available = (key: string) => Boolean((providers.data.providers ?? []).find((provider: any) => provider.key === key)?.available);
    setForm((current) => (available(current.provider) ? current : { ...current, provider: providers.data.defaultProvider ?? "manual" }));
    setScheduleForm((current) =>
      available(current.provider)
        ? current
        : { ...current, provider: available("crawl") ? "crawl" : available("search") ? "search" : "crawl" },
    );
  }, [providers.data]);

  const providerLabel = (key: string) =>
    ({
      crawl: "Live Crawl",
      search: "Search API Discovery",
      manual: "Manual Search",
      mock: "Mock demo", // only for older scans created before demo discovery was removed
    })[key] ?? key;

  const parseLines = (value: string): string[] =>
    value
      .split(/[\n,]+/)
      .map((entry) => entry.trim())
      .filter(Boolean);

  const brandName = (id: string) => (brands.data?.brands ?? []).find((brand: any) => brand.id === id)?.brand_name ?? "—";
  // Every ready asset for the chosen brand (compact rows, no 200-row cap).
  const assets = useApiQuery<any>(
    `/assets?compact=1&status=ready${form.brandId ? `&brandId=${encodeURIComponent(form.brandId)}` : ""}`,
    [form.brandId],
  );
  const [assetSearch, setAssetSearch] = useState("");
  const availableAssets: any[] = assets.data?.assets ?? [];
  const needle = assetSearch.trim().toLowerCase();
  const visibleAssets = needle
    ? availableAssets.filter((asset: any) => `${asset.title} ${asset.sku ?? ""} ${asset.collection ?? ""} ${asset.asset_type}`.toLowerCase().includes(needle))
    : availableAssets;
  const RENDER_LIMIT = 300; // keep the checkbox list responsive for very large libraries
  const renderedAssets = visibleAssets.slice(0, RENDER_LIMIT);
  const selectedIds = new Set(form.assetIds);
  const selectedCount = availableAssets.filter((asset: any) => selectedIds.has(asset.id)).length;
  const visibleSelectedCount = visibleAssets.filter((asset: any) => selectedIds.has(asset.id)).length;
  const allVisibleSelected = visibleAssets.length > 0 && visibleSelectedCount === visibleAssets.length;
  const allSelected = availableAssets.length > 0 && selectedCount === availableAssets.length;

  const runScan = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!form.brandId) {
      toast("Select a brand first.", "error");
      return;
    }
    const seedUrls = parseLines(form.seedUrlsText);
    const searchQueries = parseLines(form.searchQueriesText);
    if (form.provider === "crawl" && seedUrls.length === 0) {
      toast("Add at least one public seed URL to crawl.", "error");
      return;
    }
    if (form.provider === "manual" && (!form.manualPageUrl || !form.manualImageUrl)) {
      toast("Manual inspection needs both the page URL and the image URL.", "error");
      return;
    }
    setSaving(true);
    try {
      const response = await api<{ scanId: string; matchCount: number; takedown?: { created: number } | null }>("/scans", {
        method: "POST",
        body: {
          brandId: form.brandId,
          provider: form.provider,
          // Nothing selected, or everything selected ("Select all"): omit the list so the server uses every ready asset.
          assetIds: form.assetIds.length && !allSelected ? form.assetIds : undefined,
          maxPages: ["crawl", "search"].includes(form.provider) ? Number(form.maxPages) : undefined,
          ...(form.provider === "crawl" ? { seedUrls } : {}),
          ...(form.provider === "search" && searchQueries.length > 0 ? { searchQueries } : {}),
          ...(form.provider === "manual" ? { manualPageUrl: form.manualPageUrl, manualImageUrl: form.manualImageUrl } : {}),
        },
      });
      const created = response.takedown?.created ?? 0;
      toast(
        response.matchCount > 0
          ? `Scan completed. ${response.matchCount} detection${response.matchCount === 1 ? "" : "s"} recorded.${created > 0 ? ` ${created} takedown request${created === 1 ? " was" : "s were"} created automatically (see Takedown requests).` : ""} The rest wait in Detection review.`
          : "Scan completed. No result matched a protected asset exactly; coverage details are recorded.",
        "success",
      );
      setOpen(false);
      setForm({ ...form, assetIds: [], manualPageUrl: "", manualImageUrl: "", seedUrlsText: "", searchQueriesText: "" });
      scans.refresh();
      setSelectedScan(response.scanId);
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "The scan could not be completed.", "error");
    } finally {
      setSaving(false);
    }
  };

  const createSchedule = async (event: React.FormEvent) => {
    event.preventDefault();
    const seedUrls = parseLines(scheduleForm.seedUrlsText);
    if (scheduleForm.provider === "crawl" && seedUrls.length === 0) {
      toast("A crawl schedule needs at least one seed URL.", "error");
      return;
    }
    setSaving(true);
    try {
      await api("/scans/schedules", {
        method: "POST",
        body: {
          brandId: scheduleForm.brandId,
          provider: scheduleForm.provider,
          cadence: scheduleForm.cadence,
          maxPages: Number(scheduleForm.maxPages),
          ...(scheduleForm.provider === "crawl" ? { seedUrls } : {}),
        },
      });
      toast("Schedule created. Live crawls use your seed URLs; search schedules use generated brand/product queries.");
      setScheduleOpen(false);
      schedules.refresh();
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not create the schedule.", "error");
    } finally {
      setSaving(false);
    }
  };

  const toggleSchedule = async (schedule: any) => {
    try {
      await api(`/scans/schedules/${schedule.id}`, { method: "PATCH", body: { enabled: !schedule.enabled } });
      schedules.refresh();
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not update the schedule.", "error");
    }
  };

  const runScheduleNow = async (schedule: any) => {
    setRunningSchedule(schedule.id);
    try {
      await api(`/scans/schedules/${schedule.id}/run`, { method: "POST" });
      toast("Scheduled scan executed now.");
      scans.refresh();
      schedules.refresh();
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not run the schedule.", "error");
    } finally {
      setRunningSchedule(null);
    }
  };

  const deleteSchedule = async (schedule: any) => {
    if (!window.confirm("Delete this schedule? Existing scan records are kept.")) return;
    try {
      await api(`/scans/schedules/${schedule.id}`, { method: "DELETE" });
      toast("Schedule deleted.");
      schedules.refresh();
    } catch (error) {
      toast(error instanceof ApiError ? error.message : "Could not delete the schedule.", "error");
    }
  };

  const filteredScans = (scans.data?.scans ?? []).filter((scan: any) => !brandFilter || scan.brand_id === brandFilter);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Discovery"
        title="Scan centre"
        description="Run manual inspections or scheduled scans. Coverage, provider and mock status are always explicit. Scans compare fingerprints — they do not make legal findings."
        actions={can("scans.manage") && <Button onClick={() => setOpen(true)}><Radar className="h-4 w-4" aria-hidden /> New scan</Button>}
      />

      <ScanAutomation />

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        {(providers.data?.providers ?? []).map((provider: any) => (
          <Card key={provider.key} className={`p-4 ${provider.isMock ? "border-orange-200 bg-orange-50/30" : ""}`}>
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <p className="text-xs font-semibold text-ink-900">{provider.label}</p>
                  {provider.isMock ? (
                    <MockBadge />
                  ) : provider.available ? (
                    <Badge tone="green">Live network</Badge>
                  ) : (
                    <Badge tone="amber">Not configured</Badge>
                  )}
                </div>
                <p className="mt-1.5 text-[10px] leading-relaxed text-slate-500">{provider.coverage}</p>
                {provider.setupHint && !provider.available && (
                  <p className={`mt-1.5 text-[9px] leading-relaxed ${provider.available ? "text-slate-400" : "text-amber-700"}`}>{provider.setupHint}</p>
                )}
                {provider.key === "search" && !provider.available && can("org.manage") && (
                  <Link to="/settings/integrations" className="mt-2 inline-flex text-[10px] font-semibold text-brand-700 hover:underline">
                    Connect search API →
                  </Link>
                )}
              </div>
            </div>
          </Card>
        ))}
        {!providers.data && <div className="md:col-span-2 xl:col-span-4"><LoadingBlock /></div>}
        {providers.data && (
          <Card className="p-4 md:col-span-2 xl:col-span-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[11px] text-slate-600">
                <ShieldAlert className="h-4 w-4 text-amber-600" aria-hidden />
                <span><strong>Coverage note:</strong> no scan covers the entire internet. Only the sources and methods recorded on each scan were checked.</span>
              </div>
              <Link to="/legal" className="text-[11px] font-semibold text-brand-700 hover:underline">Legal limitations</Link>
            </div>
          </Card>
        )}
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <Card className="min-w-0">
          <CardHeader
            title="Scan history"
            description="Every scan records provider, start/end time, usage, status and coverage."
            actions={<span className="text-[10px] text-slate-400">{filteredScans.length} scans</span>}
          />
          <div className="overflow-x-auto">
            <table className="table-base min-w-[640px] [&_td]:px-2.5 [&_th]:px-2.5">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Brand</th>
                  <th>Feature</th>
                  <th>Status</th>
                  <th>Results</th>
                  <th>Matches</th>
                  <th>Credits</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {filteredScans.length === 0 ? (
                  <tr><td colSpan={8} className="py-10 text-center text-xs text-slate-400">{scans.loading ? "Loading scans…" : "No scans yet. Run a live crawl, configure a search API, or use the labelled demo provider."}</td></tr>
                ) : (
                  filteredScans.map((scan: any) => (
                    <tr key={scan.id}>
                      <td className="whitespace-nowrap">
                        <p className="whitespace-nowrap text-xs font-medium text-ink-900">{timeAgo(scan.created_at)}</p>
                        <p className="whitespace-nowrap text-[9px] text-slate-400">{formatDateTime(scan.finished_at ?? scan.created_at)}</p>
                      </td>
                      <td className="whitespace-nowrap text-xs">{scan.brand_name}</td>
                      <td className="whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5 text-xs">
                          {providerLabel(scan.provider)} {scan.provider_is_mock ? <MockBadge /> : <Badge tone="green">Live</Badge>}
                        </span>
                      </td>
                      <td className="whitespace-nowrap"><StatusBadge value={scan.status} /></td>
                      <td className="whitespace-nowrap text-xs tabular-nums">{scan.results}</td>
                      <td className="whitespace-nowrap text-xs tabular-nums">{scan.matches} <span className="text-[9px] text-amber-600">({scan.pending_matches} pending)</span></td>
                      <td className="whitespace-nowrap text-xs tabular-nums">{scan.usage_credits}</td>
                      <td className="whitespace-nowrap text-right">
                        <Button size="sm" tone="ghost" onClick={() => setSelectedScan(scan.id)}><Eye className="h-3.5 w-3.5" aria-hidden /> View</Button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader
              title="Scheduled scans"
              description={providers.data?.scheduledScansIncluded ? "Live crawl and search schedules run unattended." : "Scheduled scans are not included in your plan."}
              actions={can("scans.manage") && providers.data?.scheduledScansIncluded && <Button size="sm" tone="secondary" onClick={() => setScheduleOpen(true)}><Plus className="h-3.5 w-3.5" aria-hidden /> Add</Button>}
            />
            <div className="divide-y divide-slate-100">
              {(schedules.data?.schedules ?? []).length === 0 ? (
                <p className="px-5 py-8 text-center text-xs text-slate-400">No schedules yet.</p>
              ) : (
                (schedules.data?.schedules ?? []).map((schedule: any) => (
                  <div key={schedule.id} className="px-4 py-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="text-xs font-semibold text-ink-900">{schedule.brand_name}</p>
                        <p className="mt-0.5 text-[10px] text-slate-400">
                          {label(schedule.cadence)} · {providerLabel(schedule.provider)} · next {timeAgo(schedule.next_run_at)}
                          {(() => {
                            try {
                              const query = JSON.parse(schedule.query_json || "{}");
                              return query.seedUrls?.length ? ` · ${query.seedUrls.length} seed${query.seedUrls.length === 1 ? "" : "s"}` : "";
                            } catch {
                              return "";
                            }
                          })()}
                        </p>
                      </div>
                      <StatusBadge value={schedule.enabled ? "active" : "suspended"} />
                    </div>
                    {can("scans.manage") && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        <Button size="sm" tone="ghost" onClick={() => runScheduleNow(schedule)} loading={runningSchedule === schedule.id}>
                          <Play className="h-3 w-3" aria-hidden /> Run now
                        </Button>
                        <Button size="sm" tone="ghost" onClick={() => toggleSchedule(schedule)}>{schedule.enabled ? "Pause" : "Enable"}</Button>
                        <Button size="sm" tone="ghost" onClick={() => deleteSchedule(schedule)} aria-label="Delete schedule"><Trash2 className="h-3 w-3" aria-hidden /></Button>
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </Card>

          <Card className="p-4">
            <div className="flex items-start gap-2.5">
              <span className="rounded-lg bg-amber-50 p-2 text-amber-700"><TriangleAlert className="h-4 w-4" aria-hidden /></span>
              <div>
                <p className="text-xs font-semibold text-ink-900">Before you scan</p>
                <p className="mt-1 text-[10px] leading-relaxed text-slate-500">
                  Live crawl respects robots.txt, rate limits requests and only follows pages reachable from your seed URLs. Search discovery uses only
                  the configured provider API — never search-result HTML scraping or CAPTCHA bypasses. Neither method covers the entire internet.
                </p>
              </div>
            </div>
          </Card>
        </div>
      </div>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Run a scan"
        description="Live crawl fetches public seed pages. Search discovery uses a configured API."
        footer={<><Button tone="secondary" onClick={() => setOpen(false)}>Cancel</Button><Button type="submit" form="scan-form" loading={saving}><Zap className="h-4 w-4" aria-hidden /> Run live scan</Button></>}
      >
        <form id="scan-form" onSubmit={runScan} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Brand" htmlFor="scan-brand">
              <select id="scan-brand" required className="field" value={form.brandId} onChange={(event) => setForm({ ...form, brandId: event.target.value, assetIds: [] })}>
                <option value="">Select brand…</option>
                {(brands.data?.brands ?? []).map((brand: any) => <option key={brand.id} value={brand.id}>{brand.brand_name}</option>)}
              </select>
            </Field>
            <Field label="Provider" htmlFor="scan-provider">
              <select id="scan-provider" className="field" value={form.provider} onChange={(event) => setForm({ ...form, provider: event.target.value })}>
                {(providers.data?.providers ?? []).map((provider: any) => (
                  <option key={provider.key} value={provider.key} disabled={!provider.available}>{provider.label}</option>
                ))}
              </select>
            </Field>
          </div>

          {form.provider === "manual" ? (
            <>
              <InfoNote tone="teal" title="Manual Search" icon={<Globe2 className="h-3.5 w-3.5" aria-hidden />}>
                Checks a single page and image URL that you supply.
              </InfoNote>
              <Field label="Page URL" htmlFor="manual-page"><Input id="manual-page" type="url" required placeholder="https://example.com/listing/123" value={form.manualPageUrl} onChange={(event) => setForm({ ...form, manualPageUrl: event.target.value })} /></Field>
              <Field label="Image URL" htmlFor="manual-image" hint="The exact image you want compared against your protected assets."><Input id="manual-image" type="url" required placeholder="https://example.com/images/product.jpg" value={form.manualImageUrl} onChange={(event) => setForm({ ...form, manualImageUrl: event.target.value })} /></Field>
            </>
          ) : form.provider === "crawl" ? (
            <>
              <InfoNote tone="teal" title="Live public-page crawl" icon={<Globe2 className="h-3.5 w-3.5" aria-hidden />}>
                Fetches public pages and images from your seed URLs.
              </InfoNote>
              <Field label="Seed URLs" htmlFor="crawl-seeds" hint="One per line, max 5. Use a marketplace search results page, a suspect listing, or another public page containing the product.">
                <Textarea
                  id="crawl-seeds"
                  required
                  className="min-h-24 font-mono text-[11px]"
                  value={form.seedUrlsText}
                  onChange={(event) => setForm({ ...form, seedUrlsText: event.target.value })}
                  placeholder={"https://www.ebay.co.uk/sch/i.html?_nkw=linen+overshirt\nhttps://example.com/product/123"}
                />
              </Field>
            </>
          ) : searchMode === "lens" ? (
            <>
              <InfoNote tone="teal" title="Search API Discovery" icon={<Search className="h-3.5 w-3.5" aria-hidden />}>
                Finds visual matches of your assets through Google Lens (Serper.dev, SearchAPI.io, then SerpAPI).
              </InfoNote>
              <InfoNote tone="slate" title="Only exact matches are kept">
                Only visual matches scoring <MatchScore /> are kept, and repeated URLs are never listed twice.
              </InfoNote>
            </>
          ) : (
            <>
              <InfoNote tone="teal" title="Search API Discovery" icon={<Search className="h-3.5 w-3.5" aria-hidden />}>
                Finds matching images through brand and product searches.
              </InfoNote>
              <Field label="Search queries (optional)" htmlFor="search-queries" hint="Leave blank to generate queries from the brand name, asset titles and SKUs. Max 5; up to 3 generated.">
                <Textarea
                  id="search-queries"
                  className="min-h-20 font-mono text-[11px]"
                  value={form.searchQueriesText}
                  onChange={(event) => setForm({ ...form, searchQueriesText: event.target.value })}
                  placeholder={'"Aster & Row" "Linen Overshirt"'}
                />
              </Field>
            </>
          )}

          <Field
            label="Assets to compare"
            hint="Every extracted image is compared against these protected assets. Leave empty to use all ready assets."
          >
            <div className="rounded-lg border border-slate-200">
              <div className="border-b border-slate-100 p-2">
                <input
                  type="search"
                  className="field"
                  placeholder="Search assets by title, SKU or collection…"
                  aria-label="Search assets"
                  value={assetSearch}
                  onChange={(event) => setAssetSearch(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") event.preventDefault(); // do not submit the scan form
                  }}
                />
              </div>
              <div className="max-h-48 space-y-1 overflow-y-auto p-2 scrollbar-thin">
                {assets.loading && availableAssets.length === 0 && <p className="px-2 py-3 text-[10px] text-slate-400">Loading assets…</p>}
                {!assets.loading && availableAssets.length === 0 && <p className="px-2 py-3 text-[10px] text-slate-400">No ready assets for this brand.</p>}
                {availableAssets.length > 0 && visibleAssets.length === 0 && <p className="px-2 py-3 text-[10px] text-slate-400">No assets match “{assetSearch}”.</p>}
                {visibleAssets.length > 0 && (
                  <label className="sticky top-0 z-10 flex cursor-pointer items-center gap-2 rounded border-b border-slate-100 bg-white px-2 py-1.5 text-xs font-semibold text-ink-900 hover:bg-slate-50">
                    <input
                      type="checkbox"
                      checked={allVisibleSelected}
                      ref={(element) => {
                        if (element) element.indeterminate = visibleSelectedCount > 0 && !allVisibleSelected;
                      }}
                      onChange={(event) => {
                        const visibleIds = new Set(visibleAssets.map((asset: any) => asset.id));
                        setForm({
                          ...form,
                          assetIds: event.target.checked
                            ? [...form.assetIds, ...visibleAssets.filter((asset: any) => !selectedIds.has(asset.id)).map((asset: any) => asset.id)]
                            : form.assetIds.filter((value) => !visibleIds.has(value)),
                        });
                      }}
                      className="h-3.5 w-3.5 rounded border-slate-300 text-brand-600"
                    />
                    {needle ? `Select all ${visibleAssets.length} results` : "Select all"}
                    <span className="ml-auto text-[9px] font-normal text-slate-400">{selectedCount} of {availableAssets.length} selected</span>
                  </label>
                )}
                {renderedAssets.map((asset: any) => (
                  <label key={asset.id} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-xs hover:bg-slate-50">
                    <input
                      type="checkbox"
                      checked={selectedIds.has(asset.id)}
                      onChange={(event) => {
                        setForm({
                          ...form,
                          assetIds: event.target.checked ? [...form.assetIds, asset.id] : form.assetIds.filter((value) => value !== asset.id),
                        });
                      }}
                      className="h-3.5 w-3.5 rounded border-slate-300 text-brand-600"
                    />
                    <span className="truncate">{asset.title}</span>
                    {asset.sku && <span className="shrink-0 rounded bg-slate-100 px-1 font-mono text-[9px] text-slate-500">{asset.sku}</span>}
                    <span className="ml-auto shrink-0 text-[9px] text-slate-400">{label(asset.asset_type)}</span>
                  </label>
                ))}
                {visibleAssets.length > renderedAssets.length && (
                  <p className="px-2 py-2 text-[10px] text-slate-400">
                    Showing the first {renderedAssets.length} of {visibleAssets.length}. Use search to narrow the list; “Select all” still selects all {visibleAssets.length}.
                  </p>
                )}
              </div>
            </div>
          </Field>
          <p className="text-[10px] text-slate-400">
            Live scans consume extra plan credits for page processing. Quotas are enforced by the API. A scan can take up to a minute and may return
            no results if every image is below the discovery threshold or the site blocks the crawler.
          </p>
        </form>
      </Modal>

      <Modal
        open={scheduleOpen}
        onClose={() => setScheduleOpen(false)}
        title="Create a scan schedule"
        footer={<><Button tone="secondary" onClick={() => setScheduleOpen(false)}>Cancel</Button><Button type="submit" form="schedule-form" loading={saving}>Create schedule</Button></>}
      >
        <form id="schedule-form" onSubmit={createSchedule} className="space-y-4">
          <Field label="Brand" htmlFor="schedule-brand">
            <select id="schedule-brand" required className="field" value={scheduleForm.brandId} onChange={(event) => setScheduleForm({ ...scheduleForm, brandId: event.target.value })}>
              <option value="">Select brand…</option>
              {(brands.data?.brands ?? []).map((brand: any) => <option key={brand.id} value={brand.id}>{brand.brand_name}</option>)}
            </select>
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Provider" htmlFor="schedule-provider">
              <select id="schedule-provider" className="field" value={scheduleForm.provider} onChange={(event) => setScheduleForm({ ...scheduleForm, provider: event.target.value })}>
                {(providers.data?.providers ?? []).filter((provider: any) => provider.key !== "manual").map((provider: any) => (
                  <option key={provider.key} value={provider.key} disabled={!provider.available}>{provider.label}</option>
                ))}
              </select>
            </Field>
            <Field label="Cadence" htmlFor="schedule-cadence">
              <select id="schedule-cadence" className="field" value={scheduleForm.cadence} onChange={(event) => setScheduleForm({ ...scheduleForm, cadence: event.target.value })}>
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
              </select>
            </Field>
          </div>
          {scheduleForm.provider === "crawl" && (
            <Field label="Seed URLs" htmlFor="schedule-seeds" hint="One per line, max 5. The same public-crawl limits apply on every scheduled run.">
              <Textarea
                id="schedule-seeds"
                required
                className="min-h-20 font-mono text-[11px]"
                value={scheduleForm.seedUrlsText}
                onChange={(event) => setScheduleForm({ ...scheduleForm, seedUrlsText: event.target.value })}
                placeholder={"https://www.etsy.com/search?q=linen+overshirt"}
              />
            </Field>
          )}
          {scheduleForm.provider === "search" && (
            <InfoNote tone="teal" title="Search schedule">
              {searchMode === "lens"
                ? "Each run sends the selected protected asset images through Google Lens (Serper.dev, SearchAPI.io, then SerpAPI) and reviews returned visual matches. Provider quotas and plan scan credits apply."
                : "Each run generates brand/product queries from the brand assets and uses the configured search API. Provider quotas and plan scan credits apply."}
            </InfoNote>
          )}
          {scheduleForm.provider === "search" && searchMode === "lens" && (
            <InfoNote tone="slate">Each run keeps only visual matches scoring <MatchScore />, without repeating URLs.</InfoNote>
          )}
          <InfoNote tone="slate">Schedules use plan scan credits. A failed run is audited and retried on the next cadence.</InfoNote>
        </form>
      </Modal>

      {selectedScan && <ScanDetail id={selectedScan} onClose={() => setSelectedScan(null)} />}
    </div>
  );
}

function ScanDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const detail = useApiQuery<any>(`/scans/${id}`);
  const scan = detail.data?.scan;
  let coverage: any = {};
  try {
    coverage = scan?.coverage_json ? JSON.parse(scan.coverage_json) : {};
  } catch {
    coverage = {};
  }
  return (
    <Modal open onClose={onClose} title={scan ? `Scan ${scan.id}` : "Scan"} description={scan ? `${scan.brand_name} · ${label(scan.provider)} · ${label(scan.mode)}` : undefined} width="max-w-4xl">
      {detail.loading && !detail.data ? (
        <LoadingBlock />
      ) : !scan ? (
        <p className="text-sm text-red-700">{detail.error}</p>
      ) : (
        <div className="space-y-4">
          <div className="grid gap-2 sm:grid-cols-4">
            {[
              ["Status", <StatusBadge key="s" value={scan.status} />],
              ["Results", scan.result_count],
              ["Credits", scan.usage_credits],
              ["Duration", scan.started_at && scan.finished_at ? `${Math.max(1, Math.round((new Date(scan.finished_at).getTime() - new Date(scan.started_at).getTime()) / 1000))}s` : "—"],
            ].map(([name, value]: any) => (
              <div key={String(name)} className="rounded-lg bg-slate-50 px-3 py-2">
                <p className="text-[9px] font-semibold uppercase tracking-wide text-slate-400">{name}</p>
                <div className="mt-0.5 text-xs font-medium text-ink-900">{value}</div>
              </div>
            ))}
          </div>
          <InfoNote tone={scan.provider_is_mock ? "amber" : "teal"} title={scan.provider_is_mock ? "Simulated coverage" : "Coverage"}>
            {scan.coverage_note}
          </InfoNote>
          {!scan.provider_is_mock && (
            <div className="space-y-3">
              <div className="grid gap-2 sm:grid-cols-4">
                {(coverage.method === "lens"
                  ? [
                      ["Visual matches", coverage.matchesFound ?? "—"],
                      ["Images inspected", coverage.imagesInspected ?? "—"],
                      ["Images usable", coverage.imagesUsable ?? "—"],
                      ["Result limit", coverage.pagesRequested ?? "—"],
                    ]
                  : [
                      ["Pages fetched", coverage.pagesFetched ?? "—"],
                      ["Images inspected", coverage.imagesInspected ?? "—"],
                      ["Images usable", coverage.imagesUsable ?? "—"],
                      ["Robots skips", coverage.pagesSkippedRobots ?? "—"],
                    ]
                ).map(([name, value]) => (
                  <div key={String(name)} className="rounded-lg border border-slate-200 bg-white px-3 py-2">
                    <p className="text-[9px] font-semibold uppercase tracking-wide text-slate-400">{name}</p>
                    <p className="mt-0.5 text-sm font-semibold tabular-nums text-ink-900">{value}</p>
                  </div>
                ))}
              </div>
              {(coverage.seedUrls?.length > 0 || coverage.queries?.length > 0) && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                  <p className="text-[9px] font-bold uppercase tracking-wide text-slate-400">
                    {coverage.seedUrls?.length > 0 ? "Seed URLs" : "Search queries"}
                  </p>
                  <ul className="mt-1 space-y-0.5 text-[10px] text-slate-600">
                    {(coverage.seedUrls?.length > 0 ? coverage.seedUrls : coverage.queries).map((entry: string) => (
                      <li key={entry} className="break-all">{entry}</li>
                    ))}
                  </ul>
                </div>
              )}
              {coverage.errors?.length > 0 && (
                <details className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2">
                  <summary className="cursor-pointer text-[10px] font-semibold text-amber-900">
                    {coverage.errors.length} page/image issue{coverage.errors.length === 1 ? "" : "s"} (e.g. robots, blocked image, timeout)
                  </summary>
                  <ul className="mt-1.5 space-y-1 text-[9px] leading-relaxed text-amber-900">
                    {coverage.errors.map((entry: string, index: number) => <li key={index} className="break-all">• {entry}</li>)}
                  </ul>
                </details>
              )}
              {coverage.truncated && <Badge tone="amber">Time limit reached — partial scan</Badge>}
            </div>
          )}
          {scan.error && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{scan.error}</div>}
          <div>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-bold uppercase tracking-wide text-slate-400">Results</h3>
              <p className="text-[10px] text-slate-400">Exact matches on any platform become takedown requests automatically.</p>
            </div>
            {(detail.data?.results ?? []).length === 0 ? (
              <p className="rounded-lg border border-dashed border-slate-300 px-4 py-8 text-center text-xs text-slate-500">
                {scan.status === "completed" && !scan.provider_is_mock
                  ? "The scan ran, but no new image matched a protected asset exactly (or every match was a URL already found). Check the pages/images inspected above; this does not mean the page is unrelated."
                  : "No results recorded for this scan."}
              </p>
            ) : (
              <div className="grid gap-2 sm:grid-cols-2">
                {(detail.data?.results ?? []).map((result: any) => (
                  <div key={result.id} className="flex gap-3 rounded-xl border border-slate-200 p-2.5">
                    <div className="h-20 w-16 shrink-0 overflow-hidden rounded-lg bg-slate-100">
                      {fileUrl(result.image_object_key) ? <img src={fileUrl(result.image_object_key) ?? ""} alt="" className="h-full w-full object-cover" loading="lazy" /> : null}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        {result.is_mock ? <MockBadge /> : null}
                        {result.top_priority && <StatusBadge value={result.top_priority} />}
                        {result.top_score !== null && <span className="text-[10px] font-semibold tabular-nums text-slate-600">{Math.round(result.top_score)}</span>}
                      </div>
                      <p className="mt-1 line-clamp-2 text-[11px] font-medium text-ink-900">{result.page_title ?? result.found_url}</p>
                      <p className="truncate text-[9px] text-slate-400">{result.domain}</p>
                      <div className="mt-1 flex flex-wrap items-center gap-2">
                        <a href={formatSafeHref(result.found_url)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[9px] font-semibold text-slate-500 hover:text-brand-700">
                          Source <ExternalLink className="h-2.5 w-2.5" aria-hidden />
                        </a>
                        {result.top_match_id && (
                          <Link to={`/detections/${result.top_match_id}`} className="inline-flex items-center gap-1 text-[9px] font-semibold text-brand-700 hover:underline">
                            Review match <ArrowRight className="h-2.5 w-2.5" aria-hidden />
                          </Link>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
          <p className="text-[10px] leading-relaxed text-slate-400">
            Scan completed {formatDateTime(scan.finished_at)}. Results are similarity leads and must be reviewed by a human.
          </p>
        </div>
      )}
    </Modal>
  );
}
